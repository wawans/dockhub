<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Policies;

use App\Domains\Auth\Models\User;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceRole;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;

final class WorkspaceRolePolicy
{
    public function __construct(
        private readonly WorkspacePermissionResolver $resolver,
    ) {}

    public function viewAny(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::RolesRead);
    }

    public function create(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::RolesManage);
    }

    public function update(User $actor, WorkspaceRole $role, ?Workspace $workspace): bool
    {
        if ($role->is_system) {
            return false;
        }

        return $this->resolver->hasPermission($actor, $workspace, Permission::RolesManage);
    }

    public function delete(User $actor, WorkspaceRole $role, ?Workspace $workspace): bool
    {
        if ($role->is_system) {
            return false;
        }

        return $this->resolver->hasPermission($actor, $workspace, Permission::RolesManage);
    }
}
