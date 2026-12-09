---
name: dockhub-api-feature
description: >-
  Runbook for adding or modifying Laravel 13 REST API endpoints and domain logic in apps/api.
  Use when creating migrations, models, actions, policies, controllers, or OpenAPI endpoints.
---

# Dockhub API Feature Runbook (`apps/api`)

Follow these steps in order whenever adding or changing a backend feature in `apps/api`:

1. **Check Contracts & Specs First:**
   - Read `docs/database-schema.md` and `docs/architecture.md` for the relevant domain.
   - Verify no architectural invariants from `AGENTS.md` are violated (headless API only, `workspace_id` on tenant tables, zero PHP class names in DB columns).

2. **Database Migration & Model:**
   - Use **UUIDv7** primary keys (`uuid`), `created_at` & `updated_at` (`timestamptz`), and explicit foreign keys.
   - Store secrets strictly in `*_encrypted` columns using AES-256-GCM encrypted casts; never serialize raw secrets in API Resources.
   - Never use polymorphic `App\Models\...` class strings—use canonical string discriminators (`application`, `stack`, `node`, etc.).

3. **Domain Action & Authorization:**
   - Place domain models, actions, DTOs, and policies inside `app/Domains/<Domain>/`.
   - Implement business logic in focused Action classes (`<Verb><Entity>Action`) rather than fat controllers.
   - Enforce access control via Native Laravel Policies checking `$user->hasWorkspacePermission($workspaceId, Permission::...)`.
   - Invalidate Redis permission caches (`perm:{user_id}:{workspace_id}`) inside Actions whenever `workspace_roles` or `workspace_members` change.

4. **HTTP Layer & OpenAPI 3.1 Sync:**
   - Create thin versioned controllers under `app/Http/Api/V1/` with typed `FormRequest` validation and `JsonResource` responses.
   - Ensure `declare(strict_types=1);` and explicit return types so `dedoc/scramble` generates accurate OpenAPI 3.1 docs.
   - Export updated contract to `contracts/openapi.yaml` if endpoint shapes changed.

5. **Audit Logging:**
   - Record an append-only `audit_logs` entry for every sensitive or mutating operation (auth, RBAC, deploy, rollback, env changes, DNS/Traefik, terminal tickets, backups, node/volume removal) without logging secret values.

6. **Verify:**
   - Write/update Pest feature tests covering happy path, validation errors, and unauthorized workspace isolation.
   - Run Laravel Pint, Larastan (level 6+), and Pest (`make lint-api && make test-api`).
