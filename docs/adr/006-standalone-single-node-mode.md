# ADR-006: Optional Standalone Single-Node Install Mode & Non-Breaking Mesh Upgrade Path

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Dockhub's canonical production topology separates the Control Plane VPS from dedicated Worker (`runtime`) and Build (`builder`) servers connected over a private mesh (Tailscale, Headscale, or Custom WireGuard — see [ADR-002](002-ingress-and-mesh-network.md) and [ADR-003](003-role-based-build-and-retention.md)).

However, many self-hosted operators and teams evaluating Dockhub start with a **single VPS** and do not yet have a mesh VPN configured. Previously, installing the Control Plane produced an empty panel with zero enrolled nodes: users had to configure a mesh network and enroll a second machine (or manually install `dockhub-agent`) before deploying their first application. In addition, running `dockhub-agent` on the Control Plane host exposed Dockhub's own system containers (`dockhub-api-1`, `dockhub-postgres-1`, etc.) as unmanaged adoptable containers in the UI.

## Decision

1. **Opt-In Standalone Mode (`install-manager.sh --standalone`):**
   - `deploy/install-manager.sh` supports `--standalone`, `DOCKHUB_STANDALONE=1` (unattended), and an interactive default-No prompt (`Also run apps on this server? [y/N]`). Non-standalone installs remain unchanged.
   - In standalone mode, `CONTROL_PLANE_MESH_IP` is optional: if a private mesh interface (`tailscale0` or `wg*`) already exists, the installer offers to use it (making the host multi-node ready from day 1); otherwise it binds `dockhub-hub` to `127.0.0.1:9443` with no mesh VPN prerequisite.
   - After starting the Control Plane stack and bootstrapping the first Super Admin, the installer generates a single-use enrollment token via a sanctioned host-only Artisan command (`php artisan dockhub:create-enrollment-token --roles=runtime,builder --max-concurrent-builds=1 --control-plane` — never a public HTTP route), installs the SHA-256-verified `dockhub-agent` binary, and enrolls the local host with `hub_addr=127.0.0.1:9443` (already covered by the Hub server certificate SAN) and `is_control_plane=true`. Re-runs are idempotent.
   - Because builds and runtimes share the same host, no container registry is required (`skip_pull=true` on single-node builds), `max_concurrent_builds` defaults to `1`, and the installer emits a non-blocking warning on hosts with `< 4 GB` RAM.

2. **Private Local Routing Without Loopback Exposure:**
   - Traefik runs inside a container and cannot reach application ports bound to the host's `127.0.0.1`.
   - When no mesh IP is configured, the standalone local node's `private_ip` is set to the Docker bridge gateway (auto-detected via `docker network inspect bridge`, typically `172.17.0.1`). Application containers publish ephemeral ports exclusively on `<bridge_gateway>:0:<port>`, which Traefik reaches locally without ever exposing app ports on `0.0.0.0`.

3. **System Container Protection (`dockhub.system=true`):**
   - All Control Plane Compose services in `deploy/docker-compose.prod.yml` and `docker-compose.dev.yml` carry `dockhub.system=true`.
   - Inventory ingestion classifies them as protected system containers (`is_system=true`). The API refuses `adopt`, `resize`, `update`, and lifecycle actions (`start`/`pause`/`unpause`/`stop`/`restart`/`remove`) with `403 Forbidden`, and the Containers UI hides them by default (with a read-only "Show system" toggle that locks all mutating actions).

4. **Why Architectural Invariant #4 ("Control Plane Stays Clean") Is Respected:**
   - Invariant #4 explicitly governs **multi-node clusters** ("Never run application builds or store Zot registry image layers on the Control Plane in multi-node clusters"; see [ADR-003](003-role-based-build-and-retention.md)).
   - Single-node standalone mode is a deliberate Day-1 on-ramp. The local node is visibly marked with a **Control plane** badge in the Nodes UI. As soon as a second server joins the cluster while the control-plane node still holds the `builder` role, the UI displays a non-blocking banner recommending moving the build role off the control plane.
   - `dockhub server update` detects standalone mode (`DOCKHUB_STANDALONE=1` or co-located `dockhub-agent.service`) and updates the local `dockhub-agent` binary alongside Control Plane containers.

5. **Non-Breaking Standalone → Multi-Node Upgrade Path (`dockhub server enable-mesh`):**
   - `deploy/docker-compose.prod.yml` publishes `hub:9443` on both `127.0.0.1:9443:9443` and `${CONTROL_PLANE_MESH_IP:-127.0.0.1}:9443:9443` (Docker Compose deduplicates when `CONTROL_PLANE_MESH_IP=127.0.0.1`). Neither binding ever exposes `:9443` publicly.
   - When a standalone operator later installs Tailscale, Headscale, or WireGuard and wants to add remote servers, they run one command on the Control Plane host:
     ```bash
     sudo dockhub server enable-mesh --mesh-ip <private-mesh-ip>
     ```
   - This single command:
     1. Validates `<private-mesh-ip>` is a non-public, non-loopback private/mesh IP assigned to a non-Docker local interface.
     2. Re-issues `/opt/dockhub/certs/hub.crt` + `hub.key` signed by the **existing Internal CA** (leaving `ca.crt`/`ca.key` unchanged so the local agent's mTLS trust and client certificate remain valid) with SANs `DNS:hub, DNS:localhost, IP:127.0.0.1, IP:<mesh-ip>`.
     3. Updates `CONTROL_PLANE_MESH_IP` in `/opt/dockhub/.env` (`0600`) and recreates `hub` and `api` so `:9443` listens on both `127.0.0.1` and `<mesh-ip>`.
     4. Runs `php artisan dockhub:enable-mesh` inside `api` to update `instance_settings.hub_mesh_addr` and the local control-plane node's `private_ip`, and lists any running apps still bound to the old bridge gateway IP that should be redeployed for cross-node reachability.
   - The local agent keeps using `127.0.0.1:9443` permanently (same CA, `127.0.0.1` SAN preserved, `127.0.0.1:9443` still published) and reconnects automatically after `hub` recreates.
   - `TraefikDynamicConfigBuilder` preserves the specific bound `host_ip` (e.g., `172.17.0.1`) on the control-plane node for already-running containers so existing HTTP routes suffer zero 502 downtime between `enable-mesh` and app redeploy.
   - Until `enable-mesh` is run, the Nodes UI **Add Server** modal detects that `hub_mesh_addr` is on loopback and instructs the operator to run `sudo dockhub server enable-mesh --mesh-ip <your-mesh-ip>` instead of generating a broken `127.0.0.1:9443` command.

## Consequences

- **Positive:** One VPS + one command (`install-manager.sh --standalone`) yields a working Dockhub panel ready to deploy Git, image, and Compose apps immediately; zero mesh VPN friction for Day 1; seamless, zero-reinstall, zero-downtime scale-out to multi-node clusters via `dockhub server enable-mesh`; Control Plane containers are protected against accidental modification or deletion.
- **Trade-off:** Standalone hosts share CPU, RAM, and disk between the Control Plane and user builds/apps (mitigated by `max_concurrent_builds=1`, the `< 4 GB` RAM installer warning, and the multi-node UI banner prompting operators to move builds off the control plane once a second server is added).
