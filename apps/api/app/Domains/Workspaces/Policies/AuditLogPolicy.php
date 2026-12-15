<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Policies;

use App\Domains\Auth\Models\User;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;

final class AuditLogPolicy
{
    public function __construct(
        private readonly WorkspacePermissionResolver $resolver,
    ) {}

    public function viewAny(User $actor, ?Workspace $workspace): bool
    {
        return $this->resolver->hasPermission($actor, $workspace, Permission::AuditLogsRead);
    }
}
