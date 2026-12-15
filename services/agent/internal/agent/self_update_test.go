package agent

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPerformSelfUpdateVerifiesChecksumAndAtomicallySwaps(t *testing.T) {
	newPayload := []byte("#!/bin/sh\necho dockhub-agent-v2\n")
	sum := sha256.Sum256(newPayload)
	expectedHex := hex.EncodeToString(sum[:])

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(newPayload)
	}))
	defer srv.Close()

	dir := t.TempDir()
	binPath := filepath.Join(dir, "dockhub-agent")
	if err := os.WriteFile(binPath, []byte("old-binary"), 0o755); err != nil {
		t.Fatalf("seed old binary: %v", err)
	}

	// Reject mismatched checksum without touching existing binary.
	_, err := PerformSelfUpdate(context.Background(), SelfUpdateRequest{
		DownloadURL:    srv.URL + "/dockhub-agent-linux-amd64",
		ExpectedSHA256: strings.Repeat("0", 64),
		TargetVersion:  "0.2.0",
	}, binPath)
	if err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch error, got: %v", err)
	}
	gotOld, _ := os.ReadFile(binPath)
	if string(gotOld) != "old-binary" {
		t.Fatalf("existing binary modified on checksum mismatch: %q", string(gotOld))
	}

	// Accept valid checksum, back up old binary, and atomically replace.
	res, err := PerformSelfUpdate(context.Background(), SelfUpdateRequest{
		DownloadURL:    srv.URL + "/dockhub-agent-linux-amd64",
		ExpectedSHA256: expectedHex,
		TargetVersion:  "0.2.0",
	}, binPath)
	if err != nil {
		t.Fatalf("PerformSelfUpdate failed: %v", err)
	}
	if res.SHA256 != expectedHex || res.TargetVersion != "0.2.0" {
		t.Fatalf("unexpected self-update result: %+v", res)
	}
	gotNew, _ := os.ReadFile(binPath)
	if string(gotNew) != string(newPayload) {
		t.Fatalf("replacement binary mismatch: got %q", string(gotNew))
	}
	gotPrev, _ := os.ReadFile(binPath + ".prev")
	if string(gotPrev) != "old-binary" {
		t.Fatalf("backup .prev binary mismatch: got %q", string(gotPrev))
	}
}

func TestValidateSelfUpdateURLRejectsInsecureRemoteHTTP(t *testing.T) {
	if _, err := ValidateSelfUpdateURL("http://example.com/agent"); err == nil {
		t.Fatalf("expected insecure remote http URL to be rejected")
	}
	if _, err := ValidateSelfUpdateURL("https://panel.example.com/downloads/dockhub-agent-linux-amd64"); err != nil {
		t.Fatalf("expected https URL to pass, got: %v", err)
	}
}
