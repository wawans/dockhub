<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Domains\Docker\Models\Container;
use App\Domains\Nodes\Models\Node;
use App\Domains\Projects\Models\Application;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Models\InstanceSetting;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use Illuminate\Console\Command;

final class EnableMeshCommand extends Command
{
    protected $signature = 'dockhub:enable-mesh
        {--mesh-ip= : Private mesh IP address (Tailscale, Headscale, WireGuard, or private LAN; never public or loopback)}
        {--mesh-provider= : Optional mesh provider (tailscale|headscale|custom); auto-inferred when omitted}
        {--port=9443 : Hub gRPC port (default 9443)}
        {--json : Output JSON summary}';

    protected $description = 'Upgrade standalone Control Plane database state (hub_mesh_addr and local node private_ip) to multi-node private mesh';

    public function handle(InstanceSettingsResolver $settings, RecordAuditLogAction $audit): int
    {
        $meshIp = trim((string) $this->option('mesh-ip'), " \t\n\r[]");
        $port = (int) $this->option('port');
        if ($meshIp === '') {
            $this->error('--mesh-ip is required.');

            return self::FAILURE;
        }
        if ($port < 1 || $port > 65535) {
            $this->error('--port must be between 1 and 65535.');

            return self::FAILURE;
        }

        $formattedAddr = str_contains($meshIp, ':') ? "[{$meshIp}]:{$port}" : "{$meshIp}:{$port}";
        $check = $settings->validateHubMeshAddress($formattedAddr);
        if (! $check['ok']) {
            $this->error($check['error'] ?? 'Invalid mesh IP address.');

            return self::FAILURE;
        }
        if ($settings->isLoopbackAddress($formattedAddr)) {
            $this->error('Loopback addresses (127.0.0.0/8, ::1) cannot be used for multi-node mesh.');

            return self::FAILURE;
        }

        $provider = strtolower(trim((string) $this->option('mesh-provider')));
        if ($provider === '') {
            $provider = $this->inferMeshProvider($meshIp);
        }
        if (! in_array($provider, ['tailscale', 'headscale', 'custom'], true)) {
            $this->error("Invalid --mesh-provider '{$provider}'. Use tailscale, headscale, or custom.");

            return self::FAILURE;
        }

        $effective = $settings->effective();
        $previousHubAddr = $effective['hub_mesh_addr'];

        $setting = $settings->record() ?? new InstanceSetting;
        $setting->fill([
            'instance_name' => $effective['instance_name'],
            'panel_url' => $effective['panel_url'],
            'hub_mesh_addr' => $formattedAddr,
            'default_mesh_provider' => $provider,
            'timezone' => $effective['timezone'],
            'sync_traefik_panel_config' => $effective['sync_traefik_panel_config'],
        ]);
        $setting->save();

        $cpNode = Node::query()
            ->where('is_control_plane', true)
            ->orderBy('created_at')
            ->first();

        $previousNodeIp = null;
        $appsNeedingRedeploy = [];

        if ($cpNode !== null) {
            $previousNodeIp = $cpNode->private_ip;
            $cpNode->forceFill([
                'private_ip' => $meshIp,
                'mesh_provider' => $provider,
            ])->save();

            if ($previousNodeIp !== $meshIp) {
                $affectedContainers = Container::query()
                    ->where('node_id', $cpNode->id)
                    ->where('managed_type', 'application')
                    ->where('state', 'running')
                    ->get();

                $appIds = [];
                foreach ($affectedContainers as $ctr) {
                    if ($ctr->isSystem()) {
                        continue;
                    }
                    $bindsOldIp = false;
                    foreach ($ctr->ports as $portSpec) {
                        if (str_contains((string) $portSpec, $previousNodeIp.':')) {
                            $bindsOldIp = true;
                            break;
                        }
                    }
                    if ($bindsOldIp && is_string($ctr->managed_id) && $ctr->managed_id !== '') {
                        $appIds[$ctr->managed_id] = $ctr->managed_owner ?? $ctr->name;
                    }
                }

                if ($appIds !== []) {
                    $apps = Application::query()
                        ->whereIn('id', array_keys($appIds))
                        ->orderBy('name')
                        ->get(['id', 'name', 'slug']);

                    foreach ($apps as $app) {
                        $appsNeedingRedeploy[] = [
                            'id' => $app->id,
                            'name' => $app->name,
                            'slug' => $app->slug,
                        ];
                    }
                }
            }
        }

        $audit->execute(
            action: 'cluster.mesh_enabled',
            workspaceId: $cpNode?->workspace_id,
            targetType: 'instance_setting',
            targetId: $setting->id,
            metadata: [
                'previous_hub_mesh_addr' => $previousHubAddr,
                'hub_mesh_addr' => $formattedAddr,
                'mesh_provider' => $provider,
                'control_plane_node_id' => $cpNode?->id,
                'previous_node_private_ip' => $previousNodeIp,
                'node_private_ip' => $cpNode !== null ? $meshIp : null,
                'apps_needing_redeploy' => array_column($appsNeedingRedeploy, 'name'),
            ],
            actorType: 'system',
        );

        if ((bool) $this->option('json')) {
            $this->output->writeln((string) json_encode([
                'hub_mesh_addr' => $formattedAddr,
                'mesh_provider' => $provider,
                'previous_hub_mesh_addr' => $previousHubAddr,
                'control_plane_node_id' => $cpNode?->id,
                'control_plane_node_name' => $cpNode?->name,
                'previous_node_private_ip' => $previousNodeIp,
                'node_private_ip' => $cpNode !== null ? $meshIp : null,
                'apps_needing_redeploy' => $appsNeedingRedeploy,
            ], JSON_UNESCAPED_SLASHES));

            return self::SUCCESS;
        }

        $this->info("Instance hub_mesh_addr updated: {$previousHubAddr} -> {$formattedAddr} ({$provider})");
        if ($cpNode !== null) {
            $this->info("Control plane node '{$cpNode->name}' private_ip updated: {$previousNodeIp} -> {$meshIp}");
        }
        if ($appsNeedingRedeploy !== []) {
            $this->warn('Existing applications still have ports bound to '.$previousNodeIp.'.');
            $this->line('HTTP traffic through Traefik keeps working with zero downtime, but redeploy these apps to rebind their ports onto '.$meshIp.' for cross-node reachability:');
            foreach ($appsNeedingRedeploy as $app) {
                $this->line("  - {$app['name']} ({$app['slug']})");
            }
        } else {
            $this->line('No running applications need rebinding. You can now enroll remote servers from Infrastructure -> Nodes -> Add Server.');
        }

        return self::SUCCESS;
    }

    private function inferMeshProvider(string $ip): string
    {
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            $long = ip2long($ip);
            if ($long !== false) {
                $u = (int) sprintf('%u', $long);
                if (($u & 0xFFC00000) === 0x64400000) {
                    return 'tailscale';
                }
            }
        }

        return 'custom';
    }
}
