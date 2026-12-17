package dockerops

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

func TestSafeResourcePrefixUsesRandomUUIDTail(t *testing.T) {
	got := SafeResourcePrefix("", "lokal", "hello", "01a264be-97a3-711e-84e4-55df073f60cc")
	if got != "lokal-hello-60cc" {
		t.Fatalf("expected lokal-hello-60cc, got %s", got)
	}
	// Immutable persisted prefix must be reused verbatim even if app/project slugs change later.
	reused := SafeResourcePrefix("lokal-hello-60cc", "renamed-proj", "renamed-app", "01a264be-97a3-711e-84e4-55df073f60cc")
	if reused != "lokal-hello-60cc" {
		t.Fatalf("expected persisted prefix lokal-hello-60cc, got %s", reused)
	}
}

func TestBuildDeployRunArgs(t *testing.T) {
	args, err := BuildDeployRunArgs(DeployImageSpec{
		ApplicationID: "01a264b3-b2eb-7808-b490-7bbfcf437475",
		EnvironmentID: "01a264b1-d26b-777c-9789-b3198151a0c9",
		ProjectSlug:   "lokal",
		AppName:       "whoami",
		AppSlug:       "whoami",
		ImageRef:      "docker.io/traefik/whoami:latest",
		ExposedPort:   80,
		BindIP:        "10.0.0.10",
		Limits: &agentv1.ResourceLimits{
			CpuMillicores: 1000,
			MemoryMb:      512,
			PidsLimit:     256,
		},
	}, "lokal-whoami-7475", "/tmp/test.env")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"run -d --name lokal-whoami-7475",
		"--log-driver=json-file",
		"-p 10.0.0.10:0:80",
		"dockhub.managed=true",
		"dockhub.application_id=01a264b3-b2eb-7808-b490-7bbfcf437475",
		"--env-file /tmp/test.env",
		"docker.io/traefik/whoami:latest",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("expected args to contain %q, got: %s", want, joined)
		}
	}
}

func TestBuildComposeOverrideExposeAndPorts(t *testing.T) {
	yaml := `services:
  web:
    image: docker.io/traefik/whoami
    expose:
      - "80"
  api:
    image: nginx:alpine
    ports:
      - "8080"
    expose:
      - "8080"
volumes:
  pgdata:
  shared:
    external: true
`
	override, notes := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML: yaml,
		ProjectName: "lokal-hello-1234",
		AppID:       "app-123",
		EnvID:       "env-456",
		AppName:     "hello",
		BindIP:      "10.0.0.10",
	})
	if len(notes) != 0 {
		t.Fatalf("expected no static container_name notes, got: %+v", notes)
	}
	for _, want := range []string{
		"  web:\n    ports:\n      - \"10.0.0.10:0:80\"\n",
		`dockhub.application_id: "app-123"`,
		`dockhub.owner: "hello"`,
		"networks:\n  default:\n    labels:",
		"volumes:\n  pgdata:\n    labels:",
	} {
		if !strings.Contains(override, want) {
			t.Errorf("expected override to contain %q, got:\n%s", want, override)
		}
	}
	if strings.Contains(override, "container_name:") {
		t.Errorf("expected override NOT to inject container_name when none declared, got:\n%s", override)
	}
	// api already declared ports:, so override must NOT inject a duplicate ports block under api.
	if strings.Contains(override, "10.0.0.10:0:8080") {
		t.Errorf("expected override NOT to inject duplicate port for service with explicit ports:, got:\n%s", override)
	}
	// external volume must NOT get managed volume override.
	if strings.Contains(override, "  shared:") {
		t.Errorf("expected override NOT to label external volume, got:\n%s", override)
	}
}

