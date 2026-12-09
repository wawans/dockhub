# Dockhub — Current Project State

> **Purpose:** Single-page live handoff snapshot so any agent, model, or machine can resume development immediately without relying on chat history. Keep this file concise and up to date at the end of every work session.

## Snapshot
- **Last Updated:** 2026-12-09
- **Active Milestone:** Milestone 1 — Foundation, Specs & Monorepo Scaffolding
- **Current Phase:** Part 1A Complete (Git Init, Repo-as-Memory, Full Technical Specs, ADRs, Protobuf Contract)
- **Active Branch:** `main`
- **Repository:** `github.com/wawans/dockhub` (`git@github.com:wawans/dockhub.git`)
- **Repository Status:** Personal / Private (License intentionally undecided for now)

## Recently Completed
- Initialized Git repository on branch `main` with `.gitignore` and `.editorconfig`.
- Established Repo-as-Memory framework (`AGENTS.md`, `CLAUDE.md`, `docs/STATE.md`, `docs/TASKS.md`) and 5 curated cross-agent skills under `.agents/skills/*/SKILL.md`.
- Finalized complete technical specifications:
  - `docs/architecture.md`
  - `docs/design-system.md`
  - `docs/database-schema.md`
  - `docs/agent-protocol.md`
  - `docs/roadmap.md`
- Recorded 5 Architecture Decision Records (`docs/adr/001` through `005`).
- Authored machine-verifiable gRPC contract at `contracts/proto/agent/v1/agent.proto`.

## In Progress
- None (awaiting user review of Milestone 1A documentation before starting Milestone 1B scaffolding).

## Blockers / Open Decisions
- None. All architectural, stack, UI, database, protocol, backup, HA/LB, and self-update decisions are locked.

## Next Concrete Action
Start **Milestone 1B (Tasks `M1-06` to `M1-10` in `docs/TASKS.md`)**:
1. Create `docker-compose.dev.yml` (PostgreSQL 17, Redis/Valkey, Mailpit, MinIO, Traefik dev), `mise.toml`, and root `Makefile`.
2. Scaffold `apps/api` (Laravel 13 + PHP 8.4 FrankenPHP + Sanctum, Horizon, Reverb, Socialite, Scramble, Pest, Larastan, Pint).
3. Scaffold `apps/web` (React 19 + TypeScript strict + Vite 6 + Tailwind CSS v4 + shadcn/ui + TanStack Router/Query + react-i18next EN/ID + `styles/tokens.css` + `components/patterns/*`).
4. Scaffold `services/agent` (Go 1.24+ module with 3 binaries: `cmd/dockhub-agent`, `cmd/dockhub-hub`, `cmd/dockhub`, plus protobuf codegen setup).
5. Add path-based GitHub Actions CI workflow and verify `make check` passes cleanly.

## Environment Notes
- Target runtimes: PHP `8.4`, Node `22`, Go `1.24+`, PostgreSQL `17`, Redis `7` / Valkey `8`, Traefik `v3`.
- Check installed local toolchain versions before running scaffolding commands.
