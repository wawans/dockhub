<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Deployments\Jobs\ExecuteDeploymentJob;
use App\Domains\Deployments\Models\Deployment;
use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Deployments\Services\ReleaseRetentionService;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Ingress\Models\ClusterDomain;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Ingress\Services\TraefikDynamicConfigBuilder;
use App\Domains\Nodes\Models\Node;
use App\Domains\Projects\Models\Application;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

uses(RefreshDatabase::class);

it('manages Git connections, monorepo watch_paths webhook filtering, builder placement, release retention with pin protection, and one-click rollback', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $builderNode = Node::query()->create([
        'name' => 'dedicated-builder-01',
        'private_ip' => '100.64.0.50',
        'roles' => ['builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'builder-secret'),
    ]);
    $runtimeNode = Node::query()->create([
        'name' => 'prod-worker-01',
        'private_ip' => '100.64.0.51',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'runtime-secret'),
    ]);

    // 1. Git Connection CRUD + zero stub repositories before installation
    $gitRes = $this->withToken($pat)
        ->postJson('/api/v1/git-connections', [
            'name' => 'Org GitHub App',
            'provider' => 'github_app',
            'account_or_host' => 'dockhub-org',
            'is_org' => true,
        ])
        ->assertCreated()
        ->assertJsonPath('status', 'pending_registration')
        ->assertJsonPath('is_org', true);
    $gitId = (string) $gitRes->json('id');
    expect((string) $gitRes->json('github_manifest.action_url'))
        ->toContain('https://github.com/organizations/dockhub-org/settings/apps/new?state=');

    $this->withToken($pat)
        ->getJson("/api/v1/git-repositories?connection_id={$gitId}")
        ->assertOk()
        ->assertJsonCount(0, 'data')
        ->assertJsonPath('meta.connection_status', 'pending_registration');

    // 2. Create monorepo Laravel Preset application (`max_retained_releases = 2`)
    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Monorepo Suite',
        'environment' => 'production',
    ])->assertCreated();
    $envId = (string) $proj->json('environments.0.id');
    $slug = (string) $proj->json('slug');

    $appRes = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'billing-api',
        'node_name' => $runtimeNode->name,
        'source_type' => 'git',
        'repo' => 'https://github.com/dockhub-org/web-platform',
        'branch' => 'main',
        'is_monorepo' => true,
        'root_directory' => 'apps/billing',
        'watch_paths' => ['packages/shared/**'],
        'build_type' => 'laravel_preset',
    ])->assertCreated();
    $appId = (string) $appRes->json('id');
    $deployHookUrl = (string) $appRes->json('advanced.deployHookUrl');
    expect($deployHookUrl)->toContain("/api/v1/webhooks/git/{$appId}?token=dh_hk_");
    parse_str((string) parse_url($deployHookUrl, PHP_URL_QUERY), $hookQuery);
    $hookToken = (string) ($hookQuery['token'] ?? '');
    expect($hookToken)->toStartWith('dh_hk_');

    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$appId}", ['max_retained_releases' => 2])
        ->assertOk();

    // 3. Deploy webhook rejects missing or invalid token (401)
    $this->postJson("/api/v1/webhooks/git/{$appId}", [
        'commit_sha' => 'unauth01',
    ])->assertUnauthorized();

    $this->withHeader('X-Dockhub-Token', 'dh_hk_wrong_token')
        ->postJson("/api/v1/webhooks/git/{$appId}", [
            'commit_sha' => 'unauth02',
        ])->assertUnauthorized();

    // Monorepo webhook ignores changes outside root_directory & watch_paths (valid token via header)
    $this->withHeader('X-Dockhub-Token', $hookToken)
        ->postJson("/api/v1/webhooks/git/{$appId}", [
            'commit_sha' => 'skip001',
            'changed_files' => ['apps/marketing/README.md'],
        ])
        ->assertStatus(202)
        ->assertJsonPath('triggered', false);

    // Matching watch_paths queues build on dedicated builder node (valid token via query param)
    $d1Res = $this->postJson("/api/v1/webhooks/git/{$appId}?token={$hookToken}", [
        'commit_sha' => 'aaa1111',
        'commit_message' => 'Shared helper update',
        'changed_files' => ['packages/shared/Money.php'],
    ])
        ->assertCreated()
        ->assertJsonPath('triggered', true)
        ->assertJsonPath('deployment.status', 'queued')
        ->assertJsonPath('deployment.build_node', $builderNode->name)
        ->assertJsonPath('deployment.target_node', $runtimeNode->name);
    $d1Id = (string) $d1Res->json('deployment.id');

    // Regenerating deploy hook rotates token hash and immediately invalidates old token
    $regenRes = $this->withToken($pat)
        ->postJson("/api/v1/applications/{$appId}/deploy-hook/regenerate")
        ->assertOk();
    $newHookUrl = (string) $regenRes->json('advanced.deployHookUrl');
    expect($newHookUrl)->toContain("/api/v1/webhooks/git/{$appId}?token=dh_hk_");
    parse_str((string) parse_url($newHookUrl, PHP_URL_QUERY), $newHookQuery);
    $newHookToken = (string) ($newHookQuery['token'] ?? '');
    expect($newHookToken)->not->toBe($hookToken);

    $this->withHeader('X-Dockhub-Token', $hookToken)
        ->postJson("/api/v1/webhooks/git/{$appId}", ['commit_sha' => 'oldtok'])
        ->assertUnauthorized();
    $this->withHeader('X-Dockhub-Token', $newHookToken)
        ->postJson("/api/v1/webhooks/git/{$appId}", [
            'commit_sha' => 'newtok01',
            'changed_files' => ['docs/unrelated.md'],
        ])
        ->assertStatus(202);

    // Pin d1 so retention policy never prunes it
    $this->withToken($pat)
        ->postJson("/api/v1/deployments/{$d1Id}/pin")
        ->assertOk()
        ->assertJsonPath('is_pinned', true);

    // Trigger d2, d3, d4, simulate completed rollouts & enforce retention (limit=2)
    $d2Id = (string) $this->withToken($pat)->postJson("/api/v1/applications/{$appId}/deploy")->assertCreated()->json('id');
    $d3Id = (string) $this->withToken($pat)->postJson("/api/v1/applications/{$appId}/deploy")->assertCreated()->json('id');
    $d4Id = (string) $this->withToken($pat)->postJson("/api/v1/applications/{$appId}/deploy")->assertCreated()->json('id');

    Deployment::query()->whereIn('id', [$d1Id, $d2Id, $d3Id, $d4Id])->update(['status' => 'running']);
    Deployment::query()->where('id', $d4Id)->update(['is_active' => true]);
    app(ReleaseRetentionService::class)->enforce(
        Application::query()->findOrFail($appId),
    );

    expect(Deployment::query()->findOrFail($d1Id)->pruned_at)->toBeNull();
    expect(Deployment::query()->findOrFail($d2Id)->pruned_at)->not->toBeNull();
    expect(Deployment::query()->findOrFail($d3Id)->pruned_at)->toBeNull();
    expect(Deployment::query()->findOrFail($d4Id)->is_active)->toBeTrue();

    // 4. Rollback to pruned release rejected (409), rollback to pinned d1 queues real ExecuteDeploymentJob (not fake active)
    $this->withToken($pat)->postJson("/api/v1/deployments/{$d2Id}/rollback")->assertStatus(409);

    $rollbackRes = $this->withToken($pat)
        ->postJson("/api/v1/deployments/{$d1Id}/rollback")
        ->assertCreated()
        ->assertJsonPath('trigger', 'rollback')
        ->assertJsonPath('commit_sha', 'aaa1111')
        ->assertJsonPath('status', 'queued')
        ->assertJsonPath('is_active', false);
    $rollbackId = (string) $rollbackRes->json('id');
    Queue::assertPushed(ExecuteDeploymentJob::class, fn (ExecuteDeploymentJob $job): bool => $job->deploymentId === $rollbackId);

    // 5. Verify Traefik skips pending domains and resolves real http://<ip>:<bound_port> + wildcard TLS
    $workspaceId = (string) Application::query()->findOrFail($appId)->workspace_id;
    ClusterDomain::query()->create([
        'workspace_id' => $workspaceId,
        'base_domain' => 'example.test',
        'is_wildcard' => true,
        'dns_provider' => 'cloudflare',
        'ssl_status' => 'active',
        'is_default' => true,
    ]);
    Domain::query()->create([
        'workspace_id' => $workspaceId,
        'application_id' => $appId,
        'target_type' => 'application',
        'target_id' => $appId,
        'target_label' => 'billing-api → pending',
        'hostname' => 'billing.example.test',
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'dns_status' => 'healthy',
        'ssl_status' => 'active',
    ]);

    $payloadPending = app(TraefikDynamicConfigBuilder::class)->buildHttpProviderPayload($workspaceId);
    expect($payloadPending['http']['routers'] ?? [])->not->toHaveKey('dockhub-billing-example-test');

    // Execute real rollback job: dispatches deploy_app with retained image_tag (no git_build_image) and flips is_active only after success
    config([
        'dockhub.hub_internal_url' => 'http://hub.internal:9444',
        'dockhub.hub_internal_secret' => 'hub-secret-test',
    ]);
    $rollbackDispatched = [];
    Http::fake([
        "http://hub.internal:9444/internal/nodes/{$runtimeNode->id}/command" => function ($request) use (&$rollbackDispatched) {
            $body = json_decode((string) $request->body(), true);
            $rollbackDispatched[] = $body;

            return Http::response([
                'ok' => true,
                'meta' => [
                    'container_id' => 'ctr-rollback-01',
                    'container_name' => 'monorepo-billing-api',
                    'bound_port' => '32123',
                    'state' => 'running',
                ],
            ], 200);
        },
    ]);

    app()->call([new ExecuteDeploymentJob($rollbackId), 'handle']);
    expect($rollbackDispatched)->toHaveCount(1);
    expect($rollbackDispatched[0]['type'] ?? null)->toBe('deploy_app');
    expect($rollbackDispatched[0]['payload']['image_ref'] ?? null)->toBe('dockhub/billing-api:aaa1111');
    expect($rollbackDispatched[0]['payload']['skip_pull'] ?? null)->toBeTrue();
    expect(Deployment::query()->findOrFail($rollbackId)->status)->toBe('running');
    expect(Deployment::query()->findOrFail($rollbackId)->is_active)->toBeTrue();
    expect(Deployment::query()->findOrFail($d4Id)->is_active)->toBeFalse();
    expect(Deployment::query()->findOrFail($d4Id)->status)->toBe('superseded');
    expect(Deployment::query()->where('target_id', $appId)->where('status', 'running')->count())->toBe(1);
    Container::query()->where('docker_container_id', 'ctr-rollback-01')->delete();

    Container::query()->create([
        'node_id' => $runtimeNode->id,
        'docker_container_id' => 'abcdef123456',
        'name' => 'dockhub-billing-api',
        'managed_type' => 'application',
        'managed_id' => $appId,
        'managed_owner' => 'billing-api',
        'image' => 'nginx:alpine',
        'state' => 'running',
        'bound_tailnet_port' => 32888,
        'last_synced_at' => now(),
    ]);

    $payloadLive = app(TraefikDynamicConfigBuilder::class)->buildHttpProviderPayload($workspaceId);
    expect($payloadLive['http']['services']['dockhub-billing-example-test-svc']['loadBalancer']['servers'][0]['url'])
        ->toBe('http://100.64.0.51:32888');
    expect($payloadLive['http']['routers']['dockhub-billing-example-test']['tls']['domains'][0]['sans'])
        ->toBe(['*.example.test']);

    // 6. Verify /install-agent.sh endpoint, node labels update, and application-scoped audit logs
    $this->get('/install-agent.sh')
        ->assertOk()
        ->assertHeader('Content-Type', 'text/x-shellscript; charset=utf-8');

    $this->withToken($pat)
        ->patchJson("/api/v1/nodes/{$runtimeNode->id}", ['labels' => ['env=prod', 'tier=web']])
        ->assertOk()
        ->assertJsonPath('labels', ['env=prod', 'tier=web']);

    $scopedEvents = $this->withToken($pat)
        ->getJson("/api/v1/audit-logs?application_id={$appId}")
        ->assertOk()
        ->json('data');
    expect(count($scopedEvents))->toBeGreaterThan(0);
    foreach ($scopedEvents as $ev) {
        expect((string) $ev['action'])->toMatch('/^(applications|deployments|domains)\./');
    }
});

