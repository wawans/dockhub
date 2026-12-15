<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Models\WorkspaceRole;
use Illuminate\Database\Seeder;

class SystemRolesSeeder extends Seeder
{
    public function run(): void
    {
        $presets = [
            [
                'slug' => 'owner',
                'name' => 'Owner',
                'description' => 'Full unrestricted control over the workspace, billing/plans, roles, and infrastructure.',
                'permissions' => [Permission::All->value],
            ],
            [
                'slug' => 'admin',
                'name' => 'Admin',
                'description' => 'Manage servers, projects, domains, backups, and team members.',
                'permissions' => [
                    Permission::UsersRead->value,
                    Permission::UsersManage->value,
                    Permission::RolesRead->value,
                    Permission::AuditLogsRead->value,
                    Permission::SettingsManage->value,
                    Permission::NodesRead->value,
                    Permission::NodesManage->value,
                    Permission::HostTerminal->value,
                    Permission::ProjectsRead->value,
                    Permission::ProjectsManage->value,
                    Permission::DeploymentsTrigger->value,
                    Permission::EnvSecretsRead->value,
                    Permission::EnvSecretsManage->value,
                    Permission::ContainersRead->value,
                    Permission::ContainersOperate->value,
                    Permission::ContainersExec->value,
                    Permission::VolumesBrowse->value,
                    Permission::VolumesManage->value,
                    Permission::NetworksManage->value,
                    Permission::ImagesManage->value,
                    Permission::RegistriesManage->value,
                    Permission::DomainsRead->value,
                    Permission::DomainsManage->value,
                    Permission::TraefikConfigManage->value,
                    Permission::BackupsRead->value,
                    Permission::BackupsManage->value,
                    Permission::BackupsRestore->value,
                    Permission::SchedulerManage->value,
                ],
            ],
            [
                'slug' => 'developer',
                'name' => 'Developer',
                'description' => 'Deploy applications, manage domains and environment variables, inspect logs and containers.',
                'permissions' => [
                    Permission::NodesRead->value,
                    Permission::ProjectsRead->value,
                    Permission::ProjectsManage->value,
                    Permission::DeploymentsTrigger->value,
                    Permission::EnvSecretsRead->value,
                    Permission::EnvSecretsManage->value,
                    Permission::ContainersRead->value,
                    Permission::ContainersOperate->value,
                    Permission::ContainersExec->value,
                    Permission::VolumesBrowse->value,
                    Permission::DomainsRead->value,
                    Permission::DomainsManage->value,
                    Permission::BackupsRead->value,
                    Permission::SchedulerManage->value,
                ],
            ],
            [
                'slug' => 'viewer',
                'name' => 'Viewer',
                'description' => 'Read-only visibility across nodes, projects, domains, and backups.',
                'permissions' => [
                    Permission::NodesRead->value,
                    Permission::ProjectsRead->value,
                    Permission::ContainersRead->value,
                    Permission::DomainsRead->value,
                    Permission::BackupsRead->value,
                ],
            ],
        ];

        foreach ($presets as $preset) {
            WorkspaceRole::query()->updateOrCreate(
                [
                    'workspace_id' => null,
                    'slug' => $preset['slug'],
                ],
                [
                    'name' => $preset['name'],
                    'description' => $preset['description'],
                    'is_system' => true,
                    'permissions' => $preset['permissions'],
                ],
            );
        }
    }
}
