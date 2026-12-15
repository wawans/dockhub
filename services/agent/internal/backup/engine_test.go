package backup_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"slices"
	"strings"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/backup"
)

type fakeS3Sink struct {
	chunks    int
	written   bytes.Buffer
	completed bool
	aborted   bool
	failAfter int
}

func (f *fakeS3Sink) UploadChunk(_ context.Context, data []byte) error {
	f.chunks++
	_, _ = f.written.Write(data)
	if f.failAfter > 0 && f.chunks >= f.failAfter {
		return errors.New("network timeout with secret=s3_super_secret")
	}
	return nil
}

func (f *fakeS3Sink) Complete(_ context.Context, _ string) error {
	f.completed = true
	return nil
}

func (f *fakeS3Sink) Abort(_ context.Context) error {
	f.aborted = true
	return nil
}

type failingReader struct{}

func (failingReader) Read(_ []byte) (int, error) {
	return 0, errors.New("pg_dump exited non-zero: password=db_secret_pw")
}

func TestBuildDumpArgsAndAtomicS3AbortAndSafeGFSGate(t *testing.T) {
	t.Parallel()

	bin, args, err := backup.BuildDumpArgs(backup.DumpSpec{
		Engine:      "pg_dump",
		ContainerID: "shop-postgres",
		Database:    "shop_prod",
		Username:    "postgres",
		Password:    "pg_pw",
	})
	if err != nil || bin != "docker" || !slices.Contains(args, "PGPASSWORD=pg_pw") || !slices.Contains(args, "pg_dump") {
		t.Fatalf("BuildDumpArgs pg_dump = (%s, %v, %v)", bin, args, err)
	}

	// All databases uses pg_dumpall / --all-databases
	_, pgAllArgs, err := backup.BuildDumpArgs(backup.DumpSpec{
		Engine:      "pg_dump",
		ContainerID: "shop-postgres",
		Database:    "all",
		Username:    "postgres",
	})
	if err != nil || !slices.Contains(pgAllArgs, "pg_dumpall") {
		t.Fatalf("expected pg_dumpall for Database=all, got (%v, %v)", pgAllArgs, err)
	}
	if !backup.NeedsGzipCompression("pg_dump", "all") || backup.NeedsGzipCompression("pg_dump", "shop_prod") {
		t.Fatalf("NeedsGzipCompression mismatch for pg_dump")
	}

	_, myAllArgs, err := backup.BuildDumpArgs(backup.DumpSpec{
		Engine:      "mysqldump",
		ContainerID: "shop-mysql",
		Database:    "*",
		Username:    "root",
		Password:    "my_pw",
	})
	if err != nil || !slices.Contains(myAllArgs, "--all-databases") || !slices.Contains(myAllArgs, "MYSQL_PWD=my_pw") {
		t.Fatalf("expected --all-databases + MYSQL_PWD for mysqldump, got (%v, %v)", myAllArgs, err)
	}

	// 1. Clean gzip-compressed stream succeeds and unlocks GFS pruning
	okSink := &fakeS3Sink{}
	res, err := backup.StreamToS3AtomicallyVerified(
		context.Background(),
		bytes.NewReader([]byte("CREATE TABLE users(id int);")),
		okSink,
		true,
		func() error { return nil },
		nil,
	)
	if err != nil || !okSink.completed || okSink.aborted {
		t.Fatalf("clean gzip stream failed: res=%+v err=%v sink=%+v", res, err, okSink)
	}
	if !backup.ShouldRunGFSPrune(res, err) {
		t.Fatalf("expected ShouldRunGFSPrune=true after clean backup")
	}
	gz, gzErr := gzip.NewReader(bytes.NewReader(okSink.written.Bytes()))
	if gzErr != nil {
		t.Fatalf("expected valid gzip bytes, got err=%v", gzErr)
	}
	plain, _ := io.ReadAll(gz)
	_ = gz.Close()
	if string(plain) != "CREATE TABLE users(id int);" {
		t.Fatalf("unexpected gunzipped payload %q", string(plain))
	}

	// 2. Non-zero dump exit AFTER stream EOF MUST abort multipart and NEVER call Complete (Invariant #8)
	exitFailSink := &fakeS3Sink{}
	exitRes, exitErr := backup.StreamToS3AtomicallyVerified(
		context.Background(),
		bytes.NewReader([]byte("partial-dump-bytes")),
		exitFailSink,
		false,
		func() error { return errors.New("exit status 1: password=top_secret_db") },
		[]string{"top_secret_db"},
	)
	if exitErr == nil || !exitFailSink.aborted || exitFailSink.completed {
		t.Fatalf("expected multipart abort on non-zero dump exit: err=%v sink=%+v", exitErr, exitFailSink)
	}
	if strings.Contains(exitErr.Error(), "top_secret_db") || !strings.Contains(exitErr.Error(), "***REDACTED***") {
		t.Fatalf("expected secret scrubbed from exit error, got %q", exitErr.Error())
	}
	if backup.ShouldRunGFSPrune(exitRes, exitErr) {
		t.Fatalf("GFS prune MUST NEVER run when dump exits non-zero")
	}

	// 3. Mid-stream dump failure MUST abort S3 multipart, scrub secrets, and block GFS pruning
	failSink := &fakeS3Sink{}
	failRes, failErr := backup.StreamToS3Atomically(context.Background(), failingReader{}, failSink, []string{"db_secret_pw"})
	if failErr == nil || !failSink.aborted || failSink.completed {
		t.Fatalf("expected multipart abort on dump error: err=%v sink=%+v", failErr, failSink)
	}
	if strings.Contains(failErr.Error(), "db_secret_pw") || !strings.Contains(failErr.Error(), "***REDACTED***") {
		t.Fatalf("expected secret scrubbed from error, got %q", failErr.Error())
	}
	if backup.ShouldRunGFSPrune(failRes, failErr) {
		t.Fatalf("GFS prune MUST NEVER run after a failed backup")
	}

	// 4. Empty 0-byte dump MUST abort and NOT trigger GFS prune
	emptySink := &fakeS3Sink{}
	emptyRes, emptyErr := backup.StreamToS3Atomically(context.Background(), io.LimitReader(bytes.NewReader(nil), 0), emptySink, nil)
	if emptyErr == nil || !emptySink.aborted || emptySink.completed {
		t.Fatalf("expected 0-byte dump to abort multipart: err=%v sink=%+v", emptyErr, emptySink)
	}
	if backup.ShouldRunGFSPrune(emptyRes, emptyErr) {
		t.Fatalf("GFS prune MUST NOT run on 0-byte backup")
	}
}

