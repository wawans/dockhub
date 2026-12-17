package dockerops

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type testPKI struct {
	caPEM   string
	certPEM string
	keyPEM  string
	caCert  *x509.Certificate
}

// newTestPKI creates an ECDSA P-256 CA (like install-manager.sh) and a server cert for ip.
func newTestPKI(t *testing.T, ip string) testPKI {
	t.Helper()
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	caTmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "Dockhub Internal CA"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTmpl, caTmpl, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatal(err)
	}
	caCert, _ := x509.ParseCertificate(caDER)

	srvKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	srvTmpl := &x509.Certificate{
		SerialNumber: big.NewInt(2),
		Subject:      pkix.Name{CommonName: ip},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		IPAddresses:  []net.IP{net.ParseIP(ip)},
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	srvDER, err := x509.CreateCertificate(rand.Reader, srvTmpl, caCert, &srvKey.PublicKey, caKey)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalECPrivateKey(srvKey)
	if err != nil {
		t.Fatal(err)
	}
	return testPKI{
		caPEM:   string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER})),
		certPEM: string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srvDER})),
		keyPEM:  string(pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})),
		caCert:  caCert,
	}
}

func TestEnsureRegistryCA(t *testing.T) {
	pki := newTestPKI(t, "127.0.0.1")
	orig := DockerCertsDir
	DockerCertsDir = t.TempDir()
	t.Cleanup(func() { DockerCertsDir = orig })

	changed, err := EnsureRegistryCA("https://100.98.224.2:5000", pki.caPEM)
	if err != nil || !changed {
		t.Fatalf("first install: changed=%v err=%v", changed, err)
	}
	target := filepath.Join(DockerCertsDir, "100.98.224.2:5000", "ca.crt")
	info, err := os.Stat(target)
	if err != nil {
		t.Fatalf("ca.crt not written: %v", err)
	}
	if info.Mode().Perm() != 0o644 {
		t.Fatalf("unexpected mode %v", info.Mode().Perm())
	}

	// Idempotent: same content does not rewrite.
	changed, err = EnsureRegistryCA("100.98.224.2:5000", pki.caPEM)
	if err != nil || changed {
		t.Fatalf("second install should be a no-op: changed=%v err=%v", changed, err)
	}

	// Empty CA is a no-op (plain external registries).
	if changed, err := EnsureRegistryCA("ghcr.io", ""); err != nil || changed {
		t.Fatalf("empty CA should be ignored: changed=%v err=%v", changed, err)
	}
}

func TestEnsureRegistryCARejectsUnsafeInput(t *testing.T) {
	pki := newTestPKI(t, "127.0.0.1")
	orig := DockerCertsDir
	DockerCertsDir = t.TempDir()
	t.Cleanup(func() { DockerCertsDir = orig })

	for _, host := range []string{"../etc:5000", "..", `a\b`, "host:99999", "host:abc", "-bad.host", ""} {
		if _, err := EnsureRegistryCA(host, pki.caPEM); err == nil {
			t.Fatalf("expected host %q to be rejected", host)
		}
	}
	// Separators are never allowed in the directory name itself.
	if err := validateRegistryHost("a/b:5000"); err == nil {
		t.Fatal("expected separator in host to be rejected")
	}
	if _, err := EnsureRegistryCA("100.64.0.1:5000", "not a pem"); err == nil {
		t.Fatal("expected invalid PEM to be rejected")
	}
	// A leaf (non-CA) certificate must not be installed as a trust anchor.
	if _, err := EnsureRegistryCA("100.64.0.1:5000", pki.certPEM); err == nil || !strings.Contains(err.Error(), "not a CA") {
		t.Fatalf("expected leaf certificate to be rejected, got %v", err)
	}
	entries, _ := os.ReadDir(DockerCertsDir)
	if len(entries) != 0 {
		t.Fatalf("rejected input must not create directories, found %d", len(entries))
	}
}

func TestRegistryLoginHint(t *testing.T) {
	if h := registryLoginHint(`Get "https://1.2.3.4:5000/v2/": http: server gave HTTP response to HTTPS client`); !strings.Contains(h, "plain HTTP") {
		t.Fatalf("missing HTTP hint: %q", h)
	}
	if h := registryLoginHint("x509: certificate signed by unknown authority"); !strings.Contains(h, "does not trust") {
		t.Fatalf("missing x509 hint: %q", h)
	}
	if h := registryLoginHint("unauthorized: authentication required"); h != "" {
		t.Fatalf("unexpected hint: %q", h)
	}
}

func TestBuildZotConfigJSONWithTLS(t *testing.T) {
	cfgBytes, err := BuildZotConfigJSON(true, true)
	if err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		HTTP struct {
			TLS struct {
				Cert string `json:"cert"`
				Key  string `json:"key"`
			} `json:"tls"`
		} `json:"http"`
	}
	if err := json.Unmarshal(cfgBytes, &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.HTTP.TLS.Cert != "/etc/zot/tls.crt" || cfg.HTTP.TLS.Key != "/etc/zot/tls.key" {
		t.Fatalf("unexpected tls config: %s", cfgBytes)
	}
	plain, _ := BuildZotConfigJSON(true, false)
	if strings.Contains(string(plain), "tls") {
		t.Fatalf("tls must be absent when disabled: %s", plain)
	}
}

func TestWriteZotTLSMaterial(t *testing.T) {
	pki := newTestPKI(t, "100.98.224.2")
	dir := t.TempDir()
	if err := writeZotTLSMaterial(dir, pki.certPEM, pki.keyPEM); err != nil {
		t.Fatalf("write tls: %v", err)
	}
	keyInfo, err := os.Stat(filepath.Join(dir, "tls.key"))
	if err != nil || keyInfo.Mode().Perm() != 0o600 {
		t.Fatalf("tls.key must be 0600: %v %v", keyInfo, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "tls.crt")); err != nil {
		t.Fatalf("tls.crt missing: %v", err)
	}
	other := newTestPKI(t, "100.98.224.2")
	if err := writeZotTLSMaterial(t.TempDir(), pki.certPEM, other.keyPEM); err == nil {
		t.Fatal("mismatched cert/key must be rejected")
	}
	if err := writeZotTLSMaterial(t.TempDir(), "garbage", pki.keyPEM); err == nil {
		t.Fatal("invalid cert must be rejected")
	}
}

func TestZotProbeClientVerifiesInternalCA(t *testing.T) {
	pki := newTestPKI(t, "127.0.0.1")
	pair, err := tls.X509KeyPair([]byte(pki.certPEM), []byte(pki.keyPEM))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized) // Zot with auth enabled answers 401 on /v2/
	}))
	srv.TLS = &tls.Config{Certificates: []tls.Certificate{pair}}
	srv.StartTLS()
	defer srv.Close()

	client, err := zotProbeClient(true, pki.caPEM)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := waitForZotReady(ctx, client, srv.URL+"/v2/", 3*time.Second); err != nil {
		t.Fatalf("probe with internal CA should succeed: %v", err)
	}

	// A different CA must fail verification (no InsecureSkipVerify).
	stranger := newTestPKI(t, "127.0.0.1")
	badClient, _ := zotProbeClient(true, stranger.caPEM)
	if err := waitForZotReady(ctx, badClient, srv.URL+"/v2/", 1500*time.Millisecond); err == nil {
		t.Fatal("probe must fail when the registry certificate is not signed by the provided CA")
	}

	if _, err := zotProbeClient(true, ""); err == nil {
		t.Fatal("TLS probe without CA must error")
	}
}