func TestBuildComposeOverrideWithEnvAndHostNetwork(t *testing.T) {
	yaml := `services:
  grafana:
    image: grafana/grafana:latest
    expose:
      - "${GRAFANA_PORT:-3000}"
  node-exporter:
    image: prom/node-exporter:latest
    network_mode: host
    expose:
      - "9100"
  worker:
    image: busybox:latest
networks:
  default:
    external: true
`
	override, _ := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML: yaml,
		ProjectName: "bot-demo-mon-3489",
		AppID:       "app-999",
		EnvID:       "env-111",
		AppName:     "demo-monitor",
		BindIP:      "10.0.0.10",
		EnvLines:    []string{"OTHER=1"},
	})
	if !strings.Contains(override, "  grafana:\n    ports:\n      - \"10.0.0.10:0:3000\"\n") {
		t.Errorf("expected grafana expose default 3000 bound to mesh IP, got:\n%s", override)
	}
	if strings.Contains(override, "10.0.0.10:0:9100") {
		t.Errorf("expected node-exporter with network_mode: host NOT to receive ports override, got:\n%s", override)
	}
	if strings.Contains(override, "  worker:\n    ports:") {
		t.Errorf("expected worker without ports/expose NOT to publish ports, got:\n%s", override)
	}
	if strings.Contains(override, "networks:\n  default:") {
		t.Errorf("expected external default network NOT to receive labels override, got:\n%s", override)
	}
}

func TestBuildComposeOverrideStaticContainerNames(t *testing.T) {
	yaml := `services:
  demo-monitor:
    image: ghcr.io/acme-org/demo-monitor:latest
    container_name: demo-monitor # literal name matching service
    environment:
      container_name: should-be-ignored
      ports: also-ignored
    labels:
      container_name: label-ignored
      expose: "9999"
    deploy:
      replicas: 1
      container_name: deploy-ignored
  cache:
    image: redis:7-alpine
    container_name: "${REDIS_NAME:-redis-main}"
  hostbot:
    image: busybox:latest
    container_name: host-monitor
    network_mode: host
  isolated:
    image: nginx:alpine
    container_name: custom-net-nginx
    networks:
      - internal
  unresolved:
    image: busybox:latest
    container_name: "${UNSET_NAME}"
  plain:
    image: alpine:latest
networks:
  internal:
`

	// 1. Default OFF: must NOT inject container_name or aliases, and records notes for logging.
	offYAML, offNotes := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML:             yaml,
		ProjectName:             "bot-demo-mon-3489",
		AppID:                   "app-1",
		EnvID:                   "env-1",
		AppName:                 "demo-monitor-stacks",
		BindIP:                  "100.64.0.10",
		NamespaceContainerNames: false,
	})
	if strings.Contains(offYAML, "container_name:") {
		t.Errorf("expected OFF mode NOT to inject container_name, got:\n%s", offYAML)
	}
	if strings.Contains(offYAML, "aliases:") {
		t.Errorf("expected OFF mode NOT to inject network aliases, got:\n%s", offYAML)
	}
	if strings.Contains(offYAML, "100.64.0.10:0:9999") {
		t.Errorf("expected nested labels.expose NOT to trigger port publishing, got:\n%s", offYAML)
	}
	if len(offNotes) != 5 {
		t.Fatalf("expected 5 static container_name notes in OFF mode, got %d: %+v", len(offNotes), offNotes)
	}
	for _, n := range offNotes {
		if n.Namespaced {
			t.Errorf("expected note.Namespaced=false in OFF mode, got %+v", n)
		}
	}

	// 2. Enabled ON: namespaces static container_name, adds alias ONLY for cache (default network & orig != service).
	onYAML, onNotes := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML:             yaml,
		ProjectName:             "bot-demo-mon-3489",
		AppID:                   "app-1",
		EnvID:                   "env-1",
		AppName:                 "demo-monitor-stacks",
		BindIP:                  "100.64.0.10",
		EnvLines:                []string{"REDIS_NAME=redis-staging"},
		NamespaceContainerNames: true,
	})
	for _, want := range []string{
		"  demo-monitor:\n    container_name: \"bot-demo-mon-3489-demo-monitor\"\n    labels:",
		`dockhub.original_container_name: "demo-monitor"`,
		"  cache:\n    container_name: \"bot-demo-mon-3489-redis-staging\"\n    networks:\n      default:\n        aliases:\n          - \"redis-staging\"\n",
		"  hostbot:\n    container_name: \"bot-demo-mon-3489-host-monitor\"\n    labels:",
		"  isolated:\n    container_name: \"bot-demo-mon-3489-custom-net-nginx\"\n    labels:",
		"  unresolved:\n    container_name: \"bot-demo-mon-3489-unresolved\"\n    labels:",
		"  plain:\n    labels:",
	} {
		if !strings.Contains(onYAML, want) {
			t.Errorf("expected ON override to contain %q, got:\n%s", want, onYAML)
		}
	}
	for _, forbidden := range []string{"should-be-ignored", "label-ignored", "deploy-ignored"} {
		if strings.Contains(onYAML, forbidden) {
			t.Errorf("nested key %q must not override service container_name:\n%s", forbidden, onYAML)
		}
	}
	if len(onNotes) != 5 {
		t.Fatalf("expected 5 notes in ON mode, got %d", len(onNotes))
	}
	if !onNotes[1].AliasPreserved || onNotes[1].OriginalName != "redis-staging" {
		t.Errorf("expected cache alias preserved for redis-staging, got %+v", onNotes[1])
	}
	if !onNotes[2].AliasSkipped || !onNotes[3].AliasSkipped {
		t.Errorf("expected hostbot and isolated to mark AliasSkipped=true, got %+v / %+v", onNotes[2], onNotes[3])
	}
}

