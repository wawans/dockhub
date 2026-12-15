package dockerops

import (
	"strings"
	"testing"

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
