package dockerops

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"strconv"
	"strings"
)

// InventoryPayload is the JSON snapshot forwarded from dockhub-agent -> dockhub-hub -> Laravel ingestInventory.
type InventoryPayload struct {
	Containers []ContainerSnapshot `json:"containers"`
	Volumes    []VolumeSnapshot    `json:"volumes"`
	Networks   []NetworkSnapshot   `json:"networks"`
	Images     []ImageSnapshot     `json:"images"`
}

// ContainerSnapshot represents a live container discovered on the worker host.
type ContainerSnapshot struct {
	DockerContainerID string            `json:"docker_container_id"`
	Name              string            `json:"name"`
	Image             string            `json:"image"`
	State             string            `json:"state"`
	HealthStatus      string            `json:"health_status,omitempty"`
	RestartPolicy     string            `json:"restart_policy"`
	CPUPct            float64           `json:"cpu_pct"`
	MemMB             int               `json:"mem_mb"`
	MemLimitMB        int               `json:"mem_limit_mb"`
	BoundPort         int               `json:"bound_port,omitempty"`
	Ports             []string          `json:"ports"`
	Mounts            []string          `json:"mounts"`
	Networks          []string          `json:"networks"`
	Labels            map[string]string `json:"labels"`
}

// VolumeSnapshot represents a live Docker volume discovered on the worker host.
type VolumeSnapshot struct {
	Name               string            `json:"name"`
	Driver             string            `json:"driver"`
	Mountpoint         string            `json:"mountpoint"`
	SizeBytes          uint64            `json:"size_bytes"`
	IsInUse            bool              `json:"is_in_use"`
	AttachedContainers []string          `json:"attached_containers"`
	Labels             map[string]string `json:"labels,omitempty"`
}

// NetworkSnapshot represents a live Docker network discovered on the worker host.
type NetworkSnapshot struct {
	DockerNetworkID    string            `json:"docker_network_id"`
	Name               string            `json:"name"`
	Driver             string            `json:"driver"`
	Subnet             string            `json:"subnet"`
	InternalOnly       bool              `json:"internal_only"`
	IsInUse            bool              `json:"is_in_use"`
	AttachedContainers []string          `json:"attached_containers"`
	Labels             map[string]string `json:"labels,omitempty"`
}

// ImageSnapshot represents a live Docker image discovered on the worker host.
type ImageSnapshot struct {
	DockerImageID    string   `json:"docker_image_id"`
	Repository       string   `json:"repository"`
	Tag              string   `json:"tag"`
	Digest           string   `json:"digest,omitempty"`
	SizeBytes        uint64   `json:"size_bytes"`
	Architecture     string   `json:"architecture"`
	IsInUse          bool     `json:"is_in_use"`
	IsDangling       bool     `json:"is_dangling"`
	ContainersCount  int      `json:"containers_count"`
	UsedByContainers []string `json:"used_by_containers"`
}

