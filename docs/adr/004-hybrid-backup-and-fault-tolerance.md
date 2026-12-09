# ADR-004: Hybrid Streaming Backups & 6-Layer Fault Tolerance

- **Status:** Accepted
- **Date:** 2026-12-09

## Context
Users need Web UI backups of personal database containers (e.g., PostgreSQL) and Docker volumes to Multi/Custom S3 storage without touching container shells, while preventing disk exhaustion and corrupt artifacts if S3 connections drop mid-backup.

## Decision
1. Adopt a **Hybrid Backup Format**:
   - **Databases (`pg_dump`, `mysqldump`, `mongodump`, Redis):** Direct S3 `.dump.zst`/`.sql.zst` files for 1-click Web UI download and standard local `pg_restore` usability.
   - **Docker Volumes:** **Restic** encrypted, deduplicated incremental snapshots.
2. Stream database dumps directly from Docker SDK `exec` (with ephemeral helper container fallback for distroless images) through compression into S3 Multipart Uploads (with an optional per-policy local temp buffer toggle for unstable uplinks).
3. Enforce **6-Layer Fault Tolerance**: atomic commit (`AbortMultipartUpload` on any dump or upload error), per-chunk SDK retries, clean DB dump process cancellation on abort, GFS retention pruning only after verified completion, Horizon job retries + alerting, and recommended S3 incomplete-multipart lifecycle rules.
4. Support **6 S3 UI presets** (`Custom S3`, `AWS S3`, `Backblaze B2`, `Cloudflare R2`, `Oracle Cloud`, `MinIO`) over standard S3 API.

## Consequences
- **Positive:** Zero host disk bloat on large DB dumps, zero corrupt backup files in S3, effortless user download/restore UX, and protected GFS history.
- **Trade-off:** Streaming relies on Go agent multipart management and careful `stdcopy` stdout/stderr demultiplexing via the Docker Engine SDK.
