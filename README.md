<p align="center">
  <a href="https://dockhubmesh.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/dockhub-logo-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="docs/brand/dockhub-logo-light.svg" />
      <img alt="Dockhub" src="docs/brand/dockhub-logo-light.svg" height="44" />
    </picture>
  </a>
</p>

<p align="center">
  <strong>Self-Hosted Multi-Server Docker Control Plane</strong><br />
  Precision container orchestration over a private mTLS mesh — with 1-Hop Traefik v3 ingress, framework-first builds, and fault-tolerant S3/Restic backups.
</p>

<p align="center">
  <a href="https://dockhubmesh.tech">Website</a> ·
  <a href="https://dockhubmesh.tech/docs/getting-started/installation">Installation</a> ·
  <a href="https://dockhubmesh.tech/docs/">User Guide</a> ·
  <a href="https://dockhubmesh.tech/api-reference">API Reference</a> ·
  <a href="https://dockhubmesh.tech/changelog">Changelog</a>
</p>

<p align="center">
  <img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-2563eb.svg" />
  <img alt="Version: v0.0.1" src="https://img.shields.io/badge/release-v0.0.1-18181b.svg" />
  <img alt="Go 1.24+" src="https://img.shields.io/badge/agent-Go%201.24%2B-00add8.svg" />
  <img alt="Laravel 13 + React 19" src="https://img.shields.io/badge/control%20plane-Laravel%2013%20%2B%20React%2019-18181b.svg" />
</p>

---

## Why Dockhub?

Dockhub is designed for teams and self-hosters who want a calm, precision-engineered control plane across multiple Linux servers without exposing Docker sockets, juggling SSH keys, or paying for managed PaaS markups.

* **Private Mesh Multi-Node Clustering:** Worker and Builder servers connect outbound over persistent **gRPC mTLS + TLS 1.3** (Internal ECDSA P-256 CA + auto-rotated per-node certs) across **Tailscale**, **Headscale**, or **Custom WireGuard**. Zero public Docker TCP `2375` or hub `:9443` exposure.
* **Control Plane Stays Clean:** Application builds and optional private **Zot** container registry storage run strictly on designated Worker/Builder nodes (`runtime` / `builder` roles with configurable `max_concurrent_builds`).
* **1-Hop Traefik v3 Ingress & Wildcard SSL:** Native Traefik v3 Dynamic HTTP Provider + ACME DNS-01 (Cloudflare & multi-DNS providers), reusable middlewares, hot-reload `custom.yml`, and automatic multi-port Compose routing. No Cloudflare Tunnel or double-hop proxy overhead.
* **Framework-First & Docker Compose Deployments:** Automated 2-step **GitHub App Manifest** & **Ed25519 SSH Deploy Keys**, Monorepo `root_directory` + `watch_paths`, **First-Class Laravel Preset** (FrankenPHP default or PHP-FPM/Nginx, Web + Queue + Scheduler), inline Monaco Compose editor, **Zero-Downtime Blue-Green Rollouts**, **One-Click Rollback**, and pinned **Image Retention**.
* **Fault-Tolerant S3 & Restic Backups:** 6 S3 presets (Custom S3, AWS S3, Backblaze B2, Cloudflare R2, Oracle Cloud, MinIO), atomic streaming database dumps (`pg_dump`, `mysqldump`, `mongodump`, Redis RDB) with guaranteed `AbortMultipartUpload` on failure, dual-mode Restic volume backups, post-success-only GFS pruning, and pre-restore safety snapshots.
* **Real-Time Operations & Hardened Security:** Live `xterm.js` host/container PTY terminal and redacted log streams (30s single-use opaque Redis stream tickets), Cron Scheduler, 6 SMTP presets + Telegram/Discord/Slack/HMAC Webhook alerts, Visual Infrastructure Canvas, TOTP 2FA, OIDC/Google/GitHub SSO, 15-minute **Sudo Mode**, Dashboard IP Allowlist / Mesh-Only mode, and Go 1.24 `os.Root`-confined Volume Browser.

---

## Quick Install (`v0.0.1`)

