// Package gitops provides zero-shell-injection, ephemeral-credential Git cloning
// and safe repository subdirectory/file resolution for dockhub-agent.
package gitops

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/wawans/dockhub/services/agent/internal/redactor"
)

// CloneSpec defines a single ephemeral Git repository checkout.
type CloneSpec struct {
	RepoURL       string
	Branch        string
	AuthToken     string
	SSHPrivateKey string
	SecretValues  []string
}

var scpRepoPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:.+$`)
var hexSHAPattern = regexp.MustCompile(`^[0-9a-fA-F]{7,40}$`)

// ValidateRepoURL ensures repoURL uses an allowed remote Git transport and rejects flag or ext:: injection.
func ValidateRepoURL(raw string) (string, error) {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "", errors.New("git repository URL is required")
	}
	if strings.HasPrefix(u, "-") {
		return "", errors.New("invalid git repository URL")
	}
	lower := strings.ToLower(u)
	if strings.HasPrefix(lower, "ext::") || strings.HasPrefix(lower, "file://") || strings.Contains(lower, "::") {
		return "", errors.New("unsupported git transport scheme")
	}
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "ssh://") {
		return u, nil
	}
	if scpRepoPattern.MatchString(u) {
		return u, nil
	}
	return "", fmt.Errorf("unsupported git repository URL %q", u)
}

// BuildCloneAuthEnv prepares ephemeral, non-interactive environment variables and a cleanup callback
// for HTTPS tokens (via GIT_ASKPASS) or SSH deploy keys (via 0600 temp file + GIT_SSH_COMMAND).
func BuildCloneAuthEnv(repoURL, authToken, sshPrivateKey string) (env []string, cleanup func(), err error) {
	cleanup = func() {}
	base := make([]string, 0, len(os.Environ())+6)
	for _, kv := range os.Environ() {
		// Strip inherited Git auth overrides so host config cannot hijack worker clones.
		if strings.HasPrefix(kv, "GIT_ASKPASS=") ||
			strings.HasPrefix(kv, "GIT_SSH_COMMAND=") ||
			strings.HasPrefix(kv, "GIT_TERMINAL_PROMPT=") ||
			strings.HasPrefix(kv, "DOCKHUB_GIT_TOKEN=") {
			continue
		}
		base = append(base, kv)
	}
	base = append(base, "GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never")

	trimmedKey := strings.TrimSpace(sshPrivateKey)
	trimmedToken := strings.TrimSpace(authToken)
	if trimmedKey == "" && trimmedToken == "" {
		return base, cleanup, nil
	}

	tmpDir, mkErr := os.MkdirTemp("", "dockhub-gitauth-*")
	if mkErr != nil {
		return nil, cleanup, fmt.Errorf("create temp git auth dir: %w", mkErr)
	}
	_ = os.Chmod(tmpDir, 0o700)
	cleanup = func() { _ = os.RemoveAll(tmpDir) }

	lowerURL := strings.ToLower(strings.TrimSpace(repoURL))
	if trimmedKey != "" && (!strings.HasPrefix(lowerURL, "http://") && !strings.HasPrefix(lowerURL, "https://")) {
		keyPath := filepath.Join(tmpDir, "deploy_key")
		knownHosts := filepath.Join(tmpDir, "known_hosts")
		keyBody := trimmedKey + "\n"
		if wErr := os.WriteFile(keyPath, []byte(keyBody), 0o600); wErr != nil {
			cleanup()
			return nil, func() {}, fmt.Errorf("write ephemeral ssh deploy key: %w", wErr)
		}
		sshCmd := fmt.Sprintf(
			"ssh -i %s -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=%s -o BatchMode=yes",
			keyPath,
			knownHosts,
		)
		base = append(base, "GIT_SSH_COMMAND="+sshCmd)
		return base, cleanup, nil
	}

	if trimmedToken != "" {
		askpassPath := filepath.Join(tmpDir, "git-askpass.sh")
		script := "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' 'x-access-token' ;;\n  *) printf '%s\\n' \"$DOCKHUB_GIT_TOKEN\" ;;\nesac\n"
		if wErr := os.WriteFile(askpassPath, []byte(script), 0o700); wErr != nil {
			cleanup()
			return nil, func() {}, fmt.Errorf("write ephemeral git askpass helper: %w", wErr)
		}
		base = append(base,
			"GIT_ASKPASS="+askpassPath,
			"DOCKHUB_GIT_TOKEN="+trimmedToken,
		)
	}

	return base, cleanup, nil
}

// CloneRepo clones a repository into destDir using explicit argument arrays and ephemeral credentials.
func CloneRepo(ctx context.Context, spec CloneSpec, destDir string, onLog func(line string)) error {
	if _, err := exec.LookPath("git"); err != nil {
		return errors.New("git binary is not installed on this worker node (install git and retry)")
	}

	repoURL, err := ValidateRepoURL(spec.RepoURL)
	if err != nil {
		return err
	}

	branch := strings.TrimSpace(spec.Branch)
	if strings.HasPrefix(branch, "-") {
		return errors.New("invalid git branch")
	}

	secrets := append([]string(nil), spec.SecretValues...)
	if spec.AuthToken != "" {
		secrets = append(secrets, spec.AuthToken)
	}
	if spec.SSHPrivateKey != "" {
		secrets = append(secrets, spec.SSHPrivateKey)
	}
	scrubber := redactor.New(secrets...)
	emit := func(line string) {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || onLog == nil {
			return
		}
		onLog(scrubber.Scrub(trimmed))
	}

	env, cleanup, err := BuildCloneAuthEnv(repoURL, spec.AuthToken, spec.SSHPrivateKey)
	if err != nil {
		return err
	}
	defer cleanup()

	emit(fmt.Sprintf("[git] Cloning %s (ref: %s)...", scrubber.Scrub(repoURL), nonEmpty(branch, "default")))

	if branch != "" && !hexSHAPattern.MatchString(branch) {
		args := []string{"clone", "--depth", "1", "--branch", branch, "--single-branch", "--progress", repoURL, destDir}
		out, cloneErr := runGitStreaming(ctx, env, args, scrubber, emit)
		if cloneErr == nil {
			return nil
		}
		return fmt.Errorf("git clone failed: %w: %s", cloneErr, out)
	}

	if branch != "" && hexSHAPattern.MatchString(branch) {
		args := []string{"clone", "--no-checkout", "--progress", repoURL, destDir}
		if out, cloneErr := runGitStreaming(ctx, env, args, scrubber, emit); cloneErr != nil {
			return fmt.Errorf("git clone failed: %w: %s", cloneErr, out)
		}
		if out, coErr := runGitStreaming(ctx, env, []string{"-C", destDir, "checkout", branch}, scrubber, emit); coErr != nil {
			return fmt.Errorf("git checkout %s failed: %w: %s", branch, coErr, out)
		}
		return nil
	}

	args := []string{"clone", "--depth", "1", "--progress", repoURL, destDir}
	if out, cloneErr := runGitStreaming(ctx, env, args, scrubber, emit); cloneErr != nil {
		return fmt.Errorf("git clone failed: %w: %s", cloneErr, out)
	}
	return nil
}

// ResolveSubdir safely resolves a monorepo root_directory inside repoDir without path traversal.
func ResolveSubdir(repoDir, rootDir string) (string, error) {
	absRepo, err := filepath.Abs(repoDir)
	if err != nil {
		return "", fmt.Errorf("resolve repo dir: %w", err)
	}
	if realRepo, realErr := filepath.EvalSymlinks(absRepo); realErr == nil {
		absRepo = realRepo
	}

	cleaned := strings.TrimSpace(rootDir)
	cleaned = strings.TrimPrefix(cleaned, "/")
	if cleaned == "" || cleaned == "." {
		return absRepo, nil
	}

	cleanRel := filepath.Clean(cleaned)
	if filepath.IsAbs(cleanRel) || cleanRel == ".." || strings.HasPrefix(cleanRel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid root_directory %q: path traversal is not allowed", rootDir)
	}

	candidate := filepath.Join(absRepo, cleanRel)
	realCandidate, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", fmt.Errorf("root_directory %q does not exist in repository: %w", rootDir, err)
	}
	relCheck, err := filepath.Rel(absRepo, realCandidate)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("root_directory %q escapes repository root", rootDir)
	}

	info, err := os.Stat(realCandidate)
	if err != nil || !info.IsDir() {
		return "", fmt.Errorf("root_directory %q is not a directory", rootDir)
	}
	return realCandidate, nil
}

// ResolveFileInDir safely resolves a relative file path (e.g. docker-compose.yml or Dockerfile) inside baseDir.
func ResolveFileInDir(baseDir, relPath string, fallbacks []string) (string, error) {
	absBase, err := filepath.Abs(baseDir)
	if err != nil {
		return "", fmt.Errorf("resolve base dir: %w", err)
	}
	if realBase, realErr := filepath.EvalSymlinks(absBase); realErr == nil {
		absBase = realBase
	}

	candidates := make([]string, 0, 1+len(fallbacks))
	if trimmed := strings.TrimSpace(relPath); trimmed != "" {
		candidates = append(candidates, trimmed)
	}
	candidates = append(candidates, fallbacks...)

	for _, c := range candidates {
		cleaned := filepath.Clean(strings.TrimPrefix(strings.TrimSpace(c), "/"))
		if cleaned == "" || cleaned == "." || filepath.IsAbs(cleaned) || cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) {
			return "", fmt.Errorf("invalid file path %q: path traversal is not allowed", c)
		}
		target := filepath.Join(absBase, cleaned)
		realTarget, symErr := filepath.EvalSymlinks(target)
		if symErr != nil {
			continue
		}
		relCheck, relErr := filepath.Rel(absBase, realTarget)
		if relErr != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
			return "", fmt.Errorf("file path %q escapes working directory", c)
		}
		if st, statErr := os.Stat(realTarget); statErr == nil && !st.IsDir() {
			return realTarget, nil
		}
	}

	return "", fmt.Errorf("file %q was not found in %s", relPath, filepath.Base(absBase))
}

func runGitStreaming(
	ctx context.Context,
	env []string,
	args []string,
	scrubber *redactor.Redactor,
	onLog func(line string),
) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Env = env
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", err
	}

	var (
		mu    sync.Mutex
		lines []string
	)
	emit := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		if scrubber != nil {
			trimmed = scrubber.Scrub(trimmed)
		}
		mu.Lock()
		lines = append(lines, trimmed)
		mu.Unlock()
		if onLog != nil {
			onLog(trimmed)
		}
	}
	readStream := func(rc io.Reader) {
		scanner := bufio.NewScanner(rc)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		scanner.Split(scanCRorLF)
		for scanner.Scan() {
			emit(scanner.Text())
		}
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		readStream(stdoutPipe)
	}()
	go func() {
		defer wg.Done()
		readStream(stderrPipe)
	}()
	wg.Wait()
	waitErr := cmd.Wait()
	return strings.Join(lines, "\n"), waitErr
}

func scanCRorLF(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	for i, b := range data {
		if b == '\n' || b == '\r' {
			return i + 1, data[:i], nil
		}
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}

func nonEmpty(v, fallback string) string {
	if v != "" {
		return v
	}
	return fallback
}