func TestListDatabasesRestoreArgsAndRedisRDB(t *testing.T) {
	t.Parallel()

	bin, args, err := backup.BuildDumpArgs(backup.DumpSpec{Engine: "redis_rdb", ContainerID: "cache-01", Password: "rpw"})
	if err != nil || bin != "docker" || !slices.Contains(args, "REDISCLI_AUTH=rpw") {
		t.Fatalf("BuildDumpArgs redis_rdb = (%s, %v, %v)", bin, args, err)
	}

	bin, args, err = backup.BuildListDatabasesArgsWithAuth("pg_dump", "pg-main", "postgres", "secret")
	if err != nil || bin != "docker" || !slices.Contains(args, "PGPASSWORD=secret") {
		t.Fatalf("BuildListDatabasesArgsWithAuth pg_dump = (%s, %v, %v)", bin, args, err)
	}
	if _, _, badErr := backup.BuildListDatabasesArgs("pg_dump", "-evil", "postgres"); badErr == nil {
		t.Fatalf("expected flag-like container id to be rejected")
	}

	dbs := backup.ParseDatabaseList("postgres\ninformation_schema\napp_prod\nsys\napp_prod\n")
	if len(dbs) != 2 || dbs[0] != "postgres" || dbs[1] != "app_prod" {
		t.Fatalf("ParseDatabaseList unexpected result: %v", dbs)
	}

	rBin, rArgs, rErr := backup.BuildRestoreArgs(backup.DumpSpec{
		Engine:      "pg_dump",
		ContainerID: "pg-main",
		Database:    "app_prod",
		Username:    "postgres",
	})
	if rErr != nil || rBin != "docker" || !slices.Contains(rArgs, "pg_restore") {
		t.Fatalf("BuildRestoreArgs pg_dump = (%s, %v, %v)", rBin, rArgs, rErr)
	}

	_, rAllArgs, rErr := backup.BuildRestoreArgs(backup.DumpSpec{
		Engine:      "pg_dump",
		ContainerID: "pg-main",
		Database:    "all",
		Username:    "postgres",
	})
	if rErr != nil || !slices.Contains(rAllArgs, "psql") {
		t.Fatalf("BuildRestoreArgs pg_dump all should use psql, got (%v, %v)", rAllArgs, rErr)
	}

	rBin, rArgs, rErr = backup.BuildRestoreArgs(backup.DumpSpec{
		Engine:     "restic_volume",
		VolumePath: "/var/lib/docker/volumes/uploads/_data",
	})
	if rErr != nil || rBin != "restic" || rArgs[0] != "restore" {
		t.Fatalf("BuildRestoreArgs restic_volume = (%s, %v, %v)", rBin, rArgs, rErr)
	}
}

