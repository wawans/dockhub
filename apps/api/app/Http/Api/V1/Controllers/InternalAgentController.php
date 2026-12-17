<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Deployments\Models\Deployment;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Docker\Models\DockerImage;
use App\Domains\Docker\Models\DockerNetwork;
use App\Domains\Docker\Models\DockerVolume;
use App\Domains\Nodes\Actions\ExchangeEnrollmentTokenAction;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Models\NodeMetric;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * Internal endpoints used by dockhub-agent enrollment and dockhub-hub telemetry bridge.
 */
final class InternalAgentController extends Controller
{
    public function enroll(
        Request $request,
        ExchangeEnrollmentTokenAction $action,
        InstanceSettingsResolver $settings,
    ): JsonResponse {
        $validated = $request->validate([
            'token' => ['required', 'string'],
            'name' => ['required', 'string', 'max:120'],
            'private_ip' => ['required', 'ip'],
            'public_ip' => ['nullable', 'ip'],
            'architecture' => ['required', 'in:amd64,arm64'],
            'supports_disk_quota' => ['sometimes', 'boolean'],
            'specs' => ['sometimes', 'array'],
            'client_cert_serial' => ['nullable', 'string', 'max:128'],
        ]);

        /** @var array<string, mixed> $specs */
        $specs = is_array($validated['specs'] ?? null) ? $validated['specs'] : [];

        $result = $action->execute(
            plainToken: (string) $validated['token'],
            nodeName: (string) $validated['name'],
            privateIp: (string) $validated['private_ip'],
            publicIp: isset($validated['public_ip']) ? (string) $validated['public_ip'] : null,
            architecture: (string) $validated['architecture'],
            supportsDiskQuota: (bool) ($validated['supports_disk_quota'] ?? false),
            specs: $specs,
            clientCertSerial: isset($validated['client_cert_serial']) ? (string) $validated['client_cert_serial'] : null,
        );

        $payload = [
            'node_id' => $result['node']->id,
            'agent_token' => $result['agent_token'],
            'api_url' => $settings->panelUrl(),
            'hub_addr' => $settings->hubMeshAddr(),
            'roles' => $result['node']->roles,
            'max_concurrent_builds' => $result['node']->max_concurrent_builds,
        ];

        $mtls = $this->issueNodeClientCertificate($result['node']);
        if ($mtls !== null) {
            $payload['ca_cert_pem'] = $mtls['ca_cert_pem'];
            $payload['client_cert_pem'] = $mtls['client_cert_pem'];
            $payload['client_key_pem'] = $mtls['client_key_pem'];
            $payload['client_cert_serial'] = $mtls['serial'];
        }

        return response()->json($payload, 201);
    }

    public function installAgentScript(): Response
    {
        $scriptPath = base_path('../../deploy/install-agent.sh');
        if (is_file($scriptPath)) {
            $content = (string) file_get_contents($scriptPath);
        } else {
            $content = $this->embeddedInstallAgentScript();
        }

        return response($content, 200, [
            'Content-Type' => 'text/x-shellscript; charset=utf-8',
            'Cache-Control' => 'no-store',
        ]);
    }

    public function downloadAgentArtifact(string $filename): BinaryFileResponse
    {
        $allowed = [
            'dockhub-agent-linux-amd64' => 'application/octet-stream',
            'dockhub-agent-linux-arm64' => 'application/octet-stream',
            'dockhub-agent-linux-amd64.sha256' => 'text/plain; charset=utf-8',
            'dockhub-agent-linux-arm64.sha256' => 'text/plain; charset=utf-8',
            'latest.json' => 'application/json; charset=utf-8',
        ];

        if (! isset($allowed[$filename])) {
            abort(404, 'Artifact not found.');
        }

        $dir = trim((string) config('dockhub.downloads_dir', ''));
        if ($dir === '') {
            $dir = '/opt/dockhub/downloads';
        }
        $path = rtrim($dir, '/').'/'.$filename;
        if (! is_file($path) || ! is_readable($path)) {
            abort(404, 'Agent binary not published on this Control Plane.');
        }

        return response()->file($path, [
            'Content-Type' => $allowed[$filename],
            'Cache-Control' => 'no-store',
        ]);
    }

