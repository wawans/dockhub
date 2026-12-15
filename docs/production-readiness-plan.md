# Dockhub — MVP v1.0 Production Readiness Plan (Milestone 6B)

> **Purpose:** Self-contained, handoff-safe execution blueprint to take Dockhub from **Staging-Ready MVP (`M1`–`M6`)** to a hardened, verifiable **Production Release (`v1.0.0`)**.  
> **Scope Boundary (Locked):**
> - **In Scope:** Milestones 1–6 (MVP) production hardening (`M6B-01` – `M6B-10`) and lightweight Milestone 7 future-proof hygiene (`M6B-11`).
> - **Milestone 7 (`M7-01` – `M7-04`):** **Future-proof preparation ONLY** (non-breaking schema/API/CLI extension points). Do **NOT** build M7 features during this cycle.
> - **Milestone 8 (`M8-01` – `M8-06`):** **Deferred / Out of Scope** for now. Do not start user documentation guides until explicitly requested.
> - **Git Rule:** Work on short-lived feature branches (`fix/...` or `feat/...`), commit cleanly with Conventional Commits, update `docs/TASKS.md` and `docs/STATE.md` after every task, and **NEVER run `git push`** without explicit user instruction.

---

## Execution Overview

| Phase | Tasks | Priority | Goal |
|---|---|---|---|
| **Phase 1: Security & CI Green** | `M6B-01` – `M6B-03` | `P0` | Close all 5 production security blockers and make CI 100% green (`web`, `api`, `agent`, `contracts`). |
| **Phase 2: Real Runtime Wiring** | `M6B-04` – `M6B-07` | `P0`/`P1` | Replace remaining MVP stubs (Backups/GFS/Restore, Rollback, Scheduled Tasks, Self-Update, Traefik Restart). |
| **Phase 3: Production Packaging & Smoke Test** | `M6B-08` – `M6B-10` | `P0`/`P1` | Harden `install-manager.sh`, `docker-compose.prod.yml`, Nginx/SPA bundle, and pass clean-VPS E2E (`v1.0.0-rc.1`). |
| **Phase 4: M7 Future-Proof Prep** | `M6B-11` | `P2` | Audit & lock non-breaking extension points for post-MVP Milestone 7 without building M7 features. |

---

## Phase 1 — Security Blockers & CI Green (`P0`)

### `M6B-01` — Lock Down Internal Endpoints, Webhooks & Secret Defaults (`P0`)
- **Suggested Branch:** `fix/security-internal-auth-and-webhooks`
- **Target Files:**
  - `apps/api/app/Http/Api/V1/Controllers/TraefikConfigController.php` (`dynamicProvider`)
  - `apps/api/app/Domains/Ingress/Services/TraefikDynamicConfigBuilder.php` (`defaultStaticYaml`)
  - `apps/api/app/Http/Api/V1/Controllers/DeploymentController.php` (`webhook`)
  - `apps/api/routes/api.php`
  - `apps/api/config/dockhub.php`
  - `services/agent/internal/hub/stream_bridge.go` (`ValidateOrigin`)
  - `services/agent/cmd/dockhub-hub/main.go`
- **Implementation Checklist:**
  1. **Traefik Dynamic Provider Auth:** In `TraefikConfigController::dynamicProvider`, require a valid `X-Dockhub-Hub-Secret` header unconditionally (reject empty/missing header with `401`). Update `TraefikDynamicConfigBuilder::defaultStaticYaml` (and `install-manager.sh` in `M6B-08`) so Traefik's HTTP provider sends `headers: { X-Dockhub-Hub-Secret: "${DOCKHUB_HUB_INTERNAL_SECRET}" }`.
  2. **Deploy Webhook Auth:** In `DeploymentController::webhook` (`POST /api/v1/webhooks/git/{application}`), enforce token/HMAC verification against the application's persisted `deploy_hook_token` (`X-Dockhub-Token` header or `?token=` query param using `hash_equals`, rejecting missing/invalid tokens with `401`) and apply `throttle:60,1` middleware in `routes/api.php`.
  3. **Remove Hardcoded Secret Fallback:** In `apps/api/config/dockhub.php`, remove `'dockhub-dev-hub-secret'` default. Ensure internal endpoints fail closed (`503`/`401`) if `DOCKHUB_HUB_INTERNAL_SECRET` is empty outside `testing`.
  4. **Fail-Closed WebSocket Origin Guard:** In `services/agent/internal/hub/stream_bridge.go`, change `ValidateOrigin` so empty `AllowedOrigins` returns `false` by default (unless an explicit dev-only allow-all flag is enabled for local tests).
