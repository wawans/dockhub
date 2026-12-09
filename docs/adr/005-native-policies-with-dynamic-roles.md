# ADR-005: Native Laravel Policies + Language-Agnostic Dynamic Custom Roles

- **Status:** Accepted
- **Date:** 2026-12-09

## Context
Dockhub starts as a personal/internal self-hosted control plane (MVP) but must cleanly support multi-tenant client access and a UI Custom Role Builder later, without tying the PostgreSQL schema to PHP class namespaces or global mutable team state.

## Decision
1. Define all application capabilities in a canonical code `Permission` enum and expose them via `GET /api/v1/permissions`.
2. Store roles and memberships in two clean, language-agnostic PostgreSQL tables: `workspace_roles` (`permissions jsonb`, `is_system`, `workspace_id` nullable for global system presets) and `workspace_members` (`workspace_id`, `user_id`, `role_id`).
3. Enforce authorization strictly through **Native Laravel Policies** evaluating `$user->hasWorkspacePermission($workspaceId, Permission::...)` backed by Redis cache (`perm:{user_id}:{workspace_id}`) with explicit invalidation.
4. Do not use `spatie/laravel-permission` polymorphic tables or global `setPermissionsTeamId` state.

## Consequences
- **Positive:** Zero global state bugs in Horizon queues, trivial 1-query port to Go in the future, 4 system roles work immediately in MVP, and adding a UI Custom Role Builder requires zero database schema migrations.
- **Trade-off:** Permission cache invalidation must be triggered consistently whenever `workspace_roles` or `workspace_members` change (centralized inside domain Action classes).
