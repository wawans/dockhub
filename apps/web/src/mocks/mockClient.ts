import type { DockhubApiClient } from '@/api/httpClient';
import { parseCustomMiddlewaresFromYaml } from '@/api/traefikYaml';
import type {
  AlertRuleItem,
  ApiTokenItem,
  ApplicationItem,
  AuditLogItem,
  AuthProviderItem,
  BackupPolicyItem,
  BackupSnapshotItem,
  ClusterDomainItem,
  ContainerItem,
  CurrentUser,
  DeploymentItem,
  DomainItem,
  GitConnectionItem,
  GitRepositoryItem,
  ImageItem,
  MetricPoint,
  NetworkItem,
  NodeItem,
  NotificationChannelItem,
  PermissionGroup,
  ProjectItem,
  RegistryItem,
  ResourcePlanItem,
  RoleItem,
  S3DestinationItem,
  ScheduledTaskItem,
  SecuritySettings,
  StackItem,
  TemplateCatalogItem,
  TraefikConfigBundle,
  TraefikMiddlewareItem,
  TraefikMiddlewareType,
  UserAccountItem,
  VolumeFileEntry,
  VolumeItem,
} from '@/api/types';

let currentUser: CurrentUser = {
  id: 'usr-0196a',
  name: 'Alex Rivera',
  email: 'admin@example.com',
  initials: 'AR',
  avatarUrl: null,
  twoFactorEnabled: true,
  activeWorkspaceId: 'ws-default',
  workspaces: [
    { id: 'ws-default', name: 'Default Workspace', slug: 'default', role: 'Owner' },
    { id: 'ws-client-a', name: 'Client Staging Pool', slug: 'client-staging', role: 'Admin' },
  ],
};

let users: UserAccountItem[] = [
  {
    id: 'usr-0196a',
    name: 'Alex Rivera',
    email: 'admin@example.com',
    role: 'Owner',
    isSuperAdmin: true,
    twoFactorEnabled: true,
    status: 'active',
    lastLoginAt: 'Online now',
  },
  {
    id: 'usr-0196b',
    name: 'Raka Pratama',
    email: 'raka@dockhub.id',
    role: 'Developer',
    isSuperAdmin: false,
    twoFactorEnabled: true,
    status: 'active',
    lastLoginAt: '2 hours ago',
  },
  {
    id: 'usr-0196c',
    name: 'Nadia Putri',
    email: 'nadia@client.com',
    role: 'Viewer',
    isSuperAdmin: false,
    twoFactorEnabled: false,
    status: 'pending',
    lastLoginAt: 'Invited yesterday',
  },
];

let apiTokens: ApiTokenItem[] = [
  {
    id: 'pat-1',
    name: 'Laptop CLI (dockhub)',
    prefix: 'dh_pat_9f81…',
    lastUsedAt: '14 mins ago',
    createdAt: '2026-11-18',
  },
  {
    id: 'pat-2',
    name: 'GitHub Actions CD',
    prefix: 'dh_pat_3c04…',
    lastUsedAt: '3 hours ago',
    createdAt: '2026-12-01',
  },
];

let nodes: NodeItem[] = [
  {
    id: 'node-sg-01',
    name: 'sg-prod-01',
    roles: ['runtime'],
    maxConcurrentBuilds: 1,
    meshProvider: 'tailscale',
    privateIp: '100.64.0.2',
    publicIp: '159.223.41.18',
    enableDirectEdge: true,
    architecture: 'amd64',
    supportsDiskQuota: true,
    diskCleanupThresholdPct: 85,
    status: 'online',
    cpuPct: 34.2,
    ramUsedGb: 4.8,
    ramTotalGb: 8.0,
    diskUsedPct: 58,
    dockerVersion: '28.0.4',
    agentVersion: 'v1.0.4',
    uptime: '42d 11h',
    containersCount: 7,
    labels: ['region:sg', 'tier:prod'],
  },
  {
    id: 'node-jkt-db',
    name: 'jkt-db-01',
    roles: ['runtime'],
    maxConcurrentBuilds: 1,
    meshProvider: 'custom',
    privateIp: '10.99.0.5',
    publicIp: null,
    enableDirectEdge: false,
    architecture: 'amd64',
    supportsDiskQuota: false,
    diskCleanupThresholdPct: 85,
    status: 'online',
    cpuPct: 18.6,
    ramUsedGb: 3.9,
    ramTotalGb: 8.0,
    diskUsedPct: 67,
    dockerVersion: '28.0.4',
    agentVersion: 'v1.0.4',
    uptime: '29d 04h',
    containersCount: 4,
    labels: ['region:id', 'role:database', 'wg0'],
  },
  {
    id: 'node-home-build',
    name: 'home-builder',
    roles: ['builder'],
    maxConcurrentBuilds: 2,
    meshProvider: 'tailscale',
    privateIp: '100.64.0.9',
    publicIp: null,
    enableDirectEdge: false,
    architecture: 'arm64',
    supportsDiskQuota: false,
    diskCleanupThresholdPct: 80,
    status: 'building',
    cpuPct: 61.5,
    ramUsedGb: 4.2,
    ramTotalGb: 16.0,
    diskUsedPct: 49,
    dockerVersion: '28.0.4',
    agentVersion: 'v1.0.3',
    uptime: '14d 22h',
    containersCount: 2,
    labels: ['homelab', 'zot-registry'],
  },
];

let projects: ProjectItem[] = [
  {
    slug: 'shop-platform',
    name: 'Shop Platform',
    description: 'Laravel 13 API + React storefront + Cross-Node PostgreSQL & Valkey',
    environments: [
      { id: 'env-shop-prod', name: 'production' },
      { id: 'env-shop-stg', name: 'staging' },
    ],
    appsCount: 4,
    stacksCount: 1,
    status: 'healthy',
  },
  {
    slug: 'internal-ops',
    name: 'Internal Ops',
    description: 'n8n workflow automation & Uptime monitoring Compose stacks',
    environments: [{ id: 'env-ops-prod', name: 'production' }],
    appsCount: 1,
    stacksCount: 1,
    status: 'healthy',
  },
];

const gitRepositories: GitRepositoryItem[] = [
  {
    id: 'repo-shop-mono',
    connectionId: 'git-1',
    fullName: 'wawans/shop-monorepo',
    name: 'shop-monorepo',
    language: 'PHP / TypeScript',
    frameworkHint: 'laravel_preset',
    updatedAt: '12 mins ago',
    defaultBranch: 'main',
    isMonorepo: true,
    detectedDirs: [
      {
        path: '/backend',
        label: '/backend (Laravel PHP)',
        buildType: 'laravel_preset',
        suggestedName: 'shop-api',
      },
      {
        path: '/frontend',
        label: '/frontend (React / Vite)',
        buildType: 'railpack',
        suggestedName: 'shop-web',
      },
    ],
  },
  {
    id: 'repo-dockhub',
    connectionId: 'git-1',
    fullName: 'wawans/dockhub',
    name: 'dockhub',
    language: 'PHP / TypeScript / Go',
    frameworkHint: 'laravel_preset',
    updatedAt: '2 hours ago',
    defaultBranch: 'main',
    isMonorepo: true,
    detectedDirs: [
      {
        path: '/apps/api',
        label: '/apps/api (Laravel 13 API)',
        buildType: 'laravel_preset',
        suggestedName: 'dockhub-api',
      },
      {
        path: '/apps/web',
        label: '/apps/web (React 19 SPA)',
        buildType: 'railpack',
        suggestedName: 'dockhub-web',
      },
      {
        path: '/services/agent',
        label: '/services/agent (Go / Dockerfile)',
        buildType: 'dockerfile',
        suggestedName: 'dockhub-hub',
      },
    ],
  },
  {
    id: 'repo-kasir-pos',
    connectionId: 'git-1',
    fullName: 'wawans/kasir-pos',
    name: 'kasir-pos',
    language: 'Laravel PHP',
    frameworkHint: 'laravel_preset',
    updatedAt: '5 days ago',
    defaultBranch: 'main',
    isMonorepo: false,
    detectedDirs: [],
  },
  {
    id: 'repo-demo-monitor',
    connectionId: 'git-1',
    fullName: 'acme-org/demo-monitor',
    name: 'demo-monitor',
    language: 'Node.js / TypeScript',
    frameworkHint: 'railpack',
    updatedAt: '15 days ago',
    defaultBranch: 'main',
    isMonorepo: false,
    detectedDirs: [],
  },
  {
    id: 'repo-telemetry-bot',
    connectionId: 'git-1',
    fullName: 'acme-org/telemetry-bot',
    name: 'telemetry-bot',
    language: 'Python',
    frameworkHint: 'railpack',
    updatedAt: '21 days ago',
    defaultBranch: 'main',
    isMonorepo: false,
    detectedDirs: [],
  },
  {
    id: 'repo-net-monitor',
    connectionId: 'git-1',
    fullName: 'acme-org/net-monitor',
    name: 'net-monitor',
    language: 'Go',
    frameworkHint: 'dockerfile',
    updatedAt: '28 days ago',
    defaultBranch: 'main',
    isMonorepo: false,
    detectedDirs: [],
  },
  {
    id: 'repo-ops-compose',
    connectionId: 'git-1',
    fullName: 'acme-org/ops-compose',
    name: 'ops-compose',
    language: 'Docker Compose',
    frameworkHint: 'compose',
    updatedAt: '1 month ago',
    defaultBranch: 'main',
    isMonorepo: false,
    detectedDirs: [],
  },
];

let applications: ApplicationItem[] = [
  {
    id: 'app-shop-api',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    environment: 'production',
    name: 'shop-api',
    hostname: 'shop-api.dockhub.id',
    nodeName: 'sg-prod-01',
    buildNodeName: 'home-builder',
    sourceType: 'git',
    gitConnectionId: 'git-1',
    repo: 'wawans/shop-monorepo',
    branch: 'main',
    isMonorepo: true,
    rootDirectory: '/backend',
    useRepoRootContext: false,
    watchPaths: ['backend/**'],
    buildType: 'laravel_preset',
    phpRuntime: 'frankenphp',
    releaseCommand: 'php artisan migrate --force && php artisan optimize',
    maxRetainedReleases: 3,
    status: 'healthy',
    boundEndpoint: '100.64.0.2:31042',
    containerNames: ['shop-api-web-9f4c2a1'],
    customEnvText: [
      'APP_NAME="Shop Platform API"',
      'APP_ENV=production',
      'APP_DEBUG=false',
      'APP_KEY=base64:mock_dockhub_key_9f81a2b3c4d5e6f7',
      'DB_PASSWORD=super_secret_pg_pass_2026',
      'QUEUE_CONNECTION=redis',
    ].join('\n'),
    availableAtBuildTime: false,
    injectedEnvText: [
      'APP_URL=https://shop-api.dockhub.id',
      'DOCKHUB_PROJECT=shop-platform',
      'DOCKHUB_ENV=production',
      'DOCKHUB_APP=shop-api',
      'PORT=8080',
      'DB_HOST=10.99.0.5',
      'DB_PORT=15432',
      'REDIS_HOST=10.99.0.5',
      'REDIS_PORT=16379',
    ].join('\n'),
    advanced: {
      pushToDeploy: true,
      namespaceContainerNames: false,
      deployHookUrl: 'https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_9f4c2a1e8b7d',
      healthCheckPath: '/up',
      healthCheckIntervalSec: 10,
      healthCheckTimeoutSec: 3,
      healthCheckRetries: 3,
      customBuildCommand: '',
      customDeployCommand: 'php artisan migrate --force && php artisan optimize',
      customStartCommand: '',
      customPostDeployCommand: 'php artisan queue:restart',
      postDeployWebhooks: [
        {
          id: 'wh-1',
          name: 'Ops Slack Release Feed',
          url: 'https://hooks.slack.com/services/T04/B09/release-hook',
          events: ['deploy_succeeded', 'deploy_failed'],
          isEnabled: true,
        },
      ],
    },
    processes: [
      {
        id: 'proc-web',
        type: 'web',
        name: 'web',
        command: 'frankenphp run --config /etc/caddy/Caddyfile',
        replicas: 1,
        planName: 'Medium (1.0 vCPU / 1 GB)',
        status: 'healthy',
        cpuPct: 12.4,
        ramMb: 310,
        ramLimitMb: 1024,
      },
      {
        id: 'proc-worker',
        type: 'worker',
        name: 'queue-worker',
        command: 'php artisan horizon',
        replicas: 2,
        planName: 'Small (0.5 vCPU / 512 MB)',
        status: 'running',
        cpuPct: 8.1,
        ramMb: 192,
        ramLimitMb: 512,
      },
      {
        id: 'proc-sched',
        type: 'scheduler',
        name: 'scheduler',
        command: 'php artisan schedule:work',
        replicas: 1,
        planName: 'Nano (0.25 vCPU / 256 MB)',
        status: 'running',
        cpuPct: 1.2,
        ramMb: 64,
        ramLimitMb: 256,
      },
    ],
  },
  {
    id: 'app-shop-web',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    environment: 'production',
    name: 'shop-web',
    hostname: 'shop.dockhub.id',
    nodeName: 'sg-prod-01',
    buildNodeName: 'home-builder',
    sourceType: 'git',
    gitConnectionId: 'git-1',
    repo: 'wawans/shop-monorepo',
    branch: 'main',
    isMonorepo: true,
    rootDirectory: '/frontend',
    useRepoRootContext: true,
    watchPaths: ['frontend/**', 'packages/ui/**'],
    buildType: 'railpack',
    maxRetainedReleases: 3,
    status: 'healthy',
    boundEndpoint: '100.64.0.2:31048',
    containerNames: [],
    customEnvText: [
      'VITE_API_URL=https://shop-api.dockhub.id',
      'VITE_PUBLIC_APP_NAME=Shop Storefront',
    ].join('\n'),
    availableAtBuildTime: true,
    injectedEnvText: [
      'APP_URL=https://shop.dockhub.id',
      'DOCKHUB_PROJECT=shop-platform',
      'DOCKHUB_ENV=production',
      'DOCKHUB_APP=shop-web',
      'PORT=80',
    ].join('\n'),
    advanced: {
      pushToDeploy: true,
      namespaceContainerNames: false,
      deployHookUrl: 'https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_8c1e7b0a4d2f',
      healthCheckPath: '/',
      healthCheckIntervalSec: 15,
      healthCheckTimeoutSec: 3,
      healthCheckRetries: 3,
      customBuildCommand: 'npm run build',
      customDeployCommand: '',
      customStartCommand: '',
      customPostDeployCommand: '',
      postDeployWebhooks: [],
    },
    processes: [
      {
        id: 'proc-spa',
        type: 'web',
        name: 'web',
        command: 'nginx -g "daemon off;"',
        replicas: 1,
        planName: 'Nano (0.25 vCPU / 256 MB)',
        status: 'healthy',
        cpuPct: 2.3,
        ramMb: 48,
        ramLimitMb: 256,
      },
    ],
  },
  {
    id: 'app-core-data',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    environment: 'production',
    name: 'core-data-stack',
    hostname: '',
    nodeName: 'jkt-db-01',
    buildNodeName: 'jkt-db-01',
    sourceType: 'compose',
    repo: 'Inline docker-compose.yml',
    branch: 'main',
    isMonorepo: false,
    rootDirectory: '/',
    useRepoRootContext: false,
    watchPaths: [],
    buildType: 'compose',
    composeYaml:
      'services:\n  postgres-main:\n    image: postgres:17-alpine\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: shop_prod\n      POSTGRES_USER: shop\n      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}\n    volumes:\n      - pg_shop_data:/var/lib/postgresql/data\n  valkey-cache:\n    image: valkey/valkey:8-alpine\n    restart: unless-stopped\n    command: valkey-server --appendonly yes\nvolumes:\n  pg_shop_data:\n',
    services: [
      {
        name: 'postgres-main',
        image: 'postgres:17-alpine',
        port: '10.99.0.5:15432 → 5432',
        status: 'healthy',
      },
      {
        name: 'valkey-cache',
        image: 'valkey/valkey:8-alpine',
        port: '10.99.0.5:16379 → 6379',
        status: 'healthy',
      },
    ],
    maxRetainedReleases: 3,
    status: 'healthy',
    boundEndpoint: '10.99.0.5:15432',
    containerNames: ['postgres-main'],
    customEnvText: 'POSTGRES_PASSWORD=super_secret_pg_pass_2026',
    availableAtBuildTime: false,
    injectedEnvText: [
      'DOCKHUB_PROJECT=shop-platform',
      'DOCKHUB_ENV=production',
      'DOCKHUB_APP=core-data-stack',
      'MESH_PRIVATE_IP=10.99.0.5',
    ].join('\n'),
    advanced: {
      pushToDeploy: false,
      namespaceContainerNames: false,
      deployHookUrl: 'https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_4d2a9f1c7e01',
      healthCheckPath: '',
      healthCheckIntervalSec: 30,
      healthCheckTimeoutSec: 5,
      healthCheckRetries: 3,
      customBuildCommand: '',
      customDeployCommand: '',
      customStartCommand: '',
      customPostDeployCommand: '',
      postDeployWebhooks: [],
    },
    processes: [],
  },
  {
    id: 'app-shop-api-stg',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-stg',
    environment: 'staging',
    name: 'shop-api-staging',
    hostname: 'staging-api.dockhub.id',
    nodeName: 'sg-prod-01',
    buildNodeName: 'home-builder',
    sourceType: 'git',
    gitConnectionId: 'git-1',
    repo: 'wawans/shop-monorepo',
    branch: 'develop',
    isMonorepo: true,
    rootDirectory: '/backend',
    useRepoRootContext: false,
    watchPaths: ['backend/**'],
    buildType: 'laravel_preset',
    phpRuntime: 'frankenphp',
    releaseCommand: 'php artisan migrate --force',
    maxRetainedReleases: 2,
    status: 'running',
    boundEndpoint: '100.64.0.2:31142',
    containerNames: [],
    customEnvText: 'APP_ENV=staging\nAPP_DEBUG=true',
    availableAtBuildTime: false,
    injectedEnvText: [
      'APP_URL=https://staging-api.dockhub.id',
      'DOCKHUB_PROJECT=shop-platform',
      'DOCKHUB_ENV=staging',
      'DOCKHUB_APP=shop-api-staging',
      'PORT=8080',
    ].join('\n'),
    advanced: {
      pushToDeploy: true,
      namespaceContainerNames: false,
      deployHookUrl: 'https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_stg_00192',
      healthCheckPath: '/up',
      healthCheckIntervalSec: 15,
      healthCheckTimeoutSec: 3,
      healthCheckRetries: 3,
      customBuildCommand: '',
      customDeployCommand: 'php artisan migrate --force',
      customStartCommand: '',
      customPostDeployCommand: '',
      postDeployWebhooks: [],
    },
    processes: [
      {
        id: 'proc-stg-web',
        type: 'web',
        name: 'web',
        command: 'frankenphp run --config /etc/caddy/Caddyfile',
        replicas: 1,
        planName: 'Small (0.5 vCPU / 512 MB)',
        status: 'running',
        cpuPct: 3.1,
        ramMb: 140,
        ramLimitMb: 512,
      },
    ],
  },
  {
    id: 'app-n8n',
    projectSlug: 'internal-ops',
    environmentId: 'env-ops-prod',
    environment: 'production',
    name: 'n8n-automation',
    hostname: 'n8n.dockhub.id',
    nodeName: 'sg-prod-01',
    buildNodeName: 'sg-prod-01',
    sourceType: 'compose',
    repo: 'Inline docker-compose.yml',
    branch: 'main',
    isMonorepo: false,
    rootDirectory: '/',
    useRepoRootContext: false,
    watchPaths: [],
    buildType: 'compose',
    composeYaml:
      'services:\n  n8n:\n    image: n8nio/n8n:1.88.0\n    restart: unless-stopped\n    environment:\n      N8N_HOST: n8n.dockhub.id\n      WEBHOOK_URL: https://n8n.dockhub.id/\n    volumes:\n      - n8n_data:/home/node/.n8n\nvolumes:\n  n8n_data:\n',
    services: [
      {
        name: 'n8n',
        image: 'n8nio/n8n:1.88.0',
        port: '100.64.0.2:31090 → 5678',
        domain: 'n8n.dockhub.id',
        status: 'running',
      },
    ],
    maxRetainedReleases: 3,
    status: 'running',
    boundEndpoint: '100.64.0.2:31090',
    containerNames: ['n8n-automation'],
    customEnvText: 'N8N_ENCRYPTION_KEY=dh_n8n_enc_998120312',
    availableAtBuildTime: false,
    injectedEnvText: [
      'APP_URL=https://n8n.dockhub.id',
      'DOCKHUB_PROJECT=internal-ops',
      'DOCKHUB_ENV=production',
      'DOCKHUB_APP=n8n-automation',
    ].join('\n'),
    advanced: {
      pushToDeploy: false,
      namespaceContainerNames: false,
      deployHookUrl: 'https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_n8n_77412',
      healthCheckPath: '/healthz',
      healthCheckIntervalSec: 15,
      healthCheckTimeoutSec: 3,
      healthCheckRetries: 3,
      customBuildCommand: '',
      customDeployCommand: '',
      customStartCommand: '',
      customPostDeployCommand: '',
      postDeployWebhooks: [],
    },
    processes: [],
  },
];

