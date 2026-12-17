package dockerops

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/gitops"
	"github.com/wawans/dockhub/services/agent/internal/redactor"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// DeployImageSpec defines a single-container image rollout executed by dockhub-agent.
type DeployImageSpec struct {
	CommandID      string
	DeploymentID   string
	ApplicationID  string
	EnvironmentID  string
	ProjectSlug    string
	AppName        string
	AppSlug        string
	ResourcePrefix string
	ImageRef       string
	SkipPull       bool
	RegistryAuth   *agentv1.RegistryAuth
	// RegistryCACertPEM is the Dockhub internal CA for managed HTTPS registries (optional).
	RegistryCACertPEM     string
	ExposedPort           int
	BindIP                string
	HealthCheckPath       string
	HealthCheckTimeoutSec int
	ReadinessTimeoutSec   int
	StartCommand          string
	EnvLines              []string
	SecretValues          []string
	Limits                *agentv1.ResourceLimits
}

// DeployComposeSpec defines a Compose stack rollout executed by dockhub-agent.
type DeployComposeSpec struct {
	CommandID               string
	DeploymentID            string
	StackID                 string
	ApplicationID           string
	EnvironmentID           string
	ProjectSlug             string
	AppName                 string
	AppSlug                 string
	ResourcePrefix          string
	Action                  string
	ComposeYAML             string
	GitRepo                 string
	GitBranch               string
	GitAuthToken            string
	GitSSHPrivateKey        string
	RootDirectory           string
	ComposeFilePath         string
	ExposedPort             int
	BindIP                  string
	HealthCheckPath         string
	HealthCheckTimeoutSec   int
	ReadinessTimeoutSec     int
	RemoveVolumes           bool
	NamespaceContainerNames bool
	EnvLines                []string
	SecretValues            []string
}

// DeployedContainer summarizes a single container started during a rollout, including all published port mappings.
type DeployedContainer struct {
	ContainerID   string   `json:"container_id"`
	ContainerName string   `json:"container_name"`
	ServiceName   string   `json:"service_name,omitempty"`
	BoundPort     int      `json:"bound_port,omitempty"`
	Ports         []string `json:"ports"`
	State         string   `json:"state"`
}

// DeployResult summarizes the live Docker container(s) started by a rollout.
type DeployResult struct {
	ContainerID            string
	ContainerName          string
	ServiceName            string
	ContainerNames         []string
	ImageDigest            string
	BoundPort              int
	Ports                  []string
	LoopbackOnly           bool
	State                  string
	Output                 string
	BlueGreen              bool
	PreviousContainerIDs   []string
	PreviousComposeProject string
	DeployedContainers     []DeployedContainer
}

var nonSlugChars = regexp.MustCompile(`[^a-z0-9-]+`)

func sanitizeSlug(raw string, maxLen int) string {
	clean := strings.Trim(nonSlugChars.ReplaceAllString(strings.ToLower(strings.TrimSpace(raw)), "-"), "-")
	if len(clean) > maxLen {
		clean = strings.Trim(clean[:maxLen], "-")
	}
	return clean
}

// uuidRandomTail extracts the last n hex characters of a UUIDv7 (random entropy tail, not timestamp prefix).
func uuidRandomTail(id string, n int) string {
	hex := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(id)), "-", "")
	if len(hex) <= n {
		return hex
	}
	return hex[len(hex)-n:]
}

// SafeResourcePrefix builds a concise, readable, collision-free Docker prefix (<project>-<app>-<tail4>).
// When an immutable prefix is already persisted on the Application, it is sanitized and reused verbatim.
func SafeResourcePrefix(persistedPrefix, projectSlug, appSlug, appID string) string {
	if clean := sanitizeSlug(persistedPrefix, 32); clean != "" {
		return clean
	}
	proj := sanitizeSlug(projectSlug, 10)
	app := sanitizeSlug(appSlug, 12)
	if app == "" {
		app = "app"
	}
	if proj != "" {
		tail := uuidRandomTail(appID, 4)
		if tail != "" {
			return fmt.Sprintf("%s-%s-%s", proj, app, tail)
		}
		return fmt.Sprintf("%s-%s", proj, app)
	}
	tail := uuidRandomTail(appID, 6)
	if tail != "" {
		return fmt.Sprintf("dh-%s-%s", app, tail)
	}
	return "dh-" + app
}

// SafeContainerName builds a concise, Docker-safe container name for a Dockhub application.
func SafeContainerName(persistedPrefix, projectSlug, appSlug, appID string) string {
	return SafeResourcePrefix(persistedPrefix, projectSlug, appSlug, appID)
}

// RunStreaming executes a binary with explicit argument slices (never sh -c),
// scrubbing registered secrets and emitting every non-empty output line to onLog in real time.
func RunStreaming(
	ctx context.Context,
	binary string,
	args []string,
	scrubber *redactor.Redactor,
	onLog func(line string),
) (string, error) {
	return RunStreamingWithEnv(ctx, binary, args, nil, scrubber, onLog)
}

// RunStreamingWithEnv executes a binary with explicit argument slices and optional extra environment variables.
func RunStreamingWithEnv(
	ctx context.Context,
	binary string,
	args []string,
	extraEnv []string,
	scrubber *redactor.Redactor,
	onLog func(line string),
) (string, error) {
	cmd := exec.CommandContext(ctx, binary, args...)
	if len(extraEnv) > 0 {
		cmd.Env = append(os.Environ(), extraEnv...)
	}
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", err
	}

	var (
		mu    sync.Mutex
		lines []string
	)
	emit := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		if scrubber != nil {
			trimmed = scrubber.Scrub(trimmed)
		}
		mu.Lock()
		lines = append(lines, trimmed)
		mu.Unlock()
		if onLog != nil {
			onLog(trimmed)
		}
	}

	readStream := func(rc io.Reader) {
		scanner := bufio.NewScanner(rc)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		scanner.Split(scanLinesCRorLF)
		for scanner.Scan() {
			emit(scanner.Text())
		}
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		readStream(stdoutPipe)
	}()
	go func() {
		defer wg.Done()
		readStream(stderrPipe)
	}()

	wg.Wait()
	waitErr := cmd.Wait()
	return strings.Join(lines, "\n"), waitErr
}

