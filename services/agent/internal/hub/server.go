// Package hub implements the Control Plane gRPC & internal HTTP/WebSocket hub (dockhub-hub).
package hub

import (
	"context"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/wawans/dockhub/services/agent/internal/version"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

// TokenVerifier validates a per-node Bearer token on every gRPC call/stream.
type TokenVerifier func(ctx context.Context, nodeID, token string) bool

// Config configures the dockhub-hub server listeners, TLS 1.3 mTLS credentials, and Laravel bridge.
type Config struct {
	GRPCListenAddr        string
	HTTPListenAddr        string
	TLSCertFile           string
	TLSKeyFile            string
	ClientCAFile          string
	InternalSecret        string
	LaravelBridge         *LaravelBridge
	TokenVerifier         TokenVerifier
	StreamTicketValidator StreamTicketValidator
	AllowedOrigins        []string
	AllowAnyOrigin        bool
}

type connectedSession struct {
	nodeID            string
	certSerial        string
	agentVersion      string
	dockerVersion     string
	uptimeSeconds     uint64
	supportsDiskQuota bool
	lastHeartbeat     time.Time
	sendCh            chan *agentv1.HubCommand
	cancel            context.CancelFunc
}

// Server hosts the gRPC hub for outbound dockhub-agent connections and the internal HTTP/WebSocket bridge.
type Server struct {
	agentv1.UnimplementedNodeServiceServer
	agentv1.UnimplementedWorkloadServiceServer
	agentv1.UnimplementedStreamServiceServer
	agentv1.UnimplementedOpsServiceServer

	cfg    Config
	logger *slog.Logger

	mu            sync.RWMutex
	sessions      map[string]*connectedSession
	revokedCerts  map[string]struct{}
	metricsCount  map[string]int
	pendingCmds   map[string]chan *agentv1.CommandStatusEvent
	activeStreams map[string]chan *agentv1.CommandStatusEvent
}

// New creates a new dockhub-hub Server.
func New(cfg Config, logger *slog.Logger) *Server {
	if cfg.TokenVerifier == nil && cfg.LaravelBridge != nil {
		cfg.TokenVerifier = cfg.LaravelBridge.VerifyAgentToken
	}
	if cfg.StreamTicketValidator == nil && cfg.LaravelBridge != nil {
		cfg.StreamTicketValidator = cfg.LaravelBridge.ConsumeStreamTicket
	}
	return &Server{
		cfg:           cfg,
		logger:        logger,
		sessions:      make(map[string]*connectedSession),
		revokedCerts:  make(map[string]struct{}),
		metricsCount:  make(map[string]int),
		pendingCmds:   make(map[string]chan *agentv1.CommandStatusEvent),
		activeStreams: make(map[string]chan *agentv1.CommandStatusEvent),
	}
}

// RevokeNode disconnects any active ControlChannel for nodeID and marks its certificate serial revoked.
func (s *Server) RevokeNode(nodeID, certSerial string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if certSerial != "" {
		s.revokedCerts[certSerial] = struct{}{}
	}
	if sess, ok := s.sessions[nodeID]; ok {
		sess.cancel()
		delete(s.sessions, nodeID)
	}
}

// ConnectedNodes returns the IDs of currently connected worker agents.
func (s *Server) ConnectedNodes() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ids := make([]string, 0, len(s.sessions))
	for id := range s.sessions {
		ids = append(ids, id)
	}
	return ids
}

// MetricsReceived returns the number of PushMetrics batches received for nodeID.
func (s *Server) MetricsReceived(nodeID string) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.metricsCount[nodeID]
}

// SendCommand enqueues an asynchronous HubCommand to an active node ControlChannel.
func (s *Server) SendCommand(nodeID string, cmd *agentv1.HubCommand) error {
	s.mu.RLock()
	sess, ok := s.sessions[nodeID]
	s.mu.RUnlock()
	if !ok {
		return fmt.Errorf("node %s is not connected", nodeID)
	}
	select {
	case sess.sendCh <- cmd:
		return nil
	default:
		return fmt.Errorf("node %s command buffer full", nodeID)
	}
}