    public function appendDeploymentLog(Request $request, Deployment $deployment): JsonResponse
    {
        $this->assertInternalHubSecret($request);

        $validated = $request->validate([
            'line' => ['required', 'string', 'max:4000'],
        ]);

        $line = trim((string) $validated['line']);
        if ($line !== '') {
            DB::transaction(function () use ($deployment, $line): void {
                $fresh = Deployment::query()->lockForUpdate()->find($deployment->id);
                if ($fresh === null) {
                    return;
                }
                $logs = $fresh->logs;
                if (count($logs) >= 500) {
                    $logs = array_slice($logs, -499);
                }
                $logs[] = '['.now()->toIso8601String()."] {$line}";
                $fresh->forceFill(['logs' => $logs])->save();
            });
        }

        return response()->json(['ok' => true]);
    }

    public function appendRegistryLog(Request $request, ContainerRegistry $registry): JsonResponse
    {
        $this->assertInternalHubSecret($request);

        $validated = $request->validate([
            'line' => ['required', 'string', 'max:4000'],
        ]);

        $line = trim((string) $validated['line']);
        if ($line !== '') {
            DB::transaction(function () use ($registry, $line): void {
                $fresh = ContainerRegistry::query()->lockForUpdate()->find($registry->id);
                if ($fresh === null) {
                    return;
                }
                $logs = is_array($fresh->deploy_logs) ? $fresh->deploy_logs : [];
                if (count($logs) >= 250) {
                    $logs = array_slice($logs, -249);
                }
                $logs[] = '['.now()->toIso8601String()."] {$line}";
                $fresh->forceFill(['deploy_logs' => $logs])->save();
            });
        }

        return response()->json(['ok' => true]);
    }

    public function verifyAgentToken(Request $request): JsonResponse
    {
        $this->assertInternalHubSecret($request);

        $validated = $request->validate([
            'node_id' => ['required', 'uuid'],
            'agent_token' => ['required', 'string'],
        ]);

        $node = Node::query()->find((string) $validated['node_id']);
        $expected = hash('sha256', (string) $validated['agent_token']);
        $valid = $node !== null && hash_equals($node->agent_token_hash, $expected);

        return response()->json([
            'valid' => $valid,
            'node_id' => $node?->id,
            'status' => $node?->status,
        ], $valid ? 200 : 401);
    }

    public function ingestMetrics(Request $request, Node $node): JsonResponse
    {
        $this->assertInternalHubSecret($request);

        $validated = $request->validate([
            'cpu_pct' => ['required', 'numeric', 'min:0', 'max:100'],
            'mem_used_bytes' => ['required', 'integer', 'min:0'],
            'mem_total_bytes' => ['required', 'integer', 'min:1'],
            'disk_used_bytes' => ['required', 'integer', 'min:0'],
            'disk_total_bytes' => ['required', 'integer', 'min:1'],
            'net_rx_bps' => ['sometimes', 'integer', 'min:0'],
            'net_tx_bps' => ['sometimes', 'integer', 'min:0'],
            'load_1m' => ['sometimes', 'numeric', 'min:0'],
            'agent_version' => ['nullable', 'string', 'max:64'],
            'docker_version' => ['nullable', 'string', 'max:64'],
            'uptime_seconds' => ['sometimes', 'integer', 'min:0'],
            'supports_disk_quota' => ['sometimes', 'boolean'],
        ]);

        NodeMetric::query()->create([
            'ts' => now(),
            'node_id' => $node->id,
            'cpu_pct' => (float) $validated['cpu_pct'],
            'mem_used_bytes' => (int) $validated['mem_used_bytes'],
            'mem_total_bytes' => (int) $validated['mem_total_bytes'],
            'disk_used_bytes' => (int) $validated['disk_used_bytes'],
            'disk_total_bytes' => (int) $validated['disk_total_bytes'],
            'net_rx_bps' => (int) ($validated['net_rx_bps'] ?? 0),
            'net_tx_bps' => (int) ($validated['net_tx_bps'] ?? 0),
            'load_1m' => (float) ($validated['load_1m'] ?? 0),
        ]);

        $specs = $node->specs;
        if (isset($validated['agent_version']) && $validated['agent_version'] !== '') {
            $specs['agent_version'] = (string) $validated['agent_version'];
        }
        if (isset($validated['docker_version']) && $validated['docker_version'] !== '') {
            $specs['docker_version'] = (string) $validated['docker_version'];
        }
        if (isset($validated['uptime_seconds'])) {
            $specs['uptime'] = $this->formatUptime((int) $validated['uptime_seconds']);
        }

        $nodeUpdates = [
            'status' => 'online',
            'specs' => $specs,
            'last_heartbeat_at' => now(),
        ];
        if (array_key_exists('supports_disk_quota', $validated)) {
            $nodeUpdates['supports_disk_quota'] = (bool) $validated['supports_disk_quota'];
        }

        $node->forceFill($nodeUpdates)->save();

        return response()->json(['ok' => true]);
    }

