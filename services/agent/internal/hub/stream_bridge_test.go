package hub_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/wawans/dockhub/services/agent/internal/hub"
)

func TestStreamUpgradeOriginAndSingleUseTicket(t *testing.T) {
	t.Parallel()

	var mu sync.Mutex
	tickets := map[string]*hub.StreamSession{
		"dhst_validticket123": {
			UserID:      "u-1",
			WorkspaceID: "ws-1",
			NodeID:      "node-1",
			ContainerID: "c-1",
			Kind:        "container_exec",
			Shell:       "/bin/sh",
		},
	}

	srv := hub.New(hub.Config{
		AllowedOrigins: []string{"https://panel.dockhub.id"},
		StreamTicketValidator: func(_ context.Context, ticket string) (*hub.StreamSession, error) {
			mu.Lock()
			defer mu.Unlock()
			sess, ok := tickets[ticket]
			if !ok {
				return nil, errors.New("invalid or consumed ticket")
			}
			delete(tickets, ticket) // atomic single-use consumption
			return sess, nil
		},
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))

	// 1. Cross-site Origin rejected (403)
	reqBadOrigin := httptest.NewRequest(http.MethodGet, "/ws/stream?ticket=dhst_validticket123", nil)
	reqBadOrigin.Header.Set("Origin", "https://evil.example.com")
	rr := httptest.NewRecorder()
	srv.HandleStreamUpgrade(rr, reqBadOrigin)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("bad origin status = %d, want 403", rr.Code)
	}

	// 2. Non-ticket (e.g. raw JWT) rejected (401)
	reqBadTicket := httptest.NewRequest(http.MethodGet, "/ws/stream?ticket=eyJhbGciOiJIUzI1NiJ9", nil)
	reqBadTicket.Header.Set("Origin", "https://panel.dockhub.id")
	rr = httptest.NewRecorder()
	srv.HandleStreamUpgrade(rr, reqBadTicket)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("non-dhst ticket status = %d, want 401", rr.Code)
	}

	// 3. Valid single-use ticket succeeds ONCE (200)
	reqOK := httptest.NewRequest(http.MethodGet, "/ws/stream?ticket=dhst_validticket123", nil)
	reqOK.Header.Set("Origin", "https://panel.dockhub.id")
	rr = httptest.NewRecorder()
	srv.HandleStreamUpgrade(rr, reqOK)
	if rr.Code != http.StatusOK {
		t.Fatalf("first valid ticket status = %d, want 200", rr.Code)
	}

	// 4. Replay of the exact same ticket fails (401)
	reqReplay := httptest.NewRequest(http.MethodGet, "/ws/stream?ticket=dhst_validticket123", nil)
	reqReplay.Header.Set("Origin", "https://panel.dockhub.id")
	rr = httptest.NewRecorder()
	srv.HandleStreamUpgrade(rr, reqReplay)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("replayed ticket status = %d, want 401", rr.Code)
	}
}

func TestFailClosedOriginAndInternalSecret(t *testing.T) {
	t.Parallel()

	srv := hub.New(hub.Config{
		InternalSecret: "",
		AllowedOrigins: nil,
		StreamTicketValidator: func(_ context.Context, _ string) (*hub.StreamSession, error) {
			return &hub.StreamSession{UserID: "u-1", NodeID: "node-1", Kind: "host_terminal"}, nil
		},
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))

	// Empty AllowedOrigins must fail closed (403 Forbidden) to prevent CSWSH in misconfigured production
	reqWS := httptest.NewRequest(http.MethodGet, "/ws/stream?ticket=dhst_anyticket", nil)
	reqWS.Header.Set("Origin", "https://panel.example.com")
	rrWS := httptest.NewRecorder()
	srv.HandleStreamUpgrade(rrWS, reqWS)
	if rrWS.Code != http.StatusForbidden {
		t.Fatalf("empty AllowedOrigins status = %d, want 403", rrWS.Code)
	}

	// Empty InternalSecret must fail closed (401 Unauthorized) on internal HTTP endpoints
	reqInternal := httptest.NewRequest(http.MethodGet, "/internal/nodes", nil)
	rrInternal := httptest.NewRecorder()
	srv.HTTPHandler().ServeHTTP(rrInternal, reqInternal)
	if rrInternal.Code != http.StatusUnauthorized {
		t.Fatalf("empty InternalSecret status = %d, want 401", rrInternal.Code)
	}
}
