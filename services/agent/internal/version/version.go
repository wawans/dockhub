// Package version holds build-time metadata for Dockhub binaries.
package version

import "fmt"

// ProtocolVersion is the wire contract version shared by dockhub-hub and dockhub-agent.
const ProtocolVersion = 1

var (
	// Version is overridden at build time via -ldflags.
	Version = "dev"
	// Commit is overridden at build time via -ldflags.
	Commit = "none"
	// BuildDate is overridden at build time via -ldflags.
	BuildDate = "unknown"
)

// String returns a human-readable version summary.
func String(binary string) string {
	return fmt.Sprintf("%s %s (protocol v%d, commit %s, built %s)", binary, Version, ProtocolVersion, Commit, BuildDate)
}
