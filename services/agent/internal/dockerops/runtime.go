// Package dockerops provides safe, argument-array Docker & Compose execution helpers
// (never sh -c interpolation), in-place resource updates, mandatory log rotation,
// 2-layer disk quota enforcement, and Go 1.24 os.Root-confined Volume Browser ops.
package dockerops

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"

	"github.com/wawans/dockhub/services/agent/internal/redactor"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// Default mandatory Docker json-file log rotation limits.
const (
	DefaultLogMaxSizeMB = 20
	DefaultLogMaxFiles  = 3
)

// CommandExecutor abstracts OS command execution for deterministic unit tests.
type CommandExecutor interface {
	Run(ctx context.Context, binary string, args []string) (stdout, stderr []byte, err error)
}

// ExecRunner executes binaries directly via exec.CommandContext with explicit argument slices.
type ExecRunner struct{}

// Run executes binary with args directly (never invoking a shell).
func (ExecRunner) Run(ctx context.Context, binary string, args []string) ([]byte, []byte, error) {
	cmd := exec.CommandContext(ctx, binary, args...)
	var outBuf, errBuf bytes.Buffer
	cmd.Stdout = &outBuf
	cmd.Stderr = &errBuf
	err := cmd.Run()
	return outBuf.Bytes(), errBuf.Bytes(), err
}

// Runtime wraps Docker & Compose operations with secret redaction.
type Runtime struct {
	DockerBinary string
	Executor     CommandExecutor
}

// NewRuntime returns a Runtime configured with the standard docker CLI binary.
func NewRuntime(executor CommandExecutor) *Runtime {
	if executor == nil {
		executor = ExecRunner{}
	}
	return &Runtime{
		DockerBinary: "docker",
		Executor:     executor,
	}
}

// BuildLogDriverArgs returns mandatory Docker json-file log rotation flags so logs cannot fill host disks.
func BuildLogDriverArgs(limits *agentv1.ResourceLimits) []string {
	maxSize := DefaultLogMaxSizeMB
	maxFiles := DefaultLogMaxFiles
	if limits != nil {
		if limits.GetLogMaxSizeMb() > 0 {
			maxSize = int(limits.GetLogMaxSizeMb())
		}
		if limits.GetLogMaxFiles() > 0 {
			maxFiles = int(limits.GetLogMaxFiles())
		}
	}
	return []string{
		"--log-driver=json-file",
		fmt.Sprintf("--log-opt=max-size=%dm", maxSize),
		fmt.Sprintf("--log-opt=max-file=%d", maxFiles),
	}
}

// BuildDiskQuotaArgs enforces Layer 1 hard overlay2/XFS storage-opt quotas when the host supports pquota.
func BuildDiskQuotaArgs(limits *agentv1.ResourceLimits, supportsDiskQuota bool) []string {
	if !supportsDiskQuota || limits == nil || limits.GetDiskLimitMb() <= 0 {
		return nil
	}
	return []string{"--storage-opt", fmt.Sprintf("size=%dm", limits.GetDiskLimitMb())}
}

// DiskQuotaStatus summarizes Layer 2 soft disk quota monitoring for filesystems without hard XFS pquota.
type DiskQuotaStatus struct {
	UsedBytes    uint64
	LimitBytes   uint64
	UsagePct     float64
	Exceeded     bool
	WarningLevel bool
}

// EvaluateSoftDiskQuota evaluates container writable layer + volume usage against a soft disk limit.
func EvaluateSoftDiskQuota(usedBytes uint64, diskLimitMB int32) DiskQuotaStatus {
	if diskLimitMB <= 0 {
		return DiskQuotaStatus{UsedBytes: usedBytes}
	}
	limitBytes := uint64(diskLimitMB) * 1024 * 1024
	pct := (float64(usedBytes) / float64(limitBytes)) * 100.0
	return DiskQuotaStatus{
		UsedBytes:    usedBytes,
		LimitBytes:   limitBytes,
		UsagePct:     pct,
		Exceeded:     usedBytes >= limitBytes,
		WarningLevel: pct >= 85.0,
	}
}

