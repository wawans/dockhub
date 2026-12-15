import { apiClient } from '@/api/client';
import type { ResourcePlanItem } from '@/api/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const queryKeys = {
  user: ['auth', 'me'] as const,
  userIdentities: ['auth', 'identities'] as const,
  publicAuthProviders: ['auth', 'providers'] as const,
  tokens: ['auth', 'tokens'] as const,
  users: ['users'] as const,
  roles: ['roles'] as const,
  notificationChannels: ['notification-channels'] as const,
  authProviders: ['auth-providers'] as const,
  nodes: ['nodes'] as const,
  projects: ['projects'] as const,
  applications: (slug?: string) => ['applications', slug ?? 'all'] as const,
  stacks: (slug?: string) => ['stacks', slug ?? 'all'] as const,
  deployments: ['deployments'] as const,
  containers: ['containers'] as const,
  volumes: ['volumes'] as const,
  volumeFiles: (id: string, path: string) => ['volumes', id, 'files', path] as const,
  networks: ['networks'] as const,
  images: ['images'] as const,
  domains: ['domains'] as const,
  clusterDomains: ['cluster-domains'] as const,
  traefikMiddlewares: ['traefik', 'middlewares'] as const,
  traefikConfig: ['traefik', 'config'] as const,
  registries: ['registries'] as const,
  gitConnections: ['git-connections'] as const,
  gitRepositories: (connectionId?: string) => ['git-repositories', connectionId ?? 'all'] as const,
  backups: ['backups', 'policies'] as const,
  backupSnapshots: (policyId: string) => ['backups', 'snapshots', policyId] as const,
  s3Destinations: ['backups', 'destinations'] as const,
  scheduler: ['scheduler', 'tasks'] as const,
  systemVersion: ['system', 'version'] as const,
  generalSettings: ['settings', 'general'] as const,
  securitySettings: ['settings', 'security'] as const,
  metrics: (range: '1h' | '24h' | '7d', nodeId?: string) =>
    ['metrics', range, nodeId ?? 'cluster'] as const,
  alerts: ['alerts', 'rules'] as const,
  auditLogs: (applicationId?: string) => ['audit-logs', applicationId ?? 'all'] as const,
  plans: ['resource-plans'] as const,
  permissions: ['permissions'] as const,
  templates: ['templates'] as const,
};

export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.user,
    queryFn: () => apiClient.getCurrentUser(),
    retry: false,
  });
}
export function usePublicAuthProviders() {
  return useQuery({
    queryKey: queryKeys.publicAuthProviders,
    queryFn: () => apiClient.listPublicAuthProviders(),
    retry: false,
  });
}
export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.login,
    onSuccess: (res) => {
      if (!res.requiresTwoFactor && res.user) {
        qc.setQueryData(queryKeys.user, res.user);
      }
    },
  });
}
export function useExchangeOAuthCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => apiClient.exchangeOAuthCode(code),
    onSuccess: (res) => {
      if (res.user) {
        qc.setQueryData(queryKeys.user, res.user);
      }
    },
  });
}
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.logout(),
    onSettled: () => {
      qc.clear();
    },
  });
}
export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) => apiClient.forgotPassword(email),
  });
}
export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.updateCurrentProfile,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useChangePassword() {
  return useMutation({ mutationFn: apiClient.changePassword });
}
export function useSwitchWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workspaceId: string) => apiClient.switchWorkspace(workspaceId),
    onSuccess: () => void qc.invalidateQueries(),
  });
}
export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createWorkspace,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useUpdateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name: string; slug?: string } }) =>
      apiClient.updateWorkspace(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useDeleteWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteWorkspace(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useSetupTwoFactor() {
  return useMutation({ mutationFn: () => apiClient.setupTwoFactor() });
}
export function useConfirmTwoFactor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => apiClient.confirmTwoFactor(code),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useDisableTwoFactor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.disableTwoFactor(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.user }),
  });
}
export function useUserIdentities() {
  return useQuery({
    queryKey: queryKeys.userIdentities,
    queryFn: () => apiClient.listUserIdentities(),
  });
}
export function useStartSsoLink() {
  return useMutation({
    mutationFn: (providerId: string) => apiClient.startSsoLink(providerId),
  });
}
export function useUnlinkUserIdentity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (identityId: string) => apiClient.unlinkUserIdentity(identityId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.userIdentities }),
  });
}
export function useApiTokens() {
  return useQuery({ queryKey: queryKeys.tokens, queryFn: () => apiClient.listApiTokens() });
}
export function useCreateApiToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiClient.createApiToken(name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.tokens }),
  });
}
export function useRevokeApiToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.revokeApiToken(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.tokens }),
  });
}

