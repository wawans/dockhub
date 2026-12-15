package security

import (
	"errors"
	"net/netip"
	"testing"
)

func TestValidateOutboundURL(t *testing.T) {
	controlPlaneNet := netip.MustParsePrefix("172.30.0.0/24")

	blocked := []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://metadata.google.internal/computeMetadata/v1/",
		"http://127.0.0.1:8000/internal",
		"http://localhost:9000",
		"http://[::1]:8080",
		"http://172.30.0.5:8080/internal",
		"file:///etc/passwd",
	}
	for _, u := range blocked {
		if err := ValidateOutboundURL(u, controlPlaneNet); !errors.Is(err, ErrBlockedHost) {
			t.Fatalf("expected %q to be blocked, got %v", u, err)
		}
	}

	allowed := []string{
		"http://100.64.0.9:9000/dockhub-backups", // Private Tailscale mesh MinIO
		"https://10.99.0.5:9000/bucket",          // Custom WireGuard LAN MinIO
		"https://192.168.1.50:9000",              // Local NAS MinIO
	}
	for _, u := range allowed {
		if err := ValidateOutboundURL(u, controlPlaneNet); err != nil {
			t.Fatalf("expected %q to be allowed, got %v", u, err)
		}
	}
}
