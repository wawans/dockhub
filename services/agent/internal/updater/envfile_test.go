package updater_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/updater"
)

func TestEnvFileSetReadAndCopyPreservePermissions(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	envPath := filepath.Join(dir, ".env")
	if err := os.WriteFile(envPath, []byte("APP_ENV=production\nDOCKHUB_VERSION=v1.0.0\nDB_USERNAME=dockhub\n"), 0o600); err != nil {
		t.Fatalf("seed .env: %v", err)
	}

	prev, err := updater.SetEnvKey(envPath, "DOCKHUB_VERSION", "v1.0.1")
	if err != nil {
		t.Fatalf("SetEnvKey failed: %v", err)
	}
	if prev != "v1.0.0" {
		t.Fatalf("prev = %q, want v1.0.0", prev)
	}
	if got := updater.ReadEnvKey(envPath, "DOCKHUB_VERSION", ""); got != "v1.0.1" {
		t.Fatalf("ReadEnvKey = %q, want v1.0.1", got)
	}

	st, err := os.Stat(envPath)
	if err != nil {
		t.Fatalf("stat .env: %v", err)
	}
	if st.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %04o, want 0600", st.Mode().Perm())
	}

	bakPath := filepath.Join(dir, "backups", ".env.bak")
	if err := updater.CopyFile(envPath, bakPath, 0o600); err != nil {
		t.Fatalf("CopyFile failed: %v", err)
	}
	if got := updater.ReadEnvKey(bakPath, "DB_USERNAME", ""); got != "dockhub" {
		t.Fatalf("backup DB_USERNAME = %q, want dockhub", got)
	}
}
