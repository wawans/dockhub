<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Docker\Models\Container;
use App\Domains\Nodes\Models\Node;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;

uses(RefreshDatabase::class);

it('manages wildcard cluster domains, middlewares, custom.yml @file auto-discovery, Traefik 1-Hop provider, Sudo config, and resource links', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. Wildcard Cluster Domain CRUD + Verify
    $cdRes = $this->withToken($pat)
        ->postJson('/api/v1/cluster-domains', [
            'base_domain' => 'apps.dockhub.id',
            'is_wildcard' => true,
            'dns_provider' => 'cloudflare',
            'zone_id' => 'cf-zone-123',
            'is_default' => true,
        ])
        ->assertCreated();
    $cdId = (string) $cdRes->json('id');

    $this->withToken($pat)
        ->postJson("/api/v1/cluster-domains/{$cdId}/verify")
        ->assertOk()
        ->assertJsonPath('ok', true);

    // 2. Traefik Config requires Sudo Mode; OS-blocked env keys rejected
    $this->withToken($pat)
        ->putJson('/api/v1/traefik/config/custom', ['yaml' => "http:\n  middlewares:\n    custom-cors:\n      headers:\n        accessControlAllowOriginList:\n          - '*'\n"])
        ->assertStatus(423);

    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();

    // Update custom.yml with custom middleware
    $this->withToken($pat)
        ->putJson('/api/v1/traefik/config/custom', [
            'yaml' => "http:\n  middlewares:\n    custom-cors:\n      headers:\n        accessControlAllowOriginList:\n          - '*'\n",
        ])
        ->assertOk();

    // Blocked OS key LD_PRELOAD rejected
    $this->withToken($pat)
        ->putJson('/api/v1/traefik/config/env', [
            'dns_provider_preset' => 'cloudflare',
            'env_vars' => [
                ['key' => 'LD_PRELOAD', 'value' => '/tmp/evil.so', 'is_secret' => true],
            ],
        ])
        ->assertUnprocessable();

    // Valid DNS-01 env var saved encrypted + sets restart_required
    $this->withToken($pat)
        ->putJson('/api/v1/traefik/config/env', [
            'dns_provider_preset' => 'cloudflare',
            'env_vars' => [
                ['key' => 'CF_DNS_API_TOKEN', 'value' => 'cf_secret_token_abc', 'is_secret' => true],
            ],
        ])
        ->assertOk()
        ->assertJsonPath('restart_required', true);

    $rawEnv = DB::table('traefik_configs')->value('env_vars_encrypted');
    expect($rawEnv)->not->toContain('cf_secret_token_abc');

    // Restart clears restart_required
    $this->withToken($pat)
        ->postJson('/api/v1/traefik/restart')
        ->assertOk()
        ->assertJsonPath('restart_required', false);

    // 3. Middlewares endpoint auto-discovers `custom-cors@file` alongside managed middlewares
    $mwRes = $this->withToken($pat)->getJson('/api/v1/traefik/middlewares')->assertOk();
    $customMw = collect($mwRes->json('data'))->firstWhere('traefik_ref', 'custom-cors@file');
    expect($customMw)->not->toBeNull();
    expect($customMw['source'])->toBe('custom_file');

    // 4. Create 1-Hop Edge Domain referencing both managed and custom-file middleware
    $this->withToken($pat)
        ->postJson('/api/v1/domains', [
            'hostname' => 'shop.apps.dockhub.id',
            'target' => '100.64.0.10:30080',
            'routing_mode' => 'edge_1hop',
            'ssl_mode' => 'wildcard',
            'middlewares' => ['force-https', 'custom-cors'],
        ])
        ->assertCreated();

    // 5. Internal Traefik v3 Dynamic HTTP Provider requires X-Dockhub-Hub-Secret (fail-closed)
    $this->getJson('/api/v1/internal/traefik/config')->assertUnauthorized();
    $this->withHeader('X-Dockhub-Hub-Secret', 'wrong-secret')
        ->getJson('/api/v1/internal/traefik/config')
        ->assertUnauthorized();

    $hubSecret = (string) config('dockhub.hub_internal_secret');
    expect($hubSecret)->not->toBeEmpty();

    $dynRes = $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->getJson('/api/v1/internal/traefik/config')
        ->assertOk();
    $routers = $dynRes->json('http.routers');
    expect($routers)->toHaveKey('dockhub-shop-apps-dockhub-id');
    expect($routers['dockhub-shop-apps-dockhub-id']['middlewares'])->toContain('custom-cors@file');

    // Fails closed when internal secret is unset
    config()->set('dockhub.hub_internal_secret', '');
    $this->withHeader('X-Dockhub-Hub-Secret', '')
        ->getJson('/api/v1/internal/traefik/config')
        ->assertUnauthorized();
    config()->set('dockhub.hub_internal_secret', $hubSecret);

    // Default static YAML exposes safe placeholder (never raw secret) and directory provider
    $cfgRes = $this->withToken($pat)->getJson('/api/v1/traefik/config')->assertOk();
    $defaultYaml = (string) $cfgRes->json('default_static_yaml');
    expect($defaultYaml)->toContain('X-Dockhub-Hub-Secret: "${DOCKHUB_HUB_INTERNAL_SECRET}"');
    expect($defaultYaml)->not->toContain($hubSecret);
    expect($defaultYaml)->toContain('directory: "/etc/traefik/dynamic"');

    // 6. Cross-Node Resource Link auto-injects DB_HOST, DB_PORT, DATABASE_URL into application env_variables
    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Link Demo',
        'environment' => 'production',
    ])->assertCreated();
    $envId = (string) $proj->json('environments.0.id');
    $slug = (string) $proj->json('slug');

    $app = $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'web-app',
        'source_type' => 'image',
        'repo' => 'nginx:alpine',
        'build_type' => 'image',
    ])->assertCreated();
    $appId = (string) $app->json('id');

    $this->withToken($pat)
        ->postJson('/api/v1/resource-links', [
            'source_application_id' => $appId,
            'target_type' => 'container',
            'target_id' => $appId,
            'target_engine' => 'postgres',
            'target_node_ip' => '100.64.0.25',
            'target_port' => 35432,
            'env_prefix' => 'DB',
        ])
        ->assertCreated()
        ->assertJsonPath('injected_keys', ['DB_HOST', 'DB_PORT', 'DATABASE_URL']);

    expect(DB::table('env_variables')->where('scope_id', $appId)->where('key', 'DB_HOST')->exists())->toBeTrue();
});