it('persists build_config paths and executes git compose and git buildkit deployments via HubClient', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-git@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = (string) $admin->workspaces()->firstOrFail()->id;

    $builderNode = Node::query()->create([
        'name' => 'git-builder-01',
        'private_ip' => '100.64.0.70',
        'roles' => ['builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'builder-secret'),
    ]);
    $runtimeNode = Node::query()->create([
        'name' => 'git-runtime-01',
        'private_ip' => '100.64.0.71',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'runtime-secret'),
    ]);

    $privateKey = openssl_pkey_new([
        'private_key_bits' => 2048,
        'private_key_type' => OPENSSL_KEYTYPE_RSA,
    ]);
    expect($privateKey)->not->toBeFalse();
    $pem = '';
    openssl_pkey_export($privateKey, $pem);

    $ghConn = GitConnection::query()->create([
        'workspace_id' => $workspaceId,
        'provider' => 'github_app',
        'name' => 'Test GH App',
        'account_or_host' => 'acme-org',
        'app_id' => '99001',
        'app_slug' => 'dockhub-test-gh',
        'installation_id' => '778899',
        'credentials_encrypted' => json_encode([
            'app_id' => '99001',
            'private_key_pem' => $pem,
            'webhook_secret' => 'whsec_test',
        ], JSON_THROW_ON_ERROR),
        'status' => 'connected',
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Monitoring',
        'environment' => 'demo',
    ])->assertCreated();
    $envId = (string) $proj->json('environments.0.id');
    $slug = (string) $proj->json('slug');

    // SSRF guard blocks cloud metadata git URLs when no git_connection_id is used
    $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'ssrf-git-app',
        'node_name' => $runtimeNode->name,
        'source_type' => 'git',
        'repo' => 'http://169.254.169.254/latest/meta-data',
        'build_type' => 'compose',
    ])->assertUnprocessable();

    // 1. Git Compose app persists compose_file_path and dispatches compose_deploy with GitHub App token
    $composeAppRes = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'demo-monitor-stacks',
        'node_name' => $runtimeNode->name,
        'source_type' => 'git',
        'git_connection_id' => $ghConn->id,
        'repo' => 'acme-org/demo-monitor',
        'branch' => 'main',
        'build_type' => 'compose',
        'compose_file_path' => 'stacks/docker-compose.prod.yml',
    ])
        ->assertCreated()
        ->assertJsonPath('compose_file_path', 'stacks/docker-compose.prod.yml')
        ->assertJsonPath('git_connection_id', $ghConn->id);

    $composeAppId = (string) $composeAppRes->json('id');
    $this->withToken($pat)->patchJson("/api/v1/applications/{$composeAppId}", [
        'compose_file_path' => 'docker-compose.yml',
    ])
        ->assertOk()
        ->assertJsonPath('compose_file_path', 'docker-compose.yml');

    $depComposeId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$composeAppId}/deploy")
        ->assertCreated()
        ->json('id');

    config([
        'dockhub.hub_internal_url' => 'http://hub.internal:9444',
        'dockhub.hub_internal_secret' => 'hub-secret-test',
    ]);

    $dispatched = [];
    Http::fake([
        'https://api.github.com/app/installations/778899/access_tokens' => Http::response([
            'token' => 'ghs_live_install_token_123',
        ], 201),
        'http://hub.internal:9444/internal/nodes/*' => function ($request) use (&$dispatched) {
            $data = json_decode((string) $request->body(), true);
            $dispatched[] = [
                'url' => $request->url(),
                'type' => $data['type'] ?? '',
                'payload' => $data['payload'] ?? [],
                'raw' => (string) $request->body(),
                'timeout_seconds' => $data['timeout_seconds'] ?? null,
            ];
            if (($data['type'] ?? '') === 'git_build_image') {
                return Http::response([
                    'ok' => true,
                    'meta' => [
                        'image_tag' => $data['payload']['output_image_tag'] ?? '',
                        'image_digest' => 'sha256:built999',
                    ],
                ], 200);
            }

            return Http::response([
                'ok' => true,
                'meta' => [
                    'container_id' => 'ctr_git_123',
                    'container_name' => 'monitoring-demo-1234',
                    'bound_port' => '31234',
                    'state' => 'running',
                ],
            ], 200);
        },
    ]);

    app()->call([new ExecuteDeploymentJob($depComposeId), 'handle']);

    $freshComposeDep = Deployment::query()->findOrFail($depComposeId);
    expect($freshComposeDep->status)->toBe('running');
    expect($dispatched)->toHaveCount(1);
    expect($dispatched[0]['type'])->toBe('compose_deploy');
    expect($dispatched[0]['url'])->toContain($runtimeNode->id);
    expect($dispatched[0]['payload']['git_repo'])->toBe('https://github.com/acme-org/demo-monitor.git');
    expect($dispatched[0]['payload']['git_auth_token'])->toBe('ghs_live_install_token_123');
    expect($dispatched[0]['payload']['compose_file_path'])->toBe('docker-compose.yml');
    expect($dispatched[0]['payload']['namespace_container_names'])->toBeFalse();
    expect($dispatched[0]['payload']['secrets'])->toContain('ghs_live_install_token_123');

    // Toggle "Namespace static container names" ON in Advanced settings and confirm propagation.
    $composeAppId = (string) $freshComposeDep->target_id;
    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$composeAppId}", [
            'advanced' => ['namespaceContainerNames' => true],
        ])
        ->assertOk()
        ->assertJsonPath('advanced.namespaceContainerNames', true);

    $depComposeNsId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$composeAppId}/deploy")
        ->assertCreated()
        ->json('id');

    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($depComposeNsId), 'handle']);
    expect($dispatched)->toHaveCount(1);
    expect($dispatched[0]['type'])->toBe('compose_deploy');
    expect($dispatched[0]['payload']['namespace_container_names'])->toBeTrue();

    // 2. Git Dockerfile app with dedicated builder pushes to Private Zot and deploys to runtime
    ContainerRegistry::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Cluster Zot',
        'registry_url' => 'http://100.64.0.70:5000',
        'username' => 'zot-bot',
        'password_encrypted' => 'zot_secret_pw',
        'is_managed_zot' => true,
        'managed_node_id' => $builderNode->id,
        'is_default_cluster_registry' => true,
        'status' => 'running',
    ]);

    $dfAppRes = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'web-api',
        'node_name' => $runtimeNode->name,
        'source_type' => 'git',
        'git_connection_id' => $ghConn->id,
        'repo' => 'acme-org/web-api',
        'branch' => 'main',
        'build_type' => 'dockerfile',
        'dockerfile_path' => 'docker/Dockerfile',
        'exposed_port' => 3000,
    ])
        ->assertCreated()
        ->assertJsonPath('dockerfile_path', 'docker/Dockerfile')
        ->assertJsonPath('exposed_port', 3000);

    $depDfId = (string) $this->withToken($pat)
        ->postJson('/api/v1/applications/'.$dfAppRes->json('id').'/deploy')
        ->assertCreated()
        ->json('id');

    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($depDfId), 'handle']);

    $freshDfDep = Deployment::query()->findOrFail($depDfId);
    expect($freshDfDep->status)->toBe('running');
    expect($dispatched)->toHaveCount(2);
    expect($dispatched[0]['type'])->toBe('git_build_image');
    expect($dispatched[0]['url'])->toContain($builderNode->id);
    expect($dispatched[0]['payload']['dockerfile_path'])->toBe('docker/Dockerfile');
    expect($dispatched[0]['payload']['push_to_registry'])->toBeTrue();
    expect($dispatched[0]['payload']['output_image_tag'])->toStartWith('100.64.0.70:5000/');
    // Regression: an app without build-time env vars must send build_secrets as a JSON object ({}),
    // never as a JSON array ([]), which the Go agent cannot decode into map[string]string.
    expect($dispatched[0]['raw'])->toContain('"build_secrets":{}');
    expect($dispatched[0]['raw'])->not->toContain('"build_secrets":[]');
    // Long-running build keeps its full timeout budget (the hub clamps rather than discarding values above 300s).
    expect($dispatched[0]['timeout_seconds'])->toBe(540);
    expect($dispatched[1]['type'])->toBe('deploy_app');
    expect($dispatched[1]['url'])->toContain($runtimeNode->id);
    expect($dispatched[1]['payload']['skip_pull'])->toBeFalse();
    expect($dispatched[1]['payload']['registry_auth']['username'])->toBe('zot-bot');
    // Legacy plain-HTTP Zot gets no CA (it is only sent for managed HTTPS registries).
    expect($dispatched[1]['payload']['registry_auth']['ca_cert_pem'])->toBe('');
    // M6B-14: the configured application port is published and injected as PORT for Dockhub-built apps.
    expect($dispatched[1]['payload']['exposed_port'])->toBe(3000);
    expect($dispatched[1]['payload']['env_lines'])->toContain('PORT=3000');

    // A user-defined PORT always wins over the injected default, and the port can be changed later.
    $dfAppId = (string) $dfAppRes->json('id');
    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$dfAppId}", [
            'exposed_port' => 9000,
            'custom_env_text' => "PORT=9000\nAPP_NAME=web-api",
        ])
        ->assertOk()
        ->assertJsonPath('exposed_port', 9000);

    $depDf2Id = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$dfAppId}/deploy")
        ->assertCreated()
        ->json('id');
    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($depDf2Id), 'handle']);
    expect($dispatched[1]['type'])->toBe('deploy_app');
    expect($dispatched[1]['payload']['exposed_port'])->toBe(9000);
    $portLines = array_values(array_filter(
        $dispatched[1]['payload']['env_lines'],
        static fn (string $l): bool => str_starts_with($l, 'PORT='),
    ));
    expect($portLines)->toBe(['PORT=9000']);
});

