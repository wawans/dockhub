<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Services;

use App\Domains\Docker\Models\Container;
use App\Domains\Ingress\Models\ClusterDomain;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Ingress\Models\TraefikConfig;
use App\Domains\Ingress\Models\TraefikMiddleware;
use Illuminate\Support\Str;

/**
 * Builds the Traefik v3 Dynamic HTTP Provider configuration (1-Hop Control Plane Edge over mesh),
 * parses custom `@file` middlewares from custom.yml, and enforces the `.env.traefik` OS key blocklist.
 */
final class TraefikDynamicConfigBuilder
{
    /** @var list<string> */
    private const BLOCKED_OS_ENV_KEYS = [
        'PATH',
        'HOME',
        'USER',
        'SHELL',
        'LD_PRELOAD',
        'LD_LIBRARY_PATH',
        'DOCKER_HOST',
        'DOCKER_API_VERSION',
        'HTTPS_PROXY',
        'HTTP_PROXY',
        'ALL_PROXY',
        'GODEBUG',
        'GOGC',
    ];

    public function defaultStaticYaml(string $acmeEmail = 'admin@example.com'): string
    {
        return <<<YAML
api:
  dashboard: false

entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"

providers:
  http:
    endpoint: "http://api:8000/api/v1/internal/traefik/config"
    pollInterval: "3s"
    headers:
      X-Dockhub-Hub-Secret: "\${DOCKHUB_HUB_INTERNAL_SECRET}"
  file:
    directory: "/etc/traefik/dynamic"
    watch: true

certificatesResolvers:
  dns01:
    acme:
      email: "{$acmeEmail}"
      storage: "/letsencrypt/acme.json"
      dnsChallenge:
        provider: cloudflare
        resolvers:
          - "1.1.1.1:53"
          - "8.8.8.8:53"
YAML;
    }

    public function isBlockedEnvKey(string $key): bool
    {
        return in_array(strtoupper(trim($key)), self::BLOCKED_OS_ENV_KEYS, true);
    }

    /**
     * Parses top-level middleware definitions under `http.middlewares:` in custom.yml
     * so they appear automatically in the UI and emit `<name>@file` cross-provider refs.
     *
     * @return list<array{name: string, directive: string}>
     */
    public function parseCustomFileMiddlewares(string $customYaml): array
    {
        $lines = preg_split('/\r?\n/', $customYaml) ?: [];
        $inHttp = false;
        $inMiddlewares = false;
        $mwIndent = -1;
        $nameIndent = -1;
        $currentName = null;
        /** @var array<string, string> $found */
        $found = [];

        foreach ($lines as $rawLine) {
            if (trim($rawLine) === '' || str_starts_with(trim($rawLine), '#')) {
                continue;
            }
            $indent = strlen($rawLine) - strlen(ltrim($rawLine, ' '));
            $trimmed = trim($rawLine);

            if ($indent === 0) {
                $inHttp = $trimmed === 'http:';
                $inMiddlewares = false;
                $currentName = null;

                continue;
            }

            if (! $inHttp) {
                continue;
            }

            if (! $inMiddlewares && $trimmed === 'middlewares:') {
                $inMiddlewares = true;
                $mwIndent = $indent;
                $nameIndent = -1;
                $currentName = null;

                continue;
            }

            if (! $inMiddlewares) {
                continue;
            }

            if ($indent <= $mwIndent) {
                $inMiddlewares = false;
                $currentName = null;

                continue;
            }

            if (preg_match('/^([a-zA-Z0-9_-]+):\s*$/', $trimmed, $m) === 1) {
                if ($nameIndent === -1 || $indent === $nameIndent) {
                    $nameIndent = $indent;
                    $currentName = $m[1];
                    $found[$currentName] = 'custom';
                } elseif ($currentName !== null && $indent > $nameIndent && $found[$currentName] === 'custom') {
                    $found[$currentName] = $m[1];
                }
            }
        }

        $result = [];
        foreach ($found as $name => $directive) {
            $result[] = ['name' => $name, 'directive' => $directive];
        }

        return $result;
    }

