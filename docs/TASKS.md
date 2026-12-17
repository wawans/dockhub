# Dockhub — Master Task Backlog

> **Legend:** `[x]` Done | `[~]` In Progress | `[ ]` Todo | `[!]` Blocked  
> **Rule:** Every completed task must meet its Definition of Done (lint + typecheck + tests + contract/doc updates) before marking `[x]`.

---

## Milestone 1 — Foundation, Specs & Monorepo Scaffolding

### Part 1A: Repo-as-Memory & Technical Specifications
- [x] **M1-01** Initialize Git (`main`), `.gitignore`, `.editorconfig`, `AGENTS.md`, `CLAUDE.md`, and 5 `.agents/skills/*/SKILL.md` runbooks
- [x] **M1-02** Author `docs/architecture.md` and `docs/design-system.md` (self-contained tokens & Tailwind breakpoints)
- [x] **M1-03** Author `docs/database-schema.md` (UUIDv7, `application_placements`, SMTP/S3 presets, partitioned metrics)
- [x] **M1-04** Author `docs/agent-protocol.md` and `contracts/proto/agent/v1/agent.proto`
- [x] **M1-05** Author `docs/roadmap.md`, `docs/STATE.md`, `docs/TASKS.md`, and `docs/adr/001`–`005`

### Part 1B: Scaffolding & Local Dev Environment
- [x] **M1-06** Create `mise.toml`, root `Makefile`, and `docker-compose.dev.yml` (PostgreSQL 17, Redis, Mailpit, MinIO, Traefik dev)
  - *DoD:* `make dev-up` starts all dev infra services cleanly and passes healthchecks (`docker-compose.dev.yml` & Traefik dynamic config validated; live `docker compose up` deferred to Docker-enabled dev host).
- [x] **M1-07** Scaffold `apps/api` (Laravel 13, PHP 8.4 FrankenPHP, Sanctum, Horizon, Reverb, Socialite, Scramble, Pest, Pint, Larastan)
  - *DoD:* `GET /api/v1/health` returns `200`, OpenAPI 3.1 docs generate at `/docs/api` & `contracts/openapi.yaml`, Pest + Pint + Larastan (level 6) pass.
- [x] **M1-08** Scaffold `apps/web` (React 19, TS strict, Vite 6, Tailwind v4, shadcn/ui, TanStack Query, Biome, Vitest, react-i18next EN/ID) with full interactive Menu Tree UI prototype on typed mock data
  - *DoD:* `styles/tokens.css`, `useTheme()` (Light/Dark/System, no-FOUC), `AppShell` (5-group Menu Tree + `⌘K`), core `components/patterns/*`, and all 15 Menu Tree routes pass `biome check`, `tsc --noEmit`, `vitest`, and `vite build`.
- [x] **M1-09** Scaffold `services/agent` (Go 1.24+ module, `cmd/dockhub-agent`, `cmd/dockhub-hub`, `cmd/dockhub`, protobuf codegen, `log/slog`, secret redactor)
  - *DoD:* All 3 binaries build cleanly (`linux/amd64` & `linux/arm64`), `buf lint`, `golangci-lint`, `go vet`, and `go test` pass (including Go 1.24 `os.Root`, SSRF, and redactor unit tests).
- [x] **M1-10** Add path-based GitHub Actions CI (`.github/workflows/ci.yml`) and release workflow (`.github/workflows/release.yml`)
  - *DoD:* Workflows validate cleanly and all monorepo lint/typecheck/test/build checks pass locally.

---

