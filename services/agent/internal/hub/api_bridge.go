package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// LaravelBridge connects dockhub-hub to the Laravel 13 Control Plane internal API endpoints.
type LaravelBridge struct {
	BaseURL        string
	InternalSecret string
	Client         *http.Client
}

// NewLaravelBridge constructs an HTTP bridge client for dockhub-hub -> apps/api callbacks.
func NewLaravelBridge(baseURL, secret string) *LaravelBridge {
	return &LaravelBridge{
		BaseURL:        strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		InternalSecret: secret,
		Client:         &http.Client{Timeout: 5 * time.Second},
	}
}

// VerifyAgentToken calls POST /api/v1/internal/hub/verify-agent on Laravel.
func (b *LaravelBridge) VerifyAgentToken(ctx context.Context, nodeID, token string) bool {
	if b == nil || b.BaseURL == "" {
		return false
	}
	body, _ := json.Marshal(map[string]string{
		"node_id":     nodeID,
		"agent_token": token,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.BaseURL+"/api/v1/internal/hub/verify-agent", bytes.NewReader(body))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Dockhub-Hub-Secret", b.InternalSecret)

	resp, err := b.Client.Do(req)
	if err != nil {
		return false
	}
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode == http.StatusOK
}

// ConsumeStreamTicket calls POST /api/v1/internal/hub/streams/consume atomically on Laravel/Redis.
func (b *LaravelBridge) ConsumeStreamTicket(ctx context.Context, ticket string) (*StreamSession, error) {
	if b == nil || b.BaseURL == "" {
		return nil, errors.New("laravel bridge not configured")
	}
	body, _ := json.Marshal(map[string]string{"ticket": ticket})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.BaseURL+"/api/v1/internal/hub/streams/consume", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Dockhub-Hub-Secret", b.InternalSecret)

	resp, err := b.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ticket rejected with status %d", resp.StatusCode)
	}

	var parsed struct {
		Valid   bool          `json:"valid"`
		Session StreamSession `json:"session"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	if !parsed.Valid {
		return nil, errors.New("ticket invalid")
	}
	return &parsed.Session, nil
}

// ForwardMetrics posts a worker's live host metrics to POST /api/v1/internal/hub/nodes/{node}/metrics.
func (b *LaravelBridge) ForwardMetrics(
	ctx context.Context,
	reqBatch *agentv1.MetricsBatch,
	agentVersion, dockerVersion string,
	uptimeSeconds uint64,
	supportsDiskQuota bool,
) error {
	if b == nil || b.BaseURL == "" || reqBatch.GetHost() == nil {
		return nil
	}
	h := reqBatch.GetHost()
	payload := map[string]any{
		"cpu_pct":             h.GetCpuPct(),
		"mem_used_bytes":      h.GetMemUsedBytes(),
		"mem_total_bytes":     max(h.GetMemTotalBytes(), 1),
		"disk_used_bytes":     h.GetDiskUsedBytes(),
		"disk_total_bytes":    max(h.GetDiskTotalBytes(), 1),
		"net_rx_bps":          h.GetNetRxBps(),
		"net_tx_bps":          h.GetNetTxBps(),
		"load_1m":             h.GetLoad_1M(),
		"agent_version":       agentVersion,
		"docker_version":      dockerVersion,
		"uptime_seconds":      uptimeSeconds,
		"supports_disk_quota": supportsDiskQuota,
	}
	return b.postJSON(ctx, "/api/v1/internal/hub/nodes/"+reqBatch.GetNodeId()+"/metrics", payload)
}

// ForwardDeploymentLog appends a live deployment progress line to POST /api/v1/internal/hub/deployments/{id}/log.
func (b *LaravelBridge) ForwardDeploymentLog(ctx context.Context, deploymentID, line string) error {
	if b == nil || b.BaseURL == "" || strings.TrimSpace(deploymentID) == "" || strings.TrimSpace(line) == "" {
		return nil
	}
	return b.postJSON(ctx, "/api/v1/internal/hub/deployments/"+deploymentID+"/log", map[string]string{
		"line": line,
	})
}

// ForwardRegistryLog appends a live Zot registry deploy progress line to POST /api/v1/internal/hub/registries/{id}/log.
func (b *LaravelBridge) ForwardRegistryLog(ctx context.Context, registryID, line string) error {
	if b == nil || b.BaseURL == "" || strings.TrimSpace(registryID) == "" || strings.TrimSpace(line) == "" {
		return nil
	}
	return b.postJSON(ctx, "/api/v1/internal/hub/registries/"+registryID+"/log", map[string]string{
		"line": line,
	})
}

// ForwardInventory posts a worker's live Docker inventory JSON to Laravel.
func (b *LaravelBridge) ForwardInventory(ctx context.Context, nodeID string, rawJSON []byte) error {
	if b == nil || b.BaseURL == "" || len(rawJSON) == 0 {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.BaseURL+"/api/v1/internal/hub/nodes/"+nodeID+"/inventory", bytes.NewReader(rawJSON))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Dockhub-Hub-Secret", b.InternalSecret)

	resp, err := b.Client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("inventory ingest failed: status %d", resp.StatusCode)
	}
	return nil
}

func (b *LaravelBridge) postJSON(ctx context.Context, path string, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Dockhub-Hub-Secret", b.InternalSecret)

	resp, err := b.Client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("laravel callback %s returned %d", path, resp.StatusCode)
	}
	return nil
}