- **Verification & DoD:**
  - Add Pest tests verifying `401` on missing/wrong `X-Dockhub-Hub-Secret` for `/api/v1/internal/traefik/config` and `401` on unauthenticated `/api/v1/webhooks/git/{application}` calls.
  - Add Go unit test verifying `ValidateOrigin` rejects requests when `AllowedOrigins` is empty.
  - Run `pint --test`, `phpstan`, `pest`, and `go test -race ./internal/hub/...`.

### `M6B-02` — Enforce Dashboard Access Policy (`ip_allowlist` & `mesh_only`) (`P0`)
- **Suggested Branch:** `feat/security-dashboard-access-policy`
- **Target Files:**
  - `apps/api/app/Http/Middleware/` (new `EnforceDashboardAccessPolicy.php`)
  - `apps/api/bootstrap/app.php`
  - `apps/api/app/Domains/Settings/Services/InstanceSettingsResolver.php`
  - `apps/api/app/Http/Api/V1/Controllers/OperationsController.php`
  - `apps/api/tests/Feature/OperationsAndBackupsTest.php`
- **Implementation Checklist:**
  1. Implement `EnforceDashboardAccessPolicy` middleware checking cached `security_settings.dashboard_access_mode`:
     - `public`: allow all.
     - `mesh_only`: allow loopback + RFC1918 private + Tailscale/Headscale CGNAT (`100.64.0.0/10`) + ULA IPv6 (`fc00::/7`).
     - `ip_allowlist`: allow client IP matching configured `allowed_cidrs` (IPv4/IPv6 CIDR matching).
  2. Exempt internal container health/hub/traefik routes (`/api/v1/health`, `/api/v1/internal/*`, `/api/v1/webhooks/*`) from dashboard IP blocks so agents, Traefik, and GitHub webhooks never break.
  3. Invalidate the cached policy immediately in `OperationsController::updateSecuritySettings`, and optionally sync `ipAllowList` middleware into `/opt/dockhub/traefik/dynamic/panel.yml` when Traefik dir is mounted.
  4. Review `$middleware->trustProxies(at: ...)` in `apps/api/bootstrap/app.php` so trusted proxies default to private Docker/loopback CIDRs (configurable via `TRUSTED_PROXIES`), preventing `X-Forwarded-For` spoofing if directly reachable.
- **Verification & DoD:**
  - Pest tests covering `public`, `ip_allowlist` (allowed vs `403` blocked IP), and `mesh_only` (`100.64.x.x` allowed vs public IP `403`).

### `M6B-03` — Restore 100% Green CI Across Go, PHP & OpenAPI (`P0`)
- **Suggested Branch:** `fix/ci-lint-sodium-memory`
- **Target Files:**
  - `services/agent/cmd/dockhub-agent/main.go`
  - `services/agent/internal/agent/cli.go`
  - `services/agent/internal/agent/self_update_test.go`
  - `apps/api/composer.json`
  - `apps/api/Dockerfile`
  - `apps/api/phpunit.xml`
  - `.github/workflows/ci.yml`