// DispatchCommand sends a HubCommand over ControlChannel and waits for the correlated CommandStatusEvent.
func (s *Server) DispatchCommand(
	ctx context.Context,
	nodeID string,
	cmd *agentv1.HubCommand,
) (*agentv1.CommandStatusEvent, error) {
	ch := make(chan *agentv1.CommandStatusEvent, 1)
	s.mu.Lock()
	s.pendingCmds[cmd.GetCommandId()] = ch
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		delete(s.pendingCmds, cmd.GetCommandId())
		s.mu.Unlock()
	}()

	if err := s.SendCommand(nodeID, cmd); err != nil {
		return nil, err
	}

	select {
	case res := <-ch:
		return res, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *Server) registerStreamChannel(streamID string) chan *agentv1.CommandStatusEvent {
	ch := make(chan *agentv1.CommandStatusEvent, 128)
	s.mu.Lock()
	s.activeStreams[streamID] = ch
	s.mu.Unlock()
	return ch
}

func (s *Server) unregisterStreamChannel(streamID string) {
	s.mu.Lock()
	delete(s.activeStreams, streamID)
	s.mu.Unlock()
}

// ControlChannel maintains the persistent bidirectional stream between dockhub-agent and dockhub-hub.
func (s *Server) ControlChannel(stream grpc.BidiStreamingServer[agentv1.AgentEvent, agentv1.HubCommand]) error {
	ctx := stream.Context()
	authNodeID, certSerial, err := s.authenticatePeer(ctx)
	if err != nil {
		return err
	}

	firstEvent, err := stream.Recv()
	if err != nil {
		return err
	}

	nodeID := firstEvent.GetNodeId()
	if nodeID == "" {
		return status.Error(codes.InvalidArgument, "node_id is required on initial event")
	}
	if authNodeID != "" && authNodeID != nodeID {
		return status.Error(codes.PermissionDenied, "client certificate CN does not match node_id")
	}

	sessCtx, cancel := context.WithCancel(ctx)
	sess := &connectedSession{
		nodeID:        nodeID,
		certSerial:    certSerial,
		lastHeartbeat: time.Now().UTC(),
		sendCh:        make(chan *agentv1.HubCommand, 128),
		cancel:        cancel,
	}

	s.mu.Lock()
	if prev, exists := s.sessions[nodeID]; exists {
		prev.cancel()
	}
	s.sessions[nodeID] = sess
	s.mu.Unlock()

	defer func() {
		cancel()
		s.mu.Lock()
		if cur, ok := s.sessions[nodeID]; ok && cur == sess {
			delete(s.sessions, nodeID)
		}
		s.mu.Unlock()
		s.logger.Info("agent ControlChannel disconnected", "node_id", nodeID)
	}()

	s.handleAgentEvent(sessCtx, sess, firstEvent)
	s.logger.Info("agent ControlChannel established", "node_id", nodeID)

	sendErrCh := make(chan error, 1)
	go func() {
		for {
			select {
			case <-sessCtx.Done():
				return
			case cmd := <-sess.sendCh:
				if sendErr := stream.Send(cmd); sendErr != nil {
					sendErrCh <- sendErr
					return
				}
			}
		}
	}()

	for {
		select {
		case <-sessCtx.Done():
			return status.Error(codes.Canceled, "session closed")
		case sendErr := <-sendErrCh:
			return sendErr
		default:
		}

		ev, recvErr := stream.Recv()
		if errors.Is(recvErr, io.EOF) {
			return nil
		}
		if recvErr != nil {
			return recvErr
		}
		s.handleAgentEvent(sessCtx, sess, ev)
	}
}

