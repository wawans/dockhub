# Dockhub — Roadmap, Monorepo Structure & Git Workflow

## 1. Monorepo Layout
```text
dockhub/
├── AGENTS.md                   # Universal cross-agent instructions (Source of Truth)
├── CLAUDE.md                   # Pointer to AGENTS.md
├── Makefile                    # Unified commands: dev, lint, test, check, proto
├── mise.toml                   # Pinned tool versions (PHP 8.4, Node 22, Go 1.24)
├── docker-compose.dev.yml      # Local dev infra (Postgres 17, Redis, Mailpit, MinIO, Traefik)
├── apps/
│   ├── api/                    # Laravel 13 Headless API (FrankenPHP, Modular Domains)
│   └── web/                    # React 19 + TypeScript SPA (Vite 6, Tailwind v4, shadcn/ui)
├── .agents/skills/             # 5 curated cross-agent procedural SKILL.md runbooks
├── services/
│   └── agent/                  # Go module: cmd/dockhub-agent, cmd/dockhub-hub, cmd/dockhub
├── contracts/
│   ├── openapi.yaml            # Generated OpenAPI 3.1 contract (Laravel ↔ React)
│   └── proto/agent/v1/         # agent.proto (dockhub-hub ↔ dockhub-agent)
├── deploy/
│   ├── docker-compose.prod.yml # Production Control Plane stack
│   ├── install-manager.sh      # Interactive CLI Wizard installer (masked admin password)
│   ├── install-agent.sh        # Worker/Builder systemd installer (SHA-256 verified)
│   └── systemd/                # dockhub-agent & dockhub server update systemd units
├── docs/
│   ├── STATE.md                # Living session handoff snapshot
│   ├── TASKS.md                # Structured task backlog with IDs & DoD
│   ├── production-readiness-plan.md # MVP v1.0 hardening blueprint (Milestone 6B)
│   ├── architecture.md         # Full system architecture
│   ├── design-system.md        # Self-contained UI tokens & Tailwind breakpoints
│   ├── database-schema.md      # PostgreSQL schema specification
│   ├── agent-protocol.md       # Control Plane ↔ Agent protocol spec
│   ├── roadmap.md              # This file
│   └── adr/                    # Architecture Decision Records
└── .github/workflows/          # Path-based CI & SemVer release pipeline
```

---

## 2. Git & Release Workflow Best Practices
* **Branching Strategy (Trunk-Based):**
  * `main` is always releasable and protected (CI must pass; no force-push).
  * Work happens in short-lived branches: `feat/<scope>-<slug>`, `fix/<scope>-<slug>`, `chore/<scope>-<slug>`, `docs/<slug>`.
  * Merge via **Squash and Merge** so `main` stays linear and revertable.
* **Conventional Commits:**
  * Format: `<type>(<scope>): <summary>`
  * Scopes: `api`, `web`, `agent`, `hub`, `contracts`, `deploy`, `docs`, `ci`.
  * Unfinished handoff commits on feature branches: `wip(<scope>): <summary> [M#-##]`.
* **Path-Based CI (`.github/workflows/ci.yml`):**
  * `apps/api/**` → Pint, Larastan (level 6+), Pest.
  * `apps/web/**` → Biome, `tsc --noEmit`, Vitest, Vite build.
  * `services/agent/**` → `golangci-lint`, `go test -race ./...`, cross-compile check (`linux/amd64`, `linux/arm64`).
  * `contracts/**` → OpenAPI & Protobuf lint / breaking-change check.
* **Automated Release (`v*` SemVer Tags):**
  * Builds & pushes Control Plane images (`ghcr.io/wawans/dockhub-api`, `ghcr.io/wawans/dockhub-web`, `ghcr.io/wawans/dockhub-hub`) to GHCR.
  * Builds & publishes static `dockhub-agent` and `dockhub` binaries (`linux-amd64`, `linux-arm64`) + `checksums.txt` (SHA-256) to GitHub Releases (`https://github.com/wawans/dockhub/releases`).
* **Secret Hygiene:** Local pre-commit secret scanning (`gitleaks`), `.env` ignored, only `.env.example` committed.

---

## 3. Vertical-Slice Milestones (1-Based)

Each milestone delivers an **end-to-end testable slice** across API, UI, and Agent:

