import type {
  AgentUpgradeResult,
  AlertRuleItem,
  ApiTokenItem,
  AppAdvancedConfig,
  AppProcessItem,
  ApplicationItem,
  AuditLogItem,
  AuthProviderDriver,
  AuthProviderItem,
  BackupPolicyItem,
  BackupSnapshotItem,
  ClusterDomainItem,
  ContainerItem,
  ContainerRestartPolicy,
  CurrentUser,
  DashboardAccessMode,
  DeploymentItem,
  DiscoveredEnvItem,
  DiscoveredEnvResult,
  DnsProviderId,
  DomainItem,
  GeneralSettings,
  GeneralSettingsUpdateInput,
  GitConnectionItem,
  GitConnectionSyncResult,
  GitRepositoryItem,
  ImageItem,
  LoginResult,
  MetricPoint,
  NetworkItem,
  NodeEnrollmentTokenResult,
  NodeItem,
  NotificationChannelItem,
  NotificationChannelType,
  PermissionGroup,
  ProjectItem,
  PublicAuthProviderItem,
  RegistryItem,
  ResourcePlanItem,
  RoleItem,
  S3DestinationItem,
  S3PresetId,
  ScheduledTaskItem,
  SecuritySettings,
  SmtpPresetId,
  StackItem,
  SudoStatus,
  SystemVersionInfo,
  TemplateCatalogItem,
  TraefikConfigBundle,
  TraefikEnvVar,
  TraefikMiddlewareItem,
  TraefikMiddlewareType,
  TwoFactorSetupResult,
  UserAccountItem,
  UserIdentitiesResponse,
  UserIdentityItem,
  VolumeFileEntry,
  VolumeItem,
  WorkspaceSummary,
} from '@/api/types';
import { defaultHealthCheckPath } from '@/lib/deployments';

export interface DockhubApiClient {
  login(input: { email: string; password: string; totpCode?: string }): Promise<LoginResult>;
  exchangeOAuthCode(code: string): Promise<LoginResult>;
  logout(): Promise<void>;
  forgotPassword(email: string): Promise<{ message: string }>;
  listPublicAuthProviders(): Promise<PublicAuthProviderItem[]>;
  getSudoStatus(): Promise<SudoStatus>;
  confirmSudo(input: { password?: string; totpCode?: string }): Promise<SudoStatus>;
  lockSudo(): Promise<SudoStatus>;

  getCurrentUser(): Promise<CurrentUser>;
  updateCurrentProfile(input: {
    name: string;
    email: string;
    avatarUrl: string | null;
  }): Promise<CurrentUser>;
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<void>;
  switchWorkspace(workspaceId: string): Promise<CurrentUser>;
  createWorkspace(input: { name: string; slug?: string }): Promise<WorkspaceSummary>;
  updateWorkspace(id: string, input: { name: string; slug?: string }): Promise<WorkspaceSummary>;
  deleteWorkspace(id: string): Promise<void>;
  setupTwoFactor(): Promise<TwoFactorSetupResult>;
  confirmTwoFactor(code: string): Promise<{ twoFactorEnabled: boolean }>;
  disableTwoFactor(): Promise<{ twoFactorEnabled: boolean }>;
  listUserIdentities(): Promise<UserIdentitiesResponse>;
  startSsoLink(providerId: string): Promise<{ authorizationUrl: string }>;
  unlinkUserIdentity(identityId: string): Promise<void>;
  listApiTokens(): Promise<ApiTokenItem[]>;
  createApiToken(name: string): Promise<ApiTokenItem>;
  revokeApiToken(id: string): Promise<void>;

  listUsers(): Promise<UserAccountItem[]>;
  createUser(input: {
    name: string;
    email: string;
    password: string;
    role: string;
    isSuperAdmin: boolean;
  }): Promise<UserAccountItem>;
  updateUser(
    id: string,
    input: {
      name: string;
      email: string;
      password?: string;
      role: string;
      isSuperAdmin: boolean;
    },
  ): Promise<UserAccountItem>;
  deleteUser(id: string): Promise<void>;

  listRoles(): Promise<RoleItem[]>;
  createRole(input: {
    name: string;
    description: string;
    permissions: string[];
  }): Promise<RoleItem>;
  updateRole(
    id: string,
    input: { name: string; description: string; permissions: string[] },
  ): Promise<RoleItem>;
  deleteRole(id: string): Promise<void>;

  listNotificationChannels(): Promise<NotificationChannelItem[]>;
  createNotificationChannel(input: {
    name: string;
    type: NotificationChannelType;
    providerPreset?: SmtpPresetId | null;
    targetSummary: string;
    config: Record<string, string | boolean>;
    isSystemMailer: boolean;
    isEnabled: boolean;
  }): Promise<NotificationChannelItem>;
  updateNotificationChannel(
    id: string,
    input: Partial<Omit<NotificationChannelItem, 'id' | 'lastTestedAt'>>,
  ): Promise<NotificationChannelItem>;
  deleteNotificationChannel(id: string): Promise<void>;
  testNotificationChannel(
    id: string,
    recipientEmail?: string,
  ): Promise<{ ok: boolean; recipient?: string | null; message: string }>;
  testSmtpDraft(input: {
    channelId?: string;
    host: string;
    port: number;
    encryption: 'ssl' | 'tls' | 'none';
    username?: string;
    password?: string;
    fromName?: string;
    fromAddress: string;
    recipientEmail?: string;
  }): Promise<{ ok: boolean; recipient: string; message: string }>;

  listAuthProviders(): Promise<AuthProviderItem[]>;
  createAuthProvider(input: {
    driver: AuthProviderDriver;
    name: string;
    clientId: string;
    clientSecret?: string;
    discoveryUrl: string | null;
    scopes: string;
    allowedDomains: string[];
    allowAutoRegister: boolean;
    isEnabled: boolean;
  }): Promise<AuthProviderItem>;
  updateAuthProvider(
    id: string,
    input: {
      driver: AuthProviderDriver;
      name: string;
      clientId: string;
      clientSecret?: string;
      discoveryUrl: string | null;
      scopes: string;
      allowedDomains: string[];
      allowAutoRegister: boolean;
      isEnabled: boolean;
    },
  ): Promise<AuthProviderItem>;
  deleteAuthProvider(id: string): Promise<void>;

  listNodes(): Promise<NodeItem[]>;
  createNodeEnrollmentToken(input: {
    meshProvider: 'tailscale' | 'headscale' | 'custom';
    roles: ('runtime' | 'builder')[];
    maxConcurrentBuilds: number;
    reusable: boolean;
  }): Promise<NodeEnrollmentTokenResult>;
  updateNode(
    id: string,
    input: {
      name?: string;
      roles?: ('runtime' | 'builder')[];
      maxConcurrentBuilds?: number;
      enableDirectEdge?: boolean;
      labels?: string[];
    },
  ): Promise<NodeItem>;
  removeNode(id: string): Promise<void>;
  upgradeNodeAgent(id: string): Promise<AgentUpgradeResult>;

  getGeneralSettings(): Promise<GeneralSettings>;
  updateGeneralSettings(input: GeneralSettingsUpdateInput): Promise<GeneralSettings>;

  listProjects(): Promise<ProjectItem[]>;
  createProject(input: {
    name: string;
    description: string;
    environment: string;
  }): Promise<ProjectItem>;
  updateProject(slug: string, input: { name: string; description: string }): Promise<ProjectItem>;
  addProjectEnvironment(slug: string, name: string): Promise<ProjectItem>;
  renameProjectEnvironment(slug: string, envId: string, newName: string): Promise<ProjectItem>;
  deleteProjectEnvironment(slug: string, envId: string): Promise<ProjectItem>;
  deleteProject(slug: string): Promise<void>;

  listGitRepositories(connectionId?: string, refresh?: boolean): Promise<GitRepositoryItem[]>;

  listApplications(projectSlug?: string): Promise<ApplicationItem[]>;
  createApplication(input: {
    projectSlug: string;
    environmentId: string;
    environment: string;
    name: string;
    nodeName: string;
    sourceType: 'git' | 'image' | 'compose';
    gitConnectionId?: string;
    repo: string;
    branch: string;
    isMonorepo?: boolean;
    rootDirectory: string;
    useRepoRootContext?: boolean;
    watchPaths?: string[];
    buildType: 'laravel_preset' | 'railpack' | 'dockerfile' | 'image' | 'compose';
    phpRuntime?: 'frankenphp' | 'fpm_nginx';
    dockerfilePath?: string;
    composeFilePath?: string;
    composeYaml?: string;
    registryId?: string;
    exposedPort?: number;
  }): Promise<ApplicationItem>;
  updateApplication(
    id: string,
    input: {
      name?: string;
      nodeName?: string;
      buildNodeName?: string;
      repo?: string;
      branch?: string;
      isMonorepo?: boolean;
      rootDirectory?: string;
      useRepoRootContext?: boolean;
      watchPaths?: string[];
      buildType?: 'laravel_preset' | 'railpack' | 'dockerfile' | 'image' | 'compose';
      phpRuntime?: 'frankenphp' | 'fpm_nginx';
      dockerfilePath?: string;
      composeFilePath?: string;
      composeYaml?: string;
      registryId?: string;
      exposedPort?: number;
      customEnvText?: string;
      availableAtBuildTime?: boolean;
      advanced?: Partial<AppAdvancedConfig>;
      maxRetainedReleases?: number;
      processes?: AppProcessItem[];
    },
  ): Promise<ApplicationItem>;
  deleteApplication(id: string): Promise<void>;
  discoverApplicationEnv(id: string): Promise<DiscoveredEnvResult>;
  triggerApplicationDeploy(id: string): Promise<DeploymentItem>;
  regenerateDeployHook(id: string): Promise<ApplicationItem>;
  listStacks(projectSlug?: string): Promise<StackItem[]>;
  createStack(input: {
    projectSlug: string;
    environment: string;
    name: string;
    nodeName: string;
    composeYaml: string;
  }): Promise<StackItem>;
  updateStackYaml(stackId: string, composeYaml: string): Promise<StackItem>;

  listDeployments(): Promise<DeploymentItem[]>;
  toggleDeploymentPin(id: string): Promise<DeploymentItem>;
  rollbackDeployment(id: string): Promise<DeploymentItem>;

  listContainers(): Promise<ContainerItem[]>;
  adoptContainer(id: string): Promise<ContainerItem>;
  resizeContainer(id: string, plan: ResourcePlanItem): Promise<ContainerItem>;
  updateContainer(
    id: string,
    input: {
      name: string;
      restartPolicy: ContainerRestartPolicy;
      plan?: ResourcePlanItem;
      envPreview: Record<string, string>;
      labels: Record<string, string>;
    },
  ): Promise<ContainerItem>;
  containerAction(
    id: string,
    action: 'start' | 'pause' | 'unpause' | 'stop' | 'restart' | 'remove',
  ): Promise<void>;

  listImages(): Promise<ImageItem[]>;
  pullImage(input: {
    nodeName: string;
    imageRef: string;
    registrySource?: string;
  }): Promise<ImageItem>;
  deleteImage(id: string): Promise<void>;
  pruneImages(nodeName?: string): Promise<{ removedCount: number; reclaimedMb: number }>;

  listVolumes(): Promise<VolumeItem[]>;
  createVolume(input: { name: string; nodeName: string; driver: string }): Promise<VolumeItem>;
  deleteVolume(id: string): Promise<void>;
  pruneVolumes(nodeName?: string): Promise<{ removedCount: number; reclaimedMb: number }>;
  listVolumeFiles(volumeId: string, path: string): Promise<VolumeFileEntry[]>;
  mutateVolumeFile(
    volumeId: string,
    input: {
      action: 'mkdir' | 'upload' | 'rename' | 'delete';
      path: string;
      name?: string;
      newName?: string;
    },
  ): Promise<void>;

  listNetworks(): Promise<NetworkItem[]>;
  createNetwork(input: {
    name: string;
    nodeName: string;
    driver: 'bridge' | 'macvlan' | 'overlay';
    subnet: string;
    internalOnly: boolean;
  }): Promise<NetworkItem>;
  deleteNetwork(id: string): Promise<void>;
  attachNetworkContainer(networkId: string, containerName: string): Promise<NetworkItem>;
  detachNetworkContainer(networkId: string, containerName: string): Promise<NetworkItem>;