export function useUsers() {
  return useQuery({ queryKey: queryKeys.users, queryFn: () => apiClient.listUsers() });
}
export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createUser,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.users }),
  });
}
export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: {
        name: string;
        email: string;
        password?: string;
        role: string;
        isSuperAdmin: boolean;
      };
    }) => apiClient.updateUser(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.users }),
  });
}
export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteUser(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.users }),
  });
}

export function useRoles() {
  return useQuery({ queryKey: queryKeys.roles, queryFn: () => apiClient.listRoles() });
}
export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createRole,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.roles }),
  });
}
export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: { name: string; description: string; permissions: string[] };
    }) => apiClient.updateRole(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.roles }),
  });
}
export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteRole(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.roles }),
  });
}

export function useNotificationChannels() {
  return useQuery({
    queryKey: queryKeys.notificationChannels,
    queryFn: () => apiClient.listNotificationChannels(),
  });
}
export function useCreateNotificationChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createNotificationChannel,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.notificationChannels }),
  });
}
export function useUpdateNotificationChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateNotificationChannel>[1];
    }) => apiClient.updateNotificationChannel(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.notificationChannels }),
  });
}
export function useDeleteNotificationChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteNotificationChannel(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.notificationChannels }),
  });
}
export function useTestNotificationChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: string | { id: string; recipientEmail?: string }) =>
      typeof payload === 'string'
        ? apiClient.testNotificationChannel(payload)
        : apiClient.testNotificationChannel(payload.id, payload.recipientEmail),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.notificationChannels }),
  });
}
export function useTestSmtpDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.testSmtpDraft,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.notificationChannels }),
  });
}

export function useAuthProviders() {
  return useQuery({
    queryKey: queryKeys.authProviders,
    queryFn: () => apiClient.listAuthProviders(),
  });
}
export function useCreateAuthProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createAuthProvider,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.authProviders }),
  });
}
export function useUpdateAuthProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateAuthProvider>[1];
    }) => apiClient.updateAuthProvider(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.authProviders }),
  });
}
export function useDeleteAuthProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteAuthProvider(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.authProviders }),
  });
}

export function useNodes(options?: { refetchInterval?: number | false }) {
  return useQuery({
    queryKey: queryKeys.nodes,
    queryFn: () => apiClient.listNodes(),
    refetchInterval: options?.refetchInterval ?? 10_000,
    refetchIntervalInBackground: false,
  });
}
export function useCreateNodeEnrollmentToken() {
  return useMutation({
    mutationFn: apiClient.createNodeEnrollmentToken,
  });
}
export function useUpdateNode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateNode>[1];
    }) => apiClient.updateNode(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.nodes });
      void qc.invalidateQueries({ queryKey: queryKeys.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.volumes });
      void qc.invalidateQueries({ queryKey: queryKeys.networks });
      void qc.invalidateQueries({ queryKey: queryKeys.images });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
    },
  });
}
export function useRemoveNode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.removeNode(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.nodes });
      void qc.invalidateQueries({ queryKey: queryKeys.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.volumes });
      void qc.invalidateQueries({ queryKey: queryKeys.networks });
      void qc.invalidateQueries({ queryKey: queryKeys.images });
    },
  });
}
export function useUpgradeNodeAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.upgradeNodeAgent(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.nodes }),
  });
}

