# ADR-002: 1-Hop Traefik Edge + Private Mesh (No Cloudflare Tunnel)

- **Status:** Accepted
- **Date:** 2026-12-09

## Context
The Control Plane has a Public IP and domain, wildcard domains (`*.domain.com`) are preferred for instant app URLs, worker nodes may sit behind NAT or across cloud providers, and Cloudflare Tunnel is explicitly not used.

## Decision
1. Connect Control Plane and nodes over private mesh networks supporting **Tailscale**, **Headscale**, and **Custom (BYON)** (covering user-managed WireGuard, ZeroTier, Private VPC, or LAN via `private_ip`).
2. Run **Traefik v3** on the Control Plane with **Dynamic HTTP Provider** (`/internal/traefik/config`) and **ACME DNS-01 (Cloudflare)** for a single wildcard certificate (`*.domain.com`).
3. Use **1-Hop routing** by default: `dockhub-agent` binds exposed container ports on the worker's mesh `private_ip` (`<private_ip>:<ephemeral_port>`), and Control Plane Traefik proxies directly to them. Never introduce 2-Hop double Traefik.
4. Provide an optional **1-Hop Direct Worker Edge** mode on public-IP workers (`enable_direct_edge = true`) for very high-traffic custom domains.
5. Support cross-node internal communication (e.g., App on Worker A ↔ DB on Worker B) by binding internal services strictly to the target node's mesh `private_ip`.

## Consequences
- **Positive:** Instant HTTPS subdomains with zero DNS wait, workers require no public IP or local Traefik, clean zero-downtime port-swap rollouts, and native L7 load balancing across multiple workers for future HA.
- **Trade-off:** Control Plane bandwidth handles default 1-Hop traffic (mitigated by Direct Worker Edge for high-traffic apps). Default subdomains must stay single-level (`<app>-<env>.domain.com`) when Cloudflare Free Plan proxy is enabled.
