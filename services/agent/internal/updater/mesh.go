package updater

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/pki"
)

const (
	// HubDistrolessGID matches the nonroot group (65532) inside the dockhub-hub distroless container.
	HubDistrolessGID = 65532
	// DefaultHubCertValidity matches install-manager.sh (825 days).
	DefaultHubCertValidity = 825 * 24 * time.Hour
)

// EnableMeshOptions configures `dockhub server enable-mesh`.
type EnableMeshOptions struct {
	MeshIP           string
	MeshProvider     string
	Port             int
	BaseDir          string
	ComposeFile      string
	EnvFile          string
	LocalIPs         []net.IP
	RecreateServices func(ctx context.Context) error
	SyncAPI          func(ctx context.Context, meshIP, meshProvider string, port int) (string, error)
}

// EnableMeshReport summarizes the result of upgrading a standalone Control Plane to multi-node mesh.
type EnableMeshReport struct {
	MeshIP         string
	HubAddr        string
	MeshProvider   string
	PreviousMeshIP string
	CertSerial     string
	ComposeWarning string
	APIOutput      string
}

// IsPrivateMeshIP reports whether ip is a private/mesh address permitted for dockhub-hub :9443
// (RFC1918, Tailscale/Headscale CGNAT 100.64.0.0/10, or IPv6 ULA fc00::/7).
// Public, loopback, unspecified, link-local, and multicast addresses are rejected.
func IsPrivateMeshIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsUnspecified() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		if v4.IsPrivate() {
			return true
		}
		// Tailscale / Headscale CGNAT 100.64.0.0/10
		return v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127
	}
	// IPv6 Unique Local Address (fc00::/7)
	return ip.IsPrivate()
}

// DetectLocalMeshIPs returns private/mesh IP addresses currently assigned to up, non-loopback,
// non-Docker host interfaces.
func DetectLocalMeshIPs() ([]net.IP, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, fmt.Errorf("enumerate network interfaces: %w", err)
	}
	var out []net.IP
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		if isDockerVirtualIface(iface.Name) {
			continue
		}
		addrs, addrErr := iface.Addrs()
		if addrErr != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok || ipNet.IP == nil {
				continue
			}
			if IsPrivateMeshIP(ipNet.IP) {
				if v4 := ipNet.IP.To4(); v4 != nil {
					out = append(out, v4)
				} else {
					out = append(out, ipNet.IP)
				}
			}
		}
	}
	return out, nil
}

func isDockerVirtualIface(name string) bool {
	return strings.HasPrefix(name, "docker") ||
		strings.HasPrefix(name, "br-") ||
		strings.HasPrefix(name, "veth")
}

// ValidateLocalMeshIP validates that rawIP is a non-public, non-loopback private/mesh IP
// actually assigned to a local non-Docker network interface on this host.
func ValidateLocalMeshIP(rawIP string, localIPs []net.IP) (net.IP, error) {
	clean := strings.Trim(strings.TrimSpace(rawIP), "[]")
	if clean == "" {
		return nil, errors.New("--mesh-ip is required (for example 100.64.0.1 or 10.99.0.1)")
	}
	ip := net.ParseIP(clean)
	if ip == nil {
		return nil, fmt.Errorf("invalid IP address %q", rawIP)
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsUnspecified() {
		return nil, fmt.Errorf("unspecified address %s is forbidden; Hub gRPC must never bind to all interfaces", ip.String())
	}
	if ip.IsLoopback() {
		return nil, fmt.Errorf("loopback address %s cannot be used for multi-node mesh; pass a Tailscale, Headscale, WireGuard, or private LAN IP", ip.String())
	}
	if !IsPrivateMeshIP(ip) {
		return nil, fmt.Errorf("public or link-local IP %s is blocked; Hub gRPC (:9443) must bind only to a private mesh or LAN IP (100.64.0.0/10, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, or fc00::/7)", ip.String())
	}

	for _, candidate := range localIPs {
		if candidate != nil && candidate.Equal(ip) {
			return ip, nil
		}
	}

	if len(localIPs) == 0 {
		return nil, fmt.Errorf("IP %s is not assigned to any non-Docker local interface (no private/mesh interfaces detected; connect Tailscale/Headscale/WireGuard first)", ip.String())
	}
	avail := make([]string, 0, len(localIPs))
	for _, a := range localIPs {
		if a != nil {
			avail = append(avail, a.String())
		}
	}
	return nil, fmt.Errorf("IP %s is not assigned to any non-Docker local interface on this host (detected: %s)", ip.String(), strings.Join(avail, ", "))
}

// InferMeshProvider returns "tailscale" for CGNAT 100.64.0.0/10 addresses and "custom" otherwise.
func InferMeshProvider(ip net.IP) string {
	if v4 := ip.To4(); v4 != nil && v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return "tailscale"
	}
	return "custom"
}

// FormatHubAddr formats ip and port into host:port (with IPv6 brackets when needed).
func FormatHubAddr(ip net.IP, port int) string {
	return net.JoinHostPort(ip.String(), strconv.Itoa(port))
}