export function useGeneralSettings() {
  return useQuery({
    queryKey: queryKeys.generalSettings,
    queryFn: () => apiClient.getGeneralSettings(),
  });
}
export function useUpdateGeneralSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.updateGeneralSettings,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.generalSettings });
      void qc.invalidateQueries({ queryKey: queryKeys.nodes });
      void qc.invalidateQueries({ queryKey: queryKeys.systemVersion });
    },
  });
}

export function useProjects() {
  return useQuery({ queryKey: queryKeys.projects, queryFn: () => apiClient.listProjects() });
}
export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createProject,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}
export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, input }: { slug: string; input: { name: string; description: string } }) =>
      apiClient.updateProject(slug, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}
export function useAddProjectEnvironment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, name }: { slug: string; name: string }) =>
      apiClient.addProjectEnvironment(slug, name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}
export function useRenameProjectEnvironment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, envId, newName }: { slug: string; envId: string; newName: string }) =>
      apiClient.renameProjectEnvironment(slug, envId, newName),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}
export function useDeleteProjectEnvironment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, envId }: { slug: string; envId: string }) =>
      apiClient.deleteProjectEnvironment(slug, envId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
      void qc.invalidateQueries({ queryKey: queryKeys.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.deployments });
    },
  });
}
export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => apiClient.deleteProject(slug),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
      void qc.invalidateQueries({ queryKey: queryKeys.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.deployments });
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.scheduler });
    },
  });
}
export function useGitRepositories(connectionId?: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.gitRepositories(connectionId),
    queryFn: () => apiClient.listGitRepositories(connectionId),
    enabled,
  });
}
export function useRefreshGitRepositories() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId?: string) => apiClient.listGitRepositories(connectionId, true),
    onSuccess: (repos, connectionId) => {
      qc.setQueryData(queryKeys.gitRepositories(connectionId), repos);
    },
  });
}
export function useApplications(projectSlug?: string) {
  return useQuery({
    queryKey: queryKeys.applications(projectSlug),
    queryFn: () => apiClient.listApplications(projectSlug),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}
export function useCreateApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createApplication,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
    },
  });
}
export function useUpdateApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateApplication>[1];
    }) => apiClient.updateApplication(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
    },
  });
}
export function useDeleteApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteApplication(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
      void qc.invalidateQueries({ queryKey: queryKeys.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.deployments });
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.scheduler });
    },
  });
}
export function useDiscoverApplicationEnv() {
  return useMutation({
    mutationFn: (id: string) => apiClient.discoverApplicationEnv(id),
  });
}
export function useTriggerApplicationDeploy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.triggerApplicationDeploy(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: queryKeys.deployments });
    },
  });
}
export function useRegenerateDeployHook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.regenerateDeployHook(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['applications'] }),
  });
}
export function useStacks(projectSlug?: string) {
  return useQuery({
    queryKey: queryKeys.stacks(projectSlug),
    queryFn: () => apiClient.listStacks(projectSlug),
  });
}
export function useCreateStack() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createStack,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['stacks'] });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
    },
  });
}
export function useUpdateStackYaml() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ stackId, composeYaml }: { stackId: string; composeYaml: string }) =>
      apiClient.updateStackYaml(stackId, composeYaml),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['stacks'] }),
  });
}

export function useDeployments() {
  return useQuery({
    queryKey: queryKeys.deployments,
    queryFn: () => apiClient.listDeployments(),
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      const hasInFlight = list.some((d) => ['queued', 'building', 'deploying'].includes(d.status));
      return hasInFlight ? 2_500 : 15_000;
    },
    refetchIntervalInBackground: false,
  });
}
export function useToggleDeploymentPin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.toggleDeploymentPin(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.deployments }),
  });
}
export function useRollbackDeployment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.rollbackDeployment(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.deployments }),
  });
}

export function useContainers() {
  return useQuery({
    queryKey: queryKeys.containers,
    queryFn: () => apiClient.listContainers(),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}
export function useAdoptContainer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.adoptContainer(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.containers }),
  });
}
export function useResizeContainer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, plan }: { id: string; plan: ResourcePlanItem }) =>
      apiClient.resizeContainer(id, plan),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.containers }),
  });
}
export function useUpdateContainer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateContainer>[1];
    }) => apiClient.updateContainer(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.containers }),
  });
}
export function useContainerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: 'start' | 'pause' | 'unpause' | 'stop' | 'restart' | 'remove';
    }) => apiClient.containerAction(id, action),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.containers }),
  });
}

