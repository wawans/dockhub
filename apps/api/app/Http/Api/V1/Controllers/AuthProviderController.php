<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Actions\ResolveOAuthLoginAction;
use App\Domains\Auth\Models\AuthProvider;
use App\Domains\Auth\Models\User;
use App\Domains\Auth\Models\UserIdentity;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Throwable;

final class AuthProviderController extends Controller
{
    public function publicIndex(): JsonResponse
    {
        $providers = AuthProvider::query()
            ->where('is_enabled', true)
            ->orderBy('name')
            ->get()
            ->map(static fn (AuthProvider $p): array => [
                'id' => $p->id,
                'driver' => $p->driver,
                'name' => $p->name,
                'redirect_url' => app(InstanceSettingsResolver::class)->panelUrl()."/api/v1/auth/oauth/{$p->id}/redirect",
            ])
            ->values();

        return response()->json(['data' => $providers]);
    }

    public function index(Request $request): JsonResponse
    {
        $actor = $this->actor($request);
        Gate::forUser($actor)->authorize('viewAny', AuthProvider::class);

        $providers = AuthProvider::query()
            ->orderBy('created_at')
            ->get()
            ->map(fn (AuthProvider $p): array => $this->formatProvider($p))
            ->values();

        return response()->json(['data' => $providers]);
    }

