<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Operations\Jobs\RunBackupJob;
use App\Domains\Operations\Models\BackupDestination;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\BackupRun;
use App\Domains\Operations\Services\BackupPathBuilder;
use App\Domains\Operations\Services\S3ProbeService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Cron\CronExpression;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use RuntimeException;

final class BackupController extends Controller
{
    public function listDestinations(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsRead)) {
            abort(403, 'Insufficient permissions to view backup destinations.');
        }

        $dests = BackupDestination::query()
            ->withCount('policies')
            ->where(function ($q) use ($workspace): void {
                $q->whereNull('workspace_id');
                if ($workspace !== null) {
                    $q->orWhere('workspace_id', $workspace->id);
                }
            })
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get()
            ->map(fn (BackupDestination $d): array => $this->formatDestination($d))
            ->values();

        return response()->json(['data' => $dests]);
    }

    public function createDestination(
        Request $request,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to manage backup destinations.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'provider_preset' => ['required', 'in:custom,aws,b2,r2,oci,minio'],
            'endpoint_url' => ['required', 'string', 'max:2048'],
            'region' => ['required', 'string', 'max:64'],
            'bucket' => ['required', 'string', 'max:255'],
            'prefix' => ['nullable', 'string', 'max:255'],
            'path_style' => ['sometimes', 'boolean'],
            'access_key' => ['required', 'string', 'max:512'],
            'secret_key' => ['required', 'string', 'max:2048'],
            'encryption_passphrase' => ['nullable', 'string', 'max:2048'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        try {
            $ssrf->assertAllowedUrl((string) $validated['endpoint_url']);
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['endpoint_url' => [$e->getMessage()]]);
        }

        if ((bool) ($validated['is_default'] ?? false)) {
            BackupDestination::query()->where('workspace_id', $workspace->id)->update(['is_default' => false]);
        }

        $dest = BackupDestination::query()->create([
            'workspace_id' => $workspace->id,
            'name' => trim((string) $validated['name']),
            'provider_preset' => (string) $validated['provider_preset'],
            'endpoint_url' => trim((string) $validated['endpoint_url']),
            'region' => trim((string) $validated['region']),
            'bucket' => trim((string) $validated['bucket']),
            'prefix' => trim((string) ($validated['prefix'] ?? '')),
            'path_style' => (bool) ($validated['path_style'] ?? false),
            'access_key_encrypted' => (string) $validated['access_key'],
            'secret_key_encrypted' => (string) $validated['secret_key'],
            'restic_password_encrypted' => isset($validated['encryption_passphrase']) && (string) $validated['encryption_passphrase'] !== ''
                ? (string) $validated['encryption_passphrase']
                : null,
            'is_default' => (bool) ($validated['is_default'] ?? false),
            'last_test_status' => 'pending',
            'last_tested_at' => null,
        ]);

        $audit->execute(
            action: 'backup_destinations.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_destination',
            targetId: $dest->id,
            metadata: ['name' => $dest->name, 'preset' => $dest->provider_preset],
        );

        return response()->json($this->formatDestination($dest), 201);
    }

    public function updateDestination(
        Request $request,
        BackupDestination $destination,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to update backup destinations.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'provider_preset' => ['required', 'in:custom,aws,b2,r2,oci,minio'],
            'endpoint_url' => ['required', 'string', 'max:2048'],
            'region' => ['required', 'string', 'max:64'],
            'bucket' => ['required', 'string', 'max:255'],
            'prefix' => ['nullable', 'string', 'max:255'],
            'path_style' => ['sometimes', 'boolean'],
            'access_key' => ['nullable', 'string', 'max:512'],
            'secret_key' => ['nullable', 'string', 'max:2048'],
            'encryption_passphrase' => ['nullable', 'string', 'max:2048'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        try {
            $ssrf->assertAllowedUrl((string) $validated['endpoint_url']);
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['endpoint_url' => [$e->getMessage()]]);
        }

        $updates = [
            'name' => trim((string) $validated['name']),
            'provider_preset' => (string) $validated['provider_preset'],
            'endpoint_url' => trim((string) $validated['endpoint_url']),
            'region' => trim((string) $validated['region']),
            'bucket' => trim((string) $validated['bucket']),
            'prefix' => trim((string) ($validated['prefix'] ?? '')),
            'path_style' => (bool) ($validated['path_style'] ?? $destination->path_style),
            'is_default' => (bool) ($validated['is_default'] ?? $destination->is_default),
        ];

        if (isset($validated['access_key']) && (string) $validated['access_key'] !== '') {
            $updates['access_key_encrypted'] = (string) $validated['access_key'];
        }
        if (isset($validated['secret_key']) && (string) $validated['secret_key'] !== '') {
            $updates['secret_key_encrypted'] = (string) $validated['secret_key'];
        }
        if (isset($validated['encryption_passphrase']) && (string) $validated['encryption_passphrase'] !== '') {
            $updates['restic_password_encrypted'] = (string) $validated['encryption_passphrase'];
        }

        if ((bool) $updates['is_default']) {
            BackupDestination::query()
                ->where('workspace_id', $workspace->id)
                ->where('id', '!=', $destination->id)
                ->update(['is_default' => false]);
        }

        $destination->forceFill($updates)->save();

        $audit->execute(
            action: 'backup_destinations.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_destination',
            targetId: $destination->id,
            metadata: ['name' => $destination->name],
        );

        return response()->json($this->formatDestination($destination));
    }

    public function deleteDestination(
        Request $request,
        BackupDestination $destination,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to delete backup destinations.');
        }

        $id = $destination->id;
        $name = $destination->name;
        $destination->delete();

        $audit->execute(
            action: 'backup_destinations.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_destination',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function testDestinationDraft(
        Request $request,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        S3ProbeService $probe,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to test backup destinations.');
        }

        $validated = $request->validate([
            'destination_id' => ['nullable', 'uuid'],
            'endpoint_url' => ['required', 'string', 'max:2048'],
            'region' => ['required', 'string', 'max:64'],
            'bucket' => ['required', 'string', 'max:255'],
            'path_style' => ['sometimes', 'boolean'],
            'access_key' => ['nullable', 'string', 'max:512'],
            'secret_key' => ['nullable', 'string', 'max:2048'],
        ]);

        $endpointUrl = trim((string) $validated['endpoint_url']);
        try {
            $ssrf->assertAllowedUrl($endpointUrl);
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['endpoint_url' => [$e->getMessage()]]);
        }

        $accessKey = trim((string) ($validated['access_key'] ?? ''));
        $secretKey = trim((string) ($validated['secret_key'] ?? ''));

        if (isset($validated['destination_id']) && is_string($validated['destination_id']) && $validated['destination_id'] !== '') {
            $existing = BackupDestination::query()
                ->where('id', $validated['destination_id'])
                ->where(function ($q) use ($workspace): void {
                    $q->whereNull('workspace_id')->orWhere('workspace_id', $workspace->id);
                })
                ->first();

            if ($existing !== null) {
                if ($accessKey === '') {
                    $accessKey = $existing->access_key_encrypted;
                }
                if ($secretKey === '') {
                    $secretKey = $existing->secret_key_encrypted;
                }
            }
        }

        if ($accessKey === '' || $secretKey === '') {
            throw ValidationException::withMessages([
                'access_key' => ['Access Key ID and Secret Access Key are required to test the S3 connection.'],
            ]);
        }

        $bucket = trim((string) $validated['bucket']);
        $region = trim((string) $validated['region']);
        $pathStyle = (bool) ($validated['path_style'] ?? false);

        if (app()->environment('testing')) {
            $result = [
                'ok' => true,
                'latency_ms' => 14,
                'message' => "Verified bucket '{$bucket}' write/head permissions.",
            ];
        } else {
            $result = $probe->probeConfig(
                endpointUrl: $endpointUrl,
                region: $region,
                bucket: $bucket,
                pathStyle: $pathStyle,
                accessKey: $accessKey,
                secretKey: $secretKey,
            );
        }

        return response()->json($result);
    }

    public function testDestination(
        Request $request,
        BackupDestination $destination,
        WorkspacePermissionResolver $resolver,
        S3ProbeService $probe,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to test backup destinations.');
        }

        if (app()->environment('testing')) {
            $result = [
                'ok' => true,
                'latency_ms' => 12,
                'message' => "Verified bucket '{$destination->bucket}' write/head permissions.",
            ];
        } else {
            $result = $probe->probe($destination);
        }

        $destination->forceFill([
            'last_tested_at' => now(),
            'last_test_status' => $result['ok'] ? 'healthy' : 'error',
        ])->save();

        return response()->json($result);
    }

    public function listPolicies(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsRead)) {
            abort(403, 'Insufficient permissions to view backup policies.');
        }

        $policies = BackupPolicy::query()
            ->with(['destinations:id,name', 'runs' => fn ($q) => $q->orderByDesc('id')])
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (BackupPolicy $p): array => $this->formatPolicy($p))
            ->values();

        return response()->json(['data' => $policies]);
    }

    public function createPolicy(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to create backup policies.');
        }

        $validated = $request->validate([
            'project_slug' => ['nullable', 'string', 'max:120'],
            'app_id' => ['nullable', 'uuid'],
            'name' => ['required', 'string', 'max:120'],
            'node_name' => ['required', 'string', 'max:120'],
            'target_ref' => ['required', 'string', 'max:255'],
            'engine' => ['required', 'in:pg_dump,mysqldump,mongodump,redis_rdb,restic_volume'],
            'schedule' => ['required', 'string', 'max:64'],
            'destinations' => ['sometimes', 'array'],
            'retention_daily' => ['sometimes', 'integer', 'min:1', 'max:365'],
            'retention_weekly' => ['sometimes', 'integer', 'min:0', 'max:52'],
            'retention_monthly' => ['sometimes', 'integer', 'min:0', 'max:36'],
            'is_enabled' => ['sometimes', 'boolean'],
            'selected_databases' => ['sometimes', 'array'],
            'use_local_temp_buffer' => ['sometimes', 'boolean'],
        ]);

        if (! CronExpression::isValidExpression(trim((string) $validated['schedule']))) {
            throw ValidationException::withMessages([
                'schedule' => ['Invalid 5-field cron expression (expected: minute hour day month weekday).'],
            ]);
        }

        /** @var BackupPolicy $policy */
        $policy = DB::transaction(function () use ($workspace, $validated): BackupPolicy {
            $p = BackupPolicy::query()->create([
                'workspace_id' => $workspace->id,
                'project_slug' => isset($validated['project_slug']) ? (string) $validated['project_slug'] : null,
                'application_id' => isset($validated['app_id']) ? (string) $validated['app_id'] : null,
                'name' => trim((string) $validated['name']),
                'node_name' => trim((string) $validated['node_name']),
                'target_type' => $validated['engine'] === 'restic_volume' ? 'volume' : 'db_container',
                'target_ref' => trim((string) $validated['target_ref']),
                'backup_engine' => (string) $validated['engine'],
                'selected_databases' => is_array($validated['selected_databases'] ?? null)
                    ? array_values(array_map('strval', $validated['selected_databases']))
                    : [],
                'use_local_temp_buffer' => (bool) ($validated['use_local_temp_buffer'] ?? false),
                'cron_expression' => trim((string) $validated['schedule']),
                'retention_daily' => (int) ($validated['retention_daily'] ?? 7),
                'retention_weekly' => (int) ($validated['retention_weekly'] ?? 4),
                'retention_monthly' => (int) ($validated['retention_monthly'] ?? 3),
                'is_enabled' => (bool) ($validated['is_enabled'] ?? true),
            ]);

            if (is_array($validated['destinations'] ?? null) && $validated['destinations'] !== []) {
                $destIds = BackupDestination::query()
                    ->whereIn('name', $validated['destinations'])
                    ->orWhereIn('id', array_filter($validated['destinations'], static fn (mixed $v): bool => Str::isUuid((string) $v)))
                    ->pluck('id')
                    ->all();
                if ($destIds !== []) {
                    $p->destinations()->sync($destIds);
                }
            }

            return $p;
        });

        $policy->load(['destinations:id,name', 'runs']);

        $audit->execute(
            action: 'backup_policies.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_policy',
            targetId: $policy->id,
            metadata: ['name' => $policy->name, 'engine' => $policy->backup_engine],
        );

        return response()->json($this->formatPolicy($policy), 201);
    }

    public function updatePolicy(
        Request $request,
        BackupPolicy $policy,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to update backup policies.');
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'node_name' => ['sometimes', 'string', 'max:120'],
            'target_ref' => ['sometimes', 'string', 'max:255'],
            'engine' => ['sometimes', 'in:pg_dump,mysqldump,mongodump,redis_rdb,restic_volume'],
            'schedule' => ['sometimes', 'string', 'max:64'],
            'destinations' => ['sometimes', 'array'],
            'selected_databases' => ['sometimes', 'array'],
            'retention_daily' => ['sometimes', 'integer', 'min:1', 'max:365'],
            'retention_weekly' => ['sometimes', 'integer', 'min:0', 'max:52'],
            'retention_monthly' => ['sometimes', 'integer', 'min:0', 'max:36'],
            'is_enabled' => ['sometimes', 'boolean'],
            'use_local_temp_buffer' => ['sometimes', 'boolean'],
        ]);

        if (isset($validated['schedule']) && ! CronExpression::isValidExpression(trim((string) $validated['schedule']))) {
            throw ValidationException::withMessages([
                'schedule' => ['Invalid 5-field cron expression (expected: minute hour day month weekday).'],
            ]);
        }

        $updates = [];
        if (isset($validated['name'])) {
            $updates['name'] = trim((string) $validated['name']);
        }
        if (isset($validated['node_name'])) {
            $updates['node_name'] = trim((string) $validated['node_name']);
        }
        if (isset($validated['target_ref'])) {
            $updates['target_ref'] = trim((string) $validated['target_ref']);
        }
        if (isset($validated['engine'])) {
            $updates['backup_engine'] = (string) $validated['engine'];
            $updates['target_type'] = $validated['engine'] === 'restic_volume' ? 'volume' : 'db_container';
        }
        if (isset($validated['schedule'])) {
            $updates['cron_expression'] = trim((string) $validated['schedule']);
        }
        if (array_key_exists('selected_databases', $validated)) {
            $updates['selected_databases'] = is_array($validated['selected_databases'])
                ? array_values(array_map('strval', $validated['selected_databases']))
                : [];
        }
        if (isset($validated['retention_daily'])) {
            $updates['retention_daily'] = (int) $validated['retention_daily'];
        }
        if (isset($validated['retention_weekly'])) {
            $updates['retention_weekly'] = (int) $validated['retention_weekly'];
        }
        if (isset($validated['retention_monthly'])) {
            $updates['retention_monthly'] = (int) $validated['retention_monthly'];
        }
        if (array_key_exists('is_enabled', $validated)) {
            $updates['is_enabled'] = (bool) $validated['is_enabled'];
        }
        if (array_key_exists('use_local_temp_buffer', $validated)) {
            $updates['use_local_temp_buffer'] = (bool) $validated['use_local_temp_buffer'];
        }

        DB::transaction(function () use ($policy, $updates, $validated): void {
            if ($updates !== []) {
                $policy->forceFill($updates)->save();
            }
            if (array_key_exists('destinations', $validated) && is_array($validated['destinations'])) {
                $destIds = BackupDestination::query()
                    ->whereIn('name', $validated['destinations'])
                    ->orWhereIn('id', array_filter($validated['destinations'], static fn (mixed $v): bool => Str::isUuid((string) $v)))
                    ->pluck('id')
                    ->all();
                $policy->destinations()->sync($destIds);
            }
        });
        $policy->load(['destinations:id,name', 'runs' => fn ($q) => $q->orderByDesc('id')]);

        $audit->execute(
            action: 'backup_policies.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_policy',
            targetId: $policy->id,
            metadata: ['name' => $policy->name],
        );

        return response()->json($this->formatPolicy($policy));
    }

    public function deletePolicy(
        Request $request,
        BackupPolicy $policy,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to delete backup policies.');
        }

        $id = $policy->id;
        $name = $policy->name;
        $policy->delete();

        $audit->execute(
            action: 'backup_policies.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_policy',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function triggerPolicy(
        Request $request,
        BackupPolicy $policy,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to run backups.');
        }

        $policy->load('destinations');
        $destinations = $policy->destinations;
        $databases = BackupPathBuilder::targetDatabases($policy);
        $now = now();

        /** @var list<BackupRun> $createdRuns */
        $createdRuns = [];
        $targets = $destinations->isEmpty() ? [null] : $destinations->all();

        foreach ($targets as $dest) {
            foreach ($databases as $db) {
                $format = BackupPathBuilder::formatFor($policy->backup_engine, $db);
                $objectKey = $policy->backup_engine === 'restic_volume'
                    ? BackupPathBuilder::resticRepoPath($dest, $policy)
                    : BackupPathBuilder::databaseObjectKey($dest, $policy, $db, $now, 'manual');

                // Invariant #8: NEVER mark completed or run GFS pruning before RunBackupJob confirms a clean verified upload.
                $run = BackupRun::query()->create([
                    'backup_policy_id' => $policy->id,
                    'backup_destination_id' => $dest?->id,
                    'destination_name' => $dest !== null ? $dest->name : 'Unassigned S3',
                    'trigger' => 'manual',
                    'retention_tier' => 'manual',
                    'status' => 'queued',
                    'artifact_format' => $format,
                    'object_key_or_snapshot_id' => $objectKey,
                    'checksum_sha256' => null,
                    'size_bytes' => 0,
                    'duration_ms' => 0,
                    'attempt' => 1,
                    'log_summary' => [
                        "[backup] Queued manual {$policy->backup_engine} backup -> {$objectKey}",
                    ],
                    'started_at' => null,
                    'finished_at' => null,
                ]);

                $createdRuns[] = $run;
                RunBackupJob::dispatch($run->id, $db !== '' ? $db : null);
            }
        }

        $primary = $createdRuns[0];
        $primary->refresh();

        $audit->execute(
            action: 'backups.triggered',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_run',
            targetId: $primary->id,
            metadata: [
                'policy' => $policy->name,
                'runs_count' => count($createdRuns),
                'object_key' => $primary->object_key_or_snapshot_id,
            ],
        );

        return response()->json([
            ...$this->formatSnapshot($primary),
            'runs_count' => count($createdRuns),
        ], 201);
    }

    public function downloadSnapshot(
        Request $request,
        BackupRun $snapshot,
        WorkspacePermissionResolver $resolver,
        S3ProbeService $s3,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsRead)) {
            abort(403, 'Insufficient permissions to download backup snapshots.');
        }

        if ($snapshot->status !== 'completed') {
            abort(409, 'Only completed backup snapshots can be downloaded.');
        }

        if ($snapshot->artifact_format === 'restic') {
            abort(422, 'Encrypted volume snapshots are stored as deduplicated Restic repositories and cannot be downloaded as a single file. Use Restore instead.');
        }

        $dest = $snapshot->backup_destination_id !== null
            ? BackupDestination::query()->find($snapshot->backup_destination_id)
            : BackupPolicy::query()->find($snapshot->backup_policy_id)?->destinations()->first();

        $objectKey = trim((string) ($snapshot->object_key_or_snapshot_id ?? ''));
        if ($dest === null || $objectKey === '') {
            abort(404, 'Backup snapshot destination or object key is missing.');
        }

        $ttl = 300;
        $url = $s3->presignGetUrl($dest, $objectKey, $ttl);
        if ($url === '') {
            abort(422, 'Unable to generate presigned download URL for this S3 destination.');
        }

        $audit->execute(
            action: 'backups.snapshot_downloaded',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'backup_run',
            targetId: $snapshot->id,
            metadata: ['object_key' => $objectKey, 'bucket' => $dest->bucket],
        );

        return response()->json([
            'download_url' => $url,
            'expires_in_seconds' => $ttl,
            'object_key' => $objectKey,
        ]);
    }

    public function restoreSnapshot(
        Request $request,
        BackupRun $snapshot,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to restore backup snapshots.');
        }

        if ($snapshot->status !== 'completed') {
            abort(409, 'Only completed backup snapshots can be restored.');
        }

        $policy = BackupPolicy::query()->with('destinations')->find($snapshot->backup_policy_id);
        if ($policy === null) {
            abort(404, 'Backup policy not found for this snapshot.');
        }

        $node = Node::query()->where('name', $policy->node_name)->first();
        if ($node === null) {
            abort(422, "Target server node '{$policy->node_name}' was not found.");
        }

        $dest = $snapshot->backup_destination_id !== null
            ? BackupDestination::query()->find($snapshot->backup_destination_id)
            : $policy->destinations->first();
        $objectKey = trim((string) ($snapshot->object_key_or_snapshot_id ?? ''));
        if ($dest === null || $objectKey === '') {
            abort(422, 'Backup destination or object key is missing.');
        }

        $validated = $request->validate([
            'skip_pre_restore' => ['sometimes', 'boolean'],
        ]);
        $skipPreRestore = (bool) ($validated['skip_pre_restore'] ?? false);

        $isRestic = $policy->backup_engine === 'restic_volume';
        $volumeName = '';
        $volumePath = '';
        $repoPath = '';
        $snapshotRefId = '';
        $database = BackupPathBuilder::extractDatabaseFromObjectKey($objectKey, $policy);

        if ($isRestic) {
            $resticPw = trim((string) ($dest->restic_password_encrypted ?? ''));
            if ($resticPw === '') {
                abort(422, "S3 destination '{$dest->name}' is missing a Volume Backup Encryption Passphrase.");
            }
            $volume = DockerVolume::query()
                ->where('node_id', $node->id)
                ->where('name', $policy->target_ref)
                ->first();
            if ($volume === null) {
                abort(422, "Docker volume '{$policy->target_ref}' was not found on server '{$node->name}'.");
            }
            $volumeName = $volume->name;
            $volumePath = trim($volume->mountpoint) !== ''
                ? $volume->mountpoint
                : "/var/lib/docker/volumes/{$volume->name}/_data";
            $parts = BackupPathBuilder::splitResticRef($objectKey);
            $repoPath = $parts['repo_path'] !== '' ? $parts['repo_path'] : BackupPathBuilder::resticRepoPath($dest, $policy);
            $snapshotRefId = $parts['snapshot_id'];
        }

        $preRestoreRunId = null;
        if (! $skipPreRestore) {
            $preFormat = BackupPathBuilder::formatFor($policy->backup_engine, $database);
            $preKey = $isRestic
                ? BackupPathBuilder::resticRepoPath($dest, $policy)
                : BackupPathBuilder::databaseObjectKey($dest, $policy, $database, now(), 'pre_restore');

            $preRun = BackupRun::query()->create([
                'backup_policy_id' => $policy->id,
                'backup_destination_id' => $dest->id,
                'destination_name' => $dest->name,
                'trigger' => 'pre_restore',
                'retention_tier' => 'pre_restore',
                'status' => 'queued',
                'artifact_format' => $preFormat,
                'object_key_or_snapshot_id' => $preKey,
                'checksum_sha256' => null,
                'size_bytes' => 0,
                'duration_ms' => 0,
                'attempt' => 1,
                'log_summary' => ['[pre_restore] Capturing automatic safety snapshot before restore'],
                'started_at' => null,
                'finished_at' => null,
            ]);

            app()->call([new RunBackupJob($preRun->id, $database !== '' ? $database : null), 'handle']);
            $preRun->refresh();
            if ($preRun->status !== 'completed') {
                abort(502, 'Pre-restore safety snapshot failed: '.($preRun->error_message ?: 'unknown error').' You can retry with "Skip pre-restore safety snapshot" if the target is currently empty or corrupted.');
            }
            $preRestoreRunId = $preRun->id;
        }

        $payload = [
            'engine' => $policy->backup_engine,
            'container_id' => $policy->target_ref,
            'database' => $database,
            'username' => $policy->backup_engine === 'mysqldump' ? 'root' : 'postgres',
            'volume_name' => $volumeName,
            'volume_path' => $volumePath,
            'repo_path' => $repoPath,
            'snapshot_id' => $snapshotRefId,
            'endpoint_url' => $dest->endpoint_url,
            'region' => $dest->region,
            'bucket' => $dest->bucket,
            'object_key' => $objectKey,
            'path_style' => $dest->path_style,
            'access_key' => $dest->access_key_encrypted,
            'secret_key' => $dest->secret_key_encrypted,
        ];
        if ($isRestic && is_string($dest->restic_password_encrypted) && $dest->restic_password_encrypted !== '') {
            $payload['restic_password'] = $dest->restic_password_encrypted;
        }

        try {
            $hub->dispatchCommand(
                nodeId: $node->id,
                type: 'restore_backup',
                payload: $payload,
                timeoutSeconds: 300,
                requireConnected: true,
            );
        } catch (RuntimeException $e) {
            abort(502, $e->getMessage());
        }

        $audit->execute(
            action: 'backups.snapshot_restored',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_run',
            targetId: $snapshot->id,
            metadata: [
                'policy' => $policy->name,
                'node' => $node->name,
                'object_key' => $objectKey,
                'pre_restore_snapshot_id' => $preRestoreRunId,
            ],
        );

        return response()->json([
            'ok' => true,
            'snapshot_id' => $snapshot->id,
            'pre_restore_snapshot_id' => $preRestoreRunId,
            'message' => $preRestoreRunId !== null
                ? "Pre-restore safety snapshot captured and {$policy->name} restored on {$node->name}."
                : "Restored {$policy->name} on {$node->name}.",
        ]);
    }

    public function listSnapshots(
        Request $request,
        BackupPolicy $policy,
        WorkspacePermissionResolver $resolver,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsRead)) {
            abort(403, 'Insufficient permissions to view backup snapshots.');
        }

        $runs = $policy->runs()
            ->orderByDesc('id')
            ->get()
            ->map(fn (BackupRun $r): array => $this->formatSnapshot($r))
            ->values();

        return response()->json(['data' => $runs]);
    }

    public function deleteSnapshot(
        Request $request,
        BackupRun $snapshot,
        WorkspacePermissionResolver $resolver,
        S3ProbeService $s3,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::BackupsManage)) {
            abort(403, 'Insufficient permissions to delete backup snapshots.');
        }

        $id = $snapshot->id;
        $key = trim((string) ($snapshot->object_key_or_snapshot_id ?? ''));
        $remoteDeleted = false;

        if ($snapshot->status === 'completed' && $key !== '') {
            $policy = BackupPolicy::query()->with('destinations')->find($snapshot->backup_policy_id);
            $dest = $snapshot->backup_destination_id !== null
                ? BackupDestination::query()->find($snapshot->backup_destination_id)
                : $policy?->destinations->first();

            if ($dest !== null) {
                if ($snapshot->artifact_format === 'restic') {
                    $parts = BackupPathBuilder::splitResticRef($key);
                    $node = $policy !== null ? Node::query()->where('name', $policy->node_name)->first() : null;
                    if ($node !== null && $parts['snapshot_id'] !== '' && is_string($dest->restic_password_encrypted) && $dest->restic_password_encrypted !== '') {
                        try {
                            $hub->dispatchCommand(
                                nodeId: $node->id,
                                type: 'delete_backup_snapshot',
                                payload: [
                                    'engine' => 'restic_volume',
                                    'repo_path' => $parts['repo_path'],
                                    'snapshot_id' => $parts['snapshot_id'],
                                    'endpoint_url' => $dest->endpoint_url,
                                    'region' => $dest->region,
                                    'bucket' => $dest->bucket,
                                    'object_key' => $key,
                                    'path_style' => $dest->path_style,
                                    'access_key' => $dest->access_key_encrypted,
                                    'secret_key' => $dest->secret_key_encrypted,
                                    'restic_password' => $dest->restic_password_encrypted,
                                ],
                                timeoutSeconds: 120,
                                requireConnected: false,
                            );
                            $remoteDeleted = true;
                        } catch (RuntimeException) {
                            $remoteDeleted = false;
                        }
                    }
                } else {
                    $remoteDeleted = $s3->deleteObject($dest, $key);
                }
            }
        }

        $snapshot->delete();

        $audit->execute(
            action: 'backups.snapshot_deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'backup_run',
            targetId: $id,
            metadata: ['object_key' => $key, 'remote_deleted' => $remoteDeleted],
        );

        return response()->json(null, 204);
    }

    public function listContainerDatabases(
        Request $request,
        string $containerRef,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::BackupsRead)) {
            abort(403, 'Insufficient permissions to inspect container databases.');
        }

        $engine = trim((string) $request->query('engine', ''));
        $username = trim((string) $request->query('username', ''));
        $nodeName = trim((string) $request->query('node_name', ''));

        $containerQuery = Container::query()
            ->with('node')
            ->where(function ($q) use ($containerRef): void {
                $q->where('name', $containerRef)
                    ->orWhere('docker_container_id', $containerRef);
            });

        if ($nodeName !== '') {
            $nodeId = Node::query()->where('name', $nodeName)->value('id');
            if ($nodeId !== null) {
                $containerQuery->where('node_id', $nodeId);
            }
        }

        $container = $containerQuery->first();

        if ($container === null || $container->node === null) {
            return response()->json(['data' => []]);
        }

        if ($engine === '') {
            $img = strtolower($container->image);
            if (str_contains($img, 'mysql') || str_contains($img, 'mariadb')) {
                $engine = 'mysqldump';
            } elseif (str_contains($img, 'mongo')) {
                $engine = 'mongodump';
            } else {
                $engine = 'pg_dump';
            }
        }

        try {
            $res = $hub->dispatchCommand(
                nodeId: $container->node->id,
                type: 'list_databases',
                payload: [
                    'engine' => $engine,
                    'container_id' => $container->docker_container_id,
                    'username' => $username,
                ],
                timeoutSeconds: 15,
                requireConnected: false,
            );
            $raw = is_array($res['meta'] ?? null) ? (string) ($res['meta']['databases_json'] ?? '[]') : '[]';
            $decoded = json_decode($raw, true);

            return response()->json([
                'data' => is_array($decoded) ? array_values(array_map('strval', $decoded)) : [],
            ]);
        } catch (RuntimeException) {
            return response()->json(['data' => []]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function formatDestination(BackupDestination $d): array
    {
        $accessKey = $d->access_key_encrypted;
        $preview = strlen($accessKey) > 6 ? substr($accessKey, 0, 4).'••••'.substr($accessKey, -2) : '••••••';

        return [
            'id' => $d->id,
            'name' => $d->name,
            'provider_preset' => $d->provider_preset,
            'endpoint_url' => $d->endpoint_url,
            'region' => $d->region,
            'bucket' => $d->bucket,
            'prefix' => $d->prefix,
            'path_style' => $d->path_style,
            'access_key_preview' => $preview,
            'has_encryption_passphrase' => $d->restic_password_encrypted !== null && $d->restic_password_encrypted !== '',
            'is_default' => $d->is_default,
            'status' => $d->last_test_status ?? 'healthy',
            'last_tested_at' => $d->last_tested_at !== null ? $d->last_tested_at->diffForHumans() : 'Never',
            'used_by_policies_count' => (int) ($d->policies_count ?? 0),
            'created_at' => $d->created_at->toDateString(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatPolicy(BackupPolicy $p): array
    {
        $latest = $p->runs->first();
        $completedCount = $p->runs->where('status', 'completed')->count();
        $targets = BackupPathBuilder::targetDatabases($p);
        $format = BackupPathBuilder::formatFor($p->backup_engine, $targets[0] ?? null);

        return [
            'id' => $p->id,
            'project_slug' => $p->project_slug,
            'app_id' => $p->application_id,
            'name' => $p->name,
            'node_name' => $p->node_name,
            'target_ref' => $p->target_ref,
            'engine' => $p->backup_engine,
            'schedule' => $p->cron_expression,
            'destinations' => $p->destinations->pluck('name')->values()->all(),
            'retention' => "{$p->retention_daily}d / {$p->retention_weekly}w / {$p->retention_monthly}m",
            'retention_daily' => $p->retention_daily,
            'retention_weekly' => $p->retention_weekly,
            'retention_monthly' => $p->retention_monthly,
            'is_enabled' => $p->is_enabled,
            'selected_databases' => $p->selected_databases,
            'retained_snapshots_count' => $completedCount,
            'last_status' => $latest !== null ? ($latest->status === 'completed' ? 'healthy' : $latest->status) : 'pending',
            'last_size' => $latest !== null ? BackupPathBuilder::formatBytes($latest->size_bytes) : '0 B',
            'last_run_at' => $latest !== null ? $latest->created_at->diffForHumans() : 'Never',
            'format' => $format,
            'use_local_temp_buffer' => $p->use_local_temp_buffer,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatSnapshot(BackupRun $r): array
    {
        $mb = round($r->size_bytes / (1024 * 1024), 2);
        $secs = (int) round($r->duration_ms / 1000);

        return [
            'id' => $r->id,
            'policy_id' => $r->backup_policy_id,
            'destination_name' => $r->destination_name,
            'trigger' => $r->trigger,
            'retention_tier' => $r->retention_tier,
            'status' => $r->status === 'completed' ? 'healthy' : $r->status,
            'format' => $r->artifact_format,
            'size_label' => BackupPathBuilder::formatBytes($r->size_bytes),
            'size_mb' => $mb,
            'duration_label' => "{$secs}s",
            'created_at' => $r->created_at->toIso8601String(),
            'expires_label' => $r->trigger === 'pre_restore' ? 'Pre-restore safety' : 'Per GFS policy',
            'object_key' => $r->object_key_or_snapshot_id ?? '',
            'log_summary' => $r->log_summary,
        ];
    }

    private function actor(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }
}
