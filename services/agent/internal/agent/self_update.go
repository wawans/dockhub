package agent

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/version"
)

const maxAgentBinaryBytes = 128 << 20 // 128 MiB hard cap

// SelfUpdateRequest describes a remote agent binary upgrade dispatched by the Control Plane.
type SelfUpdateRequest struct {
	DownloadURL    string `json:"download_url"`
	ExpectedSHA256 string `json:"sha256"`
	TargetVersion  string `json:"target_version"`
}

// SelfUpdateResult reports the outcome of an atomic binary swap prior to systemd restart.
type SelfUpdateResult struct {
	PreviousVersion string `json:"previous_version"`
	TargetVersion   string `json:"target_version"`
	SHA256          string `json:"sha256"`
	BinaryPath      string `json:"binary_path"`
	BytesWritten    int64  `json:"bytes_written"`
}

// ValidateSelfUpdateURL ensures the binary download URL uses HTTPS (or loopback HTTP for tests).
func ValidateSelfUpdateURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, errors.New("download_url is required")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return nil, fmt.Errorf("invalid download_url: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	switch scheme {
	case "https":
		if host == "" {
			return nil, errors.New("download_url host is empty")
		}
		return parsed, nil
	case "http":
		if host == "127.0.0.1" || host == "localhost" || host == "::1" {
			return parsed, nil
		}
		return nil, errors.New("insecure http download_url is only allowed for loopback tests; use https")
	default:
		return nil, fmt.Errorf("unsupported download_url scheme %q", parsed.Scheme)
	}
}

// PerformSelfUpdate downloads the replacement dockhub-agent binary, verifies its SHA-256 digest,
// backs up the previous executable, and atomically swaps it into place.
func PerformSelfUpdate(ctx context.Context, req SelfUpdateRequest, targetBinaryPath string) (*SelfUpdateResult, error) {
	parsedURL, err := ValidateSelfUpdateURL(req.DownloadURL)
	if err != nil {
		return nil, err
	}
	expectedHash := strings.ToLower(strings.TrimSpace(req.ExpectedSHA256))
	if len(expectedHash) != 64 {
		return nil, errors.New("sha256 must be a 64-character hex digest")
	}
	if _, err := hex.DecodeString(expectedHash); err != nil {
		return nil, fmt.Errorf("invalid sha256 hex: %w", err)
	}
	if strings.TrimSpace(targetBinaryPath) == "" {
		return nil, errors.New("target binary path is required")
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, parsedURL.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("build download request: %w", err)
	}
	httpReq.Header.Set("User-Agent", "dockhub-agent/"+version.Version)

	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("download agent binary: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("download agent binary returned HTTP %d", resp.StatusCode)
	}

	dir := filepath.Dir(targetBinaryPath)
	tmpFile, err := os.CreateTemp(dir, ".dockhub-agent-upgrade-*.tmp")
	if err != nil {
		return nil, fmt.Errorf("create temp binary in %s: %w", dir, err)
	}
	tmpPath := tmpFile.Name()
	cleanupTmp := true
	defer func() {
		_ = tmpFile.Close()
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	hasher := sha256.New()
	limited := io.LimitReader(resp.Body, maxAgentBinaryBytes+1)
	written, err := io.Copy(io.MultiWriter(tmpFile, hasher), limited)
	if err != nil {
		return nil, fmt.Errorf("stream downloaded binary: %w", err)
	}
	if written == 0 {
		return nil, errors.New("downloaded agent binary is empty")
	}
	if written > maxAgentBinaryBytes {
		return nil, fmt.Errorf("downloaded agent binary exceeds %d byte limit", maxAgentBinaryBytes)
	}

	actualHash := hex.EncodeToString(hasher.Sum(nil))
	if actualHash != expectedHash {
		return nil, fmt.Errorf("sha256 checksum mismatch: expected %s, got %s", expectedHash, actualHash)
	}

	if err := tmpFile.Chmod(0o755); err != nil {
		return nil, fmt.Errorf("chmod replacement binary: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		return nil, fmt.Errorf("sync replacement binary: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return nil, fmt.Errorf("close replacement binary: %w", err)
	}

	// Keep a backup copy of the previous binary for break-glass rollback.
	if prevBytes, readErr := os.ReadFile(targetBinaryPath); readErr == nil && len(prevBytes) > 0 {
		_ = os.WriteFile(targetBinaryPath+".prev", prevBytes, 0o755)
	}

	if err := os.Rename(tmpPath, targetBinaryPath); err != nil {
		return nil, fmt.Errorf("atomic swap into %s: %w", targetBinaryPath, err)
	}
	cleanupTmp = false

	return &SelfUpdateResult{
		PreviousVersion: version.Version,
		TargetVersion:   strings.TrimSpace(req.TargetVersion),
		SHA256:          actualHash,
		BinaryPath:      targetBinaryPath,
		BytesWritten:    written,
	}, nil
}
