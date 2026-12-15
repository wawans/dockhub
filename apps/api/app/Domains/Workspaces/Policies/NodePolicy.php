<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Policies;

use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\Node;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;

final class NodePolicy
{
    public function __construct(
        private readonly WorkspacePermissionResolver $resolver,
    ) {}

    public function viewAny(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::NodesRead);
    }

    public function view(User $actor, Node $node, ?Workspace $workspace): bool
    {
        if ($node->workspace_id !== null && $workspace !== null && $node->workspace_id !== $workspace->id && ! $actor->is_super_admin) {
            return false;
        }

        return $this->resolver->hasPermission($actor, $workspace, Permission::NodesRead);
    }

    public function manage(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::NodesManage);
    }
}