func scanLinesCRorLF(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	for i, b := range data {
		if b == '\n' || b == '\r' {
			return i + 1, data[:i], nil
		}
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}

// FormatHostPortBind formats a Docker `-p` / Compose `ports:` ephemeral host port mapping
// bound to a specific non-wildcard private IP (IPv4 or IPv6), e.g. `172.17.0.1:0:8080` or
// `[fd7a::1]:0:8080`. Falls back to `0:<port>` when bindIP is empty or invalid.
func FormatHostPortBind(bindIP string, containerPort int) string {
	clean := strings.TrimSpace(bindIP)
	if clean == "" || strings.HasPrefix(clean, "-") {
		return fmt.Sprintf("0:%d", containerPort)
	}
	if parsed := net.ParseIP(strings.Trim(clean, "[]")); parsed != nil {
		if parsed.To4() != nil {
			return fmt.Sprintf("%s:0:%d", parsed.To4().String(), containerPort)
		}
		return fmt.Sprintf("[%s]:0:%d", parsed.String(), containerPort)
	}
	return fmt.Sprintf("%s:0:%d", clean, containerPort)
}

// BuildDeployRunArgs builds safe `docker run` argument slices with log rotation, labels, and port binding.
func BuildDeployRunArgs(spec DeployImageSpec, containerName, envFilePath string) ([]string, error) {
	imageRef := strings.TrimSpace(spec.ImageRef)
	if imageRef == "" || strings.HasPrefix(imageRef, "-") {
		return nil, errors.New("invalid image reference")
	}
	if containerName == "" || strings.HasPrefix(containerName, "-") {
		return nil, errors.New("invalid container name")
	}

	args := []string{
		"run", "-d",
		"--name", containerName,
		"--restart", "unless-stopped",
	}
	args = append(args, BuildLogDriverArgs(spec.Limits)...)

	if spec.Limits != nil {
		if cpu := spec.Limits.GetCpuMillicores(); cpu > 0 {
			cpus := strconv.FormatFloat(float64(cpu)/1000.0, 'f', -1, 64)
			args = append(args, "--cpus", cpus)
		}
		if mem := spec.Limits.GetMemoryMb(); mem > 0 {
			args = append(args, "--memory", fmt.Sprintf("%dm", mem))
			swap := spec.Limits.GetMemorySwapMb()
			if swap < mem {
				swap = mem * 2
			}
			args = append(args, "--memory-swap", fmt.Sprintf("%dm", swap))
		}
		if pids := spec.Limits.GetPidsLimit(); pids > 0 {
			args = append(args, "--pids-limit", strconv.Itoa(int(pids)))
		}
	}

	if spec.ExposedPort > 0 {
		args = append(args, "-p", FormatHostPortBind(spec.BindIP, spec.ExposedPort))
	}

	args = append(args,
		"--label", "dockhub.managed=true",
		"--label", "dockhub.application_id="+spec.ApplicationID,
		"--label", "dockhub.owner="+spec.AppName,
	)
	if spec.EnvironmentID != "" {
		args = append(args, "--label", "dockhub.environment_id="+spec.EnvironmentID)
	}

	if envFilePath != "" {
		args = append(args, "--env-file", envFilePath)
	}

	args = append(args, imageRef)
	if startCmd := strings.TrimSpace(spec.StartCommand); startCmd != "" {
		// Execute the user's custom start command via shell inside the container (overriding image CMD).
		// Host-side docker CLI invocation remains a strict exec.CommandContext argument slice.
		args = append(args, "sh", "-c", startCmd)
	}
	return args, nil
}

// PrepareEphemeralDockerAuth logs into a private/custom OCI registry inside an isolated
// temporary DOCKER_CONFIG directory so credentials never persist on worker disks.
// When registryCAPEM is set (Dockhub-managed registries served over HTTPS with the internal CA),
// the CA is installed under DockerCertsDir first so the daemon trusts the registry certificate.
func PrepareEphemeralDockerAuth(
	ctx context.Context,
	dockerBinary string,
	auth *agentv1.RegistryAuth,
	registryCAPEM string,
	scrubber *redactor.Redactor,
) (extraEnv []string, cleanup func(), err error) {
	cleanup = func() {}
	if auth == nil || strings.TrimSpace(auth.GetRegistryUrl()) == "" || strings.TrimSpace(auth.GetUsername()) == "" {
		return nil, cleanup, nil
	}
	if strings.TrimSpace(registryCAPEM) != "" {
		if _, caErr := EnsureRegistryCA(auth.GetRegistryUrl(), registryCAPEM); caErr != nil {
			return nil, cleanup, fmt.Errorf("trust registry CA: %w", caErr)
		}
	}
	if strings.TrimSpace(dockerBinary) == "" {
		dockerBinary = "docker"
	}

	tmpDir, mkErr := os.MkdirTemp("", "dockhub-dockerauth-*")
	if mkErr != nil {
		return nil, cleanup, fmt.Errorf("create temp docker auth dir: %w", mkErr)
	}
	_ = os.Chmod(tmpDir, 0o700)
	cleanup = func() { _ = os.RemoveAll(tmpDir) }

	regHost := strings.TrimSpace(auth.GetRegistryUrl())
	regHost = strings.TrimPrefix(regHost, "https://")
	regHost = strings.TrimPrefix(regHost, "http://")
	if idx := strings.Index(regHost, "/"); idx > 0 {
		regHost = regHost[:idx]
	}
	if regHost == "" || strings.HasPrefix(regHost, "-") {
		cleanup()
		return nil, func() {}, errors.New("invalid registry URL")
	}

	dockerConfigEnv := "DOCKER_CONFIG=" + tmpDir
	cmd := exec.CommandContext(ctx, dockerBinary, "login", regHost, "-u", strings.TrimSpace(auth.GetUsername()), "--password-stdin")
	cmd.Env = append(os.Environ(), dockerConfigEnv)
	cmd.Stdin = strings.NewReader(auth.GetPassword() + "\n")
	if out, loginErr := cmd.CombinedOutput(); loginErr != nil {
		msg := strings.TrimSpace(string(out))
		if scrubber != nil {
			msg = scrubber.Scrub(msg)
		}
		cleanup()
		return nil, func() {}, fmt.Errorf("docker login %s failed: %w: %s%s", regHost, loginErr, msg, registryLoginHint(msg))
	}

	return []string{dockerConfigEnv}, cleanup, nil
}

// DeployImageContainer pulls an image, starts a labeled container with an ephemeral host port, and inspects it.
func (r *Runtime) DeployImageContainer(
	ctx context.Context,
	spec DeployImageSpec,
	onLog func(line string),
) (*DeployResult, error) {
	secrets := append([]string(nil), spec.SecretValues...)
	if spec.RegistryAuth != nil && spec.RegistryAuth.GetPassword() != "" {
		secrets = append(secrets, spec.RegistryAuth.GetPassword())
	}
	scrubber := redactor.New(secrets...)
	emit := func(line string) {
		if onLog != nil {
			onLog(scrubber.Scrub(line))
		}
	}

	imageRef := strings.TrimSpace(spec.ImageRef)
	if imageRef == "" || strings.HasPrefix(imageRef, "-") {
		return nil, errors.New("image reference is required")
	}

	if spec.SkipPull {
		emit(fmt.Sprintf("[rollout] Using locally built image %s", imageRef))
	} else {
		authEnv, authCleanup, authErr := PrepareEphemeralDockerAuth(ctx, r.DockerBinary, spec.RegistryAuth, spec.RegistryCACertPEM, scrubber)
		if authErr != nil {
			return nil, authErr
		}
		defer authCleanup()

		emit(fmt.Sprintf("[pull] Pulling image %s ...", imageRef))
		pullOut, err := RunStreamingWithEnv(ctx, r.DockerBinary, []string{"pull", imageRef}, authEnv, scrubber, emit)
		if err != nil {
			return nil, fmt.Errorf("docker pull %s failed: %w: %s", imageRef, err, pullOut)
		}
	}

	digest := ""
	if out, _, inspErr := r.Executor.Run(ctx, r.DockerBinary, []string{"image", "inspect", "--format", "{{if .RepoDigests}}{{index .RepoDigests 0}}{{else}}{{.Id}}{{end}}", imageRef}); inspErr == nil {
		rawDigest := strings.TrimSpace(string(out))
		if idx := strings.Index(rawDigest, "@"); idx >= 0 {
			digest = rawDigest[idx+1:]
		} else {
			digest = rawDigest
		}
	}

	envFilePath := ""
	if len(spec.EnvLines) > 0 {
		f, tmpErr := os.CreateTemp("", "dockhub-env-*.env")
		if tmpErr != nil {
			return nil, fmt.Errorf("create temp env file: %w", tmpErr)
		}
		envFilePath = f.Name()
		defer func() { _ = os.Remove(envFilePath) }()
		_ = os.Chmod(envFilePath, 0o600)
		if _, wErr := f.WriteString(strings.Join(spec.EnvLines, "\n") + "\n"); wErr != nil {
			_ = f.Close()
			return nil, fmt.Errorf("write temp env file: %w", wErr)
		}
		_ = f.Close()
	}

	baseName := SafeContainerName(spec.ResourcePrefix, spec.ProjectSlug, spec.AppSlug, spec.ApplicationID)
	prevIDs := r.listAppContainerIDs(ctx, spec.ApplicationID, baseName)

	containerName := baseName
	if len(prevIDs) > 0 {
		suffix := uuidRandomTail(spec.DeploymentID, 6)
		if suffix == "" {
			suffix = strconv.FormatInt(time.Now().Unix()%100000, 36)
		}
		containerName = fmt.Sprintf("%s-%s", baseName, suffix)
		// Ensure candidate name itself is free in case of retry with the same deployment ID.
		_, _, _ = r.Executor.Run(ctx, r.DockerBinary, []string{"rm", "-f", containerName})
		emit(fmt.Sprintf("[rollout] Zero-downtime blue-green swap: starting candidate %s alongside %d active container(s)...", containerName, len(prevIDs)))
	}

	runArgs, err := BuildDeployRunArgs(spec, containerName, envFilePath)
	if err != nil {
		return nil, err
	}

	if startCmd := strings.TrimSpace(spec.StartCommand); startCmd != "" {
		emit(fmt.Sprintf("[rollout] Overriding container start command: %s", startCmd))
	}
	emit(fmt.Sprintf("[rollout] Starting container %s (port %d -> %s:auto)...", containerName, spec.ExposedPort, spec.BindIP))
	stdout, stderr, err := r.Executor.Run(ctx, r.DockerBinary, runArgs)
	if err != nil {
		return nil, fmt.Errorf("docker run failed: %w: %s", err, scrubber.Scrub(strings.TrimSpace(string(stderr))))
	}
	cid := strings.TrimSpace(string(stdout))

	inspected := r.inspectDeployedContainer(ctx, cid, spec.ExposedPort)
	if inspected.ContainerName == "" {
		inspected.ContainerName = containerName
	}
	if inspected.ContainerID == "" {
		inspected.ContainerID = cid
	}
	inspected.ImageDigest = digest
	inspected.ContainerNames = []string{inspected.ContainerName}

	readinessOpts := ReadinessOptions{
		Timeout:      readinessTimeoutDuration(spec.ReadinessTimeoutSec),
		ProbeTimeout: probeTimeoutDuration(spec.HealthCheckTimeoutSec),
	}
	if readyErr := r.waitContainerReady(ctx, cid, spec.BindIP, inspected.BoundPort, spec.HealthCheckPath, readinessOpts, emit); readyErr != nil {
		// Candidate failed readiness: remove failed container, preserving any existing live container(s).
		rmCtx, rmCancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		_, _, _ = r.Executor.Run(rmCtx, r.DockerBinary, []string{"rm", "-f", cid})
		rmCancel()
		if len(prevIDs) > 0 {
			emit("[rollout] Candidate failed readiness check; removed candidate while keeping previous release online.")
		} else {
			emit("[rollout] Container failed readiness check; removed failed container.")
		}
		return nil, readyErr
	}

	inspected = r.inspectDeployedContainer(ctx, cid, spec.ExposedPort)
	if inspected.ContainerName == "" {
		inspected.ContainerName = containerName
	}
	if inspected.ContainerID == "" {
		inspected.ContainerID = cid
	}
	inspected.ImageDigest = digest
	inspected.ContainerNames = []string{inspected.ContainerName}
	inspected.DeployedContainers = []DeployedContainer{{
		ContainerID:   inspected.ContainerID,
		ContainerName: inspected.ContainerName,
		ServiceName:   inspected.ServiceName,
		BoundPort:     inspected.BoundPort,
		Ports:         inspected.Ports,
		State:         inspected.State,
	}}
	if len(prevIDs) > 0 {
		inspected.BlueGreen = true
		inspected.PreviousContainerIDs = prevIDs
	}

	if inspected.BoundPort > 0 {
		emit(fmt.Sprintf("[rollout] Container %s is %s (bound %s:%d -> %d/tcp)", inspected.ContainerName, inspected.State, spec.BindIP, inspected.BoundPort, spec.ExposedPort))
	} else {
		emit(fmt.Sprintf("[rollout] Container %s is %s", inspected.ContainerName, inspected.State))
	}

	return inspected, nil
}

type composeServiceMeta struct {
	Name                   string
	HasContainerName       bool
	ContainerName          string
	HasNetworks            bool
	HasPorts               bool
	HasVolumes             bool
	SkipHostPortPublishing bool
	ExposePorts            []int
}

// ComposeOverrideOptions configures ephemeral dockhub.override.yml generation for Compose deployments.
type ComposeOverrideOptions struct {
	ComposeYAML             string
	ProjectName             string
	AppID                   string
	EnvID                   string
	AppName                 string
	AppSlug                 string
	BindIP                  string
	ExposedPort             int
	EnvLines                []string
	NamespaceContainerNames bool
}

// ComposeContainerNameNote records how a static container_name directive was handled for rollout logging.
type ComposeContainerNameNote struct {
	Service        string
	OriginalName   string
	NamespacedName string
	Namespaced     bool
	AliasPreserved bool
	AliasSkipped   bool
}

// BuildComposeOverride creates an ephemeral Compose override YAML attaching Dockhub ownership labels
// to services, networks, and named volumes, publishing private-IP ephemeral ports for `expose:`-only
// services, and optionally namespacing static `container_name:` directives to `<projectName>-<name>`.
func BuildComposeOverride(opts ComposeOverrideOptions) (string, []ComposeContainerNameNote) {
	envMap := parseEnvLinesMap(opts.EnvLines)
	services, namedVolumes, defaultNetExternal := parseComposeTopology(opts.ComposeYAML, envMap)
	if len(services) == 0 {
		return "", nil
	}
	cleanBindIP := strings.TrimSpace(opts.BindIP)
	if strings.HasPrefix(cleanBindIP, "-") {
		cleanBindIP = ""
	}
	cleanProject := strings.TrimSpace(opts.ProjectName)

	anyDeclaredPortOrExpose := false
	for _, svc := range services {
		if svc.HasPorts || len(svc.ExposePorts) > 0 {
			anyDeclaredPortOrExpose = true
			break
		}
	}
	fallbackPortService := ""
	if !anyDeclaredPortOrExpose && opts.ExposedPort > 0 {
		fallbackPortService = pickPrimaryWebService(services, opts.AppSlug)
	}

	var (
		b     strings.Builder
		notes []ComposeContainerNameNote
	)
	b.WriteString("services:\n")
	for _, svc := range services {
		b.WriteString("  ")
		b.WriteString(svc.Name)
		b.WriteString(":\n")

		namespacedName := ""
		if svc.HasContainerName {
			if opts.NamespaceContainerNames && cleanProject != "" {
				namespacedName = buildNamespacedContainerName(cleanProject, svc.ContainerName, svc.Name)
				fmt.Fprintf(&b, "    container_name: %q\n", namespacedName)

				aliasNeeded := svc.ContainerName != "" && svc.ContainerName != svc.Name
				canInjectAlias := aliasNeeded && !svc.HasNetworks && !svc.SkipHostPortPublishing && !defaultNetExternal
				if canInjectAlias {
					b.WriteString("    networks:\n")
					b.WriteString("      default:\n")
					b.WriteString("        aliases:\n")
					fmt.Fprintf(&b, "          - %q\n", svc.ContainerName)
				}
				notes = append(notes, ComposeContainerNameNote{
					Service:        svc.Name,
					OriginalName:   svc.ContainerName,
					NamespacedName: namespacedName,
					Namespaced:     true,
					AliasPreserved: canInjectAlias,
					AliasSkipped:   aliasNeeded && !canInjectAlias,
				})
			} else {
				notes = append(notes, ComposeContainerNameNote{
					Service:      svc.Name,
					OriginalName: svc.ContainerName,
					Namespaced:   false,
				})
			}
		}

		portsToPublish := svc.ExposePorts
		if len(portsToPublish) == 0 && fallbackPortService != "" && svc.Name == fallbackPortService {
			portsToPublish = []int{opts.ExposedPort}
		}

		if !svc.HasPorts && !svc.SkipHostPortPublishing && len(portsToPublish) > 0 {
			b.WriteString("    ports:\n")
			for _, p := range portsToPublish {
				fmt.Fprintf(&b, "      - %q\n", FormatHostPortBind(cleanBindIP, p))
			}
		}
		b.WriteString("    labels:\n")
		b.WriteString("      dockhub.managed: \"true\"\n")
		fmt.Fprintf(&b, "      dockhub.application_id: %q\n", opts.AppID)
		fmt.Fprintf(&b, "      dockhub.owner: %q\n", opts.AppName)
		if opts.EnvID != "" {
			fmt.Fprintf(&b, "      dockhub.environment_id: %q\n", opts.EnvID)
		}
		if namespacedName != "" && svc.ContainerName != "" {
			fmt.Fprintf(&b, "      dockhub.original_container_name: %q\n", svc.ContainerName)
		}
	}

	if !defaultNetExternal {
		b.WriteString("networks:\n")
		b.WriteString("  default:\n")
		b.WriteString("    labels:\n")
		b.WriteString("      dockhub.managed: \"true\"\n")
		fmt.Fprintf(&b, "      dockhub.application_id: %q\n", opts.AppID)
		fmt.Fprintf(&b, "      dockhub.owner: %q\n", opts.AppName)
	}

	if len(namedVolumes) > 0 {
		b.WriteString("volumes:\n")
		for _, vol := range namedVolumes {
			b.WriteString("  ")
			b.WriteString(vol)
			b.WriteString(":\n")
			b.WriteString("    labels:\n")
			b.WriteString("      dockhub.managed: \"true\"\n")
			fmt.Fprintf(&b, "      dockhub.application_id: %q\n", opts.AppID)
			fmt.Fprintf(&b, "      dockhub.owner: %q\n", opts.AppName)
		}
	}

	return b.String(), notes
}

func buildNamespacedContainerName(projectName, originalName, serviceName string) string {
	suffix := sanitizeDockerContainerSegment(originalName)
	if suffix == "" {
		suffix = sanitizeDockerContainerSegment(serviceName)
	}
	if suffix == "" {
		suffix = "service"
	}
	// Avoid double-prefixing if the original container_name already starts with "<projectName>-".
	prefix := projectName + "-"
	if strings.HasPrefix(strings.ToLower(suffix), strings.ToLower(prefix)) {
		if len(suffix) > 128 {
			return suffix[:128]
		}
		return suffix
	}
	full := prefix + suffix
	if len(full) > 128 {
		return full[:128]
	}
	return full
}

func sanitizeDockerContainerSegment(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.Contains(trimmed, "${") {
		return ""
	}
	var b strings.Builder
	for _, r := range trimmed {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '.' || r == '-':
			b.WriteRune(r)
		default:
			b.WriteRune('-')
		}
	}
	return strings.Trim(b.String(), "-_.")
}

