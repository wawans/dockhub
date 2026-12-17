# Dockhub — Control Plane ↔ Agent Communication Protocol

> **Machine Contract:** [`contracts/proto/agent/v1/agent.proto`](../contracts/proto/agent/v1/agent.proto)  
> **Protocol Version:** `1` (`x-dockhub-protocol-version: 1`)

---

## 1. Three Communication Channels

```text
[ React SPA ]
   ├── REST OpenAPI 3.1 ───────────────────────► [ Laravel 13 API ]
   ├── WebSocket Dashboard Events ─────────────► [ Laravel Reverb ]
   └── WebSocket Stream (PTY / Live Logs) ─────► [ dockhub-hub (Go) ] ◄──(Internal HTTP/gRPC)──► Laravel API
                                                        ▲
                                                        │ gRPC over TLS 1.3 (Outbound from Worker)
                                                        │ Bound ONLY to Mesh private_ip:9443
                                                        ▼
                                                 [ dockhub-agent (Go) ]
```

### Channel 1 — `dockhub-agent` → `dockhub-hub` (gRPC Bidirectional mTLS + TLS 1.3)
* **Outbound-Only from Worker:** Workers never open inbound management ports. `dockhub-agent` connects outbound over Tailscale / Headscale / Custom WireGuard to `<control_plane_private_ip>:9443`.
* **Internal CA + Full mTLS:** `dockhub-hub` enforces TLS 1.3 with mutual certificate verification (`RequireAndVerifyClientCert`) using a Control Plane-managed Internal CA. Each node receives a per-node client certificate (90-day TTL, auto-rotated at day 60 over `ControlChannel`) in addition to its `authorization: Bearer <agent_token>` credential.
* **HTTP/2 Multiplexing:** One persistent TCP/TLS connection carries heartbeat, real-time Docker events, async build/deploy streams, backup streams, and concurrent interactive PTY sessions.

### Channel 2 — `Laravel 13 API` ↔ `dockhub-hub` (Control Plane Internal Network)
* Runs strictly inside the Control Plane's private Docker network, authenticated with an internal shared HMAC/Bearer secret (`HUB_INTERNAL_SECRET`).
* **Laravel → Hub:** Dispatches commands via `POST http://dockhub-hub:9090/internal/v1/nodes/{node_id}/commands`.
* **Hub → Laravel:** Pushes lifecycle events (`node.connected`, `node.disconnected`, `container.state_changed`, `deployment.progress`, `deployment.finished`, `backup.finished`, `cron.finished`) to internal webhooks or Redis queues. Batches metrics every **15 seconds** to prevent high-frequency HTTP overhead on PHP.

### Channel 3 — `Browser (React SPA)` ↔ `dockhub-hub` (Single-Use Redis Stream Ticket)
Used for high-throughput **Web Terminal (`xterm.js`)** and **Live Container Logs**:
1. Browser requests a short-lived stream ticket from Laravel API (`POST /api/v1/containers/{id}/stream-ticket`).
2. Laravel checks RBAC Policy (`apps.terminal` / `host.terminal` / `apps.view`), writes `audit_logs`, and stores a **cryptographically random, single-use opaque ticket** in Redis (**30-second TTL**) mapped to `{sub, workspace_id, node_id, container_id, kind: pty|logs}` (never placing JWTs in URL query strings).
3. Browser opens WebSocket to `wss://<dockhub-domain>/ws/stream?ticket=<OPAQUE_TOKEN>` via Traefik → `dockhub-hub`.
4. `dockhub-hub` validates the `Origin` header, atomically consumes (`GETDEL`) the ticket from Redis, opens the corresponding gRPC stream (`ExecTerminal` or `StreamLogs`) to the target `dockhub-agent`, and bridges binary frames directly. On disconnect, Hub reports session closure for `audit_logs`.

---

## 2. Enrollment, Authentication & Version Negotiation

