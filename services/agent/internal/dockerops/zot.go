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
	"runtime"
	"strconv"
	"strings"
	"time"
)

// DeployZotSpec configures a 1-click Managed Zot OCI Registry rollout on a worker/builder node.
type DeployZotSpec struct {
	RegistryID   string
	RegistryName string
	BindIP       string
	Port         int
	Username     string
	HtpasswdHash string // One-way bcrypt hash only (never plaintext password)
	Architecture string
	ConfigDir    string // Optional override for unit tests; defaults to /var/lib/dockhub/zot/<tail4>
}

// DeployZotResult reports the live container & endpoint details of a deployed Zot registry.
type DeployZotResult struct {
	ContainerID   string
	ContainerName string
	VolumeName    string
	ImageRef      string
	BoundPort     int
	RegistryURL   string
}

// ZotImageRef returns the official minimal Zot OCI image for the given CPU architecture.
func ZotImageRef(arch string) string {
	normalized := strings.ToLower(strings.TrimSpace(arch))
	if normalized == "" {
		normalized = runtime.GOARCH
	}
	if normalized != "arm64" {
		normalized = "amd64"
	}
	return fmt.Sprintf("ghcr.io/project-zot/zot-minimal-linux-%s:latest", normalized)
}

// ZotResourceNames derives concise, immutable container and volume names from a registry UUIDv7.
func ZotResourceNames(registryID string) (containerName, volumeName, suffix string) {
	clean := strings.ReplaceAll(strings.TrimSpace(registryID), "-", "")
	suffix = "0000"
	if len(clean) >= 4 {
		suffix = strings.ToLower(clean[len(clean)-4:])
	} else if len(clean) > 0 {
		suffix = strings.ToLower(clean)
	}
	containerName = "dockhub-zot-" + suffix
	volumeName = containerName + "-data"
	return containerName, volumeName, suffix
}

// BuildZotConfigJSON builds Zot v2 configuration with garbage collection and optional htpasswd auth.
func BuildZotConfigJSON(withAuth bool) ([]byte, error) {
	httpCfg := map[string]any{
		"address": "0.0.0.0",
		"port":    "5000",
	}
	if withAuth {
		httpCfg["auth"] = map[string]any{
			"htpasswd": map[string]any{
				"path": "/etc/zot/htpasswd",
			},
		}
	}
	cfg := map[string]any{
		"distSpecVersion": "1.1.0",
		"storage": map[string]any{
			"rootDirectory": "/var/lib/registry",
			"gc":            true,
			"gcDelay":       "1h",
			"gcInterval":    "24h",
		},
		"http": httpCfg,
		"log": map[string]any{
			"level": "info",
		},
	}
	return json.MarshalIndent(cfg, "", "  ")
}

// BuildZotRunArgs builds the docker run argument slice for a private-mesh Managed Zot container.
func BuildZotRunArgs(spec DeployZotSpec, containerName, volumeName, configDir, imageRef string) ([]string, error) {
	bindIP := strings.TrimSpace(spec.BindIP)
	if bindIP == "" || bindIP == "0.0.0.0" || bindIP == "::" {
		return nil, errors.New("zot registry requires a private mesh/LAN bind_ip (0.0.0.0 is forbidden)")
	}
	if net.ParseIP(bindIP) == nil {
		return nil, fmt.Errorf("invalid zot bind_ip %q", bindIP)
	}
	port := spec.Port
	if port <= 0 || port > 65535 {
		port = 5000
	}

	args := []string{
		"run", "-d",
		"--name", containerName,
		"--restart", "unless-stopped",
		"--log-driver", "json-file",
		"--log-opt", "max-size=20m",
		"--log-opt", "max-file=3",
		"--label", "dockhub.managed=true",
		"--label", "dockhub.managed_type=registry",
		"--label", "dockhub.registry_driver=zot",
		"--label", "dockhub.registry_id=" + strings.TrimSpace(spec.RegistryID),
		"--label", "dockhub.owner=" + strings.TrimSpace(spec.RegistryName),
		"-p", fmt.Sprintf("%s:%d:5000", bindIP, port),
		"-v", fmt.Sprintf("%s:/var/lib/registry", volumeName),
		"-v", fmt.Sprintf("%s:/etc/zot:ro", configDir),
		imageRef,
		"serve", "/etc/zot/config.json",
	}
	return args, nil
}

