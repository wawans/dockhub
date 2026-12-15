// Command dockhub-agent runs the Dockhub worker/builder systemd daemon and worker CLI.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/agent"
	"github.com/wawans/dockhub/services/agent/internal/dockerops"
	"github.com/wawans/dockhub/services/agent/internal/version"
)

func main() {
	os.Exit(dispatch(os.Args[1:]))
}

func dispatch(args []string) int {
	if len(args) == 0 {
		printUsage()
		return 0
	}

	first := args[0]
	switch first {
	case "help", "-h", "--help":
		printUsage()
		return 0
	case "version", "-v", "--version":
		fmt.Println(version.String("dockhub-agent"))
		return 0
	case "run":
		return runDaemon(args[1:])
	case "status":
		return cmdStatus(args[1:])
	case "doctor":
		return cmdDoctor(args[1:])
	case "logs":
		return cmdLogs(args[1:])
	case "start", "stop", "restart":
		return cmdSystemctl(first)
	case "registry":
		return cmdRegistry(args[1:])
	case "update":
		return cmdUpdate(args[1:])
	case "rollback":
		return cmdRollback(args[1:])
	case "uninstall":
		return cmdUninstall(args[1:])
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q\n\n", first)
		printUsage()
		return 1
	}
}

func runDaemon(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent run", flag.ContinueOnError)
	var (
		hubAddr     = fs.String("hub-addr", envOr("DOCKHUB_HUB_ADDR", ""), "Control Plane dockhub-hub mesh gRPC address (defaults to hub_addr in enrollment JSON)")
		nodeID      = fs.String("node-id", envOr("DOCKHUB_NODE_ID", ""), "Enrolled Dockhub node UUIDv7")
		agentToken  = fs.String("agent-token", envOr("DOCKHUB_AGENT_TOKEN", ""), "Per-node Bearer agent token")
		configFile  = fs.String("config", envOr("DOCKHUB_AGENT_CONFIG", agent.DefaultConfigPath), "Path to enrollment JSON containing node_id, agent_token, and hub_addr")
		certFile    = fs.String("cert", envOr("DOCKHUB_CERT_FILE", ""), "Path to auto-rotated mTLS client certificate")
		keyFile     = fs.String("key", envOr("DOCKHUB_KEY_FILE", ""), "Path to mTLS client private key")
		caFile      = fs.String("ca", envOr("DOCKHUB_CA_FILE", ""), "Path to Dockhub Internal CA certificate")
		allowPlain  = fs.Bool("allow-insecure-dev", os.Getenv("DOCKHUB_ALLOW_INSECURE_DEV") == "true", "Allow plaintext gRPC for local development only")
		showVersion = fs.Bool("version", false, "Print version and exit")
	)
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	if *showVersion {
		fmt.Println(version.String("dockhub-agent"))
		return 0
	}

	resolvedNodeID := strings.TrimSpace(*nodeID)
	resolvedToken := strings.TrimSpace(*agentToken)
	resolvedHubAddr := strings.TrimSpace(*hubAddr)

	if strings.TrimSpace(*configFile) != "" {
		if data, err := os.ReadFile(*configFile); err == nil {
			var enrolled struct {
				NodeID     string `json:"node_id"`
				AgentToken string `json:"agent_token"`
				HubAddr    string `json:"hub_addr"`
			}
			if json.Unmarshal(data, &enrolled) == nil {
				if resolvedNodeID == "" {
					resolvedNodeID = strings.TrimSpace(enrolled.NodeID)
				}
				if resolvedToken == "" {
					resolvedToken = strings.TrimSpace(enrolled.AgentToken)
				}
				if resolvedHubAddr == "" {
					resolvedHubAddr = strings.TrimSpace(enrolled.HubAddr)
				}
			}
		}
	}

	if resolvedHubAddr == "" {
		resolvedHubAddr = "127.0.0.1:9443"
	}
	if resolvedNodeID == "" {
		resolvedNodeID = "local-dev-node"
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	runner := agent.New(agent.Config{
		HubAddr:    resolvedHubAddr,
		NodeID:     resolvedNodeID,
		AgentToken: resolvedToken,
		CertFile:   *certFile,
		KeyFile:    *keyFile,
		CAFile:     *caFile,
		AllowPlain: *allowPlain,
	}, logger)

	if err := runner.Run(ctx); err != nil {
		logger.Error("dockhub-agent exited with error", "error", err)
		return 1
	}
	return 0
}

func cmdRegistry(args []string) int {
	if len(args) == 0 || args[0] == "help" || args[0] == "-h" || args[0] == "--help" {
		printRegistryUsage()
		return 0
	}

	switch args[0] {
	case "deploy":
		return cmdRegistryDeploy(args[1:])
	case "status":
		return cmdRegistryStatus()
	case "remove":
		return cmdRegistryRemove(args[1:])
	default:
		fmt.Fprintf(os.Stderr, "Unknown registry subcommand %q\n\n", args[0])
		printRegistryUsage()
		return 1
	}
}

func cmdRegistryDeploy(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent registry deploy", flag.ContinueOnError)
	driver := fs.String("type", "zot", "Private registry driver ("+strings.Join(dockerops.SupportedRegistryDrivers(), ", ")+")")
	bindIP := fs.String("bind-ip", "", "Private mesh/LAN IP to bind (defaults to detected Tailscale/private IP)")
	port := fs.Int("port", 5000, "Host port on private mesh IP")
	name := fs.String("name", "Private Registry", "Display owner name label")
	registryID := fs.String("id", "", "Registry UUID (optional; auto-generated if empty)")
	username := fs.String("username", "", "Optional HTTP basic auth username")
	htpasswdHash := fs.String("htpasswd-hash", "", "Optional one-way bcrypt htpasswd hash")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	if os.Geteuid() != 0 {
		fmt.Fprintln(os.Stderr, "Please run `sudo dockhub-agent registry deploy` as root.")
		return 1
	}

	resolvedIP := strings.TrimSpace(*bindIP)
	if resolvedIP == "" {
		resolvedIP = agent.DetectPreferredPrivateIP()
	}
	if resolvedIP == "" {
		fmt.Fprintln(os.Stderr, "Could not auto-detect a private mesh/LAN IP. Pass --bind-ip=<private_ip>.")
		return 1
	}
	id := strings.TrimSpace(*registryID)
	if id == "" {
		id = fmt.Sprintf("cli-%04x", time.Now().UTC().UnixNano()&0xffff)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	res, err := dockerops.DeployManagedRegistry(ctx, dockerops.DeployRegistrySpec{
		Driver:       *driver,
		RegistryID:   id,
		RegistryName: *name,
		BindIP:       resolvedIP,
		Port:         *port,
		Username:     *username,
		HtpasswdHash: *htpasswdHash,
		Architecture: runtime.GOARCH,
	}, func(line string) {
		fmt.Println(line)
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "Registry deploy failed: %v\n", err)
		return 1
	}

	fmt.Printf("\nPrivate registry ready:\n  Driver    : %s\n  URL       : %s\n  Container : %s\n  Volume    : %s\n",
		res.Driver, res.RegistryURL, res.ContainerName, res.VolumeName)
	return 0
}

func cmdRegistryStatus() int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	rows, err := dockerops.ListManagedRegistries(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Unable to inspect registries: %v\n", err)
		return 1
	}
	if len(rows) == 0 {
		fmt.Println("No Dockhub-managed private registries found on this server.")
		return 0
	}
	fmt.Printf("%-24s %-8s %-28s %s\n", "CONTAINER", "DRIVER", "PORTS", "STATUS")
	for _, r := range rows {
		fmt.Printf("%-24s %-8s %-28s %s\n", r.ContainerName, r.Driver, fallbackDash(r.Ports), r.Status)
	}
	return 0
}

func cmdRegistryRemove(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent registry remove", flag.ContinueOnError)
	name := fs.String("name", "", "Managed registry container name (e.g. dockhub-zot-a1b2)")
	purgeVolume := fs.Bool("purge-volume", false, "Also permanently delete the registry persistent data volume")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}
	if strings.TrimSpace(*name) == "" {
		fmt.Fprintln(os.Stderr, "Please pass --name=<container_name> (check with `dockhub-agent registry status`).")
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := dockerops.RemoveManagedRegistry(ctx, *name, *purgeVolume); err != nil {
		fmt.Fprintf(os.Stderr, "Remove failed: %v\n", err)
		return 1
	}
	if *purgeVolume {
		fmt.Printf("Removed registry container %s and its data volume.\n", *name)
	} else {
		fmt.Printf("Removed registry container %s (persistent data volume preserved).\n", *name)
	}
	return 0
}

func cmdStatus(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent status", flag.ContinueOnError)
	cfgPath := fs.String("config", agent.DefaultConfigPath, "Path to agent-enrollment.json")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	nodeCtx := agent.LoadNodeContext(*cfgPath)
	svcState, pid, since := agent.QuerySystemdStatus(ctx)
	cert := agent.InspectClientCert(nodeCtx.CertPath)
	dockerVer, managedCount := agent.QueryDockerSummary(ctx)

	fmt.Printf("Dockhub Worker Agent\n")
	fmt.Printf("  Version      : %s (protocol v%d, %s/%s)\n", version.Version, version.ProtocolVersion, runtime.GOOS, runtime.GOARCH)
	fmt.Printf("  Service      : %s", svcState)
	if pid != "" && pid != "0" {
		fmt.Printf(" (PID %s)", pid)
	}
	if since != "" {
		fmt.Printf(" since %s", since)
	}
	fmt.Println()
	fmt.Printf("  Node ID      : %s\n", fallbackDash(nodeCtx.NodeID))
	fmt.Printf("  Hub Address  : %s\n", fallbackDash(nodeCtx.HubAddr))
	fmt.Printf("  Panel URL    : %s\n", fallbackDash(nodeCtx.APIURL))
	if cert.Loaded {
		state := fmt.Sprintf("valid (%d days left, expires %s)", cert.DaysRemaining, cert.NotAfter.UTC().Format("2006-01-02"))
		if cert.Expired {
			state = fmt.Sprintf("EXPIRED (%s)", cert.NotAfter.UTC().Format("2006-01-02"))
		}
		fmt.Printf("  mTLS Cert    : CN=%s · %s\n", cert.SubjectCN, state)
	} else {
		fmt.Printf("  mTLS Cert    : unavailable (%s)\n", cert.Error)
	}
	if dockerVer != "" {
		fmt.Printf("  Docker       : %s (%d Dockhub-managed running containers)\n", dockerVer, managedCount)
	} else {
		fmt.Printf("  Docker       : unreachable (try running with sudo)\n")
	}
	return 0
}

func cmdDoctor(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent doctor", flag.ContinueOnError)
	cfgPath := fs.String("config", agent.DefaultConfigPath, "Path to agent-enrollment.json")
	hubAddr := fs.String("hub-addr", "", "Override Hub address to probe")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	nodeCtx := agent.LoadNodeContext(*cfgPath)
	if strings.TrimSpace(*hubAddr) != "" {
		nodeCtx.HubAddr = strings.TrimSpace(*hubAddr)
	}

	checks := agent.RunDoctor(ctx, nodeCtx)
	failed := 0
	warned := 0
	for _, c := range checks {
		badge := "[PASS]"
		switch c.Status {
		case "warn":
			badge = "[WARN]"
			warned++
		case "fail":
			badge = "[FAIL]"
			failed++
		}
		fmt.Printf("%s %-24s %s\n", badge, c.Name, c.Detail)
	}

	if failed > 0 {
		fmt.Fprintf(os.Stderr, "\nDoctor finished with %d failure(s) and %d warning(s).\n", failed, warned)
		return 1
	}
	fmt.Printf("\nAll critical checks passed (%d warning(s)).\n", warned)
	return 0
}

func cmdLogs(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent logs", flag.ContinueOnError)
	follow := fs.Bool("f", false, "Follow live log stream")
	lines := fs.Int("n", 100, "Number of recent log lines to show")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	jArgs := []string{"-u", agent.ServiceName, "-n", strconv.Itoa(max(1, *lines)), "--no-pager"}
	if *follow {
		jArgs = append(jArgs, "-f")
	}
	cmd := exec.CommandContext(ctx, "journalctl", jArgs...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Stdin = os.Stdin
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return 0
		}
		fmt.Fprintf(os.Stderr, "journalctl failed: %v\n", err)
		return 1
	}
	return 0
}

