package dockerops_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/dockerops"
)

func TestVolumeBrowserConfinedOperationsAndSymlinkEscapeGuard(t *testing.T) {
	t.Parallel()

	volRoot := t.TempDir()
	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("host-secret"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}

	// Create symlink inside volume attempting to escape to host file
	if err := os.Symlink(outsideFile, filepath.Join(volRoot, "escape-link")); err != nil {
		t.Fatalf("create symlink: %v", err)
	}

	// 1. mkdir + upload + list + download + rename + delete inside confined volume root
	if err := dockerops.MutateVolumeFile(volRoot, "mkdir", "/uploads/2026", ""); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	if err := dockerops.WriteVolumeFile(volRoot, "/uploads/2026/invoice.txt", []byte("paid-100")); err != nil {
		t.Fatalf("write failed: %v", err)
	}

	entries, err := dockerops.ListVolumeFiles(volRoot, "/uploads/2026")
	if err != nil {
		t.Fatalf("list failed: %v", err)
	}
	if len(entries) != 1 || entries[0].Name != "invoice.txt" || entries[0].Kind != "file" {
		t.Fatalf("unexpected entries: %+v", entries)
	}

	data, err := dockerops.ReadVolumeFile(volRoot, "/uploads/2026/invoice.txt", 1024)
	if err != nil || string(data) != "paid-100" {
		t.Fatalf("read returned (%q, %v), want paid-100", string(data), err)
	}

	if err := dockerops.MutateVolumeFile(volRoot, "rename", "/uploads/2026/invoice.txt", "/uploads/2026/receipt.txt"); err != nil {
		t.Fatalf("rename failed: %v", err)
	}
	if err := dockerops.MutateVolumeFile(volRoot, "delete", "/uploads/2026/receipt.txt", ""); err != nil {
		t.Fatalf("delete failed: %v", err)
	}

	// 2. Symlink escape MUST be blocked by Go 1.24 os.Root
	if _, err := dockerops.ReadVolumeFile(volRoot, "/escape-link", 1024); err == nil {
		t.Fatalf("expected os.Root to block reading symlink escaping volume mountpoint")
	}

	// 3. Cannot delete volume root
	if err := dockerops.MutateVolumeFile(volRoot, "delete", "/", ""); err == nil {
		t.Fatalf("expected error deleting volume root")
	}
}