// BuildContainerUpdateArgs constructs a `docker update` argument slice for in-place resize without restarts.
func BuildContainerUpdateArgs(containerID string, limits *agentv1.ResourceLimits) ([]string, error) {
	cid := strings.TrimSpace(containerID)
	if cid == "" || strings.HasPrefix(cid, "-") {
		return nil, errors.New("invalid container id")
	}
	if limits == nil {
		return nil, errors.New("resource limits are required")
	}

	args := []string{"update"}

	if cpu := limits.GetCpuMillicores(); cpu > 0 {
		cpus := strconv.FormatFloat(float64(cpu)/1000.0, 'f', -1, 64)
		args = append(args, "--cpus", cpus)
	}
	if mem := limits.GetMemoryMb(); mem > 0 {
		args = append(args, "--memory", fmt.Sprintf("%dm", mem))
		swap := limits.GetMemorySwapMb()
		if swap < mem {
			swap = mem * 2
		}
		args = append(args, "--memory-swap", fmt.Sprintf("%dm", swap))
	}
	if pids := limits.GetPidsLimit(); pids > 0 {
		args = append(args, "--pids-limit", strconv.Itoa(int(pids)))
	}
	if rp := strings.TrimSpace(limits.GetRestartPolicy()); rp != "" {
		switch rp {
		case "no", "always", "unless-stopped", "on-failure":
			args = append(args, "--restart", rp)
		default:
			return nil, fmt.Errorf("unsupported restart policy %q", rp)
		}
	}

	if len(args) == 1 {
		return nil, errors.New("no resource limit attributes specified for update")
	}

	args = append(args, cid)
	return args, nil
}

// UpdateContainerResources applies CPU, RAM, PIDs, and restart policy updates live in-place.
func (r *Runtime) UpdateContainerResources(ctx context.Context, req *agentv1.UpdateContainerResourcesRequest) error {
	args, err := BuildContainerUpdateArgs(req.GetDockerContainerId(), req.GetLimits())
	if err != nil {
		return err
	}
	_, stderr, err := r.Executor.Run(ctx, r.DockerBinary, args)
	if err != nil {
		return fmt.Errorf("docker update failed: %w: %s", err, strings.TrimSpace(string(stderr)))
	}
	return nil
}

// BuildManageObjectArgs builds safe Docker CLI argument arrays for container, volume, network, and image actions.
func BuildManageObjectArgs(req *agentv1.ManageDockerObjectRequest) ([]string, error) {
	objType := strings.TrimSpace(req.GetObjectType())
	action := strings.TrimSpace(req.GetAction())
	target := strings.TrimSpace(req.GetTargetId())

	if target != "" && strings.HasPrefix(target, "-") {
		return nil, errors.New("invalid target id")
	}

	var opts map[string]string
	if len(req.GetOptionsJson()) > 0 {
		if err := json.Unmarshal(req.GetOptionsJson(), &opts); err != nil {
			return nil, fmt.Errorf("invalid options_json: %w", err)
		}
	}

	switch objType {
	case "container":
		if target == "" {
			return nil, errors.New("container target_id is required")
		}
		switch action {
		case "start", "pause", "unpause", "stop", "restart", "inspect":
			return []string{"container", action, target}, nil
		case "remove":
			return []string{"container", "rm", "-f", target}, nil
		default:
			return nil, fmt.Errorf("unsupported container action %q", action)
		}

	case "volume":
		switch action {
		case "create":
			if target == "" {
				return nil, errors.New("volume name is required")
			}
			args := []string{"volume", "create"}
			if driver := strings.TrimSpace(opts["driver"]); driver != "" && !strings.HasPrefix(driver, "-") {
				args = append(args, "--driver", driver)
			}
			return append(args, target), nil
		case "remove":
			if target == "" {
				return nil, errors.New("volume name is required")
			}
			return []string{"volume", "rm", target}, nil
		case "inspect":
			if target == "" {
				return nil, errors.New("volume name is required")
			}
			return []string{"volume", "inspect", target}, nil
		default:
			return nil, fmt.Errorf("unsupported volume action %q", action)
		}

	case "network":
		switch action {
		case "create":
			if target == "" {
				return nil, errors.New("network name is required")
			}
			args := []string{"network", "create"}
			if driver := strings.TrimSpace(opts["driver"]); driver != "" && !strings.HasPrefix(driver, "-") {
				args = append(args, "--driver", driver)
			}
			if subnet := strings.TrimSpace(opts["subnet"]); subnet != "" && !strings.HasPrefix(subnet, "-") {
				args = append(args, "--subnet", subnet)
			}
			if opts["internal_only"] == "true" {
				args = append(args, "--internal")
			}
			return append(args, target), nil
		case "remove":
			if target == "" {
				return nil, errors.New("network name is required")
			}
			return []string{"network", "rm", target}, nil
		case "connect", "disconnect":
			container := strings.TrimSpace(opts["container"])
			if target == "" || container == "" || strings.HasPrefix(container, "-") {
				return nil, errors.New("network target_id and options.container are required")
			}
			return []string{"network", action, target, container}, nil
		default:
			return nil, fmt.Errorf("unsupported network action %q", action)
		}

	case "image":
		if target == "" {
			return nil, errors.New("image target_id is required")
		}
		switch action {
		case "pull":
			return []string{"image", "pull", target}, nil
		case "remove":
			return []string{"image", "rm", target}, nil
		case "inspect":
			return []string{"image", "inspect", target}, nil
		default:
			return nil, fmt.Errorf("unsupported image action %q", action)
		}

	default:
		return nil, fmt.Errorf("unsupported object_type %q", objType)
	}
}

