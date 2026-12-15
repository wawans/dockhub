<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Deployments\Models\Deployment;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Ingress\Models\TraefikRoute;
use App\Domains\Nodes\Models\Node;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\Environment;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Projects\Models\Project;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

uses(RefreshDatabase::class);

it('manages resource plans (protecting system Unlimited plan) and container registries with SSRF protection', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. Seeded system Unlimited plan exists and cannot be deleted
    $plansRes = $this->withToken($pat)->getJson('/api/v1/resource-plans')->assertOk();
    $plans = $plansRes->json('data');
    expect($plans)->toBeArray()->not->toBeEmpty();

    $unlimited = collect($plans)->firstWhere('slug', 'unlimited');
    expect($unlimited)->not->toBeNull();
    expect($unlimited['is_system'])->toBeTrue();
    expect($unlimited['is_unlimited'])->toBeTrue();

    $this->withToken($pat)
        ->deleteJson("/api/v1/resource-plans/{$unlimited['id']}")
        ->assertForbidden();

    // 2. Create, update, and delete a custom resource plan
    $createdPlan = $this->withToken($pat)
        ->postJson('/api/v1/resource-plans', [
            'name' => 'Custom 2vCPU',
            'cpu_millicores' => 2000,
            'memory_mb' => 2048,
            'pids_limit' => 512,
            'disk_limit_mb' => 20480,
            'log_max_size_mb' => 20,
            'log_max_files' => 3,
        ])
        ->assertCreated();

    $planId = (string) $createdPlan->json('id');
    expect($createdPlan->json('cpu'))->toBe('2 vCPU');

    $this->withToken($pat)
        ->patchJson("/api/v1/resource-plans/{$planId}", [
            'name' => 'Custom 4vCPU',
            'cpu_millicores' => 4000,
            'memory_mb' => 4096,
            'pids_limit' => 1024,
        ])
        ->assertOk()
        ->assertJsonPath('name', 'Custom 4vCPU');

    $this->withToken($pat)
        ->deleteJson("/api/v1/resource-plans/{$planId}")
        ->assertNoContent();

    // 3. Container registries reject SSRF cloud metadata URLs and encrypt passwords
    $this->withToken($pat)
        ->postJson('/api/v1/registries', [
            'name' => 'Bad SSRF Registry',
            'url' => 'http://169.254.169.254/latest/meta-data',
        ])
        ->assertUnprocessable();

    $registryRes = $this->withToken($pat)
        ->postJson('/api/v1/registries', [
            'name' => 'GHCR Team',
            'url' => 'https://ghcr.io',
            'username' => 'dockhub-bot',
            'password' => 'ghp_super_secret_token',
            'description' => 'Private team registry',
        ])
        ->assertCreated();

    $registryId = (string) $registryRes->json('id');
    $rawPassword = DB::table('container_registries')->where('id', $registryId)->value('password_encrypted');
    expect($rawPassword)->not->toBe('ghp_super_secret_token');

    $this->withToken($pat)
        ->deleteJson("/api/v1/registries/{$registryId}")
        ->assertNoContent();
});