    /**
     * Upserts live Docker inventory (containers, volumes, networks, images) pushed by a worker agent via dockhub-hub.
     */
    public function ingestInventory(Request $request, Node $node): JsonResponse
    {
        $this->assertInternalHubSecret($request);

        $validated = $request->validate([
            'containers' => ['sometimes', 'array'],
            'volumes' => ['sometimes', 'array'],
            'networks' => ['sometimes', 'array'],
            'images' => ['sometimes', 'array'],
        ]);

        $now = now();

        DB::transaction(function () use ($node, $validated, $now): void {
            if (isset($validated['containers']) && is_array($validated['containers'])) {
                $validItems = [];
                $seenIds = [];
                foreach ($validated['containers'] as $item) {
                    if (! is_array($item) || empty($item['docker_container_id'])) {
                        continue;
                    }
                    $cid = (string) $item['docker_container_id'];
                    $seenIds[] = $cid;
                    $validItems[] = $item;
                }

                // Prune removed containers BEFORE upserting replacements so recreated containers
                // reusing the same (node_id, bound_tailnet_port) never trip the running unique index.
                $pruneQuery = Container::query()->where('node_id', $node->id);
                if ($seenIds !== []) {
                    $pruneQuery->whereNotIn('docker_container_id', $seenIds);
                }
                $pruneQuery->delete();

                // Upsert non-running containers first so stopped containers release their port slots
                // before newly running containers claim them.
                usort($validItems, static function (array $a, array $b): int {
                    $aRunning = ((string) ($a['state'] ?? 'running')) === 'running' ? 1 : 0;
                    $bRunning = ((string) ($b['state'] ?? 'running')) === 'running' ? 1 : 0;

                    return $aRunning <=> $bRunning;
                });

                $claimedRunningPorts = [];

                foreach ($validItems as $item) {
                    $cid = (string) $item['docker_container_id'];
                    $labels = is_array($item['labels'] ?? null) ? $item['labels'] : [];
                    $isSystem = Container::isSystemLabels($labels);
                    $appId = is_string($labels['dockhub.application_id'] ?? null)
                        ? trim($labels['dockhub.application_id'])
                        : '';
                    $managed = ! $isSystem && (($labels['dockhub.managed'] ?? null) === 'true' || $appId !== '');
                    $boundPort = isset($item['bound_port']) && (int) $item['bound_port'] > 0
                        ? (int) $item['bound_port']
                        : null;

                    $existing = Container::query()
                        ->where('node_id', $node->id)
                        ->where('docker_container_id', $cid)
                        ->first();

                    $resolvedManagedType = $isSystem
                        ? 'system'
                        : ($appId !== ''
                            ? 'application'
                            : ($managed ? 'application_process' : $existing?->managed_type));
                    $resolvedManagedId = $isSystem
                        ? null
                        : ($appId !== '' && Str::isUuid($appId)
                            ? $appId
                            : $existing?->managed_id);
                    $existingOwner = $existing !== null ? $existing->managed_owner : null;
                    $resolvedManagedOwner = $isSystem
                        ? 'Control Plane'
                        : ($managed
                            ? (string) ($labels['dockhub.owner'] ?? $existingOwner ?? 'Dockhub')
                            : $existingOwner);
                    $state = (string) ($item['state'] ?? 'running');
                    $resolvedBoundPort = $boundPort ?? $existing?->bound_tailnet_port;

                    if ($state === 'running' && $resolvedBoundPort !== null) {
                        if (isset($claimedRunningPorts[$resolvedBoundPort])) {
                            // Two running containers on distinct bind IPs share the same port number;
                            // keep the first owner to satisfy the per-node partial unique index.
                            $resolvedBoundPort = null;
                        } else {
                            Container::query()
                                ->where('node_id', $node->id)
                                ->where('docker_container_id', '!=', $cid)
                                ->where('state', 'running')
                                ->where('bound_tailnet_port', $resolvedBoundPort)
                                ->update(['bound_tailnet_port' => null]);

                            $claimedRunningPorts[$resolvedBoundPort] = true;
                        }
                    }

                    Container::query()->updateOrCreate(
                        ['node_id' => $node->id, 'docker_container_id' => $cid],
                        [
                            'name' => ltrim((string) ($item['name'] ?? $cid), '/'),
                            'image' => (string) ($item['image'] ?? 'unknown'),
                            'managed_type' => $resolvedManagedType,
                            'managed_id' => $resolvedManagedId,
                            'managed_owner' => $resolvedManagedOwner,
                            'state' => $state,
                            'health_status' => isset($item['health_status']) && (string) $item['health_status'] !== '' ? (string) $item['health_status'] : null,
                            'restart_policy' => (string) ($item['restart_policy'] ?? 'unless-stopped'),
                            'bound_tailnet_port' => $resolvedBoundPort,
                            'cpu_pct' => (float) ($item['cpu_pct'] ?? 0.0),
                            'mem_mb' => (int) ($item['mem_mb'] ?? 0),
                            'mem_limit_mb' => (int) ($item['mem_limit_mb'] ?? 0),
                            'disk_usage_bytes' => (int) ($item['disk_usage_bytes'] ?? 0),
                            'ports' => is_array($item['ports'] ?? null) ? array_values($item['ports']) : [],
                            'mounts' => is_array($item['mounts'] ?? null) ? array_values($item['mounts']) : [],
                            'networks' => is_array($item['networks'] ?? null) ? array_values($item['networks']) : [],
                            'labels' => $labels,
                            'last_synced_at' => $now,
                        ],
                    );
                }
            }

            if (isset($validated['volumes']) && is_array($validated['volumes'])) {
                $seenVols = [];
                foreach ($validated['volumes'] as $item) {
                    if (! is_array($item) || empty($item['name'])) {
                        continue;
                    }
                    $vName = (string) $item['name'];
                    $seenVols[] = $vName;
                    DockerVolume::query()->updateOrCreate(
                        ['node_id' => $node->id, 'name' => $vName],
                        [
                            'driver' => (string) ($item['driver'] ?? 'local'),
                            'mountpoint' => (string) ($item['mountpoint'] ?? "/var/lib/docker/volumes/{$vName}/_data"),
                            'size_bytes' => (int) ($item['size_bytes'] ?? 0),
                            'is_in_use' => (bool) ($item['is_in_use'] ?? false),
                            'attached_containers' => is_array($item['attached_containers'] ?? null)
                                ? array_values($item['attached_containers'])
                                : [],
                            'last_synced_at' => $now,
                        ],
                    );
                }

                DockerVolume::query()
                    ->where('node_id', $node->id)
                    ->whereNotIn('name', $seenVols)
                    ->delete();
            }

            if (isset($validated['networks']) && is_array($validated['networks'])) {
                $seenNets = [];
                foreach ($validated['networks'] as $item) {
                    if (! is_array($item) || empty($item['docker_network_id'])) {
                        continue;
                    }
                    $nid = (string) $item['docker_network_id'];
                    $seenNets[] = $nid;
                    $netLabels = is_array($item['labels'] ?? null) ? $item['labels'] : [];
                    $netName = (string) ($item['name'] ?? $nid);
                    $isManagedNet = ($netLabels['dockhub.managed'] ?? null) === 'true'
                        || is_string($netLabels['dockhub.application_id'] ?? null);
                    DockerNetwork::query()->updateOrCreate(
                        ['node_id' => $node->id, 'docker_network_id' => $nid],
                        [
                            'name' => $netName,
                            'driver' => (string) ($item['driver'] ?? 'bridge'),
                            'subnet' => isset($item['subnet']) && (string) $item['subnet'] !== '' ? (string) $item['subnet'] : null,
                            'internal_only' => (bool) ($item['internal_only'] ?? false),
                            'is_managed' => $isManagedNet,
                            'is_in_use' => (bool) ($item['is_in_use'] ?? false),
                            'attached_containers' => is_array($item['attached_containers'] ?? null)
                                ? array_values($item['attached_containers'])
                                : [],
                            'last_synced_at' => $now,
                        ],
                    );
                }

                DockerNetwork::query()
                    ->where('node_id', $node->id)
                    ->whereNotIn('docker_network_id', $seenNets)
                    ->delete();
            }

            if (isset($validated['images']) && is_array($validated['images'])) {
                $seenImgs = [];
                foreach ($validated['images'] as $item) {
                    if (! is_array($item) || empty($item['docker_image_id'])) {
                        continue;
                    }
                    $iid = (string) $item['docker_image_id'];
                    $seenImgs[] = $iid;
                    DockerImage::query()->updateOrCreate(
                        ['node_id' => $node->id, 'docker_image_id' => $iid],
                        [
                            'repository' => (string) ($item['repository'] ?? '<none>'),
                            'tag' => (string) ($item['tag'] ?? '<none>'),
                            'digest' => isset($item['digest']) ? (string) $item['digest'] : null,
                            'size_bytes' => (int) ($item['size_bytes'] ?? 0),
                            'architecture' => (string) ($item['architecture'] ?? $node->architecture),
                            'is_in_use' => (bool) ($item['is_in_use'] ?? false),
                            'is_dangling' => (bool) ($item['is_dangling'] ?? false),
                            'containers_count' => (int) ($item['containers_count'] ?? 0),
                            'used_by_containers' => is_array($item['used_by_containers'] ?? null)
                                ? array_values($item['used_by_containers'])
                                : [],
                            'last_synced_at' => $now,
                        ],
                    );
                }

                DockerImage::query()
                    ->where('node_id', $node->id)
                    ->whereNotIn('docker_image_id', $seenImgs)
                    ->delete();
            }
        });

        $specs = $node->specs;
        $specs['containers_count'] = Container::query()
            ->where('node_id', $node->id)
            ->get()
            ->reject(static fn (Container $c): bool => $c->isSystem())
            ->count();
        $node->forceFill(['status' => 'online', 'specs' => $specs, 'last_heartbeat_at' => $now])->save();

        return response()->json(['ok' => true]);
    }