- **Implementation Checklist:**
  1. Fix all 6 `golangci-lint` issues:
     - `cmd/dockhub-agent/main.go:82,176,250`: replace `err == flag.ErrHelp` with `errors.Is(err, flag.ErrHelp)`.
     - `internal/agent/cli.go:27`: add doc comment on exported `DefaultConfigPath` const block.
     - `internal/agent/cli.go:212`: rewrite `if-else` chain as `switch`.
     - `internal/agent/self_update_test.go:20`: rename unused `r *http.Request` to `_ *http.Request`.
  2. Add `"ext-sodium": "*"` to `apps/api/composer.json`, add `sodium` to `.github/workflows/ci.yml` `setup-php` extensions, and verify `sodium` is enabled in `apps/api/Dockerfile`.
  3. Set PHP `memory_limit=512M` in `apps/api/Dockerfile` (FrankenPHP `php.ini` override) and pass `-d memory_limit=512M` in `.github/workflows/ci.yml` for Pest so Scramble OpenAPI 3.1 generation never OOMs at `128M`.
  4. Ensure Pest runs deterministically without hanging on unreachable `http://hub:9444` (explicit test default or `Http::preventStrayRequests()` / test-level fake where needed).
- **Verification & DoD:**
  - `golangci-lint run ./...`, `go vet ./...`, `go test -race ./...` all pass with 0 issues.
  - `pint --test`, `phpstan`, `pest` (100% tests passing), `biome check`, `tsc --noEmit`, `vitest`, `vite build`, and `buf lint` all pass cleanly.

---

## Phase 2 — Replace Remaining Core MVP Stubs with Real Runtime Execution (`P0` / `P1`)

### `M6B-04` — Fault-Tolerant Real Backups, Safe GFS Pruning & Restore/Download (`P0`)
- **Suggested Branch:** `fix/backups-real-execution-and-restore`
- **Target Files:**
  - `apps/api/app/Http/Api/V1/Controllers/BackupController.php`
  - `apps/api/app/Domains/Operations/Jobs/RunBackupJob.php`
  - `apps/api/routes/api.php`
  - `services/agent/internal/agent/runner.go`
  - `services/agent/internal/backup/engine.go` & `s3_client.go`
  - `apps/web/src/api/httpClient.ts` & `apps/web/src/features/backups/`
- **Implementation Checklist:**
  1. **Fix Invariant #8 Violation in `BackupController::triggerPolicy`:** Create `BackupRun` with `status: 'queued'`, `size_bytes: 0`, `duration_ms: 0`, `log_summary: ['[backup] Queued manual backup run']`. Remove hardcoded `48 MB` fake logs and **remove GFS pruning from the HTTP controller**.
  2. **Harden `RunBackupJob`:**
     - Mark run `failed` (`failure_stage: 'node_offline'`) if worker node is offline instead of silently returning.
     - Resolve real database credentials/user from the target container (or policy metadata) instead of hardcoding `'username' => 'dockhub'`.
     - Pass ephemeral `restic_password` when `backup_engine === 'restic_volume'`, and scrub it in agent logs.
     - Run GFS retention pruning **strictly after** agent confirms clean upload + checksum verification, AND delete pruned remote objects/snapshots or mark them pruned consistently.
  3. **Real `ListDatabases`:** Add `list_databases` command on `dockhub-agent` (inspecting PostgreSQL/MySQL/MongoDB inside target container via `exec.CommandContext` arg slices) and wire `BackupController::listContainerDatabases` via `HubClient` (removing hardcoded `['dockhub', 'app_production']`).
  4. **Real Snapshot Download & Restore:**
     - Add `GET /api/v1/backups/snapshots/{snapshot}/download` (SigV4 presigned GET URL with short TTL, e.g., 5 minutes, audited).
     - Add `POST /api/v1/backups/snapshots/{snapshot}/restore` (Sudo Mode protected, dispatches `restore_backup` agent command for DB or Restic volume restore, records audit log & restore status).
     - Wire Download & Restore buttons in `apps/web` `BackupSnapshotsModal`.
