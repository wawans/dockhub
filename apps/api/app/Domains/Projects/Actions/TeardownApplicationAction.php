<?php

declare(strict_types=1);

namespace App\Domains\Projects\Actions;

use App\Domains\Deployments\Models\Deployment;
use App\Domains\Docker\Models\Container;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\Environment;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Projects\Models\Stack;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Safely tears down running worker containers and purges all database child records
 * (containers, domains/routes, env variables, deployments, schedules, backups)
 * when an Application, Stack, or Environment is deleted.
 */
final class TeardownApplicationAction
{
    public function __construct(
        private readonly HubClient $hub,
    ) {}

    /**
     * @return array{containers_removed: int, containers_failed: int, domains_deleted: int}
     */
    public function execute(Application $application): array
    {
        $appId = $application->id;

        $containers = Container::query()
            ->with('node')
            ->where('managed_id', $appId)
            ->get();

        $teardown = $this->removeWorkerContainers($containers, $appId);

        $domainsDeleted = 0;

        DB::transaction(function () use ($application, $appId, $containers, &$domainsDeleted): void {
            if ($containers->isNotEmpty()) {
                Container::query()->whereIn('id', $containers->pluck('id'))->delete();
            }

            $domainsDeleted = Domain::query()
                ->where(function ($q) use ($appId): void {
                    $q->where('application_id', $appId)
                        ->orWhere(function ($inner) use ($appId): void {
                            $inner->where('target_type', 'application')
                                ->where('target_id', $appId);
                        });
                })
                ->delete();

            EnvVariable::query()
                ->where('scope_type', 'application')
                ->where('scope_id', $appId)
                ->delete();

            Deployment::query()
                ->where('target_type', 'application')
                ->where('target_id', $appId)
                ->delete();

            ScheduledTask::query()
                ->where('application_id', $appId)
                ->delete();

            BackupPolicy::query()
                ->where('application_id', $appId)
                ->delete();

            $application->delete();
        });

        return [
            'containers_removed' => $teardown['removed'],
            'containers_failed' => $teardown['failed'],
            'domains_deleted' => $domainsDeleted,
        ];
    }

    /**
     * @return array{applications_deleted: int, stacks_deleted: int, containers_removed: int, containers_failed: int, domains_deleted: int}
     */
    public function teardownEnvironment(Environment $environment): array
    {
        $environment->loadMissing(['applications', 'stacks']);

        $appsDeleted = 0;
        $stacksDeleted = 0;
        $containersRemoved = 0;
        $containersFailed = 0;
        $domainsDeleted = 0;

        foreach ($environment->applications as $application) {
            $res = $this->execute($application);
            $appsDeleted++;
            $containersRemoved += $res['containers_removed'];
            $containersFailed += $res['containers_failed'];
            $domainsDeleted += $res['domains_deleted'];
        }

        foreach ($environment->stacks as $stack) {
            $res = $this->teardownStack($stack);
            $stacksDeleted++;
            $containersRemoved += $res['containers_removed'];
            $containersFailed += $res['containers_failed'];
            $domainsDeleted += $res['domains_deleted'];
        }

        $envId = $environment->id;

        DB::transaction(function () use ($environment, $envId, &$domainsDeleted): void {
            $domainsDeleted += Domain::query()
                ->where('environment_id', $envId)
                ->delete();

            EnvVariable::query()
                ->where('scope_type', 'environment')
                ->where('scope_id', $envId)
                ->delete();

            Deployment::query()
                ->where('environment_id', $envId)
                ->delete();

            $environment->delete();
        });

        return [
            'applications_deleted' => $appsDeleted,
            'stacks_deleted' => $stacksDeleted,
            'containers_removed' => $containersRemoved,
            'containers_failed' => $containersFailed,
            'domains_deleted' => $domainsDeleted,
        ];
    }

    /**
     * @return array{containers_removed: int, containers_failed: int, domains_deleted: int}
     */
    private function teardownStack(Stack $stack): array
    {
        $stackId = $stack->id;

        $containers = Container::query()
            ->with('node')
            ->where('managed_id', $stackId)
            ->get();

        $teardown = $this->removeWorkerContainers($containers, $stackId);
        $domainsDeleted = 0;

        DB::transaction(function () use ($stack, $stackId, $containers, &$domainsDeleted): void {
            if ($containers->isNotEmpty()) {
                Container::query()->whereIn('id', $containers->pluck('id'))->delete();
            }

            $domainsDeleted = Domain::query()
                ->where('target_type', 'stack')
                ->where('target_id', $stackId)
                ->delete();

            EnvVariable::query()
                ->where('scope_type', 'stack')
                ->where('scope_id', $stackId)
                ->delete();

            Deployment::query()
                ->where('target_type', 'stack')
                ->where('target_id', $stackId)
                ->delete();

            $stack->delete();
        });

        return [
            'containers_removed' => $teardown['removed'],
            'containers_failed' => $teardown['failed'],
            'domains_deleted' => $domainsDeleted,
        ];
    }

    /**
     * Best-effort removal of running/stopped Docker containers on active worker nodes.
     * Failures on offline nodes are logged without blocking Control Plane cleanup.
     *
     * @param  Collection<int, Container>  $containers
     * @return array{removed: int, failed: int}
     */
    private function removeWorkerContainers(Collection $containers, string $ownerId): array
    {
        $removed = 0;
        $failed = 0;
        /** @var array<string, array<string, bool>> $composeProjectsByNode */
        $composeProjectsByNode = [];

        foreach ($containers as $container) {
            if ($container->node === null || $container->docker_container_id === '') {
                continue;
            }

            $labels = $container->labels;
            $composeProject = is_string($labels['com.docker.compose.project'] ?? null)
                ? trim($labels['com.docker.compose.project'])
                : '';
            if ($composeProject !== '') {
                $composeProjectsByNode[$container->node_id][$composeProject] = true;
            }

            try {
                $this->hub->dispatchCommand(
                    nodeId: $container->node_id,
                    type: 'docker_object',
                    payload: [
                        'object_type' => 'container',
                        'action' => 'remove',
                        'target_id' => $container->docker_container_id,
                    ],
                    timeoutSeconds: 15,
                );
                $removed++;
            } catch (Throwable $e) {
                $failed++;
                Log::warning('Failed to remove container on worker during workload teardown.', [
                    'owner_id' => $ownerId,
                    'node_id' => $container->node_id,
                    'docker_container_id' => $container->docker_container_id,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        foreach ($composeProjectsByNode as $nodeId => $projects) {
            foreach (array_keys($projects) as $composeProject) {
                try {
                    $this->hub->dispatchCommand(
                        nodeId: $nodeId,
                        type: 'retire_previous_release',
                        payload: [
                            'deployment_id' => '',
                            'application_id' => $ownerId,
                            'container_ids' => [],
                            'previous_compose_project' => $composeProject,
                        ],
                        timeoutSeconds: 20,
                    );
                } catch (Throwable $e) {
                    Log::warning('Best-effort compose project cleanup failed during teardown.', [
                        'owner_id' => $ownerId,
                        'node_id' => $nodeId,
                        'compose_project' => $composeProject,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
        }

        return ['removed' => $removed, 'failed' => $failed];
    }
}
