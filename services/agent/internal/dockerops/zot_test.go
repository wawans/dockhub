package dockerops

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestDeployManagedRegistryRejectsUnknownDriver(t *testing.T) {
	if _, err := DeployManagedRegistry(context.Background(), DeployRegistrySpec{Driver: ""}, nil); err == nil {
		t.Fatalf("expected empty driver to fail")
	}
	if _, err := DeployManagedRegistry(context.Background(), DeployRegistrySpec{Driver: "unknown-engine"}, nil); err == nil || !strings.Contains(err.Error(), "unsupported registry driver") {
		t.Fatalf("expected unsupported driver error, got: %v", err)
	}
}

func TestZotResourceNamesAndImageRef(t *testing.T) {
	cName, vName, suffix := ZotResourceNames("01a264be-97a3-711e-84e4-55df073f60cc")
	if cName != "dockhub-zot-60cc" || vName != "dockhub-zot-60cc-data" || suffix != "60cc" {
		t.Fatalf("unexpected zot names: c=%q v=%q s=%q", cName, vName, suffix)
	}
	if got := ZotImageRef("amd64"); got != "ghcr.io/project-zot/zot-minimal-linux-amd64:latest" {
		t.Fatalf("unexpected amd64 image: %q", got)
	}
	if got := ZotImageRef("arm64"); got != "ghcr.io/project-zot/zot-minimal-linux-arm64:latest" {
		t.Fatalf("unexpected arm64 image: %q", got)
	}
}

func TestBuildZotConfigAndRunArgs(t *testing.T) {
	cfgBytes, err := BuildZotConfigJSON(true, false)
	if err != nil {
		t.Fatalf("BuildZotConfigJSON failed: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(cfgBytes, &parsed); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if !strings.Contains(string(cfgBytes), "/etc/zot/htpasswd") {
		t.Fatalf("expected htpasswd path in config: %s", string(cfgBytes))
	}

	// Reject wildcard 0.0.0.0 bind
	if _, err := BuildZotRunArgs(DeployZotSpec{BindIP: "0.0.0.0", Port: 5000}, "c", "v", "/tmp/cfg", "img"); err == nil {
		t.Fatalf("expected 0.0.0.0 bind to be rejected")
	}

	args, err := BuildZotRunArgs(DeployZotSpec{
		RegistryID:   "01a264be-97a3-711e-84e4-55df073f60cc",
		RegistryName: "Cluster Zot",
		BindIP:       "100.64.0.10",
		Port:         5000,
	}, "dockhub-zot-60cc", "dockhub-zot-60cc-data", "/var/lib/dockhub/zot/60cc", "ghcr.io/project-zot/zot-minimal-linux-amd64:latest")
	if err != nil {
		t.Fatalf("BuildZotRunArgs failed: %v", err)
	}
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"--name dockhub-zot-60cc",
		"-p 100.64.0.10:5000:5000",
		"-v dockhub-zot-60cc-data:/var/lib/registry",
		"-v /var/lib/dockhub/zot/60cc:/etc/zot:ro",
		"--label dockhub.managed=true",
		"--label dockhub.registry_id=01a264be-97a3-711e-84e4-55df073f60cc",
		"serve /etc/zot/config.json",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected %q in args: %s", want, joined)
		}
	}
}