1. **Milestone 1 — Foundation, Specs & Monorepo Scaffolding**
   * *Part 1A:* Git init, Repo-as-Memory (`AGENTS.md`, `STATE.md`, `TASKS.md`), full specs, ADRs, and `agent.proto`.
   * *Part 1B:* `docker-compose.dev.yml`, `mise.toml`, `Makefile`, Laravel 13 API scaffold, React 19/TS SPA scaffold (Design System tokens + i18n EN/ID + Pattern components), Go agent/hub scaffold, and path-based CI.
2. **Milestone 2 — Auth, Workspaces, RBAC, Nodes & Agent Hub**
   * Email/Password + 2FA + Google/GitHub/OIDC, `dockhub:init-admin` CLI bootstrap, Native Policies + `workspace_roles`, `dockhub-hub` ↔ `dockhub-agent` gRPC enrollment/heartbeat/metrics/inventory, and **Golden Reference UI (`features/nodes/`)**.
3. **Milestone 3 — Core Docker, Compose Stacks, Resource Plans, Logs & Terminal**
   * Docker Image & Compose Stack deployments, Adopt Existing containers/stacks, Resource Plans + **In-Place CPU/RAM Update**, 2-layer disk quota, Unused badges + auto-prune, encrypted env vars, live logs, and `xterm.js` Web Terminal (with mobile extra-key bar).
4. **Milestone 4 — Ingress (Cloudflare + Traefik v3 1-Hop) & Cross-Node Networking**
   * Cluster Wildcard Domains (`*.domain.com` ACME DNS-01), Custom Domains + Custom SSL, Traefik Dynamic HTTP Provider & Middleware Manager (1-Hop Control Plane + optional 1-Hop Direct Worker), and Cross-Node internal mesh port binding (`resource_links`).
5. **Milestone 5 — Framework-First Builds, Git Integration, Zero-Downtime & Image Retention**
   * GitHub App + SSH Deploy Keys, Monorepo `root_directory` & `watch_paths`, Railpack + **Laravel First-Class Preset (FrankenPHP default + PHP-FPM/Nginx option, Web + Queue + Scheduler)**, Role-Based Build Placement, opt-in 1-click Zot on Worker/Builder, Zero-Downtime rollout, One-Click Rollback, and `max_retained_releases` Image Retention.
6. **Milestone 6 — Fault-Tolerant Backups, Scheduler, SMTP/Alerting, Canvas & Self-Update**
   * Multi/Custom S3 (6 presets), Hybrid Streaming DB Backups + Restic Volumes + 6-layer fault-tolerance + One-Click Download/Restore, Application Cron & System Scheduler Monitor, 6 SMTP presets + multi-channel alerting, Audit Logs viewer, Visual Infrastructure Canvas (`@xyflow/react`), `install-manager.sh` wizard, and 6-step Web UI Self-Updater (`dockhub server update`).
   * **Milestone 6B — MVP Production Hardening & Release Readiness (`M6B-01` – `M6B-11`):** Security P0 lockdown, CI green, replacement of remaining runtime stubs, self-contained fresh-VPS production installer/packaging, clean-VPS E2E smoke test (`v1.0.0-rc.1`), and lightweight Milestone 7 future-proof contract hygiene (see `docs/production-readiness-plan.md`).
7. **Milestone 7 — Post-MVP Roadmap *(Deferred — Future-Proof Prep Only for v1.0)***
   * App Template Catalog (One-Click Open-Source Compose stacks), Multi-Node HA & Load Balancing UI (`application_placements`), Dynamic Custom Role Builder UI, Remote Developer CLI subcommands on `dockhub` (`login`, `deploy`, `logs`, `exec`, `nodes`, `env`), Preview Environments, Volume File Browser, Log Drains, Safe-Pull vulnerability scanning, and authenticated MCP Server Endpoint.
8. **Milestone 8 — Public Website, User Documentation, Operator Guides & Runbooks (`dockhubmesh.tech`)**
   * Separate open-source website & documentation repository (`github.com/wawans/dockhub-website`, Astro 5 + Starlight + Tailwind CSS v4 on Cloudflare Pages at `https://dockhubmesh.tech`, Apache-2.0) paired with root `README.md` & `LICENSE` in `wawans/dockhub`: Homepage/Landing Page, interactive OpenAPI 3.1 Explorer, CLI References, System Requirements, Firewall/DNS prerequisites, Control Plane installation (`install-manager.sh`), `Settings → General` & Multi-Node Tailscale/Headscale/WireGuard clustering, Worker Agent remote upgrades & uninstall, Application/Compose/Laravel/Traefik deployment guides, S3/Restic Backups & Break-Glass Recovery, Troubleshooting playbooks, Changelog (`v0.0.1`), and full Control Plane uninstall.