    /**
     * @return array{ca_cert_pem: string, client_cert_pem: string, client_key_pem: string, serial: string}|null
     */
    private function issueNodeClientCertificate(Node $node): ?array
    {
        $caCertPath = trim((string) config('dockhub.ca_cert_path', ''));
        $caKeyPath = trim((string) config('dockhub.ca_key_path', ''));
        if ($caCertPath === '' || $caKeyPath === '' || ! is_readable($caCertPath) || ! is_readable($caKeyPath)) {
            return null;
        }
        if (! function_exists('openssl_pkey_new')) {
            return null;
        }

        $caCertPem = (string) file_get_contents($caCertPath);
        $caKeyPem = (string) file_get_contents($caKeyPath);
        $key = openssl_pkey_new([
            'private_key_type' => OPENSSL_KEYTYPE_EC,
            'curve_name' => 'prime256v1',
        ]);
        if ($key === false) {
            return null;
        }

        $csr = openssl_csr_new(['O' => 'Dockhub Node', 'CN' => $node->id], $key, ['digest_alg' => 'sha256']);
        if ($csr === false || $csr === true) {
            return null;
        }

        $serial = random_int(100000, PHP_INT_MAX);
        $x509 = openssl_csr_sign($csr, $caCertPem, $caKeyPem, 90, ['digest_alg' => 'sha256'], $serial);
        if ($x509 === false) {
            return null;
        }

        $clientCertPem = '';
        $clientKeyPem = '';
        if (! openssl_x509_export($x509, $clientCertPem) || ! openssl_pkey_export($key, $clientKeyPem)) {
            return null;
        }

        $serialHex = dechex($serial);
        $node->forceFill(['client_cert_serial' => $serialHex])->save();

        return [
            'ca_cert_pem' => $caCertPem,
            'client_cert_pem' => $clientCertPem,
            'client_key_pem' => $clientKeyPem,
            'serial' => $serialHex,
        ];
    }

