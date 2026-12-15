<?php

declare(strict_types=1);

namespace App\Domains\Projects\Actions;

use App\Domains\Deployments\Models\Deployment;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Projects\Models\Project;
use Illuminate\Support\Facades\DB;

/**
 * Permanently deletes a Project after tearing down every child Environment,
 * Application, Stack, running worker container, Domain/Traefik route,
 * EnvVariable, Deployment, ScheduledTask, and BackupPolicy.
 */
final class DeleteProjectAction
{
    public function __construct(
        private readonly TeardownApplicationAction $teardown,
    ) {}

    /**
     * @return array{
     *     environments_deleted: int,
     *     applications_deleted: int,
     *     stacks_deleted: int,
     *     containers_removed: int,
     *     containers_failed: int,
     *     domains_deleted: int
     * }
     */
    public function execute(Project $project): array
    {
        $project->load(['environments.applications', 'environments.stacks']);

        $environmentsDeleted = 0;
        $applicationsDeleted = 0;
        $stacksDeleted = 0;
        $containersRemoved = 0;
        $containersFailed = 0;
        $domainsDeleted = 0;

        foreach ($project->environments as $environment) {
            $res = $this->teardown->teardownEnvironment($environment);
            $environmentsDeleted++;
            $applicationsDeleted += $res['applications_deleted'];
            $stacksDeleted += $res['stacks_deleted'];
            $containersRemoved += $res['containers_removed'];
            $containersFailed += $res['containers_failed'];
            $domainsDeleted += $res['domains_deleted'];
        }

        $projectId = $project->id;
        $workspaceId = $project->workspace_id;
        $slug = $project->slug;

        DB::transaction(function () use ($project, $projectId, $workspaceId, $slug, &$domainsDeleted): void {
            $domainsDeleted += Domain::query()
                ->where('workspace_id', $workspaceId)
                ->where('project_slug', $slug)
                ->delete();

            Deployment::query()
                ->where('workspace_id', $workspaceId)
                ->where('project_slug', $slug)
                ->delete();

            ScheduledTask::query()
                ->where('workspace_id', $workspaceId)
                ->where('project_slug', $slug)
                ->delete();

            BackupPolicy::query()
                ->where('workspace_id', $workspaceId)
                ->where('project_slug', $slug)
                ->delete();

            EnvVariable::query()
                ->where('scope_type', 'project')
                ->where('scope_id', $projectId)
                ->delete();

            // Permanently delete the project row so no orphaned soft-deleted row blocks slug reuse.
            // Permanent deletion history is preserved in audit_logs.
            $project->forceDelete();
        });

        return [
            'environments_deleted' => $environmentsDeleted,
            'applications_deleted' => $applicationsDeleted,
            'stacks_deleted' => $stacksDeleted,
            'containers_removed' => $containersRemoved,
            'containers_failed' => $containersFailed,
            'domains_deleted' => $domainsDeleted,
        ];
    }
}
