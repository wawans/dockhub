<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\AuthProvider;
use App\Domains\Auth\Models\User;
use App\Domains\Auth\Models\UserIdentity;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Resolves an OAuth/OIDC login identity against Dockhub users.
 * Enforces `allowed_domains` and `allow_auto_register` (default false).
 */
final class ResolveOAuthLoginAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
    ) {}

    public function execute(
        AuthProvider $provider,
        string $subject,
        string $email,
        string $name,
        ?string $avatarUrl = null,
    ): User {
        if (! $provider->is_enabled) {
            throw new RuntimeException('This authentication provider is currently disabled.');
        }

        $normalizedEmail = strtolower(trim($email));
        $domain = substr(strrchr($normalizedEmail, '@') ?: '', 1);
        $allowedDomains = array_values(array_filter(array_map(
            static fn (string $d): string => strtolower(trim($d)),
            $provider->allowed_domains,
        )));

        if ($allowedDomains !== [] && ! in_array($domain, $allowedDomains, true)) {
            throw new RuntimeException("Email domain \"{$domain}\" is not permitted for this SSO provider.");
        }

        /** @var User $user */
        $user = DB::transaction(function () use ($provider, $subject, $normalizedEmail, $name, $avatarUrl): User {
            $identity = UserIdentity::query()
                ->where('auth_provider_id', $provider->id)
                ->where('provider_subject', $subject)
                ->first();

            if ($identity !== null && $identity->user !== null) {
                $identity->forceFill([
                    'email' => $normalizedEmail,
                    'avatar_url' => $avatarUrl,
                    'last_login_at' => now(),
                ])->save();

                $identity->user->forceFill(['last_login_at' => now()])->save();

                return $identity->user;
            }

            $existingUser = User::query()->where('email', $normalizedEmail)->first();
            if ($existingUser === null) {
                if (! $provider->allow_auto_register) {
                    throw new RuntimeException('Account does not exist and automatic registration is disabled for this SSO provider.');
                }

                $existingUser = User::query()->create([
                    'name' => trim($name) !== '' ? trim($name) : $normalizedEmail,
                    'email' => $normalizedEmail,
                    'avatar_url' => $avatarUrl,
                    'password_hash' => null,
                    'is_super_admin' => false,
                    'last_login_at' => now(),
                ]);

                $defaultWorkspace = Workspace::query()->orderBy('created_at')->first();
                $viewerRole = WorkspaceRole::query()
                    ->whereNull('workspace_id')
                    ->where('slug', 'viewer')
                    ->first();

                if ($defaultWorkspace !== null && $viewerRole !== null) {
                    WorkspaceMember::query()->firstOrCreate(
                        ['workspace_id' => $defaultWorkspace->id, 'user_id' => $existingUser->id],
                        ['role_id' => $viewerRole->id],
                    );
                }
            } else {
                $existingUser->forceFill(['last_login_at' => now()])->save();
            }

            UserIdentity::query()->create([
                'user_id' => $existingUser->id,
                'auth_provider_id' => $provider->id,
                'provider_subject' => $subject,
                'email' => $normalizedEmail,
                'avatar_url' => $avatarUrl,
                'last_login_at' => now(),
            ]);

            return $existingUser;
        });

        $this->audit->execute(
            action: 'auth.oauth_login',
            actor: $user,
            targetType: 'auth_provider',
            targetId: $provider->id,
            metadata: ['driver' => $provider->driver, 'provider' => $provider->name],
        );

        return $user;
    }
}
