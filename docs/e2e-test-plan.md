# Dockhub — Modular End-to-End (E2E) Test Plan

> **Purpose:** Living, release-reusable End-to-End (E2E) verification blueprint covering every functional domain of Dockhub. Each phase is isolated by scope so QA engineers, developers, and AI agents can execute a single phase (targeted regression) or all phases (full release gate) across `v1.0.0-rc.1`, `v1.0.0`, and future milestones.
> **Language & Numbering Convention:** Written in English; all phases and steps start from **1** (per `AGENTS.md` Invariant #10).

---

## 1. How to Use & Maintain This Plan Across Releases

1. **Targeted vs. Full Execution:**
   - **Feature / Bugfix PR:** Run only the impacted phase(s) plus **Phase 12** (Cross-Cutting Checks).
   - **Release Candidate / Minor Release:** Run **Phases 1–12** end-to-end against staging or a clean-VPS installation, then append an entry to **Section 5 (Release Execution Log)**.
2. **Keeping This Plan Evergreen:**
   - Whenever a feature is added, changed, or deprecated in a new release, update only the matching phase's test table (`E2E-P<phase>-<num>`) and bump the **Baseline Version** below.
   - Do **not** renumber retired test IDs — mark them `[Deprecated in vX.Y.Z]` so historical release logs remain traceable.
   - Add upcoming milestone scopes (e.g., Milestone 7 Multi-Node HA, App Template Catalog, Multi-Tenant Compose Gate, Remote Developer CLI) either under each phase's **Future Release Extension Points** or as **Phase 13+**.
3. **Supported Execution Channels:**
   - **Interactive Live Browser E2E:** Drive the live UI (`https://<staging-panel>` or local dev) via T3 interactive browser (`preview_*`), inspecting DOM/accessibility snapshots, network status codes, console logs, and live backend side effects.
   - **Full-Stack Runtime E2E Script:** Run [`scripts/e2e-runtime-test.sh`](../scripts/e2e-runtime-test.sh) (`make test-e2e`) and [`scripts/verify-prod-readiness.sh`](../scripts/verify-prod-readiness.sh) (`make verify-prod`) for automated API → Hub → Agent → Docker → Traefik → SMTP/S3 checks.
   - **Future Automated Browser Suite:** Each `E2E-P<phase>-<num>` case maps 1:1 to a future Playwright spec (`apps/web/e2e/phase-<nn>-<scope>.spec.ts`).

### Document Metadata
- **Baseline Version:** `v1.0.0-rc.1` (Milestones 1–6B)
- **Last Updated:** `2026-12-15`
- **Primary References:** [`AGENTS.md`](../AGENTS.md), [`docs/architecture.md`](./architecture.md), [`docs/security.md`](./security.md), [`docs/design-system.md`](./design-system.md), [`docs/production-readiness-plan.md`](./production-readiness-plan.md)

---

## 2. Environment Prerequisites & Safety Rules

### Prerequisites
- Running Control Plane (`api`, `web`, `hub`, `horizon`, `scheduler`, `traefik`, `postgres`, `redis`) with valid HTTPS (`GET /api/v1/health` → `200 OK`).
- At least **1 online Worker Node** enrolled via mTLS (`dockhub-agent` up to date with Control Plane's `/downloads/latest.json`) with `runtime` and `builder` roles enabled.
- Test credentials stored securely (never pasted in chat or committed to Git; use `request_secret` in interactive agent sessions).
- Optional external test fixtures for full coverage:
  - Test S3-compatible bucket (e.g., Cloudflare R2, MinIO, RustFS, or AWS S3) with dedicated test prefix (e.g., `e2e/`).
  - Test SMTP server (Mailpit or staging SMTP) and test webhook/chat endpoint.
  - Test Git repository (public HTTPS and/or GitHub App / SSH Deploy Key repo) plus a test database container (PostgreSQL or MySQL) and a stateful volume container.

### Execution & Safety Discipline
- **Naming Convention:** Prefix all temporary E2E resources with `e2e-` (e.g., `e2e-proj`, `e2e-vol`, `e2e-role`, `e2e-s3`) so they are immediately identifiable and safe to delete.
- **Zero-Error Bar:** Every browser step must produce **0 uncaught console errors**, **0 React runtime crashes**, and **0 unexpected HTTP `5xx` responses** (intentional negative tests expecting `401`/`403`/`422`/`423` are explicitly noted).
- **Non-Destructive Guarantee on Staging:** Never delete pre-existing production/staging user data, nodes, or real S3 backups. Always run destructive tests (Delete, Prune, Restore) exclusively against `e2e-*` resources.
- **Cleanup First-Class:** Every phase must leave the environment clean after completion (remove temporary users, roles, projects, containers, volumes, networks, domains, S3 policies/destinations, and scheduled tasks).

---

## 3. Master Scope & Phase Matrix

| Phase | Scope | Primary UI Routes | Priority Gate | Typical Scope Trigger |
|---|---|---|---|---|
| **Phase 1** | Bootstrap, Health, Public Security & App Shell | `/login`, `/dashboard`, Global Shell | `P0` | Every release / Nginx / Shell / i18n / Theme changes |
| **Phase 2** | Auth, Profile, 2FA, Sudo Mode & Workspaces | `/login`, `/profile`, `/settings?tab=general` | `P0` | Auth, Sanctum, 2FA, Sudo, Profile, Workspace changes |
| **Phase 3** | Users, Dynamic RBAC & SSO / OIDC Providers | `/settings?tab=users`, `roles`, `sso` | `P0` | RBAC, Policies, User CRUD, OAuth/OIDC changes |
| **Phase 4** | Node Management, Enrollment, Metrics & Host Terminal | `/nodes` | `P0` | Agent, Hub mTLS, Enrollment, Metrics, PTY changes |
| **Phase 5** | Docker Inventory & Container Registries | `/containers`, `/volumes`, `/networks`, `/images`, `/registries` | `P0` | `dockerops`, Volume Browser, Zot Registry changes |
| **Phase 6** | Projects, Visual Canvas, Environments & Applications | `/projects`, `/projects/$slug/$env/...` | `P0` | Projects, Canvas, Compose, App Detail tabs changes |
| **Phase 7** | Git Connections, Builds, Deployments & Rollback | `/settings?tab=git`, `/deployments` | `P0` | BuildKit, GitHub App, SSH keys, Rollout/Rollback changes |
| **Phase 8** | Ingress, Domains, Multi-Port Routing & Traefik v3 | `/domains`, `/projects/.../domains` | `P0` | Traefik dynamic config, ACME, Middlewares, Multi-port |
| **Phase 9** | S3 Destinations, Hybrid Backups & Restore | `/backups`, `/projects/.../backups` | `P0` | S3/Restic/DB backup, GFS pruning, Restore, Cron UX |
| **Phase 10** | Scheduler, Monitoring, Audit Logs & Notifications | `/scheduler`, `/monitoring`, `/settings?tab=smtp` | `P1` | Cron jobs, SMTP, Telegram/Discord/Slack, Audit Logs |
| **Phase 11** | Control Plane Settings, Security Policy & System Ops | `/settings?tab=general`, `security`, `plans`, `about` | `P0` | General/Security settings, IP allowlist, Self-update |
| **Phase 12** | Cross-Cutting Security, Responsive UI & Release Gate | All routes + API/WS boundaries | `P0` | Mandatory final gate on every release |

---

## 4. Phased E2E Test Suites

---

### Phase 1: Bootstrap, Health, Public Security & App Shell

- **Objective:** Verify public entrypoints, absence of public `/setup`, hardened HTTP security headers, unauthenticated redirects, and global shell ergonomics.
- **Preconditions:** Control Plane reachable over HTTPS.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P1-01` | `P0` | Health endpoint & version check | Request `GET /api/v1/health`. | Returns `200 OK` with `"status":"ok"` and expected version string. |
| `E2E-P1-02` | `P0` | No public `/setup` route (Invariant #5) | Navigate directly to `/setup` and request `GET /api/v1/setup`. | API returns `404`; SPA never exposes an unauthenticated admin bootstrap wizard. |
| `E2E-P1-03` | `P0` | Unauthenticated route protection | Open `/dashboard`, `/nodes`, `/backups`, `/settings` in an unauthenticated session. | Redirects cleanly to `/login` without flashing private data or throwing unhandled errors. |
| `E2E-P1-04` | `P1` | Nginx security headers & static caching | Inspect response headers on `/` and `/assets/*.js`. | `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `index.html` `no-cache`, `/assets/` immutable cache, no server version leak. |
| `E2E-P1-05` | `P1` | App Shell navigation, `⌘K`, Theme & i18n | After login, test sidebar collapse/expand, `⌘K` Command Palette route jump, Theme switch (`Light` / `Dark` / `System`), and Language switch (`en` ↔ `id`). | All 5 nav groups navigate cleanly; theme persists on reload; labels switch between English and Indonesian with zero raw translation keys. |
| `E2E-P1-06` | `P1` | Topbar update indicator | Inspect Topbar version/update indicator when a newer release exists (or up-to-date). | Clicking update indicator navigates to `/settings?tab=about` and displays truthful version data from `/api/v1/system/version`. |

- **Cleanup:** Restore default language (`en`) and theme preference.
- **Future Release Extension Points:** Add checks for new top-level navigation items or onboarding checklists if introduced post-v1.0.

---

### Phase 2: Authentication, Profile, 2FA, Sudo Mode & Workspaces

- **Objective:** Verify full user authentication lifecycle, password controls, TOTP 2FA, 15-minute Sudo Mode, Personal Access Tokens, Profile management, and Workspace switching/CRUD.
- **Preconditions:** Super Admin account exists; optional SMTP configured for Forgot Password check.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P2-01` | `P0` | Invalid & valid credential login | On `/login`, submit wrong password, toggle password visibility (`Eye`/`EyeOff`), then submit valid credentials. | Wrong password shows clear error without stack trace; password toggle reveals/hides text; valid login redirects to `/dashboard`. |
| `E2E-P2-02` | `P1` | Forgot Password flow | Click **Forgot password** on `/login` and submit a valid email (when System SMTP is configured). | Displays generic confirmation message (no user enumeration) and delivers reset link pointing to Control Plane `panel_url`. |
| `E2E-P2-03` | `P0` | 15-Minute Sudo Mode confirmation & lock | Trigger a Sudo-protected action (e.g., Security Settings save or Lock Now). Confirm with password (or 6-digit TOTP). Re-trigger a second Sudo action within 15m, then click **Lock Now**. | First action prompts Sudo modal (`423` before confirm); subsequent action passes seamlessly without re-prompt; **Lock Now** immediately revokes Sudo window. |
| `E2E-P2-04` | `P0` | 2FA TOTP Setup, Login & Disable | On `/profile`, click **Enable 2FA**, scan/read QR + secret, enter valid 6-digit OTP to confirm. Log out and log back in with TOTP. Then disable 2FA (requires Sudo Mode). | Local QR renders cleanly; wrong OTP rejected; login enforces 2FA challenge; disable succeeds only after Sudo confirmation. |
| `E2E-P2-05` | `P1` | Profile update, Avatar upload & SVG rejection | On `/profile`, update display name, attempt uploading an `.svg` file, then upload a valid PNG/JPEG, and remove avatar. | `.svg` upload is rejected with validation error; PNG/JPEG resizes (`256x256`) and persists across reload; remove restores fallback initials. |
| `E2E-P2-06` | `P1` | Personal Access Token lifecycle | On `/profile`, create a PAT (`e2e-pat`), copy token once, verify `GET /api/v1/auth/me` with `Authorization: Bearer <token>`, then revoke PAT and re-test. | Plaintext token shown once only; Bearer auth succeeds while active and returns `401` immediately after revocation. |
| `E2E-P2-07` | `P1` | Workspace CRUD & active switcher | Create workspace `e2e-workspace` in `Settings → General` / sidebar switcher, switch into it, rename it, verify isolated empty resources, switch back, and delete it (Sudo required). | Workspace switcher updates active context cleanly; tenant resources stay isolated per `workspace_id`; Sudo-protected delete removes workspace cleanly. |
| `E2E-P2-08` | `P0` | Clean Logout | Click **Sign out** from user menu. | Session invalidated; navigating back to `/dashboard` redirects to `/login`. |

- **Cleanup:** Delete `e2e-workspace` and `e2e-pat`; leave admin 2FA in its original state.
- **Future Release Extension Points:** Passkeys/WebAuthn or CLI device-flow login (`dockhub login` in M7-04).

---

### Phase 3: Users, Dynamic RBAC & SSO / OIDC Providers

- **Objective:** Verify user lifecycle, custom workspace roles with granular permissions, enforcement of least-privilege access, and dynamic SSO/OIDC provider configuration.
- **Preconditions:** Logged in as Super Admin.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P3-01` | `P0` | Create, edit & delete User | On `/settings?tab=users`, create `e2e-viewer@example.test` (verify Password + Confirm mismatch error first, min 8 chars), assign role, edit role, and later delete (Sudo required). | Validation catches mismatch/short password; password visibility toggles work; user appears in list and can sign in; Sudo-protected delete removes user. |
| `E2E-P3-02` | `P0` | Dynamic Role CRUD & Permission Matrix | On `/settings?tab=roles`, verify built-in System Roles cannot be deleted, create custom role `e2e-readonly` with read-only permissions (Sudo required), edit permissions, then delete. | System roles remain protected; custom role persists `jsonb` permissions; Sudo gate enforced on create/update/delete. |
| `E2E-P3-03` | `P0` | RBAC Enforcement (Negative Test) | Log in as `e2e-viewer@example.test` (`e2e-readonly`). Attempt restricted actions (e.g., Host Terminal, Traefik Config write, Backup Restore, User creation). | UI hides/disables or blocks unauthorized actions and API enforces `403 Forbidden` server-side. |
| `E2E-P3-04` | `P1` | SSO / OIDC Provider CRUD & Callback URL | On `/settings?tab=sso`, add an OIDC provider (`e2e-oidc`), verify copyable Callback URL matches `panel_url`, verify SSRF rejection on loopback/metadata discovery URL, edit without losing secret, and delete (Sudo required). | Callback URL copies accurately; SSRF guard blocks `127.0.0.1`/`169.254.169.254`; enabled provider renders button on `/login`; secret never returned in plaintext. |
| `E2E-P3-05` | `P2` | Connected SSO Account Link/Unlink (when real IdP available) | On `/profile`, click **Link** for a configured provider, complete OIDC redirect + `oauth_code` exchange, then unlink. | Identity links cleanly and can be unlinked without locking out password login. |

- **Cleanup:** Delete `e2e-viewer@example.test`, `e2e-readonly`, and `e2e-oidc`.
- **Future Release Extension Points:** Multi-workspace user invitations via email, SCIM/group-to-role sync.

---

### Phase 4: Node Management, Enrollment, Metrics & Host Terminal

- **Objective:** Verify mTLS worker node enrollment, live telemetry, node configuration, zero-SSH agent upgrade, interactive PTY host terminal, and node revocation.
- **Preconditions:** Control Plane Hub reachable over mesh/private IP; at least 1 online worker node.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P4-01` | `P0` | Enrollment Token generation & revocation | On `/nodes`, click **Add New Server**, configure roles (`runtime`, `builder`), toggle reusable switch, set `Max Concurrent Builds`, generate token, copy `install-agent.sh` command, then revoke token. | One-liner uses configured `panel_url` and mesh hub address; revoked token immediately fails enrollment (`401`/`410`). |
| `E2E-P4-02` | `P0` | Live Node Inventory & Health | Inspect `/nodes` table and open a Worker Node detail page. | Online badge, architecture, CPU/RAM/Disk specs, installed `agent_version`, and `Max Concurrent Builds` render accurately from live agent heartbeats. |
| `E2E-P4-03` | `P1` | Edit Node Display Name, Labels & Settings | Rename node display name, open **Manage Node Labels** dialog (add/remove `e2e=true`), and update `Max Concurrent Builds` in Node Settings. | Changes persist across reload; underlying `specs.hostname` remains intact; `backup_policies.node_name` stays in sync if renamed. |
| `E2E-P4-04` | `P1` | Live Metrics Charts & Timezone Sync | View Node metrics (`1h`, `6h`, `24h`, `7d`) and verify axis timestamps against `Settings → General` timezone. | Charts render real host CPU/RAM/Disk/Network samples with timestamps formatted in Control Plane timezone. |
| `E2E-P4-05` | `P0` | Interactive Host Terminal (`xterm.js`) | Open Node → **Host Terminal**, click **Connect Terminal**, run `uname -a && hostname`, resize window, then click **Disconnect**. | Issues single-use 30s Redis WS ticket; PTY connects cleanly over mTLS Hub bridge; command output streams interactively; disconnect closes cleanly. |
| `E2E-P4-06` | `P1` | Remote Agent Upgrade (`upgrade_agent`) | On an outdated worker (or same version test), trigger **Upgrade Agent** from `/nodes`. | Agent downloads binary + verifies SHA-256 checksum, swaps atomically, restarts systemd service, and reconnects reporting updated `agent_version`. |
| `E2E-P4-07` | `P1` | Node Removal & Cert Revocation (Isolated Test Node) | Enroll a disposable test node (`e2e-node`), verify online, then delete it (Sudo required). | Node disappears from `/nodes`; Hub immediately revokes agent token/cert so old agent cannot reconnect. |

- **Cleanup:** Remove `e2e=true` label and restore original display name/build concurrency on staging worker; ensure disposable `e2e-node` is deleted.
- **Future Release Extension Points:** Agent `--disable-host-terminal` enforcement (M7-03), multi-region mesh diagnostics.

---

### Phase 5: Docker Inventory & Container Registries

- **Objective:** Verify real-time container lifecycle, volumes & sandboxed Volume Content Browser, networks, images, and Private Zot / External Container Registries.
- **Preconditions:** At least 1 online Worker Node with Docker running.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P5-01` | `P0` | Image Pull, Inspect & Delete | On `/images`, pull `alpine:3.20` on worker node, inspect details, verify search/sort/pagination, then delete `alpine:3.20` (after container tests). | Image pulls via agent without shell injection, appears in inventory with size/digest, and deletes cleanly. |
| `E2E-P5-02` | `P0` | Volume Create, Real Size & Volume Browser (`os.Root`) | On `/volumes`, create `e2e-vol`, verify real size formatting (`B`/`KB`/`MB`/`GB`) & copyable volume name, open **Volume Browser**, create/edit/read/delete a file (`hello.txt`), and attempt path traversal (`../../etc/passwd`). | File CRUD works inside volume mountpoint; path traversal is strictly blocked (`400`/`403`) by API and Go `os.Root`; `Used By` column reflects attached containers. |
| `E2E-P5-03` | `P1` | Network Create, Attach/Detach & Delete | On `/networks`, create bridge network `e2e-net`, attach a test container, verify attachment, detach container, and delete `e2e-net`. | Network CRUD and container attach/detach execute live on worker Docker daemon and sync back to UI. |
| `E2E-P5-04` | `P0` | Container Lifecycle, Live Logs, PTY Shell & In-Place Resize | On `/containers`, inspect a disposable `e2e-*` container: open **Live Logs**, open **Console** (`sh`), run **Pause** → **Unpause** → **Restart** → **Stop** → **Start**, perform **Resize** (CPU/RAM update), and **Remove**. | Every action updates real container state; `docker update` applies resource limits in-place; logs & PTY stream live via single-use WS tickets. |
| `E2E-P5-05` | `P1` | Adopt Unmanaged Container | Create an unmanaged container on worker (or select existing unmanaged one) and test **Adopt** into a Project/Environment. | Container transitions cleanly into managed application tracking without restarting unnecessarily. |
| `E2E-P5-06` | `P1` | External & Private Zot Registry CRUD | On `/registries`, add an external registry (verify SSRF guard & password visibility toggle), edit, and delete. If testing Private Zot on a worker/builder node: deploy Zot, verify live streaming deploy logs, status `Online`, and delete with copyable confirmation. | Credentials remain encrypted; Zot never deploys on Control Plane in multi-node clusters (Invariant #4). |

- **Cleanup:** Remove `e2e-*` containers, `e2e-vol`, `e2e-net`, `alpine:3.20`, and test registry records.
- **Future Release Extension Points:** Docker build cache inspection/pruning, Zot garbage collection & image tag browsing.

---

### Phase 6: Projects, Visual Canvas, Environments & Applications

- **Objective:** Verify 3-level Project hierarchy, multi-environment management, Visual Infrastructure Canvas, New Application creation across all source types, and Application detail configuration tabs.
- **Preconditions:** At least 1 online Worker Node and 1 Resource Plan.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P6-01` | `P0` | Project & Multi-Environment CRUD | On `/projects`, create `e2e-project` (description + `production` env). Use header breadcrumb Environment dropdown to add `staging`, rename `staging` → `qa`, verify duplicate name validation, and delete `qa`. | Nested URLs (`/projects/e2e-project/production/...`) update cleanly; environment rename is label-only and enforces uniqueness. |
| `E2E-P6-02` | `P0` | New Application — Prebuilt Image | Click **New Application** → **Prebuilt Image** (`nginx:alpine`, port `80`). Save. | Creates application in `pending` state without auto-deploying and redirects to Application → **Deployments** ("Ready for first deployment"). |
| `E2E-P6-03` | `P0` | New Application — Inline Docker Compose + Risk Detector | Click **New Application** → **Docker Compose**. Paste YAML containing `privileged: true` or `/var/run/docker.sock` to verify live risk `Alert`, then replace with safe multi-service YAML and save. | `detectComposeRisks` warning appears in real time for risky directives without crashing editor; safe Compose saves cleanly. |
| `E2E-P6-04` | `P1` | Visual Infrastructure Canvas (`ProjectCanvas`) | Open Project → **Overview**. Verify `Dockhub Edge`, per-server compute zone, application cards, live status dots, and conditional domain rows. | Canvas renders smoothly without overlap or console errors; clicking an application card navigates to its detail view. |
| `E2E-P6-05` | `P0` | Application Environment Variables & `Detect from Source` | Open Application → **Environment**. Click **Detect from Source**, switch between **Form view** and **Text view**, add `E2E_SECRET=supersecretvalue123`, test **Save** and **Save & Deploy Now**. | Secrets are masked by default; `Text` ↔ `Form` stays synchronized; **Save & Deploy Now** triggers rollout and redirects to Deployments. |
| `E2E-P6-06` | `P1` | Application Advanced (`namespaceContainerNames`) & Scaling | Open Application → **Advanced** (toggle **Namespace static container names** on Compose app and verify OFF-state warning), then **Settings** (update `processes` + `Resource Plan` and click **Save Scaling**). | Both Advanced config and Scaling (`processes` + `resourcePlanId`) persist accurately across page reload. |
| `E2E-P6-07` | `P0` | Sudo-Protected Application & Project Delete | Delete test application and later `e2e-project` via Settings tab. | Requires confirmation dialog + Sudo Mode; cleans up associated containers and DB records. |

- **Cleanup:** Delete `e2e-project` after Phases 7–9 finish using it (or create dedicated project per phase).
- **Future Release Extension Points:** One-click App Templates catalog (`M7-01`), Multi-Node HA placement editor (`M7-02`), Multi-Tenant Compose strict policy enforcement (`M7-03`).

---

### Phase 7: Git Connections, Builds, Deployments & Rollback

- **Objective:** Verify Git integrations, framework/Dockerfile/Compose builds, Blue-Green zero-downtime rollout, release retention, secret redaction in build logs, webhooks, and One-Click Rollback.
- **Preconditions:** Worker node with `builder` + `runtime` roles; test Git repository (and optionally GitHub App / SSH key).

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P7-01` | `P1` | Git Connections CRUD (GitHub App / SSH Deploy Key) | On `/settings?tab=git`, create an Ed25519 SSH Deploy Key connection (verify public key generation & copy) and/or test GitHub App Manifest flow & **Sync Repositories**. | Real Ed25519 OpenSSH keypair generated; private key never exposed; synced repos populate **Import a repository**. |
| `E2E-P7-02` | `P0` | Public Git Repository Import & SSRF Guard | In **New Application → Import a repository**, enter a loopback/private metadata URL first (must fail SSRF guard), then import a valid public Git repo (`dockerfile`, `compose`, or `laravel_preset`), test `Monorepo` root directory toggle, and save. | SSRF guard blocks unsafe Git URLs; valid repo saves with correct `build_config`. |
| `E2E-P7-03` | `P0` | First Deployment, Scrollable Live Logs & Secret Redaction | Trigger **Deploy** on an application with `E2E_SECRET=supersecretvalue123`. Watch logs on Application → **Deployments** and global `/deployments`. | Deployment transitions `queued` → `building`/`deploying` → `running` with `Active` badge; logs scroll cleanly; any echoed secret value appears as `***REDACTED***`. |
| `E2E-P7-04` | `P0` | Zero-Downtime Blue-Green Rollout & `superseded` Transition | Trigger a second deployment on a live Image/Git/stateless Compose app while sending periodic `curl` checks to its routed domain. | Candidate container passes readiness probe before Traefik switches; zero dropped requests; previous release transitions from `running` → `superseded` (`is_active=false`) and only the new release shows `Active`. |
| `E2E-P7-05` | `P0` | Failed Deployment Safety | Trigger a broken deployment (invalid image tag or failing Dockerfile) on an already-running app. | Failed deployment records `[error]` logs; application status recovers to `running` (not stuck `deploying`) and previous active container stays online. |
| `E2E-P7-06` | `P0` | Pin Release & One-Click Rollback | Pin release #1, verify `PinOff` toggle, then trigger **Rollback** to release #1 (confirm dialog). | Creates queued rollback deployment reusing retained `image_tag` without rebuild; flips `Active` release cleanly back to release #1 after worker confirmation. |
| `E2E-P7-07` | `P0` | Authenticated Deploy Webhook (`dh_hk_*`) | Copy Deploy Hook URL, test `POST /api/v1/webhooks/git/{id}` with missing/wrong token (`401`), then with valid token (`202`/`200`), then click **Regenerate** and re-test old token (`401`). | Unauthenticated and rotated tokens fail closed (`401`); valid token queues deployment. |

- **Cleanup:** Remove test Git connections and test deployed applications.
- **Future Release Extension Points:** Dedicated separate Builder vs. Runtime multi-node Zot push/pull rollout, monorepo `watch_paths` GitHub push webhook test, `dockhub deploy` CLI trigger (`M7-04`).

---

### Phase 8: Ingress, Domains, Multi-Port Routing & Traefik v3

- **Objective:** Verify 1-Hop Traefik v3 dynamic HTTP provider, wildcard & custom domains, multi-port/multi-service Compose routing, custom middlewares, Traefik Admin Config, and Cross-Node Resource Links.
- **Preconditions:** Traefik v3 running with wildcard DNS or test hostname; at least 1 running app (including a multi-port Compose app like MinIO `9000`+`9001` for multi-port checks).

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P8-01` | `P0` | Application Domain Attach & Live HTTPS Routing | On Application → **Domains** (and global `/domains`), attach a domain under the configured wildcard base domain, select port, save, and open the clickable external link. | Traefik HTTP provider picks up route within polling interval; HTTPS serves the app in 1 hop with valid TLS certificate. |
| `E2E-P8-02` | `P0` | Multi-Port & Multi-Service Compose Routing | On a multi-port Compose app (e.g., ports `9000` & `9001`), attach 2 domains using auto-detected port quick-pick chips / target service selector. | Each domain routes to its exact container service and bound port without colliding. |
| `E2E-P8-03` | `P1` | Wildcard Cluster Domains CRUD & Verify | On `/domains` → **Wildcard Cluster Domains**, add/edit/verify/delete a test cluster domain entry. | DNS/SSL status banner updates cleanly; non-destructive delete cleans up record. |
| `E2E-P8-04` | `P1` | Traefik Middlewares & `@file` Auto-Discovery | On `/domains` → **Middlewares**, create a Rate Limit or Headers middleware, attach it to a test domain, and verify middlewares declared in `custom.yml` appear with `@file` discovery. | Attached middleware is emitted in auto-generated Traefik dynamic YAML and enforced on live HTTP requests. |
| `E2E-P8-05` | `P0` | Traefik Config Editor, Secret Guard & Sudo Gate | On `/domains` → **Traefik Config**, inspect read-only Auto-Generated YAML, test adding a comment in `custom.yml` (hot-reload), verify `.env.traefik` blocks OS keys (`PATH`, `LD_PRELOAD`), verify high-risk acknowledgement + Sudo Mode required for writes, and check **Restart Traefik** honesty notice. | Writes require checkbox + Sudo Mode; `custom.yml` reloads cleanly; OS env keys rejected; Traefik never breaks routing. |
| `E2E-P8-06` | `P0` | Internal Dynamic Provider Auth (`M6B-01`) | Request `GET /api/v1/internal/traefik/config` without `X-Dockhub-Hub-Secret` and with wrong secret. | Returns `401 Unauthorized` (fail-closed); only valid secret returns dynamic Traefik YAML/JSON. |
| `E2E-P8-07` | `P2` | Cross-Node Resource Links | Link a database service to an app service via Resource Links. | Injects `DB_HOST`, `DB_PORT`, `DATABASE_URL` into Application → **Environment** → **Injected variables** (read-only). |

- **Cleanup:** Remove test domains, test middlewares, and revert `custom.yml` comment.
- **Future Release Extension Points:** Multi-Node HA `loadBalancer.servers` verification (`M7-02`), Direct Edge 1-Hop public-IP worker routing.

---

### Phase 9: S3 Destinations, Hybrid Backups & Restore

- **Objective:** Verify S3 Destinations (presets, prefix, passphrase, probing), Backup Policies (DB + Restic Volume), Informative Cron & Retention UX, Dual-Mode Restic execution, Atomic DB streaming (Invariant #8), live status polling, Download, Pre-Restore Safety Snapshot, Restore, and Remote Delete / GFS Pruning.
- **Preconditions:** Worker agent upgraded (`>= 1.0.0-rc.4-local`); S3 test bucket credentials (e.g., Cloudflare R2 / MinIO / RustFS); 1 test Docker volume (`e2e-backup-vol`) and 1 test DB container (PostgreSQL or MySQL).

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P9-01` | `P0` | S3 Destination CRUD, Presets, Prefix & Live Probe | On `/backups` → **S3 Destinations**, pick a preset (e.g., Cloudflare R2), set bucket + `prefix` (e.g., `e2e/test/`), click **Test Connection** (draft probe before saving), leave passphrase empty initially, save, check passphrase badge, then edit to click **Generate** passphrase and toggle **Set as Default**. | Draft & saved probes validate real S3 access (SSRF-guarded); passphrase badge accurately shows missing vs. set; `is_default` stays exclusive to 1 destination; endpoint truncates cleanly. |
| `E2E-P9-02` | `P0` | Missing Passphrase Guard (`restic_volume`) | Create a `restic_volume` policy targeting an S3 destination **without** an encryption passphrase and click **Run Now**. | UI displays missing-passphrase warning `Alert`; running fails cleanly at `pre_flight` with an actionable error message and zero corrupt objects uploaded. |
| `E2E-P9-03` | `P0` | Informative Cron & Retention Policy UX Parity | Open both `/backups` → **New Backup Policy** and `Project → App → Backups` → **New Application Backup Policy**. Test Cron preset chips, custom expression (`0 2 * * *`), invalid expression (`99 25 * * *`), and Retention presets (`Compact`/`Standard`/`Extended`). | Both forms render identical `CronScheduleInput` (human description + Control Plane timezone **Next Run** + per-field validation blocking submit) and boxed `RetentionPolicyFields`; policy tables display human sub-labels under cron strings. |
| `E2E-P9-04` | `P0` | Strict Volume Picker & Dual-Mode Restic Backup | Create a `restic_volume` policy choosing `e2e-backup-vol` from real Docker Volume dropdown (no dummy targets) + S3 destination with passphrase + `prefix`. Seed a test file in `e2e-backup-vol`, click **Run Now**. | Toast shows honest **"Backup Queued"**; UI auto-polls every 3s until `healthy`; agent runs host `restic` OR auto-falls back to ephemeral `restic/restic:0.17.3` container, auto-runs `restic init`, uploads under `<prefix>/dockhub/restic/<policy_id>`, records real `snapshot_id` & non-zero formatted size (`B`/`KB`/`MB`), and exposes zero secrets in logs. |
| `E2E-P9-05` | `P0` | Database Backup (`pg_dump` / `mysqldump` / `mongodump` / `redis_rdb`) | Create a DB policy choosing a real DB container from Container dropdown, click **Detect Databases**, select specific DB(s) or **All databases**, and click **Run Now**. | Agent auto-detects container DB credentials in-memory, streams compressed dump (`.dump`/`.sql.gz`/`.archive.gz`/`.rdb`) atomically to `<prefix>/dockhub/...`, verifies `dumpCmd.Wait()` before `CompleteMultipartUpload`, and marks snapshot `healthy`. |
| `E2E-P9-06` | `P0` | Multi-S3 Destination Isolation & Edit Policy | Attach **2** S3 destinations to a policy, edit `node_name`/`target_ref`/`engine`/`destinations`/`selected_databases`, save, and run. | Edit persists all fields; triggering dispatches **independent** `BackupRun` jobs per destination; failure of destination #2 never marks destination #1 failed or prunes destination #1's snapshots. |
| `E2E-P9-07` | `P0` | Snapshots Modal: Download Guard, Failed Logs & Counts | Open **Snapshots** modal on both Restic and DB policies. Verify snapshot count excludes `failed` runs, failed snapshot logs auto-expand, **Download** is disabled (`422` at API) on Restic snapshots, and **Download** returns a working presigned URL on DB snapshots. | All guards behave accurately; downloaded DB dump file is valid and non-empty. |
| `E2E-P9-08` | `P0` | Pre-Restore Safety Snapshot & Real Restore (Volume & DB) | Modify/corrupt test data in `e2e-backup-vol` (or test DB). Open **Snapshots** → click **Restore** on the healthy snapshot (verify single confirmation dialog + `Skip pre-restore safety snapshot` checkbox unchecked + Sudo Mode). | Creates a `pre_restore` safety snapshot first, then restores exact `<snapshot_id>` / DB object; original test data is verified back in place. |
| `E2E-P9-09` | `P0` | Snapshot Remote Delete & Safe Post-Success GFS Pruning (Invariant #8) | Delete a test snapshot from **Snapshots** modal and verify remote object/Restic snapshot is removed. Trigger a forced-fail run (e.g., stopped container) on a policy with `Keep Daily = 1` and verify prior healthy snapshot is **NOT** pruned. | Manual delete removes both DB record and remote S3/Restic artifact; failed runs strictly skip GFS pruning. |

- **Cleanup:** Delete `e2e-*` backup policies, snapshots, S3 destination, `e2e-backup-vol`, and test DB container.
- **Future Release Extension Points:** Scheduled backup verification drills (automated restore dry-run), S3 Object Lock / immutability support.

---

### Phase 10: Scheduler, Monitoring, Audit Logs & Notifications

- **Objective:** Verify global & per-app Cron Tasks with Control Plane timezone evaluation, real `docker exec` execution, Monitoring metrics, Append-Only Audit Logs, and live SMTP/Chat/Webhook notifications.
- **Preconditions:** At least 1 running container; optional test SMTP/Telegram/Discord/Slack/Webhook target.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P10-01` | `P0` | Application & Global Cron Task CRUD + Informative Cron UX | Create a cron task in `Project → App → Schedules` and in `/scheduler` using `CronScheduleInput`. Test search, mode/status filters, Enable/Disable toggle, Edit, and Delete. | Both forms show presets, 5-field legend, live human summary, and Control Plane timezone **Next Run**; tables show human sub-labels; scheduler evaluates cron in Control Plane timezone. |
| `E2E-P10-02` | `P0` | Real Scheduled Task Execution & Secret Redaction | Run a `docker_exec` scheduled task printing stdout + a secret env var, and a second task returning `exit 1`. | Exit `0` records `healthy` with real duration & `***REDACTED***` output; exit `1` records `failed` with `exit_code = 1`; offline node fails cleanly (`125`), never falsely healthy. |
| `E2E-P10-03` | `P1` | Global SMTP & Draft Test Delivery | On `/settings?tab=smtp`, configure System SMTP (preset or custom), set Test Recipient Email, click **Send Test Email** before saving, then save and verify secret is preserved on subsequent edit. | Real SMTP message delivered to recipient; secret stays masked and is not wiped when editing non-secret fields. |
| `E2E-P10-04` | `P1` | Live Notification Channels (Telegram / Discord / Slack / HMAC Webhook) | Create a notification channel (e.g., HMAC Webhook pointing to a test receiver), click **Test**, verify `last_test_status` badge updates, then edit and delete. | Real HTTP request delivered with valid `X-Dockhub-Signature` HMAC-SHA256; badge persists `healthy`/`failed` status accurately. |
| `E2E-P10-05` | `P1` | Monitoring Metrics, Alert Rules & Append-Only Audit Logs | Open `/monitoring`, inspect cluster metrics (timezone-synced), Alert Rules, and **Audit Logs** (search, filter by category, sort). | Recent E2E actions (login, Sudo, node, backup, restore, settings) appear chronologically with human-readable details and zero leaked secrets. |

- **Cleanup:** Delete test scheduled tasks and test notification channels.
- **Future Release Extension Points:** Real-time Alert Rule threshold triggering & incident resolution notifications.

---

### Phase 11: Control Plane Settings, Security Hardening & System Operations

- **Objective:** Verify Control Plane general configuration, Dashboard Access Policy enforcement (`ip_allowlist` / `mesh_only`), Recovery Key controls, Resource Plans, and System About / Self-Update diagnostics.
- **Preconditions:** Logged in as Super Admin.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P11-01` | `P0` | General Settings & Timezone Propagation | On `/settings?tab=general`, verify Control Plane URL, Mesh Hub IP (private/mesh-only guard), and update Timezone (Sudo required). Check `/monitoring` charts and `CronScheduleInput` Next Run. | Public IP rejected for Mesh Hub IP; timezone change persists and immediately propagates to `/api/v1/system/version`, metric charts, and cron Next Run displays. |
| `E2E-P11-02` | `P0` | Security Settings: Dashboard Access Policy (`M6B-02`) | On `/settings?tab=security`, verify **Recovery Key** Reveal/Copy and opt-in S3 backup toggle (warning `Alert`). On a safe test environment (ensure current IP is allowlisted first!), test switching Dashboard Access Policy (`public` → `ip_allowlist` → `public`) with Sudo Mode. | Allowlisted IP retains access; non-allowlisted IP receives `403`; `/api/v1/health`, `/api/v1/internal/*`, and `/api/v1/webhooks/*` remain exempt so agents/Traefik never disconnect. |
| `E2E-P11-03` | `P1` | Resource Plans CRUD & Protected `Unlimited` Plan | On `/settings?tab=plans`, verify built-in `Unlimited` plan cannot be deleted; create custom plan `e2e-micro` (CPU/RAM/Storage), edit limits, assign to test app, then delete after unassigning. | `Unlimited` remains immutable/protected; custom plan enforces limits cleanly. |
| `E2E-P11-04` | `P1` | About Tab & Control Plane Self-Update Diagnostics | Open `/settings?tab=about`. Inspect installed version, runtime stack diagnostics, latest release check, and exact host update command (`sudo dockhub server update --version=...`). | No hardcoded mock versions or fake progress animations; reflects live `/api/v1/system/version`. |

- **Cleanup:** Restore original Control Plane timezone and `Dashboard Access Policy`; delete `e2e-micro` resource plan.
- **Future Release Extension Points:** One-click systemd host updater trigger verification, multi-node Control Plane backup & restore drill.

---

### Phase 12: Cross-Cutting Security, Responsive UI & Release Gate

- **Objective:** Final release-blocking verification across architectural invariants, browser hygiene, security boundaries, and responsive viewports.
- **Preconditions:** All relevant functional phases (1–11) completed.

| ID | Priority | Test Case | Steps | Expected Result |
|---|---|---|---|---|
| `E2E-P12-01` | `P0` | Zero Console & Network `5xx` Sweep | Review browser DevTools Console & Network logs across all visited pages in Phases 1–11. | Zero uncaught JS exceptions, zero React hydration/render warnings, zero unexpected `5xx` responses. |
| `E2E-P12-02` | `P0` | WebSocket CSWSH Origin Guard | Attempt WebSocket upgrade to `/ws/stream?ticket=...` with an untrusted `Origin: https://evil.example`. | Hub rejects connection with `403 Forbidden` before consuming or bridging PTY. |
| `E2E-P12-03` | `P0` | Secret Redaction & Disk Hygiene Audit | Inspect build logs, backup logs, scheduled task logs, audit logs, and worker disk (`/tmp`, `/var/lib/dockhub`). | Zero plaintext S3 keys, Restic passphrases, Git tokens, SSH keys, or app env secrets persisted on worker disk or leaked in logs. |
| `E2E-P12-04` | `P1` | Responsive Viewport & UI Copy Hygiene Check | Spot-check key pages (`/dashboard`, `/projects`, `/nodes`, `/backups`, `/domains`, `/settings`) at mobile (`390×844`), tablet (`768×1024`), and desktop (`1440×900`+) in both Light & Dark modes. | No horizontal page overflow, tables adapt cleanly, dialogs scroll properly, contrast stays readable, and zero internal DB/protocol jargon appears outside `Settings → About`. |
| `E2E-P12-05` | `P0` | Automated Local/CI Release Gate Parity | Run `make verify-prod` (`scripts/verify-prod-readiness.sh`) and (on dev stack) `make test-e2e` (`scripts/e2e-runtime-test.sh`). | All 5 automated gates (Contracts, Deploy, API Pint/Larastan/Pest, Go Vet/Lint/Race/Cross-Build, Web Biome/TSC/Vitest/Build) pass 100%. |

---

## 5. Release Execution Log

Record every release candidate or regression pass below so results stay auditable across releases.

| Date (UTC) | Release / Commit | Target Environment | Phases Executed | Result | Findings / Follow-Up |
|---|---|---|---|---|---|
| `2026-12-15` | `v1.0.0-rc.1-local` | Private Staging Cluster | Phases 1–12 (Audit Mode) | `Partial Pass (5 Findings)` | **Skipped per staging guardrails:** `E2E-P4-07`, `E2E-P5-06` (Private Zot), `E2E-P11-02` (policy switch). **Skipped (no disposable external fixtures):** `E2E-P3-05`, `E2E-P5-05`, `E2E-P7-01`/`02`/`05`, `E2E-P8-03`/`07`, `E2E-P9-01`/`04`/`05`/`06`/`08`, `E2E-P10-02`/`03`/`04`, `E2E-P11-01`, `E2E-P12-03`/`05`. **5 bugs/findings recorded below.** |
| `2026-12-15` | `v1.0.0-rc.1-local` | Private Staging Cluster | Targeted Re-Test (5 Audit Findings: `E2E-P6-07`, `E2E-P3-02`, `E2E-P3-04`, `E2E-P2-06`, Docker Inventory Hygiene) | `PASS (5/5 Verified)` | Rebuilt & deployed staging (`api`, `web`, `horizon`, `scheduler`) + ran migration `2026_12_15_000001_purge_orphaned_docker_inventory_rows`. All 5 scenarios passed live with zero regressions; cleaned up all `e2e-*` resources & temporary admin account; squash-merged into local `main`. |

### Staging Audit Findings (`2026-12-15`)

1. **[P0 Bug — `E2E-P6-07`] Project Deletion Leaves Orphaned Child Resources (`VERIFIED PASS on Staging`):** Deleting `e2e-project` in Project Settings soft-deleted the `projects` row (`deleted_at`), but left child `applications` (`e2e-nginx`, `e2e-compose`), `domains` (`e2e-nginx.example.com`), and the running worker container (`e2e-projec-e2e-nginx-87eb-7355f4` on `worker-01`) active in PostgreSQL and Docker. *Fixed via `TeardownApplicationAction` + `DeleteProjectAction` (best-effort worker container teardown via `HubClient`, full child DB purge, permanent `forceDelete` allowing slug reuse) and covered by Pest regression test. Re-tested live on `e2e-teardown`: worker container removed (`containers_removed=1`, `0` remaining after `sync_inventory`), Traefik route flipped `200 → 404`, DB child rows `0`, immediate slug reuse succeeded.*
2. **[P1 Bug — `E2E-P3-02`] Custom Role Creation Silent Failure (`RolesTab.tsx`) (`VERIFIED PASS on Staging`):** Clicking **Create Role** in the `New Custom Role` modal neither created `e2e-readonly` nor displayed an error toast/inline message. *Root cause: stale default permissions `['apps.view', 'nodes.view']` rejected by backend `Permission` enum (`422`) + missing `onError` handlers. Fixed default permissions to `['projects.read', 'nodes.read']`, aligned `mockClient.ts`, added inline `Alert` + `onError` toast handlers, and added Vitest stale-permission guard. Re-tested live: inline validation shown for empty name, `e2e-readonly` created with Sudo Mode, edited, and deleted cleanly.*
3. **[P1 UX Bug — `E2E-P3-04`] Missing Error Feedback on SSRF Rejection (`SsoProvidersTab.tsx`) (`VERIFIED PASS on Staging`):** Submitting `http://169.254.169.254/.well-known/openid-configuration` was rejected server-side (`422`), but the UI did not surface the validation error in the modal or toast. *Fixed by adding inline destructive `Alert`, client-side required checks, and `onError` handlers across create/update/toggle/delete mutations. Re-tested live: modal displayed `Target IP "169.254.169.254" is blocked by SSRF policy.`, valid OIDC provider saved & deleted cleanly.*
4. **[P1 UX Finding — `E2E-P2-06`] PAT One-Time Plaintext Display (`VERIFIED PASS on Staging`):** Creating `e2e-pat` succeeded (`dh_3fed5116`), but the one-time plaintext token was not visibly rendered in a post-create reveal modal/banner. *Fixed by separating `prefix` vs `plainTextToken` in `ApiTokenItem`/`httpClient.ts` and keeping the `Create Personal Access Token` modal open in a one-time copyable reveal state with warning `Alert`. Re-tested live: modal showed full 85-char Sanctum PAT with `Shown Once Only` alert & Copy button, Bearer auth returned `200` while active and `401` after revoke.*
5. **[P2 Data Hygiene — `/images` & `/volumes`] Stale `unknown` Node Rows (`VERIFIED PASS on Staging`):** Inventory tables displayed `unknown` node entries from soft-deleted nodes (`32` images, `5` volumes, `16` networks, `21` containers). *Fixed by purging node inventory inside `NodeController::destroy()`, scoping `DockerInventoryController` queries with `whereHas('node')`, adding one-way cleanup migration `2026_12_15_000001_purge_orphaned_docker_inventory_rows.php`, and adding Pest regression coverage. Re-tested live: `0` `unknown` rows across `/api/v1/images` (`54`), `/api/v1/volumes` (`21`), `/api/v1/networks` (`24`), and `/api/v1/containers` (`35`).*
