package security

import (
	"fmt"
	"os"
	"path"
	"strings"
)

// OpenVolumeRoot opens a Docker volume mountpoint confined by Go 1.24 os.Root,
// guaranteeing path traversal ("../") and symlink escapes cannot leave the volume.
func OpenVolumeRoot(mountpoint string) (*os.Root, error) {
	root, err := os.OpenRoot(mountpoint)
	if err != nil {
		return nil, fmt.Errorf("open volume root %q: %w", mountpoint, err)
	}
	return root, nil
}

// CleanRelativePath normalizes a user-supplied volume path into a root-relative path
// suitable for Go 1.24 os.Root operations (returns "." for volume root).
func CleanRelativePath(raw string) (string, error) {
	cleaned := path.Clean("/" + strings.ReplaceAll(raw, "\\", "/"))
	rel := strings.TrimPrefix(cleaned, "/")
	if rel == "" {
		return ".", nil
	}
	if rel == ".." || strings.HasPrefix(rel, "../") {
		return "", fmt.Errorf("invalid volume path %q", raw)
	}
	return rel, nil
}