### 2.1 Node Enrollment Flow
1. Admin creates a `node_enrollment_tokens` record (default **Single-Use**, `max_uses = 1`, expires in 15 minutes; optional **Reusable** multi-node token with explicit expiry and revoke support).
2. `install-agent.sh` downloads the verified binary (`SHA256`), configures `systemd`, and runs:
   `dockhub-agent enroll --token=<TOKEN> --hub=https://<dockhub-domain>` (for `Custom` WireGuard/LAN, includes `--hub-addr=<manager_mesh_ip>:9443` and optional `--mesh-iface` / `--private-ip`).
3. **Private Mesh IP Auto-Detection & Verification:** When `--private-ip` is omitted on `Custom` mesh, `dockhub-agent` determines the outbound source IP selected by the host OS routing table toward `hub_mesh_addr`, and `dockhub-hub` cross-checks it against the incoming gRPC peer address during handshake. Agent also reports `hostname`, `architecture` (`amd64`/`arm64`), `os`, `kernel`, `docker_version`, `supports_disk_quota` (`xfs+pquota` / `zfs` detection), and hardware specs.
4. Control Plane verifies the token, persists the `nodes` row, signs a per-node mTLS client certificate from the Internal CA (90-day TTL, auto-rotated at day 60), and returns `node_id`, `agent_token`, CA cert, and node client cert/key saved to `/etc/dockhub/` (`chmod 600`).

### 2.2 Connection Metadata & Compatibility
Every gRPC stream includes metadata headers:
* `x-dockhub-node-id`
* `x-dockhub-protocol-version: 1`
* `x-dockhub-agent-version: <semver>`
* `authorization: Bearer <agent_token>`

If the agent uses an older SemVer within the same `PROTOCOL_VERSION`, the Hub accepts the connection and marks `agent_update_available = true` in the UI. Incompatible major protocol versions are rejected with `FAILED_PRECONDITION (PROTOCOL_UPGRADE_REQUIRED)`.

---

## 3. RPC Service Summary

Detailed Protobuf definitions live in [`contracts/proto/agent/v1/agent.proto`](../contracts/proto/agent/v1/agent.proto):

1. **`NodeService`**:
   * `ControlChannel` (bidirectional stream): 10s heartbeat, live `docker events` (`start`, `die`, `oom`, `health_status`), and async command dispatch.
   * `PushMetrics`: 15s batched Host (`gopsutil`) + Container (`docker stats`) metrics; 5m soft disk usage scan (`container` writable layer + volumes).
   * `SyncInventory`: Full reconciliation of containers (including unmanaged containers for **Adopt**), volumes (`is_in_use`, `attached_containers`), and networks (`internal_only`, `attached_containers`) on startup/reconnect.
   * `PruneResources`: Clean unused images, dangling volumes, unused networks, and BuildKit cache.
   * `UpgradeAgent`: Download binary from official release URL, verify SHA-256 checksum, atomic swap, restart `systemd` (auto-rollback on boot failure).
2. **`WorkloadService`**:
   * `BuildImage` (server stream `LogChunk`): Clone repo (ephemeral token/SSH key in memory), apply `root_directory`, execute **Laravel Preset / Railpack / Dockerfile** inside CPU/RAM-capped BuildKit container (`--secret` for build-time vars), push to registry when running on a Dedicated Build Server.
   * `DeployProcess` (server stream `LogChunk`): Bind fresh `bound_tailnet_port`, start new container with mandatory log rotation (`max-size: 20m`, `max-file: 3`), await `HEALTHCHECK`, report new port so Traefik 1-Hop switches traffic, await `CommitSwitch`, stop old container, and prune images exceeding `max_retained_releases` (skipping active & pinned tags).
   * `DeployComposeStack` (server stream `LogChunk`): Write isolated Compose YAML + `.env`, run `docker compose up -d` / `pull` / `down`, return service port bindings.
   * `UpdateContainerResources`: **In-Place CPU/RAM/PIDs/Restart Policy update** via Docker `ContainerUpdate` API without restarting the container.
   * `ManageDockerObject`: Container `start`/`stop`/`restart`/`remove`/`inspect`, Volume `create`/`remove`, and Network `create`/`remove`/`connect`/`disconnect`.
