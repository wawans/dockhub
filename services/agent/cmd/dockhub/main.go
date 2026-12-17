// Command dockhub is the unified Control Plane operations, recovery, and developer CLI.
package main

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/updater"
	"github.com/wawans/dockhub/services/agent/internal/version"
)

func main() {
	os.Exit(run())
}

func run() int {
	if len(os.Args) < 2 {
		printUsage()
		return 0
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	switch os.Args[1] {
	case "version", "--version", "-v":
		fmt.Println(version.String("dockhub"))
		return 0
	case "server":
		return handleServer(ctx, os.Args[2:])
	case "traefik":
		return handleTraefik(ctx, os.Args[2:])
	case "help", "--help", "-h":
		printUsage()
		return 0
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q\n\n", os.Args[1])
		printUsage()
		return 1
	}
}

func handleServer(ctx context.Context, args []string) int {
	if len(args) == 0 {
		fmt.Println("Usage: dockhub server <init-admin|reset-password|create-enrollment-token|enable-mesh|restart|update>")
		return 0
	}
	switch args[0] {
	case "init-admin":
		return runArtisan(ctx, append([]string{"dockhub:init-admin"}, args[1:]...))
	case "reset-password":
		return runArtisan(ctx, append([]string{"dockhub:reset-password"}, args[1:]...))
	case "create-enrollment-token":
		return runArtisan(ctx, append([]string{"dockhub:create-enrollment-token"}, args[1:]...))
	case "enable-mesh":
		return runEnableMesh(ctx, args[1:])
	case "restart":
		composeArgs := composeBaseArgs()
		composeArgs = append(composeArgs, "up", "-d", "--force-recreate")
		if len(args) > 1 && strings.TrimSpace(args[1]) != "" {
			composeArgs = append(composeArgs, strings.TrimSpace(args[1]))
		}
		return runDocker(ctx, composeArgs)
	case "update":
		target := "latest"
		for _, a := range args[1:] {
			if strings.HasPrefix(a, "--version=") {
				target = strings.TrimPrefix(a, "--version=")
			}
		}
		return runSelfUpdate(ctx, target)
	default:
		fmt.Fprintf(os.Stderr, "Unknown server subcommand %q\n", args[0])
		return 1
	}
}

func handleTraefik(ctx context.Context, args []string) int {
	if len(args) == 0 {
		fmt.Println("Usage: dockhub traefik <restart|rollback>")
		return 0
	}
	switch args[0] {
	case "restart":
		return runDocker(ctx, []string{"compose", "-f", composeFilePath(), "up", "-d", "--force-recreate", "traefik"})
	case "rollback":
		baseDir := filepath.Dir(composeFilePath())
		pairs := [][2]string{
			{filepath.Join(baseDir, "traefik", "traefik.yml.bak"), filepath.Join(baseDir, "traefik", "traefik.yml")},
			{filepath.Join(baseDir, "traefik", ".env.traefik.bak"), filepath.Join(baseDir, "traefik", ".env.traefik")},
			{filepath.Join(baseDir, ".env.traefik.bak"), filepath.Join(baseDir, "traefik", ".env.traefik")},
		}
		for _, p := range pairs {
			if data, err := os.ReadFile(p[0]); err == nil {
				if writeErr := os.WriteFile(p[1], data, 0o600); writeErr != nil {
					fmt.Fprintf(os.Stderr, "restore %s failed: %v\n", p[1], writeErr)
					return 1
				}
			}
		}
		return runDocker(ctx, []string{"compose", "-f", composeFilePath(), "up", "-d", "--force-recreate", "traefik"})
	default:
		fmt.Fprintf(os.Stderr, "Unknown traefik subcommand %q\n", args[0])
		return 1
	}
}

func runSelfUpdate(ctx context.Context, targetVersion string) int {
	composeFile := composeFilePath()
	baseDir := filepath.Dir(composeFile)
	envFile := filepath.Join(baseDir, ".env")
	healthURL := strings.TrimSpace(os.Getenv("DOCKHUB_HEALTH_URL"))

	rep, err := updater.Run(ctx, targetVersion, updater.Hooks{
		PreFlightCheck: func(c context.Context) error {
			if err := exec.CommandContext(c, "docker", "info").Run(); err != nil {
				return fmt.Errorf("docker daemon unavailable: %w", err)
			}
			if _, err := os.Stat(composeFile); err != nil {
				return fmt.Errorf("compose file %s missing: %w", composeFile, err)
			}
			if _, err := os.Stat(envFile); err != nil {
				return fmt.Errorf("env file %s missing: %w", envFile, err)
			}
			return nil
		},
		SnapshotState: func(c context.Context) (string, error) {
			snapID := fmt.Sprintf("pre-update-%d", time.Now().UTC().Unix())
			snapDir := filepath.Join(baseDir, "backups", snapID)
			if err := os.MkdirAll(snapDir, 0o700); err != nil {
				return "", err
			}
			if err := updater.CopyFile(envFile, filepath.Join(snapDir, ".env"), 0o600); err != nil {
				return "", err
			}
			if err := updater.CopyFile(composeFile, filepath.Join(snapDir, "docker-compose.prod.yml"), 0o600); err != nil {
				return "", err
			}

			dbUser := updater.ReadEnvKey(envFile, "DB_USERNAME", "dockhub")
			dbName := updater.ReadEnvKey(envFile, "DB_DATABASE", "dockhub")
			dumpOut, dumpErr := exec.CommandContext(c, "docker", "compose", "-f", composeFile, "exec", "-T", "postgres", "pg_dump", "-U", dbUser, dbName).Output()
			if dumpErr != nil {
				return "", fmt.Errorf("pg_dump pre-update snapshot failed: %w", dumpErr)
			}
			if err := os.WriteFile(filepath.Join(snapDir, "postgres.sql"), dumpOut, 0o600); err != nil {
				return "", err
			}
			return snapID, nil
		},
		ApplyUpdate: func(c context.Context, ver string) error {
			if _, err := updater.SetEnvKey(envFile, "DOCKHUB_VERSION", ver); err != nil {
				return err
			}
			if pullErr := exec.CommandContext(c, "docker", "compose", "-f", composeFile, "pull").Run(); pullErr != nil {
				return fmt.Errorf("docker compose pull failed: %w", pullErr)
			}
			if upErr := exec.CommandContext(c, "docker", "compose", "-f", composeFile, "up", "-d", "--wait").Run(); upErr != nil {
				return fmt.Errorf("docker compose up failed: %w", upErr)
			}
			if migErr := exec.CommandContext(c, "docker", "compose", "-f", composeFile, "exec", "-T", "api", "php", "artisan", "migrate", "--force").Run(); migErr != nil {
				return fmt.Errorf("artisan migrate failed: %w", migErr)
			}
			return nil
		},
		VerifyHealth: func(c context.Context) error {
			if healthURL != "" {
				req, reqErr := http.NewRequestWithContext(c, http.MethodGet, healthURL, nil)
				if reqErr != nil {
					return reqErr
				}
				resp, doErr := http.DefaultClient.Do(req)
				if doErr != nil {
					return doErr
				}
				defer func() { _ = resp.Body.Close() }()
				if resp.StatusCode != http.StatusOK {
					return fmt.Errorf("health check returned %d", resp.StatusCode)
				}
				return nil
			}
			return exec.CommandContext(c, "docker", "compose", "-f", composeFile, "exec", "-T", "api", "curl", "-fsS", "http://127.0.0.1:8000/api/v1/health").Run()
		},
		Rollback: func(c context.Context, snapID string) error {
			if snapID != "" {
				snapEnv := filepath.Join(baseDir, "backups", snapID, ".env")
				if _, statErr := os.Stat(snapEnv); statErr == nil {
					if err := updater.CopyFile(snapEnv, envFile, 0o600); err != nil {
						return err
					}
				}
			}
			return exec.CommandContext(c, "docker", "compose", "-f", composeFile, "up", "-d", "--wait").Run()
		},
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "update failed (rolled_back=%v): %v\n", rep.RolledBack, err)
		return 1
	}
	fmt.Printf("Dockhub Control Plane updated to %s (%s)\n", rep.TargetVersion, strings.Join(rep.Steps, " -> "))

	if updater.IsStandaloneHost(envFile, "", "") {
		fmt.Println("==> Standalone mode detected: updating local dockhub-agent...")
		repo := strings.TrimSpace(os.Getenv("DOCKHUB_REPO"))
		agentRep, agentErr := updater.UpdateLocalAgent(ctx, updater.LocalAgentUpdateOptions{
			TargetVersion: targetVersion,
			Repo:          repo,
			DownloadsDir:  filepath.Join(baseDir, "downloads"),
		})
		if agentErr != nil {
			fmt.Fprintf(os.Stderr, "warning: control plane updated, but local dockhub-agent update failed: %v\n", agentErr)
			return 1
		}
		fmt.Printf("Local dockhub-agent updated to %s (%s, sha256=%s...)\n", agentRep.Version, agentRep.Source, agentRep.SHA256[:12])
	}

	return 0
}

func runEnableMesh(ctx context.Context, args []string) int {
	var (
		meshIP       string
		meshProvider string
		port         = 9443
	)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--help" || arg == "-h":
			fmt.Println("Usage: dockhub server enable-mesh --mesh-ip <private-mesh-ip> [--mesh-provider=tailscale|headscale|custom] [--port=9443]")
			return 0
		case strings.HasPrefix(arg, "--mesh-ip="):
			meshIP = strings.TrimPrefix(arg, "--mesh-ip=")
		case arg == "--mesh-ip" && i+1 < len(args):
			i++
			meshIP = args[i]
		case strings.HasPrefix(arg, "--mesh-provider="):
			meshProvider = strings.TrimPrefix(arg, "--mesh-provider=")
		case arg == "--mesh-provider" && i+1 < len(args):
			i++
			meshProvider = args[i]
		case strings.HasPrefix(arg, "--port="):
			if p, err := strconv.Atoi(strings.TrimPrefix(arg, "--port=")); err == nil && p > 0 && p <= 65535 {
				port = p
			}
		case arg == "--port" && i+1 < len(args):
			i++
			if p, err := strconv.Atoi(args[i]); err == nil && p > 0 && p <= 65535 {
				port = p
			}
		default:
			fmt.Fprintf(os.Stderr, "Unknown flag %q\n", arg)
			return 1
		}
	}

	composeFile := composeFilePath()
	baseDir := filepath.Dir(composeFile)
	envFile := filepath.Join(baseDir, ".env")
	apiService := os.Getenv("DOCKHUB_API_SERVICE")
	if apiService == "" {
		apiService = "api"
	}

	rep, err := updater.EnableMesh(ctx, updater.EnableMeshOptions{
		MeshIP:       meshIP,
		MeshProvider: meshProvider,
		Port:         port,
		BaseDir:      baseDir,
		ComposeFile:  composeFile,
		EnvFile:      envFile,
		RecreateServices: func(c context.Context) error {
			cmdArgs := append(composeBaseArgs(), "up", "-d", "--force-recreate", "--wait", "hub", apiService)
			cmd := exec.CommandContext(c, "docker", cmdArgs...)
			cmd.Stdout = os.Stdout
			cmd.Stderr = os.Stderr
			return cmd.Run()
		},
		SyncAPI: func(c context.Context, ip, provider string, hubPort int) (string, error) {
			cmdArgs := append(composeBaseArgs(),
				"exec", "-T", apiService, "php", "artisan", "dockhub:enable-mesh",
				"--mesh-ip="+ip,
				"--mesh-provider="+provider,
				"--port="+strconv.Itoa(hubPort),
			)
			cmd := exec.CommandContext(c, "docker", cmdArgs...)
			var outBuf, errBuf bytes.Buffer
			cmd.Stdout = &outBuf
			cmd.Stderr = &errBuf
			if runErr := cmd.Run(); runErr != nil {
				msg := strings.TrimSpace(errBuf.String())
				if msg == "" {
					msg = strings.TrimSpace(outBuf.String())
				}
				return outBuf.String(), fmt.Errorf("%w: %s", runErr, msg)
			}
			return outBuf.String(), nil
		},
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "enable-mesh failed: %v\n", err)
		return 1
	}

	fmt.Printf("==> Private mesh enabled on Control Plane (%s)\n", rep.HubAddr)
	fmt.Printf("    Hub cert re-issued with existing Internal CA (SANs: hub, localhost, 127.0.0.1, %s; serial=%s)\n", rep.MeshIP, rep.CertSerial)
	fmt.Printf("    Updated %s (CONTROL_PLANE_MESH_IP=%s)\n", envFile, rep.MeshIP)
	fmt.Println("    Local standalone agent continues connecting over 127.0.0.1:9443 automatically (no re-enrollment needed).")
	if rep.ComposeWarning != "" {
		fmt.Fprintf(os.Stderr, "WARNING: %s\n", rep.ComposeWarning)
	}
	if rep.APIOutput != "" {
		fmt.Println(rep.APIOutput)
	}
	return 0
}

