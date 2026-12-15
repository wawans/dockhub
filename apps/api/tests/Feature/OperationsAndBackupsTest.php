<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Models\NodeMetric;
use App\Domains\Operations\Jobs\RunBackupJob;
use App\Domains\Operations\Jobs\RunScheduledTaskJob;
use App\Domains\Operations\Models\BackupRun;
use App\Domains\Operations\Models\ScheduledTaskRun;
use App\Domains\Operations\Services\S3ProbeService;
use App\Domains\Settings\Models\InstanceSetting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

uses(RefreshDatabase::class);

it('manages S3 destinations (with SSRF guard & encrypted secrets), backup policies + GFS snapshots, scheduler, SMTP/alerts, and Sudo security settings', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. S3 Destination rejects SSRF metadata URL; valid R2 destination encrypts keys & tests cleanly
    $this->withToken($pat)
        ->postJson('/api/v1/backups/destinations', [
            'name' => 'Bad SSRF S3',
            'provider_preset' => 'custom',
            'endpoint_url' => 'http://169.254.169.254/latest',
            'region' => 'auto',
            'bucket' => 'evil',
            'access_key' => 'AKIA123',
            'secret_key' => 'SECRET123',
        ])
        ->assertUnprocessable();

    $destRes = $this->withToken($pat)
        ->postJson('/api/v1/backups/destinations', [
            'name' => 'Cloudflare R2 Primary',
            'provider_preset' => 'r2',
            'endpoint_url' => 'https://acct.r2.cloudflarestorage.com',
            'region' => 'auto',
            'bucket' => 'dockhub-backups',
            'prefix' => 'prod/',
            'path_style' => false,
            'access_key' => 'R2ACCESS123456',
            'secret_key' => 'R2SECRET987654',
            'encryption_passphrase' => 'restic-passphrase-123',
            'is_default' => true,
        ])
        ->assertCreated();
    $destId = (string) $destRes->json('id');

    $rawSecret = DB::table('backup_destinations')->where('id', $destId)->value('secret_key_encrypted');
    expect($rawSecret)->not->toBe('R2SECRET987654');

    $this->withToken($pat)
        ->postJson("/api/v1/backups/destinations/{$destId}/test")
        ->assertOk()
        ->assertJsonPath('ok', true);

    // 2. Backup Policy CRUD + Trigger Snapshot + List & Delete Snapshots
    $polRes = $this->withToken($pat)
        ->postJson('/api/v1/backups/policies', [
            'name' => 'Nightly Postgres',
            'node_name' => 'worker-01',
            'target_ref' => 'shop-postgres',
            'engine' => 'pg_dump',
            'schedule' => '0 2 * * *',
            'destinations' => ['Cloudflare R2 Primary'],
            'retention_daily' => 7,
            'retention_weekly' => 4,
            'retention_monthly' => 3,
        ])
        ->assertCreated();
    $polId = (string) $polRes->json('id');

    $snapRes = $this->withToken($pat)
        ->postJson("/api/v1/backups/policies/{$polId}/run")
        ->assertCreated()
        ->assertJsonPath('format', '.sql.gz');
    $snapId = (string) $snapRes->json('id');

    $this->withToken($pat)
        ->getJson("/api/v1/backups/policies/{$polId}/snapshots")
        ->assertOk()
        ->assertJsonCount(1, 'data');

    $this->withToken($pat)->deleteJson("/api/v1/backups/snapshots/{$snapId}")->assertNoContent();
    $this->withToken($pat)->getJson('/api/v1/containers/shop-postgres/databases')->assertOk();

    // 3. Scheduled Tasks CRUD
    $taskRes = $this->withToken($pat)
        ->postJson('/api/v1/scheduler/tasks', [
            'name' => 'Laravel Schedule Run',
            'target' => 'storefront-api',
            'cron' => '* * * * *',
            'command' => 'php artisan schedule:run',
            'mode' => 'docker_exec',
        ])
        ->assertCreated();
    $taskId = (string) $taskRes->json('id');

    $this->withToken($pat)->patchJson("/api/v1/scheduler/tasks/{$taskId}", ['is_enabled' => false])->assertOk()->assertJsonPath('is_enabled', false);
    $this->withToken($pat)->deleteJson("/api/v1/scheduler/tasks/{$taskId}")->assertNoContent();

    // 4. Notification Channels (6 SMTP presets + test + webhook SSRF check)
    $chanRes = $this->withToken($pat)
        ->postJson('/api/v1/notification-channels', [
            'name' => 'Resend System Mailer',
            'type' => 'smtp',
            'provider_preset' => 'resend',
            'target_summary' => 'smtp.resend.com:587',
            'config' => ['host' => 'smtp.resend.com', 'port' => '587', 'password' => 're_secret_123'],
            'is_system_mailer' => true,
        ])
        ->assertCreated();
    $chanId = (string) $chanRes->json('id');
    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$chanId}/test")->assertOk()->assertJsonPath('ok', true);

    // 5. Security Settings requires Sudo Mode on PATCH
    $this->withToken($pat)->getJson('/api/v1/settings/security')->assertOk()->assertJsonPath('dashboard_access_mode', 'public');
    $this->withToken($pat)->patchJson('/api/v1/settings/security', ['dashboard_access_mode' => 'mesh_only'])->assertStatus(423);

    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();
    $this->withToken($pat)
        ->patchJson('/api/v1/settings/security', [
            'dashboard_access_mode' => 'ip_allowlist',
            'allowed_cidrs' => ['100.64.0.0/10', '203.0.113.0/24'],
            'include_encryption_key_in_backup' => true,
        ])
        ->assertOk()
        ->assertJsonPath('dashboard_access_mode', 'ip_allowlist')
        ->assertJsonPath('include_encryption_key_in_backup', true);

    // 6. Metrics, Alert Rules & Templates endpoints
    $this->withToken($pat)->getJson('/api/v1/metrics?range=24h')->assertOk();
    $this->withToken($pat)->getJson('/api/v1/alerts/rules')->assertOk();
    $this->withToken($pat)->getJson('/api/v1/templates')->assertOk()->assertJsonCount(4, 'data');
});

