import {
  useApplications,
  useCreateApplication,
  useGitConnections,
  useGitRepositories,
  useNodes,
  useRefreshGitRepositories,
  useRegistries,
} from '@/api/queries';
import type { GitRepositoryItem, ProjectEnvironmentItem, ProjectItem } from '@/api/types';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { toAppPort } from '@/lib/ports';
import { useTheme } from '@/lib/theme';
import Editor from '@monaco-editor/react';
import { useNavigate } from '@tanstack/react-router';
import {
  AlertCircle,
  ArrowLeft,
  Box,
  Clock,
  Code2,
  Container,
  Database,
  ExternalLink,
  FolderTree,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EnvironmentBreadcrumbDropdown } from './EnvironmentBreadcrumbDropdown';
import { ComposeRiskAlert, DATABASE_COMPOSE_YAML, DEFAULT_COMPOSE_YAML } from './composeUtils';

type CreateTab = 'git' | 'templates' | 'compose' | 'image';
type GitBuildEngine = 'laravel_preset' | 'railpack' | 'dockerfile' | 'compose';

const TEMPLATE_GROUPS = [
  {
    title: 'Databases & Caches',
    description: 'Persistent databases, key-value stores, and object storage',
    items: [
      { name: 'PostgreSQL 17', subtitle: 'Relational database with volume & backup preset' },
      { name: 'MySQL 8 / MariaDB', subtitle: 'Production SQL database with automated dumps' },
      { name: 'Valkey / Redis', subtitle: 'High-speed cache & queue broker with AOF' },
      { name: 'MinIO S3', subtitle: 'Self-hosted S3-compatible object storage' },
    ],
  },
  {
    title: 'Automation & Operations',
    description: 'Popular self-hosted internal tools and observability apps',
    items: [
      { name: 'n8n', subtitle: 'Visual workflow automation with webhook support' },
      { name: 'Uptime Kuma', subtitle: 'Status pages and multi-protocol uptime monitor' },
      { name: 'Plausible Analytics', subtitle: 'Privacy-friendly self-hosted web analytics' },
      { name: 'PocketBase', subtitle: 'Single-file realtime backend with admin dashboard' },
    ],
  },
] as const;

interface NewApplicationPageProps {
  project: ProjectItem;
  activeEnv: ProjectEnvironmentItem;
  onBackToProjects: () => void;
  onBackToProject: () => void;
  onSwitchEnvironment: (envName: string) => void;
  onCreated: (appId: string) => void;
}

