<?php

declare(strict_types=1);

namespace App\Domains\Settings\Services;

use App\Domains\Ingress\Models\ClusterDomain;
use App\Domains\Security\Services\DashboardAccessPolicyService;
use App\Domains\Settings\Models\InstanceSetting;
use Illuminate\Support\Facades\Schema;
use Throwable;

final class InstanceSettingsResolver
{
    public function record(): ?InstanceSetting
    {
        try {
            if (! Schema::hasTable('instance_settings')) {
                return null;
            }

            /** @var InstanceSetting|null $row */
            $row = InstanceSetting::query()->orderBy('created_at')->first();

            return $row;
        } catch (Throwable) {
            return null;
        }
    }

    public function panelUrl(): string
    {
        $row = $this->record();
        $configured = $row !== null && is_string($row->panel_url) && trim($row->panel_url) !== ''
            ? trim($row->panel_url)
            : (string) config('app.url', 'http://localhost:8000');

        return rtrim($configured, '/');
    }

    public function hubMeshAddr(): string
    {
        $row = $this->record();
        $configured = $row !== null && is_string($row->hub_mesh_addr) && trim($row->hub_mesh_addr) !== ''
            ? trim($row->hub_mesh_addr)
            : (string) config('dockhub.hub_mesh_addr', '127.0.0.1:9443');

        return trim($configured);
    }

    /**
     * @return array{
     *   instance_name: string,
     *   panel_url: string,
     *   hub_mesh_addr: string,
     *   default_mesh_provider: string,
     *   timezone: string,
     *   sync_traefik_panel_config: bool
     * }
     */
    public function effective(): array
    {
        $row = $this->record();

        return [
            'instance_name' => $row !== null && trim($row->instance_name) !== '' ? trim($row->instance_name) : (string) config('app.name', 'Dockhub'),
            'panel_url' => $this->panelUrl(),
            'hub_mesh_addr' => $this->hubMeshAddr(),
            'default_mesh_provider' => $row !== null && in_array($row->default_mesh_provider, ['tailscale', 'headscale', 'custom'], true)
                ? $row->default_mesh_provider
                : 'tailscale',
            'timezone' => $row !== null && trim($row->timezone) !== '' ? trim($row->timezone) : (string) config('app.timezone', 'UTC'),
            'sync_traefik_panel_config' => $row !== null ? $row->sync_traefik_panel_config : true,
        ];
    }