    public function store(Request $request, SsrfGuard $ssrf, RecordAuditLogAction $audit): JsonResponse
    {
        $actor = $this->actor($request);
        Gate::forUser($actor)->authorize('create', AuthProvider::class);

        $validated = $request->validate([
            'driver' => ['required', 'in:google,github,oidc'],
            'name' => ['required', 'string', 'max:120'],
            'discovery_url' => ['nullable', 'url', 'max:2048'],
            'client_id' => ['required', 'string', 'max:512'],
            'client_secret' => ['required', 'string', 'max:2048'],
            'scopes' => ['nullable', 'string', 'max:512'],
            'allowed_domains' => ['sometimes', 'array'],
            'allowed_domains.*' => ['string', 'max:255'],
            'allow_auto_register' => ['sometimes', 'boolean'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        $discoveryUrl = isset($validated['discovery_url']) ? trim((string) $validated['discovery_url']) : null;
        if ($validated['driver'] === 'oidc' && ($discoveryUrl === null || $discoveryUrl === '')) {
            throw ValidationException::withMessages([
                'discovery_url' => ['Discovery URL is required for Generic OIDC providers.'],
            ]);
        }

        if ($discoveryUrl !== null && $discoveryUrl !== '') {
            try {
                $ssrf->assertAllowedUrl($discoveryUrl);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['discovery_url' => [$e->getMessage()]]);
            }
        }

        $provider = AuthProvider::query()->create([
            'driver' => (string) $validated['driver'],
            'name' => trim((string) $validated['name']),
            'discovery_url' => $discoveryUrl,
            'client_id' => trim((string) $validated['client_id']),
            'client_secret_encrypted' => (string) $validated['client_secret'],
            'scopes' => (string) ($validated['scopes'] ?? 'openid email profile'),
            'allowed_domains' => array_values(array_map('strval', $validated['allowed_domains'] ?? [])),
            'allow_auto_register' => (bool) ($validated['allow_auto_register'] ?? false),
            'is_enabled' => (bool) ($validated['is_enabled'] ?? false),
        ]);

        $audit->execute(
            action: 'auth_providers.created',
            actor: $actor,
            targetType: 'auth_provider',
            targetId: $provider->id,
            metadata: ['driver' => $provider->driver, 'name' => $provider->name],
        );

        return response()->json($this->formatProvider($provider), 201);
    }

    public function update(
        Request $request,
        AuthProvider $authProvider,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        Gate::forUser($actor)->authorize('update', $authProvider);

        $validated = $request->validate([
            'driver' => ['required', 'in:google,github,oidc'],
            'name' => ['required', 'string', 'max:120'],
            'discovery_url' => ['nullable', 'url', 'max:2048'],
            'client_id' => ['required', 'string', 'max:512'],
            'client_secret' => ['nullable', 'string', 'max:2048'],
            'scopes' => ['nullable', 'string', 'max:512'],
            'allowed_domains' => ['sometimes', 'array'],
            'allowed_domains.*' => ['string', 'max:255'],
            'allow_auto_register' => ['sometimes', 'boolean'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        $discoveryUrl = isset($validated['discovery_url']) ? trim((string) $validated['discovery_url']) : null;
        if ($discoveryUrl !== null && $discoveryUrl !== '') {
            try {
                $ssrf->assertAllowedUrl($discoveryUrl);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['discovery_url' => [$e->getMessage()]]);
            }
        }

        $updates = [
            'driver' => (string) $validated['driver'],
            'name' => trim((string) $validated['name']),
            'discovery_url' => $discoveryUrl,
            'client_id' => trim((string) $validated['client_id']),
            'scopes' => (string) ($validated['scopes'] ?? $authProvider->scopes),
            'allowed_domains' => array_values(array_map('strval', $validated['allowed_domains'] ?? $authProvider->allowed_domains)),
            'allow_auto_register' => (bool) ($validated['allow_auto_register'] ?? $authProvider->allow_auto_register),
            'is_enabled' => (bool) ($validated['is_enabled'] ?? $authProvider->is_enabled),
        ];

        if (isset($validated['client_secret']) && (string) $validated['client_secret'] !== '') {
            $updates['client_secret_encrypted'] = (string) $validated['client_secret'];
        }

        $authProvider->forceFill($updates)->save();

        $audit->execute(
            action: 'auth_providers.updated',
            actor: $actor,
            targetType: 'auth_provider',
            targetId: $authProvider->id,
            metadata: ['driver' => $authProvider->driver, 'name' => $authProvider->name],
        );

        return response()->json($this->formatProvider($authProvider));
    }

    public function destroy(
        Request $request,
        AuthProvider $authProvider,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        Gate::forUser($actor)->authorize('delete', $authProvider);

        $id = $authProvider->id;
        $name = $authProvider->name;
        $authProvider->delete();

        $audit->execute(
            action: 'auth_providers.deleted',
            actor: $actor,
            targetType: 'auth_provider',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function redirect(
        Request $request,
        AuthProvider $authProvider,
        SsrfGuard $ssrf,
        InstanceSettingsResolver $instanceSettings,
    ): JsonResponse|RedirectResponse {
        if (! $authProvider->is_enabled) {
            abort(404, 'Authentication provider is disabled.');
        }

        $panelUrl = rtrim($instanceSettings->panelUrl(), '/');
        $callback = "{$panelUrl}/api/v1/auth/oauth/{$authProvider->id}/callback";
        $state = bin2hex(random_bytes(16));
        Cache::put("dockhub:oauth_state:{$state}", $authProvider->id, 600);

        $authorizeEndpoint = match ($authProvider->driver) {
            'google' => 'https://accounts.google.com/o/oauth2/v2/auth',
            'github' => 'https://github.com/login/oauth/authorize',
            default => $this->discoverAuthorizationEndpoint($authProvider, $ssrf),
        };

        $query = http_build_query([
            'client_id' => $authProvider->client_id,
            'redirect_uri' => $callback,
            'response_type' => 'code',
            'scope' => $authProvider->scopes,
            'state' => $state,
        ]);

        $authorizationUrl = "{$authorizeEndpoint}?{$query}";

        if ($request->expectsJson()) {
            return response()->json([
                'authorization_url' => $authorizationUrl,
                'callback_url' => $callback,
                'state' => $state,
            ]);
        }

        return redirect()->away($authorizationUrl);
    }

    public function listIdentities(Request $request): JsonResponse
    {
        $actor = $this->actor($request);

        $identities = UserIdentity::query()
            ->with('provider')
            ->where('user_id', $actor->id)
            ->orderBy('created_at')
            ->get()
            ->map(static fn (UserIdentity $id): array => [
                'id' => $id->id,
                'provider_id' => $id->auth_provider_id,
                'provider_name' => $id->provider !== null ? $id->provider->name : 'Unknown Provider',
                'provider_driver' => $id->provider !== null ? $id->provider->driver : 'oidc',
                'provider_subject' => $id->provider_subject,
                'email' => $id->email,
                'last_login_at' => $id->last_login_at !== null ? $id->last_login_at->toIso8601String() : null,
            ])
            ->values();

        return response()->json([
            'data' => $identities,
            'has_password' => $actor->password_hash !== null && $actor->password_hash !== '',
        ]);
    }

    public function startLink(
        Request $request,
        AuthProvider $authProvider,
        SsrfGuard $ssrf,
        InstanceSettingsResolver $instanceSettings,
    ): JsonResponse {
        $actor = $this->actor($request);
        if (! $authProvider->is_enabled) {
            abort(404, 'Authentication provider is disabled.');
        }

        $panelUrl = rtrim($instanceSettings->panelUrl(), '/');
        $callback = "{$panelUrl}/api/v1/auth/oauth/{$authProvider->id}/callback";
        $state = bin2hex(random_bytes(16));
        Cache::put("dockhub:oauth_state:{$state}", [
            'provider_id' => $authProvider->id,
            'link_user_id' => $actor->id,
        ], 600);

        $authorizeEndpoint = match ($authProvider->driver) {
            'google' => 'https://accounts.google.com/o/oauth2/v2/auth',
            'github' => 'https://github.com/login/oauth/authorize',
            default => $this->discoverAuthorizationEndpoint($authProvider, $ssrf),
        };

        $query = http_build_query([
            'client_id' => $authProvider->client_id,
            'redirect_uri' => $callback,
            'response_type' => 'code',
            'scope' => $authProvider->scopes,
            'state' => $state,
        ]);

        return response()->json([
            'authorization_url' => "{$authorizeEndpoint}?{$query}",
            'callback_url' => $callback,
            'state' => $state,
        ]);
    }

    public function unlinkIdentity(
        Request $request,
        UserIdentity $identity,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        if ($identity->user_id !== $actor->id) {
            abort(403, 'You can only disconnect your own linked SSO accounts.');
        }

        $hasPassword = $actor->password_hash !== null && $actor->password_hash !== '';
        $remainingCount = UserIdentity::query()
            ->where('user_id', $actor->id)
            ->where('id', '!=', $identity->id)
            ->count();
        if (! $hasPassword && $remainingCount === 0) {
            abort(422, 'Cannot disconnect your only sign-in method without a local password set.');
        }

        $id = $identity->id;
        $providerId = $identity->auth_provider_id;
        $identity->delete();

        $audit->execute(
            action: 'auth.identity_unlinked',
            actor: $actor,
            targetType: 'user_identity',
            targetId: $id,
            metadata: ['provider_id' => $providerId],
        );

        return response()->json(null, 204);
    }

    public function callback(
        Request $request,
        AuthProvider $authProvider,
        SsrfGuard $ssrf,
        ResolveOAuthLoginAction $resolveLogin,
        InstanceSettingsResolver $instanceSettings,
        RecordAuditLogAction $audit,
    ): JsonResponse|RedirectResponse {
        $panelUrl = rtrim($instanceSettings->panelUrl(), '/');
        $isBrowser = ! $request->expectsJson();

        if (! $authProvider->is_enabled) {
            if ($isBrowser) {
                return redirect()->away("{$panelUrl}/login?oauth_error=".urlencode('Authentication provider is disabled.'));
            }
            abort(404, 'Authentication provider is disabled.');
        }

        $state = (string) $request->query('state', '');
        $statePayload = $state !== '' ? Cache::pull("dockhub:oauth_state:{$state}") : null;
        $expectedProviderId = null;
        $linkUserId = null;
        if (is_string($statePayload)) {
            $expectedProviderId = $statePayload;
        } elseif (is_array($statePayload)) {
            $expectedProviderId = is_string($statePayload['provider_id'] ?? null) ? $statePayload['provider_id'] : null;
            $linkUserId = is_string($statePayload['link_user_id'] ?? null) ? $statePayload['link_user_id'] : null;
        }

        $errorBase = $linkUserId !== null
            ? "{$panelUrl}/profile?sso_error="
            : "{$panelUrl}/login?oauth_error=";

        $providerError = trim((string) $request->query('error_description', $request->query('error', '')));
        if ($providerError !== '') {
            if ($isBrowser) {
                return redirect()->away($errorBase.urlencode($providerError));
            }
            abort(422, $providerError);
        }

        if ($expectedProviderId !== $authProvider->id) {
            if ($isBrowser) {
                return redirect()->away($errorBase.urlencode('Invalid or expired OAuth state parameter. Please try again.'));
            }
            abort(422, 'Invalid or expired OAuth state parameter.');
        }

        $code = trim((string) $request->query('code', ''));
        if ($code === '') {
            if ($isBrowser) {
                return redirect()->away($errorBase.urlencode('Missing OAuth authorization code.'));
            }
            abort(422, 'Missing OAuth authorization code.');
        }

        $callback = "{$panelUrl}/api/v1/auth/oauth/{$authProvider->id}/callback";

        try {
            $tokenEndpoint = match ($authProvider->driver) {
                'google' => 'https://oauth2.googleapis.com/token',
                'github' => 'https://github.com/login/oauth/access_token',
                default => $this->discoverTokenEndpoint($authProvider, $ssrf),
            };
            $ssrf->assertAllowedUrl($tokenEndpoint);

            $tokenRes = Http::timeout(8)
                ->acceptJson()
                ->asForm()
                ->post($tokenEndpoint, [
                    'client_id' => $authProvider->client_id,
                    'client_secret' => $authProvider->client_secret_encrypted,
                    'code' => $code,
                    'redirect_uri' => $callback,
                    'grant_type' => 'authorization_code',
                ]);

            if (! $tokenRes->successful() || ! is_string($tokenRes->json('access_token'))) {
                throw new InvalidArgumentException('OAuth token exchange failed.');
            }

            $accessToken = (string) $tokenRes->json('access_token');
            $userInfoUrl = match ($authProvider->driver) {
                'google' => 'https://openidconnect.googleapis.com/v1/userinfo',
                'github' => 'https://api.github.com/user',
                default => $this->discoverUserInfoEndpoint($authProvider, $ssrf),
            };
            $ssrf->assertAllowedUrl($userInfoUrl);

            $profileRes = Http::timeout(8)->acceptJson()->withToken($accessToken)->get($userInfoUrl);
            if (! $profileRes->successful()) {
                throw new InvalidArgumentException('Failed to fetch user profile from OAuth provider.');
            }

            $email = trim((string) ($profileRes->json('email') ?? ''));
            if ($email === '' && $authProvider->driver === 'github') {
                $emailsRes = Http::timeout(8)->acceptJson()->withToken($accessToken)->get('https://api.github.com/user/emails');
                if ($emailsRes->successful() && is_array($emailsRes->json())) {
                    foreach ($emailsRes->json() as $entry) {
                        if (is_array($entry) && ($entry['primary'] ?? false) === true && ($entry['verified'] ?? false) === true && is_string($entry['email'] ?? null)) {
                            $email = trim($entry['email']);
                            break;
                        }
                    }
                }
            }

            $providerUserId = (string) ($profileRes->json('sub') ?? $profileRes->json('id') ?? '');
            $name = (string) ($profileRes->json('name') ?? $profileRes->json('login') ?? 'Dockhub User');

            if ($email === '' || $providerUserId === '') {
                throw new InvalidArgumentException('OAuth provider response missing email or subject identifier.');
            }

            if ($linkUserId !== null) {
                $linkUser = User::query()->find($linkUserId);
                if ($linkUser === null) {
                    throw new InvalidArgumentException('Authenticated user account not found.');
                }

                $existing = UserIdentity::query()
                    ->where('auth_provider_id', $authProvider->id)
                    ->where('provider_subject', $providerUserId)
                    ->first();

                if ($existing !== null && $existing->user_id !== $linkUser->id) {
                    throw new InvalidArgumentException('This SSO account is already connected to another Dockhub user.');
                }

                $identity = UserIdentity::query()->updateOrCreate(
                    [
                        'auth_provider_id' => $authProvider->id,
                        'provider_subject' => $providerUserId,
                    ],
                    [
                        'user_id' => $linkUser->id,
                        'email' => strtolower($email),
                        'last_login_at' => now(),
                    ],
                );

                $audit->execute(
                    action: 'auth.identity_linked',
                    actor: $linkUser,
                    targetType: 'user_identity',
                    targetId: $identity->id,
                    metadata: ['provider_id' => $authProvider->id, 'provider_name' => $authProvider->name],
                );

                if ($isBrowser) {
                    return redirect()->away("{$panelUrl}/profile?sso_linked=".urlencode($authProvider->name));
                }

                return response()->json([
                    'linked' => true,
                    'provider_id' => $authProvider->id,
                    'email' => $identity->email,
                ]);
            }

            $user = $resolveLogin->execute($authProvider, $providerUserId, $email, $name);
            $plainToken = $user->createToken("oauth:{$authProvider->driver}")->plainTextToken;
        } catch (Throwable $e) {
            if ($isBrowser) {
                return redirect()->away($errorBase.urlencode($e->getMessage()));
            }
            abort(422, $e->getMessage());
        }

        if ($isBrowser) {
            $exchangeCode = Str::random(64);
            Cache::put("dockhub:oauth_exchange:{$exchangeCode}", [
                'token' => $plainToken,
                'user_id' => $user->id,
            ], 60);

            return redirect()->away("{$panelUrl}/login?oauth_code=".urlencode($exchangeCode));
        }

        return response()->json([
            'token' => $plainToken,
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
            ],
        ]);
    }

    public function exchangeCode(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $validated = $request->validate([
            'code' => ['required', 'string', 'min:16', 'max:255'],
        ]);

        $payload = Cache::pull('dockhub:oauth_exchange:'.trim((string) $validated['code']));
        if (! is_array($payload) || ! is_string($payload['token'] ?? null) || ! is_string($payload['user_id'] ?? null)) {
            abort(422, 'Invalid or expired OAuth sign-in code. Please try signing in again.');
        }

        $user = User::query()->find($payload['user_id']);
        if ($user === null) {
            abort(404, 'Authenticated user no longer exists.');
        }

        if ($request->hasSession()) {
            Auth::guard('web')->login($user);
            $request->session()->regenerate();
        }

        $workspace = $resolver->resolveActiveWorkspace($user, null);

        return response()->json([
            'token' => $payload['token'],
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'avatar_url' => $user->avatar_url,
                'is_super_admin' => $user->is_super_admin,
                'two_factor_enabled' => $user->two_factor_confirmed_at !== null,
                'active_workspace_id' => $workspace?->id,
            ],
        ]);
    }

    private function discoverTokenEndpoint(AuthProvider $provider, SsrfGuard $ssrf): string
    {
        $url = (string) ($provider->discovery_url ?? '');
        $ssrf->assertAllowedUrl($url);
        $res = Http::timeout(5)->withoutRedirecting()->get($url);
        $endpoint = (string) $res->json('token_endpoint', '');
        if (! $res->successful() || $endpoint === '') {
            abort(502, 'OIDC discovery document missing token_endpoint.');
        }

        return $endpoint;
    }

    private function discoverUserInfoEndpoint(AuthProvider $provider, SsrfGuard $ssrf): string
    {
        $url = (string) ($provider->discovery_url ?? '');
        $ssrf->assertAllowedUrl($url);
        $res = Http::timeout(5)->withoutRedirecting()->get($url);
        $endpoint = (string) $res->json('userinfo_endpoint', '');
        if (! $res->successful() || $endpoint === '') {
            abort(502, 'OIDC discovery document missing userinfo_endpoint.');
        }

        return $endpoint;
    }

    private function discoverAuthorizationEndpoint(AuthProvider $provider, SsrfGuard $ssrf): string
    {
        $url = (string) ($provider->discovery_url ?? '');
        $ssrf->assertAllowedUrl($url);

        $res = Http::timeout(5)->withoutRedirecting()->get($url);
        if (! $res->successful()) {
            abort(502, 'Failed to fetch OIDC discovery document.');
        }

        $endpoint = (string) $res->json('authorization_endpoint', '');
        if ($endpoint === '') {
            abort(502, 'OIDC discovery document missing authorization_endpoint.');
        }

        $ssrf->assertAllowedUrl($endpoint);

        return $endpoint;
    }

    /**
     * @return array<string, mixed>
     */
    private function formatProvider(AuthProvider $p): array
    {
        $panelUrl = rtrim(app(InstanceSettingsResolver::class)->panelUrl(), '/');

        return [
            'id' => $p->id,
            'driver' => $p->driver,
            'name' => $p->name,
            'client_id' => $p->client_id,
            'has_client_secret' => $p->client_secret_encrypted !== '',
            'discovery_url' => $p->discovery_url,
            'callback_url' => "{$panelUrl}/api/v1/auth/oauth/{$p->id}/callback",
            'scopes' => $p->scopes,
            'allowed_domains' => $p->allowed_domains,
            'allow_auto_register' => $p->allow_auto_register,
            'is_enabled' => $p->is_enabled,
        ];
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
