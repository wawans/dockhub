# Dockhub — System Architecture Specification

## 1. Overview & Goals
**Dockhub** is a self-hosted, multi-server Docker control plane designed to deliver a cohesive developer and operator experience across private server pools without requiring Kubernetes or mandatory Docker Swarm.

Core design objectives:
1. **Clean Separation of Control Plane and Runtime:** The Control Plane manages state, auth, scheduling, ingress routing, and observability, while Worker and Build nodes execute workloads and builds.
2. **Agent-First Private Mesh Clustering:** Nodes communicate with the Control Plane over private overlay networks (Tailscale, Headscale, or Custom WireGuard/LAN) via an outbound persistent Go agent (`dockhub-agent`).
3. **Workload Flexibility:** Support **Framework-First** Git deployments (Laravel First-Class Preset + Railpack), **Dockerfile / Prebuilt Images**, and **Docker Compose Stacks** (including adopting pre-existing containers/stacks).
4. **Migration-Friendly Backend Boundary:** Control Plane API is a headless **Laravel 13** OpenAPI 3.1 service paired with a standalone **React 19 / TypeScript SPA** and a Go **Agent Hub (`dockhub-hub`)**, allowing future backend replacement with Go without rewriting the frontend or agent.
5. **Production Resilience:** Atomic streaming database backups, Restic volume snapshots, strict image retention caps, 2-layer disk quota enforcement, automatic secret redaction, future-proof Multi-Node HA/LB placements, and a 6-step Web UI self-updater with automatic rollback.

---

## 2. High-Level Topology

```text
                           [ Internet / Users ]
                                    │
                  Cloudflare DNS (Wildcard & Custom Domains)
                    A  *.domain.com ──► IP_CONTROL_PLANE
                                    │
                  ┌─────────────────▼─────────────────┐
                  │   CONTROL PLANE (Public IP)       │
                  │   Firewall: ONLY 80/tcp & 443/tcp │
                  │                                   │
                  │  ┌─────────────────────────────┐  │
                  │  │ Traefik v3 (1-Hop Edge)     │  │
                  │  │ • Wildcard SSL *.domain.com │  │
                  │  │   (ACME DNS-01 Cloudflare)  │  │
                  │  │ • Dynamic HTTP Provider     │  │
                  │  └─────┬──────────┬────────┬───┘  │
                  │        │          │        │      │
                  │  ┌─────▼───┐ ┌────▼────┐ ┌─▼────┐ │
                  │  │dockhub- │ │dockhub- │ │dock- │ │
                  │  │  web    │ │  api    │ │hub-  │ │
                  │  │(React)  │ │(Laravel │ │ hub  │ │
                  │  └─────────┘ │13 + FPHP│ │ (Go) │ │
                  │              │+Horizon │ │      │ │
                  │              │+Reverb) │ │      │ │
                  │              └────┬────┘ └──▲───┘ │
                  │                   │         │     │
                  │           PostgreSQL 17 / Redis   │
                  │         (Internal Docker Net Only)│
                  └─────────────────────────────┼─────┘
                                                │
           Private Mesh (Tailscale / Headscale / Custom WireGuard)
           gRPC TLS 1.3 Outbound from Agents to <private_ip>:9443
                                                │
          ┌──────────────────────┬──────────────┴─────────────┐
          ▼                      ▼                            ▼
┌───────────────────┐  ┌───────────────────┐       ┌───────────────────┐
│ Worker Node A     │  │ Worker Node B     │       │ Build Server      │
│ role: runtime     │  │ role: runtime     │       │ role: builder     │
│ • dockhub-agent   │  │ • dockhub-agent   │       │ • dockhub-agent   │
│ • Docker Engine   │  │ • Docker Engine   │       │ • BuildKit/Railpk │
│ • App Containers  │  │ • Postgres / DB   │       │ • Zot Registry    │
│   (100.64.x.2:p)  │  │   (100.64.x.3:p)  │       │   (opt-in, mesh)  │
└───────────────────┘  └───────────────────┘       └───────────────────┘
```

---

## 3. Core Components & Tech Stack