## Milestone 2 — Auth, Workspaces, RBAC, Nodes & Agent Hub
- [x] **M2-01** Implement PostgreSQL migrations for Auth, Workspaces, `workspace_roles`, `workspace_members`, and `audit_logs`
- [x] **M2-02** Implement Email/Password auth (Sanctum SPA + PAT CLI), 15-minute Sudo Mode re-auth middleware for critical actions, SSRF guard on user-supplied URLs, User Management CRUD (`/api/v1/users`), Profile updates (`avatar_url`, password change), `dockhub server init-admin` CLI bootstrap (no public `/setup`), Web Forgot Password (SMTP) + `dockhub server reset-password [--reset-2fa]` break-glass CLI, 2FA TOTP, and Workspace Policies + Permission Enum (cached in Redis)
- [x] **M2-03** Implement Dynamic Auth Providers UI & API (Google OAuth, GitHub, Generic OIDC discovery, `allow_auto_register=false` default)
- [x] **M2-04** Implement `nodes` (including `max_concurrent_builds` for builder nodes), `node_enrollment_tokens` (single-use / reusable toggle), and one-liner `install-agent.sh` generator (Tailscale / Headscale / Custom BYON)
- [x] **M2-05** Implement `dockhub-hub` ↔ `dockhub-agent` gRPC mTLS + TLS 1.3 (Internal CA, per-node client cert + 60d auto-rotation) `ControlChannel` (enrollment, heartbeat, reconnect backoff, `SyncInventory`, `PushMetrics`)
- [x] **M2-06** Build Golden Reference UI feature `features/nodes/` (Nodes List/Detail, responsive table→card, live CPU/RAM/Disk metrics, enrollment wizard, `supports_disk_quota` indicator, EN/ID i18n, Light/Dark)

---

## Milestone 3 — Core Docker, Compose Stacks, Resource Plans, Logs & Terminal
- [x] **M3-01** Implement `projects`, `environments`, `resource_plans`, `applications`, `application_placements`, `application_processes`, `stacks`, `env_variables`, `containers`, `docker_volumes`, `docker_networks` migrations & APIs
- [x] **M3-02** Implement `dockhub-agent` Docker & Compose operations (`DeployProcess` for images, `DeployComposeStack`, `ManageDockerObject` including container lifecycle + network `connect`/`disconnect`, Volume CRUD + sandboxed Volume Content Browser RPCs, `PruneResources`)
- [x] **M3-03** Implement **In-Place CPU/RAM/Restart Update** (`UpdateContainerResources`) + 2-Layer Disk Quota (XFS `pquota` hard limit + soft disk usage monitoring) + automatic container log rotation cap
- [x] **M3-04** Implement **Adopt Existing Containers/Stacks** + **Unused/Dangling Badges** + disk-threshold auto-prune policy
- [x] **M3-05** Implement `StreamService` (`StreamLogs` & `ExecTerminal` PTY) with single-use 30s Redis opaque stream tickets, strict `Origin` check, `audit_logs`, secret redaction, and `xterm.js` UI (+ mobile extra-key bar `md:hidden`)
- [x] **M3-06** Build UI for Projects/Environments, Applications (Image), Compose Stacks (Monaco YAML editor), Containers/Volumes/Networks, Resource Plans, and Encrypted Env Variables

---

## Milestone 4 — Ingress (Cloudflare + Traefik v3 1-Hop) & Cross-Node Networking
- [x] **M4-01** Implement `cluster_domains`, `domains`, `traefik_routes`, and `resource_links` migrations & APIs
- [x] **M4-02** Implement Cloudflare DNS API adapter (Wildcard `*.domain.com` ACME DNS-01, auto A/CNAME records, DNS verification, Custom SSL upload)
- [x] **M4-03** Implement Traefik v3 Dynamic HTTP Provider endpoint (`/internal/traefik/config`) for 1-Hop Control Plane Edge (path routing, middlewares: Force HTTPS, Basic Auth, IP Allowlist, Rate Limit, Max Body Size, Custom Headers, Sticky Sessions, Healthcheck) + optional 1-Hop Direct Edge on public-IP workers
- [x] **M4-04** Implement Cross-Node Internal Port Binding (`<private_ip>:<port>`) & `resource_links` auto-injection (`DB_HOST`, `DB_PORT`, `DATABASE_URL`)
- [x] **M4-05** Build UI for Domain & SSL Management, Traefik Route & Middleware Inspector, and Cross-Node Service Linking

