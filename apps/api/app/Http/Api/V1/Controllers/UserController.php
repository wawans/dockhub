<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;

final class UserController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('viewAny', [User::class, $workspace]);

        $membershipsByUser = WorkspaceMember::query()
            ->with('role')
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->get()
            ->keyBy('user_id');

        $users = User::query()
            ->orderBy('created_at')
            ->get()
            ->map(static function (User $user) use ($membershipsByUser): array {
                /** @var WorkspaceMember|null $membership */
                $membership = $membershipsByUser->get($user->id);

                return [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'avatar_url' => $user->avatar_url,
                    'role' => ($membership !== null && $membership->role !== null)
                        ? $membership->role->name
                        : ($user->is_super_admin ? 'Owner' : 'Member'),
                    'role_id' => $membership?->role_id,
                    'is_super_admin' => $user->is_super_admin,
                    'two_factor_enabled' => $user->hasTwoFactorEnabled(),
                    'last_login_at' => $user->last_login_at?->toIso8601String(),
                    'created_at' => $user->created_at->toIso8601String(),
                ];
            })
            ->values();

        return response()->json(['data' => $users]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('create', [User::class, $workspace]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:255', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8'],
            'role_id' => ['nullable', 'uuid', 'exists:workspace_roles,id'],
            'role' => ['nullable', 'string', 'max:120'],
            'is_super_admin' => ['sometimes', 'boolean'],
        ]);

        $isSuperAdmin = (bool) ($validated['is_super_admin'] ?? false);
        if ($isSuperAdmin && ! $actor->is_super_admin) {
            abort(403, 'Only Super Admins can grant Super Admin privileges.');
        }

        $role = $this->resolveRole(
            isset($validated['role_id']) ? (string) $validated['role_id'] : null,
            isset($validated['role']) ? (string) $validated['role'] : null,
            $workspace?->id,
        );

        /** @var User $created */
        $created = DB::transaction(function () use ($validated, $isSuperAdmin, $workspace, $role): User {
            $user = User::query()->create([
                'name' => trim((string) $validated['name']),
                'email' => strtolower(trim((string) $validated['email'])),
                'password_hash' => Hash::make((string) $validated['password']),
                'is_super_admin' => $isSuperAdmin,
            ]);

            if ($workspace !== null && $role !== null) {
                WorkspaceMember::query()->create([
                    'workspace_id' => $workspace->id,
                    'user_id' => $user->id,
                    'role_id' => $role->id,
                ]);
            }

            return $user;
        });

        $audit->execute(
            action: 'users.created',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'user',
            targetId: $created->id,
            metadata: ['email' => $created->email, 'is_super_admin' => $created->is_super_admin],
        );

        return response()->json([
            'id' => $created->id,
            'name' => $created->name,
            'email' => $created->email,
            'role' => $role !== null ? $role->name : 'Member',
            'role_id' => $role?->id,
            'is_super_admin' => $created->is_super_admin,
            'two_factor_enabled' => false,
            'last_login_at' => null,
            'created_at' => $created->created_at->toIso8601String(),
        ], 201);
    }

    public function update(
        Request $request,
        User $user,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('update', [$user, $workspace]);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')->ignore($user->id)],
            'password' => ['nullable', 'string', 'min:8'],
            'role_id' => ['nullable', 'uuid', 'exists:workspace_roles,id'],
            'role' => ['nullable', 'string', 'max:120'],
            'is_super_admin' => ['sometimes', 'boolean'],
        ]);

        $nextSuperAdmin = array_key_exists('is_super_admin', $validated)
            ? (bool) $validated['is_super_admin']
            : $user->is_super_admin;

        if ($nextSuperAdmin !== $user->is_super_admin && ! $actor->is_super_admin) {
            abort(403, 'Only Super Admins can modify Super Admin privileges.');
        }

        $role = $this->resolveRole(
            isset($validated['role_id']) ? (string) $validated['role_id'] : null,
            isset($validated['role']) ? (string) $validated['role'] : null,
            $workspace?->id,
        );

        DB::transaction(function () use ($user, $validated, $nextSuperAdmin, $workspace, $role, $resolver): void {
            $updates = [
                'name' => trim((string) $validated['name']),
                'email' => strtolower(trim((string) $validated['email'])),
                'is_super_admin' => $nextSuperAdmin,
            ];
            if (isset($validated['password']) && (string) $validated['password'] !== '') {
                $updates['password_hash'] = Hash::make((string) $validated['password']);
            }
            $user->forceFill($updates)->save();

            if ($workspace !== null && $role !== null) {
                WorkspaceMember::query()->updateOrCreate(
                    ['workspace_id' => $workspace->id, 'user_id' => $user->id],
                    ['role_id' => $role->id],
                );
                $resolver->forget($user->id, $workspace->id);
            }
        });

        $audit->execute(
            action: 'users.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'user',
            targetId: $user->id,
            metadata: ['email' => $user->email, 'is_super_admin' => $user->is_super_admin],
        );

        return response()->json([
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $role !== null ? $role->name : 'Member',
            'role_id' => $role?->id,
            'is_super_admin' => $user->is_super_admin,
            'two_factor_enabled' => $user->hasTwoFactorEnabled(),
            'last_login_at' => $user->last_login_at?->toIso8601String(),
        ]);
    }

    public function destroy(
        Request $request,
        User $user,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('delete', [$user, $workspace]);

        $email = $user->email;
        $userId = $user->id;
        $user->tokens()->delete();
        $user->delete();

        if ($workspace !== null) {
            $resolver->forget($userId, $workspace->id);
        }

        $audit->execute(
            action: 'users.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'user',
            targetId: $userId,
            metadata: ['email' => $email],
        );

        return response()->json(null, 204);
    }

    private function resolveRole(?string $roleId, ?string $roleNameOrSlug, ?string $workspaceId): ?WorkspaceRole
    {
        if ($roleId !== null && $roleId !== '') {
            return WorkspaceRole::query()->find($roleId);
        }

        if ($roleNameOrSlug !== null && trim($roleNameOrSlug) !== '') {
            $needle = strtolower(trim($roleNameOrSlug));

            return WorkspaceRole::query()
                ->where(function ($q) use ($workspaceId): void {
                    $q->whereNull('workspace_id');
                    if ($workspaceId !== null) {
                        $q->orWhere('workspace_id', $workspaceId);
                    }
                })
                ->where(function ($q) use ($needle): void {
                    $q->whereRaw('LOWER(slug) = ?', [$needle])
                        ->orWhereRaw('LOWER(name) = ?', [$needle]);
                })
                ->first();
        }

        return WorkspaceRole::query()->whereNull('workspace_id')->where('slug', 'developer')->first();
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