    /**
     * Enforces Architectural Invariant #2: Hub gRPC (9443) may only be bound to
     * loopback, private RFC1918/ULA LAN/WireGuard, or Tailscale/Headscale CGNAT (100.64.0.0/10).
     *
     * @return array{ok: bool, host: string, port: int, error: ?string}
     */
    public function validateHubMeshAddress(string $address): array
    {
        $trimmed = trim($address);
        if ($trimmed === '') {
            return ['ok' => false, 'host' => '', 'port' => 0, 'error' => 'Hub mesh address is required.'];
        }

        $host = '';
        $portStr = '';
        if (str_starts_with($trimmed, '[')) {
            if (! preg_match('/^\[([^\]]+)\]:(\d{1,5})$/', $trimmed, $m)) {
                return ['ok' => false, 'host' => '', 'port' => 0, 'error' => 'Use [ipv6]:port format (for example [fd7a::1]:9443).'];
            }
            $host = $m[1];
            $portStr = $m[2];
        } else {
            $parts = explode(':', $trimmed);
            if (count($parts) !== 2) {
                return ['ok' => false, 'host' => '', 'port' => 0, 'error' => 'Use private_ip:port format (for example 100.64.0.10:9443).'];
            }
            $host = trim($parts[0]);
            $portStr = trim($parts[1]);
        }

        $port = ctype_digit($portStr) ? (int) $portStr : 0;
        if ($port < 1 || $port > 65535) {
            return ['ok' => false, 'host' => $host, 'port' => $port, 'error' => 'Port must be between 1 and 65535 (typically 9443).'];
        }

        if ($host === '0.0.0.0' || $host === '::') {
            return ['ok' => false, 'host' => $host, 'port' => $port, 'error' => 'Wildcard 0.0.0.0 / :: is blocked. Hub gRPC must never be exposed to the public internet.'];
        }

        if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            $long = ip2long($host);
            if ($long === false) {
                return ['ok' => false, 'host' => $host, 'port' => $port, 'error' => 'Invalid IPv4 address.'];
            }
            $u = (int) sprintf('%u', $long);
            $isLoopback = ($u & 0xFF000000) === 0x7F000000; // 127.0.0.0/8
            $is10 = ($u & 0xFF000000) === 0x0A000000; // 10.0.0.0/8
            $is172 = ($u & 0xFFF00000) === 0xAC100000; // 172.16.0.0/12
            $is192 = ($u & 0xFFFF0000) === 0xC0A80000; // 192.168.0.0/16
            $isCgnat = ($u & 0xFFC00000) === 0x64400000; // 100.64.0.0/10 (Tailscale/Headscale)

            if (! ($isLoopback || $is10 || $is172 || $is192 || $isCgnat)) {
                return [
                    'ok' => false,
                    'host' => $host,
                    'port' => $port,
                    'error' => 'Public IP addresses are blocked for Hub gRPC. Use a loopback (127.0.0.1), private LAN (10.x / 172.16.x / 192.168.x), or Tailscale/Headscale mesh IP (100.64.0.0/10).',
                ];
            }

            return ['ok' => true, 'host' => $host, 'port' => $port, 'error' => null];
        }