// CollectInventory queries the local Docker daemon via safe argument-slice CLI commands.
func (r *Runtime) CollectInventory(ctx context.Context, arch string) InventoryPayload {
	inv := InventoryPayload{
		Containers: []ContainerSnapshot{},
		Volumes:    []VolumeSnapshot{},
		Networks:   []NetworkSnapshot{},
		Images:     []ImageSnapshot{},
	}

	usedImages := map[string][]string{}
	usedVolumes := map[string][]string{}
	usedNetworks := map[string][]string{}

	type statSample struct {
		cpuPct     float64
		memMB      int
		memLimitMB int
	}
	statsByID := map[string]statSample{}
	if stOut, _, stErr := r.Executor.Run(ctx, r.DockerBinary, []string{"stats", "--no-stream", "--no-trunc", "--format", "{{json .}}"}); stErr == nil {
		stScan := bufio.NewScanner(bytes.NewReader(stOut))
		for stScan.Scan() {
			var srow struct {
				ID       string `json:"ID"`
				CPUPerc  string `json:"CPUPerc"`
				MemUsage string `json:"MemUsage"`
			}
			if json.Unmarshal(stScan.Bytes(), &srow) != nil || srow.ID == "" {
				continue
			}
			cpuVal, _ := strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(srow.CPUPerc), "%"), 64)
			usedMB, limMB := parseDockerMemUsageMB(srow.MemUsage)
			statsByID[srow.ID] = statSample{
				cpuPct:     cpuVal,
				memMB:      usedMB,
				memLimitMB: limMB,
			}
		}
	}

	if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"ps", "-a", "--no-trunc", "--format", "{{json .}}"}); err == nil {
		scanner := bufio.NewScanner(bytes.NewReader(out))
		for scanner.Scan() {
			var row struct {
				ID       string `json:"ID"`
				Names    string `json:"Names"`
				Image    string `json:"Image"`
				State    string `json:"State"`
				Status   string `json:"Status"`
				Ports    string `json:"Ports"`
				Mounts   string `json:"Mounts"`
				Networks string `json:"Networks"`
				Labels   string `json:"Labels"`
			}
			if json.Unmarshal(scanner.Bytes(), &row) != nil || row.ID == "" {
				continue
			}
			name := strings.TrimPrefix(strings.TrimSpace(row.Names), "/")
			labels := parseKVLabels(row.Labels)
			ports := splitCommaNonEmpty(row.Ports)
			mounts := splitCommaNonEmpty(row.Mounts)
			nets := splitCommaNonEmpty(row.Networks)

			for _, m := range mounts {
				usedVolumes[m] = append(usedVolumes[m], name)
			}
			for _, n := range nets {
				usedNetworks[n] = append(usedNetworks[n], name)
			}
			usedImages[row.Image] = append(usedImages[row.Image], name)

			sample := statsByID[row.ID]
			health := ""
			lowerStatus := strings.ToLower(row.Status)
			switch {
			case strings.Contains(lowerStatus, "(healthy)"):
				health = "healthy"
			case strings.Contains(lowerStatus, "(unhealthy)"):
				health = "unhealthy"
			case strings.Contains(lowerStatus, "(health: starting)"):
				health = "starting"
			}

			inv.Containers = append(inv.Containers, ContainerSnapshot{
				DockerContainerID: row.ID,
				Name:              name,
				Image:             row.Image,
				State:             strings.ToLower(row.State),
				HealthStatus:      health,
				RestartPolicy:     "unless-stopped",
				CPUPct:            sample.cpuPct,
				MemMB:             sample.memMB,
				MemLimitMB:        sample.memLimitMB,
				BoundPort:         ExtractFirstBoundPort(ports),
				Ports:             ports,
				Mounts:            mounts,
				Networks:          nets,
				Labels:            labels,
			})
		}
	}

	volumeSizes := r.collectVolumeSizes(ctx)

	if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"volume", "ls", "--format", "{{json .}}"}); err == nil {
		scanner := bufio.NewScanner(bytes.NewReader(out))
		for scanner.Scan() {
			var row struct {
				Name       string `json:"Name"`
				Driver     string `json:"Driver"`
				Mountpoint string `json:"Mountpoint"`
				Labels     string `json:"Labels"`
			}
			if json.Unmarshal(scanner.Bytes(), &row) != nil || row.Name == "" {
				continue
			}
			attached := usedVolumes[row.Name]
			if attached == nil {
				attached = []string{}
			}
			mp := row.Mountpoint
			if mp == "" {
				mp = "/var/lib/docker/volumes/" + row.Name + "/_data"
			}
			sizeBytes := volumeSizes[row.Name]
			inv.Volumes = append(inv.Volumes, VolumeSnapshot{
				Name:               row.Name,
				Driver:             row.Driver,
				Mountpoint:         mp,
				SizeBytes:          sizeBytes,
				IsInUse:            len(attached) > 0,
				AttachedContainers: attached,
				Labels:             parseKVLabels(row.Labels),
			})
		}
	}

	if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"network", "ls", "--no-trunc", "--format", "{{json .}}"}); err == nil {
		scanner := bufio.NewScanner(bytes.NewReader(out))
		for scanner.Scan() {
			var row struct {
				ID       string `json:"ID"`
				Name     string `json:"Name"`
				Driver   string `json:"Driver"`
				Internal string `json:"Internal"`
				Labels   string `json:"Labels"`
			}
			if json.Unmarshal(scanner.Bytes(), &row) != nil || row.ID == "" {
				continue
			}
			attached := usedNetworks[row.Name]
			if attached == nil {
				attached = []string{}
			}
			inv.Networks = append(inv.Networks, NetworkSnapshot{
				DockerNetworkID:    row.ID,
				Name:               row.Name,
				Driver:             row.Driver,
				InternalOnly:       strings.EqualFold(row.Internal, "true"),
				IsInUse:            len(attached) > 0,
				AttachedContainers: attached,
				Labels:             parseKVLabels(row.Labels),
			})
		}
	}

	if out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"image", "ls", "--digests", "--no-trunc", "--format", "{{json .}}"}); err == nil {
		seen := map[string]struct{}{}
		scanner := bufio.NewScanner(bytes.NewReader(out))
		for scanner.Scan() {
			var row struct {
				ID         string `json:"ID"`
				Repository string `json:"Repository"`
				Tag        string `json:"Tag"`
				Digest     string `json:"Digest"`
				Size       string `json:"Size"`
			}
			if json.Unmarshal(scanner.Bytes(), &row) != nil || row.ID == "" {
				continue
			}
			if _, dup := seen[row.ID]; dup {
				continue
			}
			seen[row.ID] = struct{}{}
			ref := row.Repository + ":" + row.Tag
			usedBy := usedImages[ref]
			if len(usedBy) == 0 {
				usedBy = usedImages[row.Repository]
			}
			if usedBy == nil {
				usedBy = []string{}
			}
			digest := strings.TrimSpace(row.Digest)
			if digest == "" || digest == "<none>" {
				digest = row.ID
			}
			inv.Images = append(inv.Images, ImageSnapshot{
				DockerImageID:    row.ID,
				Repository:       row.Repository,
				Tag:              row.Tag,
				Digest:           digest,
				SizeBytes:        parseDockerSize(row.Size),
				Architecture:     arch,
				IsInUse:          len(usedBy) > 0,
				IsDangling:       row.Repository == "<none>" || row.Tag == "<none>",
				ContainersCount:  len(usedBy),
				UsedByContainers: usedBy,
			})
		}
	}

	return inv
}