function formatRepoUpdatedAt(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  const diffDays = Math.floor((Date.now() - parsed) / 86_400_000);
  if (diffDays <= 0) return 'Updated today';
  if (diffDays === 1) return 'Updated yesterday';
  if (diffDays < 30) return `Updated ${diffDays}d ago`;
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function NewApplicationPage({
  project,
  activeEnv,
  onBackToProjects,
  onBackToProject,
  onSwitchEnvironment,
  onCreated,
}: NewApplicationPageProps) {
  const { t } = useTranslation();
  const { resolved: theme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();

  const { data: nodes = [] } = useNodes();
  const { data: gitConnections = [] } = useGitConnections();
  const { data: registries = [] } = useRegistries();
  const { data: projectApps = [] } = useApplications(project.slug);
  const createApp = useCreateApplication();
  const refreshRepos = useRefreshGitRepositories();

  const runtimeNodes = useMemo(() => nodes.filter((n) => n.roles.includes('runtime')), [nodes]);
  const defaultNodeName = runtimeNodes[0]?.name ?? '';

  const [tab, setTab] = useState<CreateTab>('git');

  // Tab 1 — Git Repository state
  const preferredGithubConn = useMemo(
    () =>
      gitConnections.find((c) => c.provider === 'github_app' && c.status === 'connected') ??
      gitConnections.find((c) => c.provider === 'github_app') ??
      null,
    [gitConnections],
  );
  const [gitSourceId, setGitSourceId] = useState<string>(
    () => preferredGithubConn?.id ?? 'public_url',
  );
  const [userPickedSource, setUserPickedSource] = useState(false);

  useEffect(() => {
    if (!userPickedSource && preferredGithubConn && gitSourceId !== preferredGithubConn.id) {
      setGitSourceId(preferredGithubConn.id);
    }
  }, [userPickedSource, preferredGithubConn, gitSourceId]);
  const [repoSearch, setRepoSearch] = useState('');
  const [manualRepoUrl, setManualRepoUrl] = useState('');
  const [selectedRepo, setSelectedRepo] = useState<{
    fullName: string;
    defaultBranch: string;
    isMonorepoDetected: boolean;
    detectedDirs: GitRepositoryItem['detectedDirs'];
    frameworkHint: GitBuildEngine;
  } | null>(null);

  const [gitAppName, setGitAppName] = useState('');
  const [gitTargetNode, setGitTargetNode] = useState(defaultNodeName);
  const [gitBranch, setGitBranch] = useState('main');
  const [isMonorepo, setIsMonorepo] = useState(false);
  const [rootDir, setRootDir] = useState('/');
  const [watchPathsText, setWatchPathsText] = useState('');
  const [useRepoRootContext, setUseRepoRootContext] = useState(false);
  const [buildEngine, setBuildEngine] = useState<GitBuildEngine>('laravel_preset');
  const [phpRuntime, setPhpRuntime] = useState<'frankenphp' | 'fpm_nginx'>('frankenphp');
  const [dockerfilePath, setDockerfilePath] = useState('Dockerfile');
  const [composeFilePath, setComposeFilePath] = useState('docker-compose.yml');
  const [gitPort, setGitPort] = useState('8080');

  // Tab 3 — Inline Docker Compose state
  const [composeName, setComposeName] = useState('');
  const [composeNode, setComposeNode] = useState(defaultNodeName);
  const [composeYaml, setComposeYaml] = useState(DEFAULT_COMPOSE_YAML);

  // Tab 4 — Prebuilt Image state
  const [imageAppName, setImageAppName] = useState('');
  const [imageNode, setImageNode] = useState(defaultNodeName);
  const [imageRegistryId, setImageRegistryId] = useState('public');
  const [imageRef, setImageRef] = useState('');
  const [imagePort, setImagePort] = useState('8080');

  const selectedConnection = gitConnections.find((c) => c.id === gitSourceId) ?? null;
  const isGithubApp = selectedConnection?.provider === 'github_app';
  const activeConnectedGithubId =
    isGithubApp && selectedConnection?.status === 'connected' ? selectedConnection.id : undefined;

  const {
    data: allRepos = [],
    isLoading: reposLoading,
    isFetching: reposFetching,
    isError: reposIsError,
    error: reposError,
  } = useGitRepositories(activeConnectedGithubId, Boolean(activeConnectedGithubId));

  const visibleRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    return allRepos.filter((r) => {
      if (isGithubApp && r.connectionId !== selectedConnection.id) return false;
      if (!q) return true;
      return r.fullName.toLowerCase().includes(q) || r.language.toLowerCase().includes(q);
    });
  }, [allRepos, isGithubApp, selectedConnection, repoSearch]);

  const repoUsageCount = (fullName: string) =>
    projectApps.filter((a) => a.repo === fullName).length;

  const pickGitRepo = (repo: GitRepositoryItem) => {
    const firstDir = repo.detectedDirs[0];
    setSelectedRepo({
      fullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
      isMonorepoDetected: repo.isMonorepo,
      detectedDirs: repo.detectedDirs,
      frameworkHint: repo.frameworkHint,
    });
    setGitBranch(repo.defaultBranch);
    setIsMonorepo(repo.isMonorepo);
    setUseRepoRootContext(false);

    if (repo.isMonorepo && firstDir) {
      setGitAppName(firstDir.suggestedName);
      setRootDir(firstDir.path);
      setWatchPathsText(`${firstDir.path.replace(/^\//, '')}/**`);
      setBuildEngine(firstDir.buildType);
    } else {
      setGitAppName(repo.name);
      setRootDir('/');
      setWatchPathsText('');
      setBuildEngine(repo.frameworkHint);
    }
  };

  const handleContinueManualUrl = () => {
    const trimmed = manualRepoUrl.trim();
    if (!trimmed) return;
    const inferredName =
      trimmed
        .replace(/\.git$/, '')
        .split(/[/:]/)
        .filter(Boolean)
        .pop() ?? 'my-app';
    setSelectedRepo({
      fullName: trimmed,
      defaultBranch: 'main',
      isMonorepoDetected: false,
      detectedDirs: [],
      frameworkHint: 'railpack',
    });
    setGitAppName(inferredName.toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
    setGitBranch('main');
    setIsMonorepo(false);
    setRootDir('/');
    setWatchPathsText('');
    setUseRepoRootContext(false);
    setBuildEngine('railpack');
  };

  const handleRootDirChange = (nextDir: string) => {
    setRootDir(nextDir);
    const cleaned = nextDir.trim().replace(/^\/+|\/+$/g, '');
    setWatchPathsText(cleaned ? `${cleaned}/**` : '');
  };

  const applyDetectedSubdir = (dir: GitRepositoryItem['detectedDirs'][number]) => {
    setGitAppName(dir.suggestedName);
    setRootDir(dir.path);
    setWatchPathsText(`${dir.path.replace(/^\//, '')}/**`);
    setBuildEngine(dir.buildType);
  };

  const handleCreateGitApp = () => {
    if (!selectedRepo || !gitAppName.trim()) return;
    const cleanName = gitAppName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    const watchPaths = isMonorepo
      ? watchPathsText
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
      : [];

    createApp.mutate(
      {
        projectSlug: project.slug,
        environmentId: activeEnv.id,
        environment: activeEnv.name,
        name: cleanName,
        nodeName: gitTargetNode,
        sourceType: 'git',
        gitConnectionId: gitSourceId === 'public_url' ? undefined : gitSourceId,
        repo: selectedRepo.fullName,
        branch: gitBranch.trim() || 'main',
        isMonorepo,
        rootDirectory: isMonorepo ? rootDir.trim() || '/' : '/',
        useRepoRootContext: isMonorepo && useRepoRootContext,
        watchPaths,
        buildType: buildEngine,
        phpRuntime: buildEngine === 'laravel_preset' ? phpRuntime : undefined,
        dockerfilePath:
          buildEngine === 'dockerfile' ? dockerfilePath.trim() || 'Dockerfile' : undefined,
        composeFilePath:
          buildEngine === 'compose' ? composeFilePath.trim() || 'docker-compose.yml' : undefined,
        exposedPort: buildEngine === 'compose' ? undefined : toAppPort(gitPort),
      },
      {
        onSuccess: (created) => {
          toast.push(
            'Application Created',
            `${created.name} is ready. Configure environment or click Deploy.`,
          );
          onCreated(created.id);
        },
      },
    );
  };

  const handleCreateComposeApp = () => {
    if (!composeName.trim()) return;
    const cleanName = composeName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');

    createApp.mutate(
      {
        projectSlug: project.slug,
        environmentId: activeEnv.id,
        environment: activeEnv.name,
        name: cleanName,
        nodeName: composeNode,
        sourceType: 'compose',
        repo: 'Inline docker-compose.yml',
        branch: 'main',
        rootDirectory: '/',
        buildType: 'compose',
        composeYaml,
      },
      {
        onSuccess: (created) => {
          toast.push(
            'Compose Application Created',
            `${created.name} saved. Review variables or click Deploy.`,
          );
          onCreated(created.id);
        },
      },
    );
  };

  const handleCreateImageApp = () => {
    if (!imageAppName.trim() || !imageRef.trim()) return;
    const cleanName = imageAppName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');

    createApp.mutate(
      {
        projectSlug: project.slug,
        environmentId: activeEnv.id,
        environment: activeEnv.name,
        name: cleanName,
        nodeName: imageNode,
        sourceType: 'image',
        repo: imageRef.trim(),
        branch: 'latest',
        rootDirectory: '/',
        buildType: 'image',
        registryId: imageRegistryId === 'public' ? undefined : imageRegistryId,
        exposedPort: toAppPort(imagePort),
      },
      {
        onSuccess: (created) => {
          toast.push(
            'Image Application Created',
            `${created.name} saved. Review environment or click Deploy.`,
          );
          onCreated(created.id);
        },
      },
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <PageHeader
        title="New Application"
        subtitle="Select a repository, Compose stack, or container image. Applications are saved without auto-deploying so you can review settings first."
        breadcrumbs={[
          { label: t('nav.projects'), onClick: onBackToProjects },
          { label: project.name, onClick: onBackToProject },
          {
            label: `env-${activeEnv.id}`,
            render: (
              <EnvironmentBreadcrumbDropdown
                project={project}
                activeEnv={activeEnv}
                onSelectEnvironment={onSwitchEnvironment}
              />
            ),
          },
          { label: 'New Application' },
        ]}
        actions={
          <Button variant="outline" onClick={onBackToProject}>
            <ArrowLeft data-icon="inline-start" />
            <span>Back to Project</span>
          </Button>
        }
      />

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'git', label: 'Import a repository' },
          { id: 'templates', label: 'Templates (soon)' },
          { id: 'compose', label: 'Docker Compose' },
          { id: 'image', label: 'Prebuilt Image' },
        ]}
      />

      {/* Tab 1: Git Repository (2-step same-page flow) */}
      {tab === 'git' && (
        <div className="flex flex-col gap-4">
          {!selectedRepo ? (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <Select
                  value={gitSourceId}
                  onValueChange={(v) => {
                    setUserPickedSource(true);
                    setGitSourceId(v);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-64">
                    <SelectValue placeholder="Select Git source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>Connected Accounts</SelectLabel>
                      {gitConnections.map((conn) => (
                        <SelectItem key={conn.id} value={conn.id}>
                          <span className="inline-flex items-center gap-2">
                            {conn.provider === 'github_app' ? (
                              <GitBranch className="size-3.5 text-muted-foreground" />
                            ) : (
                              <KeyRound className="size-3.5 text-muted-foreground" />
                            )}
                            <span>
                              {conn.name}
                              {conn.provider === 'github_app' && conn.status !== 'connected'
                                ? ` (${conn.status === 'pending_install' ? 'Pending install' : 'Setup required'})`
                                : ''}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                    <SelectSeparator />
                    <SelectGroup>
                      <SelectItem value="public_url">
                        <span className="inline-flex items-center gap-2">
                          <Globe className="size-3.5 text-muted-foreground" />
                          <span>Public Git URL</span>
                        </span>
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>

                {isGithubApp && activeConnectedGithubId && (
                  <div className="flex flex-1 items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={repoSearch}
                        onChange={(e) => setRepoSearch(e.target.value)}
                        placeholder="Search all repositories..."
                        className="pl-8"
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={reposFetching || refreshRepos.isPending}
                      onClick={() => refreshRepos.mutate(activeConnectedGithubId)}
                    >
                      <RefreshCw
                        className={
                          reposFetching || refreshRepos.isPending ? 'animate-spin' : undefined
                        }
                        data-icon="inline-start"
                      />
                      <span>Refresh</span>
                    </Button>
                  </div>
                )}
              </div>

              {isGithubApp ? (
                !activeConnectedGithubId ? (
                  <Alert>
                    <AlertCircle />
                    <AlertTitle>
                      {selectedConnection?.status === 'pending_install'
                        ? 'GitHub App installation is not complete'
                        : 'GitHub App registration is not complete'}
                    </AlertTitle>
                    <AlertDescription className="flex flex-col gap-3">
                      <span>
                        {selectedConnection?.lastError ??
                          (selectedConnection?.status === 'pending_install'
                            ? 'Finish installing this GitHub App on GitHub to choose which repositories Dockhub can access.'
                            : 'Complete the 2-step GitHub App setup in Settings → Git before importing repositories.')}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedConnection?.status === 'pending_install' &&
                          selectedConnection.installUrl && (
                            <Button asChild size="sm" variant="default">
                              <a
                                href={selectedConnection.installUrl}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <span>Install on GitHub</span>
                                <ExternalLink data-icon="inline-end" />
                              </a>
                            </Button>
                          )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void navigate({ to: '/settings', search: { tab: 'git' } })}
                        >
                          <span>Go to Settings → Git</span>
                        </Button>
                      </div>
                    </AlertDescription>
                  </Alert>
                ) : reposIsError ? (
                  <Alert variant="destructive">
                    <AlertCircle />
                    <AlertTitle>Could not load repositories from GitHub</AlertTitle>
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                      <span>{(reposError as Error)?.message || 'GitHub API request failed.'}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={refreshRepos.isPending}
                        onClick={() => refreshRepos.mutate(activeConnectedGithubId)}
                      >
                        <RefreshCw
                          className={refreshRepos.isPending ? 'animate-spin' : undefined}
                          data-icon="inline-start"
                        />
                        <span>Retry</span>
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <Card className="gap-0 overflow-hidden py-0">
                    <div className="max-h-[420px] divide-y divide-border overflow-y-auto">
                      {reposLoading || refreshRepos.isPending ? (
                        <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
                          <Loader2 className="size-4 animate-spin" />
                          <span>Loading repositories from GitHub...</span>
                        </div>
                      ) : visibleRepos.length === 0 ? (
                        <div className="p-8 text-center text-sm text-muted-foreground">
                          {repoSearch.trim()
                            ? `No repositories match "${repoSearch}".`
                            : 'No repositories are accessible to this GitHub App installation yet. Click Refresh or Configure Repos in Settings → Git.'}
                        </div>
                      ) : (
                        visibleRepos.map((repo) => {
                          const existingCount = repoUsageCount(repo.fullName);
                          return (
                            <button
                              key={repo.id}
                              type="button"
                              onClick={() => pickGitRepo(repo)}
                              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
                                  {repo.isMonorepo ? (
                                    <FolderTree className="size-4 text-brand" />
                                  ) : (
                                    <Code2 className="size-4" />
                                  )}
                                </div>
                                <div className="flex min-w-0 flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="truncate text-sm font-medium text-foreground">
                                      {repo.name}
                                    </span>
                                    {repo.isPrivate !== undefined && (
                                      <Badge
                                        variant={repo.isPrivate ? 'secondary' : 'outline'}
                                        className="gap-1 text-[10px]"
                                      >
                                        {repo.isPrivate ? (
                                          <Lock className="size-2.5" />
                                        ) : (
                                          <Globe className="size-2.5" />
                                        )}
                                        <span>{repo.isPrivate ? 'Private' : 'Public'}</span>
                                      </Badge>
                                    )}
                                    {repo.updatedAt && (
                                      <span className="text-xs text-muted-foreground">
                                        {formatRepoUpdatedAt(repo.updatedAt)}
                                      </span>
                                    )}
                                    {repo.isMonorepo && (
                                      <Badge variant="secondary" className="text-[10px]">
                                        Monorepo
                                      </Badge>
                                    )}
                                    {existingCount > 0 && (
                                      <Badge variant="outline" className="font-mono text-[10px]">
                                        {existingCount} {existingCount === 1 ? 'app' : 'apps'} in
                                        project
                                      </Badge>
                                    )}
                                  </div>
                                  <span className="truncate font-mono text-xs text-muted-foreground">
                                    {repo.fullName} · {repo.language || 'Unknown'}
                                  </span>
                                </div>
                              </div>
                              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                                Select →
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </Card>
                )
              ) : (
                <Card>
                  <CardHeader>
                    <CardTitle>
                      {gitSourceId === 'public_url'
                        ? 'Import from Public Git URL'
                        : `Import via ${selectedConnection?.name ?? 'SSH Deploy Key'}`}
                    </CardTitle>
                    <CardDescription>
                      {gitSourceId === 'public_url'
                        ? 'Enter any public HTTPS Git repository URL (GitHub, GitLab, Gitea, Bitbucket).'
                        : 'Enter the SSH clone URL accessible by your configured deploy key.'}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <FieldGroup>
                      <Field>
                        <FieldLabel htmlFor="manual-git-url">Repository URL</FieldLabel>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Input
                            id="manual-git-url"
                            value={manualRepoUrl}
                            onChange={(e) => setManualRepoUrl(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleContinueManualUrl();
                              }
                            }}
                            placeholder={
                              gitSourceId === 'public_url'
                                ? 'https://github.com/org/my-app.git'
                                : 'git@git.internal.id:team/my-app.git'
                            }
                            className="flex-1 font-mono text-xs"
                          />
                          <Button
                            variant="default"
                            disabled={!manualRepoUrl.trim()}
                            onClick={handleContinueManualUrl}
                          >
                            Continue
                          </Button>
                        </div>
                      </Field>
                    </FieldGroup>
                  </CardContent>
                </Card>
              )}
            </>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="inline-flex items-center gap-2">
                  <GitBranch className="size-4 text-brand" />
                  <span className="font-mono text-sm">{selectedRepo.fullName}</span>
                </CardTitle>
                <CardDescription>
                  Configure target server, build engine, and optional monorepo root directory.
                </CardDescription>
                <CardAction>
                  <Button variant="outline" size="sm" onClick={() => setSelectedRepo(null)}>
                    Change repository
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="new-git-app-name">Application Name</FieldLabel>
                      <Input
                        id="new-git-app-name"
                        value={gitAppName}
                        onChange={(e) => setGitAppName(e.target.value)}
                        placeholder="e.g. billing-api"
                      />
                    </Field>
                    <Field>
                      <FieldLabel>Target Server (Runtime Node)</FieldLabel>
                      <Select value={gitTargetNode} onValueChange={setGitTargetNode}>
                        <SelectTrigger className="w-full font-mono text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {runtimeNodes.map((n) => (
                              <SelectItem key={n.id} value={n.name} className="font-mono text-xs">
                                {n.name} ({n.privateIp} · RAM {n.ramUsedGb}/{n.ramTotalGb}G)
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="new-git-branch">Branch</FieldLabel>
                      <Input
                        id="new-git-branch"
                        value={gitBranch}
                        onChange={(e) => setGitBranch(e.target.value)}
                        className="font-mono text-xs"
                      />
                    </Field>
                    <Field>
                      <FieldLabel>Build Engine</FieldLabel>
                      <Select
                        value={buildEngine}
                        onValueChange={(v) => setBuildEngine(v as GitBuildEngine)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="laravel_preset">
                              Laravel Preset (No Dockerfile Needed)
                            </SelectItem>
                            <SelectItem value="railpack">
                              Railpack Auto-Build (JS / Python / Go / Rust)
                            </SelectItem>
                            <SelectItem value="dockerfile">Custom Dockerfile</SelectItem>
                            <SelectItem value="compose">Docker Compose (from Git)</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>

                  {buildEngine === 'laravel_preset' && (
                    <Field>
                      <FieldLabel>PHP Runtime</FieldLabel>
                      <Select
                        value={phpRuntime}
                        onValueChange={(v) => setPhpRuntime(v as 'frankenphp' | 'fpm_nginx')}
                      >
                        <SelectTrigger className="w-full sm:w-72">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="frankenphp">FrankenPHP (Recommended)</SelectItem>
                            <SelectItem value="fpm_nginx">PHP-FPM + Nginx</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  )}

                  {buildEngine === 'dockerfile' && (
                    <Field>
                      <FieldLabel htmlFor="new-dockerfile-path">Dockerfile Path</FieldLabel>
                      <Input
                        id="new-dockerfile-path"
                        value={dockerfilePath}
                        onChange={(e) => setDockerfilePath(e.target.value)}
                        placeholder="Dockerfile"
                        className="font-mono text-xs"
                      />
                    </Field>
                  )}

                  {buildEngine === 'compose' && (
                    <Field>
                      <FieldLabel htmlFor="new-compose-path">Compose File Path</FieldLabel>
                      <Input
                        id="new-compose-path"
                        value={composeFilePath}
                        onChange={(e) => setComposeFilePath(e.target.value)}
                        placeholder="docker-compose.yml"
                        className="font-mono text-xs"
                      />
                    </Field>
                  )}

                  {buildEngine !== 'compose' && (
                    <Field>
                      <FieldLabel htmlFor="new-git-port">Application Port</FieldLabel>
                      <Input
                        id="new-git-port"
                        type="number"
                        min={1}
                        max={65535}
                        value={gitPort}
                        onChange={(e) => setGitPort(e.target.value)}
                        className="font-mono text-xs sm:w-40"
                      />
                      <FieldDescription>
                        The port your app listens on inside the container (for example 3000 for
                        Node, 8000 for Django). Traffic is routed here, and your app also receives
                        it as the <span className="font-mono">PORT</span> variable.
                      </FieldDescription>
                    </Field>
                  )}

                  {/* Monorepo Smart Toggle */}
                  <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
                    <Field orientation="horizontal">
                      <FieldContent>
                        <div className="flex items-center gap-2">
                          <FieldLabel htmlFor="new-app-monorepo-switch">Monorepo</FieldLabel>
                          {selectedRepo.isMonorepoDetected && (
                            <Badge variant="secondary" className="text-[10px]">
                              Detected
                            </Badge>
                          )}
                        </div>
                        <FieldDescription>
                          Deploy a specific subdirectory and limit automatic rebuilds to matching
                          paths.
                        </FieldDescription>
                      </FieldContent>
                      <Switch
                        id="new-app-monorepo-switch"
                        checked={isMonorepo}
                        onCheckedChange={(checked) => {
                          setIsMonorepo(checked);
                          if (!checked) {
                            setRootDir('/');
                            setWatchPathsText('');
                            setUseRepoRootContext(false);
                          }
                        }}
                      />
                    </Field>

                    {isMonorepo && (
                      <div className="flex flex-col gap-3 border-t border-border pt-3">
                        {selectedRepo.detectedDirs.length > 0 && (
                          <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">
                              Detected directories in this repository
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {selectedRepo.detectedDirs.map((dir) => (
                                <Button
                                  key={dir.path}
                                  type="button"
                                  size="xs"
                                  variant={rootDir === dir.path ? 'default' : 'outline'}
                                  className="font-mono"
                                  onClick={() => applyDetectedSubdir(dir)}
                                >
                                  {dir.label}
                                </Button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="new-mono-root">Root Directory</FieldLabel>
                            <Input
                              id="new-mono-root"
                              value={rootDir}
                              onChange={(e) => handleRootDirChange(e.target.value)}
                              placeholder="/apps/api"
                              className="font-mono text-xs"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="new-mono-watch">
                              Watch Paths (comma-separated)
                            </FieldLabel>
                            <Input
                              id="new-mono-watch"
                              value={watchPathsText}
                              onChange={(e) => setWatchPathsText(e.target.value)}
                              placeholder="apps/api/**, packages/shared/**"
                              className="font-mono text-xs"
                            />
                          </Field>
                        </div>

                        <Field orientation="horizontal">
                          <FieldContent>
                            <FieldLabel htmlFor="new-mono-root-ctx">
                              Use repository root (/) as Docker build context
                            </FieldLabel>
                            <FieldDescription>
                              Enable when this app imports shared workspace packages outside its
                              root directory (e.g. pnpm workspaces or Turborepo).
                            </FieldDescription>
                          </FieldContent>
                          <Switch
                            id="new-mono-root-ctx"
                            checked={useRepoRootContext}
                            onCheckedChange={setUseRepoRootContext}
                          />
                        </Field>
                      </div>
                    )}
                  </div>
                </FieldGroup>
              </CardContent>
              <CardFooter className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  Saved in <span className="font-mono">{activeEnv.name}</span> without auto-deploy.
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={onBackToProject}>
                    Cancel
                  </Button>
                  <Button
                    variant="default"
                    disabled={!gitAppName.trim() || createApp.isPending}
                    onClick={handleCreateGitApp}
                  >
                    Create Application
                  </Button>
                </div>
              </CardFooter>
            </Card>
          )}
        </div>
      )}

      {/* Tab 2: Templates (Preview · Soon) */}
      {tab === 'templates' && (
        <div className="flex flex-col gap-5">
          <Alert>
            <Sparkles className="size-4 text-brand" />
            <AlertTitle>One-click self-hosted templates are coming soon</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Curated Docker stacks with automatic volume &amp; backup presets will appear here.
                Need to launch a stack today? Use the Docker Compose tab.
              </span>
              <Button size="xs" variant="outline" onClick={() => setTab('compose')}>
                Open Docker Compose
              </Button>
            </AlertDescription>
          </Alert>

          {TEMPLATE_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-sm font-semibold text-foreground">{group.title}</h2>
                <p className="text-xs text-muted-foreground">{group.description}</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((item) => (
                  <Card key={item.name} size="sm" className="opacity-80">
                    <CardHeader>
                      <CardTitle className="inline-flex items-center gap-2 text-sm">
                        <Database className="size-4 text-muted-foreground" />
                        <span>{item.name}</span>
                      </CardTitle>
                      <CardDescription className="text-xs">{item.subtitle}</CardDescription>
                      <CardAction>
                        <Badge variant="secondary" className="gap-1 text-[10px]">
                          <Clock className="size-2.5" />
                          <span>Soon</span>
                        </Badge>
                      </CardAction>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 3: Docker Compose (Inline YAML Editor) */}
      {tab === 'compose' && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Layers className="size-4 text-brand" />
              <span>Inline Docker Compose Stack</span>
            </CardTitle>
            <CardDescription>
              Define single or multi-container services in YAML. Looking to deploy a compose file
              from Git? Choose Docker Compose inside Import a repository.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="compose-app-name">Application Name</FieldLabel>
                  <Input
                    id="compose-app-name"
                    value={composeName}
                    onChange={(e) => setComposeName(e.target.value)}
                    placeholder="e.g. redis-cache-stack"
                  />
                </Field>
                <Field>
                  <FieldLabel>Target Server (Runtime Node)</FieldLabel>
                  <Select value={composeNode} onValueChange={setComposeNode}>
                    <SelectTrigger className="w-full font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {runtimeNodes.map((n) => (
                          <SelectItem key={n.id} value={n.name} className="font-mono text-xs">
                            {n.name} ({n.privateIp} · RAM {n.ramUsedGb}/{n.ramTotalGb}G)
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <Field>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel>docker-compose.yml</FieldLabel>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setComposeYaml(DEFAULT_COMPOSE_YAML)}
                    >
                      Web Starter
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setComposeYaml(DATABASE_COMPOSE_YAML)}
                    >
                      PostgreSQL + Valkey
                    </Button>
                  </div>
                </div>
                <div className="h-72 overflow-hidden rounded-lg border border-border">
                  <Editor
                    height="100%"
                    defaultLanguage="yaml"
                    theme={theme === 'dark' ? 'vs-dark' : 'light'}
                    value={composeYaml}
                    onChange={(val) => setComposeYaml(val ?? '')}
                    options={{
                      minimap: { enabled: false },
                      fontSize: 12,
                      fontFamily: 'JetBrains Mono, monospace',
                      scrollBeyondLastLine: false,
                    }}
                  />
                </div>
                <ComposeRiskAlert yaml={composeYaml} />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Saved in <span className="font-mono">{activeEnv.name}</span> without auto-deploy.
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={onBackToProject}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={!composeName.trim() || createApp.isPending}
                onClick={handleCreateComposeApp}
              >
                Create Application
              </Button>
            </div>
          </CardFooter>
        </Card>
      )}

      {/* Tab 4: Prebuilt Docker Image */}
      {tab === 'image' && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Container className="size-4 text-brand" />
              <span>Prebuilt Docker Image</span>
            </CardTitle>
            <CardDescription>
              Pull and run an existing image from Docker Hub, GHCR, or a configured private
              registry.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="image-app-name">Application Name</FieldLabel>
                  <Input
                    id="image-app-name"
                    value={imageAppName}
                    onChange={(e) => setImageAppName(e.target.value)}
                    placeholder="e.g. analytics-worker"
                  />
                </Field>
                <Field>
                  <FieldLabel>Target Server (Runtime Node)</FieldLabel>
                  <Select value={imageNode} onValueChange={setImageNode}>
                    <SelectTrigger className="w-full font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {runtimeNodes.map((n) => (
                          <SelectItem key={n.id} value={n.name} className="font-mono text-xs">
                            {n.name} ({n.privateIp} · RAM {n.ramUsedGb}/{n.ramTotalGb}G)
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Registry Credentials</FieldLabel>
                  <Select value={imageRegistryId} onValueChange={setImageRegistryId}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="public">Public Registry (No Auth)</SelectItem>
                        {registries.map((reg) => (
                          <SelectItem key={reg.id} value={reg.id}>
                            <span className="inline-flex items-center gap-1.5">
                              <Box className="size-3.5 text-muted-foreground" />
                              <span>{reg.name}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="image-port">Container Port</FieldLabel>
                  <Input
                    id="image-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={imagePort}
                    onChange={(e) => setImagePort(e.target.value)}
                    className="font-mono text-xs"
                  />
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="image-ref">Docker Image Reference &amp; Tag</FieldLabel>
                <Input
                  id="image-ref"
                  value={imageRef}
                  onChange={(e) => setImageRef(e.target.value)}
                  placeholder="ghcr.io/wawans/my-service:v1.2.0"
                  className="font-mono text-xs"
                />
                <FieldDescription>
                  Specify an explicit version tag (avoid relying solely on :latest for predictable
                  rollbacks).
                </FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Saved in <span className="font-mono">{activeEnv.name}</span> without auto-deploy.
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={onBackToProject}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={!imageAppName.trim() || !imageRef.trim() || createApp.isPending}
                onClick={handleCreateImageApp}
              >
                Create Application
              </Button>
            </div>
          </CardFooter>
        </Card>
      )}
    </div>
  );
}
