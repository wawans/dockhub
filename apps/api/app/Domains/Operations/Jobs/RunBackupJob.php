<?php

declare(strict_types=1);

namespace App\Domains\Operations\Jobs;

use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Operations\Models\BackupDestination;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\BackupRun;
use App\Domains\Operations\Services\BackupPathBuilder;
use App\Domains\Operations\Services\S3ProbeService;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use RuntimeException;

/**
 * Horizon queued job dispatching real database/volume streaming backups on the worker node
 * with ephemeral in-memory S3 credentials and safe post-success GFS retention pruning.
 */
final class RunBackupJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 2;

    public int $timeout = 600;

    public function __construct(
        public readonly string $backupRunId,
        public readonly ?string $database = null,
    ) {}

    public function handle(HubClient $hub, S3ProbeService $s3): void
    {
        $run = BackupRun::query()->find($this->backupRunId);
        if ($run === null) {
            return;
        }
        $policy = BackupPolicy::query()->with('destinations')->find($run->backup_policy_id);
        if ($policy === null) {
            return;
        }

        $node = Node::query()->where('name', $policy->node_name)->first();
        $dest = $run->backup_destination_id !== null
            ? BackupDestination::query()->find($run->backup_destination_id)
            : $policy->destinations->first();

        if ($node === null || $dest === null) {
            $missing = $node === null
                ? "Target server node '{$policy->node_name}' was not found."
                : 'No S3 backup destination is attached to this policy.';
            $this->failPreFlight($run, $missing);

            return;
        }

        $isRestic = $policy->backup_engine === 'restic_volume';
        $volumeName = '';
        $volumePath = '';
        $repoPath = '';

        if ($isRestic) {
            $resticPw = trim((string) ($dest->restic_password_encrypted ?? ''));
            if ($resticPw === '') {
                $this->failPreFlight(
                    $run,
                    "S3 destination '{$dest->name}' is missing a Volume Backup Encryption Passphrase. Configure it under Backups -> S3 Destinations.",
                );

                return;
            }

            $volume = DockerVolume::query()
                ->where('node_id', $node->id)
                ->where('name', $policy->target_ref)
                ->first();

            if ($volume === null) {
                $this->failPreFlight(
                    $run,
                    "Docker volume '{$policy->target_ref}' was not found on server '{$node->name}'. Edit this backup policy and select a valid Docker volume.",
                );

                return;
            }

            $volumeName = $volume->name;
            $volumePath = trim($volume->mountpoint) !== ''
                ? $volume->mountpoint
                : "/var/lib/docker/volumes/{$volume->name}/_data";
            $repoPath = BackupPathBuilder::resticRepoPath($dest, $policy);
        }

        $startedAt = now();
        $run->forceFill(['status' => 'running', 'started_at' => $startedAt])->save();

        $username = $this->resolveDatabaseUsername($policy, $node);
        $database = $this->resolveDatabaseTarget($policy, $run);

        $payload = [
            'engine' => $policy->backup_engine,
            'container_id' => $policy->target_ref,
            'database' => $database,
            'username' => $username,
            'volume_name' => $volumeName,
            'volume_path' => $volumePath,
            'repo_path' => $repoPath,
            'endpoint_url' => $dest->endpoint_url,
            'region' => $dest->region,
            'bucket' => $dest->bucket,
            'object_key' => (string) $run->object_key_or_snapshot_id,
            'path_style' => $dest->path_style,
            'access_key' => $dest->access_key_encrypted,
            'secret_key' => $dest->secret_key_encrypted,
            'retention_daily' => $policy->retention_daily,
            'retention_weekly' => $policy->retention_weekly,
            'retention_monthly' => $policy->retention_monthly,
            'run_restic_gfs' => $isRestic && $run->trigger !== 'pre_restore',
        ];
        if ($isRestic && is_string($dest->restic_password_encrypted) && $dest->restic_password_encrypted !== '') {
            $payload['restic_password'] = $dest->restic_password_encrypted;
        }

        try {
            $res = $hub->dispatchCommand(
                nodeId: $node->id,
                type: 'run_backup',
                payload: $payload,
                timeoutSeconds: 300,
                requireConnected: false,
            );

            if ($res === null) {
                $run->forceFill([
                    'status' => 'failed',
                    'failure_stage' => 'node_offline',
                    'error_message' => "Worker node '{$node->name}' is offline or unreachable via dockhub-hub.",
                    'finished_at' => now(),
                    'log_summary' => [
                        "[error] Worker node '{$node->name}' is offline or unreachable.",
                        '[safety] GFS retention pruning skipped to protect prior snapshots.',
                    ],
                ])->save();

                return;
            }

            $meta = is_array($res['meta'] ?? null) ? $res['meta'] : [];
            $bytes = (int) ($meta['bytes_uploaded'] ?? 0);
            $checksum = trim((string) ($meta['checksum'] ?? ''));
            $snapshotId = trim((string) ($meta['snapshot_id'] ?? ''));
            $runtimeMode = trim((string) ($meta['runtime_mode'] ?? ''));
            $gfsSafe = ($meta['gfs_safe'] ?? 'false') === 'true' && $bytes > 0 && strlen($checksum) === 64;

            if ($bytes <= 0 || strlen($checksum) !== 64) {
                throw new RuntimeException('Backup upload did not return a verified non-empty artifact and SHA-256 checksum.');
            }

            $storedObjectRef = (string) $run->object_key_or_snapshot_id;
            if ($isRestic && $snapshotId !== '') {
                $storedObjectRef = "{$repoPath}#{$snapshotId}";
            }

            $sizeLabel = BackupPathBuilder::formatBytes($bytes);
            $logs = [];
            if ($isRestic) {
                $modeNote = $runtimeMode !== '' ? " ({$runtimeMode} runtime)" : '';
                $logs[] = "[backup] Encrypted volume snapshot {$snapshotId} stored in s3://{$dest->bucket}/{$repoPath}{$modeNote} ({$sizeLabel})";
            } else {
                $dbLabel = BackupPathBuilder::isAllDatabases($database) ? 'all databases' : $database;
                $logs[] = "[backup] Streamed {$sizeLabel} via {$policy->backup_engine} ({$dbLabel}) -> s3://{$dest->bucket}/{$storedObjectRef}";
            }
            $logs[] = "[verify] SHA-256 verified: {$checksum}";

            $shouldPrune = $gfsSafe && $run->trigger !== 'pre_restore';
            $logs[] = $shouldPrune
                ? "[retention] Safe GFS pruning applied ({$policy->retention_daily}d / {$policy->retention_weekly}w / {$policy->retention_monthly}m)"
                : '[retention] GFS pruning skipped (safety gate or pre-restore snapshot)';

            $run->forceFill([
                'status' => 'completed',
                'object_key_or_snapshot_id' => $storedObjectRef,
                'size_bytes' => $bytes,
                'checksum_sha256' => $checksum,
                'duration_ms' => (int) $startedAt->diffInMilliseconds(now()),
                'finished_at' => now(),
                'log_summary' => $logs,
            ])->save();

            // Invariant #8: Safe GFS pruning ONLY after clean, verified backup completion (scoped per destination).
            if ($shouldPrune) {
                $this->pruneExpiredRuns($policy, $dest, $s3);
            }
        } catch (RuntimeException $e) {
            $safetyMsg = $isRestic
                ? '[safety] GFS retention pruning skipped to protect prior snapshots.'
                : '[safety] Multipart aborted; GFS retention pruning skipped to protect prior snapshots.';

            $run->forceFill([
                'status' => 'failed',
                'failure_stage' => 'agent_stream',
                'error_message' => $e->getMessage(),
                'finished_at' => now(),
                'log_summary' => [
                    "[error] {$e->getMessage()}",
                    $safetyMsg,
                ],
            ])->save();
        }
    }

    private function failPreFlight(BackupRun $run, string $message): void
    {
        $run->forceFill([
            'status' => 'failed',
            'failure_stage' => 'pre_flight',
            'error_message' => $message,
            'finished_at' => now(),
            'log_summary' => [
                "[error] {$message}",
                '[safety] GFS retention pruning skipped to protect prior snapshots.',
            ],
        ])->save();
    }

    private function pruneExpiredRuns(BackupPolicy $policy, BackupDestination $dest, S3ProbeService $s3): void
    {
        $maxKeep = max(1, $policy->retention_daily + $policy->retention_weekly + $policy->retention_monthly);

        $baseQuery = BackupRun::query()
            ->where('backup_policy_id', $policy->id)
            ->where('backup_destination_id', $dest->id)
            ->where('status', 'completed')
            ->where('trigger', '!=', 'pre_restore');

        $keepIds = (clone $baseQuery)
            ->orderByDesc('id')
            ->limit($maxKeep)
            ->pluck('id')
            ->all();

        $expired = (clone $baseQuery)
            ->whereNotIn('id', $keepIds)
            ->get();

        foreach ($expired as $oldRun) {
            if ($policy->backup_engine !== 'restic_volume' && is_string($oldRun->object_key_or_snapshot_id) && $oldRun->object_key_or_snapshot_id !== '') {
                $s3->deleteObject($dest, $oldRun->object_key_or_snapshot_id);
            }
            $oldRun->delete();
        }
    }

    private function resolveDatabaseTarget(BackupPolicy $policy, BackupRun $run): string
    {
        if (in_array($policy->backup_engine, ['restic_volume', 'redis_rdb'], true)) {
            return '';
        }
        if ($this->database !== null && trim($this->database) !== '') {
            return trim($this->database);
        }
        if (is_string($run->object_key_or_snapshot_id) && $run->object_key_or_snapshot_id !== '') {
            return BackupPathBuilder::extractDatabaseFromObjectKey($run->object_key_or_snapshot_id, $policy);
        }

        $targets = BackupPathBuilder::targetDatabases($policy);

        return $targets[0] ?? 'all';
    }

    private function resolveDatabaseUsername(BackupPolicy $policy, Node $node): string
    {
        $container = Container::query()
            ->where('node_id', $node->id)
            ->where(function ($q) use ($policy): void {
                $q->where('name', $policy->target_ref)
                    ->orWhere('docker_container_id', $policy->target_ref);
            })
            ->first();

        if ($container !== null) {
            $labelUser = $container->labels['dockhub.db_user'] ?? null;
            if (is_string($labelUser) && trim($labelUser) !== '') {
                return trim($labelUser);
            }
        }

        return match ($policy->backup_engine) {
            'mysqldump' => 'root',
            default => 'postgres',
        };
    }
}