  listDomains(): Promise<DomainItem[]>;
  createDomain(input: {
    projectSlug?: string;
    environmentId?: string;
    appId?: string;
    hostname: string;
    target: string;
    targetPort?: number | null;
    targetService?: string | null;
    routingMode: 'edge_1hop' | 'direct_worker';
    sslMode: 'wildcard' | 'acme_dns01' | 'custom';
    middlewares: string[];
  }): Promise<DomainItem>;
  updateDomain(
    id: string,
    input: {
      hostname: string;
      target: string;
      targetPort?: number | null;
      targetService?: string | null;
      routingMode: 'edge_1hop' | 'direct_worker';
      sslMode: 'wildcard' | 'acme_dns01' | 'custom';
      middlewares: string[];
    },
  ): Promise<DomainItem>;
  deleteDomain(id: string): Promise<void>;

  listClusterDomains(): Promise<ClusterDomainItem[]>;
  createClusterDomain(input: {
    baseDomain: string;
    isWildcard: boolean;
    dnsProvider: DnsProviderId;
    zoneId: string;
    isDefault: boolean;
  }): Promise<ClusterDomainItem>;
  updateClusterDomain(
    id: string,
    input: {
      baseDomain: string;
      isWildcard: boolean;
      dnsProvider: DnsProviderId;
      zoneId: string;
      isDefault: boolean;
    },
  ): Promise<ClusterDomainItem>;
  deleteClusterDomain(id: string): Promise<void>;
  verifyClusterDomain(id: string): Promise<{ ok: boolean; message: string }>;

  listTraefikMiddlewares(): Promise<TraefikMiddlewareItem[]>;
  createTraefikMiddleware(input: {
    name: string;
    type: TraefikMiddlewareType;
    config: Record<string, string>;
  }): Promise<TraefikMiddlewareItem>;
  updateTraefikMiddleware(
    id: string,
    input: {
      name: string;
      type: TraefikMiddlewareType;
      config: Record<string, string>;
    },
  ): Promise<TraefikMiddlewareItem>;
  deleteTraefikMiddleware(id: string): Promise<void>;

  getTraefikConfig(): Promise<TraefikConfigBundle>;
  updateTraefikStaticConfig(input: {
    staticYaml: string;
    acmeEmail: string;
  }): Promise<TraefikConfigBundle>;
  resetTraefikStaticConfig(): Promise<TraefikConfigBundle>;
  updateTraefikCustomConfig(customDynamicYaml: string): Promise<TraefikConfigBundle>;
  updateTraefikEnvVars(input: {
    dnsProviderPreset: DnsProviderId;
    envVars: TraefikEnvVar[];
  }): Promise<TraefikConfigBundle>;
  restartTraefik(): Promise<TraefikConfigBundle>;

  listRegistries(): Promise<RegistryItem[]>;
  createRegistry(
    input: Omit<RegistryItem, 'id' | 'status'> & { password?: string; port?: number },
  ): Promise<RegistryItem>;
  updateRegistry(
    id: string,
    input: Omit<RegistryItem, 'id' | 'status'> & { password?: string },
  ): Promise<RegistryItem>;
  redeployRegistry(id: string): Promise<RegistryItem>;
  deleteRegistry(id: string): Promise<void>;

  listGitConnections(): Promise<GitConnectionItem[]>;
  createGitConnection(input: {
    name: string;
    provider: 'github_app' | 'ssh_key';
    accountOrHost: string;
    isOrg?: boolean;
  }): Promise<GitConnectionItem>;
  initiateGithubManifest(id: string): Promise<GitConnectionItem>;
  syncGitConnection(id: string): Promise<GitConnectionSyncResult>;
  updateGitConnection(
    id: string,
    input: { name: string; accountOrHost: string },
  ): Promise<GitConnectionItem>;
  deleteGitConnection(id: string): Promise<void>;

  listBackupPolicies(): Promise<BackupPolicyItem[]>;
  createBackupPolicy(
    input: Omit<
      BackupPolicyItem,
      'id' | 'lastStatus' | 'lastSize' | 'lastRunAt' | 'retainedSnapshotsCount'
    >,
  ): Promise<BackupPolicyItem>;
  updateBackupPolicy(
    id: string,
    input: Partial<
      Omit<
        BackupPolicyItem,
        'id' | 'lastStatus' | 'lastSize' | 'lastRunAt' | 'retainedSnapshotsCount'
      >
    >,
  ): Promise<BackupPolicyItem>;
  deleteBackupPolicy(id: string): Promise<void>;
  triggerBackupPolicy(id: string): Promise<BackupSnapshotItem>;
  listBackupSnapshots(policyId: string): Promise<BackupSnapshotItem[]>;
  downloadBackupSnapshot(snapshotId: string): Promise<{
    downloadUrl: string;
    expiresInSeconds: number;
    objectKey: string;
  }>;
  restoreBackupSnapshot(
    snapshotId: string,
    options?: { skipPreRestore?: boolean },
  ): Promise<{
    ok: boolean;
    snapshotId: string;
    preRestoreSnapshotId?: string | null;
    message: string;
  }>;
  deleteBackupSnapshot(snapshotId: string): Promise<void>;
  fetchContainerDatabases(
    containerRef: string,
    options?: { engine?: string; nodeName?: string },
  ): Promise<string[]>;

  listS3Destinations(): Promise<S3DestinationItem[]>;
  createS3Destination(input: {
    name: string;
    providerPreset: S3PresetId;
    endpointUrl: string;
    region: string;
    bucket: string;
    prefix: string;
    pathStyle: boolean;
    accessKey: string;
    secretKey: string;
    encryptionPassphrase?: string;
    isDefault: boolean;
  }): Promise<S3DestinationItem>;
  updateS3Destination(
    id: string,
    input: {
      name: string;
      providerPreset: S3PresetId;
      endpointUrl: string;
      region: string;
      bucket: string;
      prefix: string;
      pathStyle: boolean;
      accessKey?: string;
      secretKey?: string;
      encryptionPassphrase?: string;
      isDefault: boolean;
    },
  ): Promise<S3DestinationItem>;
  deleteS3Destination(id: string): Promise<void>;
  testS3Destination(id: string): Promise<{ ok: boolean; latencyMs: number; message: string }>;
  testS3DestinationConfig(input: {
    destinationId?: string;
    endpointUrl: string;
    region: string;
    bucket: string;
    pathStyle: boolean;
    accessKey?: string;
    secretKey?: string;
  }): Promise<{ ok: boolean; latencyMs: number; message: string }>;

  listScheduledTasks(): Promise<ScheduledTaskItem[]>;
  createScheduledTask(
    input: Omit<
      ScheduledTaskItem,
      'id' | 'lastStatus' | 'lastExitCode' | 'lastDuration' | 'lastRunAt'
    >,
  ): Promise<ScheduledTaskItem>;
  updateScheduledTask(
    id: string,
    input: Partial<
      Omit<ScheduledTaskItem, 'id' | 'lastStatus' | 'lastExitCode' | 'lastDuration' | 'lastRunAt'>
    >,
  ): Promise<ScheduledTaskItem>;
  deleteScheduledTask(id: string): Promise<void>;

  getSystemVersion(refresh?: boolean): Promise<SystemVersionInfo>;
  getSecuritySettings(): Promise<SecuritySettings>;
  updateSecuritySettings(input: {
    dashboardAccessMode?: DashboardAccessMode;
    allowedCidrs?: string[];
    includeEncryptionKeyInBackup?: boolean;
  }): Promise<SecuritySettings>;

  listMetrics(range: '1h' | '24h' | '7d', nodeId?: string): Promise<MetricPoint[]>;
  listAlertRules(): Promise<AlertRuleItem[]>;
  listAuditLogs(opts?: { applicationId?: string }): Promise<AuditLogItem[]>;

  listResourcePlans(): Promise<ResourcePlanItem[]>;
  createResourcePlan(input: Omit<ResourcePlanItem, 'id'>): Promise<ResourcePlanItem>;
  updateResourcePlan(id: string, input: Omit<ResourcePlanItem, 'id'>): Promise<ResourcePlanItem>;
  deleteResourcePlan(id: string): Promise<void>;

  listPermissions(): Promise<PermissionGroup[]>;
  listTemplates(): Promise<TemplateCatalogItem[]>;
  issueStreamTicket(input: {
    kind: 'container_logs' | 'container_exec' | 'host_terminal';
    nodeId: string;
    containerId?: string;
    shell?: '/bin/bash' | '/bin/sh';
  }): Promise<{ ticket: string; expiresInSeconds: number; wsUrl: string }>;
}

const API_BASE = '/api/v1';
const AUTH_TOKEN_KEY = 'dockhub_auth_token';
const ACTIVE_WORKSPACE_KEY = 'dockhub_active_workspace_id';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export function getStoredAuthToken(): string | null {
  try {
    return window.sessionStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(AUTH_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors in test environments
  }
}

function getStoredWorkspaceId(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

function setStoredWorkspaceId(workspaceId: string | null): void {
  try {
    if (workspaceId) {
      window.sessionStorage.setItem(ACTIVE_WORKSPACE_KEY, workspaceId);
    } else {
      window.sessionStorage.removeItem(ACTIVE_WORKSPACE_KEY);
    }
  } catch {
    // ignore
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredAuthToken();
  const workspaceId = getStoredWorkspaceId();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (workspaceId) {
    headers['X-Workspace-Id'] = workspaceId;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
    ...init,
  });

  if (!res.ok) {
    let message = `API ${res.status}: ${res.statusText}`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as {
        message?: string;
        code?: string;
        errors?: Record<string, string[]>;
      };
      if (body.code) code = body.code;
      if (body.errors) {
        const firstErr = Object.values(body.errors)[0]?.[0];
        if (firstErr) message = firstErr;
      } else if (body.message) {
        message = body.message;
      }
    } catch {
      // non-JSON response
    }
    if (res.status === 401 && path !== '/auth/login') {
      setStoredAuthToken(null);
    }
    throw new ApiRequestError(res.status, message, code);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

function mapCurrentUser(raw: Record<string, unknown>): CurrentUser {
  const workspacesRaw = Array.isArray(raw.workspaces)
    ? (raw.workspaces as Record<string, unknown>[])
    : [];
  const activeWsId = String(raw.active_workspace_id ?? workspacesRaw[0]?.id ?? '');
  if (activeWsId) {
    setStoredWorkspaceId(activeWsId);
  }
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    email: String(raw.email ?? ''),
    initials: String(raw.initials ?? 'DH'),
    avatarUrl: raw.avatar_url ? String(raw.avatar_url) : null,
    isSuperAdmin: Boolean(raw.is_super_admin),
    twoFactorEnabled: Boolean(raw.two_factor_enabled),
    workspaces: workspacesRaw.map((w) => ({
      id: String(w.id ?? ''),
      name: String(w.name ?? ''),
      slug: String(w.slug ?? ''),
      role: String(w.role ?? 'Member'),
    })),
    activeWorkspaceId: activeWsId,
  };
}

function mapUserAccount(raw: Record<string, unknown>): UserAccountItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    email: String(raw.email ?? ''),
    role: String(raw.role ?? 'Member'),
    isSuperAdmin: Boolean(raw.is_super_admin),
    twoFactorEnabled: Boolean(raw.two_factor_enabled),
    status: 'active',
    lastLoginAt: raw.last_login_at ? String(raw.last_login_at) : 'Never',
  };
}

function mapRoleItem(raw: Record<string, unknown>): RoleItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    slug: String(raw.slug ?? ''),
    description: String(raw.description ?? ''),
    isSystem: Boolean(raw.is_system),
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map(String) : [],
    membersCount: Number(raw.members_count ?? 0),
  };
}

