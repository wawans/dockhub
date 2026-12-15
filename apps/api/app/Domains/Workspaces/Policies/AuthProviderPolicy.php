<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Policies;

use App\Domains\Auth\Models\AuthProvider;
use App\Domains\Auth\Models\User;

final class AuthProviderPolicy
{
    public function viewAny(User $actor): bool
    {
        return $actor->is_super_admin;
    }

    public function create(User $actor): bool
    {
        return $actor->is_super_admin;
    }

    public function update(User $actor, AuthProvider $provider): bool
    {
        return $actor->is_super_admin;
    }

    public function delete(User $actor, AuthProvider $provider): bool
    {
        return $actor->is_super_admin;
    }
}