func stripYAMLInlineComment(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	quote := byte(0)
	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if quote != 0 {
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			continue
		}
		if ch == '#' && (i == 0 || trimmed[i-1] == ' ' || trimmed[i-1] == '\t') {
			return strings.TrimSpace(trimmed[:i])
		}
	}
	return trimmed
}

func parseEnvLinesMap(envLines []string) map[string]string {
	out := make(map[string]string, len(envLines))
	for _, line := range envLines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		k, v, ok := strings.Cut(trimmed, "=")
		if !ok {
			continue
		}
		key := strings.TrimSpace(k)
		if key != "" {
			out[key] = strings.TrimSpace(v)
		}
	}
	return out
}

func parseComposeTopology(yamlText string, envMap map[string]string) ([]composeServiceMeta, []string, bool) {
	lines := strings.Split(yamlText, "\n")
	section := ""
	serviceIndent := -1
	servicePropIndent := -1
	volumeIndent := -1
	networkIndent := -1
	currentSvcIdx := -1
	currentProp := ""
	propIndent := -1

	var services []composeServiceMeta
	seenSvc := map[string]int{}
	var volumes []string
	seenVol := map[string]struct{}{}
	externalVol := map[string]bool{}
	currentVol := ""
	currentNet := ""
	defaultNetExternal := false

	for _, raw := range lines {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		indent := len(raw) - len(strings.TrimLeft(raw, " "))
		uncommented := stripYAMLInlineComment(trimmed)
		if indent == 0 {
			switch uncommented {
			case "services:":
				section = "services"
				serviceIndent = -1
				servicePropIndent = -1
				currentSvcIdx = -1
				currentProp = ""
			case "volumes:":
				section = "volumes"
				volumeIndent = -1
				currentVol = ""
			case "networks:":
				section = "networks"
				networkIndent = -1
				currentNet = ""
			default:
				section = ""
				servicePropIndent = -1
				currentSvcIdx = -1
				currentProp = ""
				currentVol = ""
				currentNet = ""
			}
			continue
		}

		if section == "networks" {
			if networkIndent == -1 || indent == networkIndent {
				if strings.HasSuffix(uncommented, ":") && !strings.Contains(uncommented, " ") && !strings.HasPrefix(uncommented, "-") {
					networkIndent = indent
					currentNet = strings.TrimSuffix(uncommented, ":")
				}
			} else if currentNet == "default" && indent > networkIndent && strings.HasPrefix(trimmed, "external:") {
				val := strings.TrimSpace(stripYAMLInlineComment(strings.TrimPrefix(trimmed, "external:")))
				if strings.EqualFold(val, "true") || val == "" {
					defaultNetExternal = true
				}
			}
			continue
		}

		if section == "volumes" {
			if volumeIndent == -1 || indent == volumeIndent {
				if strings.HasSuffix(uncommented, ":") && !strings.Contains(uncommented, " ") && !strings.HasPrefix(uncommented, "-") {
					volumeIndent = indent
					vName := strings.TrimSuffix(uncommented, ":")
					currentVol = vName
					if _, dup := seenVol[vName]; !dup {
						seenVol[vName] = struct{}{}
						volumes = append(volumes, vName)
					}
				}
			} else if currentVol != "" && indent > volumeIndent && strings.HasPrefix(trimmed, "external:") {
				val := strings.TrimSpace(stripYAMLInlineComment(strings.TrimPrefix(trimmed, "external:")))
				if strings.EqualFold(val, "true") || val == "" {
					externalVol[currentVol] = true
				}
			}
			continue
		}

		if section != "services" {
			continue
		}

		if (serviceIndent == -1 || indent == serviceIndent) && strings.HasSuffix(uncommented, ":") && !strings.Contains(uncommented, " ") && !strings.HasPrefix(uncommented, "-") {
			serviceIndent = indent
			servicePropIndent = -1
			name := strings.TrimSuffix(uncommented, ":")
			currentProp = ""
			propIndent = -1
			if idx, ok := seenSvc[name]; ok {
				currentSvcIdx = idx
			} else {
				seenSvc[name] = len(services)
				services = append(services, composeServiceMeta{Name: name})
				currentSvcIdx = len(services) - 1
			}
			continue
		}

		if currentSvcIdx < 0 || indent <= serviceIndent {
			continue
		}

		if servicePropIndent == -1 {
			servicePropIndent = indent
		}

		if propIndent != -1 && (indent < propIndent || (indent == propIndent && !strings.HasPrefix(trimmed, "-"))) {
			currentProp = ""
			propIndent = -1
		}

		if currentProp == "expose" && strings.HasPrefix(trimmed, "-") {
			if p := parseComposePortToken(stripYAMLInlineComment(strings.TrimPrefix(trimmed, "-")), envMap); p > 0 {
				services[currentSvcIdx].ExposePorts = appendUniquePort(services[currentSvcIdx].ExposePorts, p)
			}
			continue
		}

		// Match direct service-level directives only; ignore nested keys under environment/labels/deploy.
		if indent != servicePropIndent {
			continue
		}

		if strings.HasPrefix(trimmed, "container_name:") {
			val := stripYAMLInlineComment(strings.TrimPrefix(trimmed, "container_name:"))
			val = strings.Trim(strings.TrimSpace(val), `"'`)
			resolved := resolveComposeTokenEnv(val, envMap)
			services[currentSvcIdx].HasContainerName = true
			services[currentSvcIdx].ContainerName = strings.TrimSpace(resolved)
			continue
		}

		if strings.HasPrefix(trimmed, "networks:") {
			services[currentSvcIdx].HasNetworks = true
			currentProp = "networks"
			propIndent = indent
			continue
		}

		if strings.HasPrefix(trimmed, "network_mode:") {
			mode := strings.ToLower(strings.Trim(stripYAMLInlineComment(strings.TrimPrefix(trimmed, "network_mode:")), `"'`))
			if mode == "host" || mode == "none" || strings.HasPrefix(mode, "service:") || strings.HasPrefix(mode, "container:") {
				services[currentSvcIdx].SkipHostPortPublishing = true
			}
			continue
		}

		if strings.HasPrefix(trimmed, "ports:") {
			services[currentSvcIdx].HasPorts = true
			currentProp = "ports"
			propIndent = indent
			continue
		}

		if strings.HasPrefix(trimmed, "volumes:") {
			services[currentSvcIdx].HasVolumes = true
			currentProp = "volumes"
			propIndent = indent
			continue
		}

		if strings.HasPrefix(trimmed, "expose:") {
			currentProp = "expose"
			propIndent = indent
			rest := stripYAMLInlineComment(strings.TrimPrefix(trimmed, "expose:"))
			if strings.HasPrefix(rest, "[") && strings.HasSuffix(rest, "]") {
				inner := strings.TrimSuffix(strings.TrimPrefix(rest, "["), "]")
				for _, part := range strings.Split(inner, ",") {
					if p := parseComposePortToken(part, envMap); p > 0 {
						services[currentSvcIdx].ExposePorts = appendUniquePort(services[currentSvcIdx].ExposePorts, p)
					}
				}
			}
			continue
		}
	}

	var managedVolumes []string
	for _, v := range volumes {
		if !externalVol[v] {
			managedVolumes = append(managedVolumes, v)
		}
	}
	return services, managedVolumes, defaultNetExternal
}

