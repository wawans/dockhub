// Package agent implements the worker/builder daemon runtime (dockhub-agent).
package agent

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/backup"
	"github.com/wawans/dockhub/services/agent/internal/builder"
	"github.com/wawans/dockhub/services/agent/internal/dockerops"
	"github.com/wawans/dockhub/services/agent/internal/redactor"
	"github.com/wawans/dockhub/services/agent/internal/version"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
)

// Config configures the outbound dockhub-agent connection to dockhub-hub.
type Config struct {
	HubAddr           string
	NodeID            string
	AgentToken        string
	CertFile          string
	KeyFile           string
	CAFile            string
	AllowPlain        bool
	HeartbeatInterval time.Duration
	MetricsInterval   time.Duration
	InventoryInterval time.Duration
}

// Runner maintains a persistent outbound gRPC ControlChannel with exponential reconnect backoff.
type Runner struct {
	cfg       Config
	logger    *slog.Logger
	redactor  *redactor.Redactor
	docker    *dockerops.Runtime
	builder   *builder.Engine
	streams   *streamManager
	startedAt time.Time
}

// New creates a new dockhub-agent Runner.
func New(cfg Config, logger *slog.Logger) *Runner {
	if cfg.HeartbeatInterval <= 0 {
		cfg.HeartbeatInterval = 15 * time.Second
	}
	if cfg.MetricsInterval <= 0 {
		cfg.MetricsInterval = 15 * time.Second
	}
	if cfg.InventoryInterval <= 0 {
		cfg.InventoryInterval = 30 * time.Second
	}
	r := redactor.New()
	if cfg.AgentToken != "" {
		r.Register(cfg.AgentToken)
	}
	return &Runner{
		cfg:       cfg,
		logger:    logger,
		redactor:  r,
		docker:    dockerops.NewRuntime(nil),
		builder:   builder.NewEngine(1, nil),
		streams:   newStreamManager(),
		startedAt: time.Now(),
	}
}

// Run connects outbound to dockhub-hub and retries with capped exponential backoff until ctx is canceled.
func (r *Runner) Run(ctx context.Context) error {
	backoff := time.Second
	const maxBackoff = 30 * time.Second

	for {
		err := r.connectOnce(ctx)
		r.streams.closeAll()
		if ctx.Err() != nil {
			r.logger.Info("dockhub-agent stopped cleanly")
			return nil
		}
		r.logger.Warn("hub connection dropped, retrying", "error", r.redactor.Scrub(err.Error()), "backoff", backoff.String())

		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil
		case <-timer.C:
		}
		if backoff < maxBackoff {
			backoff *= 2
			if backoff > maxBackoff {
				backoff = maxBackoff
			}
		}
	}
}

func (r *Runner) connectOnce(ctx context.Context) error {
	dialOpt, err := r.dialCredentials()
	if err != nil {
		return err
	}

	conn, err := grpc.NewClient(r.cfg.HubAddr, dialOpt)
	if err != nil {
		return fmt.Errorf("create gRPC client for %s: %w", r.cfg.HubAddr, err)
	}
	defer func() { _ = conn.Close() }()

	authCtx := r.withAuthMetadata(ctx)
	client := agentv1.NewNodeServiceClient(conn)

	stream, err := client.ControlChannel(authCtx)
	if err != nil {
		return fmt.Errorf("open ControlChannel: %w", err)
	}

	var sendMu sync.Mutex
	streamClosed := false
	safeSend := func(ev *agentv1.AgentEvent) error {
		sendMu.Lock()
		defer sendMu.Unlock()
		if streamClosed {
			return io.EOF
		}
		return stream.Send(ev)
	}
	safeCloseSend := func() {
		sendMu.Lock()
		defer sendMu.Unlock()
		if !streamClosed {
			streamClosed = true
			_ = stream.CloseSend()
		}
	}

	if err := safeSend(r.buildHeartbeatEvent(ctx)); err != nil {
		return fmt.Errorf("send initial heartbeat: %w", err)
	}

	if _, err := client.PushMetrics(authCtx, r.buildMetricsBatch(ctx)); err != nil {
		return fmt.Errorf("initial PushMetrics failed: %w", err)
	}

	// Push initial real Docker inventory snapshot immediately on connect.
	go r.pushInventoryEvent(ctx, safeSend)

	r.logger.Info("dockhub-agent ControlChannel connected",
		"hub_addr", r.cfg.HubAddr,
		"node_id", r.cfg.NodeID,
		"arch", runtime.GOARCH,
		"version", version.Version,
	)

	recvErrCh := make(chan error, 1)
	go func() {
		for {
			cmd, recvErr := stream.Recv()
			if errors.Is(recvErr, io.EOF) {
				recvErrCh <- io.EOF
				return
			}
			if recvErr != nil {
				recvErrCh <- recvErr
				return
			}
			switch cmd.GetType() {
			case "stream_open", "stream_stdin", "stream_resize", "stream_close":
				r.handleHubCommand(ctx, cmd, safeSend)
			default:
				go r.handleHubCommand(ctx, cmd, safeSend)
			}
		}
	}()

	hbTicker := time.NewTicker(r.cfg.HeartbeatInterval)
	defer hbTicker.Stop()
	metricsTicker := time.NewTicker(r.cfg.MetricsInterval)
	defer metricsTicker.Stop()
	invTicker := time.NewTicker(r.cfg.InventoryInterval)
	defer invTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			safeCloseSend()
			return nil
		case recvErr := <-recvErrCh:
			safeCloseSend()
			return recvErr
		case <-hbTicker.C:
			if sendErr := safeSend(r.buildHeartbeatEvent(ctx)); sendErr != nil {
				return fmt.Errorf("send heartbeat: %w", sendErr)
			}
		case <-metricsTicker.C:
			if _, pushErr := client.PushMetrics(authCtx, r.buildMetricsBatch(ctx)); pushErr != nil {
				return fmt.Errorf("push metrics: %w", pushErr)
			}
		case <-invTicker.C:
			go r.pushInventoryEvent(ctx, safeSend)
		}
	}
}

