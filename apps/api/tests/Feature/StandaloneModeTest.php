<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Nodes\Models\Node;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;

uses(RefreshDatabase::class);

it('protects dockhub control plane system containers on inventory ingest and refuses UI mutations', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-sysctr@dockhub.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'cp-standalone',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 1,
        'mesh_provider' => 'custom',
        'private_ip' => '172.17.0.1',
        'is_control_plane' => true,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-cp-sys'),
    ]);

    $plan = ResourcePlan::query()->create([
        'name' => 'Small',
        'slug' => 'small',
        'cpu_millicores' => 500,
        'memory_mb' => 512,
        'pids_limit' => 128,
        'is_system' => false,
    ]);

    $hubSecret = (string) config('dockhub.hub_internal_secret');
    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson("/api/v1/internal/hub/nodes/{$node->id}/inventory", [
            'containers' => [
                [
                    'docker_container_id' => 'sys_api_001',
                    'name' => 'dockhub-api-1',
                    'image' => 'ghcr.io/wawans/dockhub-api:latest',
                    'state' => 'running',
                    'labels' => ['dockhub.system' => 'true'],
                ],
                [
                    'docker_container_id' => 'sys_pg_002',
                    'name' => 'dockhub-postgres-1',
                    'image' => 'postgres:17-alpine',
                    'state' => 'running',
                    'labels' => [
                        'com.docker.compose.project' => 'dockhub',
                        'com.docker.compose.service' => 'postgres',
                    ],
                ],
                [
                    'docker_container_id' => 'user_nginx_003',
                    'name' => 'my-nginx',
                    'image' => 'nginx:alpine',
                    'state' => 'running',
                    'labels' => [],
                ],
            ],
        ])
        ->assertOk();

    // Node container count excludes system containers.
    $this->withToken($pat)
        ->getJson("/api/v1/nodes/{$node->id}")
        ->assertOk()
        ->assertJsonPath('is_control_plane', true)
        ->assertJsonPath('containers_count', 1);

    // Container list marks both labeled and fallback compose control-plane containers as is_system=true.
    $list = collect($this->withToken($pat)->getJson('/api/v1/containers')->assertOk()->json('data'));
    $apiCtr = $list->firstWhere('name', 'dockhub-api-1');
    $pgCtr = $list->firstWhere('name', 'dockhub-postgres-1');
    $userCtr = $list->firstWhere('name', 'my-nginx');

    expect($apiCtr['is_system'])->toBeTrue()
        ->and($apiCtr['managed'])->toBeTrue()
        ->and($apiCtr['managed_owner'])->toBe('Control Plane')
        ->and($pgCtr['is_system'])->toBeTrue()
        ->and($userCtr['is_system'])->toBeFalse()
        ->and($userCtr['managed'])->toBeFalse();

    // Server-side refusal on every mutating container endpoint for system containers.
    foreach ([$apiCtr['id'], $pgCtr['id']] as $sysId) {
        $this->withToken($pat)->postJson("/api/v1/containers/{$sysId}/adopt")->assertForbidden();
        $this->withToken($pat)->patchJson("/api/v1/containers/{$sysId}/resources", [
            'resource_plan_id' => $plan->id,
        ])->assertForbidden();
        $this->withToken($pat)->patchJson("/api/v1/containers/{$sysId}", [
            'name' => 'renamed-system',
            'restart_policy' => 'no',
        ])->assertForbidden();

        foreach (['start', 'pause', 'unpause', 'stop', 'restart', 'remove'] as $action) {
            $this->withToken($pat)->postJson("/api/v1/containers/{$sysId}/{$action}")->assertForbidden();
        }
    }

    // Normal unmanaged containers can still be adopted cleanly.
    $this->withToken($pat)
        ->postJson("/api/v1/containers/{$userCtr['id']}/adopt")
        ->assertOk()
        ->assertJsonPath('managed', true)
        ->assertJsonPath('is_system', false);
});

it('creates a standalone control-plane enrollment token via artisan and marks the enrolled node as control plane', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-cli-enr@dockhub.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $exitCode = Artisan::call('dockhub:create-enrollment-token', [
        '--roles' => 'runtime,builder',
        '--max-concurrent-builds' => '1',
        '--mesh' => 'custom',
        '--control-plane' => true,
        '--raw' => true,
    ]);
    expect($exitCode)->toBe(0);
    $plainToken = trim(Artisan::output());
    expect($plainToken)->toStartWith('dhenr_');

    $enrollRes = $this->postJson('/api/v1/internal/agent/enroll', [
        'token' => $plainToken,
        'name' => 'standalone-vps',
        'private_ip' => '172.17.0.1',
        'architecture' => 'amd64',
    ])->assertCreated();

    $nodeId = (string) $enrollRes->json('node_id');
    expect($enrollRes->json('roles'))->toBe(['runtime', 'builder'])
        ->and($enrollRes->json('max_concurrent_builds'))->toBe(1);

    $this->withToken($pat)
        ->getJson("/api/v1/nodes/{$nodeId}")
        ->assertOk()
        ->assertJsonPath('is_control_plane', true)
        ->assertJsonPath('private_ip', '172.17.0.1');

    // HTTP enrollment tokens must never mark remote workers as control plane.
    $remoteTok = $this->withToken($pat)->postJson('/api/v1/nodes/enrollment-tokens', [
        'mesh_provider' => 'tailscale',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
    ])->assertCreated();

    $remoteEnroll = $this->postJson('/api/v1/internal/agent/enroll', [
        'token' => (string) $remoteTok->json('token'),
        'name' => 'remote-worker-01',
        'private_ip' => '100.64.0.22',
        'architecture' => 'amd64',
    ])->assertCreated();

    $this->withToken($pat)
        ->getJson('/api/v1/nodes/'.$remoteEnroll->json('node_id'))
        ->assertOk()
        ->assertJsonPath('is_control_plane', false);
});