> **Full prerequisites (ports `80`/`443`/`9443`, Cloudflare wildcard DNS, Tailscale/WireGuard mesh):** See [dockhubmesh.tech/docs/getting-started/installation](https://dockhubmesh.tech/docs/getting-started/installation).

### 1. Install the Control Plane

**Multi-Node Control Plane (Clean Manager — Recommended for Clusters):**

Run as root on a clean Ubuntu / Debian Linux VPS (Docker Engine & Tailscale/mesh installed):

```bash
curl -fsSL https://raw.githubusercontent.com/wawans/dockhub/v0.0.1/deploy/install-manager.sh | sudo bash
```

**Single-VPS Standalone Mode (No Mesh VPN Required):**

To run the Control Plane and deploy apps on the same VPS right away (4 GB+ RAM recommended), pass `--standalone` (or answer `y` to *"Also run apps on this server?"*, or set `DOCKHUB_STANDALONE=1` for unattended installs):

```bash
curl -fsSL https://raw.githubusercontent.com/wawans/dockhub/v0.0.1/deploy/install-manager.sh | sudo bash -s -- --standalone
```

The interactive wizard generates your Internal CA & mTLS certificates, writes hardened `0600` configs in `/opt/dockhub/`, downloads SHA-256 verified binaries, starts the Control Plane stack, and bootstraps your first Super Admin via masked stdin (**no public `/setup` route**). In standalone mode it also self-enrolls the local server (`runtime` + `builder`, max 1 concurrent build) over `127.0.0.1:9443`.

### 2. Scale Out & Enroll Worker / Builder Servers

If you started in standalone mode without a mesh VPN, install Tailscale, Headscale, or WireGuard on your Control Plane VPS and enable multi-node mesh with a single non-breaking command (no reinstall needed; your local agent keeps running):

```bash
sudo dockhub server enable-mesh --mesh-ip <your-private-mesh-ip>
```

Then open **Infrastructure → Nodes → Add New Server** in your Dockhub dashboard to generate a scoped enrollment command:

```bash
curl -fsSL https://<your-panel-domain>/install-agent.sh | sudo bash -s -- \
  --api-url=https://<your-panel-domain> \
  --hub-addr=<control-plane-mesh-ip>:9443 \
  --mesh=tailscale \
  --token=<enrollment-token>
```

---

## Architecture at a Glance

```text
Internet (HTTPS :443)
   │
   ▼
Control Plane VPS (Clean — No App Builds, No Zot Layers)
 ├── Traefik v3 Edge (1-Hop Dynamic HTTP Provider + Native ACME DNS-01)
 ├── Web UI (React 19 + TypeScript + Tailwind v4 + shadcn/ui)
 ├── Headless REST API (Laravel 13 + FrankenPHP + Horizon + PostgreSQL 17 + Valkey 8)
 └── dockhub-hub (gRPC mTLS + TLS 1.3 bound strictly to private mesh :9443)
        ▲
        │  Outbound mTLS gRPC (Tailscale / Headscale / WireGuard)
        │
 ┌──────┴──────────────────────┐
 │                             │
 ▼                             ▼
Worker Node (Runtime)         Builder Node (BuildKit + Optional Zot)
 └── dockhub-agent (Go 1.24)   └── dockhub-agent (Go 1.24)
```

---

## Repository Structure

```text
dockhub/
├── apps/
│   ├── api/                 # Laravel 13 Headless OpenAPI 3.1 REST API (PHP 8.4 / FrankenPHP)
│   └── web/                 # React 19 + TypeScript SPA (Vite 6, Tailwind v4, shadcn/ui)
├── services/
│   └── agent/               # Go 1.24+ binaries: dockhub-agent, dockhub-hub, dockhub CLI
├── contracts/
│   ├── openapi.yaml         # Generated OpenAPI 3.1 contract
│   └── proto/agent/v1/      # gRPC/Protobuf Control Plane ↔ Agent protocol
├── deploy/                  # Production Compose stack, install-manager.sh, install-agent.sh, systemd
├── docs/                    # Architecture, security model, DB schema, design system, ADRs, brand kit
└── scripts/                 # Production readiness verification & live E2E suites
```

Public documentation, user guides, and the marketing website live in [`wawans/dockhub-website`](https://github.com/wawans/dockhub-website) and are published at **[dockhubmesh.tech](https://dockhubmesh.tech)**.

---

## Local Development

Prerequisites: Docker Engine + Docker Compose v2, Node 22+, Go 1.24+, `buf` (versions pinned in [`mise.toml`](mise.toml)).

```bash
# Start PostgreSQL 17, Valkey 8, Mailpit, RustFS S3, Traefik v3, and Laravel API
make dev-up

# Run database migrations & seed system roles/plans
make migrate

# Start the React 19 frontend (proxied to http://127.0.0.1:8000)
cd apps/web && npm install && npm run dev

# Run the full production-readiness verification suite (contracts, API, Go agent, web)
make verify-prod
```

---

## Documentation & Specifications

* **Public Docs & User Guide:** [https://dockhubmesh.tech/docs/](https://dockhubmesh.tech/docs/)
* **Interactive REST API Reference:** [https://dockhubmesh.tech/api-reference](https://dockhubmesh.tech/api-reference)
* **Internal Technical Specs:**
  * [System Architecture](docs/architecture.md)
  * [Security Architecture & Threat Model](docs/security.md)
  * [Database Schema](docs/database-schema.md)
  * [Agent gRPC Protocol](docs/agent-protocol.md)
  * [UI Design System](docs/design-system.md) & [Brand Identity](docs/branding.md)
  * [Roadmap](docs/roadmap.md) & [Master Task Backlog](docs/TASKS.md)

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