export function useImages() {
  return useQuery({ queryKey: queryKeys.images, queryFn: () => apiClient.listImages() });
}
export function usePullImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.pullImage,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.images }),
  });
}
export function useDeleteImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteImage(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.images }),
  });
}
export function usePruneImages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nodeName?: string) => apiClient.pruneImages(nodeName),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.images }),
  });
}

export function useVolumes() {
  return useQuery({ queryKey: queryKeys.volumes, queryFn: () => apiClient.listVolumes() });
}
export function useCreateVolume() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createVolume,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.volumes }),
  });
}
export function useDeleteVolume() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteVolume(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.volumes }),
  });
}
export function usePruneVolumes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nodeName?: string) => apiClient.pruneVolumes(nodeName),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.volumes }),
  });
}
export function useVolumeFiles(volumeId: string | null, path: string) {
  return useQuery({
    queryKey: queryKeys.volumeFiles(volumeId ?? '', path),
    queryFn: () => apiClient.listVolumeFiles(volumeId ?? '', path),
    enabled: Boolean(volumeId),
  });
}
export function useMutateVolumeFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      volumeId,
      input,
    }: {
      volumeId: string;
      input: {
        action: 'mkdir' | 'upload' | 'rename' | 'delete';
        path: string;
        name?: string;
        newName?: string;
      };
    }) => apiClient.mutateVolumeFile(volumeId, input),
    onSuccess: (_data, vars) =>
      void qc.invalidateQueries({ queryKey: ['volumes', vars.volumeId, 'files'] }),
  });
}

export function useNetworks() {
  return useQuery({ queryKey: queryKeys.networks, queryFn: () => apiClient.listNetworks() });
}
export function useCreateNetwork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createNetwork,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.networks }),
  });
}
export function useDeleteNetwork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteNetwork(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.networks }),
  });
}
export function useAttachNetworkContainer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ networkId, containerName }: { networkId: string; containerName: string }) =>
      apiClient.attachNetworkContainer(networkId, containerName),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.networks }),
  });
}
export function useDetachNetworkContainer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ networkId, containerName }: { networkId: string; containerName: string }) =>
      apiClient.detachNetworkContainer(networkId, containerName),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.networks }),
  });
}

export function useDomains() {
  return useQuery({ queryKey: queryKeys.domains, queryFn: () => apiClient.listDomains() });
}
export function useCreateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createDomain,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.domains }),
  });
}
export function useUpdateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: {
        hostname: string;
        target: string;
        targetPort?: number | null;
        targetService?: string | null;
        routingMode: 'edge_1hop' | 'direct_worker';
        sslMode: 'wildcard' | 'acme_dns01' | 'custom';
        middlewares: string[];
      };
    }) => apiClient.updateDomain(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.domains }),
  });
}
export function useDeleteDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteDomain(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
      void qc.invalidateQueries({ queryKey: queryKeys.traefikMiddlewares });
    },
  });
}

export function useClusterDomains() {
  return useQuery({
    queryKey: queryKeys.clusterDomains,
    queryFn: () => apiClient.listClusterDomains(),
  });
}
export function useCreateClusterDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createClusterDomain,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.clusterDomains }),
  });
}
export function useUpdateClusterDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateClusterDomain>[1];
    }) => apiClient.updateClusterDomain(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.clusterDomains }),
  });
}
export function useDeleteClusterDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteClusterDomain(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.clusterDomains }),
  });
}
export function useVerifyClusterDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.verifyClusterDomain(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.clusterDomains }),
  });
}

export function useTraefikMiddlewares() {
  return useQuery({
    queryKey: queryKeys.traefikMiddlewares,
    queryFn: () => apiClient.listTraefikMiddlewares(),
  });
}
export function useCreateTraefikMiddleware() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createTraefikMiddleware,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.traefikMiddlewares }),
  });
}
export function useUpdateTraefikMiddleware() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateTraefikMiddleware>[1];
    }) => apiClient.updateTraefikMiddleware(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.traefikMiddlewares });
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
    },
  });
}
export function useDeleteTraefikMiddleware() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteTraefikMiddleware(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.traefikMiddlewares });
      void qc.invalidateQueries({ queryKey: queryKeys.domains });
    },
  });
}

