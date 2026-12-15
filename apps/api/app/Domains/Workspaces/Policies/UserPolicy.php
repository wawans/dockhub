<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Policies;

use App\Domains\Auth\Models\User;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;

final class UserPolicy
{
    public function __construct(
        private readonly WorkspacePermissionResolver $resolver,
    ) {}

    public function viewAny(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::UsersRead);
    }

    public function create(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::UsersManage);
    }

    public function update(User $actor, User $target, ?Workspace $workspace): bool
    {
        if ($target->is_super_admin && ! $actor->is_super_admin) {
            return false;
        }

        return $this->resolver->hasPermission($actor, $workspace, Permission::UsersManage);
    }

    public function delete(User $actor, User $target, ?Workspace $workspace): bool
    {
        if ($actor->id === $target->id) {
            return false;
        }
        if ($target->is_super_admin && ! $actor->is_super_admin) {
            return false;
        }

        return $this->resolver->hasPermission($actor, $workspace, Permission::UsersManage);
    }
}