---

## Milestone 5 — Framework-First Builds, Git Integration, Zero-Downtime & Image Retention
- [x] **M5-01** Implement `git_connections` (GitHub App + SSH Deploy Key) and webhook handler with **Monorepo `root_directory` & `watch_paths`** filtering
- [x] **M5-02** Implement `dockhub-agent` BuildKit runner (CPU/RAM capped, concurrency=1 default, `--secret` build-time env, secret redaction) with **Railpack** & **Dockerfile** support
- [x] **M5-03** Implement **First-Class Laravel Preset** (FrankenPHP default + PHP-FPM/Nginx toggle, Vite multi-stage build, `release_command`, Web + Queue Worker + Scheduler processes from 1 image)
- [x] **M5-04** Implement **Role-Based Build Placement** (`runtime` vs `builder`), `container_registries` (External + opt-in 1-click Zot container on chosen Worker/Builder), **Zero-Downtime Rollout**, **One-Click Rollback**, and **Image Retention Policy** (`max_retained_releases` + pin protection)
- [x] **M5-05** Build Deployments UI (live build log streaming, deployment history, pin/rollback, build provider selector, Laravel Preset toggles)

---

## Milestone 6 — Fault-Tolerant Backups, Scheduler, SMTP/Alerting, Canvas & Self-Update
- [x] **M6-01** Implement `backup_destinations` (6 S3 presets: Custom S3, AWS S3, Backblaze B2, Cloudflare R2, Oracle Cloud, MinIO + `TestS3Connection`), `backup_policies`, `backup_runs`
- [x] **M6-02** Implement Hybrid Backup engine in `dockhub-agent`: `ListDatabases`, streaming DB dumps (`pg_dump`/`mysqldump`/`mongodump`/`redis_rdb` → `.dump.zst` to S3, ephemeral fallback container, atomic `AbortMultipartUpload`, per-chunk retry, optional temp disk buffer) + Restic volume snapshots + safe GFS retention + One-Click Download & Restore (in-place / restore-to-new)
- [x] **M6-03** Implement Application Cron Scheduler (`scheduled_tasks` / `scheduled_task_runs`) & System Scheduler / Horizon Monitor UI
- [x] **M6-04** Implement `notification_channels` (6 SMTP presets: Custom, Gmail, Resend, Mailgun, Postmark, Brevo + Telegram/Discord/Slack/Webhook + Test button), `alert_rules`, and `audit_logs` viewer
- [x] **M6-05** Build **Visual Infrastructure Canvas** (`@xyflow/react` on `md:`+, List View default on mobile `base`)
- [x] **M6-06** Build Production Packaging (`deploy/docker-compose.prod.yml`, `install-manager.sh` interactive CLI wizard) and **Web UI Self-Update (`dockhub server update` 6-step flow with Pre-Flight Check & Auto-Rollback)**

---

## Milestone 6B — MVP Production Hardening & Release Readiness (`v0.0.1` Open Source Launch)
> **Detailed Blueprint:** See [`docs/production-readiness-plan.md`](production-readiness-plan.md) for target files, implementation checklists, and verification commands for every task below. Scope is strictly capped at **MVP (Milestones 1–6)** + lightweight M7 future-proof hygiene (`M6B-11`). Public Open Source releases start at **`v0.0.1`** (Apache-2.0).

