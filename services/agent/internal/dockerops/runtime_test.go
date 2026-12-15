package dockerops_test

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/dockerops"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

type fakeExecutor struct {
	lastBin  string
	lastArgs []string
	stdout   []byte
	stderr   []byte
	err      error
}

func (f *fakeExecutor) Run(_ context.Context, binary string, args []string) ([]byte, []byte, error) {
	f.lastBin = binary
	f.lastArgs = append([]string(nil), args...)
	return f.stdout, f.stderr, f.err
}

func TestBuildLogDriverAndDiskQuotaArgs(t *testing.T) {
	t.Parallel()

	defaultLogs := dockerops.BuildLogDriverArgs(nil)
	wantDefault := []string{"--log-driver=json-file", "--log-opt=max-size=20m", "--log-opt=max-file=3"}
	if !reflect.DeepEqual(defaultLogs, wantDefault) {
		t.Fatalf("default log args = %v, want %v", defaultLogs, wantDefault)
	}

	limits := &agentv1.ResourceLimits{
		DiskLimitMb:  10240,
		LogMaxSizeMb: 50,
		LogMaxFiles:  5,
	}
	customLogs := dockerops.BuildLogDriverArgs(limits)
	wantCustom := []string{"--log-driver=json-file", "--log-opt=max-size=50m", "--log-opt=max-file=5"}
	if !reflect.DeepEqual(customLogs, wantCustom) {
		t.Fatalf("custom log args = %v, want %v", customLogs, wantCustom)
	}

	hardQuota := dockerops.BuildDiskQuotaArgs(limits, true)
	wantQuota := []string{"--storage-opt", "size=10240m"}
	if !reflect.DeepEqual(hardQuota, wantQuota) {
		t.Fatalf("hard disk quota = %v, want %v", hardQuota, wantQuota)
	}
	if unsupported := dockerops.BuildDiskQuotaArgs(limits, false); unsupported != nil {
		t.Fatalf("expected nil storage-opt on ext4/unsupported fs, got %v", unsupported)
	}

	soft := dockerops.EvaluateSoftDiskQuota(900*1024*1024, 1000)
	if !soft.WarningLevel || soft.Exceeded {
		t.Fatalf("unexpected soft quota status at 90%%: %+v", soft)
	}
	softExceeded := dockerops.EvaluateSoftDiskQuota(1024*1024*1024, 1000)
	if !softExceeded.Exceeded {
		t.Fatalf("expected Exceeded=true when usage >= limit")
	}
}

func TestUpdateContainerResourcesInPlace(t *testing.T) {
	t.Parallel()

	exec := &fakeExecutor{}
	rt := dockerops.NewRuntime(exec)

	err := rt.UpdateContainerResources(context.Background(), &agentv1.UpdateContainerResourcesRequest{
		CommandId:         "cmd-1",
		DockerContainerId: "abcdef123456",
		Limits: &agentv1.ResourceLimits{
			CpuMillicores: 1500,
			MemoryMb:      1024,
			PidsLimit:     256,
			RestartPolicy: "unless-stopped",
		},
	})
	if err != nil {
		t.Fatalf("UpdateContainerResources failed: %v", err)
	}

	want := []string{
		"update",
		"--cpus", "1.5",
		"--memory", "1024m",
		"--memory-swap", "2048m",
		"--pids-limit", "256",
		"--restart", "unless-stopped",
		"abcdef123456",
	}
	if exec.lastBin != "docker" || !reflect.DeepEqual(exec.lastArgs, want) {
		t.Fatalf("got %s %v, want docker %v", exec.lastBin, exec.lastArgs, want)
	}

	// Flag injection attempt rejected
	if err := rt.UpdateContainerResources(context.Background(), &agentv1.UpdateContainerResourcesRequest{
		DockerContainerId: "--privileged",
		Limits:            &agentv1.ResourceLimits{MemoryMb: 512},
	}); err == nil {
		t.Fatalf("expected error on flag-like container id")
	}
}

func TestManageObjectAndComposeRedaction(t *testing.T) {
	t.Parallel()

	exec := &fakeExecutor{stdout: []byte("Deploying with DB_PASS=ultra-secret-pw\n")}
	rt := dockerops.NewRuntime(exec)

	_, err := rt.ManageObject(context.Background(), &agentv1.ManageDockerObjectRequest{
		ObjectType:  "network",
		Action:      "connect",
		TargetId:    "shop_private_net",
		OptionsJson: []byte(`{"container":"storefront-api"}`),
	})
	if err != nil {
		t.Fatalf("ManageObject network connect failed: %v", err)
	}
	wantNet := []string{"network", "connect", "shop_private_net", "storefront-api"}
	if !reflect.DeepEqual(exec.lastArgs, wantNet) {
		t.Fatalf("got %v, want %v", exec.lastArgs, wantNet)
	}

	out, err := rt.RunComposeAction(context.Background(), &agentv1.DeployComposeRequest{
		StackId:       "stack-01",
		Action:        "down",
		RemoveVolumes: false,
		SecretValues:  []string{"ultra-secret-pw"},
	}, "/tmp/compose.yml")
	if err != nil {
		t.Fatalf("RunComposeAction failed: %v", err)
	}
	if strings.Contains(out, "ultra-secret-pw") || !strings.Contains(out, "***REDACTED***") {
		t.Fatalf("expected secret to be redacted from compose output, got %q", out)
	}
	for _, arg := range exec.lastArgs {
		if arg == "--volumes" {
			t.Fatalf("compose down must NOT include --volumes when RemoveVolumes=false")
		}
	}
}