func parseKVLabels(raw string) map[string]string {
	out := map[string]string{}
	for _, pair := range strings.Split(raw, ",") {
		pair = strings.TrimSpace(pair)
		if pair == "" {
			continue
		}
		kv := strings.SplitN(pair, "=", 2)
		if len(kv) == 2 && kv[0] != "" {
			out[kv[0]] = kv[1]
		}
	}
	return out
}

func splitCommaNonEmpty(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		p := strings.TrimSpace(part)
		if p != "" {
			out = append(out, p)
		}
	}
	if out == nil {
		return []string{}
	}
	return out
}

func (r *Runtime) collectVolumeSizes(ctx context.Context) map[string]uint64 {
	sizes := map[string]uint64{}
	out, _, err := r.Executor.Run(ctx, r.DockerBinary, []string{"system", "df", "-v", "--format", "{{json .}}"})
	if err != nil || len(bytes.TrimSpace(out)) == 0 {
		return sizes
	}
	return parseSystemDfVolumeSizes(out)
}

func parseSystemDfVolumeSizes(raw []byte) map[string]uint64 {
	sizes := map[string]uint64{}
	var combined struct {
		Volumes []struct {
			Name string `json:"Name"`
			Size string `json:"Size"`
		} `json:"Volumes"`
	}
	if json.Unmarshal(bytes.TrimSpace(raw), &combined) == nil && len(combined.Volumes) > 0 {
		for _, v := range combined.Volumes {
			if name := strings.TrimSpace(v.Name); name != "" {
				sizes[name] = parseDockerSize(v.Size)
			}
		}
		return sizes
	}

	// Fallback for line-delimited JSON output where each volume is a line.
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	for scanner.Scan() {
		var line struct {
			Name string `json:"Name"`
			Size string `json:"Size"`
		}
		if json.Unmarshal(scanner.Bytes(), &line) == nil && strings.TrimSpace(line.Name) != "" && strings.TrimSpace(line.Size) != "" {
			sizes[strings.TrimSpace(line.Name)] = parseDockerSize(line.Size)
		}
	}
	return sizes
}

