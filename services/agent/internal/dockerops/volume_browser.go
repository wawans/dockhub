package dockerops

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"sort"

	"github.com/wawans/dockhub/services/agent/internal/security"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// MaxVolumeFileTransferBytes caps a single volume file upload or download transfer at 64 MiB.
const MaxVolumeFileTransferBytes = 64 * 1024 * 1024

// ListVolumeFiles lists directory entries inside a Docker volume confined by Go 1.24 os.Root.
func ListVolumeFiles(mountpoint, rawPath string) ([]*agentv1.VolumeFileEntry, error) {
	rel, err := security.CleanRelativePath(rawPath)
	if err != nil {
		return nil, err
	}

	root, err := security.OpenVolumeRoot(mountpoint)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()

	dir, err := root.Open(rel)
	if err != nil {
		return nil, fmt.Errorf("open volume directory %q: %w", rel, err)
	}
	defer func() { _ = dir.Close() }()

	entries, err := dir.ReadDir(-1)
	if err != nil {
		return nil, fmt.Errorf("read volume directory %q: %w", rel, err)
	}

	result := make([]*agentv1.VolumeFileEntry, 0, len(entries))
	for _, entry := range entries {
		info, statErr := entry.Info()
		if statErr != nil {
			continue
		}
		kind := "file"
		if entry.IsDir() {
			kind = "dir"
		}
		entryPath := "/" + entry.Name()
		if rel != "." {
			entryPath = "/" + path.Join(rel, entry.Name())
		}
		var sizeBytes uint64
		if info.Size() > 0 {
			sizeBytes = uint64(info.Size())
		}
		result = append(result, &agentv1.VolumeFileEntry{
			Name:           entry.Name(),
			Path:           entryPath,
			Kind:           kind,
			SizeBytes:      sizeBytes,
			Permissions:    info.Mode().Perm().String(),
			ModifiedUnixMs: info.ModTime().UTC().UnixMilli(),
		})
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].Kind != result[j].Kind {
			return result[i].Kind == "dir"
		}
		return result[i].Name < result[j].Name
	})

	return result, nil
}

// ReadVolumeFile reads a file strictly confined inside mountpoint via Go 1.24 os.Root.
func ReadVolumeFile(mountpoint, rawPath string, maxBytes int64) ([]byte, error) {
	rel, err := security.CleanRelativePath(rawPath)
	if err != nil {
		return nil, err
	}
	if rel == "." {
		return nil, errors.New("cannot download volume root directory")
	}
	if maxBytes <= 0 || maxBytes > MaxVolumeFileTransferBytes {
		maxBytes = MaxVolumeFileTransferBytes
	}

	root, err := security.OpenVolumeRoot(mountpoint)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()

	f, err := root.Open(rel)
	if err != nil {
		return nil, fmt.Errorf("open volume file %q: %w", rel, err)
	}
	defer func() { _ = f.Close() }()

	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("cannot read directory as file")
	}
	if info.Size() > maxBytes {
		return nil, fmt.Errorf("file size %d exceeds transfer limit %d", info.Size(), maxBytes)
	}

	return io.ReadAll(io.LimitReader(f, maxBytes+1))
}

// WriteVolumeFile writes a file strictly confined inside mountpoint via Go 1.24 os.Root.
func WriteVolumeFile(mountpoint, rawPath string, data []byte) error {
	if int64(len(data)) > MaxVolumeFileTransferBytes {
		return fmt.Errorf("upload size %d exceeds limit %d", len(data), MaxVolumeFileTransferBytes)
	}
	rel, err := security.CleanRelativePath(rawPath)
	if err != nil {
		return err
	}
	if rel == "." {
		return errors.New("cannot overwrite volume root directory")
	}

	root, err := security.OpenVolumeRoot(mountpoint)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()

	if dir := path.Dir(rel); dir != "." && dir != "" {
		if err := mkdirAllConfined(root, dir, 0o755); err != nil {
			return err
		}
	}

	f, err := root.Create(rel)
	if err != nil {
		return fmt.Errorf("create volume file %q: %w", rel, err)
	}
	defer func() { _ = f.Close() }()

	if _, err := f.Write(data); err != nil {
		return fmt.Errorf("write volume file %q: %w", rel, err)
	}
	return nil
}

// MutateVolumeFile performs mkdir, rename, or delete strictly confined inside mountpoint via Go 1.24 os.Root.
func MutateVolumeFile(mountpoint, action, rawPath, rawNewPath string) error {
	rel, err := security.CleanRelativePath(rawPath)
	if err != nil {
		return err
	}
	if rel == "." {
		return errors.New("cannot mutate volume root directory")
	}

	root, err := security.OpenVolumeRoot(mountpoint)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()

	switch action {
	case "mkdir":
		return mkdirAllConfined(root, rel, 0o755)
	case "delete":
		return root.Remove(rel)
	case "rename":
		newRel, err := security.CleanRelativePath(rawNewPath)
		if err != nil {
			return err
		}
		if newRel == "." {
			return errors.New("invalid rename target")
		}
		return renameFileConfined(root, rel, newRel)
	default:
		return fmt.Errorf("unsupported volume mutation action %q", action)
	}
}

func renameFileConfined(root interface {
	Open(name string) (*os.File, error)
	Create(name string) (*os.File, error)
	Remove(name string) error
	Mkdir(name string, perm fs.FileMode) error
	Stat(name string) (fs.FileInfo, error)
}, src, dst string) error {
	info, err := root.Stat(src)
	if err != nil {
		return fmt.Errorf("stat source %q: %w", src, err)
	}
	if info.IsDir() {
		return errors.New("directory rename requires recursive move")
	}

	if dir := path.Dir(dst); dir != "." && dir != "" {
		if err := mkdirAllConfined(root, dir, 0o755); err != nil {
			return err
		}
	}

	in, err := root.Open(src)
	if err != nil {
		return fmt.Errorf("open source %q: %w", src, err)
	}
	defer func() { _ = in.Close() }()

	out, err := root.Create(dst)
	if err != nil {
		return fmt.Errorf("create destination %q: %w", dst, err)
	}
	if _, err := io.Copy(out, io.LimitReader(in, MaxVolumeFileTransferBytes+1)); err != nil {
		_ = out.Close()
		_ = root.Remove(dst)
		return fmt.Errorf("copy %q -> %q: %w", src, dst, err)
	}
	if err := out.Close(); err != nil {
		_ = root.Remove(dst)
		return err
	}
	_ = in.Close()
	return root.Remove(src)
}

func mkdirAllConfined(root interface {
	Mkdir(name string, perm fs.FileMode) error
	Stat(name string) (fs.FileInfo, error)
}, rel string, perm fs.FileMode) error {
	var cur string
	for _, seg := range splitPath(rel) {
		if cur == "" {
			cur = seg
		} else {
			cur = cur + "/" + seg
		}
		if info, err := root.Stat(cur); err == nil {
			if !info.IsDir() {
				return fmt.Errorf("path %q exists and is not a directory", cur)
			}
			continue
		}
		if err := root.Mkdir(cur, perm); err != nil {
			return fmt.Errorf("mkdir %q: %w", cur, err)
		}
	}
	return nil
}

func splitPath(rel string) []string {
	var out []string
	cleaned := path.Clean(rel)
	if cleaned == "." || cleaned == "" {
		return nil
	}
	start := 0
	for i := 0; i <= len(cleaned); i++ {
		if i == len(cleaned) || cleaned[i] == '/' {
			if i > start {
				out = append(out, cleaned[start:i])
			}
			start = i + 1
		}
	}
	return out
}
