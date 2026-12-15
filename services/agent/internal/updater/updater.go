// Package updater implements the 6-step Control Plane self-updater (`dockhub server update`)
// with official SHA-256 verification, pre-flight checks, DB snapshot, healthcheck, and auto-rollback.
package updater

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

// Hooks abstracts each step of the 6-step update pipeline for deterministic testing and CLI execution.
type Hooks struct {
	PreFlightCheck  func(ctx context.Context) error
	DownloadRelease func(ctx context.Context, version string) (payload []byte, expectedSHA256 string, err error)
	SnapshotState   func(ctx context.Context) (snapshotID string, err error)
	ApplyUpdate     func(ctx context.Context, version string) error
	VerifyHealth    func(ctx context.Context) error
	Rollback        func(ctx context.Context, snapshotID string) error
}

// Report captures the executed steps and rollback outcome of a Control Plane update.
type Report struct {
	TargetVersion string
	Steps         []string
	RolledBack    bool
	SnapshotID    string
}

// VerifySHA256 checks payload against an expected lowercase hex SHA-256 checksum.
func VerifySHA256(payload []byte, expectedHex string) error {
	sum := sha256.Sum256(payload)
	actual := hex.EncodeToString(sum[:])
	if !strings.EqualFold(actual, strings.TrimSpace(expectedHex)) {
		return fmt.Errorf("sha256 mismatch: got %s, expected %s", actual, expectedHex)
	}
	return nil
}

// Run executes the mandatory 6-step self-update flow and triggers automatic rollback if apply or healthcheck fails.
func Run(ctx context.Context, targetVersion string, h Hooks) (Report, error) {
	rep := Report{TargetVersion: targetVersion}
	if strings.TrimSpace(targetVersion) == "" {
		return rep, errors.New("target version is required")
	}

	// Step 1: Pre-Flight Check (disk space, DB health, docker daemon)
	rep.Steps = append(rep.Steps, "1.pre_flight_check")
	if h.PreFlightCheck != nil {
		if err := h.PreFlightCheck(ctx); err != nil {
			return rep, fmt.Errorf("pre-flight check failed: %w", err)
		}
	}

	// Step 2: Download & SHA-256 Checksum Verification
	rep.Steps = append(rep.Steps, "2.verify_sha256")
	if h.DownloadRelease != nil {
		payload, expectedSHA, err := h.DownloadRelease(ctx, targetVersion)
		if err != nil {
			return rep, fmt.Errorf("download release failed: %w", err)
		}
		if err := VerifySHA256(payload, expectedSHA); err != nil {
			return rep, err
		}
	}

	// Step 3: Snapshot PostgreSQL + .env before modifying containers
	rep.Steps = append(rep.Steps, "3.snapshot_state")
	if h.SnapshotState != nil {
		snapID, err := h.SnapshotState(ctx)
		if err != nil {
			return rep, fmt.Errorf("snapshot state failed: %w", err)
		}
		rep.SnapshotID = snapID
	}

	// Step 4: Pull & Recreate Control Plane containers
	rep.Steps = append(rep.Steps, "4.apply_update")
	if h.ApplyUpdate != nil {
		if err := h.ApplyUpdate(ctx, targetVersion); err != nil {
			return triggerRollback(ctx, rep, h, fmt.Errorf("apply update failed: %w", err))
		}
	}

	// Step 5: Post-Update /api/v1/health Verification
	rep.Steps = append(rep.Steps, "5.verify_health")
	if h.VerifyHealth != nil {
		if err := h.VerifyHealth(ctx); err != nil {
			return triggerRollback(ctx, rep, h, fmt.Errorf("post-update health check failed: %w", err))
		}
	}

	// Step 6: Complete
	rep.Steps = append(rep.Steps, "6.completed")
	return rep, nil
}

func triggerRollback(ctx context.Context, rep Report, h Hooks, cause error) (Report, error) {
	rep.Steps = append(rep.Steps, "6.auto_rollback")
	if h.Rollback != nil {
		if rbErr := h.Rollback(ctx, rep.SnapshotID); rbErr != nil {
			return rep, fmt.Errorf("%w (rollback also failed: %w)", cause, rbErr)
		}
		rep.RolledBack = true
	}
	return rep, cause
}
