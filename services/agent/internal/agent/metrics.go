package agent

import (
	"bufio"
	"context"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"

	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// CollectHostMetrics reads live Linux telemetry from /proc and statfs.
func CollectHostMetrics(ctx context.Context) *agentv1.HostMetrics {
	memTotal, memUsed := readMemInfo()
	diskTotal, diskUsed := readDiskUsage("/")
	load1m := readLoadAvg()
	rx, tx := readNetBytes()
	cpuPct := readCPUPercent(ctx)

	return &agentv1.HostMetrics{
		CpuPct:         float32(cpuPct),
		MemUsedBytes:   memUsed,
		MemTotalBytes:  max(memTotal, 1),
		DiskUsedBytes:  diskUsed,
		DiskTotalBytes: max(diskTotal, 1),
		NetRxBps:       rx,
		NetTxBps:       tx,
		Load_1M:        float32(load1m),
	}
}

// DetectDockerVersion queries the local Docker daemon version cleanly via exec.CommandContext.
func DetectDockerVersion(ctx context.Context) string {
	c, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out, err := exec.CommandContext(c, "docker", "version", "--format", "{{.Server.Version}}").Output()
	if err != nil {
		return "unknown"
	}
	v := strings.TrimSpace(string(out))
	if v == "" {
		return "unknown"
	}
	return v
}

// DetectDiskQuotaSupport checks /proc/mounts for XFS with pquota/prjquota enabled on /var/lib/docker or /.
func DetectDiskQuotaSupport() bool {
	data, err := os.ReadFile("/proc/mounts")
	if err != nil {
		return false
	}
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		mountPoint, fsType, opts := fields[1], fields[2], fields[3]
		if fsType == "xfs" && (mountPoint == "/" || strings.HasPrefix(mountPoint, "/var/lib/docker")) {
			if strings.Contains(opts, "pquota") || strings.Contains(opts, "prjquota") {
				return true
			}
		}
	}
	return false
}

func readCPUPercent(ctx context.Context) float64 {
	idle1, total1, ok := sampleProcStat()
	if !ok {
		return 0
	}
	timer := time.NewTimer(150 * time.Millisecond)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return 0
	case <-timer.C:
	}
	idle2, total2, ok := sampleProcStat()
	if !ok || total2 <= total1 {
		return 0
	}
	deltaTotal := float64(total2 - total1)
	deltaIdle := float64(idle2 - idle1)
	pct := (1.0 - (deltaIdle / deltaTotal)) * 100.0
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return pct
}

func sampleProcStat() (idle, total uint64, ok bool) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return 0, 0, false
	}
	defer func() { _ = f.Close() }()
	scanner := bufio.NewScanner(f)
	if !scanner.Scan() {
		return 0, 0, false
	}
	fields := strings.Fields(scanner.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0, false
	}
	for i := 1; i < len(fields); i++ {
		val, parseErr := strconv.ParseUint(fields[i], 10, 64)
		if parseErr != nil {
			continue
		}
		total += val
		if i == 4 || i == 5 { // idle + iowait
			idle += val
		}
	}
	return idle, total, total > 0
}

func readMemInfo() (totalBytes, usedBytes uint64) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	defer func() { _ = f.Close() }()
	var totalKB, availKB uint64
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			totalKB, _ = strconv.ParseUint(fields[1], 10, 64)
		case "MemAvailable:":
			availKB, _ = strconv.ParseUint(fields[1], 10, 64)
		}
	}
	totalBytes = totalKB * 1024
	if totalKB >= availKB {
		usedBytes = (totalKB - availKB) * 1024
	}
	return totalBytes, usedBytes
}

func readDiskUsage(mountPath string) (totalBytes, usedBytes uint64) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(mountPath, &st); err != nil {
		return 0, 0
	}
	bsize := uint64(max(st.Bsize, 0))
	totalBytes = st.Blocks * bsize
	freeBytes := st.Bavail * bsize
	if totalBytes >= freeBytes {
		usedBytes = totalBytes - freeBytes
	}
	return totalBytes, usedBytes
}

func readLoadAvg() float64 {
	data, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(fields[0], 64)
	return v
}

func readNetBytes() (rx, tx uint64) {
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return 0, 0
	}
	defer func() { _ = f.Close() }()
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.Contains(line, ":") {
			continue
		}
		parts := strings.SplitN(line, ":", 2)
		iface := strings.TrimSpace(parts[0])
		if iface == "lo" {
			continue
		}
		nums := strings.Fields(parts[1])
		if len(nums) >= 9 {
			r, _ := strconv.ParseUint(nums[0], 10, 64)
			t, _ := strconv.ParseUint(nums[8], 10, 64)
			rx += r
			tx += t
		}
	}
	return rx, tx
}
