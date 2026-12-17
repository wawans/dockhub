package updater_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/pem"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/pki"
	"github.com/wawans/dockhub/services/agent/internal/updater"
)

func TestValidateLocalMeshIP(t *testing.T) {
	t.Parallel()

	localIPs := []net.IP{
		net.ParseIP("100.64.0.10"),
		net.ParseIP("10.99.0.1"),
		net.ParseIP("192.168.50.2"),
		net.ParseIP("fd7a:115c:a1e0::1"),
	}

	validCases := []string{
		"100.64.0.10",
		"10.99.0.1",
		"192.168.50.2",
		"fd7a:115c:a1e0::1",
		"[fd7a:115c:a1e0::1]",
	}
	for _, raw := range validCases {
		ip, err := updater.ValidateLocalMeshIP(raw, localIPs)
		if err != nil {
			t.Fatalf("expected valid local mesh IP %q, got error: %v", raw, err)
		}
		if ip == nil {
			t.Fatalf("expected non-nil IP for %q", raw)
		}
	}

	invalidCases := []struct {
		raw     string
		wantSub string
	}{
		{"", "required"},
		{"not-an-ip", "invalid IP"},
		{"0.0.0.0", "unspecified"},
		{"::", "unspecified"},
		{"127.0.0.1", "loopback"},
		{"::1", "loopback"},
		{"8.8.8.8", "public"},
		{"203.0.113.10", "public"},
		{"169.254.169.254", "blocked"},
		{"100.64.0.99", "not assigned"},
		{"172.17.0.1", "not assigned"},
	}
	for _, tc := range invalidCases {
		_, err := updater.ValidateLocalMeshIP(tc.raw, localIPs)
		if err == nil {
			t.Fatalf("expected error for %q, got nil", tc.raw)
		}
		if !strings.Contains(strings.ToLower(err.Error()), strings.ToLower(tc.wantSub)) {
			t.Fatalf("error for %q = %q, want substring %q", tc.raw, err.Error(), tc.wantSub)
		}
	}
}

func TestReissueHubCertKeepsCAAndAddsMeshSAN(t *testing.T) {
	t.Parallel()

	certsDir := filepath.Join(t.TempDir(), "certs")
	if err := os.MkdirAll(certsDir, 0o750); err != nil {
		t.Fatalf("mkdir certs: %v", err)
	}

	ca, err := pki.GenerateCA("Dockhub Internal CA", 3650*24*time.Hour)
	if err != nil {
		t.Fatalf("GenerateCA: %v", err)
	}
	if err := os.WriteFile(filepath.Join(certsDir, "ca.crt"), ca.CertPEM, 0o644); err != nil {
		t.Fatalf("write ca.crt: %v", err)
	}
	if err := os.WriteFile(filepath.Join(certsDir, "ca.key"), ca.KeyPEM, 0o600); err != nil {
		t.Fatalf("write ca.key: %v", err)
	}

	// Issue a local agent client cert BEFORE re-issuing hub cert to confirm CA trust stays intact.
	clientBundle, err := pki.IssueNodeClientCert(ca.CertPEM, ca.KeyPEM, "node-local-01", pki.NodeCertValidity)
	if err != nil {
		t.Fatalf("IssueNodeClientCert: %v", err)
	}

	meshIP := net.ParseIP("100.64.12.34")
	bundle, err := updater.ReissueHubCert(certsDir, meshIP)
	if err != nil {
		t.Fatalf("ReissueHubCert: %v", err)
	}
	if bundle.Serial == "" {
		t.Fatal("expected non-empty cert serial")
	}

	// CA files must remain byte-for-byte identical.
	gotCACrt, _ := os.ReadFile(filepath.Join(certsDir, "ca.crt"))
	gotCAKey, _ := os.ReadFile(filepath.Join(certsDir, "ca.key"))
	if !bytes.Equal(gotCACrt, ca.CertPEM) || !bytes.Equal(gotCAKey, ca.KeyPEM) {
		t.Fatal("ReissueHubCert must never modify ca.crt or ca.key")
	}

	// Check file permissions.
	if st, err := os.Stat(filepath.Join(certsDir, "hub.crt")); err != nil || st.Mode().Perm() != 0o644 {
		t.Fatalf("hub.crt mode = %v err=%v, want 0644", st, err)
	}
	if st, err := os.Stat(filepath.Join(certsDir, "hub.key")); err != nil || st.Mode().Perm() != 0o640 {
		t.Fatalf("hub.key mode = %v err=%v, want 0640", st, err)
	}

	// Verify the new hub cert chains to the original CA and covers BOTH 127.0.0.1 and meshIP.
	caPool := x509.NewCertPool()
	if !caPool.AppendCertsFromPEM(ca.CertPEM) {
		t.Fatal("failed to load CA into pool")
	}
	hubPEM, err := os.ReadFile(filepath.Join(certsDir, "hub.crt"))
	if err != nil {
		t.Fatalf("read hub.crt: %v", err)
	}
	block, _ := pem.Decode(hubPEM)
	if block == nil {
		t.Fatal("failed to decode hub.crt PEM")
	}
	hubCert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatalf("parse hub.crt: %v", err)
	}

	for _, target := range []string{"127.0.0.1", "100.64.12.34", "hub", "localhost"} {
		if _, err := hubCert.Verify(x509.VerifyOptions{
			Roots:     caPool,
			DNSName:   target,
			KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		}); err != nil {
			t.Fatalf("re-issued hub cert failed verification for %q: %v", target, err)
		}
	}

	// Existing local agent client cert still validates against the unchanged CA.
	cBlock, _ := pem.Decode(clientBundle.CertPEM)
	clientCert, err := x509.ParseCertificate(cBlock.Bytes)
	if err != nil {
		t.Fatalf("parse client cert: %v", err)
	}
	if _, err := clientCert.Verify(x509.VerifyOptions{
		Roots:     caPool,
		KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}); err != nil {
		t.Fatalf("existing client cert failed verification after hub cert re-issue: %v", err)
	}
}

