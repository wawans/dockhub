---
name: dockhub-agent-rpc
description: >-
  Runbook for adding or modifying gRPC/Protobuf RPCs and handlers across contracts/proto,
  dockhub-hub, dockhub-agent, and Laravel HubClient.
---

# Dockhub Agent RPC Runbook (`services/agent` & `contracts/proto`)

Follow these steps whenever changing Control Plane ↔ Agent communication:

1. **Contract-First Update:**
   - Review `docs/agent-protocol.md` and edit `contracts/proto/agent/v1/agent.proto`.
   - Maintain backward compatibility within `PROTOCOL_VERSION = 1` (never reuse deleted field numbers or change wire types).
   - Regenerate Go protobuf stubs (`make proto`).

2. **Implement Agent Handler (`services/agent/internal/...`):**
   - Propagate `context.Context` through every Docker SDK, network, and subprocess call.
   - Enforce **idempotency** using `command_id` (UUIDv7) for all mutating RPCs.
   - Execute external CLI tools (`docker compose`, `railpack`, `restic`, `git`) strictly via `exec.CommandContext` with argument slices—**never** `sh -c` string interpolation.
   - Register all sensitive payload values into `internal/redactor` so every `LogChunk` scrubs secrets (`***REDACTED***`) before leaving the agent.
   - Never persist S3 keys, Git deploy keys, registry passwords, or DB passwords permanently on worker disks; wipe temporary files/tmpfs immediately via `defer`.

3. **Wire Control Plane Hub & Laravel API:**
   - Expose or update the internal handler in `dockhub-hub` (`services/agent/internal/hub/`), keeping gRPC bound strictly to mesh `private_ip:9443` and internal HTTP strictly on the private Control Plane Docker network.
   - Update `apps/api/app/Infrastructure/HubClient/` and corresponding Domain Actions/Tests.

4. **Verify:**
   - Run `golangci-lint` and `go test -race ./...` in `services/agent`.
   - Verify cross-compilation for both `linux/amd64` and `linux/arm64` (`make build-agent`).
