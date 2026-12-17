package updater

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const (
	defaultAgentConfigPath = "/etc/dockhub/agent-enrollment.json"
	defaultAgentUnitPath   = "/etc/systemd/system/dockhub-agent.service"
	defaultAgentBinaryPath = "/usr/local/bin/dockhub-agent"
	defaultGitHubRepo      = "wawans/dockhub"
	maxLocalAgentBytes     = 128 << 20 // 128 MiB cap
)

// LocalAgentUpdateOptions configures updating the co-located dockhub-agent on standalone hosts.
type LocalAgentUpdateOptions struct {
	TargetVersion  string
	Repo           string
	Arch           string
	DownloadsDir   string
	BinaryPath     string
	ReleaseBaseURL string
	HTTPClient     *http.Client
	RestartService func(ctx context.Context) error
}

// LocalAgentUpdateReport summarizes the local standalone agent binary update.
type LocalAgentUpdateReport struct {
	Source     string // "release" or "local_downloads"
	Version    string
	Arch       string
	SHA256     string
	BinaryPath string
	Restarted  bool
}

// IsStandaloneHost reports whether this Control Plane host also runs a co-located standalone dockhub-agent.
func IsStandaloneHost(envFile, agentConfigPath, agentUnitPath string) bool {
	if strings.TrimSpace(agentConfigPath) == "" {
		agentConfigPath = defaultAgentConfigPath
	}
	if strings.TrimSpace(agentUnitPath) == "" {
		agentUnitPath = defaultAgentUnitPath
	}
	if envFile != "" {
		v := strings.ToLower(strings.TrimSpace(ReadEnvKey(envFile, "DOCKHUB_STANDALONE", "")))
		if v == "1" || v == "true" || v == "yes" {
			return true
		}
	}
	_, cfgErr := os.Stat(agentConfigPath)
	_, unitErr := os.Stat(agentUnitPath)
	return cfgErr == nil && unitErr == nil
}

// UpdateLocalAgent downloads (or reads from local downloads), SHA-256 verifies, atomically swaps
// `/usr/local/bin/dockhub-agent`, refreshes `/opt/dockhub/downloads`, and restarts `dockhub-agent.service`.
func UpdateLocalAgent(ctx context.Context, opts LocalAgentUpdateOptions) (*LocalAgentUpdateReport, error) {
	arch := strings.TrimSpace(opts.Arch)
	if arch == "" {
		arch = runtime.GOARCH
	}
	if arch != "amd64" && arch != "arm64" {
		return nil, fmt.Errorf("unsupported agent architecture %q", arch)
	}
	repo := strings.TrimSpace(opts.Repo)
	if repo == "" {
		repo = defaultGitHubRepo
	}
	ver := strings.TrimSpace(opts.TargetVersion)
	if ver == "" {
		ver = "latest"
	}
	downloadsDir := strings.TrimSpace(opts.DownloadsDir)
	if downloadsDir == "" {
		downloadsDir = "/opt/dockhub/downloads"
	}
	binPath := strings.TrimSpace(opts.BinaryPath)
	if binPath == "" {
		binPath = defaultAgentBinaryPath
	}
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 120 * time.Second}
	}

	baseURL := strings.TrimRight(strings.TrimSpace(opts.ReleaseBaseURL), "/")
	if baseURL == "" {
		if ver == "latest" {
			baseURL = fmt.Sprintf("https://github.com/%s/releases/latest/download", repo)
		} else {
			baseURL = fmt.Sprintf("https://github.com/%s/releases/download/%s", repo, ver)
		}
	}

	artifactName := fmt.Sprintf("dockhub-agent-linux-%s", arch)
	payload, expectedSHA, source, err := fetchVerifiedAgentBytes(ctx, client, baseURL, downloadsDir, artifactName)
	if err != nil {
		return nil, err
	}

	// Keep /opt/dockhub/downloads in sync so remote worker upgrades also see the updated binary.
	if mkErr := os.MkdirAll(downloadsDir, 0o755); mkErr == nil {
		dlPath := filepath.Join(downloadsDir, artifactName)
		_ = writeAtomic(dlPath, payload, 0o755)
		_ = writeAtomic(dlPath+".sha256", []byte(fmt.Sprintf("%s  %s\n", expectedSHA, artifactName)), 0o644)
		updateLatestManifest(downloadsDir, ver, arch, artifactName, expectedSHA)
	}

	// Preserve previous binary for break-glass rollback.
	if prevBytes, readErr := os.ReadFile(binPath); readErr == nil && len(prevBytes) > 0 {
		_ = writeAtomic(binPath+".prev", prevBytes, 0o755)
	}

	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		return nil, fmt.Errorf("create binary directory: %w", err)
	}
	if err := writeAtomic(binPath, payload, 0o755); err != nil {
		return nil, fmt.Errorf("install %s: %w", binPath, err)
	}

	restartFn := opts.RestartService
	if restartFn == nil {
		restartFn = func(c context.Context) error {
			return exec.CommandContext(c, "systemctl", "restart", "dockhub-agent.service").Run()
		}
	}
	if err := restartFn(ctx); err != nil {
		return nil, fmt.Errorf("restart dockhub-agent.service: %w", err)
	}

	return &LocalAgentUpdateReport{
		Source:     source,
		Version:    ver,
		Arch:       arch,
		SHA256:     expectedSHA,
		BinaryPath: binPath,
		Restarted:  true,
	}, nil
}