// ManageObject executes a single validated Docker object operation.
func (r *Runtime) ManageObject(ctx context.Context, req *agentv1.ManageDockerObjectRequest) ([]byte, error) {
	args, err := BuildManageObjectArgs(req)
	if err != nil {
		return nil, err
	}
	stdout, stderr, err := r.Executor.Run(ctx, r.DockerBinary, args)
	if err != nil {
		return nil, fmt.Errorf("docker %s %s failed: %w: %s",
			req.GetObjectType(), req.GetAction(), err, strings.TrimSpace(string(stderr)))
	}
	return stdout, nil
}

// BuildComposeArgs builds safe `docker compose` argument slices (remove_volumes defaults false).
func BuildComposeArgs(req *agentv1.DeployComposeRequest, composeFile string) ([]string, error) {
	stackID := strings.TrimSpace(req.GetStackId())
	if stackID == "" || strings.ContainsAny(stackID, " /\\;|&$`") {
		return nil, errors.New("invalid stack_id")
	}
	if strings.TrimSpace(composeFile) == "" {
		return nil, errors.New("compose file path is required")
	}

	projectName := SafeResourcePrefix("", "", "", stackID)
	base := []string{"compose", "-p", projectName, "-f", composeFile}

	switch strings.TrimSpace(req.GetAction()) {
	case "up":
		return append(base, "up", "-d", "--remove-orphans"), nil
	case "pull":
		return append(base, "pull"), nil
	case "restart":
		return append(base, "restart"), nil
	case "stop":
		return append(base, "stop"), nil
	case "down":
		base = append(base, "down")
		if req.GetRemoveVolumes() {
			base = append(base, "--volumes")
		}
		return base, nil
	default:
		return nil, fmt.Errorf("unsupported compose action %q", req.GetAction())
	}
}

// RunComposeAction runs a Compose stack lifecycle command and scrubs registered secrets from output.
func (r *Runtime) RunComposeAction(
	ctx context.Context,
	req *agentv1.DeployComposeRequest,
	composeFile string,
) (string, error) {
	args, err := BuildComposeArgs(req, composeFile)
	if err != nil {
		return "", err
	}
	scrubber := redactor.New(req.GetSecretValues()...)
	stdout, stderr, runErr := r.Executor.Run(ctx, r.DockerBinary, args)
	combined := scrubber.Scrub(string(stdout) + "\n" + string(stderr))
	if runErr != nil {
		return combined, fmt.Errorf("docker compose %s failed: %w", req.GetAction(), runErr)
	}
	return strings.TrimSpace(combined), nil
}
