package agent

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/backup"
	"github.com/wawans/dockhub/services/agent/internal/version"
)

// Default host paths and systemd unit constants for dockhub-agent.
const (
	DefaultConfigPath = "/etc/dockhub/agent-enrollment.json"
	DefaultCertPath   = "/etc/dockhub/certs/node.crt"
	DefaultKeyPath    = "/etc/dockhub/certs/node.key"
	DefaultCAPath     = "/etc/dockhub/certs/ca.crt"
	DefaultUnitPath   = "/etc/systemd/system/dockhub-agent.service"
	DefaultBinaryPath = "/usr/local/bin/dockhub-agent"
	DefaultConfigDir  = "/etc/dockhub"
	ServiceName       = "dockhub-agent.service"
)

// NodeContext holds resolved enrollment and systemd configuration for CLI subcommands.
type NodeContext struct {
	NodeID       string
	HasToken     bool
	APIURL       string
	HubAddr      string
	ConfigPath   string
	CertPath     string
	KeyPath      string
	CAPath       string
	UnitPath     string
	BinaryPath   string
	ConfigExists bool
	ConfigMode   os.FileMode
}

// CertInspection summarizes the local node mTLS client certificate.
type CertInspection struct {
	Loaded        bool
	SubjectCN     string
	SerialHex     string
	NotBefore     time.Time
	NotAfter      time.Time
	DaysRemaining int
	Expired       bool
	ExpiringSoon  bool
	Error         string
}

// DiagnosticCheck represents a single item returned by `dockhub-agent doctor`.
type DiagnosticCheck struct {
	Name   string
	Status string // "pass", "warn", "fail"
	Detail string
}

// ReleaseManifest mirrors /opt/dockhub/downloads/latest.json served by the Control Plane.
type ReleaseManifest struct {
	Version   string                     `json:"version"`
	Commit    string                     `json:"commit"`
	BuiltAt   string                     `json:"built_at"`
	Artifacts map[string]ReleaseArtifact `json:"artifacts"`
}

// ReleaseArtifact describes a single architecture binary in latest.json.
type ReleaseArtifact struct {
	Filename string `json:"filename"`
	SHA256   string `json:"sha256"`
}

// LoadNodeContext reads enrollment metadata directly from agent-enrollment.json (single source of truth).
func LoadNodeContext(configPath string) NodeContext {
	if strings.TrimSpace(configPath) == "" {
		configPath = DefaultConfigPath
	}

	ctx := NodeContext{
		ConfigPath: configPath,
		CertPath:   DefaultCertPath,
		KeyPath:    DefaultKeyPath,
		CAPath:     DefaultCAPath,
		UnitPath:   DefaultUnitPath,
		BinaryPath: DefaultBinaryPath,
	}

	if execPath, err := os.Executable(); err == nil && execPath != "" {
		if resolved, err := filepath.EvalSymlinks(execPath); err == nil && resolved != "" {
			ctx.BinaryPath = resolved
		} else {
			ctx.BinaryPath = execPath
		}
	}

	if st, err := os.Stat(ctx.ConfigPath); err == nil {
		ctx.ConfigExists = true
		ctx.ConfigMode = st.Mode().Perm()
		if raw, readErr := os.ReadFile(ctx.ConfigPath); readErr == nil {
			var enrolled struct {
				NodeID     string `json:"node_id"`
				AgentToken string `json:"agent_token"`
				APIURL     string `json:"api_url"`
				HubAddr    string `json:"hub_addr"`
			}
			if json.Unmarshal(raw, &enrolled) == nil {
				ctx.NodeID = strings.TrimSpace(enrolled.NodeID)
				ctx.HasToken = strings.TrimSpace(enrolled.AgentToken) != ""
				ctx.APIURL = strings.TrimRight(strings.TrimSpace(enrolled.APIURL), "/")
				ctx.HubAddr = strings.TrimSpace(enrolled.HubAddr)
			}
		}
	}

	if envHub := strings.TrimSpace(os.Getenv("DOCKHUB_HUB_ADDR")); envHub != "" && ctx.HubAddr == "" {
		ctx.HubAddr = envHub
	}
	if envAPI := strings.TrimSpace(os.Getenv("DOCKHUB_API_URL")); envAPI != "" && ctx.APIURL == "" {
		ctx.APIURL = strings.TrimRight(envAPI, "/")
	}

	return ctx
}