3. **`StreamService`**:
   * `StreamLogs` (server stream): Live `stdout`/`stderr` streaming (`follow`, `tail`, `since`, `timestamps`) passed through the secret redactor.
   * `ExecTerminal` (bidirectional stream): Interactive PTY (`stdin` bytes, `resize` cols/rows, `stdout`/`stderr` bytes) for container exec or authorized host shell.
4. **`OpsService`**:
   * `ListDatabases`: Inspect DB container and list selectable databases for Web UI backup setup.
   * `RunBackup` (server stream `LogChunk`): Execute `pre_hook` → streaming DB dump (`docker exec` or ephemeral fallback container → `zstd` → S3 Multipart with per-chunk retry & atomic `AbortMultipartUpload` on any error, or optional temp buffer) / Restic volume snapshot → `post_hook` → return `object_key_or_snapshot_id`, `checksum_sha256`, `size_bytes`.
   * `RunRestore` (server stream `LogChunk`): Restore `.dump.zst`/`.sql.zst` or Restic snapshot in-place or to a new target.
   * `TestS3Connection`: Validate write/read/delete probe against custom S3 endpoint + `path_style`.
   * `RunScheduledTask` (server stream `LogChunk`): Execute cron job via `docker exec` or ephemeral container with `timeout_seconds` and return `exit_code`.
   * `ListVolumeFiles`, `DownloadVolumeFile`, `UploadVolumeFile`, `MutateVolumeFile`: Sandboxed Volume Content Browser (`mkdir`, `rename`, `delete`, streamed upload/download) strictly confined to the Docker volume mountpoint via **Go 1.24 `os.Root`** (kernel-enforced anti symlink-escape) and gated by `volumes.browse` RBAC + `audit_logs`.

---

### 3.1 Private Registry TLS Payload Fields (`M6B-13`)
These JSON command payloads (`payload_json`) carry optional TLS material for Dockhub-managed Zot registries:

| Command | Field | Purpose |
| :--- | :--- | :--- |
| `registry_deploy` | `tls_cert_pem`, `tls_key_pem` | Per-registry server certificate and key signed by the Internal CA. When both are set, Zot serves HTTPS and the returned `registry_url` is `https://<mesh-ip>:<port>`. |
| `registry_deploy` | `ca_cert_pem` | Internal CA certificate. Used for the TLS readiness probe and trusted for the local daemon. |
| `git_build_image`, `deploy_app` | `registry_auth.ca_cert_pem` | Internal CA certificate. Sent only for managed `https://` registries. The agent installs it at `/etc/docker/certs.d/<host:port>/ca.crt` before `docker login`. |

Older agents ignore these fields, so a registry stays on HTTP until both the agent and the control plane are updated and the registry is redeployed.

## 4. Security & Resilience Invariants
1. **Idempotency (`command_id`):** Every mutating RPC carries a UUIDv7 `command_id`. Agents track active/recent command IDs to prevent duplicate deploys, backups, or cron executions across transient reconnects.
2. **Exponential Backoff + Jitter:** On disconnect, agents reconnect with `1s → 2s → 4s → max 30s + jitter`, then immediately run `SyncInventory`. Existing containers on worker nodes keep running uninterrupted while Control Plane is offline or upgrading.
3. **Zero Permanent Secrets on Workers:** S3 keys, Git deploy keys, registry credentials, and DB passwords are sent strictly *just-in-time* in RPC payloads (memory / `tmpfs`) and wiped immediately after execution.
4. **Automatic Secret Redaction:** Every streaming RPC registers sensitive secret strings into an in-memory redactor that masks all occurrences with `***REDACTED***` before bytes leave the agent.
5. **No Shell Injection:** All external CLI invocations (`docker compose`, `railpack`, `restic`, `git`) MUST use `exec.CommandContext` with explicit argument slices—never `sh -c` with interpolated user strings.