func composeBaseArgs() []string {
	cf := composeFilePath()
	args := []string{"compose"}
	envFile := filepath.Join(filepath.Dir(cf), ".env")
	if _, err := os.Stat(envFile); err == nil {
		args = append(args, "--env-file", envFile)
	}
	return append(args, "-f", cf)
}

func composeFilePath() string {
	if p := os.Getenv("DOCKHUB_COMPOSE_FILE"); p != "" {
		return p
	}
	return "/opt/dockhub/docker-compose.prod.yml"
}

func runArtisan(ctx context.Context, artisanArgs []string) int {
	service := os.Getenv("DOCKHUB_API_SERVICE")
	if service == "" {
		service = "api"
	}
	cmdArgs := append(composeBaseArgs(), "exec", service, "php", "artisan")
	cmdArgs = append(cmdArgs, artisanArgs...)
	return runDocker(ctx, cmdArgs)
}

func runDocker(ctx context.Context, args []string) int {
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr

	if err := cmd.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "command failed: %v\n", err)
		return 1
	}
	return 0
}

func printUsage() {
	fmt.Printf("%s\n\n", version.String("dockhub"))
	fmt.Println("Usage:")
	fmt.Println("  dockhub version")
	fmt.Println("  dockhub server init-admin")
	fmt.Println("  dockhub server reset-password [--reset-2fa]")
	fmt.Println("  dockhub server create-enrollment-token [--roles=runtime,builder] [--control-plane]")
	fmt.Println("  dockhub server enable-mesh --mesh-ip <ip> [--mesh-provider=tailscale|headscale|custom]")
	fmt.Println("  dockhub server restart [service]")
	fmt.Println("  dockhub server update [--version=vX.Y.Z]")
	fmt.Println("  dockhub traefik restart")
	fmt.Println("  dockhub traefik rollback")
}
