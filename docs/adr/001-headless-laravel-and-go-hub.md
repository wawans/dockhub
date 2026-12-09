# ADR-001: Headless Laravel 13 API + Standalone React SPA + Go Agent Hub

- **Status:** Accepted
- **Date:** 2026-12-09

## Context
We want fast SaaS/PaaS product velocity for auth, queues, scheduling, and domain logic, while keeping low-overhead persistent connections to many worker nodes and preserving the option to migrate the Control Plane API from PHP/Laravel to Go in the future.

## Decision
1. Build `apps/api` as a **pure Headless REST API** using **Laravel 13 (PHP 8.4 on FrankenPHP)** with **OpenAPI 3.1** generated via `dedoc/scramble` (no Inertia.js or Blade UI views).
2. Build `apps/web` as a standalone **React 19 + TypeScript SPA** consuming the OpenAPI contract.
3. Place a lightweight Go daemon (**`dockhub-hub`**) on the Control Plane to terminate all outbound gRPC TLS 1.3 agent connections and bridge high-throughput WebSocket streams (PTY terminal and live logs), validated by 60s JWT tickets issued by Laravel.

## Consequences
- **Positive:** Replacing Laravel API with Go later requires zero changes to `apps/web`, `dockhub-hub`, or `dockhub-agent`. PHP never holds long-lived binary PTY or gRPC agent streams.
- **Trade-off:** Requires maintaining two small internal contracts (OpenAPI 3.1 and internal Laravel ↔ Hub HTTP/gRPC endpoints), both kept version-controlled inside `contracts/`.