function mapAuthProvider(raw: Record<string, unknown>): AuthProviderItem {
  const id = String(raw.id ?? '');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return {
    id,
    driver: String(raw.driver ?? 'oidc') as AuthProviderDriver,
    name: String(raw.name ?? ''),
    clientId: String(raw.client_id ?? ''),
    hasClientSecret: Boolean(raw.has_client_secret),
    discoveryUrl: raw.discovery_url ? String(raw.discovery_url) : null,
    callbackUrl: raw.callback_url
      ? String(raw.callback_url)
      : `${origin}/api/v1/auth/oauth/${id}/callback`,
    scopes: String(raw.scopes ?? 'openid email profile'),
    allowedDomains: Array.isArray(raw.allowed_domains) ? raw.allowed_domains.map(String) : [],
    allowAutoRegister: Boolean(raw.allow_auto_register),
    isEnabled: Boolean(raw.is_enabled),
  };
}

function mapResourcePlan(raw: Record<string, unknown>): ResourcePlanItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    cpu: String(raw.cpu ?? 'Unlimited'),
    cpuMillicores:
      raw.cpu_millicores === null || raw.cpu_millicores === undefined
        ? null
        : Number(raw.cpu_millicores),
    ram: String(raw.ram ?? 'Unlimited'),
    ramMb: raw.ram_mb === null || raw.ram_mb === undefined ? null : Number(raw.ram_mb),
    pids: raw.pids === null || raw.pids === undefined ? null : Number(raw.pids),
    disk: String(raw.disk ?? 'Unlimited'),
    diskLimitMb:
      raw.disk_limit_mb === null || raw.disk_limit_mb === undefined
        ? null
        : Number(raw.disk_limit_mb),
    logs: String(raw.logs ?? '20m × 3'),
    isUnlimited: Boolean(raw.is_unlimited),
    isSystem: Boolean(raw.is_system),
  };
}

function mapRegistry(raw: Record<string, unknown>): RegistryItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    url: String(raw.url ?? ''),
    username: String(raw.username ?? ''),
    isManagedZot: Boolean(raw.is_managed_zot),
    nodeName: raw.node_name ? String(raw.node_name) : null,
    status: String(raw.status ?? 'verified') as RegistryItem['status'],
    containerName: raw.container_name ? String(raw.container_name) : null,
    volumeName: raw.volume_name ? String(raw.volume_name) : null,
    deployLogs: Array.isArray(raw.deploy_logs) ? raw.deploy_logs.map(String) : [],
    lastError: raw.last_error ? String(raw.last_error) : null,
    description: String(raw.description ?? ''),
  };
}

function mapProject(raw: Record<string, unknown>): ProjectItem {
  const envs = Array.isArray(raw.environments)
    ? (raw.environments as Record<string, unknown>[]).map((e) => ({
        id: String(e.id ?? ''),
        name: String(e.name ?? ''),
      }))
    : [];
  return {
    slug: String(raw.slug ?? ''),
    name: String(raw.name ?? ''),
    description: String(raw.description ?? ''),
    environments: envs,
    appsCount: Number(raw.apps_count ?? 0),
    stacksCount: Number(raw.stacks_count ?? 0),
    status: String(raw.status ?? 'pending') as ProjectItem['status'],
  };
}

function mapApplication(raw: Record<string, unknown>): ApplicationItem {
  const adv = (raw.advanced ?? {}) as Record<string, unknown>;
  const procs = Array.isArray(raw.processes)
    ? (raw.processes as Record<string, unknown>[]).map((p) => ({
        id: String(p.id ?? ''),
        type: String(p.type ?? 'web') as AppProcessItem['type'],
        name: String(p.name ?? 'web'),
        command: String(p.command ?? ''),
        replicas: Number(p.replicas ?? 1),
        resourcePlanId: p.resource_plan_id ? String(p.resource_plan_id) : null,
        planName: String(p.plan_name ?? 'Unlimited'),
        status: String(p.status ?? 'pending') as AppProcessItem['status'],
        cpuPct: Number(p.cpu_pct ?? 0),
        cpuLimitMillicores:
          p.cpu_limit_millicores !== null && p.cpu_limit_millicores !== undefined
            ? Number(p.cpu_limit_millicores)
            : null,
        ramMb: Number(p.ram_mb ?? 0),
        ramLimitMb: Number(p.ram_limit_mb ?? 1024),
      }))
    : [];

  return {
    id: String(raw.id ?? ''),
    projectSlug: String(raw.project_slug ?? ''),
    environmentId: String(raw.environment_id ?? ''),
    environment: String(raw.environment ?? 'production'),
    name: String(raw.name ?? ''),
    hostname: String(raw.hostname ?? ''),
    nodeId: raw.node_id ? String(raw.node_id) : undefined,
    nodeName: String(raw.node_name ?? 'unassigned'),
    buildNodeName: String(raw.build_node_name ?? 'unassigned'),
    sourceType: String(raw.source_type ?? 'git') as ApplicationItem['sourceType'],
    gitConnectionId: raw.git_connection_id ? String(raw.git_connection_id) : undefined,
    repo: String(raw.repo ?? ''),
    branch: String(raw.branch ?? 'main'),
    isMonorepo: Boolean(raw.is_monorepo),
    rootDirectory: String(raw.root_directory ?? '/'),
    useRepoRootContext: Boolean(raw.use_repo_root_context),
    watchPaths: Array.isArray(raw.watch_paths) ? raw.watch_paths.map(String) : [],
    buildType: String(raw.build_type ?? 'dockerfile') as ApplicationItem['buildType'],
    phpRuntime:
      raw.php_runtime === 'fpm_nginx' || raw.php_runtime === 'frankenphp'
        ? raw.php_runtime
        : undefined,
    dockerfilePath: raw.dockerfile_path ? String(raw.dockerfile_path) : undefined,
    composeFilePath: raw.compose_file_path ? String(raw.compose_file_path) : undefined,
    composeYaml: raw.compose_yaml ? String(raw.compose_yaml) : undefined,
    registryId: raw.registry_id ? String(raw.registry_id) : undefined,
    exposedPort: raw.exposed_port ? Number(raw.exposed_port) : 8080,
    containerNames: Array.isArray(raw.container_names) ? raw.container_names.map(String) : [],
    customEnvText: String(raw.custom_env_text ?? ''),
    availableAtBuildTime: Boolean(raw.available_at_build_time ?? true),
    injectedEnvText: String(raw.injected_env_text ?? ''),
    advanced: {
      pushToDeploy: Boolean(adv.pushToDeploy ?? true),
      namespaceContainerNames: Boolean(adv.namespaceContainerNames ?? false),
      deployHookUrl: String(adv.deployHookUrl ?? ''),
      healthCheckPath:
        adv.healthCheckPath !== undefined && adv.healthCheckPath !== null
          ? String(adv.healthCheckPath)
          : defaultHealthCheckPath(String(raw.build_type ?? '')),
      healthCheckIntervalSec: Number(adv.healthCheckIntervalSec ?? 10),
      healthCheckTimeoutSec: Number(adv.healthCheckTimeoutSec ?? 3),
      healthCheckRetries: Number(adv.healthCheckRetries ?? 3),
      customBuildCommand: String(adv.customBuildCommand ?? ''),
      customDeployCommand: String(adv.customDeployCommand ?? ''),
      customStartCommand: String(adv.customStartCommand ?? ''),
      customPostDeployCommand: String(adv.customPostDeployCommand ?? ''),
      postDeployWebhooks: Array.isArray(adv.postDeployWebhooks)
        ? (adv.postDeployWebhooks as AppAdvancedConfig['postDeployWebhooks'])
        : [],
    },
    maxRetainedReleases: Number(raw.max_retained_releases ?? 3),
    status: String(raw.status ?? 'pending') as ApplicationItem['status'],
    boundEndpoint: String(raw.bound_endpoint ?? 'pending'),
    processes: procs,
  };
}

function mapStack(raw: Record<string, unknown>): StackItem {
  return {
    id: String(raw.id ?? ''),
    projectSlug: String(raw.project_slug ?? ''),
    environment: String(raw.environment ?? 'production'),
    name: String(raw.name ?? ''),
    nodeName: String(raw.node_name ?? 'unassigned'),
    sourceType: (raw.source_type === 'git' ? 'git' : 'inline') as StackItem['sourceType'],
    services: Array.isArray(raw.services) ? (raw.services as StackItem['services']) : [],
    composeYaml: String(raw.compose_yaml ?? ''),
    status: String(raw.status ?? 'running') as StackItem['status'],
  };
}

function mapContainer(raw: Record<string, unknown>): ContainerItem {
  return {
    id: String(raw.id ?? ''),
    shortId: String(raw.short_id ?? ''),
    name: String(raw.name ?? ''),
    nodeName: String(raw.node_name ?? 'unknown'),
    image: String(raw.image ?? ''),
    managed: Boolean(raw.managed),
    isSystem: Boolean(raw.is_system),
    managedOwner: raw.managed_owner ? String(raw.managed_owner) : null,
    state: String(raw.state ?? 'running') as ContainerItem['state'],
    planName: String(raw.plan_name ?? 'Unassigned'),
    cpuPct: Number(raw.cpu_pct ?? 0),
    memMb: Number(raw.mem_mb ?? 0),
    memLimitMb: Number(raw.mem_limit_mb ?? 0),
    diskMb: Number(raw.disk_mb ?? 0),
    boundPort: raw.bound_port ? String(raw.bound_port) : null,
    restartPolicy: String(raw.restart_policy ?? 'unless-stopped') as ContainerRestartPolicy,
    ports: Array.isArray(raw.ports) ? raw.ports.map(String) : [],
    mounts: Array.isArray(raw.mounts) ? raw.mounts.map(String) : [],
    networks: Array.isArray(raw.networks) ? raw.networks.map(String) : [],
    envPreview: (raw.env_preview ?? {}) as Record<string, string>,
    labels: (raw.labels ?? {}) as Record<string, string>,
    createdAt: String(raw.created_at ?? ''),
  };
}

function mapVolume(raw: Record<string, unknown>): VolumeItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    nodeName: String(raw.node_name ?? 'unknown'),
    driver: String(raw.driver ?? 'local'),
    sizeBytes:
      raw.size_bytes !== undefined && raw.size_bytes !== null ? Number(raw.size_bytes) : undefined,
    sizeMb: Number(raw.size_mb ?? 0),
    inUse: Boolean(raw.in_use),
    attachedContainers: Array.isArray(raw.attached_containers)
      ? raw.attached_containers.map(String)
      : [],
    backupEnabled: Boolean(raw.backup_enabled),
  };
}

function mapNetwork(raw: Record<string, unknown>): NetworkItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    nodeName: String(raw.node_name ?? 'unknown'),
    driver: String(raw.driver ?? 'bridge') as NetworkItem['driver'],
    subnet: String(raw.subnet ?? 'auto'),
    internalOnly: Boolean(raw.internal_only),
    managed: Boolean(raw.managed),
    inUse: Boolean(raw.in_use),
    attachedContainers: Array.isArray(raw.attached_containers)
      ? raw.attached_containers.map(String)
      : [],
  };
}

function mapImage(raw: Record<string, unknown>): ImageItem {
  return {
    id: String(raw.id ?? ''),
    shortId: String(raw.short_id ?? ''),
    repository: String(raw.repository ?? ''),
    tag: String(raw.tag ?? 'latest'),
    digest: String(raw.digest ?? ''),
    nodeName: String(raw.node_name ?? 'unknown'),
    sizeMb: Number(raw.size_mb ?? 0),
    architecture: (raw.architecture === 'arm64' ? 'arm64' : 'amd64') as ImageItem['architecture'],
    createdAt: String(raw.created_at ?? ''),
    inUse: Boolean(raw.in_use),
    dangling: Boolean(raw.dangling),
    usedByContainers: Array.isArray(raw.used_by_containers)
      ? raw.used_by_containers.map(String)
      : [],
    registrySource: String(raw.registry_source ?? 'Docker Hub'),
    exposedPorts: Array.isArray(raw.exposed_ports) ? raw.exposed_ports.map(String) : [],
    layersCount: Number(raw.layers_count ?? 0),
  };
}

