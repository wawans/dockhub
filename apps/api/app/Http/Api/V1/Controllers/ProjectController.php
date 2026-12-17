<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Docker\Models\Container;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Nodes\Models\Node;
use App\Domains\Projects\Actions\DeleteProjectAction;
use App\Domains\Projects\Actions\TeardownApplicationAction;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\ApplicationPlacement;
use App\Domains\Projects\Models\ApplicationProcess;
use App\Domains\Projects\Models\Environment;
use App\Domains\Projects\Models\EnvVariable;
use App\Domains\Projects\Models\Project;
use App\Domains\Projects\Models\Stack;
use App\Domains\Projects\Services\EnvDiscoveryService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

final class ProjectController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view projects.');
        }

        $projects = Project::query()
            ->with(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])->orderBy('created_at')])
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (Project $p): array => $this->formatProject($p))
            ->values();

        return response()->json(['data' => $projects]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to create projects.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:1000'],
            'environment' => ['required', 'string', 'max:64'],
        ]);

        $slug = Str::slug((string) $validated['name']);
        if ($slug === '') {
            $slug = 'project-'.Str::lower(Str::random(6));
        }
        if (Project::query()->where('workspace_id', $workspace->id)->where('slug', $slug)->exists()) {
            $slug .= '-'.Str::lower(Str::random(4));
        }

        $envName = strtolower(trim((string) $validated['environment']));

        /** @var Project $project */
        $project = DB::transaction(function () use ($workspace, $validated, $slug, $envName): Project {
            $p = Project::query()->create([
                'workspace_id' => $workspace->id,
                'name' => trim((string) $validated['name']),
                'slug' => $slug,
                'description' => isset($validated['description']) ? trim((string) $validated['description']) : '',
                'canvas_layout' => [],
            ]);

            Environment::query()->create([
                'project_id' => $p->id,
                'name' => $envName,
                'slug' => Str::slug($envName) ?: 'production',
                'docker_network_name' => 'dockhub_env_'.substr(str_replace('-', '', $p->id), 0, 8),
            ]);

            return $p;
        });

        $project->load(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])]);

        $audit->execute(
            action: 'projects.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'project',
            targetId: $project->id,
            metadata: ['name' => $project->name, 'slug' => $project->slug],
        );

        return response()->json($this->formatProject($project), 201);
    }

    public function update(
        Request $request,
        string $slug,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to update projects.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:1000'],
        ]);

        $project->forceFill([
            'name' => trim((string) $validated['name']),
            'description' => isset($validated['description']) ? trim((string) $validated['description']) : '',
        ])->save();

        $project->load(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])]);

        $audit->execute(
            action: 'projects.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'project',
            targetId: $project->id,
            metadata: ['name' => $project->name],
        );

        return response()->json($this->formatProject($project));
    }

    public function destroy(
        Request $request,
        string $slug,
        WorkspacePermissionResolver $resolver,
        DeleteProjectAction $deleteProject,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to delete projects.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        $id = $project->id;
        $name = $project->name;
        $summary = $deleteProject->execute($project);

        $audit->execute(
            action: 'projects.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'project',
            targetId: $id,
            metadata: array_merge(['name' => $name, 'slug' => $slug], $summary),
        );

        return response()->json(null, 204);
    }

    public function addEnvironment(
        Request $request,
        string $slug,
        WorkspacePermissionResolver $resolver,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to manage environments.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        $validated = $request->validate(['name' => ['required', 'string', 'max:64']]);
        $envName = strtolower(trim((string) $validated['name']));
        $envSlug = Str::slug($envName);

        if ($project->environments()->where('slug', $envSlug)->exists()) {
            throw ValidationException::withMessages(['name' => ['Environment name already exists in this project.']]);
        }

        Environment::query()->create([
            'project_id' => $project->id,
            'name' => $envName,
            'slug' => $envSlug,
            'docker_network_name' => 'dockhub_env_'.Str::lower(Str::random(8)),
        ]);

        $project->load(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])]);

        return response()->json($this->formatProject($project), 201);
    }

    public function renameEnvironment(
        Request $request,
        string $slug,
        Environment $environment,
        WorkspacePermissionResolver $resolver,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to rename environments.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        if ($environment->project_id !== $project->id) {
            abort(404);
        }

        $validated = $request->validate(['name' => ['required', 'string', 'max:64']]);
        $envName = strtolower(trim((string) $validated['name']));
        $envSlug = Str::slug($envName);

        if ($project->environments()->where('slug', $envSlug)->where('id', '!=', $environment->id)->exists()) {
            throw ValidationException::withMessages(['name' => ['Environment name already exists in this project.']]);
        }

        $environment->forceFill(['name' => $envName, 'slug' => $envSlug])->save();
        $project->load(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])]);

        return response()->json($this->formatProject($project));
    }

    public function deleteEnvironment(
        Request $request,
        string $slug,
        Environment $environment,
        WorkspacePermissionResolver $resolver,
        TeardownApplicationAction $teardown,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to delete environments.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        if ($environment->project_id !== $project->id) {
            abort(404);
        }

        if ($project->environments()->count() <= 1) {
            abort(409, 'A project must keep at least one environment.');
        }

        $envId = $environment->id;
        $envName = $environment->name;
        $summary = $teardown->teardownEnvironment($environment);

        $audit->execute(
            action: 'environments.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'environment',
            targetId: $envId,
            metadata: array_merge(['project_slug' => $project->slug, 'name' => $envName], $summary),
        );

        $project->load(['environments' => fn ($q) => $q->withCount(['applications', 'stacks'])]);

        return response()->json($this->formatProject($project));
    }

    public function listApplications(
        Request $request,
        WorkspacePermissionResolver $resolver,
        ?string $slug = null,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view applications.');
        }

        $apps = Application::query()
            ->with(['environment.project', 'placements.node', 'buildNode', 'processes.resourcePlan'])
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->when($slug !== null, fn ($q) => $q->whereHas('environment.project', fn ($pq) => $pq->where('slug', $slug)))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (Application $app): array => $this->formatApplication($app))
            ->values();

        return response()->json(['data' => $apps]);
    }

    public function createApplication(
        Request $request,
        string $slug,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        SsrfGuard $ssrfGuard,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to create applications.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        $validated = $request->validate([
            'environment_id' => ['required', 'uuid'],
            'name' => ['required', 'string', 'max:120'],
            'node_name' => ['nullable', 'string', 'max:120'],
            'source_type' => ['required', 'in:git,image,compose'],
            'git_connection_id' => ['nullable', 'uuid'],
            'repo' => ['nullable', 'string', 'max:512'],
            'branch' => ['nullable', 'string', 'max:120'],
            'is_monorepo' => ['sometimes', 'boolean'],
            'root_directory' => ['nullable', 'string', 'max:255'],
            'use_repo_root_context' => ['sometimes', 'boolean'],
            'watch_paths' => ['sometimes', 'array'],
            'build_type' => ['required', 'in:laravel_preset,railpack,dockerfile,image,compose'],
            'php_runtime' => ['sometimes', 'nullable', 'in:frankenphp,fpm_nginx'],
            'dockerfile_path' => ['sometimes', 'nullable', 'string', 'max:255'],
            'compose_file_path' => ['sometimes', 'nullable', 'string', 'max:255'],
            'compose_yaml' => ['nullable', 'string'],
            'registry_id' => ['sometimes', 'nullable', 'uuid'],
            'exposed_port' => ['nullable', 'integer', 'min:1', 'max:65535'],
        ]);

        $gitConnectionId = isset($validated['git_connection_id']) ? (string) $validated['git_connection_id'] : null;
        if ($gitConnectionId !== null) {
            GitConnection::query()->where('workspace_id', $workspace->id)->findOrFail($gitConnectionId);
        }
        $registryId = isset($validated['registry_id']) ? (string) $validated['registry_id'] : null;
        if ($registryId !== null) {
            ContainerRegistry::query()->where('workspace_id', $workspace->id)->findOrFail($registryId);
        }

        $repoVal = isset($validated['repo']) ? trim((string) $validated['repo']) : '';
        if ($validated['source_type'] === 'git' && $gitConnectionId === null && preg_match('#^https?://#i', $repoVal) === 1) {
            try {
                $ssrfGuard->assertAllowedUrl($repoVal);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['repo' => [$e->getMessage()]]);
            }
        }

        $buildType = (string) $validated['build_type'];
        $buildConfig = [];
        if ($buildType === 'laravel_preset') {
            $buildConfig['php_runtime'] = (string) ($validated['php_runtime'] ?? 'frankenphp');
        } elseif ($buildType === 'dockerfile') {
            $buildConfig['dockerfile_path'] = trim((string) ($validated['dockerfile_path'] ?? '')) ?: 'Dockerfile';
        } elseif ($buildType === 'compose') {
            $buildConfig['compose_file_path'] = trim((string) ($validated['compose_file_path'] ?? '')) ?: 'docker-compose.yml';
        }

        $env = $project->environments()->where('id', (string) $validated['environment_id'])->firstOrFail();
        $appSlug = Str::slug((string) $validated['name']) ?: 'app-'.Str::lower(Str::random(5));

        /** @var Application $app */
        $app = DB::transaction(function () use ($workspace, $env, $validated, $appSlug, $gitConnectionId, $registryId, $buildType, $buildConfig): Application {
            $hookToken = 'dh_hk_'.bin2hex(random_bytes(20));

            $created = Application::query()->create([
                'workspace_id' => $workspace->id,
                'environment_id' => $env->id,
                'name' => trim((string) $validated['name']),
                'slug' => $appSlug,
                'source_type' => (string) $validated['source_type'],
                'git_connection_id' => $gitConnectionId,
                'git_repo' => isset($validated['repo']) ? (string) $validated['repo'] : null,
                'git_branch' => isset($validated['branch']) ? (string) $validated['branch'] : 'main',
                'is_monorepo' => (bool) ($validated['is_monorepo'] ?? false),
                'root_directory' => (string) ($validated['root_directory'] ?? '/'),
                'use_repo_root_context' => (bool) ($validated['use_repo_root_context'] ?? false),
                'watch_paths' => is_array($validated['watch_paths'] ?? null) ? array_values($validated['watch_paths']) : [],
                'build_type' => $buildType,
                'build_config' => $buildConfig,
                'compose_yaml' => isset($validated['compose_yaml']) ? (string) $validated['compose_yaml'] : null,
                'image_ref' => $validated['source_type'] === 'image' ? (string) ($validated['repo'] ?? '') : null,
                'registry_id' => $registryId,
                'exposed_port' => isset($validated['exposed_port']) ? (int) $validated['exposed_port'] : 8080,
                'max_retained_releases' => 3,
                'available_at_build_time' => true,
                'advanced_config' => [],
                'deploy_webhook_token_hash' => hash('sha256', $hookToken),
                'status' => 'pending',
            ]);

            $panelUrl = app(InstanceSettingsResolver::class)->panelUrl();
            $created->forceFill([
                'advanced_config' => [
                    'deployHookUrl' => "{$panelUrl}/api/v1/webhooks/git/{$created->id}?token={$hookToken}",
                ],
            ])->save();

            if (isset($validated['node_name']) && (string) $validated['node_name'] !== '') {
                $node = Node::query()->where('name', (string) $validated['node_name'])->first();
                if ($node !== null) {
                    ApplicationPlacement::query()->create([
                        'application_id' => $created->id,
                        'node_id' => $node->id,
                        'desired_replicas' => 1,
                        'weight' => 100,
                        'is_primary' => true,
                    ]);
                }
            }

            $defaultPlan = ResourcePlan::query()
                ->where('is_default', true)
                ->where(fn ($q) => $q->whereNull('workspace_id')->orWhere('workspace_id', $workspace->id))
                ->orderByRaw('CASE WHEN workspace_id IS NULL THEN 1 ELSE 0 END')
                ->first();

            ApplicationProcess::query()->create([
                'application_id' => $created->id,
                'resource_plan_id' => $defaultPlan?->id,
                'type' => 'web',
                'name' => 'web',
                'replicas' => 1,
                'port' => $created->exposed_port ?? 8080,
            ]);

            return $created;
        });

        $app->load(['environment.project', 'placements.node', 'buildNode', 'processes.resourcePlan']);

        $audit->execute(
            action: 'applications.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'application',
            targetId: $app->id,
            metadata: ['name' => $app->name, 'source_type' => $app->source_type],
        );

        return response()->json($this->formatApplication($app), 201);
    }

    public function updateApplication(
        Request $request,
        Application $application,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        SsrfGuard $ssrfGuard,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to update applications.');
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'node_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'build_node_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'git_connection_id' => ['sometimes', 'nullable', 'uuid'],
            'repo' => ['sometimes', 'nullable', 'string', 'max:512'],
            'branch' => ['sometimes', 'string', 'max:120'],
            'is_monorepo' => ['sometimes', 'boolean'],
            'root_directory' => ['sometimes', 'string', 'max:255'],
            'use_repo_root_context' => ['sometimes', 'boolean'],
            'watch_paths' => ['sometimes', 'array'],
            'build_type' => ['sometimes', 'in:laravel_preset,railpack,dockerfile,image,compose'],
            'php_runtime' => ['sometimes', 'nullable', 'in:frankenphp,fpm_nginx'],
            'dockerfile_path' => ['sometimes', 'nullable', 'string', 'max:255'],
            'compose_file_path' => ['sometimes', 'nullable', 'string', 'max:255'],
            'compose_yaml' => ['nullable', 'string'],
            'registry_id' => ['sometimes', 'nullable', 'uuid'],
            'exposed_port' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:65535'],
            'custom_env_text' => ['nullable', 'string'],
            'available_at_build_time' => ['sometimes', 'boolean'],
            'max_retained_releases' => ['sometimes', 'integer', 'min:1', 'max:10'],
            'advanced' => ['sometimes', 'array'],
            'advanced.namespaceContainerNames' => ['sometimes', 'boolean'],
            'advanced.healthCheckPath' => ['sometimes', 'nullable', 'string', 'max:255'],
            'advanced.healthCheckIntervalSec' => ['sometimes', 'integer', 'min:1', 'max:300'],
            'advanced.healthCheckTimeoutSec' => ['sometimes', 'integer', 'min:1', 'max:300'],
            'advanced.healthCheckRetries' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'advanced.customStartCommand' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'advanced.customBuildCommand' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'advanced.customDeployCommand' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'advanced.customPostDeployCommand' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'processes' => ['sometimes', 'array'],
            'processes.*.id' => ['required_with:processes', 'uuid'],
            'processes.*.replicas' => ['sometimes', 'integer', 'min:0', 'max:20'],
            'processes.*.resource_plan_id' => ['sometimes', 'nullable', 'uuid'],
            'processes.*.plan_name' => ['sometimes', 'nullable', 'string', 'max:120'],
        ]);

        if (array_key_exists('git_connection_id', $validated) && $validated['git_connection_id'] !== null) {
            GitConnection::query()->where('workspace_id', $workspace->id)->findOrFail((string) $validated['git_connection_id']);
        }
        if (array_key_exists('registry_id', $validated) && $validated['registry_id'] !== null) {
            ContainerRegistry::query()->where('workspace_id', $workspace->id)->findOrFail((string) $validated['registry_id']);
        }

        $effectiveConnId = array_key_exists('git_connection_id', $validated)
            ? $validated['git_connection_id']
            : $application->git_connection_id;
        if ($application->source_type === 'git' && $effectiveConnId === null && array_key_exists('repo', $validated)) {
            $repoVal = trim((string) ($validated['repo'] ?? ''));
            if (preg_match('#^https?://#i', $repoVal) === 1) {
                try {
                    $ssrfGuard->assertAllowedUrl($repoVal);
                } catch (InvalidArgumentException $e) {
                    throw ValidationException::withMessages(['repo' => [$e->getMessage()]]);
                }
            }
        }

        DB::transaction(function () use ($application, $validated, $workspace): void {
            $updates = [];
            if (isset($validated['name'])) {
                $updates['name'] = trim((string) $validated['name']);
            }
            if (array_key_exists('git_connection_id', $validated)) {
                $updates['git_connection_id'] = $validated['git_connection_id'];
            }
            if (array_key_exists('registry_id', $validated)) {
                $updates['registry_id'] = $validated['registry_id'];
            }
            if (array_key_exists('repo', $validated)) {
                if ($application->source_type === 'image') {
                    $updates['image_ref'] = $validated['repo'];
                } else {
                    $updates['git_repo'] = $validated['repo'];
                }
            }
            if (isset($validated['branch'])) {
                $updates['git_branch'] = trim((string) $validated['branch']);
            }
            if (array_key_exists('is_monorepo', $validated)) {
                $updates['is_monorepo'] = (bool) $validated['is_monorepo'];
            }
            if (isset($validated['root_directory'])) {
                $updates['root_directory'] = trim((string) $validated['root_directory']);
            }
            if (array_key_exists('use_repo_root_context', $validated)) {
                $updates['use_repo_root_context'] = (bool) $validated['use_repo_root_context'];
            }
            if (isset($validated['watch_paths']) && is_array($validated['watch_paths'])) {
                $updates['watch_paths'] = array_values($validated['watch_paths']);
            }
            if (isset($validated['build_type'])) {
                $updates['build_type'] = (string) $validated['build_type'];
            }
            if (
                array_key_exists('php_runtime', $validated) ||
                array_key_exists('dockerfile_path', $validated) ||
                array_key_exists('compose_file_path', $validated)
            ) {
                $buildCfg = $application->build_config;
                if (array_key_exists('php_runtime', $validated) && $validated['php_runtime'] !== null) {
                    $buildCfg['php_runtime'] = (string) $validated['php_runtime'];
                }
                if (array_key_exists('dockerfile_path', $validated)) {
                    $buildCfg['dockerfile_path'] = trim((string) ($validated['dockerfile_path'] ?? '')) ?: 'Dockerfile';
                }
                if (array_key_exists('compose_file_path', $validated)) {
                    $buildCfg['compose_file_path'] = trim((string) ($validated['compose_file_path'] ?? '')) ?: 'docker-compose.yml';
                }
                $updates['build_config'] = $buildCfg;
            }
            if (array_key_exists('compose_yaml', $validated)) {
                $updates['compose_yaml'] = $validated['compose_yaml'];
            }
            if (array_key_exists('exposed_port', $validated) && $validated['exposed_port'] !== null) {
                $updates['exposed_port'] = (int) $validated['exposed_port'];
            }
            if (array_key_exists('available_at_build_time', $validated)) {
                $updates['available_at_build_time'] = (bool) $validated['available_at_build_time'];
            }
            if (isset($validated['max_retained_releases'])) {
                $updates['max_retained_releases'] = (int) $validated['max_retained_releases'];
            }
            if (isset($validated['advanced']) && is_array($validated['advanced'])) {
                $incomingAdv = $validated['advanced'];
                foreach ([
                    'healthCheckPath',
                    'customStartCommand',
                    'customBuildCommand',
                    'customDeployCommand',
                    'customPostDeployCommand',
                ] as $strKey) {
                    if (array_key_exists($strKey, $incomingAdv)) {
                        $incomingAdv[$strKey] = is_string($incomingAdv[$strKey]) ? trim($incomingAdv[$strKey]) : '';
                    }
                }
                $updates['advanced_config'] = array_merge($application->advanced_config, $incomingAdv);
            }
            if (isset($validated['build_node_name']) && (string) $validated['build_node_name'] !== '') {
                $buildNode = Node::query()->where('name', (string) $validated['build_node_name'])->first();
                if ($buildNode !== null) {
                    $updates['build_node_id'] = $buildNode->id;
                }
            }

            if ($updates !== []) {
                $application->forceFill($updates)->save();
            }

            if (isset($validated['node_name']) && (string) $validated['node_name'] !== '') {
                $runtimeNode = Node::query()->where('name', (string) $validated['node_name'])->first();
                if ($runtimeNode !== null) {
                    ApplicationPlacement::query()->updateOrCreate(
                        ['application_id' => $application->id, 'is_primary' => true],
                        [
                            'node_id' => $runtimeNode->id,
                            'desired_replicas' => 1,
                            'weight' => 100,
                        ],
                    );
                }
            }

            if (array_key_exists('custom_env_text', $validated)) {
                $this->syncEnvVariables(
                    $workspace->id,
                    'application',
                    $application->id,
                    (string) ($validated['custom_env_text'] ?? ''),
                    $application->available_at_build_time,
                );
            }

            if (isset($validated['processes']) && is_array($validated['processes'])) {
                foreach ($validated['processes'] as $procInput) {
                    if (! is_array($procInput) || ! isset($procInput['id'])) {
                        continue;
                    }
                    $proc = ApplicationProcess::query()
                        ->where('application_id', $application->id)
                        ->where('id', (string) $procInput['id'])
                        ->first();
                    if ($proc === null) {
                        continue;
                    }

                    $procUpdates = [];
                    if (array_key_exists('replicas', $procInput)) {
                        $procUpdates['replicas'] = max(0, min(20, (int) $procInput['replicas']));
                    }

                    if (array_key_exists('resource_plan_id', $procInput)) {
                        $planId = is_string($procInput['resource_plan_id']) ? trim($procInput['resource_plan_id']) : '';
                        if ($planId === '' || $planId === 'unlimited') {
                            $procUpdates['resource_plan_id'] = null;
                        } else {
                            $plan = ResourcePlan::query()
                                ->whereKey($planId)
                                ->where(fn ($q) => $q->whereNull('workspace_id')->orWhere('workspace_id', $workspace->id))
                                ->first();
                            if ($plan !== null) {
                                $procUpdates['resource_plan_id'] = $plan->id;
                            }
                        }
                    } elseif (array_key_exists('plan_name', $procInput)) {
                        $rawPlanName = trim((string) ($procInput['plan_name'] ?? ''));
                        if ($rawPlanName === '' || strcasecmp($rawPlanName, 'Unlimited') === 0) {
                            $procUpdates['resource_plan_id'] = null;
                        } else {
                            $baseName = trim((string) preg_replace('/\s*\(.*\)$/', '', $rawPlanName));
                            $plan = ResourcePlan::query()
                                ->where(fn ($q) => $q->whereNull('workspace_id')->orWhere('workspace_id', $workspace->id))
                                ->where(fn ($q) => $q->where('name', $rawPlanName)->orWhere('name', $baseName))
                                ->orderByRaw('CASE WHEN workspace_id IS NULL THEN 1 ELSE 0 END')
                                ->first();
                            if ($plan !== null) {
                                $procUpdates['resource_plan_id'] = $plan->id;
                            }
                        }
                    }

                    if ($procUpdates !== []) {
                        $proc->forceFill($procUpdates)->save();
                    }
                }
            }
        });

        $application->load(['environment.project', 'placements.node', 'buildNode', 'processes.resourcePlan']);

        $audit->execute(
            action: 'applications.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'application',
            targetId: $application->id,
            metadata: ['application_id' => $application->id, 'name' => $application->name],
        );

        return response()->json($this->formatApplication($application));
    }

    public function deleteApplication(
        Request $request,
        Application $application,
        WorkspacePermissionResolver $resolver,
        TeardownApplicationAction $teardown,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to delete applications.');
        }

        if ($application->workspace_id !== $workspace->id) {
            abort(404);
        }

        $id = $application->id;
        $name = $application->name;
        $summary = $teardown->execute($application);

        $audit->execute(
            action: 'applications.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'application',
            targetId: $id,
            metadata: array_merge(['name' => $name], $summary),
        );

        return response()->json(null, 204);
    }

    public function discoverApplicationEnv(
        Request $request,
        Application $application,
        WorkspacePermissionResolver $resolver,
        EnvDiscoveryService $discovery,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to inspect application environment variables.');
        }

        $result = $discovery->discover($application);

        return response()->json($result);
    }

    public function regenerateDeployHook(
        Request $request,
        Application $application,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to regenerate deploy hooks.');
        }

        $token = 'dh_hk_'.bin2hex(random_bytes(20));
        $panelUrl = app(InstanceSettingsResolver::class)->panelUrl();
        $advanced = array_merge($application->advanced_config, [
            'deployHookUrl' => "{$panelUrl}/api/v1/webhooks/git/{$application->id}?token={$token}",
        ]);
        $application->forceFill([
            'advanced_config' => $advanced,
            'deploy_webhook_token_hash' => hash('sha256', $token),
        ])->save();
        $application->load(['environment.project', 'placements.node', 'buildNode', 'processes.resourcePlan']);

        $audit->execute(
            action: 'applications.deploy_hook_regenerated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'application',
            targetId: $application->id,
            metadata: ['name' => $application->name],
        );

        return response()->json($this->formatApplication($application));
    }

    public function listStacks(
        Request $request,
        WorkspacePermissionResolver $resolver,
        ?string $slug = null,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view stacks.');
        }

        $stacks = Stack::query()
            ->with(['environment.project', 'targetNode'])
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->when($slug !== null, fn ($q) => $q->whereHas('environment.project', fn ($pq) => $pq->where('slug', $slug)))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (Stack $s): array => $this->formatStack($s))
            ->values();

        return response()->json(['data' => $stacks]);
    }

    public function createStack(
        Request $request,
        string $slug,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to create stacks.');
        }

        $project = Project::query()
            ->where('workspace_id', $workspace->id)
            ->where('slug', $slug)
            ->firstOrFail();

        $validated = $request->validate([
            'environment' => ['required', 'string', 'max:64'],
            'name' => ['required', 'string', 'max:120'],
            'node_name' => ['nullable', 'string', 'max:120'],
            'compose_yaml' => ['required', 'string'],
        ]);

        $envName = strtolower(trim((string) $validated['environment']));
        $env = $project->environments()->where('name', $envName)->first() ?? $project->environments()->firstOrFail();
        $node = isset($validated['node_name']) && (string) $validated['node_name'] !== ''
            ? Node::query()->where('name', (string) $validated['node_name'])->first()
            : null;

        $stack = Stack::query()->create([
            'workspace_id' => $workspace->id,
            'environment_id' => $env->id,
            'name' => trim((string) $validated['name']),
            'slug' => Str::slug((string) $validated['name']) ?: 'stack-'.Str::lower(Str::random(5)),
            'source_type' => 'inline_yaml',
            'compose_yaml' => (string) $validated['compose_yaml'],
            'target_node_id' => $node?->id,
            'status' => 'running',
        ]);
        $stack->load(['environment.project', 'targetNode']);

        $audit->execute(
            action: 'stacks.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'stack',
            targetId: $stack->id,
            metadata: ['name' => $stack->name],
        );

        return response()->json($this->formatStack($stack), 201);
    }

    public function updateStackYaml(
        Request $request,
        Stack $stack,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::ProjectsManage)) {
            abort(403, 'Insufficient permissions to update stacks.');
        }

        $validated = $request->validate([
            'compose_yaml' => ['required', 'string'],
        ]);

        $stack->forceFill(['compose_yaml' => (string) $validated['compose_yaml']])->save();
        $stack->load(['environment.project', 'targetNode']);

        $audit->execute(
            action: 'stacks.yaml_updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'stack',
            targetId: $stack->id,
            metadata: ['name' => $stack->name],
        );

        return response()->json($this->formatStack($stack));
    }

    /**
     * @return array<string, mixed>
     */
    private function formatStack(Stack $s): array
    {
        return [
            'id' => $s->id,
            'project_slug' => $s->environment !== null && $s->environment->project !== null
                ? $s->environment->project->slug
                : '',
            'environment' => $s->environment !== null ? $s->environment->name : 'production',
            'name' => $s->name,
            'node_name' => $s->targetNode !== null ? $s->targetNode->name : 'unassigned',
            'source_type' => $s->source_type,
            'compose_yaml' => $s->compose_yaml,
            'status' => $s->status,
            'services' => [],
        ];
    }

    private function syncEnvVariables(
        string $workspaceId,
        string $scopeType,
        string $scopeId,
        string $rawText,
        bool $isBuildTime,
    ): void {
        $parsed = [];
        foreach (preg_split('/\r?\n/', $rawText) ?: [] as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $eqPos = strpos($trimmed, '=');
            if ($eqPos === false || $eqPos === 0) {
                continue;
            }
            $key = trim(substr($trimmed, 0, $eqPos));
            $val = trim(substr($trimmed, $eqPos + 1));
            if ($key !== '') {
                $parsed[$key] = $val;
            }
        }

        EnvVariable::query()
            ->where('scope_type', $scopeType)
            ->where('scope_id', $scopeId)
            ->whereNotIn('key', array_keys($parsed))
            ->delete();

        foreach ($parsed as $key => $val) {
            EnvVariable::query()->updateOrCreate(
                ['scope_type' => $scopeType, 'scope_id' => $scopeId, 'key' => $key],
                [
                    'workspace_id' => $workspaceId,
                    'value_encrypted' => $val,
                    'is_secret' => true,
                    'is_build_time' => $isBuildTime,
                ],
            );
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function formatProject(Project $p): array
    {
        $appsCount = 0;
        $stacksCount = 0;
        $envs = [];

        foreach ($p->environments as $env) {
            $appsCount += (int) ($env->applications_count ?? 0);
            $stacksCount += (int) ($env->stacks_count ?? 0);
            $envs[] = [
                'id' => $env->id,
                'name' => $env->name,
            ];
        }

        return [
            'slug' => $p->slug,
            'name' => $p->name,
            'description' => $p->description ?? '',
            'environments' => $envs,
            'apps_count' => $appsCount,
            'stacks_count' => $stacksCount,
            'status' => $appsCount > 0 ? 'running' : 'pending',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatApplication(Application $app): array
    {
        $env = $app->environment;
        $projectSlug = ($env !== null && $env->project !== null) ? $env->project->slug : '';
        $primaryPlacement = $app->placements->firstWhere('is_primary', true) ?? $app->placements->first();
        $nodeName = ($primaryPlacement !== null && $primaryPlacement->node !== null)
            ? $primaryPlacement->node->name
            : 'unassigned';
        $nodeId = $primaryPlacement?->node?->id;

        $appContainers = Container::query()
            ->with('node')
            ->where('managed_type', 'application')
            ->where('managed_id', $app->id)
            ->orderByRaw("CASE WHEN state = 'running' THEN 0 ELSE 1 END")
            ->orderByDesc('last_synced_at')
            ->get();

        $containerNames = $appContainers->pluck('name')->values()->all();
        $primaryContainer = $appContainers->first();
        $boundEndpoint = 'pending';
        if ($primaryContainer !== null && $primaryContainer->node !== null && $primaryContainer->bound_tailnet_port !== null && $primaryContainer->bound_tailnet_port > 0) {
            $boundEndpoint = "{$primaryContainer->node->private_ip}:{$primaryContainer->bound_tailnet_port}";
        }

        $primaryDomain = Domain::query()
            ->where('application_id', $app->id)
            ->orderByDesc('is_primary')
            ->orderBy('created_at')
            ->first();

        $totalCpuPct = round((float) $appContainers->sum('cpu_pct'), 1);
        $totalRamMb = (int) $appContainers->sum('mem_mb');

        $envRows = EnvVariable::query()
            ->where('scope_type', 'application')
            ->where('scope_id', $app->id)
            ->orderBy('key')
            ->get();

        $customEnvText = $envRows
            ->map(static fn (EnvVariable $e): string => "{$e->key}={$e->value_encrypted}")
            ->implode("\n");

        $buildCfg = $app->build_config;
        $phpRuntime = is_string($buildCfg['php_runtime'] ?? null) && $buildCfg['php_runtime'] !== ''
            ? $buildCfg['php_runtime']
            : 'frankenphp';
        $dockerfilePath = is_string($buildCfg['dockerfile_path'] ?? null) && $buildCfg['dockerfile_path'] !== ''
            ? $buildCfg['dockerfile_path']
            : 'Dockerfile';
        $composeFilePath = is_string($buildCfg['compose_file_path'] ?? null) && $buildCfg['compose_file_path'] !== ''
            ? $buildCfg['compose_file_path']
            : 'docker-compose.yml';

        $defaultHealthCheckPath = $app->build_type === 'laravel_preset' ? '/up' : '';
        $advanced = array_merge([
            'pushToDeploy' => true,
            'namespaceContainerNames' => false,
            'deployHookUrl' => app(InstanceSettingsResolver::class)->panelUrl()."/api/v1/webhooks/git/{$app->id}",
            'healthCheckPath' => $defaultHealthCheckPath,
            'healthCheckIntervalSec' => 10,
            'healthCheckTimeoutSec' => 3,
            'healthCheckRetries' => 3,
            'customBuildCommand' => '',
            'customDeployCommand' => '',
            'customStartCommand' => '',
            'customPostDeployCommand' => '',
            'postDeployWebhooks' => [],
        ], $app->advanced_config);
        $advanced['healthCheckPath'] = is_string($advanced['healthCheckPath'] ?? null)
            ? trim($advanced['healthCheckPath'])
            : '';
        $advanced['customStartCommand'] = is_string($advanced['customStartCommand'] ?? null)
            ? trim($advanced['customStartCommand'])
            : '';

        return [
            'id' => $app->id,
            'project_slug' => $projectSlug,
            'environment_id' => $app->environment_id,
            'environment' => $env !== null ? $env->name : 'production',
            'name' => $app->name,
            'hostname' => $primaryDomain !== null ? $primaryDomain->hostname : '',
            'node_id' => $nodeId,
            'node_name' => $nodeName,
            'build_node_name' => $app->buildNode !== null ? $app->buildNode->name : $nodeName,
            'source_type' => $app->source_type,
            'git_connection_id' => $app->git_connection_id,
            'repo' => $app->git_repo ?? $app->image_ref ?? '',
            'branch' => $app->git_branch ?? 'main',
            'is_monorepo' => $app->is_monorepo,
            'root_directory' => $app->root_directory,
            'use_repo_root_context' => $app->use_repo_root_context,
            'watch_paths' => $app->watch_paths,
            'build_type' => $app->build_type,
            'php_runtime' => $phpRuntime,
            'dockerfile_path' => $dockerfilePath,
            'compose_file_path' => $composeFilePath,
            'compose_yaml' => $app->compose_yaml,
            'registry_id' => $app->registry_id,
            'exposed_port' => $app->exposed_port ?? 8080,
            'container_names' => $containerNames,
            'custom_env_text' => $customEnvText,
            'available_at_build_time' => $app->available_at_build_time,
            'injected_env_text' => "DOCKHUB_PROJECT={$projectSlug}\nDOCKHUB_ENV=".($env !== null ? $env->name : 'production')
                .(($app->source_type === 'git' && $app->build_type !== 'compose') ? "\nPORT=".($app->exposed_port ?? 8080) : ''),
            'advanced' => $advanced,
            'max_retained_releases' => $app->max_retained_releases,
            'status' => $app->status,
            'bound_endpoint' => $boundEndpoint,
            'processes' => $app->processes->values()->map(static fn (ApplicationProcess $pr, int $idx): array => [
                'id' => $pr->id,
                'type' => $pr->type,
                'name' => $pr->name,
                'command' => $pr->command ?? '',
                'replicas' => $pr->replicas,
                'resource_plan_id' => $pr->resource_plan_id,
                'plan_name' => $pr->resourcePlan !== null ? $pr->resourcePlan->name : 'Unlimited',
                'status' => $app->status,
                'cpu_pct' => $idx === 0 ? $totalCpuPct : 0.0,
                'cpu_limit_millicores' => $pr->resourcePlan !== null ? $pr->resourcePlan->cpu_millicores : null,
                'ram_mb' => $idx === 0 ? $totalRamMb : 0,
                'ram_limit_mb' => $pr->resourcePlan !== null ? ($pr->resourcePlan->memory_mb ?? 0) : 0,
            ])->values(),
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