    private function formatUptime(int $seconds): string
    {
        if ($seconds < 60) {
            return "{$seconds}s";
        }
        $days = intdiv($seconds, 86400);
        $hours = intdiv($seconds % 86400, 3600);
        $mins = intdiv($seconds % 3600, 60);
        if ($days > 0) {
            return "{$days}d {$hours}h";
        }
        if ($hours > 0) {
            return "{$hours}h {$mins}m";
        }

        return "{$mins}m";
    }

    private function embeddedInstallAgentScript(): string
    {
        return <<<'BASH'
#!/usr/bin/env bash
set -euo pipefail

TOKEN=""
HUB_ADDR=""
API_URL=""
MESH_PROVIDER="tailscale"
NODE_NAME="$(hostname -s)"
PRIVATE_IP=""
MESH_IFACE=""
LOCAL_BINARY=""
ENROLLMENT_FILE=""

for arg in "$@"; do
  case "${arg}" in
    --token=*) TOKEN="${arg#*=}" ;;
    --hub-addr=*) HUB_ADDR="${arg#*=}" ;;
    --api-url=*) API_URL="${arg#*=}" ;;
    --mesh=*) MESH_PROVIDER="${arg#*=}" ;;
    --name=*) NODE_NAME="${arg#*=}" ;;
    --private-ip=*) PRIVATE_IP="${arg#*=}" ;;
    --mesh-iface=*) MESH_IFACE="${arg#*=}" ;;
    --local-binary=*) LOCAL_BINARY="${arg#*=}" ;;
    --enrollment-file=*) ENROLLMENT_FILE="${arg#*=}" ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run install-agent.sh as root (sudo)." >&2
  exit 1
