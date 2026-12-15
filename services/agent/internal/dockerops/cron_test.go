package dockerops_test

import (
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/dockerops"
)

func TestBuildScheduledTaskArgs(t *testing.T) {
	t.Parallel()

	execArgs, err := dockerops.BuildScheduledTaskArgs(dockerops.ScheduledTaskSpec{
		Mode:     "docker_exec",
		TargetID: "storefront-api",
		Command:  "php artisan schedule:run",
	})
	if err != nil {
		t.Fatalf("BuildScheduledTaskArgs docker_exec failed: %v", err)
	}
	if len(execArgs) != 5 || execArgs[0] != "exec" || execArgs[1] != "storefront-api" || execArgs[4] != "php artisan schedule:run" {
		t.Fatalf("unexpected docker_exec args: %v", execArgs)
	}

	ephArgs, err := dockerops.BuildScheduledTaskArgs(dockerops.ScheduledTaskSpec{
		Mode:     "ephemeral_container",
		ImageRef: "ghcr.io/example/app:v1",
		Network:  "app_net",
		Command:  "php artisan queue:prune-batches",
	})
	if err != nil {
		t.Fatalf("BuildScheduledTaskArgs ephemeral_container failed: %v", err)
	}
	if ephArgs[0] != "run" || ephArgs[1] != "--rm" || ephArgs[len(ephArgs)-1] != "php artisan queue:prune-batches" {
		t.Fatalf("unexpected ephemeral_container args: %v", ephArgs)
	}

	if _, badErr := dockerops.BuildScheduledTaskArgs(dockerops.ScheduledTaskSpec{
		Mode:     "docker_exec",
		TargetID: "--privileged",
		Command:  "id",
	}); badErr == nil {
		t.Fatalf("expected flag-like target id to be rejected")
	}

	if _, badErr := dockerops.BuildScheduledTaskArgs(dockerops.ScheduledTaskSpec{
		Mode:     "docker_exec",
		TargetID: "storefront-api",
		Command:  "   ",
	}); badErr == nil {
		t.Fatalf("expected empty command to be rejected")
	}
}
