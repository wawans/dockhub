import type { StatusKind } from '@/components/patterns/StatusBadge';

export type S3PresetId = 'r2' | 'b2' | 'oci' | 'aws' | 'minio' | 'custom';
export type SmtpPresetId = 'resend' | 'gmail' | 'brevo' | 'mailgun' | 'postmark' | 'custom';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface PublicAuthProviderItem {
  id: string;
  driver: AuthProviderDriver;
  name: string;
  redirectUrl: string;
}

export interface LoginResult {
  requiresTwoFactor: boolean;
  user?: CurrentUser;
  token?: string | null;
}

export interface SudoStatus {
  active: boolean;
  remainingSeconds: number;
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  initials: string;
  avatarUrl: string | null;
  isSuperAdmin?: boolean;
  twoFactorEnabled: boolean;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
}

export interface UserAccountItem {
  id: string;
  name: string;
  email: string;
  role: string;
  isSuperAdmin: boolean;
  twoFactorEnabled: boolean;
  status: StatusKind;
  lastLoginAt: string;
}

export interface ApiTokenItem {
  id: string;
  name: string;
  prefix: string;
  plainTextToken?: string;
  lastUsedAt: string;
  createdAt: string;
}

export interface NodeEnrollmentTokenResult {
  id: string;
  token: string;
  installCommand: string;
  hubMeshAddr?: string;
  hubIsLoopback?: boolean;
  meshProvider: 'tailscale' | 'headscale' | 'custom';
  presetRoles: ('runtime' | 'builder')[];
  presetMaxConcurrentBuilds: number;
  reusable: boolean;
  expiresAt: string;
}

export interface NodeItem {
  id: string;
  name: string;
  hostname?: string;
  roles: ('runtime' | 'builder')[];
  maxConcurrentBuilds: number;
  meshProvider: 'tailscale' | 'headscale' | 'custom';
  privateIp: string;
  publicIp: string | null;
  enableDirectEdge: boolean;
  isControlPlane?: boolean;
  architecture: 'amd64' | 'arm64';
  supportsDiskQuota: boolean;
  diskCleanupThresholdPct: number;
  status: StatusKind;
  cpuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  diskUsedPct: number;
  dockerVersion: string;
  agentVersion: string;
  latestAgentVersion?: string | null;
  agentUpdateAvailable?: boolean;
  uptime: string;
  containersCount: number;
  labels: string[];
}

export interface AgentUpgradeResult {
  status: string;
  nodeId: string;
  previousVersion: string;
  targetVersion: string;
  sha256: string;
}

export interface HubCertificateDiagnostic {
  certLoaded: boolean;
  sanIps: string[];
  sanDns: string[];
  configuredHost: string;
  hubIpCovered: boolean;
}

export interface LatestAgentReleaseInfo {
  version: string;
  commit: string;
  builtAt: string;
  architectures: string[];
}

export interface GeneralSettings {
  instanceName: string;
  panelUrl: string;
  hubMeshAddr: string;
  hubIsLoopback?: boolean;
  defaultMeshProvider: 'tailscale' | 'headscale' | 'custom';
  timezone: string;
  syncTraefikPanelConfig: boolean;
  canManage: boolean;
  traefikSynced?: boolean;
  hubCertificate: HubCertificateDiagnostic;
  latestAgentRelease: LatestAgentReleaseInfo | null;
}

export interface GeneralSettingsUpdateInput {
  instanceName: string;
  panelUrl: string;
  hubMeshAddr: string;
  defaultMeshProvider: 'tailscale' | 'headscale' | 'custom';
  timezone: string;
  syncTraefikPanelConfig: boolean;
}

export interface AppProcessItem {
  id: string;
  type: 'web' | 'worker' | 'scheduler';
  name: string;
  command: string;
  replicas: number;
  resourcePlanId?: string | null;
  planName: string;
  status: StatusKind;
  cpuPct: number;
  cpuLimitMillicores?: number | null;
  ramMb: number;
  ramLimitMb: number;
}

export interface ProjectEnvironmentItem {
  id: string;
  name: string;
}

export interface AppWebhookItem {
  id: string;
  name: string;
  url: string;
  events: ('deploy_succeeded' | 'deploy_failed')[];
  isEnabled: boolean;
}

export interface AppAdvancedConfig {
  pushToDeploy: boolean;
  namespaceContainerNames: boolean;
  deployHookUrl: string;
  healthCheckPath: string;
  healthCheckIntervalSec: number;
  healthCheckTimeoutSec: number;
  healthCheckRetries: number;
  customBuildCommand: string;
  customDeployCommand: string;
  customStartCommand: string;
  customPostDeployCommand: string;
  postDeployWebhooks: AppWebhookItem[];
}