func resolveComposeTokenEnv(tok string, envMap map[string]string) string {
	trimmed := strings.TrimSpace(tok)
	if !strings.HasPrefix(trimmed, "${") || !strings.HasSuffix(trimmed, "}") {
		return trimmed
	}
	inner := strings.TrimSuffix(strings.TrimPrefix(trimmed, "${"), "}")
	for _, sep := range []string{":-", "-", ":?", "?"} {
		if idx := strings.Index(inner, sep); idx > 0 {
			varName := strings.TrimSpace(inner[:idx])
			fallback := strings.TrimSpace(inner[idx+len(sep):])
			if val, ok := envMap[varName]; ok && val != "" {
				return val
			}
			if sep == ":-" || sep == "-" {
				return fallback
			}
			return ""
		}
	}
	if val, ok := envMap[strings.TrimSpace(inner)]; ok {
		return val
	}
	return ""
}

func parseComposePortToken(raw string, envMap map[string]string) int {
	tok := strings.TrimSpace(raw)
	tok = strings.Trim(tok, `"'`)
	if idx := strings.Index(tok, "/"); idx > 0 {
		tok = tok[:idx]
	}
	tok = resolveComposeTokenEnv(tok, envMap)
	p, err := strconv.Atoi(strings.TrimSpace(tok))
	if err != nil || p <= 0 || p > 65535 {
		return 0
	}
	return p
}