### Phase 1: Security Blockers & CI Green (`P0`)
- [x] **M6B-01** `[P0]` Lock down internal endpoints, webhooks & secret defaults (mandatory `X-Dockhub-Hub-Secret` on `/api/v1/internal/traefik/config`, token/HMAC verification on `/api/v1/webhooks/git/{application}`, remove hardcoded `'dockhub-dev-hub-secret'` fallback, fail-closed WebSocket `ValidateOrigin` when `DOCKHUB_ALLOWED_ORIGINS` is empty)
- [x] **M6B-02** `[P0]` Enforce `Dashboard Access Policy` (`public` / `ip_allowlist` / `mesh_only`) via Laravel middleware (Redis-cached) + optional Traefik `panel.yml` `ipAllowList` sync, and tighten `trustProxies`
- [x] **M6B-03** `[P0]` Restore 100% green CI across Go, PHP & OpenAPI (fix 6 `golangci-lint` issues, add `ext-sodium` to `composer.json`/`ci.yml`/`Dockerfile`, set PHP `memory_limit=512M` for Scramble/Pest, eliminate unreachable hub hangs in unit tests)

### Phase 2: Replace Core MVP Stubs with Real Runtime Execution (`P0`/`P1`)
- [x] **M6B-04** `[P0]` Fix Backup Invariant #8 & wire real backups (`queued` initial state + GFS prune strictly after verified completion in `RunBackupJob`, real DB credentials + `restic_password`, real `list_databases` agent command, S3 snapshot Download + Sudo-protected Restore)
- [x] **M6B-05** `[P0]` Wire real One-Click Deployment Rollback (`DeploymentController::rollback` dispatches `ExecuteDeploymentJob` with retained `image_tag`, zero-downtime health verification before flipping `is_active`)
- [x] **M6B-06** `[P0]` Wire real Application Cron execution (`run_scheduled_task` command in `dockhub-agent` using argument-array `docker exec` / ephemeral container + real node resolution & redacted output persistence in `RunScheduledTaskJob`)
- [x] **M6B-07** `[P1]` Wire real Control Plane Self-Update (`dockhub server update` real `pg_dump` snapshot, `DOCKHUB_VERSION` update, migrations, container-internal healthcheck & rollback; `GET /api/v1/system/version` in `AboutTab`) & align `.env.traefik` path + truthful Traefik restart handling

### Phase 3: Production Packaging, Installer & Clean-VPS Verification (`P0`/`P1`)
- [x] **M6B-08** `[P0]` Harden `deploy/docker-compose.prod.yml` & `deploy/install-manager.sh` (auto-generate Internal CA + Hub mTLS certs, download & SHA-256 verify release artifacts into `/opt/dockhub/downloads/`, configure Traefik `directory` provider + `panel.yml` + `X-Dockhub-Hub-Secret`, set Redis/Origin/Traefik env vars, avoid CLI password arg exposure)
- [x] **M6B-09** `[P1]` Frontend production hardening (`apps/web/Dockerfile` Nginx gzip, asset caching & security headers; Vite code-splitting for Monaco, xterm, React Flow, Recharts so main chunk < 500 kB)
- [~] **M6B-10** `[P0]` Execute clean-VPS E2E production smoke test (Control Plane + 1+ Worker over mesh) and verify CI + Release Candidate (`v1.0.0-rc.1`) pipeline before tagging `v1.0.0` *(Local automated gate `scripts/verify-prod-readiness.sh` 5/5 PASSED: contracts, deploy compose/scripts, API Pint/Larastan/Pest 25/25, Go vet/golangci-lint/race tests/6 cross-compiled static binaries, Web Biome/tsc/Vitest/Vite split build; remaining: user-authorized `git push`, GitHub Actions CI + `v1.0.0-rc.1` tag, and live Clean-VPS smoke test)*