func (s *Server) handleAgentEvent(ctx context.Context, sess *connectedSession, ev *agentv1.AgentEvent) {
	s.mu.Lock()
	sess.lastHeartbeat = time.Now().UTC()
	if hb := ev.GetHeartbeat(); hb != nil {
		if hb.GetAgentVersion() != "" {
			sess.agentVersion = hb.GetAgentVersion()
		}
		if hb.GetDockerVersion() != "" {
			sess.dockerVersion = hb.GetDockerVersion()
		}
		sess.uptimeSeconds = hb.GetUptimeSeconds()
		sess.supportsDiskQuota = hb.GetSupportsDiskQuota()
	}
	s.mu.Unlock()

	if cs := ev.GetCommandStatus(); cs != nil {
		cmdID := cs.GetCommandId()
		if cs.GetStatus() == "progress" {
			if s.cfg.LaravelBridge != nil {
				depID := cs.GetMeta()["deployment_id"]
				regID := cs.GetMeta()["registry_id"]
				logLine := cs.GetMeta()["log_line"]
				if depID != "" && logLine != "" {
					go func(id, line string) {
						fwdCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
						defer cancel()
						if err := s.cfg.LaravelBridge.ForwardDeploymentLog(fwdCtx, id, line); err != nil {
							s.logger.Warn("forward deployment log failed", "deployment_id", id, "error", err)
						}
					}(depID, logLine)
				}
				if regID != "" && logLine != "" {
					go func(id, line string) {
						fwdCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
						defer cancel()
						if err := s.cfg.LaravelBridge.ForwardRegistryLog(fwdCtx, id, line); err != nil {
							s.logger.Warn("forward registry log failed", "registry_id", id, "error", err)
						}
					}(regID, logLine)
				}
			}
			return
		}
		if cs.GetStatus() == "inventory_snapshot" && s.cfg.LaravelBridge != nil {
			if rawInv, ok := cs.GetMeta()["inventory_json"]; ok && rawInv != "" {
				go func(nid, data string) {
					fwdCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
					defer cancel()
					if err := s.cfg.LaravelBridge.ForwardInventory(fwdCtx, nid, []byte(data)); err != nil {
						s.logger.Warn("forward inventory failed", "node_id", nid, "error", err)
					}
				}(sess.nodeID, rawInv)
			}
			return
		}

		if cs.GetStatus() == "stream_data" || cs.GetStatus() == "stream_closed" {
			s.mu.RLock()
			ch, ok := s.activeStreams[cmdID]
			s.mu.RUnlock()
			if ok {
				select {
				case ch <- cs:
				default:
				}
			}
			return
		}

		s.mu.RLock()
		ch, ok := s.pendingCmds[cmdID]
		s.mu.RUnlock()
		if ok {
			select {
			case ch <- cs:
			default:
			}
		}
		return
	}

	if hb := ev.GetHeartbeat(); hb != nil {
		s.logger.Debug("heartbeat received",
			"node_id", sess.nodeID,
			"agent_version", hb.GetAgentVersion(),
			"docker_version", hb.GetDockerVersion(),
			"arch", hb.GetArchitecture(),
			"uptime_s", hb.GetUptimeSeconds(),
		)
	}
	_ = ctx
}

// PushMetrics acknowledges a metrics batch from an authenticated worker agent and forwards it to Laravel.
func (s *Server) PushMetrics(ctx context.Context, req *agentv1.MetricsBatch) (*agentv1.Ack, error) {
	if req.GetNodeId() == "" {
		return nil, status.Error(codes.InvalidArgument, "node_id is required")
	}

	authNodeID, _, err := s.authenticatePeer(ctx)
	if err != nil {
		return nil, err
	}
	if authNodeID != "" && authNodeID != req.GetNodeId() {
		return nil, status.Error(codes.PermissionDenied, "client certificate CN does not match node_id")
	}

	s.mu.Lock()
	s.metricsCount[req.GetNodeId()]++
	var agentVer, dockerVer string
	var uptimeSec uint64
	var diskQuota bool
	if sess, ok := s.sessions[req.GetNodeId()]; ok {
		agentVer = sess.agentVersion
		dockerVer = sess.dockerVersion
		uptimeSec = sess.uptimeSeconds
		diskQuota = sess.supportsDiskQuota
	}
	s.mu.Unlock()

	if s.cfg.LaravelBridge != nil {
		if fwdErr := s.cfg.LaravelBridge.ForwardMetrics(ctx, req, agentVer, dockerVer, uptimeSec, diskQuota); fwdErr != nil {
			s.logger.Warn("forward metrics to laravel failed", "node_id", req.GetNodeId(), "error", fwdErr)
		}
	}

	return &agentv1.Ack{Ok: true, Message: "accepted"}, nil
}