// DetectPreferredPrivateIP returns the first Tailscale/CGNAT IPv4 if present, else the first RFC1918 private IPv4.
func DetectPreferredPrivateIP() string {
	ips := detectMeshAndPrivateIPs()
	var fallbackPrivate string
	for _, entry := range ips {
		_, ipStr, ok := strings.Cut(entry, "=")
		if !ok {
			continue
		}
		if v4 := net.ParseIP(ipStr).To4(); v4 != nil {
			if isCGNAT(v4) {
				return v4.String()
			}
			if fallbackPrivate == "" {
				fallbackPrivate = v4.String()
			}
		}
	}
	return fallbackPrivate
}

// InspectClientCert parses the node mTLS X.509 certificate and calculates expiry status.
func InspectClientCert(certPath string) CertInspection {
	raw, err := os.ReadFile(certPath)
	if err != nil {
		return CertInspection{Error: err.Error()}
	}
	block, _ := pem.Decode(raw)
	if block == nil {
		return CertInspection{Error: "invalid PEM certificate"}
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return CertInspection{Error: err.Error()}
	}

	now := time.Now()
	remaining := int(time.Until(cert.NotAfter).Hours() / 24)
	expired := now.After(cert.NotAfter)
	expiringSoon := !expired && remaining <= 15

	return CertInspection{
		Loaded:        true,
		SubjectCN:     cert.Subject.CommonName,
		SerialHex:     fmt.Sprintf("%x", cert.SerialNumber),
		NotBefore:     cert.NotBefore,
		NotAfter:      cert.NotAfter,
		DaysRemaining: remaining,
		Expired:       expired,
		ExpiringSoon:  expiringSoon,
	}
}

