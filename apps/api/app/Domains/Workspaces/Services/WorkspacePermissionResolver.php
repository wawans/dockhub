<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Services;

use App\Domains\Auth\Models\User;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use Illuminate\Support\Facades\Cache;

/**
 * Resolves and caches per-workspace RBAC permissions in Redis (`user_id:workspace_id`).
 */
final class WorkspacePermissionResolver
{
    private const TTL_SECONDS = 600;

    /**
     * @return list<string>
     */
    public function permissionsFor(User $user, ?Workspace $workspace): array
    {
        if ($user->is_super_admin) {
            return [Permission::All->value];
        }

        if ($workspace === null) {
            return [];
        }

        $key = $this->cacheKey($user->id, $workspace->id);

        /** @var list<string> $cached */
        $cached = Cache::remember($key, self::TTL_SECONDS, function () use ($user, $workspace): array {
            $membership = WorkspaceMember::query()
                ->with('role')
                ->where('workspace_id', $workspace->id)
                ->where('user_id', $user->id)
                ->first();

            if ($membership === null || $membership->role === null) {
                return [];
            }

            /** @var list<string> $perms */
            $perms = array_values(array_map('strval', $membership->role->permissions));

            return $perms;
        });

        return $cached;
    }

    public function hasPermission(User $user, ?Workspace $workspace, Permission $permission): bool
    {
        if ($user->is_super_admin) {
            return true;
        }

        $permissions = $this->permissionsFor($user, $workspace);

        return in_array(Permission::All->value, $permissions, true)
            || in_array($permission->value, $permissions, true);
    }

    public function forget(string $userId, string $workspaceId): void
    {
        Cache::forget($this->cacheKey($userId, $workspaceId));
    }

    public function forgetForWorkspace(string $workspaceId): void
    {
        $userIds = WorkspaceMember::query()
            ->where('workspace_id', $workspaceId)
            ->pluck('user_id');

        foreach ($userIds as $userId) {
            Cache::forget($this->cacheKey((string) $userId, $workspaceId));
        }
    }

    public function resolveActiveWorkspace(User $user, ?string $requestedWorkspaceId = null): ?Workspace
    {
        if ($requestedWorkspaceId !== null && $requestedWorkspaceId !== '') {
            if ($user->is_super_admin) {
                return Workspace::query()->find($requestedWorkspaceId);
            }

            return $user->workspaces()->where('workspaces.id', $requestedWorkspaceId)->first();
        }

        $first = $user->workspaces()->orderBy('workspaces.created_at')->first();
        if ($first !== null) {
            return $first;
        }

        if ($user->is_super_admin) {
            return Workspace::query()->orderBy('created_at')->first();
        }

        return null;
    }

    private function cacheKey(string $userId, string $workspaceId): string
    {
        return "dockhub:rbac:{$userId}:{$workspaceId}";
    }
}