let stacks: StackItem[] = [
  {
    id: 'stack-data',
    projectSlug: 'shop-platform',
    environment: 'production',
    name: 'core-data-stack',
    nodeName: 'jkt-db-01',
    sourceType: 'inline',
    status: 'healthy',
    services: [
      {
        name: 'postgres-main',
        image: 'postgres:17-alpine',
        port: '10.99.0.5:15432 → 5432',
        status: 'healthy',
      },
      {
        name: 'valkey-cache',
        image: 'valkey/valkey:8-alpine',
        port: '10.99.0.5:16379 → 6379',
        status: 'healthy',
      },
    ],
    composeYaml:
      'services:\n  postgres-main:\n    image: postgres:17-alpine\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: shop_prod\n      POSTGRES_USER: shop\n      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}\n    volumes:\n      - pg_shop_data:/var/lib/postgresql/data\n  valkey-cache:\n    image: valkey/valkey:8-alpine\n    restart: unless-stopped\n    command: valkey-server --appendonly yes\nvolumes:\n  pg_shop_data:\n',
  },
  {
    id: 'stack-n8n',
    projectSlug: 'internal-ops',
    environment: 'production',
    name: 'n8n-automation',
    nodeName: 'sg-prod-01',
    sourceType: 'git',
    status: 'running',
    services: [
      {
        name: 'n8n',
        image: 'n8nio/n8n:1.88.0',
        port: '100.64.0.2:31090 → 5678',
        domain: 'n8n.dockhub.id',
        status: 'running',
      },
    ],
    composeYaml:
      'services:\n  n8n:\n    image: n8nio/n8n:1.88.0\n    restart: unless-stopped\n    environment:\n      N8N_HOST: n8n.dockhub.id\n      WEBHOOK_URL: https://n8n.dockhub.id/\n    volumes:\n      - n8n_data:/home/node/.n8n\nvolumes:\n  n8n_data:\n',
  },
];

let deployments: DeploymentItem[] = [
  {
    id: 'dep-0196a',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-api',
    appName: 'shop-api',
    environment: 'production',
    commitSha: '9f4c2a1',
    commitMessage: 'feat(orders): optimize invoice PDF queue job',
    buildNode: 'home-builder',
    targetNode: 'sg-prod-01',
    trigger: 'git_push',
    status: 'running',
    duration: '44s',
    isPinned: true,
    isActive: true,
    createdAt: '12 mins ago',
    logs: [
      '[09:02:01] Cloning wawans/shop-monorepo@9f4c2a1 (root: /backend)',
      '[09:02:06] Laravel Preset detected (PHP 8.4 + FrankenPHP + Vite multi-stage)',
      '[09:02:29] Pushing image to internal Zot registry 100.64.0.9:5000/shop-api:9f4c2a1',
      '[09:02:35] Pulling image on sg-prod-01 (0% build CPU impact on runtime node)',
      '[09:02:38] Running release_command: php artisan migrate --force (DB_PASSWORD=***REDACTED***)',
      '[09:02:41] Healthcheck /up passed (200 OK) on 100.64.0.2:31042',
      '[09:02:42] Switched live traffic -> CommitSwitch OK -> Pruned release #4 (retention=3)',
    ],
  },
  {
    id: 'dep-01969',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-web',
    appName: 'shop-web',
    environment: 'production',
    commitSha: '8c1e7b0',
    commitMessage: 'ui(checkout): refine mobile summary drawer',
    buildNode: 'home-builder',
    targetNode: 'sg-prod-01',
    trigger: 'git_push',
    status: 'completed',
    duration: '31s',
    isPinned: false,
    isActive: true,
    createdAt: '3 hours ago',
    logs: [
      '[06:10:11] Cloning wawans/shop-monorepo@8c1e7b0 (root: /frontend)',
      '[06:10:15] Railpack detected Vite SPA (Node 22)',
      '[06:10:39] Zero-downtime swap complete on 100.64.0.2:31048',
    ],
  },
  {
    id: 'dep-01968',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-api',
    appName: 'shop-api',
    environment: 'production',
    commitSha: '7a0b3d9',
    commitMessage: 'fix(auth): extend session cookie lifetime',
    buildNode: 'home-builder',
    targetNode: 'sg-prod-01',
    trigger: 'manual',
    status: 'superseded',
    duration: '47s',
    isPinned: false,
    isActive: false,
    createdAt: 'Yesterday',
    logs: ['[Yesterday] Retained release #2 available for instant 1-click rollback.'],
  },
  {
    id: 'dep-01967',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-stg',
    appId: 'app-shop-api-stg',
    appName: 'shop-api-staging',
    environment: 'staging',
    commitSha: '3b91f2e',
    commitMessage: 'feat(cart): test promotional discount rules',
    buildNode: 'home-builder',
    targetNode: 'sg-prod-01',
    trigger: 'git_push',
    status: 'running',
    duration: '38s',
    isPinned: false,
    isActive: true,
    createdAt: '4 hours ago',
    logs: [
      '[05:14:02] Cloning wawans/shop-monorepo@3b91f2e (branch: develop, root: /backend)',
      '[05:14:40] Staging deployment live on 100.64.0.2:31142',
    ],
  },
];

let containers: ContainerItem[] = [
  {
    id: 'ctr-1',
    shortId: 'a8f19c204b12',
    name: 'shop-api-web-9f4c2a1',
    nodeName: 'sg-prod-01',
    image: '100.64.0.9:5000/shop-api:9f4c2a1',
    managed: true,
    managedOwner: 'shop-platform / shop-api',
    state: 'healthy',
    planName: 'Medium (1.0 vCPU / 1 GB)',
    cpuPct: 12.4,
    memMb: 310,
    memLimitMb: 1024,
    diskMb: 184,
    boundPort: '100.64.0.2:31042',
    restartPolicy: 'unless-stopped',
    ports: ['100.64.0.2:31042 -> 8080/tcp'],
    mounts: ['n8n_data:/app/storage/shared'],
    networks: ['dockhub_env_shop_prod'],
    envPreview: {
      APP_ENV: 'production',
      APP_URL: 'https://shop-api.dockhub.id',
      DB_PASSWORD: '***REDACTED***',
    },
    labels: { 'dockhub.managed': 'true', 'dockhub.project': 'shop-platform' },
    createdAt: '2026-12-09 09:02',
  },
  {
    id: 'ctr-2',
    shortId: 'd420be187f01',
    name: 'postgres-main',
    nodeName: 'jkt-db-01',
    image: 'postgres:17-alpine',
    managed: true,
    managedOwner: 'shop-platform / core-data-stack',
    state: 'healthy',
    planName: 'Large (2.0 vCPU / 4 GB)',
    cpuPct: 9.8,
    memMb: 1420,
    memLimitMb: 4096,
    diskMb: 2410,
    boundPort: '10.99.0.5:15432',
    restartPolicy: 'always',
    ports: ['10.99.0.5:15432 -> 5432/tcp'],
    mounts: ['pg_shop_data:/var/lib/postgresql/data'],
    networks: ['dockhub_env_data_prod'],
    envPreview: { POSTGRES_DB: 'shop_prod', POSTGRES_PASSWORD: '***REDACTED***' },
    labels: { 'dockhub.managed': 'true', 'dockhub.stack': 'core-data-stack' },
    createdAt: '2026-11-28 14:15',
  },
  {
    id: 'ctr-3',
    shortId: 'f91b33c01e4a',
    name: 'legacy-uptime-kuma',
    nodeName: 'sg-prod-01',
    image: 'louislam/uptime-kuma:1',
    managed: false,
    managedOwner: null,
    state: 'unmanaged',
    planName: 'Unassigned',
    cpuPct: 1.4,
    memMb: 118,
    memLimitMb: 0,
    diskMb: 92,
    boundPort: null,
    restartPolicy: 'unless-stopped',
    ports: ['0.0.0.0:3001 -> 3001/tcp'],
    mounts: ['/opt/uptime-kuma:/app/data'],
    networks: ['bridge'],
    envPreview: { NODE_ENV: 'production' },
    labels: {},
    createdAt: '2026-10-12 04:40',
  },
  {
    id: 'ctr-4',
    shortId: 'b772e110a9d3',
    name: 'dockhub-zot-registry',
    nodeName: 'home-builder',
    image: 'ghcr.io/project-zot/zot-linux-arm64:v2.1.2',
    managed: true,
    managedOwner: 'Cluster Registry (Zot)',
    state: 'running',
    planName: 'Small (0.5 vCPU / 512 MB)',
    cpuPct: 0.9,
    memMb: 34,
    memLimitMb: 512,
    diskMb: 3280,
    boundPort: '100.64.0.9:5000',
    restartPolicy: 'always',
    ports: ['100.64.0.9:5000 -> 5000/tcp'],
    mounts: ['zot_registry_blobs:/var/lib/registry'],
    networks: ['bridge'],
    envPreview: { ZOT_LOG_LEVEL: 'info' },
    labels: { 'dockhub.managed': 'true', 'dockhub.role': 'registry' },
    createdAt: '2026-11-01 08:00',
  },
  {
    id: 'ctr-5',
    shortId: 'e120a9940c71',
    name: 'staging-worker-old',
    nodeName: 'jkt-db-01',
    image: '100.64.0.9:5000/shop-api:7a0b3d9',
    managed: true,
    managedOwner: 'shop-platform / staging',
    state: 'stopped',
    planName: 'Small (0.5 vCPU / 512 MB)',
    cpuPct: 0,
    memMb: 0,
    memLimitMb: 512,
    diskMb: 44,
    boundPort: null,
    restartPolicy: 'on-failure',
    ports: [],
    mounts: [],
    networks: ['dockhub_env_data_prod'],
    envPreview: { APP_ENV: 'staging', QUEUE_CONNECTION: 'redis' },
    labels: { 'dockhub.managed': 'true', 'dockhub.env': 'staging' },
    createdAt: '2026-12-04 19:20',
  },
];