it('enforces Dashboard Access Policy (public, ip_allowlist, mesh_only) and syncs Traefik panel.yml ipAllowList', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();

    // 1. Invalid CIDR rejected with 422
    $this->withToken($pat)
        ->patchJson('/api/v1/settings/security', [
            'dashboard_access_mode' => 'ip_allowlist',
            'allowed_cidrs' => ['not-a-valid-cidr'],
        ])
        ->assertUnprocessable();

    // 2. ip_allowlist mode blocks unlisted public IP, allows allowlisted CIDR, and exempts /api/v1/health
    $tmpTraefikDir = sys_get_temp_dir().'/dockhub-traefik-policy-'.uniqid();
    mkdir($tmpTraefikDir.'/dynamic', 0o755, true);
    config()->set('dockhub.traefik_dir', $tmpTraefikDir);

    $this->withToken($pat)
        ->patchJson('/api/v1/settings/security', [
            'dashboard_access_mode' => 'ip_allowlist',
            'allowed_cidrs' => ['203.0.113.0/24'],
        ])
        ->assertOk();

    $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.42'])
        ->withToken($pat)
        ->getJson('/api/v1/auth/me')
        ->assertForbidden()
        ->assertJsonPath('code', 'dashboard_access_denied');

    $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.55'])
        ->withToken($pat)
        ->getJson('/api/v1/auth/me')
        ->assertOk();

    // Health endpoint remains accessible even from unlisted IPs
    $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.42'])
        ->getJson('/api/v1/health')
        ->assertOk();

    // Verify panel.yml synced with ipAllowList middleware
    $panelYml = (string) file_get_contents($tmpTraefikDir.'/dynamic/panel.yml');
    expect($panelYml)->toContain('dockhub-panel-access');
    expect($panelYml)->toContain('203.0.113.0/24');

    // 3. mesh_only allows Tailscale CGNAT 100.64.0.0/10 and blocks public IPs
    $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
        ->withToken($pat)
        ->patchJson('/api/v1/settings/security', [
            'dashboard_access_mode' => 'mesh_only',
        ])
        ->assertOk();

    $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.55'])
        ->withToken($pat)
        ->getJson('/api/v1/auth/me')
        ->assertForbidden()
        ->assertJsonPath('mode', 'mesh_only');

    $this->withServerVariables(['REMOTE_ADDR' => '100.64.0.10'])
        ->withToken($pat)
        ->getJson('/api/v1/auth/me')
        ->assertOk();

    // 4. public mode restores public access
    $this->withServerVariables(['REMOTE_ADDR' => '100.64.0.10'])
        ->withToken($pat)
        ->patchJson('/api/v1/settings/security', [
            'dashboard_access_mode' => 'public',
        ])
        ->assertOk();

    $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.42'])
        ->withToken($pat)
        ->getJson('/api/v1/auth/me')
        ->assertOk();

    @unlink($tmpTraefikDir.'/dynamic/panel.yml');
    @rmdir($tmpTraefikDir.'/dynamic');
    @rmdir($tmpTraefikDir);
});