- **Verification & DoD:**
  - Pest tests verifying `triggerPolicy` creates `queued` run without premature GFS pruning, failed backup never prunes old snapshots, and restore requires Sudo Mode.
  - Go unit tests (`go test -race ./internal/backup/...`) for `list_databases`, `restore_backup`, and `AbortMultipartUpload` safety.
  - Export updated `contracts/openapi.yaml`.

### `M6B-05` — Real One-Click Deployment Rollback (`P0`)
- **Suggested Branch:** `fix/deployments-real-rollback`
- **Target Files:**
  - `apps/api/app/Http/Api/V1/Controllers/DeploymentController.php` (`rollback`)
  - `apps/api/app/Domains/Deployments/Jobs/ExecuteDeploymentJob.php`
  - `apps/api/tests/Feature/DeploymentsAndGitTest.php`
- **Implementation Checklist:**
  1. Replace stubbed `DeploymentController::rollback` (hardcoded `status: 'running'`, `duration_ms: 4200`, fake logs) with a queued `Deployment` (`trigger: 'rollback'`, `status: 'queued'`, `image_tag` & `image_digest` copied from target retained release) that dispatches `ExecuteDeploymentJob`.
  2. Update `ExecuteDeploymentJob` to detect `trigger === 'rollback'` and redeploy the retained `image_tag` directly via `deploy_app` on the target node (skipping Git clone/BuildKit rebuild) with real live log streaming.
  3. Only flip `is_active = true` (and unset previous active release) **after** the agent reports the rolled-back container healthy/running; on failure keep previous active release intact.
- **Verification & DoD:**
  - Pest test verifying rollback dispatches `ExecuteDeploymentJob` with retained `image_tag`, streams real status transitions, and blocks rollback to pruned releases (`409`).

### `M6B-06` — Real Application Cron Execution (`RunScheduledTaskJob`) (`P0`)
- **Suggested Branch:** `feat/scheduler-real-command-exec`
- **Target Files:**
  - `services/agent/internal/dockerops/runtime.go` (or new `cron.go`)
  - `services/agent/internal/agent/runner.go` (`run_scheduled_task`)
  - `apps/api/app/Domains/Operations/Jobs/RunScheduledTaskJob.php`
  - `apps/api/tests/Feature/OperationsAndBackupsTest.php`
- **Implementation Checklist:**
  1. Add `run_scheduled_task` command on `dockhub-agent`:
     - `docker_exec` mode: runs `docker exec <container> sh -c <command>` **inside the target container** via `exec.CommandContext(ctx, "docker", "exec", targetID, "sh", "-lc", command)` (zero host shell interpolation; enforce timeout via `context.WithTimeout`).
     - `ephemeral_container` mode: runs `docker run --rm ...` using the application's image/network with resource caps.
     - Scrub registered secrets from stdout/stderr and return `exit_code`, `duration_ms`, and truncated `output`.
  2. Update `RunScheduledTaskJob`:
     - Resolve the exact `Node` hosting the target container/application (fail cleanly if container/node is missing or offline instead of marking `'healthy'` on offline node!).
     - Dispatch `run_scheduled_task` via `HubClient` and persist real `exit_code`, `status` (`healthy` iff `exit_code === 0`, else `failed`), `duration_ms`, and redacted output summary.
- **Verification & DoD:**
  - Go unit tests verifying argument construction, timeout handling, and secret redaction.
  - Pest tests verifying `RunScheduledTaskJob` resolves the right node, dispatches `run_scheduled_task`, and records failed status on non-zero exit or offline node.

### `M6B-07` — Real Control Plane Self-Update & Traefik Restart Alignment (`P1`)
- **Suggested Branch:** `feat/system-self-update-and-traefik-restart`
- **Target Files:**
  - `services/agent/cmd/dockhub/main.go` (`runSelfUpdate`, `handleTraefik`)
  - `services/agent/internal/updater/updater.go`
  - `apps/api/app/Http/Api/V1/Controllers/TraefikConfigController.php`
  - `apps/api/app/Http/Api/V1/Controllers/SettingsController.php` (add `GET /api/v1/system/version`)
  - `apps/web/src/features/settings/AboutTab.tsx`
  - `apps/web/src/api/httpClient.ts` & `queries.ts`