it('preserves verbatim container_name conflict error and appends hint when namespacing is disabled', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-conflict@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $runtimeNode = Node::query()->create([
        'name' => 'conflict-worker-01',
        'private_ip' => '100.64.0.81',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'runtime-secret'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Conflict Check',
        'environment' => 'production',
    ])->assertCreated();
    $envId = (string) $proj->json('environments.0.id');
    $slug = (string) $proj->json('slug');

    $conflictAppRes = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'conflict-compose-app',
        'node_name' => $runtimeNode->name,
        'source_type' => 'compose',
        'build_type' => 'compose',
        'compose_yaml' => "services:\n  bot:\n    image: alpine:latest\n    container_name: demo-monitor\n",
    ])
        ->assertCreated()
        ->assertJsonPath('advanced.namespaceContainerNames', false);

    $conflictAppId = (string) $conflictAppRes->json('id');
    $depConflictId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$conflictAppId}/deploy")
        ->assertCreated()
        ->json('id');

    config([
        'dockhub.hub_internal_url' => 'http://hub.internal:9444',
        'dockhub.hub_internal_secret' => 'hub-secret-test',
    ]);

    Http::fake([
        'http://hub.internal:9444/internal/nodes/*' => Http::response([
            'error' => 'docker compose up failed: exit status 1: Error response from daemon: Conflict. The container name "/demo-monitor" is already in use by container "a521648a".',
        ], 500),
    ]);

    app()->call([new ExecuteDeploymentJob($depConflictId), 'handle']);

    $failedConflict = Deployment::query()->findOrFail($depConflictId);
    expect($failedConflict->status)->toBe('failed');
    $joinedLogs = implode("\n", $failedConflict->logs);
    expect($joinedLogs)->toContain('Error response from daemon: Conflict. The container name "/demo-monitor" is already in use by container "a521648a".');
    expect($joinedLogs)->toContain('[hint] Container name conflict detected. Enable "Namespace static container names" in Application -> Advanced');
});