export interface GitRepositoryItem {
  id: string;
  connectionId: string;
  fullName: string;
  name: string;
  htmlUrl?: string;
  cloneUrl?: string;
  isPrivate?: boolean;
  language: string;
  frameworkHint: 'laravel_preset' | 'railpack' | 'dockerfile' | 'compose';
  updatedAt: string;
  defaultBranch: string;
  isMonorepo: boolean;
  detectedDirs: {
    path: string;
    label: string;
    buildType: 'laravel_preset' | 'railpack' | 'dockerfile' | 'compose';
    suggestedName: string;
  }[];
}

export interface GitHubManifestPayload {
  actionUrl: string;
  manifestJson: string;
  state: string;
}

export interface GitConnectionSyncResult {
  connection: GitConnectionItem;
  repositoriesCount: number;
  error?: string;
}

export interface ApplicationItem {
  id: string;
  projectSlug: string;
  environmentId: string;
  environment: string;
  name: string;
  hostname: string;
  nodeId?: string;
  nodeName: string;
  buildNodeName: string;
  sourceType: 'git' | 'image' | 'compose';
  gitConnectionId?: string;
  repo: string;
  branch: string;
  isMonorepo: boolean;
  rootDirectory: string;
  useRepoRootContext: boolean;
  watchPaths: string[];
  buildType: 'laravel_preset' | 'railpack' | 'dockerfile' | 'image' | 'compose';
  phpRuntime?: 'frankenphp' | 'fpm_nginx';
  dockerfilePath?: string;
  composeFilePath?: string;
  composeYaml?: string;
  registryId?: string;
  exposedPort?: number;
  services?: StackServiceItem[];
  containerNames: string[];
  customEnvText: string;
  availableAtBuildTime: boolean;
  injectedEnvText: string;
  advanced: AppAdvancedConfig;
  releaseCommand?: string;
  maxRetainedReleases: number;
  status: StatusKind;
  boundEndpoint: string;
  processes: AppProcessItem[];
}

export interface StackServiceItem {
  name: string;
  image: string;
  port: string;
  domain?: string;
  status: StatusKind;
}

export interface StackItem {
  id: string;
  projectSlug: string;
  environment: string;
  name: string;
  nodeName: string;
  sourceType: 'inline' | 'git';
  services: StackServiceItem[];
  composeYaml: string;
  status: StatusKind;
}

export interface ProjectItem {
  slug: string;
  name: string;
  description: string;
  environments: ProjectEnvironmentItem[];
  appsCount: number;
  stacksCount: number;
  status: StatusKind;
}

export interface DeploymentItem {
  id: string;
  projectSlug?: string;
  environmentId?: string;
  appId?: string;
  appName: string;
  environment: string;
  commitSha: string;
  commitMessage: string;
  buildNode: string;
  targetNode: string;
  trigger: 'git_push' | 'manual' | 'rollback' | 'webhook';
  status: StatusKind;
  duration: string;
  isPinned: boolean;
  isActive: boolean;
  createdAt: string;
  logs: string[];
}

export type ContainerRestartPolicy = 'no' | 'always' | 'unless-stopped' | 'on-failure';

export interface ContainerItem {
  id: string;
  shortId: string;
  name: string;
  nodeName: string;
  image: string;
  managed: boolean;
  isSystem?: boolean;
  managedOwner: string | null;
  state: StatusKind;
  planName: string;
  cpuPct: number;
  memMb: number;
  memLimitMb: number;
  diskMb: number;
  boundPort: string | null;
  restartPolicy: ContainerRestartPolicy;
  ports: string[];
  mounts: string[];
  networks: string[];
  envPreview: Record<string, string>;
  labels: Record<string, string>;
  createdAt: string;
}

export interface ImageItem {
  id: string;
  shortId: string;
  repository: string;
  tag: string;
  digest: string;
  nodeName: string;
  sizeMb: number;
  architecture: 'amd64' | 'arm64';
  createdAt: string;
  inUse: boolean;
  dangling: boolean;
  usedByContainers: string[];
  registrySource: string;
  exposedPorts: string[];
  layersCount: number;
}

export interface VolumeFileEntry {
  id: string;
  name: string;
  path: string;
  kind: 'dir' | 'file';
  sizeLabel: string;
  permissions: string;
  modifiedAt: string;
}

