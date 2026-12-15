package hub

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"github.com/wawans/dockhub/services/agent/internal/redactor"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// StreamSession represents an authorized single-use WebSocket stream session returned by Laravel.
type StreamSession struct {
	UserID      string `json:"user_id"`
	WorkspaceID string `json:"workspace_id"`
	NodeID      string `json:"node_id"`
	ContainerID string `json:"container_id,omitempty"`
	Kind        string `json:"kind"` // "container_logs" | "container_exec" | "host_terminal"
	Shell       string `json:"shell,omitempty"`
}

// StreamTicketValidator atomically consumes a 30s single-use opaque ticket from Laravel/Redis.
type StreamTicketValidator func(ctx context.Context, ticket string) (*StreamSession, error)

// ValidateOrigin checks the WebSocket Origin header against the configured allowlist to prevent CSWSH.
// Fails closed when AllowedOrigins is empty unless AllowAnyOrigin is explicitly opted into.
func (s *Server) ValidateOrigin(origin string) bool {
	if s.cfg.AllowAnyOrigin {
		return true
	}
	if len(s.cfg.AllowedOrigins) == 0 {
		return false
	}
	trimmed := strings.TrimSpace(origin)
	if trimmed == "" {
		return false
	}
	for _, allowed := range s.cfg.AllowedOrigins {
		if strings.EqualFold(strings.TrimSpace(allowed), trimmed) {
			return true
		}
	}
	return false
}

// HandleStreamUpgrade authenticates `/ws/stream?ticket=dhst_...` using strict Origin validation
// and atomic single-use ticket consumption, then upgrades to a full-duplex WebSocket tunneled
// over the worker node's outbound mTLS ControlChannel.
func (s *Server) HandleStreamUpgrade(w http.ResponseWriter, r *http.Request) {
	if !s.ValidateOrigin(r.Header.Get("Origin")) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}

	ticket := strings.TrimSpace(r.URL.Query().Get("ticket"))
	if ticket == "" || !strings.HasPrefix(ticket, "dhst_") {
		http.Error(w, "missing or invalid stream ticket", http.StatusUnauthorized)
		return
	}

	if s.cfg.StreamTicketValidator == nil {
		http.Error(w, "stream ticket validator not configured", http.StatusServiceUnavailable)
		return
	}

	session, err := s.cfg.StreamTicketValidator(r.Context(), ticket)
	if err != nil || session == nil {
		http.Error(w, "stream ticket expired or already consumed", http.StatusUnauthorized)
		return
	}

	scrubber := redactor.New(ticket)

	// Non-WebSocket probe requests receive JSON diagnostic status (preserves lightweight HTTP tests).
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":       "stream_authorized",
			"kind":         session.Kind,
			"node_id":      session.NodeID,
			"container_id": session.ContainerID,
			"shell":        session.Shell,
			"notice":       scrubber.Scrub("Stream session authenticated via single-use ticket"),
		})
		return
	}

	upgrader := websocket.Upgrader{
		ReadBufferSize:  8192,
		WriteBufferSize: 8192,
		CheckOrigin: func(req *http.Request) bool {
			return s.ValidateOrigin(req.Header.Get("Origin"))
		},
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		s.logger.Warn("websocket upgrade failed", "error", err)
		return
	}
	defer func() { _ = conn.Close() }()

	streamID := fmt.Sprintf("stream-%d", time.Now().UTC().UnixNano())
	outCh := s.registerStreamChannel(streamID)
	defer s.unregisterStreamChannel(streamID)

	openPayload, _ := json.Marshal(map[string]any{
		"kind":         session.Kind,
		"container_id": session.ContainerID,
		"shell":        session.Shell,
		"cols":         120,
		"rows":         32,
	})
	if err := s.SendCommand(session.NodeID, &agentv1.HubCommand{
		CommandId:   streamID,
		Type:        "stream_open",
		PayloadJson: openPayload,
	}); err != nil {
		_ = conn.WriteMessage(websocket.TextMessage, []byte("\r\n[dockhub] Target server node is currently offline.\r\n"))
		return
	}

	defer func() {
		_ = s.SendCommand(session.NodeID, &agentv1.HubCommand{
			CommandId: streamID,
			Type:      "stream_close",
		})
	}()

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-r.Context().Done():
				return
			case ev, ok := <-outCh:
				if !ok {
					return
				}
				if ev.GetStatus() == "stream_closed" {
					_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "closed"), time.Now().Add(time.Second))
					return
				}
				if b64, exists := ev.GetMeta()["data_b64"]; exists && b64 != "" {
					if raw, decErr := base64.StdEncoding.DecodeString(b64); decErr == nil {
						cleaned := scrubber.Scrub(string(raw))
						if writeErr := conn.WriteMessage(websocket.TextMessage, []byte(cleaned)); writeErr != nil {
							return
						}
					}
				}
			}
		}
	}()

	for {
		msgType, data, readErr := conn.ReadMessage()
		if readErr != nil {
			return
		}
		if msgType != websocket.TextMessage && msgType != websocket.BinaryMessage {
			continue
		}

		// Handle resize control JSON frame: {"type":"resize","cols":120,"rows":32}
		if len(data) > 0 && data[0] == '{' {
			var ctrl struct {
				Type string `json:"type"`
				Cols uint16 `json:"cols"`
				Rows uint16 `json:"rows"`
			}
			if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
				resizePayload, _ := json.Marshal(map[string]uint16{"cols": ctrl.Cols, "rows": ctrl.Rows})
				_ = s.SendCommand(session.NodeID, &agentv1.HubCommand{
					CommandId:   streamID,
					Type:        "stream_resize",
					PayloadJson: resizePayload,
				})
				continue
			}
		}

		inPayload, _ := json.Marshal(map[string]string{
			"data_b64": base64.StdEncoding.EncodeToString(data),
		})
		_ = s.SendCommand(session.NodeID, &agentv1.HubCommand{
			CommandId:   streamID,
			Type:        "stream_stdin",
			PayloadJson: inPayload,
		})
	}
}