func TestExtractFirstBoundPortAndMemUsage(t *testing.T) {
	if got := ExtractFirstBoundPort([]string{"10.0.0.10:32768->80/tcp"}); got != 32768 {
		t.Fatalf("expected 32768, got %d", got)
	}
	if got := ExtractFirstBoundPort([]string{"80/tcp", "0.0.0.0:49152->8080/tcp"}); got != 49152 {
		t.Fatalf("expected 49152, got %d", got)
	}
	if got := ExtractFirstBoundPort([]string{"80/tcp"}); got != 0 {
		t.Fatalf("expected 0, got %d", got)
	}
	used, lim := parseDockerMemUsageMB("128MiB / 2GiB")
	if used != 128 || lim != 2048 {
		t.Fatalf("expected 128/2048, got %d/%d", used, lim)
	}
}

func TestBuildComposeOverrideFallbackExposedPortAndInlineComments(t *testing.T) {
	yaml := `services: # monitor stack
  demo-monitor: # main service
    build: .
    restart: unless-stopped
`
	override, _ := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML: yaml,
		ProjectName: "proj-demo-mon-3489",
		AppID:       "app-mon",
		EnvID:       "env-demo",
		AppName:     "demo-monitor-stacks",
		AppSlug:     "demo-monitor",
		BindIP:      "100.64.0.10",
		ExposedPort: 8080,
	})
	wantPort := "  demo-monitor:\n    ports:\n      - \"100.64.0.10:0:8080\"\n"
	if !strings.Contains(override, wantPort) {
		t.Fatalf("expected fallback exposed_port override %q, got:\n%s", wantPort, override)
	}

	// Verify blue-green eligibility: stateless stack without static container_name/ports/volumes qualifies.
	svcs, vols, _ := parseComposeTopology(yaml, nil)
	if !canBlueGreenCompose(svcs, vols) {
		t.Fatalf("expected stateless compose stack to qualify for blue-green rollout")
	}

	// Stack with volumes or static container_name must fall back to safe in-place recreate.
	statefulYAML := `services:
  db:
    image: postgres:17
    volumes:
      - pgdata:/var/lib/postgresql/data
volumes:
  pgdata:
`
	svcs2, vols2, _ := parseComposeTopology(statefulYAML, nil)
	if canBlueGreenCompose(svcs2, vols2) {
		t.Fatalf("expected stateful compose stack NOT to qualify for blue-green rollout")
	}
}

func TestBuildComposeOverrideMultiPortMinIOAndVolumeSizes(t *testing.T) {
	minioYAML := `services:
  minio:
    image: minio/minio:latest
    expose:
      # port 9000 serves the S3 API
      # port 9001 serves the web console
      - 9000
      - 9001
`
	override, _ := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML: minioYAML,
		ProjectName: "infra-minio-1a2b",
		AppID:       "app-minio",
		EnvID:       "env-prod",
		AppName:     "minio",
		AppSlug:     "minio",
		BindIP:      "100.64.0.10",
		ExposedPort: 9000,
	})
	for _, want := range []string{
		`- "100.64.0.10:0:9000"`,
		`- "100.64.0.10:0:9001"`,
	} {
		if !strings.Contains(override, want) {
			t.Fatalf("expected MinIO override to publish %q, got:\n%s", want, override)
		}
	}

	dfJSON := []byte(`{"Volumes":[{"Name":"pgdata","Size":"142.5MB"},{"Name":"tiny","Size":"12.4kB"},{"Name":"huge","Size":"1.5GB"}]}`)
	sizes := parseSystemDfVolumeSizes(dfJSON)
	if sizes["pgdata"] != 142500000 {
		t.Fatalf("expected 142500000 bytes for pgdata, got %d", sizes["pgdata"])
	}
	if sizes["tiny"] != 12400 {
		t.Fatalf("expected 12400 bytes for tiny, got %d", sizes["tiny"])
	}
	if sizes["huge"] != 1500000000 {
		t.Fatalf("expected 1500000000 bytes for huge, got %d", sizes["huge"])
	}
}

