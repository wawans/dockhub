// Package builder implements Framework-First BuildKit image builds (Laravel Preset,
// Railpack, Dockerfile), concurrency capping, secret-file passing, and image retention.
package builder

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/wawans/dockhub/services/agent/internal/dockerops"
	"github.com/wawans/dockhub/services/agent/internal/gitops"
	"github.com/wawans/dockhub/services/agent/internal/redactor"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// LaravelPresetOptions configures Dockhub's first-class Laravel multi-stage build.
type LaravelPresetOptions struct {
	PHPRuntime string // "frankenphp" (default) | "fpm_nginx"
	PHPVersion string // e.g. "8.4"
	NodeBuild  bool   // Multi-stage Vite asset build
}

// GenerateLaravelDockerfile produces a deterministic, non-root Laravel Dockerfile supporting
// Web, Queue Worker, and Scheduler processes from a single immutable image.
func GenerateLaravelDockerfile(opts LaravelPresetOptions) string {
	runtime := strings.TrimSpace(opts.PHPRuntime)
	if runtime == "" {
		runtime = "frankenphp"
	}
	phpVer := strings.TrimSpace(opts.PHPVersion)
	if phpVer == "" {
		phpVer = "8.4"
	}

	var b strings.Builder
	if opts.NodeBuild {
		b.WriteString("FROM node:22-alpine AS assets\n")
		b.WriteString("WORKDIR /app\n")
		b.WriteString("COPY package*.json ./\n")
		b.WriteString("RUN npm ci\n")
		b.WriteString("COPY . .\n")
		b.WriteString("RUN npm run build\n\n")
	}

	if runtime == "fpm_nginx" {
		fmt.Fprintf(&b, "FROM php:%s-fpm-alpine AS runtime\n", phpVer)
		b.WriteString("RUN apk add --no-cache nginx supervisor icu-dev libpq-dev libzip-dev\n")
	} else {
		fmt.Fprintf(&b, "FROM dunglas/frankenphp:1-php%s-alpine AS runtime\n", phpVer)
		b.WriteString("RUN install-php-extensions pdo_pgsql pdo_mysql redis pcntl intl bcmath opcache zip\n")
	}

	b.WriteString("WORKDIR /app\n")
	b.WriteString("COPY . /app\n")
	if opts.NodeBuild {
		b.WriteString("COPY --from=assets /app/public/build /app/public/build\n")
	}
	b.WriteString("RUN composer install --no-dev --optimize-autoloader --no-interaction\n")
	if runtime == "fpm_nginx" {
		b.WriteString("CMD [\"php-fpm\"]\n")
	} else {
		b.WriteString("CMD [\"frankenphp\", \"php-server\", \"--root=/app/public\", \"--listen=:8080\"]\n")
	}

	return b.String()
}

// Engine runs bounded-concurrency BuildKit builds with temporary 0600 secret files and log redaction.
type Engine struct {
	DockerBinary string
	Executor     dockerops.CommandExecutor
	sem          chan struct{}
}

// NewEngine creates a BuildKit runner capped at maxConcurrentBuilds (minimum 1).
func NewEngine(maxConcurrentBuilds int, executor dockerops.CommandExecutor) *Engine {
	if maxConcurrentBuilds < 1 {
		maxConcurrentBuilds = 1
	}
	if executor == nil {
		executor = dockerops.ExecRunner{}
	}
	return &Engine{
		DockerBinary: "docker",
		Executor:     executor,
		sem:          make(chan struct{}, maxConcurrentBuilds),
	}
}

