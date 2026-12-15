# Dockhub — Agent Instructions

Dockhub is a self-hosted multi-server Docker control plane with a clean visual infrastructure workflow, private mesh clustering (Tailscale / Headscale / Custom WireGuard), framework-first deployments, Docker Compose stacks, automated Cloudflare + Traefik v3 ingress, and fault-tolerant S3/Restic backups.

## 1. Mandatory Session Startup Order
Before making any changes, read these files in order:
1. `docs/STATE.md` — current milestone, active branch, in-progress work, and exact next action.
2. `docs/TASKS.md` — structured task backlog with unique IDs (`M1-01`, etc.) and Definition of Done.
3. Relevant domain spec(s):
   - System design & flows: `docs/architecture.md`
   - Security architecture & threat model: `docs/security.md`
   - UI tokens, Tailwind breakpoints, patterns: `docs/design-system.md`
   - PostgreSQL schema & conventions: `docs/database-schema.md`
   - Control Plane ↔ Agent gRPC/WS protocol: `docs/agent-protocol.md`
   - Milestones & Git workflow: `docs/roadmap.md`
   - Locked architectural decisions: `docs/adr/*.md`

## 2. Repository Map
- `apps/api/` — Laravel 13 Headless REST API (PHP 8.4, FrankenPHP, PostgreSQL, Redis, Horizon, Reverb, Scramble OpenAPI 3.1).
- `apps/web/` — React 19 + TypeScript (strict) SPA (Vite 6, Tailwind CSS v4, shadcn/ui, TanStack Router/Query, React Flow, Monaco, xterm.js, react-i18next).
- `services/agent/` — Go 1.24+ module building 3 binaries: `dockhub-agent` (worker/builder `systemd` daemon), `dockhub-hub` (control plane gRPC/WS hub), and `dockhub` (unified Control Plane ops/updater & Developer CLI).
- `contracts/` — Machine-verifiable contracts (`openapi.yaml`, `proto/agent/v1/agent.proto`).
- `deploy/` — Production Docker Compose stack, `install-manager.sh`, `install-agent.sh`, and `dockhub server update` systemd unit.
- `.agents/skills/` — Project-specific procedural skills (`dockhub-api-feature`, `dockhub-ui-feature`, `dockhub-agent-rpc`, `dockhub-backup-deploy-safety`, `dockhub-session-handoff`).
- `docs/` — Architecture, design system, schema, protocol, roadmap, ADRs, `STATE.md`, `TASKS.md`.