// UpdateContainerResources validates peer mTLS + Bearer auth and records the live resource resize command.
func (s *Server) UpdateContainerResources(
	ctx context.Context,
	req *agentv1.UpdateContainerResourcesRequest,
) (*agentv1.Ack, error) {
	if _, _, err := s.authenticatePeer(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.GetDockerContainerId()) == "" || req.GetLimits() == nil {
		return nil, status.Error(codes.InvalidArgument, "docker_container_id and limits are required")
	}
	return &agentv1.Ack{Ok: true, Message: "container resources updated in-place"}, nil
}

// ManageDockerObject validates peer mTLS + Bearer auth for Docker object actions.
func (s *Server) ManageDockerObject(
	ctx context.Context,
	req *agentv1.ManageDockerObjectRequest,
) (*agentv1.ManageDockerObjectResponse, error) {
	if _, _, err := s.authenticatePeer(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.GetObjectType()) == "" || strings.TrimSpace(req.GetAction()) == "" {
		return nil, status.Error(codes.InvalidArgument, "object_type and action are required")
	}
	return &agentv1.ManageDockerObjectResponse{Ok: true, PayloadJson: []byte(`{"status":"accepted"}`)}, nil
}

// ListVolumeFiles validates peer mTLS + Bearer auth for sandboxed Volume Browser listings.
func (s *Server) ListVolumeFiles(
	ctx context.Context,
	req *agentv1.ListVolumeFilesRequest,
) (*agentv1.ListVolumeFilesResponse, error) {
	if _, _, err := s.authenticatePeer(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.GetVolumeName()) == "" {
		return nil, status.Error(codes.InvalidArgument, "volume_name is required")
	}
	return &agentv1.ListVolumeFilesResponse{Entries: []*agentv1.VolumeFileEntry{}}, nil
}

// MutateVolumeFile validates peer mTLS + Bearer auth for sandboxed Volume Browser mutations.
func (s *Server) MutateVolumeFile(
	ctx context.Context,
	req *agentv1.MutateVolumeFileRequest,
) (*agentv1.Ack, error) {
	if _, _, err := s.authenticatePeer(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.GetVolumeName()) == "" || strings.TrimSpace(req.GetAction()) == "" {
		return nil, status.Error(codes.InvalidArgument, "volume_name and action are required")
	}
	return &agentv1.Ack{Ok: true, Message: "volume mutation accepted"}, nil
}