func TestResticHelpersAndDBEnvDetection(t *testing.T) {
	t.Parallel()

	repoURL, err := backup.BuildResticRepoURL("https://acct.r2.cloudflarestorage.com/", "develop", "/dockub/test/dockhub/restic/pol-1/")
	if err != nil || repoURL != "s3:https://acct.r2.cloudflarestorage.com/develop/dockub/test/dockhub/restic/pol-1" {
		t.Fatalf("BuildResticRepoURL = (%q, %v)", repoURL, err)
	}

	summaryRaw := `{"message_type":"status","percent_done":0.5}
{"message_type":"summary","files_new":12,"total_bytes_processed":409600,"data_added":128000,"snapshot_id":"a1b2c3d4e5f67890"}`
	snapID, total, added, ok := backup.ParseResticSummary(summaryRaw)
	if !ok || snapID != "a1b2c3d4e5f67890" || total != 409600 || added != 128000 {
		t.Fatalf("ParseResticSummary = (%q, %d, %d, %v)", snapID, total, added, ok)
	}

	firstPath := backup.ParseResticSnapshotFirstPath(`[{"id":"a1b2","paths":["/backup-source"]}]`)
	if firstPath != "/backup-source" {
		t.Fatalf("ParseResticSnapshotFirstPath = %q", firstPath)
	}

	dockerArgs := backup.BuildResticDockerArgs("/tmp/env", "my_vol:/backup-source:ro", "backup", "--json", "/backup-source")
	if !slices.Contains(dockerArgs, backup.DefaultResticImage) || !slices.Contains(dockerArgs, "my_vol:/backup-source:ro") {
		t.Fatalf("BuildResticDockerArgs unexpected: %v", dockerArgs)
	}

	pgEnv := backup.ParseContainerDBEnv("pg_dump", []string{"POSTGRES_USER=app_user", "POSTGRES_PASSWORD=pg_secret", "POSTGRES_DB=app_db"})
	if pgEnv.Username != "app_user" || pgEnv.Password != "pg_secret" || pgEnv.Database != "app_db" || len(pgEnv.Secrets) != 1 {
		t.Fatalf("ParseContainerDBEnv postgres = %+v", pgEnv)
	}

	myEnv := backup.ParseContainerDBEnv("mysqldump", []string{"MARIADB_ROOT_PASSWORD=root_pw", "MARIADB_DATABASE=shop"})
	if myEnv.Username != "root" || myEnv.Password != "root_pw" || myEnv.Database != "shop" {
		t.Fatalf("ParseContainerDBEnv mariadb = %+v", myEnv)
	}
}