### 3.1 Control Plane (`apps/api`, `apps/web`, `services/agent/cmd/dockhub-hub`)
* **`apps/api` (Laravel 13, PHP 8.4 on FrankenPHP):** Headless REST API (OpenAPI 3.1 via `dedoc/scramble`), authentication (Sanctum SPA + PAT + Google/GitHub/Generic OIDC), Native Policies + Dynamic Custom Role Builder (`workspace_roles` + `workspace_members`), Horizon queue workers, Reverb dashboard events, Cloudflare DNS adapter, Dynamic Traefik HTTP Provider, and custom SMTP/alerting engine.
* **`apps/web` (React 19 + TypeScript strict, Vite 6):** Standalone SPA communicating exclusively via OpenAPI REST + Reverb events + `dockhub-hub` WebSockets. Uses Tailwind CSS v4, shadcn/ui, TanStack Router & Query, React Flow (`@xyflow/react`), Monaco Editor, `xterm.js`, Recharts, and `react-i18next` (`en` default + `id`).
* **`dockhub-hub` (Go 1.24+):** Lightweight persistent daemon (~20 MB RAM) on the Control Plane that terminates outbound gRPC TLS 1.3 streams from all `dockhub-agent` instances (bound strictly to mesh `private_ip:9443`) and proxies authenticated browser WebSockets (`/ws/stream`) for interactive PTY terminals and live container logs.
* **Data Layer:** PostgreSQL 16/17 (UUIDv7 PKs, AES-256-GCM encrypted secrets, partitioned time-series metrics) and Redis 7 / Valkey 8.
* **Edge Proxy:** Traefik v3 (ports `80/443` public) serving Control Plane routes and 1-Hop wildcard/custom domain ingress to Worker containers over the mesh.

### 3.2 Worker & Build Nodes (`services/agent/cmd/dockhub-agent`)
* Runs as a native **`systemd` service** (single static Go binary, ~15–25 MB RAM) so it survives Docker daemon restarts and accesses `/var/run/docker.sock`, host metrics (`gopsutil`), filesystem quota detection (`xfs+pquota` vs `ext4`), and host shell PTY cleanly.
* Supports **Standalone Single-Server Mode** (`install-manager.sh --standalone` / `DOCKHUB_STANDALONE=1`, see [ADR-006](adr/006-standalone-single-node-mode.md)) for single-VPS setups: installs the Control Plane and self-enrolls a co-located `dockhub-agent` (`runtime` + `builder`, `max_concurrent_builds = 1`, connected via `127.0.0.1:9443`, publishing app ports on the Docker bridge gateway when no mesh VPN is present). Control Plane containers are labeled `dockhub.system=true` and protected from UI mutation. When scaling out later, `dockhub server enable-mesh --mesh-ip <ip>` upgrades the host to multi-node private mesh without reinstall, and the UI suggests moving the `builder` role off the Control Plane once a second server joins.

---

## 4. Private Mesh Networking & Cross-Node Communication

### 4.1 Mesh Providers
1. **Tailscale:** Control Plane generates single-use pre-auth keys via Tailscale API during `Add Server` and optionally revokes nodes on removal.
2. **Headscale:** Same `tailscale` client workflow with a custom `--login-server` URL for 100% self-hosted mesh control.
3. **Custom (Bring Your Own Network / BYON):** Covers pre-configured WireGuard, ZeroTier, Private VPC, or LAN. Admin supplies or auto-detects the node's `private_ip` (e.g., `wg0` interface) during enrollment; Dockhub does not manage WireGuard peer configs.

### 4.2 Cross-Node Container Communication
Because the cluster uses a **Standalone Docker Engine Pool** (not Docker Swarm overlay), cross-node communication (e.g., Laravel App on Worker A connecting to PostgreSQL on Worker B) works securely as follows:
1. Services marked *Accessible within Cluster* are bound by `dockhub-agent` **exclusively to the node's mesh `private_ip`** (e.g., `100.64.0.3:15432 -> 5432`), never `0.0.0.0`.
2. Linking two resources via **`resource_links`** (or Visual Canvas) automatically injects resolved environment variables (`DB_HOST=100.64.0.3`, `DB_PORT=15432`, `DATABASE_URL`) into the consuming application.

---

## 5. Ingress, Domain/SSL & Traefik Routing (No Cloudflare Tunnel)

Dockhub strictly uses **1-Hop routing** (never 2-Hop double Traefik) and does **not** use Cloudflare Tunnel:

