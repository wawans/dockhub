package backup

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/wawans/dockhub/services/agent/internal/redactor"
)

// DefaultResticImage is the pinned official Restic Docker image used when host restic is absent.
const DefaultResticImage = "restic/restic:0.17.3"

// ResticSpec configures a Restic backup, restore, or prune operation against an S3 repository.
type ResticSpec struct {
	EndpointURL string
	Region      string
	Bucket      string
	RepoPath    string // e.g. "prod/dockhub/restic/<policy_id>"
	AccessKey   string
	SecretKey   string
	Password    string
	VolumeName  string // Docker named volume (preferred for container fallback)
	VolumePath  string // Host mountpoint path (used when host restic binary is available)
	SnapshotID  string // Specific Restic snapshot ID for restore or forget
}

// ResticBackupResult captures real metrics parsed from `restic backup --json`.
type ResticBackupResult struct {
	SnapshotID          string
	TotalBytesProcessed int64
	DataAdded           int64
	BytesUploaded       int64
	ChecksumSHA         string
	RuntimeMode         string // "host" | "docker"
}

// BuildResticRepoURL constructs a clean s3: repository URL for Restic without duplicate slashes.
func BuildResticRepoURL(endpointURL, bucket, repoPath string) (string, error) {
	ep := strings.TrimRight(strings.TrimSpace(endpointURL), "/")
	b := strings.Trim(strings.TrimSpace(bucket), "/")
	p := strings.Trim(strings.TrimSpace(repoPath), "/")
	if ep == "" || b == "" {
		return "", errors.New("s3 endpoint and bucket are required for restic repository")
	}
	if p == "" {
		return fmt.Sprintf("s3:%s/%s", ep, b), nil
	}
	return fmt.Sprintf("s3:%s/%s/%s", ep, b, p), nil
}

// HasHostRestic reports whether the `restic` binary is installed in $PATH on the worker host.
func HasHostRestic() bool {
	_, err := exec.LookPath("restic")
	return err == nil
}

// ParseResticSummary extracts the final JSON summary event from `restic backup --json` output.
func ParseResticSummary(raw string) (snapshotID string, totalBytes int64, dataAdded int64, ok bool) {
	type summaryMsg struct {
		MessageType         string `json:"message_type"`
		SnapshotID          string `json:"snapshot_id"`
		TotalBytesProcessed int64  `json:"total_bytes_processed"`
		DataAdded           int64  `json:"data_added"`
	}
	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var msg summaryMsg
		if err := json.Unmarshal([]byte(trimmed), &msg); err != nil {
			continue
		}
		if msg.MessageType == "summary" && strings.TrimSpace(msg.SnapshotID) != "" {
			return strings.TrimSpace(msg.SnapshotID), msg.TotalBytesProcessed, msg.DataAdded, true
		}
	}
	return "", 0, 0, false
}

// ParseResticSnapshotFirstPath extracts the root backed-up path of a snapshot from `restic snapshots <id> --json`.
func ParseResticSnapshotFirstPath(raw string) string {
	type snapInfo struct {
		Paths []string `json:"paths"`
	}
	var snaps []snapInfo
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &snaps); err != nil || len(snaps) == 0 {
		return ""
	}
	if len(snaps[0].Paths) == 0 {
		return ""
	}
	return strings.TrimSpace(snaps[0].Paths[0])
}

// BuildResticDockerArgs constructs safe argument slices for running Restic inside an ephemeral container.
func BuildResticDockerArgs(envFile, mountSpec string, resticArgs ...string) []string {
	args := []string{"run", "--rm", "--env-file", envFile}
	if strings.TrimSpace(mountSpec) != "" {
		args = append(args, "-v", mountSpec)
	}
	args = append(args, DefaultResticImage)
	args = append(args, resticArgs...)
	return args
}