- **Implementation Checklist:**
  1. **Real `dockhub server update --version=vX.Y.Z`:**
     - `PreFlightCheck`: verify Docker daemon healthy, free disk threshold, and compose file readable.
     - `SnapshotState`: run real `docker compose exec -T postgres pg_dump` to `/opt/dockhub/backups/pre-update-<ts>.sql.gz` + backup `.env` and `docker-compose.prod.yml`.
     - `ApplyUpdate`: update `DOCKHUB_VERSION=<targetVersion>` in `/opt/dockhub/.env`, run `docker compose pull`, `docker compose up -d`, and `docker compose exec -T api php artisan migrate --force`.
     - `VerifyHealth`: check `docker compose exec -T api curl -fsS http://127.0.0.1:8000/api/v1/health` (works even without host port `8000` exposed).
     - `Rollback`: restore previous `DOCKHUB_VERSION` in `.env`, run `docker compose up -d`, and report rollback status cleanly.
  2. **Real `AboutTab` Version Info:** Expose `GET /api/v1/system/version` returning real installed `DOCKHUB_VERSION`, runtime stack versions, and cached latest GitHub Release check (graceful fallback if offline). Remove hardcoded `v1.0.4`/`v1.1.0` and fake `setInterval` animation; display exact host update command (`sudo systemctl start dockhub-updater` / `sudo dockhub server update --version=...`) or real host updater trigger if socket/signal is present.
  3. **Traefik `.env.traefik` Path & Restart Honesty:**
     - Align `.env.traefik` path to one canonical mount (`/opt/dockhub/traefik/.env.traefik` in both `docker-compose.prod.yml` and `TraefikConfigController::persistTraefikFiles`, and update `dockhub traefik rollback`).
     - In `TraefikConfigController::restart`, avoid pretending Traefik restarted if API has no host Docker socket — either trigger a validated host-side helper or return clear `restart_instruction` (`sudo dockhub traefik restart`) while keeping `restart_required` truthful until Traefik actually reloads.
- **Verification & DoD:**
  - Go tests for `updater` & `cmd/dockhub` update/rollback hooks.
  - Pest tests for `/api/v1/system/version` and Traefik config persistence path.
  - `apps/web` `biome`, `tsc`, `vitest`, `vite build` pass.

---

## Phase 3 — Production Packaging, Installer & Clean-VPS Verification (`P0` / `P1`)

### `M6B-08` — Harden `deploy/docker-compose.prod.yml` & `deploy/install-manager.sh` (`P0`)
- **Suggested Branch:** `feat/deploy-prod-installer-hardening`
- **Target Files:**
  - `deploy/docker-compose.prod.yml`
  - `deploy/install-manager.sh`
  - `deploy/install-agent.sh`
  - `deploy/systemd/dockhub-updater.service`