it('manages projects, environments, applications with encrypted env vars, and compose stacks', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'sg-worker-01',
        'private_ip' => '100.64.0.10',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'node-secret'),
    ]);

    // 1. Create Project + manage environments (add, rename with uniqueness guard, delete)
    $projectRes = $this->withToken($pat)
        ->postJson('/api/v1/projects', [
            'name' => 'Shop Platform',
            'description' => 'E-commerce core services',
            'environment' => 'production',
        ])
        ->assertCreated();

    $slug = (string) $projectRes->json('slug');
    $prodEnvId = (string) $projectRes->json('environments.0.id');

    $withStaging = $this->withToken($pat)
        ->postJson("/api/v1/projects/{$slug}/environments", ['name' => 'staging'])
        ->assertCreated();

    $stagingEnv = collect($withStaging->json('environments'))->firstWhere('name', 'staging');
    expect($stagingEnv)->not->toBeNull();

    // Duplicate environment rename rejected
    $this->withToken($pat)
        ->patchJson("/api/v1/projects/{$slug}/environments/{$stagingEnv['id']}", ['name' => 'production'])
        ->assertUnprocessable();

    // Valid label-only rename succeeds
    $this->withToken($pat)
        ->patchJson("/api/v1/projects/{$slug}/environments/{$stagingEnv['id']}", ['name' => 'qa'])
        ->assertOk();

    // 2. Create Application + sync encrypted environment variables + regenerate deploy hook
    $appRes = $this->withToken($pat)
        ->postJson("/api/v1/projects/{$slug}/applications", [
            'environment_id' => $prodEnvId,
            'name' => 'storefront-api',
            'node_name' => $node->name,
            'source_type' => 'git',
            'repo' => 'https://github.com/dockhub/storefront',
            'branch' => 'main',
            'is_monorepo' => true,
            'root_directory' => 'apps/api',
            'use_repo_root_context' => true,
            'watch_paths' => ['apps/api/**', 'packages/shared/**'],
            'build_type' => 'laravel_preset',
            'exposed_port' => 8080,
        ])
        ->assertCreated();

    $appId = (string) $appRes->json('id');
    expect($appRes->json('node_name'))->toBe('sg-worker-01');
    expect($appRes->json('is_monorepo'))->toBeTrue();

    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$appId}", [
            'custom_env_text' => "APP_KEY=base64:secretvalue123\nDB_PASSWORD=supersecret",
            'available_at_build_time' => true,
            'max_retained_releases' => 4,
        ])
        ->assertOk()
        ->assertJsonPath('max_retained_releases', 4);

    // Ensure env value is encrypted at rest in PostgreSQL
    $rawSecret = DB::table('env_variables')
        ->where('scope_id', $appId)
        ->where('key', 'DB_PASSWORD')
        ->value('value_encrypted');
    expect($rawSecret)->not->toBe('supersecret')->not->toBeNull();

    $hookRes = $this->withToken($pat)
        ->postJson("/api/v1/applications/{$appId}/deploy-hook/regenerate")
        ->assertOk();
    expect((string) $hookRes->json('advanced.deployHookUrl'))->toContain('?token=');

    // 3. Create & update Compose Stack
    $stackRes = $this->withToken($pat)
        ->postJson("/api/v1/projects/{$slug}/stacks", [
            'environment' => 'production',
            'name' => 'redis-cluster',
            'node_name' => $node->name,
            'compose_yaml' => "services:\n  redis:\n    image: valkey/valkey:8-alpine\n",
        ])
        ->assertCreated();

    $stackId = (string) $stackRes->json('id');
    $this->withToken($pat)
        ->patchJson("/api/v1/stacks/{$stackId}", [
            'compose_yaml' => "services:\n  redis:\n    image: valkey/valkey:8-alpine\n    restart: unless-stopped\n",
        ])
        ->assertOk();

    // Cleanup delete environment & project
    $this->withToken($pat)->deleteJson("/api/v1/projects/{$slug}/environments/{$stagingEnv['id']}")->assertOk();
    $this->withToken($pat)->deleteJson("/api/v1/projects/{$slug}/environments/{$prodEnvId}")->assertStatus(409);
    $this->withToken($pat)->deleteJson("/api/v1/applications/{$appId}")->assertNoContent();
    $this->withToken($pat)->deleteJson("/api/v1/projects/{$slug}")->assertNoContent();
});

it('manages containers (adopt, in-place resize, lifecycle), volumes + sandboxed browser, networks, and images', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'sg-worker-02',
        'private_ip' => '100.64.0.12',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'node-secret-2'),
    ]);

    $plan = ResourcePlan::query()->where('slug', 'large')->firstOrFail();

    $container = Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'abcdef1234567890abcdef1234567890',
        'name' => 'legacy-nginx',
        'image' => 'nginx:1.27-alpine',
        'state' => 'unmanaged',
        'restart_policy' => 'unless-stopped',
        'cpu_pct' => 2.5,
        'mem_mb' => 64,
        'mem_limit_mb' => 512,
        'disk_usage_bytes' => 12 * 1024 * 1024,
        'bound_tailnet_port' => 30001,
        'ports' => ['80/tcp -> 100.64.0.12:30001'],
        'mounts' => [],
        'networks' => ['bridge'],
        'env_preview' => [],
        'labels' => [],
    ]);

    // Adopt unmanaged container + In-place resize + lifecycle pause/restart
    $this->withToken($pat)
        ->postJson("/api/v1/containers/{$container->id}/adopt")
        ->assertOk()
        ->assertJsonPath('managed', true)
        ->assertJsonPath('state', 'running');

    $this->withToken($pat)
        ->patchJson("/api/v1/containers/{$container->id}/resources", [
            'resource_plan_id' => $plan->id,
        ])
        ->assertOk()
        ->assertJsonPath('plan_name', $plan->name)
        ->assertJsonPath('mem_limit_mb', $plan->memory_mb);

    $this->withToken($pat)
        ->postJson("/api/v1/containers/{$container->id}/pause")
        ->assertOk();

    // Volumes CRUD + Sandboxed Volume Browser path traversal guard + prune
    $volRes = $this->withToken($pat)
        ->postJson('/api/v1/volumes', [
            'name' => 'app_uploads_vol',
            'node_name' => $node->name,
            'driver' => 'local',
        ])
        ->assertCreated();
    $volId = (string) $volRes->json('id');

    $this->withToken($pat)
        ->getJson("/api/v1/volumes/{$volId}/files?path=/uploads")
        ->assertOk();

    $this->withToken($pat)
        ->getJson("/api/v1/volumes/{$volId}/files?path=../../etc/passwd")
        ->assertUnprocessable();

    $this->withToken($pat)
        ->postJson("/api/v1/volumes/{$volId}/files", [
            'action' => 'mkdir',
            'path' => '/uploads/invoices',
        ])
        ->assertOk();

    $this->withToken($pat)
        ->postJson('/api/v1/volumes/prune', ['node_name' => $node->name])
        ->assertOk()
        ->assertJsonPath('removed_count', 1);

    // Networks CRUD + attach/detach + in-use protection
    $netRes = $this->withToken($pat)
        ->postJson('/api/v1/networks', [
            'name' => 'shop_private_net',
            'node_name' => $node->name,
            'driver' => 'bridge',
            'subnet' => '172.24.0.0/16',
            'internal_only' => true,
        ])
        ->assertCreated();
    $netId = (string) $netRes->json('id');

    $this->withToken($pat)
        ->postJson("/api/v1/networks/{$netId}/attach", ['container' => 'legacy-nginx'])
        ->assertOk()
        ->assertJsonPath('in_use', true);

    $this->withToken($pat)->deleteJson("/api/v1/networks/{$netId}")->assertStatus(409);

    $this->withToken($pat)
        ->postJson("/api/v1/networks/{$netId}/detach", ['container' => 'legacy-nginx'])
        ->assertOk()
        ->assertJsonPath('in_use', false);

    $this->withToken($pat)->deleteJson("/api/v1/networks/{$netId}")->assertNoContent();

    // Images pull + prune
    $this->withToken($pat)
        ->postJson('/api/v1/images/pull', [
            'node_name' => $node->name,
            'image_ref' => 'postgres:17-alpine',
        ])
        ->assertCreated()
        ->assertJsonPath('repository', 'postgres')
        ->assertJsonPath('tag', '17-alpine');

    $this->withToken($pat)
        ->postJson('/api/v1/images/prune', ['node_name' => $node->name])
        ->assertOk()
        ->assertJsonPath('removed_count', 1);
});