fi
if [[ -z "${API_URL}" || ( -z "${TOKEN}" && -z "${ENROLLMENT_FILE}" ) ]]; then
  echo "Missing required flags: --token=..., --api-url=..." >&2
  exit 1
fi

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64|amd64) GOARCH="amd64" ;;
  aarch64|arm64) GOARCH="arm64" ;;
  *) echo "Unsupported architecture: ${ARCH}" >&2; exit 1 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sh
fi

if [[ -z "${PRIVATE_IP}" ]]; then
  if [[ "${MESH_PROVIDER}" == "tailscale" ]] && command -v tailscale >/dev/null 2>&1; then
    PRIVATE_IP="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  elif [[ -n "${MESH_IFACE}" ]]; then
    PRIVATE_IP="$(ip -4 addr show dev "${MESH_IFACE}" 2>/dev/null | awk '/inet /{print $2}' | cut -d/ -f1 | head -n1 || true)"
  fi
fi
if [[ -z "${PRIVATE_IP}" ]]; then
  PRIVATE_IP="$(hostname -I | awk '{print $1}')"
fi

mkdir -p /etc/dockhub/certs
chmod 700 /etc/dockhub /etc/dockhub/certs

if [[ -n "${ENROLLMENT_FILE}" ]]; then
  if [[ ! -r "${ENROLLMENT_FILE}" ]]; then
    echo "ERROR: Cannot read enrollment file: ${ENROLLMENT_FILE}" >&2
    exit 1
  fi
  echo "==> Configuring local node '${NODE_NAME}' (${GOARCH}, ip=${PRIVATE_IP}, mesh=${MESH_PROVIDER})..."
  cp "${ENROLLMENT_FILE}" /etc/dockhub/agent-enrollment.json
  chmod 600 /etc/dockhub/agent-enrollment.json
else
  echo "==> Enrolling worker node '${NODE_NAME}' (${GOARCH}, ip=${PRIVATE_IP}, mesh=${MESH_PROVIDER})..."
  ENROLL_RES="$(curl -fsSL -X POST "${API_URL%/}/api/v1/internal/agent/enroll" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json" \
    -d "{\"token\":\"${TOKEN}\",\"name\":\"${NODE_NAME}\",\"private_ip\":\"${PRIVATE_IP}\",\"architecture\":\"${GOARCH}\"}")"

  printf '%s\n' "${ENROLL_RES}" >/etc/dockhub/agent-enrollment.json
  chmod 600 /etc/dockhub/agent-enrollment.json
fi

MTLS_FLAGS=""
if command -v python3 >/dev/null 2>&1; then
  if python3 - "${API_URL%/}" "${HUB_ADDR}" <<'PY' 2>/dev/null; then
import json, os, sys
api_url, hub_addr = sys.argv[1], sys.argv[2]
p = "/etc/dockhub/agent-enrollment.json"
d = json.load(open(p))
changed = False
if api_url and d.get("api_url") != api_url:
    d["api_url"] = api_url
    changed = True
if hub_addr and d.get("hub_addr") != hub_addr:
    d["hub_addr"] = hub_addr
    changed = True
if changed:
    with open(p, "w") as f:
        json.dump(d, f)
        f.write("\n")
    os.chmod(p, 0o600)
