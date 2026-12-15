// Package backup implements fault-tolerant hybrid database & Restic volume backups
// with atomic S3 multipart abort on failure and safe GFS retention gating.
package backup

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/wawans/dockhub/services/agent/internal/redactor"
)

// DumpSpec configures an argument-array database dump or Restic volume backup.
type DumpSpec struct {
	Engine      string // "pg_dump" | "mysqldump" | "mongodump" | "redis_rdb" | "restic_volume"
	ContainerID string
	Database    string // Specific DB name, or "all"/"*" for full-cluster dump
	Username    string
	Password    string
	VolumePath  string
}

// IsAllDatabases reports whether a database selector targets every database in the server.
func IsAllDatabases(db string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(db))
	return trimmed == "" || trimmed == "*" || trimmed == "all"
}

// NeedsGzipCompression reports whether the dump stdout should be gzip-compressed while streaming to S3.
// pg_dump -Fc is already compressed internally; mongodump uses --gzip; redis_rdb is binary RDB.
func NeedsGzipCompression(engine, database string) bool {
	switch engine {
	case "mysqldump":
		return true
	case "pg_dump":
		return IsAllDatabases(database) // pg_dumpall emits plain SQL
	default:
		return false
	}
}

// BuildDumpArgs constructs safe CLI argument slices (never invoking sh -c).
func BuildDumpArgs(spec DumpSpec) (binary string, args []string, err error) {
	cid := strings.TrimSpace(spec.ContainerID)
	switch spec.Engine {
	case "pg_dump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		user := strings.TrimSpace(spec.Username)
		if user == "" {
			user = "postgres"
		}
		execArgs := []string{"exec"}
		if spec.Password != "" {
			execArgs = append(execArgs, "-e", "PGPASSWORD="+spec.Password)
		}
		if IsAllDatabases(spec.Database) {
			execArgs = append(execArgs, cid, "pg_dumpall", "-U", user)
			return "docker", execArgs, nil
		}
		db := strings.TrimSpace(spec.Database)
		if strings.HasPrefix(db, "-") {
			return "", nil, errors.New("invalid database name")
		}
		execArgs = append(execArgs, cid, "pg_dump", "-U", user, "-Fc", db)
		return "docker", execArgs, nil

	case "mysqldump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		user := strings.TrimSpace(spec.Username)
		if user == "" {
			user = "root"
		}
		execArgs := []string{"exec"}
		if spec.Password != "" {
			execArgs = append(execArgs, "-e", "MYSQL_PWD="+spec.Password)
		}
		if IsAllDatabases(spec.Database) {
			execArgs = append(execArgs, cid, "mysqldump", "--single-transaction", "--all-databases", "-u", user)
			return "docker", execArgs, nil
		}
		db := strings.TrimSpace(spec.Database)
		if strings.HasPrefix(db, "-") {
			return "", nil, errors.New("invalid database name")
		}
		execArgs = append(execArgs, cid, "mysqldump", "--single-transaction", "-u", user, db)
		return "docker", execArgs, nil

	case "mongodump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		execArgs := []string{"exec", cid, "mongodump", "--archive", "--gzip"}
		if user := strings.TrimSpace(spec.Username); user != "" && spec.Password != "" {
			execArgs = append(execArgs, "--username", user, "--password", spec.Password, "--authenticationDatabase", "admin")
		}
		if !IsAllDatabases(spec.Database) {
			db := strings.TrimSpace(spec.Database)
			if strings.HasPrefix(db, "-") {
				return "", nil, errors.New("invalid database name")
			}
			execArgs = append(execArgs, "--db", db)
		}
		return "docker", execArgs, nil

	case "redis_rdb":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		execArgs := []string{"exec"}
		if spec.Password != "" {
			execArgs = append(execArgs, "-e", "REDISCLI_AUTH="+spec.Password)
		}
		execArgs = append(execArgs, cid, "redis-cli", "--rdb", "-")
		return "docker", execArgs, nil

	case "restic_volume":
		volPath := strings.TrimSpace(spec.VolumePath)
		if volPath == "" || strings.HasPrefix(volPath, "-") {
			return "", nil, errors.New("invalid volume path")
		}
		return "restic", []string{"backup", "--json", volPath}, nil

	default:
		return "", nil, fmt.Errorf("unsupported backup engine %q", spec.Engine)
	}
}

// BuildListDatabasesArgs constructs safe CLI argument slices to inspect databases inside a container.
func BuildListDatabasesArgs(engine, containerID, username string) (binary string, args []string, err error) {
	return BuildListDatabasesArgsWithAuth(engine, containerID, username, "")
}