it('handles recreated containers reusing the same bound_tailnet_port during inventory ingest', function (): void {
    config()->set('dockhub.hub_internal_secret', 'test-hub-secret-123456');

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-port-reuse@dockhub.id', 'AdminPass123!');
    $node = Node::query()->create([
        'workspace_id' => $admin->current_workspace_id,
        'name' => 'worker-port-reuse',
        'role' => 'runtime',
        'private_ip' => '100.64.0.44',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-reuse'),
    ]);

    $this->withHeader('X-Dockhub-Hub-Secret', 'test-hub-secret-123456')
        ->postJson("/api/v1/internal/hub/nodes/{$node->id}/inventory", [
            'containers' => [
                [
                    'docker_container_id' => 'old-container-id-111',
                    'name' => 'dockhub-hub-1',
                    'image' => 'dockhub-hub:v1',
                    'state' => 'running',
                    'bound_port' => 9443,
                ],
            ],
        ])
        ->assertOk();

    // Recreated container replaces old-container-id-111 on the exact same bound_port 9443
    $this->withHeader('X-Dockhub-Hub-Secret', 'test-hub-secret-123456')
        ->postJson("/api/v1/internal/hub/nodes/{$node->id}/inventory", [
            'containers' => [
                [
                    'docker_container_id' => 'new-container-id-222',
                    'name' => 'dockhub-hub-1',
                    'image' => 'dockhub-hub:v2',
                    'state' => 'running',
                    'bound_port' => 9443,
                ],
            ],
        ])
        ->assertOk();

    expect(Container::query()->where('node_id', $node->id)->count())->toBe(1)
        ->and(Container::query()->where('node_id', $node->id)->value('docker_container_id'))->toBe('new-container-id-222')
        ->and(Container::query()->where('node_id', $node->id)->value('bound_tailnet_port'))->toBe(9443);
});

