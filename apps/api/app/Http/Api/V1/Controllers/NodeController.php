<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerImage;
use App\Domains\Docker\Models\DockerNetwork;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Actions\CreateEnrollmentTokenAction;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Models\NodeEnrollmentToken;
use App\Domains\Nodes\Models\NodeMetric;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use RuntimeException;

final class NodeController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('viewAny', [Node::class, $workspace]);

        $nodes = Node::query()
            ->when($workspace !== null && ! $actor->is_super_admin, function ($q) use ($workspace): void {
                $q->where(function ($inner) use ($workspace): void {
                    $inner->whereNull('workspace_id')->orWhere('workspace_id', $workspace->id);
                });
            })
            ->orderBy('created_at')
            ->get()
            ->map(fn (Node $node): array => $this->formatNode($node))
            ->values();

        return response()->json(['data' => $nodes]);
    }

    public function show(Request $request, Node $node, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('view', [$node, $workspace]);

        return response()->json($this->formatNode($node));
    }

    public function update(
        Request $request,
        Node $node,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        if ($request->has('name') && is_string($request->input('name'))) {
            $request->merge(['name' => trim((string) $request->input('name'))]);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'min:2', 'max:80', Rule::unique('nodes', 'name')->ignore($node->id)],
            'roles' => ['sometimes', 'array', 'min:1'],
            'roles.*' => ['in:runtime,builder'],
            'max_concurrent_builds' => ['sometimes', 'integer', 'min:1', 'max:16'],
            'enable_direct_edge' => ['sometimes', 'boolean'],
            'disk_cleanup_threshold_pct' => ['sometimes', 'integer', 'min:50', 'max:98'],
            'labels' => ['sometimes', 'array', 'max:50'],
            'labels.*' => ['string', 'max:120'],
        ]);

        $previousName = $node->name;
        $nextName = isset($validated['name']) ? trim((string) $validated['name']) : $node->name;
        $specs = $node->specs;
        if ($nextName !== $previousName && (! isset($specs['hostname']) || ! is_string($specs['hostname']) || trim($specs['hostname']) === '')) {
            $specs['hostname'] = $previousName;
        }

        $updates = [
            'name' => $nextName,
            'specs' => $specs,
            'roles' => isset($validated['roles'])
                ? array_values(array_unique(array_map('strval', $validated['roles'])))
                : $node->roles,
            'max_concurrent_builds' => isset($validated['max_concurrent_builds'])
                ? (int) $validated['max_concurrent_builds']
                : $node->max_concurrent_builds,
            'enable_direct_edge' => isset($validated['enable_direct_edge'])
                ? (bool) $validated['enable_direct_edge']
                : $node->enable_direct_edge,
            'disk_cleanup_threshold_pct' => (int) ($validated['disk_cleanup_threshold_pct'] ?? $node->disk_cleanup_threshold_pct),
        ];
        if (array_key_exists('labels', $validated) && is_array($validated['labels'])) {
            $updates['labels'] = array_values(array_unique(array_filter(
                array_map(static fn (mixed $v): string => trim((string) $v), $validated['labels']),
                static fn (string $v): bool => $v !== '',
            )));
        }

        DB::transaction(function () use ($node, $updates, $previousName, $nextName): void {
            $node->forceFill($updates)->save();
            if ($nextName !== $previousName) {
                BackupPolicy::query()
                    ->where('node_name', $previousName)
                    ->update(['node_name' => $nextName]);
            }
        });

        $auditMeta = [
            'roles' => $node->roles,
            'max_concurrent_builds' => $node->max_concurrent_builds,
        ];
        if ($nextName !== $previousName) {
            $auditMeta['previous_name'] = $previousName;
            $auditMeta['name'] = $nextName;
        }

        $audit->execute(
            action: 'nodes.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'node',
            targetId: $node->id,
            metadata: $auditMeta,
        );

        return response()->json($this->formatNode($node));
    }

    public function upgradeAgent(
        Request $request,
        Node $node,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        InstanceSettingsResolver $settings,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        $release = $settings->latestAgentRelease();
        if ($release === null) {
            return response()->json([
                'message' => 'No published agent release found on this Control Plane. Run deploy/build-agent-releases.sh first.',
            ], 422);
        }

        $arch = $node->architecture === 'arm64' ? 'arm64' : 'amd64';
        $artifact = $release['artifacts'][$arch] ?? null;
        if ($artifact === null) {
            return response()->json([
                'message' => "No published agent binary for architecture '{$arch}'.",
            ], 422);
        }

        $downloadUrl = $settings->panelUrl().'/downloads/'.$artifact['filename'];
        try {
            $res = $hub->dispatchCommand(
                nodeId: $node->id,
                type: 'upgrade_agent',
                payload: [
                    'download_url' => $downloadUrl,
                    'sha256' => $artifact['sha256'],
                    'target_version' => $release['version'],
                ],
                timeoutSeconds: 120,
                requireConnected: true,
            );
        } catch (RuntimeException $e) {
            return response()->json([
                'message' => $e->getMessage(),
            ], 502);
        }

        if ($res === null || (array_key_exists('ok', $res) && ! (bool) $res['ok'])) {
            $errMsg = is_array($res) && is_string($res['error'] ?? null) && $res['error'] !== ''
                ? $res['error']
                : "Node '{$node->name}' is offline or did not confirm the agent upgrade.";

            return response()->json([
                'message' => $errMsg,
            ], 502);
        }

        $specs = $node->specs;
        $prevVersion = is_string($specs['agent_version'] ?? null) ? $specs['agent_version'] : 'unknown';

        $audit->execute(
            action: 'nodes.agent_upgrade_triggered',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'node',
            targetId: $node->id,
            metadata: [
                'node_name' => $node->name,
                'previous_version' => $prevVersion,
                'target_version' => $release['version'],
                'architecture' => $arch,
            ],
        );

        return response()->json([
            'status' => 'upgrading',
            'node_id' => $node->id,
            'previous_version' => $prevVersion,
            'target_version' => $release['version'],
            'sha256' => $artifact['sha256'],
        ]);
    }

    public function destroy(
        Request $request,
        Node $node,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        $nodeId = $node->id;
        $nodeName = $node->name;
        $certSerial = $node->client_cert_serial;

        // Immediately invalidate node credentials, purge cached Docker inventory rows so they
        // never linger as "unknown" nodes, and record certificate revocation for dockhub-hub.
        DB::transaction(function () use ($node, $nodeId): void {
            Container::query()->where('node_id', $nodeId)->delete();
            DockerVolume::query()->where('node_id', $nodeId)->delete();
            DockerNetwork::query()->where('node_id', $nodeId)->delete();
            DockerImage::query()->where('node_id', $nodeId)->delete();

            $node->forceFill([
                'status' => 'offline',
                'agent_token_hash' => 'revoked:'.hash('sha256', $nodeId.':'.now()->toIso8601String()),
            ])->save();
            $node->delete();
        });

        if ($certSerial !== null && $certSerial !== '') {
            Cache::put("dockhub:revoked_cert:{$certSerial}", true, now()->addDays(95));
        }

        $hub->revokeNode($nodeId, $certSerial);

        $audit->execute(
            action: 'nodes.removed',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'node',
            targetId: $nodeId,
            metadata: ['name' => $nodeName, 'cert_revoked' => $certSerial !== null],
        );

        return response()->json(null, 204);
    }

    public function listEnrollmentTokens(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        $tokens = NodeEnrollmentToken::query()
            ->when($workspace !== null && ! $actor->is_super_admin, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->limit(50)
            ->get()
            ->map(static fn (NodeEnrollmentToken $t): array => [
                'id' => $t->id,
                'mesh_provider' => $t->mesh_provider,
                'preset_roles' => $t->preset_roles,
                'preset_max_concurrent_builds' => $t->preset_max_concurrent_builds,
                'reusable' => $t->max_uses === null,
                'max_uses' => $t->max_uses,
                'uses_count' => $t->uses_count,
                'usable' => $t->isUsable(),
                'revoked_at' => $t->revoked_at?->toIso8601String(),
                'expires_at' => $t->expires_at->toIso8601String(),
                'created_at' => $t->created_at?->toIso8601String(),
            ])
            ->values();

        return response()->json(['data' => $tokens]);
    }

    public function createEnrollmentToken(
        Request $request,
        WorkspacePermissionResolver $resolver,
        CreateEnrollmentTokenAction $action,
        InstanceSettingsResolver $settings,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        $validated = $request->validate([
            'mesh_provider' => ['required', 'in:tailscale,headscale,custom'],
            'roles' => ['required', 'array', 'min:1'],
            'roles.*' => ['in:runtime,builder'],
            'max_concurrent_builds' => ['sometimes', 'integer', 'min:1', 'max:16'],
            'reusable' => ['sometimes', 'boolean'],
            'ttl_minutes' => ['sometimes', 'integer', 'min:5', 'max:10080'],
        ]);

        $created = $action->execute(
            actor: $actor,
            workspaceId: $workspace?->id,
            meshProvider: (string) $validated['mesh_provider'],
            roles: array_values(array_map('strval', $validated['roles'])),
            maxConcurrentBuilds: (int) ($validated['max_concurrent_builds'] ?? 1),
            reusable: (bool) ($validated['reusable'] ?? false),
            ttlMinutes: (int) ($validated['ttl_minutes'] ?? 15),
        );

        $hubMeshAddr = $settings->hubMeshAddr();

        return response()->json([
            'id' => $created['record']->id,
            'token' => $created['plain_token'],
            'install_command' => $created['install_command'],
            'hub_mesh_addr' => $hubMeshAddr,
            'hub_is_loopback' => $settings->isLoopbackAddress($hubMeshAddr),
            'mesh_provider' => $created['record']->mesh_provider,
            'preset_roles' => $created['record']->preset_roles,
            'preset_max_concurrent_builds' => $created['record']->preset_max_concurrent_builds,
            'reusable' => $created['record']->max_uses === null,
            'expires_at' => $created['record']->expires_at->toIso8601String(),
        ], 201);
    }

    public function revokeEnrollmentToken(
        Request $request,
        NodeEnrollmentToken $token,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('manage', [Node::class, $workspace]);

        $token->forceFill(['revoked_at' => now()])->save();

        $audit->execute(
            action: 'nodes.enrollment_token_revoked',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'node_enrollment_token',
            targetId: $token->id,
        );

        return response()->json(['revoked' => true]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatNode(Node $node): array
    {
        /** @var NodeMetric|null $latestMetric */
        $latestMetric = $node->metrics()->orderByDesc('ts')->first();

        $ramUsedGb = $latestMetric !== null ? round($latestMetric->mem_used_bytes / (1024 ** 3), 2) : 0.0;
        $ramTotalGb = $latestMetric !== null ? round($latestMetric->mem_total_bytes / (1024 ** 3), 2) : 0.0;
        $diskUsedPct = ($latestMetric !== null && $latestMetric->disk_total_bytes > 0)
            ? (int) round(($latestMetric->disk_used_bytes / $latestMetric->disk_total_bytes) * 100)
            : 0;

        $specs = $node->specs;

        $containersCount = Container::query()
            ->where('node_id', $node->id)
            ->get()
            ->reject(static fn (Container $c): bool => $c->isSystem())
            ->count();
        $agentVersion = is_string($specs['agent_version'] ?? null) ? $specs['agent_version'] : 'v1.0.0-dev';
        $latestRelease = app(InstanceSettingsResolver::class)->latestAgentRelease();
        $latestAgentVersion = $latestRelease !== null ? $latestRelease['version'] : null;
        $agentUpdateAvailable = $latestAgentVersion !== null && $latestAgentVersion !== '' && $agentVersion !== $latestAgentVersion;

        return [
            'id' => $node->id,
            'name' => $node->name,
            'hostname' => is_string($specs['hostname'] ?? null) && trim($specs['hostname']) !== ''
                ? trim($specs['hostname'])
                : $node->name,
            'roles' => $node->roles,
            'max_concurrent_builds' => $node->max_concurrent_builds,
            'mesh_provider' => $node->mesh_provider,
            'private_ip' => $node->private_ip,
            'public_ip' => $node->public_ip,
            'enable_direct_edge' => $node->enable_direct_edge,
            'is_control_plane' => (bool) $node->is_control_plane,
            'architecture' => $node->architecture,
            'supports_disk_quota' => $node->supports_disk_quota,
            'disk_cleanup_threshold_pct' => $node->disk_cleanup_threshold_pct,
            'status' => $node->status,
            'cpu_pct' => $latestMetric !== null ? round($latestMetric->cpu_pct, 1) : 0.0,
            'ram_used_gb' => $ramUsedGb,
            'ram_total_gb' => $ramTotalGb,
            'disk_used_pct' => $diskUsedPct,
            'docker_version' => is_string($specs['docker_version'] ?? null) ? $specs['docker_version'] : 'unknown',
            'agent_version' => $agentVersion,
            'latest_agent_version' => $latestAgentVersion,
            'agent_update_available' => $agentUpdateAvailable,
            'uptime' => is_string($specs['uptime'] ?? null) ? $specs['uptime'] : 'just joined',
            'containers_count' => $containersCount,
            'labels' => array_values(array_map('strval', $node->labels)),
            'last_heartbeat_at' => $node->last_heartbeat_at?->toIso8601String(),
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