func TestEnableMeshUpdatesEnvCertAndHooks(t *testing.T) {
	t.Parallel()

	baseDir := t.TempDir()
	certsDir := filepath.Join(baseDir, "certs")
	if err := os.MkdirAll(certsDir, 0o750); err != nil {
		t.Fatalf("mkdir certs: %v", err)
	}
	ca, err := pki.GenerateCA("Dockhub Test CA", 365*24*time.Hour)
	if err != nil {
		t.Fatalf("GenerateCA: %v", err)
	}
	_ = os.WriteFile(filepath.Join(certsDir, "ca.crt"), ca.CertPEM, 0o644)
	_ = os.WriteFile(filepath.Join(certsDir, "ca.key"), ca.KeyPEM, 0o600)

	envFile := filepath.Join(baseDir, ".env")
	_ = os.WriteFile(envFile, []byte("APP_ENV=production\nCONTROL_PLANE_MESH_IP=127.0.0.1\nDOCKHUB_STANDALONE=1\n"), 0o600)

	composeFile := filepath.Join(baseDir, "docker-compose.prod.yml")
	_ = os.WriteFile(composeFile, []byte("services:\n  hub:\n    ports:\n      - \"127.0.0.1:9443:9443\"\n      - \"${CONTROL_PLANE_MESH_IP:-127.0.0.1}:9443:9443\"\n"), 0o644)

	var steps []string
	var syncedIP, syncedProvider string
	var syncedPort int

	rep, err := updater.EnableMesh(context.Background(), updater.EnableMeshOptions{
		MeshIP:      "100.64.5.9",
		BaseDir:     baseDir,
		ComposeFile: composeFile,
		EnvFile:     envFile,
		LocalIPs:    []net.IP{net.ParseIP("100.64.5.9")},
		RecreateServices: func(_ context.Context) error {
			steps = append(steps, "recreate")
			return nil
		},
		SyncAPI: func(_ context.Context, ip, provider string, port int) (string, error) {
			steps = append(steps, "sync_api")
			syncedIP = ip
			syncedProvider = provider
			syncedPort = port
			return "ok", nil
		},
	})
	if err != nil {
		t.Fatalf("EnableMesh failed: %v", err)
	}

	if rep.PreviousMeshIP != "127.0.0.1" || rep.MeshIP != "100.64.5.9" || rep.HubAddr != "100.64.5.9:9443" {
		t.Fatalf("unexpected report: %+v", rep)
	}
	if rep.MeshProvider != "tailscale" || rep.ComposeWarning != "" {
		t.Fatalf("expected tailscale provider and no compose warning, got %+v", rep)
	}
	if got := updater.ReadEnvKey(envFile, "CONTROL_PLANE_MESH_IP", ""); got != "100.64.5.9" {
		t.Fatalf("CONTROL_PLANE_MESH_IP = %q, want 100.64.5.9", got)
	}
	if len(steps) != 2 || steps[0] != "recreate" || steps[1] != "sync_api" {
		t.Fatalf("unexpected execution order: %v", steps)
	}
	if syncedIP != "100.64.5.9" || syncedProvider != "tailscale" || syncedPort != 9443 {
		t.Fatalf("unexpected sync args: ip=%q provider=%q port=%d", syncedIP, syncedProvider, syncedPort)
	}
}

