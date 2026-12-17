export const en = {
  app: {
    name: 'Dockhub',
    workspace: 'Default Workspace',
    searchPlaceholder: 'Jump to nodes, apps, stacks...',
    updateAvailable: '{{version}} available',
    mockBanner: 'Preview Mode — running with sample data',
  },
  nav: {
    groups: {
      overview: 'Overview',
      workloads: 'Workloads',
      infrastructure: 'Infrastructure',
      operations: 'Operations',
      settings: 'Settings',
    },
    dashboard: 'Dashboard',
    projects: 'Projects',
    deployments: 'Deployments',
    templates: 'Templates',
    nodes: 'Nodes',
    containers: 'Containers',
    volumes: 'Volumes',
    networks: 'Networks',
    images: 'Images',
    ingress: 'Domains',
    registries: 'Registries',
    backups: 'Backups',
    scheduler: 'Scheduler',
    monitoring: 'Monitoring',
    settings: 'Settings',
    profile: 'Profile & API Tokens',
  },
  actions: {
    addServer: 'Add Server',
    newProject: 'New Project',
    deployNow: 'Deploy Release',
    backupNow: 'Backup Now',
    restore: 'Restore',
    download: 'Download',
    adopt: 'Adopt',
    resize: 'Resize',
    prune: 'Prune Unused',
    rollback: 'Rollback',
    cancel: 'Cancel',
    confirm: 'Confirm',
    save: 'Save Changes',
    testConnection: 'Test Connection',
    sendTestEmail: 'Send Test Email',
    runNow: 'Run Now',
    checkUpdates: 'Check for Updates',
    updateNow: 'Update to {{version}}',
    viewLogs: 'View Logs',
    openTerminal: 'Terminal',
    retry: 'Retry',
  },
  theme: {
    light: 'Light',
    dark: 'Dark',
    system: 'System',
  },
  pages: {
    dashboard: {
      title: 'Cluster Overview',
      subtitle: 'Real-time health across your connected servers, workloads, and domains.',
    },
    projects: {
      title: 'Projects & Environments',
      subtitle:
        'Visual infrastructure canvas, applications, Compose stacks, and cross-server links.',
    },
    deployments: {
      title: 'Deployments',
      subtitle:
        'Cluster-wide builds, zero-downtime rollouts, release pinning, and instant rollbacks.',
    },
    templates: {
      title: 'Templates (soon)',
      subtitle: 'One-click open-source Docker Compose stack templates.',
    },
    nodes: {
      title: 'Nodes & Server Pool',
      subtitle:
        'Manage runtime and build servers connected via Tailscale, Headscale, or Custom WireGuard.',
    },
    containers: {
      title: 'Containers',
      subtitle:
        'Inspect workloads, adopt existing containers, and adjust CPU/memory limits live without restart.',
    },
    volumes: {
      title: 'Docker Volumes',
      subtitle: 'Track persistent storage sizes, unused volumes, and backup coverage.',
    },
    networks: {
      title: 'Docker Networks',
      subtitle: 'Manage isolated private networks and connected containers across your servers.',
    },
    images: {
      title: 'Container Images',
      subtitle:
        'Inspect cached container images across all servers, pull new tags, and reclaim unused disk space.',
    },
    ingress: {
      title: 'Domains',
      subtitle: 'Manage custom domains, automatic wildcard SSL, and traffic routing rules.',
    },
    registries: {
      title: 'Container Registries',
      subtitle:
        'External registries and private Zot instances deployed on your worker or build servers.',
    },
    backups: {
      title: 'Backups',
      subtitle: 'Scheduled database and volume backups to S3-compatible storage.',
    },
    scheduler: {
      title: 'Scheduler & Queue Monitor',
      subtitle: 'Application cron jobs and internal system background tasks.',
    },
    monitoring: {
      title: 'Monitoring',
      subtitle: 'Server and container metrics, alert rules, and workspace audit logs.',
    },
    settings: {
      title: 'Workspace & System Settings',
      subtitle:
        'System updates, resource plans, Git connections, SMTP, SSO/OIDC, users, and roles.',
    },
  },
  nodes: {
    controlPlaneBadge: 'Control plane',
    multiNodeBuilderBanner: {
      title: 'Move builds off the control plane',
      description:
        'You now have multiple servers connected, and {{name}} still has the Build Server role enabled. Move builds to a worker or dedicated build server to keep the control plane responsive.',
      action: 'Open node settings',
    },
    loopbackMeshRequired: {
      title: 'Enable private mesh networking first',
      description:
        'This server was installed in standalone mode ({{addr}}). Remote servers cannot connect until you bind the control plane to a private mesh IP (Tailscale, Headscale, or WireGuard).',
      commandLabel: 'Run this command on your control plane server',
      note: 'Your local server keeps running without re-enrolling. Refresh status after the command finishes to add remote servers.',
      refresh: 'Refresh status',
    },
  },
  containers: {
    systemBadge: 'Control plane',
    showSystem: 'Show system',
    protectedNotice: 'Protected control plane service — manage via the host CLI.',
  },
  settings: {
    general: {
      timezoneLabel: 'Default Timezone',
      timezonePlaceholder: 'Select timezone...',
      timezoneSearchPlaceholder: 'Search timezone or UTC offset...',
      timezoneEmpty: 'No matching timezone found.',
    },
  },
  apps: {
    healthCheck: {
      title: 'Health Check',
      description:
        'Verify new containers are ready before switching live traffic. Set an HTTP path (2xx/3xx required) or leave blank to check that the application port accepts connections.',
      pathLabel: 'Health Check Path',
      pathPlaceholder: 'Leave blank for port check (e.g. /health)',
      pathHint:
        'Leave blank to verify the application port accepts connections, or enter an HTTP path (e.g. /health or /up).',
      intervalLabel: 'Interval (sec)',
      timeoutLabel: 'Timeout (sec)',
      retriesLabel: 'Retries',
      pathMeta: 'HTTP check: {{path}}',
      tcpPortMeta: 'Port connection check (TCP)',
    },
  },
} as const;