function mapDomain(raw: Record<string, unknown>): DomainItem {
  return {
    id: String(raw.id ?? ''),
    projectSlug: raw.project_slug ? String(raw.project_slug) : undefined,
    environmentId: raw.environment_id ? String(raw.environment_id) : undefined,
    appId: raw.app_id ? String(raw.app_id) : undefined,
    hostname: String(raw.hostname ?? ''),
    target: String(raw.target ?? ''),
    targetPort:
      raw.target_port !== undefined && raw.target_port !== null ? Number(raw.target_port) : null,
    targetService: raw.target_service ? String(raw.target_service) : null,
    routingMode: (raw.routing_mode === 'direct_worker'
      ? 'direct_worker'
      : 'edge_1hop') as DomainItem['routingMode'],
    sslMode: String(raw.ssl_mode ?? 'wildcard') as DomainItem['sslMode'],
    dnsStatus: String(raw.dns_status ?? 'healthy') as DomainItem['dnsStatus'],
    sslStatus: String(raw.ssl_status ?? 'active') as DomainItem['sslStatus'],
    expiresAt: String(raw.expires_at ?? ''),
    middlewares: Array.isArray(raw.middlewares) ? raw.middlewares.map(String) : [],
  };
}

function mapClusterDomain(raw: Record<string, unknown>): ClusterDomainItem {
  return {
    id: String(raw.id ?? ''),
    baseDomain: String(raw.base_domain ?? ''),
    isWildcard: Boolean(raw.is_wildcard),
    dnsProvider: String(raw.dns_provider ?? 'cloudflare') as DnsProviderId,
    zoneId: String(raw.zone_id ?? ''),
    sslStatus: String(raw.ssl_status ?? 'active') as ClusterDomainItem['sslStatus'],
    sslExpiresAt: String(raw.ssl_expires_at ?? ''),
    isDefault: Boolean(raw.is_default),
    lastVerifiedAt: String(raw.last_verified_at ?? 'Never'),
  };
}

function mapTraefikMiddleware(raw: Record<string, unknown>): TraefikMiddlewareItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    traefikRef: String(raw.traefik_ref ?? raw.name ?? ''),
    source: (raw.source === 'custom_file'
      ? 'custom_file'
      : 'managed') as TraefikMiddlewareItem['source'],
    type: String(raw.type ?? 'headers_cors') as TraefikMiddlewareType,
    customDirective: raw.custom_directive ? String(raw.custom_directive) : undefined,
    configSummary: String(raw.config_summary ?? ''),
    config: (raw.config ?? {}) as Record<string, string>,
    isSystem: Boolean(raw.is_system),
    usedByCount: Number(raw.used_by_count ?? 0),
  };
}

function mapTraefikConfig(raw: Record<string, unknown>): TraefikConfigBundle {
  const vars = Array.isArray(raw.env_vars)
    ? (raw.env_vars as Record<string, unknown>[]).map((v) => ({
        key: String(v.key ?? ''),
        value: String(v.value ?? ''),
        isSecret: Boolean(v.is_secret ?? true),
      }))
    : [];
  return {
    acmeEmail: String(raw.acme_email ?? ''),
    dnsProviderPreset: String(raw.dns_provider_preset ?? 'cloudflare') as DnsProviderId,
    staticYaml: String(raw.static_yaml ?? ''),
    defaultStaticYaml: String(raw.default_static_yaml ?? ''),
    customDynamicYaml: String(raw.custom_dynamic_yaml ?? ''),
    envVars: vars,
    restartRequired: Boolean(raw.restart_required),
    lastRestartedAt: String(raw.last_restarted_at ?? 'Never'),
    updatedAt: String(raw.updated_at ?? ''),
    updatedBy: String(raw.updated_by ?? 'System'),
  };
}

function mapGitConnection(raw: Record<string, unknown>): GitConnectionItem {
  const manifestRaw =
    raw.github_manifest && typeof raw.github_manifest === 'object'
      ? (raw.github_manifest as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    provider: (raw.provider === 'ssh_key'
      ? 'ssh_key'
      : 'github_app') as GitConnectionItem['provider'],
    accountOrHost: String(raw.account_or_host ?? ''),
    appId: raw.app_id ? String(raw.app_id) : null,
    appSlug: raw.app_slug ? String(raw.app_slug) : null,
    htmlUrl: raw.html_url ? String(raw.html_url) : null,
    installationId: raw.installation_id ? String(raw.installation_id) : null,
    isOrg: Boolean(raw.is_org),
    installUrl: raw.install_url ? String(raw.install_url) : null,
    status: String(raw.status ?? 'pending_registration') as GitConnectionItem['status'],
    lastError: raw.last_error ? String(raw.last_error) : null,
    publicKeyPreview: raw.public_key_preview ? String(raw.public_key_preview) : undefined,
    githubManifest: manifestRaw
      ? {
          actionUrl: String(manifestRaw.action_url ?? ''),
          manifestJson: String(manifestRaw.manifest_json ?? ''),
          state: String(manifestRaw.state ?? ''),
        }
      : undefined,
    createdAt: String(raw.created_at ?? ''),
  };
}

function mapGitRepository(raw: Record<string, unknown>): GitRepositoryItem {
  const dirs = Array.isArray(raw.detected_dirs)
    ? (raw.detected_dirs as Record<string, unknown>[]).map((d) => ({
        path: String(d.path ?? '/'),
        label: String(d.label ?? ''),
        buildType: String(d.build_type ?? 'dockerfile') as GitRepositoryItem['frameworkHint'],
        suggestedName: String(d.suggested_name ?? ''),
      }))
    : [];
  return {
    id: String(raw.id ?? ''),
    connectionId: String(raw.connection_id ?? ''),
    fullName: String(raw.full_name ?? ''),
    name: String(raw.name ?? ''),
    htmlUrl: raw.html_url ? String(raw.html_url) : undefined,
    cloneUrl: raw.clone_url ? String(raw.clone_url) : undefined,
    isPrivate: Boolean(raw.is_private),
    language: String(raw.language ?? ''),
    frameworkHint: String(raw.framework_hint ?? 'dockerfile') as GitRepositoryItem['frameworkHint'],
    updatedAt: String(raw.updated_at ?? ''),
    defaultBranch: String(raw.default_branch ?? 'main'),
    isMonorepo: Boolean(raw.is_monorepo),
    detectedDirs: dirs,
  };
}

function mapDeployment(raw: Record<string, unknown>): DeploymentItem {
  return {
    id: String(raw.id ?? ''),
    projectSlug: raw.project_slug ? String(raw.project_slug) : undefined,
    environmentId: raw.environment_id ? String(raw.environment_id) : undefined,
    appId: raw.app_id ? String(raw.app_id) : undefined,
    appName: String(raw.app_name ?? ''),
    environment: String(raw.environment ?? 'production'),
    commitSha: String(raw.commit_sha ?? 'latest'),
    commitMessage: String(raw.commit_message ?? ''),
    buildNode: String(raw.build_node ?? ''),
    targetNode: String(raw.target_node ?? ''),
    trigger: String(raw.trigger ?? 'manual') as DeploymentItem['trigger'],
    status: String(raw.status ?? 'running') as DeploymentItem['status'],
    duration: String(raw.duration ?? '0s'),
    isPinned: Boolean(raw.is_pinned),
    isActive: Boolean(raw.is_active),
    createdAt: String(raw.created_at ?? ''),
    logs: Array.isArray(raw.logs) ? raw.logs.map(String) : [],
  };
}

function mapNotificationChannel(raw: Record<string, unknown>): NotificationChannelItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    type: String(raw.type ?? 'smtp') as NotificationChannelType,
    providerPreset: raw.provider_preset ? (String(raw.provider_preset) as SmtpPresetId) : null,
    targetSummary: String(raw.target_summary ?? ''),
    config: (raw.config ?? {}) as Record<string, string | boolean>,
    hasSecret: Boolean(raw.has_secret),
    isSystemMailer: Boolean(raw.is_system_mailer),
    isEnabled: Boolean(raw.is_enabled),
    lastTestedAt: raw.last_tested_at ? String(raw.last_tested_at) : null,
    lastTestStatus: raw.last_test_status
      ? (String(raw.last_test_status) as NotificationChannelItem['lastTestStatus'])
      : null,
  };
}

function mapS3Destination(raw: Record<string, unknown>): S3DestinationItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    providerPreset: String(raw.provider_preset ?? 'custom') as S3PresetId,
    endpointUrl: String(raw.endpoint_url ?? ''),
    region: String(raw.region ?? 'us-east-1'),
    bucket: String(raw.bucket ?? ''),
    prefix: String(raw.prefix ?? ''),
    pathStyle: Boolean(raw.path_style),
    accessKeyPreview: String(raw.access_key_preview ?? '••••••'),
    hasEncryptionPassphrase: Boolean(raw.has_encryption_passphrase),
    isDefault: Boolean(raw.is_default),
    status: String(raw.status ?? 'healthy') as S3DestinationItem['status'],
    lastTestedAt: String(raw.last_tested_at ?? 'Never'),
    usedByPoliciesCount: Number(raw.used_by_policies_count ?? 0),
    createdAt: String(raw.created_at ?? ''),
  };
}

function mapBackupPolicy(raw: Record<string, unknown>): BackupPolicyItem {
  return {
    id: String(raw.id ?? ''),
    projectSlug: raw.project_slug ? String(raw.project_slug) : undefined,
    appId: raw.app_id ? String(raw.app_id) : undefined,
    name: String(raw.name ?? ''),
    nodeName: String(raw.node_name ?? ''),
    targetRef: String(raw.target_ref ?? ''),
    engine: String(raw.engine ?? 'pg_dump') as BackupPolicyItem['engine'],
    schedule: String(raw.schedule ?? '0 2 * * *'),
    destinations: Array.isArray(raw.destinations) ? raw.destinations.map(String) : [],
    retention: String(raw.retention ?? '7d / 4w / 3m'),
    retentionDaily: Number(raw.retention_daily ?? 7),
    retentionWeekly: Number(raw.retention_weekly ?? 4),
    retentionMonthly: Number(raw.retention_monthly ?? 3),
    isEnabled: Boolean(raw.is_enabled ?? true),
    selectedDatabases: Array.isArray(raw.selected_databases)
      ? raw.selected_databases.map(String)
      : [],
    retainedSnapshotsCount: Number(raw.retained_snapshots_count ?? 0),
    lastStatus: String(raw.last_status ?? 'pending') as BackupPolicyItem['lastStatus'],
    lastSize: String(raw.last_size ?? '0 MB'),
    lastRunAt: String(raw.last_run_at ?? 'Never'),
    format: String(raw.format ?? '.dump.zst') as BackupPolicyItem['format'],
    useLocalTempBuffer: Boolean(raw.use_local_temp_buffer),
  };
}

function mapBackupSnapshot(raw: Record<string, unknown>): BackupSnapshotItem {
  return {
    id: String(raw.id ?? ''),
    policyId: String(raw.policy_id ?? ''),
    destinationName: String(raw.destination_name ?? 'Default S3'),
    trigger: String(raw.trigger ?? 'manual') as BackupSnapshotItem['trigger'],
    retentionTier: String(raw.retention_tier ?? 'daily') as BackupSnapshotItem['retentionTier'],
    status: String(raw.status ?? 'healthy') as BackupSnapshotItem['status'],
    format: String(raw.format ?? '.dump.zst') as BackupSnapshotItem['format'],
    sizeLabel: String(raw.size_label ?? '0 MB'),
    sizeMb: Number(raw.size_mb ?? 0),
    durationLabel: String(raw.duration_label ?? '0s'),
    createdAt: String(raw.created_at ?? ''),
    expiresLabel: String(raw.expires_label ?? 'Per GFS policy'),
    objectKey: String(raw.object_key ?? ''),
    logSummary: Array.isArray(raw.log_summary) ? raw.log_summary.map(String) : [],
  };
}

