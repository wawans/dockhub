<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Nodes\Models\Node;
use App\Domains\Operations\Models\BackupPolicy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

uses(RefreshDatabase::class);

it('safely renames nodes preserving OS hostname, enforcing uniqueness, and cascading backup policy node_name', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = (string) $admin->workspaces()->firstOrFail()->id;

    $nodeA = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'worker-node-02',
        'private_ip' => '100.64.0.10',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-a'),
        'specs' => ['docker_version' => '29.10.2'],
    ]);

    Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Worker Jakarta 02',
        'private_ip' => '100.64.0.11',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-b'),
    ]);

    $policy = BackupPolicy::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Nightly DB',
        'node_name' => 'worker-node-02',
        'backup_engine' => 'postgres',
        'target_ref' => 'postgres-main',
        'cron_expression' => '0 2 * * *',
        'retention_daily' => 7,
        'retention_weekly' => 4,
        'retention_monthly' => 3,
        'is_enabled' => true,
    ]);

    // Reject duplicate name
    $this->withToken($pat)
        ->patchJson("/api/v1/nodes/{$nodeA->id}", ['name' => 'Worker Jakarta 02'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['name']);

    // Rename succeeds, preserves OS hostname, and cascades backup policy node_name
    $this->withToken($pat)
        ->patchJson("/api/v1/nodes/{$nodeA->id}", ['name' => 'OCI Singapore Prod'])
        ->assertOk()
        ->assertJsonPath('name', 'OCI Singapore Prod')
        ->assertJsonPath('hostname', 'worker-node-02');

    expect($policy->fresh()?->node_name)->toBe('OCI Singapore Prod');
});

it('deploys Managed Zot asynchronously with live log streaming and removes container on delete', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = (string) $admin->workspaces()->firstOrFail()->id;

    $node = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Builder 01',
        'private_ip' => '100.64.0.10',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-zot'),
    ]);

    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    Http::fake([
        "*/internal/nodes/{$node->id}/command" => Http::response([
            'ok' => true,
            'meta' => [
                'container_id' => 'zot-cid-1234',
                'container_name' => 'dockhub-zot-abcd',
                'volume_name' => 'dockhub-zot-abcd-data',
                'registry_url' => 'http://100.64.0.10:5000',
            ],
        ], 200),
    ]);

    $created = $this->withToken($pat)
        ->postJson('/api/v1/registries', [
            'name' => 'Cluster Zot',
            'is_managed_zot' => true,
            'node_name' => 'Builder 01',
        ])
        ->assertCreated()
        ->assertJsonPath('status', 'online')
        ->assertJsonPath('url', 'http://100.64.0.10:5000')
        ->assertJsonPath('container_name', 'dockhub-zot-abcd')
        ->assertJsonPath('volume_name', 'dockhub-zot-abcd-data');

    $registryId = (string) $created->json('id');

    Http::assertSent(function (Request $req): bool {
        $data = $req->data();

        return ($data['type'] ?? null) === 'registry_deploy'
            && ($data['payload']['driver'] ?? null) === 'zot'
            && ($data['payload']['bind_ip'] ?? null) === '100.64.0.10'
            && str_starts_with((string) ($data['payload']['htpasswd_hash'] ?? ''), '$2y$');
    });

    // Hub internal log append endpoint works
    $hubSecret = (string) config('dockhub.hub_internal_secret');
    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson("/api/v1/internal/hub/registries/{$registryId}/log", [
            'line' => '[step 1/5] Pulling OCI registry image...',
        ])
        ->assertOk();

    // Deleting Managed Zot dispatches docker_object container removal
    $this->withToken($pat)
        ->deleteJson("/api/v1/registries/{$registryId}")
        ->assertNoContent();

    Http::assertSent(function (Request $req): bool {
        $data = $req->data();

        return ($data['type'] ?? null) === 'docker_object'
            && ($data['payload']['object_type'] ?? null) === 'container'
            && ($data['payload']['action'] ?? null) === 'remove'
            && ($data['payload']['target_id'] ?? null) === 'dockhub-zot-abcd';
    });
});
