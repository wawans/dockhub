package agent

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestLoadNodeContextReadsEnrollmentSingleSourceOfTruth(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "agent-enrollment.json")

	if err := os.WriteFile(cfgPath, []byte(`{"node_id":"node-123","agent_token":"tok-abc","api_url":"https://panel.example.com/","hub_addr":"100.64.0.10:9443"}`), 0o600); err != nil {
		t.Fatalf("write enrollment: %v", err)
	}

	got := LoadNodeContext(cfgPath)
	if got.NodeID != "node-123" || !got.HasToken {
		t.Fatalf("expected node-123 with token, got %+v", got)
	}
	if got.HubAddr != "100.64.0.10:9443" {
		t.Fatalf("expected hub addr from enrollment JSON, got %q", got.HubAddr)
	}
	if got.APIURL != "https://panel.example.com" {
		t.Fatalf("expected trimmed api_url, got %q", got.APIURL)
	}
	if got.ConfigMode != 0o600 {
		t.Fatalf("expected 0600 mode, got %04o", got.ConfigMode)
	}
}

func TestInspectClientCertValidAndExpired(t *testing.T) {
	dir := t.TempDir()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("gen key: %v", err)
	}

	writeCert := func(name string, notBefore, notAfter time.Time) string {
		tmpl := &x509.Certificate{
			SerialNumber: big.NewInt(42),
			Subject:      pkix.Name{CommonName: "node-uuid-01"},
			NotBefore:    notBefore,
			NotAfter:     notAfter,
		}
		der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
		if err != nil {
			t.Fatalf("create cert: %v", err)
		}
		p := filepath.Join(dir, name)
		pemBytes := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
		if err := os.WriteFile(p, pemBytes, 0o644); err != nil {
			t.Fatalf("write cert: %v", err)
		}
		return p
	}

	validPath := writeCert("valid.crt", time.Now().Add(-time.Hour), time.Now().Add(60*24*time.Hour))
	valid := InspectClientCert(validPath)
	if !valid.Loaded || valid.Expired || valid.SubjectCN != "node-uuid-01" || valid.DaysRemaining < 58 {
		t.Fatalf("unexpected valid cert inspection: %+v", valid)
	}

	expiredPath := writeCert("expired.crt", time.Now().Add(-48*time.Hour), time.Now().Add(-time.Hour))
	expired := InspectClientCert(expiredPath)
	if !expired.Loaded || !expired.Expired {
		t.Fatalf("expected expired cert, got: %+v", expired)
	}
}

func TestFetchLatestReleaseUpdateAndRollback(t *testing.T) {
	v2Payload := []byte("#!/bin/sh\necho dockhub-agent-v2\n")
	sum := sha256.Sum256(v2Payload)
	v2Hex := hex.EncodeToString(sum[:])
	arch := runtime.GOARCH
	binName := "dockhub-agent-linux-" + arch

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/downloads/latest.json":
			_ = json.NewEncoder(w).Encode(ReleaseManifest{
				Version: "0.3.0-test",
				Artifacts: map[string]ReleaseArtifact{
					arch: {Filename: binName, SHA256: v2Hex},
				},
			})
		case "/downloads/" + binName:
			_, _ = w.Write(v2Payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	binPath := filepath.Join(dir, "dockhub-agent")
	if err := os.WriteFile(binPath, []byte("v1-binary"), 0o755); err != nil {
		t.Fatalf("seed v1: %v", err)
	}

	res, err := FetchLatestReleaseAndUpdate(context.Background(), srv.URL, binPath)
	if err != nil {
		t.Fatalf("FetchLatestReleaseAndUpdate failed: %v", err)
	}
	if res.TargetVersion != "0.3.0-test" {
		t.Fatalf("unexpected version: %+v", res)
	}

	gotV2, _ := os.ReadFile(binPath)
	if string(gotV2) != string(v2Payload) {
		t.Fatalf("expected v2 payload, got %q", string(gotV2))
	}

	if _, err := RollbackBinary(binPath); err != nil {
		t.Fatalf("RollbackBinary failed: %v", err)
	}
	gotRolledBack, _ := os.ReadFile(binPath)
	if string(gotRolledBack) != "v1-binary" {
		t.Fatalf("expected rolled-back v1 payload, got %q", string(gotRolledBack))
	}
}

func TestUninstallAgentRespectsSafeDefaultsAndPurgeFlags(t *testing.T) {
	dir := t.TempDir()
	unitPath := filepath.Join(dir, "dockhub-agent.service")
	cfgDir := filepath.Join(dir, "etc-dockhub")
	binPath := filepath.Join(dir, "dockhub-agent")
	prevPath := binPath + ".prev"

	_ = os.MkdirAll(cfgDir, 0o700)
	_ = os.WriteFile(unitPath, []byte("[Unit]\n"), 0o644)
	_ = os.WriteFile(filepath.Join(cfgDir, "agent-enrollment.json"), []byte("{}"), 0o600)
	_ = os.WriteFile(binPath, []byte("bin"), 0o755)
	_ = os.WriteFile(prevPath, []byte("prev"), 0o755)

	var invoked []string
	rep := UninstallAgent(context.Background(), UninstallOptions{
		UnitPath:        unitPath,
		ConfigDir:       cfgDir,
		BinaryPath:      binPath,
		ComposeTempGlob: filepath.Join(dir, "dockhub-compose-*"),
		PurgeContainers: false,
		PurgeVolumes:    false,
		SkipSystemd:     true,
		RunCmd: func(_ context.Context, name string, args ...string) (string, error) {
			invoked = append(invoked, name+" "+strings.Join(args, " "))
			return "", nil
		},
	})

	if len(invoked) != 0 {
		t.Fatalf("expected zero docker commands without purge flags, got: %v", invoked)
	}
	for _, p := range []string{unitPath, cfgDir, binPath, prevPath} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("expected %s to be removed", p)
		}
	}
	if len(rep.RemovedPaths) != 4 {
		t.Fatalf("expected 4 removed paths, got %v", rep.RemovedPaths)
	}
}