function mapScheduledTask(raw: Record<string, unknown>): ScheduledTaskItem {
  return {
    id: String(raw.id ?? ''),
    projectSlug: raw.project_slug ? String(raw.project_slug) : undefined,
    appId: raw.app_id ? String(raw.app_id) : undefined,
    name: String(raw.name ?? ''),
    target: String(raw.target ?? ''),
    cron: String(raw.cron ?? ''),
    command: String(raw.command ?? ''),
    mode: (raw.mode === 'ephemeral_container'
      ? 'ephemeral_container'
      : 'docker_exec') as ScheduledTaskItem['mode'],
    isEnabled: Boolean(raw.is_enabled ?? true),
    lastStatus: String(raw.last_status ?? 'pending') as ScheduledTaskItem['lastStatus'],
    lastExitCode: Number(raw.last_exit_code ?? 0),
    lastDuration: String(raw.last_duration ?? '0s'),
    lastRunAt: String(raw.last_run_at ?? 'Never'),
  };
}

function mapSecuritySettings(raw: Record<string, unknown>): SecuritySettings {
  return {
    dashboardAccessMode: String(raw.dashboard_access_mode ?? 'public') as DashboardAccessMode,
    allowedCidrs: Array.isArray(raw.allowed_cidrs) ? raw.allowed_cidrs.map(String) : [],
    includeEncryptionKeyInBackup: Boolean(raw.include_encryption_key_in_backup),
    recoveryKeyPreview: String(raw.recovery_key_preview ?? ''),
    recoveryKeyFull: String(raw.recovery_key_full ?? ''),
    updatedAt: String(raw.updated_at ?? ''),
  };
}

function mapNode(n: Record<string, unknown>): NodeItem {
  return {
    id: String(n.id ?? ''),
    name: String(n.name ?? ''),
    hostname: n.hostname ? String(n.hostname) : undefined,
    roles: (Array.isArray(n.roles) ? n.roles : ['runtime']) as ('runtime' | 'builder')[],
    maxConcurrentBuilds: Number(n.max_concurrent_builds ?? 1),
    meshProvider: String(n.mesh_provider ?? 'tailscale') as NodeItem['meshProvider'],
    privateIp: String(n.private_ip ?? ''),
    publicIp: n.public_ip ? String(n.public_ip) : null,
    enableDirectEdge: Boolean(n.enable_direct_edge),
    isControlPlane: Boolean(n.is_control_plane),
    architecture: String(n.architecture ?? 'amd64') as NodeItem['architecture'],
    supportsDiskQuota: Boolean(n.supports_disk_quota),
    diskCleanupThresholdPct: Number(n.disk_cleanup_threshold_pct ?? 85),
    status: String(n.status ?? 'online') as NodeItem['status'],
    cpuPct: Number(n.cpu_pct ?? 0),
    ramUsedGb: Number(n.ram_used_gb ?? 0),
    ramTotalGb: Number(n.ram_total_gb ?? 0),
    diskUsedPct: Number(n.disk_used_pct ?? 0),
    dockerVersion: String(n.docker_version ?? 'unknown'),
    agentVersion: String(n.agent_version ?? 'v1.0.0'),
    latestAgentVersion:
      typeof n.latest_agent_version === 'string' && n.latest_agent_version.length > 0
        ? n.latest_agent_version
        : null,
    agentUpdateAvailable: Boolean(n.agent_update_available),
    uptime: String(n.uptime ?? 'just joined'),
    containersCount: Number(n.containers_count ?? 0),
    labels: Array.isArray(n.labels) ? n.labels.map(String) : [],
  };
}

function mapGeneralSettings(raw: Record<string, unknown>): GeneralSettings {
  const certRaw = (raw.hub_certificate as Record<string, unknown> | undefined) ?? {};
  const releaseRaw = raw.latest_agent_release as Record<string, unknown> | null | undefined;
  return {
    instanceName: String(raw.instance_name ?? 'Dockhub'),
    panelUrl: String(raw.panel_url ?? ''),
    hubMeshAddr: String(raw.hub_mesh_addr ?? '127.0.0.1:9443'),
    hubIsLoopback: typeof raw.hub_is_loopback === 'boolean' ? raw.hub_is_loopback : undefined,
    defaultMeshProvider: String(
      raw.default_mesh_provider ?? 'tailscale',
    ) as GeneralSettings['defaultMeshProvider'],
    timezone: String(raw.timezone ?? 'UTC'),
    syncTraefikPanelConfig: Boolean(raw.sync_traefik_panel_config ?? true),
    canManage: Boolean(raw.can_manage ?? false),
    traefikSynced: typeof raw.traefik_synced === 'boolean' ? raw.traefik_synced : undefined,
    hubCertificate: {
      certLoaded: Boolean(certRaw.cert_loaded ?? false),
      sanIps: Array.isArray(certRaw.san_ips) ? certRaw.san_ips.map(String) : [],
      sanDns: Array.isArray(certRaw.san_dns) ? certRaw.san_dns.map(String) : [],
      configuredHost: String(certRaw.configured_host ?? ''),
      hubIpCovered: Boolean(certRaw.hub_ip_covered ?? false),
    },
    latestAgentRelease: releaseRaw
      ? {
          version: String(releaseRaw.version ?? ''),
          commit: String(releaseRaw.commit ?? ''),
          builtAt: String(releaseRaw.built_at ?? ''),
          architectures: Array.isArray(releaseRaw.architectures)
            ? releaseRaw.architectures.map(String)
            : [],
        }
      : null,
  };
}