## 3. Architectural Invariants (DO NOT VIOLATE)
Never change these locked decisions without explicit user approval and a new ADR:
1. **Headless API Only:** `apps/api` MUST remain a pure OpenAPI 3.1 REST API (no Inertia.js, no Blade UI views) so backend migration to Go remains drop-in compatible with `apps/web` and `services/agent`.
2. **Agent-First Transport:** Worker communication uses outbound persistent gRPC **mTLS + TLS 1.3** (Internal CA + per-node auto-rotated client certs + Bearer token hash, `dockhub-agent` → `dockhub-hub`), never SSH polling. Never expose Docker TCP `2375` or hub gRPC `9443` to the public internet.
3. **No Cloudflare Tunnel:** Ingress uses Control Plane Public IP + Wildcard `*.domain.com` + Traefik v3 Dynamic HTTP Provider (1-Hop over mesh) with ACME DNS-01 Cloudflare, plus optional 1-Hop Direct Edge on public-IP workers. Never introduce 2-Hop double Traefik.
4. **Control Plane Stays Clean:** Never run application builds or store Zot registry image layers on the Control Plane in multi-node clusters. Use Role-Based Build Placement (`runtime` / `builder`) and deploy Zot only on a user-selected Worker/Builder node.
5. **No Public `/setup` Route:** First Super Admin bootstrap happens only via the `install-manager.sh` interactive CLI wizard (masked password, never left in `.env`) or `dockhub server init-admin`. Password/2FA recovery supports SMTP `Forgot Password` plus break-glass `dockhub server reset-password [--reset-2fa]`.
6. **Language-Agnostic PostgreSQL Schema:** Use UUIDv7 primary keys, `created_at`/`updated_at` (`timestamptz`), `workspace_id` on all tenant resources, and ZERO PHP class strings (`App\Models\...`) in database columns. RBAC uses Native Laravel Policies + `workspace_roles` (`jsonb` permissions) + `workspace_members`.
7. **Security & Redaction:** Follow `docs/security.md` strictly. Never persist S3/Git/Cloudflare secrets on worker disks. Always execute CLI tools in Go via `exec.CommandContext` with argument arrays (never `sh -c` interpolation), confine Volume Browser paths via Go 1.24 `os.Root`, enforce SSRF guards (blocking cloud metadata, loopback, and internal Control Plane subnet while allowing mesh/LAN), use single-use 30s Redis opaque WebSocket stream tickets, enforce 15-minute Sudo Mode for critical actions, and scrub registered secret values (`***REDACTED***`) from all build, cron, backup, and runtime log streams.
8. **Image Retention & Fault-Tolerant Backups:** Enforce `max_retained_releases` (protecting active & pinned releases). Database backups use atomic streaming to S3 (abort multipart on failure); volumes use Restic. Never run GFS retention pruning unless the new backup completed cleanly.
9. **UI & Design System Rules:** Follow `docs/design-system.md` strictly. Never hardcode hex or raw Tailwind color palettes in `apps/web/src/features/`—use semantic tokens only. Support `Light / Dark / System` themes, mobile-first Tailwind breakpoints (`base`, `sm:`, `md:`, `lg:`, `xl:`, `2xl:`), and i18n (`en` default + `id`). Build feature pages only from `components/ui/*` and `components/patterns/*`. Write human-friendly UI copy—never expose internal DB table/column names, backend framework internals, or low-level protocol jargon in user-facing UI (keep technical specs in `docs/`; `Settings → About` is the sole diagnostic exception).
10. **Numbering & Language Convention:** All code, docs, and `AGENTS.md` are written in **English**. Numbered steps/milestones start from **1** (never 0).

## 4. Coding & Verification Standards
- **PHP (`apps/api`):** `declare(strict_types=1);`, Modular Domain folders (`app/Domains/*`), thin controllers delegating to Action classes, Pest tests, Pint formatting, Larastan level 6+.
- **TypeScript (`apps/web`):** `strict: true`, zero `any`, OpenAPI-generated client types, Zod validation, Biome lint/format, Vitest + Playwright smoke tests. **Progressive Live Rule (Mandatory Every Milestone):** As soon as a Milestone's backend REST endpoints land in `apps/api`, wire them immediately into `progressiveApiClient` in `apps/web/src/api/client.ts` + `httpClient.ts` (dev default `VITE_API_MODE=progressive`) so every completed Milestone is immediately testable live in the browser against real PostgreSQL/Redis while unbuilt future Milestones gracefully fall back to `mockApiClient`. Production builds (`!import.meta.env.DEV`) remain 100% `httpApiClient`.
- **Go (`services/agent`):** Explicit error handling, `context.Context` propagation, `log/slog` structured JSON logs, `golangci-lint`, `go test -race ./...`.
- **Git:** Trunk-based development on `main` via short-lived feature branches (`feat/<scope>-<slug>`, `fix/<scope>-<slug>`), Conventional Commits (`<type>(<scope>): <summary>`), Squash & Merge.

## 5. Mandatory Session Handoff Protocol
Before ending a session or switching agent/model/machine:
1. Run verification commands for touched components (lint, typecheck, tests).
2. Update `docs/TASKS.md` (check completed tasks, mark in-progress/blocked items).
3. Update `docs/STATE.md` with exact completed work, modified files, open blockers, and the concrete next action.
4. Commit work cleanly to the active branch (`wip(<scope>): ... [M#-##]` if unfinished).
