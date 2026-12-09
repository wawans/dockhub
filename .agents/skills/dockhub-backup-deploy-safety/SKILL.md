---
name: dockhub-backup-deploy-safety
description: >-
  Safety and fault-tolerance audit checklist for code touching builds, deployments,
  Traefik ingress, container resources, or S3/Restic backups and restores.
---

# Dockhub Backup, Build & Deploy Safety Checklist

Run through this checklist before finalizing any change to build, deployment, ingress, or backup code:

1. **Build & Control Plane Isolation:**
   - Confirm multi-node builds never execute on the Control Plane and Zot registry never writes layers to Control Plane disk.
   - Confirm worker BuildKit runs enforce CPU/RAM limits, build concurrency caps, and `--secret` for build-time env vars (never baked into image layers).
   - Confirm `root_directory` and volume paths are validated against path traversal (`..`).

2. **Zero-Downtime Rollout & Image Retention:**
   - Confirm new containers pass Docker `HEALTHCHECK` and `release_command` runs once on the primary placement before Traefik switches traffic.
   - Confirm `CommitSwitch` enforces `max_retained_releases` while **never** pruning currently active or `is_pinned = true` releases.
   - Confirm every container carries mandatory log rotation (`max-size`, `max-file`) and respects 1-Hop Traefik routing (never 2-Hop).

3. **Fault-Tolerant Hybrid Backups & Restores:**
   - **Database Streaming:** Confirm `CompleteMultipartUpload` executes ONLY when BOTH dump `exit_code == 0` AND all parts match checksums; any failure MUST call `AbortMultipartUpload` and terminate the running dump process (`SIGTERM` → `SIGKILL`).
   - **Retention Guard:** Confirm GFS pruning NEVER runs unless the new backup reached `completed` cleanly.
   - **Multi-Destination Isolation:** Confirm failure on one S3 destination does not fail or cancel other destinations in the same policy.
   - **Restore Safety:** Confirm in-place restores require explicit confirmation and trigger a `pre_restore` safety snapshot first.

4. **Secret Hygiene:**
   - Confirm secret redaction (`***REDACTED***`) covers build logs, cron logs, backup logs, and runtime streams, and zero secrets are logged to `audit_logs` or written permanently to worker disks.
