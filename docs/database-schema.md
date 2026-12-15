# Dockhub — PostgreSQL Database Schema Specification

## 1. Conventions & Core Rules
* **Engine:** PostgreSQL 16 / 17.
* **Primary Keys:** **`UUIDv7`** (`uuid`) on all entity tables for time-ordered B-Tree locality, safe API exposure, and distributed generation.
* **Timestamps:**
  * All standard entity/configuration tables retain **`created_at`** and **`updated_at`** (`timestamptz NOT NULL DEFAULT NOW()`).
  * Soft deletes (`deleted_at timestamptz NULL`) apply selectively to `workspaces`, `projects`, and `nodes`.
  * **Intentional Exceptions:**
    * `audit_logs` (immutable append-only): `created_at` only (no `updated_at`).
    * `node_metrics` & `container_metrics` (partitioned time-series): `ts timestamptz NOT NULL` only.
    * Pure pivot tables (`backup_policy_destinations`): `created_at` only.
* **Language-Agnostic Schema (Go-Migration Safe):** Never store PHP class namespaces (e.g., `App\Models\User`) in polymorphic columns. Use explicit foreign keys or canonical string discriminators (`'application'`, `'stack'`, `'node'`, etc.).
* **Secrets Encryption:** Columns ending in `_encrypted` are encrypted at rest with **AES-256-GCM** and are write-only/masked in API responses.
* **Multi-Tenant Foundation:** Every tenant resource carries `workspace_id` from Day 1. Personal MVP setups auto-provision a single Default Workspace.

---

## 2. Domain 1 — Auth, SSO/OIDC, Password Recovery & Dynamic RBAC

### `users`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | UUIDv7 |
| `name` | `varchar(120)` | Display name |
| `email` | `varchar(255) UNIQUE` | Lowercased email |
| `avatar_url` | `text NULL` | Uploaded or OIDC-synced profile avatar URL |
| `password_hash` | `text NULL` | Nullable for SSO-only accounts; required for Super Admin break-glass |
| `two_factor_secret_encrypted` | `text NULL` | TOTP secret |
| `two_factor_confirmed_at` | `timestamptz NULL` | |
| `theme_preference` | `varchar(16)` | `light` \| `dark` \| `system` (default `system`) |
| `locale_preference` | `varchar(8)` | `en` \| `id` (default `en`) |
| `is_super_admin` | `boolean` | Default `false`; grants access to system updates & global cluster settings |
| `created_at`, `updated_at` | `timestamptz` | |

### `auth_providers`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | |
| `driver` | `varchar(32)` | `google` \| `github` \| `oidc` |
| `name` | `varchar(120)` | UI label (e.g. "Authentik SSO") |
| `discovery_url` | `text NULL` | `.well-known/openid-configuration` for generic OIDC |
| `client_id` | `text` | |
| `client_secret_encrypted` | `text` | AES-256-GCM |
| `scopes` | `text` | Default `openid email profile` |
| `allowed_domains` | `jsonb` | Optional email domain allowlist (e.g. `["example.com"]`) |
| `allow_auto_register` | `boolean` | **Default `false`** (safe for personal use) |
| `is_enabled` | `boolean` | Default `false` |
| `created_at`, `updated_at` | `timestamptz` | |

### `user_identities`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | |
| `user_id` | `uuid FK -> users.id` | `ON DELETE CASCADE` |
| `auth_provider_id` | `uuid FK -> auth_providers.id` | `ON DELETE CASCADE` |
| `provider_subject` | `varchar(255)` | OIDC `sub` claim |
| `email` | `varchar(255)` | |
| `avatar_url` | `text NULL` | |
| `last_login_at` | `timestamptz NULL` | |
| `created_at`, `updated_at` | `timestamptz` | Unique `(auth_provider_id, provider_subject)` |

