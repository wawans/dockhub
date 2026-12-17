<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerImage;
use App\Domains\Docker\Models\DockerNetwork;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class DockerInventoryController extends Controller
{
    public function listContainers(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersRead)) {
            abort(403, 'Insufficient permissions to view containers.');
        }

        $containers = Container::query()
            ->whereHas('node')
            ->with(['node:id,name,private_ip', 'resourcePlan:id,name'])
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (Container $c): array => $this->formatContainer($c))
            ->values();

        return response()->json(['data' => $containers]);
    }

    public function adoptContainer(
        Request $request,
        Container $container,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersOperate)) {
            abort(403, 'Insufficient permissions to adopt containers.');
        }

        $this->forbidSystemContainer($container, 'adopt');

        $container->forceFill([
            'managed_type' => 'adopted',
            'managed_owner' => 'Adopted Workload',
            'state' => $container->state === 'unmanaged' ? 'running' : $container->state,
            'labels' => array_merge($container->labels, ['dockhub.managed' => 'true', 'dockhub.adopted' => 'true']),
        ])->save();

        $audit->execute(
            action: 'containers.adopted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'container',
            targetId: $container->id,
            metadata: ['name' => $container->name],
        );

        $container->load(['node:id,name,private_ip', 'resourcePlan:id,name']);

        return response()->json($this->formatContainer($container));
    }

    /**
     * In-Place CPU/RAM/PIDs resource resize (applies via Docker ContainerUpdate without restarting container).
     */
    public function resizeContainer(
        Request $request,
        Container $container,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersOperate)) {
            abort(403, 'Insufficient permissions to resize containers.');
        }

        $this->forbidSystemContainer($container, 'resize');

        $validated = $request->validate([
            'resource_plan_id' => ['required', 'uuid', 'exists:resource_plans,id'],
        ]);

        $plan = ResourcePlan::query()->findOrFail((string) $validated['resource_plan_id']);

        $hub->dispatchCommand($container->node_id, 'container_resize', [
            'docker_container_id' => $container->docker_container_id,
            'cpu_millicores' => $plan->cpu_millicores ?? 0,
            'memory_mb' => $plan->memory_mb ?? 0,
            'pids_limit' => $plan->pids_limit ?? 0,
            'restart_policy' => $container->restart_policy,
        ]);

        $container->forceFill([
            'resource_plan_id' => $plan->id,
            'mem_limit_mb' => $plan->memory_mb ?? 0,
        ])->save();

        $audit->execute(
            action: 'containers.resized_in_place',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'container',
            targetId: $container->id,
            metadata: ['name' => $container->name, 'plan' => $plan->name],
        );

        $container->load(['node:id,name,private_ip', 'resourcePlan:id,name']);

        return response()->json($this->formatContainer($container));
    }

    public function updateContainer(
        Request $request,
        Container $container,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersOperate)) {
            abort(403, 'Insufficient permissions to update containers.');
        }

        $this->forbidSystemContainer($container, 'modify');

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'restart_policy' => ['required', 'in:no,always,unless-stopped,on-failure'],
            'resource_plan_id' => ['nullable', 'uuid', 'exists:resource_plans,id'],
            'env_preview' => ['sometimes', 'array'],
            'labels' => ['sometimes', 'array'],
        ]);

        $updates = [
            'name' => trim((string) $validated['name']),
            'restart_policy' => (string) $validated['restart_policy'],
            'env_preview' => is_array($validated['env_preview'] ?? null) ? $validated['env_preview'] : $container->env_preview,
            'labels' => is_array($validated['labels'] ?? null) ? $validated['labels'] : $container->labels,
        ];

        if (isset($validated['resource_plan_id'])) {
            $plan = ResourcePlan::query()->find((string) $validated['resource_plan_id']);
            if ($plan !== null) {
                $updates['resource_plan_id'] = $plan->id;
                $updates['mem_limit_mb'] = $plan->memory_mb ?? 0;
            }
        }

        $container->forceFill($updates)->save();

        $audit->execute(
            action: 'containers.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'container',
            targetId: $container->id,
            metadata: ['name' => $container->name, 'restart_policy' => $container->restart_policy],
        );

        $container->load(['node:id,name,private_ip', 'resourcePlan:id,name']);

        return response()->json($this->formatContainer($container));
    }

    public function containerAction(
        Request $request,
        Container $container,
        string $action,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersOperate)) {
            abort(403, 'Insufficient permissions to operate containers.');
        }

        $this->forbidSystemContainer($container, $action);

        if (! in_array($action, ['start', 'pause', 'unpause', 'stop', 'restart', 'remove'], true)) {
            abort(422, 'Unsupported container action.');
        }

        $hub->dispatchCommand($container->node_id, 'docker_object', [
            'object_type' => 'container',
            'action' => $action,
            'target_id' => $container->docker_container_id,
        ]);

        $name = $container->name;
        $id = $container->id;

        if ($action === 'remove') {
            $container->delete();
        } else {
            $nextState = match ($action) {
                'stop' => 'stopped',
                'pause' => 'paused',
                default => 'running',
            };
            $container->forceFill([
                'state' => $nextState,
                'cpu_pct' => $nextState === 'running' ? max(0.5, $container->cpu_pct) : 0.0,
            ])->save();
        }

        $audit->execute(
            action: "containers.{$action}",
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'container',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(['ok' => true, 'action' => $action]);
    }

    public function listVolumes(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersRead)) {
            abort(403, 'Insufficient permissions to view volumes.');
        }

        $volumes = DockerVolume::query()
            ->whereHas('node')
            ->with('node:id,name')
            ->orderBy('name')
            ->get()
            ->map(fn (DockerVolume $v): array => $this->formatVolume($v))
            ->values();

        return response()->json(['data' => $volumes]);
    }

    public function createVolume(
        Request $request,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::VolumesManage)) {
            abort(403, 'Insufficient permissions to create volumes.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'node_name' => ['required', 'string', 'max:120'],
            'driver' => ['sometimes', 'string', 'max:64'],
        ]);

        $node = Node::query()->where('name', (string) $validated['node_name'])->first();
        if ($node === null) {
            abort(422, 'Selected server node not found.');
        }

        $hub->dispatchCommand($node->id, 'docker_object', [
            'object_type' => 'volume',
            'action' => 'create',
            'target_id' => trim((string) $validated['name']),
            'options' => ['driver' => (string) ($validated['driver'] ?? 'local')],
        ]);

        $volume = DockerVolume::query()->create([
            'node_id' => $node->id,
            'name' => trim((string) $validated['name']),
            'driver' => (string) ($validated['driver'] ?? 'local'),
            'mountpoint' => '/var/lib/docker/volumes/'.trim((string) $validated['name']).'/_data',
            'size_bytes' => 0,
            'is_in_use' => false,
            'attached_containers' => [],
            'last_synced_at' => now(),
        ]);
        $volume->load('node:id,name');

        $audit->execute(
            action: 'volumes.created',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_volume',
            targetId: $volume->id,
            metadata: ['name' => $volume->name, 'node' => $node->name],
        );

        return response()->json($this->formatVolume($volume), 201);
    }

    public function deleteVolume(
        Request $request,
        DockerVolume $volume,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::VolumesManage)) {
            abort(403, 'Insufficient permissions to delete volumes.');
        }

        if ($volume->is_in_use) {
            abort(409, 'Volume is currently attached to a running container.');
        }

        $hub->dispatchCommand($volume->node_id, 'docker_object', [
            'object_type' => 'volume',
            'action' => 'remove',
            'target_id' => $volume->name,
        ]);

        $id = $volume->id;
        $name = $volume->name;
        $volume->delete();

        $audit->execute(
            action: 'volumes.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_volume',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function pruneVolumes(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::VolumesManage)) {
            abort(403, 'Insufficient permissions to prune volumes.');
        }

        $nodeName = $request->input('node_name');
        $query = DockerVolume::query()->whereHas('node')->where('is_in_use', false);
        if (is_string($nodeName) && $nodeName !== '' && $nodeName !== 'all') {
            $query->whereHas('node', fn ($q) => $q->where('name', $nodeName));
        }

        $removable = $query->get();
        $reclaimedBytes = $removable->sum('size_bytes');
        $count = $removable->count();
        DockerVolume::query()->whereIn('id', $removable->pluck('id'))->delete();

        $reclaimedMb = (int) round($reclaimedBytes / (1024 * 1024));

        $audit->execute(
            action: 'volumes.pruned',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_volume',
            metadata: ['removed_count' => $count, 'reclaimed_mb' => $reclaimedMb],
        );

        return response()->json(['removed_count' => $count, 'reclaimed_mb' => $reclaimedMb]);
    }

    public function listVolumeFiles(
        Request $request,
        DockerVolume $volume,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::VolumesBrowse)) {
            abort(403, 'Insufficient permissions to browse volume files.');
        }

        $path = $this->sanitizeRelativeVolumePath((string) $request->query('path', '/'));

        $entries = [];
        $res = $hub->dispatchCommand($volume->node_id, 'volume_list_files', [
            'mountpoint' => $volume->mountpoint,
            'path' => $path,
        ]);
        if ($res !== null && is_array($res['meta'] ?? null) && is_string($res['meta']['entries_json'] ?? null)) {
            $decoded = json_decode($res['meta']['entries_json'], true);
            if (is_array($decoded)) {
                foreach ($decoded as $idx => $e) {
                    if (! is_array($e)) {
                        continue;
                    }
                    $bytes = (int) ($e['size_bytes'] ?? 0);
                    $entries[] = [
                        'id' => "{$volume->id}-{$idx}",
                        'name' => (string) ($e['name'] ?? ''),
                        'path' => (string) ($e['path'] ?? '/'),
                        'kind' => ($e['kind'] ?? 'file') === 'dir' ? 'dir' : 'file',
                        'sizeLabel' => $bytes >= 1024 ? round($bytes / 1024, 1).' KB' : "{$bytes} B",
                        'permissions' => (string) ($e['permissions'] ?? '-rw-r--r--'),
                        'modifiedAt' => isset($e['modified_unix_ms'])
                            ? date('Y-m-d H:i', (int) floor(((int) $e['modified_unix_ms']) / 1000))
                            : 'Just now',
                    ];
                }
            }
        }

        $audit->execute(
            action: 'volumes.files_listed',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_volume',
            targetId: $volume->id,
            metadata: ['volume' => $volume->name, 'path' => $path],
        );

        return response()->json(['data' => $entries]);
    }

    public function mutateVolumeFile(
        Request $request,
        DockerVolume $volume,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::VolumesManage)) {
            abort(403, 'Insufficient permissions to modify volume files.');
        }

        $validated = $request->validate([
            'action' => ['required', 'in:mkdir,upload,rename,delete'],
            'path' => ['required', 'string', 'max:1024'],
            'name' => ['nullable', 'string', 'max:255'],
            'new_name' => ['nullable', 'string', 'max:255'],
        ]);

        $safePath = $this->sanitizeRelativeVolumePath((string) $validated['path']);
        $action = (string) $validated['action'];

        $targetPath = $safePath;
        if (isset($validated['name']) && trim((string) $validated['name']) !== '') {
            $targetPath = rtrim($safePath, '/').'/'.ltrim(trim((string) $validated['name']), '/');
        }
        $newPath = '';
        if (isset($validated['new_name']) && trim((string) $validated['new_name']) !== '') {
            $newPath = rtrim(dirname($targetPath), '/').'/'.ltrim(trim((string) $validated['new_name']), '/');
        }

        if (in_array($action, ['mkdir', 'rename', 'delete'], true)) {
            $hub->dispatchCommand($volume->node_id, 'volume_mutate_file', [
                'mountpoint' => $volume->mountpoint,
                'action' => $action,
                'path' => $targetPath,
                'new_path' => $newPath,
            ]);
        }

        $audit->execute(
            action: "volumes.file_{$action}",
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_volume',
            targetId: $volume->id,
            metadata: [
                'volume' => $volume->name,
                'path' => $safePath,
                'name' => isset($validated['name']) ? (string) $validated['name'] : null,
            ],
        );

        return response()->json(['ok' => true, 'action' => $action, 'path' => $safePath]);
    }

    private function sanitizeRelativeVolumePath(string $rawPath): string
    {
        if (str_contains($rawPath, "\0")) {
            abort(422, 'Invalid null byte in volume path.');
        }
        $normalized = str_replace('\\', '/', trim($rawPath));
        foreach (explode('/', $normalized) as $segment) {
            if ($segment === '..') {
                abort(422, 'Path traversal outside the volume root is forbidden.');
            }
        }

        return '/'.ltrim($normalized, '/');
    }

    public function listNetworks(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersRead)) {
            abort(403, 'Insufficient permissions to view networks.');
        }

        $networks = DockerNetwork::query()
            ->whereHas('node')
            ->with('node:id,name')
            ->orderBy('name')
            ->get()
            ->map(fn (DockerNetwork $n): array => $this->formatNetwork($n))
            ->values();

        return response()->json(['data' => $networks]);
    }

    public function createNetwork(
        Request $request,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NetworksManage)) {
            abort(403, 'Insufficient permissions to create networks.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'node_name' => ['required', 'string', 'max:120'],
            'driver' => ['required', 'in:bridge,macvlan,overlay'],
            'subnet' => ['nullable', 'string', 'max:64'],
            'internal_only' => ['sometimes', 'boolean'],
        ]);

        $node = Node::query()->where('name', (string) $validated['node_name'])->first();
        if ($node === null) {
            abort(422, 'Selected server node not found.');
        }

        $hub->dispatchCommand($node->id, 'docker_object', [
            'object_type' => 'network',
            'action' => 'create',
            'target_id' => trim((string) $validated['name']),
            'options' => [
                'driver' => (string) $validated['driver'],
                'subnet' => isset($validated['subnet']) ? trim((string) $validated['subnet']) : '',
                'internal_only' => ((bool) ($validated['internal_only'] ?? false)) ? 'true' : 'false',
            ],
        ]);

        $network = DockerNetwork::query()->create([
            'node_id' => $node->id,
            'docker_network_id' => Str::lower(Str::random(12)),
            'name' => trim((string) $validated['name']),
            'driver' => (string) $validated['driver'],
            'subnet' => isset($validated['subnet']) ? trim((string) $validated['subnet']) : null,
            'internal_only' => (bool) ($validated['internal_only'] ?? false),
            'is_managed' => false,
            'is_in_use' => false,
            'attached_containers' => [],
            'last_synced_at' => now(),
        ]);
        $network->load('node:id,name');

        $audit->execute(
            action: 'networks.created',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_network',
            targetId: $network->id,
            metadata: ['name' => $network->name, 'driver' => $network->driver],
        );

        return response()->json($this->formatNetwork($network), 201);
    }

    public function deleteNetwork(
        Request $request,
        DockerNetwork $network,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NetworksManage)) {
            abort(403, 'Insufficient permissions to delete networks.');
        }

        if ($network->is_in_use) {
            abort(409, 'Detach all containers before deleting this network.');
        }

        $hub->dispatchCommand($network->node_id, 'docker_object', [
            'object_type' => 'network',
            'action' => 'remove',
            'target_id' => $network->name,
        ]);

        $id = $network->id;
        $name = $network->name;
        $network->delete();

        $audit->execute(
            action: 'networks.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_network',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function attachNetworkContainer(
        Request $request,
        DockerNetwork $network,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NetworksManage)) {
            abort(403, 'Insufficient permissions to attach containers to networks.');
        }

        $validated = $request->validate(['container' => ['required', 'string', 'max:255']]);
        $containerName = trim((string) $validated['container']);

        $hub->dispatchCommand($network->node_id, 'docker_object', [
            'object_type' => 'network',
            'action' => 'connect',
            'target_id' => $network->name,
            'options' => ['container' => $containerName],
        ]);
        $attached = array_values(array_unique([...$network->attached_containers, $containerName]));

        $network->forceFill([
            'attached_containers' => $attached,
            'is_in_use' => true,
        ])->save();
        $network->load('node:id,name');

        $audit->execute(
            action: 'networks.container_attached',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_network',
            targetId: $network->id,
            metadata: ['network' => $network->name, 'container' => $containerName],
        );

        return response()->json($this->formatNetwork($network));
    }

    public function detachNetworkContainer(
        Request $request,
        DockerNetwork $network,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NetworksManage)) {
            abort(403, 'Insufficient permissions to detach containers from networks.');
        }

        $validated = $request->validate(['container' => ['required', 'string', 'max:255']]);
        $containerName = trim((string) $validated['container']);

        $hub->dispatchCommand($network->node_id, 'docker_object', [
            'object_type' => 'network',
            'action' => 'disconnect',
            'target_id' => $network->name,
            'options' => ['container' => $containerName],
        ]);
        $attached = array_values(array_filter(
            $network->attached_containers,
            static fn (string $c): bool => $c !== $containerName,
        ));

        $network->forceFill([
            'attached_containers' => $attached,
            'is_in_use' => $attached !== [],
        ])->save();
        $network->load('node:id,name');

        $audit->execute(
            action: 'networks.container_detached',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_network',
            targetId: $network->id,
            metadata: ['network' => $network->name, 'container' => $containerName],
        );

        return response()->json($this->formatNetwork($network));
    }

    public function listImages(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ContainersRead)) {
            abort(403, 'Insufficient permissions to view images.');
        }

        $images = DockerImage::query()
            ->whereHas('node')
            ->with('node:id,name')
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (DockerImage $img): array => $this->formatImage($img))
            ->values();

        return response()->json(['data' => $images]);
    }

    public function pullImage(
        Request $request,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ImagesManage)) {
            abort(403, 'Insufficient permissions to pull images.');
        }

        $validated = $request->validate([
            'node_name' => ['required', 'string', 'max:120'],
            'image_ref' => ['required', 'string', 'max:512'],
            'registry_source' => ['nullable', 'string', 'max:255'],
        ]);

        $node = Node::query()->where('name', (string) $validated['node_name'])->first();
        if ($node === null) {
            abort(422, 'Selected server node not found.');
        }

        $ref = trim((string) $validated['image_ref']);
        $hub->dispatchCommand($node->id, 'docker_object', [
            'object_type' => 'image',
            'action' => 'pull',
            'target_id' => $ref,
        ], 120);
        $colonPos = strrpos($ref, ':');
        $repo = $colonPos !== false ? substr($ref, 0, $colonPos) : $ref;
        $tag = $colonPos !== false ? substr($ref, $colonPos + 1) : 'latest';
        $sha = hash('sha256', $ref.':'.now()->toIso8601String());

        $image = DockerImage::query()->create([
            'node_id' => $node->id,
            'docker_image_id' => 'sha256:'.substr($sha, 0, 12),
            'repository' => $repo,
            'tag' => $tag !== '' ? $tag : 'latest',
            'digest' => "sha256:{$sha}",
            'size_bytes' => 128 * 1024 * 1024,
            'architecture' => $node->architecture,
            'is_in_use' => false,
            'is_dangling' => false,
            'containers_count' => 0,
            'used_by_containers' => [],
            'registry_source' => (string) ($validated['registry_source'] ?? 'Docker Hub'),
            'exposed_ports' => [],
            'layers_count' => 6,
            'created_on_host_at' => now(),
            'last_synced_at' => now(),
        ]);
        $image->load('node:id,name');

        $audit->execute(
            action: 'images.pulled',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_image',
            targetId: $image->id,
            metadata: ['image_ref' => $ref, 'node' => $node->name],
        );

        return response()->json($this->formatImage($image), 201);
    }

    public function deleteImage(
        Request $request,
        DockerImage $image,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ImagesManage)) {
            abort(403, 'Insufficient permissions to delete images.');
        }

        if ($image->is_in_use) {
            abort(409, 'Image is currently used by one or more containers.');
        }

        $id = $image->id;
        $label = "{$image->repository}:{$image->tag}";
        $image->delete();

        $audit->execute(
            action: 'images.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_image',
            targetId: $id,
            metadata: ['image' => $label],
        );

        return response()->json(null, 204);
    }

    public function pruneImages(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ImagesManage)) {
            abort(403, 'Insufficient permissions to prune images.');
        }

        $nodeName = $request->input('node_name');
        $query = DockerImage::query()->whereHas('node')->where('is_in_use', false);
        if (is_string($nodeName) && $nodeName !== '' && $nodeName !== 'all') {
            $query->whereHas('node', fn ($q) => $q->where('name', $nodeName));
        }

        $removable = $query->get();
        $reclaimedBytes = $removable->sum('size_bytes');
        $count = $removable->count();
        DockerImage::query()->whereIn('id', $removable->pluck('id'))->delete();

        $reclaimedMb = (int) round($reclaimedBytes / (1024 * 1024));

        $audit->execute(
            action: 'images.pruned',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'docker_image',
            metadata: ['removed_count' => $count, 'reclaimed_mb' => $reclaimedMb],
        );

        return response()->json(['removed_count' => $count, 'reclaimed_mb' => $reclaimedMb]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatContainer(Container $c): array
    {
        $nodeIp = $c->node !== null ? $c->node->private_ip : '100.64.0.2';
        $isSystem = $c->isSystem();

        return [
            'id' => $c->id,
            'short_id' => substr($c->docker_container_id, 0, 12),
            'name' => $c->name,
            'node_name' => $c->node !== null ? $c->node->name : 'unknown',
            'image' => $c->image,
            'managed' => $isSystem || $c->managed_type !== null,
            'is_system' => $isSystem,
            'managed_owner' => $isSystem ? 'Control Plane' : $c->managed_owner,
            'state' => $c->state,
            'plan_name' => $c->resourcePlan !== null ? $c->resourcePlan->name : 'Unassigned',
            'cpu_pct' => round($c->cpu_pct, 1),
            'mem_mb' => $c->mem_mb,
            'mem_limit_mb' => $c->mem_limit_mb,
            'disk_mb' => (int) round($c->disk_usage_bytes / (1024 * 1024)),
            'bound_port' => $c->bound_tailnet_port !== null ? "{$nodeIp}:{$c->bound_tailnet_port}" : null,
            'restart_policy' => $c->restart_policy,
            'ports' => $c->ports,
            'mounts' => $c->mounts,
            'networks' => $c->networks,
            'env_preview' => $c->env_preview,
            'labels' => $c->labels,
            'created_at' => $c->created_at->toIso8601String(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatVolume(DockerVolume $v): array
    {
        return [
            'id' => $v->id,
            'name' => $v->name,
            'node_name' => $v->node !== null ? $v->node->name : 'unknown',
            'driver' => $v->driver,
            'size_bytes' => $v->size_bytes,
            'size_mb' => (int) round($v->size_bytes / (1024 * 1024)),
            'in_use' => $v->is_in_use,
            'attached_containers' => $v->attached_containers,
            'backup_enabled' => false,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatNetwork(DockerNetwork $n): array
    {
        return [
            'id' => $n->id,
            'name' => $n->name,
            'node_name' => $n->node !== null ? $n->node->name : 'unknown',
            'driver' => $n->driver,
            'subnet' => $n->subnet ?? 'auto',
            'internal_only' => $n->internal_only,
            'managed' => $n->is_managed,
            'in_use' => $n->is_in_use,
            'attached_containers' => $n->attached_containers,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatImage(DockerImage $img): array
    {
        $fullDigest = ($img->digest !== null && $img->digest !== '' && $img->digest !== '<none>')
            ? $img->digest
            : $img->docker_image_id;
        $cleanHex = str_starts_with($img->docker_image_id, 'sha256:')
            ? substr($img->docker_image_id, 7)
            : $img->docker_image_id;
        $shortId = 'sha256:'.substr($cleanHex, 0, 12);

        return [
            'id' => $img->id,
            'short_id' => $shortId,
            'repository' => $img->repository,
            'tag' => $img->tag,
            'digest' => $fullDigest,
            'node_name' => $img->node !== null ? $img->node->name : 'unknown',
            'size_mb' => (int) round($img->size_bytes / (1024 * 1024)),
            'architecture' => $img->architecture,
            'created_at' => ($img->created_on_host_at ?? $img->last_synced_at)->toIso8601String(),
            'in_use' => $img->is_in_use,
            'dangling' => $img->is_dangling,
            'used_by_containers' => $img->used_by_containers,
            'registry_source' => $img->registry_source,
            'exposed_ports' => $img->exposed_ports,
            'layers_count' => $img->layers_count,
        ];
    }

    private function forbidSystemContainer(Container $container, string $verb): void
    {
        if ($container->isSystem()) {
            abort(403, "Dockhub control plane container '{$container->name}' is protected and cannot be modified ({$verb}). Manage control plane services from the host CLI instead.");
        }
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