export interface VolumeItem {
  id: string;
  name: string;
  nodeName: string;
  driver: string;
  sizeBytes?: number;
  sizeMb: number;
  inUse: boolean;
  attachedContainers: string[];
  backupEnabled: boolean;
}

export interface NetworkItem {
  id: string;
  name: string;
  nodeName: string;
  driver: 'bridge' | 'macvlan' | 'overlay';
  subnet: string;
  internalOnly: boolean;
  managed: boolean;
  inUse: boolean;
  attachedContainers: string[];
}

export type DnsProviderId =
  | 'cloudflare'
  | 'route53'
  | 'digitalocean'
  | 'hetzner'
  | 'porkbun'
  | 'ovh'
  | 'custom_dns01'
  | 'manual';

export interface ClusterDomainItem {
  id: string;
  baseDomain: string;
  isWildcard: boolean;
  dnsProvider: DnsProviderId;
  zoneId: string;
  sslStatus: StatusKind;
  sslExpiresAt: string;
  isDefault: boolean;
  lastVerifiedAt: string;
}

export type TraefikMiddlewareType =
  | 'redirect_https'
  | 'rate_limit'
  | 'ip_allowlist'
  | 'basic_auth'
  | 'max_body'
  | 'headers_cors'
  | 'strip_prefix';

export type TraefikMiddlewareSource = 'managed' | 'custom_file';

export interface TraefikMiddlewareItem {
  id: string;
  name: string;
  traefikRef: string;
  source: TraefikMiddlewareSource;
  type: TraefikMiddlewareType;
  customDirective?: string;
  configSummary: string;
  config: Record<string, string>;
  isSystem: boolean;
  usedByCount: number;
}

export interface TraefikEnvVar {
  key: string;
  value: string;
  isSecret: boolean;
}