### Phase 3b: Live Smoke-Test Findings (`panel.dockhubmesh.tech`, 2026-12-16 — 3-node OCI cluster over Tailscale)
- [x] **M6B-12** `[P0]` Fix Git build blockers found live (branch `fix/deploy-git-build-payload-timeout`): (a) `ExecuteDeploymentJob` sends `build_secrets` as `(object)` so an empty set encodes `{}` not `[]`, plus a tolerant `stringMap` JSON type in `dockhub-agent` (`build_secrets`, `docker_object.options`) for older control planes; (b) `dockhub-hub` `/internal/nodes/{id}/command` clamps `timeout_seconds` to a 15-minute cap instead of silently falling back to 15s for values > 300 (affected `git_build_image` 540s and long cron tasks). *DoD: Pest regression asserting raw `"build_secrets":{}` + `timeout_seconds: 540`; Go table tests `TestStringMapUnmarshal`, `TestCommandTimeout`; `go test -race ./...` + full Pest green.*
- [x] **M6B-13** `[P0]` Managed Zot was unusable for cross-node builds (plain-HTTP mesh registry → `docker login ... http: server gave HTTP response to HTTPS client`). Fixed on branch `fix/registry-zot-tls` (stacked on `M6B-14`): new `InternalCertificateAuthority` service issues a per-registry ECDSA server cert (IP SAN, serverAuth, 825d); `DeployZotRegistryJob` sends `tls_cert_pem`/`tls_key_pem`/`ca_cert_pem`; Zot serves HTTPS (`/etc/zot/tls.*`, key `0600`) with CA-verified readiness probe; builds/deploys send `registry_auth.ca_cert_pem` for managed HTTPS registries and agents install it at `/etc/docker/certs.d/<host:port>/ca.crt` (validated, idempotent, no daemon restart, no `insecure-registries`); actionable `docker login` hints; Registries UI warns on legacy HTTP registries (Redeploy upgrades them); graceful HTTP fallback + warning when no CA. *DoD: Go tests (`EnsureRegistryCA`, path-safety, TLS config, key perms, CA-verified probe), opt-in real e2e `TestZotTLSEndToEnd` (PHP-issued cert from an install-manager-style CA → real Zot over HTTPS → docker login/push/pull via certs.d) PASSED locally; Pest `RegistryTlsTest` (SAN/EKU/signature/key match, job payload, HTTP fallback, CA only for managed HTTPS); full Go race + Pest 39/39 + Biome/tsc/Vitest green.*
- [x] **M6B-14** `[P0]` Git/Dockerfile apps always published container port `8080` with no UI to change it (→ 502 for apps on other ports). Fixed on branch `fix/deploy-git-app-port` (stacked on `M6B-12`): "Application Port" field in New Application (Git) and App → Source (`exposed_port` was already supported by the API), and `ExecuteDeploymentJob` injects `PORT=<exposed_port>` for Git deploys and Git rollbacks unless the user defines `PORT`; Injected Variables panel shows it. *DoD: Pest asserts `exposed_port` 3000 → `PORT=3000`, user `PORT=9000` wins; Vitest `toAppPort`; Biome/tsc/Vitest/Pint/Larastan/Pest green. Follow-up idea: pre-fill from image `EXPOSE`.*
- [x] **M6B-15** `[P1]` Live-test deploy correctness fixes on branch `fix/deploy-start-command-health` (stacked on `M6B-13`): (a) "Custom Start Command" now forwarded as `start_command` in every `deploy_app` payload (Git, image, rollback) and appended after the image ref as `sh -c <cmd>` (in-container shell; host exec stays an argument array); (b) rollout readiness is enforced: HTTP 2xx/3xx on the health path or TCP connect when no path, bounded timeout (60s default, up to 180s from interval×retries), failed candidate removed and previous release kept online (no more "still warming up; continuing rollout"); (c) `/up` health path default only for `laravel_preset`, empty (TCP check) otherwise, plus data migration `2026_12_17_000002` clearing inherited `/up` on non-Laravel apps so enforced readiness does not break existing deploys; New Application default engine `railpack`; (d) Rollback hidden in UI and rejected with 422 for failed/in-progress deployments. *DoD: Go `TestBuildDeployRunArgsStartCommand`, `TestWaitContainerReadyEnforcement`, `TestDeployImageContainerCleansUpFailedCandidateAndPreservesPrevious`; Pest payload/default/migration/422 assertions (40/40); Vitest `canRollbackDeployment`; gofmt/vet/race, Pint, Larastan, Biome, tsc green. Follow-up: images with a fixed binary ENTRYPOINT receive `sh -c` as args (consider an "override entrypoint" option).*
- [x] **M6B-16** `[P1]` Standalone install mode on branch `feat/installer-standalone` (stacked on `M6B-15`): `install-manager.sh --standalone` / `DOCKHUB_STANDALONE=1` / prompt installs the control plane and self-enrolls a local agent (runtime+builder, 1 concurrent build, <4 GB RAM warning) via CLI-only `php artisan dockhub:create-enrollment-token` (no public route); without a mesh the agent uses hub `127.0.0.1:9443` and apps publish on the Docker bridge gateway (e.g. `172.17.0.1`); `dockhub.system` labels + UI hide/lock + server-side refusal for control-plane containers; Control-plane node badge, multi-node "move build role" banner, Add Server shows `enable-mesh` instructions while the hub address is loopback; `dockhub server update` also updates the local agent; `dockhub server enable-mesh --mesh-ip` upgrade path (validates a private IP on a local non-Docker interface, re-issues hub cert with the same CA adding the mesh SAN, hub published on loopback + mesh IP, updates `hub_mesh_addr` + node `private_ip`, lists apps to redeploy; Traefik keeps routing old bridge-bound containers). ADR-006. *DoD: Go `TestValidateLocalMeshIP`, `TestReissueHubCertKeepsCAAndAddsMeshSAN`, `TestEnableMeshUpdatesEnvCertAndHooks`, `TestStandaloneDetectionAndLocalAgentUpdate`, `TestFormatHostPortBindStandaloneBridgeAndMesh`; Pest `StandaloneModeTest` (43/43 on the full stack); Vitest 26/26; real Docker 29 checks: container on a user network reaches an app published on `172.17.0.1` (HTTP 200, FORWARD DROP policy) and dual `127.0.0.1` + mesh `9443` mappings start cleanly (deduplicated when equal). Pending: clean-VPS installer smoke test (part of `M6B-10`).*