        if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false) {
            $lower = strtolower($host);
            if ($lower === '::1' || str_starts_with($lower, 'fc') || str_starts_with($lower, 'fd')) {
                return ['ok' => true, 'host' => $host, 'port' => $port, 'error' => null];
            }

            return [
                'ok' => false,
                'host' => $host,
                'port' => $port,
                'error' => 'Only loopback (::1) or Unique Local IPv6 (fc00::/7) addresses are allowed for Hub gRPC.',
            ];
        }

        return ['ok' => false, 'host' => $host, 'port' => $port, 'error' => 'Hub mesh address must be a private IPv4/IPv6 address with port (for example 100.64.0.10:9443).'];
    }

    /**
     * Reports whether a host or host:port address points to loopback (127.0.0.0/8, ::1, or localhost).
     */
    public function isLoopbackAddress(string $address): bool
    {
        $trimmed = trim($address);
        if ($trimmed === '') {
            return true;
        }

        $host = $trimmed;
        if (str_starts_with($trimmed, '[')) {
            if (preg_match('/^\[([^\]]+)\](?::\d{1,5})?$/', $trimmed, $m) === 1) {
                $host = $m[1];
            }
        } elseif (substr_count($trimmed, ':') === 1) {
            $host = explode(':', $trimmed, 2)[0];
        }

        $host = strtolower(trim($host));
        if ($host === '' || $host === 'localhost' || $host === '::1') {
            return true;
        }

        if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            $long = ip2long($host);
            if ($long !== false) {
                $u = (int) sprintf('%u', $long);

                return ($u & 0xFF000000) === 0x7F000000;
            }
        }

        return false;
    }

    /**
     * Inspects /certs/hub.crt SANs to verify whether the configured hub_mesh_addr IP is covered.
     *
     * @return array{
     *   cert_loaded: bool,
     *   san_ips: list<string>,
     *   san_dns: list<string>,
     *   configured_host: string,
     *   hub_ip_covered: bool
     * }
     */
    public function inspectHubCertificate(string $hubMeshAddr): array
    {
        $parsed = $this->validateHubMeshAddress($hubMeshAddr);
        $configuredHost = $parsed['host'];

        $caCertPath = (string) config('dockhub.ca_cert_path', '');
        $candidates = [];
        if ($caCertPath !== '') {
            $candidates[] = dirname($caCertPath).'/hub.crt';
        }
        $candidates[] = '/certs/hub.crt';
        $candidates[] = '/opt/dockhub/certs/hub.crt';

        $hubCertPath = null;
        foreach ($candidates as $candidate) {
            if (is_file($candidate) && is_readable($candidate)) {
                $hubCertPath = $candidate;
                break;
            }
        }

        if ($hubCertPath === null) {
            return [
                'cert_loaded' => false,
                'san_ips' => [],
                'san_dns' => [],
                'configured_host' => $configuredHost,
                'hub_ip_covered' => false,
            ];
        }

        $raw = (string) file_get_contents($hubCertPath);
        $info = @openssl_x509_parse($raw);
        if (! is_array($info)) {
            return [
                'cert_loaded' => false,
                'san_ips' => [],
                'san_dns' => [],
                'configured_host' => $configuredHost,
                'hub_ip_covered' => false,
            ];
        }

        $sanIps = [];
        $sanDns = [];
        $ext = is_array($info['extensions'] ?? null) ? $info['extensions'] : [];
        $sanRaw = is_string($ext['subjectAltName'] ?? null) ? $ext['subjectAltName'] : '';
        foreach (explode(',', $sanRaw) as $entry) {
            $entry = trim($entry);
            if (str_starts_with($entry, 'IP Address:')) {
                $sanIps[] = trim(substr($entry, strlen('IP Address:')));
            } elseif (str_starts_with($entry, 'DNS:')) {
                $sanDns[] = trim(substr($entry, strlen('DNS:')));
            }
        }

        $covered = $configuredHost !== '' && (in_array($configuredHost, $sanIps, true) || in_array($configuredHost, $sanDns, true));

        return [
            'cert_loaded' => true,
            'san_ips' => array_values(array_unique($sanIps)),
            'san_dns' => array_values(array_unique($sanDns)),
            'configured_host' => $configuredHost,
            'hub_ip_covered' => $covered,
        ];
    }

    /**
     * Reads latest published agent release metadata from DOCKHUB_DOWNLOADS_DIR/latest.json.
     *
     * @return array{
     *   version: string,
     *   commit: string,
     *   built_at: string,
     *   artifacts: array<string, array{filename: string, sha256: string}>
     * }|null
     */
    public function latestAgentRelease(): ?array
    {
        $dir = trim((string) config('dockhub.downloads_dir', ''));
        if ($dir === '') {
            $dir = '/opt/dockhub/downloads';
        }
        $manifestPath = rtrim($dir, '/').'/latest.json';
        if (! is_file($manifestPath) || ! is_readable($manifestPath)) {
            return null;
        }

        $decoded = json_decode((string) file_get_contents($manifestPath), true);
        if (! is_array($decoded) || ! is_string($decoded['version'] ?? null) || trim($decoded['version']) === '') {
            return null;
        }

        $artifacts = [];
        if (is_array($decoded['artifacts'] ?? null)) {
            foreach ($decoded['artifacts'] as $arch => $entry) {
                if (
                    is_string($arch)
                    && is_array($entry)
                    && is_string($entry['filename'] ?? null)
                    && is_string($entry['sha256'] ?? null)
                ) {
                    $artifacts[$arch] = [
                        'filename' => trim($entry['filename']),
                        'sha256' => strtolower(trim($entry['sha256'])),
                    ];
                }
            }
        }

        return [
            'version' => trim($decoded['version']),
            'commit' => is_string($decoded['commit'] ?? null) ? trim($decoded['commit']) : '',
            'built_at' => is_string($decoded['built_at'] ?? null) ? trim($decoded['built_at']) : '',
            'artifacts' => $artifacts,
        ];
    }

    /**
     * Writes /opt/dockhub/traefik/dynamic/panel.yml when Traefik dir is mounted so changing
     * Panel URL hot-reloads Traefik routing (including /api, /ws, /install-agent.sh, /downloads).
     */
    public function syncPanelTraefikConfig(string $panelUrl): bool
    {
        $traefikDir = trim((string) config('dockhub.traefik_dir', ''));
        if ($traefikDir === '') {
            return false;
        }
        $dynamicDir = rtrim($traefikDir, '/').'/dynamic';
        if (! is_dir($dynamicDir) || ! is_writable($dynamicDir)) {
            return false;
        }

        $host = parse_url($panelUrl, PHP_URL_HOST);
        if (! is_string($host) || trim($host) === '') {
            return false;
        }
        $host = strtolower(trim($host));

        $wildcardMain = null;
        try {
            if (Schema::hasTable('cluster_domains')) {
                $domains = ClusterDomain::query()->orderBy('created_at')->pluck('base_domain');
                foreach ($domains as $base) {
                    $baseLower = strtolower(trim((string) $base));
                    if ($baseLower !== '' && ($host === $baseLower || str_ends_with($host, '.'.$baseLower))) {
                        $wildcardMain = $baseLower;
                        break;
                    }
                }
            }
        } catch (Throwable) {
            // Ignore DB errors when inferring wildcard base domain.
        }

        if ($wildcardMain === null) {
            $labels = explode('.', $host);
            if (count($labels) >= 3) {
                $wildcardMain = implode('.', array_slice($labels, -2));
            }
        }

        $tlsDomainsBlock = '';
        if ($wildcardMain !== null) {
            $tlsDomainsBlock = "\n        domains:\n          - main: \"{$wildcardMain}\"\n            sans:\n              - \"*.{$wildcardMain}\"";
        }

        $accessCidrs = app(DashboardAccessPolicyService::class)->effectiveTraefikSourceRange();
        $accessMiddlewareRef = '';
        $accessMiddlewaresYaml = '';
        if ($accessCidrs !== []) {
            $accessMiddlewareRef = "\n      middlewares:\n        - dockhub-panel-access";
            $cidrLines = implode("\n", array_map(static fn (string $c): string => "          - \"{$c}\"", $accessCidrs));
            $accessMiddlewaresYaml = <<<YAML

  middlewares:
    dockhub-panel-access:
      ipAllowList:
        sourceRange:
{$cidrLines}
YAML;
        }

        $yaml = <<<YAML
http:
  routers:
    dockhub-panel-api:
      entryPoints:
        - websecure
      rule: "Host(`{$host}`) && (PathPrefix(`/api`) || Path(`/install-agent.sh`) || PathPrefix(`/downloads`))"
      priority: 100
      service: dockhub-api
      tls:
        certResolver: dns01
    dockhub-panel-ws:
      entryPoints:
        - websecure
      rule: "Host(`{$host}`) && PathPrefix(`/ws`)"
      priority: 100
      service: dockhub-hub{$accessMiddlewareRef}
      tls:
        certResolver: dns01
    dockhub-panel-web:
      entryPoints:
        - websecure
      rule: "Host(`{$host}`)"
      priority: 10
      service: dockhub-web{$accessMiddlewareRef}
      tls:
        certResolver: dns01{$tlsDomainsBlock}
{$accessMiddlewaresYaml}
  services:
    dockhub-api:
      loadBalancer:
        servers:
          - url: "http://api:8000"
    dockhub-hub:
      loadBalancer:
        servers:
          - url: "http://hub:9444"
    dockhub-web:
      loadBalancer:
        servers:
          - url: "http://web:80"

YAML;

        $target = $dynamicDir.'/panel.yml';
        $tmp = $dynamicDir.'/.panel.yml.tmp';
        if (@file_put_contents($tmp, $yaml) === false) {
            return false;
        }

        return @rename($tmp, $target);
    }
}
