import { IS_MOCK_MODE } from '@/api/client';
import { useCurrentUser, useNodes, useSwitchWorkspace, useSystemVersion } from '@/api/queries';
import { DockhubMark } from '@/components/patterns/DockhubLogo';
import { useToast } from '@/components/patterns/useToast';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { Separator } from '@/components/ui/separator';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { setAppLocale } from '@/lib/i18n';
import { type ThemeMode, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import {
  Activity,
  ArrowUpCircle,
  Box,
  Check,
  ChevronsUpDown,
  Clock,
  DatabaseBackup,
  Disc3,
  FolderGit2,
  Globe,
  HardDrive,
  Languages,
  Layers,
  LayoutDashboard,
  LogOut,
  Monitor,
  Moon,
  Network,
  Package,
  Rocket,
  Search,
  Server,
  Settings,
  Sun,
  User,
} from 'lucide-react';
import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export type NavRouteId =
  | 'dashboard'
  | 'projects'
  | 'deployments'
  | 'templates'
  | 'nodes'
  | 'containers'
  | 'volumes'
  | 'networks'
  | 'images'
  | 'ingress'
  | 'registries'
  | 'backups'
  | 'scheduler'
  | 'monitoring'
  | 'settings';

export type AppRouteId = NavRouteId | 'profile';

interface NavEntry {
  id: NavRouteId;
  labelKey: string;
  icon: ComponentType<{ className?: string }>;
  badge?: string;
}

interface NavGroup {
  groupKey: string;
  items: NavEntry[];
}

export const MENU_TREE: NavGroup[] = [
  {
    groupKey: 'nav.groups.overview',
    items: [{ id: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard }],
  },
  {
    groupKey: 'nav.groups.workloads',
    items: [
      { id: 'projects', labelKey: 'nav.projects', icon: FolderGit2 },
      { id: 'deployments', labelKey: 'nav.deployments', icon: Rocket },
      { id: 'templates', labelKey: 'nav.templates', icon: Layers, badge: 'soon' },
    ],
  },
  {
    groupKey: 'nav.groups.infrastructure',
    items: [
      { id: 'nodes', labelKey: 'nav.nodes', icon: Server },
      { id: 'containers', labelKey: 'nav.containers', icon: Box },
      { id: 'volumes', labelKey: 'nav.volumes', icon: HardDrive },
      { id: 'networks', labelKey: 'nav.networks', icon: Network },
      { id: 'images', labelKey: 'nav.images', icon: Disc3 },
      { id: 'ingress', labelKey: 'nav.ingress', icon: Globe },
      { id: 'registries', labelKey: 'nav.registries', icon: Package },
    ],
  },
  {
    groupKey: 'nav.groups.operations',
    items: [
      { id: 'backups', labelKey: 'nav.backups', icon: DatabaseBackup },
      { id: 'scheduler', labelKey: 'nav.scheduler', icon: Clock },
      { id: 'monitoring', labelKey: 'nav.monitoring', icon: Activity },
    ],
  },
  {
    groupKey: 'nav.groups.settings',
    items: [{ id: 'settings', labelKey: 'nav.settings', icon: Settings }],
  },
];

const SUPPORTED_LOCALES: { code: 'en' | 'id'; label: string; native: string }[] = [
  { code: 'en', label: 'EN', native: 'English' },
  { code: 'id', label: 'ID', native: 'Bahasa Indonesia' },
];

const THEME_OPTIONS: { value: ThemeMode; icon: ComponentType<{ className?: string }> }[] = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
];

interface AppShellProps {
  activeRoute: AppRouteId;
  onNavigate: (route: AppRouteId) => void;
  onOpenUpdates?: () => void;
  onSignOut: () => void;
  fullBleed?: boolean;
  children: ReactNode;
}

