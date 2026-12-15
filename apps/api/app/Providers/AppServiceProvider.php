<?php

declare(strict_types=1);

namespace App\Providers;

use App\Domains\Auth\Models\AuthProvider;
use App\Domains\Auth\Models\PersonalAccessToken;
use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\Node;
use App\Domains\Security\Models\AuditLog;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Workspaces\Models\WorkspaceRole;
use App\Domains\Workspaces\Policies\AuditLogPolicy;
use App\Domains\Workspaces\Policies\AuthProviderPolicy;
use App\Domains\Workspaces\Policies\NodePolicy;
use App\Domains\Workspaces\Policies\UserPolicy;
use App\Domains\Workspaces\Policies\WorkspaceRolePolicy;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\ServiceProvider;
use Laravel\Sanctum\Sanctum;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(SsrfGuard::class, function (): SsrfGuard {
            /** @var list<string> $cidrs */
            $cidrs = config('dockhub.internal_cidrs', []);

            return new SsrfGuard($cidrs);
        });
    }

    public function boot(): void
    {
        // Enforce canonical language-agnostic morph strings (zero PHP class names in PostgreSQL).
        Relation::enforceMorphMap([
            'user' => User::class,
        ]);

        Sanctum::usePersonalAccessTokenModel(PersonalAccessToken::class);

        Gate::policy(User::class, UserPolicy::class);
        Gate::policy(WorkspaceRole::class, WorkspaceRolePolicy::class);
        Gate::policy(AuthProvider::class, AuthProviderPolicy::class);
        Gate::policy(Node::class, NodePolicy::class);
        Gate::policy(AuditLog::class, AuditLogPolicy::class);
    }
}