func (r *Runner) pushInventoryEvent(ctx context.Context, safeSend func(*agentv1.AgentEvent) error) {
	invCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	inv := r.docker.CollectInventory(invCtx, runtime.GOARCH)
	raw, err := json.Marshal(inv)
	if err != nil {
		return
	}
	_ = safeSend(&agentv1.AgentEvent{
		NodeId:          r.cfg.NodeID,
		TimestampUnixMs: time.Now().UnixMilli(),
		Payload: &agentv1.AgentEvent_CommandStatus{
			CommandStatus: &agentv1.CommandStatusEvent{
				CommandId: "inventory-sync",
				Status:    "inventory_snapshot",
				Meta:      map[string]string{"inventory_json": string(raw)},
			},
		},
	})
}

func (r *Runner) handleHubCommand(
	ctx context.Context,
	cmd *agentv1.HubCommand,
	safeSend func(*agentv1.AgentEvent) error,
) {
	cmdID := cmd.GetCommandId()
	emitStatus := func(cs *agentv1.CommandStatusEvent) {
		_ = safeSend(&agentv1.AgentEvent{
			NodeId:          r.cfg.NodeID,
			TimestampUnixMs: time.Now().UnixMilli(),
			Payload:         &agentv1.AgentEvent_CommandStatus{CommandStatus: cs},
		})
	}

	switch cmd.GetType() {
	case "stream_open":
		r.streams.open(ctx, cmdID, cmd.GetPayloadJson(), emitStatus)
		return
	case "stream_stdin":
		r.streams.writeStdin(cmdID, cmd.GetPayloadJson())
		return
	case "stream_resize":
		r.streams.resize(cmdID, cmd.GetPayloadJson())
		return
	case "stream_close":
		r.streams.close(cmdID)
		return
	case "sync_inventory":
		r.pushInventoryEvent(ctx, safeSend)
		emitStatus(&agentv1.CommandStatusEvent{CommandId: cmdID, Status: "completed"})
		return
	}

	emitProgress := func(targetID, line string) {
		if targetID == "" || strings.TrimSpace(line) == "" {
			return
		}
		meta := map[string]string{
			"log_line": r.redactor.Scrub(line),
		}
		if strings.HasPrefix(targetID, "registry:") {
			meta["registry_id"] = strings.TrimPrefix(targetID, "registry:")
		} else {
			meta["deployment_id"] = targetID
		}
		emitStatus(&agentv1.CommandStatusEvent{
			CommandId: cmdID,
			Status:    "progress",
			Meta:      meta,
		})
	}

	meta, err := r.executeCommand(ctx, cmd, emitProgress)
	if err != nil {
		emitStatus(&agentv1.CommandStatusEvent{
			CommandId:    cmdID,
			Status:       "failed",
			ErrorMessage: r.redactor.Scrub(err.Error()),
			Meta:         meta,
		})
		return
	}

	// Refresh inventory immediately after any mutating Docker operation.
	if cmd.GetType() == "deploy_app" || cmd.GetType() == "compose_deploy" || cmd.GetType() == "registry_deploy" {
		r.pushInventoryEvent(ctx, safeSend)
	} else {
		go r.pushInventoryEvent(ctx, safeSend)
	}

	emitStatus(&agentv1.CommandStatusEvent{
		CommandId: cmdID,
		Status:    "completed",
		Meta:      meta,
	})
}