function DockhubSidebar({
  activeRoute,
  onSelect,
  onSignOut,
}: {
  activeRoute: AppRouteId;
  onSelect: (route: AppRouteId) => void;
  onSignOut: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { isMobile, setOpenMobile } = useSidebar();
  const { data: user } = useCurrentUser();
  const { data: nodes = [] } = useNodes();
  const switchWorkspace = useSwitchWorkspace();

  const activeWorkspace =
    user?.workspaces.find((w) => w.id === user.activeWorkspaceId) ?? user?.workspaces[0];

  const handleNav = (id: AppRouteId) => {
    onSelect(id);
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip={t('app.name')}
              onClick={() => handleNav('dashboard')}
            >
              <DockhubMark size="md" />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-heading text-sm font-semibold tracking-tight">
                  {t('app.name')}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {activeWorkspace?.name ?? t('app.workspace')}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {MENU_TREE.map((group) => (
          <SidebarGroup key={group.groupKey}>
            <SidebarGroupLabel>{t(group.groupKey)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.id === activeRoute;
                  const liveBadge = item.id === 'nodes' ? String(nodes.length) : item.badge;
                  return (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={t(item.labelKey)}
                        className="data-active:bg-brand-soft data-active:text-brand data-active:hover:bg-brand-soft data-active:hover:text-brand"
                        onClick={() => handleNav(item.id)}
                      >
                        <Icon />
                        <span>{t(item.labelKey)}</span>
                      </SidebarMenuButton>
                      {liveBadge && (
                        <SidebarMenuBadge className="font-mono tabular-nums">
                          {liveBadge}
                        </SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                >
                  <Avatar className="size-8 rounded-md">
                    {user?.avatarUrl && <AvatarImage src={user.avatarUrl} alt={user.name} />}
                    <AvatarFallback className="rounded-md font-mono text-xs font-semibold">
                      {user?.initials ?? 'DH'}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-xs leading-tight">
                    <span className="truncate font-medium">{user?.name ?? 'Account'}</span>
                    <span className="truncate text-muted-foreground">
                      {activeWorkspace?.name ?? t('app.workspace')}
                    </span>
                  </div>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="w-60 rounded-lg"
                side={isMobile ? 'bottom' : 'right'}
                align="end"
                sideOffset={6}
              >
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  Workspaces
                </DropdownMenuLabel>
                <DropdownMenuGroup>
                  {(user?.workspaces ?? []).map((ws) => {
                    const selected = ws.id === activeWorkspace?.id;
                    return (
                      <DropdownMenuItem
                        key={ws.id}
                        onSelect={() => {
                          switchWorkspace.mutate(ws.id);
                          toast.push('Workspace Switched', `${ws.name} (${ws.role})`);
                        }}
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-medium">{ws.name}</span>
                          <span className="text-[11px] text-muted-foreground">{ws.role}</span>
                        </div>
                        {selected && <Check className="ml-auto size-4 text-brand" />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => handleNav('settings')}>
                    <Settings />
                    <span>Manage Workspaces</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => handleNav('profile')}>
                    <User />
                    <span>{t('nav.profile')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={onSignOut}>
                    <LogOut />
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

export function AppShell({
  activeRoute,
  onNavigate,
  onOpenUpdates,
  onSignOut,
  fullBleed = false,
  children,
}: AppShellProps) {
  const { t, i18n } = useTranslation();
  const { mode, setMode } = useTheme();
  const { data: user } = useCurrentUser();
  const { data: versionInfo } = useSystemVersion();
  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const allItems = MENU_TREE.flatMap((g) => g.items);
  const activeWorkspace =
    user?.workspaces.find((w) => w.id === user.activeWorkspaceId) ?? user?.workspaces[0];

  const handleSelect = (id: AppRouteId) => {
    onNavigate(id);
    setCmdOpen(false);
  };

  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor;
  const currentLang = i18n.language === 'id' ? 'id' : 'en';

  const currentBreadcrumbLabel =
    activeRoute === 'profile'
      ? t('nav.profile')
      : t(allItems.find((i) => i.id === activeRoute)?.labelKey ?? 'nav.dashboard');

  return (
    <SidebarProvider>
      <DockhubSidebar activeRoute={activeRoute} onSelect={handleSelect} onSignOut={onSignOut} />

      <SidebarInset>
        {IS_MOCK_MODE && (
          <div className="border-b border-border bg-muted/60 px-4 py-1 text-center text-xs text-muted-foreground">
            {t('app.mockBanner')}
          </div>
        )}

        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-1 h-4" />
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem className="hidden sm:inline-flex">
                  <span className="truncate text-muted-foreground">
                    {activeWorkspace?.name ?? t('app.workspace')}
                  </span>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden sm:inline-flex" />
                <BreadcrumbItem>
                  <BreadcrumbPage className="truncate font-medium">
                    {currentBreadcrumbLabel}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCmdOpen(true)}
              className="hidden gap-3 text-muted-foreground md:inline-flex"
            >
              <Search data-icon="inline-start" />
              <span>{t('app.searchPlaceholder')}</span>
              <Kbd>⌘K</Kbd>
            </Button>

            {versionInfo?.updateAvailable && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => (onOpenUpdates ? onOpenUpdates() : handleSelect('settings'))}
                className="hidden border-status-warning-border bg-status-warning-bg text-status-warning hover:bg-status-warning-bg/80 xl:inline-flex"
              >
                <ArrowUpCircle data-icon="inline-start" />
                <span>{t('app.updateAvailable', { version: versionInfo.latestVersion })}</span>
              </Button>
            )}

            {/* Extensible Language DropdownMenu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label="Select language">
                  <Languages data-icon="inline-start" />
                  <span className="font-mono text-xs">{currentLang.toUpperCase()}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  Language
                </DropdownMenuLabel>
                <DropdownMenuGroup>
                  {SUPPORTED_LOCALES.map((loc) => (
                    <DropdownMenuItem key={loc.code} onSelect={() => setAppLocale(loc.code)}>
                      <span className="flex-1">{loc.native}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {loc.label}
                      </span>
                      {currentLang === loc.code && <Check className="size-4 text-brand" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Theme Mode DropdownMenu (Icon-Only Trigger) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={`Theme: ${mode}`}
                  title={`Theme: ${t(`theme.${mode}`)}`}
                >
                  <ThemeIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                <DropdownMenuGroup>
                  {THEME_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <DropdownMenuItem key={opt.value} onSelect={() => setMode(opt.value)}>
                        <Icon />
                        <span className="flex-1">{t(`theme.${opt.value}`)}</span>
                        {mode === opt.value && <Check className="size-4 text-brand" />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main
          className={cn(
            'mx-auto flex w-full flex-1 flex-col gap-6 px-4 py-4 sm:px-6 sm:py-6 lg:px-8',
            fullBleed ? 'max-w-none' : 'max-w-7xl',
          )}
        >
          {children}
        </main>
      </SidebarInset>

      {/* Official shadcn CommandDialog (⌘K) */}
      <CommandDialog open={cmdOpen} onOpenChange={setCmdOpen}>
        <Command>
          <CommandInput placeholder={t('app.searchPlaceholder')} />
          <CommandList>
            <CommandEmpty>No matching menu item.</CommandEmpty>
            {MENU_TREE.map((group) => (
              <CommandGroup key={group.groupKey} heading={t(group.groupKey)}>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <CommandItem
                      key={item.id}
                      value={`${t(item.labelKey)} ${item.id}`}
                      onSelect={() => handleSelect(item.id)}
                    >
                      <Icon />
                      <span>{t(item.labelKey)}</span>
                      <span className="ml-auto font-mono text-xs text-muted-foreground">
                        /{item.id}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
            <CommandGroup heading="Account">
              <CommandItem
                value="profile account api tokens"
                onSelect={() => handleSelect('profile')}
              >
                <User />
                <span>{t('nav.profile')}</span>
                <span className="ml-auto font-mono text-xs text-muted-foreground">/profile</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </SidebarProvider>
  );
}