// BuildListDatabasesArgsWithAuth constructs safe CLI argument slices with optional in-memory password env injection.
func BuildListDatabasesArgsWithAuth(engine, containerID, username, password string) (binary string, args []string, err error) {
	cid := strings.TrimSpace(containerID)
	if cid == "" || strings.HasPrefix(cid, "-") {
		return "", nil, errors.New("invalid container id")
	}
	user := strings.TrimSpace(username)

	switch engine {
	case "pg_dump", "postgres":
		if user == "" {
			user = "postgres"
		}
		execArgs := []string{"exec"}
		if password != "" {
			execArgs = append(execArgs, "-e", "PGPASSWORD="+password)
		}
		execArgs = append(execArgs, cid, "psql", "-U", user, "-Atc", "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname;")
		return "docker", execArgs, nil
	case "mysqldump", "mysql", "mariadb":
		if user == "" {
			user = "root"
		}
		execArgs := []string{"exec"}
		if password != "" {
			execArgs = append(execArgs, "-e", "MYSQL_PWD="+password)
		}
		execArgs = append(execArgs, cid, "mysql", "-u", user, "-N", "-e", "SHOW DATABASES;")
		return "docker", execArgs, nil
	case "mongodump", "mongodb":
		execArgs := []string{"exec", cid, "mongosh", "--quiet"}
		if user != "" && password != "" {
			execArgs = append(execArgs, "--username", user, "--password", password, "--authenticationDatabase", "admin")
		}
		execArgs = append(execArgs, "--eval", "db.adminCommand('listDatabases').databases.map(d => d.name).join('\\n')")
		return "docker", execArgs, nil
	default:
		return "", nil, fmt.Errorf("unsupported database inspection engine %q", engine)
	}
}

