// Package security implements Dockhub SSRF guards and Go 1.24 os.Root filesystem confinement.
package security

import (
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"strings"
)

var (
	// ErrBlockedHost is returned when a user-supplied URL resolves to a blocked host or IP range.
	ErrBlockedHost = errors.New("target host or IP address is blocked by SSRF policy")

	blockedMetadataHosts = map[string]struct{}{
		"metadata.google.internal": {},
		"metadata.goog":            {},
		"metadata":                 {},
		"localhost":                {},
	}

	blockedPrefixes = []netip.Prefix{
		netip.MustParsePrefix("127.0.0.0/8"),       // IPv4 loopback
		netip.MustParsePrefix("169.254.0.0/16"),    // IPv4 link-local / cloud metadata (AWS/GCP/Azure/OCI)
		netip.MustParsePrefix("0.0.0.0/8"),         // Unspecified
		netip.MustParsePrefix("::1/128"),           // IPv6 loopback
		netip.MustParsePrefix("::/128"),            // IPv6 unspecified
		netip.MustParsePrefix("fe80::/10"),         // IPv6 link-local
		netip.MustParsePrefix("fd00:ec2::254/128"), // AWS IMDSv2 IPv6
	}
)

// ValidateOutboundURL validates a user-supplied URL (e.g. webhook, S3 endpoint, OIDC discovery)
// against Dockhub's SSRF policy: blocks cloud metadata, loopback, and optional internal Control Plane CIDRs,
// while intentionally permitting private mesh (100.64.0.0/10) and LAN IPs for self-hosted services.
func ValidateOutboundURL(rawURL string, blockedExtraCIDRs ...netip.Prefix) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return fmt.Errorf("invalid URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("%w: unsupported scheme %q", ErrBlockedHost, parsed.Scheme)
	}
	host := strings.ToLower(strings.TrimSpace(parsed.Hostname()))
	if host == "" {
		return fmt.Errorf("%w: empty hostname", ErrBlockedHost)
	}
	if _, denied := blockedMetadataHosts[host]; denied {
		return fmt.Errorf("%w: %s", ErrBlockedHost, host)
	}

	// Direct IP literal check.
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		return checkAddr(addr, blockedExtraCIDRs)
	}

	// DNS resolution check (if resolvable in this environment).
	ips, lookupErr := net.LookupIP(host)
	if lookupErr != nil {
		return nil
	}
	for _, ip := range ips {
		if addr, ok := netip.AddrFromSlice(ip); ok {
			if err := checkAddr(addr.Unmap(), blockedExtraCIDRs); err != nil {
				return err
			}
		}
	}
	return nil
}

func checkAddr(addr netip.Addr, extra []netip.Prefix) error {
	clean := addr.Unmap()
	for _, p := range blockedPrefixes {
		if p.Contains(clean) {
			return fmt.Errorf("%w: %s matches %s", ErrBlockedHost, clean, p)
		}
	}
	for _, p := range extra {
		if p.Contains(clean) {
			return fmt.Errorf("%w: %s matches internal subnet %s", ErrBlockedHost, clean, p)
		}
	}
	return nil
}