### `password_reset_tokens`
* `email (varchar(255) PK)`, `token_hash (text NOT NULL)`, `expires_at (timestamptz NOT NULL)`, `created_at (timestamptz NOT NULL DEFAULT NOW())`. Used for Web UI SMTP Forgot Password flow (60-minute single-use expiry). Break-glass CLI recovery (`dockhub server reset-password [--reset-2fa]`) updates `users.password_hash` directly, revokes active sessions/tokens, and writes `auth.password_reset_cli` to `audit_logs`.

### `workspaces`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | |
| `name` | `varchar(120)` | |
| `slug` | `varchar(120) UNIQUE` | |
| `owner_user_id` | `uuid FK -> users.id` | |
| `settings` | `jsonb` | Default `{}` |
| `created_at`, `updated_at`, `deleted_at` | `timestamptz` | |

### `workspace_roles` & `workspace_members`
* **`workspace_roles`:** `id (uuid PK)`, `workspace_id (uuid NULL FK -> workspaces.id)` (`NULL` = immutable system preset), `name (varchar)`, `slug (varchar)`, `is_system (bool)`, `permissions (jsonb)` (array of strings from code `Permission` enum or `["*"]`), `created_at`, `updated_at`. Unique `(COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'), slug)`.
* **`workspace_members`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `user_id (uuid FK)`, `role_id (uuid FK -> workspace_roles.id)`, `created_at`, `updated_at`. Unique `(workspace_id, user_id)`.

---

## 3. Domain 2 — Cluster, Nodes, Registries & Resource Plans

### `nodes`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | |
| `workspace_id` | `uuid NULL FK` | `NULL` = shared cluster pool; set = dedicated client node |
| `name` | `varchar(120)` | |
| `roles` | `jsonb` | `["runtime"]`, `["builder"]`, or `["runtime","builder"]` |
| `max_concurrent_builds` | `smallint` | Default `1` (applies when `"builder"` is in `roles`; enforced by agent BuildKit semaphore) |
| `mesh_provider` | `varchar(32)` | `tailscale` \| `headscale` \| `custom` |
| `private_ip` | `inet` | Mesh IP (Tailscale/Headscale/Custom WireGuard/LAN) |
| `public_ip` | `inet NULL` | Optional public IP |
| `enable_direct_edge` | `boolean` | Default `false`; enables optional 1-Hop local Traefik on this worker |
| `architecture` | `varchar(16)` | `amd64` \| `arm64` |
| `supports_disk_quota` | `boolean` | Auto-detected (`xfs+pquota` / `zfs`) |
| `disk_cleanup_threshold_pct` | `smallint` | Default `85` (auto-prune trigger) |
| `status` | `varchar(24)` | `enrolling` \| `online` \| `degraded` \| `offline` \| `maintenance` \| `draining` |
| `labels` | `jsonb` | Key-value tags (e.g. `{"region":"sg","tier":"prod"}`) |
| `specs` | `jsonb` | CPU cores, RAM bytes, disk bytes, OS, kernel, Docker & agent versions |
| `agent_token_hash` | `text` | SHA-256 hash of permanent node agent secret |
| `agent_protocol_version` | `smallint` | Default `1` |
| `last_heartbeat_at` | `timestamptz NULL` | |
| `created_at`, `updated_at`, `deleted_at` | `timestamptz` | |

### `node_enrollment_tokens`
* `id (uuid PK)`, `workspace_id (uuid NULL FK)`, `token_hash (text UNIQUE)`, `mesh_provider (varchar)`, `preset_roles (jsonb)`, `preset_max_concurrent_builds (smallint DEFAULT 1)`, `max_uses (int DEFAULT 1)` (`1` = single-use default; `>1` or `NULL` = reusable multi-node token), `uses_count (int DEFAULT 0)`, `revoked_at (timestamptz NULL)`, `expires_at (timestamptz)`, `used_at (timestamptz NULL)`, `created_by (uuid FK -> users.id)`, `created_at`, `updated_at`.

### `container_registries`
* `id (uuid PK)`, `workspace_id (uuid FK)`, `name (varchar)`, `registry_url (text)`, `username (varchar NULL)`, `password_encrypted (text NULL)`, `is_managed_zot (boolean)` (true if 1-click Zot on a worker/builder node), `managed_node_id (uuid NULL FK -> nodes.id)`, `is_default_cluster_registry (boolean)`, `created_at`, `updated_at`.

