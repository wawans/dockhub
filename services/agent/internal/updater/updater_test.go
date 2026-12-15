package updater_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/updater"
)

func TestSixStepUpdaterSuccessChecksumFailureAndAutoRollback(t *testing.T) {
	t.Parallel()

	artifact := []byte("dockhub-release-bundle-v1.1.0")
	sum := sha256.Sum256(artifact)
	validHex := hex.EncodeToString(sum[:])

	// 1. Happy path completes all 6 steps without rollback
	rep, err := updater.Run(context.Background(), "v1.1.0", updater.Hooks{
		PreFlightCheck: func(_ context.Context) error { return nil },
		DownloadRelease: func(_ context.Context, _ string) ([]byte, string, error) {
			return artifact, validHex, nil
		},
		SnapshotState: func(_ context.Context) (string, error) { return "snap-01", nil },
		ApplyUpdate:   func(_ context.Context, _ string) error { return nil },
		VerifyHealth:  func(_ context.Context) error { return nil },
	})
	if err != nil || rep.RolledBack || len(rep.Steps) != 6 {
		t.Fatalf("unexpected happy path report=%+v err=%v", rep, err)
	}

	// 2. Bad SHA-256 stops at step 2 BEFORE touching containers
	applyCalled := false
	_, err = updater.Run(context.Background(), "v1.1.0", updater.Hooks{
		DownloadRelease: func(_ context.Context, _ string) ([]byte, string, error) {
			return artifact, "0000badchecksum", nil
		},
		ApplyUpdate: func(_ context.Context, _ string) error {
			applyCalled = true
			return nil
		},
	})
	if err == nil || applyCalled {
		t.Fatalf("bad SHA-256 must abort before apply: err=%v applyCalled=%v", err, applyCalled)
	}

	// 3. Post-update health failure triggers automatic rollback with snapshot ID
	var rolledSnap string
	rep, err = updater.Run(context.Background(), "v1.1.0", updater.Hooks{
		SnapshotState: func(_ context.Context) (string, error) { return "snap-99", nil },
		ApplyUpdate:   func(_ context.Context, _ string) error { return nil },
		VerifyHealth:  func(_ context.Context) error { return errors.New("503 unhealthy") },
		Rollback: func(_ context.Context, snapID string) error {
			rolledSnap = snapID
			return nil
		},
	})
	if err == nil || !rep.RolledBack || rolledSnap != "snap-99" {
		t.Fatalf("expected auto-rollback to snap-99, got report=%+v rolledSnap=%q err=%v", rep, rolledSnap, err)
	}
}
