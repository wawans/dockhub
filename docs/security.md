# Dockhub — Security Architecture & Threat Model Specification

> **Purpose:** Authoritative security contract covering Control Plane ↔ Agent transport, Docker/host isolation, Web/API/WebSocket hardening, secret & backup encryption, build/update supply chain, and Control Plane exposure. All technical implementation details live here and in `docs/agent-protocol.md` (never exposed as raw internal jargon in user-facing UI copy).

---

## 1. Control Plane ↔ Agent Transport & Identity (`dockhub-hub` ↔ `dockhub-agent`)

* **Internal CA & Full mTLS (TLS 1.3):**
  * During Control Plane bootstrap (`install-manager.sh`), Dockhub generates a dedicated **Internal Certificate Authority (CA)** stored exclusively on the Control Plane (`chmod 600`).
  * During node enrollment (`dockhub-agent enroll`), after validating the `node_enrollment_tokens` record (default single-use, 15m TTL), the Control Plane issues a **per-node X.509 client certificate** (`CN=<node_id>`, 90-day validity) signed by the Internal CA.
  * `dockhub-agent` automatically requests certificate rotation via `ControlChannel` at day 60 (30 days before expiry) with zero workload interruption.
  * `dockhub-hub` enforces **mTLS (`RequireAndVerifyClientCert`)** over **TLS 1.3** AND verifies the per-node `authorization: Bearer <agent_token>` hash on every gRPC stream.
* **Private Mesh Binding Only:**
  * `dockhub-hub` gRPC port `9443` binds exclusively to the Control Plane's private mesh IP (Tailscale, Headscale, or Custom WireGuard/LAN) and is **never** exposed to the public internet.
  * Workers initiate outbound-only gRPC connections and never open inbound management ports or Docker TCP `2375`.
* **Revocation:** Deleting a server immediately revokes its `agent_token_hash` and adds its client certificate serial to the Hub's in-memory/Redis revocation list, terminating active streams immediately.

---

## 2. Worker Node Privileges, Docker Compose & Volume Browser (`dockhub-agent`)

* **Zero Shell Injection:**
  * All external CLI invocations (`docker compose`, `railpack`, `restic`, `git`, `pg_dump`, `mysqldump`) MUST execute via Go `exec.CommandContext` with explicit argument slices—never `sh -c` with interpolated user strings.
* **Symlink-Proof Volume Content Browser (Go 1.24 `os.Root`):**
  * `ListVolumeFiles`, `DownloadVolumeFile`, `UploadVolumeFile`, and `MutateVolumeFile` MUST confine every filesystem operation to the target Docker volume's mountpoint using **Go 1.24 `os.Root`** (`openat2`-backed kernel confinement), preventing symlink traversal and TOCTOU escapes out of the volume root.
  * All Volume Browser actions are gated by `volumes.browse` RBAC and recorded in `audit_logs`.
* **Docker Compose & Host Terminal Policy (Phased by Deployment Mode):**
  * **MVP / Single-Tenant Mode (Current):**
    * All valid Docker Compose directives are permitted so self-hosted operators can run legitimate infrastructure/monitoring stacks.
    * The UI MUST display clear warning banners when a Compose YAML declares high-risk directives (`privileged: true`, `/var/run/docker.sock` bind mount, host root `/` mount, `network_mode: host`, `pid: host`, or `SYS_ADMIN` capability).
    * `Host Terminal` follows RBAC (`host.terminal`), requires explicit user click to connect (never auto-connected on tab load), and logs session open/close metadata to `audit_logs`.
  * **Multi-Tenant Mode (Milestone 7 — `M7-03` Mandatory Gate):**
    * Enabling Multi-Tenant isolation MUST enforce server-side blocking of dangerous Compose directives (`privileged`, `docker.sock`, host filesystem mounts, `network_mode: host`, `pid: host`, unsafe `cap_add`) for non-Super-Admin roles, restrict `Host Terminal` strictly to Super Admins, and support per-node `--disable-host-terminal` agent opt-out.

---

## 3. Web UI, API, WebSocket & SSRF Hardening