// RunDoctor executes 6 live health & security checks for a Dockhub worker node.
func RunDoctor(ctx context.Context, nodeCtx NodeContext) []DiagnosticCheck {
	checks := make([]DiagnosticCheck, 0, 6)

	// 1. Docker Engine check
	if ver, err := runCmdOutput(ctx, "docker", "info", "--format", "{{.ServerVersion}}"); err != nil {
		checks = append(checks, DiagnosticCheck{
			Name:   "Docker Engine",
			Status: "fail",
			Detail: fmt.Sprintf("docker info failed: %v", err),
		})
	} else {
		checks = append(checks, DiagnosticCheck{
			Name:   "Docker Engine",
			Status: "pass",
			Detail: fmt.Sprintf("reachable (Docker %s)", strings.TrimSpace(ver)),
		})
	}

	// 2. Enrollment file & permissions check
	switch {
	case !nodeCtx.ConfigExists:
		checks = append(checks, DiagnosticCheck{
			Name:   "Enrollment Config",
			Status: "fail",
			Detail: fmt.Sprintf("%s not found (run install-agent.sh first)", nodeCtx.ConfigPath),
		})
	case nodeCtx.NodeID == "" || !nodeCtx.HasToken:
		checks = append(checks, DiagnosticCheck{
			Name:   "Enrollment Config",
			Status: "fail",
			Detail: fmt.Sprintf("%s is missing node_id or agent_token (or requires sudo to read)", nodeCtx.ConfigPath),
		})
	case nodeCtx.ConfigMode&0o077 != 0:
		checks = append(checks, DiagnosticCheck{
			Name:   "Enrollment Config",
			Status: "warn",
			Detail: fmt.Sprintf("node_id=%s loaded, but permissions are %04o (recommend 0600)", nodeCtx.NodeID, nodeCtx.ConfigMode),
		})
	default:
		checks = append(checks, DiagnosticCheck{
			Name:   "Enrollment Config",
			Status: "pass",
			Detail: fmt.Sprintf("node_id=%s (%04o)", nodeCtx.NodeID, nodeCtx.ConfigMode),
		})
	}

	// 3. mTLS client cert & private key check
	certInfo := InspectClientCert(nodeCtx.CertPath)
	keyStat, keyErr := os.Stat(nodeCtx.KeyPath)
	_, caErr := os.Stat(nodeCtx.CAPath)
	switch {
	case !certInfo.Loaded:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "fail",
			Detail: fmt.Sprintf("client cert %s unreadable: %s", nodeCtx.CertPath, certInfo.Error),
		})
	case caErr != nil:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "fail",
			Detail: fmt.Sprintf("CA cert %s missing: %v", nodeCtx.CAPath, caErr),
		})
	case keyErr != nil:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "fail",
			Detail: fmt.Sprintf("client key %s missing: %v", nodeCtx.KeyPath, keyErr),
		})
	case certInfo.Expired:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "fail",
			Detail: fmt.Sprintf("CN=%s expired on %s", certInfo.SubjectCN, certInfo.NotAfter.UTC().Format(time.RFC3339)),
		})
	case keyStat.Mode().Perm()&0o077 != 0:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "warn",
			Detail: fmt.Sprintf("CN=%s valid (%dd left), but %s mode is %04o (recommend 0600)", certInfo.SubjectCN, certInfo.DaysRemaining, nodeCtx.KeyPath, keyStat.Mode().Perm()),
		})
	case certInfo.ExpiringSoon:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "warn",
			Detail: fmt.Sprintf("CN=%s expires in %d days (%s)", certInfo.SubjectCN, certInfo.DaysRemaining, certInfo.NotAfter.UTC().Format("2006-01-02")),
		})
	default:
		checks = append(checks, DiagnosticCheck{
			Name:   "mTLS Certificates",
			Status: "pass",
			Detail: fmt.Sprintf("CN=%s valid (%d days remaining, key 0600)", certInfo.SubjectCN, certInfo.DaysRemaining),
		})
	}

	// 4. Mesh / private IP check
	meshIPs := detectMeshAndPrivateIPs()
	if len(meshIPs) == 0 {
		checks = append(checks, DiagnosticCheck{
			Name:   "Mesh / Private Network",
			Status: "warn",
			Detail: "no Tailscale (100.64.0.0/10) or RFC1918 private IPv4 detected",
		})
	} else {
		checks = append(checks, DiagnosticCheck{
			Name:   "Mesh / Private Network",
			Status: "pass",
			Detail: strings.Join(meshIPs, ", "),
		})
	}

	// 5. Live mTLS TLS 1.3 handshake to Hub
	if strings.TrimSpace(nodeCtx.HubAddr) == "" {
		checks = append(checks, DiagnosticCheck{
			Name:   "Hub mTLS Handshake",
			Status: "fail",
			Detail: "hub address unknown (not configured in enrollment JSON or systemd unit)",
		})
	} else if err := probeHubMTLS(ctx, nodeCtx.HubAddr, nodeCtx.CertPath, nodeCtx.KeyPath, nodeCtx.CAPath); err != nil {
		checks = append(checks, DiagnosticCheck{
			Name:   "Hub mTLS Handshake",
			Status: "fail",
			Detail: fmt.Sprintf("%s: %v", nodeCtx.HubAddr, err),
		})
	} else {
		checks = append(checks, DiagnosticCheck{
			Name:   "Hub mTLS Handshake",
			Status: "pass",
			Detail: fmt.Sprintf("%s verified (TLS 1.3 mTLS)", nodeCtx.HubAddr),
		})
	}

	// 6. Root filesystem usage check
	var stat syscall.Statfs_t
	if err := syscall.Statfs("/", &stat); err != nil || stat.Blocks == 0 {
		checks = append(checks, DiagnosticCheck{
			Name:   "Root Disk Usage",
			Status: "warn",
			Detail: "unable to inspect root filesystem usage",
		})
	} else {
		used := stat.Blocks - stat.Bavail
		pct := float64(used) / float64(stat.Blocks) * 100
		freeGB := float64(stat.Bavail*uint64(stat.Bsize)) / (1024 * 1024 * 1024)
		status := "pass"
		if pct >= 95 {
			status = "fail"
		} else if pct >= 85 {
			status = "warn"
		}
		checks = append(checks, DiagnosticCheck{
			Name:   "Root Disk Usage",
			Status: status,
			Detail: fmt.Sprintf("%.1f%% used (%.1f GB available)", pct, freeGB),
		})
	}

	// 7. Git CLI availability check (required for Git source builds & Compose)
	if gitVer, gitErr := runCmdOutput(ctx, "git", "--version"); gitErr != nil {
		checks = append(checks, DiagnosticCheck{
			Name:   "Git CLI",
			Status: "warn",
			Detail: "git binary not found (install git to deploy Git repositories)",
		})
	} else {
		checks = append(checks, DiagnosticCheck{
			Name:   "Git CLI",
			Status: "pass",
			Detail: strings.TrimSpace(gitVer),
		})
	}

	// 8. Restic volume backup runtime check (host binary or Docker fallback)
	if resticVer, resticErr := runCmdOutput(ctx, "restic", "version"); resticErr != nil {
		checks = append(checks, DiagnosticCheck{
			Name:   "Restic Backup",
			Status: "pass",
			Detail: fmt.Sprintf("host restic not installed; automatic Docker fallback (%s) active", backup.DefaultResticImage),
		})
	} else {
		checks = append(checks, DiagnosticCheck{
			Name:   "Restic Backup",
			Status: "pass",
			Detail: strings.TrimSpace(resticVer),
		})
	}

	return checks
}