### 5.1 Mode 1 — Default: 1-Hop via Control Plane Traefik Edge
* Handles all **Wildcard Domains (`*.domain.com`)** and standard **Custom Domains** (`app.client.com` pointing `A`/`CNAME` to the Control Plane IP).
* `dockhub-agent` binds each exposed container port to an ephemeral port on the worker's `private_ip` (`100.64.0.2:31001 -> container:8000`).
* Control Plane Traefik v3 pulls routing configuration from Laravel's **Dynamic HTTP Provider** (`/internal/traefik/config`) and proxies directly over the mesh to `http://100.64.0.2:31001`.
* **Wildcard SSL:** Single ACME DNS-01 certificate via Cloudflare API covers all `*.domain.com` subdomains instantly with zero DNS propagation delay. Default subdomain format uses single-level hyphenation (`<app>-<env>.domain.com`) for full compatibility with Cloudflare Free Plan Universal SSL.

### 5.2 Mode 2 — Optional: 1-Hop Direct Worker Edge
* Available for worker nodes with a Public IP and `enable_direct_edge = true` (intended for very high-traffic custom domains that should bypass the Control Plane hop).
* Worker runs a local Traefik v3 synced with the same Dynamic HTTP Provider; Cloudflare DNS points the domain's `A` record directly to the worker's Public IP.