func TestBuildDeployRunArgsStartCommand(t *testing.T) {
	baseSpec := DeployImageSpec{
		ApplicationID: "app-1",
		AppName:       "frontend",
		ImageRef:      "dockhub/frontend:abc1234",
		ExposedPort:   8080,
		BindIP:        "100.64.0.10",
	}

	cases := []struct {
		name     string
		startCmd string
		wantTail []string
	}{
		{
			name:     "empty keeps image CMD",
			startCmd: "",
			wantTail: []string{"dockhub/frontend:abc1234"},
		},
		{
			name:     "whitespace keeps image CMD",
			startCmd: "   \t\n  ",
			wantTail: []string{"dockhub/frontend:abc1234"},
		},
		{
			name:     "custom start command overrides CMD via in-container sh -c",
			startCmd: "serve -s build -l 8080",
			wantTail: []string{"dockhub/frontend:abc1234", "sh", "-c", "serve -s build -l 8080"},
		},
		{
			name:     "trimmed start command preserves shell args and env vars",
			startCmd: "  gunicorn -b 0.0.0.0:$PORT 'app:create_app()'  ",
			wantTail: []string{"dockhub/frontend:abc1234", "sh", "-c", "gunicorn -b 0.0.0.0:$PORT 'app:create_app()'"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			spec := baseSpec
			spec.StartCommand = tc.startCmd
			args, err := BuildDeployRunArgs(spec, "proj-frontend-1234", "")
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(args) < len(tc.wantTail) {
				t.Fatalf("args too short: %v", args)
			}
			gotTail := args[len(args)-len(tc.wantTail):]
			for i := range tc.wantTail {
				if gotTail[i] != tc.wantTail[i] {
					t.Fatalf("tail[%d]: want %q, got %q (full args: %v)", i, tc.wantTail[i], gotTail[i], args)
				}
			}
		})
	}
}

type stubDockerExecutor struct {
	mu      sync.Mutex
	calls   [][]string
	handler func(args []string) ([]byte, []byte, error)
}

func (s *stubDockerExecutor) Run(_ context.Context, _ string, args []string) ([]byte, []byte, error) {
	s.mu.Lock()
	cp := append([]string(nil), args...)
	s.calls = append(s.calls, cp)
	s.mu.Unlock()
	if s.handler != nil {
		return s.handler(cp)
	}
	return nil, nil, nil
}

func (s *stubDockerExecutor) recordedCalls() [][]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([][]string, len(s.calls))
	copy(out, s.calls)
	return out
}

func inspectJSON(id, name, status string, boundPort int) []byte {
	portsBlock := `{}`
	if boundPort > 0 {
		portsBlock = fmt.Sprintf(`{"8080/tcp":[{"HostIp":"127.0.0.1","HostPort":"%d"}]}`, boundPort)
	}
	return []byte(fmt.Sprintf(
		`[{"Id":"%s","Name":"/%s","Config":{"Labels":{}},"State":{"Status":"%s"},"HostConfig":{"NetworkMode":"bridge"},"NetworkSettings":{"Ports":%s}}]`,
		id, name, status, portsBlock,
	))
}

func parseTestServerAddr(t *testing.T, rawURL string) (string, int) {
	t.Helper()
	u, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse server url %q: %v", rawURL, err)
	}
	host, portStr, err := net.SplitHostPort(u.Host)
	if err != nil {
		t.Fatalf("split host port %q: %v", u.Host, err)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		t.Fatalf("parse port %q: %v", portStr, err)
	}
	return host, port
}