// FetchLatestReleaseAndUpdate fetches latest.json from the Control Plane and runs PerformSelfUpdate.
func FetchLatestReleaseAndUpdate(ctx context.Context, apiURL, binaryPath string) (*SelfUpdateResult, error) {
	base := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if _, err := ValidateSelfUpdateURL(base); err != nil {
		return nil, err
	}

	manifestURL := base + "/downloads/latest.json"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, manifestURL, nil)
	if err != nil {
		return nil, fmt.Errorf("build manifest request: %w", err)
	}
	req.Header.Set("User-Agent", "dockhub-agent/"+version.Version)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch %s: %w", manifestURL, err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch %s returned HTTP %d", manifestURL, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read manifest: %w", err)
	}

	var manifest ReleaseManifest
	if err := json.Unmarshal(body, &manifest); err != nil {
		return nil, fmt.Errorf("parse latest.json: %w", err)
	}

	arch := runtime.GOARCH
	artifact, ok := manifest.Artifacts[arch]
	if !ok || strings.TrimSpace(artifact.Filename) == "" || strings.TrimSpace(artifact.SHA256) == "" {
		return nil, fmt.Errorf("latest.json does not publish an artifact for architecture %q", arch)
	}

	return PerformSelfUpdate(ctx, SelfUpdateRequest{
		DownloadURL:    base + "/downloads/" + strings.TrimLeft(artifact.Filename, "/"),
		ExpectedSHA256: artifact.SHA256,
		TargetVersion:  manifest.Version,
	}, binaryPath)
}

