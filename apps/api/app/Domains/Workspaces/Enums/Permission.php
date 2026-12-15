<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Enums;

enum Permission: string
{
    case All = '*';

    // Workspaces & Access
    case WorkspacesManage = 'workspaces.manage';
    case UsersRead = 'users.read';
    case UsersManage = 'users.manage';
    case RolesRead = 'roles.read';
    case RolesManage = 'roles.manage';
    case AuditLogsRead = 'audit_logs.read';
    case SettingsManage = 'settings.manage';

    // Nodes & Infrastructure
    case NodesRead = 'nodes.read';
    case NodesManage = 'nodes.manage';
    case HostTerminal = 'host.terminal';

    // Projects, Apps & Deployments
    case ProjectsRead = 'projects.read';
    case ProjectsManage = 'projects.manage';
    case DeploymentsTrigger = 'deployments.trigger';
    case EnvSecretsRead = 'env_secrets.read';
    case EnvSecretsManage = 'env_secrets.manage';

    // Docker & Volumes
    case ContainersRead = 'containers.read';
    case ContainersOperate = 'containers.operate';
    case ContainersExec = 'containers.exec';
    case VolumesBrowse = 'volumes.browse';
    case VolumesManage = 'volumes.manage';
    case NetworksManage = 'networks.manage';
    case ImagesManage = 'images.manage';
    case RegistriesManage = 'registries.manage';

    // Domains & Ingress
    case DomainsRead = 'domains.read';
    case DomainsManage = 'domains.manage';
    case TraefikConfigManage = 'traefik.config.manage';

    // Backups & Scheduler
    case BackupsRead = 'backups.read';
    case BackupsManage = 'backups.manage';
    case BackupsRestore = 'backups.restore';
    case SchedulerManage = 'scheduler.manage';

    /**
     * @return list<string>
     */
    public static function allValues(): array
    {
        return array_map(static fn (self $p): string => $p->value, self::cases());
    }

    /**
     * @return list<array{group: string, items: list<string>}>
     */
    public static function grouped(): array
    {
        return [
            [
                'group' => 'Workspaces & Access',
                'items' => [
                    self::WorkspacesManage->value,
                    self::UsersRead->value,
                    self::UsersManage->value,
                    self::RolesRead->value,
                    self::RolesManage->value,
                    self::AuditLogsRead->value,
                    self::SettingsManage->value,
                ],
            ],
            [
                'group' => 'Servers & Nodes',
                'items' => [
                    self::NodesRead->value,
                    self::NodesManage->value,
                    self::HostTerminal->value,
                ],
            ],
            [
                'group' => 'Projects & Deployments',
                'items' => [
                    self::ProjectsRead->value,
                    self::ProjectsManage->value,
                    self::DeploymentsTrigger->value,
                    self::EnvSecretsRead->value,
                    self::EnvSecretsManage->value,
                ],
            ],
            [
                'group' => 'Containers & Storage',
                'items' => [
                    self::ContainersRead->value,
                    self::ContainersOperate->value,
                    self::ContainersExec->value,
                    self::VolumesBrowse->value,
                    self::VolumesManage->value,
                    self::NetworksManage->value,
                    self::ImagesManage->value,
                    self::RegistriesManage->value,
                ],
            ],
            [
                'group' => 'Domains & Traefik',
                'items' => [
                    self::DomainsRead->value,
                    self::DomainsManage->value,
                    self::TraefikConfigManage->value,
                ],
            ],
            [
                'group' => 'Backups & Scheduler',
                'items' => [
                    self::BackupsRead->value,
                    self::BackupsManage->value,
                    self::BackupsRestore->value,
                    self::SchedulerManage->value,
                ],
            ],
        ];
    }
}
