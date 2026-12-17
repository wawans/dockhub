<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Jobs\DeployZotRegistryJob;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Nodes\Services\InternalCertificateAuthority;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Throwable;

final class ContainerRegistryController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));

        $registries = ContainerRegistry::query()
            ->with('managedNode:id,name,private_ip')
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('is_managed_zot')
            ->orderBy('name')
            ->get()
            ->map(fn (ContainerRegistry $r): array => $this->format($r))
            ->values();

        return response()->json(['data' => $registries]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::RegistriesManage)) {
            abort(403, 'Insufficient permissions to manage container registries.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'url' => ['nullable', 'string', 'max:2048'],
            'username' => ['nullable', 'string', 'max:255'],
            'password' => ['nullable', 'string', 'max:2048'],
            'description' => ['nullable', 'string', 'max:500'],
            'is_managed_zot' => ['sometimes', 'boolean'],
            'node_name' => ['nullable', 'string', 'max:120'],
            'port' => ['sometimes', 'integer', 'min:1024', 'max:65535'],
        ]);

        $isManagedZot = (bool) ($validated['is_managed_zot'] ?? false);
        $port = isset($validated['port']) ? (int) $validated['port'] : 5000;

        $managedNode = null;
        if ($isManagedZot) {
            $nodeName = trim((string) ($validated['node_name'] ?? ''));
            $managedNode = $nodeName !== ''
                ? Node::query()->where('name', $nodeName)->first()
                : null;

            if ($managedNode === null) {
                throw ValidationException::withMessages([
                    'node_name' => ['Please select an enrolled worker/builder server to host Managed Zot.'],
                ]);
            }

            $url = (app(InternalCertificateAuthority::class)->isAvailable() ? 'https' : 'http')."://{$managedNode->private_ip}:{$port}";
        } else {
            $url = trim((string) ($validated['url'] ?? ''));
            if ($url === '') {
                throw ValidationException::withMessages([
                    'url' => ['Registry URL is required for external registries.'],
                ]);
            }
            $checkUrl = str_contains($url, '://') ? $url : "https://{$url}";
            try {
                $ssrf->assertAllowedUrl($checkUrl);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['url' => [$e->getMessage()]]);
            }
        }

        $username = isset($validated['username']) && trim((string) $validated['username']) !== ''
            ? trim((string) $validated['username'])
            : ($isManagedZot ? 'dockhub-internal' : null);

        $password = isset($validated['password']) && (string) $validated['password'] !== ''
            ? (string) $validated['password']
            : ($isManagedZot ? Str::random(32) : null);

        $initialLogs = $managedNode !== null
            ? ['['.now()->toIso8601String()."] [queue] Queued Managed Zot deployment on {$managedNode->name} ({$managedNode->private_ip}:{$port})"]
            : null;

        $registry = ContainerRegistry::query()->create([
            'workspace_id' => $workspace->id,
            'name' => trim((string) $validated['name']),
            'registry_url' => $url,
            'username' => $username,
            'password_encrypted' => $password,
            'description' => isset($validated['description']) ? (string) $validated['description'] : '',
            'is_managed_zot' => $isManagedZot,
            'managed_node_id' => $managedNode?->id,
            'is_default_cluster_registry' => false,
            'status' => $isManagedZot ? 'deploying' : 'verified',
            'deploy_logs' => $initialLogs,
            'last_error' => null,
        ]);

        if ($isManagedZot) {
            DeployZotRegistryJob::dispatch($registry->id, $port);
        }

        $registry->refresh();
        $registry->load('managedNode:id,name,private_ip');

        $audit->execute(
            action: 'registries.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'container_registry',
            targetId: $registry->id,
            metadata: [
                'name' => $registry->name,
                'url' => $registry->registry_url,
                'is_managed_zot' => $isManagedZot,
                'node' => $managedNode?->name,
            ],
        );

        return response()->json($this->format($registry), 201);
    }

    public function redeploy(
        Request $request,
        ContainerRegistry $registry,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::RegistriesManage)) {
            abort(403, 'Insufficient permissions to manage container registries.');
        }

        if (! $registry->is_managed_zot) {
            abort(422, 'Only Managed Zot registries can be deployed to a server.');
        }

        $registry->load('managedNode:id,name,private_ip');
        $node = $registry->managedNode;
        if ($node === null) {
            abort(422, 'Assigned server node no longer exists.');
        }

        $port = (int) (parse_url($registry->registry_url, PHP_URL_PORT) ?: 5000);
        $registry->forceFill([
            'status' => 'deploying',
            'last_error' => null,
            'deploy_logs' => [
                '['.now()->toIso8601String()."] [queue] Redeploying Managed Zot on {$node->name} ({$node->private_ip}:{$port})",
            ],
        ])->save();

        DeployZotRegistryJob::dispatch($registry->id, $port);

        $audit->execute(
            action: 'registries.redeployed',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'container_registry',
            targetId: $registry->id,
            metadata: ['name' => $registry->name, 'node' => $node->name],
        );

        $registry->refresh();
        $registry->load('managedNode:id,name,private_ip');

        return response()->json($this->format($registry));
    }

    public function update(
        Request $request,
        ContainerRegistry $registry,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::RegistriesManage)) {
            abort(403, 'Insufficient permissions to manage container registries.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'url' => ['required', 'string', 'max:2048'],
            'username' => ['nullable', 'string', 'max:255'],
            'password' => ['nullable', 'string', 'max:2048'],
            'description' => ['nullable', 'string', 'max:500'],
            'is_managed_zot' => ['sometimes', 'boolean'],
            'node_name' => ['nullable', 'string', 'max:120'],
        ]);

        $url = trim((string) $validated['url']);
        $isManagedZot = (bool) ($validated['is_managed_zot'] ?? $registry->is_managed_zot);
        if (! $isManagedZot) {
            $checkUrl = str_contains($url, '://') ? $url : "https://{$url}";
            try {
                $ssrf->assertAllowedUrl($checkUrl);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['url' => [$e->getMessage()]]);
            }
        }

        $managedNode = isset($validated['node_name']) && (string) $validated['node_name'] !== ''
            ? Node::query()->where('name', (string) $validated['node_name'])->first()
            : null;

        $updates = [
            'name' => trim((string) $validated['name']),
            'registry_url' => $url,
            'username' => isset($validated['username']) ? trim((string) $validated['username']) : $registry->username,
            'description' => isset($validated['description']) ? (string) $validated['description'] : $registry->description,
            'is_managed_zot' => $isManagedZot,
            'managed_node_id' => $managedNode !== null ? $managedNode->id : $registry->managed_node_id,
        ];
        if (isset($validated['password']) && (string) $validated['password'] !== '') {
            $updates['password_encrypted'] = (string) $validated['password'];
        }

        $registry->forceFill($updates)->save();
        $registry->load('managedNode:id,name,private_ip');

        $audit->execute(
            action: 'registries.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'container_registry',
            targetId: $registry->id,
            metadata: ['name' => $registry->name],
        );

        return response()->json($this->format($registry));
    }

    public function destroy(
        Request $request,
        ContainerRegistry $registry,
        WorkspacePermissionResolver $resolver,
        HubClient $hub,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::RegistriesManage)) {
            abort(403, 'Insufficient permissions to delete container registries.');
        }

        $id = $registry->id;
        $name = $registry->name;
        $containerRemoved = false;

        if ($registry->is_managed_zot && $registry->managed_node_id !== null) {
            $targetContainer = $registry->container_name ?? $registry->container_id;
            if (is_string($targetContainer) && trim($targetContainer) !== '') {
                try {
                    $hub->dispatchCommand(
                        nodeId: $registry->managed_node_id,
                        type: 'docker_object',
                        payload: [
                            'object_type' => 'container',
                            'action' => 'remove',
                            'target_id' => trim($targetContainer),
                        ],
                        timeoutSeconds: 15,
                        requireConnected: false,
                    );
                    $containerRemoved = true;
                } catch (Throwable) {
                    // Best-effort removal when node is offline; DB record is still cleaned up.
                }
            }
        }

        $registry->delete();

        $audit->execute(
            action: 'registries.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'container_registry',
            targetId: $id,
            metadata: ['name' => $name, 'container_removed' => $containerRemoved],
        );

        return response()->json(null, 204);
    }

    /**
     * @return array<string, mixed>
     */
    private function format(ContainerRegistry $r): array
    {
        $status = trim((string) ($r->status ?? ''));
        if ($status === '') {
            $status = $r->is_managed_zot ? 'online' : 'verified';
        }

        return [
            'id' => $r->id,
            'name' => $r->name,
            'url' => $r->registry_url,
            'username' => $r->username ?? '',
            'is_managed_zot' => $r->is_managed_zot,
            'node_name' => $r->managedNode !== null ? $r->managedNode->name : null,
            'status' => $status,
            'container_name' => $r->container_name,
            'volume_name' => $r->volume_name,
            'deploy_logs' => is_array($r->deploy_logs) ? $r->deploy_logs : [],
            'last_error' => $r->last_error,
            'description' => $r->description ?? '',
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
