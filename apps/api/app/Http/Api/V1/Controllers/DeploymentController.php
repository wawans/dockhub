<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Deployments\Jobs\ExecuteDeploymentJob;
use App\Domains\Deployments\Models\Deployment;
use App\Domains\Deployments\Services\MonorepoPathMatcher;
use App\Domains\Deployments\Services\ReleaseRetentionService;
use App\Domains\Nodes\Models\Node;
use App\Domains\Projects\Models\Application;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class DeploymentController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view deployments.');
        }

        $deployments = Deployment::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->limit(100)
            ->get()
            ->map(fn (Deployment $d): array => $this->format($d))
            ->values();

        return response()->json(['data' => $deployments]);
    }

    public function trigger(
        Request $request,
        Application $application,
        WorkspacePermissionResolver $resolver,
        ReleaseRetentionService $retention,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DeploymentsTrigger)) {
            abort(403, 'Insufficient permissions to trigger deployments.');
        }

        $deployment = $this->executeDeployment(
            application: $application,
            trigger: 'manual',
            commitSha: substr(hash('sha1', Str::uuid7()->toString()), 0, 7),
            commitMessage: "Manual deployment of {$application->name}",
            actor: $actor,
            retention: $retention,
            audit: $audit,
        );

        return response()->json($this->format($deployment), 201);
    }

    /**
     * Git push / webhook receiver with Monorepo `root_directory` & `watch_paths` filtering.
     */
    public function webhook(
        Request $request,
        Application $application,
        MonorepoPathMatcher $matcher,
        ReleaseRetentionService $retention,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $expectedHash = trim((string) ($application->deploy_webhook_token_hash ?? ''));
        $providedToken = trim((string) (
            $request->header('X-Dockhub-Token')
            ?? $request->bearerToken()
            ?? $request->query('token', '')
        ));

        if (
            $expectedHash === ''
            || $providedToken === ''
            || ! hash_equals($expectedHash, hash('sha256', $providedToken))
        ) {
            abort(401, 'Invalid or missing deploy webhook token.');
        }

        $validated = $request->validate([
            'commit_sha' => ['nullable', 'string', 'max:64'],
            'commit_message' => ['nullable', 'string', 'max:500'],
            'changed_files' => ['sometimes', 'array'],
            'changed_files.*' => ['string', 'max:512'],
        ]);

        $changed = is_array($validated['changed_files'] ?? null)
            ? array_values(array_map('strval', $validated['changed_files']))
            : [];

        if ($application->is_monorepo && ! $matcher->shouldTrigger($application->root_directory, $application->watch_paths, $changed)) {
            return response()->json([
                'triggered' => false,
                'reason' => 'No changed files matched monorepo root_directory or watch_paths.',
            ], 202);
        }

        $deployment = $this->executeDeployment(
            application: $application,
            trigger: 'git_push',
            commitSha: (string) ($validated['commit_sha'] ?? substr(hash('sha1', Str::uuid7()->toString()), 0, 7)),
            commitMessage: (string) ($validated['commit_message'] ?? 'Git push deployment'),
            actor: null,
            retention: $retention,
            audit: $audit,
        );

        return response()->json([
            'triggered' => true,
            'deployment' => $this->format($deployment),
        ], 201);
    }

    public function togglePin(
        Request $request,
        Deployment $deployment,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DeploymentsTrigger)) {
            abort(403, 'Insufficient permissions to pin deployments.');
        }

        $deployment->forceFill(['is_pinned' => ! $deployment->is_pinned])->save();

        $audit->execute(
            action: $deployment->is_pinned ? 'deployments.pinned' : 'deployments.unpinned',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'deployment',
            targetId: $deployment->id,
            metadata: [
                'application_id' => $deployment->target_id,
                'app' => $deployment->app_name,
                'commit' => $deployment->commit_sha,
            ],
        );

        return response()->json($this->format($deployment));
    }

    public function rollback(
        Request $request,
        Deployment $deployment,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::DeploymentsTrigger)) {
            abort(403, 'Insufficient permissions to rollback deployments.');
        }

        if ($deployment->status === 'failed') {
            abort(422, 'Cannot rollback to a failed deployment.');
        }

        if (in_array($deployment->status, ['queued', 'building', 'deploying'], true)) {
            abort(422, 'Cannot rollback to an in-progress deployment.');
        }

        if ($deployment->pruned_at !== null) {
            abort(409, 'Cannot rollback to a pruned release image.');
        }

        $rolled = Deployment::query()->create([
            'workspace_id' => $deployment->workspace_id,
            'target_type' => $deployment->target_type,
            'target_id' => $deployment->target_id,
            'project_slug' => $deployment->project_slug,
            'environment_id' => $deployment->environment_id,
            'environment_name' => $deployment->environment_name,
            'app_name' => $deployment->app_name,
            'build_node_id' => $deployment->build_node_id,
            'build_node_name' => $deployment->build_node_name,
            'target_node_name' => $deployment->target_node_name,
            'trigger' => 'rollback',
            'commit_sha' => $deployment->commit_sha,
            'commit_message' => "Rollback to {$deployment->commit_sha}",
            'image_tag' => $deployment->image_tag,
            'image_digest' => $deployment->image_digest,
            'status' => 'queued',
            'duration_ms' => 0,
            'is_pinned' => false,
            'is_active' => false,
            'logs' => [
                "[rollback] Queued rollback to retained release {$deployment->commit_sha} ({$deployment->image_tag}) on {$deployment->target_node_name}",
            ],
            'triggered_by' => $actor->id,
            'started_at' => now(),
            'finished_at' => null,
        ]);

        $audit->execute(
            action: 'deployments.rolled_back',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'deployment',
            targetId: $rolled->id,
            metadata: [
                'application_id' => $rolled->target_id,
                'app' => $rolled->app_name,
                'target_commit' => $deployment->commit_sha,
                'image_tag' => $deployment->image_tag,
            ],
        );

        ExecuteDeploymentJob::dispatch($rolled->id);

        return response()->json($this->format($rolled), 201);
    }

    private function executeDeployment(
        Application $application,
        string $trigger,
        string $commitSha,
        string $commitMessage,
        ?User $actor,
        ReleaseRetentionService $retention,
        RecordAuditLogAction $audit,
    ): Deployment {
        $application->load(['environment.project', 'placements.node', 'buildNode']);
        $env = $application->environment;
        $projectSlug = ($env !== null && $env->project !== null) ? $env->project->slug : null;

        // Role-Based Build Placement: prefer explicit build_node, then any online `builder` node, never Control Plane
        $buildNode = $application->buildNode
            ?? Node::query()->where('status', 'online')->whereJsonContains('roles', 'builder')->first()
            ?? Node::query()->where('status', 'online')->first();

        $primaryPlacement = $application->placements->firstWhere('is_primary', true) ?? $application->placements->first();
        $targetNode = ($primaryPlacement !== null && $primaryPlacement->node !== null)
            ? $primaryPlacement->node
            : $buildNode;
        $targetNodeName = $targetNode !== null ? $targetNode->name : 'unassigned';
        $buildNodeName = $buildNode !== null ? $buildNode->name : $targetNodeName;

        $imageTag = $application->source_type === 'image' && is_string($application->image_ref) && $application->image_ref !== ''
            ? $application->image_ref
            : "dockhub/{$application->slug}:{$commitSha}";

        /** @var Deployment $dep */
        $dep = DB::transaction(function () use (
            $application,
            $env,
            $projectSlug,
            $buildNode,
            $buildNodeName,
            $targetNodeName,
            $trigger,
            $commitSha,
            $commitMessage,
            $imageTag,
            $actor,
        ): Deployment {
            $created = Deployment::query()->create([
                'workspace_id' => $application->workspace_id,
                'target_type' => 'application',
                'target_id' => $application->id,
                'project_slug' => $projectSlug,
                'environment_id' => $application->environment_id,
                'environment_name' => $env !== null ? $env->name : 'production',
                'app_name' => $application->name,
                'build_node_id' => $buildNode?->id,
                'build_node_name' => $buildNodeName,
                'target_node_name' => $targetNodeName,
                'trigger' => $trigger,
                'commit_sha' => $commitSha,
                'commit_message' => $commitMessage,
                'image_tag' => $imageTag,
                'image_digest' => null,
                'status' => 'queued',
                'duration_ms' => 0,
                'is_pinned' => false,
                'is_active' => false,
                'logs' => [
                    '['.now()->toIso8601String()."] [queue] Deployment queued for {$application->name} ({$application->source_type}) on {$targetNodeName}",
                ],
                'triggered_by' => $actor?->id,
                'started_at' => now(),
                'finished_at' => null,
            ]);

            $application->forceFill(['status' => 'deploying'])->save();

            return $created;
        });

        ExecuteDeploymentJob::dispatch($dep->id);

        $audit->execute(
            action: 'deployments.triggered',
            actor: $actor,
            workspaceId: $application->workspace_id,
            targetType: 'deployment',
            targetId: $dep->id,
            metadata: [
                'application_id' => $application->id,
                'app' => $application->name,
                'trigger' => $trigger,
                'target_node' => $targetNodeName,
            ],
            actorType: $actor !== null ? 'user' : 'system',
        );

        return $dep;
    }

    /**
     * @return array<string, mixed>
     */
    private function format(Deployment $d): array
    {
        $durationMs = $d->duration_ms;
        if ($durationMs <= 0 && $d->started_at !== null && $d->finished_at === null && in_array($d->status, ['queued', 'building', 'deploying'], true)) {
            $durationMs = (int) max(0, $d->started_at->diffInMilliseconds(now()));
        }
        $secs = (int) round($durationMs / 1000);

        $effectiveStatus = (! $d->is_active && $d->status === 'running')
            ? 'superseded'
            : $d->status;

        return [
            'id' => $d->id,
            'project_slug' => $d->project_slug,
            'environment_id' => $d->environment_id,
            'app_id' => $d->target_id,
            'app_name' => $d->app_name,
            'environment' => $d->environment_name,
            'commit_sha' => $d->commit_sha ?? 'latest',
            'commit_message' => $d->commit_message ?? '',
            'build_node' => $d->build_node_name,
            'target_node' => $d->target_node_name,
            'trigger' => $d->trigger,
            'status' => $effectiveStatus,
            'duration' => $d->finished_at === null && in_array($d->status, ['queued', 'building', 'deploying'], true)
                ? "{$secs}s…"
                : "{$secs}s",
            'is_pinned' => $d->is_pinned,
            'is_active' => $d->is_active,
            'created_at' => $d->created_at->diffForHumans(),
            'logs' => $d->logs,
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