func appendUniquePort(list []int, p int) []int {
	for _, existing := range list {
		if existing == p {
			return list
		}
	}
	return append(list, p)
}

// DeployComposeStack runs docker compose pull + up with Dockhub ownership labels and discovers bound ports.
// Supports both inline ComposeYAML and Git-backed repositories (via GitRepo).
func (r *Runtime) DeployComposeStack(
	ctx context.Context,
	spec DeployComposeSpec,
	onLog func(line string),
) (*DeployResult, error) {
	secrets := append([]string(nil), spec.SecretValues...)
	if spec.GitAuthToken != "" {
		secrets = append(secrets, spec.GitAuthToken)
	}
	if spec.GitSSHPrivateKey != "" {
		secrets = append(secrets, spec.GitSSHPrivateKey)
	}
	scrubber := redactor.New(secrets...)
	emit := func(line string) {
		if onLog != nil {
			onLog(scrubber.Scrub(line))
		}
	}

	stackID := strings.TrimSpace(spec.StackID)
	if stackID == "" || strings.ContainsAny(stackID, " /\\;|&$`") {
		return nil, errors.New("invalid stack_id")
	}

	tmpDir, err := os.MkdirTemp("", "dockhub-compose-*")
	if err != nil {
		return nil, fmt.Errorf("create compose temp dir: %w", err)
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()
	_ = os.Chmod(tmpDir, 0o700)

	var (
		composePath    string
		composeWorkDir string
		composeYAML    string
		fromGit        bool
	)

	switch {
	case strings.TrimSpace(spec.ComposeYAML) != "":
		composeYAML = spec.ComposeYAML
		composePath = filepath.Join(tmpDir, "docker-compose.yml")
		composeWorkDir = tmpDir
		if wErr := os.WriteFile(composePath, []byte(composeYAML), 0o600); wErr != nil {
			return nil, fmt.Errorf("write compose file: %w", wErr)
		}
	case strings.TrimSpace(spec.GitRepo) != "":
		fromGit = true
		repoDir := filepath.Join(tmpDir, "repo")
		if cloneErr := gitops.CloneRepo(ctx, gitops.CloneSpec{
			RepoURL:       spec.GitRepo,
			Branch:        spec.GitBranch,
			AuthToken:     spec.GitAuthToken,
			SSHPrivateKey: spec.GitSSHPrivateKey,
			SecretValues:  secrets,
		}, repoDir, emit); cloneErr != nil {
			return nil, cloneErr
		}

		subDir, subErr := gitops.ResolveSubdir(repoDir, spec.RootDirectory)
		if subErr != nil {
			return nil, subErr
		}

		requestedCompose := strings.TrimSpace(spec.ComposeFilePath)
		var fallbacks []string
		if requestedCompose == "" || requestedCompose == "docker-compose.yml" {
			if requestedCompose == "" {
				requestedCompose = "docker-compose.yml"
			}
			fallbacks = []string{"compose.yml", "compose.yaml"}
		}

		resolvedCompose, fileErr := gitops.ResolveFileInDir(subDir, requestedCompose, fallbacks)
		if fileErr != nil {
			return nil, fileErr
		}
		composePath = resolvedCompose
		composeWorkDir = filepath.Dir(resolvedCompose)

		rawBytes, readErr := os.ReadFile(resolvedCompose)
		if readErr != nil {
			return nil, fmt.Errorf("read compose file %s: %w", filepath.Base(resolvedCompose), readErr)
		}
		composeYAML = string(rawBytes)
		emit(fmt.Sprintf("[compose] Loaded %s from repository", filepath.Base(resolvedCompose)))
	default:
		return nil, errors.New("either compose_yaml or git_repo is required")
	}

	appID := spec.ApplicationID
	if appID == "" {
		appID = stackID
	}
	baseProjectName := SafeResourcePrefix(spec.ResourcePrefix, spec.ProjectSlug, spec.AppSlug, appID)

	action := strings.TrimSpace(spec.Action)
	if action == "" {
		action = "up"
	}

	envMap := parseEnvLinesMap(spec.EnvLines)
	parsedServices, parsedVolumes, _ := parseComposeTopology(composeYAML, envMap)
	prevContainerIDs := r.listAppContainerIDs(ctx, appID, "")
	prevComposeProject := r.detectAppComposeProject(ctx, appID)

	useBlueGreen := action == "up" && len(prevContainerIDs) > 0 && canBlueGreenCompose(parsedServices, parsedVolumes)
	projectName := baseProjectName
	if useBlueGreen {
		suffix := uuidRandomTail(spec.DeploymentID, 6)
		if suffix == "" {
			suffix = strconv.FormatInt(time.Now().Unix()%100000, 36)
		}
		projectName = fmt.Sprintf("%s-%s", baseProjectName, suffix)
		emit(fmt.Sprintf("[rollout] Zero-downtime blue-green Compose rollout: starting candidate project %s alongside %d active container(s)...", projectName, len(prevContainerIDs)))
	}

	baseArgs := []string{"compose", "-p", projectName, "--project-directory", composeWorkDir, "-f", composePath}

	if appID != "" {
		overrideYAML, containerNotes := BuildComposeOverride(ComposeOverrideOptions{
			ComposeYAML:             composeYAML,
			ProjectName:             projectName,
			AppID:                   appID,
			EnvID:                   spec.EnvironmentID,
			AppName:                 spec.AppName,
			AppSlug:                 spec.AppSlug,
			BindIP:                  spec.BindIP,
			ExposedPort:             spec.ExposedPort,
			EnvLines:                spec.EnvLines,
			NamespaceContainerNames: spec.NamespaceContainerNames,
		})
		for _, note := range containerNotes {
			switch {
			case note.Namespaced && note.AliasPreserved:
				emit(fmt.Sprintf("[compose] Namespaced static container_name %q on service %s -> %q (alias %q preserved on default network)", note.OriginalName, note.Service, note.NamespacedName, note.OriginalName))
			case note.Namespaced && note.AliasSkipped:
				emit(fmt.Sprintf("[compose] Namespaced static container_name %q on service %s -> %q (custom/host network detected; connect via service name %q)", note.OriginalName, note.Service, note.NamespacedName, note.Service))
			case note.Namespaced:
				emit(fmt.Sprintf("[compose] Namespaced static container_name %q on service %s -> %q", note.OriginalName, note.Service, note.NamespacedName))
			default:
				emit(fmt.Sprintf("[compose] Keeping static container_name %q on service %s as written (namespacing disabled in Advanced settings)", note.OriginalName, note.Service))
			}
		}
		if overrideYAML != "" {
			overridePath := filepath.Join(tmpDir, "dockhub.override.yml")
			if wErr := os.WriteFile(overridePath, []byte(overrideYAML), 0o600); wErr == nil {
				baseArgs = append(baseArgs, "-f", overridePath)
			}
		}
	}

	if len(spec.EnvLines) > 0 {
		envPath := filepath.Join(tmpDir, ".env")
		if wErr := os.WriteFile(envPath, []byte(strings.Join(spec.EnvLines, "\n")+"\n"), 0o600); wErr == nil {
			baseArgs = append(baseArgs, "--env-file", envPath)
		}
	}

	if action == "up" {
		emit(fmt.Sprintf("[pull] Pulling Compose service images for %s ...", spec.AppName))
		pullArgs := append(append([]string{}, baseArgs...), "pull")
		if pullOut, pullErr := RunStreaming(ctx, r.DockerBinary, pullArgs, scrubber, emit); pullErr != nil {
			emit("[pull] Warning: compose pull returned non-zero (continuing with local/buildable images if present): " + pullOut)
		}

		// Always build BEFORE stopping or replacing running containers so build failures cause zero downtime.
		if fromGit {
			emit(fmt.Sprintf("[build] Building Compose service image(s) for %s while current release stays live...", spec.AppName))
			buildArgs := append(append([]string{}, baseArgs...), "build")
			if buildOut, buildErr := RunStreaming(ctx, r.DockerBinary, buildArgs, scrubber, emit); buildErr != nil {
				return nil, fmt.Errorf("docker compose build failed: %w: %s", buildErr, buildOut)
			}
		}

		// For Compose stacks with static container_name, static ports, or persistent volumes,
		// cleanly retire same-application containers only AFTER pull & build succeeded so redeploy never fails with name/port conflicts.
		if !useBlueGreen && len(prevContainerIDs) > 0 {
			emit("[rollout] Compose stack uses static container names, static ports, or volumes; replacing previous release in-place after build (use expose: without static container_name for 0ms blue-green).")
			r.RetirePreviousRelease(ctx, appID, prevContainerIDs, "", emit)
		}
	}

	var runArgs []string
	switch action {
	case "up":
		if fromGit {
			runArgs = append(append([]string{}, baseArgs...), "up", "-d", "--no-build", "--force-recreate", "--remove-orphans")
		} else {
			runArgs = append(append([]string{}, baseArgs...), "up", "-d", "--force-recreate", "--remove-orphans")
		}
	case "pull":
		runArgs = append(append([]string{}, baseArgs...), "pull")
	case "restart":
		runArgs = append(append([]string{}, baseArgs...), "restart")
	case "stop":
		runArgs = append(append([]string{}, baseArgs...), "stop")
	case "down":
		runArgs = append(append([]string{}, baseArgs...), "down")
		if spec.RemoveVolumes {
			runArgs = append(runArgs, "--volumes")
		}
	default:
		return nil, fmt.Errorf("unsupported compose action %q", action)
	}

	emit(fmt.Sprintf("[compose] Running docker compose %s (project=%s)...", action, projectName))
	out, err := RunStreaming(ctx, r.DockerBinary, runArgs, scrubber, emit)
	if err != nil {
		if useBlueGreen {
			downArgs := append(append([]string{}, baseArgs...), "down", "--remove-orphans")
			_, _, _ = r.Executor.Run(ctx, r.DockerBinary, downArgs)
			emit("[rollout] Candidate Compose stack failed to start; cleaned up candidate while keeping previous release online.")
		}
		lowerOut := strings.ToLower(out)
		if strings.Contains(lowerOut, "is already in use by container") {
			if !spec.NamespaceContainerNames {
				emit("[hint] Container name conflict detected. Enable \"Namespace static container names\" in Application -> Advanced, or remove the existing conflicting container on this server.")
			} else {
				emit("[hint] Container name conflict detected. Check for an existing container with the same name on this server.")
			}
		} else if strings.Contains(lowerOut, "port is already allocated") {
			emit("[hint] Host port is already allocated on this server. Stop the conflicting container or switch static ports: to expose: for automatic private-IP port binding.")
		}
		return nil, fmt.Errorf("docker compose %s failed: %w: %s", action, err, out)
	}

	result := &DeployResult{
		State:  "running",
		Output: out,
	}

	// Discover deployed containers and all published host ports for this Compose project.
	psOut, _, psErr := r.Executor.Run(ctx, r.DockerBinary, []string{
		"ps", "-q", "--filter", "label=com.docker.compose.project=" + projectName,
	})
	if psErr == nil {
		for _, cid := range strings.Fields(string(psOut)) {
			insp := r.inspectDeployedContainer(ctx, cid, spec.ExposedPort)
			if insp.ContainerName != "" {
				result.ContainerNames = append(result.ContainerNames, insp.ContainerName)
			}
			result.DeployedContainers = append(result.DeployedContainers, DeployedContainer{
				ContainerID:   insp.ContainerID,
				ContainerName: insp.ContainerName,
				ServiceName:   insp.ServiceName,
				BoundPort:     insp.BoundPort,
				Ports:         insp.Ports,
				State:         insp.State,
			})
			if result.ContainerID == "" || (result.BoundPort == 0 && insp.BoundPort > 0) {
				result.ContainerID = insp.ContainerID
				result.ContainerName = insp.ContainerName
				result.ServiceName = insp.ServiceName
				result.State = insp.State
				result.Ports = insp.Ports
				result.LoopbackOnly = insp.LoopbackOnly
				if insp.BoundPort > 0 {
					result.BoundPort = insp.BoundPort
				}
			}
		}
	}

	if action == "up" && result.ContainerID != "" {
		probeHost := spec.BindIP
		if result.LoopbackOnly {
			probeHost = "127.0.0.1"
		}
		readinessOpts := ReadinessOptions{
			Timeout:      readinessTimeoutDuration(spec.ReadinessTimeoutSec),
			ProbeTimeout: probeTimeoutDuration(spec.HealthCheckTimeoutSec),
		}
		if readyErr := r.waitContainerReady(ctx, result.ContainerID, probeHost, result.BoundPort, spec.HealthCheckPath, readinessOpts, emit); readyErr != nil {
			if useBlueGreen {
				rmCtx, rmCancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
				downArgs := append(append([]string{}, baseArgs...), "down", "--remove-orphans")
				_, _, _ = r.Executor.Run(rmCtx, r.DockerBinary, downArgs)
				rmCancel()
				emit("[rollout] Candidate Compose stack failed readiness check; removed candidate while keeping previous release online.")
			} else {
				emit("[rollout] Compose stack failed readiness check.")
			}
			return nil, readyErr
		}
	}

	if result.LoopbackOnly {
		emit("[warn] Container port is bound to loopback (127.0.0.1/::1) only. Control Plane Traefik cannot reach loopback ports on worker nodes; switch ports: to expose: for automatic private mesh IP binding.")
	}

	if useBlueGreen {
		result.BlueGreen = true
		result.PreviousContainerIDs = prevContainerIDs
		result.PreviousComposeProject = prevComposeProject
	}

	if result.BoundPort > 0 {
		emit(fmt.Sprintf("[rollout] Compose stack %s running (%d container(s), primary port %d)", spec.AppName, len(result.ContainerNames), result.BoundPort))
	} else {
		emit(fmt.Sprintf("[rollout] Compose stack %s running (%d container(s))", spec.AppName, len(result.ContainerNames)))
	}

	return result, nil
}

// RetirePreviousRelease stops and removes previous containers belonging strictly to the given application ID.
func (r *Runtime) RetirePreviousRelease(
	ctx context.Context,
	appID string,
	containerIDs []string,
	previousComposeProject string,
	onLog func(line string),
) int {
	retired := 0
	for _, rawID := range containerIDs {
		cid := strings.TrimSpace(rawID)
		if cid == "" || strings.HasPrefix(cid, "-") {
			continue
		}
		if appID != "" {
			labelOut, _, lErr := r.Executor.Run(ctx, r.DockerBinary, []string{
				"inspect", "--format", "{{index .Config.Labels \"dockhub.application_id\"}}", cid,
			})
			if lErr != nil {
				continue
			}
			if gotApp := strings.TrimSpace(string(labelOut)); gotApp != "" && gotApp != appID {
				continue
			}
		}
		_, _, _ = r.Executor.Run(ctx, r.DockerBinary, []string{"stop", "-t", "10", cid})
		if _, _, rmErr := r.Executor.Run(ctx, r.DockerBinary, []string{"rm", "-f", cid}); rmErr == nil {
			retired++
		}
	}
	if cleanProj := strings.TrimSpace(previousComposeProject); cleanProj != "" && !strings.HasPrefix(cleanProj, "-") {
		// Remove the old Compose project's default network if now unused.
		_, _, _ = r.Executor.Run(ctx, r.DockerBinary, []string{"network", "rm", cleanProj + "_default"})
	}
	if retired > 0 && onLog != nil {
		onLog(fmt.Sprintf("[rollout] Retired %d previous release container(s).", retired))
	}
	return retired
}

func (r *Runtime) listAppContainerIDs(ctx context.Context, appID, legacyExactName string) []string {
	seen := map[string]struct{}{}
	var ids []string
	add := func(raw string) {
		for _, cid := range strings.Fields(raw) {
			if cid == "" {
				continue
			}
			if _, ok := seen[cid]; !ok {
				seen[cid] = struct{}{}
				ids = append(ids, cid)
			}
		}
	}
	if strings.TrimSpace(appID) != "" {
		if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{
			"ps", "-a", "-q", "--filter", "label=dockhub.application_id=" + strings.TrimSpace(appID),
		}); err == nil {
			add(string(out))
		}
	}
	if strings.TrimSpace(legacyExactName) != "" {
		if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{
			"ps", "-a", "-q", "--filter", "name=^/" + strings.TrimSpace(legacyExactName) + "$",
		}); err == nil {
			add(string(out))
		}
	}
	return ids
}

