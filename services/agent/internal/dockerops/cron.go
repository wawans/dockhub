package dockerops

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/redactor"
)

// ScheduledTaskSpec configures a scheduled container task execution (docker_exec or ephemeral_container).
type ScheduledTaskSpec struct {
	Mode           string // "docker_exec" | "ephemeral_container"
	TargetID       string
	ImageRef       string
	Network        string
	Command        string
	TimeoutSeconds int
	SecretValues   []string
}

// ScheduledTaskResult captures the real exit code, duration, and redacted output of a scheduled task run.
type ScheduledTaskResult struct {
	ExitCode   int
	DurationMs int64
	Output     string
}

// BuildScheduledTaskArgs builds safe docker CLI argument arrays (zero host shell interpolation).
func BuildScheduledTaskArgs(spec ScheduledTaskSpec) ([]string, error) {
	command := strings.TrimSpace(spec.Command)
	if command == "" {
		return nil, errors.New("scheduled task command is required")
	}

	switch spec.Mode {
	case "", "docker_exec":
		target := strings.TrimSpace(spec.TargetID)
		if target == "" || strings.HasPrefix(target, "-") {
			return nil, errors.New("invalid target container id or name")
		}
		return []string{"exec", target, "sh", "-lc", command}, nil

	case "ephemeral_container":
		img := strings.TrimSpace(spec.ImageRef)
		if img == "" || strings.HasPrefix(img, "-") {
			return nil, errors.New("invalid ephemeral container image")
		}
		args := []string{
			"run", "--rm",
			"--log-driver=json-file", "--log-opt=max-size=10m", "--log-opt=max-file=1",
			"--pids-limit", "128",
		}
		if netName := strings.TrimSpace(spec.Network); netName != "" && !strings.HasPrefix(netName, "-") {
			args = append(args, "--network", netName)
		}
		args = append(args, img, "sh", "-lc", command)
		return args, nil

	default:
		return nil, fmt.Errorf("unsupported scheduled task mode %q", spec.Mode)
	}
}

// RunScheduledTask executes a scheduled command inside the target container and returns redacted output + real exit code.
func (r *Runtime) RunScheduledTask(ctx context.Context, spec ScheduledTaskSpec) (ScheduledTaskResult, error) {
	args, err := BuildScheduledTaskArgs(spec)
	if err != nil {
		return ScheduledTaskResult{ExitCode: 125}, err
	}

	timeoutSec := spec.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = 60
	}
	if timeoutSec > 600 {
		timeoutSec = 600
	}

	taskCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	scrubber := redactor.New(spec.SecretValues...)
	started := time.Now()
	cmd := exec.CommandContext(taskCtx, "docker", args...)
	rawOut, runErr := cmd.CombinedOutput()
	durationMs := time.Since(started).Milliseconds()

	output := scrubber.Scrub(strings.TrimSpace(string(rawOut)))
	if len(output) > 8192 {
		output = output[:8192] + "\n...[truncated]"
	}

	exitCode := 0
	if runErr != nil {
		var exitErr *exec.ExitError
		switch {
		case errors.As(runErr, &exitErr):
			exitCode = exitErr.ExitCode()
		case errors.Is(taskCtx.Err(), context.DeadlineExceeded):
			exitCode = 124
		default:
			exitCode = 1
		}
	}

	return ScheduledTaskResult{
		ExitCode:   exitCode,
		DurationMs: durationMs,
		Output:     output,
	}, nil
}
