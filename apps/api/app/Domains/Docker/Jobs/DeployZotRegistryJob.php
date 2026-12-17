<?php

declare(strict_types=1);

namespace App\Domains\Docker\Jobs;

use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Nodes\Services\InternalCertificateAuthority;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Throwable;

/**
 * Asynchronously deploys a Managed Zot OCI Registry container onto the selected
 * worker/builder node via dockhub-hub -> dockhub-agent with live streaming logs.
 */
final class DeployZotRegistryJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;

    public int $timeout = 240;

    public function __construct(
        public readonly string $registryId,
        public readonly int $port = 5000,
    ) {}

    public function handle(HubClient $hub, InternalCertificateAuthority $ca): void
    {
        $registry = ContainerRegistry::query()
            ->with('managedNode')
            ->find($this->registryId);

        if ($registry === null || ! $registry->is_managed_zot) {
            return;
        }

        $node = $registry->managedNode;
        if ($node === null) {
            $this->markFailed($registry, 'No target worker/builder server assigned for Managed Zot.');

            return;
        }

        $bindIp = trim($node->private_ip);
        if ($bindIp === '') {
            $this->markFailed($registry, "Server '{$node->name}' has no private mesh/LAN IP configured.");

            return;
        }

        $this->appendLog($registry, '['.now()->toIso8601String()."] [worker] Dispatching Managed Zot rollout to {$node->name} ({$bindIp}:{$this->port})...");

        $username = trim((string) ($registry->username ?? 'dockhub-internal'));
        $plainPassword = (string) ($registry->password_encrypted ?? '');
        $htpasswdHash = $plainPassword !== '' ? password_hash($plainPassword, PASSWORD_BCRYPT) : '';

        // HTTPS via the Dockhub internal CA so every node's Docker daemon can push/pull without
        // `insecure-registries` (agents install the CA under /etc/docker/certs.d/<ip:port>/).
        $tls = null;
        if ($ca->isAvailable()) {
            try {
                $tls = $ca->issueServerCertificate("dockhub-registry-{$registry->id}", [$bindIp]);
                $this->appendLog($registry, '['.now()->toIso8601String()."] [tls] Issued an HTTPS certificate for {$bindIp} from the Dockhub internal CA (valid {$tls['expires_in_days']} days)");
            } catch (Throwable $e) {
                $this->markFailed($registry, 'Could not issue a TLS certificate for the registry: '.$e->getMessage());

                return;
            }
        } else {
            $this->appendLog($registry, '['.now()->toIso8601String().'] [warn] Dockhub internal CA is not configured; the registry will use plain HTTP and Docker will refuse pushes from other servers.');
        }

        try {
            $res = $hub->dispatchCommand(
                nodeId: $node->id,
                type: 'registry_deploy',
                payload: [
                    'driver' => 'zot',
                    'registry_id' => $registry->id,
                    'registry_name' => $registry->name,
                    'bind_ip' => $bindIp,
                    'port' => $this->port,
                    'username' => $username,
                    'htpasswd_hash' => $htpasswdHash,
                    'architecture' => $node->architecture,
                    'tls_cert_pem' => $tls['cert_pem'] ?? '',
                    'tls_key_pem' => $tls['key_pem'] ?? '',
                    'ca_cert_pem' => $tls['ca_cert_pem'] ?? '',
                ],
                timeoutSeconds: 180,
                requireConnected: true,
            );

            $registry->refresh();
            if ($res === null || (array_key_exists('ok', $res) && ! (bool) $res['ok'])) {
                $rawErr = is_array($res) && is_string($res['error'] ?? null) && $res['error'] !== ''
                    ? $res['error']
                    : "Server '{$node->name}' did not confirm registry deployment.";
                $this->markFailed($registry, $this->humanizeAgentError($rawErr, $node->name, $node->specs));

                return;
            }

            /** @var array<string, mixed> $meta */
            $meta = is_array($res['meta'] ?? null) ? $res['meta'] : (is_array($res['result'] ?? null) ? $res['result'] : $res);
            $containerId = is_string($meta['container_id'] ?? null) ? trim($meta['container_id']) : null;
            $containerName = is_string($meta['container_name'] ?? null) ? trim($meta['container_name']) : null;
            $volumeName = is_string($meta['volume_name'] ?? null) ? trim($meta['volume_name']) : null;
            $registryUrl = is_string($meta['registry_url'] ?? null) && trim($meta['registry_url']) !== ''
                ? trim($meta['registry_url'])
                : ($tls !== null ? 'https' : 'http')."://{$bindIp}:{$this->port}";

            $logs = is_array($registry->deploy_logs) ? $registry->deploy_logs : [];
            $logs[] = '['.now()->toIso8601String()."] [done] Managed Zot active at {$registryUrl}";

            $registry->forceFill([
                'status' => 'online',
                'registry_url' => $registryUrl,
                'container_id' => $containerId !== '' ? $containerId : $registry->container_id,
                'container_name' => $containerName !== '' ? $containerName : $registry->container_name,
                'volume_name' => $volumeName !== '' ? $volumeName : $registry->volume_name,
                'deploy_logs' => array_slice($logs, -250),
                'last_error' => null,
            ])->save();
        } catch (Throwable $e) {
            $registry->refresh();
            $this->markFailed($registry, $this->humanizeAgentError($e->getMessage(), $node->name, $node->specs));
        }
    }

    /**
     * @param  array<string, mixed>  $nodeSpecs
     */
    private function humanizeAgentError(string $error, string $nodeName, array $nodeSpecs): string
    {
        if (str_contains($error, 'unsupported command type')) {
            $ver = is_string($nodeSpecs['agent_version'] ?? null) && trim($nodeSpecs['agent_version']) !== ''
                ? trim($nodeSpecs['agent_version'])
                : 'outdated';

            return "Server '{$nodeName}' is running an older Dockhub agent ({$ver}) that does not support private registry deployments yet. Update the server agent and click Retry.";
        }

        return $error;
    }

    private function appendLog(ContainerRegistry $registry, string $line): void
    {
        $logs = is_array($registry->deploy_logs) ? $registry->deploy_logs : [];
        $logs[] = $line;
        $registry->forceFill(['deploy_logs' => array_slice($logs, -250)])->save();
    }

    private function markFailed(ContainerRegistry $registry, string $error): void
    {
        $logs = is_array($registry->deploy_logs) ? $registry->deploy_logs : [];
        $logs[] = '['.now()->toIso8601String()."] [error] {$error}";
        $registry->forceFill([
            'status' => 'failed',
            'last_error' => $error,
            'deploy_logs' => array_slice($logs, -250),
        ])->save();
    }
}