func (r *Runtime) detectAppComposeProject(ctx context.Context, appID string) string {
	if strings.TrimSpace(appID) == "" {
		return ""
	}
	out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{
		"ps", "-q", "--filter", "label=dockhub.application_id=" + strings.TrimSpace(appID),
	})
	if err != nil {
		return ""
	}
	for _, cid := range strings.Fields(string(out)) {
		pOut, _, pErr := r.Executor.Run(ctx, r.DockerBinary, []string{
			"inspect", "--format", "{{index .Config.Labels \"com.docker.compose.project\"}}", cid,
		})
		if pErr == nil {
			if proj := strings.TrimSpace(string(pOut)); proj != "" {
				return proj
			}
		}
	}
	return ""
}

func canBlueGreenCompose(services []composeServiceMeta, namedVolumes []string) bool {
	if len(services) == 0 || len(namedVolumes) > 0 {
		return false
	}
	for _, svc := range services {
		if svc.HasContainerName || svc.HasPorts || svc.HasVolumes || svc.SkipHostPortPublishing {
			return false
		}
	}
	return true
}

func pickPrimaryWebService(services []composeServiceMeta, appSlug string) string {
	var eligible []composeServiceMeta
	for _, svc := range services {
		if !svc.SkipHostPortPublishing {
			eligible = append(eligible, svc)
		}
	}
	if len(eligible) == 0 {
		return ""
	}
	if len(eligible) == 1 {
		return eligible[0].Name
	}
	cleanSlug := strings.ToLower(strings.TrimSpace(appSlug))
	for _, svc := range eligible {
		if cleanSlug != "" && strings.ToLower(svc.Name) == cleanSlug {
			return svc.Name
		}
	}
	preferred := map[string]bool{
		"app": true, "web": true, "api": true, "frontend": true,
		"server": true, "proxy": true, "nginx": true, "http": true,
	}
	for _, svc := range eligible {
		if preferred[strings.ToLower(svc.Name)] {
			return svc.Name
		}
	}
	dbKeywords := []string{"postgres", "mysql", "mariadb", "redis", "valkey", "mongo", "db", "database", "minio", "rabbitmq", "kafka", "worker", "queue", "cron"}
	for _, svc := range eligible {
		low := strings.ToLower(svc.Name)
		isInfra := false
		for _, kw := range dbKeywords {
			if low == kw || strings.Contains(low, kw) {
				isInfra = true
				break
			}
		}
		if !isInfra {
			return svc.Name
		}
	}
	return eligible[0].Name
}

