package dockerops

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	agentv1 "github.com/wawans/dockhub/services/agent/pkg/protocol/agentv1"
)

// TestZotTLSEndToEnd deploys a real Managed Zot over HTTPS and pushes/pulls through the
// local Docker daemon using only the internal CA trust installed by EnsureRegistryCA.
//
// Opt-in (needs root + Docker + network):
//
//	DOCKHUB_ZOT_TLS_E2E=1 DOCKHUB_E2E_CA=ca.crt DOCKHUB_E2E_CERT=tls.crt DOCKHUB_E2E_KEY=tls.key \
//	DOCKHUB_E2E_BIND=127.0.0.1 DOCKHUB_E2E_PORT=55443 DOCKHUB_E2E_HTPASSWD_HASH='$2y$...' \
//	DOCKHUB_E2E_PASSWORD=secret go test -run TestZotTLSEndToEnd ./internal/dockerops/
func TestZotTLSEndToEnd(t *testing.T) {
	if os.Getenv("DOCKHUB_ZOT_TLS_E2E") != "1" {
		t.Skip("set DOCKHUB_ZOT_TLS_E2E=1 to run the real Zot TLS end-to-end test")
	}
	read := func(env string) string {
		b, err := os.ReadFile(os.Getenv(env))
		if err != nil {
			t.Fatalf("read %s: %v", env, err)
		}
		return string(b)
	}
	bind := os.Getenv("DOCKHUB_E2E_BIND")
	port := 55443
	spec := DeployZotSpec{
		RegistryID:   "e2e0-tls0-zot0-0e2e",
		RegistryName: "zot-tls-e2e",
		BindIP:       bind,
		Port:         port,
		Username:     "dockhub-internal",
		HtpasswdHash: os.Getenv("DOCKHUB_E2E_HTPASSWD_HASH"),
		ConfigDir:    t.TempDir(),
		TLSCertPEM:   read("DOCKHUB_E2E_CERT"),
		TLSKeyPEM:    read("DOCKHUB_E2E_KEY"),
		CACertPEM:    read("DOCKHUB_E2E_CA"),
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()

	containerName, volumeName, _ := ZotResourceNames(spec.RegistryID)
	regHost := bind + ":55443"
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "-f", containerName).Run()
		_ = exec.Command("docker", "volume", "rm", volumeName).Run()
		_ = exec.Command("docker", "rmi", regHost+"/e2e/busybox:tls").Run()
		_ = os.RemoveAll(filepath.Join(DockerCertsDir, regHost))
	})

	res, err := DeployZotRegistry(ctx, spec, func(l string) { t.Log(l) })
	if err != nil {
		t.Fatalf("deploy zot with TLS: %v", err)
	}
	if !strings.HasPrefix(res.RegistryURL, "https://") {
		t.Fatalf("expected https registry URL, got %s", res.RegistryURL)
	}

	// Push through the daemon with ephemeral auth (exercises EnsureRegistryCA + docker login).
	authEnv, cleanup, err := PrepareEphemeralDockerAuth(ctx, "docker", &agentv1.RegistryAuth{
		RegistryUrl: res.RegistryURL,
		Username:    "dockhub-internal",
		Password:    os.Getenv("DOCKHUB_E2E_PASSWORD"),
	}, spec.CACertPEM, nil)
	if err != nil {
		t.Fatalf("docker login over TLS: %v", err)
	}
	defer cleanup()

	run := func(args ...string) {
		cmd := exec.CommandContext(ctx, "docker", args...)
		cmd.Env = append(os.Environ(), authEnv...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("docker %v: %v\n%s", args, err, out)
		}
	}
	run("pull", "busybox:latest")
	run("tag", "busybox:latest", regHost+"/e2e/busybox:tls")
	run("push", regHost+"/e2e/busybox:tls")
	run("rmi", regHost+"/e2e/busybox:tls")
	run("pull", regHost+"/e2e/busybox:tls")
}