export function useTraefikConfig() {
  return useQuery({
    queryKey: queryKeys.traefikConfig,
    queryFn: () => apiClient.getTraefikConfig(),
  });
}
export function useUpdateTraefikStaticConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.updateTraefikStaticConfig,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.traefikConfig }),
  });
}
export function useResetTraefikStaticConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.resetTraefikStaticConfig(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.traefikConfig }),
  });
}
export function useUpdateTraefikCustomConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (yaml: string) => apiClient.updateTraefikCustomConfig(yaml),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.traefikConfig });
      void qc.invalidateQueries({ queryKey: queryKeys.traefikMiddlewares });
    },
  });
}
export function useUpdateTraefikEnvVars() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.updateTraefikEnvVars,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.traefikConfig }),
  });
}
export function useRestartTraefik() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.restartTraefik(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.traefikConfig }),
  });
}

export function useRegistries() {
  return useQuery({
    queryKey: queryKeys.registries,
    queryFn: () => apiClient.listRegistries(),
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      return items.some((r) => r.status === 'deploying' || r.status === 'pending') ? 2_500 : 15_000;
    },
    refetchIntervalInBackground: false,
  });
}
export function useCreateRegistry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createRegistry,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.registries }),
  });
}
export function useRedeployRegistry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.redeployRegistry(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.registries }),
  });
}
export function useUpdateRegistry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: { id: string; input: Parameters<typeof apiClient.createRegistry>[0] }) =>
      apiClient.updateRegistry(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.registries }),
  });
}
export function useDeleteRegistry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteRegistry(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.registries }),
  });
}

export function useGitConnections() {
  return useQuery({
    queryKey: queryKeys.gitConnections,
    queryFn: () => apiClient.listGitConnections(),
  });
}
export function useCreateGitConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createGitConnection,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.gitConnections }),
  });
}
export function useInitiateGithubManifest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.initiateGithubManifest(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.gitConnections }),
  });
}
export function useSyncGitConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.syncGitConnection(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.gitConnections });
      void qc.invalidateQueries({ queryKey: ['git-repositories'] });
    },
  });
}
export function useUpdateGitConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name: string; accountOrHost: string } }) =>
      apiClient.updateGitConnection(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.gitConnections }),
  });
}
export function useDeleteGitConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteGitConnection(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.gitConnections }),
  });
}

export function useBackupPolicies() {
  return useQuery({
    queryKey: queryKeys.backups,
    queryFn: () => apiClient.listBackupPolicies(),
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      const active = items.some((p) => p.lastStatus === 'queued' || p.lastStatus === 'running');
      return active ? 3000 : false;
    },
  });
}
export function useCreateBackupPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createBackupPolicy,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations });
    },
  });
}
export function useUpdateBackupPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateBackupPolicy>[1];
    }) => apiClient.updateBackupPolicy(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations });
    },
  });
}
export function useDeleteBackupPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteBackupPolicy(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations });
    },
  });
}
export function useTriggerBackupPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.triggerBackupPolicy(id),
    onSuccess: (_data, id) => {
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      void qc.invalidateQueries({ queryKey: queryKeys.backupSnapshots(id) });
    },
  });
}
export function useBackupSnapshots(policyId: string | null) {
  return useQuery({
    queryKey: queryKeys.backupSnapshots(policyId ?? ''),
    queryFn: () => apiClient.listBackupSnapshots(policyId ?? ''),
    enabled: Boolean(policyId),
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      const active = items.some((s) => s.status === 'queued' || s.status === 'running');
      return active ? 3000 : false;
    },
  });
}
export function useDeleteBackupSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ snapshotId }: { snapshotId: string; policyId: string }) =>
      apiClient.deleteBackupSnapshot(snapshotId),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.backupSnapshots(vars.policyId) });
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
    },
  });
}
export function useDownloadBackupSnapshot() {
  return useMutation({
    mutationFn: (snapshotId: string) => apiClient.downloadBackupSnapshot(snapshotId),
  });
}
export function useRestoreBackupSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      arg: string | { snapshotId: string; policyId?: string; skipPreRestore?: boolean },
    ) => {
      const snapshotId = typeof arg === 'string' ? arg : arg.snapshotId;
      const skipPreRestore = typeof arg === 'string' ? false : Boolean(arg.skipPreRestore);
      return apiClient.restoreBackupSnapshot(snapshotId, { skipPreRestore });
    },
    onSuccess: (_data, arg) => {
      void qc.invalidateQueries({ queryKey: queryKeys.backups });
      if (typeof arg !== 'string' && arg.policyId) {
        void qc.invalidateQueries({ queryKey: queryKeys.backupSnapshots(arg.policyId) });
      }
    },
  });
}