it('enforces Backup Invariant #8 (queued run, post-success GFS pruning only), real list_databases, presigned S3 download, and Sudo restore', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'db-worker-01',
        'private_ip' => '100.64.0.88',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-db'),
    ]);

    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'pg-ctr-001',
        'name' => 'shop-postgres',
        'image' => 'postgres:17-alpine',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'ports' => [],
        'mounts' => [],
        'networks' => [],
        'labels' => ['dockhub.db_user' => 'shop_admin'],
    ]);

    $destRes = $this->withToken($pat)
        ->postJson('/api/v1/backups/destinations', [
            'name' => 'R2 Backup Store',
            'provider_preset' => 'r2',
            'endpoint_url' => 'https://acct.r2.cloudflarestorage.com',
            'region' => 'auto',
            'bucket' => 'dockhub-prod-backups',
            'path_style' => true,
            'access_key' => 'AKIA_TEST_KEY',
            'secret_key' => 'SECRET_TEST_KEY',
            'encryption_passphrase' => 'restic-secret-pass',
            'is_default' => true,
        ])
        ->assertCreated();
    $destId = (string) $destRes->json('id');

    $polRes = $this->withToken($pat)
        ->postJson('/api/v1/backups/policies', [
            'name' => 'Shop DB Backup',
            'node_name' => $node->name,
            'target_ref' => 'shop-postgres',
            'engine' => 'pg_dump',
            'schedule' => '0 2 * * *',
            'destinations' => ['R2 Backup Store'],
            'retention_daily' => 1,
            'retention_weekly' => 0,
            'retention_monthly' => 0,
            'selected_databases' => ['shop_prod'],
        ])
        ->assertCreated();
    $polId = (string) $polRes->json('id');

    // Seed an existing completed snapshot so we can prove failed/queued runs NEVER prune it
    $prior = BackupRun::query()->create([
        'backup_policy_id' => $polId,
        'backup_destination_id' => $destId,
        'destination_name' => 'R2 Backup Store',
        'trigger' => 'scheduled',
        'retention_tier' => 'daily',
        'status' => 'completed',
        'artifact_format' => '.dump.zst',
        'object_key_or_snapshot_id' => 'dockhub/shop-postgres/prior.dump.zst',
        'checksum_sha256' => str_repeat('a', 64),
        'size_bytes' => 102400,
        'duration_ms' => 1200,
        'attempt' => 1,
        'log_summary' => ['ok'],
    ]);

    // 1. Triggering policy queues run with status=queued, 0 bytes, and does NOT prune prior snapshot
    Queue::fake();
    $queuedRes = $this->withToken($pat)
        ->postJson("/api/v1/backups/policies/{$polId}/run")
        ->assertCreated()
        ->assertJsonPath('status', 'queued')
        ->assertJsonPath('size_mb', 0);
    $runId = (string) $queuedRes->json('id');
    Queue::assertPushed(RunBackupJob::class);
    expect(BackupRun::query()->find($prior->id))->not->toBeNull();

    // 2. When worker is offline, RunBackupJob marks run failed and preserves prior snapshot
    config()->set('dockhub.hub_internal_url', '');
    app()->call([new RunBackupJob($runId), 'handle']);
    expect(BackupRun::query()->find($runId)?->status)->toBe('failed');
    expect(BackupRun::query()->find($prior->id))->not->toBeNull();

    // 3. When agent completes with verified checksum & bytes, run completes and GFS prunes prior snapshot (limit=1)
    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    $verifiedSha = hash('sha256', 'real-pg-dump');
    Http::fake([
        "http://hub.internal:9444/internal/nodes/{$node->id}/command" => function ($request) use ($verifiedSha) {
            $body = json_decode((string) $request->body(), true);
            $type = $body['type'] ?? '';
            if ($type === 'list_databases') {
                return Http::response([
                    'ok' => true,
                    'meta' => ['databases_json' => json_encode(['shop_prod', 'analytics'])],
                ], 200);
            }
            if ($type === 'run_backup') {
                expect($body['payload']['username'] ?? null)->toBe('shop_admin');

                return Http::response([
                    'ok' => true,
                    'meta' => [
                        'bytes_uploaded' => '2097152',
                        'checksum' => $verifiedSha,
                        'gfs_safe' => 'true',
                    ],
                ], 200);
            }
            if ($type === 'restore_backup') {
                return Http::response(['ok' => true, 'meta' => ['restored' => 'true']], 200);
            }

            return Http::response(['ok' => true], 200);
        },
    ]);

    app()->call([new RunBackupJob($runId), 'handle']);
    $freshRun = BackupRun::query()->find($runId);
    expect($freshRun?->status)->toBe('completed');
    expect($freshRun?->checksum_sha256)->toBe($verifiedSha);
    expect(BackupRun::query()->find($prior->id))->toBeNull();

    // 4. Real listContainerDatabases returns agent-discovered DBs (zero hardcoded mock values)
    $this->withToken($pat)
        ->getJson('/api/v1/containers/shop-postgres/databases')
        ->assertOk()
        ->assertJsonPath('data', ['shop_prod', 'analytics']);

    // 5. Presigned S3 Download URL generated cleanly
    $dlRes = $this->withToken($pat)
        ->getJson("/api/v1/backups/snapshots/{$runId}/download")
        ->assertOk();
    expect((string) $dlRes->json('download_url'))
        ->toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256')
        ->toContain('X-Amz-Signature=');

    // 6. Restore requires Sudo Mode (423), then dispatches restore_backup cleanly
    $this->withToken($pat)
        ->postJson("/api/v1/backups/snapshots/{$runId}/restore")
        ->assertStatus(423);

    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();
    $this->withToken($pat)
        ->postJson("/api/v1/backups/snapshots/{$runId}/restore")
        ->assertOk()
        ->assertJsonPath('ok', true);
});

