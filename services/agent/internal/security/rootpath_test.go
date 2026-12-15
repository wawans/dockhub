package security

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenVolumeRootPreventsEscape(t *testing.T) {
	volDir := t.TempDir()
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(volDir, "hello.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(volDir, "escape-link")); err != nil {
		t.Fatal(err)
	}

	root, err := OpenVolumeRoot(volDir)
	if err != nil {
		t.Fatalf("OpenVolumeRoot failed: %v", err)
	}
	defer func() { _ = root.Close() }()

	rel, err := CleanRelativePath("/hello.txt")
	if err != nil {
		t.Fatalf("CleanRelativePath failed: %v", err)
	}
	f, err := root.Open(rel)
	if err != nil {
		t.Fatalf("expected hello.txt to open cleanly: %v", err)
	}
	_ = f.Close()

	if _, err := root.Open("escape-link"); err == nil {
		t.Fatal("expected symlink escape outside volume root to be rejected by os.Root")
	}
	if _, err := root.Open("../secret.txt"); err == nil {
		t.Fatal("expected parent directory traversal to be rejected by os.Root")
	}
}