- **Implementation Checklist:**
  1. **Sync `deploy/docker-compose.prod.yml` with staging lessons:**
     - Add `DOCKHUB_TRAEFIK_DIR: /opt/dockhub/traefik` and `DOCKHUB_DOWNLOADS_DIR: /opt/dockhub/downloads` to `api`.
     - Mount `/opt/dockhub/downloads:/opt/dockhub/downloads:ro` into `api`.
     - Align `traefik` `env_file` to `/opt/dockhub/traefik/.env.traefik`.
     - Ensure `horizon` and `scheduler` share required env/Redis configuration (`QUEUE_CONNECTION=redis`, `CACHE_STORE=redis`, `SESSION_DRIVER=redis`, `DOCKHUB_HUB_INTERNAL_SECRET`, `DOCKHUB_HUB_INTERNAL_URL=http://hub:9444`).
     - Ensure `hub` receives non-empty `DOCKHUB_ALLOWED_ORIGINS`.
  2. **Make `deploy/install-manager.sh` truly self-contained for a fresh Linux VPS:**
     - Fetch `docker-compose.prod.yml`, `dockhub-updater.service`, `dockhub` CLI (`linux-${GOARCH}`), and `dockhub-agent-linux-{amd64,arm64}` + `checksums.txt` from GitHub Releases (with SHA-256 verification), installing `dockhub` to `/usr/local/bin/dockhub` and populating `/opt/dockhub/downloads/` + `latest.json`.
     - Auto-generate Internal CA + Hub mTLS certificates (`/opt/dockhub/certs/{ca.crt,ca.key,hub.crt,hub.key}`, `0600` keys) with SAN covering `CONTROL_PLANE_MESH_IP`, `127.0.0.1`, and `hub`.
     - Write complete `.env` (`QUEUE_CONNECTION=redis`, `CACHE_STORE=redis`, `SESSION_DRIVER=redis`, `DOCKHUB_ALLOWED_ORIGINS=https://${PANEL_DOMAIN}`, `DOCKHUB_TRAEFIK_DIR=/opt/dockhub/traefik`, `DOCKHUB_DOWNLOADS_DIR=/opt/dockhub/downloads`).
     - Generate `traefik.yml` using `providers.file.directory: "/etc/traefik/dynamic"` (not single `filename`), include `X-Dockhub-Hub-Secret` header on `providers.http`, and generate initial `/opt/dockhub/traefik/dynamic/panel.yml` routing `PANEL_DOMAIN` (`/api`, `/install-agent.sh`, `/downloads` → `api:8000`; `/ws` → `hub:9444`; `/` → `web:80`).
     - Bootstrap Super Admin password via stdin/prompt (avoid leaking password in process args `ps aux`).
- **Verification & DoD:**
  - `bash -n deploy/install-manager.sh deploy/install-agent.sh` passes.
  - `docker compose -f deploy/docker-compose.prod.yml config` validates cleanly with sample `.env`.

### `M6B-09` — Frontend Production Hardening (Nginx & Bundle Code-Splitting) (`P1`)
- **Suggested Branch:** `feat/web-prod-nginx-and-splitting`
- **Target Files:**
  - `apps/web/Dockerfile`
  - `apps/web/vite.config.ts`
  - `apps/web/src/App.tsx` (lazy route/heavy widget splits)