// Build executes a BuildKit build with explicit argument arrays, temporary 0600 secret mounts, and redaction.
func (e *Engine) Build(ctx context.Context, req *agentv1.BuildImageRequest, contextDir string) (string, error) {
	if strings.TrimSpace(req.GetOutputImageTag()) == "" {
		return "", errors.New("output_image_tag is required")
	}

	select {
	case e.sem <- struct{}{}:
		defer func() { <-e.sem }()
	case <-ctx.Done():
		return "", ctx.Err()
	}

	args := []string{"buildx", "build", "--tag", req.GetOutputImageTag()}

	if platform := strings.TrimSpace(req.GetTargetPlatform()); platform != "" {
		args = append(args, "--platform", platform)
	}
	if req.GetPushToRegistry() {
		args = append(args, "--push")
	} else {
		args = append(args, "--load")
	}

	var secretValues []string
	var tempSecretFiles []string
	defer func() {
		for _, f := range tempSecretFiles {
			_ = os.Remove(f)
		}
	}()

	keys := make([]string, 0, len(req.GetBuildSecrets()))
	for k := range req.GetBuildSecrets() {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	for _, k := range keys {
		val := req.GetBuildSecrets()[k]
		secretValues = append(secretValues, val)
		tmpFile := filepath.Join(os.TempDir(), fmt.Sprintf("dockhub-bsec-%s-%s", req.GetCommandId(), k))
		if err := os.WriteFile(tmpFile, []byte(val), 0o600); err != nil {
			return "", fmt.Errorf("write build secret %q: %w", k, err)
		}
		tempSecretFiles = append(tempSecretFiles, tmpFile)
		args = append(args, "--secret", fmt.Sprintf("id=%s,src=%s", k, tmpFile))
	}

	args = append(args, contextDir)

	scrubber := redactor.New(secretValues...)
	stdout, stderr, runErr := e.Executor.Run(ctx, e.DockerBinary, args)
	combined := scrubber.Scrub(string(stdout) + "\n" + string(stderr))
	if runErr != nil {
		return combined, fmt.Errorf("buildkit build failed: %w", runErr)
	}
	return strings.TrimSpace(combined), nil
}

// BuildGitSpec defines a complete Git-backed container image build executed by dockhub-agent.
type BuildGitSpec struct {
	CommandID          string
	RepoURL            string
	GitBranch          string
	GitAuthToken       string
	GitSSHPrivateKey   string
	RootDirectory      string
	UseRepoRootContext bool
	BuildType          string // "dockerfile" | "laravel_preset" | "railpack"
	PHPRuntime         string // "frankenphp" | "fpm_nginx"
	DockerfilePath     string
	OutputImageTag     string
	TargetPlatform     string
	PushToRegistry     bool
	RegistryAuth       *agentv1.RegistryAuth
	RegistryCACertPEM  string // Dockhub internal CA for managed HTTPS registries (optional)
	BuildSecrets       map[string]string
	SecretValues       []string
}

// BuildResult summarizes a completed container image build.
type BuildResult struct {
	ImageTag    string
	ImageDigest string
	Output      string
}

// PrepareBuildxArgs prepares `docker buildx build` arguments and temporary `--secret` files for a Dockerfile.
func PrepareBuildxArgs(
	commandID string,
	outputImageTag string,
	dockerfileAbsPath string,
	contextDir string,
	targetPlatform string,
	pushToRegistry bool,
	buildSecrets map[string]string,
) (args []string, cleanup func(), secretValues []string, err error) {
	cleanup = func() {}
	tag := strings.TrimSpace(outputImageTag)
	if tag == "" || strings.HasPrefix(tag, "-") {
		return nil, cleanup, nil, errors.New("output_image_tag is required")
	}

	args = []string{"buildx", "build", "--tag", tag}
	if df := strings.TrimSpace(dockerfileAbsPath); df != "" {
		args = append(args, "--file", df)
	}
	if platform := strings.TrimSpace(targetPlatform); platform != "" && !strings.HasPrefix(platform, "-") {
		args = append(args, "--platform", platform)
	}
	if pushToRegistry {
		args = append(args, "--push")
	} else {
		args = append(args, "--load")
	}

	var tempSecretFiles []string
	cleanup = func() {
		for _, f := range tempSecretFiles {
			_ = os.Remove(f)
		}
	}

	keys := make([]string, 0, len(buildSecrets))
	for k := range buildSecrets {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	for _, k := range keys {
		val := buildSecrets[k]
		secretValues = append(secretValues, val)
		tmpFile := filepath.Join(os.TempDir(), fmt.Sprintf("dockhub-bsec-%s-%s", commandID, k))
		if wErr := os.WriteFile(tmpFile, []byte(val), 0o600); wErr != nil {
			cleanup()
			return nil, func() {}, nil, fmt.Errorf("write build secret %q: %w", k, wErr)
		}
		tempSecretFiles = append(tempSecretFiles, tmpFile)
		args = append(args, "--secret", fmt.Sprintf("id=%s,src=%s", k, tmpFile))
	}

	args = append(args, contextDir)
	return args, cleanup, secretValues, nil
}

// BuildFromGit clones a Git repository, prepares the requested build engine (Dockerfile, Laravel Preset,
// or Railpack), executes the build with concurrency capping and secret redaction, and streams logs.
func (e *Engine) BuildFromGit(
	ctx context.Context,
	spec BuildGitSpec,
	onLog func(line string),
) (*BuildResult, error) {
	tag := strings.TrimSpace(spec.OutputImageTag)
	if tag == "" || strings.HasPrefix(tag, "-") {
		return nil, errors.New("output_image_tag is required")
	}

	select {
	case e.sem <- struct{}{}:
		defer func() { <-e.sem }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	secrets := append([]string(nil), spec.SecretValues...)
	if spec.GitAuthToken != "" {
		secrets = append(secrets, spec.GitAuthToken)
	}
	if spec.GitSSHPrivateKey != "" {
		secrets = append(secrets, spec.GitSSHPrivateKey)
	}
	if spec.RegistryAuth != nil && spec.RegistryAuth.GetPassword() != "" {
		secrets = append(secrets, spec.RegistryAuth.GetPassword())
	}
	for _, v := range spec.BuildSecrets {
		if v != "" {
			secrets = append(secrets, v)
		}
	}
	scrubber := redactor.New(secrets...)
	emit := func(line string) {
		if onLog != nil && strings.TrimSpace(line) != "" {
			onLog(scrubber.Scrub(line))
		}
	}

	tmpDir, err := os.MkdirTemp("", "dockhub-gitbuild-*")
	if err != nil {
		return nil, fmt.Errorf("create build temp dir: %w", err)
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()
	_ = os.Chmod(tmpDir, 0o700)

	repoDir := filepath.Join(tmpDir, "repo")
	if cloneErr := gitops.CloneRepo(ctx, gitops.CloneSpec{
		RepoURL:       spec.RepoURL,
		Branch:        spec.GitBranch,
		AuthToken:     spec.GitAuthToken,
		SSHPrivateKey: spec.GitSSHPrivateKey,
		SecretValues:  secrets,
	}, repoDir, emit); cloneErr != nil {
		return nil, cloneErr
	}

	appDir, err := gitops.ResolveSubdir(repoDir, spec.RootDirectory)
	if err != nil {
		return nil, err
	}
	contextDir := appDir
	if spec.UseRepoRootContext {
		contextDir = repoDir
	}

	var authEnv []string
	if spec.PushToRegistry && spec.RegistryAuth != nil {
		var authCleanup func()
		var authErr error
		authEnv, authCleanup, authErr = dockerops.PrepareEphemeralDockerAuth(ctx, e.DockerBinary, spec.RegistryAuth, spec.RegistryCACertPEM, scrubber)
		if authErr != nil {
			return nil, authErr
		}
		defer authCleanup()
	}

	buildType := strings.ToLower(strings.TrimSpace(spec.BuildType))
	if buildType == "" {
		buildType = "dockerfile"
	}

	var dockerfileAbsPath string
	switch buildType {
	case "dockerfile":
		dfRel := strings.TrimSpace(spec.DockerfilePath)
		if dfRel == "" {
			dfRel = "Dockerfile"
		}
		resolvedDF, dfErr := gitops.ResolveFileInDir(appDir, dfRel, nil)
		if dfErr != nil && spec.UseRepoRootContext {
			resolvedDF, dfErr = gitops.ResolveFileInDir(repoDir, dfRel, nil)
		}
		if dfErr != nil {
			return nil, dfErr
		}
		dockerfileAbsPath = resolvedDF

	case "laravel_preset":
		_, pkgErr := os.Stat(filepath.Join(appDir, "package.json"))
		hasNodeBuild := pkgErr == nil
		generated := GenerateLaravelDockerfile(LaravelPresetOptions{
			PHPRuntime: spec.PHPRuntime,
			PHPVersion: "8.4",
			NodeBuild:  hasNodeBuild,
		})
		genPath := filepath.Join(tmpDir, "Dockerfile.dockhub-laravel")
		if wErr := os.WriteFile(genPath, []byte(generated), 0o600); wErr != nil {
			return nil, fmt.Errorf("write laravel preset Dockerfile: %w", wErr)
		}
		dockerfileAbsPath = genPath
		emit(fmt.Sprintf("[build] Using Laravel Preset (%s, Vite assets=%v)", nonEmpty(spec.PHPRuntime, "frankenphp"), hasNodeBuild))

	case "railpack":
		if railpackBin, lpErr := exec.LookPath("railpack"); lpErr == nil {
			emit(fmt.Sprintf("[build] Building %s with Railpack...", tag))
			rpArgs := []string{"build", appDir, "--name", tag}
			rpOut, rpErr := dockerops.RunStreamingWithEnv(ctx, railpackBin, rpArgs, authEnv, scrubber, emit)
			if rpErr != nil {
				return nil, fmt.Errorf("railpack build failed: %w: %s", rpErr, rpOut)
			}
			if spec.PushToRegistry {
				emit(fmt.Sprintf("[push] Pushing image %s to registry...", tag))
				if pushOut, pushErr := dockerops.RunStreamingWithEnv(ctx, e.DockerBinary, []string{"push", tag}, authEnv, scrubber, emit); pushErr != nil {
					return nil, fmt.Errorf("docker push %s failed: %w: %s", tag, pushErr, pushOut)
				}
			}
			return &BuildResult{
				ImageTag:    tag,
				ImageDigest: e.inspectImageDigest(ctx, tag),
				Output:      rpOut,
			}, nil
		}

		// Graceful fallback to Dockerfile when Railpack CLI is absent on the worker node.
		if resolvedDF, dfErr := gitops.ResolveFileInDir(appDir, "Dockerfile", []string{"dockerfile"}); dfErr == nil {
			dockerfileAbsPath = resolvedDF
			emit("[build] railpack CLI not installed; detected Dockerfile, building with BuildKit...")
		} else {
			return nil, errors.New("railpack CLI is not installed on this node and no Dockerfile was found; install railpack or switch Build Engine to Dockerfile / Docker Compose")
		}

	default:
		return nil, fmt.Errorf("unsupported build_type %q", spec.BuildType)
	}

	buildxArgs, secCleanup, _, err := PrepareBuildxArgs(
		spec.CommandID,
		tag,
		dockerfileAbsPath,
		contextDir,
		spec.TargetPlatform,
		spec.PushToRegistry,
		spec.BuildSecrets,
	)
	if err != nil {
		return nil, err
	}
	defer secCleanup()

	emit(fmt.Sprintf("[build] Running BuildKit for %s (engine=%s, push=%v)...", tag, buildType, spec.PushToRegistry))
	out, runErr := dockerops.RunStreamingWithEnv(ctx, e.DockerBinary, buildxArgs, authEnv, scrubber, emit)
	if runErr != nil {
		return nil, fmt.Errorf("buildkit build failed: %w: %s", runErr, out)
	}

	return &BuildResult{
		ImageTag:    tag,
		ImageDigest: e.inspectImageDigest(ctx, tag),
		Output:      out,
	}, nil
}

func (e *Engine) inspectImageDigest(ctx context.Context, tag string) string {
	out, _, err := e.Executor.Run(ctx, e.DockerBinary, []string{
		"image", "inspect", "--format", "{{if .RepoDigests}}{{index .RepoDigests 0}}{{else}}{{.Id}}{{end}}", tag,
	})
	if err != nil {
		return ""
	}
	raw := strings.TrimSpace(string(out))
	if idx := strings.Index(raw, "@"); idx >= 0 {
		return raw[idx+1:]
	}
	return raw
}

func nonEmpty(v, fallback string) string {
	if strings.TrimSpace(v) != "" {
		return v
	}
	return fallback
}

// ReleaseRecord represents an image release candidate for retention evaluation.
type ReleaseRecord struct {
	ImageTag string
	IsActive bool
	IsPinned bool
}

// SelectPrunableImageTags enforces maxRetainedReleases while strictly protecting active and pinned releases.
func SelectPrunableImageTags(releasesNewestFirst []ReleaseRecord, maxRetained int) []string {
	if maxRetained < 1 {
		maxRetained = 1
	}
	keptUnpinned := 0
	var prune []string
	for _, rel := range releasesNewestFirst {
		if rel.IsActive || rel.IsPinned {
			continue
		}
		if keptUnpinned < maxRetained-1 {
			keptUnpinned++
			continue
		}
		prune = append(prune, rel.ImageTag)
	}
	return prune
}