// RollbackBinary atomically restores <binaryPath>.prev over <binaryPath>.
func RollbackBinary(binaryPath string) (int64, error) {
	if strings.TrimSpace(binaryPath) == "" {
		return 0, errors.New("binary path is required")
	}
	prevPath := binaryPath + ".prev"
	prevData, err := os.ReadFile(prevPath)
	if err != nil {
		return 0, fmt.Errorf("previous binary %s not found: %w", prevPath, err)
	}
	if len(prevData) == 0 {
		return 0, fmt.Errorf("previous binary %s is empty", prevPath)
	}

	dir := filepath.Dir(binaryPath)
	tmp, err := os.CreateTemp(dir, ".dockhub-agent-rollback-*.tmp")
	if err != nil {
		return 0, fmt.Errorf("create temp rollback binary: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		_ = tmp.Close()
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	written, err := tmp.Write(prevData)
	if err != nil {
		return 0, fmt.Errorf("write rollback binary: %w", err)
	}
	if err := tmp.Chmod(0o755); err != nil {
		return 0, fmt.Errorf("chmod rollback binary: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		return 0, fmt.Errorf("sync rollback binary: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return 0, fmt.Errorf("close rollback binary: %w", err)
	}

	if err := os.Rename(tmpPath, binaryPath); err != nil {
		return 0, fmt.Errorf("atomic swap rollback binary: %w", err)
	}
	cleanup = false

	return int64(written), nil
}

// UninstallOptions configures `dockhub-agent uninstall`.
type UninstallOptions struct {
	UnitPath        string
	ConfigDir       string
	BinaryPath      string
	ComposeTempGlob string
	PurgeContainers bool
	PurgeVolumes    bool
	SkipSystemd     bool
	RunCmd          func(ctx context.Context, name string, args ...string) (string, error)
}

// UninstallReport summarizes actions executed by UninstallAgent.
type UninstallReport struct {
	RemovedPaths      []string
	RemovedContainers int
	RemovedNetworks   int
	RemovedVolumes    int
	Warnings          []string
}

// UninstallAgent removes systemd unit, /etc/dockhub, and binary, optionally purging Dockhub-labeled Docker objects.
func UninstallAgent(ctx context.Context, opts UninstallOptions) UninstallReport {
	if opts.UnitPath == "" {
		opts.UnitPath = DefaultUnitPath
	}
	if opts.ConfigDir == "" {
		opts.ConfigDir = DefaultConfigDir
	}
	if opts.BinaryPath == "" {
		opts.BinaryPath = DefaultBinaryPath
	}
	if opts.ComposeTempGlob == "" {
		opts.ComposeTempGlob = "/tmp/dockhub-compose-*"
	}
	execFn := opts.RunCmd
	if execFn == nil {
		execFn = runCmdOutput
	}

	var rep UninstallReport

	if !opts.SkipSystemd {
		if _, err := execFn(ctx, "systemctl", "disable", "--now", ServiceName); err != nil {
			rep.Warnings = append(rep.Warnings, fmt.Sprintf("systemctl disable %s: %v", ServiceName, err))
		}
	}

	if err := os.Remove(opts.UnitPath); err == nil {
		rep.RemovedPaths = append(rep.RemovedPaths, opts.UnitPath)
	} else if !errors.Is(err, os.ErrNotExist) {
		rep.Warnings = append(rep.Warnings, fmt.Sprintf("remove %s: %v", opts.UnitPath, err))
	}

	if !opts.SkipSystemd {
		_, _ = execFn(ctx, "systemctl", "daemon-reload")
	}

	if opts.PurgeContainers {
		if out, err := execFn(ctx, "docker", "ps", "-aq", "--filter", "label=dockhub.managed=true"); err == nil {
			ids := strings.Fields(out)
			if len(ids) > 0 {
				args := append([]string{"rm", "-f"}, ids...)
				if _, rmErr := execFn(ctx, "docker", args...); rmErr != nil {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("docker rm: %v", rmErr))
				} else {
					rep.RemovedContainers = len(ids)
				}
			}
		} else {
			rep.Warnings = append(rep.Warnings, fmt.Sprintf("list dockhub containers: %v", err))
		}

		if out, err := execFn(ctx, "docker", "network", "ls", "-q", "--filter", "label=dockhub.managed=true"); err == nil {
			ids := strings.Fields(out)
			if len(ids) > 0 {
				args := append([]string{"network", "rm"}, ids...)
				if _, rmErr := execFn(ctx, "docker", args...); rmErr != nil {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("docker network rm: %v", rmErr))
				} else {
					rep.RemovedNetworks = len(ids)
				}
			}
		}

		if matches, err := filepath.Glob(opts.ComposeTempGlob); err == nil {
			for _, m := range matches {
				if os.RemoveAll(m) == nil {
					rep.RemovedPaths = append(rep.RemovedPaths, m)
				}
			}
		}
	}

	if opts.PurgeVolumes {
		if out, err := execFn(ctx, "docker", "volume", "ls", "-q", "--filter", "label=dockhub.managed=true"); err == nil {
			ids := strings.Fields(out)
			if len(ids) > 0 {
				args := append([]string{"volume", "rm"}, ids...)
				if _, rmErr := execFn(ctx, "docker", args...); rmErr != nil {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("docker volume rm: %v", rmErr))
				} else {
					rep.RemovedVolumes = len(ids)
				}
			}
		} else {
			rep.Warnings = append(rep.Warnings, fmt.Sprintf("list dockhub volumes: %v", err))
		}
	}

	if _, err := os.Stat(opts.ConfigDir); err == nil {
		if rmErr := os.RemoveAll(opts.ConfigDir); rmErr != nil {
			rep.Warnings = append(rep.Warnings, fmt.Sprintf("remove %s: %v", opts.ConfigDir, rmErr))
		} else {
			rep.RemovedPaths = append(rep.RemovedPaths, opts.ConfigDir)
		}
	}

	prevBin := opts.BinaryPath + ".prev"
	if err := os.Remove(prevBin); err == nil {
		rep.RemovedPaths = append(rep.RemovedPaths, prevBin)
	}

	if err := os.Remove(opts.BinaryPath); err == nil {
		rep.RemovedPaths = append(rep.RemovedPaths, opts.BinaryPath)
	} else if !errors.Is(err, os.ErrNotExist) {
		rep.Warnings = append(rep.Warnings, fmt.Sprintf("remove %s: %v", opts.BinaryPath, err))
	}

	return rep
}

