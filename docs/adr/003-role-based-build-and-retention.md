# ADR-003: Role-Based Build Placement, Clean Control Plane & Image Retention

- **Status:** Accepted
- **Date:** 2026-12-09

## Context
Framework-first builds (Vite, Next.js, Composer, Go, Rust) consume heavy CPU, RAM, and disk. Running builds or storing container registry layers on the Control Plane risks OOM crashes that would take down the Edge Proxy (`*.domain.com`) and cluster management.

## Decision
1. Assign explicit roles to pool nodes: `runtime`, `builder`, or both. Multi-node Control Planes never run builds or store Zot registry image layers.
2. Default to building on the target `runtime` node inside a **CPU/RAM-capped BuildKit container** (`concurrency = 1` default) with **Railpack** and a **First-Class Laravel Preset** (FrankenPHP default, optional PHP-FPM/Nginx per app, plus Monorepo `root_directory` & `watch_paths`).
3. When a dedicated `builder` node is present, offload builds there and push images to either an **External Registry** (GHCR/Docker Hub/Custom) or an **opt-in 1-click Zot container** deployed on a user-selected Worker/Builder node (never on the Control Plane).
4. Enforce **`max_retained_releases`** (default `3`, configurable `1–10`) per application/environment, protecting active and pinned releases, plus disk-threshold automatic Docker pruning.

## Consequences
- **Positive:** Control Plane stays lean (2 vCPU / 2–4 GB RAM) and resilient; worker disks never silently fill with old release images; single-server All-in-One mode still works cleanly when starting with 1 VPS.
- **Trade-off:** Dedicated Build Server mode requires matching CPU architectures (`amd64`/`arm64`) or explicit `--platform` builds.