func fetchVerifiedAgentBytes(
	ctx context.Context,
	client *http.Client,
	baseURL, downloadsDir, artifactName string,
) (payload []byte, shaHex string, source string, err error) {
	checksumBytes, remoteErr := httpGetBytes(ctx, client, baseURL+"/checksums.txt", 1<<20)
	if remoteErr == nil {
		expected := lookupChecksum(string(checksumBytes), artifactName)
		if expected == "" {
			return nil, "", "", fmt.Errorf("%s not listed in remote checksums.txt", artifactName)
		}
		binBytes, binErr := httpGetBytes(ctx, client, baseURL+"/"+artifactName, maxLocalAgentBytes)
		if binErr != nil {
			return nil, "", "", fmt.Errorf("download %s: %w", artifactName, binErr)
		}
		if len(binBytes) == 0 {
			return nil, "", "", fmt.Errorf("downloaded %s is empty", artifactName)
		}
		if err := VerifySHA256(binBytes, expected); err != nil {
			return nil, "", "", err
		}
		return binBytes, expected, "release", nil
	}

	// Fallback to locally staged & checksummed binary in /opt/dockhub/downloads (e.g., staging builds).
	localBinPath := filepath.Join(downloadsDir, artifactName)
	localShaPath := localBinPath + ".sha256"
	rawSha, shaErr := os.ReadFile(localShaPath)
	if shaErr != nil {
		return nil, "", "", fmt.Errorf("fetch release checksums failed (%w) and no local %s found", remoteErr, localShaPath)
	}
	expected := strings.ToLower(strings.Fields(string(rawSha))[0])
	if len(expected) != 64 {
		return nil, "", "", fmt.Errorf("invalid local checksum in %s", localShaPath)
	}
	binBytes, readErr := os.ReadFile(localBinPath)
	if readErr != nil {
		return nil, "", "", fmt.Errorf("read local agent binary %s: %w", localBinPath, readErr)
	}
	if err := VerifySHA256(binBytes, expected); err != nil {
		return nil, "", "", err
	}
	sum := sha256.Sum256(binBytes)
	return binBytes, hex.EncodeToString(sum[:]), "local_downloads", nil
}

func httpGetBytes(ctx context.Context, client *http.Client, rawURL string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s returned HTTP %d", rawURL, resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("downloaded file exceeds size limit")
	}
	return data, nil
}

func lookupChecksum(checksumsText, filename string) string {
	for _, line := range strings.Split(checksumsText, "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) < 2 {
			continue
		}
		target := strings.TrimPrefix(fields[1], "*")
		if target == filename {
			return strings.ToLower(fields[0])
		}
	}
	return ""
}

func updateLatestManifest(downloadsDir, ver, arch, filename, shaHex string) {
	manifestPath := filepath.Join(downloadsDir, "latest.json")
	type artEntry struct {
		Filename string `json:"filename"`
		SHA256   string `json:"sha256"`
	}
	type manifest struct {
		Version   string              `json:"version"`
		Commit    string              `json:"commit"`
		BuiltAt   string              `json:"built_at"`
		Artifacts map[string]artEntry `json:"artifacts"`
	}
	m := manifest{
		Artifacts: map[string]artEntry{},
	}
	if raw, err := os.ReadFile(manifestPath); err == nil {
		_ = json.Unmarshal(raw, &m)
		if m.Artifacts == nil {
			m.Artifacts = map[string]artEntry{}
		}
	}
	m.Version = ver
	m.BuiltAt = time.Now().UTC().Format(time.RFC3339)
	m.Artifacts[arch] = artEntry{Filename: filename, SHA256: shaHex}
	if encoded, err := json.MarshalIndent(m, "", "  "); err == nil {
		_ = writeAtomic(manifestPath, append(encoded, '\n'), 0o644)
	}
}