export function useS3Destinations() {
  return useQuery({
    queryKey: queryKeys.s3Destinations,
    queryFn: () => apiClient.listS3Destinations(),
  });
}
export function useCreateS3Destination() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createS3Destination,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations }),
  });
}
export function useUpdateS3Destination() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateS3Destination>[1];
    }) => apiClient.updateS3Destination(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations }),
  });
}
export function useDeleteS3Destination() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteS3Destination(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations }),
  });
}
export function useTestS3Destination() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.testS3Destination(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.s3Destinations }),
  });
}
export function useTestS3DestinationConfig() {
  return useMutation({
    mutationFn: apiClient.testS3DestinationConfig,
  });
}

export function useScheduledTasks() {
  return useQuery({ queryKey: queryKeys.scheduler, queryFn: () => apiClient.listScheduledTasks() });
}
export function useCreateScheduledTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createScheduledTask,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.scheduler }),
  });
}
export function useUpdateScheduledTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: Parameters<typeof apiClient.updateScheduledTask>[1];
    }) => apiClient.updateScheduledTask(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.scheduler }),
  });
}
export function useDeleteScheduledTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteScheduledTask(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.scheduler }),
  });
}

export function useSystemVersion() {
  return useQuery({
    queryKey: queryKeys.systemVersion,
    queryFn: () => apiClient.getSystemVersion(false),
    staleTime: 60_000,
  });
}
export function useCheckSystemUpdates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.getSystemVersion(true),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.systemVersion, data);
    },
  });
}

export function useSecuritySettings() {
  return useQuery({
    queryKey: queryKeys.securitySettings,
    queryFn: () => apiClient.getSecuritySettings(),
  });
}
export function useUpdateSecuritySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.updateSecuritySettings,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.securitySettings }),
  });
}

export function useMetrics(range: '1h' | '24h' | '7d', nodeId?: string) {
  return useQuery({
    queryKey: queryKeys.metrics(range, nodeId),
    queryFn: () => apiClient.listMetrics(range, nodeId),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}
export function useAlertRules() {
  return useQuery({ queryKey: queryKeys.alerts, queryFn: () => apiClient.listAlertRules() });
}
export function useAuditLogs(opts?: { applicationId?: string }) {
  return useQuery({
    queryKey: queryKeys.auditLogs(opts?.applicationId),
    queryFn: () => apiClient.listAuditLogs(opts),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useResourcePlans() {
  return useQuery({ queryKey: queryKeys.plans, queryFn: () => apiClient.listResourcePlans() });
}
export function useCreateResourcePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: apiClient.createResourcePlan,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.plans }),
  });
}
export function useUpdateResourcePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Omit<ResourcePlanItem, 'id'> }) =>
      apiClient.updateResourcePlan(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.plans }),
  });
}
export function useDeleteResourcePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteResourcePlan(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.plans }),
  });
}

export function usePermissions() {
  return useQuery({ queryKey: queryKeys.permissions, queryFn: () => apiClient.listPermissions() });
}
export function useTemplates() {
  return useQuery({ queryKey: queryKeys.templates, queryFn: () => apiClient.listTemplates() });
}