export const httpApiClient: DockhubApiClient = {
  login: async (input) => {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: input.email,
        password: input.password,
        totp_code: input.totpCode || undefined,
        issue_token: true,
        device_name: 'dockhub-web-spa',
      }),
    });

    const body = (await res.json()) as Record<string, unknown>;
    if (res.status === 202 && Boolean(body.requires_two_factor)) {
      return { requiresTwoFactor: true };
    }
    if (!res.ok) {
      const errors = body.errors as Record<string, string[]> | undefined;
      const firstErr = errors ? Object.values(errors)[0]?.[0] : undefined;
      throw new ApiRequestError(res.status, firstErr || String(body.message ?? 'Login failed.'));
    }

    const token = body.token ? String(body.token) : null;
    setStoredAuthToken(token);
    const user = body.user ? mapCurrentUser(body.user as Record<string, unknown>) : undefined;
    return { requiresTwoFactor: false, user, token };
  },
  logout: async () => {
    try {
      await requestJson('/auth/logout', { method: 'POST' });
    } finally {
      setStoredAuthToken(null);
      setStoredWorkspaceId(null);
    }
  },
  forgotPassword: (email) =>
    requestJson('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  exchangeOAuthCode: async (code) => {
    const res = await requestJson<Record<string, unknown>>('/auth/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    const token = typeof res.token === 'string' ? res.token : null;
    if (token) {
      setStoredAuthToken(token);
    }
    const me = await httpApiClient.getCurrentUser();
    return {
      requiresTwoFactor: false,
      user: me,
      token: token ?? undefined,
    };
  },
  listPublicAuthProviders: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/auth/providers');
    return (res.data ?? []).map((p) => ({
      id: String(p.id ?? ''),
      driver: String(p.driver ?? 'oidc') as AuthProviderDriver,
      name: String(p.name ?? ''),
      redirectUrl: String(p.redirect_url ?? ''),
    }));
  },
  getSudoStatus: async () => {
    const res = await requestJson<Record<string, unknown>>('/auth/sudo/status');
    return {
      active: Boolean(res.active),
      remainingSeconds: Number(res.remaining_seconds ?? 0),
    };
  },
  confirmSudo: async (input) => {
    const res = await requestJson<Record<string, unknown>>('/auth/sudo/confirm', {
      method: 'POST',
      body: JSON.stringify({
        password: input.password || undefined,
        totp_code: input.totpCode || undefined,
      }),
    });
    return {
      active: Boolean(res.active),
      remainingSeconds: Number(res.remaining_seconds ?? 0),
    };
  },
  lockSudo: async () => {
    const res = await requestJson<Record<string, unknown>>('/auth/sudo/lock', { method: 'POST' });
    return {
      active: Boolean(res.active),
      remainingSeconds: Number(res.remaining_seconds ?? 0),
    };
  },

  getCurrentUser: async () =>
    mapCurrentUser(await requestJson<Record<string, unknown>>('/auth/me')),
  updateCurrentProfile: async (input) =>
    mapCurrentUser(
      await requestJson<Record<string, unknown>>('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          email: input.email,
          avatar_url: input.avatarUrl,
        }),
      }),
    ),
  changePassword: async (input) => {
    await requestJson('/auth/password', {
      method: 'PUT',
      body: JSON.stringify({
        current_password: input.currentPassword,
        new_password: input.newPassword,
        new_password_confirmation: input.newPassword,
      }),
    });
  },
  switchWorkspace: async (workspaceId) => {
    setStoredWorkspaceId(workspaceId);
    return mapCurrentUser(
      await requestJson<Record<string, unknown>>('/auth/workspace', {
        method: 'PUT',
        body: JSON.stringify({ workspace_id: workspaceId }),
      }),
    );
  },
  createWorkspace: async (input) => {
    const raw = await requestJson<Record<string, unknown>>('/workspaces', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        slug: input.slug,
      }),
    });
    return {
      id: String(raw.id ?? ''),
      name: String(raw.name ?? ''),
      slug: String(raw.slug ?? ''),
      role: String(raw.role ?? 'Owner'),
    };
  },
  updateWorkspace: async (id, input) => {
    const raw = await requestJson<Record<string, unknown>>(`/workspaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: input.name,
        slug: input.slug,
      }),
    });
    return {
      id: String(raw.id ?? ''),
      name: String(raw.name ?? ''),
      slug: String(raw.slug ?? ''),
      role: String(raw.role ?? 'Owner'),
    };
  },
  deleteWorkspace: (id) => requestJson(`/workspaces/${id}`, { method: 'DELETE' }),
  setupTwoFactor: async () => {
    const raw = await requestJson<Record<string, unknown>>('/auth/2fa/setup', { method: 'POST' });
    return {
      secret: String(raw.secret ?? ''),
      provisioningUri: String(raw.provisioning_uri ?? ''),
    };
  },
  confirmTwoFactor: async (code) => {
    const raw = await requestJson<Record<string, unknown>>('/auth/2fa/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    return { twoFactorEnabled: Boolean(raw.two_factor_enabled) };
  },
  disableTwoFactor: async () => {
    const raw = await requestJson<Record<string, unknown>>('/auth/2fa', { method: 'DELETE' });
    return { twoFactorEnabled: Boolean(raw.two_factor_enabled) };
  },
  listUserIdentities: async () => {
    const res = await requestJson<{
      data?: Record<string, unknown>[];
      has_password?: boolean;
    }>('/auth/identities');
    return {
      data: (res.data ?? []).map(
        (item): UserIdentityItem => ({
          id: String(item.id ?? ''),
          providerId: String(item.provider_id ?? ''),
          providerName: String(item.provider_name ?? 'SSO Provider'),
          providerDriver: String(item.provider_driver ?? 'oidc') as AuthProviderDriver,
          providerSubject: String(item.provider_subject ?? ''),
          email: String(item.email ?? ''),
          lastLoginAt: item.last_login_at ? String(item.last_login_at) : null,
        }),
      ),
      hasPassword: Boolean(res.has_password ?? true),
    };
  },
  startSsoLink: async (providerId) => {
    const res = await requestJson<{ authorization_url?: string }>(
      `/auth/oauth/${providerId}/link`,
      { method: 'POST' },
    );
    return { authorizationUrl: String(res.authorization_url ?? '') };
  },
  unlinkUserIdentity: (identityId) =>
    requestJson(`/auth/identities/${identityId}`, { method: 'DELETE' }),
  listApiTokens: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/auth/tokens');
    return (res.data ?? []).map((t) => ({
      id: String(t.id ?? ''),
      name: String(t.name ?? ''),
      prefix: String(t.prefix ?? ''),
      lastUsedAt: t.last_used_at ? String(t.last_used_at) : 'Never',
      createdAt: t.created_at ? String(t.created_at) : 'Just now',
    }));
  },
  createApiToken: async (name) => {
    const t = await requestJson<Record<string, unknown>>('/auth/tokens', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    const plainTextToken =
      typeof t.plain_text_token === 'string' && t.plain_text_token.length > 0
        ? t.plain_text_token
        : undefined;
    return {
      id: String(t.id ?? ''),
      name: String(t.name ?? ''),
      prefix: String(t.prefix ?? ''),
      plainTextToken,
      lastUsedAt: 'Never',
      createdAt: t.created_at ? String(t.created_at) : 'Just now',
    };
  },
  revokeApiToken: (id) => requestJson(`/auth/tokens/${id}`, { method: 'DELETE' }),

  listUsers: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/users');
    return (res.data ?? []).map(mapUserAccount);
  },
  createUser: async (input) =>
    mapUserAccount(
      await requestJson<Record<string, unknown>>('/users', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          email: input.email,
          password: input.password,
          role: input.role,
          is_super_admin: input.isSuperAdmin,
        }),
      }),
    ),
  updateUser: async (id, input) =>
    mapUserAccount(
      await requestJson<Record<string, unknown>>(`/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          email: input.email,
          password: input.password || undefined,
          role: input.role,
          is_super_admin: input.isSuperAdmin,
        }),
      }),
    ),
  deleteUser: (id) => requestJson(`/users/${id}`, { method: 'DELETE' }),

  listRoles: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/roles');
    return (res.data ?? []).map(mapRoleItem);
  },
  createRole: async (input) =>
    mapRoleItem(
      await requestJson<Record<string, unknown>>('/roles', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    ),
  updateRole: async (id, input) =>
    mapRoleItem(
      await requestJson<Record<string, unknown>>(`/roles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    ),
  deleteRole: (id) => requestJson(`/roles/${id}`, { method: 'DELETE' }),

  listNotificationChannels: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/notification-channels');
    return (res.data ?? []).map(mapNotificationChannel);
  },
  createNotificationChannel: async (input) =>
    mapNotificationChannel(
      await requestJson<Record<string, unknown>>('/notification-channels', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          type: input.type,
          provider_preset: input.providerPreset,
          target_summary: input.targetSummary,
          config: input.config,
          is_system_mailer: input.isSystemMailer,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  updateNotificationChannel: async (id, input) =>
    mapNotificationChannel(
      await requestJson<Record<string, unknown>>(`/notification-channels/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          provider_preset: input.providerPreset,
          target_summary: input.targetSummary,
          config: input.config,
          is_system_mailer: input.isSystemMailer,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  deleteNotificationChannel: (id) =>
    requestJson(`/notification-channels/${id}`, { method: 'DELETE' }),
  testNotificationChannel: (id, recipientEmail) =>
    requestJson(`/notification-channels/${id}/test`, {
      method: 'POST',
      body: JSON.stringify(recipientEmail ? { recipient_email: recipientEmail } : {}),
    }),
  testSmtpDraft: (input) =>
    requestJson('/notification-channels/test-smtp', {
      method: 'POST',
      body: JSON.stringify({
        channel_id: input.channelId,
        host: input.host,
        port: input.port,
        encryption: input.encryption,
        username: input.username || undefined,
        password: input.password || undefined,
        from_name: input.fromName || undefined,
        from_address: input.fromAddress,
        recipient_email: input.recipientEmail || undefined,
      }),
    }),

  listAuthProviders: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/auth-providers');
    return (res.data ?? []).map(mapAuthProvider);
  },
  createAuthProvider: async (input) =>
    mapAuthProvider(
      await requestJson<Record<string, unknown>>('/auth-providers', {
        method: 'POST',
        body: JSON.stringify({
          driver: input.driver,
          name: input.name,
          client_id: input.clientId,
          client_secret: input.clientSecret,
          discovery_url: input.discoveryUrl,
          scopes: input.scopes,
          allowed_domains: input.allowedDomains,
          allow_auto_register: input.allowAutoRegister,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  updateAuthProvider: async (id, input) =>
    mapAuthProvider(
      await requestJson<Record<string, unknown>>(`/auth-providers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          driver: input.driver,
          name: input.name,
          client_id: input.clientId,
          client_secret: input.clientSecret || undefined,
          discovery_url: input.discoveryUrl,
          scopes: input.scopes,
          allowed_domains: input.allowedDomains,
          allow_auto_register: input.allowAutoRegister,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  deleteAuthProvider: (id) => requestJson(`/auth-providers/${id}`, { method: 'DELETE' }),

  listNodes: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/nodes');
    return (res.data ?? []).map(mapNode);
  },
  createNodeEnrollmentToken: async (input) => {
    const res = await requestJson<Record<string, unknown>>('/nodes/enrollment-tokens', {
      method: 'POST',
      body: JSON.stringify({
        mesh_provider: input.meshProvider,
        roles: input.roles,
        max_concurrent_builds: input.maxConcurrentBuilds,
        reusable: input.reusable,
      }),
    });
    return {
      id: String(res.id ?? ''),
      token: String(res.token ?? ''),
      installCommand: String(res.install_command ?? ''),
      hubMeshAddr: typeof res.hub_mesh_addr === 'string' ? res.hub_mesh_addr : undefined,
      hubIsLoopback: typeof res.hub_is_loopback === 'boolean' ? res.hub_is_loopback : undefined,
      meshProvider: String(res.mesh_provider ?? input.meshProvider) as NodeItem['meshProvider'],
      presetRoles: (Array.isArray(res.preset_roles) ? res.preset_roles : input.roles) as (
        | 'runtime'
        | 'builder'
      )[],
      presetMaxConcurrentBuilds: Number(
        res.preset_max_concurrent_builds ?? input.maxConcurrentBuilds,
      ),
      reusable: Boolean(res.reusable),
      expiresAt: String(res.expires_at ?? ''),
    };
  },
  updateNode: async (id, input) => {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.roles !== undefined) body.roles = input.roles;
    if (input.maxConcurrentBuilds !== undefined) {
      body.max_concurrent_builds = input.maxConcurrentBuilds;
    }
    if (input.enableDirectEdge !== undefined) body.enable_direct_edge = input.enableDirectEdge;
    if (input.labels !== undefined) body.labels = input.labels;
    const raw = await requestJson<Record<string, unknown>>(`/nodes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return mapNode(raw);
  },
  removeNode: (id) => requestJson(`/nodes/${id}`, { method: 'DELETE' }),
  upgradeNodeAgent: async (id) => {
    const res = await requestJson<Record<string, unknown>>(`/nodes/${id}/upgrade-agent`, {
      method: 'POST',
    });
    return {
      status: String(res.status ?? 'upgrading'),
      nodeId: String(res.node_id ?? id),
      previousVersion: String(res.previous_version ?? 'unknown'),
      targetVersion: String(res.target_version ?? ''),
      sha256: String(res.sha256 ?? ''),
    };
  },

  getGeneralSettings: async () => {
    const raw = await requestJson<Record<string, unknown>>('/settings/general');
    return mapGeneralSettings(raw);
  },
  updateGeneralSettings: async (input) => {
    const raw = await requestJson<Record<string, unknown>>('/settings/general', {
      method: 'PATCH',
      body: JSON.stringify({
        instance_name: input.instanceName,
        panel_url: input.panelUrl,
        hub_mesh_addr: input.hubMeshAddr,
        default_mesh_provider: input.defaultMeshProvider,
        timezone: input.timezone,
        sync_traefik_panel_config: input.syncTraefikPanelConfig,
      }),
    });
    return mapGeneralSettings(raw);
  },

  listProjects: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/projects');
    return (res.data ?? []).map(mapProject);
  },
  createProject: async (input) =>
    mapProject(
      await requestJson<Record<string, unknown>>('/projects', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    ),
  updateProject: async (slug, input) =>
    mapProject(
      await requestJson<Record<string, unknown>>(`/projects/${slug}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    ),
  addProjectEnvironment: async (slug, name) =>
    mapProject(
      await requestJson<Record<string, unknown>>(`/projects/${slug}/environments`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    ),
  renameProjectEnvironment: async (slug, envId, newName) =>
    mapProject(
      await requestJson<Record<string, unknown>>(`/projects/${slug}/environments/${envId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: newName }),
      }),
    ),
  deleteProjectEnvironment: async (slug, envId) =>
    mapProject(
      await requestJson<Record<string, unknown>>(`/projects/${slug}/environments/${envId}`, {
        method: 'DELETE',
      }),
    ),
  deleteProject: (slug) => requestJson(`/projects/${slug}`, { method: 'DELETE' }),

  listGitRepositories: async (connectionId, refresh = false) => {
    const params = new URLSearchParams();
    if (connectionId) params.set('connection_id', connectionId);
    if (refresh) params.set('refresh', '1');
    const qs = params.toString();
    const res = await requestJson<{
      data: Record<string, unknown>[];
      meta?: {
        connection_status?: string | null;
        install_url?: string | null;
        error?: string | null;
      };
    }>(qs ? `/git-repositories?${qs}` : '/git-repositories');
    if (connectionId && res.meta?.connection_status === 'connected' && res.meta?.error) {
      throw new Error(res.meta.error);
    }
    return (res.data ?? []).map(mapGitRepository);
  },

  listApplications: async (projectSlug) => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>(
      projectSlug ? `/projects/${projectSlug}/applications` : '/applications',
    );
    return (res.data ?? []).map(mapApplication);
  },
  createApplication: async (input) =>
    mapApplication(
      await requestJson<Record<string, unknown>>(`/projects/${input.projectSlug}/applications`, {
        method: 'POST',
        body: JSON.stringify({
          environment_id: input.environmentId,
          name: input.name,
          node_name: input.nodeName,
          source_type: input.sourceType,
          git_connection_id: input.gitConnectionId,
          repo: input.repo,
          branch: input.branch,
          is_monorepo: input.isMonorepo ?? false,
          root_directory: input.rootDirectory,
          use_repo_root_context: input.useRepoRootContext ?? false,
          watch_paths: input.watchPaths ?? [],
          build_type: input.buildType,
          php_runtime: input.phpRuntime,
          dockerfile_path: input.dockerfilePath,
          compose_file_path: input.composeFilePath,
          compose_yaml: input.composeYaml,
          registry_id: input.registryId,
          exposed_port: input.exposedPort,
        }),
      }),
    ),
  updateApplication: async (id, input) =>
    mapApplication(
      await requestJson<Record<string, unknown>>(`/applications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          node_name: input.nodeName,
          build_node_name: input.buildNodeName,
          repo: input.repo,
          branch: input.branch,
          is_monorepo: input.isMonorepo,
          root_directory: input.rootDirectory,
          use_repo_root_context: input.useRepoRootContext,
          watch_paths: input.watchPaths,
          build_type: input.buildType,
          php_runtime: input.phpRuntime,
          dockerfile_path: input.dockerfilePath,
          compose_file_path: input.composeFilePath,
          compose_yaml: input.composeYaml,
          registry_id: input.registryId,
          exposed_port: input.exposedPort,
          custom_env_text: input.customEnvText,
          available_at_build_time: input.availableAtBuildTime,
          advanced: input.advanced,
          max_retained_releases: input.maxRetainedReleases,
          processes: input.processes?.map((p) => ({
            id: p.id,
            replicas: p.replicas,
            resource_plan_id: p.resourcePlanId ?? null,
            plan_name: p.planName,
          })),
        }),
      }),
    ),
  deleteApplication: (id) => requestJson(`/applications/${id}`, { method: 'DELETE' }),
  discoverApplicationEnv: async (id) => {
    const res = await requestJson<{
      data?: Record<string, unknown>[];
      sources?: string[];
      note?: string | null;
    }>(`/applications/${id}/discover-env`);
    return {
      data: (res.data ?? []).map(
        (item): DiscoveredEnvItem => ({
          key: String(item.key ?? ''),
          defaultValue:
            item.default_value !== undefined && item.default_value !== null
              ? String(item.default_value)
              : null,
          required: Boolean(item.required),
          source: String(item.source ?? 'source'),
          configured: Boolean(item.configured),
        }),
      ),
      sources: Array.isArray(res.sources) ? res.sources.map(String) : [],
      note: res.note ? String(res.note) : null,
    };
  },
  triggerApplicationDeploy: async (id) =>
    mapDeployment(
      await requestJson<Record<string, unknown>>(`/applications/${id}/deploy`, { method: 'POST' }),
    ),
  regenerateDeployHook: async (id) =>
    mapApplication(
      await requestJson<Record<string, unknown>>(`/applications/${id}/deploy-hook/regenerate`, {
        method: 'POST',
      }),
    ),
  listStacks: async (projectSlug) => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>(
      projectSlug ? `/projects/${projectSlug}/stacks` : '/stacks',
    );
    return (res.data ?? []).map(mapStack);
  },
  createStack: async (input) =>
    mapStack(
      await requestJson<Record<string, unknown>>(`/projects/${input.projectSlug}/stacks`, {
        method: 'POST',
        body: JSON.stringify({
          environment: input.environment,
          name: input.name,
          node_name: input.nodeName,
          compose_yaml: input.composeYaml,
        }),
      }),
    ),
  updateStackYaml: async (stackId, composeYaml) =>
    mapStack(
      await requestJson<Record<string, unknown>>(`/stacks/${stackId}`, {
        method: 'PATCH',
        body: JSON.stringify({ compose_yaml: composeYaml }),
      }),
    ),

  listDeployments: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/deployments');
    return (res.data ?? []).map(mapDeployment);
  },
  toggleDeploymentPin: async (id) =>
    mapDeployment(
      await requestJson<Record<string, unknown>>(`/deployments/${id}/pin`, { method: 'POST' }),
    ),
  rollbackDeployment: async (id) =>
    mapDeployment(
      await requestJson<Record<string, unknown>>(`/deployments/${id}/rollback`, { method: 'POST' }),
    ),

  listContainers: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/containers');
    return (res.data ?? []).map(mapContainer);
  },
  adoptContainer: async (id) =>
    mapContainer(
      await requestJson<Record<string, unknown>>(`/containers/${id}/adopt`, { method: 'POST' }),
    ),
  resizeContainer: async (id, plan) =>
    mapContainer(
      await requestJson<Record<string, unknown>>(`/containers/${id}/resources`, {
        method: 'PATCH',
        body: JSON.stringify({ resource_plan_id: plan.id }),
      }),
    ),
  updateContainer: async (id, input) =>
    mapContainer(
      await requestJson<Record<string, unknown>>(`/containers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          restart_policy: input.restartPolicy,
          resource_plan_id: input.plan?.id,
          env_preview: input.envPreview,
          labels: input.labels,
        }),
      }),
    ),
  containerAction: async (id, action) => {
    await requestJson(`/containers/${id}/${action}`, { method: 'POST' });
  },

  listImages: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/images');
    return (res.data ?? []).map(mapImage);
  },
  pullImage: async (input) =>
    mapImage(
      await requestJson<Record<string, unknown>>('/images/pull', {
        method: 'POST',
        body: JSON.stringify({
          node_name: input.nodeName,
          image_ref: input.imageRef,
          registry_source: input.registrySource,
        }),
      }),
    ),
  deleteImage: (id) => requestJson(`/images/${id}`, { method: 'DELETE' }),
  pruneImages: async (nodeName) => {
    const res = await requestJson<Record<string, unknown>>('/images/prune', {
      method: 'POST',
      body: JSON.stringify({ node_name: nodeName }),
    });
    return {
      removedCount: Number(res.removed_count ?? 0),
      reclaimedMb: Number(res.reclaimed_mb ?? 0),
    };
  },

  listVolumes: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/volumes');
    return (res.data ?? []).map(mapVolume);
  },
  createVolume: async (input) =>
    mapVolume(
      await requestJson<Record<string, unknown>>('/volumes', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          node_name: input.nodeName,
          driver: input.driver,
        }),
      }),
    ),
  deleteVolume: (id) => requestJson(`/volumes/${id}`, { method: 'DELETE' }),
  pruneVolumes: async (nodeName) => {
    const res = await requestJson<Record<string, unknown>>('/volumes/prune', {
      method: 'POST',
      body: JSON.stringify({ node_name: nodeName }),
    });
    return {
      removedCount: Number(res.removed_count ?? 0),
      reclaimedMb: Number(res.reclaimed_mb ?? 0),
    };
  },
  listVolumeFiles: async (volumeId, path) => {
    const res = await requestJson<{ data: VolumeFileEntry[] }>(
      `/volumes/${volumeId}/files?path=${encodeURIComponent(path)}`,
    );
    return res.data ?? [];
  },
  mutateVolumeFile: async (volumeId, input) => {
    await requestJson(`/volumes/${volumeId}/files`, {
      method: 'POST',
      body: JSON.stringify({
        action: input.action,
        path: input.path,
        name: input.name,
        new_name: input.newName,
      }),
    });
  },

  listNetworks: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/networks');
    return (res.data ?? []).map(mapNetwork);
  },
  createNetwork: async (input) =>
    mapNetwork(
      await requestJson<Record<string, unknown>>('/networks', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          node_name: input.nodeName,
          driver: input.driver,
          subnet: input.subnet,
          internal_only: input.internalOnly,
        }),
      }),
    ),
  deleteNetwork: (id) => requestJson(`/networks/${id}`, { method: 'DELETE' }),
  attachNetworkContainer: async (networkId, containerName) =>
    mapNetwork(
      await requestJson<Record<string, unknown>>(`/networks/${networkId}/attach`, {
        method: 'POST',
        body: JSON.stringify({ container: containerName }),
      }),
    ),
  detachNetworkContainer: async (networkId, containerName) =>
    mapNetwork(
      await requestJson<Record<string, unknown>>(`/networks/${networkId}/detach`, {
        method: 'POST',
        body: JSON.stringify({ container: containerName }),
      }),
    ),

  listDomains: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/domains');
    return (res.data ?? []).map(mapDomain);
  },
  createDomain: async (input) =>
    mapDomain(
      await requestJson<Record<string, unknown>>('/domains', {
        method: 'POST',
        body: JSON.stringify({
          project_slug: input.projectSlug,
          environment_id: input.environmentId,
          app_id: input.appId,
          hostname: input.hostname,
          target: input.target,
          target_port: input.targetPort ?? null,
          target_service: input.targetService ?? null,
          routing_mode: input.routingMode,
          ssl_mode: input.sslMode,
          middlewares: input.middlewares,
        }),
      }),
    ),
  updateDomain: async (id, input) =>
    mapDomain(
      await requestJson<Record<string, unknown>>(`/domains/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          hostname: input.hostname,
          target: input.target,
          target_port: input.targetPort ?? null,
          target_service: input.targetService ?? null,
          routing_mode: input.routingMode,
          ssl_mode: input.sslMode,
          middlewares: input.middlewares,
        }),
      }),
    ),
  deleteDomain: (id) => requestJson(`/domains/${id}`, { method: 'DELETE' }),

  listClusterDomains: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/cluster-domains');
    return (res.data ?? []).map(mapClusterDomain);
  },
  createClusterDomain: async (input) =>
    mapClusterDomain(
      await requestJson<Record<string, unknown>>('/cluster-domains', {
        method: 'POST',
        body: JSON.stringify({
          base_domain: input.baseDomain,
          is_wildcard: input.isWildcard,
          dns_provider: input.dnsProvider,
          zone_id: input.zoneId,
          is_default: input.isDefault,
        }),
      }),
    ),
  updateClusterDomain: async (id, input) =>
    mapClusterDomain(
      await requestJson<Record<string, unknown>>(`/cluster-domains/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          base_domain: input.baseDomain,
          is_wildcard: input.isWildcard,
          dns_provider: input.dnsProvider,
          zone_id: input.zoneId,
          is_default: input.isDefault,
        }),
      }),
    ),
  deleteClusterDomain: (id) => requestJson(`/cluster-domains/${id}`, { method: 'DELETE' }),
  verifyClusterDomain: (id) => requestJson(`/cluster-domains/${id}/verify`, { method: 'POST' }),

  listTraefikMiddlewares: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/traefik/middlewares');
    return (res.data ?? []).map(mapTraefikMiddleware);
  },
  createTraefikMiddleware: async (input) =>
    mapTraefikMiddleware(
      await requestJson<Record<string, unknown>>('/traefik/middlewares', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    ),
  updateTraefikMiddleware: async (id, input) =>
    mapTraefikMiddleware(
      await requestJson<Record<string, unknown>>(`/traefik/middlewares/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    ),
  deleteTraefikMiddleware: (id) => requestJson(`/traefik/middlewares/${id}`, { method: 'DELETE' }),

  getTraefikConfig: async () =>
    mapTraefikConfig(await requestJson<Record<string, unknown>>('/traefik/config')),
  updateTraefikStaticConfig: async (input) =>
    mapTraefikConfig(
      await requestJson<Record<string, unknown>>('/traefik/config/static', {
        method: 'PUT',
        body: JSON.stringify({ static_yaml: input.staticYaml, acme_email: input.acmeEmail }),
      }),
    ),
  resetTraefikStaticConfig: async () =>
    mapTraefikConfig(
      await requestJson<Record<string, unknown>>('/traefik/config/static/reset', {
        method: 'POST',
      }),
    ),
  updateTraefikCustomConfig: async (customDynamicYaml) =>
    mapTraefikConfig(
      await requestJson<Record<string, unknown>>('/traefik/config/custom', {
        method: 'PUT',
        body: JSON.stringify({ yaml: customDynamicYaml }),
      }),
    ),
  updateTraefikEnvVars: async (input) =>
    mapTraefikConfig(
      await requestJson<Record<string, unknown>>('/traefik/config/env', {
        method: 'PUT',
        body: JSON.stringify({
          dns_provider_preset: input.dnsProviderPreset,
          env_vars: input.envVars.map((v) => ({
            key: v.key,
            value: v.value,
            is_secret: v.isSecret,
          })),
        }),
      }),
    ),
  restartTraefik: async () =>
    mapTraefikConfig(
      await requestJson<Record<string, unknown>>('/traefik/restart', { method: 'POST' }),
    ),

  listRegistries: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/registries');
    return (res.data ?? []).map(mapRegistry);
  },
  createRegistry: async (input) =>
    mapRegistry(
      await requestJson<Record<string, unknown>>('/registries', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          url: input.url,
          username: input.username,
          password: input.password || undefined,
          port: input.port,
          description: input.description,
          is_managed_zot: input.isManagedZot,
          node_name: input.nodeName,
        }),
      }),
    ),
  updateRegistry: async (id, input) =>
    mapRegistry(
      await requestJson<Record<string, unknown>>(`/registries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          url: input.url,
          username: input.username,
          password: input.password || undefined,
          description: input.description,
          is_managed_zot: input.isManagedZot,
          node_name: input.nodeName,
        }),
      }),
    ),
  redeployRegistry: async (id) =>
    mapRegistry(
      await requestJson<Record<string, unknown>>(`/registries/${id}/redeploy`, {
        method: 'POST',
      }),
    ),
  deleteRegistry: (id) => requestJson(`/registries/${id}`, { method: 'DELETE' }),

  listGitConnections: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/git-connections');
    return (res.data ?? []).map(mapGitConnection);
  },
  createGitConnection: async (input) =>
    mapGitConnection(
      await requestJson<Record<string, unknown>>('/git-connections', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          provider: input.provider,
          account_or_host: input.accountOrHost,
          is_org: input.isOrg ?? false,
        }),
      }),
    ),
  initiateGithubManifest: async (id) =>
    mapGitConnection(
      await requestJson<Record<string, unknown>>(`/git-connections/${id}/github/manifest`, {
        method: 'POST',
      }),
    ),
  syncGitConnection: async (id) => {
    const raw = await requestJson<{
      connection: Record<string, unknown>;
      repositories_count?: number;
      error?: string;
    }>(`/git-connections/${id}/sync`, {
      method: 'POST',
    });
    return {
      connection: mapGitConnection(raw.connection ?? {}),
      repositoriesCount: Number(raw.repositories_count ?? 0),
      error: raw.error,
    };
  },
  updateGitConnection: async (id, input) =>
    mapGitConnection(
      await requestJson<Record<string, unknown>>(`/git-connections/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          account_or_host: input.accountOrHost,
        }),
      }),
    ),
  deleteGitConnection: (id) => requestJson(`/git-connections/${id}`, { method: 'DELETE' }),

  listBackupPolicies: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/backups/policies');
    return (res.data ?? []).map(mapBackupPolicy);
  },
  createBackupPolicy: async (input) =>
    mapBackupPolicy(
      await requestJson<Record<string, unknown>>('/backups/policies', {
        method: 'POST',
        body: JSON.stringify({
          project_slug: input.projectSlug,
          app_id: input.appId,
          name: input.name,
          node_name: input.nodeName,
          target_ref: input.targetRef,
          engine: input.engine,
          schedule: input.schedule,
          destinations: input.destinations,
          retention_daily: input.retentionDaily,
          retention_weekly: input.retentionWeekly,
          retention_monthly: input.retentionMonthly,
          is_enabled: input.isEnabled,
          selected_databases: input.selectedDatabases,
          use_local_temp_buffer: input.useLocalTempBuffer,
        }),
      }),
    ),
  updateBackupPolicy: async (id, input) => {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.nodeName !== undefined) body.node_name = input.nodeName;
    if (input.targetRef !== undefined) body.target_ref = input.targetRef;
    if (input.engine !== undefined) body.engine = input.engine;
    if (input.schedule !== undefined) body.schedule = input.schedule;
    if (input.destinations !== undefined) body.destinations = input.destinations;
    if (input.selectedDatabases !== undefined) body.selected_databases = input.selectedDatabases;
    if (input.retentionDaily !== undefined) body.retention_daily = input.retentionDaily;
    if (input.retentionWeekly !== undefined) body.retention_weekly = input.retentionWeekly;
    if (input.retentionMonthly !== undefined) body.retention_monthly = input.retentionMonthly;
    if (input.isEnabled !== undefined) body.is_enabled = input.isEnabled;
    if (input.useLocalTempBuffer !== undefined) {
      body.use_local_temp_buffer = input.useLocalTempBuffer;
    }
    return mapBackupPolicy(
      await requestJson<Record<string, unknown>>(`/backups/policies/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    );
  },
  deleteBackupPolicy: (id) => requestJson(`/backups/policies/${id}`, { method: 'DELETE' }),
  triggerBackupPolicy: async (id) =>
    mapBackupSnapshot(
      await requestJson<Record<string, unknown>>(`/backups/policies/${id}/run`, { method: 'POST' }),
    ),
  listBackupSnapshots: async (policyId) => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>(
      `/backups/policies/${policyId}/snapshots`,
    );
    return (res.data ?? []).map(mapBackupSnapshot);
  },
  downloadBackupSnapshot: async (snapshotId) => {
    const res = await requestJson<{
      download_url: string;
      expires_in_seconds: number;
      object_key: string;
    }>(`/backups/snapshots/${snapshotId}/download`);
    return {
      downloadUrl: res.download_url,
      expiresInSeconds: res.expires_in_seconds,
      objectKey: res.object_key,
    };
  },
  restoreBackupSnapshot: async (snapshotId, options) => {
    const res = await requestJson<{
      ok: boolean;
      snapshot_id: string;
      pre_restore_snapshot_id?: string | null;
      message: string;
    }>(`/backups/snapshots/${snapshotId}/restore`, {
      method: 'POST',
      body: JSON.stringify({
        skip_pre_restore: Boolean(options?.skipPreRestore),
      }),
    });
    return {
      ok: res.ok,
      snapshotId: res.snapshot_id,
      preRestoreSnapshotId: res.pre_restore_snapshot_id ?? null,
      message: res.message,
    };
  },
  deleteBackupSnapshot: (snapshotId) =>
    requestJson(`/backups/snapshots/${snapshotId}`, { method: 'DELETE' }),
  fetchContainerDatabases: async (containerRef, options) => {
    const params = new URLSearchParams();
    if (options?.engine) params.set('engine', options.engine);
    if (options?.nodeName) params.set('node_name', options.nodeName);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await requestJson<{ data: string[] }>(
      `/containers/${encodeURIComponent(containerRef)}/databases${qs}`,
    );
    return res.data ?? [];
  },

  listS3Destinations: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/backups/destinations');
    return (res.data ?? []).map(mapS3Destination);
  },
  createS3Destination: async (input) =>
    mapS3Destination(
      await requestJson<Record<string, unknown>>('/backups/destinations', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          provider_preset: input.providerPreset,
          endpoint_url: input.endpointUrl,
          region: input.region,
          bucket: input.bucket,
          prefix: input.prefix,
          path_style: input.pathStyle,
          access_key: input.accessKey,
          secret_key: input.secretKey,
          encryption_passphrase: input.encryptionPassphrase,
          is_default: input.isDefault,
        }),
      }),
    ),
  updateS3Destination: async (id, input) =>
    mapS3Destination(
      await requestJson<Record<string, unknown>>(`/backups/destinations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          provider_preset: input.providerPreset,
          endpoint_url: input.endpointUrl,
          region: input.region,
          bucket: input.bucket,
          prefix: input.prefix,
          path_style: input.pathStyle,
          access_key: input.accessKey,
          secret_key: input.secretKey,
          encryption_passphrase: input.encryptionPassphrase,
          is_default: input.isDefault,
        }),
      }),
    ),
  deleteS3Destination: (id) => requestJson(`/backups/destinations/${id}`, { method: 'DELETE' }),
  testS3Destination: async (id) => {
    const res = await requestJson<Record<string, unknown>>(`/backups/destinations/${id}/test`, {
      method: 'POST',
    });
    return {
      ok: Boolean(res.ok),
      latencyMs: Number(res.latency_ms ?? 0),
      message: String(res.message ?? ''),
    };
  },
  testS3DestinationConfig: async (input) => {
    const res = await requestJson<Record<string, unknown>>('/backups/destinations/test', {
      method: 'POST',
      body: JSON.stringify({
        destination_id: input.destinationId,
        endpoint_url: input.endpointUrl,
        region: input.region,
        bucket: input.bucket,
        path_style: input.pathStyle,
        access_key: input.accessKey || undefined,
        secret_key: input.secretKey || undefined,
      }),
    });
    return {
      ok: Boolean(res.ok),
      latencyMs: Number(res.latency_ms ?? 0),
      message: String(res.message ?? ''),
    };
  },

  listScheduledTasks: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/scheduler/tasks');
    return (res.data ?? []).map(mapScheduledTask);
  },
  createScheduledTask: async (input) =>
    mapScheduledTask(
      await requestJson<Record<string, unknown>>('/scheduler/tasks', {
        method: 'POST',
        body: JSON.stringify({
          project_slug: input.projectSlug,
          app_id: input.appId,
          name: input.name,
          target: input.target,
          cron: input.cron,
          command: input.command,
          mode: input.mode,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  updateScheduledTask: async (id, input) =>
    mapScheduledTask(
      await requestJson<Record<string, unknown>>(`/scheduler/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          target: input.target,
          cron: input.cron,
          command: input.command,
          mode: input.mode,
          is_enabled: input.isEnabled,
        }),
      }),
    ),
  deleteScheduledTask: (id) => requestJson(`/scheduler/tasks/${id}`, { method: 'DELETE' }),

  getSystemVersion: async (refresh = false) => {
    const suffix = refresh ? '?refresh=1' : '';
    const r = await requestJson<Record<string, unknown>>(`/system/version${suffix}`);
    return {
      installedVersion: String(r.installed_version ?? '1.0.0-dev'),
      latestVersion: String(r.latest_version ?? r.installed_version ?? '1.0.0-dev'),
      updateAvailable: Boolean(r.update_available),
      releaseNotes: String(r.release_notes ?? ''),
      publishedAt: r.published_at ? String(r.published_at) : null,
      releaseUrl: String(r.release_url ?? ''),
      checkedAt: String(r.checked_at ?? ''),
      timezone: r.timezone ? String(r.timezone) : 'UTC',
      runtimeStack: String(r.runtime_stack ?? 'Laravel 13 · Go 1.24 · React 19'),
      updateCommand: String(r.update_command ?? 'sudo dockhub server update --version=latest'),
    };
  },

  getSecuritySettings: async () =>
    mapSecuritySettings(await requestJson<Record<string, unknown>>('/settings/security')),
  updateSecuritySettings: async (input) =>
    mapSecuritySettings(
      await requestJson<Record<string, unknown>>('/settings/security', {
        method: 'PATCH',
        body: JSON.stringify({
          dashboard_access_mode: input.dashboardAccessMode,
          allowed_cidrs: input.allowedCidrs,
          include_encryption_key_in_backup: input.includeEncryptionKeyInBackup,
        }),
      }),
    ),

  listMetrics: async (range, nodeId) => {
    const qs = new URLSearchParams({ range });
    if (nodeId) qs.set('node_id', nodeId);
    const res = await requestJson<{ data: Record<string, unknown>[] }>(`/metrics?${qs.toString()}`);
    return (res.data ?? []).map((p) => ({
      time: String(p.time ?? ''),
      cpuPct: Number(p.cpu_pct ?? 0),
      ramPct: Number(p.ram_pct ?? 0),
      diskPct: Number(p.disk_pct ?? 0),
      netMbps: Number(p.net_mbps ?? 0),
    }));
  },
  listAlertRules: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/alerts/rules');
    return (res.data ?? []).map((r) => ({
      id: String(r.id ?? ''),
      rule: String(r.rule ?? ''),
      eventType: String(r.event_type ?? ''),
      channels: String(r.channels ?? ''),
      cooldown: String(r.cooldown ?? '15m'),
      enabled: Boolean(r.enabled),
    }));
  },
  listAuditLogs: async (opts) => {
    const qs = new URLSearchParams();
    if (opts?.applicationId) qs.set('application_id', opts.applicationId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await requestJson<{ data: Record<string, unknown>[] }>(`/audit-logs${suffix}`);
    return (res.data ?? []).map((l) => ({
      id: String(l.id ?? ''),
      actor: String(l.actor ?? 'System'),
      action: String(l.action ?? ''),
      target: String(l.target ?? '-'),
      targetType: l.target_type ? String(l.target_type) : null,
      targetId: l.target_id ? String(l.target_id) : null,
      ip: String(l.ip ?? '-'),
      createdAt: String(l.created_at ?? ''),
    }));
  },

  listResourcePlans: async () => {
    const res = await requestJson<{ data: Record<string, unknown>[] }>('/resource-plans');
    return (res.data ?? []).map(mapResourcePlan);
  },
  createResourcePlan: async (input) =>
    mapResourcePlan(
      await requestJson<Record<string, unknown>>('/resource-plans', {
        method: 'POST',
        body: JSON.stringify({
          name: input.name,
          cpu_millicores: input.cpuMillicores,
          memory_mb: input.ramMb,
          pids_limit: input.pids,
          disk_limit_mb: input.diskLimitMb,
          is_unlimited: input.isUnlimited,
        }),
      }),
    ),
  updateResourcePlan: async (id, input) =>
    mapResourcePlan(
      await requestJson<Record<string, unknown>>(`/resource-plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: input.name,
          cpu_millicores: input.cpuMillicores,
          memory_mb: input.ramMb,
          pids_limit: input.pids,
          disk_limit_mb: input.diskLimitMb,
          is_unlimited: input.isUnlimited,
        }),
      }),
    ),
  deleteResourcePlan: (id) => requestJson(`/resource-plans/${id}`, { method: 'DELETE' }),

  listPermissions: async () => {
    const res = await requestJson<{ data: PermissionGroup[] }>('/permissions');
    return res.data ?? [];
  },
  listTemplates: async () => {
    const res = await requestJson<{ data: TemplateCatalogItem[] }>('/templates');
    return res.data ?? [];
  },
  issueStreamTicket: async (input) => {
    const res = await requestJson<Record<string, unknown>>('/streams/tickets', {
      method: 'POST',
      body: JSON.stringify({
        kind: input.kind,
        node_id: input.nodeId,
        container_id: input.containerId,
        shell: input.shell,
      }),
    });
    return {
      ticket: String(res.ticket ?? ''),
      expiresInSeconds: Number(res.expires_in_seconds ?? 30),
      wsUrl: String(res.ws_url ?? ''),
    };
  },
};