func cmdSystemctl(action string) int {
	if os.Geteuid() != 0 {
		fmt.Fprintf(os.Stderr, "Please run `sudo dockhub-agent %s` as root.\n", action)
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cmd := exec.CommandContext(ctx, "systemctl", action, agent.ServiceName)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "systemctl %s %s failed: %v\n", action, agent.ServiceName, err)
		return 1
	}
	fmt.Printf("Executed: systemctl %s %s\n", action, agent.ServiceName)
	return 0
}

func cmdUpdate(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent update", flag.ContinueOnError)
	apiURL := fs.String("api-url", "", "Control Plane HTTPS URL (defaults to saved api_url in enrollment JSON)")
	cfgPath := fs.String("config", agent.DefaultConfigPath, "Path to agent-enrollment.json")
	restart := fs.Bool("restart", true, "Restart dockhub-agent.service after swapping binary")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	if os.Geteuid() != 0 {
		fmt.Fprintln(os.Stderr, "Please run `sudo dockhub-agent update` as root.")
		return 1
	}

	nodeCtx := agent.LoadNodeContext(*cfgPath)
	resolvedAPI := strings.TrimSpace(*apiURL)
	if resolvedAPI == "" {
		resolvedAPI = nodeCtx.APIURL
	}
	if resolvedAPI == "" {
		fmt.Fprintln(os.Stderr, "Control Plane URL is unknown. Pass --api-url=https://<your-panel-domain>.")
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	fmt.Printf("Checking latest dockhub-agent release from %s...\n", resolvedAPI)
	res, err := agent.FetchLatestReleaseAndUpdate(ctx, resolvedAPI, nodeCtx.BinaryPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Update failed: %v\n", err)
		return 1
	}

	fmt.Printf("Updated %s: %s -> %s (sha256 %s...)\n", res.BinaryPath, res.PreviousVersion, res.TargetVersion, res.SHA256[:12])
	if *restart {
		if err := exec.CommandContext(ctx, "systemctl", "restart", agent.ServiceName).Run(); err != nil {
			fmt.Fprintf(os.Stderr, "Warning: binary updated, but systemctl restart failed: %v\n", err)
			return 1
		}
		fmt.Printf("Restarted %s cleanly.\n", agent.ServiceName)
	}
	return 0
}

func cmdRollback(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent rollback", flag.ContinueOnError)
	restart := fs.Bool("restart", true, "Restart dockhub-agent.service after restoring previous binary")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	if os.Geteuid() != 0 {
		fmt.Fprintln(os.Stderr, "Please run `sudo dockhub-agent rollback` as root.")
		return 1
	}

	nodeCtx := agent.LoadNodeContext(agent.DefaultConfigPath)
	written, err := agent.RollbackBinary(nodeCtx.BinaryPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Rollback failed: %v\n", err)
		return 1
	}

	fmt.Printf("Restored previous binary into %s (%d bytes).\n", nodeCtx.BinaryPath, written)
	if *restart {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if err := exec.CommandContext(ctx, "systemctl", "restart", agent.ServiceName).Run(); err != nil {
			fmt.Fprintf(os.Stderr, "Warning: binary restored, but systemctl restart failed: %v\n", err)
			return 1
		}
		fmt.Printf("Restarted %s cleanly.\n", agent.ServiceName)
	}
	return 0
}

func cmdUninstall(args []string) int {
	fs := flag.NewFlagSet("dockhub-agent uninstall", flag.ContinueOnError)
	purgeContainers := fs.Bool("purge-containers", false, "Also stop and remove Docker containers and networks labeled dockhub.managed=true")
	purgeVolumes := fs.Bool("purge-volumes", false, "Also permanently delete Docker volumes labeled dockhub.managed=true")
	assumeYes := fs.Bool("yes", false, "Skip interactive confirmation prompt")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}

	if os.Geteuid() != 0 {
		fmt.Fprintln(os.Stderr, "Please run `sudo dockhub-agent uninstall` as root.")
		return 1
	}

	if !*assumeYes {
		fmt.Println("This will stop & remove dockhub-agent.service, /etc/dockhub, and /usr/local/bin/dockhub-agent.")
		if *purgeContainers {
			fmt.Println("WARNING: --purge-containers will ALSO remove all Docker containers and networks managed by Dockhub.")
		}
		if *purgeVolumes {
			fmt.Println("WARNING: --purge-volumes will ALSO permanently delete all Docker volumes managed by Dockhub.")
		}
		fmt.Print("Continue? [y/N]: ")
		reader := bufio.NewReader(os.Stdin)
		answer, _ := reader.ReadString('\n')
		answer = strings.ToLower(strings.TrimSpace(answer))
		if answer != "y" && answer != "yes" {
			fmt.Println("Aborted.")
			return 0
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	nodeCtx := agent.LoadNodeContext(agent.DefaultConfigPath)
	rep := agent.UninstallAgent(ctx, agent.UninstallOptions{
		UnitPath:        agent.DefaultUnitPath,
		ConfigDir:       agent.DefaultConfigDir,
		BinaryPath:      nodeCtx.BinaryPath,
		PurgeContainers: *purgeContainers,
		PurgeVolumes:    *purgeVolumes,
	})

	fmt.Println("Dockhub worker agent uninstalled.")
	if len(rep.RemovedPaths) > 0 {
		fmt.Printf("  Removed paths     : %s\n", strings.Join(rep.RemovedPaths, ", "))
	}
	if *purgeContainers {
		fmt.Printf("  Removed Docker    : %d container(s), %d network(s)\n", rep.RemovedContainers, rep.RemovedNetworks)
	}
	if *purgeVolumes {
		fmt.Printf("  Removed Volumes   : %d volume(s)\n", rep.RemovedVolumes)
	}
	for _, w := range rep.Warnings {
		fmt.Fprintf(os.Stderr, "  Warning: %s\n", w)
	}
	fmt.Println("\nReminder: if this node is still listed in the Dockhub panel, remove it under Nodes -> Remove.")
	return 0
}

func printRegistryUsage() {
	fmt.Println(`Manage private OCI registries on this worker server.

Usage:
  dockhub-agent registry <subcommand> [flags]

Subcommands:
  deploy --type=zot [--bind-ip=<ip>] [--port=5000] [--name=<label>]
         Pull, configure, and start a private OCI registry bound strictly to private mesh IP
  status List Dockhub-managed private registries on this host
  remove --name=<container_name> [--purge-volume]
         Stop and remove a managed private registry container`)
}

func printUsage() {
	fmt.Println(`Dockhub Worker & Builder Agent CLI (` + version.Version + `)

Usage:
  dockhub-agent <command> [flags]

Commands:
  run [flags]      Run the worker daemon in the foreground (used by systemd)
  status           Show service state, node ID, hub address, mTLS cert expiry, and Docker summary
  doctor           Run 6-point health & mTLS connectivity diagnostics
  logs [-f] [-n N] View dockhub-agent.service logs via journalctl
  start            Start dockhub-agent.service via systemd
  stop             Stop dockhub-agent.service via systemd
  restart          Restart dockhub-agent.service via systemd
  registry         Deploy, inspect, or remove private OCI registries (--type=zot, ...)
  update           Download latest verified binary from Control Plane and restart agent
  rollback         Restore previous binary (.prev) and restart agent
  uninstall        Remove dockhub-agent service, /etc/dockhub, and binary (use --purge-containers / --purge-volumes optionally)
  version          Print build version, commit, and protocol metadata
  help             Show this help message`)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func fallbackDash(v string) string {
	if strings.TrimSpace(v) == "" {
		return "-"
	}
	return v
}