it('tears down worker containers, domains, deployments, and child records when deleting a project and allows slug reuse', function (): void {
    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    config()->set('dockhub.hub_internal_secret', 'test-hub-secret-teardown');

    Http::fake([
        'http://hub.internal:9444/internal/nodes/*/command' => Http::response(['ok' => true, 'status' => 'completed'], 200),
    ]);

    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-teardown@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = Workspace::query()->firstOrFail()->id;

    $node = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'worker-teardown-01',
        'role' => 'runtime',
        'roles' => ['runtime', 'builder'],
        'private_ip' => '100.64.0.77',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-teardown'),
    ]);

    $projRes = $this->withToken($pat)
        ->postJson('/api/v1/projects', [
            'name' => 'e2e-teardown-proj',
            'description' => 'Teardown test project',
            'environment' => 'production',
        ])
        ->assertCreated();
    $projectSlug = (string) $projRes->json('slug');
    $envId = (string) $projRes->json('environments.0.id');

    $appRes = $this->withToken($pat)
        ->postJson("/api/v1/projects/{$projectSlug}/applications", [
            'environment_id' => $envId,
            'name' => 'e2e-web',
            'node_name' => $node->name,
            'source_type' => 'image',
            'repo' => 'nginx:alpine',
            'build_type' => 'image',
            'exposed_port' => 80,
        ])
        ->assertCreated();
    $appId = (string) $appRes->json('id');

    $this->withToken($pat)
        ->patchJson("/api/v1/applications/{$appId}", [
            'custom_env_text' => "APP_ENV=production\nAPI_SECRET=top-secret",
        ])
        ->assertOk();

    $container = Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'ctr_deadbeef_001',
        'name' => 'e2e-teardown-e2e-web-001',
        'managed_type' => 'application',
        'managed_id' => $appId,
        'managed_owner' => 'e2e-web',
        'image' => 'nginx:alpine',
        'state' => 'running',
        'bound_tailnet_port' => 32080,
        'labels' => ['dockhub.managed' => 'true', 'dockhub.application_id' => $appId],
    ]);

    $domain = Domain::query()->create([
        'workspace_id' => $workspaceId,
        'project_slug' => $projectSlug,
        'environment_id' => $envId,
        'application_id' => $appId,
        'target_type' => 'application',
        'target_id' => $appId,
        'target_label' => 'e2e-web',
        'hostname' => 'e2e-web.example.test',
    ]);
    TraefikRoute::query()->create([
        'domain_id' => $domain->id,
        'path_prefix' => '/',
        'target_port' => 80,
    ]);

    Deployment::query()->create([
        'workspace_id' => $workspaceId,
        'target_type' => 'application',
        'target_id' => $appId,
        'project_slug' => $projectSlug,
        'environment_id' => $envId,
        'environment_name' => 'production',
        'app_name' => 'e2e-web',
        'status' => 'running',
        'is_active' => true,
    ]);

    ScheduledTask::query()->create([
        'workspace_id' => $workspaceId,
        'project_slug' => $projectSlug,
        'application_id' => $appId,
        'target_type' => 'container',
        'target_id' => $container->id,
        'target_label' => 'e2e-web',
        'name' => 'e2e-cron-task',
        'cron_expression' => '*/5 * * * *',
        'command' => 'echo ok',
    ]);

    BackupPolicy::query()->create([
        'workspace_id' => $workspaceId,
        'node_id' => $node->id,
        'project_slug' => $projectSlug,
        'application_id' => $appId,
        'name' => 'e2e-backup-policy',
        'node_name' => $node->name,
        'target_type' => 'db_container',
        'target_ref' => $container->name,
        'backup_engine' => 'pg_dump',
    ]);

    // Confirm Sudo Mode and delete the project
    $this->withToken($pat)
        ->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])
        ->assertOk();

    $this->withToken($pat)
        ->deleteJson("/api/v1/projects/{$projectSlug}")
        ->assertNoContent();

    // Verify worker container removal command was dispatched via HubClient
    Http::assertSent(static function (HttpRequest $req) use ($node): bool {
        return $req->url() === "http://hub.internal:9444/internal/nodes/{$node->id}/command"
            && $req['type'] === 'docker_object'
            && ($req['payload']['object_type'] ?? null) === 'container'
            && ($req['payload']['action'] ?? null) === 'remove'
            && ($req['payload']['target_id'] ?? null) === 'ctr_deadbeef_001';
    });

    // Zero orphaned rows remain anywhere in DB
    expect(Project::withTrashed()->where('slug', $projectSlug)->count())->toBe(0)
        ->and(Environment::query()->where('id', $envId)->count())->toBe(0)
        ->and(Application::query()->where('id', $appId)->count())->toBe(0)
        ->and(Container::query()->where('id', $container->id)->count())->toBe(0)
        ->and(Domain::query()->where('hostname', 'e2e-web.example.test')->count())->toBe(0)
        ->and(TraefikRoute::query()->where('domain_id', $domain->id)->count())->toBe(0)
        ->and(EnvVariable::query()->where('scope_id', $appId)->count())->toBe(0)
        ->and(Deployment::query()->where('target_id', $appId)->count())->toBe(0)
        ->and(ScheduledTask::query()->where('application_id', $appId)->count())->toBe(0)
        ->and(BackupPolicy::query()->where('application_id', $appId)->count())->toBe(0);

    // Same project name/slug can be cleanly recreated immediately
    $this->withToken($pat)
        ->postJson('/api/v1/projects', [
            'name' => 'e2e-teardown-proj',
            'description' => 'Recreated project',
            'environment' => 'production',
        ])
        ->assertCreated()
        ->assertJsonPath('slug', $projectSlug);
});