it('restores application status to running when redeploy fails with an active container, persists process scaling, and discovers env vars', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-batchc@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'batchc-worker',
        'private_ip' => '100.64.0.85',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'batchc-secret'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Batch C Ops',
        'environment' => 'production',
    ])->assertCreated();
    $slug = (string) $proj->json('slug');
    $envId = (string) $proj->json('environments.0.id');

    $appRes = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'minio-batchc',
        'node_name' => $node->name,
        'source_type' => 'compose',
        'build_type' => 'compose',
        'compose_yaml' => <<<'YAML'
services:
  minio:
    image: minio/minio:latest
    environment:
      - MINIO_ROOT_USER=${MINIO_ROOT_USER:?required}
      - MINIO_ROOT_PASSWORD=${MINIO_ROOT_PASSWORD:-minioadmin}
      - MINIO_REGION=us-east-1
YAML,
    ])->assertCreated();
    $appId = (string) $appRes->json('id');
    $procId = (string) $appRes->json('processes.0.id');

    // 1. Existing running container keeps app status = 'running' (NOT stuck in 'deploying') after failed redeploy
    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'batchc_running_ctr',
        'name' => 'minio-batchc-1',
        'image' => 'minio/minio:latest',
        'managed_type' => 'application',
        'managed_id' => $appId,
        'managed_owner' => 'minio-batchc',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
    ]);

    $depId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$appId}/deploy")
        ->assertCreated()
        ->json('id');

    expect(Application::query()->findOrFail($appId)->status)->toBe('deploying');

    config([
        'dockhub.hub_internal_url' => 'http://hub.internal:9444',
        'dockhub.hub_internal_secret' => 'hub-secret-test',
    ]);
    Http::fake([
        'http://hub.internal:9444/internal/nodes/*' => Http::response(['error' => 'Simulated build error'], 500),
    ]);

    app()->call([new ExecuteDeploymentJob($depId), 'handle']);
    expect(Deployment::query()->findOrFail($depId)->status)->toBe('failed');
    expect(Application::query()->findOrFail($appId)->status)->toBe('running');

    // 2. Save Scaling persists replicas and resource_plan_id cleanly
    $planId = (string) $this->withToken($pat)->postJson('/api/v1/resource-plans', [
        'name' => 'XL Test Plan',
        'cpu_millicores' => 2000,
        'memory_mb' => 2048,
        'pids_limit' => 512,
        'disk_limit_mb' => 20480,
        'log_max_size' => '20m',
        'is_unlimited' => false,
    ])->assertCreated()->json('id');

    $updatedApp = $this->withToken($pat)->patchJson("/api/v1/applications/{$appId}", [
        'processes' => [
            [
                'id' => $procId,
                'replicas' => 3,
                'resource_plan_id' => $planId,
            ],
        ],
    ])->assertOk();
    expect($updatedApp->json('processes.0.replicas'))->toBe(3);
    expect($updatedApp->json('processes.0.resource_plan_id'))->toBe($planId);
    expect($updatedApp->json('processes.0.plan_name'))->toBe('XL Test Plan');

    // 3. Env discovery extracts variables, defaults, and required flags from Compose YAML
    $discovered = $this->withToken($pat)->getJson("/api/v1/applications/{$appId}/discover-env")->assertOk();
    $items = collect($discovered->json('data'));
    expect($items->firstWhere('key', 'MINIO_ROOT_USER')['required'] ?? false)->toBeTrue();
    expect($items->firstWhere('key', 'MINIO_ROOT_PASSWORD')['default_value'] ?? null)->toBe('minioadmin');
    expect($items->firstWhere('key', 'MINIO_REGION')['default_value'] ?? null)->toBe('us-east-1');
});

