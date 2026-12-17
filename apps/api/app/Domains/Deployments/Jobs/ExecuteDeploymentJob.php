<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Jobs;

use App\Domains\Deployments\Models\Deployment;
use App\Domains\Deployments\Services\GitHubAppService;
use App\Domains\Deployments\Services\ReleaseRetentionService;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Nodes\Services\InternalCertificateAuthority;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Security\Services\SsrfGuard;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Horizon queued job coordinating real worker deployment execution (Image / Compose / Git) via HubClient.
 */
final class ExecuteDeploymentJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public int $timeout = 600;

    public function __construct(
        public readonly string $deploymentId,
    ) {}

    public function handle(
        HubClient $hub,
        ReleaseRetentionService $retention,
        GitHubAppService $github,
        SsrfGuard $ssrfGuard,
    ): void {
        $deployment = Deployment::query()->find($this->deploymentId);
        if ($deployment === null) {
            return;
        }

        $application = Application::query()
            ->with(['processes.resourcePlan', 'placements.node', 'buildNode', 'gitConnection', 'registry', 'environment.project'])
            ->find($deployment->target_id);
        if ($application === null) {
            $this->failDeployment($deployment, null, 'Target application no longer exists.');

            return;
        }

        $targetNode = Node::query()->where('name', $deployment->target_node_name)->first();
        if ($targetNode === null) {
            $this->failDeployment($deployment, $application, "Target server '{$deployment->target_node_name}' was not found or is offline.");

            return;
        }

        $startedAt = $deployment->started_at ?? now();

        $this->appendLog($deployment, "[deploy] Starting {$application->source_type} rollout on {$targetNode->name} ({$targetNode->private_ip})...", 'deploying');

        $envRows = EnvVariable::query()
            ->where('scope_type', 'application')
            ->where('scope_id', $application->id)
            ->orderBy('key')
            ->get();

        $envLines = [];
        $secrets = [];
        foreach ($envRows as $row) {
            $val = (string) $row->value_encrypted;
            $envLines[] = "{$row->key}={$val}";
            if ($row->is_secret && strlen($val) >= 4) {
                $secrets[] = $val;
            }
        }

        $primaryProcess = $application->processes->first();
        $plan = $primaryProcess?->resourcePlan;
        $projectSlug = ($application->environment !== null && $application->environment->project !== null)
            ? $application->environment->project->slug
            : (string) ($deployment->project_slug ?? '');
        $resourcePrefix = $this->resolveImmutableResourcePrefix($application, $projectSlug);

        try {
            $res = null;
            if (
                $deployment->trigger === 'rollback'
                && $application->source_type !== 'compose'
                && is_string($deployment->image_tag)
                && trim($deployment->image_tag) !== ''
            ) {
                $retainedTag = trim($deployment->image_tag);
                $registryAuth = $this->buildRegistryAuthPayload($application->registry, $secrets);
                $skipPull = $registryAuth === null && str_starts_with($retainedTag, 'dockhub/');
                $this->appendLog($deployment, "[rollback] Redeploying retained image {$retainedTag} on {$targetNode->name} (skipping rebuild)...");
                $res = $hub->dispatchCommand(
                    nodeId: $targetNode->id,
                    type: 'deploy_app',
                    payload: [
                        'deployment_id' => $deployment->id,
                        'application_id' => $application->id,
                        'environment_id' => $application->environment_id,
                        'project_slug' => $projectSlug,
                        'app_name' => $application->name,
                        'app_slug' => $application->slug,
                        'resource_prefix' => $resourcePrefix,
                        'image_ref' => $retainedTag,
                        'skip_pull' => $skipPull,
                        'registry_auth' => $registryAuth,
                        'exposed_port' => (int) ($application->exposed_port ?? ($application->source_type === 'git' ? 8080 : 80)),
                        'bind_ip' => $targetNode->private_ip,
                        'health_check_path' => $this->resolveHealthCheckPath($application),
                        'health_check_timeout_sec' => $this->resolveHealthCheckTimeoutSec($application),
                        'readiness_timeout_sec' => $this->resolveReadinessTimeoutSec($application),
                        'start_command' => $this->resolveStartCommand($application),
                        'env_lines' => $application->source_type === 'git'
                            ? $this->withInjectedPortEnv($envLines, (int) ($application->exposed_port ?? 8080))
                            : $envLines,
                        'secrets' => $secrets,
                        'cpu_millicores' => (int) ($plan !== null ? ($plan->cpu_millicores ?? 0) : 0),
                        'memory_mb' => (int) ($plan !== null ? ($plan->memory_mb ?? 0) : 0),
                        'pids_limit' => (int) ($plan !== null ? ($plan->pids_limit ?? 0) : 0),
                    ],
                    timeoutSeconds: 300,
                    requireConnected: true,
                );
            } elseif ($application->source_type === 'compose' && is_string($application->compose_yaml) && trim($application->compose_yaml) !== '') {
                $res = $hub->dispatchCommand(
                    nodeId: $targetNode->id,
                    type: 'compose_deploy',
                    payload: [
                        'deployment_id' => $deployment->id,
                        'stack_id' => $application->id,
                        'application_id' => $application->id,
                        'environment_id' => $application->environment_id,
                        'project_slug' => $projectSlug,
                        'app_name' => $application->name,
                        'app_slug' => $application->slug,
                        'resource_prefix' => $resourcePrefix,
                        'action' => 'up',
                        'compose_yaml' => $application->compose_yaml,
                        'exposed_port' => (int) ($application->exposed_port ?? 8080),
                        'bind_ip' => $targetNode->private_ip,
                        'health_check_path' => $this->resolveHealthCheckPath($application),
                        'health_check_timeout_sec' => $this->resolveHealthCheckTimeoutSec($application),
                        'readiness_timeout_sec' => $this->resolveReadinessTimeoutSec($application),
                        'remove_volumes' => false,
                        'namespace_container_names' => $this->shouldNamespaceContainerNames($application),
                        'env_lines' => $envLines,
                        'secrets' => $secrets,
                    ],
                    timeoutSeconds: 300,
                    requireConnected: true,
                );
            } elseif ($application->source_type === 'image' && is_string($application->image_ref) && trim($application->image_ref) !== '') {
                $registryAuth = $this->buildRegistryAuthPayload($application->registry, $secrets);
                $res = $hub->dispatchCommand(
                    nodeId: $targetNode->id,
                    type: 'deploy_app',
                    payload: [
                        'deployment_id' => $deployment->id,
                        'application_id' => $application->id,
                        'environment_id' => $application->environment_id,
                        'project_slug' => $projectSlug,
                        'app_name' => $application->name,
                        'app_slug' => $application->slug,
                        'resource_prefix' => $resourcePrefix,
                        'image_ref' => trim($application->image_ref),
                        'skip_pull' => false,
                        'registry_auth' => $registryAuth,
                        'exposed_port' => (int) ($application->exposed_port ?? 80),
                        'bind_ip' => $targetNode->private_ip,
                        'health_check_path' => $this->resolveHealthCheckPath($application),
                        'health_check_timeout_sec' => $this->resolveHealthCheckTimeoutSec($application),
                        'readiness_timeout_sec' => $this->resolveReadinessTimeoutSec($application),
                        'start_command' => $this->resolveStartCommand($application),
                        'env_lines' => $envLines,
                        'secrets' => $secrets,
                        'cpu_millicores' => (int) ($plan !== null ? ($plan->cpu_millicores ?? 0) : 0),
                        'memory_mb' => (int) ($plan !== null ? ($plan->memory_mb ?? 0) : 0),
                        'pids_limit' => (int) ($plan !== null ? ($plan->pids_limit ?? 0) : 0),
                    ],
                    timeoutSeconds: 300,
                    requireConnected: true,
                );
            } elseif ($application->source_type === 'git' && is_string($application->git_repo) && trim($application->git_repo) !== '') {
                $res = $this->deployFromGit(
                    deployment: $deployment,
                    application: $application,
                    targetNode: $targetNode,
                    projectSlug: $projectSlug,
                    resourcePrefix: $resourcePrefix,
                    envRows: $envRows,
                    envLines: $envLines,
                    secrets: $secrets,
                    plan: $plan,
                    hub: $hub,
                    github: $github,
                    ssrfGuard: $ssrfGuard,
                );
            } else {
                $this->failDeployment(
                    $deployment,
                    $application,
                    "Source type '{$application->source_type}' requires a configured Git repository, image reference, or Compose YAML.",
                );

                return;
            }

            $meta = is_array($res['meta'] ?? null) ? $res['meta'] : [];
            $containerId = trim((string) ($meta['container_id'] ?? ''));
            $containerName = trim((string) ($meta['container_name'] ?? ''));
            $boundPort = (int) ($meta['bound_port'] ?? 0);
            $imageDigest = trim((string) ($meta['image_digest'] ?? ''));
            $containerState = trim((string) ($meta['state'] ?? 'running')) ?: 'running';

            $deployedRaw = isset($meta['deployed_containers_json']) && is_string($meta['deployed_containers_json'])
                ? json_decode($meta['deployed_containers_json'], true)
                : null;
            /** @var list<array<string, mixed>> $deployedContainers */
            $deployedContainers = is_array($deployedRaw) ? array_values(array_filter($deployedRaw, 'is_array')) : [];

            $detectedPortSummaries = [];
            if ($deployedContainers !== []) {
                foreach ($deployedContainers as $dc) {
                    $dcId = trim((string) ($dc['container_id'] ?? ''));
                    if ($dcId === '') {
                        continue;
                    }
                    $dcName = trim((string) ($dc['container_name'] ?? '')) ?: "dockhub-{$application->slug}";
                    $dcState = trim((string) ($dc['state'] ?? 'running')) ?: 'running';
                    $dcBoundPort = (int) ($dc['bound_port'] ?? 0);
                    $dcService = trim((string) ($dc['service_name'] ?? ''));
                    $dcPorts = is_array($dc['ports'] ?? null)
                        ? array_values(array_filter(array_map('strval', $dc['ports'])))
                        : [];

                    if ($dcState === 'running' && $dcBoundPort > 0) {
                        Container::query()
                            ->where('node_id', $targetNode->id)
                            ->where('docker_container_id', '!=', $dcId)
                            ->where('state', 'running')
                            ->where('bound_tailnet_port', $dcBoundPort)
                            ->update(['bound_tailnet_port' => null]);
                    }

                    $labels = ['dockhub.managed' => 'true'];
                    if ($dcService !== '') {
                        $labels['com.docker.compose.service'] = $dcService;
                    }

                    Container::query()->updateOrCreate(
                        ['node_id' => $targetNode->id, 'docker_container_id' => $dcId],
                        [
                            'name' => $dcName,
                            'managed_type' => 'application',
                            'managed_id' => $application->id,
                            'managed_owner' => $application->name,
                            'image' => $application->image_ref ?? $deployment->image_tag ?? 'compose',
                            'state' => $dcState,
                            'restart_policy' => 'unless-stopped',
                            'bound_tailnet_port' => $dcBoundPort > 0 ? $dcBoundPort : null,
                            'ports' => $dcPorts,
                            'labels' => $labels,
                            'last_synced_at' => now(),
                        ],
                    );

                    if ($dcPorts !== []) {
                        $svcTag = $dcService !== '' ? "{$dcService} " : '';
                        $detectedPortSummaries[] = $svcTag.implode(', ', $dcPorts);
                    }
                }
            } elseif ($containerId !== '') {
                if ($containerState === 'running' && $boundPort > 0) {
                    Container::query()
                        ->where('node_id', $targetNode->id)
                        ->where('docker_container_id', '!=', $containerId)
                        ->where('state', 'running')
                        ->where('bound_tailnet_port', $boundPort)
                        ->update(['bound_tailnet_port' => null]);
                }

                Container::query()->updateOrCreate(
                    ['node_id' => $targetNode->id, 'docker_container_id' => $containerId],
                    [
                        'name' => $containerName !== '' ? $containerName : "dockhub-{$application->slug}",
                        'managed_type' => 'application',
                        'managed_id' => $application->id,
                        'managed_owner' => $application->name,
                        'image' => $application->image_ref ?? $deployment->image_tag ?? 'compose',
                        'state' => $containerState,
                        'restart_policy' => 'unless-stopped',
                        'bound_tailnet_port' => $boundPort > 0 ? $boundPort : null,
                        'last_synced_at' => now(),
                    ],
                );
            }

            $durationMs = (int) max(0, $startedAt->diffInMilliseconds(now()));
            $endpointMsg = $detectedPortSummaries !== []
                ? implode(' | ', $detectedPortSummaries)
                : ($boundPort > 0
                    ? "http://{$targetNode->private_ip}:{$boundPort}"
                    : 'no published host port detected');

            $attachedDomains = Domain::query()
                ->where('application_id', $application->id)
                ->pluck('hostname')
                ->all();

            DB::transaction(function () use ($deployment, $application, $durationMs, $imageDigest, $containerName, $endpointMsg, $boundPort, $attachedDomains): void {
                $fresh = Deployment::query()->lockForUpdate()->find($deployment->id);
                if ($fresh === null) {
                    return;
                }

                Deployment::query()
                    ->where('target_type', 'application')
                    ->where('target_id', $application->id)
                    ->where('id', '!=', $fresh->id)
                    ->where('status', 'running')
                    ->update(['status' => 'superseded', 'is_active' => false]);

                Deployment::query()
                    ->where('target_type', 'application')
                    ->where('target_id', $application->id)
                    ->where('id', '!=', $fresh->id)
                    ->where('is_active', true)
                    ->update(['is_active' => false]);

                $logs = $fresh->logs;
                if ($boundPort === 0 && $attachedDomains !== []) {
                    $hostList = implode(', ', $attachedDomains);
                    $logs[] = '['.now()->toIso8601String()."] [warn] No published host port detected; domain(s) ({$hostList}) will return 404 until the app exposes a port via Exposed Port, Compose expose:, or ports:.";
                }
                $logs[] = '['.now()->toIso8601String()."] [ready] Deployment active ({$containerName}, upstream {$endpointMsg})";

                $fresh->forceFill([
                    'status' => 'running',
                    'is_active' => true,
                    'duration_ms' => $durationMs,
                    'image_digest' => $imageDigest !== '' ? $imageDigest : $fresh->image_digest,
                    'logs' => $logs,
                    'finished_at' => now(),
                ])->save();

                $application->forceFill(['status' => 'running'])->save();
            });

            // Zero-downtime blue-green retirement: wait for Traefik HTTP provider poll (3s) + drain, then remove old container(s).
            $isBlueGreen = filter_var($meta['blue_green'] ?? false, FILTER_VALIDATE_BOOLEAN);
            $prevIdsRaw = isset($meta['previous_container_ids_json']) && is_string($meta['previous_container_ids_json'])
                ? json_decode($meta['previous_container_ids_json'], true)
                : [];
            $prevIds = is_array($prevIdsRaw) ? array_values(array_filter(array_map('strval', $prevIdsRaw))) : [];
            $prevComposeProject = trim((string) ($meta['previous_compose_project'] ?? ''));

            if ($isBlueGreen && $prevIds !== []) {
                if (! app()->environment('testing')) {
                    sleep(5);
                }
                try {
                    $hub->dispatchCommand(
                        nodeId: $targetNode->id,
                        type: 'retire_previous_release',
                        payload: [
                            'deployment_id' => $deployment->id,
                            'application_id' => $application->id,
                            'container_ids' => $prevIds,
                            'previous_compose_project' => $prevComposeProject,
                        ],
                        timeoutSeconds: 45,
                        requireConnected: false,
                    );
                } catch (Throwable $retireErr) {
                    $this->appendLog($deployment, "[warn] New release is live, but retiring previous container(s) reported: {$retireErr->getMessage()}");
                }
            }

            $retention->enforce($application);
        } catch (Throwable $e) {
            $this->failDeployment($deployment, $application, $e->getMessage());
        }
    }

    /**
     * @param  Collection<int, EnvVariable>  $envRows
     * @param  list<string>  $envLines
     * @param  list<string>  $secrets
     * @return array<string, mixed>|null
     */
    private function deployFromGit(
        Deployment $deployment,
        Application $application,
        Node $targetNode,
        string $projectSlug,
        string $resourcePrefix,
        Collection $envRows,
        array $envLines,
        array $secrets,
        ?ResourcePlan $plan,
        HubClient $hub,
        GitHubAppService $github,
        SsrfGuard $ssrfGuard,
    ): ?array {
        $gitSource = $this->resolveGitSource($application, $github, $ssrfGuard, $secrets);
        $branch = trim((string) ($application->git_branch ?? 'main')) ?: 'main';
        $rootDir = $application->is_monorepo ? (trim((string) $application->root_directory) ?: '/') : '/';
        $buildCfg = $application->build_config;
        $buildType = strtolower(trim((string) $application->build_type));
        if ($buildType === '') {
            $buildType = 'dockerfile';
        }

        if ($buildType === 'compose') {
            $composeFilePath = trim((string) ($buildCfg['compose_file_path'] ?? '')) ?: 'docker-compose.yml';

            return $hub->dispatchCommand(
                nodeId: $targetNode->id,
                type: 'compose_deploy',
                payload: [
                    'deployment_id' => $deployment->id,
                    'stack_id' => $application->id,
                    'application_id' => $application->id,
                    'environment_id' => $application->environment_id,
                    'project_slug' => $projectSlug,
                    'app_name' => $application->name,
                    'app_slug' => $application->slug,
                    'resource_prefix' => $resourcePrefix,
                    'action' => 'up',
                    'git_repo' => $gitSource['repo_url'],
                    'git_branch' => $branch,
                    'git_auth_token' => $gitSource['auth_token'],
                    'git_ssh_private_key' => $gitSource['ssh_private_key'],
                    'root_directory' => $rootDir,
                    'compose_file_path' => $composeFilePath,
                    'exposed_port' => (int) ($application->exposed_port ?? 8080),
                    'bind_ip' => $targetNode->private_ip,
                    'health_check_path' => $this->resolveHealthCheckPath($application),
                    'health_check_timeout_sec' => $this->resolveHealthCheckTimeoutSec($application),
                    'readiness_timeout_sec' => $this->resolveReadinessTimeoutSec($application),
                    'remove_volumes' => false,
                    'namespace_container_names' => $this->shouldNamespaceContainerNames($application),
                    'env_lines' => $envLines,
                    'secrets' => $secrets,
                ],
                timeoutSeconds: 300,
                requireConnected: true,
            );
        }

        if (! in_array($buildType, ['dockerfile', 'laravel_preset', 'railpack'], true)) {
            throw new RuntimeException("Unsupported Git build type '{$application->build_type}'.");
        }

        $buildNode = ($deployment->build_node_name !== ''
            ? Node::query()->where('name', $deployment->build_node_name)->first()
            : null)
            ?? $application->buildNode
            ?? $targetNode;

        $needsPush = $buildNode->id !== $targetNode->id;
        $shortSha = substr(trim((string) ($deployment->commit_sha ?? 'latest')) ?: 'latest', 0, 12);
        $registryAuth = null;
        $imageTag = "dockhub/{$resourcePrefix}:{$shortSha}";

        if ($needsPush) {
            $registry = $application->registry
                ?? ContainerRegistry::query()
                    ->where('workspace_id', $application->workspace_id)
                    ->where('status', 'running')
                    ->orderByDesc('is_default_cluster_registry')
                    ->orderByDesc('is_managed_zot')
                    ->first()
                ?? ContainerRegistry::query()
                    ->where('workspace_id', $application->workspace_id)
                    ->orderByDesc('is_default_cluster_registry')
                    ->first();

            if ($registry === null) {
                throw new RuntimeException(
                    "Build node '{$buildNode->name}' differs from runtime node '{$targetNode->name}', which requires a configured container registry. Deploy Private Zot or add a registry first, or set Build & Runtime to the same server.",
                );
            }

            $regHost = $this->normalizeRegistryHost($registry->registry_url);
            if ($regHost === '') {
                throw new RuntimeException("Configured registry '{$registry->name}' does not have a valid URL.");
            }
            $imageTag = "{$regHost}/{$resourcePrefix}:{$shortSha}";
            $registryAuth = $this->buildRegistryAuthPayload($registry, $secrets);
        }

        $buildSecrets = [];
        if ($application->available_at_build_time) {
            foreach ($envRows as $row) {
                $buildSecrets[$row->key] = (string) $row->value_encrypted;
            }
        }

        $targetPlatform = match (strtolower(trim((string) $targetNode->architecture))) {
            'arm64', 'aarch64' => 'linux/arm64',
            'amd64', 'x86_64' => 'linux/amd64',
            default => '',
        };

        $this->appendLog($deployment, "[build] Building {$buildType} image {$imageTag} on {$buildNode->name}...", 'building');

        $buildRes = $hub->dispatchCommand(
            nodeId: $buildNode->id,
            type: 'git_build_image',
            payload: [
                'deployment_id' => $deployment->id,
                'repo_url' => $gitSource['repo_url'],
                'git_branch' => $branch,
                'git_auth_token' => $gitSource['auth_token'],
                'git_ssh_private_key' => $gitSource['ssh_private_key'],
                'root_directory' => $rootDir,
                'use_repo_root_context' => (bool) $application->use_repo_root_context,
                'build_type' => $buildType,
                'php_runtime' => is_string($buildCfg['php_runtime'] ?? null) ? $buildCfg['php_runtime'] : 'frankenphp',
                'dockerfile_path' => is_string($buildCfg['dockerfile_path'] ?? null) ? $buildCfg['dockerfile_path'] : 'Dockerfile',
                'output_image_tag' => $imageTag,
                'target_platform' => $targetPlatform,
                'push_to_registry' => $needsPush,
                // Cast to object so an empty set encodes as `{}` (the agent expects a JSON object/map), not `[]`.
                'build_secrets' => (object) $buildSecrets,
                'secrets' => $secrets,
                'registry_auth' => $registryAuth,
            ],
            timeoutSeconds: 540,
            requireConnected: true,
        );

        $buildMeta = is_array($buildRes['meta'] ?? null) ? $buildRes['meta'] : [];
        $builtDigest = trim((string) ($buildMeta['image_digest'] ?? ''));

        $deployment->forceFill([
            'image_tag' => $imageTag,
            'image_digest' => $builtDigest !== '' ? $builtDigest : $deployment->image_digest,
        ])->save();

        $this->appendLog($deployment, "[rollout] Deploying {$imageTag} to {$targetNode->name}...", 'deploying');

        return $hub->dispatchCommand(
            nodeId: $targetNode->id,
            type: 'deploy_app',
            payload: [
                'deployment_id' => $deployment->id,
                'application_id' => $application->id,
                'environment_id' => $application->environment_id,
                'project_slug' => $projectSlug,
                'app_name' => $application->name,
                'app_slug' => $application->slug,
                'resource_prefix' => $resourcePrefix,
                'image_ref' => $imageTag,
                'skip_pull' => ! $needsPush,
                'registry_auth' => $needsPush ? $registryAuth : null,
                'exposed_port' => (int) ($application->exposed_port ?? 8080),
                'bind_ip' => $targetNode->private_ip,
                'health_check_path' => $this->resolveHealthCheckPath($application),
                'health_check_timeout_sec' => $this->resolveHealthCheckTimeoutSec($application),
                'readiness_timeout_sec' => $this->resolveReadinessTimeoutSec($application),
                'start_command' => $this->resolveStartCommand($application),
                'env_lines' => $this->withInjectedPortEnv($envLines, (int) ($application->exposed_port ?? 8080)),
                'secrets' => $secrets,
                'cpu_millicores' => (int) ($plan !== null ? ($plan->cpu_millicores ?? 0) : 0),
                'memory_mb' => (int) ($plan !== null ? ($plan->memory_mb ?? 0) : 0),
                'pids_limit' => (int) ($plan !== null ? ($plan->pids_limit ?? 0) : 0),
            ],
            timeoutSeconds: 300,
            requireConnected: true,
        );
    }

    /**
     * Injects `PORT=<exposed_port>` for Dockhub-built (Git) apps so frameworks that honour $PORT
     * (Node, Python, Go, Railpack images, `serve`, ...) listen on the port Dockhub publishes and routes.
     * A user-defined PORT always wins.
     *
     * @param  list<string>  $envLines
     * @return list<string>
     */
    private function withInjectedPortEnv(array $envLines, int $port): array
    {
        foreach ($envLines as $line) {
            if (str_starts_with($line, 'PORT=')) {
                return $envLines;
            }
        }
        if ($port < 1 || $port > 65535) {
            return $envLines;
        }
        $envLines[] = "PORT={$port}";

        return $envLines;
    }

    /**
     * @param  list<string>  $secrets
     * @return array{repo_url: string, auth_token: string, ssh_private_key: string}
     */
    private function resolveGitSource(
        Application $application,
        GitHubAppService $github,
        SsrfGuard $ssrfGuard,
        array &$secrets,
    ): array {
        $repoRaw = trim((string) ($application->git_repo ?? ''));
        if ($repoRaw === '') {
            throw new RuntimeException('Git repository is required.');
        }

        $connection = $application->gitConnection;
        if ($connection !== null) {
            if ($connection->provider === 'github_app') {
                if (! is_string($connection->installation_id) || trim($connection->installation_id) === '') {
                    throw new RuntimeException("GitHub App connection '{$connection->name}' is not installed yet. Complete installation in Settings -> Git.");
                }
                $repoUrl = $this->normalizeHttpsRepoUrl($repoRaw, 'https://github.com');
                $token = $github->getInstallationAccessToken($connection);
                if ($token !== '') {
                    $secrets[] = $token;
                }

                return [
                    'repo_url' => $repoUrl,
                    'auth_token' => $token,
                    'ssh_private_key' => '',
                ];
            }

            if ($connection->provider === 'ssh_key') {
                $creds = $connection->decodedCredentials();
                $privateKey = trim((string) ($creds['private_key_pem'] ?? ''));
                if ($privateKey === '') {
                    throw new RuntimeException("SSH deploy key '{$connection->name}' is missing its private key. Recreate it in Settings -> Git.");
                }
                $secrets[] = $privateKey;
                $repoUrl = $this->normalizeSshRepoUrl($repoRaw, (string) $connection->account_or_host);

                return [
                    'repo_url' => $repoUrl,
                    'auth_token' => '',
                    'ssh_private_key' => $privateKey,
                ];
            }
        }

        $repoUrl = $this->normalizeHttpsRepoUrl($repoRaw, 'https://github.com');
        if (preg_match('#^https?://#i', $repoUrl) === 1) {
            $ssrfGuard->assertAllowedUrl($repoUrl);
        }

        return [
            'repo_url' => $repoUrl,
            'auth_token' => '',
            'ssh_private_key' => '',
        ];
    }

    private function normalizeHttpsRepoUrl(string $raw, string $defaultBase): string
    {
        $trimmed = trim($raw);
        if (preg_match('#^(https?://|ssh://)#i', $trimmed) === 1 || str_contains($trimmed, '@')) {
            return $trimmed;
        }
        $slug = trim($trimmed, '/');
        if (! str_ends_with(strtolower($slug), '.git')) {
            $slug .= '.git';
        }

        return rtrim($defaultBase, '/').'/'.$slug;
    }

    private function normalizeSshRepoUrl(string $raw, string $accountOrHost): string
    {
        $trimmed = trim($raw);
        if (str_starts_with(strtolower($trimmed), 'ssh://') || preg_match('#^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:.+$#', $trimmed) === 1) {
            return $trimmed;
        }
        if (preg_match('#^https?://([^/]+)/(.+)$#i', $trimmed, $m) === 1) {
            $host = $m[1];
            $path = trim($m[2], '/');
            if (! str_ends_with(strtolower($path), '.git')) {
                $path .= '.git';
            }

            return "git@{$host}:{$path}";
        }

        $host = trim($accountOrHost);
        if ($host === '') {
            $host = 'git@github.com';
        } elseif (! str_contains($host, '@')) {
            $host = "git@{$host}";
        }
        $slug = trim($trimmed, '/');
        if (! str_ends_with(strtolower($slug), '.git')) {
            $slug .= '.git';
        }

        return "{$host}:{$slug}";
    }

    /**
     * @param  list<string>  $secrets
     * @return array{registry_url: string, username: string, password: string}|null
     */
    private function buildRegistryAuthPayload(?ContainerRegistry $registry, array &$secrets): ?array
    {
        if ($registry === null) {
            return null;
        }
        $password = is_string($registry->password_encrypted) ? $registry->password_encrypted : '';
        if ($password !== '') {
            $secrets[] = $password;
        }

        // Managed Zot served over HTTPS: send the internal CA so the agent can trust it
        // (installed under /etc/docker/certs.d/<host:port>/ca.crt; no daemon restart needed).
        $caCertPem = '';
        if ($registry->is_managed_zot && str_starts_with(strtolower(trim((string) $registry->registry_url)), 'https://')) {
            $caCertPem = (string) app(InternalCertificateAuthority::class)->caCertPem();
        }

        return [
            'registry_url' => $registry->registry_url,
            'username' => (string) ($registry->username ?? ''),
            'password' => $password,
            'ca_cert_pem' => $caCertPem,
        ];
    }

    private function normalizeRegistryHost(string $url): string
    {
        $clean = trim($url);
        $clean = preg_replace('#^https?://#i', '', $clean) ?? $clean;

        return rtrim($clean, '/');
    }

    private function resolveImmutableResourcePrefix(Application $application, string $projectSlug): string
    {
        $adv = $application->advanced_config;
        $existing = is_string($adv['resource_prefix'] ?? null) ? trim($adv['resource_prefix']) : '';
        if ($existing !== '') {
            return $existing;
        }

        $cleanProj = trim((string) preg_replace('/[^a-z0-9-]+/', '-', strtolower($projectSlug)), '-');
        $cleanProj = substr($cleanProj, 0, 10);
        $cleanProj = trim($cleanProj, '-');

        $cleanApp = trim((string) preg_replace('/[^a-z0-9-]+/', '-', strtolower($application->slug)), '-');
        $cleanApp = substr($cleanApp !== '' ? $cleanApp : 'app', 0, 12);
        $cleanApp = trim($cleanApp, '-');

        $hex = strtolower(str_replace('-', '', $application->id));
        $tail = substr($hex, -4);
        $prefix = $cleanProj !== ''
            ? "{$cleanProj}-{$cleanApp}-{$tail}"
            : 'dh-'.$cleanApp.'-'.substr($hex, -6);

        $adv['resource_prefix'] = $prefix;
        $application->forceFill(['advanced_config' => $adv])->save();

        return $prefix;
    }

    private function appendLog(Deployment $deployment, string $message, ?string $nextStatus = null): void
    {
        DB::transaction(function () use ($deployment, $message, $nextStatus): void {
            $fresh = Deployment::query()->lockForUpdate()->find($deployment->id);
            if ($fresh === null) {
                return;
            }
            $logs = $fresh->logs;
            $logs[] = '['.now()->toIso8601String()."] {$message}";
            $updates = ['logs' => $logs];
            if ($nextStatus !== null) {
                $updates['status'] = $nextStatus;
            }
            $fresh->forceFill($updates)->save();
        });
    }

    private function shouldNamespaceContainerNames(Application $application): bool
    {
        return (bool) ($application->advanced_config['namespaceContainerNames'] ?? false);
    }

    private function failDeployment(Deployment $deployment, ?Application $application, string $reason): void
    {
        DB::transaction(function () use ($deployment, $application, $reason): void {
            $fresh = Deployment::query()->lockForUpdate()->find($deployment->id);
            if ($fresh === null) {
                return;
            }
            $startedAt = $fresh->started_at ?? $fresh->created_at ?? now();
            $logs = $fresh->logs;
            $logs[] = '['.now()->toIso8601String()."] [error] {$reason}";
            $hint = $this->resolveFailureHint($application, $reason);
            if ($hint !== null && ! $this->logsAlreadyContainHint($logs, $hint)) {
                $logs[] = '['.now()->toIso8601String()."] [hint] {$hint}";
            }

            $fresh->forceFill([
                'status' => 'failed',
                'is_active' => false,
                'duration_ms' => (int) max(0, $startedAt->diffInMilliseconds(now())),
                'logs' => $logs,
                'finished_at' => now(),
            ])->save();

            if ($application !== null) {
                $hasRunning = Container::query()
                    ->where('managed_type', 'application')
                    ->where('managed_id', $application->id)
                    ->where('state', 'running')
                    ->exists();
                $application->forceFill([
                    'status' => $hasRunning ? 'running' : 'failed',
                ])->save();
            }
        });
    }

    private function resolveFailureHint(?Application $application, string $reason): ?string
    {
        $lower = strtolower($reason);
        if (str_contains($lower, 'is already in use by container')) {
            if ($application !== null && ! $this->shouldNamespaceContainerNames($application)) {
                return 'Container name conflict detected. Enable "Namespace static container names" in Application -> Advanced, or remove the existing conflicting container on this server.';
            }

            return 'Container name conflict detected. Check for an existing container with the same name on this server.';
        }

        if (str_contains($lower, 'port is already allocated')) {
            return 'Host port is already allocated on this server. Stop the conflicting container or switch static ports: to expose: for automatic private-IP port binding.';
        }

        if (str_contains($lower, 'readiness check failed')) {
            return 'The new container did not become ready in time. Verify Application Port, Custom Start Command, and Health Check Path in Application settings, and check container logs.';
        }

        return null;
    }

    private function resolveHealthCheckPath(Application $application): string
    {
        $adv = $application->advanced_config;
        if (array_key_exists('healthCheckPath', $adv)) {
            $raw = trim((string) ($adv['healthCheckPath'] ?? ''));
        } elseif (array_key_exists('health_check_path', $adv)) {
            $raw = trim((string) ($adv['health_check_path'] ?? ''));
        } else {
            $raw = $application->build_type === 'laravel_preset' ? '/up' : '';
        }

        if ($raw === '') {
            return '';
        }

        return str_starts_with($raw, '/') ? $raw : '/'.$raw;
    }

    private function resolveStartCommand(Application $application): string
    {
        $adv = $application->advanced_config;
        $raw = $adv['customStartCommand'] ?? $adv['custom_start_command'] ?? '';
        if (! is_string($raw)) {
            return '';
        }

        return trim($raw);
    }

    private function resolveHealthCheckTimeoutSec(Application $application): int
    {
        $adv = $application->advanced_config;
        $raw = (int) ($adv['healthCheckTimeoutSec'] ?? $adv['health_check_timeout_sec'] ?? 3);

        return max(1, min(15, $raw));
    }

    private function resolveReadinessTimeoutSec(Application $application): int
    {
        $adv = $application->advanced_config;
        $interval = max(1, (int) ($adv['healthCheckIntervalSec'] ?? $adv['health_check_interval_sec'] ?? 10));
        $retries = max(1, (int) ($adv['healthCheckRetries'] ?? $adv['health_check_retries'] ?? 3));

        return max(60, min(180, $interval * $retries));
    }

    /**
     * @param  list<string>  $logs
     */
    private function logsAlreadyContainHint(array $logs, string $hint): bool
    {
        foreach ($logs as $line) {
            if (str_contains($line, "[hint] {$hint}")) {
                return true;
            }
        }

        return false;
    }
}