// SyncInventory acknowledges an inventory pull request.
func (s *Server) SyncInventory(ctx context.Context, _ *agentv1.SyncInventoryRequest) (*agentv1.InventorySnapshot, error) {
	if _, _, err := s.authenticatePeer(ctx); err != nil {
		return nil, err
	}
	return &agentv1.InventorySnapshot{}, nil
}

func (s *Server) authenticatePeer(ctx context.Context) (nodeID string, certSerial string, err error) {
	if p, ok := peer.FromContext(ctx); ok && p.AuthInfo != nil {
		if tlsInfo, isTLS := p.AuthInfo.(credentials.TLSInfo); isTLS {
			if len(tlsInfo.State.VerifiedChains) > 0 && len(tlsInfo.State.VerifiedChains[0]) > 0 {
				leaf := tlsInfo.State.VerifiedChains[0][0]
				nodeID = leaf.Subject.CommonName
				certSerial = leaf.SerialNumber.Text(16)

				s.mu.RLock()
				_, revoked := s.revokedCerts[certSerial]
				s.mu.RUnlock()
				if revoked {
					return "", "", status.Error(codes.Unauthenticated, "client certificate has been revoked")
				}
			}
		}
	}

	if s.cfg.TokenVerifier != nil {
		token := extractBearerToken(ctx)
		if token == "" {
			return "", "", status.Error(codes.Unauthenticated, "missing bearer agent token")
		}
		verifyNodeID := nodeID
		if verifyNodeID == "" {
			verifyNodeID = extractNodeIDHeader(ctx)
		}
		if !s.cfg.TokenVerifier(ctx, verifyNodeID, token) {
			return "", "", status.Error(codes.Unauthenticated, "invalid or revoked agent token")
		}
	}

	return nodeID, certSerial, nil
}

func extractNodeIDHeader(ctx context.Context) string {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return ""
	}
	vals := md.Get("x-dockhub-node-id")
	if len(vals) == 0 {
		return ""
	}
	return strings.TrimSpace(vals[0])
}

func extractBearerToken(ctx context.Context) string {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return ""
	}
	vals := md.Get("authorization")
	if len(vals) == 0 {
		return ""
	}
	raw := strings.TrimSpace(vals[0])
	if len(raw) > 7 && strings.EqualFold(raw[:7], "Bearer ") {
		return strings.TrimSpace(raw[7:])
	}
	return ""
}

func (s *Server) requireInternalSecret(r *http.Request) bool {
	if strings.TrimSpace(s.cfg.InternalSecret) == "" {
		return false
	}
	provided := r.Header.Get("X-Dockhub-Hub-Secret")
	return subtle.ConstantTimeCompare([]byte(s.cfg.InternalSecret), []byte(provided)) == 1
}