### 5.3 Domain, SSL & Full Traefik Management
* **Cluster Wildcard Domains:** Supports native Traefik v3 ACME DNS-01 across multi-provider DNS presets (Cloudflare, AWS Route 53, DigitalOcean, Hetzner, Porkbun, OVH, Custom DNS-01, or Manual/HTTP-01) using Traefik's built-in `acme.json` (`0600`) — zero custom `go-acme/lego` duplication in `dockhub-hub`.
* **Application & Custom Domains:** Multi-domain per app/Compose service, primary domain + `www` redirect, DNS verification status (`pending`/`verified`/`ssl_active`/`error`), optional Custom SSL cert/key upload.
* **Reusable Middleware Library (`traefik_middlewares`) + `custom.yml` Auto-Discovery:** Full CRUD for configurable Force HTTPS, Rate Limit (`average`/`burst`/`period`), Max Request Body Size, IP Allowlist (CIDRs), Basic Auth, StripPrefix, and Custom Headers/CORS synced dynamically via `providers.http`. In addition, any custom middleware declared under `http.middlewares.*` in `custom.yml` (`providers.file`) is automatically discovered, surfaced in `Domains → Middlewares` with a `custom.yml` badge, selectable in `Add / Edit Domain`, and emitted with the required cross-provider `@file` suffix (e.g., `custom-security-headers@file`) — with live orphan-reference warnings if an in-use middleware is removed from `custom.yml`.
* **Full Traefik Config & Environment Editor (Sudo Mode + Explicit Risk Acknowledgement):**
  * **Auto-Generated Dynamic (`providers.http`):** Live read-only Traefik YAML synthesized from Domains & Middlewares.
  * **Static Config (`traefik.yml`):** Full editable YAML (entrypoints, ACME `certificatesResolvers` including ACME contact email initialized by `install-manager.sh`, providers, logs) with `Reset to Default`, automatic `.bak` backup on save, and `Restart Required` status.
  * **Custom Dynamic Config (`custom.yml`, `providers.file`):** Admin-editable YAML for custom routers/services/middlewares/TLS options, hot-reloaded with zero downtime.
  * **Traefik Environment Variables (`.env.traefik`, `0600`):** Masked UI editor (Form/Text view) with DNS-01 provider presets and OS security key blocklist (`PATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `DOCKER_HOST`).
  * **Safe Restart & Recovery:** UI **`Restart Traefik`** button (15-minute Sudo Mode) triggers the restricted host `systemd` helper executing `dockhub traefik restart` (never mounting `/var/run/docker.sock` inside `dockhub-api`). Failed static edits can be recovered anytime via **`dockhub traefik rollback`** on the Control Plane host.

---

## 6. Workloads, Framework-First Builds & Placement

### 6.1 Supported Workload Modes
1. **Framework-First Git Deploy (Zero Dockerfile):**
   * **Laravel First-Class Preset (Default: FrankenPHP; optional per-app toggle: PHP-FPM + Nginx):** Auto-detects `composer.json` + `artisan`, runs multi-stage Vite asset build + optimized PHP extensions (`pdo_pgsql`, `pdo_mysql`, `redis`, `intl`, `gd`, `pcntl`, `bcmath`, `zip`, `opcache`), supports `release_command` (e.g., `php artisan migrate --force && php artisan optimize`), and launches **Web + Queue Worker (`queue:work` / Horizon) + Scheduler (`schedule:work`)** as separate `application_processes` sharing the exact same built image.
   * **General Frameworks via Railpack (`github.com/railwayapp/railpack`):** Zero-config BuildKit builds for Node/Next.js/Nuxt/Bun, Python (FastAPI/Django), Go, Rust, Ruby, and Static SPAs.
   * **Monorepo Support:** Every Git workload supports `root_directory` (default `/`) and `watch_paths` (filtering GitHub/Git webhooks so only affected apps rebuild).
   * **Git Integration:** GitHub App + Git SSH Deploy Keys (for GitLab, Gitea, Bitbucket, private Git).
2. **Dockerfile & Prebuilt Container Image:** Custom `Dockerfile` or direct pull from Docker Hub, GHCR, or private registries.
3. **Docker Compose Stacks:** Inline Monaco YAML editor or GitOps sync, encrypted `.env` injection, service-level domain binding without hand-writing Traefik labels, and `template_id`/`template_version` hooks ready for the future App Template Catalog.
4. **Adopt Existing Workloads:** Detect pre-existing unmanaged containers and Compose stacks on newly enrolled servers and bring them under Dockhub management.

### 6.2 Role-Based Build Placement & Private Registry
* Nodes carry explicit roles: `runtime`, `builder`, or both. The Control Plane never builds user apps in multi-node clusters.
* **Default (No Dedicated Builder):** Build runs on the target `runtime` node inside a **CPU/RAM-capped BuildKit container** (`max_concurrent_builds = 1` per node default) using `--secret` for build-time env vars.
* **Dedicated Build Server Mode:** When a node has role `builder`, builds execute there and push images to a configured registry—either an **External Registry** (GHCR/Docker Hub/Custom) or an **opt-in 1-click Zot container** deployed on any user-chosen Worker or Build Server (bound to mesh `private_ip`, never consuming Control Plane disk). Target runtime workers only pull the final image.
* **Cross-Architecture Awareness:** Matches target node CPU architecture (`amd64` / `arm64`) when selecting a builder or passing `--platform`.

### 6.3 Zero-Downtime Rollout, Rollback & Image Retention
1. Launch new container version on a fresh ephemeral `bound_tailnet_port` and wait for Docker `HEALTHCHECK` healthy state.
2. Execute `release_command` once (on the primary placement node) before switching traffic.
3. Update Traefik Dynamic HTTP Provider to route to the new port, confirm switch, then stop/remove the old container. Auto-rollback if healthcheck fails.
4. **Image Retention Policy:** Keep at most `max_retained_releases` (default `3`, configurable `1–10`) successful releases per app/environment. Active and `is_pinned` releases are never pruned. Automatically prune excess images locally (and mark old registry tags for Zot GC) plus enforce disk-threshold Docker cleanup (`disk_cleanup_threshold_pct`, default `85%`).

---

## 7. Resource Plans, 2-Layer Disk Quota & In-Place Updates
* **Resource Plans (Presets & Custom):** Define `cpu_millicores`, `memory_mb`, `memory_swap_mb`, `pids_limit`, `disk_limit_mb`, and mandatory Docker container log rotation (`max-size: 20m`, `max-file: 3`).
* **In-Place Resource Update:** Changing CPU/RAM/restart policy applies immediately via Docker `ContainerUpdate` API **without restarting running containers**.
* **2-Layer Disk Quota:**
  1. **Hard Quota (Automatic when supported):** `dockhub-agent` detects `xfs+pquota` / `zfs` during enrollment (`supports_disk_quota = true`) and applies `--storage-opt size=...`.
  2. **Soft Quota & Alerting (Universal, including `ext4`):** Agent measures container writable layer + volume usage periodically, displays progress in UI, and triggers `disk_soft_quota` alerts when limits are exceeded.

---

## 8. Fault-Tolerant Hybrid Backup Architecture

### 8.1 Multi/Custom S3 Destinations (6 UI Presets)
All destinations execute via standard S3 API with `provider_preset` for UI auto-fill and live `TestS3Connection`:
1. **Custom S3** (manual endpoint, region, `path_style` toggle)
2. **AWS S3**
3. **Backblaze B2**
4. **Cloudflare R2** *(recommended: 10 GB free + zero egress)*
5. **Oracle Cloud (OCI)** *(20 GB Always Free)*
6. **MinIO (Self-Hosted)** *(auto `path_style: true`)*

### 8.2 Hybrid Engine (Zero CLI Required)
* **Databases (`pg_dump`, `mysqldump`/`mariadb-dump`, `mongodump`, Redis `BGSAVE`):**
  * Auto-detects container DB engine and env credentials; provides UI **"Fetch Databases"** (`ListDatabases` RPC).
  * Executes native dump inside the container via Docker SDK `exec` (matching exact DB major version; falls back to an ephemeral helper container on the same Docker network for distroless images).
  * Streams `stdout` in memory → `zstd`/`gzip` compression → **Direct S3 Multipart Upload** (`.dump.zst`/`.sql.zst`) so users can 1-click download and restore locally with `pg_restore`, with zero host disk bloat.
* **Docker Volumes:** Backed up via **Restic** (deduplicated, incremental, end-to-end encrypted).
* **Restore Options:** *Restore to New Database/Volume* (safe inspection) or *Restore In-Place* (guarded by type-to-confirm dialog + automatic pre-restore safety snapshot).

### 8.3 6-Layer Fault Tolerance (Mid-Backup Failure Handling)
1. **Atomic Commit:** S3 `CompleteMultipartUpload` runs only when BOTH dump `exit_code == 0` AND all parts match checksums. Any failure calls `AbortMultipartUpload` immediately (Restic likewise writes snapshot metadata last).
2. **Per-Chunk Network Retry:** Transient S3 blips trigger automatic exponential backoff retries per 16 MB chunk via `aws-sdk-go-v2` without restarting `pg_dump`.
3. **Clean Process Termination:** Permanent upload failure cancels the `exec` context (`SIGTERM` → `SIGKILL`) so PostgreSQL snapshots never hang and block `autovacuum`.
4. **Retention Guard & Job Retry:** GFS retention pruning runs **only after a new backup reaches `completed`**. Policies support `max_retries` via Horizon before emitting `backup_failed` alerts. Multi-destination runs are isolated per destination.
5. **Power-Loss Safeguard:** Bucket setup recommends/applies S3 Lifecycle `AbortIncompleteMultipartUpload after 1 day`.
6. **Optional Local Temp Buffer:** Per-policy toggle to spool dump to local temp disk on very unstable uplinks so DB locks release quickly while upload retries independently.

---

## 9. Auth, RBAC, Scheduler, Logging & Alerting

* **Authentication & Recovery:** Email + Password (with optional TOTP 2FA; Super Admin break-glass account) + Dynamic UI-configured **Google OAuth**, **GitHub**, and **Generic OIDC** (`allow_auto_register = false` by default). First Super Admin is created strictly via **`install-manager.sh` interactive CLI wizard** (`dockhub server init-admin`, masked password, no public `/setup` web route, no plaintext password persisted in `.env`).
  * **Password & 2FA Recovery:** (1) Standard Web UI **Forgot Password** via configured Custom SMTP (`password_reset_tokens`, 60-minute single-use signed token, rate-limited, preserves 2FA); (2) **CLI Break-Glass Recovery** on the Control Plane host via `dockhub server reset-password [--reset-2fa]` (masked password input without echo, revokes all active sessions/tokens, writes `auth.password_reset_cli` to `audit_logs`); (3) Linked SSO login fallback.
* **Authorization (RBAC):** Native Laravel Policies backed by `workspace_roles` (`jsonb` permission arrays) + `workspace_members` + code-defined `Permission` enum (cached in Redis by `user_id:workspace_id`). Supports 4 system roles in MVP and a **Dynamic Custom Role Builder UI** without schema changes.
* **Scheduler Manager & Monitor:**
  1. *Application Cron:* Manage `docker exec` or ephemeral container cron tasks per app with overlap protection, timeouts, execution history, logs, and failure alerts.
  2. *System Scheduler & Horizon Monitor:* Visibility into backup schedules, retention pruning, SSL checks, and queue health.
* **Notification Channels (6 SMTP Presets + Chat/Webhook):**
  * **SMTP Presets:** `Custom SMTP`, `Gmail`, `Resend`, `Mailgun`, `Postmark`, `Brevo` (stored encrypted in DB, live *"Send Test Email"*).
  * **Additional Channels:** Telegram Bot, Discord Webhook, Slack Webhook, Generic Webhook.
* **4-Layer Logging & Secret Redaction:**
  1. *Container Runtime Logs:* Live streamed from Docker via `dockhub-hub` (mandatory log rotation cap on host; optional Log Drains in Milestone 7).
  2. *Job Logs (Build/Deploy/Backup/Cron):* Live streamed + archived compressed for retention window.
  3. *Audit Logs:* Append-only PostgreSQL `audit_logs` for every sensitive action (including terminal session open/close).
  4. *System & Agent Logs:* Structured JSON (`log/slog` / Laravel JSON channel).
  * **Mandatory Secret Redaction:** Both `dockhub-agent` and Control Plane scrub registered secret values (`***REDACTED***`) before emitting any log stream.

---

## 10. Future-Proof Multi-Node CD, HA & Load Balancing (User Containers)
* **Placements Model:** `application_placements` decouples applications from a single server (`1` row in MVP; `2+` rows across multiple workers for HA/LB).
* **Native Traefik v3 L7 Load Balancing:** Dynamic HTTP Provider emits all healthy container `private_ip:bound_tailnet_port` endpoints into a single Traefik LoadBalancer service with active healthchecks (`healthcheck_path`) and optional `sticky_sessions`.
* **Failover & Rolling Cross-Node Updates:** Unhealthy/offline workers are evicted in < 10s; rolling deployments pull identical digests from the shared registry and execute `release_command` once on the primary placement.

---

## 11. Control Plane Deployment, Self-Update & Disaster Recovery

### 11.1 Control Plane Packaging (`deploy/docker-compose.prod.yml`)
Installed via `install-manager.sh` into `/opt/dockhub`:
* Containers: `traefik`, `dockhub-web`, `dockhub-api` (FrankenPHP), `dockhub-horizon` (same image), `dockhub-reverb` (same image), `dockhub-hub` (Go), `postgres`, `redis`.
* Public ports: **ONLY `80` and `443`**. `dockhub-hub` gRPC `9443` binds strictly to `127.0.0.1` (for a local standalone agent) plus the Control Plane private mesh IP (`CONTROL_PLANE_MESH_IP`, deduplicated when set to `127.0.0.1`)—never `0.0.0.0` public. All Control Plane services carry `dockhub.system=true`.

### 11.2 Unified Go Binaries (Exactly 3 Binaries Total)
To avoid CLI fragmentation, `services/agent` compiles cleanly into **3 focused binaries**:
1. **`dockhub-agent`** — Worker/Builder `systemd` daemon (`enroll`, `run`, `status`).
2. **`dockhub-hub`** — Control Plane internal gRPC/WS daemon running inside `docker-compose.prod.yml`.
3. **`dockhub`** — Single unified CLI binary serving both:
   * **Control Plane Host Operations (`dockhub server ...` & `dockhub traefik ...`):** `server init-admin`, `server reset-password [--reset-2fa]`, `server create-enrollment-token`, `server enable-mesh --mesh-ip <ip>` (non-breaking standalone → multi-node upgrade), `server restart [service]`, `server update --version=vX.Y.Z` (detached 6-step updater; also updates the local standalone `dockhub-agent`), `server health`, `server restore --from-s3`, `traefik restart` (recreate Control Plane Traefik container with latest `traefik.yml` & `.env.traefik`), `traefik rollback` (restore `.bak` static config/env and restart Traefik).
   * **Developer Remote CLI (Milestone 7, via PAT):** `login`, `deploy`, `logs -f`, `exec`, `nodes ls`, `env set`.

### 11.3 Web UI Self-Update (`dockhub server update` — 6 Steps)
Managed by the detached host helper (`dockhub server update` triggered via a restricted `systemd` socket/unit outside the Control Plane Compose stack), restricted to Super Admins with validated SemVer tags:
1. **Pre-Flight Health Check:** Verify free disk space (≥ 2× DB size + 2 GB), zero active deployments/backups/restores, all core Control Plane services healthy, and target release compatibility. Abort safely with UI report if any check fails.
2. **Pre-Upgrade Snapshot:** Create local PostgreSQL dump + backup `.env` and `docker-compose.prod.yml`.
3. **Pre-Pull Images:** Pull `dockhub-api/web/hub:vX.Y.Z` before stopping the running version.
4. **DB Migration:** Execute `php artisan migrate --force` via ephemeral container of the new image.
5. **Restart Control Plane:** Run `docker compose up -d --remove-orphans` (user workloads on workers remain 100% unaffected).
6. **Post-Upgrade Health Verification:** Poll `/api/v1/health` for up to 60s. On `200 OK`, auto-refresh UI and notify if worker agents have updates. On failure, **automatically roll back** to the previous version tag and restore the pre-upgrade DB dump.

### 11.4 Disaster Recovery
Control Plane itself is a first-class target (`control_plane`) in Multi-S3 Backup Policies. On total Manager VPS loss, run `install-manager.sh` on a fresh VPS, execute `dockhub server restore --from-s3`, update DNS to the new IP, and all `dockhub-agent` nodes automatically reconnect and resync inventory.
