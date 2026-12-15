<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerImage;
use App\Domains\Docker\Models\DockerNetwork;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Models\Node;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

it('manages single-use and reusable node enrollment tokens, live metrics ingestion, and Sudo node removal', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. Create single-use builder+runtime token
    $tokenRes = $this->withToken($pat)->postJson('/api/v1/nodes/enrollment-tokens', [
        'mesh_provider' => 'tailscale',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 2,
        'reusable' => false,
    ])->assertCreated();

    $plainToken = (string) $tokenRes->json('token');
    expect($tokenRes->json('install_command'))->toContain('install-agent.sh');

    // 2. Enroll first node via internal agent endpoint
    $enroll = $this->postJson('/api/v1/internal/agent/enroll', [
        'token' => $plainToken,
        'name' => 'sg-prod-01',
        'private_ip' => '100.64.0.2',
        'public_ip' => '203.0.113.10',
        'architecture' => 'amd64',
        'supports_disk_quota' => true,
        'client_cert_serial' => 'serial-01',
        'specs' => ['docker_version' => '29.10.2', 'agent_version' => 'v1.0.0-dev'],
    ])->assertCreated();

    $nodeId = (string) $enroll->json('node_id');
    $agentToken = (string) $enroll->json('agent_token');
    expect($enroll->json('max_concurrent_builds'))->toBe(2);

    // Single-use token cannot be reused
    $this->postJson('/api/v1/internal/agent/enroll', [
        'token' => $plainToken,
        'name' => 'duplicate-node',
        'private_ip' => '100.64.0.3',
        'architecture' => 'amd64',
    ])->assertUnprocessable();

    // 3. Hub verifies agent token & ingests metrics
    $hubSecret = (string) config('dockhub.hub_internal_secret');

    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson('/api/v1/internal/hub/verify-agent', [
            'node_id' => $nodeId,
            'agent_token' => $agentToken,
        ])
        ->assertOk()
        ->assertJsonPath('valid', true);

    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson("/api/v1/internal/hub/nodes/{$nodeId}/metrics", [
            'cpu_pct' => 24.5,
            'mem_used_bytes' => 4 * (1024 ** 3),
            'mem_total_bytes' => 16 * (1024 ** 3),
            'disk_used_bytes' => 30 * (1024 ** 3),
            'disk_total_bytes' => 100 * (1024 ** 3),
            'load_1m' => 0.85,
        ])
        ->assertOk();

    // 4. List nodes returns live metrics and supports_disk_quota
    $this->withToken($pat)
        ->getJson('/api/v1/nodes')
        ->assertOk()
        ->assertJsonPath('data.0.name', 'sg-prod-01')
        ->assertJsonPath('data.0.cpu_pct', 24.5)
        ->assertJsonPath('data.0.ram_used_gb', 4)
        ->assertJsonPath('data.0.disk_used_pct', 30)
        ->assertJsonPath('data.0.supports_disk_quota', true);

    // 5. Update node roles & max_concurrent_builds
    $this->withToken($pat)
        ->patchJson("/api/v1/nodes/{$nodeId}", [
            'roles' => ['builder'],
            'max_concurrent_builds' => 4,
            'enable_direct_edge' => true,
        ])
        ->assertOk()
        ->assertJsonPath('max_concurrent_builds', 4)
        ->assertJsonPath('enable_direct_edge', true);

    // 6. Delete node requires Sudo Mode and revokes agent token immediately
    $this->withToken($pat)->deleteJson("/api/v1/nodes/{$nodeId}")->assertStatus(423);
    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();
    $this->withToken($pat)->deleteJson("/api/v1/nodes/{$nodeId}")->assertNoContent();

    expect(Node::query()->find($nodeId))->toBeNull();
    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson('/api/v1/internal/hub/verify-agent', [
            'node_id' => $nodeId,
            'agent_token' => $agentToken,
        ])
        ->assertUnauthorized();
});

it('purges docker inventory rows on node removal and hides orphaned soft-deleted node rows from inventory endpoints', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-node-hygiene@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = Workspace::query()->firstOrFail()->id;

    $activeNode = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'worker-active-01',
        'role' => 'runtime',
        'roles' => ['runtime'],
        'private_ip' => '100.64.0.11',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-active'),
    ]);

    $removedNode = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'worker-removed-01',
        'role' => 'runtime',
        'roles' => ['runtime'],
        'private_ip' => '100.64.0.12',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-removed'),
    ]);

    foreach ([$activeNode, $removedNode] as $idx => $n) {
        Container::query()->create([
            'node_id' => $n->id,
            'docker_container_id' => "ctr-{$idx}-abc",
            'name' => "ctr-{$n->name}",
            'image' => 'nginx:alpine',
            'state' => 'running',
        ]);
        DockerVolume::query()->create([
            'node_id' => $n->id,
            'name' => "vol-{$n->name}",
            'driver' => 'local',
        ]);
        DockerNetwork::query()->create([
            'node_id' => $n->id,
            'docker_network_id' => "net-{$idx}-abc",
            'name' => "net-{$n->name}",
            'driver' => 'bridge',
        ]);
        DockerImage::query()->create([
            'node_id' => $n->id,
            'docker_image_id' => "sha256:img{$idx}abcdef0123",
            'repository' => 'nginx',
            'tag' => 'alpine',
            'size_bytes' => 40 * 1024 * 1024,
        ]);
    }

    $this->withToken($pat)
        ->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])
        ->assertOk();

    $this->withToken($pat)
        ->deleteJson("/api/v1/nodes/{$removedNode->id}")
        ->assertNoContent();

    // Inventory rows for the removed node were deleted in DB
    expect(Container::query()->where('node_id', $removedNode->id)->count())->toBe(0)
        ->and(DockerVolume::query()->where('node_id', $removedNode->id)->count())->toBe(0)
        ->and(DockerNetwork::query()->where('node_id', $removedNode->id)->count())->toBe(0)
        ->and(DockerImage::query()->where('node_id', $removedNode->id)->count())->toBe(0);

    // Even if a stale orphan row were left behind pointing at the soft-deleted node,
    // inventory endpoints must exclude it rather than returning node_name = "unknown".
    DockerImage::query()->create([
        'node_id' => $removedNode->id,
        'docker_image_id' => 'sha256:staleorphan9999',
        'repository' => 'stale',
        'tag' => 'latest',
        'size_bytes' => 10 * 1024 * 1024,
    ]);
    DockerVolume::query()->create([
        'node_id' => $removedNode->id,
        'name' => 'stale-orphan-vol',
        'driver' => 'local',
    ]);

    foreach (['/api/v1/containers', '/api/v1/volumes', '/api/v1/networks', '/api/v1/images'] as $endpoint) {
        $items = $this->withToken($pat)->getJson($endpoint)->assertOk()->json('data');
        expect($items)->toHaveCount(1)
            ->and($items[0]['node_name'])->toBe('worker-active-01');
    }
});