### 3.1 Session, Browser & API Defenses
* **SPA Sessions:** Laravel Sanctum `HttpOnly`, `Secure`, `SameSite=Lax` cookies; CSRF protection on all state-changing SPA routes; hashed Personal Access Tokens (PATs) for CLI/API automation.
* **HTTP Security Headers (Traefik + API):** Strict `Content-Security-Policy` (no `unsafe-inline` scripts), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and HSTS on HTTPS.
* **Rate Limiting:** Dedicated per-IP and per-account rate limits on `/login`, `/forgot-password`, `/2fa/verify`, Git webhook endpoints, and enrollment token exchange.

### 3.2 Sudo Mode (15-Minute Re-Authentication)
* Ultra-sensitive operations require recent password or 2FA TOTP confirmation (cached per session for **15 minutes**, GitHub-style Sudo Mode):
  1. Revealing or exporting encrypted environment secrets / private keys
  2. Deleting a Server (`Node`) or revoking cluster access
  3. Modifying SSO/OIDC providers, Workspace Roles, or Super Admin status
  4. Triggering Control Plane Self-Update (`dockhub server update`) or changing Control Plane backup key settings
* Backend enforces Sudo Mode via dedicated middleware (`EnsureRecentSudoConfirmation`) returning `423 Locked` (`sudo_required`) so clients cannot bypass the UI prompt.

### 3.3 SSRF Protection (Self-Hosted Aware)
* All outbound HTTP fetches triggered by user-supplied URLs (S3 Endpoints, Generic OIDC Discovery URLs, Webhook Notification channels, Git HTTP repos, External Registries) MUST pass through a DNS-resolved SSRF guard (validating the resolved IP before connecting and disabling unsafe cross-host redirects to defeat DNS rebinding):
  * **Always Blocked:** Cloud Metadata endpoints (`169.254.169.254`, `169.254.170.2`, `fd00:ec2::254`, link-local `169.254.0.0/16`), Loopback (`127.0.0.0/8`, `::1`), and the Control Plane's internal Docker Compose subnet (preventing access to `dockhub-hub:9090`, `postgres:5432`, `redis:6379`, and `/internal/traefik/config`).
  * **Allowed:** Public IPs AND private mesh/LAN ranges (e.g., Tailscale `100.64.0.0/10`, WireGuard/RFC1918) so self-hosted MinIO, Gitea, Authentik, Pocket ID, and Zot instances continue to work seamlessly.

### 3.4 WebSocket Stream Authentication (Single-Use Redis Ticket)
* **No JWTs in Query Strings:** To prevent token leakage in Traefik/proxy access logs and browser history, WebSocket stream tickets (`ExecTerminal` & `StreamLogs`) MUST be **cryptographically random, single-use opaque tokens** stored in Redis with a **30-second TTL**.
* Upon WebSocket upgrade at `dockhub-hub` (`/ws/stream`), the Hub atomically validates and deletes (`GETDEL`) the ticket from Redis, verifies the `Origin` header matches the configured Control Plane origin, and binds the stream strictly to the authorized `node_id`, `container_id`, and `kind`.

---

## 4. Secrets Management & Control Plane Backup Encryption

* **Zero Permanent Secrets on Workers:** S3 keys, Git deploy keys, Cloudflare tokens, registry credentials, and DB passwords are encrypted at rest in PostgreSQL (`AES-256-GCM`), transmitted strictly *just-in-time* over mTLS gRPC payloads into memory/`tmpfs`, and wiped immediately upon job completion.
* **Mandatory Log Secret Redaction:** Both `dockhub-agent` and Control Plane scrub all registered secret values (`***REDACTED***`) from build, deploy, cron, backup, and runtime log streams before storage or transmission.
* **Control Plane Backup Key Isolation (Secure-by-Default with Opt-In Choice):**
  * **Default (Recommended):** Control Plane S3 backups encrypt the PostgreSQL dump and configuration snapshot with a separate **Recovery Passphrase / Key** (displayed once during `install-manager.sh` or backup setup and never uploaded to S3 in plaintext). Even if the S3 bucket is compromised, secrets remain unreadable without the Recovery Key.
  * **Optional UI Toggle (Opt-In):** Administrators may explicitly enable *"Include encryption key (.env) in S3 backup"* for single-source disaster recovery. Enabling this option requires Sudo Mode, displays a clear security warning in the UI, and writes a `backup.include_key_enabled` event to `audit_logs`.

