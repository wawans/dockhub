package updater

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// SetEnvKey atomically updates or appends KEY=VALUE in a dotenv file while preserving 0600 permissions.
// Returns the previous value (empty if key did not exist).
func SetEnvKey(path, key, value string) (string, error) {
	raw, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return "", fmt.Errorf("read %s: %w", path, err)
	}

	prefix := key + "="
	lines := []string{}
	if len(raw) > 0 {
		lines = strings.Split(strings.TrimRight(string(raw), "\n"), "\n")
	}

	prev := ""
	found := false
	for i, line := range lines {
		if strings.HasPrefix(line, prefix) {
			prev = strings.TrimPrefix(line, prefix)
			lines[i] = prefix + value
			found = true
			break
		}
	}
	if !found {
		lines = append(lines, prefix+value)
	}

	content := strings.Join(lines, "\n") + "\n"
	if err := writeAtomic(path, []byte(content), 0o600); err != nil {
		return "", err
	}
	return prev, nil
}

// ReadEnvKey reads a single KEY=VALUE entry from a dotenv file (returns fallback if absent).
func ReadEnvKey(path, key, fallback string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return fallback
	}
	prefix := key + "="
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, prefix) {
			v := strings.TrimSpace(strings.TrimPrefix(line, prefix))
			v = strings.Trim(v, `"'`)
			if v != "" {
				return v
			}
		}
	}
	return fallback
}

// CopyFile copies src to dst atomically with the given file mode.
func CopyFile(src, dst string, mode os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return fmt.Errorf("read %s: %w", src, err)
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return fmt.Errorf("mkdir %s: %w", filepath.Dir(dst), err)
	}
	return writeAtomic(dst, data, mode)
}

func writeAtomic(dst string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(dst)
	tmp, err := os.CreateTemp(dir, ".dockhub-tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file in %s: %w", dir, err)
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return fmt.Errorf("chmod temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Rename(tmpName, dst); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("rename %s -> %s: %w", tmpName, dst, err)
	}
	return nil
}