- **Implementation Checklist:**
  1. Harden Nginx config in `apps/web/Dockerfile`: enable `gzip` (js/css/json/svg), set `Cache-Control: public, max-age=31536000, immutable` on `/assets/`, `Cache-Control: no-cache` on `index.html`, disable `server_tokens off`, and add security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`).
  2. Configure Vite `manualChunks` and/or `React.lazy` for heavy editor/chart/terminal libraries (`@monaco-editor/react`, `@xterm/xterm`, `@xyflow/react`, `recharts`) so the main entry chunk stays below Vite's `500 kB` threshold.
- **Verification & DoD:**
  - `npm run lint && npm run typecheck && npm run test && npm run build` passes with zero >500 kB entry-chunk warnings.

### `M6B-10` — Clean-VPS E2E Smoke Test & Release Candidate (`v1.0.0-rc.1`) (`P0`)
- **Suggested Branch:** `chore/release-v1-rc1-verification`
- **Acceptance Matrix (Fresh VPS + 1 Worker Node):**
  1. Fresh Control Plane install via `install-manager.sh` (all 7 containers healthy, HTTPS panel live, no `/setup` route).
  2. Login + 2FA TOTP setup + 15m Sudo Mode + `Settings → Security` IP Allowlist/Mesh-Only check.
  3. Worker enrollment via `install-agent.sh` over Tailscale/mesh (mTLS verified, live metrics, Host Terminal, Volume Browser).
  4. GitHub App Manifest flow + live repo import + Git Compose & Dockerfile/Laravel deploy + One-Click Rollback.
  5. Traefik Wildcard `*.domain` + Custom Domain + Middleware routing verified live.
  6. Real S3 Backup run + verified checksum + safe GFS retention + Snapshot Download & Restore.
  7. Real Scheduled Task execution (`docker exec` exit code & redacted logs).
  8. Remote `upgrade_agent` and `dockhub server update` dry-run + rollback verification.
  9. GitHub Actions CI green on `main` (after user approves push) and `v1.0.0-rc.1` tag builds GHCR multi-arch images + static binaries + `checksums.txt`.

---

## Phase 4 — Milestone 7 Future-Proof Preparation Only (`P2`)

### `M6B-11` — Milestone 7 Future-Proof Contract & Schema Audit (`P2`) — **AUDITED & VERIFIED**
- **Suggested Branch:** `chore/m7-future-proof-audit`
- **Strict Scope Rule:** **Preparation ONLY — zero M7 feature implementation.**
- **Verified Extension Points (Zero Breaking Changes Required for M7):**
  1. **Multi-Node HA (`M7-02`):** `application_placements` (`0001_01_01_000007_create_projects_and_workloads_tables.php`) already models many-to-many `(application_id, node_id)` with `desired_replicas`, `weight`, `is_primary`, and `UNIQUE (application_id, node_id)`. `TraefikDynamicConfigBuilder` emits standard `loadBalancer.servers` arrays, so multi-backend HA is purely additive.
  2. **Multi-Tenant Security Isolation Gate (`M7-03`):** `workspace_roles.permissions` (`jsonb`), `Permission` enum (already separates `host.terminal`, `traefik.config.manage`, `backups.restore`), and `applications.advanced_config` (`jsonb`) require zero breaking schema changes to add server-side Compose policy enforcement or agent `--disable-host-terminal`.
  3. **App Template Catalog (`M7-01`):** `stacks` table already includes nullable `template_id` (`varchar(120)`) and `template_version` (`varchar(64)`). `GET /api/v1/templates` returns `{ data: [...] }` ready for additive fields (`compose_yaml`, `variables`, `source_repo`).
  4. **Remote Developer CLI (`M7-04`):** `services/agent/cmd/dockhub/main.go` top-level commands are cleanly scoped to `server`, `traefik`, `version`, and `help` — reserving `login`, `deploy`, `logs`, `exec`, `nodes`, and `env` with zero collisions.
  5. **OpenAPI 3.1 Contract:** Re-exported `contracts/openapi.yaml` cleanly (0 warnings) covering all v1.0 endpoints including `/api/v1/system/version`, `/api/v1/backups/snapshots/{snapshot}/download`, and `/api/v1/backups/snapshots/{snapshot}/restore`.

---

## Mandatory Agent Handoff Protocol (Mid-Process Resume Guide)

Any agent/model picking up or pausing work on Milestone 6B MUST follow these steps:
1. **Startup:** Read `AGENTS.md` → `docs/STATE.md` → `docs/TASKS.md` → `docs/production-readiness-plan.md`.
2. **One Task Per Short-Lived Branch:** Checkout a branch matching the task's `Suggested Branch`, implement ONLY that task's scope, and run its exact verification commands.
3. **Update Tracking Before Stopping:**
   - Check `[x]` in `docs/TASKS.md` ONLY if full DoD passes (use `[~]` if partially complete, `[!]` if blocked).
   - Update `docs/STATE.md` with exact completed tasks, modified files, blockers, and the next concrete task ID (`M6B-##`).
4. **Commit Locally (Never Push Unasked):**
   - Finished task: squash/commit with Conventional Commit (`fix(<scope>): ... [M6B-##]` or `feat(<scope>): ... [M6B-##]`).
   - Interrupted mid-task: commit with `wip(<scope>): <summary> [M6B-##]`.
5. **Resume Prompt for Next Session / Model:**
   > *"Read `AGENTS.md`, `docs/STATE.md`, `docs/TASKS.md`, and `docs/production-readiness-plan.md`, then continue the next active `M6B-##` task."*
