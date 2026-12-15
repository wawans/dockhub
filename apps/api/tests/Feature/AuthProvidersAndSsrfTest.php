<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Auth\Actions\ResolveOAuthLoginAction;
use App\Domains\Auth\Models\AuthProvider;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Settings\Models\InstanceSetting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;

uses(RefreshDatabase::class);

it('enforces self-hosted-aware SSRF rules blocking metadata/loopback while allowing mesh and LAN IPs', function (): void {
    $guard = new SsrfGuard(['172.30.0.0/16']);

    expect(fn () => $guard->assertAllowedUrl('http://169.254.169.254/latest/meta-data/'))->toThrow(InvalidArgumentException::class);
    expect(fn () => $guard->assertAllowedUrl('http://127.0.0.1:8000/internal/traefik/config'))->toThrow(InvalidArgumentException::class);
    expect(fn () => $guard->assertAllowedUrl('http://postgres:5432'))->toThrow(InvalidArgumentException::class);
    expect(fn () => $guard->assertAllowedUrl('http://172.30.0.5:9090/healthz'))->toThrow(InvalidArgumentException::class);
    expect(fn () => $guard->assertAllowedUrl('file:///etc/passwd'))->toThrow(InvalidArgumentException::class);

    // Self-hosted Tailscale mesh & RFC1918 LAN endpoints MUST be allowed
    $guard->assertAllowedUrl('https://100.64.0.15:9000/application/o/dockhub/.well-known/openid-configuration');
    $guard->assertAllowedUrl('http://192.168.10.20:8080/realms/main/.well-known/openid-configuration');
    expect(true)->toBeTrue();
});

it('manages dynamic OAuth/OIDC providers with Sudo Mode, SSRF check, and auto-register policy', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // Requires Sudo Mode
    $this->withToken($pat)->postJson('/api/v1/auth-providers', [
        'driver' => 'google',
        'name' => 'Google Workspace',
        'client_id' => 'client-123',
        'client_secret' => 'secret-xyz',
        'is_enabled' => true,
    ])->assertStatus(423);

    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();

    // SSRF guard blocks metadata discovery URL
    $this->withToken($pat)->postJson('/api/v1/auth-providers', [
        'driver' => 'oidc',
        'name' => 'Bad OIDC',
        'discovery_url' => 'http://169.254.169.254/latest/meta-data',
        'client_id' => 'client-bad',
        'client_secret' => 'secret-bad',
    ])->assertUnprocessable()->assertJsonValidationErrors(['discovery_url']);

    // Valid provider creation succeeds and exposes only non-secret public metadata
    $created = $this->withToken($pat)->postJson('/api/v1/auth-providers', [
        'driver' => 'oidc',
        'name' => 'Authentik Mesh SSO',
        'discovery_url' => 'https://100.64.0.12/application/o/dockhub/.well-known/openid-configuration',
        'client_id' => 'dockhub-client',
        'client_secret' => 'super-secret-value',
        'allowed_domains' => ['dockhub.id'],
        'allow_auto_register' => false,
        'is_enabled' => true,
    ])->assertCreated();

    expect($created->json('has_client_secret'))->toBeTrue();
    expect($created->json())->not->toHaveKey('client_secret');
    expect($created->json())->not->toHaveKey('client_secret_encrypted');

    $this->getJson('/api/v1/auth/providers')
        ->assertOk()
        ->assertJsonCount(1, 'data')
        ->assertJsonPath('data.0.name', 'Authentik Mesh SSO');

    $provider = AuthProvider::query()->firstOrFail();
    $oauthLogin = app(ResolveOAuthLoginAction::class);

    // Unknown user blocked when allow_auto_register = false
    expect(fn () => $oauthLogin->execute($provider, 'sub-999', 'newuser@dockhub.id', 'New User'))
        ->toThrow(RuntimeException::class, 'automatic registration is disabled');

    // Disallowed domain blocked even if auto-register enabled
    $provider->forceFill(['allow_auto_register' => true])->save();
    expect(fn () => $oauthLogin->execute($provider, 'sub-998', 'outsider@evil.com', 'Outsider'))
        ->toThrow(RuntimeException::class, 'not permitted');

    // Allowed domain auto-registers cleanly
    $registered = $oauthLogin->execute($provider, 'sub-100', 'engineer@dockhub.id', 'Engineer');
    expect($registered->email)->toBe('engineer@dockhub.id');
    expect($registered->identities()->count())->toBe(1);

    // Callback URL exposed using panel_url and browser redirect/exchange flow works end-to-end
    InstanceSetting::query()->create([
        'instance_name' => 'Dockhub',
        'panel_url' => 'https://panel.example.com',
        'hub_mesh_addr' => '100.64.0.1:9443',
        'default_mesh_provider' => 'tailscale',
        'timezone' => 'UTC',
        'sync_traefik_panel_config' => false,
    ]);

    $listRes = $this->withToken($pat)->getJson('/api/v1/auth-providers')->assertOk();
    expect($listRes->json('data.0.callback_url'))->toBe("https://panel.example.com/api/v1/auth/oauth/{$provider->id}/callback");

    $google = AuthProvider::query()->create([
        'driver' => 'google',
        'name' => 'Google',
        'client_id' => 'g-client',
        'client_secret_encrypted' => 'g-secret',
        'scopes' => 'openid email profile',
        'allowed_domains' => ['dockhub.id'],
        'allow_auto_register' => true,
        'is_enabled' => true,
    ]);

    // Browser redirect returns HTTP 302 with panel_url callback URI
    $redirectRes = $this->get("/api/v1/auth/oauth/{$google->id}/redirect");
    $redirectRes->assertRedirect();
    $loc = (string) $redirectRes->headers->get('Location');
    expect($loc)->toContain('https://accounts.google.com/o/oauth2/v2/auth');
    expect($loc)->toContain(urlencode("https://panel.example.com/api/v1/auth/oauth/{$google->id}/callback"));

    // Parse generated state and simulate browser callback -> single-use oauth_code exchange
    parse_str((string) parse_url($loc, PHP_URL_QUERY), $q);
    $state = (string) ($q['state'] ?? '');
    expect($state)->not->toBe('');

    Http::fake([
        'https://oauth2.googleapis.com/token' => Http::response(['access_token' => 'google-access-tok'], 200),
        'https://openidconnect.googleapis.com/v1/userinfo' => Http::response([
            'sub' => 'google-sub-777',
            'email' => 'oauth-user@dockhub.id',
            'name' => 'OAuth User',
        ], 200),
    ]);

    $cbRes = $this->get("/api/v1/auth/oauth/{$google->id}/callback?state={$state}&code=authcode-123");
    $cbRes->assertRedirect();
    $cbLoc = (string) $cbRes->headers->get('Location');
    expect($cbLoc)->toStartWith('https://panel.example.com/login?oauth_code=');

    parse_str((string) parse_url($cbLoc, PHP_URL_QUERY), $cbQuery);
    $oauthCode = (string) ($cbQuery['oauth_code'] ?? '');
    expect($oauthCode)->not->toBe('');

    // Single-use exchange succeeds once and rejects replay
    $this->postJson('/api/v1/auth/oauth/exchange', ['code' => $oauthCode])
        ->assertOk()
        ->assertJsonPath('user.email', 'oauth-user@dockhub.id');

    $this->postJson('/api/v1/auth/oauth/exchange', ['code' => $oauthCode])
        ->assertUnprocessable();
});

