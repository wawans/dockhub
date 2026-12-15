<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Nodes\Models\Node;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

uses(RefreshDatabase::class);

it('completes the full GitHub App Manifest registration, installation, live repository listing, real Ed25519 SSH key generation, and HMAC webhook verification', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // Generate a real temporary 2048-bit RSA keypair to exercise real RS256 App JWT signing.
    $rsaKey = openssl_pkey_new([
        'private_key_bits' => 2048,
        'private_key_type' => OPENSSL_KEYTYPE_RSA,
    ]);
    expect($rsaKey)->not->toBeFalse();
    $pemOut = '';
    openssl_pkey_export($rsaKey, $pemOut);
    expect($pemOut)->toContain('BEGIN PRIVATE KEY');

    $webhookSecret = 'whsec_test_github_998877';

    Http::fake([
        'https://api.github.com/app-manifests/gh-temp-code-123/conversions' => Http::response([
            'id' => 987654,
            'slug' => 'dockhub-wawans-ab12',
            'name' => 'dockhub-wawans-ab12',
            'html_url' => 'https://github.com/apps/dockhub-wawans-ab12',
            'client_id' => 'Iv1.testclient',
            'client_secret' => 'gh_client_secret_test',
            'webhook_secret' => $webhookSecret,
            'pem' => $pemOut,
            'owner' => ['login' => 'wawans'],
        ], 201),
        'https://api.github.com/app/installations/55443322/access_tokens' => Http::response([
            'token' => 'ghs_live_installation_token_001',
            'expires_at' => now()->addHour()->toIso8601String(),
        ], 201),
        'https://api.github.com/app/installations/55443322' => Http::response([
            'id' => 55443322,
            'account' => ['login' => 'wawans'],
            'repository_selection' => 'selected',
        ], 200),
        'https://api.github.com/app/installations*' => Http::response([
            [
                'id' => 55443322,
                'account' => ['login' => 'wawans'],
                'repository_selection' => 'selected',
            ],
        ], 200),
        'https://api.github.com/installation/repositories*' => Http::response([
            'total_count' => 2,
            'repositories' => [
                [
                    'id' => 101,
                    'name' => 'dockhub',
                    'full_name' => 'wawans/dockhub',
                    'html_url' => 'https://github.com/wawans/dockhub',
                    'clone_url' => 'https://github.com/wawans/dockhub.git',
                    'private' => true,
                    'language' => 'PHP',
                    'default_branch' => 'main',
                    'pushed_at' => '2026-12-12T01:00:00Z',
                ],
                [
                    'id' => 102,
                    'name' => 'landing-web',
                    'full_name' => 'wawans/landing-web',
                    'html_url' => 'https://github.com/wawans/landing-web',
                    'clone_url' => 'https://github.com/wawans/landing-web.git',
                    'private' => false,
                    'language' => 'TypeScript',
                    'default_branch' => 'main',
                    'pushed_at' => '2026-12-11T12:00:00Z',
                ],
            ],
        ], 200),
    ]);

    // 1. Create Personal GitHub App connection -> pending_registration + manifest payload
    $createRes = $this->withToken($pat)
        ->postJson('/api/v1/git-connections', [
            'name' => 'GitHub Wawans',
            'provider' => 'github_app',
            'is_org' => false,
        ])
        ->assertCreated()
        ->assertJsonPath('status', 'pending_registration')
        ->assertJsonPath('is_org', false);

    $connId = (string) $createRes->json('id');
    $manifestState = (string) $createRes->json('github_manifest.state');
    $manifestJson = json_decode((string) $createRes->json('github_manifest.manifest_json'), true, 512, JSON_THROW_ON_ERROR);

    expect((string) $createRes->json('github_manifest.action_url'))
        ->toStartWith('https://github.com/settings/apps/new?state=');
    expect($manifestJson['public'])->toBeFalse();
    expect($manifestJson['redirect_url'])->toEndWith('/api/v1/git-connections/github/manifest/callback');
    expect($manifestJson['setup_url'])->toEndWith('/api/v1/git-connections/github/install/callback');
    expect($manifestJson['hook_attributes']['url'])->toEndWith("/api/v1/webhooks/github/{$connId}");

    // Zero fake repos before installation completes
    $this->withToken($pat)
        ->getJson("/api/v1/git-repositories?connection_id={$connId}")
        ->assertOk()
        ->assertJsonCount(0, 'data')
        ->assertJsonPath('meta.connection_status', 'pending_registration');

    // 2. GitHub Manifest Callback converts code -> saves encrypted creds -> redirects to install URL
    $manifestCallback = $this->get("/api/v1/git-connections/github/manifest/callback?code=gh-temp-code-123&state={$manifestState}")
        ->assertRedirect();

    $installRedirectUrl = (string) $manifestCallback->headers->get('Location');
    expect($installRedirectUrl)->toStartWith('https://github.com/apps/dockhub-wawans-ab12/installations/new?state=');

    $conn = GitConnection::query()->findOrFail($connId);
    expect($conn->status)->toBe('pending_install');
    expect($conn->app_id)->toBe('987654');
    expect($conn->app_slug)->toBe('dockhub-wawans-ab12');
    expect($conn->account_or_host)->toBe('wawans');
    expect($conn->decodedCredentials()['webhook_secret'])->toBe($webhookSecret);

    // 3. GitHub Install Callback verifies installation via RS256 App JWT -> marks connected -> redirects to /settings?tab=git
    parse_str((string) parse_url($installRedirectUrl, PHP_URL_QUERY), $installQuery);
    $installState = (string) ($installQuery['state'] ?? '');
    expect($installState)->not->toBe('');

    $installCallback = $this->get("/api/v1/git-connections/github/install/callback?installation_id=55443322&setup_action=install&state={$installState}")
        ->assertRedirect();
    expect((string) $installCallback->headers->get('Location'))
        ->toContain('/settings?tab=git&github_status=connected');

    $conn->refresh();
    expect($conn->status)->toBe('connected');
    expect($conn->installation_id)->toBe('55443322');

    // 4. Live repository discovery returns ONLY real GitHub API repositories (zero stub data)
    $reposRes = $this->withToken($pat)
        ->getJson("/api/v1/git-repositories?connection_id={$connId}")
        ->assertOk()
        ->assertJsonCount(2, 'data')
        ->assertJsonPath('data.0.full_name', 'wawans/dockhub')
        ->assertJsonPath('data.0.is_private', true)
        ->assertJsonPath('data.0.framework_hint', 'laravel_preset')
        ->assertJsonPath('data.1.full_name', 'wawans/landing-web')
        ->assertJsonPath('data.1.is_private', false)
        ->assertJsonPath('data.1.framework_hint', 'railpack');

    expect($reposRes->json('data.0.is_monorepo'))->toBeFalse();

    // Assert outbound GitHub API requests carried a real RS256 JWT + Installation token
    // and never sent an empty JSON array `[]` body to POST endpoints.
    Http::assertSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), '/app-manifests/')
        && $req->method() === 'POST'
        && $req->body() === '');
    Http::assertSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), '/access_tokens')
        && $req->method() === 'POST'
        && $req->body() === ''
        && str_starts_with((string) $req->header('Authorization')[0], 'Bearer eyJ'));

    // 5. Manual Sync endpoint returns live count
    $this->withToken($pat)
        ->postJson("/api/v1/git-connections/{$connId}/sync")
        ->assertOk()
        ->assertJsonPath('connection.status', 'connected')
        ->assertJsonPath('repositories_count', 2);

    // 6. Real SSH Deploy Key generates valid OpenSSH Ed25519 key (never fake ellipsis placeholder)
    $sshRes = $this->withToken($pat)
        ->postJson('/api/v1/git-connections', [
            'name' => 'GitLab Private',
            'provider' => 'ssh_key',
            'account_or_host' => 'git@gitlab.example.com',
        ])
        ->assertCreated()
        ->assertJsonPath('status', 'connected');

    $pubKey = (string) $sshRes->json('public_key_preview');
    expect($pubKey)->toStartWith('ssh-ed25519 AAAA');
    expect($pubKey)->not->toContain('...');
    expect($pubKey)->toEndWith('dockhub-gitlab-private');

    // 7. GitHub Webhook rejects invalid signature and accepts valid HMAC-SHA256 push event
    Node::query()->create([
        'name' => 'worker-gh-01',
        'private_ip' => '100.64.0.99',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'worker-secret'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'GitHub App Demo',
        'environment' => 'production',
    ])->assertCreated();

    $this->withToken($pat)->postJson('/api/v1/projects/'.$proj->json('slug').'/applications', [
        'environment_id' => $proj->json('environments.0.id'),
        'name' => 'dockhub-web',
        'node_name' => 'worker-gh-01',
        'source_type' => 'git',
        'git_connection_id' => $connId,
        'repo' => 'wawans/dockhub',
        'branch' => 'main',
        'build_type' => 'laravel_preset',
    ])->assertCreated()->assertJsonPath('git_connection_id', $connId);

    $pushBody = json_encode([
        'ref' => 'refs/heads/main',
        'after' => 'deadbeef1234567890',
        'repository' => ['full_name' => 'wawans/dockhub'],
        'head_commit' => ['message' => 'feat: real github app webhook'],
        'commits' => [
            ['added' => [], 'modified' => ['apps/api/routes/api.php'], 'removed' => []],
        ],
    ], JSON_THROW_ON_ERROR);

    $this->call(
        method: 'POST',
        uri: "/api/v1/webhooks/github/{$connId}",
        server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_GITHUB_EVENT' => 'push',
            'HTTP_X_HUB_SIGNATURE_256' => 'sha256=invalid',
        ],
        content: $pushBody,
    )->assertStatus(401);

    $validSig = 'sha256='.hash_hmac('sha256', $pushBody, $webhookSecret);
    $this->call(
        method: 'POST',
        uri: "/api/v1/webhooks/github/{$connId}",
        server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_GITHUB_EVENT' => 'push',
            'HTTP_X_HUB_SIGNATURE_256' => $validSig,
        ],
        content: $pushBody,
    )
        ->assertCreated()
        ->assertJsonPath('triggered', 1);

    // 8. Re-issuing manifest on a pending_registration Org connection builds organization manifest URL
    $orgRes = $this->withToken($pat)
        ->postJson('/api/v1/git-connections', [
            'name' => 'Org App',
            'provider' => 'github_app',
            'account_or_host' => 'https://github.com/acme-org/',
            'is_org' => true,
        ])
        ->assertCreated()
        ->assertJsonPath('account_or_host', 'acme-org')
        ->assertJsonPath('status', 'pending_registration');

    $orgConnId = (string) $orgRes->json('id');
    $reissue = $this->withToken($pat)
        ->postJson("/api/v1/git-connections/{$orgConnId}/github/manifest")
        ->assertOk()
        ->assertJsonPath('status', 'pending_registration');

    expect((string) $reissue->json('github_manifest.action_url'))
        ->toStartWith('https://github.com/organizations/acme-org/settings/apps/new?state=');
});
