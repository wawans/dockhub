// Package pki manages Dockhub's Internal Certificate Authority and per-node mTLS X.509 certificates.
package pki

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"time"
)

const (
	// NodeCertValidity is the default lifetime for per-node mTLS client certificates (90 days).
	NodeCertValidity = 90 * 24 * time.Hour
	// RotationLeadTime triggers automatic certificate renewal at day 60 (30 days before expiry).
	RotationLeadTime = 30 * 24 * time.Hour
)

// Bundle holds PEM-encoded certificate, private key, and hex serial number.
type Bundle struct {
	CertPEM []byte
	KeyPEM  []byte
	Serial  string
}

// GenerateCA creates a new self-signed ECDSA P-256 Internal Certificate Authority.
func GenerateCA(commonName string, validity time.Duration) (*Bundle, error) {
	if commonName == "" {
		commonName = "Dockhub Internal CA"
	}
	if validity <= 0 {
		validity = 10 * 365 * 24 * time.Hour
	}

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("generate CA key: %w", err)
	}

	serial, err := randomSerial()
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			Organization: []string{"Dockhub"},
			CommonName:   commonName,
		},
		NotBefore:             now.Add(-5 * time.Minute),
		NotAfter:              now.Add(validity),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
		IsCA:                  true,
		MaxPathLenZero:        true,
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, fmt.Errorf("create CA certificate: %w", err)
	}

	return encodeBundle(der, key, serial)
}

// IssueServerCert signs a TLS server certificate for dockhub-hub using the Internal CA.
func IssueServerCert(caCertPEM, caKeyPEM []byte, dnsNames []string, ipAddrs []net.IP, validity time.Duration) (*Bundle, error) {
	caCert, caKey, err := parseKeyPair(caCertPEM, caKeyPEM)
	if err != nil {
		return nil, err
	}
	if validity <= 0 {
		validity = 365 * 24 * time.Hour
	}

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("generate server key: %w", err)
	}

	serial, err := randomSerial()
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			Organization: []string{"Dockhub"},
			CommonName:   "dockhub-hub",
		},
		NotBefore:   now.Add(-5 * time.Minute),
		NotAfter:    now.Add(validity),
		KeyUsage:    x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:    dnsNames,
		IPAddresses: ipAddrs,
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, caCert, &key.PublicKey, caKey)
	if err != nil {
		return nil, fmt.Errorf("sign server certificate: %w", err)
	}

	return encodeBundle(der, key, serial)
}

// IssueNodeClientCert signs a 90-day per-node mTLS client certificate with CN=<nodeID>.
func IssueNodeClientCert(caCertPEM, caKeyPEM []byte, nodeID string, validity time.Duration) (*Bundle, error) {
	if nodeID == "" {
		return nil, errors.New("nodeID is required")
	}
	caCert, caKey, err := parseKeyPair(caCertPEM, caKeyPEM)
	if err != nil {
		return nil, err
	}
	if validity <= 0 {
		validity = NodeCertValidity
	}

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("generate node client key: %w", err)
	}

	serial, err := randomSerial()
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			Organization: []string{"Dockhub Node"},
			CommonName:   nodeID,
		},
		NotBefore:   now.Add(-5 * time.Minute),
		NotAfter:    now.Add(validity),
		KeyUsage:    x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}

	der, err := x509.CreateCertificate(rand.Reader, tmpl, caCert, &key.PublicKey, caKey)
	if err != nil {
		return nil, fmt.Errorf("sign node client certificate: %w", err)
	}

	return encodeBundle(der, key, serial)
}

// NeedsRotation reports whether a node certificate is within 30 days of expiry (day 60 of 90).
func NeedsRotation(cert *x509.Certificate, now time.Time) bool {
	if cert == nil {
		return true
	}
	return cert.NotAfter.Sub(now) <= RotationLeadTime
}

// WritePEMFile atomically writes PEM bytes with strict owner-only permissions (0600).
func WritePEMFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create pki directory %s: %w", dir, err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("write temp pki file: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("rename pki file: %w", err)
	}
	return nil
}

func randomSerial() (*big.Int, error) {
	limit := new(big.Int).Lsh(big.NewInt(1), 128)
	n, err := rand.Int(rand.Reader, limit)
	if err != nil {
		return nil, fmt.Errorf("generate serial number: %w", err)
	}
	return n, nil
}

func encodeBundle(certDER []byte, key *ecdsa.PrivateKey, serial *big.Int) (*Bundle, error) {
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return nil, fmt.Errorf("marshal EC private key: %w", err)
	}

	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: certDER})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})

	return &Bundle{
		CertPEM: certPEM,
		KeyPEM:  keyPEM,
		Serial:  serial.Text(16),
	}, nil
}

func parseKeyPair(certPEM, keyPEM []byte) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	certBlock, _ := pem.Decode(certPEM)
	if certBlock == nil {
		return nil, nil, errors.New("invalid CA certificate PEM")
	}
	cert, err := x509.ParseCertificate(certBlock.Bytes)
	if err != nil {
		return nil, nil, fmt.Errorf("parse CA certificate: %w", err)
	}

	rest := keyPEM
	for len(rest) > 0 {
		var keyBlock *pem.Block
		keyBlock, rest = pem.Decode(rest)
		if keyBlock == nil {
			break
		}
		if keyBlock.Type == "EC PARAMETERS" {
			continue
		}
		if ecKey, ecErr := x509.ParseECPrivateKey(keyBlock.Bytes); ecErr == nil {
			return cert, ecKey, nil
		}
		if pkcs8Key, p8Err := x509.ParsePKCS8PrivateKey(keyBlock.Bytes); p8Err == nil {
			if ecKey, ok := pkcs8Key.(*ecdsa.PrivateKey); ok {
				return cert, ecKey, nil
			}
			return nil, nil, errors.New("CA private key is not ECDSA")
		}
		return nil, nil, fmt.Errorf("parse CA EC private key: unsupported PEM block %q", keyBlock.Type)
	}

	return nil, nil, errors.New("invalid CA private key PEM")
}
