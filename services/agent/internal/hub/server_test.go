package hub_test

import (
	"context"
	"io"
	"log/slog"
	"net"
	"path/filepath"
	"testing"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/agent"
	"github.com/wawans/dockhub/services/agent/internal/hub"
	"github.com/wawans/dockhub/services/agent/internal/pki"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

func TestMutualTLSTLS13ControlChannelAndRevocation(t *testing.T) {
	tmp := t.TempDir()
	ca, err := pki.GenerateCA("Dockhub Integration CA", 24*time.Hour)
	if err != nil {
		t.Fatalf("GenerateCA: %v", err)
	}

	serverBundle, err := pki.IssueServerCert(
		ca.CertPEM,
		ca.KeyPEM,
		[]string{"localhost"},
		[]net.IP{net.ParseIP("127.0.0.1")},
		24*time.Hour,
	)
	if err != nil {
		t.Fatalf("IssueServerCert: %v", err)
	}

	nodeID := "0196a5d0-0000-7000-8000-000000000042"
	agentToken := "dhagt_secret_node_token_123456"
	clientBundle, err := pki.IssueNodeClientCert(ca.CertPEM, ca.KeyPEM, nodeID, pki.NodeCertValidity)
	if err != nil {
		t.Fatalf("IssueNodeClientCert: %v", err)
	}

	caPath := filepath.Join(tmp, "ca.crt")
	srvCertPath := filepath.Join(tmp, "hub.crt")
	srvKeyPath := filepath.Join(tmp, "hub.key")
	cliCertPath := filepath.Join(tmp, "node.crt")
	cliKeyPath := filepath.Join(tmp, "node.key")

	for path, content := range map[string][]byte{
		caPath:      ca.CertPEM,
		srvCertPath: serverBundle.CertPEM,
		srvKeyPath:  serverBundle.KeyPEM,
		cliCertPath: clientBundle.CertPEM,
		cliKeyPath:  clientBundle.KeyPEM,
	} {
		if err := pki.WritePEMFile(path, content); err != nil {
			t.Fatalf("WritePEMFile(%s): %v", path, err)
		}
	}

	grpcAddr := freeLocalAddr(t)
	httpAddr := freeLocalAddr(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	srv := hub.New(hub.Config{
		GRPCListenAddr: grpcAddr,
		HTTPListenAddr: httpAddr,
		TLSCertFile:    srvCertPath,
		TLSKeyFile:     srvKeyPath,
		ClientCAFile:   caPath,
		TokenVerifier: func(_ context.Context, peerNodeID, tok string) bool {
			return peerNodeID == nodeID && tok == agentToken
		},
	}, logger)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	hubErrCh := make(chan error, 1)
	go func() {
		hubErrCh <- srv.Run(ctx)
	}()

	time.Sleep(150 * time.Millisecond)

	runner := agent.New(agent.Config{
		HubAddr:           grpcAddr,
		NodeID:            nodeID,
		AgentToken:        agentToken,
		CertFile:          cliCertPath,
		KeyFile:           cliKeyPath,
		CAFile:            caPath,
		HeartbeatInterval: 100 * time.Millisecond,
		MetricsInterval:   100 * time.Millisecond,
	}, logger)

	agentCtx, agentCancel := context.WithCancel(ctx)
	agentDone := make(chan error, 1)
	go func() {
		agentDone <- runner.Run(agentCtx)
	}()

	waitForCondition(t, 3*time.Second, func() bool {
		return len(srv.ConnectedNodes()) == 1 && srv.MetricsReceived(nodeID) >= 1
	}, "agent to establish mTLS ControlChannel and push metrics")

	if err := srv.SendCommand(nodeID, &agentv1.HubCommand{
		CommandId: "cmd-ping-1",
		Type:      "ping",
	}); err != nil {
		t.Fatalf("SendCommand failed: %v", err)
	}

	// Revoking node must terminate active stream and block re-enrollment/reconnect.
	srv.RevokeNode(nodeID, clientBundle.Serial)
	waitForCondition(t, 2*time.Second, func() bool {
		return len(srv.ConnectedNodes()) == 0
	}, "revoked node stream to disconnect")

	agentCancel()
	if err := <-agentDone; err != nil {
		t.Fatalf("agent Run returned error: %v", err)
	}
	cancel()
	if err := <-hubErrCh; err != nil {
		t.Fatalf("hub Run returned error: %v", err)
	}
}

func freeLocalAddr(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("allocate free port: %v", err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	return addr
}

func waitForCondition(t *testing.T, timeout time.Duration, check func() bool, desc string) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if check() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", desc)
}
