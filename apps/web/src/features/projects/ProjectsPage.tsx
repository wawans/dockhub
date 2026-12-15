import {
  useApplications,
  useCreateProject,
  useDeleteApplication,
  useDomains,
  useNodes,
  useProjects,
  useTriggerApplicationDeploy,
} from '@/api/queries';
import type { ApplicationItem, ProjectItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import {
  ArrowLeft,
  Container,
  GitBranch,
  Layers,
  Plus,
  Rocket,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type AppSectionId, ApplicationDetailView } from './ApplicationDetailView';
import { EnvironmentBreadcrumbDropdown } from './EnvironmentBreadcrumbDropdown';
import { NewApplicationPage } from './NewApplicationPage';
import { ProjectCanvas } from './ProjectCanvas';
import { ProjectSettingsTab } from './ProjectSettingsTab';
import { ScopedDeploymentsPanel } from './app-tabs/AppDeploymentsTab';
import { ScopedDomainsPanel } from './app-tabs/AppDomainsTab';

type ProjectTab = 'overview' | 'applications' | 'domains' | 'deployments' | 'settings';
const ENV_PRESETS = ['production', 'staging', 'development', 'custom'] as const;
type EnvPreset = (typeof ENV_PRESETS)[number];

const VALID_PROJECT_TABS = new Set<ProjectTab>([
  'overview',
  'applications',
  'domains',
  'deployments',
  'settings',
]);

const VALID_APP_SECTIONS = new Set<AppSectionId>([
  'source',
  'environment',
  'domains',
  'deployments',
  'containers',
  'backups',
  'schedules',
  'monitoring',
  'advanced',
  'settings',
]);

interface ParsedProjectsRoute {
  projectSlug: string | null;
  envName: string | null;
  isNewApp: boolean;
  projectTab: ProjectTab;
  appId: string | null;
  appSection: AppSectionId;
  appSubTab?: string;
}

function parseProjectsPathname(pathname: string): ParsedProjectsRoute {
  const parts = pathname
    .replace(/^\/projects\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((p) => decodeURIComponent(p));

  const projectSlug = parts[0] ?? null;
  const envName = parts[1] ?? null;
  const third = parts[2] ?? null;

  if (third === 'new') {
    return {
      projectSlug,
      envName,
      isNewApp: true,
      projectTab: 'overview',
      appId: null,
      appSection: 'source',
    };
  }

  if (third === 'apps' && parts[3]) {
    const rawSec = parts[4] as AppSectionId | undefined;
    const appSection: AppSectionId = rawSec && VALID_APP_SECTIONS.has(rawSec) ? rawSec : 'source';
    return {
      projectSlug,
      envName,
      isNewApp: false,
      projectTab: 'overview',
      appId: parts[3],
      appSection,
      appSubTab: parts[5],
    };
  }

  const rawTab = third as ProjectTab | null;
  const projectTab: ProjectTab = rawTab && VALID_PROJECT_TABS.has(rawTab) ? rawTab : 'overview';

  return {
    projectSlug,
    envName,
    isNewApp: false,
    projectTab,
    appId: null,
    appSection: 'source',
  };
}

function formatSourceType(app: ApplicationItem): string {
  if (app.sourceType === 'compose') return 'Compose Stack';
  if (app.sourceType === 'image') return 'Prebuilt Image';
  if (app.buildType === 'laravel_preset') return 'Git · Laravel';
  if (app.buildType === 'railpack') return 'Git · Auto-Build';
  if (app.buildType === 'dockerfile') return 'Git · Dockerfile';
  return 'Git · Compose';
}

export function ProjectsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const toast = useToast();
  const sudo = useSudoMode();

  const route = useMemo(() => parseProjectsPathname(pathname), [pathname]);

  const { data: projects = [] } = useProjects();
  const { data: nodes = [] } = useNodes();
  const { data: allDomains = [] } = useDomains();
  const createProject = useCreateProject();
  const deleteApplication = useDeleteApplication();
  const triggerDeploy = useTriggerApplicationDeploy();

  const activeProject: ProjectItem | null = route.projectSlug
    ? (projects.find((p) => p.slug === route.projectSlug) ?? null)
    : null;

  const activeEnv = activeProject
    ? (activeProject.environments.find(
        (e) => e.name.toLowerCase() === (route.envName ?? '').toLowerCase(),
      ) ??
      activeProject.environments[0] ??
      null)
    : null;

  const { data: projectApps = [] } = useApplications(activeProject?.slug);

  const envApps = useMemo(() => {
    if (!activeEnv) return [];
    return projectApps.filter(
      (a) =>
        a.environmentId === activeEnv.id || (!a.environmentId && a.environment === activeEnv.name),
    );
  }, [projectApps, activeEnv]);

  const envDomains = useMemo(() => {
    if (!activeProject || !activeEnv) return [];
    return allDomains.filter(
      (d) => d.projectSlug === activeProject.slug && d.environmentId === activeEnv.id,
    );
  }, [allDomains, activeProject, activeEnv]);
  const envDomainsCount = envDomains.length;

  // Create New Project modal state (Textarea description + single-select Environment)
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projEnvPreset, setProjEnvPreset] = useState<EnvPreset>('production');
  const [projCustomEnv, setProjCustomEnv] = useState('');
  const [projError, setProjError] = useState<string | null>(null);

  // Project → Applications table filters
  const [appSearch, setAppSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'git' | 'compose' | 'image'>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deleteAppTarget, setDeleteAppTarget] = useState<ApplicationItem | null>(null);

  const filteredEnvApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return envApps.filter((a) => {
      if (sourceFilter !== 'all' && a.sourceType !== sourceFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (q) {
        const hay = `${a.name} ${a.repo} ${a.hostname} ${a.nodeName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [envApps, appSearch, sourceFilter, statusFilter]);

  const goToProjects = () => void navigate({ to: '/projects' });

  const goToProject = (slug: string, envName: string, tab: ProjectTab = 'overview') => {
    void navigate({
      to: `/projects/${encodeURIComponent(slug)}/${encodeURIComponent(envName)}/${tab}`,
    });
  };

  const goToNewApp = (slug: string, envName: string) => {
    void navigate({
      to: `/projects/${encodeURIComponent(slug)}/${encodeURIComponent(envName)}/new`,
    });
  };

  const goToApp = (
    slug: string,
    envName: string,
    appId: string,
    section: AppSectionId = 'source',
    sub?: string,
  ) => {
    const base = `/projects/${encodeURIComponent(slug)}/${encodeURIComponent(envName)}/apps/${encodeURIComponent(appId)}/${section}`;
    void navigate({ to: sub ? `${base}/${encodeURIComponent(sub)}` : base });
  };

  const handleCreateProject = () => {
    if (!projName.trim()) {
      setProjError('Project name is required.');
      return;
    }
    const rawEnv = projEnvPreset === 'custom' ? projCustomEnv : projEnvPreset;
    const cleanedEnv = rawEnv
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleanedEnv) {
      setProjError('Please enter a custom environment name.');
      return;
    }

    createProject.mutate(
      {
        name: projName.trim(),
        description: projDesc.trim() || 'Self-hosted Dockhub project',
        environment: cleanedEnv,
      },
      {
        onSuccess: (created) => {
          const initialEnv = created.environments[0]?.name ?? 'production';
          toast.push('Project Created', `${created.name} created with ${initialEnv} environment.`);
          setProjName('');
          setProjDesc('');
          setProjEnvPreset('production');
          setProjCustomEnv('');
          setProjError(null);
          setNewProjOpen(false);
          goToProject(created.slug, initialEnv, 'overview');
        },
      },
    );
  };

  // Level 1: All Projects List
  if (!activeProject || !activeEnv) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <PageHeader
          title={t('pages.projects.title')}
          subtitle={t('pages.projects.subtitle')}
          actions={
            <Button
              variant="default"
              onClick={() => {
                setProjName('');
                setProjDesc('');
                setProjEnvPreset('production');
                setProjCustomEnv('');
                setProjError(null);
                setNewProjOpen(true);
              }}
            >
              <Plus data-icon="inline-start" />
              <span>{t('actions.newProject')}</span>
            </Button>
          }
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {projects.map((project) => (
            <Card
              key={project.slug}
              onClick={() =>
                goToProject(project.slug, project.environments[0]?.name ?? 'production', 'overview')
              }
              className="cursor-pointer transition-colors hover:ring-brand/60"
            >
              <CardHeader>
                <CardTitle>{project.name}</CardTitle>
                <CardDescription>{project.description}</CardDescription>
                <CardAction>
                  <StatusBadge status={project.status} />
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Badge variant="secondary" className="font-mono tabular-nums">
                  {project.appsCount} {project.appsCount === 1 ? 'application' : 'applications'}
                </Badge>
                <Badge variant="outline" className="font-mono">
                  {project.environments.map((e) => e.name).join(' · ')}
                </Badge>
              </CardContent>
            </Card>
          ))}
        </div>

        <Modal
          open={newProjOpen}
          title="Create New Project"
          description="Creates an isolated private network for your initial environment."
          onClose={() => setNewProjOpen(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setNewProjOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={createProject.isPending}
                onClick={handleCreateProject}
              >
                Create Project
              </Button>
            </>
          }
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="project-name">Project Name</FieldLabel>
              <Input
                id="project-name"
                type="text"
                value={projName}
                onChange={(e) => {
                  setProjName(e.target.value);
                  setProjError(null);
                }}
                placeholder="e.g. Billing API"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="project-desc">Description</FieldLabel>
              <Textarea
                id="project-desc"
                rows={3}
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                placeholder="Optional summary of services in this project"
              />
            </Field>
            <Field>
              <FieldLabel>Environment</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {ENV_PRESETS.map((opt) => (
                  <Button
                    key={opt}
                    type="button"
                    size="xs"
                    variant={projEnvPreset === opt ? 'default' : 'outline'}
                    onClick={() => {
                      setProjEnvPreset(opt);
                      setProjError(null);
                    }}
                    className="font-mono"
                  >
                    {opt}
                  </Button>
                ))}
              </div>
              {projEnvPreset === 'custom' && (
                <Input
                  type="text"
                  value={projCustomEnv}
                  onChange={(e) => {
                    setProjCustomEnv(e.target.value);
                    setProjError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCreateProject();
                    }
                  }}
                  placeholder="Enter custom environment name (e.g. qa, uat)"
                  className="font-mono text-xs"
                />
              )}
            </Field>
            {projError && <FieldError>{projError}</FieldError>}
          </FieldGroup>
        </Modal>
      </div>
    );
  }

  // Dedicated New Application Page (/projects/$slug/$env/new)
  if (route.isNewApp) {
    return (
      <NewApplicationPage
        project={activeProject}
        activeEnv={activeEnv}
        onBackToProjects={goToProjects}
        onBackToProject={() => goToProject(activeProject.slug, activeEnv.name, 'overview')}
        onSwitchEnvironment={(nextEnv) => goToProject(activeProject.slug, nextEnv, 'overview')}
        onCreated={(appId) => goToApp(activeProject.slug, activeEnv.name, appId, 'deployments')}
      />
    );
  }

  // Level 3: Application Detail (/projects/$slug/$env/apps/$appId/$section/$sub)
  if (route.appId) {
    const activeApp = projectApps.find((a) => a.id === route.appId) ?? null;
    if (!activeApp) {
      return (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
          <EmptyState
            icon={<Rocket className="size-5" />}
            title="Application not found"
            description="This application may have been deleted or belongs to a different environment."
            action={
              <Button
                variant="outline"
                onClick={() => goToProject(activeProject.slug, activeEnv.name, 'applications')}
              >
                Back to Applications
              </Button>
            }
          />
        </div>
      );
    }

    return (
      <ApplicationDetailView
        project={activeProject}
        activeEnv={activeEnv}
        app={activeApp}
        envApps={envApps}
        section={route.appSection}
        subTab={route.appSubTab}
        onBackToProjects={goToProjects}
        onBackToProject={() => goToProject(activeProject.slug, activeEnv.name, 'overview')}
        onSwitchEnvironment={(nextEnv) => goToProject(activeProject.slug, nextEnv, 'overview')}
        onSelectSection={(sec, sub) =>
          goToApp(activeProject.slug, activeEnv.name, activeApp.id, sec, sub)
        }
      />
    );
  }

  // Level 2: Project Workspace (5 Tabs: Overview, Applications, Domains, Deployments, Settings)
  const appColumns: ColumnDef<ApplicationItem>[] = [
    {
      key: 'name',
      header: 'Application',
      sortValue: (a) => a.name,
      cell: (a) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            {a.sourceType === 'git' ? (
              <GitBranch className="size-3.5 text-brand" />
            ) : a.sourceType === 'compose' ? (
              <Layers className="size-3.5 text-brand" />
            ) : (
              <Container className="size-3.5 text-brand" />
            )}
            <span className="font-medium text-foreground">{a.name}</span>
          </div>
          <span className="max-w-xs truncate font-mono text-xs text-muted-foreground">
            {a.hostname || a.repo}
          </span>
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      sortValue: (a) => formatSourceType(a),
      cell: (a) => (
        <div className="flex flex-col gap-0.5">
          <Badge variant="secondary" className="w-fit text-[10px]">
            {formatSourceType(a)}
          </Badge>
          <span className="max-w-[200px] truncate font-mono text-[11px] text-muted-foreground">
            {a.sourceType === 'git'
              ? `${a.repo}@${a.branch}${a.rootDirectory !== '/' ? ` (${a.rootDirectory})` : ''}`
              : a.repo}
          </span>
        </div>
      ),
    },
    {
      key: 'server',
      header: 'Server',
      hideBelowXl: true,
      sortValue: (a) => a.nodeName,
      cell: (a) => <span className="font-mono text-xs">{a.nodeName}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (a) => a.status,
      cell: (a) => <StatusBadge status={a.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (a) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              goToApp(activeProject.slug, activeEnv.name, a.id, 'source');
            }}
          >
            Manage
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            title="Deploy now"
            disabled={triggerDeploy.isPending}
            onClick={(e) => {
              e.stopPropagation();
              triggerDeploy.mutate(a.id, {
                onSuccess: () => {
                  toast.push('Deployment Started', `${a.name} is rolling out on ${a.nodeName}.`);
                  goToApp(activeProject.slug, activeEnv.name, a.id, 'deployments');
                },
                onError: (err) => {
                  toast.push(
                    'Deployment Failed',
                    err instanceof Error ? err.message : 'Unable to start deployment.',
                    'error',
                  );
                },
              });
            }}
          >
            <Rocket />
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete application"
            onClick={(e) => {
              e.stopPropagation();
              setDeleteAppTarget(a);
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  const isCanvasTab = route.projectTab === 'overview';

  return (
    <div
      className={
        isCanvasTab ? 'flex w-full flex-col gap-6' : 'mx-auto flex w-full max-w-7xl flex-col gap-6'
      }
    >
      <PageHeader
        title={activeProject.name}
        subtitle={activeProject.description}
        breadcrumbs={[
          { label: t('nav.projects'), onClick: goToProjects },
          { label: activeProject.name },
          {
            label: `env-${activeEnv.id}`,
            render: (
              <EnvironmentBreadcrumbDropdown
                project={activeProject}
                activeEnv={activeEnv}
                onSelectEnvironment={(nextEnv) =>
                  goToProject(activeProject.slug, nextEnv, route.projectTab)
                }
              />
            ),
          },
        ]}
        actions={
          <>
            <Button variant="outline" onClick={goToProjects}>
              <ArrowLeft data-icon="inline-start" />
              <span>All Projects</span>
            </Button>
            <Button
              variant="default"
              onClick={() => goToNewApp(activeProject.slug, activeEnv.name)}
            >
              <Plus data-icon="inline-start" />
              <span>New Application</span>
            </Button>
          </>
        }
      />

      <Tabs
        value={route.projectTab}
        onChange={(next) => goToProject(activeProject.slug, activeEnv.name, next)}
        items={[
          { id: 'overview', label: 'Overview' },
          { id: 'applications', label: 'Applications', count: envApps.length },
          { id: 'domains', label: 'Domains', count: envDomainsCount },
          { id: 'deployments', label: 'Deployments' },
          { id: 'settings', label: 'Settings' },
        ]}
      />

      {route.projectTab === 'overview' && (
        <>
          <ProjectCanvas
            project={activeProject}
            envName={activeEnv.name}
            apps={envApps}
            nodes={nodes}
            domains={envDomains}
            domainCount={envDomainsCount}
            onOpenApp={(app) => goToApp(activeProject.slug, activeEnv.name, app.id, 'source')}
            onNewApplication={() => goToNewApp(activeProject.slug, activeEnv.name)}
            onManageDomains={() => goToProject(activeProject.slug, activeEnv.name, 'domains')}
          />

          {/* Mobile list fallback (< md) */}
          {envApps.length > 0 && (
            <div className="flex flex-col gap-3 md:hidden">
              {envApps.map((app) => (
                <Card
                  key={app.id}
                  size="sm"
                  onClick={() => goToApp(activeProject.slug, activeEnv.name, app.id, 'source')}
                  className="cursor-pointer transition-colors hover:ring-brand/60"
                >
                  <CardHeader>
                    <CardTitle>{app.name}</CardTitle>
                    <CardDescription className="font-mono text-brand">
                      {app.hostname || app.repo}
                    </CardDescription>
                    <CardAction>
                      <StatusBadge status={app.status} />
                    </CardAction>
                  </CardHeader>
                  <CardContent className="font-mono text-xs text-muted-foreground">
                    {app.nodeName} · {formatSourceType(app)}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {route.projectTab === 'applications' && (
        <ResponsiveDataTable
          title={`Applications (${activeEnv.name})`}
          toolbar={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  placeholder="Search application name, repo, domain, or server..."
                  className="pl-8"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={sourceFilter}
                  onValueChange={(v) => setSourceFilter(v as 'all' | 'git' | 'compose' | 'image')}
                >
                  <SelectTrigger className="w-[160px]">
                    <SelectValue placeholder="Source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">All Sources</SelectItem>
                      <SelectItem value="git">Git Repository</SelectItem>
                      <SelectItem value="compose">Compose Stack</SelectItem>
                      <SelectItem value="image">Prebuilt Image</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="healthy">Healthy</SelectItem>
                      <SelectItem value="running">Running</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>
          }
          rows={filteredEnvApps}
          rowKey={(a) => a.id}
          onRowClick={(a) => goToApp(activeProject.slug, activeEnv.name, a.id, 'source')}
          columns={appColumns}
          emptyState={
            <EmptyState
              icon={<Rocket className="size-5" />}
              title={`No applications in ${activeEnv.name}`}
              description="Create a new application from a Git repository, Compose YAML, or container image."
              action={
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => goToNewApp(activeProject.slug, activeEnv.name)}
                >
                  <Plus data-icon="inline-start" />
                  <span>New Application</span>
                </Button>
              }
            />
          }
          renderMobileCard={(a) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{a.name}</span>
                <StatusBadge status={a.status} />
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                {formatSourceType(a)} · {a.nodeName}
              </span>
              <div className="flex items-center gap-1.5 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    goToApp(activeProject.slug, activeEnv.name, a.id, 'source');
                  }}
                >
                  Manage
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={triggerDeploy.isPending}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerDeploy.mutate(a.id, {
                      onSuccess: () => {
                        toast.push(
                          'Deployment Started',
                          `${a.name} is rolling out on ${a.nodeName}.`,
                        );
                        goToApp(activeProject.slug, activeEnv.name, a.id, 'deployments');
                      },
                      onError: (err) => {
                        toast.push(
                          'Deployment Failed',
                          err instanceof Error ? err.message : 'Unable to start deployment.',
                          'error',
                        );
                      },
                    });
                  }}
                >
                  <Rocket data-icon="inline-start" className="size-3.5" />
                  <span>Deploy</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteAppTarget(a);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}
        />
      )}

      {route.projectTab === 'domains' && (
        <ScopedDomainsPanel
          projectSlug={activeProject.slug}
          environmentId={activeEnv.id}
          apps={envApps}
        />
      )}

      {route.projectTab === 'deployments' && (
        <ScopedDeploymentsPanel projectSlug={activeProject.slug} environmentId={activeEnv.id} />
      )}

      {route.projectTab === 'settings' && (
        <ProjectSettingsTab
          project={activeProject}
          activeEnv={activeEnv}
          onSelectEnvironment={(nextEnv) => goToProject(activeProject.slug, nextEnv, 'settings')}
          onProjectDeleted={goToProjects}
        />
      )}

      <ConfirmDestructiveDialog
        open={deleteAppTarget !== null}
        title={`Delete application ${deleteAppTarget?.name ?? ''}?`}
        description="Stops containers and removes this application and its domain routes from this environment."
        confirmPhrase={deleteAppTarget?.name ?? ''}
        confirmLabel="Delete Application"
        onCancel={() => setDeleteAppTarget(null)}
        onConfirm={() => {
          const target = deleteAppTarget;
          setDeleteAppTarget(null);
          if (!target) return;
          sudo.requireSudo(`delete application "${target.name}"`, () => {
            deleteApplication.mutate(target.id, {
              onSuccess: () => toast.push('Application Deleted', target.name),
            });
          });
        }}
      />
    </div>
  );
}
