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
- [ ] **M1-06** Create `mise.toml`, root `Makefile`, and `docker-compose.dev.yml` (PostgreSQL 17, Redis, Mailpit, MinIO, Traefik dev)
  - *DoD:* `make dev-up` starts all dev infra services cleanly and passes healthchecks.
- [ ] **M1-07** Scaffold `apps/api` (Laravel 13, PHP 8.4 FrankenPHP, Sanctum, Horizon, Reverb, Socialite, Scramble, Pest, Pint, Larastan)
  - *DoD:* `GET /api/v1/health` returns `200`, OpenAPI docs generate at `/docs/api`, Pest + Pint + Larastan pass.
- [ ] **M1-08** Scaffold `apps/web` (React 19, TS strict, Vite 6, Tailwind v4, shadcn/ui, TanStack Router/Query, Biome, Vitest, react-i18next EN/ID)
  - *DoD:* `styles/tokens.css`, `useTheme()` (Light/Dark/System, no-FOUC), `AppShell` + core `components/patterns/*` work across `base`/`sm:`/`md:`/`lg:`/`xl:`, Biome + `tsc` + Vitest pass.
- [ ] **M1-09** Scaffold `services/agent` (Go 1.24+ module, `cmd/dockhub-agent`, `cmd/dockhub-hub`, `cmd/dockhub`, protobuf codegen, `log/slog`, secret redactor)
  - *DoD:* All 3 binaries build cleanly (`linux/amd64` & `linux/arm64`), `golangci-lint` & `go test -race ./...` pass.
- [ ] **M1-10** Add path-based GitHub Actions CI (`.github/workflows/ci.yml`) and release workflow (`.github/workflows/release.yml`)
  - *DoD:* Workflows validate cleanly and `make check` passes locally.

---

## Milestone 2 — Auth, Workspaces, RBAC, Nodes & Agent Hub
- [ ] **M2-01** Implement PostgreSQL migrations for Auth, Workspaces, `workspace_roles`, `workspace_members`, and `audit_logs`
- [ ] **M2-02** Implement Email/Password auth (Sanctum SPA + PAT CLI), `dockhub server init-admin` CLI bootstrap (no public `/setup`), Web Forgot Password (SMTP) + `dockhub server reset-password [--reset-2fa]` break-glass CLI, 2FA TOTP, and Workspace Policies + Permission Enum (cached in Redis)
- [ ] **M2-03** Implement Dynamic Auth Providers UI & API (Google OAuth, GitHub, Generic OIDC discovery, `allow_auto_register=false` default)
- [ ] **M2-04** Implement `nodes`, `node_enrollment_tokens`, and one-liner `install-agent.sh` generator (Tailscale / Headscale / Custom BYON)
- [ ] **M2-05** Implement `dockhub-hub` ↔ `dockhub-agent` gRPC TLS 1.3 `ControlChannel` (enrollment, heartbeat, reconnect backoff, `SyncInventory`, `PushMetrics`)
- [ ] **M2-06** Build Golden Reference UI feature `features/nodes/` (Nodes List/Detail, responsive table→card, live CPU/RAM/Disk metrics, enrollment wizard, `supports_disk_quota` indicator, EN/ID i18n, Light/Dark)

---

## Milestone 3 — Core Docker, Compose Stacks, Resource Plans, Logs & Terminal
- [ ] **M3-01** Implement `projects`, `environments`, `resource_plans`, `applications`, `application_placements`, `application_processes`, `stacks`, `env_variables`, `containers`, `docker_volumes`, `docker_networks` migrations & APIs
- [ ] **M3-02** Implement `dockhub-agent` Docker & Compose operations (`DeployProcess` for images, `DeployComposeStack`, `ManageDockerObject`, Volume/Network CRUD, `PruneResources`)
- [ ] **M3-03** Implement **In-Place CPU/RAM/Restart Update** (`UpdateContainerResources`) + 2-Layer Disk Quota (XFS `pquota` hard limit + soft disk usage monitoring) + automatic container log rotation cap
- [ ] **M3-04** Implement **Adopt Existing Containers/Stacks** + **Unused/Dangling Badges** + disk-threshold auto-prune policy
- [ ] **M3-05** Implement `StreamService` (`StreamLogs` & `ExecTerminal` PTY) with 60s JWT stream tickets, `audit_logs`, secret redaction, and `xterm.js` UI (+ mobile extra-key bar `md:hidden`)
- [ ] **M3-06** Build UI for Projects/Environments, Applications (Image), Compose Stacks (Monaco YAML editor), Containers/Volumes/Networks, Resource Plans, and Encrypted Env Variables

---