func TestStandaloneDetectionAndLocalAgentUpdate(t *testing.T) {
	t.Parallel()

	tmp := t.TempDir()
	envFile := filepath.Join(tmp, ".env")
	cfgPath := filepath.Join(tmp, "agent-enrollment.json")
	unitPath := filepath.Join(tmp, "dockhub-agent.service")

	if updater.IsStandaloneHost(envFile, cfgPath, unitPath) {
		t.Fatal("expected non-standalone when neither env nor unit exists")
	}

	_ = os.WriteFile(envFile, []byte("DOCKHUB_STANDALONE=1\n"), 0o600)
	if !updater.IsStandaloneHost(envFile, cfgPath, unitPath) {
		t.Fatal("expected standalone when DOCKHUB_STANDALONE=1")
	}

	_ = os.WriteFile(envFile, []byte("DOCKHUB_STANDALONE=0\n"), 0o600)
	_ = os.WriteFile(cfgPath, []byte("{}"), 0o600)
	_ = os.WriteFile(unitPath, []byte("[Unit]\n"), 0o644)
	if !updater.IsStandaloneHost(envFile, cfgPath, unitPath) {
		t.Fatal("expected standalone when agent enrollment + systemd unit both exist")
	}

	// Serve a verified release over local httptest
	newBin := []byte("#!/bin/sh\necho dockhub-agent-v0.0.2\n")
	sum := sha256.Sum256(newBin)
	sumHex := hex.EncodeToString(sum[:])

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/checksums.txt":
			_, _ = w.Write([]byte(sumHex + "  dockhub-agent-linux-amd64\n"))
		case "/dockhub-agent-linux-amd64":
			_, _ = w.Write(newBin)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	downloadsDir := filepath.Join(tmp, "downloads")
	binPath := filepath.Join(tmp, "bin", "dockhub-agent")
	_ = os.MkdirAll(filepath.Dir(binPath), 0o755)
	_ = os.WriteFile(binPath, []byte("old-agent-binary"), 0o755)

	restarted := false
	rep, err := updater.UpdateLocalAgent(context.Background(), updater.LocalAgentUpdateOptions{
		TargetVersion:  "v0.0.2",
		Arch:           "amd64",
		DownloadsDir:   downloadsDir,
		BinaryPath:     binPath,
		ReleaseBaseURL: srv.URL,
		HTTPClient:     srv.Client(),
		RestartService: func(_ context.Context) error {
			restarted = true
			return nil
		},
	})
	if err != nil {
		t.Fatalf("UpdateLocalAgent failed: %v", err)
	}
	if !restarted || rep.Source != "release" || rep.SHA256 != sumHex {
		t.Fatalf("unexpected local agent update report: %+v", rep)
	}

	gotBin, _ := os.ReadFile(binPath)
	if !bytes.Equal(gotBin, newBin) {
		t.Fatal("installed binary content mismatch")
	}
	prevBin, _ := os.ReadFile(binPath + ".prev")
	if string(prevBin) != "old-agent-binary" {
		t.Fatalf("backup .prev = %q, want old-agent-binary", string(prevBin))
	}
	if _, err := os.Stat(filepath.Join(downloadsDir, "latest.json")); err != nil {
		t.Fatalf("expected latest.json to be written: %v", err)
	}
}