// RunResticBackup initializes the S3 repository if needed and runs an encrypted Restic volume backup.
func RunResticBackup(ctx context.Context, spec ResticSpec) (ResticBackupResult, error) {
	if strings.TrimSpace(spec.Password) == "" {
		return ResticBackupResult{}, errors.New("restic encryption passphrase is required for volume backups")
	}
	repoURL, err := BuildResticRepoURL(spec.EndpointURL, spec.Bucket, spec.RepoPath)
	if err != nil {
		return ResticBackupResult{}, err
	}
	scrubber := redactor.New(spec.SecretKey, spec.AccessKey, spec.Password)
	useHost := HasHostRestic()

	// 1. Validate source path / volume
	sourceRef := ""
	mountSpec := ""
	if useHost {
		volPath := strings.TrimSpace(spec.VolumePath)
		if volPath == "" && strings.TrimSpace(spec.VolumeName) != "" {
			volPath = filepath.Join("/var/lib/docker/volumes", strings.TrimSpace(spec.VolumeName), "_data")
		}
		if volPath == "" || strings.HasPrefix(volPath, "-") {
			return ResticBackupResult{}, errors.New("invalid volume path")
		}
		if _, statErr := os.Stat(volPath); statErr != nil {
			return ResticBackupResult{}, fmt.Errorf("volume path %q is not accessible on worker: %w", volPath, statErr)
		}
		sourceRef = volPath
	} else {
		volName := strings.TrimSpace(spec.VolumeName)
		volPath := strings.TrimSpace(spec.VolumePath)
		switch {
		case volName != "" && !strings.HasPrefix(volName, "-"):
			mountSpec = volName + ":/backup-source:ro"
		case volPath != "" && !strings.HasPrefix(volPath, "-"):
			mountSpec = volPath + ":/backup-source:ro"
		default:
			return ResticBackupResult{}, errors.New("volume name or mountpoint is required")
		}
		sourceRef = "/backup-source"
	}

	envPairs := buildResticEnvPairs(spec, repoURL)

	// 2. Ensure repository is initialized (check `cat config`, init only if missing)
	if _, catErr := execRestic(ctx, useHost, envPairs, "", "cat", "config"); catErr != nil {
		initOut, initErr := execRestic(ctx, useHost, envPairs, "", "init")
		if initErr != nil {
			// If another concurrent run initialized it simultaneously, verify `cat config` succeeds.
			if _, recheckErr := execRestic(ctx, useHost, envPairs, "", "cat", "config"); recheckErr != nil {
				return ResticBackupResult{}, formatResticErr("restic init failed", initErr, initOut, scrubber)
			}
		}
	}

	// 3. Execute backup with JSON summary output
	out, runErr := execRestic(ctx, useHost, envPairs, mountSpec, "backup", "--json", sourceRef)
	if runErr != nil {
		return ResticBackupResult{}, formatResticErr("restic backup failed", runErr, out, scrubber)
	}

	snapID, totalBytes, dataAdded, ok := ParseResticSummary(out)
	if !ok {
		return ResticBackupResult{}, fmt.Errorf("restic backup completed but did not return a snapshot summary: %s", scrubber.Scrub(strings.TrimSpace(out)))
	}

	// For incremental deduplicated snapshots, data_added can be small/0 while total_bytes_processed > 0.
	reportedBytes := totalBytes
	if reportedBytes <= 0 {
		reportedBytes = dataAdded
	}
	if reportedBytes <= 0 {
		reportedBytes = 1
	}

	sumHash := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%d:%d", repoURL, snapID, totalBytes, dataAdded)))
	mode := "docker"
	if useHost {
		mode = "host"
	}

	return ResticBackupResult{
		SnapshotID:          snapID,
		TotalBytesProcessed: totalBytes,
		DataAdded:           dataAdded,
		BytesUploaded:       reportedBytes,
		ChecksumSHA:         hex.EncodeToString(sumHash[:]),
		RuntimeMode:         mode,
	}, nil
}