func parseDockerSize(raw string) uint64 {
	s := strings.TrimSpace(strings.ToUpper(raw))
	mult := float64(1)
	switch {
	case strings.HasSuffix(s, "TIB"):
		mult = 1024 * 1024 * 1024 * 1024
		s = strings.TrimSuffix(s, "TIB")
	case strings.HasSuffix(s, "TB"):
		mult = 1000 * 1000 * 1000 * 1000
		s = strings.TrimSuffix(s, "TB")
	case strings.HasSuffix(s, "GIB"):
		mult = 1024 * 1024 * 1024
		s = strings.TrimSuffix(s, "GIB")
	case strings.HasSuffix(s, "GB"):
		mult = 1000 * 1000 * 1000
		s = strings.TrimSuffix(s, "GB")
	case strings.HasSuffix(s, "MIB"):
		mult = 1024 * 1024
		s = strings.TrimSuffix(s, "MIB")
	case strings.HasSuffix(s, "MB"):
		mult = 1000 * 1000
		s = strings.TrimSuffix(s, "MB")
	case strings.HasSuffix(s, "KIB"):
		mult = 1024
		s = strings.TrimSuffix(s, "KIB")
	case strings.HasSuffix(s, "KB"):
		mult = 1000
		s = strings.TrimSuffix(s, "KB")
	case strings.HasSuffix(s, "B"):
		s = strings.TrimSuffix(s, "B")
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || v < 0 {
		return 0
	}
	return uint64(v * mult)
}

// ExtractFirstBoundPort extracts the first host-bound TCP port from Docker `Ports` strings
// (e.g. "10.0.0.10:32768->80/tcp" or "0.0.0.0:32769->80/tcp").
func ExtractFirstBoundPort(ports []string) int {
	for _, entry := range ports {
		arrowIdx := strings.Index(entry, "->")
		if arrowIdx <= 0 {
			continue
		}
		hostPart := strings.TrimSpace(entry[:arrowIdx])
		colonIdx := strings.LastIndex(hostPart, ":")
		if colonIdx < 0 || colonIdx+1 >= len(hostPart) {
			continue
		}
		portStr := hostPart[colonIdx+1:]
		if dashIdx := strings.Index(portStr, "-"); dashIdx > 0 {
			portStr = portStr[:dashIdx]
		}
		if p, err := strconv.Atoi(portStr); err == nil && p > 0 && p <= 65535 {
			return p
		}
	}
	return 0
}

func parseDockerMemUsageMB(raw string) (usedMB, limitMB int) {
	parts := strings.Split(raw, "/")
	if len(parts) == 0 {
		return 0, 0
	}
	usedMB = int(parseDockerMemBytes(parts[0]) / (1024 * 1024))
	if len(parts) > 1 {
		limitMB = int(parseDockerMemBytes(parts[1]) / (1024 * 1024))
	}
	return usedMB, limitMB
}

func parseDockerMemBytes(raw string) uint64 {
	s := strings.TrimSpace(strings.ToUpper(raw))
	mult := float64(1)
	switch {
	case strings.HasSuffix(s, "GIB"):
		mult = 1024 * 1024 * 1024
		s = strings.TrimSuffix(s, "GIB")
	case strings.HasSuffix(s, "MIB"):
		mult = 1024 * 1024
		s = strings.TrimSuffix(s, "MIB")
	case strings.HasSuffix(s, "KIB"):
		mult = 1024
		s = strings.TrimSuffix(s, "KIB")
	case strings.HasSuffix(s, "GB"):
		mult = 1000 * 1000 * 1000
		s = strings.TrimSuffix(s, "GB")
	case strings.HasSuffix(s, "MB"):
		mult = 1000 * 1000
		s = strings.TrimSuffix(s, "MB")
	case strings.HasSuffix(s, "KB"):
		mult = 1000
		s = strings.TrimSuffix(s, "KB")
	case strings.HasSuffix(s, "B"):
		s = strings.TrimSuffix(s, "B")
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || v < 0 {
		return 0
	}
	return uint64(v * mult)
}