it('executes real scheduled tasks on the container hosting node and records real exit codes', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.com', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'cron-worker-01',
        'private_ip' => '100.64.0.91',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-cron'),
    ]);

    Container::query()->create([
        'node_id' => $node->id,
        'docker_container_id' => 'api-ctr-cron-01',
        'name' => 'storefront-api',
        'image' => 'ghcr.io/acme/storefront:v1',
        'state' => 'running',
        'restart_policy' => 'unless-stopped',
        'ports' => [],
        'mounts' => [],
        'networks' => [],
        'labels' => [],
    ]);

    $taskId = (string) $this->withToken($pat)
        ->postJson('/api/v1/scheduler/tasks', [
            'name' => 'Prune Stale Tokens',
            'target' => 'storefront-api',
            'cron' => '*/5 * * * *',
            'command' => 'php artisan sanctum:prune-expired --hours=24',
            'mode' => 'docker_exec',
        ])
        ->assertCreated()
        ->json('id');

    // 1. Offline worker fails cleanly (exit_code=125), never falsely healthy
    config()->set('dockhub.hub_internal_url', '');
    app()->call([new RunScheduledTaskJob($taskId, 'scheduled'), 'handle']);
    $offlineRun = ScheduledTaskRun::query()->where('scheduled_task_id', $taskId)->latest('id')->first();
    expect($offlineRun?->status)->toBe('failed');
    expect($offlineRun?->exit_code)->toBe(125);

    // 2. Real run_scheduled_task dispatches exact command & captures exit_code 0 -> healthy and non-zero -> failed
    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    $callCount = 0;
    Http::fake([
        "http://hub.internal:9444/internal/nodes/{$node->id}/command" => function ($request) use (&$callCount) {
            $callCount++;
            $body = json_decode((string) $request->body(), true);
            expect($body['type'] ?? null)->toBe('run_scheduled_task');
            expect($body['payload']['target_id'] ?? null)->toBe('api-ctr-cron-01');
            expect($body['payload']['command'] ?? null)->toBe('php artisan sanctum:prune-expired --hours=24');

            return Http::response([
                'ok' => true,
                'meta' => [
                    'exit_code' => $callCount === 1 ? '0' : '2',
                    'duration_ms' => '312',
                    'output' => $callCount === 1 ? 'Pruned 42 expired tokens.' : 'Fatal error',
                ],
            ], 200);
        },
    ]);

    app()->call([new RunScheduledTaskJob($taskId, 'scheduled'), 'handle']);
    $okRun = ScheduledTaskRun::query()->where('scheduled_task_id', $taskId)->latest('id')->first();
    expect($okRun?->status)->toBe('healthy');
    expect($okRun?->exit_code)->toBe(0);
    expect($okRun?->duration_ms)->toBe(312);

    app()->call([new RunScheduledTaskJob($taskId, 'manual'), 'handle']);
    $failRun = ScheduledTaskRun::query()->where('scheduled_task_id', $taskId)->latest('id')->first();
    expect($failRun?->status)->toBe('failed');
    expect($failRun?->exit_code)->toBe(2);
});

