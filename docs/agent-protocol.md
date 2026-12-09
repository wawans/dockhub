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

### Channel 1 — `dockhub-agent` → `dockhub-hub` (gRPC Bidirectional TLS 1.3)
* **Outbound-Only from Worker:** Workers never open inbound management ports. `dockhub-agent` connects outbound over Tailscale / Headscale / Custom WireGuard to `<control_plane_private_ip>:9443`.
* **HTTP/2 Multiplexing:** One persistent TCP/TLS connection carries heartbeat, real-time Docker events, async build/deploy streams, backup streams, and concurrent interactive PTY sessions.

### Channel 2 — `Laravel 13 API` ↔ `dockhub-hub` (Control Plane Internal Network)
* Runs strictly inside the Control Plane's private Docker network, authenticated with an internal shared HMAC/Bearer secret (`HUB_INTERNAL_SECRET`).
* **Laravel → Hub:** Dispatches commands via `POST http://dockhub-hub:9090/internal/v1/nodes/{node_id}/commands`.
* **Hub → Laravel:** Pushes lifecycle events (`node.connected`, `node.disconnected`, `container.state_changed`, `deployment.progress`, `deployment.finished`, `backup.finished`, `cron.finished`) to internal webhooks or Redis queues. Batches metrics every **15 seconds** to prevent high-frequency HTTP overhead on PHP.

### Channel 3 — `Browser (React SPA)` ↔ `dockhub-hub` (WebSocket Stream Ticket)
Used for high-throughput **Web Terminal (`xterm.js`)** and **Live Container Logs**:
1. Browser requests a short-lived stream ticket from Laravel API (`POST /api/v1/containers/{id}/stream-ticket`).
2. Laravel checks RBAC Policy (`apps.terminal` / `host.terminal` / `apps.view`), writes `audit_logs`, and signs a **60-second JWT** (`sub`, `workspace_id`, `node_id`, `container_id`, `kind: pty|logs`, `exp`).
3. Browser connects to `wss://<dockhub-domain>/ws/stream?ticket=<JWT>` via Traefik → `dockhub-hub`.
4. `dockhub-hub` validates the JWT signature & expiry, opens the corresponding gRPC stream (`ExecTerminal` or `StreamLogs`) to the target `dockhub-agent`, and bridges binary frames directly. On disconnect, Hub reports session closure for `audit_logs`.

---

## 2. Enrollment, Authentication & Version Negotiation

### 2.1 Node Enrollment Flow
1. Admin creates a single-use `node_enrollment_tokens` record (expires in 15 minutes).
2. `install-agent.sh` downloads the verified binary (`SHA256`), configures `systemd`, and runs:
   `dockhub-agent enroll --token=<ONE_TIME_TOKEN> --hub=https://<dockhub-domain>`
3. Agent sends host capabilities: `hostname`, `private_ip`, `architecture` (`amd64`/`arm64`), `os`, `kernel`, `docker_version`, `supports_disk_quota` (`xfs+pquota` / `zfs` detection), and hardware specs.
4. Control Plane verifies the token, persists the `nodes` row, and returns a permanent `node_id` + `agent_token` saved to `/etc/dockhub/agent.json` (`chmod 600`).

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
   * `SyncInventory`: Full reconciliation of containers (including unmanaged containers for **Adopt**), volumes (`is_in_use`), and networks on startup/reconnect.
   * `PruneResources`: Clean unused images, dangling volumes, unused networks, and BuildKit cache.
   * `UpgradeAgent`: Download binary from official release URL, verify SHA-256 checksum, atomic swap, restart `systemd` (auto-rollback on boot failure).
2. **`WorkloadService`**:
   * `BuildImage` (server stream `LogChunk`): Clone repo (ephemeral token/SSH key in memory), apply `root_directory`, execute **Laravel Preset / Railpack / Dockerfile** inside CPU/RAM-capped BuildKit container (`--secret` for build-time vars), push to registry when running on a Dedicated Build Server.
   * `DeployProcess` (server stream `LogChunk`): Bind fresh `bound_tailnet_port`, start new container with mandatory log rotation (`max-size: 20m`, `max-file: 3`), await `HEALTHCHECK`, report new port so Traefik 1-Hop switches traffic, await `CommitSwitch`, stop old container, and prune images exceeding `max_retained_releases` (skipping active & pinned tags).
   * `DeployComposeStack` (server stream `LogChunk`): Write isolated Compose YAML + `.env`, run `docker compose up -d` / `pull` / `down`, return service port bindings.
   * `UpdateContainerResources`: **In-Place CPU/RAM/PIDs/Restart Policy update** via Docker `ContainerUpdate` API without restarting the container.
   * `ManageDockerObject`: Container `start`/`stop`/`restart`/`remove`/`inspect`, plus Volume and Network CRUD.
3. **`StreamService`**:
   * `StreamLogs` (server stream): Live `stdout`/`stderr` streaming (`follow`, `tail`, `since`, `timestamps`) passed through the secret redactor.
   * `ExecTerminal` (bidirectional stream): Interactive PTY (`stdin` bytes, `resize` cols/rows, `stdout`/`stderr` bytes) for container exec or authorized host shell.
4. **`OpsService`**:
   * `ListDatabases`: Inspect DB container and list selectable databases for Web UI backup setup.
   * `RunBackup` (server stream `LogChunk`): Execute `pre_hook` → streaming DB dump (`docker exec` or ephemeral fallback container → `zstd` → S3 Multipart with per-chunk retry & atomic `AbortMultipartUpload` on any error, or optional temp buffer) / Restic volume snapshot → `post_hook` → return `object_key_or_snapshot_id`, `checksum_sha256`, `size_bytes`.
   * `RunRestore` (server stream `LogChunk`): Restore `.dump.zst`/`.sql.zst` or Restic snapshot in-place or to a new target.
   * `TestS3Connection`: Validate write/read/delete probe against custom S3 endpoint + `path_style`.
   * `RunScheduledTask` (server stream `LogChunk`): Execute cron job via `docker exec` or ephemeral container with `timeout_seconds` and return `exit_code`.

---

## 4. Security & Resilience Invariants
1. **Idempotency (`command_id`):** Every mutating RPC carries a UUIDv7 `command_id`. Agents track active/recent command IDs to prevent duplicate deploys, backups, or cron executions across transient reconnects.
2. **Exponential Backoff + Jitter:** On disconnect, agents reconnect with `1s → 2s → 4s → max 30s + jitter`, then immediately run `SyncInventory`. Existing containers on worker nodes keep running uninterrupted while Control Plane is offline or upgrading.
3. **Zero Permanent Secrets on Workers:** S3 keys, Git deploy keys, registry credentials, and DB passwords are sent strictly *just-in-time* in RPC payloads (memory / `tmpfs`) and wiped immediately after execution.
4. **Automatic Secret Redaction:** Every streaming RPC registers sensitive secret strings into an in-memory redactor that masks all occurrences with `***REDACTED***` before bytes leave the agent.
5. **No Shell Injection:** All external CLI invocations (`docker compose`, `railpack`, `restic`, `git`) MUST use `exec.CommandContext` with explicit argument slices—never `sh -c` with interpolated user strings.
