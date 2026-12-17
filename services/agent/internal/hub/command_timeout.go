package hub

import "time"

const (
	// defaultCommandTimeout applies when the control plane does not request a specific timeout.
	defaultCommandTimeout = 15 * time.Second
	// maxCommandTimeout caps how long a single internal command (e.g. a Git image build) may wait for the agent.
	maxCommandTimeout = 15 * time.Minute
)

// commandTimeout converts the requested timeout (seconds) into a bounded duration.
// Requests above the cap are clamped to maxCommandTimeout rather than discarded,
// so long-running commands such as git_build_image (540s) are never silently cut to the default.
func commandTimeout(requestedSeconds int) time.Duration {
	if requestedSeconds <= 0 {
		return defaultCommandTimeout
	}
	requested := time.Duration(requestedSeconds) * time.Second
	if requested > maxCommandTimeout {
		return maxCommandTimeout
	}
	return requested
}