const (
	// DefaultReadinessTimeout is the default rollout readiness deadline when not configured.
	DefaultReadinessTimeout = 60 * time.Second
	// DefaultProbeTimeout is the default per-attempt HTTP/TCP probe timeout.
	DefaultProbeTimeout = 3 * time.Second
	// DefaultReadinessPollInterval is the delay between readiness probe attempts.
	DefaultReadinessPollInterval = 1 * time.Second
)

// ReadinessOptions configures container readiness enforcement during rollout.
type ReadinessOptions struct {
	Timeout      time.Duration
	ProbeTimeout time.Duration
	PollInterval time.Duration
}

func readinessTimeoutDuration(sec int) time.Duration {
	if sec <= 0 {
		return DefaultReadinessTimeout
	}
	if sec > 300 {
		sec = 300
	}
	return time.Duration(sec) * time.Second
}

func probeTimeoutDuration(sec int) time.Duration {
	if sec <= 0 {
		return DefaultProbeTimeout
	}
	if sec > 15 {
		sec = 15
	}
	return time.Duration(sec) * time.Second
}

func (r *Runtime) waitContainerReady(
	ctx context.Context,
	cid string,
	bindIP string,
	boundPort int,
	healthPath string,
	opts ReadinessOptions,
	emit func(line string),
) error {
	timeout := opts.Timeout
	if timeout <= 0 {
		timeout = DefaultReadinessTimeout
	}
	if timeout > 300*time.Second {
		timeout = 300 * time.Second
	}
	probeTimeout := opts.ProbeTimeout
	if probeTimeout <= 0 {
		probeTimeout = DefaultProbeTimeout
	}
	if probeTimeout > 15*time.Second {
		probeTimeout = 15 * time.Second
	}
	pollInterval := opts.PollInterval
	if pollInterval <= 0 {
		pollInterval = DefaultReadinessPollInterval
	}

	host := strings.TrimSpace(bindIP)
	if host == "" {
		host = "127.0.0.1"
	}
	cleanPath := strings.TrimSpace(healthPath)
	if cleanPath != "" && !strings.HasPrefix(cleanPath, "/") {
		cleanPath = "/" + cleanPath
	}

	addr := ""
	if boundPort > 0 {
		addr = net.JoinHostPort(host, strconv.Itoa(boundPort))
		if emit != nil {
			if cleanPath != "" {
				emit(fmt.Sprintf("[rollout] Waiting for HTTP readiness on http://%s%s (timeout %s)...", addr, cleanPath, timeout.Round(time.Second)))
			} else {
				emit(fmt.Sprintf("[rollout] Waiting for TCP readiness on %s (timeout %s)...", addr, timeout.Round(time.Second)))
			}
		}
	}

	httpClient := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	dialer := &net.Dialer{}

	startedAt := time.Now()
	deadline := startedAt.Add(timeout)
	var (
		lastStatus   string
		lastName     = cid
		lastProbeErr string
	)

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		insp := r.inspectDeployedContainer(ctx, cid, boundPort)
		if insp.ContainerName != "" {
			lastName = insp.ContainerName
		}
		lastStatus = insp.State
		if insp.State == "exited" || insp.State == "dead" {
			errMsg := fmt.Sprintf("container %s exited during rollout (state=%s)", lastName, insp.State)
			if emit != nil {
				emit("[rollout] Readiness check failed: " + errMsg)
			}
			return errors.New(errMsg)
		}

		if insp.State == "running" {
			if boundPort <= 0 {
				return nil
			}
			remaining := time.Until(deadline)
			if remaining <= 0 {
				break
			}
			attemptTimeout := probeTimeout
			if remaining < attemptTimeout {
				attemptTimeout = remaining
			}
			probeCtx, probeCancel := context.WithTimeout(ctx, attemptTimeout)

			if cleanPath != "" {
				req, reqErr := http.NewRequestWithContext(probeCtx, http.MethodGet, "http://"+addr+cleanPath, nil)
				if reqErr != nil {
					probeCancel()
					lastProbeErr = fmt.Sprintf("build HTTP health check request: %v", reqErr)
				} else {
					resp, httpErr := httpClient.Do(req)
					probeCancel()
					if httpErr == nil {
						_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
						_ = resp.Body.Close()
						if resp.StatusCode >= 200 && resp.StatusCode < 400 {
							if emit != nil {
								emit(fmt.Sprintf("[rollout] Health check passed (GET %s -> HTTP %d).", cleanPath, resp.StatusCode))
							}
							return nil
						}
						lastProbeErr = fmt.Sprintf("GET http://%s%s returned HTTP %d", addr, cleanPath, resp.StatusCode)
					} else {
						if ctx.Err() != nil {
							return ctx.Err()
						}
						if lastProbeErr == "" || !errors.Is(httpErr, context.DeadlineExceeded) || time.Now().Before(deadline) {
							lastProbeErr = fmt.Sprintf("GET http://%s%s failed: %v", addr, cleanPath, httpErr)
						}
					}
				}
			} else {
				conn, dialErr := dialer.DialContext(probeCtx, "tcp", addr)
				probeCancel()
				if dialErr == nil {
					_ = conn.Close()
					if emit != nil {
						emit(fmt.Sprintf("[rollout] Port readiness check passed (TCP %s).", addr))
					}
					return nil
				}
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if lastProbeErr == "" || !errors.Is(dialErr, context.DeadlineExceeded) || time.Now().Before(deadline) {
					lastProbeErr = fmt.Sprintf("TCP connect to %s failed: %v", addr, dialErr)
				}
			}
		}

		remaining := time.Until(deadline)
		if remaining <= 0 {
			break
		}
		wait := pollInterval
		if remaining < wait {
			wait = remaining
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}

	elapsed := time.Since(startedAt).Round(time.Millisecond)
	var errMsg string
	if boundPort > 0 && lastProbeErr != "" {
		errMsg = fmt.Sprintf("readiness check failed for %s after %s (state=%s): %s", lastName, elapsed, lastStatus, lastProbeErr)
	} else {
		errMsg = fmt.Sprintf("container %s did not become ready within %s (last state=%s)", lastName, elapsed, lastStatus)
	}
	if emit != nil {
		emit("[rollout] Readiness check failed: " + errMsg)
	}
	return errors.New(errMsg)
}