// DeployZotRegistry pulls Zot minimal, prepares persistent volume & config, starts the container
// strictly bound to the node's private IP, and verifies /v2/ readiness while streaming progress logs.
func DeployZotRegistry(ctx context.Context, spec DeployZotSpec, onLog func(string)) (*DeployZotResult, error) {
	emit := func(line string) {
		if onLog != nil && strings.TrimSpace(line) != "" {
			onLog(line)
		}
	}

	bindIP := strings.TrimSpace(spec.BindIP)
	if bindIP == "" || bindIP == "0.0.0.0" || bindIP == "::" {
		return nil, errors.New("zot bind_ip must be a private mesh/LAN IP")
	}
	port := spec.Port
	if port <= 0 || port > 65535 {
		port = 5000
	}

	containerName, volumeName, suffix := ZotResourceNames(spec.RegistryID)
	imageRef := ZotImageRef(spec.Architecture)
	configDir := strings.TrimSpace(spec.ConfigDir)
	if configDir == "" {
		configDir = filepath.Join("/var/lib/dockhub/zot", suffix)
	}

	// Step 1/5: Pull official Zot image with streaming progress
	emit(fmt.Sprintf("[step 1/5] Pulling OCI registry image %s...", imageRef))
	if err := runStreamingCommand(ctx, "docker", []string{"pull", imageRef}, emit); err != nil {
		return nil, fmt.Errorf("pull zot image: %w", err)
	}

	// Step 2/5: Ensure persistent labeled Docker volume
	emit(fmt.Sprintf("[step 2/5] Ensuring persistent Docker volume %s...", volumeName))
	volArgs := []string{
		"volume", "create",
		"--label", "dockhub.managed=true",
		"--label", "dockhub.managed_type=registry",
		"--label", "dockhub.registry_driver=zot",
		"--label", "dockhub.registry_id=" + strings.TrimSpace(spec.RegistryID),
		"--label", "dockhub.owner=" + strings.TrimSpace(spec.RegistryName),
		volumeName,
	}
	if out, err := exec.CommandContext(ctx, "docker", volArgs...).CombinedOutput(); err != nil {
		return nil, fmt.Errorf("create zot volume: %w: %s", err, strings.TrimSpace(string(out)))
	}

	// Step 3/5: Write Zot config.json and one-way bcrypt htpasswd
	emit(fmt.Sprintf("[step 3/5] Writing Zot configuration into %s...", configDir))
	if err := os.MkdirAll(configDir, 0o755); err != nil {
		return nil, fmt.Errorf("create zot config dir: %w", err)
	}
	withAuth := strings.TrimSpace(spec.Username) != "" && strings.TrimSpace(spec.HtpasswdHash) != ""
	cfgJSON, err := BuildZotConfigJSON(withAuth)
	if err != nil {
		return nil, fmt.Errorf("build zot config: %w", err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "config.json"), cfgJSON, 0o644); err != nil {
		return nil, fmt.Errorf("write zot config.json: %w", err)
	}
	if withAuth {
		htpasswdLine := fmt.Sprintf("%s:%s\n", strings.TrimSpace(spec.Username), strings.TrimSpace(spec.HtpasswdHash))
		if err := os.WriteFile(filepath.Join(configDir, "htpasswd"), []byte(htpasswdLine), 0o644); err != nil {
			return nil, fmt.Errorf("write zot htpasswd: %w", err)
		}
		emit("[step 3/5] Enabled HTTP basic authentication (one-way bcrypt htpasswd)")
	}

	// Step 4/5: Replace existing container and start Zot bound strictly to private IP
	emit(fmt.Sprintf("[step 4/5] Starting container %s bound to %s:%d...", containerName, bindIP, port))
	_ = exec.CommandContext(ctx, "docker", "rm", "-f", containerName).Run()

	runArgs, err := BuildZotRunArgs(spec, containerName, volumeName, configDir, imageRef)
	if err != nil {
		return nil, err
	}
	outBytes, err := exec.CommandContext(ctx, "docker", runArgs...).CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("start zot container: %w: %s", err, strings.TrimSpace(string(outBytes)))
	}
	containerID := strings.TrimSpace(string(outBytes))
	if len(containerID) > 64 {
		lines := strings.Split(containerID, "\n")
		containerID = strings.TrimSpace(lines[len(lines)-1])
	}

	// Step 5/5: Verify Zot /v2/ readiness probe (expect 200 OK or 401 Unauthorized)
	probeURL := fmt.Sprintf("http://%s:%d/v2/", bindIP, port)
	emit(fmt.Sprintf("[step 5/5] Verifying OCI registry health at %s...", probeURL))
	if err := waitForZotReady(ctx, probeURL, 20*time.Second); err != nil {
		// Capture container tail logs to aid troubleshooting
		if logsOut, logErr := exec.CommandContext(ctx, "docker", "logs", "--tail", "20", containerName).CombinedOutput(); logErr == nil {
			for _, l := range strings.Split(strings.TrimSpace(string(logsOut)), "\n") {
				if strings.TrimSpace(l) != "" {
					emit("[zot] " + l)
				}
			}
		}
		return nil, fmt.Errorf("zot health check failed: %w", err)
	}

	registryURL := fmt.Sprintf("http://%s:%d", bindIP, port)
	emit(fmt.Sprintf("[ready] Managed Zot registry is online at %s (container %s)", registryURL, containerName))

	return &DeployZotResult{
		ContainerID:   containerID,
		ContainerName: containerName,
		VolumeName:    volumeName,
		ImageRef:      imageRef,
		BoundPort:     port,
		RegistryURL:   registryURL,
	}, nil
}

func runStreamingCommand(ctx context.Context, bin string, args []string, emit func(string)) error {
	cmd := exec.CommandContext(ctx, bin, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}

	doneCh := make(chan struct{}, 2)
	scanPipe := func(r io.Reader) {
		defer func() { doneCh <- struct{}{} }()
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 0, 64*1024), 512*1024)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if line != "" {
				emit(line)
			}
		}
	}
	go scanPipe(stdout)
	go scanPipe(stderr)
	<-doneCh
	<-doneCh

	return cmd.Wait()
}

func waitForZotReady(ctx context.Context, probeURL string, timeout time.Duration) error {
	client := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(timeout)
	var lastErr error

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, probeURL, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusUnauthorized {
				return nil
			}
			lastErr = fmt.Errorf("unexpected HTTP %s from %s", strconv.Itoa(resp.StatusCode), probeURL)
		} else {
			lastErr = err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(750 * time.Millisecond):
		}
	}
	if lastErr != nil {
		return lastErr
	}
	return errors.New("timed out waiting for Zot /v2/ endpoint")
}