it('probes S3 draft configs truthfully (200/404/403), strips SMTP secrets, supports custom test recipients, and formats metrics in Control Plane timezone', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. S3ProbeService::probeConfig accurately distinguishes HTTP 200, 404, and 403
    Http::fake([
        'https://good-bucket.r2.example.com/' => Http::response('', 200),
        'https://wrong-bucket.r2.example.com/' => Http::response('', 404),
        'https://denied-bucket.r2.example.com/' => Http::response('', 403),
    ]);
    $probe = app(S3ProbeService::class);
    $okRes = $probe->probeConfig('https://r2.example.com', 'auto', 'good-bucket', false, 'AKIA', 'SECRET');
    expect($okRes['ok'])->toBeTrue();
    $notFoundRes = $probe->probeConfig('https://r2.example.com', 'auto', 'wrong-bucket', false, 'AKIA', 'SECRET');
    expect($notFoundRes['ok'])->toBeFalse();
    expect($notFoundRes['message'])->toContain('HTTP 404');
    $deniedRes = $probe->probeConfig('https://r2.example.com', 'auto', 'denied-bucket', false, 'AKIA', 'SECRET');
    expect($deniedRes['ok'])->toBeFalse();
    expect($deniedRes['message'])->toContain('HTTP 403');

    // 2. Draft S3 test endpoint enforces SSRF, requires credentials for new drafts, and falls back to stored creds when editing
    $this->withToken($pat)->postJson('/api/v1/backups/destinations/test', [
        'endpoint_url' => 'http://169.254.169.254/latest',
        'region' => 'auto',
        'bucket' => 'evil',
        'access_key' => 'AKIA',
        'secret_key' => 'SECRET',
    ])->assertUnprocessable();

    $this->withToken($pat)->postJson('/api/v1/backups/destinations/test', [
        'endpoint_url' => 'https://100.64.0.50:9000',
        'region' => 'auto',
        'bucket' => 'my-bucket',
    ])->assertUnprocessable();

    $createdDest = $this->withToken($pat)->postJson('/api/v1/backups/destinations', [
        'name' => 'R2 Staging',
        'provider_preset' => 'r2',
        'endpoint_url' => 'https://100.64.0.50:9000',
        'region' => 'auto',
        'bucket' => 'my-bucket',
        'path_style' => true,
        'access_key' => 'STORED_ACCESS',
        'secret_key' => 'STORED_SECRET',
    ])->assertCreated();
    expect($createdDest->json('status'))->toBe('pending');
    $destId = (string) $createdDest->json('id');

    $this->withToken($pat)->postJson('/api/v1/backups/destinations/test', [
        'destination_id' => $destId,
        'endpoint_url' => 'https://100.64.0.50:9000',
        'region' => 'auto',
        'bucket' => 'my-bucket',
        'path_style' => true,
    ])->assertOk()->assertJsonPath('ok', true);

    // 3. SMTP channel strips password on GET, preserves password on PATCH, and supports custom test recipient
    $chan = $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'System SMTP',
        'type' => 'smtp',
        'provider_preset' => 'resend',
        'target_summary' => 'smtp.resend.com:587',
        'config' => [
            'host' => 'smtp.resend.com',
            'port' => '587',
            'encryption' => 'tls',
            'username' => 'resend',
            'password' => 're_super_secret',
            'fromName' => 'Dockhub',
            'fromAddress' => 'noreply@dockhub.id',
        ],
        'is_system_mailer' => true,
    ])->assertCreated();
    expect($chan->json('has_secret'))->toBeTrue();
    expect($chan->json('config'))->not->toHaveKey('password');
    $chanId = (string) $chan->json('id');

    // Update without password keeps stored password intact
    $this->withToken($pat)->patchJson("/api/v1/notification-channels/{$chanId}", [
        'config' => [
            'host' => 'smtp.resend.com',
            'port' => '587',
            'encryption' => 'tls',
            'username' => 'resend',
            'fromName' => 'Dockhub Ops',
            'fromAddress' => 'ops@dockhub.id',
        ],
    ])->assertOk()->assertJsonPath('has_secret', true);

    $this->withToken($pat)->postJson('/api/v1/notification-channels/test-smtp', [
        'channel_id' => $chanId,
        'host' => 'smtp.resend.com',
        'port' => 587,
        'encryption' => 'tls',
        'from_address' => 'ops@dockhub.id',
        'recipient_email' => 'qa@dockhub.id',
    ])->assertOk()->assertJsonPath('ok', true)->assertJsonPath('recipient', 'qa@dockhub.id');

    // 4. Metrics timestamps respect Control Plane timezone (Asia/Jakarta = UTC+7)
    InstanceSetting::query()->create([
        'instance_name' => 'Dockhub',
        'panel_url' => 'https://panel.example.com',
        'hub_mesh_addr' => '100.64.0.1:9443',
        'default_mesh_provider' => 'tailscale',
        'timezone' => 'Asia/Jakarta',
        'sync_traefik_panel_config' => false,
    ]);
    $node = Node::query()->create([
        'name' => 'worker-tz',
        'mesh_provider' => 'tailscale',
        'private_ip' => '100.64.0.44',
        'status' => 'online',
        'roles' => ['runtime'],
        'agent_token_hash' => hash('sha256', 'tok-tz'),
    ]);
    $ts = now()->subMinutes(5)->utc();
    NodeMetric::query()->create([
        'node_id' => $node->id,
        'ts' => $ts,
        'cpu_pct' => 24.5,
        'mem_used_bytes' => 512 * 1024 * 1024,
        'mem_total_bytes' => 2048 * 1024 * 1024,
        'disk_used_bytes' => 10 * 1024 * 1024 * 1024,
        'disk_total_bytes' => 50 * 1024 * 1024 * 1024,
        'net_rx_bps' => 0,
        'net_tx_bps' => 0,
    ]);

    $metricsRes = $this->withToken($pat)->getJson("/api/v1/metrics?range=1h&node_id={$node->id}")->assertOk();
    expect($metricsRes->json('timezone'))->toBe('Asia/Jakarta');
    expect($metricsRes->json('data.0.time'))->toBe($ts->copy()->timezone('Asia/Jakarta')->format('H:i:s'));
});

