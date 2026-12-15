<?php

declare(strict_types=1);

namespace App\Domains\Operations\Services;

use App\Domains\Operations\Models\BackupDestination;
use App\Domains\Operations\Models\BackupPolicy;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * Builds canonical S3 object keys, Restic repository paths, database targets,
 * and human-readable artifact byte labels across manual, scheduled, and pre-restore backups.
 */
final class BackupPathBuilder
{
    public static function normalizePrefix(?string $prefix): string
    {
        return trim(trim((string) $prefix), '/');
    }

    public static function formatFor(string $engine, ?string $database = null): string
    {
        return match ($engine) {
            'restic_volume' => 'restic',
            'mysqldump' => '.sql.gz',
            'mongodump' => '.archive.gz',
            'redis_rdb' => '.rdb',
            'pg_dump' => self::isAllDatabases($database) ? '.sql.gz' : '.dump',
            default => '.dump',
        };
    }

    public static function isAllDatabases(?string $database): bool
    {
        $clean = strtolower(trim((string) $database));

        return $clean === '' || $clean === '*' || $clean === 'all';
    }

    /**
     * Resolves the list of logical database targets for a policy.
     *
     * @return list<string>
     */
    public static function targetDatabases(BackupPolicy $policy): array
    {
        if (in_array($policy->backup_engine, ['restic_volume', 'redis_rdb'], true)) {
            return [''];
        }

        $raw = $policy->selected_databases;
        $cleaned = [];
        foreach ($raw as $item) {
            $db = trim((string) $item);
            if ($db === '') {
                continue;
            }
            if (self::isAllDatabases($db)) {
                return ['all'];
            }
            if (! in_array($db, $cleaned, true)) {
                $cleaned[] = $db;
            }
        }

        if ($cleaned === []) {
            return ['all'];
        }

        return $cleaned;
    }

    public static function resticRepoPath(?BackupDestination $dest, BackupPolicy $policy): string
    {
        $prefix = self::normalizePrefix($dest?->prefix);
        $base = "dockhub/restic/{$policy->id}";

        return $prefix !== '' ? "{$prefix}/{$base}" : $base;
    }

    public static function databaseObjectKey(
        ?BackupDestination $dest,
        BackupPolicy $policy,
        ?string $database,
        Carbon $timestamp,
        string $trigger = 'manual',
    ): string {
        $prefix = self::normalizePrefix($dest?->prefix);
        $targetSlug = Str::slug($policy->target_ref) ?: 'target';
        $dbSegment = self::isAllDatabases($database) ? 'all' : (Str::slug((string) $database) ?: 'db');
        $ext = self::formatFor($policy->backup_engine, $database);
        $stamp = $timestamp->utc()->format('Ymd-His');
        $tag = $trigger === 'pre_restore' ? 'pre-restore-' : '';

        $file = $policy->backup_engine === 'redis_rdb'
            ? "{$tag}{$stamp}{$ext}"
            : "{$tag}{$stamp}-{$dbSegment}{$ext}";

        $base = "dockhub/{$targetSlug}/{$file}";

        return $prefix !== '' ? "{$prefix}/{$base}" : $base;
    }

    /**
     * Splits a stored Restic reference (`<repo_path>#<snapshot_id>`) into its components.
     *
     * @return array{repo_path: string, snapshot_id: string}
     */
    public static function splitResticRef(string $storedRef): array
    {
        $trimmed = trim($storedRef);
        if (str_contains($trimmed, '#')) {
            [$repo, $snap] = explode('#', $trimmed, 2);

            return [
                'repo_path' => trim($repo, '/'),
                'snapshot_id' => trim($snap),
            ];
        }

        return [
            'repo_path' => trim($trimmed, '/'),
            'snapshot_id' => '',
        ];
    }

    /**
     * Extracts the database name encoded in a DB backup object key when available.
     */
    public static function extractDatabaseFromObjectKey(string $objectKey, BackupPolicy $policy): string
    {
        $file = basename($objectKey);
        if (preg_match('/^(?:pre-restore-)?\d{8}-\d{6}-(.+?)(?:\.sql\.gz|\.archive\.gz|\.dump\.zst|\.sql\.zst|\.dump|\.rdb)$/', $file, $m) === 1) {
            $slug = trim($m[1]);
            if ($slug === 'all') {
                return 'all';
            }
            foreach ($policy->selected_databases as $db) {
                if (Str::slug((string) $db) === $slug) {
                    return (string) $db;
                }
            }

            return $slug;
        }

        $targets = self::targetDatabases($policy);

        return $targets[0] ?? 'all';
    }

    public static function formatBytes(int $bytes): string
    {
        if ($bytes <= 0) {
            return '0 B';
        }
        if ($bytes < 1024) {
            return "{$bytes} B";
        }
        if ($bytes < 1024 * 1024) {
            return round($bytes / 1024, 1).' KB';
        }
        if ($bytes < 1024 * 1024 * 1024) {
            return round($bytes / (1024 * 1024), 2).' MB';
        }

        return round($bytes / (1024 * 1024 * 1024), 2).' GB';
    }
}
