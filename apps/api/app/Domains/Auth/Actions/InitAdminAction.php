<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use Database\Seeders\SystemResourcePlansSeeder;
use Database\Seeders\SystemRolesSeeder;
use Database\Seeders\SystemTraefikMiddlewaresSeeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

/**
 * Bootstraps the first Super Admin, Default Workspace, and immutable System Roles.
 * Invoked strictly from CLI (`dockhub:init-admin` / `dockhub server init-admin`), never from a public web route.
 */
final class InitAdminAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
    ) {}

    public function execute(string $name, string $email, string $password): User
    {
        $normalizedEmail = strtolower(trim($email));
        if ($normalizedEmail === '' || strlen($password) < 8) {
            throw new RuntimeException('A valid email and password (minimum 8 characters) are required.');
        }

        if (User::query()->where('is_super_admin', true)->exists()) {
            throw new RuntimeException('A Super Admin account already exists. Use dockhub server reset-password for break-glass recovery.');
        }

        /** @var User $admin */
        $admin = DB::transaction(function () use ($name, $normalizedEmail, $password): User {
            (new SystemRolesSeeder)->run();
            (new SystemResourcePlansSeeder)->run();
            (new SystemTraefikMiddlewaresSeeder)->run();

            $user = User::query()->create([
                'name' => trim($name),
                'email' => $normalizedEmail,
                'password_hash' => Hash::make($password),
                'is_super_admin' => true,
            ]);

            $workspace = Workspace::query()->firstOrCreate(
                ['slug' => 'default'],
                [
                    'name' => 'Default Workspace',
                    'owner_user_id' => $user->id,
                    'settings' => [],
                ],
            );

            $ownerRole = WorkspaceRole::query()
                ->whereNull('workspace_id')
                ->where('slug', 'owner')
                ->firstOrFail();

            WorkspaceMember::query()->firstOrCreate(
                [
                    'workspace_id' => $workspace->id,
                    'user_id' => $user->id,
                ],
                [
                    'role_id' => $ownerRole->id,
                ],
            );

            $this->audit->execute(
                action: 'auth.admin_initialized',
                actor: $user,
                workspaceId: $workspace->id,
                targetType: 'user',
                targetId: $user->id,
                metadata: ['email' => $user->email],
                actorType: 'system',
            );

            return $user;
        });

        return $admin;
    }
}