// ParseDatabaseList normalizes line-delimited database output while excluding internal system schemas.
func ParseDatabaseList(raw string) []string {
	ignored := map[string]struct{}{
		"information_schema": {},
		"performance_schema": {},
		"mysql":              {},
		"sys":                {},
		"admin":              {},
		"config":             {},
		"local":              {},
	}
	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, line := range strings.Split(raw, "\n") {
		name := strings.TrimSpace(line)
		if name == "" {
			continue
		}
		if _, skip := ignored[strings.ToLower(name)]; skip {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	return out
}

// BuildRestoreArgs constructs safe CLI argument slices to restore a database dump or Restic snapshot.
func BuildRestoreArgs(spec DumpSpec) (binary string, args []string, err error) {
	cid := strings.TrimSpace(spec.ContainerID)
	switch spec.Engine {
	case "pg_dump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		user := strings.TrimSpace(spec.Username)
		if user == "" {
			user = "postgres"
		}
		execArgs := []string{"exec", "-i"}
		if spec.Password != "" {
			execArgs = append(execArgs, "-e", "PGPASSWORD="+spec.Password)
		}
		if IsAllDatabases(spec.Database) {
			execArgs = append(execArgs, cid, "psql", "-U", user)
			return "docker", execArgs, nil
		}
		db := strings.TrimSpace(spec.Database)
		if strings.HasPrefix(db, "-") {
			return "", nil, errors.New("invalid database name")
		}
		execArgs = append(execArgs, cid, "pg_restore", "-U", user, "--clean", "--if-exists", "-d", db)
		return "docker", execArgs, nil
	case "mysqldump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		user := strings.TrimSpace(spec.Username)
		if user == "" {
			user = "root"
		}
		execArgs := []string{"exec", "-i"}
		if spec.Password != "" {
			execArgs = append(execArgs, "-e", "MYSQL_PWD="+spec.Password)
		}
		if IsAllDatabases(spec.Database) {
			execArgs = append(execArgs, cid, "mysql", "-u", user)
			return "docker", execArgs, nil
		}
		db := strings.TrimSpace(spec.Database)
		if strings.HasPrefix(db, "-") {
			return "", nil, errors.New("invalid database name")
		}
		execArgs = append(execArgs, cid, "mysql", "-u", user, db)
		return "docker", execArgs, nil
	case "mongodump":
		if cid == "" || strings.HasPrefix(cid, "-") {
			return "", nil, errors.New("invalid container id")
		}
		execArgs := []string{"exec", "-i", cid, "mongorestore", "--archive", "--gzip", "--drop"}
		if user := strings.TrimSpace(spec.Username); user != "" && spec.Password != "" {
			execArgs = append(execArgs, "--username", user, "--password", spec.Password, "--authenticationDatabase", "admin")
		}
		return "docker", execArgs, nil
	case "restic_volume":
		volPath := strings.TrimSpace(spec.VolumePath)
		if volPath == "" || strings.HasPrefix(volPath, "-") {
			return "", nil, errors.New("invalid volume path")
		}
		return "restic", []string{"restore", "latest", "--target", volPath}, nil
	default:
		return "", nil, fmt.Errorf("unsupported restore engine %q", spec.Engine)
	}
}

// StreamUploadSink models an atomic multipart S3 uploader that MUST abort on stream failure.
type StreamUploadSink interface {
	UploadChunk(ctx context.Context, data []byte) error
	Complete(ctx context.Context, sha256Hex string) error
	Abort(ctx context.Context) error
}

// RunResult summarizes a fault-tolerant backup run.
type RunResult struct {
	BytesUploaded int64
	ChecksumSHA   string
	Completed     bool
}

// StreamToS3Atomically streams backup bytes into S3, computing SHA-256 and calling Abort on any error.
func StreamToS3Atomically(
	ctx context.Context,
	src io.Reader,
	sink StreamUploadSink,
	secrets []string,
) (RunResult, error) {
	return StreamToS3AtomicallyVerified(ctx, src, sink, false, nil, secrets)
}

// StreamToS3AtomicallyVerified streams backup bytes (optionally gzip-compressed) into S3 and MUST verify
// `waitDump()` exits 0 AND non-zero bytes were uploaded BEFORE calling `sink.Complete()`.
// Any error aborts the S3 multipart upload immediately (Architectural Invariant #8).
func StreamToS3AtomicallyVerified(
	ctx context.Context,
	src io.Reader,
	sink StreamUploadSink,
	compressGzip bool,
	waitDump func() error,
	secrets []string,
) (RunResult, error) {
	scrubber := redactor.New(secrets...)
	hasher := sha256.New()
	var total int64

	uploadChunk := func(chunk []byte) error {
		if len(chunk) == 0 {
			return nil
		}
		_, _ = hasher.Write(chunk)
		if upErr := sink.UploadChunk(ctx, chunk); upErr != nil {
			return upErr
		}
		total += int64(len(chunk))
		return nil
	}

	reader := src
	var pipeErrCh chan error
	if compressGzip {
		pr, pw := io.Pipe()
		pipeErrCh = make(chan error, 1)
		go func() {
			gz := gzip.NewWriter(pw)
			_, copyErr := io.Copy(gz, src)
			closeErr := gz.Close()
			if copyErr != nil {
				_ = pw.CloseWithError(copyErr)
				pipeErrCh <- copyErr
				return
			}
			if closeErr != nil {
				_ = pw.CloseWithError(closeErr)
				pipeErrCh <- closeErr
				return
			}
			_ = pw.Close()
			pipeErrCh <- nil
		}()
		reader = pr
	}

	buf := make([]byte, 32*1024)
	for {
		n, readErr := reader.Read(buf)
		if n > 0 {
			if upErr := uploadChunk(buf[:n]); upErr != nil {
				_ = sink.Abort(ctx)
				if waitDump != nil {
					_ = waitDump()
				}
				return RunResult{}, fmt.Errorf("s3 chunk upload failed (multipart aborted): %s", scrubber.Scrub(upErr.Error()))
			}
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			_ = sink.Abort(ctx)
			if waitDump != nil {
				_ = waitDump()
			}
			return RunResult{}, fmt.Errorf("dump stream failed (multipart aborted): %s", scrubber.Scrub(readErr.Error()))
		}
	}

	if pipeErrCh != nil {
		if pErr := <-pipeErrCh; pErr != nil {
			_ = sink.Abort(ctx)
			if waitDump != nil {
				_ = waitDump()
			}
			return RunResult{}, fmt.Errorf("gzip stream failed (multipart aborted): %s", scrubber.Scrub(pErr.Error()))
		}
	}

	// CRITICAL Invariant #8: verify dump exit status BEFORE calling CompleteMultipartUpload!
	if waitDump != nil {
		if waitErr := waitDump(); waitErr != nil {
			_ = sink.Abort(ctx)
			return RunResult{}, fmt.Errorf("dump exited with error (multipart aborted): %s", scrubber.Scrub(waitErr.Error()))
		}
	}

	if total <= 0 {
		_ = sink.Abort(ctx)
		return RunResult{}, errors.New("dump produced 0 bytes (multipart aborted)")
	}

	sum := hex.EncodeToString(hasher.Sum(nil))
	if err := sink.Complete(ctx, sum); err != nil {
		_ = sink.Abort(ctx)
		return RunResult{}, fmt.Errorf("s3 complete failed (multipart aborted): %s", scrubber.Scrub(err.Error()))
	}

	return RunResult{
		BytesUploaded: total,
		ChecksumSHA:   sum,
		Completed:     true,
	}, nil
}

// ShouldRunGFSPrune enforces Architectural Invariant #8: NEVER prune old snapshots unless the new backup succeeded cleanly.
func ShouldRunGFSPrune(res RunResult, runErr error) bool {
	return runErr == nil && res.Completed && res.BytesUploaded > 0 && len(res.ChecksumSHA) == 64
}