func freeClosedPort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("allocate ephemeral port: %v", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()
	return port
}

func TestWaitContainerReadyEnforcement(t *testing.T) {
	t.Run("HTTP readiness table", func(t *testing.T) {
		var warmupHits atomic.Int32
		cases := []struct {
			name        string
			healthPath  string
			handler     http.HandlerFunc
			wantErr     bool
			wantErrPart string
		}{
			{
				name:       "200 OK passes",
				healthPath: "/up",
				handler: func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path != "/up" {
						w.WriteHeader(http.StatusNotFound)
						return
					}
					w.WriteHeader(http.StatusOK)
				},
				wantErr: false,
			},
			{
				name:       "302 redirect counts as ready without following",
				healthPath: "/",
				handler: func(w http.ResponseWriter, _ *http.Request) {
					w.Header().Set("Location", "https://unreachable.invalid/login")
					w.WriteHeader(http.StatusFound)
				},
				wantErr: false,
			},
			{
				name:       "warms up from 503 to 200 within timeout",
				healthPath: "/healthz",
				handler: func(w http.ResponseWriter, _ *http.Request) {
					if warmupHits.Add(1) < 3 {
						w.WriteHeader(http.StatusServiceUnavailable)
						return
					}
					w.WriteHeader(http.StatusOK)
				},
				wantErr: false,
			},
			{
				name:       "persistent 502 fails rollout",
				healthPath: "/health",
				handler: func(w http.ResponseWriter, _ *http.Request) {
					w.WriteHeader(http.StatusBadGateway)
				},
				wantErr:     true,
				wantErrPart: "HTTP 502",
			},
			{
				name:       "persistent 404 fails rollout",
				healthPath: "/up",
				handler: func(w http.ResponseWriter, _ *http.Request) {
					w.WriteHeader(http.StatusNotFound)
				},
				wantErr:     true,
				wantErrPart: "HTTP 404",
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				srv := httptest.NewServer(tc.handler)
				defer srv.Close()
				host, port := parseTestServerAddr(t, srv.URL)

				execStub := &stubDockerExecutor{
					handler: func(args []string) ([]byte, []byte, error) {
						if len(args) >= 1 && args[0] == "inspect" {
							return inspectJSON("ctr-1", "app-1", "running", port), nil, nil
						}
						return nil, nil, nil
					},
				}
				rt := NewRuntime(execStub)
				var logs []string
				err := rt.waitContainerReady(
					context.Background(),
					"ctr-1",
					host,
					port,
					tc.healthPath,
					ReadinessOptions{
						Timeout:      250 * time.Millisecond,
						ProbeTimeout: 100 * time.Millisecond,
						PollInterval: 20 * time.Millisecond,
					},
					func(line string) { logs = append(logs, line) },
				)
				if tc.wantErr {
					if err == nil {
						t.Fatalf("expected error, got nil (logs: %v)", logs)
					}
					if tc.wantErrPart != "" && !strings.Contains(err.Error(), tc.wantErrPart) {
						t.Fatalf("expected error containing %q, got %q", tc.wantErrPart, err.Error())
					}
				} else if err != nil {
					t.Fatalf("expected nil error, got %v (logs: %v)", err, logs)
				}
			})
		}
	})

	t.Run("TCP readiness succeeds on open port and fails on closed port", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("listen tcp: %v", err)
		}
		defer func() { _ = ln.Close() }()
		go func() {
			for {
				conn, aErr := ln.Accept()
				if aErr != nil {
					return
				}
				_ = conn.Close()
			}
		}()
		openPort := ln.Addr().(*net.TCPAddr).Port

		execStub := &stubDockerExecutor{
			handler: func(_ []string) ([]byte, []byte, error) {
				return inspectJSON("ctr-tcp", "app-tcp", "running", openPort), nil, nil
			},
		}
		rt := NewRuntime(execStub)
		if err := rt.waitContainerReady(
			context.Background(),
			"ctr-tcp",
			"127.0.0.1",
			openPort,
			"",
			ReadinessOptions{Timeout: 300 * time.Millisecond, ProbeTimeout: 100 * time.Millisecond, PollInterval: 20 * time.Millisecond},
			nil,
		); err != nil {
			t.Fatalf("expected TCP check to pass on open port, got %v", err)
		}

		closedPort := freeClosedPort(t)
		execClosed := &stubDockerExecutor{
			handler: func(_ []string) ([]byte, []byte, error) {
				return inspectJSON("ctr-closed", "app-closed", "running", closedPort), nil, nil
			},
		}
		rtClosed := NewRuntime(execClosed)
		err = rtClosed.waitContainerReady(
			context.Background(),
			"ctr-closed",
			"127.0.0.1",
			closedPort,
			"",
			ReadinessOptions{Timeout: 180 * time.Millisecond, ProbeTimeout: 80 * time.Millisecond, PollInterval: 20 * time.Millisecond},
			nil,
		)
		if err == nil {
			t.Fatalf("expected TCP check on closed port to fail rollout, got nil")
		}
		if !strings.Contains(err.Error(), "TCP connect") {
			t.Fatalf("expected TCP connect failure error, got %q", err.Error())
		}
	})

	t.Run("worker container without bound port succeeds when running", func(t *testing.T) {
		execStub := &stubDockerExecutor{
			handler: func(_ []string) ([]byte, []byte, error) {
				return inspectJSON("ctr-worker", "queue-worker", "running", 0), nil, nil
			},
		}
		rt := NewRuntime(execStub)
		if err := rt.waitContainerReady(
			context.Background(),
			"ctr-worker",
			"127.0.0.1",
			0,
			"/up",
			ReadinessOptions{Timeout: 200 * time.Millisecond, PollInterval: 20 * time.Millisecond},
			nil,
		); err != nil {
			t.Fatalf("expected portless worker container to pass when running, got %v", err)
		}
	})

	t.Run("exited container fails immediately", func(t *testing.T) {
		execStub := &stubDockerExecutor{
			handler: func(_ []string) ([]byte, []byte, error) {
				return inspectJSON("ctr-dead", "crash-app", "exited", 0), nil, nil
			},
		}
		rt := NewRuntime(execStub)
		err := rt.waitContainerReady(
			context.Background(),
			"ctr-dead",
			"127.0.0.1",
			8080,
			"/up",
			ReadinessOptions{Timeout: 5 * time.Second, PollInterval: 20 * time.Millisecond},
			nil,
		)
		if err == nil || !strings.Contains(err.Error(), "exited during rollout") {
			t.Fatalf("expected exited error, got %v", err)
		}
	})

	t.Run("respects context cancellation", func(t *testing.T) {
		closedPort := freeClosedPort(t)
		execStub := &stubDockerExecutor{
			handler: func(_ []string) ([]byte, []byte, error) {
				return inspectJSON("ctr-cancel", "cancel-app", "running", closedPort), nil, nil
			},
		}
		rt := NewRuntime(execStub)
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Millisecond)
		defer cancel()
		err := rt.waitContainerReady(
			ctx,
			"ctr-cancel",
			"127.0.0.1",
			closedPort,
			"",
			ReadinessOptions{Timeout: 30 * time.Second, ProbeTimeout: 50 * time.Millisecond, PollInterval: 20 * time.Millisecond},
			nil,
		)
		if err == nil {
			t.Fatalf("expected context deadline error, got nil")
		}
	})
}