it('propagates custom start command, applies framework-aware health check defaults, and rejects rollback on failed deployments', function (): void {
    Queue::fake();

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-m6b15@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'm6b15-worker-01',
        'private_ip' => '100.64.0.91',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'm6b15-secret'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Readiness Suite',
        'environment' => 'production',
    ])->assertCreated();
    $slug = (string) $proj->json('slug');
    $envId = (string) $proj->json('environments.0.id');

    // 1. Non-Laravel apps default healthCheckPath to empty string (TCP port check), while Laravel preset defaults to /up.
    $dockerfileApp = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'react-spa',
        'node_name' => $node->name,
        'source_type' => 'git',
        'repo' => 'https://github.com/acme-org/react-spa',
        'branch' => 'main',
        'build_type' => 'dockerfile',
        'exposed_port' => 8080,
    ])
        ->assertCreated()
        ->assertJsonPath('advanced.healthCheckPath', '')
        ->assertJsonPath('advanced.customStartCommand', '');

    $railpackApp = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'node-svc',
        'node_name' => $node->name,
        'source_type' => 'git',
        'repo' => 'https://github.com/acme-org/node-svc',
        'branch' => 'main',
        'build_type' => 'railpack',
    ])
        ->assertCreated()
        ->assertJsonPath('advanced.healthCheckPath', '');

    $laravelApp = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'laravel-api',
        'node_name' => $node->name,
        'source_type' => 'git',
        'repo' => 'https://github.com/acme-org/laravel-api',
        'branch' => 'main',
        'build_type' => 'laravel_preset',
    ])
        ->assertCreated()
        ->assertJsonPath('advanced.healthCheckPath', '/up');

    $dfAppId = (string) $dockerfileApp->json('id');
    $laravelAppId = (string) $laravelApp->json('id');
    $railpackAppId = (string) $railpackApp->json('id');
    expect($railpackAppId)->not->toBe('');

    // Upgrade path: non-Laravel apps that persisted the old inherited "/up" default are
    // cleared by the data migration (readiness is now enforced), Laravel apps keep "/up".
    $laravelOriginalConfig = Application::query()->findOrFail($laravelAppId)->advanced_config;
    Application::query()->whereIn('id', [$railpackAppId, $laravelAppId])
        ->update(['advanced_config' => json_encode(['healthCheckPath' => '/up', 'healthCheckRetries' => 5])]);
    (require database_path('migrations/2026_12_17_000002_clear_inherited_laravel_health_path_on_non_laravel_apps.php'))->up();
    expect(Application::query()->findOrFail($railpackAppId)->advanced_config)
        ->toMatchArray(['healthCheckPath' => '', 'healthCheckRetries' => 5]);
    expect(Application::query()->findOrFail($laravelAppId)->advanced_config['healthCheckPath'])->toBe('/up');
    Application::query()->where('id', $laravelAppId)->update(['advanced_config' => json_encode((object) $laravelOriginalConfig)]);

    // Save customStartCommand on Dockerfile app and confirm empty healthCheckPath stays empty.
    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$dfAppId}", [
            'advanced' => [
                'customStartCommand' => 'serve -s build -l 8080',
                'healthCheckPath' => '',
            ],
        ])
        ->assertOk()
        ->assertJsonPath('advanced.customStartCommand', 'serve -s build -l 8080')
        ->assertJsonPath('advanced.healthCheckPath', '');

    config([
        'dockhub.hub_internal_url' => 'http://hub.internal:9444',
        'dockhub.hub_internal_secret' => 'hub-secret-test',
    ]);

    $dispatched = [];
    Http::fake([
        'http://hub.internal:9444/internal/nodes/*' => function ($request) use (&$dispatched) {
            $data = json_decode((string) $request->body(), true);
            $dispatched[] = [
                'type' => $data['type'] ?? '',
                'payload' => $data['payload'] ?? [],
            ];
            if (($data['type'] ?? '') === 'git_build_image') {
                return Http::response([
                    'ok' => true,
                    'meta' => [
                        'image_tag' => $data['payload']['output_image_tag'] ?? '',
                        'image_digest' => 'sha256:spa001',
                    ],
                ], 200);
            }

            return Http::response([
                'ok' => true,
                'meta' => [
                    'container_id' => 'ctr_spa_01',
                    'container_name' => 'readiness-react-spa',
                    'bound_port' => '32401',
                    'state' => 'running',
                ],
            ], 200);
        },
    ]);

    // 2. Git Dockerfile deploy carries start_command and empty health_check_path.
    $depId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$dfAppId}/deploy")
        ->assertCreated()
        ->json('id');

    app()->call([new ExecuteDeploymentJob($depId), 'handle']);

    expect($dispatched)->toHaveCount(2);
    expect($dispatched[0]['type'])->toBe('git_build_image');
    expect($dispatched[1]['type'])->toBe('deploy_app');
    expect($dispatched[1]['payload']['start_command'])->toBe('serve -s build -l 8080');
    expect($dispatched[1]['payload']['health_check_path'])->toBe('');
    expect($dispatched[1]['payload']['readiness_timeout_sec'])->toBeGreaterThanOrEqual(60);

    // 3. Rollback preserves custom start_command and health_check_path semantics.
    $depRecord = Deployment::query()->findOrFail($depId);
    $depRecord->forceFill(['status' => 'superseded', 'is_active' => false])->save();

    $rollbackId = (string) $this->withToken($pat)
        ->postJson("/api/v1/deployments/{$depId}/rollback")
        ->assertCreated()
        ->json('id');

    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($rollbackId), 'handle']);

    expect($dispatched)->toHaveCount(1);
    expect($dispatched[0]['type'])->toBe('deploy_app');
    expect($dispatched[0]['payload']['start_command'])->toBe('serve -s build -l 8080');
    expect($dispatched[0]['payload']['health_check_path'])->toBe('');

    // 4. Laravel preset deploy defaults to health_check_path '/up' and empty start_command;
    // clearing healthCheckPath to '' disables HTTP path check in favor of TCP readiness.
    $laravelDepId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$laravelAppId}/deploy")
        ->assertCreated()
        ->json('id');

    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($laravelDepId), 'handle']);
    expect($dispatched)->toHaveCount(2);
    expect($dispatched[1]['payload']['health_check_path'])->toBe('/up');
    expect($dispatched[1]['payload']['start_command'])->toBe('');

    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$laravelAppId}", [
            'advanced' => ['healthCheckPath' => ''],
        ])
        ->assertOk()
        ->assertJsonPath('advanced.healthCheckPath', '');

    $laravelDep2Id = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$laravelAppId}/deploy")
        ->assertCreated()
        ->json('id');

    $dispatched = [];
    app()->call([new ExecuteDeploymentJob($laravelDep2Id), 'handle']);
    expect($dispatched[1]['payload']['health_check_path'])->toBe('');

    // 5. Rolling back a failed or in-progress deployment is rejected with 422.
    $failedDepId = (string) $this->withToken($pat)
        ->postJson("/api/v1/applications/{$dfAppId}/deploy")
        ->assertCreated()
        ->json('id');

    // In-progress (queued) deployment cannot be rolled back.
    $this->withToken($pat)
        ->postJson("/api/v1/deployments/{$failedDepId}/rollback")
        ->assertUnprocessable();

    Deployment::query()->where('id', $failedDepId)->update(['status' => 'failed', 'is_active' => false]);

    $this->withToken($pat)
        ->postJson("/api/v1/deployments/{$failedDepId}/rollback")
        ->assertUnprocessable()
        ->assertJsonPath('message', 'Cannot rollback to a failed deployment.');
});
