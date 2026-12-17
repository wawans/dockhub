package dockerops

import (
	"bytes"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// DockerCertsDir is where the Docker daemon looks up per-registry CA certificates
// (`/etc/docker/certs.d/<host:port>/ca.crt`). Docker reads it on every registry
// connection, so trusting a new registry never requires a daemon restart.
// Overridable in tests.
var DockerCertsDir = "/etc/docker/certs.d"

var registryHostnamePattern = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`)

// RegistryHostFromURL strips the scheme and path from a registry URL, returning `host[:port]`.
func RegistryHostFromURL(raw string) string {
	host := strings.TrimSpace(raw)
	host = strings.TrimPrefix(host, "https://")
	host = strings.TrimPrefix(host, "http://")
	if idx := strings.Index(host, "/"); idx >= 0 {
		host = host[:idx]
	}
	return host
}

// validateRegistryHost ensures the host is a plain `host[:port]` value that is safe
// to use as a directory name under DockerCertsDir (no traversal, no separators).
func validateRegistryHost(hostPort string) error {
	if hostPort == "" || strings.ContainsAny(hostPort, `/\`) || strings.Contains(hostPort, "..") {
		return fmt.Errorf("invalid registry host %q", hostPort)
	}
	host, port, err := net.SplitHostPort(hostPort)
	if err != nil {
		// No port: the whole value must be a hostname or IP.
		host, port = hostPort, ""
	}
	if port != "" {
		p, convErr := strconv.Atoi(port)
		if convErr != nil || p < 1 || p > 65535 {
			return fmt.Errorf("invalid registry port in %q", hostPort)
		}
	}
	if net.ParseIP(strings.Trim(host, "[]")) != nil {
		return nil
	}
	if !registryHostnamePattern.MatchString(host) {
		return fmt.Errorf("invalid registry host %q", hostPort)
	}
	return nil
}

// validateCACertPEM checks that the PEM block contains at least one CA certificate.
func validateCACertPEM(caPEM []byte) error {
	rest := caPEM
	found := false
	for {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		if block.Type != "CERTIFICATE" {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return fmt.Errorf("parse registry CA certificate: %w", err)
		}
		if !cert.IsCA {
			return errors.New("registry CA certificate is not a CA (basicConstraints CA:FALSE)")
		}
		found = true
	}
	if !found {
		return errors.New("registry CA PEM contains no certificate")
	}
	return nil
}

// EnsureRegistryCA installs caPEM as the trusted CA for a private registry so the local
// Docker daemon (and BuildKit's docker driver) accept its TLS certificate.
// It is idempotent and only rewrites the file when the content changes.
func EnsureRegistryCA(registryURLOrHost, caPEM string) (changed bool, err error) {
	trimmed := strings.TrimSpace(caPEM)
	if trimmed == "" {
		return false, nil
	}
	hostPort := RegistryHostFromURL(registryURLOrHost)
	if err := validateRegistryHost(hostPort); err != nil {
		return false, err
	}
	data := []byte(trimmed + "\n")
	if err := validateCACertPEM(data); err != nil {
		return false, err
	}

	dir := filepath.Join(DockerCertsDir, hostPort)
	target := filepath.Join(dir, "ca.crt")
	if existing, readErr := os.ReadFile(target); readErr == nil && bytes.Equal(existing, data) {
		return false, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false, fmt.Errorf("create %s: %w", dir, err)
	}
	tmp, err := os.CreateTemp(dir, ".ca-*.crt")
	if err != nil {
		return false, fmt.Errorf("write registry CA: %w", err)
	}
	tmpName := tmp.Name()
	defer func() { _ = os.Remove(tmpName) }()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return false, fmt.Errorf("write registry CA: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return false, fmt.Errorf("write registry CA: %w", err)
	}
	if err := os.Chmod(tmpName, 0o644); err != nil {
		return false, fmt.Errorf("chmod registry CA: %w", err)
	}
	if err := os.Rename(tmpName, target); err != nil {
		return false, fmt.Errorf("install registry CA: %w", err)
	}
	return true, nil
}

// registryLoginHint turns well-known `docker login` failures into actionable guidance.
func registryLoginHint(output string) string {
	if strings.Contains(output, "server gave HTTP response to HTTPS client") {
		return " (this registry is served over plain HTTP; redeploy it from Registries so Dockhub can enable HTTPS with its internal CA)"
	}
	if strings.Contains(output, "x509:") || strings.Contains(output, "certificate signed by unknown authority") {
		return " (this server does not trust the registry certificate; update the agent and redeploy, or re-enroll the server so it receives the Dockhub internal CA)"
	}
	return ""
}