it('detects loopback hub_mesh_addr and upgrades standalone state via dockhub:enable-mesh without breaking existing Traefik routes', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-mesh-up@dockhub.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // Default test config uses 127.0.0.1:9443 -> hub_is_loopback = true
    config(['dockhub.hub_mesh_addr' => '127.0.0.1:9443']);
    $this->withToken($pat)
        ->getJson('/api/v1/settings/general')
        ->assertOk()
        ->assertJsonPath('hub_mesh_addr', '127.0.0.1:9443')
        ->assertJsonPath('hub_is_loopback', true);

    // IPv6 loopback is also detected
    config(['dockhub.hub_mesh_addr' => '[::1]:9443']);
    $this->withToken($pat)
        ->getJson('/api/v1/settings/general')
        ->assertOk()
        ->assertJsonPath('hub_is_loopback', true);

    config(['dockhub.hub_mesh_addr' => '127.0.0.1:9443']);

    // Create standalone control-plane node with an existing app container bound to 172.17.0.1:32768
    $cpNode = Node::query()->create([
        'name' => 'solo-vps',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 1,
        'mesh_provider' => 'custom',
        'private_ip' => '172.17.0.1',
        'is_control_plane' => true,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-solo'),
    ]);

    $proj = $this->withToken($pat)->postJson('/api/v1/projects', [
        'name' => 'Solo App',
        'environment' => 'production',
    ])->assertCreated();
    $slug = (string) $proj->json('slug');
    $envId = (string) $proj->json('environments.0.id');

    $appId = (string) $this->withToken($pat)->postJson("/api/v1/projects/{$slug}/applications", [
        'environment_id' => $envId,
        'name' => 'blog',
        'node_name' => $cpNode->name,
        'source_type' => 'image',
        'repo' => 'nginx:alpine',
        'build_type' => 'image',
        'exposed_port' => 80,
    ])->assertCreated()->json('id');

    Container::query()->create([
        'node_id' => $cpNode->id,
        'docker_container_id' => 'blog_ctr_01',
        'name' => 'solo-blog-1234',
        'image' => 'nginx:alpine',
        'managed_type' => 'application',
        'managed_id' => $appId,
        'managed_owner' => 'blog',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'bound_tailnet_port' => 32768,
        'ports' => ['172.17.0.1:32768->80/tcp'],
        'labels' => ['dockhub.managed' => 'true', 'dockhub.application_id' => $appId],
    ]);

    $this->withToken($pat)->postJson('/api/v1/domains', [
        'project_slug' => $slug,
        'environment_id' => $envId,
        'app_id' => $appId,
        'hostname' => 'blog.example.test',
        'target' => 'blog:80',
        'target_port' => 80,
        'routing_mode' => 'edge_1hop',
        'ssl_mode' => 'wildcard',
        'middlewares' => [],
    ])->assertCreated();

    // dockhub:enable-mesh rejects loopback & public IPs
    expect(Artisan::call('dockhub:enable-mesh', ['--mesh-ip' => '127.0.0.1']))->toBe(1);
    expect(Artisan::call('dockhub:enable-mesh', ['--mesh-ip' => '8.8.8.8']))->toBe(1);

    // dockhub:enable-mesh succeeds with Tailscale mesh IP
    $exit = Artisan::call('dockhub:enable-mesh', [
        '--mesh-ip' => '100.64.0.10',
        '--json' => true,
    ]);
    expect($exit)->toBe(0);
    $summary = json_decode(trim(Artisan::output()), true);
    expect($summary['hub_mesh_addr'])->toBe('100.64.0.10:9443')
        ->and($summary['mesh_provider'])->toBe('tailscale')
        ->and($summary['previous_node_private_ip'])->toBe('172.17.0.1')
        ->and($summary['node_private_ip'])->toBe('100.64.0.10')
        ->and($summary['apps_needing_redeploy'])->toHaveCount(1)
        ->and($summary['apps_needing_redeploy'][0]['name'])->toBe('blog');

    // General settings now report hub_is_loopback = false and new hub_mesh_addr
    $this->withToken($pat)
        ->getJson('/api/v1/settings/general')
        ->assertOk()
        ->assertJsonPath('hub_mesh_addr', '100.64.0.10:9443')
        ->assertJsonPath('hub_is_loopback', false);

    // Traefik dynamic config continues routing the still-running container to 172.17.0.1:32768 (zero 502 downtime before redeploy)
    $hubSecret = (string) config('dockhub.hub_internal_secret');
    $dyn = $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->getJson('/api/v1/internal/traefik/config')
        ->assertOk()
        ->json('http.services');

    expect($dyn['dockhub-blog-example-test-svc']['loadBalancer']['servers'][0]['url'] ?? null)
        ->toBe('http://172.17.0.1:32768');
});
