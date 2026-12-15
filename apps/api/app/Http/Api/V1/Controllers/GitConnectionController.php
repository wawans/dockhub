<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Deployments\Jobs\ExecuteDeploymentJob;
use App\Domains\Deployments\Models\Deployment;
use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Deployments\Services\GitHubAppService;
use App\Domains\Deployments\Services\MonorepoPathMatcher;
use App\Domains\Deployments\Services\SshDeployKeyGenerator;
use App\Domains\Nodes\Models\Node;
use App\Domains\Projects\Models\Application;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

final class GitConnectionController extends Controller
{
    public function index(
        Request $request,
        WorkspacePermissionResolver $resolver,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view Git connections.');
        }

        $connections = GitConnection::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (GitConnection $g): array => $this->format($g, $github))
            ->values();

        return response()->json(['data' => $connections]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        GitHubAppService $github,
        SshDeployKeyGenerator $sshKeyGen,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to create Git connections.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'provider' => ['required', 'in:github_app,ssh_key'],
            'account_or_host' => ['nullable', 'string', 'max:255'],
            'is_org' => ['sometimes', 'boolean'],
        ]);

        $provider = (string) $validated['provider'];
        $name = trim((string) $validated['name']);
        $isOrg = (bool) ($validated['is_org'] ?? false);
        $rawHost = trim((string) ($validated['account_or_host'] ?? ''));

        if ($provider === 'ssh_key') {
            if ($rawHost === '') {
                abort(422, 'Git SSH host is required for SSH deploy keys.');
            }

            $keypair = $sshKeyGen->generate($name);
            $connection = GitConnection::query()->create([
                'workspace_id' => $workspace->id,
                'provider' => 'ssh_key',
                'name' => $name,
                'account_or_host' => $rawHost,
                'is_org' => false,
                'credentials_encrypted' => json_encode([
                    'private_key_pem' => $keypair['private_key'],
                ], JSON_THROW_ON_ERROR),
                'public_key_preview' => $keypair['public_key'],
                'status' => 'connected',
            ]);

            $audit->execute(
                action: 'git_connections.created',
                actor: $actor,
                workspaceId: $workspace->id,
                targetType: 'git_connection',
                targetId: $connection->id,
                metadata: ['name' => $connection->name, 'provider' => 'ssh_key'],
            );

            return response()->json($this->format($connection, $github), 201);
        }

        $normalizedOrg = $isOrg ? $github->normalizeGithubHandle($rawHost) : '';
        if ($isOrg && $normalizedOrg === '') {
            abort(422, 'GitHub Organization handle is required when creating an Organization GitHub App.');
        }

        $connection = GitConnection::query()->create([
            'workspace_id' => $workspace->id,
            'provider' => 'github_app',
            'name' => $name,
            'account_or_host' => $isOrg ? $normalizedOrg : ($github->normalizeGithubHandle($rawHost) ?: 'github.com'),
            'is_org' => $isOrg,
            'status' => 'pending_registration',
            'last_error' => null,
        ]);

        $manifest = $this->createManifestState($connection, $actor, $github);

        $audit->execute(
            action: 'git_connections.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'git_connection',
            targetId: $connection->id,
            metadata: [
                'name' => $connection->name,
                'provider' => 'github_app',
                'is_org' => $isOrg,
            ],
        );

        return response()->json([
            ...$this->format($connection, $github),
            'github_manifest' => $manifest,
        ], 201);
    }

    /**
     * Re-issues a GitHub App Manifest registration payload for an existing incomplete GitHub App connection.
     */
    public function initiateGithubManifest(
        Request $request,
        GitConnection $gitConnection,
        WorkspacePermissionResolver $resolver,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to configure Git connections.');
        }

        if ($gitConnection->workspace_id !== $workspace->id) {
            abort(404);
        }

        if ($gitConnection->provider !== 'github_app') {
            abort(422, 'GitHub App manifest registration is only supported for GitHub App connections.');
        }

        $manifest = $this->createManifestState($gitConnection, $actor, $github);

        return response()->json([
            ...$this->format($gitConnection, $github),
            'github_manifest' => $manifest,
        ]);
    }

    /**
     * Public callback invoked by GitHub after user clicks "Create GitHub App" on the Manifest screen.
     */
    public function githubManifestCallback(
        Request $request,
        GitHubAppService $github,
        InstanceSettingsResolver $settings,
        RecordAuditLogAction $audit,
    ): RedirectResponse {
        $panelUrl = $settings->panelUrl();
        $code = trim((string) $request->query('code', ''));
        $state = trim((string) $request->query('state', ''));

        if ($code === '' || $state === '') {
            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', 'GitHub did not return a manifest registration code.'));
        }

        $cacheKey = "dockhub:github:manifest_state:{$state}";
        $statePayload = Cache::pull($cacheKey);
        if (! is_array($statePayload) || ! is_string($statePayload['connection_id'] ?? null)) {
            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', 'GitHub registration session expired. Please try again.'));
        }

        $connection = GitConnection::query()->find((string) $statePayload['connection_id']);
        if ($connection === null) {
            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', 'Target Git connection no longer exists.'));
        }

        try {
            $converted = $github->exchangeManifestCode($code);

            $connection->forceFill([
                'app_id' => $converted['app_id'],
                'app_slug' => $converted['slug'],
                'html_url' => $converted['html_url'],
                'account_or_host' => $converted['owner_login'] !== '' ? $converted['owner_login'] : $connection->account_or_host,
                'credentials_encrypted' => json_encode([
                    'app_id' => $converted['app_id'],
                    'slug' => $converted['slug'],
                    'client_id' => $converted['client_id'],
                    'client_secret' => $converted['client_secret'],
                    'webhook_secret' => $converted['webhook_secret'],
                    'private_key_pem' => $converted['private_key_pem'],
                ], JSON_THROW_ON_ERROR),
                'status' => 'pending_install',
                'last_error' => null,
            ])->save();

            $actor = is_string($statePayload['actor_id'] ?? null)
                ? User::query()->find((string) $statePayload['actor_id'])
                : null;

            $audit->execute(
                action: 'git_connections.github_app_registered',
                actor: $actor,
                workspaceId: $connection->workspace_id,
                targetType: 'git_connection',
                targetId: $connection->id,
                metadata: [
                    'name' => $connection->name,
                    'app_id' => $converted['app_id'],
                    'app_slug' => $converted['slug'],
                ],
            );

            $installState = Str::random(40);
            Cache::put("dockhub:github:install_state:{$installState}", [
                'connection_id' => $connection->id,
                'actor_id' => $statePayload['actor_id'] ?? null,
            ], now()->addMinutes(30));

            $installUrl = $github->buildInstallUrl($connection, $installState);
            if ($installUrl !== null) {
                return redirect()->away($installUrl);
            }

            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'registered', null, $connection->id));
        } catch (Throwable $e) {
            $connection->forceFill([
                'status' => 'error',
                'last_error' => Str::limit($e->getMessage(), 500),
            ])->save();

            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', $e->getMessage(), $connection->id));
        }
    }

    /**
     * Public callback invoked by GitHub after user selects repositories & clicks "Install".
     */
    public function githubInstallCallback(
        Request $request,
        GitHubAppService $github,
        InstanceSettingsResolver $settings,
        RecordAuditLogAction $audit,
    ): RedirectResponse {
        $panelUrl = $settings->panelUrl();
        $installationId = trim((string) $request->query('installation_id', ''));
        $state = trim((string) $request->query('state', ''));

        if ($installationId === '') {
            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', 'GitHub did not return an installation ID.'));
        }

        $connection = null;
        $actor = null;

        if ($state !== '') {
            $statePayload = Cache::pull("dockhub:github:install_state:{$state}");
            if (is_array($statePayload) && is_string($statePayload['connection_id'] ?? null)) {
                $connection = GitConnection::query()->find((string) $statePayload['connection_id']);
                if (is_string($statePayload['actor_id'] ?? null)) {
                    $actor = User::query()->find((string) $statePayload['actor_id']);
                }
            }
        }

        // GitHub sometimes omits `state` when the user installs/updates the App from GitHub Settings.
        // Fall back to identifying which registered GitHub App owns this installation via App JWT.
        if ($connection === null) {
            $candidates = GitConnection::query()
                ->where('provider', 'github_app')
                ->whereNotNull('app_id')
                ->whereNotNull('credentials_encrypted')
                ->orderByDesc('updated_at')
                ->get();

            foreach ($candidates as $candidate) {
                try {
                    $found = $github->syncInstallation($candidate, $installationId);
                    if ($found !== null && $found['installation_id'] === $installationId) {
                        $connection = $candidate;
                        break;
                    }
                } catch (Throwable) {
                    continue;
                }
            }
        }

        if ($connection === null) {
            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', 'Could not match GitHub installation to a registered Dockhub GitHub App.'));
        }

        try {
            $verified = $github->syncInstallation($connection, $installationId);
            if ($verified === null) {
                throw new \RuntimeException('GitHub installation could not be verified.');
            }

            $connection->forceFill([
                'installation_id' => $verified['installation_id'],
                'account_or_host' => $verified['account_login'] !== '' ? $verified['account_login'] : $connection->account_or_host,
                'status' => 'connected',
                'last_error' => null,
            ])->save();

            $github->forgetRepositoryCache($connection);

            $audit->execute(
                action: 'git_connections.github_app_installed',
                actor: $actor,
                workspaceId: $connection->workspace_id,
                targetType: 'git_connection',
                targetId: $connection->id,
                metadata: [
                    'name' => $connection->name,
                    'installation_id' => $verified['installation_id'],
                    'account' => $verified['account_login'],
                ],
            );

            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'connected', null, $connection->id));
        } catch (Throwable $e) {
            $connection->forceFill([
                'status' => 'error',
                'last_error' => Str::limit($e->getMessage(), 500),
            ])->save();

            return redirect()->away($this->settingsRedirectUrl($panelUrl, 'error', $e->getMessage(), $connection->id));
        }
    }

    /**
     * Synchronizes an existing GitHub App installation status and refreshes accessible repositories.
     */
    public function sync(
        Request $request,
        GitConnection $gitConnection,
        WorkspacePermissionResolver $resolver,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to sync Git connections.');
        }

        if ($gitConnection->workspace_id !== $workspace->id) {
            abort(404);
        }

        if ($gitConnection->provider !== 'github_app') {
            return response()->json([
                'connection' => $this->format($gitConnection, $github),
                'repositories_count' => 0,
            ]);
        }

        if ($gitConnection->app_id === null || $gitConnection->credentials_encrypted === null) {
            $gitConnection->forceFill([
                'status' => 'pending_registration',
                'last_error' => 'GitHub App has not been registered on GitHub yet.',
            ])->save();

            return response()->json([
                'connection' => $this->format($gitConnection, $github),
                'repositories_count' => 0,
            ]);
        }

        try {
            $summary = $github->syncInstallation($gitConnection, $gitConnection->installation_id);
            if ($summary === null) {
                $gitConnection->forceFill([
                    'installation_id' => null,
                    'status' => 'pending_install',
                    'last_error' => 'GitHub App is registered but not installed on any account or repository yet.',
                ])->save();

                return response()->json([
                    'connection' => $this->format($gitConnection, $github),
                    'repositories_count' => 0,
                ]);
            }

            $gitConnection->forceFill([
                'installation_id' => $summary['installation_id'],
                'account_or_host' => $summary['account_login'] !== '' ? $summary['account_login'] : $gitConnection->account_or_host,
                'status' => 'connected',
                'last_error' => null,
            ])->save();

            $repos = $github->listInstallationRepositories($gitConnection, true);

            return response()->json([
                'connection' => $this->format($gitConnection, $github),
                'repositories_count' => count($repos),
            ]);
        } catch (Throwable $e) {
            $gitConnection->forceFill([
                'status' => 'error',
                'last_error' => Str::limit($e->getMessage(), 500),
            ])->save();

            return response()->json([
                'connection' => $this->format($gitConnection, $github),
                'repositories_count' => 0,
                'error' => $e->getMessage(),
            ], 422);
        }
    }

    public function update(
        Request $request,
        GitConnection $gitConnection,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to update Git connections.');
        }

        if ($gitConnection->workspace_id !== $workspace->id) {
            abort(404);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'account_or_host' => ['required', 'string', 'max:255'],
        ]);

        $gitConnection->forceFill([
            'name' => trim((string) $validated['name']),
            'account_or_host' => trim((string) $validated['account_or_host']),
        ])->save();

        $audit->execute(
            action: 'git_connections.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'git_connection',
            targetId: $gitConnection->id,
            metadata: ['name' => $gitConnection->name],
        );

        return response()->json($this->format($gitConnection, $github));
    }

    public function destroy(
        Request $request,
        GitConnection $gitConnection,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to delete Git connections.');
        }

        if ($gitConnection->workspace_id !== $workspace->id) {
            abort(404);
        }

        $github->forgetRepositoryCache($gitConnection);

        $id = $gitConnection->id;
        $name = $gitConnection->name;
        $gitConnection->delete();

        $audit->execute(
            action: 'git_connections.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'git_connection',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    /**
     * Lists real GitHub repositories from connected GitHub App installations (zero stub/mock data).
     */
    public function repositories(
        Request $request,
        WorkspacePermissionResolver $resolver,
        GitHubAppService $github,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to list Git repositories.');
        }

        $connectionId = $request->query('connection_id');
        $forceRefresh = filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);

        $connections = GitConnection::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->when(is_string($connectionId) && $connectionId !== '', fn ($q) => $q->where('id', $connectionId))
            ->where('provider', 'github_app')
            ->get();

        $repos = [];
        $meta = [
            'connection_status' => null,
            'install_url' => null,
            'error' => null,
        ];

        foreach ($connections as $conn) {
            if (is_string($connectionId) && $connectionId !== '') {
                $meta['connection_status'] = $conn->status;
                $meta['install_url'] = $github->buildInstallUrl($conn);
            }

            if ($conn->status !== 'connected' || $conn->installation_id === null || $conn->credentials_encrypted === null) {
                if (is_string($connectionId) && $connectionId !== '') {
                    $meta['error'] = $conn->status === 'pending_install'
                        ? 'Finish installing this GitHub App on GitHub to select repositories.'
                        : 'Complete GitHub App registration in Settings -> Git before browsing repositories.';
                }

                continue;
            }

            try {
                foreach ($github->listInstallationRepositories($conn, $forceRefresh) as $repo) {
                    $repos[] = $repo;
                }
            } catch (Throwable $e) {
                if (is_string($connectionId) && $connectionId !== '') {
                    $meta['error'] = $e->getMessage();
                }
            }
        }

        return response()->json([
            'data' => $repos,
            'meta' => $meta,
        ]);
    }

    /**
     * Public GitHub App webhook receiver verified via `X-Hub-Signature-256`.
     */
    public function githubWebhook(
        Request $request,
        GitConnection $gitConnection,
        GitHubAppService $github,
        MonorepoPathMatcher $matcher,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        if ($gitConnection->provider !== 'github_app') {
            abort(404);
        }

        $creds = $gitConnection->decodedCredentials();
        $webhookSecret = trim((string) ($creds['webhook_secret'] ?? ''));
        $signature = $request->header('X-Hub-Signature-256');
        $rawBody = (string) $request->getContent();

        if (! $github->verifyWebhookSignature($rawBody, is_string($signature) ? $signature : null, $webhookSecret)) {
            return response()->json(['message' => 'Invalid GitHub webhook signature.'], 401);
        }

        $event = strtolower(trim((string) $request->header('X-GitHub-Event', '')));
        $payload = $request->json()->all();

        if ($event === 'ping') {
            return response()->json(['ok' => true, 'event' => 'ping']);
        }

        if ($event === 'installation') {
            $action = strtolower(trim((string) ($payload['action'] ?? '')));
            if ($action === 'deleted') {
                $github->forgetRepositoryCache($gitConnection);
                $gitConnection->forceFill([
                    'installation_id' => null,
                    'status' => 'pending_install',
                    'last_error' => 'GitHub App installation was removed on GitHub.',
                ])->save();
            } elseif ($action === 'suspend') {
                $gitConnection->forceFill([
                    'status' => 'error',
                    'last_error' => 'GitHub App installation was suspended on GitHub.',
                ])->save();
            } elseif ($action === 'unsuspend') {
                $gitConnection->forceFill([
                    'status' => 'connected',
                    'last_error' => null,
                ])->save();
            }

            return response()->json(['ok' => true, 'event' => 'installation', 'action' => $action]);
        }

        if ($event !== 'push') {
            return response()->json(['ok' => true, 'ignored' => true, 'event' => $event]);
        }

        $repoData = is_array($payload['repository'] ?? null) ? $payload['repository'] : [];
        $repoFullName = strtolower(trim((string) ($repoData['full_name'] ?? '')));
        $ref = trim((string) ($payload['ref'] ?? ''));
        $branch = str_starts_with($ref, 'refs/heads/') ? substr($ref, strlen('refs/heads/')) : $ref;

        if ($repoFullName === '' || $branch === '') {
            return response()->json(['ok' => true, 'triggered' => 0]);
        }

        $changedFiles = [];
        $commits = is_array($payload['commits'] ?? null) ? $payload['commits'] : [];
        foreach ($commits as $commit) {
            if (! is_array($commit)) {
                continue;
            }
            foreach (['added', 'modified', 'removed'] as $key) {
                $list = $commit[$key] ?? [];
                if (is_array($list)) {
                    foreach ($list as $filePath) {
                        if (is_string($filePath) && $filePath !== '') {
                            $changedFiles[] = $filePath;
                        }
                    }
                }
            }
        }
        $changedFiles = array_values(array_unique($changedFiles));

        $commitSha = substr(trim((string) ($payload['after'] ?? '')) ?: hash('sha1', Str::uuid7()->toString()), 0, 12);
        $headCommit = is_array($payload['head_commit'] ?? null) ? $payload['head_commit'] : [];
        $commitMessage = trim((string) ($headCommit['message'] ?? 'GitHub push event'));

        $apps = Application::query()
            ->with(['environment.project', 'placements.node', 'buildNode'])
            ->where('workspace_id', $gitConnection->workspace_id)
            ->where('source_type', 'git')
            ->where('git_branch', $branch)
            ->where(function ($q) use ($gitConnection): void {
                $q->where('git_connection_id', $gitConnection->id)
                    ->orWhereNull('git_connection_id');
            })
            ->get();

        $triggeredIds = [];
        foreach ($apps as $app) {
            if (! $this->matchesRepoFullName((string) ($app->git_repo ?? ''), $repoFullName)) {
                continue;
            }

            $adv = $app->advanced_config;
            if (array_key_exists('pushToDeploy', $adv) && $adv['pushToDeploy'] === false) {
                continue;
            }

            if ($app->is_monorepo && ! $matcher->shouldTrigger($app->root_directory, $app->watch_paths, $changedFiles)) {
                continue;
            }

            $dep = $this->queuePushDeployment($app, $commitSha, $commitMessage, $audit);
            $triggeredIds[] = $dep->id;
        }

        return response()->json([
            'ok' => true,
            'event' => 'push',
            'triggered' => count($triggeredIds),
            'deployment_ids' => $triggeredIds,
        ], count($triggeredIds) > 0 ? 201 : 200);
    }

    /**
     * @return array{action_url: string, manifest_json: string, state: string}
     */
    private function createManifestState(GitConnection $connection, User $actor, GitHubAppService $github): array
    {
        $state = Str::random(40);
        Cache::put("dockhub:github:manifest_state:{$state}", [
            'connection_id' => $connection->id,
            'workspace_id' => $connection->workspace_id,
            'actor_id' => $actor->id,
        ], now()->addMinutes(20));

        return $github->buildManifestPayload($connection, $state);
    }

    private function settingsRedirectUrl(
        string $panelUrl,
        string $githubStatus,
        ?string $error = null,
        ?string $connectionId = null,
    ): string {
        $query = [
            'tab' => 'git',
            'github_status' => $githubStatus,
        ];
        if ($connectionId !== null && $connectionId !== '') {
            $query['connection'] = $connectionId;
        }
        if ($error !== null && trim($error) !== '') {
            $query['github_error'] = Str::limit(trim($error), 240);
        }

        return rtrim($panelUrl, '/').'/settings?'.http_build_query($query);
    }

    private function matchesRepoFullName(string $appRepo, string $repoFullName): bool
    {
        $clean = strtolower(trim($appRepo));
        $clean = preg_replace('#^https?://(www\.)?github\.com/#', '', $clean) ?? $clean;
        $clean = preg_replace('#^git@github\.com:#', '', $clean) ?? $clean;
        $clean = preg_replace('#\.git$#', '', $clean) ?? $clean;
        $clean = trim($clean, '/');

        return $clean === $repoFullName;
    }

    private function queuePushDeployment(
        Application $application,
        string $commitSha,
        string $commitMessage,
        RecordAuditLogAction $audit,
    ): Deployment {
        $env = $application->environment;
        $projectSlug = ($env !== null && $env->project !== null) ? $env->project->slug : null;

        $buildNode = $application->buildNode
            ?? Node::query()->where('status', 'online')->whereJsonContains('roles', 'builder')->first()
            ?? Node::query()->where('status', 'online')->first();

        $primaryPlacement = $application->placements->firstWhere('is_primary', true) ?? $application->placements->first();
        $targetNode = ($primaryPlacement !== null && $primaryPlacement->node !== null)
            ? $primaryPlacement->node
            : $buildNode;
        $targetNodeName = $targetNode !== null ? $targetNode->name : 'unassigned';
        $buildNodeName = $buildNode !== null ? $buildNode->name : $targetNodeName;

        /** @var Deployment $dep */
        $dep = DB::transaction(function () use (
            $application,
            $env,
            $projectSlug,
            $buildNode,
            $buildNodeName,
            $targetNodeName,
            $commitSha,
            $commitMessage,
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
                'trigger' => 'git_push',
                'commit_sha' => $commitSha,
                'commit_message' => $commitMessage,
                'image_tag' => "dockhub/{$application->slug}:{$commitSha}",
                'status' => 'queued',
                'duration_ms' => 0,
                'is_pinned' => false,
                'is_active' => false,
                'logs' => [
                    '['.now()->toIso8601String()."] [webhook] Queued GitHub push deployment for {$application->name} ({$commitSha})",
                ],
                'started_at' => now(),
            ]);

            $application->forceFill(['status' => 'deploying'])->save();

            return $created;
        });

        ExecuteDeploymentJob::dispatch($dep->id);

        $audit->execute(
            action: 'deployments.triggered',
            actor: null,
            workspaceId: $application->workspace_id,
            targetType: 'deployment',
            targetId: $dep->id,
            metadata: [
                'application_id' => $application->id,
                'app' => $application->name,
                'trigger' => 'git_push',
                'target_node' => $targetNodeName,
            ],
        );

        return $dep;
    }

    /**
     * @return array<string, mixed>
     */
    private function format(GitConnection $g, GitHubAppService $github): array
    {
        return [
            'id' => $g->id,
            'name' => $g->name,
            'provider' => $g->provider,
            'account_or_host' => $g->account_or_host,
            'app_id' => $g->app_id,
            'app_slug' => $g->app_slug,
            'html_url' => $g->html_url,
            'installation_id' => $g->installation_id,
            'is_org' => $g->is_org,
            'install_url' => $g->provider === 'github_app' ? $github->buildInstallUrl($g) : null,
            'status' => $g->status,
            'last_error' => $g->last_error,
            'public_key_preview' => $g->public_key_preview,
            'created_at' => $g->created_at->toDateString(),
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