let images: ImageItem[] = [
  {
    id: 'img-1',
    shortId: 'sha256:9f4c2a1b8e0d',
    repository: '100.64.0.9:5000/shop-api',
    tag: '9f4c2a1',
    digest: 'sha256:9f4c2a1b8e0d33a1f9c2d7b1e4a8c3f1d2e3b4a5c6d7e8f9a0b1c2d3e4f5a6b7',
    nodeName: 'sg-prod-01',
    sizeMb: 248,
    architecture: 'amd64',
    createdAt: '2026-12-09 09:01',
    inUse: true,
    dangling: false,
    usedByContainers: ['shop-api-web-9f4c2a1'],
    registrySource: 'Managed Zot Registry',
    exposedPorts: ['8080/tcp'],
    layersCount: 11,
  },
  {
    id: 'img-2',
    shortId: 'sha256:41c8b20f1a9e',
    repository: 'postgres',
    tag: '17-alpine',
    digest: 'sha256:41c8b20f1a9e52d1a0b7c9e8f1d2c3b4a5e6f7a8b9c0d1e2f3a4b5c6d7e8f901',
    nodeName: 'jkt-db-01',
    sizeMb: 274,
    architecture: 'amd64',
    createdAt: '2026-11-28 14:10',
    inUse: true,
    dangling: false,
    usedByContainers: ['postgres-main'],
    registrySource: 'Docker Hub',
    exposedPorts: ['5432/tcp'],
    layersCount: 9,
  },
  {
    id: 'img-3',
    shortId: 'sha256:77e01a44bc21',
    repository: 'ghcr.io/project-zot/zot-linux-arm64',
    tag: 'v2.1.2',
    digest: 'sha256:77e01a44bc219f0e1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f',
    nodeName: 'home-builder',
    sizeMb: 64,
    architecture: 'arm64',
    createdAt: '2026-11-01 07:55',
    inUse: true,
    dangling: false,
    usedByContainers: ['dockhub-zot-registry'],
    registrySource: 'GHCR',
    exposedPorts: ['5000/tcp'],
    layersCount: 4,
  },
  {
    id: 'img-4',
    shortId: 'sha256:3c90e8d1a2f0',
    repository: 'louislam/uptime-kuma',
    tag: '1',
    digest: 'sha256:3c90e8d1a2f09a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b',
    nodeName: 'sg-prod-01',
    sizeMb: 412,
    architecture: 'amd64',
    createdAt: '2026-10-12 04:30',
    inUse: true,
    dangling: false,
    usedByContainers: ['legacy-uptime-kuma'],
    registrySource: 'Docker Hub',
    exposedPorts: ['3001/tcp'],
    layersCount: 14,
  },
  {
    id: 'img-5',
    shortId: 'sha256:7a0b3d91c5e2',
    repository: '100.64.0.9:5000/shop-api',
    tag: '7a0b3d9',
    digest: 'sha256:7a0b3d91c5e21a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a61',
    nodeName: 'sg-prod-01',
    sizeMb: 244,
    architecture: 'amd64',
    createdAt: '2026-12-08 17:45',
    inUse: false,
    dangling: false,
    usedByContainers: [],
    registrySource: 'Managed Zot Registry',
    exposedPorts: ['8080/tcp'],
    layersCount: 11,
  },
  {
    id: 'img-6',
    shortId: 'sha256:e9012f8a3c44',
    repository: 'valkey/valkey',
    tag: '8-alpine',
    digest: 'sha256:e9012f8a3c441b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c',
    nodeName: 'home-builder',
    sizeMb: 42,
    architecture: 'arm64',
    createdAt: '2026-12-05 11:20',
    inUse: false,
    dangling: false,
    usedByContainers: [],
    registrySource: 'Docker Hub',
    exposedPorts: ['6379/tcp'],
    layersCount: 6,
  },
  {
    id: 'img-7',
    shortId: 'sha256:0f81d2c3b4a5',
    repository: '<none>',
    tag: '<none>',
    digest: 'sha256:0f81d2c3b4a56e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
    nodeName: 'home-builder',
    sizeMb: 685,
    architecture: 'arm64',
    createdAt: '2026-12-02 22:10',
    inUse: false,
    dangling: true,
    usedByContainers: [],
    registrySource: 'Local Build Cache',
    exposedPorts: [],
    layersCount: 16,
  },
];

let volumes: VolumeItem[] = [
  {
    id: 'vol-1',
    name: 'pg_shop_data',
    nodeName: 'jkt-db-01',
    driver: 'local',
    sizeMb: 2410,
    inUse: true,
    attachedContainers: ['postgres-main'],
    backupEnabled: true,
  },
  {
    id: 'vol-2',
    name: 'n8n_data',
    nodeName: 'sg-prod-01',
    driver: 'local',
    sizeMb: 380,
    inUse: true,
    attachedContainers: ['n8n-automation', 'shop-api-web-9f4c2a1'],
    backupEnabled: true,
  },
  {
    id: 'vol-3',
    name: 'old_redis_tmp_2025',
    nodeName: 'sg-prod-01',
    driver: 'local',
    sizeMb: 640,
    inUse: false,
    attachedContainers: [],
    backupEnabled: false,
  },
];

const volumeFilesStore: Record<string, VolumeFileEntry[]> = {
  'vol-1': [
    {
      id: 'vf-1',
      name: 'pg_wal',
      path: '/pg_wal',
      kind: 'dir',
      sizeLabel: '—',
      permissions: 'drwx------',
      modifiedAt: '2 mins ago',
    },
    {
      id: 'vf-2',
      name: 'base',
      path: '/base',
      kind: 'dir',
      sizeLabel: '—',
      permissions: 'drwx------',
      modifiedAt: '10 mins ago',
    },
    {
      id: 'vf-3',
      name: 'postgresql.conf',
      path: '/postgresql.conf',
      kind: 'file',
      sizeLabel: '29.4 KB',
      permissions: '-rw-------',
      modifiedAt: '3 days ago',
    },
    {
      id: 'vf-4',
      name: 'pg_hba.conf',
      path: '/pg_hba.conf',
      kind: 'file',
      sizeLabel: '5.1 KB',
      permissions: '-rw-------',
      modifiedAt: '3 days ago',
    },
  ],
  'vol-2': [
    {
      id: 'vf-5',
      name: 'workflows',
      path: '/workflows',
      kind: 'dir',
      sizeLabel: '—',
      permissions: 'drwxr-xr-x',
      modifiedAt: '1 hour ago',
    },
    {
      id: 'vf-6',
      name: 'config',
      path: '/config',
      kind: 'file',
      sizeLabel: '1.2 KB',
      permissions: '-rw-r--r--',
      modifiedAt: '5 days ago',
    },
    {
      id: 'vf-7',
      name: 'database.sqlite',
      path: '/database.sqlite',
      kind: 'file',
      sizeLabel: '142.8 MB',
      permissions: '-rw-r--r--',
      modifiedAt: '4 mins ago',
    },
  ],
  'vol-3': [
    {
      id: 'vf-8',
      name: 'dump.rdb',
      path: '/dump.rdb',
      kind: 'file',
      sizeLabel: '640.0 MB',
      permissions: '-rw-r--r--',
      modifiedAt: '2 months ago',
    },
  ],
};

let networks: NetworkItem[] = [
  {
    id: 'net-1',
    name: 'dockhub_env_shop_prod',
    nodeName: 'sg-prod-01',
    driver: 'bridge',
    subnet: '172.24.10.0/24',
    internalOnly: false,
    managed: true,
    inUse: true,
    attachedContainers: ['shop-api-web-9f4c2a1', 'n8n-automation'],
  },
  {
    id: 'net-2',
    name: 'dockhub_env_data_prod',
    nodeName: 'jkt-db-01',
    driver: 'bridge',
    subnet: '172.24.20.0/24',
    internalOnly: true,
    managed: true,
    inUse: true,
    attachedContainers: ['postgres-main'],
  },
  {
    id: 'net-3',
    name: 'unused_staging_test',
    nodeName: 'sg-prod-01',
    driver: 'bridge',
    subnet: '172.24.99.0/24',
    internalOnly: false,
    managed: false,
    inUse: false,
    attachedContainers: [],
  },
];

let domains: DomainItem[] = [
  {
    id: 'dom-1',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-api',
    hostname: 'shop-api.dockhub.id',
    target: 'shop-api → 100.64.0.2:31042',
    routingMode: 'edge_1hop',
    sslMode: 'wildcard',
    dnsStatus: 'verified',
    sslStatus: 'ssl_active',
    expiresAt: '2027-03-04',
    middlewares: ['force-https', 'rate-limit-api', 'max-body-50mb'],
  },
  {
    id: 'dom-2',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-web',
    hostname: 'shop.dockhub.id',
    target: 'shop-web → 100.64.0.2:31048',
    routingMode: 'edge_1hop',
    sslMode: 'wildcard',
    dnsStatus: 'verified',
    sslStatus: 'ssl_active',
    expiresAt: '2027-03-04',
    middlewares: ['force-https', 'cors-standard'],
  },
  {
    id: 'dom-3',
    projectSlug: 'internal-ops',
    environmentId: 'env-ops-prod',
    appId: 'app-n8n',
    hostname: 'n8n.dockhub.id',
    target: 'n8n-automation → 100.64.0.2:31090',
    routingMode: 'edge_1hop',
    sslMode: 'wildcard',
    dnsStatus: 'verified',
    sslStatus: 'ssl_active',
    expiresAt: '2027-03-04',
    middlewares: ['force-https', 'basic-auth-ops', 'ip-allowlist-office'],
  },
  {
    id: 'dom-4',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-prod',
    appId: 'app-shop-web',
    hostname: 'cdn-assets.klien.com',
    target: 'shop-web → Direct sg-prod-01',
    routingMode: 'direct_worker',
    sslMode: 'acme_dns01',
    dnsStatus: 'verified',
    sslStatus: 'ssl_active',
    expiresAt: '2027-02-19',
    middlewares: ['force-https', 'cors-public'],
  },
  {
    id: 'dom-5',
    projectSlug: 'shop-platform',
    environmentId: 'env-shop-stg',
    appId: 'app-shop-api-stg',
    hostname: 'staging-api.dockhub.id',
    target: 'shop-api-staging → 100.64.0.2:31142',
    routingMode: 'edge_1hop',
    sslMode: 'wildcard',
    dnsStatus: 'verified',
    sslStatus: 'ssl_active',
    expiresAt: '2027-03-04',
    middlewares: ['force-https'],
  },
];

let clusterDomains: ClusterDomainItem[] = [
  {
    id: 'cdom-1',
    baseDomain: 'dockhub.id',
    isWildcard: true,
    dnsProvider: 'cloudflare',
    zoneId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    sslStatus: 'ssl_active',
    sslExpiresAt: '2027-03-04',
    isDefault: true,
    lastVerifiedAt: '18 mins ago',
  },
  {
    id: 'cdom-2',
    baseDomain: 'staging.klien.com',
    isWildcard: true,
    dnsProvider: 'cloudflare',
    zoneId: '908f7e6d5c4b3a2918076f5e4d3c2b1a',
    sslStatus: 'ssl_active',
    sslExpiresAt: '2027-02-22',
    isDefault: false,
    lastVerifiedAt: '2 hours ago',
  },
];

function summarizeMiddleware(type: TraefikMiddlewareType, config: Record<string, string>): string {
  switch (type) {
    case 'redirect_https':
      return `Permanent HTTP → HTTPS (${config.scheme || 'https'})`;
    case 'rate_limit':
      return `Avg ${config.average || '120'} req/min · Burst ${config.burst || '60'}`;
    case 'max_body':
      return `Max body ${config.maxRequestBodyMb || '50'} MB`;
    case 'ip_allowlist':
      return `Allow ${(config.sourceRange || '100.64.0.0/10').split(',').length} CIDR range(s)`;
    case 'basic_auth':
      return `Basic Auth (${config.users?.split('\n').filter(Boolean).length || 1} user(s))`;
    case 'headers_cors':
      return `CORS ${config.allowOrigins || '*'} · HSTS ${config.stsSeconds || '31536000'}s`;
    case 'strip_prefix':
      return `Strip ${config.prefixes || '/api'}`;
  }
}

let traefikMiddlewares: TraefikMiddlewareItem[] = [
  {
    id: 'mw-1',
    name: 'force-https',
    traefikRef: 'force-https',
    source: 'managed',
    type: 'redirect_https',
    config: { scheme: 'https', permanent: 'true' },
    configSummary: 'Permanent HTTP → HTTPS (https)',
    isSystem: true,
    usedByCount: 3,
  },
  {
    id: 'mw-2',
    name: 'rate-limit-api',
    traefikRef: 'rate-limit-api',
    source: 'managed',
    type: 'rate_limit',
    config: { average: '120', burst: '60', period: '1m' },
    configSummary: 'Avg 120 req/min · Burst 60',
    isSystem: false,
    usedByCount: 1,
  },
  {
    id: 'mw-3',
    name: 'max-body-50mb',
    traefikRef: 'max-body-50mb',
    source: 'managed',
    type: 'max_body',
    config: { maxRequestBodyMb: '50' },
    configSummary: 'Max body 50 MB',
    isSystem: false,
    usedByCount: 1,
  },
  {
    id: 'mw-4',
    name: 'basic-auth-ops',
    traefikRef: 'basic-auth-ops',
    source: 'managed',
    type: 'basic_auth',
    config: { users: 'ops:$2y$10$REDACTED_HASH', realm: 'Dockhub Ops' },
    configSummary: 'Basic Auth (1 user(s))',
    isSystem: false,
    usedByCount: 1,
  },
  {
    id: 'mw-5',
    name: 'ip-allowlist-office',
    traefikRef: 'ip-allowlist-office',
    source: 'managed',
    type: 'ip_allowlist',
    config: { sourceRange: '100.64.0.0/10, 203.0.113.0/24' },
    configSummary: 'Allow 2 CIDR range(s)',
    isSystem: false,
    usedByCount: 1,
  },
  {
    id: 'mw-6',
    name: 'cors-standard',
    traefikRef: 'cors-standard',
    source: 'managed',
    type: 'headers_cors',
    config: {
      allowOrigins: 'https://shop.dockhub.id',
      allowMethods: 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      stsSeconds: '31536000',
    },
    configSummary: 'CORS https://shop.dockhub.id · HSTS 31536000s',
    isSystem: false,
    usedByCount: 1,
  },
];

const DEFAULT_TRAEFIK_STATIC_YAML = `entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"

providers:
  http:
    endpoint: "http://dockhub-api:8000/internal/traefik/config"
    pollInterval: "5s"
  file:
    directory: "/etc/traefik/dynamic"
    watch: true

certificatesResolvers:
  letsencrypt:
    acme:
      email: "admin@dockhub.id"
      storage: "/etc/traefik/acme.json"
      httpChallenge:
        entryPoint: web
  dns01:
    acme:
      email: "admin@dockhub.id"
      storage: "/etc/traefik/acme.json"
      dnsChallenge:
        provider: "cloudflare"
        resolvers:
          - "1.1.1.1:53"
          - "8.8.8.8:53"

log:
  level: "INFO"
  format: "json"
`;

let traefikConfig: TraefikConfigBundle = {
  acmeEmail: 'admin@dockhub.id',
  dnsProviderPreset: 'cloudflare',
  staticYaml: DEFAULT_TRAEFIK_STATIC_YAML,
  defaultStaticYaml: DEFAULT_TRAEFIK_STATIC_YAML,
  customDynamicYaml: `# Custom Traefik dynamic routing (hot-reloaded automatically, no restart required)
# Dockhub-managed application routes are served separately and will not be overwritten.
http:
  middlewares:
    custom-security-headers:
      headers:
        frameDeny: true
        contentTypeNosniff: true
        referrerPolicy: "strict-origin-when-cross-origin"
`,
  envVars: [
    { key: 'CF_DNS_API_TOKEN', value: 'cf_live_9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c', isSecret: true },
    { key: 'TRAEFIK_LOG_LEVEL', value: 'INFO', isSecret: false },
  ],
  restartRequired: false,
  lastRestartedAt: '2 days ago',
  updatedAt: '2 days ago',
  updatedBy: 'Alex Rivera',
};

let registries: RegistryItem[] = [
  {
    id: 'reg-zot',
    name: 'Managed Zot Registry (Private Mesh)',
    url: 'https://100.64.0.9:5000',
    username: 'dockhub-internal',
    isManagedZot: true,
    nodeName: 'home-builder',
    status: 'online',
    description: 'Zero disk usage on Control Plane · Automatic GC after Image Retention pruning',
  },
  {
    id: 'reg-ghcr',
    name: 'GitHub Container Registry (GHCR)',
    url: 'ghcr.io/wawans',
    username: 'wawans',
    isManagedZot: false,
    nodeName: null,
    status: 'verified',
    description: 'Credentials encrypted at rest and delivered just-in-time per pull/push RPC',
  },
];

let gitConnections: GitConnectionItem[] = [
  {
    id: 'git-1',
    name: 'GitHub App (wawans)',
    provider: 'github_app',
    accountOrHost: 'github.com/wawans',
    status: 'verified',
    createdAt: '2026-11-10',
  },
  {
    id: 'git-2',
    name: 'Self-Hosted Gitea Deploy Key',
    provider: 'ssh_key',
    accountOrHost: 'git.internal.id',
    status: 'active',
    publicKeyPreview: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA…dockhub',
    createdAt: '2026-12-02',
  },
];