func TestDeployImageContainerCleansUpFailedCandidateAndPreservesPrevious(t *testing.T) {
	closedPort := freeClosedPort(t)
	execStub := &stubDockerExecutor{
		handler: func(args []string) ([]byte, []byte, error) {
			if len(args) == 0 {
				return nil, nil, nil
			}
			switch args[0] {
			case "image":
				return []byte("sha256:abc123"), nil, nil
			case "ps":
				// Simulate an already-running previous release container.
				return []byte("prev-live-ctr\n"), nil, nil
			case "run":
				return []byte("cand-fail-ctr\n"), nil, nil
			case "inspect":
				return inspectJSON("cand-fail-ctr", "proj-web-cand", "running", closedPort), nil, nil
			case "rm":
				return []byte("ok"), nil, nil
			default:
				return nil, nil, nil
			}
		},
	}

	rt := NewRuntime(execStub)
	var logs []string
	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()

	res, err := rt.DeployImageContainer(ctx, DeployImageSpec{
		DeploymentID:          "01950000-0000-7000-8000-00000000cafe",
		ApplicationID:         "app-123",
		ProjectSlug:           "proj",
		AppName:               "web",
		AppSlug:               "web",
		ImageRef:              "dockhub/web:v2",
		SkipPull:              true,
		ExposedPort:           8080,
		BindIP:                "127.0.0.1",
		StartCommand:          "serve -s build -l 8080",
		ReadinessTimeoutSec:   1,
		HealthCheckTimeoutSec: 1,
	}, func(line string) {
		logs = append(logs, line)
	})
	if err == nil || res != nil {
		t.Fatalf("expected failed rollout, got res=%+v err=%v", res, err)
	}

	var sawRunWithCmd, sawCandidateCleanup, sawPreviousTouched bool
	for _, call := range execStub.recordedCalls() {
		joined := strings.Join(call, " ")
		if len(call) >= 4 && call[0] == "run" &&
			call[len(call)-3] == "sh" && call[len(call)-2] == "-c" && call[len(call)-1] == "serve -s build -l 8080" {
			sawRunWithCmd = true
		}
		if len(call) >= 3 && call[0] == "rm" && call[1] == "-f" && call[2] == "cand-fail-ctr" {
			sawCandidateCleanup = true
		}
		if (call[0] == "rm" || call[0] == "stop") && strings.Contains(joined, "prev-live-ctr") {
			sawPreviousTouched = true
		}
	}
	if !sawRunWithCmd {
		t.Fatalf("expected docker run to pass custom start command via sh -c, calls=%v", execStub.recordedCalls())
	}
	if !sawCandidateCleanup {
		t.Fatalf("expected failed candidate container to be removed via docker rm -f, calls=%v", execStub.recordedCalls())
	}
	if sawPreviousTouched {
		t.Fatalf("previous live container must NOT be stopped or removed on candidate failure, calls=%v", execStub.recordedCalls())
	}
	joinedLogs := strings.Join(logs, "\n")
	if !strings.Contains(joinedLogs, "keeping previous release online") {
		t.Fatalf("expected log indicating previous release stays online, got:\n%s", joinedLogs)
	}
}