// RunResticRestore restores a specific Restic snapshot back into the target Docker volume.
func RunResticRestore(ctx context.Context, spec ResticSpec) error {
	if strings.TrimSpace(spec.Password) == "" {
		return errors.New("restic encryption passphrase is required to restore volume backup")
	}
	repoURL, err := BuildResticRepoURL(spec.EndpointURL, spec.Bucket, spec.RepoPath)
	if err != nil {
		return err
	}
	scrubber := redactor.New(spec.SecretKey, spec.AccessKey, spec.Password)
	useHost := HasHostRestic()

	snapRef := strings.TrimSpace(spec.SnapshotID)
	if snapRef == "" {
		snapRef = "latest"
	}
	if strings.HasPrefix(snapRef, "-") {
		return errors.New("invalid restic snapshot id")
	}

	envPairs := buildResticEnvPairs(spec, repoURL)

	// Inspect the snapshot's original root path so we restore contents directly into the volume root
	// regardless of whether the backup was taken in host mode or container mode.
	restoreSource := snapRef
	if snapJSON, snapErr := execRestic(ctx, useHost, envPairs, "", "snapshots", snapRef, "--json"); snapErr == nil {
		if rootPath := ParseResticSnapshotFirstPath(snapJSON); rootPath != "" && !strings.HasPrefix(rootPath, "-") {
			restoreSource = snapRef + ":" + rootPath
		}
	}

	mountSpec := ""
	targetDir := ""
	if useHost {
		targetDir = strings.TrimSpace(spec.VolumePath)
		if targetDir == "" && strings.TrimSpace(spec.VolumeName) != "" {
			targetDir = filepath.Join("/var/lib/docker/volumes", strings.TrimSpace(spec.VolumeName), "_data")
		}
		if targetDir == "" || strings.HasPrefix(targetDir, "-") {
			return errors.New("invalid volume restore path")
		}
	} else {
		volName := strings.TrimSpace(spec.VolumeName)
		volPath := strings.TrimSpace(spec.VolumePath)
		switch {
		case volName != "" && !strings.HasPrefix(volName, "-"):
			mountSpec = volName + ":/restore-target"
		case volPath != "" && !strings.HasPrefix(volPath, "-"):
			mountSpec = volPath + ":/restore-target"
		default:
			return errors.New("volume name or mountpoint is required for restore")
		}
		targetDir = "/restore-target"
	}

	out, runErr := execRestic(ctx, useHost, envPairs, mountSpec, "restore", restoreSource, "--target", targetDir)
	if runErr != nil {
		return formatResticErr("restic restore failed", runErr, out, scrubber)
	}
	return nil
}

// ForgetResticSnapshot removes a single snapshot ID from the Restic repository and prunes unreferenced data.
func ForgetResticSnapshot(ctx context.Context, spec ResticSpec) error {
	if strings.TrimSpace(spec.Password) == "" {
		return errors.New("restic encryption passphrase is required")
	}
	snapID := strings.TrimSpace(spec.SnapshotID)
	if snapID == "" || strings.HasPrefix(snapID, "-") {
		return errors.New("invalid restic snapshot id")
	}
	repoURL, err := BuildResticRepoURL(spec.EndpointURL, spec.Bucket, spec.RepoPath)
	if err != nil {
		return err
	}
	scrubber := redactor.New(spec.SecretKey, spec.AccessKey, spec.Password)
	envPairs := buildResticEnvPairs(spec, repoURL)

	out, runErr := execRestic(ctx, HasHostRestic(), envPairs, "", "forget", snapID, "--prune")
	if runErr != nil {
		return formatResticErr("restic forget failed", runErr, out, scrubber)
	}
	return nil
}

