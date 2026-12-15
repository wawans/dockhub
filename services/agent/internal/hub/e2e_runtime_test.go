package hub_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/wawans/dockhub/services/agent/internal/agent"
	"github.com/wawans/dockhub/services/agent/internal/hub"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
	"google.golang.org/grpc"
)

func startPlainGRPCForTest(t *testing.T, srv *hub.Server) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen gRPC: %v", err)
	}
	gs := grpc.NewServer()
	agentv1.RegisterNodeServiceServer(gs, srv)
	agentv1.RegisterWorkloadServiceServer(gs, srv)
	agentv1.RegisterStreamServiceServer(gs, srv)
	agentv1.RegisterOpsServiceServer(gs, srv)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(func() { gs.Stop() })
	return lis.Addr().String()
}

func TestEndToEndCommandDispatchAndLiveWebSocketPTY(t *testing.T) {
	t.Parallel()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	const nodeID = "0194f0a0-0000-7000-8000-0000000000e2"
	const agentToken = "e2e-agent-token"
	const internalSecret = "e2e-internal-secret"

	srv := hub.New(hub.Config{
		GRPCListenAddr: "127.0.0.1:0",
		HTTPListenAddr: "127.0.0.1:0",
		InternalSecret: internalSecret,
		AllowedOrigins: []string{"https://panel.example.com"},
		TokenVerifier: func(_ context.Context, _, token string) bool {
			return token == agentToken
		},
		StreamTicketValidator: func(_ context.Context, ticket string) (*hub.StreamSession, error) {
			if ticket != "dhst_e2e_pty_ticket" {
				return nil, io.EOF
			}
			return &hub.StreamSession{
				UserID: "u-admin",
				NodeID: nodeID,
				Kind:   "host_terminal",
				Shell:  "/bin/sh",
			}, nil
		},
	}, logger)

	grpcAddr := startPlainGRPCForTest(t, srv)

	httpSrv := httptest.NewServer(srv.HTTPHandler())
	defer httpSrv.Close()

	agentCtx, cancelAgent := context.WithCancel(context.Background())
	defer cancelAgent()

	runner := agent.New(agent.Config{
		HubAddr:           grpcAddr,
		NodeID:            nodeID,
		AgentToken:        agentToken,
		AllowPlain:        true,
		HeartbeatInterval: 2 * time.Second,
		MetricsInterval:   2 * time.Second,
		InventoryInterval: 10 * time.Second,
	}, logger)

	agentDone := make(chan error, 1)
	go func() {
		agentDone <- runner.Run(agentCtx)
	}()

	// Wait until worker agent connects over ControlChannel
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if len(srv.ConnectedNodes()) == 1 {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if len(srv.ConnectedNodes()) != 1 {
		t.Fatalf("expected 1 connected node, got %v", srv.ConnectedNodes())
	}

	// 1. Test synchronous correlated command dispatch: Volume Browser mkdir + list inside t.TempDir()
	volDir := t.TempDir()
	mkdirBody, _ := json.Marshal(map[string]any{
		"command_id":      "cmd-mkdir-1",
		"type":            "volume_mutate_file",
		"timeout_seconds": 10,
		"payload": map[string]string{
			"mountpoint": volDir,
			"action":     "mkdir",
			"path":       "/invoices",
		},
	})
	req, _ := http.NewRequest(http.MethodPost, httpSrv.URL+"/internal/nodes/"+nodeID+"/command", bytes.NewReader(mkdirBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Dockhub-Hub-Secret", internalSecret)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("mkdir command failed: err=%v status=%v", err, resp)
	}
	_ = resp.Body.Close()

	listBody, _ := json.Marshal(map[string]any{
		"command_id":      "cmd-list-1",
		"type":            "volume_list_files",
		"timeout_seconds": 10,
		"payload": map[string]string{
			"mountpoint": volDir,
			"path":       "/",
		},
	})
	reqList, _ := http.NewRequest(http.MethodPost, httpSrv.URL+"/internal/nodes/"+nodeID+"/command", bytes.NewReader(listBody))
	reqList.Header.Set("Content-Type", "application/json")
	reqList.Header.Set("X-Dockhub-Hub-Secret", internalSecret)
	respList, err := http.DefaultClient.Do(reqList)
	if err != nil || respList.StatusCode != http.StatusOK {
		t.Fatalf("list command failed: err=%v status=%v", err, respList)
	}
	var listRes struct {
		OK   bool              `json:"ok"`
		Meta map[string]string `json:"meta"`
	}
	_ = json.NewDecoder(respList.Body).Decode(&listRes)
	_ = respList.Body.Close()
	if !listRes.OK || !strings.Contains(listRes.Meta["entries_json"], "invoices") {
		t.Fatalf("expected 'invoices' in volume listing, got %+v", listRes)
	}

	// 2. Test full-duplex live WebSocket PTY over single-use ticket tunneled through ControlChannel
	wsURL := "ws" + strings.TrimPrefix(httpSrv.URL, "http") + "/ws/stream?ticket=dhst_e2e_pty_ticket"
	wsHeaders := http.Header{"Origin": []string{"https://panel.example.com"}}
	wsConn, _, err := websocket.DefaultDialer.Dial(wsURL, wsHeaders)
	if err != nil {
		t.Fatalf("websocket dial failed: %v", err)
	}
	defer func() { _ = wsConn.Close() }()

	// Resize + send real shell command into PTY
	_ = wsConn.WriteMessage(websocket.TextMessage, []byte(`{"type":"resize","cols":100,"rows":30}`))
	_ = wsConn.WriteMessage(websocket.TextMessage, []byte("echo DOCKHUB_PTY_LIVE_OK\nexit\n"))

	var collected strings.Builder
	_ = wsConn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		_, msg, readErr := wsConn.ReadMessage()
		if len(msg) > 0 {
			collected.Write(msg)
			if strings.Contains(collected.String(), "DOCKHUB_PTY_LIVE_OK") {
				break
			}
		}
		if readErr != nil {
			break
		}
	}

	if !strings.Contains(collected.String(), "DOCKHUB_PTY_LIVE_OK") {
		t.Fatalf("expected live PTY output to contain DOCKHUB_PTY_LIVE_OK, got %q", collected.String())
	}

	cancelAgent()
	if err := <-agentDone; err != nil {
		t.Fatalf("agent exited with error: %v", err)
	}
}