---

## 5. Build Pipeline, Git Webhooks & Self-Update Supply Chain

* **Git Webhooks:** Every incoming GitHub / Git webhook MUST pass constant-time **HMAC-SHA256** signature verification (`X-Hub-Signature-256` / provider equivalent) against `git_connections.webhook_secret_encrypted` before enqueuing any build job.
* **Build Container Isolation:**
  * BuildKit / Railpack builds run in isolated containers with strict CPU/RAM limits (`max_concurrent_builds` semaphore, default `1`), **never** `--network=host`, and firewall/iptables egress rules blocking cloud metadata (`169.254.169.254`) during builds.
  * Build-time environment secrets are passed strictly via BuildKit `--secret` mounts (never baked into image layers or `ARG` history).
* **Managed Zot Registry TLS (`M6B-13`):**
  * Managed Zot is served over **HTTPS on the private mesh IP only** using a per-registry ECDSA P-256 server certificate (SAN = mesh IP, `extendedKeyUsage=serverAuth`, 825 days) signed by the **Dockhub Internal CA**. The CA private key never leaves the Control Plane.
  * The registry's own TLS key is written once to the Zot host (`/var/lib/dockhub/zot/<id>/tls.key`, `0600`). Like the htpasswd hash, it is scoped to that single registry, so it is not a cross-system secret. Re-issue it by clicking **Redeploy**.
  * Every build or deploy that pushes to or pulls from a managed HTTPS registry receives the public CA certificate (`registry_auth.ca_cert_pem`). The agent validates it (must be a CA certificate, safe `host:port` path) and installs it idempotently at `/etc/docker/certs.d/<mesh-ip:port>/ca.crt`. Docker reads that path per connection, so no daemon restart and **no `insecure-registries`** are needed. Readiness probes verify against the internal CA and never use `InsecureSkipVerify`.
  * If no Internal CA is configured, Zot falls back to plain HTTP with a visible warning, and the Registries page tells the user to redeploy.
* **Self-Update Integrity (`dockhub server update` & `UpgradeAgent`):**
  * Restricted exclusively to **Super Admins** (protected by Sudo Mode) and **official release sources only** (`ghcr.io/wawans/dockhub-*` and official GitHub Releases). Arbitrary update URLs are rejected.
  * Strict SemVer tag validation (`^v\d+\.\d+\.\d+$`) and mandatory **SHA-256 checksum verification** against the official release manifest before executing any binary swap or container restart.
  * Automated Pre-Flight Check, Pre-Upgrade Snapshot, and automatic rollback if `/api/v1/health` fails post-upgrade verification.

---

## 6. Control Plane Exposure & Admin Access Hardening

* **Zero Public Internal Surfaces:**
  * Public firewall exposes **ONLY `80/tcp` and `443/tcp`**.
  * `/internal/traefik/config` (Traefik Dynamic HTTP Provider) is served strictly on the internal Control Plane Docker network with a shared internal bearer secret—never routed on public Traefik entrypoints.
  * `dockhub-hub` (`:9443`), PostgreSQL (`:5432`), Redis (`:6379`), and Horizon/Reverb internal listeners are never exposed publicly.
* **Control Plane Dashboard Access Policy (Configurable in Settings):**
  * **Default:** Public HTTPS with brute-force rate limiting, optional TOTP 2FA, and no public `/setup` route (first Super Admin created strictly via `install-manager.sh` / `dockhub server init-admin`; break-glass reset via `dockhub server reset-password [--reset-2fa]`).
  * **Optional Hardening in Settings:**
    1. **Dashboard IP Allowlist:** Restrict `panel.<domain>` via Traefik `ipAllowList` middleware to trusted office/VPN CIDRs.
    2. **Mesh-Only Dashboard Mode:** Bind the Dockhub web dashboard router exclusively to private mesh IPs (Tailscale / Headscale / Custom WireGuard) while keeping user applications on `*.domain.com` publicly accessible.