// PruneResticGFS applies GFS retention pruning inside Restic (called strictly after a verified backup).
func PruneResticGFS(ctx context.Context, spec ResticSpec, keepDaily, keepWeekly, keepMonthly int) error {
	if strings.TrimSpace(spec.Password) == "" {
		return errors.New("restic encryption passphrase is required")
	}
	repoURL, err := BuildResticRepoURL(spec.EndpointURL, spec.Bucket, spec.RepoPath)
	if err != nil {
		return err
	}
	scrubber := redactor.New(spec.SecretKey, spec.AccessKey, spec.Password)
	envPairs := buildResticEnvPairs(spec, repoURL)

	args := []string{"forget", "--prune"}
	if keepDaily > 0 {
		args = append(args, "--keep-daily", strconv.Itoa(keepDaily))
	}
	if keepWeekly > 0 {
		args = append(args, "--keep-weekly", strconv.Itoa(keepWeekly))
	}
	if keepMonthly > 0 {
		args = append(args, "--keep-monthly", strconv.Itoa(keepMonthly))
	}
	if len(args) == 2 {
		args = append(args, "--keep-last", "1")
	}

	out, runErr := execRestic(ctx, HasHostRestic(), envPairs, "", args...)
	if runErr != nil {
		return formatResticErr("restic gfs prune failed", runErr, out, scrubber)
	}
	return nil
}

func buildResticEnvPairs(spec ResticSpec, repoURL string) []string {
	region := strings.TrimSpace(spec.Region)
	if region == "" {
		region = "us-east-1"
	}
	sanitize := func(v string) string {
		v = strings.ReplaceAll(v, "\r", "")
		v = strings.ReplaceAll(v, "\n", "")
		return v
	}
	return []string{
		"AWS_ACCESS_KEY_ID=" + sanitize(spec.AccessKey),
		"AWS_SECRET_ACCESS_KEY=" + sanitize(spec.SecretKey),
		"AWS_DEFAULT_REGION=" + sanitize(region),
		"RESTIC_PASSWORD=" + sanitize(spec.Password),
		"RESTIC_REPOSITORY=" + sanitize(repoURL),
		"RESTIC_CACHE_DIR=/tmp/dockhub-restic-cache",
	}
}

func execRestic(ctx context.Context, useHost bool, envPairs []string, mountSpec string, resticArgs ...string) (string, error) {
	if useHost {
		cmd := exec.CommandContext(ctx, "restic", resticArgs...)
		cmd.Env = append(os.Environ(), envPairs...)
		var buf bytes.Buffer
		cmd.Stdout = &buf
		cmd.Stderr = &buf
		err := cmd.Run()
		return buf.String(), err
	}

	// Ephemeral 0600 env file in temp dir, always removed before returning (Invariant #7: never persist S3 secrets on worker disk).
	tmpFile, err := os.CreateTemp("", "dockhub-restic-*.env")
	if err != nil {
		return "", fmt.Errorf("create ephemeral restic env file: %w", err)
	}
	tmpPath := tmpFile.Name()
	defer func() { _ = os.Remove(tmpPath) }()

	if err := tmpFile.Chmod(0o600); err != nil {
		_ = tmpFile.Close()
		return "", fmt.Errorf("chmod ephemeral restic env file: %w", err)
	}
	if _, err := tmpFile.WriteString(strings.Join(envPairs, "\n") + "\n"); err != nil {
		_ = tmpFile.Close()
		return "", fmt.Errorf("write ephemeral restic env file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return "", err
	}

	dockerArgs := BuildResticDockerArgs(tmpPath, mountSpec, resticArgs...)
	cmd := exec.CommandContext(ctx, "docker", dockerArgs...)
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	runErr := cmd.Run()
	return buf.String(), runErr
}

func formatResticErr(prefix string, runErr error, output string, scrubber *redactor.Redactor) error {
	cleanOut := strings.TrimSpace(scrubber.Scrub(output))
	cleanErr := strings.TrimSpace(scrubber.Scrub(runErr.Error()))
	if cleanOut != "" {
		return fmt.Errorf("%s (%s): %s", prefix, cleanErr, cleanOut)
	}
	return fmt.Errorf("%s: %s", prefix, cleanErr)
}