it('routes multi-port containers (MinIO 9000 + 9001) and multi-service Compose stacks to distinct host ports', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-multiport@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'storage-01',
        'private_ip' => '100.64.0.55',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-multiport'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Object Storage',
        'environment' => 'production',
    ])->assertCreated();
    $slug = (string) $proj->json('slug');
    $envId = (string) $proj->json('environments.0.id');

    $minioAppId = (string) $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'minio-stack',
        'node_name' => $node->name,
        'source_type' => 'compose',
        'build_type' => 'compose',
        'compose_yaml' => "services:\n  minio:\n    image: minio/minio:latest\n    expose:\n      - 9000\n      - 9001\n",
    ])->assertCreated()->json('id');

    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'minio_ctr_01',
        'name' => 'storage-minio-1',
        'image' => 'minio/minio:latest',
        'managed_type' => 'application',
        'managed_id' => $minioAppId,
        'managed_owner' => 'minio-stack',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'bound_tailnet_port' => 32768,
        'ports' => ['100.64.0.55:32768->9000/tcp', '100.64.0.55:32769->9001/tcp'],
        'labels' => ['com.docker.compose.service' => 'minio'],
    ]);

    $this->withToken($pat)->postJson('/api/v1/domains', [
        'project_slug' => $slug,
        'environment_id' => $envId,
        'app_id' => $minioAppId,
        'hostname' => 's3.example.com',
        'target' => 'minio:9000',
        'target_service' => 'minio',
        'target_port' => 9000,
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'middlewares' => [],
    ])->assertCreated()->assertJsonPath('target_port', 9000)->assertJsonPath('target_service', 'minio');

    $this->withToken($pat)->postJson('/api/v1/domains', [
        'project_slug' => $slug,
        'environment_id' => $envId,
        'app_id' => $minioAppId,
        'hostname' => 'console.example.com',
        'target' => 'minio:9001',
        'target_service' => 'minio',
        'target_port' => 9001,
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'middlewares' => [],
    ])->assertCreated()->assertJsonPath('target_port', 9001)->assertJsonPath('target_service', 'minio');

    // Multi-service Compose stack where frontend & admin both expose container port 3000
    $multiSvcAppId = (string) $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'portal-stack',
        'node_name' => $node->name,
        'source_type' => 'compose',
        'build_type' => 'compose',
        'compose_yaml' => "services:\n  frontend:\n    image: nginx:alpine\n  admin:\n    image: nginx:alpine\n",
    ])->assertCreated()->json('id');

    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'portal_fe_01',
        'name' => 'portal-frontend-1',
        'image' => 'nginx:alpine',
        'managed_type' => 'application',
        'managed_id' => $multiSvcAppId,
        'managed_owner' => 'portal-stack',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'bound_tailnet_port' => 33001,
        'ports' => ['100.64.0.55:33001->3000/tcp'],
        'labels' => ['com.docker.compose.service' => 'frontend'],
    ]);
    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'portal_ad_01',
        'name' => 'portal-admin-1',
        'image' => 'nginx:alpine',
        'managed_type' => 'application',
        'managed_id' => $multiSvcAppId,
        'managed_owner' => 'portal-stack',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'bound_tailnet_port' => 33002,
        'ports' => ['100.64.0.55:33002->3000/tcp'],
        'labels' => ['com.docker.compose.service' => 'admin'],
    ]);

    $this->withToken($pat)->postJson('/api/v1/domains', [
        'project_slug' => $slug,
        'environment_id' => $envId,
        'app_id' => $multiSvcAppId,
        'hostname' => 'portal.example.com',
        'target' => 'frontend:3000',
        'target_service' => 'frontend',
        'target_port' => 3000,
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'middlewares' => [],
    ])->assertCreated();

    $this->withToken($pat)->postJson('/api/v1/domains', [
        'project_slug' => $slug,
        'environment_id' => $envId,
        'app_id' => $multiSvcAppId,
        'hostname' => 'admin.example.com',
        'target' => 'admin:3000',
        'target_service' => 'admin',
        'target_port' => 3000,
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'middlewares' => [],
    ])->assertCreated();

    config(['dockhub.hub_internal_secret' => 'hub-secret-multiport']);
    $dyn = $this->withHeader('X-Dockhub-Hub-Secret', 'hub-secret-multiport')
        ->getJson('/api/v1/internal/traefik/config')
        ->assertOk()
        ->json('http.services');

    expect($dyn['dockhub-s3-example-com-svc']['loadBalancer']['servers'][0]['url'] ?? null)->toBe('http://100.64.0.55:32768');
    expect($dyn['dockhub-console-example-com-svc']['loadBalancer']['servers'][0]['url'] ?? null)->toBe('http://100.64.0.55:32769');
    expect($dyn['dockhub-portal-example-com-svc']['loadBalancer']['servers'][0]['url'] ?? null)->toBe('http://100.64.0.55:33001');
    expect($dyn['dockhub-admin-example-com-svc']['loadBalancer']['servers'][0]['url'] ?? null)->toBe('http://100.64.0.55:33002');
});