if d.get("ca_cert_pem") and d.get("client_cert_pem") and d.get("client_key_pem"):
    open("/etc/dockhub/certs/ca.crt", "w").write(d["ca_cert_pem"])
    open("/etc/dockhub/certs/node.crt", "w").write(d["client_cert_pem"])
    open("/etc/dockhub/certs/node.key", "w").write(d["client_key_pem"])
    os.chmod("/etc/dockhub/certs/node.key", 0o600)
    os.chmod("/etc/dockhub/certs/ca.crt", 0o644)
    os.chmod("/etc/dockhub/certs/node.crt", 0o644)
    raise SystemExit(0)
raise SystemExit(1)
PY
    MTLS_FLAGS=" --cert=/etc/dockhub/certs/node.crt --key=/etc/dockhub/certs/node.key --ca=/etc/dockhub/certs/ca.crt"
  fi
fi

cat >/etc/systemd/system/dockhub-agent.service <<EOF
[Unit]
Description=Dockhub Worker & Builder Agent (mTLS outbound gRPC)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/dockhub-agent run --config=/etc/dockhub/agent-enrollment.json${MTLS_FLAGS}
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload

if [[ -n "${LOCAL_BINARY}" && -r "${LOCAL_BINARY}" ]]; then
  echo "==> Installing pre-verified dockhub-agent (${GOARCH}) from ${LOCAL_BINARY}..."
  if [[ -r "${LOCAL_BINARY}.sha256" ]]; then
    EXPECTED_SHA="$(awk '{print tolower($1); exit}' "${LOCAL_BINARY}.sha256")"
    ACTUAL_SHA="$(sha256sum "${LOCAL_BINARY}" | awk '{print tolower($1)}')"
    if [[ -n "${EXPECTED_SHA}" && "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]]; then
      echo "ERROR: SHA-256 mismatch for local binary ${LOCAL_BINARY} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA})" >&2
      exit 1
    fi
    echo "==> Verified SHA-256 (${ACTUAL_SHA:0:12}...)"
  fi
  TMP_BIN="$(mktemp /usr/local/bin/.dockhub-agent.XXXXXX)"
  cp "${LOCAL_BINARY}" "${TMP_BIN}"
  chmod 0755 "${TMP_BIN}"
  mv -f "${TMP_BIN}" /usr/local/bin/dockhub-agent
else
  BINARY_URL="${API_URL%/}/downloads/dockhub-agent-linux-${GOARCH}"
  CHECKSUM_URL="${BINARY_URL}.sha256"
  echo "==> Downloading dockhub-agent (${GOARCH}) from ${BINARY_URL}..."
  TMP_BIN="$(mktemp /usr/local/bin/.dockhub-agent.XXXXXX)"
  if curl -fsSL "${BINARY_URL}" -o "${TMP_BIN}"; then
    EXPECTED_SHA="$(curl -fsSL "${CHECKSUM_URL}" 2>/dev/null | awk '{print $1}' | tr '[:upper:]' '[:lower:]' || true)"
    if [[ -n "${EXPECTED_SHA}" ]]; then
      ACTUAL_SHA="$(sha256sum "${TMP_BIN}" | awk '{print $1}' | tr '[:upper:]' '[:lower:]')"
      if [[ "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]]; then
        rm -f "${TMP_BIN}"
        echo "ERROR: SHA-256 mismatch for dockhub-agent-linux-${GOARCH} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA})" >&2
        exit 1
      fi
      echo "==> Verified SHA-256 (${ACTUAL_SHA:0:12}...)"
    fi
    chmod 0755 "${TMP_BIN}"
    mv -f "${TMP_BIN}" /usr/local/bin/dockhub-agent
  else
    rm -f "${TMP_BIN}"
    echo "==> Warning: Could not download binary from ${BINARY_URL}." >&2
  fi
fi

if [[ -x /usr/local/bin/dockhub-agent ]]; then
  systemctl enable --now dockhub-agent.service
  systemctl restart dockhub-agent.service
  echo "==> dockhub-agent enrolled and started!"
else
  echo "==> Worker agent configured. Install dockhub-agent-linux-${GOARCH} to /usr/local/bin/dockhub-agent and run: systemctl enable --now dockhub-agent"
fi
BASH;
    }

    private function assertInternalHubSecret(Request $request): void
    {
        $configured = (string) config('dockhub.hub_internal_secret', '');
        $provided = (string) $request->header('X-Dockhub-Hub-Secret', '');
        if ($configured === '' || ! hash_equals($configured, $provided)) {
            abort(401, 'Invalid internal hub secret.');
        }
    }
}