## Milestone 4 — Ingress (Cloudflare + Traefik v3 1-Hop) & Cross-Node Networking
- [ ] **M4-01** Implement `cluster_domains`, `domains`, `traefik_routes`, and `resource_links` migrations & APIs
- [ ] **M4-02** Implement Cloudflare DNS API adapter (Wildcard `*.domain.com` ACME DNS-01, auto A/CNAME records, DNS verification, Custom SSL upload)
- [ ] **M4-03** Implement Traefik v3 Dynamic HTTP Provider endpoint (`/internal/traefik/config`) for 1-Hop Control Plane Edge (path routing, middlewares: Force HTTPS, Basic Auth, IP Allowlist, Rate Limit, Max Body Size, Custom Headers, Sticky Sessions, Healthcheck) + optional 1-Hop Direct Edge on public-IP workers
- [ ] **M4-04** Implement Cross-Node Internal Port Binding (`<private_ip>:<port>`) & `resource_links` auto-injection (`DB_HOST`, `DB_PORT`, `DATABASE_URL`)
- [ ] **M4-05** Build UI for Domain & SSL Management, Traefik Route & Middleware Inspector, and Cross-Node Service Linking

---

## Milestone 5 — Framework-First Builds, Git Integration, Zero-Downtime & Image Retention
- [ ] **M5-01** Implement `git_connections` (GitHub App + SSH Deploy Key) and webhook handler with **Monorepo `root_directory` & `watch_paths`** filtering
- [ ] **M5-02** Implement `dockhub-agent` BuildKit runner (CPU/RAM capped, concurrency=1 default, `--secret` build-time env, secret redaction) with **Railpack** & **Dockerfile** support
- [ ] **M5-03** Implement **First-Class Laravel Preset** (FrankenPHP default + PHP-FPM/Nginx toggle, Vite multi-stage build, `release_command`, Web + Queue Worker + Scheduler processes from 1 image)
- [ ] **M5-04** Implement **Role-Based Build Placement** (`runtime` vs `builder`), `container_registries` (External + opt-in 1-click Zot container on chosen Worker/Builder), **Zero-Downtime Rollout**, **One-Click Rollback**, and **Image Retention Policy** (`max_retained_releases` + pin protection)
- [ ] **M5-05** Build Deployments UI (live build log streaming, deployment history, pin/rollback, build provider selector, Laravel Preset toggles)

---

## Milestone 6 — Fault-Tolerant Backups, Scheduler, SMTP/Alerting, Canvas & Self-Update
- [ ] **M6-01** Implement `backup_destinations` (6 S3 presets: Custom S3, AWS S3, Backblaze B2, Cloudflare R2, Oracle Cloud, MinIO + `TestS3Connection`), `backup_policies`, `backup_runs`
- [ ] **M6-02** Implement Hybrid Backup engine in `dockhub-agent`: `ListDatabases`, streaming DB dumps (`pg_dump`/`mysqldump`/`mongodump`/`redis_rdb` → `.dump.zst` to S3, ephemeral fallback container, atomic `AbortMultipartUpload`, per-chunk retry, optional temp disk buffer) + Restic volume snapshots + safe GFS retention + One-Click Download & Restore (in-place / restore-to-new)
- [ ] **M6-03** Implement Application Cron Scheduler (`scheduled_tasks` / `scheduled_task_runs`) & System Scheduler / Horizon Monitor UI
- [ ] **M6-04** Implement `notification_channels` (6 SMTP presets: Custom, Gmail, Resend, Mailgun, Postmark, Brevo + Telegram/Discord/Slack/Webhook + Test button), `alert_rules`, and `audit_logs` viewer
- [ ] **M6-05** Build **Visual Infrastructure Canvas** (`@xyflow/react` on `md:`+, List View default on mobile `base`)
- [ ] **M6-06** Build Production Packaging (`deploy/docker-compose.prod.yml`, `install-manager.sh` interactive CLI wizard) and **Web UI Self-Update (`dockhub server update` 6-step flow with Pre-Flight Check & Auto-Rollback)**

---

## Milestone 7 — Post-MVP Roadmap
- [ ] **M7-01** App Template Catalog (One-Click Open-Source Compose Stacks via declarative `template.yaml` + custom Git template repos)
- [ ] **M7-02** Multi-Node HA & Load Balancing UI (`application_placements` multi-server selector, rolling cross-node rollout, active failover, canary weights)
- [ ] **M7-03** Dynamic Custom Role Builder UI (`CRUD workspace_roles`) & Multi-Tenant Client isolation guardrails
- [ ] **M7-04** Remote Developer subcommands on unified `dockhub` CLI (`login`/`deploy`/`logs`/`exec`/`nodes`/`env`), Preview Environments (PR subdomains), Volume File Browser, Log Drains, Safe-Pull vulnerability scan, and authenticated MCP Server Endpoint