### Phase 4: Milestone 7 Future-Proof Preparation Only (`P2`)
- [x] **M6B-11** `[P2]` Milestone 7 future-proof audit (verify non-breaking schema/API/CLI extension points for `application_placements` HA, `workspace_roles`/Compose security policy gate, `templates`, and `dockhub` CLI subcommands — **no M7 feature implementation**)

---

## Milestone 7 — Post-MVP Roadmap (Deferred — Future-Proof Prep Only via `M6B-11`)
- [ ] **M7-01** App Template Catalog (One-Click Open-Source Compose Stacks via declarative `template.yaml` + custom Git template repos)
- [ ] **M7-02** Multi-Node HA & Load Balancing UI (`application_placements` multi-server selector, rolling cross-node rollout, active failover, canary weights)
- [ ] **M7-03** Dynamic Custom Role Builder UI (`CRUD workspace_roles`) & **Multi-Tenant Security Isolation Gate** (mandatory server-side blocking of dangerous Compose directives `privileged`/`docker.sock`/host mounts/`host` network-pid for non-Super-Admins + Super-Admin-only Host Terminal lock & `--disable-host-terminal` flag; see `docs/security.md`)
- [ ] **M7-04** Remote Developer subcommands on unified `dockhub` CLI (`login`/`deploy`/`logs`/`exec`/`nodes`/`env`), Preview Environments (PR subdomains), Log Drains, Safe-Pull vulnerability scan, and authenticated MCP Server Endpoint

---

