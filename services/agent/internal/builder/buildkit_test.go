package builder_test

import (
	"context"
	"strings"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/builder"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

type spyExecutor struct {
	lastArgs []string
	stdout   []byte
}

func (s *spyExecutor) Run(_ context.Context, _ string, args []string) ([]byte, []byte, error) {
	s.lastArgs = append([]string(nil), args...)
	return s.stdout, nil, nil
}

func TestGenerateLaravelDockerfilePresets(t *testing.T) {
	t.Parallel()

	franken := builder.GenerateLaravelDockerfile(builder.LaravelPresetOptions{
		PHPRuntime: "frankenphp",
		PHPVersion: "8.4",
		NodeBuild:  true,
	})
	if !strings.Contains(franken, "dunglas/frankenphp:1-php8.4-alpine") || !strings.Contains(franken, "npm run build") {
		t.Fatalf("unexpected FrankenPHP Dockerfile:\n%s", franken)
	}

	fpm := builder.GenerateLaravelDockerfile(builder.LaravelPresetOptions{
		PHPRuntime: "fpm_nginx",
		PHPVersion: "8.4",
		NodeBuild:  false,
	})
	if !strings.Contains(fpm, "php:8.4-fpm-alpine") || strings.Contains(fpm, "npm run build") {
		t.Fatalf("unexpected FPM Dockerfile:\n%s", fpm)
	}
}

func TestBuildKitSecretPassingAndRedaction(t *testing.T) {
	t.Parallel()

	spy := &spyExecutor{stdout: []byte("Step 1/4: AUTH_TOKEN=ghp_super_secret_build_key\n")}
	eng := builder.NewEngine(1, spy)

	out, err := eng.Build(context.Background(), &agentv1.BuildImageRequest{
		CommandId:       "build-01",
		OutputImageTag:  "zot.internal/dockhub/app:abc1234",
		TargetPlatform:  "linux/amd64",
		PushToRegistry:  true,
		BuildSecrets:    map[string]string{"AUTH_TOKEN": "ghp_super_secret_build_key"},
	}, t.TempDir())
	if err != nil {
		t.Fatalf("Build failed: %v", err)
	}
	if strings.Contains(out, "ghp_super_secret_build_key") || !strings.Contains(out, "***REDACTED***") {
		t.Fatalf("expected build secret redacted, got %q", out)
	}

	joined := strings.Join(spy.lastArgs, " ")
	if !strings.Contains(joined, "--secret id=AUTH_TOKEN,src=") || !strings.Contains(joined, "--push") {
		t.Fatalf("unexpected buildx args: %v", spy.lastArgs)
	}
}

func TestSelectPrunableImageTagsProtectsActiveAndPinned(t *testing.T) {
	t.Parallel()

	releases := []builder.ReleaseRecord{
		{ImageTag: "app:v5", IsActive: true, IsPinned: false},
		{ImageTag: "app:v4", IsActive: false, IsPinned: false},
		{ImageTag: "app:v3", IsActive: false, IsPinned: true},
		{ImageTag: "app:v2", IsActive: false, IsPinned: false},
		{ImageTag: "app:v1", IsActive: false, IsPinned: false},
	}

	pruned := builder.SelectPrunableImageTags(releases, 2)
	if len(pruned) != 2 || pruned[0] != "app:v2" || pruned[1] != "app:v1" {
		t.Fatalf("pruned = %v, want [app:v2 app:v1] (must protect active v5 and pinned v3)", pruned)
	}
}

func TestPrepareBuildxArgsWithCustomDockerfileAndSecrets(t *testing.T) {
	t.Parallel()

	args, cleanup, secVals, err := builder.PrepareBuildxArgs(
		"cmd-123",
		"dockhub/app:abc1234",
		"/tmp/repo/docker/Dockerfile.prod",
		"/tmp/repo",
		"linux/arm64",
		false,
		map[string]string{"APP_KEY": "super_secret_app_key"},
	)
	if err != nil {
		t.Fatalf("PrepareBuildxArgs failed: %v", err)
	}
	defer cleanup()

	if len(secVals) != 1 || secVals[0] != "super_secret_app_key" {
		t.Fatalf("unexpected secret values: %v", secVals)
	}

	joined := strings.Join(args, " ")
	for _, want := range []string{
		"buildx build",
		"--tag dockhub/app:abc1234",
		"--file /tmp/repo/docker/Dockerfile.prod",
		"--platform linux/arm64",
		"--load",
		"--secret id=APP_KEY,src=",
		"/tmp/repo",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("expected buildx args to contain %q, got: %s", want, joined)
		}
	}
}