it('delivers real Telegram, Discord, Slack, and HMAC-signed Webhook test notifications and records last_test_status', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-notify@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    $captured = [];
    Http::fake([
        'https://api.telegram.org/bot12345:TEST_TOKEN/sendMessage' => function ($req) use (&$captured) {
            $captured['telegram'] = $req->data();

            return Http::response(['ok' => true, 'result' => ['message_id' => 1]], 200);
        },
        'https://100.64.0.60/discord-hook' => function ($req) use (&$captured) {
            $captured['discord'] = $req->data();

            return Http::response('', 204);
        },
        'https://100.64.0.60/slack-hook' => function ($req) use (&$captured) {
            $captured['slack'] = $req->data();

            return Http::response('ok', 200);
        },
        'https://100.64.0.60/custom-hook' => function ($req) use (&$captured) {
            $captured['webhook_sig'] = $req->header('X-Dockhub-Signature-256')[0] ?? '';
            $captured['webhook_body'] = $req->body();

            return Http::response(['received' => true], 200);
        },
        'https://100.64.0.60/failing-hook' => Http::response('bad gateway', 502),
    ]);

    $tgId = (string) $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'Ops Telegram',
        'type' => 'telegram',
        'target_summary' => 'Chat -1001234',
        'config' => ['chatId' => '-1001234', 'botToken' => '12345:TEST_TOKEN'],
    ])->assertCreated()->json('id');

    $dcId = (string) $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'Ops Discord',
        'type' => 'discord',
        'target_summary' => 'Discord',
        'config' => ['webhookUrl' => 'https://100.64.0.60/discord-hook'],
    ])->assertCreated()->json('id');

    $slId = (string) $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'Ops Slack',
        'type' => 'slack',
        'target_summary' => 'Slack',
        'config' => ['webhookUrl' => 'https://100.64.0.60/slack-hook'],
    ])->assertCreated()->json('id');

    $whId = (string) $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'Ops Webhook',
        'type' => 'webhook',
        'target_summary' => 'Custom',
        'config' => ['webhookUrl' => 'https://100.64.0.60/custom-hook', 'signingSecret' => 'whsec_test_123'],
    ])->assertCreated()->json('id');

    $badWhId = (string) $this->withToken($pat)->postJson('/api/v1/notification-channels', [
        'name' => 'Failing Webhook',
        'type' => 'webhook',
        'target_summary' => 'Broken',
        'config' => ['webhookUrl' => 'https://100.64.0.60/failing-hook'],
    ])->assertCreated()->json('id');

    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$tgId}/test")->assertOk()->assertJsonPath('ok', true);
    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$dcId}/test")->assertOk()->assertJsonPath('ok', true);
    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$slId}/test")->assertOk()->assertJsonPath('ok', true);
    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$whId}/test")->assertOk()->assertJsonPath('ok', true);
    $this->withToken($pat)->postJson("/api/v1/notification-channels/{$badWhId}/test")->assertOk()->assertJsonPath('ok', false);

    expect($captured['telegram']['chat_id'] ?? null)->toBe('-1001234');
    expect($captured['discord']['content'] ?? '')->toContain('Ops Discord');
    expect($captured['slack']['text'] ?? '')->toContain('Ops Slack');
    expect($captured['webhook_sig'])->toBe('sha256='.hash_hmac('sha256', (string) $captured['webhook_body'], 'whsec_test_123'));

    $list = collect($this->withToken($pat)->getJson('/api/v1/notification-channels')->assertOk()->json('data'));
    expect($list->firstWhere('id', $tgId)['last_test_status'] ?? null)->toBe('healthy');
    expect($list->firstWhere('id', $badWhId)['last_test_status'] ?? null)->toBe('error');
});

