import { IS_LIVE_AUTH } from '@/api/client';
import { useCurrentUser, useLogout } from '@/api/queries';
import { type AppRouteId, AppShell } from '@/components/patterns/AppShell';
import { DockhubMark } from '@/components/patterns/DockhubLogo';
import { SudoProvider } from '@/components/patterns/SudoMode';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/lib/theme';
import {
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
import { Suspense, lazy, useEffect } from 'react';

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const ProfilePage = lazy(() =>
  import('@/features/auth/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const BackupsPage = lazy(() =>
  import('@/features/backups/BackupsPage').then((m) => ({ default: m.BackupsPage })),
);
const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const DeploymentsPage = lazy(() =>
  import('@/features/deployments/DeploymentsPage').then((m) => ({ default: m.DeploymentsPage })),
);
const ContainersPage = lazy(() =>
  import('@/features/docker/DockerPages').then((m) => ({ default: m.ContainersPage })),
);
const ImagesPage = lazy(() =>
  import('@/features/docker/DockerPages').then((m) => ({ default: m.ImagesPage })),
);
const NetworksPage = lazy(() =>
  import('@/features/docker/DockerPages').then((m) => ({ default: m.NetworksPage })),
);
const RegistriesPage = lazy(() =>
  import('@/features/docker/DockerPages').then((m) => ({ default: m.RegistriesPage })),
);
const VolumesPage = lazy(() =>
  import('@/features/docker/DockerPages').then((m) => ({ default: m.VolumesPage })),
);
const IngressPage = lazy(() =>
  import('@/features/ingress/IngressPage').then((m) => ({ default: m.IngressPage })),
);
const NodesPage = lazy(() =>
  import('@/features/nodes/NodesPage').then((m) => ({ default: m.NodesPage })),
);
const MonitoringPage = lazy(() =>
  import('@/features/operations/OperationsPages').then((m) => ({ default: m.MonitoringPage })),
);
const SchedulerPage = lazy(() =>
  import('@/features/operations/OperationsPages').then((m) => ({ default: m.SchedulerPage })),
);
const ProjectsPage = lazy(() =>
  import('@/features/projects/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const TemplatesPage = lazy(() =>
  import('@/features/templates/TemplatesPage').then((m) => ({ default: m.TemplatesPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center text-xs text-muted-foreground">
      Loading view...
    </div>
  );
}

const ROUTE_PATHS: Record<AppRouteId, string> = {
  dashboard: '/dashboard',
  projects: '/projects',
  deployments: '/deployments',
  templates: '/templates',
  nodes: '/nodes',
  containers: '/containers',
  volumes: '/volumes',
  networks: '/networks',
  images: '/images',
  ingress: '/domains',
  registries: '/registries',
  backups: '/backups',
  scheduler: '/scheduler',
  monitoring: '/monitoring',
  settings: '/settings',
  profile: '/profile',
};

function pathToRouteId(pathname: string): AppRouteId {
  const entry = Object.entries(ROUTE_PATHS).find(([, path]) => pathname.startsWith(path));
  return (entry?.[0] as AppRouteId | undefined) ?? 'dashboard';
}

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeRoute = pathToRouteId(pathname);
  const { data: user, isLoading, isError } = useCurrentUser();
  const logout = useLogout();

  useEffect(() => {
    if (IS_LIVE_AUTH && !isLoading && (isError || !user)) {
      void navigate({ to: '/login', replace: true });
    }
  }, [isLoading, isError, user, navigate]);

  if (IS_LIVE_AUTH && (isLoading || isError || !user)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background text-xs text-muted-foreground">
        <DockhubMark size="lg" className="animate-pulse" />
        <span>Loading Dockhub...</span>
      </div>
    );
  }

  return (
    <AppShell
      activeRoute={activeRoute}
      fullBleed={activeRoute === 'projects'}
      onNavigate={(next) => void navigate({ to: ROUTE_PATHS[next] })}
      onOpenUpdates={() => void navigate({ to: '/settings', search: { tab: 'about' } })}
      onSignOut={() => {
        logout.mutate(undefined, {
          onSettled: () => void navigate({ to: '/login', replace: true }),
        });
      }}
    >
      <Suspense fallback={<RouteLoadingFallback />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

function LoginRouteView() {
  const navigate = useNavigate();
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LoginPage onAuthenticated={() => void navigate({ to: '/dashboard' })} />
    </Suspense>
  );
}

function DashboardRouteView() {
  const navigate = useNavigate();
  return <DashboardPage onNavigate={(next) => void navigate({ to: ROUTE_PATHS[next] })} />;
}

const rootRoute = createRootRoute({ component: () => <Outlet /> });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/dashboard' });
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginRouteView,
});

const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  component: AuthenticatedLayout,
});

const dashboardRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/dashboard',
  component: DashboardRouteView,
});
const projectsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects',
  component: ProjectsPage,
});
const projectSlugRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug',
  component: ProjectsPage,
});
const projectEnvRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug/$env',
  component: ProjectsPage,
});
const projectTabRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug/$env/$tab',
  component: ProjectsPage,
});
const projectAppRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug/$env/apps/$appId',
  component: ProjectsPage,
});
const projectAppSectionRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug/$env/apps/$appId/$section',
  component: ProjectsPage,
});
const projectAppSubSectionRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/projects/$projectSlug/$env/apps/$appId/$section/$sub',
  component: ProjectsPage,
});
const deploymentsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/deployments',
  component: DeploymentsPage,
});
const templatesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/templates',
  component: TemplatesPage,
});
const nodesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/nodes',
  component: NodesPage,
});
const containersRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/containers',
  component: ContainersPage,
});
const volumesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/volumes',
  component: VolumesPage,
});
const networksRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/networks',
  component: NetworksPage,
});
const imagesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/images',
  component: ImagesPage,
});
const domainsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/domains',
  component: IngressPage,
});
const registriesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/registries',
  component: RegistriesPage,
});
const backupsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/backups',
  component: BackupsPage,
});
const schedulerRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/scheduler',
  component: SchedulerPage,
});
const monitoringRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/monitoring',
  component: MonitoringPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: SettingsPage,
});
const profileRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/profile',
  component: ProfilePage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  appLayoutRoute.addChildren([
    dashboardRoute,
    projectsRoute,
    projectSlugRoute,
    projectEnvRoute,
    projectTabRoute,
    projectAppRoute,
    projectAppSectionRoute,
    projectAppSubSectionRoute,
    deploymentsRoute,
    templatesRoute,
    nodesRoute,
    containersRoute,
    volumesRoute,
    networksRoute,
    imagesRoute,
    domainsRoute,
    registriesRoute,
    backupsRoute,
    schedulerRoute,
    monitoringRoute,
    settingsRoute,
    profileRoute,
  ]),
]);

const router = createRouter({ routeTree });

export function App() {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <SudoProvider>
          <RouterProvider router={router} />
        </SudoProvider>
        <Toaster richColors position="bottom-right" />
      </TooltipProvider>
    </ThemeProvider>
  );
}