export interface TraefikConfigBundle {
  acmeEmail: string;
  dnsProviderPreset: DnsProviderId;
  staticYaml: string;
  defaultStaticYaml: string;
  customDynamicYaml: string;
  envVars: TraefikEnvVar[];
  restartRequired: boolean;
  lastRestartedAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface DomainItem {
  id: string;
  projectSlug?: string;
  environmentId?: string;
  appId?: string;
  hostname: string;
  target: string;
  targetPort?: number | null;
  targetService?: string | null;
  routingMode: 'edge_1hop' | 'direct_worker';
  sslMode: 'wildcard' | 'acme_dns01' | 'custom';
  dnsStatus: StatusKind;
  sslStatus: StatusKind;
  expiresAt: string;
  middlewares: string[];
}

export interface RegistryItem {
  id: string;
  name: string;
  url: string;
  username: string;
  isManagedZot: boolean;
  nodeName: string | null;
  status: StatusKind;
  containerName?: string | null;
  volumeName?: string | null;
  deployLogs?: string[];
  lastError?: string | null;
  description: string;
}

export type GitConnectionStatus =
  | 'connected'
  | 'pending_registration'
  | 'pending_install'
  | 'error'
  | StatusKind;

export interface GitConnectionItem {
  id: string;
  name: string;
  provider: 'github_app' | 'ssh_key';
  accountOrHost: string;
  appId?: string | null;
  appSlug?: string | null;
  htmlUrl?: string | null;
  installationId?: string | null;
  isOrg?: boolean;
  installUrl?: string | null;
  status: GitConnectionStatus;
  lastError?: string | null;
  publicKeyPreview?: string;
  githubManifest?: GitHubManifestPayload;
  createdAt: string;
}

export type RetentionTier = 'daily' | 'weekly' | 'monthly' | 'manual' | 'pre_restore';

export interface S3DestinationItem {
  id: string;
  name: string;
  providerPreset: S3PresetId;
  endpointUrl: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  accessKeyPreview: string;
  hasEncryptionPassphrase: boolean;
  isDefault: boolean;
  status: StatusKind;
  lastTestedAt: string;
  usedByPoliciesCount: number;
  createdAt: string;
}

export type BackupEngine = 'pg_dump' | 'mysqldump' | 'mongodump' | 'redis_rdb' | 'restic_volume';

export type BackupArtifactFormat =
  | '.dump'
  | '.sql.gz'
  | '.archive.gz'
  | '.rdb'
  | '.dump.zst'
  | '.sql.zst'
  | 'restic';

export interface BackupPolicyItem {
  id: string;
  projectSlug?: string;
  appId?: string;
  name: string;
  nodeName: string;
  targetRef: string;
  engine: BackupEngine;
  schedule: string;
  destinations: string[];
  retention: string;
  retentionDaily: number;
  retentionWeekly: number;
  retentionMonthly: number;
  isEnabled: boolean;
  selectedDatabases?: string[];
  retainedSnapshotsCount: number;
  lastStatus: StatusKind;
  lastSize: string;
  lastRunAt: string;
  format: BackupArtifactFormat;
  useLocalTempBuffer: boolean;
}

export interface BackupSnapshotItem {
  id: string;
  policyId: string;
  destinationName: string;
  trigger: 'scheduled' | 'manual' | 'pre_restore';
  retentionTier: RetentionTier;
  status: StatusKind;
  format: BackupArtifactFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel: string;
  createdAt: string;
  expiresLabel: string;
  objectKey: string;
  logSummary: string[];
}

export interface ScheduledTaskItem {
  id: string;
  projectSlug?: string;
  appId?: string;
  name: string;
  target: string;
  cron: string;
  command: string;
  mode: 'docker_exec' | 'ephemeral_container';
  isEnabled: boolean;
  lastStatus: StatusKind;
  lastExitCode: number;
  lastDuration: string;
  lastRunAt: string;
}

export type DashboardAccessMode = 'public' | 'ip_allowlist' | 'mesh_only';

export interface SecuritySettings {
  dashboardAccessMode: DashboardAccessMode;
  allowedCidrs: string[];
  includeEncryptionKeyInBackup: boolean;
  recoveryKeyPreview: string;
  recoveryKeyFull: string;
  updatedAt: string;
}

export interface AlertRuleItem {
  id: string;
  rule: string;
  eventType: string;
  channels: string;
  cooldown: string;
  enabled: boolean;
}

export interface AuditLogItem {
  id: string;
  actor: string;
  action: string;
  target: string;
  targetType?: string | null;
  targetId?: string | null;
  ip: string;
  createdAt: string;
}

export interface ResourcePlanItem {
  id: string;
  name: string;
  cpu: string;
  cpuMillicores: number | null;
  ram: string;
  ramMb: number | null;
  pids: number | null;
  disk: string;
  diskLimitMb: number | null;
  logs: string;
  isUnlimited: boolean;
  isSystem?: boolean;
}

export type NotificationChannelType = 'smtp' | 'telegram' | 'discord' | 'slack' | 'webhook';

export interface NotificationChannelItem {
  id: string;
  name: string;
  type: NotificationChannelType;
  providerPreset?: SmtpPresetId | null;
  targetSummary: string;
  config: Record<string, string | boolean>;
  hasSecret?: boolean;
  isSystemMailer: boolean;
  isEnabled: boolean;
  lastTestedAt: string | null;
  lastTestStatus?: StatusKind | null;
}

export type AuthProviderDriver = 'google' | 'github' | 'oidc';

export interface AuthProviderItem {
  id: string;
  driver: AuthProviderDriver;
  name: string;
  clientId: string;
  hasClientSecret: boolean;
  discoveryUrl: string | null;
  callbackUrl: string;
  scopes: string;
  allowedDomains: string[];
  allowAutoRegister: boolean;
  isEnabled: boolean;
}

export interface RoleItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
  membersCount: number;
}

export interface MetricPoint {
  time: string;
  cpuPct: number;
  ramPct: number;
  diskPct: number;
  netMbps: number;
}

export interface TemplateCatalogItem {
  id: string;
  name: string;
  category: string;
  desc: string;
}

export interface PermissionGroup {
  group: string;
  items: string[];
}

export interface SystemVersionInfo {
  installedVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  publishedAt: string | null;
  releaseUrl: string;
  checkedAt: string;
  timezone?: string;
  runtimeStack: string;
  updateCommand: string;
}

export interface TwoFactorSetupResult {
  secret: string;
  provisioningUri: string;
}

export interface UserIdentityItem {
  id: string;
  providerId: string;
  providerName: string;
  providerDriver: AuthProviderDriver;
  providerSubject: string;
  email: string;
  lastLoginAt: string | null;
}

export interface UserIdentitiesResponse {
  data: UserIdentityItem[];
  hasPassword: boolean;
}

export interface DiscoveredEnvItem {
  key: string;
  defaultValue: string | null;
  required: boolean;
  source: string;
  configured: boolean;
}

export interface DiscoveredEnvResult {
  data: DiscoveredEnvItem[];
  sources: string[];
  note?: string | null;
}