// ReissueHubCert re-issues hub.crt and hub.key using the existing Internal CA in certsDir
// so the CA (and every enrolled agent's trust store & client cert) remains completely unchanged,
// while adding meshIP alongside 127.0.0.1 in the server certificate SANs.
func ReissueHubCert(certsDir string, meshIP net.IP) (*pki.Bundle, error) {
	if meshIP == nil {
		return nil, errors.New("meshIP is required")
	}
	caCertPath := filepath.Join(certsDir, "ca.crt")
	caKeyPath := filepath.Join(certsDir, "ca.key")

	caCertPEM, err := os.ReadFile(caCertPath)
	if err != nil {
		return nil, fmt.Errorf("read existing Internal CA cert %s: %w", caCertPath, err)
	}
	caKeyPEM, err := os.ReadFile(caKeyPath)
	if err != nil {
		return nil, fmt.Errorf("read existing Internal CA key %s: %w", caKeyPath, err)
	}

	sanIPs := []net.IP{net.ParseIP("127.0.0.1")}
	if !meshIP.Equal(net.ParseIP("127.0.0.1")) {
		sanIPs = append(sanIPs, meshIP)
	}

	bundle, err := pki.IssueServerCert(
		caCertPEM,
		caKeyPEM,
		[]string{"hub", "localhost"},
		sanIPs,
		DefaultHubCertValidity,
	)
	if err != nil {
		return nil, fmt.Errorf("sign hub server cert: %w", err)
	}

	hubCertPath := filepath.Join(certsDir, "hub.crt")
	hubKeyPath := filepath.Join(certsDir, "hub.key")
	if err := writeAtomic(hubCertPath, bundle.CertPEM, 0o644); err != nil {
		return nil, fmt.Errorf("write %s: %w", hubCertPath, err)
	}
	if err := writeAtomic(hubKeyPath, bundle.KeyPEM, 0o640); err != nil {
		return nil, fmt.Errorf("write %s: %w", hubKeyPath, err)
	}

	if os.Geteuid() == 0 {
		_ = os.Chown(hubCertPath, 0, HubDistrolessGID)
		_ = os.Chown(hubKeyPath, 0, HubDistrolessGID)
	}

	return bundle, nil
}

// EnableMesh upgrades a standalone Control Plane to multi-node private mesh without reinstall.
func EnableMesh(ctx context.Context, opts EnableMeshOptions) (*EnableMeshReport, error) {
	if opts.Port <= 0 || opts.Port > 65535 {
		opts.Port = 9443
	}
	if strings.TrimSpace(opts.BaseDir) == "" {
		opts.BaseDir = "/opt/dockhub"
	}
	if strings.TrimSpace(opts.ComposeFile) == "" {
		opts.ComposeFile = filepath.Join(opts.BaseDir, "docker-compose.prod.yml")
	}
	if strings.TrimSpace(opts.EnvFile) == "" {
		opts.EnvFile = filepath.Join(opts.BaseDir, ".env")
	}

	localIPs := opts.LocalIPs
	if localIPs == nil {
		var err error
		localIPs, err = DetectLocalMeshIPs()
		if err != nil {
			return nil, err
		}
	}

	meshIP, err := ValidateLocalMeshIP(opts.MeshIP, localIPs)
	if err != nil {
		return nil, err
	}

	provider := strings.ToLower(strings.TrimSpace(opts.MeshProvider))
	if provider == "" {
		provider = InferMeshProvider(meshIP)
	}
	switch provider {
	case "tailscale", "headscale", "custom":
	default:
		return nil, fmt.Errorf("unsupported --mesh-provider %q (use tailscale, headscale, or custom)", opts.MeshProvider)
	}

	certsDir := filepath.Join(opts.BaseDir, "certs")
	bundle, err := ReissueHubCert(certsDir, meshIP)
	if err != nil {
		return nil, err
	}

	prevMeshIP, err := SetEnvKey(opts.EnvFile, "CONTROL_PLANE_MESH_IP", meshIP.String())
	if err != nil {
		return nil, fmt.Errorf("update %s: %w", opts.EnvFile, err)
	}

	composeWarning := ""
	if rawCompose, readErr := os.ReadFile(opts.ComposeFile); readErr == nil {
		if !strings.Contains(string(rawCompose), "127.0.0.1:9443:9443") {
			composeWarning = fmt.Sprintf("%s does not publish 127.0.0.1:9443:9443 alongside ${CONTROL_PLANE_MESH_IP}:9443:9443; update docker-compose.prod.yml so the local standalone agent stays connected on loopback", opts.ComposeFile)
		}
	}

	if opts.RecreateServices != nil {
		if err := opts.RecreateServices(ctx); err != nil {
			return nil, fmt.Errorf("recreate hub/api containers: %w", err)
		}
	}

	apiOutput := ""
	if opts.SyncAPI != nil {
		apiOutput, err = opts.SyncAPI(ctx, meshIP.String(), provider, opts.Port)
		if err != nil {
			return nil, fmt.Errorf("sync control plane mesh settings: %w", err)
		}
	}

	return &EnableMeshReport{
		MeshIP:         meshIP.String(),
		HubAddr:        FormatHubAddr(meshIP, opts.Port),
		MeshProvider:   provider,
		PreviousMeshIP: prevMeshIP,
		CertSerial:     bundle.Serial,
		ComposeWarning: composeWarning,
		APIOutput:      strings.TrimSpace(apiOutput),
	}, nil
}