// HTTPHandler returns the internal HTTP + WebSocket handler mux for dockhub-hub.
func (s *Server) HTTPHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":           "ok",
			"service":          "dockhub-hub",
			"version":          version.Version,
			"protocol_version": version.ProtocolVersion,
			"connected_nodes":  len(s.ConnectedNodes()),
		})
	})

	mux.HandleFunc("GET /ws/stream", s.HandleStreamUpgrade)

	mux.HandleFunc("GET /internal/nodes", func(w http.ResponseWriter, r *http.Request) {
		if !s.requireInternalSecret(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"nodes": s.ConnectedNodes(),
		})
	})

	mux.HandleFunc("POST /internal/nodes/{nodeId}/revoke", func(w http.ResponseWriter, r *http.Request) {
		if !s.requireInternalSecret(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		nodeID := r.PathValue("nodeId")
		var body struct {
			CertSerial string `json:"cert_serial"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		s.RevokeNode(nodeID, body.CertSerial)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /internal/nodes/{nodeId}/command", func(w http.ResponseWriter, r *http.Request) {
		if !s.requireInternalSecret(r) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		nodeID := r.PathValue("nodeId")
		var req struct {
			CommandID      string          `json:"command_id"`
			Type           string          `json:"type"`
			Payload        json.RawMessage `json:"payload"`
			TimeoutSeconds int             `json:"timeout_seconds"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid json payload", http.StatusBadRequest)
			return
		}
		if req.CommandID == "" || req.Type == "" {
			http.Error(w, "command_id and type are required", http.StatusBadRequest)
			return
		}
		timeout := 15 * time.Second
		if req.TimeoutSeconds > 0 && req.TimeoutSeconds <= 300 {
			timeout = time.Duration(req.TimeoutSeconds) * time.Second
		}

		cmdCtx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()

		res, err := s.DispatchCommand(cmdCtx, nodeID, &agentv1.HubCommand{
			CommandId:   req.CommandID,
			Type:        req.Type,
			PayloadJson: req.Payload,
		})
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			code := http.StatusGatewayTimeout
			if strings.Contains(err.Error(), "not connected") {
				code = http.StatusNotFound
			}
			w.WriteHeader(code)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": err.Error()})
			return
		}

		if res.GetStatus() == "failed" {
			w.WriteHeader(http.StatusBadGateway)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":    false,
				"error": res.GetErrorMessage(),
				"meta":  res.GetMeta(),
			})
			return
		}

		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":     true,
			"status": res.GetStatus(),
			"meta":   res.GetMeta(),
		})
	})

	return mux
}

// Run starts both the gRPC and internal HTTP/WebSocket servers and shuts them down cleanly when ctx is canceled.
func (s *Server) Run(ctx context.Context) error {
	var grpcOpts []grpc.ServerOption
	if s.cfg.TLSCertFile != "" && s.cfg.TLSKeyFile != "" {
		tlsCfg, err := loadMutualTLSConfig(s.cfg.TLSCertFile, s.cfg.TLSKeyFile, s.cfg.ClientCAFile)
		if err != nil {
			return err
		}
		grpcOpts = append(grpcOpts, grpc.Creds(credentials.NewTLS(tlsCfg)))
	}

	grpcServer := grpc.NewServer(grpcOpts...)
	agentv1.RegisterNodeServiceServer(grpcServer, s)
	agentv1.RegisterWorkloadServiceServer(grpcServer, s)
	agentv1.RegisterStreamServiceServer(grpcServer, s)
	agentv1.RegisterOpsServiceServer(grpcServer, s)

	grpcListener, err := net.Listen("tcp", s.cfg.GRPCListenAddr)
	if err != nil {
		return fmt.Errorf("listen gRPC %s: %w", s.cfg.GRPCListenAddr, err)
	}

	httpServer := &http.Server{
		Addr:              s.cfg.HTTPListenAddr,
		Handler:           s.HTTPHandler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 2)
	go func() {
		s.logger.Info("dockhub-hub gRPC listening", "addr", s.cfg.GRPCListenAddr)
		if serveErr := grpcServer.Serve(grpcListener); serveErr != nil {
			errCh <- serveErr
		}
	}()
	go func() {
		s.logger.Info("dockhub-hub internal HTTP/WS listening", "addr", s.cfg.HTTPListenAddr)
		if serveErr := httpServer.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
	}()

	select {
	case <-ctx.Done():
		s.logger.Info("shutting down dockhub-hub")
		grpcServer.GracefulStop()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return httpServer.Shutdown(shutdownCtx)
	case serveErr := <-errCh:
		grpcServer.Stop()
		return serveErr
	}
}

func loadMutualTLSConfig(certFile, keyFile, caFile string) (*tls.Config, error) {
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, fmt.Errorf("load hub TLS keypair: %w", err)
	}

	tlsCfg := &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{cert},
	}

	if caFile != "" {
		caPEM, err := os.ReadFile(caFile)
		if err != nil {
			return nil, fmt.Errorf("read client CA %s: %w", caFile, err)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(caPEM) {
			return nil, fmt.Errorf("parse client CA %s: invalid PEM", caFile)
		}
		tlsCfg.ClientCAs = pool
		tlsCfg.ClientAuth = tls.RequireAndVerifyClientCert
	}

	return tlsCfg, nil
}