### `resource_plans`
* `id (uuid PK)`, `workspace_id (uuid NULL FK)` (`NULL` = global preset), `name (varchar)`, `slug (varchar)`, `cpu_millicores (int NULL)` (e.g. `500` = 0.5 vCPU; `NULL` = Unlimited), `memory_mb (int NULL)` (`NULL` = Unlimited), `memory_swap_mb (int NULL)` (`NULL` = Unlimited), `pids_limit (int NULL)` (default `256`; `NULL` = Unlimited), `disk_limit_mb (int NULL)` (`NULL` = Unlimited), `log_max_size_mb (int)` (default `20`), `log_max_files (smallint)` (default `3`), `is_default (boolean DEFAULT false)`, `is_system (boolean DEFAULT false)` (protects built-in `Unlimited` plan from deletion), `created_at`, `updated_at`.

---

## 4. Domain 3 — Projects, Workloads, Placements & Git

### `git_connections`
* `id (uuid PK)`, `workspace_id (uuid FK)`, `provider (varchar)` (`github_app` \| `ssh_key`), `name (varchar)`, `account_or_host (varchar)`, `app_id (varchar(64) NULL)`, `app_slug (varchar(120) NULL)`, `html_url (varchar(255) NULL)`, `is_org (boolean DEFAULT false)`, `installation_id (varchar NULL)`, `credentials_encrypted (text NULL)` (encrypted JSON storing GitHub App PEM/secrets/client credentials or Ed25519 private key), `public_key_preview (text NULL)`, `status (varchar)` (`pending_registration` \| `pending_install` \| `connected` \| `error`), `last_error (text NULL)`, `created_at`, `updated_at`.

### `projects` & `environments`
* **`projects`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `name (varchar)`, `slug (varchar)`, `canvas_layout (jsonb)` (React Flow coordinates), `created_at`, `updated_at`, `deleted_at`. Unique `(workspace_id, slug)`.
* **`environments`:** `id (uuid PK)`, `project_id (uuid FK)`, `name (varchar)`, `slug (varchar)`, `docker_network_name (varchar)` (`dockhub_env_<short_id>`), `created_at`, `updated_at`. Unique `(project_id, slug)`.