let s3Destinations: S3DestinationItem[] = [
  {
    id: 's3-1',
    name: 'Primary Cloudflare R2',
    providerPreset: 'r2',
    endpointUrl: 'https://a84c91f2e0.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'dockhub-prod-backups',
    prefix: 'cluster/',
    pathStyle: false,
    accessKeyPreview: 'r2_ak_••••••8f1a',
    hasEncryptionPassphrase: true,
    isDefault: true,
    status: 'verified',
    lastTestedAt: 'Today 01:45 UTC (38ms)',
    usedByPoliciesCount: 3,
    createdAt: '2026-11-05',
  },
  {
    id: 's3-2',
    name: 'Offsite Backblaze B2',
    providerPreset: 'b2',
    endpointUrl: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004',
    bucket: 'dockhub-dr-archive',
    prefix: 'offsite/',
    pathStyle: false,
    accessKeyPreview: '0049ab••••••22c1',
    hasEncryptionPassphrase: true,
    isDefault: false,
    status: 'verified',
    lastTestedAt: 'Yesterday (74ms)',
    usedByPoliciesCount: 1,
    createdAt: '2026-11-18',
  },
  {
    id: 's3-3',
    name: 'Local MinIO Archive',
    providerPreset: 'minio',
    endpointUrl: 'http://100.64.0.9:9000',
    region: 'us-east-1',
    bucket: 'dockhub-local',
    prefix: 'daily/',
    pathStyle: true,
    accessKeyPreview: 'minio_••••••9d0e',
    hasEncryptionPassphrase: false,
    isDefault: false,
    status: 'verified',
    lastTestedAt: '2 hours ago (11ms)',
    usedByPoliciesCount: 1,
    createdAt: '2026-12-01',
  },
];

let backupPolicies: BackupPolicyItem[] = [
  {
    id: 'bk-1',
    projectSlug: 'shop-platform',
    appId: 'app-core-data',
    name: 'postgres-main (shop_prod)',
    nodeName: 'jkt-db-01',
    targetRef: 'postgres-main',
    engine: 'pg_dump',
    schedule: '0 2 * * *',
    destinations: ['Primary Cloudflare R2', 'Local MinIO Archive'],
    retention: '7d / 4w / 3m',
    retentionDaily: 7,
    retentionWeekly: 4,
    retentionMonthly: 3,
    isEnabled: true,
    selectedDatabases: ['shop_prod'],
    retainedSnapshotsCount: 5,
    lastStatus: 'completed',
    lastSize: '412 MB',
    lastRunAt: 'Today 02:00 UTC',
    format: '.dump.zst',
    useLocalTempBuffer: false,
  },
  {
    id: 'bk-2',
    projectSlug: 'internal-ops',
    appId: 'app-n8n',
    name: 'n8n_data Volume',
    nodeName: 'sg-prod-01',
    targetRef: 'n8n_data',
    engine: 'restic_volume',
    schedule: '0 3 * * *',
    destinations: ['Primary Cloudflare R2'],
    retention: '14d / 4w / 2m',
    retentionDaily: 14,
    retentionWeekly: 4,
    retentionMonthly: 2,
    isEnabled: true,
    retainedSnapshotsCount: 3,
    lastStatus: 'completed',
    lastSize: '68 MB',
    lastRunAt: 'Today 03:00 UTC',
    format: 'restic',
    useLocalTempBuffer: false,
  },
  {
    id: 'bk-3',
    name: 'Dockhub Control Plane DB',
    nodeName: 'Control Plane',
    targetRef: 'control_plane',
    engine: 'pg_dump',
    schedule: '0 */6 * * *',
    destinations: ['Primary Cloudflare R2', 'Offsite Backblaze B2'],
    retention: '7d / 4w / 6m',
    retentionDaily: 7,
    retentionWeekly: 4,
    retentionMonthly: 6,
    isEnabled: true,
    selectedDatabases: ['dockhub_core'],
    retainedSnapshotsCount: 4,
    lastStatus: 'completed',
    lastSize: '18 MB',
    lastRunAt: '2 hours ago',
    format: '.dump.zst',
    useLocalTempBuffer: false,
  },
];

let backupSnapshots: BackupSnapshotItem[] = [
  {
    id: 'snap-1',
    policyId: 'bk-1',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'daily',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '412 MB',
    sizeMb: 412,
    durationLabel: '14.2s',
    createdAt: '2026-12-10 02:00 UTC',
    expiresLabel: 'Kept · Daily 1/7',
    objectKey: 'cluster/postgres-main/2026-12-10T02-00-00Z.dump.zst',
    logSummary: [
      '[02:00:01] Starting PostgreSQL backup for shop_prod on jkt-db-01',
      '[02:00:12] Streamed 412 MB compressed backup to Primary Cloudflare R2',
      '[02:00:14] Checksum verified · Retention check: 0 expired snapshots pruned',
    ],
  },
  {
    id: 'snap-2',
    policyId: 'bk-1',
    destinationName: 'Local MinIO Archive',
    trigger: 'scheduled',
    retentionTier: 'daily',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '409 MB',
    sizeMb: 409,
    durationLabel: '9.8s',
    createdAt: '2026-12-09 02:00 UTC',
    expiresLabel: 'Kept · Daily 2/7',
    objectKey: 'daily/postgres-main/2026-12-09T02-00-00Z.dump.zst',
    logSummary: [
      '[02:00:01] Starting PostgreSQL backup for shop_prod on jkt-db-01',
      '[02:00:10] Uploaded 409 MB to Local MinIO Archive · Integrity OK',
    ],
  },
  {
    id: 'snap-3',
    policyId: 'bk-1',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'weekly',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '398 MB',
    sizeMb: 398,
    durationLabel: '13.6s',
    createdAt: '2026-12-06 02:00 UTC',
    expiresLabel: 'Kept · Weekly 1/4',
    objectKey: 'cluster/postgres-main/2026-12-06T02-00-00Z.dump.zst',
    logSummary: [
      '[02:00:01] Weekly anchor snapshot completed (398 MB)',
      '[02:00:14] Verified and retained under Weekly tier (1/4)',
    ],
  },
  {
    id: 'snap-4',
    policyId: 'bk-1',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'monthly',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '376 MB',
    sizeMb: 376,
    durationLabel: '12.9s',
    createdAt: '2026-12-01 02:00 UTC',
    expiresLabel: 'Kept · Monthly 1/3',
    objectKey: 'cluster/postgres-main/2026-12-01T02-00-00Z.dump.zst',
    logSummary: [
      '[02:00:01] Monthly anchor snapshot completed (376 MB)',
      '[02:00:13] Verified and retained under Monthly tier (1/3)',
    ],
  },
  {
    id: 'snap-5',
    policyId: 'bk-1',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'manual',
    retentionTier: 'manual',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '405 MB',
    sizeMb: 405,
    durationLabel: '13.1s',
    createdAt: '2026-12-08 15:22 UTC',
    expiresLabel: 'Manual Snapshot',
    objectKey: 'cluster/postgres-main/manual-2026-12-08T15-22-00Z.dump.zst',
    logSummary: [
      '[15:22:01] Manual pre-release backup triggered by Alex Rivera',
      '[15:22:14] Uploaded 405 MB to Primary Cloudflare R2',
    ],
  },
  {
    id: 'snap-6',
    policyId: 'bk-2',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'daily',
    status: 'completed',
    format: 'restic',
    sizeLabel: '68 MB',
    sizeMb: 68,
    durationLabel: '6.4s',
    createdAt: '2026-12-10 03:00 UTC',
    expiresLabel: 'Kept · Daily 1/14',
    objectKey: 'snapshot/8a4c291f',
    logSummary: [
      '[03:00:01] Encrypted volume snapshot started for n8n_data',
      '[03:00:07] Added 68 MB deduplicated data · Snapshot 8a4c291f saved',
    ],
  },
  {
    id: 'snap-7',
    policyId: 'bk-2',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'weekly',
    status: 'completed',
    format: 'restic',
    sizeLabel: '64 MB',
    sizeMb: 64,
    durationLabel: '5.9s',
    createdAt: '2026-12-06 03:00 UTC',
    expiresLabel: 'Kept · Weekly 1/4',
    objectKey: 'snapshot/4d19e02b',
    logSummary: ['[03:00:01] Weekly encrypted volume snapshot saved (64 MB)'],
  },
  {
    id: 'snap-8',
    policyId: 'bk-2',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'monthly',
    status: 'completed',
    format: 'restic',
    sizeLabel: '59 MB',
    sizeMb: 59,
    durationLabel: '5.4s',
    createdAt: '2026-12-01 03:00 UTC',
    expiresLabel: 'Kept · Monthly 1/2',
    objectKey: 'snapshot/1b77c90e',
    logSummary: ['[03:00:01] Monthly encrypted volume snapshot saved (59 MB)'],
  },
  {
    id: 'snap-9',
    policyId: 'bk-3',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'daily',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '18 MB',
    sizeMb: 18,
    durationLabel: '2.1s',
    createdAt: '2026-12-10 06:00 UTC',
    expiresLabel: 'Kept · Daily 1/7',
    objectKey: 'cluster/control-plane/2026-12-10T06-00-00Z.dump.zst',
    logSummary: ['[06:00:01] Control Plane database backup completed (18 MB)'],
  },
  {
    id: 'snap-10',
    policyId: 'bk-3',
    destinationName: 'Offsite Backblaze B2',
    trigger: 'scheduled',
    retentionTier: 'daily',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '18 MB',
    sizeMb: 18,
    durationLabel: '3.4s',
    createdAt: '2026-12-10 06:00 UTC',
    expiresLabel: 'Kept · Daily 1/7',
    objectKey: 'offsite/control-plane/2026-12-10T06-00-00Z.dump.zst',
    logSummary: ['[06:00:01] Replicated backup to Offsite Backblaze B2 (18 MB)'],
  },
  {
    id: 'snap-11',
    policyId: 'bk-3',
    destinationName: 'Primary Cloudflare R2',
    trigger: 'scheduled',
    retentionTier: 'weekly',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '17 MB',
    sizeMb: 17,
    durationLabel: '2.0s',
    createdAt: '2026-12-06 00:00 UTC',
    expiresLabel: 'Kept · Weekly 1/4',
    objectKey: 'cluster/control-plane/2026-12-06T00-00-00Z.dump.zst',
    logSummary: ['[00:00:01] Weekly Control Plane backup verified (17 MB)'],
  },
  {
    id: 'snap-12',
    policyId: 'bk-3',
    destinationName: 'Offsite Backblaze B2',
    trigger: 'scheduled',
    retentionTier: 'monthly',
    status: 'completed',
    format: '.dump.zst',
    sizeLabel: '16 MB',
    sizeMb: 16,
    durationLabel: '3.1s',
    createdAt: '2026-12-01 00:00 UTC',
    expiresLabel: 'Kept · Monthly 1/6',
    objectKey: 'offsite/control-plane/2026-12-01T00-00-00Z.dump.zst',
    logSummary: ['[00:00:01] Monthly Control Plane backup verified (16 MB)'],
  },
];

let securitySettings: SecuritySettings = {
  dashboardAccessMode: 'public',
  allowedCidrs: ['100.64.0.0/10', '203.0.113.10/32'],
  includeEncryptionKeyInBackup: false,
  recoveryKeyPreview: 'dh_rec_••••••••••9f4a',
  recoveryKeyFull: 'dh_rec_7a9c4e1b8f02d3a6c5e8b1a4f7d90c2e9f4a',
  updatedAt: 'Today 08:15 UTC',
};

let scheduledTasks: ScheduledTaskItem[] = [
  {
    id: 'cron-1',
    projectSlug: 'shop-platform',
    appId: 'app-shop-api',
    name: 'Laravel Task Scheduler',
    target: 'shop-api (sg-prod-01)',
    cron: '* * * * *',
    command: 'php artisan schedule:run',
    mode: 'docker_exec',
    isEnabled: true,
    lastStatus: 'completed',
    lastExitCode: 0,
    lastDuration: '0.8s',
    lastRunAt: '24s ago',
  },
  {
    id: 'cron-2',
    projectSlug: 'shop-platform',
    appId: 'app-shop-api',
    name: 'Nightly Analytics Rollup',
    target: 'shop-api (sg-prod-01)',
    cron: '30 1 * * *',
    command: 'php artisan analytics:rollup --days=1',
    mode: 'ephemeral_container',
    isEnabled: true,
    lastStatus: 'completed',
    lastExitCode: 0,
    lastDuration: '14.2s',
    lastRunAt: 'Today 01:30 UTC',
  },
  {
    id: 'cron-3',
    projectSlug: 'shop-platform',
    appId: 'app-shop-web',
    name: 'Weekly Cache Warmup',
    target: 'shop-web (sg-prod-01)',
    cron: '0 4 * * 0',
    command: 'npm run warmup:catalog',
    mode: 'ephemeral_container',
    isEnabled: false,
    lastStatus: 'stopped',
    lastExitCode: 0,
    lastDuration: '6.1s',
    lastRunAt: 'Last Sunday',
  },
];

const alertRules: AlertRuleItem[] = [
  {
    id: 'ar-1',
    rule: 'Node Offline (> 30s missed heartbeat)',
    eventType: 'node_offline',
    channels: 'Resend SMTP + Telegram',
    cooldown: '15m',
    enabled: true,
  },
  {
    id: 'ar-2',
    rule: 'Backup Failed (after 2 Horizon retries)',
    eventType: 'backup_failed',
    channels: 'Resend SMTP + Discord',
    cooldown: '10m',
    enabled: true,
  },
  {
    id: 'ar-3',
    rule: 'Container OOMKilled / Crash Loop',
    eventType: 'oom_killed',
    channels: 'Telegram + Slack',
    cooldown: '5m',
    enabled: true,
  },
  {
    id: 'ar-4',
    rule: 'Host Disk > 85% or Soft Disk Quota Exceeded',
    eventType: 'disk_threshold',
    channels: 'Resend SMTP',
    cooldown: '60m',
    enabled: true,
  },
  {
    id: 'ar-5',
    rule: 'SSL Certificate Expiring (< 14 days)',
    eventType: 'ssl_expiring',
    channels: 'Resend SMTP',
    cooldown: '24h',
    enabled: true,
  },
];

const auditLogs: AuditLogItem[] = [
  {
    id: 'aud-1',
    actor: 'Alex Rivera',
    action: 'deployment.triggered',
    target: 'shop-api (production)',
    ip: '100.64.0.12',
    createdAt: '12 mins ago',
  },
  {
    id: 'aud-2',
    actor: 'Alex Rivera',
    action: 'container.resources_resized',
    target: 'shop-api-web → Medium (1.0 vCPU / 1 GB)',
    ip: '100.64.0.12',
    createdAt: '1 hour ago',
  },
  {
    id: 'aud-3',
    actor: 'System Scheduler',
    action: 'backup.completed',
    target: 'postgres-main → Cloudflare R2 (412 MB)',
    ip: '127.0.0.1',
    createdAt: '7 hours ago',
  },
  {
    id: 'aud-4',
    actor: 'Alex Rivera',
    action: 'terminal.session_opened',
    target: 'sg-prod-01 / shop-api-web',
    ip: '100.64.0.12',
    createdAt: 'Yesterday',
  },
];

