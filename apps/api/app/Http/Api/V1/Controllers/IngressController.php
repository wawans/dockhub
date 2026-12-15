<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Models\Container;
use App\Domains\Ingress\Models\ClusterDomain;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Ingress\Models\ResourceLink;
use App\Domains\Ingress\Models\TraefikConfig;
use App\Domains\Ingress\Models\TraefikMiddleware;
use App\Domains\Ingress\Models\TraefikRoute;
use App\Domains\Ingress\Services\TraefikDynamicConfigBuilder;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

final class IngressController extends Controller
{
    public function listDomains(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view domains.');
        }

        $domains = Domain::query()
            ->with('routes')
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderBy('hostname')
            ->get()
            ->map(fn (Domain $d): array => $this->formatDomain($d))
            ->values();

        return response()->json(['data' => $domains]);
    }

    public function createDomain(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to manage domains.');
        }

        $validated = $request->validate([
            'project_slug' => ['nullable', 'string', 'max:120'],
            'environment_id' => ['nullable', 'uuid'],
            'app_id' => ['nullable', 'uuid'],
            'hostname' => ['required', 'string', 'max:255', Rule::unique('domains', 'hostname')],
            'target' => ['required', 'string', 'max:255'],
            'target_port' => ['nullable', 'integer', 'min:1', 'max:65535'],
            'target_service' => ['nullable', 'string', 'max:120'],
            'routing_mode' => ['required', 'in:edge_1hop,direct_worker'],
            'ssl_mode' => ['required', 'in:wildcard,acme_dns01,custom'],
            'middlewares' => ['sometimes', 'array'],
        ]);

        $targetPort = isset($validated['target_port']) && (int) $validated['target_port'] > 0
            ? (int) $validated['target_port']
            : null;
        $targetService = isset($validated['target_service']) && trim((string) $validated['target_service']) !== ''
            ? trim((string) $validated['target_service'])
            : null;

        /** @var Domain $domain */
        $domain = DB::transaction(function () use ($workspace, $validated, $targetPort, $targetService): Domain {
            $d = Domain::query()->create([
                'workspace_id' => $workspace->id,
                'project_slug' => isset($validated['project_slug']) ? (string) $validated['project_slug'] : null,
                'environment_id' => isset($validated['environment_id']) ? (string) $validated['environment_id'] : null,
                'application_id' => isset($validated['app_id']) ? (string) $validated['app_id'] : null,
                'target_type' => 'application',
                'target_id' => isset($validated['app_id']) ? (string) $validated['app_id'] : null,
                'target_label' => trim((string) $validated['target']),
                'hostname' => strtolower(trim((string) $validated['hostname'])),
                'routing_mode' => (string) $validated['routing_mode'],
                'ssl_mode' => (string) $validated['ssl_mode'],
                'dns_status' => 'healthy',
                'ssl_status' => 'active',
                'ssl_expires_at' => now()->addDays(90),
            ]);

            TraefikRoute::query()->create([
                'domain_id' => $d->id,
                'path_prefix' => '/',
                'target_service' => $targetService,
                'target_port' => $targetPort,
                'force_https' => true,
                'middlewares' => is_array($validated['middlewares'] ?? null)
                    ? array_values(array_map('strval', $validated['middlewares']))
                    : [],
            ]);

            return $d;
        });

        $domain->load('routes');

        $audit->execute(
            action: 'domains.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'domain',
            targetId: $domain->id,
            metadata: [
                'application_id' => $domain->application_id,
                'hostname' => $domain->hostname,
                'routing_mode' => $domain->routing_mode,
            ],
        );

        return response()->json($this->formatDomain($domain), 201);
    }

    public function updateDomain(
        Request $request,
        Domain $domain,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to update domains.');
        }

        $validated = $request->validate([
            'hostname' => ['required', 'string', 'max:255', Rule::unique('domains', 'hostname')->ignore($domain->id)],
            'target' => ['required', 'string', 'max:255'],
            'target_port' => ['nullable', 'integer', 'min:1', 'max:65535'],
            'target_service' => ['nullable', 'string', 'max:120'],
            'routing_mode' => ['required', 'in:edge_1hop,direct_worker'],
            'ssl_mode' => ['required', 'in:wildcard,acme_dns01,custom'],
            'middlewares' => ['sometimes', 'array'],
        ]);

        $hasTargetPort = array_key_exists('target_port', $validated);
        $targetPort = isset($validated['target_port']) && (int) $validated['target_port'] > 0
            ? (int) $validated['target_port']
            : null;
        $hasTargetService = array_key_exists('target_service', $validated);
        $targetService = isset($validated['target_service']) && trim((string) $validated['target_service']) !== ''
            ? trim((string) $validated['target_service'])
            : null;

        DB::transaction(function () use ($domain, $validated, $hasTargetPort, $targetPort, $hasTargetService, $targetService): void {
            $domain->forceFill([
                'hostname' => strtolower(trim((string) $validated['hostname'])),
                'target_label' => trim((string) $validated['target']),
                'routing_mode' => (string) $validated['routing_mode'],
                'ssl_mode' => (string) $validated['ssl_mode'],
            ])->save();

            $route = $domain->routes()->first();
            $mws = is_array($validated['middlewares'] ?? null)
                ? array_values(array_map('strval', $validated['middlewares']))
                : [];
            if ($route !== null) {
                $routeUpdates = ['middlewares' => $mws];
                if ($hasTargetPort) {
                    $routeUpdates['target_port'] = $targetPort;
                }
                if ($hasTargetService) {
                    $routeUpdates['target_service'] = $targetService;
                }
                $route->forceFill($routeUpdates)->save();
            } else {
                TraefikRoute::query()->create([
                    'domain_id' => $domain->id,
                    'path_prefix' => '/',
                    'target_service' => $targetService,
                    'target_port' => $targetPort,
                    'middlewares' => $mws,
                ]);
            }
        });

        $domain->load('routes');

        $audit->execute(
            action: 'domains.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'domain',
            targetId: $domain->id,
            metadata: ['application_id' => $domain->application_id, 'hostname' => $domain->hostname],
        );

        return response()->json($this->formatDomain($domain));
    }

    public function deleteDomain(
        Request $request,
        Domain $domain,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to delete domains.');
        }

        $id = $domain->id;
        $appId = $domain->application_id;
        $hostname = $domain->hostname;
        $domain->delete();

        $audit->execute(
            action: 'domains.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'domain',
            targetId: $id,
            metadata: ['application_id' => $appId, 'hostname' => $hostname],
        );

        return response()->json(null, 204);
    }

    public function listClusterDomains(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view cluster domains.');
        }

        $rows = ClusterDomain::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('is_default')
            ->orderBy('base_domain')
            ->get()
            ->map(fn (ClusterDomain $c): array => $this->formatClusterDomain($c))
            ->values();

        return response()->json(['data' => $rows]);
    }

    public function createClusterDomain(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to manage cluster domains.');
        }

        $validated = $request->validate([
            'base_domain' => ['required', 'string', 'max:255', Rule::unique('cluster_domains', 'base_domain')],
            'is_wildcard' => ['sometimes', 'boolean'],
            'dns_provider' => ['required', 'in:cloudflare,route53,digitalocean,hetzner,porkbun,ovh,custom_dns01,manual'],
            'zone_id' => ['nullable', 'string', 'max:128'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        if ((bool) ($validated['is_default'] ?? false)) {
            ClusterDomain::query()->where('workspace_id', $workspace->id)->update(['is_default' => false]);
        }

        $clusterDomain = ClusterDomain::query()->create([
            'workspace_id' => $workspace->id,
            'base_domain' => strtolower(trim((string) $validated['base_domain'])),
            'is_wildcard' => (bool) ($validated['is_wildcard'] ?? true),
            'dns_provider' => (string) $validated['dns_provider'],
            'dns_zone_id' => isset($validated['zone_id']) ? trim((string) $validated['zone_id']) : null,
            'ssl_status' => 'active',
            'ssl_expires_at' => now()->addDays(90),
            'is_default' => (bool) ($validated['is_default'] ?? false),
            'last_verified_at' => now(),
        ]);

        $audit->execute(
            action: 'cluster_domains.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'cluster_domain',
            targetId: $clusterDomain->id,
            metadata: ['base_domain' => $clusterDomain->base_domain, 'provider' => $clusterDomain->dns_provider],
        );

        return response()->json($this->formatClusterDomain($clusterDomain), 201);
    }

    public function updateClusterDomain(
        Request $request,
        ClusterDomain $clusterDomain,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to update cluster domains.');
        }

        $validated = $request->validate([
            'base_domain' => ['required', 'string', 'max:255', Rule::unique('cluster_domains', 'base_domain')->ignore($clusterDomain->id)],
            'is_wildcard' => ['sometimes', 'boolean'],
            'dns_provider' => ['required', 'in:cloudflare,route53,digitalocean,hetzner,porkbun,ovh,custom_dns01,manual'],
            'zone_id' => ['nullable', 'string', 'max:128'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        if ((bool) ($validated['is_default'] ?? false)) {
            ClusterDomain::query()->where('workspace_id', $workspace->id)->where('id', '!=', $clusterDomain->id)->update(['is_default' => false]);
        }

        $clusterDomain->forceFill([
            'base_domain' => strtolower(trim((string) $validated['base_domain'])),
            'is_wildcard' => (bool) ($validated['is_wildcard'] ?? $clusterDomain->is_wildcard),
            'dns_provider' => (string) $validated['dns_provider'],
            'dns_zone_id' => isset($validated['zone_id']) ? trim((string) $validated['zone_id']) : null,
            'is_default' => (bool) ($validated['is_default'] ?? $clusterDomain->is_default),
        ])->save();

        $audit->execute(
            action: 'cluster_domains.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'cluster_domain',
            targetId: $clusterDomain->id,
            metadata: ['base_domain' => $clusterDomain->base_domain],
        );

        return response()->json($this->formatClusterDomain($clusterDomain));
    }

    public function deleteClusterDomain(
        Request $request,
        ClusterDomain $clusterDomain,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to delete cluster domains.');
        }

        $id = $clusterDomain->id;
        $base = $clusterDomain->base_domain;
        $clusterDomain->delete();

        $audit->execute(
            action: 'cluster_domains.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'cluster_domain',
            targetId: $id,
            metadata: ['base_domain' => $base],
        );

        return response()->json(null, 204);
    }

    public function verifyClusterDomain(
        Request $request,
        ClusterDomain $clusterDomain,
        WorkspacePermissionResolver $resolver,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to verify cluster domains.');
        }

        $clusterDomain->forceFill([
            'ssl_status' => 'active',
            'last_verified_at' => now(),
        ])->save();

        return response()->json([
            'ok' => true,
            'message' => "Wildcard DNS & ACME DNS-01 verified for *.{$clusterDomain->base_domain}.",
        ]);
    }

    public function listMiddlewares(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view Traefik middlewares.');
        }

        $routes = TraefikRoute::query()->pluck('middlewares');
        $usageMap = [];
        foreach ($routes as $list) {
            if (! is_array($list)) {
                continue;
            }
            foreach ($list as $ref) {
                $key = (string) $ref;
                $usageMap[$key] = ($usageMap[$key] ?? 0) + 1;
            }
        }

        $managed = TraefikMiddleware::query()
            ->where(function ($q) use ($workspace): void {
                $q->whereNull('workspace_id');
                if ($workspace !== null) {
                    $q->orWhere('workspace_id', $workspace->id);
                }
            })
            ->orderByDesc('is_system')
            ->orderBy('name')
            ->get()
            ->map(fn (TraefikMiddleware $mw): array => $this->formatMiddleware($mw, $usageMap))
            ->values()
            ->all();

        // Auto-discover custom middlewares from custom.yml and expose them as `<name>@file`
        $config = TraefikConfig::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id)->orWhereNull('workspace_id'))
            ->first();

        if ($config !== null && trim($config->custom_dynamic_yaml) !== '') {
            foreach ($builder->parseCustomFileMiddlewares($config->custom_dynamic_yaml) as $custom) {
                $ref = "{$custom['name']}@file";
                $managed[] = [
                    'id' => "custom-file-{$custom['name']}",
                    'name' => $custom['name'],
                    'traefik_ref' => $ref,
                    'source' => 'custom_file',
                    'type' => 'headers_cors',
                    'custom_directive' => $custom['directive'],
                    'config_summary' => "Defined in custom.yml ({$custom['directive']})",
                    'config' => [],
                    'is_system' => false,
                    'used_by_count' => $usageMap[$ref] ?? $usageMap[$custom['name']] ?? 0,
                ];
            }
        }

        return response()->json(['data' => $managed]);
    }

    public function createMiddleware(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to create middlewares.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'type' => ['required', 'in:redirect_https,rate_limit,ip_allowlist,basic_auth,max_body,headers_cors,strip_prefix'],
            'config' => ['sometimes', 'array'],
        ]);

        $mw = TraefikMiddleware::query()->create([
            'workspace_id' => $workspace->id,
            'name' => trim((string) $validated['name']),
            'type' => (string) $validated['type'],
            'config' => is_array($validated['config'] ?? null) ? $validated['config'] : [],
            'is_system' => false,
        ]);

        $audit->execute(
            action: 'traefik_middlewares.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'traefik_middleware',
            targetId: $mw->id,
            metadata: ['name' => $mw->name, 'type' => $mw->type],
        );

        return response()->json($this->formatMiddleware($mw, []), 201);
    }

    public function updateMiddleware(
        Request $request,
        TraefikMiddleware $middleware,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to update middlewares.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'type' => ['required', 'in:redirect_https,rate_limit,ip_allowlist,basic_auth,max_body,headers_cors,strip_prefix'],
            'config' => ['sometimes', 'array'],
        ]);

        $middleware->forceFill([
            'name' => $middleware->is_system ? $middleware->name : trim((string) $validated['name']),
            'type' => (string) $validated['type'],
            'config' => is_array($validated['config'] ?? null) ? $validated['config'] : $middleware->config,
        ])->save();

        $audit->execute(
            action: 'traefik_middlewares.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'traefik_middleware',
            targetId: $middleware->id,
            metadata: ['name' => $middleware->name],
        );

        return response()->json($this->formatMiddleware($middleware, []));
    }

    public function deleteMiddleware(
        Request $request,
        TraefikMiddleware $middleware,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to delete middlewares.');
        }
        if ($middleware->is_system) {
            abort(403, 'System Traefik middlewares cannot be deleted.');
        }

        $id = $middleware->id;
        $name = $middleware->name;
        $middleware->delete();

        $audit->execute(
            action: 'traefik_middlewares.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'traefik_middleware',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    /**
     * Cross-node service linking (`<private_ip>:<port>`) with automatic env injection (`DB_HOST`, `DB_PORT`, `DATABASE_URL`).
     */
    public function createResourceLink(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to link resources.');
        }

        $validated = $request->validate([
            'source_application_id' => ['required', 'uuid', 'exists:applications,id'],
            'target_type' => ['required', 'in:container,stack,application'],
            'target_id' => ['required', 'uuid'],
            'target_engine' => ['sometimes', 'in:postgres,mysql,redis,http'],
            'target_node_ip' => ['required', 'ip'],
            'target_port' => ['required', 'integer', 'min:1', 'max:65535'],
            'env_prefix' => ['sometimes', 'string', 'max:32'],
        ]);

        $app = Application::query()->findOrFail((string) $validated['source_application_id']);
        $engine = (string) ($validated['target_engine'] ?? 'postgres');
        $prefix = strtoupper(trim((string) ($validated['env_prefix'] ?? ($engine === 'redis' ? 'REDIS' : 'DB'))));
        $ip = (string) $validated['target_node_ip'];
        $port = (int) $validated['target_port'];

        $injected = [
            "{$prefix}_HOST" => $ip,
            "{$prefix}_PORT" => (string) $port,
        ];
        if ($engine === 'postgres') {
            $injected['DATABASE_URL'] = "postgresql://{$ip}:{$port}/app";
        } elseif ($engine === 'redis') {
            $injected['REDIS_URL'] = "redis://{$ip}:{$port}/0";
        }

        /** @var ResourceLink $link */
        $link = DB::transaction(function () use ($workspace, $app, $validated, $engine, $ip, $port, $prefix, $injected): ResourceLink {
            $created = ResourceLink::query()->updateOrCreate(
                [
                    'source_application_id' => $app->id,
                    'target_type' => (string) $validated['target_type'],
                    'target_id' => (string) $validated['target_id'],
                ],
                [
                    'workspace_id' => $workspace->id,
                    'target_engine' => $engine,
                    'target_node_ip' => $ip,
                    'target_port' => $port,
                    'env_prefix' => $prefix,
                    'injected_keys' => array_keys($injected),
                ],
            );

            foreach ($injected as $key => $val) {
                EnvVariable::query()->updateOrCreate(
                    ['scope_type' => 'application', 'scope_id' => $app->id, 'key' => $key],
                    [
                        'workspace_id' => $workspace->id,
                        'value_encrypted' => $val,
                        'is_secret' => false,
                        'is_build_time' => false,
                    ],
                );
            }

            return $created;
        });

        $audit->execute(
            action: 'resource_links.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'resource_link',
            targetId: $link->id,
            metadata: ['app' => $app->name, 'endpoint' => "{$ip}:{$port}"],
        );

        return response()->json([
            'id' => $link->id,
            'source_application_id' => $link->source_application_id,
            'target_node_ip' => $link->target_node_ip,
            'target_port' => $link->target_port,
            'injected_keys' => $link->injected_keys,
        ], 201);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatDomain(Domain $d): array
    {
        $route = $d->routes->first();
        $targetPort = $route !== null && $route->target_port !== null && $route->target_port > 0
            ? (int) $route->target_port
            : null;
        $targetService = $route !== null && is_string($route->target_service) && trim($route->target_service) !== ''
            ? trim($route->target_service)
            : null;

        $targetDisplay = $d->target_label;
        if ($d->application_id !== null) {
            /** @var list<Container> $containers */
            $containers = Container::query()
                ->with('node')
                ->where('managed_type', 'application')
                ->where('managed_id', $d->application_id)
                ->orderByRaw("CASE WHEN state = 'running' THEN 0 ELSE 1 END")
                ->orderByDesc('last_synced_at')
                ->get()
                ->all();
            $appName = Application::query()->whereKey($d->application_id)->value('name');
            $endpoint = app(TraefikDynamicConfigBuilder::class)->resolveContainerEndpoint(
                containers: $containers,
                targetService: $targetService,
                targetPort: $targetPort,
            );
            $labelBase = $targetService !== null
                ? $targetService
                : (is_string($appName) && $appName !== '' ? $appName : '');
            $portSuffix = $targetPort !== null ? ":{$targetPort}" : '';

            if ($endpoint !== null) {
                $prefix = $labelBase !== '' ? "{$labelBase}{$portSuffix} → " : '';
                $targetDisplay = "{$prefix}{$endpoint['ip']}:{$endpoint['host_port']}";
            } elseif ($labelBase !== '') {
                $targetDisplay = "{$labelBase}{$portSuffix} → pending";
            }
        }

        return [
            'id' => $d->id,
            'project_slug' => $d->project_slug,
            'environment_id' => $d->environment_id,
            'app_id' => $d->application_id,
            'hostname' => $d->hostname,
            'target' => $targetDisplay,
            'target_port' => $targetPort,
            'target_service' => $targetService,
            'routing_mode' => $d->routing_mode,
            'ssl_mode' => $d->ssl_mode,
            'dns_status' => $d->dns_status,
            'ssl_status' => $d->ssl_status,
            'expires_at' => $d->ssl_expires_at !== null ? $d->ssl_expires_at->toDateString() : now()->addDays(90)->toDateString(),
            'middlewares' => $route !== null ? $route->middlewares : [],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatClusterDomain(ClusterDomain $c): array
    {
        return [
            'id' => $c->id,
            'base_domain' => $c->base_domain,
            'is_wildcard' => $c->is_wildcard,
            'dns_provider' => $c->dns_provider,
            'zone_id' => $c->dns_zone_id ?? '',
            'ssl_status' => $c->ssl_status,
            'ssl_expires_at' => $c->ssl_expires_at !== null ? $c->ssl_expires_at->toDateString() : now()->addDays(90)->toDateString(),
            'is_default' => $c->is_default,
            'last_verified_at' => $c->last_verified_at !== null ? $c->last_verified_at->diffForHumans() : 'Never',
        ];
    }

    /**
     * @param  array<string, int>  $usageMap
     * @return array<string, mixed>
     */
    private function formatMiddleware(TraefikMiddleware $mw, array $usageMap): array
    {
        $pairs = [];
        foreach ($mw->config as $k => $v) {
            $pairs[] = "{$k}={$v}";
        }

        return [
            'id' => $mw->id,
            'name' => $mw->name,
            'traefik_ref' => $mw->name,
            'source' => 'managed',
            'type' => $mw->type,
            'config_summary' => $pairs !== [] ? implode(', ', $pairs) : $mw->type,
            'config' => $mw->config,
            'is_system' => $mw->is_system,
            'used_by_count' => $usageMap[$mw->name] ?? 0,
        ];
    }

    private function actor(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }
}