func TestFormatHostPortBindStandaloneBridgeAndMesh(t *testing.T) {
	t.Parallel()

	cases := []struct {
		bindIP string
		port   int
		want   string
	}{
		{"172.17.0.1", 8080, "172.17.0.1:0:8080"},
		{"100.64.0.10", 3000, "100.64.0.10:0:3000"},
		{"fd7a:115c:a1e0::1", 80, "[fd7a:115c:a1e0::1]:0:80"},
		{"[fd7a:115c:a1e0::1]", 443, "[fd7a:115c:a1e0::1]:0:443"},
		{"", 80, "0:80"},
		{"-evil", 80, "0:80"},
	}

	for _, tc := range cases {
		if got := FormatHostPortBind(tc.bindIP, tc.port); got != tc.want {
			t.Fatalf("FormatHostPortBind(%q, %d) = %q, want %q", tc.bindIP, tc.port, got, tc.want)
		}
	}

	args, err := BuildDeployRunArgs(DeployImageSpec{
		ApplicationID: "app-standalone-1",
		AppName:       "hello",
		ImageRef:      "nginx:alpine",
		ExposedPort:   80,
		BindIP:        "172.17.0.1",
	}, "proj-hello-1234", "")
	if err != nil {
		t.Fatalf("BuildDeployRunArgs failed: %v", err)
	}
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-p 172.17.0.1:0:80") {
		t.Fatalf("expected standalone bridge gateway port bind in args, got: %s", joined)
	}

	overrideYAML, _ := BuildComposeOverride(ComposeOverrideOptions{
		ComposeYAML: "services:\n  web:\n    image: nginx:alpine\n    expose:\n      - 8080\n",
		ProjectName: "proj-hello-1234",
		AppID:       "app-standalone-1",
		AppName:     "hello",
		BindIP:      "172.17.0.1",
		ExposedPort: 8080,
	})
	if !strings.Contains(overrideYAML, `"172.17.0.1:0:8080"`) {
		t.Fatalf("expected Compose override to bind to Docker bridge gateway 172.17.0.1, got:\n%s", overrideYAML)
	}
}