let resourcePlans: ResourcePlanItem[] = [
  {
    id: 'plan-unlimited',
    name: 'Unlimited',
    cpu: 'Unlimited',
    cpuMillicores: null,
    ram: 'Unlimited',
    ramMb: null,
    pids: null,
    disk: 'Unlimited',
    diskLimitMb: null,
    logs: '20 MB × 3',
    isUnlimited: true,
    isSystem: true,
  },
  {
    id: 'plan-nano',
    name: 'Nano',
    cpu: '0.25 vCPU',
    cpuMillicores: 250,
    ram: '256 MB',
    ramMb: 256,
    pids: 128,
    disk: '2 GB',
    diskLimitMb: 2048,
    logs: '20 MB × 3',
    isUnlimited: false,
  },
  {
    id: 'plan-small',
    name: 'Small',
    cpu: '0.5 vCPU',
    cpuMillicores: 500,
    ram: '512 MB',
    ramMb: 512,
    pids: 256,
    disk: '5 GB',
    diskLimitMb: 5120,
    logs: '20 MB × 3',
    isUnlimited: false,
  },
  {
    id: 'plan-med',
    name: 'Medium',
    cpu: '1.0 vCPU',
    cpuMillicores: 1000,
    ram: '1 GB',
    ramMb: 1024,
    pids: 512,
    disk: '10 GB',
    diskLimitMb: 10240,
    logs: '20 MB × 3',
    isUnlimited: false,
  },
  {
    id: 'plan-large',
    name: 'Large',
    cpu: '2.0 vCPU',
    cpuMillicores: 2000,
    ram: '4 GB',
    ramMb: 4096,
    pids: 1024,
    disk: '40 GB',
    diskLimitMb: 40960,
    logs: '20 MB × 3',
    isUnlimited: false,
  },
];

let roles: RoleItem[] = [
  {
    id: 'role-owner',
    name: 'Owner',
    slug: 'owner',
    description: 'Full unrestricted administrative access across the workspace.',
    isSystem: true,
    permissions: ['*'],
    membersCount: 1,
  },
  {
    id: 'role-admin',
    name: 'Admin',
    slug: 'admin',
    description: 'Manage nodes, workloads, domains, backups, and workspace members.',
    isSystem: true,
    permissions: [
      'users.read',
      'users.manage',
      'roles.read',
      'roles.manage',
      'audit_logs.read',
      'nodes.read',
      'nodes.manage',
      'projects.read',
      'projects.manage',
      'deployments.trigger',
      'env_secrets.read',
      'env_secrets.manage',
      'containers.read',
      'containers.operate',
      'containers.exec',
      'volumes.browse',
      'volumes.manage',
      'networks.manage',
      'images.manage',
      'registries.manage',
      'domains.read',
      'domains.manage',
      'traefik.config.manage',
      'backups.read',
      'backups.manage',
      'backups.restore',
      'scheduler.manage',
    ],
    membersCount: 0,
  },
  {
    id: 'role-developer',
    name: 'Developer',
    slug: 'developer',
    description: 'Deploy applications, edit env vars, view logs, and trigger backups.',
    isSystem: true,
    permissions: [
      'nodes.read',
      'projects.read',
      'projects.manage',
      'deployments.trigger',
      'env_secrets.read',
      'env_secrets.manage',
      'containers.read',
      'containers.operate',
      'containers.exec',
      'domains.read',
      'backups.read',
    ],
    membersCount: 1,
  },
  {
    id: 'role-viewer',
    name: 'Viewer',
    slug: 'viewer',
    description: 'Read-only access to nodes, applications, deployments, and backups.',
    isSystem: true,
    permissions: ['nodes.read', 'projects.read', 'containers.read', 'domains.read', 'backups.read'],
    membersCount: 1,
  },
  {
    id: 'role-staging-deployer',
    name: 'Staging Deployer',
    slug: 'staging-deployer',
    description: 'Custom role limited to application deployments and backup inspection.',
    isSystem: false,
    permissions: ['projects.read', 'deployments.trigger', 'backups.read'],
    membersCount: 0,
  },
];

let notificationChannels: NotificationChannelItem[] = [
  {
    id: 'notif-smtp-sys',
    name: 'Primary Resend SMTP',
    type: 'smtp',
    providerPreset: 'resend',
    targetSummary: 'smtp.resend.com:465 (SSL) · noreply@dockhub.id',
    config: {
      host: 'smtp.resend.com',
      port: '465',
      encryption: 'ssl',
      username: 'resend',
      fromName: 'Dockhub Alerts',
      fromAddress: 'noreply@dockhub.id',
    },
    isSystemMailer: true,
    isEnabled: true,
    lastTestedAt: '2 hours ago',
  },
  {
    id: 'notif-tg-ops',
    name: 'Ops Telegram Bot',
    type: 'telegram',
    providerPreset: null,
    targetSummary: 'Chat ID -100192837465',
    config: { chatId: '-100192837465' },
    isSystemMailer: false,
    isEnabled: true,
    lastTestedAt: 'Yesterday',
  },
  {
    id: 'notif-discord-deploys',
    name: 'Discord Deployments',
    type: 'discord',
    providerPreset: null,
    targetSummary: 'discord.com/api/webhooks/1289…',
    config: { webhookUrl: 'https://discord.com/api/webhooks/12894123/secret' },
    isSystemMailer: false,
    isEnabled: true,
    lastTestedAt: '3 days ago',
  },
  {
    id: 'notif-slack-alerts',
    name: 'Slack #infra-alerts',
    type: 'slack',
    providerPreset: null,
    targetSummary: 'hooks.slack.com/services/T04…',
    config: { webhookUrl: 'https://hooks.slack.com/services/T04/B09/secret' },
    isSystemMailer: false,
    isEnabled: false,
    lastTestedAt: null,
  },
];

let authProviders: AuthProviderItem[] = [
  {
    id: 'sso-google',
    driver: 'google',
    name: 'Google Workspace SSO',
    clientId: '491028374651-dockhub.apps.googleusercontent.com',
    hasClientSecret: true,
    discoveryUrl: null,
    callbackUrl: 'https://panel.dockhub.id/api/v1/auth/oauth/sso-google/callback',
    scopes: 'openid email profile',
    allowedDomains: ['dockhub.id', 'gmail.com'],
    allowAutoRegister: false,
    isEnabled: true,
  },
  {
    id: 'sso-github',
    driver: 'github',
    name: 'GitHub OAuth',
    clientId: 'Iv1.9f81a2b3c4d5e6f7',
    hasClientSecret: true,
    discoveryUrl: null,
    callbackUrl: 'https://panel.dockhub.id/api/v1/auth/oauth/sso-github/callback',
    scopes: 'read:user user:email',
    allowedDomains: [],
    allowAutoRegister: false,
    isEnabled: false,
  },
  {
    id: 'sso-oidc',
    driver: 'oidc',
    name: 'Authentik / Pocket ID',
    clientId: 'dockhub-control-plane',
    hasClientSecret: true,
    discoveryUrl: 'https://auth.dockhub.id/application/o/dockhub/.well-known/openid-configuration',
    callbackUrl: 'https://panel.dockhub.id/api/v1/auth/oauth/sso-oidc/callback',
    scopes: 'openid email profile groups',
    allowedDomains: ['dockhub.id'],
    allowAutoRegister: false,
    isEnabled: true,
  },
];

const permissions: PermissionGroup[] = [
  {
    group: 'Workspaces & Access',
    items: [
      'workspaces.manage',
      'users.read',
      'users.manage',
      'roles.read',
      'roles.manage',
      'audit_logs.read',
      'settings.manage',
    ],
  },
  { group: 'Servers & Nodes', items: ['nodes.read', 'nodes.manage', 'host.terminal'] },
  {
    group: 'Projects & Deployments',
    items: [
      'projects.read',
      'projects.manage',
      'deployments.trigger',
      'env_secrets.read',
      'env_secrets.manage',
    ],
  },
  {
    group: 'Containers & Storage',
    items: [
      'containers.read',
      'containers.operate',
      'containers.exec',
      'volumes.browse',
      'volumes.manage',
      'networks.manage',
      'images.manage',
      'registries.manage',
    ],
  },
  {
    group: 'Domains & Traefik',
    items: ['domains.read', 'domains.manage', 'traefik.config.manage'],
  },
  {
    group: 'Backups & Scheduler',
    items: ['backups.read', 'backups.manage', 'backups.restore', 'scheduler.manage'],
  },
];

const templates: TemplateCatalogItem[] = [
  {
    id: 'tpl-n8n',
    name: 'n8n',
    category: 'Automation',
    desc: 'Workflow automation with PostgreSQL & encrypted webhook secret',
  },
  {
    id: 'tpl-kuma',
    name: 'Uptime Kuma',
    category: 'Monitoring',
    desc: 'Self-hosted status pages and multi-protocol uptime monitors',
  },
  {
    id: 'tpl-minio',
    name: 'MinIO S3',
    category: 'Storage',
    desc: 'High-performance S3-compatible object storage over private mesh',
  },
  {
    id: 'tpl-plausible',
    name: 'Plausible Analytics',
    category: 'Analytics',
    desc: 'Privacy-friendly web analytics stack with ClickHouse & Postgres',
  },
  {
    id: 'tpl-gitea',
    name: 'Gitea',
    category: 'DevTools',
    desc: 'Lightweight self-hosted Git service compatible with Dockhub SSH keys',
  },
  {
    id: 'tpl-pocketbase',
    name: 'PocketBase',
    category: 'Backend',
    desc: 'Single-file SQLite realtime backend with automatic backup hint',
  },
];

const metricsByRange: Record<'1h' | '24h' | '7d', MetricPoint[]> = {
  '1h': [
    { time: '09:00', cpuPct: 24, ramPct: 38, diskPct: 58, netMbps: 14 },
    { time: '09:10', cpuPct: 29, ramPct: 39, diskPct: 58, netMbps: 22 },
    { time: '09:20', cpuPct: 48, ramPct: 44, diskPct: 58, netMbps: 61 },
    { time: '09:30', cpuPct: 31, ramPct: 41, diskPct: 58, netMbps: 28 },
    { time: '09:40', cpuPct: 27, ramPct: 40, diskPct: 58, netMbps: 19 },
    { time: '09:50', cpuPct: 33, ramPct: 40, diskPct: 58, netMbps: 25 },
  ],
  '24h': [
    { time: '00:00', cpuPct: 18, ramPct: 36, diskPct: 56, netMbps: 9 },
    { time: '04:00', cpuPct: 42, ramPct: 43, diskPct: 57, netMbps: 84 },
    { time: '08:00', cpuPct: 29, ramPct: 39, diskPct: 57, netMbps: 31 },
    { time: '12:00', cpuPct: 37, ramPct: 42, diskPct: 58, netMbps: 44 },
    { time: '16:00', cpuPct: 34, ramPct: 41, diskPct: 58, netMbps: 38 },
    { time: '20:00', cpuPct: 26, ramPct: 40, diskPct: 58, netMbps: 21 },
  ],
  '7d': [
    { time: 'Mon', cpuPct: 26, ramPct: 35, diskPct: 52, netMbps: 24 },
    { time: 'Tue', cpuPct: 31, ramPct: 37, diskPct: 53, netMbps: 30 },
    { time: 'Wed', cpuPct: 28, ramPct: 38, diskPct: 54, netMbps: 27 },
    { time: 'Thu', cpuPct: 39, ramPct: 41, diskPct: 56, netMbps: 49 },
    { time: 'Fri', cpuPct: 35, ramPct: 40, diskPct: 57, netMbps: 36 },
    { time: 'Sat', cpuPct: 22, ramPct: 38, diskPct: 58, netMbps: 17 },
    { time: 'Sun', cpuPct: 28, ramPct: 40, diskPct: 58, netMbps: 23 },
  ],
};

let mockSudoExpiresAt = 0;

