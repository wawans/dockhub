<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

final class WorkspaceController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $actor = $this->actor($request);

        $memberships = WorkspaceMember::query()
            ->with(['workspace', 'role'])
            ->where('user_id', $actor->id)
            ->orderBy('created_at')
            ->get();

        $rows = [];
        foreach ($memberships as $m) {
            if ($m->workspace instanceof Workspace) {
                $roleName = $m->role !== null ? $m->role->name : 'Member';
                $rows[] = $this->formatWorkspace($m->workspace, $roleName);
            }
        }

        return response()->json(['data' => $rows]);
    }

    public function store(
        Request $request,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:80', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/'],
        ]);

        $name = trim((string) $validated['name']);
        $baseSlug = isset($validated['slug']) && trim((string) $validated['slug']) !== ''
            ? strtolower(trim((string) $validated['slug']))
            : (Str::slug($name) ?: 'workspace');

        $slug = $baseSlug;
        while (Workspace::query()->withTrashed()->where('slug', $slug)->exists()) {
            $slug = $baseSlug.'-'.Str::lower(Str::random(4));
        }

        /** @var Workspace $workspace */
        $workspace = DB::transaction(function () use ($actor, $name, $slug): Workspace {
            $ws = Workspace::query()->create([
                'name' => $name,
                'slug' => $slug,
                'owner_user_id' => $actor->id,
                'settings' => [],
            ]);

            $ownerRole = WorkspaceRole::query()
                ->whereNull('workspace_id')
                ->where('slug', 'owner')
                ->first()
                ?? WorkspaceRole::query()->create([
                    'workspace_id' => $ws->id,
                    'name' => 'Owner',
                    'slug' => 'owner',
                    'description' => 'Full workspace access',
                    'is_system' => true,
                    'permissions' => [Permission::All->value],
                ]);

            WorkspaceMember::query()->create([
                'workspace_id' => $ws->id,
                'user_id' => $actor->id,
                'role_id' => $ownerRole->id,
                'joined_at' => now(),
            ]);

            return $ws;
        });

        $audit->execute(
            action: 'workspaces.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'workspace',
            targetId: $workspace->id,
            metadata: ['name' => $workspace->name, 'slug' => $workspace->slug],
        );

        return response()->json($this->formatWorkspace($workspace, 'Owner'), 201);
    }

    public function update(
        Request $request,
        Workspace $workspace,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to manage this workspace.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'slug' => [
                'sometimes',
                'string',
                'max:80',
                'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/',
                Rule::unique('workspaces', 'slug')->ignore($workspace->id),
            ],
        ]);

        $updates = ['name' => trim((string) $validated['name'])];
        if (isset($validated['slug']) && trim((string) $validated['slug']) !== '') {
            $updates['slug'] = strtolower(trim((string) $validated['slug']));
        }

        $workspace->forceFill($updates)->save();

        $membership = WorkspaceMember::query()
            ->with('role')
            ->where('workspace_id', $workspace->id)
            ->where('user_id', $actor->id)
            ->first();

        $audit->execute(
            action: 'workspaces.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'workspace',
            targetId: $workspace->id,
            metadata: ['name' => $workspace->name, 'slug' => $workspace->slug],
        );

        $roleName = $membership !== null && $membership->role !== null
            ? $membership->role->name
            : 'Owner';

        return response()->json($this->formatWorkspace($workspace, $roleName));
    }

    public function destroy(
        Request $request,
        Workspace $workspace,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        if (! $actor->is_super_admin && $workspace->owner_user_id !== $actor->id && ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to delete this workspace.');
        }

        $otherCount = WorkspaceMember::query()
            ->where('user_id', $actor->id)
            ->where('workspace_id', '!=', $workspace->id)
            ->count();
        if ($otherCount === 0) {
            abort(422, 'Cannot delete your last remaining workspace.');
        }

        $id = $workspace->id;
        $name = $workspace->name;
        $workspace->delete();

        $audit->execute(
            action: 'workspaces.deleted',
            actor: $actor,
            workspaceId: null,
            targetType: 'workspace',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatWorkspace(Workspace $ws, string $roleName): array
    {
        return [
            'id' => $ws->id,
            'name' => $ws->name,
            'slug' => $ws->slug,
            'role' => $roleName,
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
