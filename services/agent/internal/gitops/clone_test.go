package gitops

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateRepoURL(t *testing.T) {
	t.Parallel()

	valid := []string{
		"https://github.com/acme-org/demo-monitor.git",
		"http://gitea.local:3000/org/app.git",
		"ssh://git@gitlab.example.com:2222/team/api.git",
		"git@github.com:acme-org/demo-monitor.git",
	}
	for _, u := range valid {
		if _, err := ValidateRepoURL(u); err != nil {
			t.Errorf("ValidateRepoURL(%q) unexpected error: %v", u, err)
		}
	}

	invalid := []string{
		"",
		"-u/bin/sh",
		"ext::sh -c whoami",
		"file:///etc/passwd",
		"ftp://example.com/repo.git",
	}
	for _, u := range invalid {
		if _, err := ValidateRepoURL(u); err == nil {
			t.Errorf("ValidateRepoURL(%q) expected error, got nil", u)
		}
	}
}

func TestBuildCloneAuthEnvHTTPSAndSSH(t *testing.T) {
	t.Parallel()

	httpsEnv, cleanupHTTPS, err := BuildCloneAuthEnv("https://github.com/acme-org/demo-monitor.git", "ghs_test_secret_token", "")
	if err != nil {
		t.Fatalf("BuildCloneAuthEnv HTTPS failed: %v", err)
	}
	joinedHTTPS := strings.Join(httpsEnv, "\n")
	if !strings.Contains(joinedHTTPS, "GIT_ASKPASS=") || !strings.Contains(joinedHTTPS, "DOCKHUB_GIT_TOKEN=ghs_test_secret_token") {
		t.Fatalf("expected GIT_ASKPASS and token env, got: %s", joinedHTTPS)
	}
	cleanupHTTPS()

	sshEnv, cleanupSSH, err := BuildCloneAuthEnv("git@github.com:acme-org/demo-monitor.git", "", "-----BEGIN OPENSSH PRIVATE KEY-----\ntestkey\n-----END OPENSSH PRIVATE KEY-----")
	if err != nil {
		t.Fatalf("BuildCloneAuthEnv SSH failed: %v", err)
	}
	var sshCmd string
	for _, kv := range sshEnv {
		if strings.HasPrefix(kv, "GIT_SSH_COMMAND=") {
			sshCmd = strings.TrimPrefix(kv, "GIT_SSH_COMMAND=")
		}
	}
	if !strings.Contains(sshCmd, "IdentitiesOnly=yes") || !strings.Contains(sshCmd, "StrictHostKeyChecking=accept-new") {
		t.Fatalf("unexpected GIT_SSH_COMMAND: %q", sshCmd)
	}
	// Key file exists while active and is deleted on cleanup.
	parts := strings.Fields(sshCmd)
	if len(parts) < 3 {
		t.Fatalf("expected -i <keyPath> in %q", sshCmd)
	}
	keyPath := parts[2]
	if st, statErr := os.Stat(keyPath); statErr != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 key at %s, err=%v", keyPath, statErr)
	}
	cleanupSSH()
	if _, statErr := os.Stat(keyPath); !os.IsNotExist(statErr) {
		t.Fatalf("expected ephemeral SSH key %s to be deleted after cleanup", keyPath)
	}
}

func TestResolveSubdirAndFile(t *testing.T) {
	t.Parallel()

	repo := t.TempDir()
	sub := filepath.Join(repo, "stacks", "monitoring")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	composeFile := filepath.Join(sub, "compose.yaml")
	if err := os.WriteFile(composeFile, []byte("services: {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	gotRoot, err := ResolveSubdir(repo, "/")
	if err != nil {
		t.Fatalf("ResolveSubdir('/') failed: %v", err)
	}
	if gotRoot == "" {
		t.Fatal("expected non-empty root dir")
	}

	gotSub, err := ResolveSubdir(repo, "/stacks/monitoring")
	if err != nil {
		t.Fatalf("ResolveSubdir('/stacks/monitoring') failed: %v", err)
	}

	if _, err := ResolveSubdir(repo, "../outside"); err == nil {
		t.Fatal("expected traversal error for ../outside")
	}

	resolvedCompose, err := ResolveFileInDir(gotSub, "docker-compose.yml", []string{"compose.yml", "compose.yaml"})
	if err != nil {
		t.Fatalf("ResolveFileInDir fallback failed: %v", err)
	}
	if filepath.Base(resolvedCompose) != "compose.yaml" {
		t.Fatalf("expected compose.yaml fallback, got %s", resolvedCompose)
	}
	if _, err := ResolveFileInDir(gotSub, "../../etc/passwd", nil); err == nil {
		t.Fatal("expected traversal error for ../../etc/passwd")
	}
}