func (r *Runtime) inspectDeployedContainer(ctx context.Context, cid string, preferredPort int) *DeployResult {
	res := &DeployResult{
		ContainerID: cid,
		State:       "running",
	}
	out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"inspect", cid})
	if err != nil {
		return res
	}
	var parsed []struct {
		ID     string `json:"Id"`
		Name   string `json:"Name"`
		Config struct {
			Labels map[string]string `json:"Labels"`
		} `json:"Config"`
		State struct {
			Status string `json:"Status"`
		} `json:"State"`
		HostConfig struct {
			NetworkMode string `json:"NetworkMode"`
		} `json:"HostConfig"`
		NetworkSettings struct {
			Ports map[string][]struct {
				HostIP   string `json:"HostIp"`
				HostPort string `json:"HostPort"`
			} `json:"Ports"`
		} `json:"NetworkSettings"`
	}
	if json.Unmarshal(out, &parsed) != nil || len(parsed) == 0 {
		return res
	}
	item := parsed[0]
	if item.ID != "" {
		res.ContainerID = item.ID
	}
	res.ContainerName = strings.TrimPrefix(item.Name, "/")
	if item.Config.Labels != nil {
		res.ServiceName = strings.TrimSpace(item.Config.Labels["com.docker.compose.service"])
	}
	if item.State.Status != "" {
		res.State = strings.ToLower(item.State.Status)
	}

	// Collect ALL published port mappings (e.g. "100.64.0.10:32768->9000/tcp") for multi-port & multi-service routing.
	for containerKey, bindings := range item.NetworkSettings.Ports {
		for _, b := range bindings {
			hp := strings.TrimSpace(b.HostPort)
			if hp == "" {
				continue
			}
			hip := strings.TrimSpace(b.HostIP)
			if hip == "" {
				hip = "0.0.0.0"
			}
			res.Ports = append(res.Ports, fmt.Sprintf("%s:%s->%s", hip, hp, containerKey))
		}
	}

	// Host-network containers listen directly on host interfaces without NetworkSettings.Ports mappings.
	if strings.EqualFold(strings.TrimSpace(item.HostConfig.NetworkMode), "host") && preferredPort > 0 {
		res.BoundPort = preferredPort
		return res
	}

	isLoopback := func(ip string) bool {
		clean := strings.TrimSpace(ip)
		return clean == "127.0.0.1" || clean == "::1" || clean == "localhost"
	}

	// Prefer the declared exposed_port/tcp binding first (preferring non-loopback).
	if preferredPort > 0 {
		key := fmt.Sprintf("%d/tcp", preferredPort)
		if bindings, ok := item.NetworkSettings.Ports[key]; ok {
			loopbackPort := 0
			for _, b := range bindings {
				if p, pErr := strconv.Atoi(strings.TrimSpace(b.HostPort)); pErr == nil && p > 0 {
					if !isLoopback(b.HostIP) {
						res.BoundPort = p
						return res
					}
					loopbackPort = p
				}
			}
			if loopbackPort > 0 {
				res.BoundPort = loopbackPort
				res.LoopbackOnly = true
				return res
			}
		}
	}
	// Fallback: any published TCP host port (preferring non-loopback).
	loopbackPort := 0
	for _, bindings := range item.NetworkSettings.Ports {
		for _, b := range bindings {
			if p, pErr := strconv.Atoi(strings.TrimSpace(b.HostPort)); pErr == nil && p > 0 {
				if !isLoopback(b.HostIP) {
					res.BoundPort = p
					return res
				}
				if loopbackPort == 0 {
					loopbackPort = p
				}
			}
		}
	}
	if loopbackPort > 0 {
		res.BoundPort = loopbackPort
		res.LoopbackOnly = true
	}
	return res
}
