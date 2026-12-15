package pki

import (
	"crypto/x509"
	"encoding/pem"
	"net"
	"testing"
	"time"
)

func TestInternalCAAndNodeClientCertificateLifecycle(t *testing.T) {
	ca, err := GenerateCA("Dockhub Test CA", 365*24*time.Hour)
	if err != nil {
		t.Fatalf("GenerateCA failed: %v", err)
	}

	serverBundle, err := IssueServerCert(
		ca.CertPEM,
		ca.KeyPEM,
		[]string{"localhost", "hub.dockhub.internal"},
		[]net.IP{net.ParseIP("127.0.0.1")},
		365*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("IssueServerCert failed: %v", err)
	}

	nodeID := "0196a5d0-0000-7000-8000-000000000001"
	clientBundle, err := IssueNodeClientCert(ca.CertPEM, ca.KeyPEM, nodeID, NodeCertValidity)
	if err != nil {
		t.Fatalf("IssueNodeClientCert failed: %v", err)
	}

	caPool := x509.NewCertPool()
	if !caPool.AppendCertsFromPEM(ca.CertPEM) {
		t.Fatal("failed to add CA to pool")
	}

	serverCert := mustParseCert(t, serverBundle.CertPEM)
	if _, err := serverCert.Verify(x509.VerifyOptions{
		Roots:     caPool,
		DNSName:   "localhost",
		KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}); err != nil {
		t.Fatalf("server cert verification failed: %v", err)
	}

	clientCert := mustParseCert(t, clientBundle.CertPEM)
	if clientCert.Subject.CommonName != nodeID {
		t.Fatalf("expected CN %q, got %q", nodeID, clientCert.Subject.CommonName)
	}
	if _, err := clientCert.Verify(x509.VerifyOptions{
		Roots:     caPool,
		KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}); err != nil {
		t.Fatalf("client cert verification failed: %v", err)
	}

	now := time.Now().UTC()
	if NeedsRotation(clientCert, now) {
		t.Fatal("fresh 90-day cert should not need rotation on day 0")
	}
	if !NeedsRotation(clientCert, now.Add(61*24*time.Hour)) {
		t.Fatal("90-day cert must trigger rotation after day 60")
	}
}

func mustParseCert(t *testing.T, certPEM []byte) *x509.Certificate {
	t.Helper()
	block, _ := pem.Decode(certPEM)
	if block == nil {
		t.Fatal("failed to decode PEM block")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatalf("parse cert failed: %v", err)
	}
	return cert
}