func (r *Runner) executeCommand(
	ctx context.Context,
	cmd *agentv1.HubCommand,
	emitProgress func(deploymentID, line string),
) (map[string]string, error) {
	switch cmd.GetType() {
	case "docker_object":
		var req struct {
			ObjectType string    `json:"object_type"`
			Action     string    `json:"action"`
			TargetID   string    `json:"target_id"`
			Options    stringMap `json:"options"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		optsBytes, _ := json.Marshal(req.Options)
		out, err := r.docker.ManageObject(ctx, &agentv1.ManageDockerObjectRequest{
			CommandId:   cmd.GetCommandId(),
			ObjectType:  req.ObjectType,
			Action:      req.Action,
			TargetId:    req.TargetID,
			OptionsJson: optsBytes,
		})
		if err != nil {
			return nil, err
		}
		return map[string]string{"output": strings.TrimSpace(string(out))}, nil

	case "container_resize":
		var req struct {
			ContainerID   string `json:"docker_container_id"`
			CPUMillicores int32  `json:"cpu_millicores"`
			MemoryMB      int32  `json:"memory_mb"`
			PidsLimit     int32  `json:"pids_limit"`
			RestartPolicy string `json:"restart_policy"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		err := r.docker.UpdateContainerResources(ctx, &agentv1.UpdateContainerResourcesRequest{
			CommandId:         cmd.GetCommandId(),
			DockerContainerId: req.ContainerID,
			Limits: &agentv1.ResourceLimits{
				CpuMillicores: req.CPUMillicores,
				MemoryMb:      req.MemoryMB,
				PidsLimit:     req.PidsLimit,
				RestartPolicy: req.RestartPolicy,
			},
		})
		return map[string]string{"resized": "true"}, err

	case "volume_list_files":
		var req struct {
			Mountpoint string `json:"mountpoint"`
			Path       string `json:"path"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		entries, err := dockerops.ListVolumeFiles(req.Mountpoint, req.Path)
		if err != nil {
			return nil, err
		}
		raw, _ := json.Marshal(entries)
		return map[string]string{"entries_json": string(raw)}, nil

	case "volume_mutate_file":
		var req struct {
			Mountpoint string `json:"mountpoint"`
			Action     string `json:"action"`
			Path       string `json:"path"`
			NewPath    string `json:"new_path"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		if err := dockerops.MutateVolumeFile(req.Mountpoint, req.Action, req.Path, req.NewPath); err != nil {
			return nil, err
		}
		return map[string]string{"mutated": "true"}, nil

	case "deploy_app":
		var req struct {
			DeploymentID   string `json:"deployment_id"`
			ApplicationID  string `json:"application_id"`
			EnvironmentID  string `json:"environment_id"`
			ProjectSlug    string `json:"project_slug"`
			AppName        string `json:"app_name"`
			AppSlug        string `json:"app_slug"`
			ResourcePrefix string `json:"resource_prefix"`
			ImageRef       string `json:"image_ref"`
			SkipPull       bool   `json:"skip_pull"`
			RegistryAuth   *struct {
				RegistryURL string `json:"registry_url"`
				Username    string `json:"username"`
				Password    string `json:"password"`
				CACertPEM   string `json:"ca_cert_pem"`
			} `json:"registry_auth"`
			ExposedPort           int      `json:"exposed_port"`
			BindIP                string   `json:"bind_ip"`
			HealthCheckPath       string   `json:"health_check_path"`
			HealthCheckTimeoutSec int      `json:"health_check_timeout_sec"`
			ReadinessTimeoutSec   int      `json:"readiness_timeout_sec"`
			StartCommand          string   `json:"start_command"`
			EnvLines              []string `json:"env_lines"`
			Secrets               []string `json:"secrets"`
			CPUMillicores         int32    `json:"cpu_millicores"`
			MemoryMB              int32    `json:"memory_mb"`
			PidsLimit             int32    `json:"pids_limit"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		var limits *agentv1.ResourceLimits
		if req.CPUMillicores > 0 || req.MemoryMB > 0 || req.PidsLimit > 0 {
			limits = &agentv1.ResourceLimits{
				CpuMillicores: req.CPUMillicores,
				MemoryMb:      req.MemoryMB,
				PidsLimit:     req.PidsLimit,
			}
		}
		var regAuth *agentv1.RegistryAuth
		regCAPEM := ""
		if req.RegistryAuth != nil && strings.TrimSpace(req.RegistryAuth.RegistryURL) != "" {
			regAuth = &agentv1.RegistryAuth{
				RegistryUrl: req.RegistryAuth.RegistryURL,
				Username:    req.RegistryAuth.Username,
				Password:    req.RegistryAuth.Password,
			}
			regCAPEM = req.RegistryAuth.CACertPEM
		}
		res, err := r.docker.DeployImageContainer(ctx, dockerops.DeployImageSpec{
			CommandID:             cmd.GetCommandId(),
			DeploymentID:          req.DeploymentID,
			ApplicationID:         req.ApplicationID,
			EnvironmentID:         req.EnvironmentID,
			ProjectSlug:           req.ProjectSlug,
			AppName:               req.AppName,
			AppSlug:               req.AppSlug,
			ResourcePrefix:        req.ResourcePrefix,
			ImageRef:              req.ImageRef,
			SkipPull:              req.SkipPull,
			RegistryAuth:          regAuth,
			RegistryCACertPEM:     regCAPEM,
			ExposedPort:           req.ExposedPort,
			BindIP:                req.BindIP,
			HealthCheckPath:       req.HealthCheckPath,
			HealthCheckTimeoutSec: req.HealthCheckTimeoutSec,
			ReadinessTimeoutSec:   req.ReadinessTimeoutSec,
			StartCommand:          req.StartCommand,
			EnvLines:              req.EnvLines,
			SecretValues:          req.Secrets,
			Limits:                limits,
		}, func(line string) {
			emitProgress(req.DeploymentID, line)
		})
		if err != nil {
			return nil, err
		}
		namesJSON, _ := json.Marshal(res.ContainerNames)
		prevIDsJSON, _ := json.Marshal(res.PreviousContainerIDs)
		deployedJSON, _ := json.Marshal(res.DeployedContainers)
		return map[string]string{
			"container_id":                res.ContainerID,
			"container_name":              res.ContainerName,
			"container_names_json":        string(namesJSON),
			"deployed_containers_json":    string(deployedJSON),
			"image_digest":                res.ImageDigest,
			"bound_port":                  strconv.Itoa(res.BoundPort),
			"state":                       res.State,
			"blue_green":                  strconv.FormatBool(res.BlueGreen),
			"previous_container_ids_json": string(prevIDsJSON),
		}, nil

	case "git_build_image":
		var req struct {
			DeploymentID       string    `json:"deployment_id"`
			RepoURL            string    `json:"repo_url"`
			GitBranch          string    `json:"git_branch"`
			GitAuthToken       string    `json:"git_auth_token"`
			GitSSHPrivateKey   string    `json:"git_ssh_private_key"`
			RootDirectory      string    `json:"root_directory"`
			UseRepoRootContext bool      `json:"use_repo_root_context"`
			BuildType          string    `json:"build_type"`
			PHPRuntime         string    `json:"php_runtime"`
			DockerfilePath     string    `json:"dockerfile_path"`
			OutputImageTag     string    `json:"output_image_tag"`
			TargetPlatform     string    `json:"target_platform"`
			PushToRegistry     bool      `json:"push_to_registry"`
			BuildSecrets       stringMap `json:"build_secrets"`
			Secrets            []string  `json:"secrets"`
			RegistryAuth       *struct {
				RegistryURL string `json:"registry_url"`
				Username    string `json:"username"`
				Password    string `json:"password"`
				CACertPEM   string `json:"ca_cert_pem"`
			} `json:"registry_auth"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		var regAuth *agentv1.RegistryAuth
		regCAPEM := ""
		if req.RegistryAuth != nil && strings.TrimSpace(req.RegistryAuth.RegistryURL) != "" {
			regAuth = &agentv1.RegistryAuth{
				RegistryUrl: req.RegistryAuth.RegistryURL,
				Username:    req.RegistryAuth.Username,
				Password:    req.RegistryAuth.Password,
			}
			regCAPEM = req.RegistryAuth.CACertPEM
		}
		res, err := r.builder.BuildFromGit(ctx, builder.BuildGitSpec{
			CommandID:          cmd.GetCommandId(),
			RepoURL:            req.RepoURL,
			GitBranch:          req.GitBranch,
			GitAuthToken:       req.GitAuthToken,
			GitSSHPrivateKey:   req.GitSSHPrivateKey,
			RootDirectory:      req.RootDirectory,
			UseRepoRootContext: req.UseRepoRootContext,
			BuildType:          req.BuildType,
			PHPRuntime:         req.PHPRuntime,
			DockerfilePath:     req.DockerfilePath,
			OutputImageTag:     req.OutputImageTag,
			TargetPlatform:     req.TargetPlatform,
			PushToRegistry:     req.PushToRegistry,
			RegistryAuth:       regAuth,
			RegistryCACertPEM:  regCAPEM,
			BuildSecrets:       map[string]string(req.BuildSecrets),
			SecretValues:       req.Secrets,
		}, func(line string) {
			emitProgress(req.DeploymentID, line)
		})
		if err != nil {
			return nil, err
		}
		return map[string]string{
			"image_tag":    res.ImageTag,
			"image_digest": res.ImageDigest,
		}, nil

	case "compose_deploy":
		var req struct {
			DeploymentID            string   `json:"deployment_id"`
			StackID                 string   `json:"stack_id"`
			ApplicationID           string   `json:"application_id"`
			EnvironmentID           string   `json:"environment_id"`
			ProjectSlug             string   `json:"project_slug"`
			AppName                 string   `json:"app_name"`
			AppSlug                 string   `json:"app_slug"`
			ResourcePrefix          string   `json:"resource_prefix"`
			Action                  string   `json:"action"`
			ComposeYAML             string   `json:"compose_yaml"`
			GitRepo                 string   `json:"git_repo"`
			GitBranch               string   `json:"git_branch"`
			GitAuthToken            string   `json:"git_auth_token"`
			GitSSHPrivateKey        string   `json:"git_ssh_private_key"`
			RootDirectory           string   `json:"root_directory"`
			ComposeFilePath         string   `json:"compose_file_path"`
			ExposedPort             int      `json:"exposed_port"`
			BindIP                  string   `json:"bind_ip"`
			HealthCheckPath         string   `json:"health_check_path"`
			HealthCheckTimeoutSec   int      `json:"health_check_timeout_sec"`
			ReadinessTimeoutSec     int      `json:"readiness_timeout_sec"`
			RemoveVolumes           bool     `json:"remove_volumes"`
			NamespaceContainerNames bool     `json:"namespace_container_names"`
			EnvLines                []string `json:"env_lines"`
			Secrets                 []string `json:"secrets"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		appID := req.ApplicationID
		if appID == "" {
			appID = req.StackID
		}
		res, err := r.docker.DeployComposeStack(ctx, dockerops.DeployComposeSpec{
			CommandID:               cmd.GetCommandId(),
			DeploymentID:            req.DeploymentID,
			StackID:                 req.StackID,
			ApplicationID:           appID,
			EnvironmentID:           req.EnvironmentID,
			ProjectSlug:             req.ProjectSlug,
			AppName:                 req.AppName,
			AppSlug:                 req.AppSlug,
			ResourcePrefix:          req.ResourcePrefix,
			Action:                  req.Action,
			ComposeYAML:             req.ComposeYAML,
			GitRepo:                 req.GitRepo,
			GitBranch:               req.GitBranch,
			GitAuthToken:            req.GitAuthToken,
			GitSSHPrivateKey:        req.GitSSHPrivateKey,
			RootDirectory:           req.RootDirectory,
			ComposeFilePath:         req.ComposeFilePath,
			ExposedPort:             req.ExposedPort,
			BindIP:                  req.BindIP,
			HealthCheckPath:         req.HealthCheckPath,
			HealthCheckTimeoutSec:   req.HealthCheckTimeoutSec,
			ReadinessTimeoutSec:     req.ReadinessTimeoutSec,
			RemoveVolumes:           req.RemoveVolumes,
			NamespaceContainerNames: req.NamespaceContainerNames,
			EnvLines:                req.EnvLines,
			SecretValues:            req.Secrets,
		}, func(line string) {
			emitProgress(req.DeploymentID, line)
		})
		if err != nil {
			return nil, err
		}
		namesJSON, _ := json.Marshal(res.ContainerNames)
		prevIDsJSON, _ := json.Marshal(res.PreviousContainerIDs)
		deployedJSON, _ := json.Marshal(res.DeployedContainers)
		return map[string]string{
			"container_id":                res.ContainerID,
			"container_name":              res.ContainerName,
			"container_names_json":        string(namesJSON),
			"deployed_containers_json":    string(deployedJSON),
			"bound_port":                  strconv.Itoa(res.BoundPort),
			"state":                       res.State,
			"output":                      res.Output,
			"blue_green":                  strconv.FormatBool(res.BlueGreen),
			"previous_container_ids_json": string(prevIDsJSON),
			"previous_compose_project":    res.PreviousComposeProject,
		}, nil

	case "retire_previous_release":
		var req struct {
			DeploymentID           string   `json:"deployment_id"`
			ApplicationID          string   `json:"application_id"`
			ContainerIDs           []string `json:"container_ids"`
			PreviousComposeProject string   `json:"previous_compose_project"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		retired := r.docker.RetirePreviousRelease(ctx, req.ApplicationID, req.ContainerIDs, req.PreviousComposeProject, func(line string) {
			emitProgress(req.DeploymentID, line)
		})
		return map[string]string{
			"retired_count": strconv.Itoa(retired),
		}, nil

	case "run_scheduled_task":
		var req struct {
			Mode           string   `json:"mode"`
			TargetID       string   `json:"target_id"`
			ImageRef       string   `json:"image_ref"`
			Network        string   `json:"network"`
			Command        string   `json:"command"`
			TimeoutSeconds int      `json:"timeout_seconds"`
			Secrets        []string `json:"secrets"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		res, err := r.docker.RunScheduledTask(ctx, dockerops.ScheduledTaskSpec{
			Mode:           req.Mode,
			TargetID:       req.TargetID,
			ImageRef:       req.ImageRef,
			Network:        req.Network,
			Command:        req.Command,
			TimeoutSeconds: req.TimeoutSeconds,
			SecretValues:   req.Secrets,
		})
		if err != nil {
			return nil, err
		}
		return map[string]string{
			"exit_code":   strconv.Itoa(res.ExitCode),
			"duration_ms": strconv.FormatInt(res.DurationMs, 10),
			"output":      res.Output,
		}, nil

	case "run_backup":
		var req struct {
			Engine           string `json:"engine"`
			ContainerID      string `json:"container_id"`
			Database         string `json:"database"`
			Username         string `json:"username"`
			VolumeName       string `json:"volume_name"`
			VolumePath       string `json:"volume_path"`
			RepoPath         string `json:"repo_path"`
			EndpointURL      string `json:"endpoint_url"`
			Region           string `json:"region"`
			Bucket           string `json:"bucket"`
			ObjectKey        string `json:"object_key"`
			PathStyle        bool   `json:"path_style"`
			AccessKey        string `json:"access_key"`
			SecretKey        string `json:"secret_key"`
			ResticPassword   string `json:"restic_password"`
			RetentionDaily   int    `json:"retention_daily"`
			RetentionWeekly  int    `json:"retention_weekly"`
			RetentionMonthly int    `json:"retention_monthly"`
			RunResticGFS     bool   `json:"run_restic_gfs"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		if req.Engine == "restic_volume" {
			repoPath := strings.TrimSpace(req.RepoPath)
			if repoPath == "" {
				repoPath = strings.TrimSpace(req.ObjectKey)
			}
			rSpec := backup.ResticSpec{
				EndpointURL: req.EndpointURL,
				Region:      req.Region,
				Bucket:      req.Bucket,
				RepoPath:    repoPath,
				AccessKey:   req.AccessKey,
				SecretKey:   req.SecretKey,
				Password:    req.ResticPassword,
				VolumeName:  req.VolumeName,
				VolumePath:  req.VolumePath,
			}
			rRes, err := backup.RunResticBackup(ctx, rSpec)
			if err != nil {
				return nil, err
			}
			gfsPruned := "false"
			if req.RunResticGFS && rRes.SnapshotID != "" {
				if pruneErr := backup.PruneResticGFS(ctx, rSpec, req.RetentionDaily, req.RetentionWeekly, req.RetentionMonthly); pruneErr == nil {
					gfsPruned = "true"
				}
			}
			return map[string]string{
				"bytes_uploaded": strconv.FormatInt(rRes.BytesUploaded, 10),
				"data_added":     strconv.FormatInt(rRes.DataAdded, 10),
				"snapshot_id":    rRes.SnapshotID,
				"checksum":       rRes.ChecksumSHA,
				"runtime_mode":   rRes.RuntimeMode,
				"gfs_safe":       "true",
				"gfs_pruned":     gfsPruned,
			}, nil
		}

		// Auto-detect container DB credentials in memory (never logged or persisted on disk).
		detected := backup.DetectContainerDBEnv(ctx, req.Engine, req.ContainerID)
		username := strings.TrimSpace(req.Username)
		if username == "" || ((username == "postgres" || username == "root") && detected.Username != "") {
			if detected.Username != "" {
				username = detected.Username
			}
		}
		database := strings.TrimSpace(req.Database)
		if database == "" && detected.Database != "" {
			database = detected.Database
		}
		secrets := append([]string{req.SecretKey, req.AccessKey, req.ResticPassword}, detected.Secrets...)
		scrubber := redactor.New(secrets...)

		bin, args, err := backup.BuildDumpArgs(backup.DumpSpec{
			Engine:      req.Engine,
			ContainerID: req.ContainerID,
			Database:    database,
			Username:    username,
			Password:    detected.Password,
			VolumePath:  req.VolumePath,
		})
		if err != nil {
			return nil, err
		}

		sink, err := backup.NewS3MultipartSink(ctx, backup.S3TargetConfig{
			EndpointURL: req.EndpointURL,
			Region:      req.Region,
			Bucket:      req.Bucket,
			ObjectKey:   req.ObjectKey,
			PathStyle:   req.PathStyle,
			AccessKey:   req.AccessKey,
			SecretKey:   req.SecretKey,
		})
		if err != nil {
			return nil, errors.New(scrubber.Scrub(err.Error()))
		}
		dumpCmd := exec.CommandContext(ctx, bin, args...)
		stdout, err := dumpCmd.StdoutPipe()
		if err != nil {
			_ = sink.Abort(ctx)
			return nil, err
		}
		var stderrBuf bytes.Buffer
		dumpCmd.Stderr = &stderrBuf
		if err := dumpCmd.Start(); err != nil {
			_ = sink.Abort(ctx)
			return nil, errors.New(scrubber.Scrub(err.Error()))
		}

		var waitOnce sync.Once
		var waitErr error
		waitDump := func() error {
			waitOnce.Do(func() {
				waitErr = dumpCmd.Wait()
				if waitErr != nil {
					stderrMsg := strings.TrimSpace(stderrBuf.String())
					if stderrMsg != "" {
						waitErr = fmt.Errorf("%w: %s", waitErr, stderrMsg)
					}
				}
			})
			return waitErr
		}

		compressGzip := backup.NeedsGzipCompression(req.Engine, database)
		res, streamErr := backup.StreamToS3AtomicallyVerified(ctx, stdout, sink, compressGzip, waitDump, secrets)
		if streamErr != nil {
			if dumpCmd.Process != nil {
				_ = dumpCmd.Process.Kill()
			}
			_ = waitDump()
			return nil, streamErr
		}
		return map[string]string{
			"bytes_uploaded": fmt.Sprintf("%d", res.BytesUploaded),
			"checksum":       res.ChecksumSHA,
			"gfs_safe":       fmt.Sprintf("%v", backup.ShouldRunGFSPrune(res, nil)),
		}, nil

	case "list_databases":
		var req struct {
			Engine      string `json:"engine"`
			ContainerID string `json:"container_id"`
			Username    string `json:"username"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		detected := backup.DetectContainerDBEnv(ctx, req.Engine, req.ContainerID)
		username := strings.TrimSpace(req.Username)
		if username == "" && detected.Username != "" {
			username = detected.Username
		}
		scrubber := redactor.New(detected.Secrets...)
		bin, args, err := backup.BuildListDatabasesArgsWithAuth(req.Engine, req.ContainerID, username, detected.Password)
		if err != nil {
			return nil, err
		}
		out, err := exec.CommandContext(ctx, bin, args...).CombinedOutput()
		if err != nil {
			return nil, fmt.Errorf("list databases failed: %s: %s", scrubber.Scrub(err.Error()), scrubber.Scrub(strings.TrimSpace(string(out))))
		}
		dbs := backup.ParseDatabaseList(string(out))
		dbsJSON, _ := json.Marshal(dbs)
		return map[string]string{"databases_json": string(dbsJSON)}, nil

	case "restore_backup":
		var req struct {
			Engine         string `json:"engine"`
			ContainerID    string `json:"container_id"`
			Database       string `json:"database"`
			Username       string `json:"username"`
			VolumeName     string `json:"volume_name"`
			VolumePath     string `json:"volume_path"`
			RepoPath       string `json:"repo_path"`
			SnapshotID     string `json:"snapshot_id"`
			EndpointURL    string `json:"endpoint_url"`
			Region         string `json:"region"`
			Bucket         string `json:"bucket"`
			ObjectKey      string `json:"object_key"`
			PathStyle      bool   `json:"path_style"`
			AccessKey      string `json:"access_key"`
			SecretKey      string `json:"secret_key"`
			ResticPassword string `json:"restic_password"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		if req.Engine == "restic_volume" {
			repoPath := strings.TrimSpace(req.RepoPath)
			snapID := strings.TrimSpace(req.SnapshotID)
			if repoPath == "" {
				if left, right, ok := strings.Cut(strings.TrimSpace(req.ObjectKey), "#"); ok {
					repoPath = left
					if snapID == "" {
						snapID = right
					}
				} else {
					repoPath = strings.TrimSpace(req.ObjectKey)
				}
			}
			err := backup.RunResticRestore(ctx, backup.ResticSpec{
				EndpointURL: req.EndpointURL,
				Region:      req.Region,
				Bucket:      req.Bucket,
				RepoPath:    repoPath,
				AccessKey:   req.AccessKey,
				SecretKey:   req.SecretKey,
				Password:    req.ResticPassword,
				VolumeName:  req.VolumeName,
				VolumePath:  req.VolumePath,
				SnapshotID:  snapID,
			})
			if err != nil {
				return nil, err
			}
			return map[string]string{"restored": "true"}, nil
		}

		detected := backup.DetectContainerDBEnv(ctx, req.Engine, req.ContainerID)
		username := strings.TrimSpace(req.Username)
		if username == "" || ((username == "postgres" || username == "root") && detected.Username != "") {
			if detected.Username != "" {
				username = detected.Username
			}
		}
		secrets := append([]string{req.SecretKey, req.AccessKey, req.ResticPassword}, detected.Secrets...)
		scrubber := redactor.New(secrets...)

		bin, args, err := backup.BuildRestoreArgs(backup.DumpSpec{
			Engine:      req.Engine,
			ContainerID: req.ContainerID,
			Database:    req.Database,
			Username:    username,
			Password:    detected.Password,
			VolumePath:  req.VolumePath,
		})
		if err != nil {
			return nil, err
		}
		stream, err := backup.DownloadObject(ctx, backup.S3TargetConfig{
			EndpointURL: req.EndpointURL,
			Region:      req.Region,
			Bucket:      req.Bucket,
			ObjectKey:   req.ObjectKey,
			PathStyle:   req.PathStyle,
			AccessKey:   req.AccessKey,
			SecretKey:   req.SecretKey,
		})
		if err != nil {
			return nil, errors.New(scrubber.Scrub(err.Error()))
		}
		defer func() { _ = stream.Close() }()

		var stdinReader io.Reader = stream
		if strings.HasSuffix(strings.ToLower(req.ObjectKey), ".gz") && req.Engine != "mongodump" {
			gz, gzErr := gzip.NewReader(stream)
			if gzErr != nil {
				return nil, fmt.Errorf("open gzip restore stream: %w", gzErr)
			}
			defer func() { _ = gz.Close() }()
			stdinReader = gz
		}

		restoreCmd := exec.CommandContext(ctx, bin, args...)
		restoreCmd.Stdin = stdinReader
		out, runErr := restoreCmd.CombinedOutput()
		if runErr != nil {
			return nil, fmt.Errorf("restore exited with error: %s: %s", scrubber.Scrub(runErr.Error()), scrubber.Scrub(strings.TrimSpace(string(out))))
		}
		return map[string]string{"restored": "true"}, nil

	case "delete_backup_snapshot":
		var req struct {
			Engine         string `json:"engine"`
			RepoPath       string `json:"repo_path"`
			SnapshotID     string `json:"snapshot_id"`
			EndpointURL    string `json:"endpoint_url"`
			Region         string `json:"region"`
			Bucket         string `json:"bucket"`
			ObjectKey      string `json:"object_key"`
			PathStyle      bool   `json:"path_style"`
			AccessKey      string `json:"access_key"`
			SecretKey      string `json:"secret_key"`
			ResticPassword string `json:"restic_password"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		scrubber := redactor.New(req.SecretKey, req.AccessKey, req.ResticPassword)
		if req.Engine == "restic_volume" {
			repoPath := strings.TrimSpace(req.RepoPath)
			snapID := strings.TrimSpace(req.SnapshotID)
			if repoPath == "" {
				if left, right, ok := strings.Cut(strings.TrimSpace(req.ObjectKey), "#"); ok {
					repoPath = left
					if snapID == "" {
						snapID = right
					}
				}
			}
			if snapID == "" || repoPath == "" {
				return map[string]string{"deleted": "false"}, nil
			}
			if err := backup.ForgetResticSnapshot(ctx, backup.ResticSpec{
				EndpointURL: req.EndpointURL,
				Region:      req.Region,
				Bucket:      req.Bucket,
				RepoPath:    repoPath,
				AccessKey:   req.AccessKey,
				SecretKey:   req.SecretKey,
				Password:    req.ResticPassword,
				SnapshotID:  snapID,
			}); err != nil {
				return nil, err
			}
			return map[string]string{"deleted": "true"}, nil
		}
		if err := backup.DeleteObject(ctx, backup.S3TargetConfig{
			EndpointURL: req.EndpointURL,
			Region:      req.Region,
			Bucket:      req.Bucket,
			ObjectKey:   req.ObjectKey,
			PathStyle:   req.PathStyle,
			AccessKey:   req.AccessKey,
			SecretKey:   req.SecretKey,
		}); err != nil {
			return nil, errors.New(scrubber.Scrub(err.Error()))
		}
		return map[string]string{"deleted": "true"}, nil

	case "registry_deploy":
		var req struct {
			Driver       string `json:"driver"`
			RegistryID   string `json:"registry_id"`
			RegistryName string `json:"registry_name"`
			BindIP       string `json:"bind_ip"`
			Port         int    `json:"port"`
			Username     string `json:"username"`
			HtpasswdHash string `json:"htpasswd_hash"`
			Architecture string `json:"architecture"`
			TLSCertPEM   string `json:"tls_cert_pem"`
			TLSKeyPEM    string `json:"tls_key_pem"`
			CACertPEM    string `json:"ca_cert_pem"`
		}
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		res, err := dockerops.DeployManagedRegistry(ctx, dockerops.DeployRegistrySpec{
			Driver:       req.Driver,
			RegistryID:   req.RegistryID,
			RegistryName: req.RegistryName,
			BindIP:       req.BindIP,
			Port:         req.Port,
			Username:     req.Username,
			HtpasswdHash: req.HtpasswdHash,
			Architecture: req.Architecture,
			TLSCertPEM:   req.TLSCertPEM,
			TLSKeyPEM:    req.TLSKeyPEM,
			CACertPEM:    req.CACertPEM,
		}, func(line string) {
			emitProgress("registry:"+req.RegistryID, line)
		})
		if err != nil {
			return nil, err
		}
		return map[string]string{
			"driver":         res.Driver,
			"container_id":   res.ContainerID,
			"container_name": res.ContainerName,
			"volume_name":    res.VolumeName,
			"image_ref":      res.ImageRef,
			"bound_port":     strconv.Itoa(res.BoundPort),
			"registry_url":   res.RegistryURL,
		}, nil

	case "upgrade_agent":
		var req SelfUpdateRequest
		if err := json.Unmarshal(cmd.GetPayloadJson(), &req); err != nil {
			return nil, err
		}
		execPath, err := os.Executable()
		if err != nil {
			return nil, fmt.Errorf("resolve current executable: %w", err)
		}
		if resolved, err := filepath.EvalSymlinks(execPath); err == nil && resolved != "" {
			execPath = resolved
		}
		res, err := PerformSelfUpdate(ctx, req, execPath)
		if err != nil {
			return nil, err
		}
		r.logger.Info("agent binary upgraded; scheduling clean restart via systemd",
			"previous_version", res.PreviousVersion,
			"target_version", res.TargetVersion,
			"sha256", res.SHA256,
			"binary_path", res.BinaryPath,
		)
		// Exit cleanly after response flushes over ControlChannel so systemd Restart=always boots the new binary.
		time.AfterFunc(600*time.Millisecond, func() {
			os.Exit(0)
		})
		return map[string]string{
			"previous_version": res.PreviousVersion,
			"target_version":   res.TargetVersion,
			"sha256":           res.SHA256,
			"binary_path":      res.BinaryPath,
			"bytes_written":    strconv.FormatInt(res.BytesWritten, 10),
			"restarting":       "true",
		}, nil

	default:
		return nil, fmt.Errorf("unsupported command type %q", cmd.GetType())
	}
}

func (r *Runner) withAuthMetadata(ctx context.Context) context.Context {
	pairs := []string{"x-dockhub-node-id", r.cfg.NodeID}
	if r.cfg.AgentToken != "" {
		pairs = append(pairs, "authorization", "Bearer "+r.cfg.AgentToken)
	}
	return metadata.AppendToOutgoingContext(ctx, pairs...)
}

func (r *Runner) buildHeartbeatEvent(ctx context.Context) *agentv1.AgentEvent {
	uptime := uint64(max(0, int64(time.Since(r.startedAt).Seconds())))
	return &agentv1.AgentEvent{
		NodeId:          r.cfg.NodeID,
		TimestampUnixMs: time.Now().UnixMilli(),
		Payload: &agentv1.AgentEvent_Heartbeat{
			Heartbeat: &agentv1.Heartbeat{
				AgentVersion:      version.Version,
				DockerVersion:     DetectDockerVersion(ctx),
				Architecture:      runtime.GOARCH,
				SupportsDiskQuota: DetectDiskQuotaSupport(),
				UptimeSeconds:     uptime,
			},
		},
	}
}

func (r *Runner) buildMetricsBatch(ctx context.Context) *agentv1.MetricsBatch {
	return &agentv1.MetricsBatch{
		NodeId:          r.cfg.NodeID,
		TimestampUnixMs: time.Now().UnixMilli(),
		Host:            CollectHostMetrics(ctx),
	}
}

func (r *Runner) dialCredentials() (grpc.DialOption, error) {
	if r.cfg.AllowPlain {
		return grpc.WithTransportCredentials(insecure.NewCredentials()), nil
	}
	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS13}
	if r.cfg.CertFile != "" && r.cfg.KeyFile != "" {
		cert, err := tls.LoadX509KeyPair(r.cfg.CertFile, r.cfg.KeyFile)
		if err != nil {
			return nil, fmt.Errorf("load agent client certificate: %w", err)
		}
		tlsCfg.Certificates = []tls.Certificate{cert}
	}
	if r.cfg.CAFile != "" {
		caPEM, err := os.ReadFile(r.cfg.CAFile)
		if err != nil {
			return nil, fmt.Errorf("read hub CA certificate: %w", err)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(caPEM) {
			return nil, fmt.Errorf("parse hub CA certificate: invalid PEM")
		}
		tlsCfg.RootCAs = pool
	}
	return grpc.WithTransportCredentials(credentials.NewTLS(tlsCfg)), nil
}