// QuerySystemdStatus returns active state, PID, and active-enter timestamp for dockhub-agent.service.
func QuerySystemdStatus(ctx context.Context) (activeState string, mainPID string, since string) {
	out, err := runCmdOutput(ctx, "systemctl", "show", ServiceName,
		"--property=ActiveState,SubState,MainPID,ActiveEnterTimestamp", "--no-pager")
	if err != nil {
		return "unknown", "0", ""
	}
	var active, sub string
	for _, line := range strings.Split(out, "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		switch k {
		case "ActiveState":
			active = v
		case "SubState":
			sub = v
		case "MainPID":
			mainPID = v
		case "ActiveEnterTimestamp":
			since = v
		}
	}
	if active == "" {
		return "not-installed", "0", ""
	}
	if sub != "" {
		return fmt.Sprintf("%s (%s)", active, sub), mainPID, since
	}
	return active, mainPID, since
}

// QueryDockerSummary returns Docker version and count of Dockhub-managed running containers.
func QueryDockerSummary(ctx context.Context) (dockerVer string, managedCount int) {
	if ver, err := runCmdOutput(ctx, "docker", "info", "--format", "{{.ServerVersion}}"); err == nil {
		dockerVer = strings.TrimSpace(ver)
	}
	if ids, err := runCmdOutput(ctx, "docker", "ps", "-q", "--filter", "label=dockhub.managed=true"); err == nil {
		managedCount = len(strings.Fields(ids))
	}
	return dockerVer, managedCount
}

func probeHubMTLS(ctx context.Context, hubAddr, certPath, keyPath, caPath string) error {
	caPEM, err := os.ReadFile(caPath)
	if err != nil {
		return fmt.Errorf("read CA: %w", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(caPEM) {
		return errors.New("invalid CA PEM")
	}
	clientCert, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err != nil {
		return fmt.Errorf("load client cert/key: %w", err)
	}

	host, _, splitErr := net.SplitHostPort(hubAddr)
	if splitErr != nil {
		host = hubAddr
	}

	dialer := &net.Dialer{Timeout: 5 * time.Second}
	tlsDialer := &tls.Dialer{
		NetDialer: dialer,
		Config: &tls.Config{
			MinVersion:   tls.VersionTLS13,
			RootCAs:      pool,
			Certificates: []tls.Certificate{clientCert},
			ServerName:   host,
		},
	}
	conn, err := tlsDialer.DialContext(ctx, "tcp", hubAddr)
	if err != nil {
		return err
	}
	_ = conn.Close()
	return nil
}

func detectMeshAndPrivateIPs() []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var found []string
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		if strings.HasPrefix(iface.Name, "docker") || strings.HasPrefix(iface.Name, "br-") || strings.HasPrefix(iface.Name, "veth") {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			v4 := ipNet.IP.To4()
			if v4 == nil {
				continue
			}
			if isCGNAT(v4) || v4.IsPrivate() {
				found = append(found, fmt.Sprintf("%s=%s", iface.Name, v4.String()))
			}
		}
	}
	return found
}

func isCGNAT(ip net.IP) bool {
	return len(ip) == 4 && ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127
}

func runCmdOutput(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return stdout.String(), fmt.Errorf("%w: %s", err, msg)
		}
		return stdout.String(), err
	}
	return stdout.String(), nil
}
