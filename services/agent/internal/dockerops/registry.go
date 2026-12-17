package dockerops

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
)

// DeployRegistrySpec configures a driver-based Private OCI Registry deployment.
type DeployRegistrySpec struct {
	Driver       string
	RegistryID   string
	RegistryName string
	BindIP       string
	Port         int
	Username     string
	HtpasswdHash string
	Architecture string
	ConfigDir    string
	// Optional TLS material issued by the Dockhub internal CA. When both cert and key are set
	// the registry is served over HTTPS and its URL uses the https:// scheme.
	TLSCertPEM string
	TLSKeyPEM  string
	CACertPEM  string
}

// DeployRegistryResult reports the deployed container, volume, and private endpoint.
type DeployRegistryResult struct {
	Driver        string
	ContainerID   string
	ContainerName string
	VolumeName    string
	ImageRef      string
	BoundPort     int
	RegistryURL   string
}

// ManagedRegistrySummary represents a Dockhub-managed private registry container on the local host.
type ManagedRegistrySummary struct {
	ContainerID   string
	ContainerName string
	Driver        string
	Image         string
	Ports         string
	Status        string
}

// SupportedRegistryDrivers returns all supported self-hosted registry engine drivers.
func SupportedRegistryDrivers() []string {
	return []string{"zot"}
}

// DeployManagedRegistry dispatches a private registry deployment to the configured driver.
func DeployManagedRegistry(ctx context.Context, spec DeployRegistrySpec, onLog func(string)) (*DeployRegistryResult, error) {
	driver := strings.ToLower(strings.TrimSpace(spec.Driver))
	if driver == "" {
		return nil, fmt.Errorf("registry driver is required (supported: %s)", strings.Join(SupportedRegistryDrivers(), ", "))
	}

	switch driver {
	case "zot":
		res, err := DeployZotRegistry(ctx, DeployZotSpec{
			RegistryID:   spec.RegistryID,
			RegistryName: spec.RegistryName,
			BindIP:       spec.BindIP,
			Port:         spec.Port,
			Username:     spec.Username,
			HtpasswdHash: spec.HtpasswdHash,
			Architecture: spec.Architecture,
			ConfigDir:    spec.ConfigDir,
			TLSCertPEM:   spec.TLSCertPEM,
			TLSKeyPEM:    spec.TLSKeyPEM,
			CACertPEM:    spec.CACertPEM,
		}, onLog)
		if err != nil {
			return nil, err
		}
		return &DeployRegistryResult{
			Driver:        "zot",
			ContainerID:   res.ContainerID,
			ContainerName: res.ContainerName,
			VolumeName:    res.VolumeName,
			ImageRef:      res.ImageRef,
			BoundPort:     res.BoundPort,
			RegistryURL:   res.RegistryURL,
		}, nil
	default:
		return nil, fmt.Errorf("unsupported registry driver %q (supported: %s)", driver, strings.Join(SupportedRegistryDrivers(), ", "))
	}
}

// ListManagedRegistries inspects Docker for containers labeled dockhub.managed_type=registry.
func ListManagedRegistries(ctx context.Context) ([]ManagedRegistrySummary, error) {
	out, err := exec.CommandContext(ctx, "docker", "ps", "-a",
		"--filter", "label=dockhub.managed_type=registry",
		"--format", "{{json .}}").CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("docker ps registries: %w: %s", err, strings.TrimSpace(string(out)))
	}

	var rows []ManagedRegistrySummary
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var item struct {
			ID     string `json:"ID"`
			Names  string `json:"Names"`
			Image  string `json:"Image"`
			Ports  string `json:"Ports"`
			Status string `json:"Status"`
			Labels string `json:"Labels"`
		}
		if json.Unmarshal([]byte(line), &item) != nil {
			continue
		}
		driver := "zot"
		for _, pair := range strings.Split(item.Labels, ",") {
			if k, v, ok := strings.Cut(pair, "="); ok && strings.TrimSpace(k) == "dockhub.registry_driver" && strings.TrimSpace(v) != "" {
				driver = strings.TrimSpace(v)
			}
		}
		rows = append(rows, ManagedRegistrySummary{
			ContainerID:   item.ID,
			ContainerName: item.Names,
			Driver:        driver,
			Image:         item.Image,
			Ports:         item.Ports,
			Status:        item.Status,
		})
	}
	return rows, nil
}

// RemoveManagedRegistry stops and removes a managed registry container, optionally purging its data volume.
func RemoveManagedRegistry(ctx context.Context, containerName string, purgeVolume bool) error {
	name := strings.TrimSpace(containerName)
	if name == "" {
		return errors.New("container name is required")
	}
	if out, err := exec.CommandContext(ctx, "docker", "rm", "-f", name).CombinedOutput(); err != nil {
		return fmt.Errorf("remove registry container %s: %w: %s", name, err, strings.TrimSpace(string(out)))
	}
	if purgeVolume {
		volName := name + "-data"
		if out, err := exec.CommandContext(ctx, "docker", "volume", "rm", volName).CombinedOutput(); err != nil {
			return fmt.Errorf("container removed, but failed to remove volume %s: %w: %s", volName, err, strings.TrimSpace(string(out)))
		}
	}
	return nil
}