export const mockApiClient: DockhubApiClient = {
  async login(input) {
    if (!input.email.trim() || !input.password.trim()) {
      throw new Error('Email and password are required.');
    }
    return { requiresTwoFactor: false, user: { ...currentUser }, token: 'mock-token' };
  },
  async exchangeOAuthCode() {
    return { requiresTwoFactor: false, user: { ...currentUser }, token: 'mock-oauth-token' };
  },
  async logout() {
    mockSudoExpiresAt = 0;
  },
  async forgotPassword() {
    return {
      message: 'If an account matches that email, a password reset link has been sent.',
    };
  },
  async listPublicAuthProviders() {
    return authProviders
      .filter((p) => p.isEnabled)
      .map((p) => ({
        id: p.id,
        driver: p.driver,
        name: p.name,
        redirectUrl: `/api/v1/auth/oauth/${p.id}/redirect`,
      }));
  },
  async getSudoStatus() {
    const remainingSeconds = Math.max(0, Math.ceil((mockSudoExpiresAt - Date.now()) / 1000));
    return { active: remainingSeconds > 0, remainingSeconds };
  },
  async confirmSudo(input) {
    if (!input.password && !input.totpCode) {
      throw new Error('Password or 2FA code is required.');
    }
    mockSudoExpiresAt = Date.now() + 15 * 60 * 1000;
    return { active: true, remainingSeconds: 900 };
  },
  async lockSudo() {
    mockSudoExpiresAt = 0;
    return { active: false, remainingSeconds: 0 };
  },

  async getCurrentUser() {
    return { ...currentUser };
  },
  async updateCurrentProfile(input) {
    const initials = input.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('');
    currentUser = {
      ...currentUser,
      name: input.name,
      email: input.email,
      avatarUrl: input.avatarUrl,
      initials: initials || currentUser.initials,
    };
    return { ...currentUser };
  },
  async changePassword() {
    return undefined;
  },
  async switchWorkspace(workspaceId) {
    currentUser = { ...currentUser, activeWorkspaceId: workspaceId };
    return { ...currentUser };
  },
  async createWorkspace(input) {
    const slug =
      input.slug?.trim() ||
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `ws-${Date.now()}`;
    const ws = { id: `ws-${Date.now()}`, name: input.name.trim(), slug, role: 'Owner' };
    currentUser = { ...currentUser, workspaces: [...currentUser.workspaces, ws] };
    return ws;
  },
  async updateWorkspace(id, input) {
    const existing = currentUser.workspaces.find((w) => w.id === id);
    if (!existing) throw new Error('Workspace not found');
    const updated = {
      ...existing,
      name: input.name.trim(),
      slug: input.slug?.trim() || existing.slug,
    };
    currentUser = {
      ...currentUser,
      workspaces: currentUser.workspaces.map((w) => (w.id === id ? updated : w)),
    };
    return updated;
  },
  async deleteWorkspace(id) {
    if (currentUser.workspaces.length <= 1) {
      throw new Error('Cannot delete your last remaining workspace.');
    }
    const next = currentUser.workspaces.filter((w) => w.id !== id);
    currentUser = {
      ...currentUser,
      workspaces: next,
      activeWorkspaceId:
        currentUser.activeWorkspaceId === id ? (next[0]?.id ?? '') : currentUser.activeWorkspaceId,
    };
  },
  async setupTwoFactor() {
    return {
      secret: 'JBSWY3DPEHPK3PXP',
      provisioningUri: `otpauth://totp/Dockhub:${encodeURIComponent(currentUser.email)}?secret=JBSWY3DPEHPK3PXP&issuer=Dockhub`,
    };
  },
  async confirmTwoFactor() {
    currentUser = { ...currentUser, twoFactorEnabled: true };
    return { twoFactorEnabled: true };
  },
  async disableTwoFactor() {
    currentUser = { ...currentUser, twoFactorEnabled: false };
    return { twoFactorEnabled: false };
  },
  async listUserIdentities() {
    return { data: [], hasPassword: true };
  },
  async startSsoLink(providerId) {
    return { authorizationUrl: `/profile?sso_linked=${encodeURIComponent(providerId)}` };
  },
  async unlinkUserIdentity() {
    return undefined;
  },
  async listApiTokens() {
    return [...apiTokens];
  },
  async createApiToken(name) {
    const suffix = Math.random().toString(16).slice(2, 10);
    const plainTextToken = `dh_pat_${suffix}_${Math.random().toString(16).slice(2, 14)}`;
    const item: ApiTokenItem = {
      id: `pat-${Date.now()}`,
      name,
      prefix: `dh_${suffix}`,
      lastUsedAt: 'Never',
      createdAt: 'Just now',
    };
    apiTokens = [item, ...apiTokens];
    return { ...item, plainTextToken };
  },
  async revokeApiToken(id) {
    apiTokens = apiTokens.filter((t) => t.id !== id);
  },

  async listUsers() {
    return [...users];
  },
  async createUser(input) {
    const item: UserAccountItem = {
      id: `usr-${Date.now()}`,
      name: input.name,
      email: input.email,
      role: input.role,
      isSuperAdmin: input.isSuperAdmin,
      twoFactorEnabled: false,
      status: 'active',
      lastLoginAt: 'Never',
    };
    users = [item, ...users];
    return item;
  },
  async updateUser(id, input) {
    let updated: UserAccountItem | undefined;
    users = users.map((u) => {
      if (u.id === id) {
        updated = {
          ...u,
          name: input.name,
          email: input.email,
          role: input.role,
          isSuperAdmin: input.isSuperAdmin,
        };
        return updated;
      }
      return u;
    });
    if (!updated) throw new Error('User not found');
    return updated;
  },
  async deleteUser(id) {
    users = users.filter((u) => u.id !== id);
  },

  async listRoles() {
    return roles.map((r) => ({
      ...r,
      membersCount: users.filter((u) => u.role === r.name).length,
    }));
  },
  async createRole(input) {
    const slug = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const item: RoleItem = {
      id: `role-${Date.now()}`,
      name: input.name,
      slug,
      description: input.description,
      isSystem: false,
      permissions: input.permissions,
      membersCount: 0,
    };
    roles = [...roles, item];
    return item;
  },
  async updateRole(id, input) {
    let updated: RoleItem | undefined;
    roles = roles.map((r) => {
      if (r.id === id) {
        updated = {
          ...r,
          name: input.name,
          slug: input.name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-'),
          description: input.description,
          permissions: input.permissions,
        };
        return updated;
      }
      return r;
    });
    if (!updated) throw new Error('Role not found');
    return updated;
  },
  async deleteRole(id) {
    roles = roles.filter((r) => r.id !== id || r.isSystem);
  },

  async listNotificationChannels() {
    return [...notificationChannels];
  },
  async createNotificationChannel(input) {
    const item: NotificationChannelItem = {
      id: `notif-${Date.now()}`,
      ...input,
      lastTestedAt: null,
    };
    notificationChannels = [item, ...notificationChannels];
    return item;
  },
  async updateNotificationChannel(id, input) {
    let updated: NotificationChannelItem | undefined;
    notificationChannels = notificationChannels.map((c) => {
      if (c.id === id) {
        updated = { ...c, ...input };
        return updated;
      }
      return c;
    });
    if (!updated) throw new Error('Notification channel not found');
    return updated;
  },
  async deleteNotificationChannel(id) {
    notificationChannels = notificationChannels.filter((c) => c.id !== id);
  },
  async testNotificationChannel(id, recipientEmail) {
    let targetName = 'Channel';
    notificationChannels = notificationChannels.map((c) => {
      if (c.id === id) {
        targetName = c.name;
        return { ...c, lastTestedAt: 'Just now' };
      }
      return c;
    });
    const to = recipientEmail || currentUser.email;
    return {
      ok: true,
      recipient: to,
      message: `Test notification delivered via ${targetName} to ${to}.`,
    };
  },
  async testSmtpDraft(input) {
    const to = input.recipientEmail || currentUser.email;
    return {
      ok: true,
      recipient: to,
      message: `Delivered test email via ${input.host}:${input.port} to ${to}.`,
    };
  },

  async listAuthProviders() {
    return [...authProviders];
  },
  async createAuthProvider(input) {
    const id = `sso-${Date.now()}`;
    const item: AuthProviderItem = {
      id,
      driver: input.driver,
      name: input.name,
      clientId: input.clientId,
      hasClientSecret: Boolean(input.clientSecret),
      discoveryUrl: input.discoveryUrl,
      callbackUrl: `https://panel.dockhub.id/api/v1/auth/oauth/${id}/callback`,
      scopes: input.scopes,
      allowedDomains: input.allowedDomains,
      allowAutoRegister: input.allowAutoRegister,
      isEnabled: input.isEnabled,
    };
    authProviders = [...authProviders, item];
    return item;
  },
  async updateAuthProvider(id, input) {
    let updated: AuthProviderItem | undefined;
    authProviders = authProviders.map((p) => {
      if (p.id === id) {
        updated = {
          ...p,
          driver: input.driver,
          name: input.name,
          clientId: input.clientId,
          hasClientSecret: input.clientSecret ? true : p.hasClientSecret,
          discoveryUrl: input.discoveryUrl,
          scopes: input.scopes,
          allowedDomains: input.allowedDomains,
          allowAutoRegister: input.allowAutoRegister,
          isEnabled: input.isEnabled,
        };
        return updated;
      }
      return p;
    });
    if (!updated) throw new Error('Auth provider not found');
    return updated;
  },
  async deleteAuthProvider(id) {
    authProviders = authProviders.filter((p) => p.id !== id);
  },

  async listNodes() {
    return [...nodes];
  },
  async createNodeEnrollmentToken(input) {
    const token = `dhenr_${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
    return {
      id: `tok-${Date.now()}`,
      token,
      installCommand: `curl -fsSL https://panel.dockhub.id/install-agent.sh | sudo sh -s -- --mesh=${input.meshProvider} --roles=${input.roles.join(',')} --max-builds=${input.maxConcurrentBuilds} --token=${token}`,
      meshProvider: input.meshProvider,
      presetRoles: input.roles,
      presetMaxConcurrentBuilds: input.maxConcurrentBuilds,
      reusable: input.reusable,
      expiresAt: 'In 15 minutes',
    };
  },
  async updateNode(id, input) {
    let updated: NodeItem | undefined;
    nodes = nodes.map((n) => {
      if (n.id !== id) return n;
      updated = {
        ...n,
        name: input.name ?? n.name,
        roles: input.roles ?? n.roles,
        maxConcurrentBuilds: input.maxConcurrentBuilds ?? n.maxConcurrentBuilds,
        enableDirectEdge: input.enableDirectEdge ?? n.enableDirectEdge,
        labels: input.labels ?? n.labels,
      };
      return updated;
    });
    if (!updated) throw new Error('Node not found');
    return updated;
  },
  async removeNode(id) {
    nodes = nodes.filter((n) => n.id !== id);
  },
  async upgradeNodeAgent(id) {
    const target = nodes.find((n) => n.id === id);
    return {
      status: 'upgrading',
      nodeId: id,
      previousVersion: target?.agentVersion ?? 'v1.0.0',
      targetVersion: '0.2.0-mock',
      sha256: '0'.repeat(64),
    };
  },
  async getGeneralSettings() {
    return {
      instanceName: 'Dockhub',
      panelUrl: 'https://panel.example.com',
      hubMeshAddr: '100.64.0.1:9443',
      defaultMeshProvider: 'tailscale',
      timezone: 'UTC',
      syncTraefikPanelConfig: true,
      canManage: true,
      hubCertificate: {
        certLoaded: true,
        sanIps: ['127.0.0.1', '100.64.0.1'],
        sanDns: ['localhost', 'hub'],
        configuredHost: '100.64.0.1',
        hubIpCovered: true,
      },
      latestAgentRelease: {
        version: '0.2.0-mock',
        commit: 'mock123',
        builtAt: new Date().toISOString(),
        architectures: ['amd64', 'arm64'],
      },
    };
  },
  async updateGeneralSettings(input) {
    return {
      ...input,
      canManage: true,
      traefikSynced: input.syncTraefikPanelConfig,
      hubCertificate: {
        certLoaded: true,
        sanIps: ['127.0.0.1', '100.64.0.1'],
        sanDns: ['localhost', 'hub'],
        configuredHost: input.hubMeshAddr.split(':')[0] ?? '',
        hubIpCovered: true,
      },
      latestAgentRelease: null,
    };
  },

  async listProjects() {
    return projects.map((p) => ({
      ...p,
      environments: [...p.environments],
      appsCount: applications.filter((a) => a.projectSlug === p.slug).length,
    }));
  },
  async createProject(input) {
    const slug =
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `project-${Date.now()}`;
    const envName =
      input.environment
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-') || 'production';
    const item: ProjectItem = {
      slug,
      name: input.name,
      description: input.description,
      environments: [{ id: `env-${Date.now()}`, name: envName }],
      appsCount: 0,
      stacksCount: 0,
      status: 'healthy',
    };
    projects = [item, ...projects];
    return item;
  },
  async updateProject(slug, input) {
    let updated: ProjectItem | undefined;
    projects = projects.map((p) => {
      if (p.slug !== slug) return p;
      updated = { ...p, name: input.name.trim(), description: input.description.trim() };
      return updated;
    });
    if (!updated) throw new Error('Project not found');
    return updated;
  },
  async addProjectEnvironment(slug, name) {
    const cleaned = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleaned) throw new Error('Environment name is required');
    let updated: ProjectItem | undefined;
    projects = projects.map((p) => {
      if (p.slug !== slug) return p;
      if (p.environments.some((e) => e.name.toLowerCase() === cleaned)) {
        throw new Error(`Environment "${cleaned}" already exists in this project.`);
      }
      updated = {
        ...p,
        environments: [...p.environments, { id: `env-${Date.now()}`, name: cleaned }],
      };
      return updated;
    });
    if (!updated) throw new Error('Project not found');
    return updated;
  },
  async renameProjectEnvironment(slug, envId, newName) {
    const cleaned = newName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleaned) throw new Error('Environment name is required');
    let updated: ProjectItem | undefined;
    projects = projects.map((p) => {
      if (p.slug !== slug) return p;
      if (p.environments.some((e) => e.id !== envId && e.name.toLowerCase() === cleaned)) {
        throw new Error(`Environment "${cleaned}" already exists in this project.`);
      }
      // Only rename the environment label — existing apps & deployment records remain untouched
      updated = {
        ...p,
        environments: p.environments.map((e) => (e.id === envId ? { ...e, name: cleaned } : e)),
      };
      return updated;
    });
    if (!updated) throw new Error('Project not found');
    return updated;
  },
  async deleteProjectEnvironment(slug, envId) {
    let updated: ProjectItem | undefined;
    projects = projects.map((p) => {
      if (p.slug !== slug) return p;
      if (p.environments.length <= 1) {
        throw new Error('A project must keep at least one environment.');
      }
      updated = {
        ...p,
        environments: p.environments.filter((e) => e.id !== envId),
      };
      return updated;
    });
    if (!updated) throw new Error('Project not found');
    applications = applications.filter(
      (a) => !(a.projectSlug === slug && a.environmentId === envId),
    );
    return updated;
  },
  async deleteProject(slug) {
    projects = projects.filter((p) => p.slug !== slug);
    applications = applications.filter((a) => a.projectSlug !== slug);
    domains = domains.filter((d) => d.projectSlug !== slug);
  },

  async listGitRepositories(connectionId) {
    return connectionId
      ? gitRepositories.filter((r) => r.connectionId === connectionId)
      : [...gitRepositories];
  },

  async listApplications(projectSlug) {
    return projectSlug
      ? applications.filter((a) => a.projectSlug === projectSlug)
      : [...applications];
  },
  async createApplication(input) {
    const id = `app-${Date.now()}`;
    const port = input.exposedPort ?? 8080;
    const isCompose = input.sourceType === 'compose';
    const app: ApplicationItem = {
      id,
      projectSlug: input.projectSlug,
      environmentId: input.environmentId,
      environment: input.environment,
      name: input.name,
      hostname: isCompose ? '' : `${input.name}.dockhub.id`,
      nodeName: input.nodeName,
      buildNodeName: input.sourceType === 'git' ? 'home-builder' : input.nodeName,
      sourceType: input.sourceType,
      gitConnectionId: input.gitConnectionId,
      repo: input.repo,
      branch: input.branch || 'main',
      isMonorepo: Boolean(input.isMonorepo),
      rootDirectory: input.rootDirectory || '/',
      useRepoRootContext: Boolean(input.useRepoRootContext),
      watchPaths: input.watchPaths ?? [],
      buildType: input.buildType,
      phpRuntime: input.phpRuntime,
      dockerfilePath: input.dockerfilePath,
      composeFilePath: input.composeFilePath,
      composeYaml: input.composeYaml,
      registryId: input.registryId,
      exposedPort: port,
      services: isCompose
        ? [{ name: 'app', image: 'compose-service', port: 'mesh-auto', status: 'pending' }]
        : undefined,
      containerNames: [],
      customEnvText: '',
      availableAtBuildTime: false,
      injectedEnvText: [
        `DOCKHUB_PROJECT=${input.projectSlug}`,
        `DOCKHUB_ENV=${input.environment}`,
        `DOCKHUB_APP=${input.name}`,
        `PORT=${port}`,
      ].join('\n'),
      advanced: {
        pushToDeploy: input.sourceType === 'git',
        namespaceContainerNames: false,
        deployHookUrl: `https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_${Date.now().toString(36)}`,
        healthCheckPath: input.buildType === 'laravel_preset' ? '/up' : '',
        healthCheckIntervalSec: 15,
        healthCheckTimeoutSec: 3,
        healthCheckRetries: 3,
        customBuildCommand: '',
        customDeployCommand:
          input.buildType === 'laravel_preset' ? 'php artisan migrate --force' : '',
        customStartCommand: '',
        customPostDeployCommand: '',
        postDeployWebhooks: [],
      },
      releaseCommand:
        input.buildType === 'laravel_preset' ? 'php artisan migrate --force' : undefined,
      maxRetainedReleases: 3,
      // Explicitly created in pending state — never auto-deployed on create
      status: 'pending',
      boundEndpoint: 'pending-deploy',
      processes: isCompose
        ? []
        : [
            {
              id: `proc-${Date.now()}`,
              type: 'web',
              name: 'web',
              command: input.buildType === 'laravel_preset' ? 'frankenphp run' : 'npm start',
              replicas: 1,
              planName: 'Small (0.5 vCPU / 512 MB)',
              status: 'pending',
              cpuPct: 0,
              ramMb: 0,
              ramLimitMb: 512,
            },
          ],
    };
    applications = [app, ...applications];
    projects = projects.map((p) =>
      p.slug === input.projectSlug ? { ...p, appsCount: p.appsCount + 1 } : p,
    );
    return app;
  },
  async updateApplication(id, input) {
    let updated: ApplicationItem | undefined;
    applications = applications.map((app) => {
      if (app.id !== id) return app;
      updated = {
        ...app,
        ...input,
        advanced: input.advanced ? { ...app.advanced, ...input.advanced } : app.advanced,
      };
      return updated;
    });
    if (!updated) throw new Error('Application not found');
    return updated;
  },
  async deleteApplication(id) {
    const target = applications.find((a) => a.id === id);
    applications = applications.filter((a) => a.id !== id);
    if (target) {
      projects = projects.map((p) =>
        p.slug === target.projectSlug ? { ...p, appsCount: Math.max(0, p.appsCount - 1) } : p,
      );
      domains = domains.filter((d) => d.appId !== id);
    }
  },
  async triggerApplicationDeploy(id) {
    const app = applications.find((a) => a.id === id);
    if (!app) throw new Error('Application not found');
    const sha = Math.random().toString(16).slice(2, 9);
    const dep: DeploymentItem = {
      id: `dep-${Date.now()}`,
      projectSlug: app.projectSlug,
      environmentId: app.environmentId,
      appId: app.id,
      appName: app.name,
      environment: app.environment,
      commitSha: app.sourceType === 'git' ? sha : 'latest',
      commitMessage:
        app.sourceType === 'compose'
          ? 'Manual Compose stack deployment'
          : app.sourceType === 'image'
            ? `Deploy prebuilt image ${app.repo}`
            : `Manual deployment from ${app.branch}`,
      buildNode: app.buildNodeName,
      targetNode: app.nodeName,
      trigger: 'manual',
      status: 'running',
      duration: '28s',
      isPinned: false,
      isActive: true,
      createdAt: 'Just now',
      logs: [
        `[Now] Preparing ${app.name} (${app.sourceType}) on ${app.nodeName}`,
        '[Now] Pulling image & injecting encrypted environment variables (secrets redacted)',
        `[Now] Health check ${app.advanced.healthCheckPath || 'container status'} passed`,
        '[Now] Live traffic switched cleanly — deployment active',
      ],
    };
    deployments = [
      dep,
      ...deployments.map((d) =>
        d.appId === app.id || d.appName === app.name
          ? {
              ...d,
              isActive: false,
              status: d.status === 'running' ? ('superseded' as const) : d.status,
            }
          : d,
      ),
    ];
    applications = applications.map((a) =>
      a.id === id
        ? {
            ...a,
            status: 'healthy',
            boundEndpoint:
              a.boundEndpoint === 'pending-deploy' ? '100.64.0.2:31108' : a.boundEndpoint,
            processes: a.processes.map((p) => ({ ...p, status: 'healthy' })),
          }
        : a,
    );
    return dep;
  },
  async discoverApplicationEnv(id) {
    const app = applications.find((a) => a.id === id);
    const configured = new Set(
      (app?.customEnvText ?? '')
        .split('\n')
        .map((l) => l.split('=')[0]?.trim())
        .filter(Boolean),
    );
    return {
      data: [
        {
          key: 'APP_ENV',
          defaultValue: 'production',
          required: false,
          source: '.env.example',
          configured: configured.has('APP_ENV'),
        },
        {
          key: 'DATABASE_URL',
          defaultValue: null,
          required: true,
          source: 'docker-compose.yml',
          configured: configured.has('DATABASE_URL'),
        },
      ],
      sources: ['.env.example', 'docker-compose.yml'],
      note: null,
    };
  },
  async regenerateDeployHook(id) {
    let updated: ApplicationItem | undefined;
    applications = applications.map((a) => {
      if (a.id !== id) return a;
      updated = {
        ...a,
        advanced: {
          ...a.advanced,
          deployHookUrl: `https://panel.dockhub.id/api/v1/hooks/deploy/dh_hk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        },
      };
      return updated;
    });
    if (!updated) throw new Error('Application not found');
    return updated;
  },
  async listStacks(projectSlug) {
    return projectSlug ? stacks.filter((s) => s.projectSlug === projectSlug) : [...stacks];
  },
  async createStack(input) {
    const stack: StackItem = {
      id: `stack-${Date.now()}`,
      projectSlug: input.projectSlug,
      environment: input.environment,
      name: input.name,
      nodeName: input.nodeName,
      sourceType: 'inline',
      composeYaml: input.composeYaml,
      status: 'deploying',
      services: [{ name: 'app', image: 'compose-service', port: 'mesh-auto', status: 'deploying' }],
    };
    stacks = [stack, ...stacks];
    projects = projects.map((p) =>
      p.slug === input.projectSlug ? { ...p, stacksCount: p.stacksCount + 1 } : p,
    );
    return stack;
  },
  async updateStackYaml(stackId, composeYaml) {
    let updated: StackItem | undefined;
    stacks = stacks.map((s) => {
      if (s.id === stackId) {
        updated = { ...s, composeYaml };
        return updated;
      }
      return s;
    });
    if (!updated) throw new Error('Stack not found');
    return updated;
  },

  async listDeployments() {
    return [...deployments];
  },
  async toggleDeploymentPin(id) {
    let updated: DeploymentItem | undefined;
    deployments = deployments.map((d) => {
      if (d.id === id) {
        updated = { ...d, isPinned: !d.isPinned };
        return updated;
      }
      return d;
    });
    if (!updated) throw new Error('Deployment not found');
    return updated;
  },
  async rollbackDeployment(id) {
    const target = deployments.find((d) => d.id === id);
    if (!target) throw new Error('Deployment not found');
    if (
      target.status === 'failed' ||
      target.status === 'queued' ||
      target.status === 'building' ||
      target.status === 'deploying'
    ) {
      throw new Error('Cannot rollback to a failed or in-progress deployment.');
    }
    deployments = deployments.map((d) =>
      d.appName === target.appName
        ? {
            ...d,
            isActive: d.id === id,
            status: d.id === id ? 'running' : d.status === 'running' ? 'superseded' : d.status,
          }
        : d,
    );
    return { ...target, isActive: true, status: 'running' };
  },

  async listContainers() {
    return [...containers];
  },
  async adoptContainer(id) {
    let updated: ContainerItem | undefined;
    containers = containers.map((c) => {
      if (c.id === id) {
        updated = { ...c, managed: true, managedOwner: 'Adopted / internal-ops', state: 'running' };
        return updated;
      }
      return c;
    });
    if (!updated) throw new Error('Container not found');
    return updated;
  },
  async resizeContainer(id, plan) {
    let updated: ContainerItem | undefined;
    containers = containers.map((c) => {
      if (c.id === id) {
        updated = {
          ...c,
          planName: plan.isUnlimited ? 'Unlimited' : `${plan.name} (${plan.cpu} / ${plan.ram})`,
          memLimitMb: plan.ramMb ?? 0,
        };
        return updated;
      }
      return c;
    });
    if (!updated) throw new Error('Container not found');
    return updated;
  },
  async updateContainer(id, input) {
    let updated: ContainerItem | undefined;
    containers = containers.map((c) => {
      if (c.id !== id) return c;
      updated = {
        ...c,
        name: input.name,
        restartPolicy: input.restartPolicy,
        envPreview: input.envPreview,
        labels: input.labels,
        ...(input.plan
          ? {
              planName: input.plan.isUnlimited
                ? 'Unlimited'
                : `${input.plan.name} (${input.plan.cpu} / ${input.plan.ram})`,
              memLimitMb: input.plan.ramMb ?? 0,
            }
          : {}),
      };
      return updated;
    });
    if (!updated) throw new Error('Container not found');
    return updated;
  },
  async containerAction(id, action) {
    if (action === 'remove') {
      containers = containers.filter((c) => c.id !== id);
      return;
    }
    containers = containers.map((c) => {
      if (c.id !== id) return c;
      if (action === 'stop') return { ...c, state: 'stopped', cpuPct: 0, memMb: 0 };
      if (action === 'pause') return { ...c, state: 'paused', cpuPct: 0 };
      if (action === 'unpause') return { ...c, state: 'running', cpuPct: c.cpuPct || 2.8 };
      if (action === 'start' || action === 'restart')
        return { ...c, state: 'running', cpuPct: c.cpuPct || 3.2, memMb: c.memMb || 96 };
      return c;
    });
  },

  async listImages() {
    return [...images];
  },
  async pullImage(input) {
    const [repoPart, tagPart] = input.imageRef.includes(':')
      ? [
          input.imageRef.slice(0, input.imageRef.lastIndexOf(':')),
          input.imageRef.slice(input.imageRef.lastIndexOf(':') + 1),
        ]
      : [input.imageRef, 'latest'];
    const shortHash = Math.random().toString(16).slice(2, 14);
    const item: ImageItem = {
      id: `img-${Date.now()}`,
      shortId: `sha256:${shortHash}`,
      repository: repoPart,
      tag: tagPart || 'latest',
      digest: `sha256:${shortHash}0000000000000000000000000000000000000000000000000000`,
      nodeName: input.nodeName,
      sizeMb: 128,
      architecture: input.nodeName === 'home-builder' ? 'arm64' : 'amd64',
      createdAt: 'Just now',
      inUse: false,
      dangling: false,
      usedByContainers: [],
      registrySource: input.registrySource || 'Docker Hub',
      exposedPorts: [],
      layersCount: 8,
    };
    images = [item, ...images];
    return item;
  },
  async deleteImage(id) {
    images = images.filter((img) => img.id !== id);
  },
  async pruneImages(nodeName) {
    const removable = images.filter(
      (img) => !img.inUse && (!nodeName || nodeName === 'all' || img.nodeName === nodeName),
    );
    const reclaimedMb = removable.reduce((sum, img) => sum + img.sizeMb, 0);
    const removableIds = new Set(removable.map((img) => img.id));
    images = images.filter((img) => !removableIds.has(img.id));
    return { removedCount: removable.length, reclaimedMb };
  },

  async listVolumes() {
    return [...volumes];
  },
  async createVolume(input) {
    const item: VolumeItem = {
      id: `vol-${Date.now()}`,
      name: input.name,
      nodeName: input.nodeName,
      driver: input.driver,
      sizeMb: 0,
      inUse: false,
      attachedContainers: [],
      backupEnabled: false,
    };
    volumes = [item, ...volumes];
    volumeFilesStore[item.id] = [];
    return item;
  },
  async deleteVolume(id) {
    volumes = volumes.filter((v) => v.id !== id);
    delete volumeFilesStore[id];
  },
  async pruneVolumes(nodeName) {
    const removable = volumes.filter(
      (v) => !v.inUse && (!nodeName || nodeName === 'all' || v.nodeName === nodeName),
    );
    const reclaimedMb = removable.reduce((sum, v) => sum + v.sizeMb, 0);
    const ids = new Set(removable.map((v) => v.id));
    volumes = volumes.filter((v) => !ids.has(v.id));
    for (const id of ids) {
      delete volumeFilesStore[id];
    }
    return { removedCount: removable.length, reclaimedMb };
  },
  async listVolumeFiles(volumeId) {
    return [...(volumeFilesStore[volumeId] ?? [])];
  },
  async mutateVolumeFile(volumeId, input) {
    const list = volumeFilesStore[volumeId] ?? [];
    if (input.action === 'mkdir' && input.name) {
      volumeFilesStore[volumeId] = [
        {
          id: `vf-${Date.now()}`,
          name: input.name,
          path: `/${input.name}`,
          kind: 'dir',
          sizeLabel: '—',
          permissions: 'drwxr-xr-x',
          modifiedAt: 'Just now',
        },
        ...list,
      ];
    } else if (input.action === 'upload' && input.name) {
      volumeFilesStore[volumeId] = [
        {
          id: `vf-${Date.now()}`,
          name: input.name,
          path: `/${input.name}`,
          kind: 'file',
          sizeLabel: '24.0 KB',
          permissions: '-rw-r--r--',
          modifiedAt: 'Just now',
        },
        ...list,
      ];
    } else if (input.action === 'rename' && input.newName) {
      volumeFilesStore[volumeId] = list.map((f) =>
        f.path === input.path
          ? {
              ...f,
              name: input.newName ?? f.name,
              path: `/${input.newName ?? f.name}`,
              modifiedAt: 'Just now',
            }
          : f,
      );
    } else if (input.action === 'delete') {
      volumeFilesStore[volumeId] = list.filter((f) => f.path !== input.path);
    }
  },

  async listNetworks() {
    return [...networks];
  },
  async createNetwork(input) {
    const item: NetworkItem = {
      id: `net-${Date.now()}`,
      ...input,
      managed: false,
      inUse: false,
      attachedContainers: [],
    };
    networks = [item, ...networks];
    return item;
  },
  async deleteNetwork(id) {
    networks = networks.filter((n) => n.id !== id);
  },
  async attachNetworkContainer(networkId, containerName) {
    let updated: NetworkItem | undefined;
    networks = networks.map((n) => {
      if (n.id !== networkId) return n;
      const next = n.attachedContainers.includes(containerName)
        ? n.attachedContainers
        : [...n.attachedContainers, containerName];
      updated = { ...n, attachedContainers: next, inUse: next.length > 0 };
      return updated;
    });
    if (!updated) throw new Error('Network not found');
    return updated;
  },
  async detachNetworkContainer(networkId, containerName) {
    let updated: NetworkItem | undefined;
    networks = networks.map((n) => {
      if (n.id !== networkId) return n;
      const next = n.attachedContainers.filter((c) => c !== containerName);
      updated = { ...n, attachedContainers: next, inUse: next.length > 0 };
      return updated;
    });
    if (!updated) throw new Error('Network not found');
    return updated;
  },

  async listDomains() {
    return [...domains];
  },
  async createDomain(input) {
    const item: DomainItem = {
      id: `dom-${Date.now()}`,
      ...input,
      dnsStatus: 'verified',
      sslStatus: 'ssl_active',
      expiresAt: '2027-03-09',
    };
    domains = [item, ...domains];
    return item;
  },
  async updateDomain(id, input) {
    let updated: DomainItem | undefined;
    domains = domains.map((d) => {
      if (d.id === id) {
        updated = { ...d, ...input };
        return updated;
      }
      return d;
    });
    if (!updated) throw new Error('Domain not found');
    return updated;
  },
  async deleteDomain(id) {
    domains = domains.filter((d) => d.id !== id);
  },

  async listClusterDomains() {
    return [...clusterDomains];
  },
  async createClusterDomain(input) {
    if (input.isDefault) {
      clusterDomains = clusterDomains.map((c) => ({ ...c, isDefault: false }));
    }
    const item: ClusterDomainItem = {
      id: `cdom-${Date.now()}`,
      baseDomain: input.baseDomain.replace(/^\*\./, '').trim(),
      isWildcard: input.isWildcard,
      dnsProvider: input.dnsProvider,
      zoneId: input.zoneId.trim(),
      sslStatus: input.dnsProvider === 'manual' ? 'pending' : 'ssl_active',
      sslExpiresAt: input.dnsProvider === 'manual' ? 'Pending DNS' : '2027-03-11',
      isDefault: input.isDefault || clusterDomains.length === 0,
      lastVerifiedAt: 'Just now',
    };
    clusterDomains = [item, ...clusterDomains];
    return item;
  },
  async updateClusterDomain(id, input) {
    if (input.isDefault) {
      clusterDomains = clusterDomains.map((c) => ({ ...c, isDefault: c.id === id }));
    }
    let updated: ClusterDomainItem | undefined;
    clusterDomains = clusterDomains.map((c) => {
      if (c.id === id) {
        updated = {
          ...c,
          baseDomain: input.baseDomain.replace(/^\*\./, '').trim(),
          isWildcard: input.isWildcard,
          dnsProvider: input.dnsProvider,
          zoneId: input.zoneId.trim(),
          isDefault: input.isDefault,
        };
        return updated;
      }
      return c;
    });
    if (!updated) throw new Error('Cluster domain not found');
    return updated;
  },
  async deleteClusterDomain(id) {
    clusterDomains = clusterDomains.filter((c) => c.id !== id);
  },
  async verifyClusterDomain(id) {
    const found = clusterDomains.find((c) => c.id === id);
    if (!found) throw new Error('Cluster domain not found');
    clusterDomains = clusterDomains.map((c) =>
      c.id === id ? { ...c, sslStatus: 'ssl_active', lastVerifiedAt: 'Just now' } : c,
    );
    return {
      ok: true,
      message: `${found.isWildcard ? `*.${found.baseDomain}` : found.baseDomain} DNS & wildcard certificate verified.`,
    };
  },

  async listTraefikMiddlewares() {
    const managed = traefikMiddlewares.map((mw) => ({
      ...mw,
      usedByCount: domains.filter((d) => d.middlewares.includes(mw.traefikRef)).length,
    }));

    const discoveredCustom: TraefikMiddlewareItem[] = parseCustomMiddlewaresFromYaml(
      traefikConfig.customDynamicYaml,
    ).map((parsed) => ({
      id: `custom-mw-${parsed.name}`,
      name: parsed.name,
      traefikRef: parsed.traefikRef,
      source: 'custom_file',
      type: 'headers_cors',
      customDirective: parsed.directive || 'custom',
      configSummary: parsed.summary,
      config: {},
      isSystem: false,
      usedByCount: domains.filter((d) => d.middlewares.includes(parsed.traefikRef)).length,
    }));

    return [...managed, ...discoveredCustom];
  },
  async createTraefikMiddleware(input) {
    const slug = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-');
    const resolvedName = slug || `custom-mw-${Date.now()}`;
    const item: TraefikMiddlewareItem = {
      id: `mw-${Date.now()}`,
      name: resolvedName,
      traefikRef: resolvedName,
      source: 'managed',
      type: input.type,
      config: { ...input.config },
      configSummary: summarizeMiddleware(input.type, input.config),
      isSystem: false,
      usedByCount: 0,
    };
    traefikMiddlewares = [...traefikMiddlewares, item];
    return item;
  },
  async updateTraefikMiddleware(id, input) {
    const prev = traefikMiddlewares.find((m) => m.id === id);
    if (!prev) throw new Error('Middleware not found');
    const nextName = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-');
    let updated: TraefikMiddlewareItem | undefined;
    traefikMiddlewares = traefikMiddlewares.map((m) => {
      if (m.id === id) {
        const finalName = nextName || m.name;
        updated = {
          ...m,
          name: finalName,
          traefikRef: finalName,
          type: input.type,
          config: { ...input.config },
          configSummary: summarizeMiddleware(input.type, input.config),
        };
        return updated;
      }
      return m;
    });
    if (prev.traefikRef !== nextName && nextName) {
      domains = domains.map((d) => ({
        ...d,
        middlewares: d.middlewares.map((mw) => (mw === prev.traefikRef ? nextName : mw)),
      }));
    }
    if (!updated) throw new Error('Middleware not found');
    return updated;
  },
  async deleteTraefikMiddleware(id) {
    const target = traefikMiddlewares.find((m) => m.id === id);
    if (!target || target.isSystem) return;
    traefikMiddlewares = traefikMiddlewares.filter((m) => m.id !== id);
    domains = domains.map((d) => ({
      ...d,
      middlewares: d.middlewares.filter((mw) => mw !== target.traefikRef),
    }));
  },

  async getTraefikConfig() {
    return {
      ...traefikConfig,
      envVars: traefikConfig.envVars.map((v) => ({ ...v })),
    };
  },
  async updateTraefikStaticConfig(input) {
    traefikConfig = {
      ...traefikConfig,
      staticYaml: input.staticYaml,
      acmeEmail: input.acmeEmail.trim() || traefikConfig.acmeEmail,
      restartRequired: true,
      updatedAt: 'Just now',
      updatedBy: currentUser.name,
    };
    return { ...traefikConfig, envVars: traefikConfig.envVars.map((v) => ({ ...v })) };
  },
  async resetTraefikStaticConfig() {
    traefikConfig = {
      ...traefikConfig,
      acmeEmail: 'admin@dockhub.id',
      staticYaml: traefikConfig.defaultStaticYaml,
      restartRequired: true,
      updatedAt: 'Just now',
      updatedBy: currentUser.name,
    };
    return { ...traefikConfig, envVars: traefikConfig.envVars.map((v) => ({ ...v })) };
  },
  async updateTraefikCustomConfig(customDynamicYaml) {
    traefikConfig = {
      ...traefikConfig,
      customDynamicYaml,
      updatedAt: 'Just now',
      updatedBy: currentUser.name,
    };
    return { ...traefikConfig, envVars: traefikConfig.envVars.map((v) => ({ ...v })) };
  },
  async updateTraefikEnvVars(input) {
    traefikConfig = {
      ...traefikConfig,
      dnsProviderPreset: input.dnsProviderPreset,
      envVars: input.envVars.map((v) => ({ ...v })),
      restartRequired: true,
      updatedAt: 'Just now',
      updatedBy: currentUser.name,
    };
    return { ...traefikConfig, envVars: traefikConfig.envVars.map((v) => ({ ...v })) };
  },
  async restartTraefik() {
    traefikConfig = {
      ...traefikConfig,
      restartRequired: false,
      lastRestartedAt: 'Just now',
    };
    return { ...traefikConfig, envVars: traefikConfig.envVars.map((v) => ({ ...v })) };
  },

  async listRegistries() {
    return [...registries];
  },
  async createRegistry(input) {
    const item: RegistryItem = {
      id: `reg-${Date.now()}`,
      ...input,
      status: input.isManagedZot ? 'online' : 'verified',
    };
    registries = [item, ...registries];
    return item;
  },
  async updateRegistry(id, input) {
    let updated: RegistryItem | undefined;
    registries = registries.map((r) => {
      if (r.id === id) {
        updated = { ...r, ...input };
        return updated;
      }
      return r;
    });
    if (!updated) throw new Error('Registry not found');
    return updated;
  },
  async redeployRegistry(id) {
    const existing = registries.find((r) => r.id === id);
    if (!existing) throw new Error('Registry not found');
    return {
      ...existing,
      status: 'online',
      deployLogs: ['[ready] Managed Zot registry is online'],
    };
  },
  async deleteRegistry(id) {
    registries = registries.filter((r) => r.id !== id);
  },

  async listGitConnections() {
    return [...gitConnections];
  },
  async createGitConnection(input) {
    const item: GitConnectionItem = {
      id: `git-${Date.now()}`,
      ...input,
      status: input.provider === 'github_app' ? 'connected' : 'connected',
      publicKeyPreview:
        input.provider === 'ssh_key' ? 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA…newkey' : undefined,
      createdAt: 'Just now',
    };
    gitConnections = [item, ...gitConnections];
    return item;
  },
  async initiateGithubManifest(id) {
    const existing = gitConnections.find((g) => g.id === id);
    if (!existing) throw new Error('Git connection not found');
    return existing;
  },
  async syncGitConnection(id) {
    const existing = gitConnections.find((g) => g.id === id);
    if (!existing) throw new Error('Git connection not found');
    return {
      connection: existing,
      repositoriesCount: gitRepositories.filter((r) => r.connectionId === id).length,
    };
  },
  async updateGitConnection(id, input) {
    let updated: GitConnectionItem | undefined;
    gitConnections = gitConnections.map((g) => {
      if (g.id === id) {
        updated = { ...g, ...input };
        return updated;
      }
      return g;
    });
    if (!updated) throw new Error('Git connection not found');
    return updated;
  },
  async deleteGitConnection(id) {
    gitConnections = gitConnections.filter((g) => g.id !== id);
  },

  async listBackupPolicies() {
    return backupPolicies.map((p) => ({
      ...p,
      retainedSnapshotsCount: backupSnapshots.filter((s) => s.policyId === p.id).length,
    }));
  },
  async createBackupPolicy(input) {
    const item: BackupPolicyItem = {
      id: `bk-${Date.now()}`,
      ...input,
      retainedSnapshotsCount: 0,
      lastStatus: 'pending',
      lastSize: '—',
      lastRunAt: 'Scheduled',
    };
    backupPolicies = [item, ...backupPolicies];
    s3Destinations = s3Destinations.map((dest) => ({
      ...dest,
      usedByPoliciesCount: backupPolicies.filter((p) => p.destinations.includes(dest.name)).length,
    }));
    return item;
  },
  async updateBackupPolicy(id, input) {
    let updated: BackupPolicyItem | undefined;
    backupPolicies = backupPolicies.map((p) => {
      if (p.id !== id) return p;
      updated = { ...p, ...input };
      return updated;
    });
    if (!updated) throw new Error('Backup policy not found');
    s3Destinations = s3Destinations.map((dest) => ({
      ...dest,
      usedByPoliciesCount: backupPolicies.filter((p) => p.destinations.includes(dest.name)).length,
    }));
    return updated;
  },
  async deleteBackupPolicy(id) {
    backupPolicies = backupPolicies.filter((p) => p.id !== id);
    backupSnapshots = backupSnapshots.filter((s) => s.policyId !== id);
    s3Destinations = s3Destinations.map((dest) => ({
      ...dest,
      usedByPoliciesCount: backupPolicies.filter((p) => p.destinations.includes(dest.name)).length,
    }));
  },
  async triggerBackupPolicy(id) {
    const policy = backupPolicies.find((p) => p.id === id);
    if (!policy) throw new Error('Backup policy not found');
    const sizeMb = policy.engine === 'restic_volume' ? 72 : 416;
    const snap: BackupSnapshotItem = {
      id: `snap-${Date.now()}`,
      policyId: policy.id,
      destinationName: policy.destinations[0] ?? 'Primary Cloudflare R2',
      trigger: 'manual',
      retentionTier: 'manual',
      status: 'completed',
      format: policy.format,
      sizeLabel: `${sizeMb} MB`,
      sizeMb,
      durationLabel: '8.2s',
      createdAt: 'Just now',
      expiresLabel: 'Manual Snapshot',
      objectKey: `manual/${policy.targetRef}/${Date.now()}${policy.format === 'restic' ? '' : policy.format}`,
      logSummary: [
        `[Now] Manual backup triggered for ${policy.name}`,
        `[Now] Uploaded ${sizeMb} MB to ${policy.destinations.join(', ')}`,
        '[Now] Integrity check passed · Retention pruning skipped for manual run',
      ],
    };
    backupSnapshots = [snap, ...backupSnapshots];
    backupPolicies = backupPolicies.map((p) =>
      p.id === id
        ? {
            ...p,
            lastStatus: 'completed',
            lastSize: snap.sizeLabel,
            lastRunAt: 'Just now',
            retainedSnapshotsCount: backupSnapshots.filter((s) => s.policyId === id).length,
          }
        : p,
    );
    return snap;
  },
  async listBackupSnapshots(policyId) {
    return backupSnapshots.filter((s) => s.policyId === policyId);
  },
  async downloadBackupSnapshot(snapshotId) {
    const snap = backupSnapshots.find((s) => s.id === snapshotId);
    const key = snap?.objectKey ?? `dockhub/snapshot-${snapshotId}.dump.zst`;
    return {
      downloadUrl: `https://s3.example.com/dockhub-backups/${encodeURIComponent(key)}?X-Amz-Algorithm=AWS4-HMAC-SHA256`,
      expiresInSeconds: 300,
      objectKey: key,
    };
  },
  async restoreBackupSnapshot(snapshotId, options) {
    return {
      ok: true,
      snapshotId,
      preRestoreSnapshotId: options?.skipPreRestore ? null : 'snap-pre-restore-mock',
      message: `Restored backup snapshot ${snapshotId}.`,
    };
  },
  async deleteBackupSnapshot(snapshotId) {
    const target = backupSnapshots.find((s) => s.id === snapshotId);
    backupSnapshots = backupSnapshots.filter((s) => s.id !== snapshotId);
    if (target) {
      backupPolicies = backupPolicies.map((p) =>
        p.id === target.policyId
          ? {
              ...p,
              retainedSnapshotsCount: backupSnapshots.filter((s) => s.policyId === p.id).length,
            }
          : p,
      );
    }
  },
  async fetchContainerDatabases(_containerRef, _options) {
    return ['shop_prod', 'shop_analytics', 'n8n_workflows'];
  },

  async listS3Destinations() {
    return s3Destinations.map((dest) => ({
      ...dest,
      usedByPoliciesCount: backupPolicies.filter((p) => p.destinations.includes(dest.name)).length,
    }));
  },
  async createS3Destination(input) {
    if (input.isDefault) {
      s3Destinations = s3Destinations.map((d) => ({ ...d, isDefault: false }));
    }
    const item: S3DestinationItem = {
      id: `s3-${Date.now()}`,
      name: input.name,
      providerPreset: input.providerPreset,
      endpointUrl: input.endpointUrl,
      region: input.region,
      bucket: input.bucket,
      prefix: input.prefix,
      pathStyle: input.pathStyle,
      accessKeyPreview: input.accessKey
        ? `${input.accessKey.slice(0, 4)}••••••${input.accessKey.slice(-4)}`
        : 'key_••••••0000',
      hasEncryptionPassphrase: Boolean(input.encryptionPassphrase),
      isDefault: input.isDefault,
      status: 'verified',
      lastTestedAt: 'Just now (34ms)',
      usedByPoliciesCount: 0,
      createdAt: 'Just now',
    };
    s3Destinations = [item, ...s3Destinations];
    return item;
  },
  async updateS3Destination(id, input) {
    if (input.isDefault) {
      s3Destinations = s3Destinations.map((d) => ({ ...d, isDefault: d.id === id }));
    }
    let updated: S3DestinationItem | undefined;
    s3Destinations = s3Destinations.map((d) => {
      if (d.id !== id) return d;
      updated = {
        ...d,
        name: input.name,
        providerPreset: input.providerPreset,
        endpointUrl: input.endpointUrl,
        region: input.region,
        bucket: input.bucket,
        prefix: input.prefix,
        pathStyle: input.pathStyle,
        isDefault: input.isDefault,
        accessKeyPreview: input.accessKey
          ? `${input.accessKey.slice(0, 4)}••••••${input.accessKey.slice(-4)}`
          : d.accessKeyPreview,
        hasEncryptionPassphrase: input.encryptionPassphrase ? true : d.hasEncryptionPassphrase,
      };
      return updated;
    });
    if (!updated) throw new Error('S3 destination not found');
    return updated;
  },
  async deleteS3Destination(id) {
    s3Destinations = s3Destinations.filter((d) => d.id !== id);
  },
  async testS3Destination(id) {
    const latencyMs = 28 + Math.floor(Math.random() * 45);
    const target = s3Destinations.find((d) => d.id === id);
    s3Destinations = s3Destinations.map((d) =>
      d.id === id ? { ...d, status: 'verified', lastTestedAt: `Just now (${latencyMs}ms)` } : d,
    );
    return {
      ok: true,
      latencyMs,
      message: `Write, read, and delete check succeeded for ${target?.bucket ?? 'bucket'} (${latencyMs}ms).`,
    };
  },
  async testS3DestinationConfig(input) {
    const latencyMs = 32;
    return {
      ok: true,
      latencyMs,
      message: `Verified S3 bucket '${input.bucket}' (HTTP 200, ${latencyMs}ms).`,
    };
  },

  async listScheduledTasks() {
    return [...scheduledTasks];
  },
  async createScheduledTask(input) {
    const item: ScheduledTaskItem = {
      id: `cron-${Date.now()}`,
      ...input,
      lastStatus: input.isEnabled ? 'pending' : 'stopped',
      lastExitCode: 0,
      lastDuration: '—',
      lastRunAt: input.isEnabled ? 'Scheduled' : 'Paused',
    };
    scheduledTasks = [item, ...scheduledTasks];
    return item;
  },
  async updateScheduledTask(id, input) {
    let updated: ScheduledTaskItem | undefined;
    scheduledTasks = scheduledTasks.map((t) => {
      if (t.id !== id) return t;
      updated = {
        ...t,
        ...input,
        lastStatus:
          input.isEnabled === false
            ? 'stopped'
            : input.isEnabled === true && t.lastStatus === 'stopped'
              ? 'pending'
              : t.lastStatus,
      };
      return updated;
    });
    if (!updated) throw new Error('Scheduled task not found');
    return updated;
  },
  async deleteScheduledTask(id) {
    scheduledTasks = scheduledTasks.filter((t) => t.id !== id);
  },

  async getSecuritySettings() {
    return { ...securitySettings, allowedCidrs: [...securitySettings.allowedCidrs] };
  },
  async updateSecuritySettings(input) {
    securitySettings = {
      ...securitySettings,
      ...(input.dashboardAccessMode !== undefined
        ? { dashboardAccessMode: input.dashboardAccessMode }
        : {}),
      ...(input.allowedCidrs !== undefined ? { allowedCidrs: [...input.allowedCidrs] } : {}),
      ...(input.includeEncryptionKeyInBackup !== undefined
        ? { includeEncryptionKeyInBackup: input.includeEncryptionKeyInBackup }
        : {}),
      updatedAt: 'Just now',
    };
    return { ...securitySettings, allowedCidrs: [...securitySettings.allowedCidrs] };
  },

  async listMetrics(range, _nodeId) {
    return [...metricsByRange[range]];
  },
  async listAlertRules() {
    return [...alertRules];
  },
  async listAuditLogs(opts) {
    if (opts?.applicationId) {
      return auditLogs.filter((l) => l.targetId === opts.applicationId);
    }
    return [...auditLogs];
  },

  async listResourcePlans() {
    return [...resourcePlans];
  },
  async createResourcePlan(input) {
    const item: ResourcePlanItem = { id: `plan-${Date.now()}`, ...input };
    resourcePlans = [...resourcePlans, item];
    return item;
  },
  async updateResourcePlan(id, input) {
    let updated: ResourcePlanItem | undefined;
    resourcePlans = resourcePlans.map((p) => {
      if (p.id === id) {
        updated = { ...p, ...input };
        return updated;
      }
      return p;
    });
    if (!updated) throw new Error('Plan not found');
    return updated;
  },
  async deleteResourcePlan(id) {
    resourcePlans = resourcePlans.filter((p) => p.id !== id);
  },

  async listPermissions() {
    return [...permissions];
  },
  async listTemplates() {
    return [...templates];
  },
  async getSystemVersion() {
    return {
      installedVersion: 'v1.0.0',
      latestVersion: 'v1.0.0',
      updateAvailable: false,
      releaseNotes: '',
      publishedAt: null,
      releaseUrl: 'https://github.com/wawans/dockhub/releases',
      checkedAt: new Date().toISOString(),
      runtimeStack: 'PHP 8.4 · Laravel 13 · Go 1.24 · React 19',
      updateCommand: 'sudo dockhub server update --version=v1.0.0',
    };
  },
  async issueStreamTicket(input) {
    const ticket = `dhst_mock_${Math.random().toString(36).slice(2, 14)}`;
    return {
      ticket,
      expiresInSeconds: 30,
      wsUrl: `/ws/stream?ticket=${ticket}&kind=${input.kind}`,
    };
  },
};
