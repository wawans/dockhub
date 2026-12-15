<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

uses(RefreshDatabase::class);

it('manages Control Plane general settings with Sudo Mode, mesh IP guard, dynamic enrollment URLs, and remote agent upgrade', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@example.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;

    // 1. Read default general settings
    $this->withToken($pat)
        ->getJson('/api/v1/settings/general')
        ->assertOk()
        ->assertJsonPath('can_manage', true)
        ->assertJsonStructure(['instance_name', 'panel_url', 'hub_mesh_addr', 'hub_certificate']);

    // 2. Updating general settings requires Sudo Mode
    $this->withToken($pat)
        ->patchJson('/api/v1/settings/general', [
            'instance_name' => 'Dockhub Staging',
            'panel_url' => 'https://panel.example.test',
            'hub_mesh_addr' => '100.64.0.10:9443',
            'default_mesh_provider' => 'tailscale',
            'timezone' => 'Asia/Jakarta',
            'sync_traefik_panel_config' => false,
        ])
        ->assertStatus(423);

    // Confirm Sudo Mode
    $this->withToken($pat)
        ->postJson('/api/v1/auth/sudo/confirm', ['password' => 'AdminPass123!'])
        ->assertOk();

    // 3. Rejects 0.0.0.0 and public IPs for Hub gRPC
    foreach (['0.0.0.0:9443', '8.8.8.8:9443', '168.110.200.36:9443'] as $blockedAddr) {
        $this->withToken($pat)
            ->patchJson('/api/v1/settings/general', [
                'instance_name' => 'Dockhub Staging',
                'panel_url' => 'https://panel.example.test',
                'hub_mesh_addr' => $blockedAddr,
                'default_mesh_provider' => 'tailscale',
                'timezone' => 'UTC',
                'sync_traefik_panel_config' => false,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['hub_mesh_addr']);
    }

    // 4. Accepts Tailscale CGNAT mesh IP and updates enrollment one-liner dynamically
    $this->withToken($pat)
        ->patchJson('/api/v1/settings/general', [
            'instance_name' => 'Dockhub Staging',
            'panel_url' => 'https://panel.example.test/',
            'hub_mesh_addr' => '100.64.0.10:9443',
            'default_mesh_provider' => 'tailscale',
            'timezone' => 'Asia/Jakarta',
            'sync_traefik_panel_config' => false,
        ])
        ->assertOk()
        ->assertJsonPath('instance_name', 'Dockhub Staging')
        ->assertJsonPath('panel_url', 'https://panel.example.test')
        ->assertJsonPath('hub_mesh_addr', '100.64.0.10:9443');

    $tokenRes = $this->withToken($pat)->postJson('/api/v1/nodes/enrollment-tokens', [
        'mesh_provider' => 'tailscale',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
    ])->assertCreated();

    $installCmd = (string) $tokenRes->json('install_command');
    expect($installCmd)->toContain('https://panel.example.test/install-agent.sh')
        ->and($installCmd)->toContain('--api-url=https://panel.example.test')
        ->and($installCmd)->toContain("--hub-addr='100.64.0.10:9443'");

    // 5. Enroll a worker node and test downloads + remote upgrade_agent dispatch
    $enroll = $this->postJson('/api/v1/internal/agent/enroll', [
        'token' => (string) $tokenRes->json('token'),
        'name' => 'worker-ts-01',
        'private_ip' => '100.64.0.20',
        'architecture' => 'amd64',
        'specs' => ['docker_version' => '29.10.2', 'agent_version' => '0.1.0'],
    ])->assertCreated();

    $nodeId = (string) $enroll->json('node_id');

    $tmpDownloads = sys_get_temp_dir().'/dockhub-dl-'.bin2hex(random_bytes(4));
    mkdir($tmpDownloads, 0o755, true);
    $fakeBinary = 'fake-agent-binary-payload';
    $fakeSha = hash('sha256', $fakeBinary);
    file_put_contents($tmpDownloads.'/dockhub-agent-linux-amd64', $fakeBinary);
    file_put_contents($tmpDownloads.'/dockhub-agent-linux-amd64.sha256', "{$fakeSha}  dockhub-agent-linux-amd64\n");
    file_put_contents($tmpDownloads.'/latest.json', (string) json_encode([
        'version' => '0.2.0-test',
        'commit' => 'abc1234',
        'built_at' => '2026-12-11T16:00:00Z',
        'artifacts' => [
            'amd64' => [
                'filename' => 'dockhub-agent-linux-amd64',
                'sha256' => $fakeSha,
            ],
        ],
    ]));

    config(['dockhub.downloads_dir' => $tmpDownloads]);

    try {
        // Allowlisted download works; unknown filename is 404
        $dlRes = $this->get('/downloads/latest.json')->assertOk();
        $manifest = json_decode((string) file_get_contents($dlRes->getFile()->getPathname()), true);
        expect(is_array($manifest) ? ($manifest['version'] ?? null) : null)->toBe('0.2.0-test');
        $this->get('/downloads/not-allowed.txt')->assertNotFound();

        // Node listing flags agent_update_available = true
        $this->withToken($pat)
            ->getJson('/api/v1/nodes')
            ->assertOk()
            ->assertJsonPath('data.0.latest_agent_version', '0.2.0-test')
            ->assertJsonPath('data.0.agent_update_available', true);

        // Control Plane system version endpoint exposes real configured version & update CLI command
        config()->set('dockhub.version', 'v1.0.0-rc.1');
        $this->withToken($pat)
            ->getJson('/api/v1/system/version')
            ->assertOk()
            ->assertJsonPath('installed_version', 'v1.0.0-rc.1')
            ->assertJsonPath('update_command', 'sudo dockhub server update --version=v1.0.0-rc.1');

        // Remote agent upgrade dispatches upgrade_agent command with exact URL and sha256
        config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
        Http::fake([
            "*/internal/nodes/{$nodeId}/command" => Http::response([
                'ok' => true,
                'result' => ['restarting' => 'true'],
            ], 200),
        ]);

        $this->withToken($pat)
            ->postJson("/api/v1/nodes/{$nodeId}/upgrade-agent")
            ->assertOk()
            ->assertJsonPath('status', 'upgrading')
            ->assertJsonPath('target_version', '0.2.0-test')
            ->assertJsonPath('sha256', $fakeSha);

        Http::assertSent(function (Request $request) use ($nodeId, $fakeSha): bool {
            $body = $request->data();

            return str_contains($request->url(), "/internal/nodes/{$nodeId}/command")
                && ($body['type'] ?? null) === 'upgrade_agent'
                && ($body['payload']['download_url'] ?? null) === 'https://panel.example.test/downloads/dockhub-agent-linux-amd64'
                && ($body['payload']['sha256'] ?? null) === $fakeSha;
        });
    } finally {
        @unlink($tmpDownloads.'/dockhub-agent-linux-amd64');
        @unlink($tmpDownloads.'/dockhub-agent-linux-amd64.sha256');
        @unlink($tmpDownloads.'/latest.json');
        @rmdir($tmpDownloads);
    }
});