    /**
     * Generates the Traefik v3 Dynamic HTTP Provider payload (JSON) for 1-Hop Control Plane Edge.
     *
     * @return array<string, mixed>
     */
    public function buildHttpProviderPayload(?string $workspaceId = null): array
    {
        $config = TraefikConfig::query()
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId)->orWhereNull('workspace_id'))
            ->first();

        $customMiddlewareNames = $config !== null
            ? array_column($this->parseCustomFileMiddlewares($config->custom_dynamic_yaml), 'name')
            : [];

        $routers = [];
        $services = [];
        $middlewares = [];

        $managedMiddlewares = TraefikMiddleware::query()
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId)->orWhereNull('workspace_id'))
            ->get();

        foreach ($managedMiddlewares as $mw) {
            $middlewares[$mw->name] = $this->compileMiddlewareSpec($mw);
        }

        $clusterDomains = ClusterDomain::query()
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId))
            ->where('is_wildcard', true)
            ->get();

        $domains = Domain::query()
            ->with('routes')
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId))
            ->where('routing_mode', 'edge_1hop')
            ->get();

        $appIds = $domains->pluck('application_id')->filter()->unique()->values()->all();
        /** @var array<string, list<Container>> $containersByApp */
        $containersByApp = [];
        foreach (
            Container::query()
                ->with('node')
                ->where('managed_type', 'application')
                ->whereIn('managed_id', $appIds)
                ->orderByRaw("CASE WHEN state = 'running' THEN 0 ELSE 1 END")
                ->orderByDesc('last_synced_at')
                ->get() as $ctr
        ) {
            if ($ctr->managed_id !== null) {
                $containersByApp[$ctr->managed_id][] = $ctr;
            }
        }

        foreach ($domains as $domain) {
            $route = $domain->routes->first();
            $targetUrl = $this->resolveBackendUrl($domain, $containersByApp, $route?->target_service, $route?->target_port);
            if ($targetUrl === null) {
                continue;
            }

            $routerKey = 'dockhub-'.Str::slug(str_replace('.', '-', $domain->hostname));
            $serviceKey = "{$routerKey}-svc";

            $attached = $route !== null ? $route->middlewares : [];
            $resolvedMiddlewares = [];
            foreach ($attached as $mwRef) {
                if (str_contains($mwRef, '@')) {
                    $resolvedMiddlewares[] = $mwRef;
                } elseif (in_array($mwRef, $customMiddlewareNames, true)) {
                    $resolvedMiddlewares[] = "{$mwRef}@file";
                } else {
                    $resolvedMiddlewares[] = $mwRef;
                }
            }

            $rule = "Host(`{$domain->hostname}`)";
            if ($route !== null && $route->path_prefix !== '/' && $route->path_prefix !== '') {
                $rule .= " && PathPrefix(`{$route->path_prefix}`)";
            }

            $tls = ['certResolver' => 'dns01'];
            if ($domain->ssl_mode === 'wildcard') {
                $matchedWildcard = $clusterDomains->first(
                    static fn (ClusterDomain $cd): bool => $domain->hostname === $cd->base_domain
                        || str_ends_with($domain->hostname, '.'.$cd->base_domain),
                );
                if ($matchedWildcard !== null) {
                    $tls['domains'] = [
                        [
                            'main' => $matchedWildcard->base_domain,
                            'sans' => ["*.{$matchedWildcard->base_domain}"],
                        ],
                    ];
                }
            }

            $routerDef = [
                'entryPoints' => ['websecure'],
                'rule' => $rule,
                'service' => $serviceKey,
                'tls' => $tls,
            ];
            if ($resolvedMiddlewares !== []) {
                $routerDef['middlewares'] = $resolvedMiddlewares;
            }
            $routers[$routerKey] = $routerDef;

            $lb = [
                'servers' => [['url' => $targetUrl]],
            ];
            if ($route !== null && $route->healthcheck_path !== null && $route->healthcheck_path !== '') {
                $lb['healthCheck'] = ['path' => $route->healthcheck_path, 'interval' => '10s', 'timeout' => '3s'];
            }
            if ($route !== null && $route->sticky_sessions) {
                $lb['sticky'] = ['cookie' => ['name' => 'dockhub_sticky', 'httpOnly' => true, 'secure' => true]];
            }

            $services[$serviceKey] = ['loadBalancer' => $lb];
        }

        $http = [];
        if ($routers !== []) {
            $http['routers'] = $routers;
        }
        if ($services !== []) {
            $http['services'] = $services;
        }
        if ($middlewares !== []) {
            $http['middlewares'] = $middlewares;
        }

        if ($http === []) {
            return [];
        }

        return [
            'http' => $http,
        ];
    }

    /**
     * Resolves a container's reachable upstream endpoint (IP + host port) supporting
     * multi-port containers (e.g. MinIO 9000 + 9001) and multi-service Compose stacks.
     *
     * @param  list<Container>  $containers
     * @return array{ip: string, host_port: int, container_port: int|null, service: string|null}|null
     */
    public function resolveContainerEndpoint(
        array $containers,
        ?string $targetService = null,
        ?int $targetPort = null,
    ): ?array {
        if ($containers === []) {
            return null;
        }

        $cleanService = $targetService !== null ? strtolower(trim($targetService)) : '';
        $candidates = $containers;
        if ($cleanService !== '') {
            $filtered = array_values(array_filter(
                $containers,
                static function (Container $c) use ($cleanService): bool {
                    $svc = strtolower(trim((string) ($c->labels['com.docker.compose.service'] ?? '')));
                    if ($svc !== '' && $svc === $cleanService) {
                        return true;
                    }
                    $name = strtolower(trim($c->name));

                    return str_ends_with($name, "-{$cleanService}")
                        || str_ends_with($name, "-{$cleanService}-1")
                        || $name === $cleanService;
                },
            ));
            if ($filtered !== []) {
                $candidates = $filtered;
            }
        }

        $hasExplicitPort = $targetPort !== null && $targetPort > 0;

        // 1. Exact container port match across candidates' published `ports` mappings (preferring non-loopback).
        if ($hasExplicitPort) {
            foreach ($candidates as $ctr) {
                $ip = $ctr->node !== null ? trim($ctr->node->private_ip) : '';
                if ($ip === '') {
                    continue;
                }
                $mappings = $this->parseContainerPortMappings($ctr);
                $fallbackLoopback = null;
                foreach ($mappings as $m) {
                    if ($m['container_port'] !== $targetPort) {
                        continue;
                    }
                    $svcLabel = is_string($ctr->labels['com.docker.compose.service'] ?? null)
                        ? trim($ctr->labels['com.docker.compose.service'])
                        : null;
                    if (! $m['loopback']) {
                        $upstreamIp = $this->resolveUpstreamIp($ctr, $ip, $m['host_ip']);

                        return [
                            'ip' => $upstreamIp,
                            'host_port' => $m['host_port'],
                            'container_port' => $m['container_port'],
                            'service' => $svcLabel !== '' ? $svcLabel : null,
                        ];
                    }
                    $fallbackLoopback ??= [
                        'ip' => $ip,
                        'host_port' => $m['host_port'],
                        'container_port' => $m['container_port'],
                        'service' => $svcLabel !== '' ? $svcLabel : null,
                    ];
                }
                if ($fallbackLoopback !== null) {
                    return $fallbackLoopback;
                }
                // Host-network container or matching bound_tailnet_port directly
                if ($ctr->bound_tailnet_port !== null && $ctr->bound_tailnet_port === $targetPort) {
                    $svcLabel = is_string($ctr->labels['com.docker.compose.service'] ?? null)
                        ? trim($ctr->labels['com.docker.compose.service'])
                        : null;

                    return [
                        'ip' => $ip,
                        'host_port' => $ctr->bound_tailnet_port,
                        'container_port' => $targetPort,
                        'service' => $svcLabel !== '' ? $svcLabel : null,
                    ];
                }
            }
        }

        // 2. Fallback for single-port / legacy domains where target_port was not specified or did not match a specific mapping.
        foreach ($candidates as $ctr) {
            $ip = $ctr->node !== null ? trim($ctr->node->private_ip) : '';
            if ($ip === '') {
                continue;
            }
            $svcLabel = is_string($ctr->labels['com.docker.compose.service'] ?? null)
                ? trim($ctr->labels['com.docker.compose.service'])
                : null;
            $mappings = $this->parseContainerPortMappings($ctr);
            foreach ($mappings as $m) {
                if (! $m['loopback']) {
                    $upstreamIp = $this->resolveUpstreamIp($ctr, $ip, $m['host_ip']);

                    return [
                        'ip' => $upstreamIp,
                        'host_port' => $m['host_port'],
                        'container_port' => $m['container_port'],
                        'service' => $svcLabel !== '' ? $svcLabel : null,
                    ];
                }
            }
            if ($ctr->bound_tailnet_port !== null && $ctr->bound_tailnet_port > 0) {
                return [
                    'ip' => $ip,
                    'host_port' => $ctr->bound_tailnet_port,
                    'container_port' => null,
                    'service' => $svcLabel !== '' ? $svcLabel : null,
                ];
            }
        }

        return null;
    }

    /**
     * Parses Docker port mapping strings (e.g. "100.64.0.10:32768->9000/tcp", "0.0.0.0:9001->9001/tcp").
     *
     * @return list<array{host_ip: string, host_port: int, container_port: int, loopback: bool}>
     */
    public function parseContainerPortMappings(Container $container): array
    {
        $out = [];
        foreach ($container->ports as $entry) {
            $raw = trim((string) $entry);
            if ($raw === '' || ! str_contains($raw, '->')) {
                continue;
            }
            [$hostSide, $containerSide] = explode('->', $raw, 2);
            $hostSide = trim($hostSide);
            $containerSide = trim($containerSide);

            $lastColon = strrpos($hostSide, ':');
            if ($lastColon === false) {
                continue;
            }
            $hostIp = trim(substr($hostSide, 0, $lastColon), '[] ');
            $hostPortStr = substr($hostSide, $lastColon + 1);
            if (str_contains($hostPortStr, '-')) {
                $hostPortStr = explode('-', $hostPortStr, 2)[0];
            }
            $hostPort = (int) $hostPortStr;

            $containerPortStr = explode('/', $containerSide, 2)[0];
            if (str_contains($containerPortStr, '-')) {
                $containerPortStr = explode('-', $containerPortStr, 2)[0];
            }
            $containerPort = (int) $containerPortStr;

            if ($hostPort <= 0 || $hostPort > 65535 || $containerPort <= 0 || $containerPort > 65535) {
                continue;
            }

            $out[] = [
                'host_ip' => $hostIp,
                'host_port' => $hostPort,
                'container_port' => $containerPort,
                'loopback' => in_array($hostIp, ['127.0.0.1', '::1', 'localhost'], true),
            ];
        }

        return $out;
    }

    /**
     * On a standalone Control Plane node, containers deployed before `enable-mesh` remain bound to
     * the Docker bridge gateway (e.g. 172.17.0.1) even after Node.private_ip switches to a mesh IP.
     * Preferring the container's specific non-wildcard host_ip on the control-plane node avoids
     * instant 502 downtime until those apps are redeployed.
     */
    private function resolveUpstreamIp(Container $container, string $nodePrivateIp, string $hostIp): string
    {
        if (
            $container->node !== null
            && $container->node->is_control_plane
            && $hostIp !== ''
            && ! in_array($hostIp, ['0.0.0.0', '::', '127.0.0.1', '::1', 'localhost'], true)
            && filter_var($hostIp, FILTER_VALIDATE_IP) !== false
        ) {
            return $hostIp;
        }

        return $nodePrivateIp;
    }

    /**
     * Resolves a valid, reachable HTTP upstream URL for Traefik v3.
     * Returns null when the target application has no running bound container yet (never emits invalid URLs).
     *
     * @param  array<string, list<Container>>  $containersByApp
     */
    private function resolveBackendUrl(
        Domain $domain,
        array $containersByApp,
        ?string $targetService = null,
        ?int $targetPort = null,
    ): ?string {
        if ($domain->application_id !== null) {
            $endpoint = $this->resolveContainerEndpoint(
                $containersByApp[$domain->application_id] ?? [],
                $targetService,
                $targetPort,
            );
            if ($endpoint !== null) {
                return "http://{$endpoint['ip']}:{$endpoint['host_port']}";
            }
        }

        $label = trim($domain->target_label);
        if ($label !== '' && ! preg_match('/\s/', $label)) {
            $candidate = str_contains($label, '://') ? $label : "http://{$label}";
            if (filter_var($candidate, FILTER_VALIDATE_URL) !== false) {
                $host = parse_url($candidate, PHP_URL_HOST);
                $port = parse_url($candidate, PHP_URL_PORT);
                if (is_string($host) && $host !== '' && ($port !== null || str_contains($label, '://'))) {
                    return $candidate;
                }
            }
        }

        return null;
    }

    /**
     * @return array<string, mixed>
     */
    private function compileMiddlewareSpec(TraefikMiddleware $mw): array
    {
        $cfg = $mw->config;

        return match ($mw->type) {
            'redirect_https' => [
                'redirectScheme' => [
                    'scheme' => 'https',
                    'permanent' => ($cfg['permanent'] ?? 'true') !== 'false',
                ],
            ],
            'rate_limit' => [
                'rateLimit' => [
                    'average' => max(1, (int) ($cfg['average'] ?? 100)),
                    'burst' => max(1, (int) ($cfg['burst'] ?? 200)),
                ],
            ],
            'max_body' => [
                'buffering' => [
                    'maxRequestBodyBytes' => max(1, (int) ($cfg['maxBodyMb'] ?? 50)) * 1024 * 1024,
                ],
            ],
            'ip_allowlist' => [
                'ipAllowList' => [
                    'sourceRange' => array_values(array_filter(array_map('trim', explode(',', $cfg['sourceRange'] ?? '100.64.0.0/10')))),
                ],
            ],
            'basic_auth' => [
                'basicAuth' => [
                    'users' => array_values(array_filter(array_map('trim', explode(',', $cfg['users'] ?? '')))),
                ],
            ],
            'strip_prefix' => [
                'stripPrefix' => [
                    'prefixes' => array_values(array_filter(array_map('trim', explode(',', $cfg['prefixes'] ?? '/api')))),
                ],
            ],
            default => [
                'headers' => [
                    'stsSeconds' => 31536000,
                    'contentTypeNosniff' => true,
                    'browserXssFilter' => true,
                ],
            ],
        };
    }
}