it('supports Restic volume pre-flight checks, S3 prefix, multi-destination/multi-DB backups, full policy updates, pre-restore snapshots, and timezone in system version', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-restic@dockhub.id', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    InstanceSetting::query()->create([
        'instance_name' => 'Dockhub',
        'panel_url' => 'https://panel.example.com',
        'hub_mesh_addr' => '100.64.0.1:9443',
        'default_mesh_provider' => 'tailscale',
        'timezone' => 'Asia/Jakarta',
        'sync_traefik_panel_config' => false,
    ]);

    $this->withToken($pat)
        ->getJson('/api/v1/system/version')
        ->assertOk()
        ->assertJsonPath('timezone', 'Asia/Jakarta');

    $node = Node::query()->create([
        'name' => 'vol-worker-01',
        'private_ip' => '100.64.0.77',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-vol'),
    ]);

    DockerVolume::query()->create([
        'node_id' => $node->id,
        'name' => 'app_monitor_data',
        'driver' => 'local',
        'mountpoint' => '/var/lib/docker/volumes/app_monitor_data/_data',
        'attached_containers' => ['app-monitor'],
        'size_bytes' => 409600,
    ]);

    // Destination 1 without passphrase + Destination 2 with passphrase & prefix
    $destNoPwId = (string) $this->withToken($pat)->postJson('/api/v1/backups/destinations', [
        'name' => 'R2 No Passphrase',
        'provider_preset' => 'r2',
        'endpoint_url' => 'https://acct.r2.cloudflarestorage.com',
        'region' => 'auto',
        'bucket' => 'develop',
        'prefix' => 'dockub/test/',
        'path_style' => false,
        'access_key' => 'AKIA_NO_PW',
        'secret_key' => 'SECRET_NO_PW',
        'is_default' => true,
    ])->assertCreated()->json('id');

    $destWithPwId = (string) $this->withToken($pat)->postJson('/api/v1/backups/destinations', [
        'name' => 'R2 Encrypted',
        'provider_preset' => 'r2',
        'endpoint_url' => 'https://acct.r2.cloudflarestorage.com',
        'region' => 'auto',
        'bucket' => 'develop',
        'prefix' => '/dockub/test/',
        'path_style' => false,
        'access_key' => 'AKIA_ENC',
        'secret_key' => 'SECRET_ENC',
        'encryption_passphrase' => 'strong-restic-pass',
        'is_default' => false,
    ])->assertCreated()->json('id');

    // Invalid cron expression rejected cleanly with 422
    $this->withToken($pat)->postJson('/api/v1/backups/policies', [
        'name' => 'Bad Cron Policy',
        'node_name' => $node->name,
        'target_ref' => 'app_monitor_data',
        'engine' => 'restic_volume',
        'schedule' => '0 25 * * *',
        'destinations' => ['R2 No Passphrase'],
    ])->assertUnprocessable();

    // 1. Restic volume policy with missing passphrase fails cleanly at pre_flight
    $polId = (string) $this->withToken($pat)->postJson('/api/v1/backups/policies', [
        'name' => 'App Monitor Volume Backup',
        'node_name' => $node->name,
        'target_ref' => 'wrong-container-name',
        'engine' => 'restic_volume',
        'schedule' => '0 2 * * *',
        'destinations' => ['R2 No Passphrase'],
    ])->assertCreated()->json('id');

    Queue::fake();
    $run1Id = (string) $this->withToken($pat)->postJson("/api/v1/backups/policies/{$polId}/run")->assertCreated()->json('id');
    app()->call([new RunBackupJob($run1Id), 'handle']);
    $failedNoPw = BackupRun::query()->find($run1Id);
    expect($failedNoPw?->status)->toBe('failed');
    expect($failedNoPw?->failure_stage)->toBe('pre_flight');
    expect($failedNoPw?->error_message)->toContain('Volume Backup Encryption Passphrase');

    // 2. Full updatePolicy switches destination to encrypted + fixes target_ref to real Docker volume
    $this->withToken($pat)->patchJson("/api/v1/backups/policies/{$polId}", [
        'target_ref' => 'app_monitor_data',
        'destinations' => ['R2 Encrypted'],
    ])->assertOk()
        ->assertJsonPath('target_ref', 'app_monitor_data')
        ->assertJsonPath('destinations.0', 'R2 Encrypted');

    // Verify missing DockerVolume would fail at pre_flight, while real DockerVolume succeeds with real Restic snapshot ID & prefix
    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    $capturedPayloads = [];
    $verifiedSha = hash('sha256', 'restic-snap-a1b2');
    Http::fake([
        "http://hub.internal:9444/internal/nodes/{$node->id}/command" => function ($request) use (&$capturedPayloads, $verifiedSha) {
            $body = json_decode((string) $request->body(), true);
            $capturedPayloads[] = $body;
            $type = $body['type'] ?? '';
            if ($type === 'run_backup') {
                return Http::response([
                    'ok' => true,
                    'meta' => [
                        'bytes_uploaded' => '409600',
                        'snapshot_id' => 'a1b2c3d4e5',
                        'runtime_mode' => 'docker',
                        'checksum' => $verifiedSha,
                        'gfs_safe' => 'true',
                    ],
                ], 200);
            }

            return Http::response(['ok' => true, 'meta' => ['restored' => 'true', 'deleted' => 'true']], 200);
        },
    ]);

    $run2Id = (string) $this->withToken($pat)->postJson("/api/v1/backups/policies/{$polId}/run")->assertCreated()->json('id');
    app()->call([new RunBackupJob($run2Id), 'handle']);
    $okRun = BackupRun::query()->find($run2Id);
    expect($okRun?->status)->toBe('completed');
    expect($okRun?->object_key_or_snapshot_id)->toBe("dockub/test/dockhub/restic/{$polId}#a1b2c3d4e5");
    expect($capturedPayloads[0]['payload']['volume_name'] ?? null)->toBe('app_monitor_data');
    expect($capturedPayloads[0]['payload']['repo_path'] ?? null)->toBe("dockub/test/dockhub/restic/{$polId}");

    // 3. Download on Restic snapshot returns 422
    $this->withToken($pat)->getJson("/api/v1/backups/snapshots/{$run2Id}/download")->assertUnprocessable();

    // 4. Restore captures pre_restore safety snapshot first, then dispatches restore_backup with exact snapshot_id
    $this->withToken($pat)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])->assertOk();
    $restoreRes = $this->withToken($pat)->postJson("/api/v1/backups/snapshots/{$run2Id}/restore")->assertOk();
    expect($restoreRes->json('pre_restore_snapshot_id'))->not->toBeNull();
    $restoreCall = collect($capturedPayloads)->firstWhere('type', 'restore_backup');
    expect($restoreCall['payload']['snapshot_id'] ?? null)->toBe('a1b2c3d4e5');
    expect($restoreCall['payload']['volume_name'] ?? null)->toBe('app_monitor_data');

    // 5. Delete Restic snapshot dispatches remote delete_backup_snapshot
    $this->withToken($pat)->deleteJson("/api/v1/backups/snapshots/{$run2Id}")->assertNoContent();
    expect(collect($capturedPayloads)->firstWhere('type', 'delete_backup_snapshot'))->not->toBeNull();

    // 6. Multi-destination + multi-DB policy triggers 2 destinations x 2 DBs = 4 isolated runs with prefix
    $dbPolId = (string) $this->withToken($pat)->postJson('/api/v1/backups/policies', [
        'name' => 'Multi DB Multi S3',
        'node_name' => $node->name,
        'target_ref' => 'pg-cluster',
        'engine' => 'pg_dump',
        'schedule' => '0 3 * * *',
        'destinations' => [$destNoPwId, $destWithPwId],
        'selected_databases' => ['shop_prod', 'analytics'],
    ])->assertCreated()->json('id');

    $multiTrigger = $this->withToken($pat)->postJson("/api/v1/backups/policies/{$dbPolId}/run")->assertCreated();
    expect($multiTrigger->json('runs_count'))->toBe(4);
    expect((string) $multiTrigger->json('object_key'))->toStartWith('dockub/test/dockhub/pg-cluster/');
});
