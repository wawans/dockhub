package agent

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"

	"github.com/creack/pty"
	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

type activeStreamSession struct {
	id     string
	mu     sync.Mutex
	closed bool
	ptmx   *os.File
	cancel context.CancelFunc
}

type streamManager struct {
	mu       sync.Mutex
	sessions map[string]*activeStreamSession
}

func newStreamManager() *streamManager {
	return &streamManager{
		sessions: make(map[string]*activeStreamSession),
	}
}

func (m *streamManager) open(
	parentCtx context.Context,
	streamID string,
	payloadJSON []byte,
	emit func(ev *agentv1.CommandStatusEvent),
) {
	var req struct {
		Kind        string `json:"kind"` // "container_logs" | "container_exec" | "host_terminal"
		ContainerID string `json:"container_id"`
		Shell       string `json:"shell"`
		Cols        uint16 `json:"cols"`
		Rows        uint16 `json:"rows"`
	}
	if err := json.Unmarshal(payloadJSON, &req); err != nil {
		emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
		return
	}

	shell := strings.TrimSpace(req.Shell)
	if shell != "/bin/bash" && shell != "/bin/sh" {
		shell = "/bin/sh"
	}

	ctx, cancel := context.WithCancel(parentCtx)

	if req.Kind == "container_logs" {
		cid := strings.TrimSpace(req.ContainerID)
		if cid == "" || strings.HasPrefix(cid, "-") {
			cancel()
			emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
			return
		}
		cmd := exec.CommandContext(ctx, "docker", "logs", "-f", "--tail", "200", cid)
		stdout, err := cmd.StdoutPipe()
		if err != nil {
			cancel()
			emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
			return
		}
		cmd.Stderr = cmd.Stdout
		if err := cmd.Start(); err != nil {
			cancel()
			emit(&agentv1.CommandStatusEvent{
				CommandId: streamID,
				Status:    "stream_data",
				Meta:      map[string]string{"data_b64": base64.StdEncoding.EncodeToString([]byte("[dockhub] Unable to stream container logs: " + err.Error() + "\r\n"))},
			})
			emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
			return
		}

		m.mu.Lock()
		m.sessions[streamID] = &activeStreamSession{id: streamID, cancel: cancel}
		m.mu.Unlock()

		go func() {
			defer func() {
				_ = cmd.Wait()
				m.close(streamID)
				emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
			}()
			buf := make([]byte, 4096)
			for {
				n, readErr := stdout.Read(buf)
				if n > 0 {
					emit(&agentv1.CommandStatusEvent{
						CommandId: streamID,
						Status:    "stream_data",
						Meta:      map[string]string{"data_b64": base64.StdEncoding.EncodeToString(buf[:n])},
					})
				}
				if readErr != nil {
					return
				}
			}
		}()
		return
	}

	// Interactive PTY (`host_terminal` or `container_exec`)
	var cmd *exec.Cmd
	if req.Kind == "container_exec" {
		cid := strings.TrimSpace(req.ContainerID)
		if cid == "" || strings.HasPrefix(cid, "-") {
			cancel()
			emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
			return
		}
		cmd = exec.CommandContext(ctx, "docker", "exec", "-it", cid, shell)
	} else {
		cmd = exec.CommandContext(ctx, shell)
	}
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")

	cols := req.Cols
	if cols == 0 {
		cols = 120
	}
	rows := req.Rows
	if rows == 0 {
		rows = 32
	}

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		cancel()
		emit(&agentv1.CommandStatusEvent{
			CommandId: streamID,
			Status:    "stream_data",
			Meta:      map[string]string{"data_b64": base64.StdEncoding.EncodeToString([]byte("[dockhub] PTY start failed: " + err.Error() + "\r\n"))},
		})
		emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
		return
	}

	m.mu.Lock()
	m.sessions[streamID] = &activeStreamSession{id: streamID, ptmx: ptmx, cancel: cancel}
	m.mu.Unlock()

	go func() {
		defer func() {
			m.close(streamID)
			_ = cmd.Wait()
			emit(&agentv1.CommandStatusEvent{CommandId: streamID, Status: "stream_closed"})
		}()
		buf := make([]byte, 4096)
		for {
			n, readErr := ptmx.Read(buf)
			if n > 0 {
				emit(&agentv1.CommandStatusEvent{
					CommandId: streamID,
					Status:    "stream_data",
					Meta:      map[string]string{"data_b64": base64.StdEncoding.EncodeToString(buf[:n])},
				})
			}
			if readErr != nil {
				if readErr == io.EOF {
					return
				}
				return
			}
		}
	}()
}

func (m *streamManager) writeStdin(streamID string, payloadJSON []byte) {
	var req struct {
		DataB64 string `json:"data_b64"`
	}
	if json.Unmarshal(payloadJSON, &req) != nil || req.DataB64 == "" {
		return
	}
	raw, err := base64.StdEncoding.DecodeString(req.DataB64)
	if err != nil {
		return
	}
	m.mu.Lock()
	sess := m.sessions[streamID]
	m.mu.Unlock()
	if sess != nil {
		sess.mu.Lock()
		if !sess.closed && sess.ptmx != nil {
			_, _ = sess.ptmx.Write(raw)
		}
		sess.mu.Unlock()
	}
}

func (m *streamManager) resize(streamID string, payloadJSON []byte) {
	var req struct {
		Cols uint16 `json:"cols"`
		Rows uint16 `json:"rows"`
	}
	if json.Unmarshal(payloadJSON, &req) != nil || req.Cols == 0 || req.Rows == 0 {
		return
	}
	m.mu.Lock()
	sess := m.sessions[streamID]
	m.mu.Unlock()
	if sess != nil {
		sess.mu.Lock()
		if !sess.closed && sess.ptmx != nil {
			_ = pty.Setsize(sess.ptmx, &pty.Winsize{Cols: req.Cols, Rows: req.Rows})
		}
		sess.mu.Unlock()
	}
}

func (m *streamManager) close(streamID string) {
	m.mu.Lock()
	sess, ok := m.sessions[streamID]
	if ok {
		delete(m.sessions, streamID)
	}
	m.mu.Unlock()
	if ok && sess != nil {
		sess.mu.Lock()
		if !sess.closed {
			sess.closed = true
			sess.cancel()
			if sess.ptmx != nil {
				_ = sess.ptmx.Close()
			}
		}
		sess.mu.Unlock()
	}
}

func (m *streamManager) closeAll() {
	m.mu.Lock()
	all := make([]*activeStreamSession, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.sessions = make(map[string]*activeStreamSession)
	m.mu.Unlock()
	for _, s := range all {
		s.mu.Lock()
		if !s.closed {
			s.closed = true
			s.cancel()
			if s.ptmx != nil {
				_ = s.ptmx.Close()
			}
		}
		s.mu.Unlock()
	}
}
