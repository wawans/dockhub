<?php

declare(strict_types=1);

use App\Http\Api\V1\Controllers\ApiTokenController;
use App\Http\Api\V1\Controllers\AuditLogController;
use App\Http\Api\V1\Controllers\AuthController;
use App\Http\Api\V1\Controllers\AuthProviderController;
use App\Http\Api\V1\Controllers\BackupController;
use App\Http\Api\V1\Controllers\ContainerRegistryController;
use App\Http\Api\V1\Controllers\DeploymentController;
use App\Http\Api\V1\Controllers\DockerInventoryController;
use App\Http\Api\V1\Controllers\GitConnectionController;
use App\Http\Api\V1\Controllers\HealthController;
use App\Http\Api\V1\Controllers\IngressController;
use App\Http\Api\V1\Controllers\InternalAgentController;
use App\Http\Api\V1\Controllers\NodeController;
use App\Http\Api\V1\Controllers\OperationsController;
use App\Http\Api\V1\Controllers\ProjectController;
use App\Http\Api\V1\Controllers\ResourcePlanController;
use App\Http\Api\V1\Controllers\RoleController;
use App\Http\Api\V1\Controllers\SettingsController;
use App\Http\Api\V1\Controllers\StreamTicketController;
use App\Http\Api\V1\Controllers\TraefikConfigController;
use App\Http\Api\V1\Controllers\UserController;
use App\Http\Api\V1\Controllers\WorkspaceController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function (): void {
    // Public health & authentication routes (NO public /setup route ever).
    Route::get('/health', HealthController::class)->name('api.v1.health');
    Route::get('/auth/providers', [AuthProviderController::class, 'publicIndex'])->name('api.v1.auth.providers');
    Route::get('/auth/oauth/{authProvider}/redirect', [AuthProviderController::class, 'redirect'])->name('api.v1.auth.oauth.redirect');
    Route::get('/auth/oauth/{authProvider}/callback', [AuthProviderController::class, 'callback'])->name('api.v1.auth.oauth.callback');
    Route::post('/auth/oauth/exchange', [AuthProviderController::class, 'exchangeCode'])
        ->middleware('throttle:20,1')
        ->name('api.v1.auth.oauth.exchange');

    Route::post('/auth/login', [AuthController::class, 'login'])
        ->middleware('throttle:10,1')
        ->name('api.v1.auth.login');
    Route::post('/auth/forgot-password', [AuthController::class, 'forgotPassword'])
        ->middleware('throttle:5,1')
        ->name('api.v1.auth.forgot-password');
    Route::post('/auth/reset-password', [AuthController::class, 'resetPassword'])
        ->middleware('throttle:5,1')
        ->name('api.v1.auth.reset-password');

    // Agent enrollment & internal hub callbacks
    Route::post('/internal/agent/enroll', [InternalAgentController::class, 'enroll'])
        ->middleware('throttle:20,1')
        ->name('api.v1.internal.agent.enroll');
    Route::post('/internal/hub/verify-agent', [InternalAgentController::class, 'verifyAgentToken'])
        ->name('api.v1.internal.hub.verify-agent');
    Route::post('/internal/hub/nodes/{node}/metrics', [InternalAgentController::class, 'ingestMetrics'])
        ->name('api.v1.internal.hub.node-metrics');
    Route::post('/internal/hub/nodes/{node}/inventory', [InternalAgentController::class, 'ingestInventory'])
        ->name('api.v1.internal.hub.node-inventory');
    Route::post('/internal/hub/deployments/{deployment}/log', [InternalAgentController::class, 'appendDeploymentLog'])
        ->name('api.v1.internal.hub.deployment-log');
    Route::post('/internal/hub/registries/{registry}/log', [InternalAgentController::class, 'appendRegistryLog'])
        ->name('api.v1.internal.hub.registry-log');
    Route::post('/internal/hub/streams/consume', [StreamTicketController::class, 'consume'])
        ->name('api.v1.internal.hub.streams.consume');
    Route::get('/internal/traefik/config', [TraefikConfigController::class, 'dynamicProvider'])
        ->name('api.v1.internal.traefik.config');
    Route::post('/webhooks/git/{application}', [DeploymentController::class, 'webhook'])
        ->middleware('throttle:60,1')
        ->name('api.v1.webhooks.git');
    Route::post('/webhooks/github/{gitConnection}', [GitConnectionController::class, 'githubWebhook'])
        ->middleware('throttle:120,1')
        ->name('api.v1.webhooks.github');
    Route::get('/git-connections/github/manifest/callback', [GitConnectionController::class, 'githubManifestCallback'])
        ->name('api.v1.git-connections.github.manifest.callback');
    Route::get('/git-connections/github/install/callback', [GitConnectionController::class, 'githubInstallCallback'])
        ->name('api.v1.git-connections.github.install.callback');

    // Authenticated Control Plane API (Sanctum SPA cookie or Personal Access Token)
    Route::middleware('auth:sanctum')->group(function (): void {
        Route::post('/auth/logout', [AuthController::class, 'logout'])->name('api.v1.auth.logout');
        Route::get('/auth/me', [AuthController::class, 'me'])->name('api.v1.auth.me');
        Route::patch('/auth/profile', [AuthController::class, 'updateProfile'])->name('api.v1.auth.profile');
        Route::put('/auth/password', [AuthController::class, 'changePassword'])->name('api.v1.auth.password');
        Route::put('/auth/workspace', [AuthController::class, 'switchWorkspace'])->name('api.v1.auth.workspace');

        // Workspaces Management
        Route::get('/workspaces', [WorkspaceController::class, 'index'])->name('api.v1.workspaces.index');
        Route::post('/workspaces', [WorkspaceController::class, 'store'])->name('api.v1.workspaces.store');
        Route::patch('/workspaces/{workspace}', [WorkspaceController::class, 'update'])->name('api.v1.workspaces.update');
        Route::delete('/workspaces/{workspace}', [WorkspaceController::class, 'destroy'])
            ->middleware('sudo')
            ->name('api.v1.workspaces.destroy');

        // Linked SSO / OIDC Identities
        Route::get('/auth/identities', [AuthProviderController::class, 'listIdentities'])->name('api.v1.auth.identities.index');
        Route::post('/auth/oauth/{authProvider}/link', [AuthProviderController::class, 'startLink'])->name('api.v1.auth.oauth.link');
        Route::delete('/auth/identities/{identity}', [AuthProviderController::class, 'unlinkIdentity'])->name('api.v1.auth.identities.destroy');

        // 15-Minute Sudo Mode
        Route::get('/auth/sudo/status', [AuthController::class, 'sudoStatus'])->name('api.v1.auth.sudo.status');
        Route::post('/auth/sudo/confirm', [AuthController::class, 'confirmSudo'])->name('api.v1.auth.sudo.confirm');
        Route::post('/auth/sudo/lock', [AuthController::class, 'lockSudo'])->name('api.v1.auth.sudo.lock');

        // Two-Factor Authentication (TOTP)
        Route::post('/auth/2fa/setup', [AuthController::class, 'setupTwoFactor'])->name('api.v1.auth.2fa.setup');
        Route::post('/auth/2fa/confirm', [AuthController::class, 'confirmTwoFactor'])->name('api.v1.auth.2fa.confirm');
        Route::delete('/auth/2fa', [AuthController::class, 'disableTwoFactor'])
            ->middleware('sudo')
            ->name('api.v1.auth.2fa.disable');

        // Personal Access Tokens
        Route::get('/auth/tokens', [ApiTokenController::class, 'index'])->name('api.v1.auth.tokens.index');
        Route::post('/auth/tokens', [ApiTokenController::class, 'store'])->name('api.v1.auth.tokens.store');
        Route::delete('/auth/tokens/{tokenId}', [ApiTokenController::class, 'destroy'])->name('api.v1.auth.tokens.destroy');

        // Users & Dynamic RBAC
        Route::get('/users', [UserController::class, 'index'])->name('api.v1.users.index');
        Route::post('/users', [UserController::class, 'store'])->name('api.v1.users.store');
        Route::patch('/users/{user}', [UserController::class, 'update'])->name('api.v1.users.update');
        Route::delete('/users/{user}', [UserController::class, 'destroy'])
            ->middleware('sudo')
            ->name('api.v1.users.destroy');

        Route::get('/permissions', [RoleController::class, 'permissions'])->name('api.v1.permissions.index');
        Route::get('/roles', [RoleController::class, 'index'])->name('api.v1.roles.index');
        Route::post('/roles', [RoleController::class, 'store'])->middleware('sudo')->name('api.v1.roles.store');
        Route::patch('/roles/{role}', [RoleController::class, 'update'])->middleware('sudo')->name('api.v1.roles.update');
        Route::delete('/roles/{role}', [RoleController::class, 'destroy'])->middleware('sudo')->name('api.v1.roles.destroy');

        // Dynamic Auth Providers (SSO / OIDC — Super Admin + Sudo Mode)
        Route::get('/auth-providers', [AuthProviderController::class, 'index'])->name('api.v1.auth-providers.index');
        Route::post('/auth-providers', [AuthProviderController::class, 'store'])->middleware('sudo')->name('api.v1.auth-providers.store');
        Route::patch('/auth-providers/{authProvider}', [AuthProviderController::class, 'update'])->middleware('sudo')->name('api.v1.auth-providers.update');
        Route::delete('/auth-providers/{authProvider}', [AuthProviderController::class, 'destroy'])->middleware('sudo')->name('api.v1.auth-providers.destroy');

        // Control Plane General Settings (Super Admin + Sudo Mode for writes)
        Route::get('/system/version', [SettingsController::class, 'systemVersion'])->name('api.v1.system.version');
        Route::get('/settings/general', [SettingsController::class, 'general'])->name('api.v1.settings.general.show');
        Route::patch('/settings/general', [SettingsController::class, 'updateGeneral'])
            ->middleware('sudo')
            ->name('api.v1.settings.general.update');

        // Nodes & Enrollment Tokens
        Route::get('/nodes', [NodeController::class, 'index'])->name('api.v1.nodes.index');
        Route::get('/nodes/enrollment-tokens', [NodeController::class, 'listEnrollmentTokens'])->name('api.v1.nodes.tokens.index');
        Route::post('/nodes/enrollment-tokens', [NodeController::class, 'createEnrollmentToken'])->name('api.v1.nodes.tokens.store');
        Route::post('/nodes/enrollment-tokens/{token}/revoke', [NodeController::class, 'revokeEnrollmentToken'])->name('api.v1.nodes.tokens.revoke');
        Route::get('/nodes/{node}', [NodeController::class, 'show'])->name('api.v1.nodes.show');
        Route::patch('/nodes/{node}', [NodeController::class, 'update'])->name('api.v1.nodes.update');
        Route::post('/nodes/{node}/upgrade-agent', [NodeController::class, 'upgradeAgent'])->name('api.v1.nodes.upgrade-agent');
        Route::delete('/nodes/{node}', [NodeController::class, 'destroy'])->middleware('sudo')->name('api.v1.nodes.destroy');

        // Append-Only Audit Logs
        Route::get('/audit-logs', [AuditLogController::class, 'index'])->name('api.v1.audit-logs.index');

        // Milestone 3 — Resource Plans & Container Registries
        Route::get('/resource-plans', [ResourcePlanController::class, 'index'])->name('api.v1.resource-plans.index');
        Route::post('/resource-plans', [ResourcePlanController::class, 'store'])->name('api.v1.resource-plans.store');
        Route::patch('/resource-plans/{resourcePlan}', [ResourcePlanController::class, 'update'])->name('api.v1.resource-plans.update');
        Route::delete('/resource-plans/{resourcePlan}', [ResourcePlanController::class, 'destroy'])->name('api.v1.resource-plans.destroy');

        Route::get('/registries', [ContainerRegistryController::class, 'index'])->name('api.v1.registries.index');
        Route::post('/registries', [ContainerRegistryController::class, 'store'])->name('api.v1.registries.store');
        Route::post('/registries/{registry}/redeploy', [ContainerRegistryController::class, 'redeploy'])->name('api.v1.registries.redeploy');
        Route::patch('/registries/{registry}', [ContainerRegistryController::class, 'update'])->name('api.v1.registries.update');
        Route::delete('/registries/{registry}', [ContainerRegistryController::class, 'destroy'])->name('api.v1.registries.destroy');

        // Milestone 3 — Projects, Environments, Applications & Compose Stacks
        Route::get('/projects', [ProjectController::class, 'index'])->name('api.v1.projects.index');
        Route::post('/projects', [ProjectController::class, 'store'])->name('api.v1.projects.store');
        Route::patch('/projects/{slug}', [ProjectController::class, 'update'])->name('api.v1.projects.update');
        Route::delete('/projects/{slug}', [ProjectController::class, 'destroy'])->name('api.v1.projects.destroy');
        Route::post('/projects/{slug}/environments', [ProjectController::class, 'addEnvironment'])->name('api.v1.projects.environments.store');
        Route::patch('/projects/{slug}/environments/{environment}', [ProjectController::class, 'renameEnvironment'])->name('api.v1.projects.environments.update');
        Route::delete('/projects/{slug}/environments/{environment}', [ProjectController::class, 'deleteEnvironment'])->name('api.v1.projects.environments.destroy');

        Route::get('/applications', [ProjectController::class, 'listApplications'])->name('api.v1.applications.index');
        Route::get('/projects/{slug}/applications', [ProjectController::class, 'listApplications'])->name('api.v1.projects.applications.index');
        Route::post('/projects/{slug}/applications', [ProjectController::class, 'createApplication'])->name('api.v1.projects.applications.store');
        Route::patch('/applications/{application}', [ProjectController::class, 'updateApplication'])->name('api.v1.applications.update');
        Route::delete('/applications/{application}', [ProjectController::class, 'deleteApplication'])->name('api.v1.applications.destroy');
        Route::get('/applications/{application}/discover-env', [ProjectController::class, 'discoverApplicationEnv'])->name('api.v1.applications.discover-env');
        Route::post('/applications/{application}/deploy-hook/regenerate', [ProjectController::class, 'regenerateDeployHook'])->name('api.v1.applications.deploy-hook.regenerate');

        Route::get('/stacks', [ProjectController::class, 'listStacks'])->name('api.v1.stacks.index');
        Route::get('/projects/{slug}/stacks', [ProjectController::class, 'listStacks'])->name('api.v1.projects.stacks.index');
        Route::post('/projects/{slug}/stacks', [ProjectController::class, 'createStack'])->name('api.v1.projects.stacks.store');
        Route::patch('/stacks/{stack}', [ProjectController::class, 'updateStackYaml'])->name('api.v1.stacks.update');

        // Milestone 3 — Docker Inventory (Containers, Volumes, Volume Browser, Networks, Images)
        Route::get('/containers', [DockerInventoryController::class, 'listContainers'])->name('api.v1.containers.index');
        Route::post('/containers/{container}/adopt', [DockerInventoryController::class, 'adoptContainer'])->name('api.v1.containers.adopt');
        Route::patch('/containers/{container}/resources', [DockerInventoryController::class, 'resizeContainer'])->name('api.v1.containers.resize');
        Route::patch('/containers/{container}', [DockerInventoryController::class, 'updateContainer'])->name('api.v1.containers.update');
        Route::post('/containers/{container}/{action}', [DockerInventoryController::class, 'containerAction'])
            ->whereIn('action', ['start', 'pause', 'unpause', 'stop', 'restart', 'remove'])
            ->name('api.v1.containers.action');

        Route::get('/volumes', [DockerInventoryController::class, 'listVolumes'])->name('api.v1.volumes.index');
        Route::post('/volumes', [DockerInventoryController::class, 'createVolume'])->name('api.v1.volumes.store');
        Route::post('/volumes/prune', [DockerInventoryController::class, 'pruneVolumes'])->name('api.v1.volumes.prune');
        Route::delete('/volumes/{volume}', [DockerInventoryController::class, 'deleteVolume'])->name('api.v1.volumes.destroy');
        Route::get('/volumes/{volume}/files', [DockerInventoryController::class, 'listVolumeFiles'])->name('api.v1.volumes.files.index');
        Route::post('/volumes/{volume}/files', [DockerInventoryController::class, 'mutateVolumeFile'])->name('api.v1.volumes.files.mutate');

        Route::get('/networks', [DockerInventoryController::class, 'listNetworks'])->name('api.v1.networks.index');
        Route::post('/networks', [DockerInventoryController::class, 'createNetwork'])->name('api.v1.networks.store');
        Route::delete('/networks/{network}', [DockerInventoryController::class, 'deleteNetwork'])->name('api.v1.networks.destroy');
        Route::post('/networks/{network}/attach', [DockerInventoryController::class, 'attachNetworkContainer'])->name('api.v1.networks.attach');
        Route::post('/networks/{network}/detach', [DockerInventoryController::class, 'detachNetworkContainer'])->name('api.v1.networks.detach');

        Route::get('/images', [DockerInventoryController::class, 'listImages'])->name('api.v1.images.index');
        Route::post('/images/pull', [DockerInventoryController::class, 'pullImage'])->name('api.v1.images.pull');
        Route::post('/images/prune', [DockerInventoryController::class, 'pruneImages'])->name('api.v1.images.prune');
        Route::delete('/images/{image}', [DockerInventoryController::class, 'deleteImage'])->name('api.v1.images.destroy');

        // Milestone 3 — Single-Use 30s WebSocket Stream Tickets
        Route::post('/streams/tickets', [StreamTicketController::class, 'issue'])->name('api.v1.streams.tickets.store');

        // Milestone 4 — Ingress (Domains, Wildcard Cluster Domains, Traefik Middlewares, Full Admin Config & Resource Links)
        Route::get('/domains', [IngressController::class, 'listDomains'])->name('api.v1.domains.index');
        Route::post('/domains', [IngressController::class, 'createDomain'])->name('api.v1.domains.store');
        Route::patch('/domains/{domain}', [IngressController::class, 'updateDomain'])->name('api.v1.domains.update');
        Route::delete('/domains/{domain}', [IngressController::class, 'deleteDomain'])->name('api.v1.domains.destroy');

        Route::get('/cluster-domains', [IngressController::class, 'listClusterDomains'])->name('api.v1.cluster-domains.index');
        Route::post('/cluster-domains', [IngressController::class, 'createClusterDomain'])->name('api.v1.cluster-domains.store');
        Route::patch('/cluster-domains/{clusterDomain}', [IngressController::class, 'updateClusterDomain'])->name('api.v1.cluster-domains.update');
        Route::delete('/cluster-domains/{clusterDomain}', [IngressController::class, 'deleteClusterDomain'])->name('api.v1.cluster-domains.destroy');
        Route::post('/cluster-domains/{clusterDomain}/verify', [IngressController::class, 'verifyClusterDomain'])->name('api.v1.cluster-domains.verify');

        Route::get('/traefik/middlewares', [IngressController::class, 'listMiddlewares'])->name('api.v1.traefik.middlewares.index');
        Route::post('/traefik/middlewares', [IngressController::class, 'createMiddleware'])->name('api.v1.traefik.middlewares.store');
        Route::patch('/traefik/middlewares/{middleware}', [IngressController::class, 'updateMiddleware'])->name('api.v1.traefik.middlewares.update');
        Route::delete('/traefik/middlewares/{middleware}', [IngressController::class, 'deleteMiddleware'])->name('api.v1.traefik.middlewares.destroy');

        Route::get('/traefik/config', [TraefikConfigController::class, 'show'])->name('api.v1.traefik.config.show');
        Route::put('/traefik/config/static', [TraefikConfigController::class, 'updateStatic'])->middleware('sudo')->name('api.v1.traefik.config.static');
        Route::post('/traefik/config/static/reset', [TraefikConfigController::class, 'resetStatic'])->middleware('sudo')->name('api.v1.traefik.config.reset');
        Route::put('/traefik/config/custom', [TraefikConfigController::class, 'updateCustom'])->middleware('sudo')->name('api.v1.traefik.config.custom');
        Route::put('/traefik/config/env', [TraefikConfigController::class, 'updateEnv'])->middleware('sudo')->name('api.v1.traefik.config.env');
        Route::post('/traefik/restart', [TraefikConfigController::class, 'restart'])->middleware('sudo')->name('api.v1.traefik.restart');

        Route::post('/resource-links', [IngressController::class, 'createResourceLink'])->name('api.v1.resource-links.store');

        // Milestone 5 — Git Connections, Monorepo Webhooks, Deployments, Pin & Rollback
        Route::get('/git-connections', [GitConnectionController::class, 'index'])->name('api.v1.git-connections.index');
        Route::post('/git-connections', [GitConnectionController::class, 'store'])->name('api.v1.git-connections.store');
        Route::post('/git-connections/{gitConnection}/github/manifest', [GitConnectionController::class, 'initiateGithubManifest'])
            ->name('api.v1.git-connections.github.manifest');
        Route::post('/git-connections/{gitConnection}/sync', [GitConnectionController::class, 'sync'])
            ->name('api.v1.git-connections.sync');
        Route::patch('/git-connections/{gitConnection}', [GitConnectionController::class, 'update'])->name('api.v1.git-connections.update');
        Route::delete('/git-connections/{gitConnection}', [GitConnectionController::class, 'destroy'])->name('api.v1.git-connections.destroy');
        Route::get('/git-repositories', [GitConnectionController::class, 'repositories'])->name('api.v1.git-repositories.index');

        Route::get('/deployments', [DeploymentController::class, 'index'])->name('api.v1.deployments.index');
        Route::post('/applications/{application}/deploy', [DeploymentController::class, 'trigger'])->name('api.v1.applications.deploy');
        Route::post('/deployments/{deployment}/pin', [DeploymentController::class, 'togglePin'])->name('api.v1.deployments.pin');
        Route::post('/deployments/{deployment}/rollback', [DeploymentController::class, 'rollback'])->name('api.v1.deployments.rollback');

        // Milestone 6 — Fault-Tolerant Backups, S3 Destinations, Scheduler, SMTP/Alerts & Security Settings
        Route::get('/backups/destinations', [BackupController::class, 'listDestinations'])->name('api.v1.backups.destinations.index');
        Route::post('/backups/destinations', [BackupController::class, 'createDestination'])->name('api.v1.backups.destinations.store');
        Route::post('/backups/destinations/test', [BackupController::class, 'testDestinationDraft'])->name('api.v1.backups.destinations.test-draft');
        Route::patch('/backups/destinations/{destination}', [BackupController::class, 'updateDestination'])->name('api.v1.backups.destinations.update');
        Route::delete('/backups/destinations/{destination}', [BackupController::class, 'deleteDestination'])->name('api.v1.backups.destinations.destroy');
        Route::post('/backups/destinations/{destination}/test', [BackupController::class, 'testDestination'])->name('api.v1.backups.destinations.test');

        Route::get('/backups/policies', [BackupController::class, 'listPolicies'])->name('api.v1.backups.policies.index');
        Route::post('/backups/policies', [BackupController::class, 'createPolicy'])->name('api.v1.backups.policies.store');
        Route::patch('/backups/policies/{policy}', [BackupController::class, 'updatePolicy'])->name('api.v1.backups.policies.update');
        Route::delete('/backups/policies/{policy}', [BackupController::class, 'deletePolicy'])->name('api.v1.backups.policies.destroy');
        Route::post('/backups/policies/{policy}/run', [BackupController::class, 'triggerPolicy'])->name('api.v1.backups.policies.run');
        Route::get('/backups/policies/{policy}/snapshots', [BackupController::class, 'listSnapshots'])->name('api.v1.backups.policies.snapshots');
        Route::get('/backups/snapshots/{snapshot}/download', [BackupController::class, 'downloadSnapshot'])->name('api.v1.backups.snapshots.download');
        Route::post('/backups/snapshots/{snapshot}/restore', [BackupController::class, 'restoreSnapshot'])
            ->middleware('sudo')
            ->name('api.v1.backups.snapshots.restore');
        Route::delete('/backups/snapshots/{snapshot}', [BackupController::class, 'deleteSnapshot'])->name('api.v1.backups.snapshots.destroy');
        Route::get('/containers/{containerRef}/databases', [BackupController::class, 'listContainerDatabases'])->name('api.v1.containers.databases');

        Route::get('/scheduler/tasks', [OperationsController::class, 'listScheduledTasks'])->name('api.v1.scheduler.tasks.index');
        Route::post('/scheduler/tasks', [OperationsController::class, 'createScheduledTask'])->name('api.v1.scheduler.tasks.store');
        Route::patch('/scheduler/tasks/{task}', [OperationsController::class, 'updateScheduledTask'])->name('api.v1.scheduler.tasks.update');
        Route::delete('/scheduler/tasks/{task}', [OperationsController::class, 'deleteScheduledTask'])->name('api.v1.scheduler.tasks.destroy');

        Route::get('/notification-channels', [OperationsController::class, 'listNotificationChannels'])->name('api.v1.notification-channels.index');
        Route::post('/notification-channels', [OperationsController::class, 'createNotificationChannel'])->name('api.v1.notification-channels.store');
        Route::post('/notification-channels/test-smtp', [OperationsController::class, 'testSmtpDraft'])->name('api.v1.notification-channels.test-smtp');
        Route::patch('/notification-channels/{channel}', [OperationsController::class, 'updateNotificationChannel'])->name('api.v1.notification-channels.update');
        Route::delete('/notification-channels/{channel}', [OperationsController::class, 'deleteNotificationChannel'])->name('api.v1.notification-channels.destroy');
        Route::post('/notification-channels/{channel}/test', [OperationsController::class, 'testNotificationChannel'])->name('api.v1.notification-channels.test');

        Route::get('/settings/security', [OperationsController::class, 'getSecuritySettings'])->name('api.v1.settings.security.show');
        Route::patch('/settings/security', [OperationsController::class, 'updateSecuritySettings'])->middleware('sudo')->name('api.v1.settings.security.update');

        Route::get('/metrics', [OperationsController::class, 'listMetrics'])->name('api.v1.metrics.index');
        Route::get('/alerts/rules', [OperationsController::class, 'listAlertRules'])->name('api.v1.alerts.rules.index');
        Route::get('/templates', [OperationsController::class, 'listTemplates'])->name('api.v1.templates.index');
    });
});
