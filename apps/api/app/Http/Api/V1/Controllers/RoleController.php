<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\WorkspaceRole;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

final class RoleController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('viewAny', [WorkspaceRole::class, $workspace]);

        $roles = WorkspaceRole::query()
            ->withCount('members')
            ->where(function ($q) use ($workspace): void {
                $q->whereNull('workspace_id');
                if ($workspace !== null) {
                    $q->orWhere('workspace_id', $workspace->id);
                }
            })
            ->orderByDesc('is_system')
            ->orderBy('name')
            ->get()
            ->map(static fn (WorkspaceRole $role): array => [
                'id' => $role->id,
                'name' => $role->name,
                'slug' => $role->slug,
                'description' => $role->description ?? '',
                'is_system' => $role->is_system,
                'permissions' => $role->permissions,
                'members_count' => (int) ($role->members_count ?? 0),
            ])
            ->values();

        return response()->json(['data' => $roles]);
    }

    public function permissions(): JsonResponse
    {
        return response()->json(['data' => Permission::grouped()]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('create', [WorkspaceRole::class, $workspace]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:500'],
            'permissions' => ['required', 'array', 'min:1'],
            'permissions.*' => ['string', Rule::in(Permission::allValues())],
        ]);

        $slug = Str::slug((string) $validated['name']);
        $role = WorkspaceRole::query()->create([
            'workspace_id' => $workspace?->id,
            'name' => trim((string) $validated['name']),
            'slug' => $slug !== '' ? $slug : 'custom-'.Str::lower(Str::random(6)),
            'description' => isset($validated['description']) ? (string) $validated['description'] : '',
            'is_system' => false,
            'permissions' => array_values(array_unique(array_map('strval', $validated['permissions']))),
        ]);

        $audit->execute(
            action: 'roles.created',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'workspace_role',
            targetId: $role->id,
            metadata: ['name' => $role->name, 'slug' => $role->slug],
        );

        return response()->json([
            'id' => $role->id,
            'name' => $role->name,
            'slug' => $role->slug,
            'description' => $role->description ?? '',
            'is_system' => false,
            'permissions' => $role->permissions,
            'members_count' => 0,
        ], 201);
    }

    public function update(
        Request $request,
        WorkspaceRole $role,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('update', [$role, $workspace]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:500'],
            'permissions' => ['required', 'array', 'min:1'],
            'permissions.*' => ['string', Rule::in(Permission::allValues())],
        ]);

        $role->forceFill([
            'name' => trim((string) $validated['name']),
            'description' => isset($validated['description']) ? (string) $validated['description'] : '',
            'permissions' => array_values(array_unique(array_map('strval', $validated['permissions']))),
        ])->save();

        if ($workspace !== null) {
            $resolver->forgetForWorkspace($workspace->id);
        }

        $audit->execute(
            action: 'roles.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'workspace_role',
            targetId: $role->id,
            metadata: ['name' => $role->name],
        );

        return response()->json([
            'id' => $role->id,
            'name' => $role->name,
            'slug' => $role->slug,
            'description' => $role->description ?? '',
            'is_system' => $role->is_system,
            'permissions' => $role->permissions,
            'members_count' => $role->members()->count(),
        ]);
    }

    public function destroy(
        Request $request,
        WorkspaceRole $role,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('delete', [$role, $workspace]);

        if ($role->members()->exists()) {
            abort(409, 'Reassign members before deleting this role.');
        }

        $roleId = $role->id;
        $roleName = $role->name;
        $role->delete();

        if ($workspace !== null) {
            $resolver->forgetForWorkspace($workspace->id);
        }

        $audit->execute(
            action: 'roles.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'workspace_role',
            targetId: $roleId,
            metadata: ['name' => $roleName],
        );

        return response()->json(null, 204);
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