### `applications`
| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid PK` | |
| `workspace_id` | `uuid FK` | |
| `environment_id` | `uuid FK` | |
| `build_node_id` | `uuid NULL FK -> nodes.id` | Optional explicit builder override; `NULL` uses role-based placement |
| `name`, `slug` | `varchar(120)` | Unique `(environment_id, slug)` |
| `source_type` | `varchar(16)` | `git` \| `image` \| `compose` |
| `git_connection_id` | `uuid NULL FK -> git_connections.id` | Optional Git App or SSH deploy key connection (`nullOnDelete`) |
| `git_connection_id` | `uuid NULL FK` | |
| `git_repo`, `git_branch` | `varchar` | |
| `root_directory` | `varchar(255)` | Default `/` (Monorepo support) |
| `watch_paths` | `jsonb` | Optional glob list for selective webhook rebuilds |
| `build_type` | `varchar(32)` | `laravel_preset` \| `railpack` \| `dockerfile` \| `image` |
| `build_config` | `jsonb` | `php_runtime` (`frankenphp`\|`fpm_nginx`), `php_version`, `build_cmd`, `release_cmd`, `dockerfile_path`, `healthcheck` |
| `image_ref` | `text NULL` | For `source_type = image` |
| `registry_id` | `uuid NULL FK -> container_registries.id` | |
| `max_retained_releases` | `smallint` | Default `3` (allowed `1–10`) |
| `expose_internal_port` | `boolean` | Default `false` (Cross-Node internal mesh port binding) |
| `internal_port` | `int NULL` | Container port to expose on mesh `private_ip` |
| `deploy_webhook_token_hash` | `text NULL` | For CI/Registry-driven CD triggers |
| `is_adopted` | `boolean` | Default `false` |
| `created_at`, `updated_at` | `timestamptz` | |

### `application_placements` *(Future-Proof Multi-Node HA & Load Balancing)*
* `id (uuid PK)`, `application_id (uuid FK -> applications.id ON DELETE CASCADE)`, `node_id (uuid FK -> nodes.id)`, `desired_replicas (smallint DEFAULT 1)`, `weight (smallint DEFAULT 100)`, `is_primary (boolean DEFAULT true)` (node where `release_command` runs once), `created_at`, `updated_at`. Unique `(application_id, node_id)`.
  * *MVP uses 1 placement row per application; Multi-Node HA & LB simply adds 2+ rows without schema changes.*

### `application_processes`
* `id (uuid PK)`, `application_id (uuid FK ON DELETE CASCADE)`, `type (varchar)` (`web` \| `worker` \| `scheduler` \| `custom`), `name (varchar)`, `command (text NULL)`, `replicas (smallint DEFAULT 1)`, `port (int NULL)`, `resource_plan_id (uuid NULL FK -> resource_plans.id)`, `custom_limits (jsonb NULL)`, `created_at`, `updated_at`.

### `stacks` *(Docker Compose & Future App Template Catalog)*
* `id (uuid PK)`, `workspace_id (uuid FK)`, `environment_id (uuid FK)`, `target_node_id (uuid FK -> nodes.id)`, `name (varchar)`, `slug (varchar)`, `source_type (varchar)` (`inline` \| `git`), `compose_yaml (text)`, `git_connection_id (uuid NULL FK)`, `git_repo (varchar NULL)`, `git_branch (varchar NULL)`, `compose_path (varchar DEFAULT 'docker-compose.yml')`, `is_adopted (boolean DEFAULT false)`, `template_id (varchar NULL)`, `template_version (varchar NULL)`, `status (varchar)`, `created_at`, `updated_at`. Unique `(environment_id, slug)`.

### `env_variables` & `resource_links`
* **`env_variables`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `scope_type (varchar)` (`environment` \| `application` \| `stack`), `scope_id (uuid)`, `key (varchar)`, `value_encrypted (text)`, `is_secret (boolean DEFAULT true)`, `is_build_time (boolean DEFAULT false)`, `created_at`, `updated_at`. Unique `(scope_type, scope_id, key)`.
* **`resource_links`:** `id (uuid PK)`, `environment_id (uuid FK)`, `source_type (varchar)`, `source_id (uuid)`, `target_type (varchar)`, `target_id (uuid)`, `env_mapping (jsonb)` (e.g., `{"DB_HOST":"{{target.private_ip}}","DB_PORT":"{{target.bound_port}}"}`), `created_at`, `updated_at`.

---

## 5. Domain 4 — Deployments & Live Docker Inventory

### `deployments`
* `id (uuid PK)`, `workspace_id (uuid FK)`, `target_type (varchar)` (`application` \| `stack`), `target_id (uuid)`, `build_node_id (uuid NULL FK -> nodes.id)`, `trigger (varchar)` (`manual` \| `git_push` \| `webhook` \| `rollback` \| `api`), `commit_sha (varchar(64) NULL)`, `commit_message (text NULL)`, `image_tag (text NULL)`, `image_digest (varchar(128) NULL)`, `status (varchar)` (`queued` \| `building` \| `pushing` \| `migrating` \| `deploying` \| `running` \| `failed` \| `rolled_back`), `is_pinned (boolean DEFAULT false)`, `pruned_at (timestamptz NULL)`, `log_path (text NULL)`, `started_at (timestamptz NULL)`, `finished_at (timestamptz NULL)`, `triggered_by (uuid NULL FK -> users.id)`, `created_at`, `updated_at`.
  * **Partial Index:** `(target_type, target_id, created_at DESC) WHERE pruned_at IS NULL` for fast retention pruning & active release lookup.

### `containers`, `docker_volumes`, `docker_networks` & `docker_images`
* **`containers`:** `id (uuid PK)`, `node_id (uuid FK)`, `docker_container_id (varchar(64))`, `name (varchar)`, `managed_type (varchar NULL)` (`application_process` \| `stack_service`), `managed_id (uuid NULL)`, `image (text)`, `state (varchar)`, `health_status (varchar NULL)`, `restart_policy (varchar DEFAULT 'unless-stopped')`, `bound_tailnet_port (int NULL)`, `disk_usage_bytes (bigint DEFAULT 0)`, `started_at (timestamptz NULL)`, `last_synced_at (timestamptz)`, `created_at`, `updated_at`.
  * Unique `(node_id, docker_container_id)`.
  * Partial Unique Index `(node_id, bound_tailnet_port) WHERE bound_tailnet_port IS NOT NULL AND state = 'running'`.
* **`docker_volumes`:** `id (uuid PK)`, `node_id (uuid FK)`, `name (varchar)`, `driver (varchar)`, `mountpoint (text)`, `size_bytes (bigint DEFAULT 0)`, `is_in_use (boolean)`, `managed_environment_id (uuid NULL FK)`, `last_synced_at (timestamptz)`, `created_at`, `updated_at`. Unique `(node_id, name)`.
* **`docker_networks`:** `id (uuid PK)`, `node_id (uuid FK)`, `docker_network_id (varchar(64))`, `name (varchar)`, `driver (varchar)`, `subnet (cidr NULL)`, `is_managed (boolean)`, `is_in_use (boolean)`, `last_synced_at (timestamptz)`, `created_at`, `updated_at`. Unique `(node_id, docker_network_id)`.
* **`docker_images`:** `id (uuid PK)`, `node_id (uuid FK)`, `docker_image_id (varchar(128))`, `repository (varchar)`, `tag (varchar)`, `digest (varchar(128) NULL)`, `size_bytes (bigint DEFAULT 0)`, `architecture (varchar(16))`, `is_in_use (boolean DEFAULT false)`, `is_dangling (boolean DEFAULT false)`, `containers_count (int DEFAULT 0)`, `created_on_host_at (timestamptz NULL)`, `last_synced_at (timestamptz)`, `created_at`, `updated_at`. Unique `(node_id, docker_image_id)`.

---

## 6. Domain 5 — Ingress (Domains, SSL & Traefik Routes)

### `cluster_domains`
* `id (uuid PK)`, `workspace_id (uuid FK)`, `base_domain (varchar UNIQUE)` (e.g. `domain.com`), `is_wildcard (boolean DEFAULT true)`, `dns_provider (varchar)` (`cloudflare` \| `route53` \| `digitalocean` \| `hetzner` \| `porkbun` \| `ovh` \| `custom_dns01` \| `manual`), `dns_zone_id (varchar NULL)`, `ssl_status (varchar)`, `ssl_expires_at (timestamptz NULL)`, `is_default (boolean DEFAULT false)`, `created_at`, `updated_at`.
  * *Note: DNS-01 provider credentials live strictly in root-only `/opt/dockhub/.env.traefik` (`0600`) for native Traefik v3 ACME (`acme.json`) — never stored in `cluster_domains`.*

### `traefik_middlewares`
* `id (uuid PK)`, `workspace_id (uuid NULL FK)` (`NULL` = global reusable middleware), `name (varchar)`, `type (varchar)` (`redirect_https` \| `rate_limit` \| `max_body` \| `ip_allowlist` \| `basic_auth` \| `headers_cors` \| `strip_prefix`), `config (jsonb)` (secret fields such as Basic Auth password hashes stored hashed/encrypted), `is_system (boolean DEFAULT false)`, `created_at`, `updated_at`. Unique `(workspace_id, name)`.

### `domains`
* `id (uuid PK)`, `workspace_id (uuid FK)`, `cluster_domain_id (uuid NULL FK)`, `target_type (varchar)` (`application` \| `stack`), `target_id (uuid)`, `target_service_name (varchar NULL)`, `hostname (varchar UNIQUE)`, `is_primary (boolean DEFAULT false)`, `redirect_to_primary (boolean DEFAULT false)`, `routing_mode (varchar)` (`edge_1hop` \| `direct_worker`), `cloudflare_proxied (boolean DEFAULT true)`, `cloudflare_record_id (varchar NULL)`, `dns_status (varchar)`, `ssl_mode (varchar)` (`wildcard` \| `acme_dns01` \| `acme_http01` \| `custom`), `ssl_status (varchar)`, `ssl_expires_at (timestamptz NULL)`, `custom_cert_encrypted (text NULL)`, `custom_key_encrypted (text NULL)`, `created_at`, `updated_at`.

### `traefik_routes`
* `id (uuid PK)`, `domain_id (uuid FK -> domains.id ON DELETE CASCADE)`, `path_prefix (varchar DEFAULT '/')`, `target_port (int)`, `priority (int DEFAULT 100)`, `force_https (boolean DEFAULT true)`, `strip_prefix (boolean DEFAULT false)`, `healthcheck_path (varchar NULL)` (e.g. `/up`), `sticky_sessions (boolean DEFAULT false)`, `middlewares (jsonb)` (`basic_auth`, `ip_allowlist`, `rate_limit`, `max_body_mb`, `custom_headers`), `is_enabled (boolean DEFAULT true)`, `created_at`, `updated_at`.

---

## 7. Domain 6 — Hybrid Backups & Application Scheduler

### `backup_destinations` *(6 S3 Presets — Global or Workspace-Scoped)*
* `id (uuid PK)`, `workspace_id (uuid NULL FK)` (`NULL` = global system S3 destination), `name (varchar)`, `provider_preset (varchar)` (`custom` \| `aws` \| `b2` \| `r2` \| `oci` \| `minio`), `endpoint_url (text)`, `region (varchar)`, `bucket (varchar)`, `prefix (varchar DEFAULT '')`, `path_style (boolean DEFAULT false)`, `access_key_encrypted (text)`, `secret_key_encrypted (text)`, `restic_password_encrypted (text NULL)`, `is_default (boolean DEFAULT false)`, `last_tested_at (timestamptz NULL)`, `last_test_status (varchar NULL)`, `created_at`, `updated_at`.

### `backup_policies`, `backup_policy_destinations` & `backup_runs`
* **`backup_policies`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `node_id (uuid NULL FK)`, `name (varchar)`, `target_type (varchar)` (`db_container` \| `volume` \| `stack` \| `control_plane`), `target_ref (varchar)`, `backup_engine (varchar)` (`pg_dump` \| `mysqldump` \| `mongodump` \| `redis_rdb` \| `restic_volume`), `db_config_encrypted (text NULL)` (selected DB names / override credentials), `use_local_temp_buffer (boolean DEFAULT false)`, `cron_expression (varchar NULL)`, `retention_gfs (jsonb)` (`{"daily":7,"weekly":4,"monthly":3}`), `max_retries (smallint DEFAULT 2)`, `pre_hook (text NULL)`, `post_hook (text NULL)`, `is_enabled (boolean DEFAULT true)`, `created_at`, `updated_at`.
* **`backup_policy_destinations`:** `backup_policy_id (uuid FK)`, `backup_destination_id (uuid FK)`, `created_at`. PK `(backup_policy_id, backup_destination_id)`.
* **`backup_runs`:** `id (uuid PK)`, `backup_policy_id (uuid FK)`, `backup_destination_id (uuid FK)`, `trigger (varchar)` (`manual` \| `scheduled` \| `pre_restore`), `status (varchar)` (`queued` \| `running` \| `completed` \| `failed`), `artifact_format (varchar)` (`dump_zst` \| `sql_zst` \| `restic_snapshot`), `object_key_or_snapshot_id (text NULL)`, `checksum_sha256 (varchar(64) NULL)`, `size_bytes (bigint NULL)`, `duration_ms (int NULL)`, `attempt (smallint DEFAULT 1)`, `failure_stage (varchar NULL)`, `error_message (text NULL)`, `log_path (text NULL)`, `started_at`, `finished_at`, `created_at`, `updated_at`.

### `scheduled_tasks` & `scheduled_task_runs`
* **`scheduled_tasks`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `target_type (varchar)`, `target_id (uuid)`, `name (varchar)`, `cron_expression (varchar)`, `command (text)`, `execution_mode (varchar)` (`docker_exec` \| `ephemeral_container`), `timeout_seconds (int DEFAULT 300)`, `without_overlapping (boolean DEFAULT true)`, `is_enabled (boolean DEFAULT true)`, `created_at`, `updated_at`.
* **`scheduled_task_runs`:** `id (uuid PK)`, `scheduled_task_id (uuid FK)`, `trigger (varchar)` (`scheduled` \| `manual`), `status (varchar)`, `exit_code (int NULL)`, `duration_ms (int NULL)`, `log_path (text NULL)`, `started_at`, `finished_at`, `created_at`, `updated_at`.

---

## 8. Domain 7 — Metrics, SMTP/Alerting & Audit Logs

### `node_metrics` & `container_metrics` *(Partitioned Time-Series)*
* **`node_metrics`:** `ts (timestamptz NOT NULL)`, `node_id (uuid NOT NULL)`, `cpu_pct (real)`, `mem_used_bytes (bigint)`, `mem_total_bytes (bigint)`, `disk_used_bytes (bigint)`, `disk_total_bytes (bigint)`, `net_rx_bps (bigint)`, `net_tx_bps (bigint)`, `load_1m (real)`. PK `(node_id, ts)`, partitioned by range on `ts` (daily/monthly, default retention 30 days).
* **`container_metrics`:** `ts (timestamptz NOT NULL)`, `node_id (uuid NOT NULL)`, `container_id (uuid NOT NULL)`, `cpu_pct (real)`, `mem_used_bytes (bigint)`, `mem_limit_bytes (bigint)`, `net_rx_bps (bigint)`, `net_tx_bps (bigint)`, `blk_read_bps (bigint)`, `blk_write_bps (bigint)`. PK `(container_id, ts)`, partitioned by range on `ts`.

### `notification_channels` *(6 SMTP Presets + Chat/Webhook)*
* `id (uuid PK)`, `workspace_id (uuid NULL FK)` (`NULL` = system transactional mailer), `type (varchar)` (`smtp` \| `telegram` \| `discord` \| `slack` \| `webhook`), `provider_preset (varchar NULL)` (`custom` \| `gmail` \| `resend` \| `mailgun` \| `postmark` \| `brevo`), `name (varchar)`, `config_encrypted (text)`, `is_system_mailer (boolean DEFAULT false)`, `is_enabled (boolean DEFAULT true)`, `last_tested_at (timestamptz NULL)`, `created_at`, `updated_at`.

### `alert_rules` & `audit_logs`
* **`alert_rules`:** `id (uuid PK)`, `workspace_id (uuid FK)`, `name (varchar)`, `event_type (varchar)` (`node_offline` \| `container_crash` \| `oom_killed` \| `disk_threshold` \| `disk_soft_quota` \| `backup_failed` \| `cron_failed` \| `ssl_expiring` \| `deploy_failed`), `threshold_config (jsonb)`, `channel_ids (jsonb)`, `cooldown_minutes (int DEFAULT 15)`, `is_enabled (boolean DEFAULT true)`, `created_at`, `updated_at`.
* **`audit_logs`** *(Append-Only)*: `id (uuid PK)`, `workspace_id (uuid NULL FK)`, `actor_user_id (uuid NULL FK)`, `actor_type (varchar)` (`user` \| `api_token` \| `system`), `action (varchar)`, `target_type (varchar NULL)`, `target_id (uuid NULL)`, `ip_address (inet NULL)`, `user_agent (text NULL)`, `metadata (jsonb)` (never contains secret values), `created_at (timestamptz NOT NULL DEFAULT NOW())`. Indexed on `(workspace_id, created_at DESC)`.