it('supports profile base64 avatars (blocking SVG), SSO account link/unlink, and Workspace CRUD', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-profile@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. Valid PNG base64 avatar persists cleanly; SVG data URI is rejected
    $tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    $this->withToken($pat)->patchJson('/api/v1/auth/profile', [
        'name' => 'Admin',
        'email' => 'admin-profile@dockhub.id',
        'avatar_url' => $tinyPng,
    ])->assertOk()->assertJsonPath('avatar_url', $tinyPng);

    $this->withToken($pat)->patchJson('/api/v1/auth/profile', [
        'name' => 'Admin',
        'email' => 'admin-profile@dockhub.id',
        'avatar_url' => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    ])->assertUnprocessable();

    // 2. Link & Unlink SSO identity from /profile
    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();
    $providerId = (string) $this->withToken($pat)->postJson('/api/v1/auth-providers', [
        'driver' => 'google',
        'name' => 'Google Link',
        'client_id' => 'g-link-client',
        'client_secret' => 'g-link-secret',
        'is_enabled' => true,
    ])->assertCreated()->json('id');

    $linkStart = $this->withToken($pat)->postJson("/api/v1/auth/oauth/{$providerId}/link")->assertOk();
    $state = (string) $linkStart->json('state');
    expect($state)->not->toBe('');

    Http::fake([
        'https://oauth2.googleapis.com/token' => Http::response(['access_token' => 'ya29.link-token'], 200),
        'https://openidconnect.googleapis.com/v1/userinfo' => Http::response([
            'sub' => 'google-sub-999',
            'email' => 'linked-google@dockhub.id',
            'name' => 'Admin Google',
        ], 200),
    ]);

    $cbRes = $this->get("/api/v1/auth/oauth/{$providerId}/callback?code=link-code&state={$state}");
    $cbRes->assertRedirect();
    expect((string) $cbRes->headers->get('Location'))->toContain('/profile?sso_linked=');

    $identities = $this->withToken($pat)->getJson('/api/v1/auth/identities')->assertOk();
    $identities->assertJsonCount(1, 'data')->assertJsonPath('data.0.email', 'linked-google@dockhub.id');
    $identityId = (string) $identities->json('data.0.id');

    $this->withToken($pat)->deleteJson("/api/v1/auth/identities/{$identityId}")->assertNoContent();
    $this->withToken($pat)->getJson('/api/v1/auth/identities')->assertOk()->assertJsonCount(0, 'data');

    // 3. Workspace Management CRUD (create, rename, delete with last-workspace guard)
    $wsList = $this->withToken($pat)->getJson('/api/v1/workspaces')->assertOk();
    $defaultWsId = (string) $wsList->json('data.0.id');

    // Cannot delete last remaining workspace
    $this->withToken($pat)->deleteJson("/api/v1/workspaces/{$defaultWsId}")->assertUnprocessable();

    $newWsId = (string) $this->withToken($pat)->postJson('/api/v1/workspaces', [
        'name' => 'Infra Team',
    ])->assertCreated()->assertJsonPath('slug', 'infra-team')->json('id');

    $this->withToken($pat)->patchJson("/api/v1/workspaces/{$newWsId}", [
        'name' => 'Platform Ops',
        'slug' => 'platform-ops',
    ])->assertOk()->assertJsonPath('name', 'Platform Ops')->assertJsonPath('slug', 'platform-ops');

    $this->withToken($pat)->deleteJson("/api/v1/workspaces/{$newWsId}")->assertNoContent();
});