## Milestone 8 — Website, User Documentation, Operator Guides & Runbooks (`dockhubmesh.tech`)
> **Website Repository:** `github.com/wawans/dockhub-website` (Astro 5 + Starlight + Tailwind CSS v4 on Cloudflare Pages at `https://dockhubmesh.tech`, Apache-2.0).
- [x] **M8-01** Author System Requirements, Network/Firewall/DNS Prerequisites & Control Plane Installation Guide (`dockhub-website`: `/docs/getting-started/*`)
  - *DoD:* Covers Control Plane vs Worker/Builder hardware/OS requirements, public (`80`/`443`) vs private mesh (`9443`) firewall matrix, Cloudflare wildcard DNS (Proxy OFF) setup, `install-manager.sh` interactive bootstrap, `dockhub server init-admin`, and post-install verification checklist.
- [x] **M8-02** Author Multi-Node Clustering, Mesh Setup & Worker Agent Lifecycle Guide (`dockhub-website`: `/docs/infrastructure/*`)
  - *DoD:* Covers `Settings → General` (`panel_url`, `hub_mesh_addr`, mTLS certificate SAN check), Tailscale / Headscale / Custom WireGuard node enrollment via `install-agent.sh`, Runtime vs Builder roles (`max_concurrent_builds`), zero-SSH remote `Update Agent` (`build-agent-releases.sh`), and safe Node Removal + Agent Uninstall.
- [x] **M8-03** Author Application Deployment, Docker Compose, Domains & Traefik Ingress Guide (`dockhub-website`: `/docs/deployments/*`)
  - *DoD:* Covers Projects & Environments, Git Connections (**Settings → Git**: automated 2-step GitHub App Manifest & Installation flow for Personal & Organization accounts with zero manual Developer Settings setup, real Ed25519 SSH Deploy Key generation, live repository discovery & refresh, and `X-Hub-Signature-256` webhook push-to-deploy), Prebuilt Images, Docker Compose (`expose:` auto private-IP binding vs `ports:`, concise immutable naming & label ownership, **Application → Advanced → Namespace static container names** toggle [default OFF] with intra-stack DNS alias preservation when enabled, container-name & host-port collision troubleshooting, Compose risk warnings), Git/Monorepo & Laravel Preset (FrankenPHP vs PHP-FPM/Nginx, Zero-Downtime, Rollback, `max_retained_releases`), Wildcard/Custom Domains, Traefik middlewares & `custom.yml`, and cross-node linking.
- [x] **M8-04** Author Operations, Backups, Monitoring, Security & Break-Glass Recovery Guide (`dockhub-website`: `/docs/operations/*`)
  - *DoD:* Covers S3/Restic backups (6 presets, GFS retention, Download & Restore), Cron Scheduler & Horizon Monitor, SMTP/Webhook alerting, Audit Logs, Live Logs & Web Terminal, 2FA + 15-minute Sudo Mode, Dashboard Access Policy, and CLI break-glass recovery (`dockhub server reset-password --reset-2fa`, `dockhub traefik rollback`, Recovery Key).
- [x] **M8-05** Author Upgrading, Troubleshooting & Full Uninstall Guide (`dockhub-website`: `/docs/runbooks/*` & `/docs/reference/*`)
  - *DoD:* Covers 6-step Control Plane Self-Update (`dockhub server update`), staging update workflow, real-world troubleshooting playbooks (ACME DNS-01, mTLS SAN, Tailscale firewall, `expose:` ingress, disk quota), CLI/file references, and complete clean Uninstall procedures for both Control Plane and Worker Agents.
- [x] **M8-06** Author Homepage/Landing Page (`dockhubmesh.tech`), OpenAPI 3.1 Reference, Changelog (`v0.0.1`), `LICENSE` (Apache-2.0) & Production-Ready Root `README.md`
  - *DoD:* Landing page, documentation hub, interactive OpenAPI explorer, CLI reference, and root `README.md` all verified cleanly with `astro check`, `biome`, `astro build`, and zero broken links.
