import { useTriggerApplicationDeploy } from '@/api/queries';
import type { ApplicationItem, ProjectEnvironmentItem, ProjectItem } from '@/api/types';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Activity,
  ArrowLeft,
  Bell,
  Box,
  ChevronDown,
  Clock,
  Code2,
  DatabaseBackup,
  Globe,
  HardDrive,
  HeartPulse,
  History,
  KeyRound,
  Rocket,
  Settings,
  Sliders,
  Terminal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EnvironmentBreadcrumbDropdown } from './EnvironmentBreadcrumbDropdown';
import { AppAdvancedTab } from './app-tabs/AppAdvancedTab';
import { AppBackupsTab } from './app-tabs/AppBackupsTab';
import { type AppContainersSubTab, AppContainersTab } from './app-tabs/AppContainersTab';
import { ScopedDeploymentsPanel } from './app-tabs/AppDeploymentsTab';
import { ScopedDomainsPanel } from './app-tabs/AppDomainsTab';
import { AppEnvironmentTab } from './app-tabs/AppEnvironmentTab';
import { type AppMonitoringSubTab, AppMonitoringTab } from './app-tabs/AppMonitoringTab';
import { AppSchedulesTab } from './app-tabs/AppSchedulesTab';
import { AppSettingsTab } from './app-tabs/AppSettingsTab';
import { AppSourceTab } from './app-tabs/AppSourceTab';

export type AppSectionId =
  | 'source'
  | 'environment'
  | 'domains'
  | 'deployments'
  | 'containers'
  | 'backups'
  | 'schedules'
  | 'monitoring'
  | 'advanced'
  | 'settings';

const PRIMARY_SECTIONS: {
  id: AppSectionId;
  label: string;
  icon: typeof Code2;
}[] = [
  { id: 'source', label: 'Source', icon: Code2 },
  { id: 'environment', label: 'Environment', icon: KeyRound },
  { id: 'domains', label: 'Domains', icon: Globe },
  { id: 'deployments', label: 'Deployments', icon: Rocket },
  { id: 'containers', label: 'Containers', icon: Box },
  { id: 'backups', label: 'Backups', icon: DatabaseBackup },
  { id: 'schedules', label: 'Schedules', icon: Clock },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
  { id: 'advanced', label: 'Advanced', icon: Sliders },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const CONTAINERS_SUBITEMS: {
  id: AppContainersSubTab;
  label: string;
  icon: typeof Box;
}[] = [
  { id: 'containers', label: 'Container', icon: Box },
  { id: 'volumes', label: 'Volumes', icon: HardDrive },
  { id: 'logs', label: 'Logs', icon: Terminal },
];

const MONITORING_SUBITEMS: {
  id: AppMonitoringSubTab;
  label: string;
  icon: typeof Activity;
}[] = [
  { id: 'metrics', label: 'Metrics', icon: Activity },
  { id: 'health', label: 'Health', icon: HeartPulse },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'events', label: 'Activity', icon: History },
];

interface ApplicationDetailViewProps {
  project: ProjectItem;
  activeEnv: ProjectEnvironmentItem;
  app: ApplicationItem;
  envApps: ApplicationItem[];
  section: AppSectionId;
  subTab?: string;
  onBackToProjects: () => void;
  onBackToProject: () => void;
  onSwitchEnvironment: (envName: string) => void;
  onSelectSection: (section: AppSectionId, sub?: string) => void;
}

export function ApplicationDetailView({
  project,
  activeEnv,
  app,
  envApps,
  section,
  subTab,
  onBackToProjects,
  onBackToProject,
  onSwitchEnvironment,
  onSelectSection,
}: ApplicationDetailViewProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const triggerDeploy = useTriggerApplicationDeploy();

  const activeContainersSub: AppContainersSubTab =
    subTab === 'volumes' || subTab === 'logs' ? subTab : 'containers';
  const activeMonitoringSub: AppMonitoringSubTab =
    subTab === 'health' || subTab === 'alerts' || subTab === 'events' ? subTab : 'metrics';

  const handleNavigateSection = (next: AppSectionId) => {
    if (next === 'containers') {
      onSelectSection('containers', 'containers');
    } else if (next === 'monitoring') {
      onSelectSection('monitoring', 'metrics');
    } else {
      onSelectSection(next);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <PageHeader
        title={app.name}
        subtitle={`${app.nodeName} · ${app.repo}${app.hostname ? ` · ${app.hostname}` : ''}`}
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
          { label: app.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={app.status} />
            <Button variant="outline" size="sm" onClick={onBackToProject}>
              <ArrowLeft data-icon="inline-start" />
              <span>Back to Project</span>
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={triggerDeploy.isPending}
              onClick={() =>
                triggerDeploy.mutate(app.id, {
                  onSuccess: () => {
                    toast.push(
                      'Deployment Started',
                      `${app.name} is rolling out on ${app.nodeName}.`,
                    );
                    onSelectSection('deployments');
                  },
                })
              }
            >
              <Rocket data-icon="inline-start" />
              <span>Deploy</span>
            </Button>
          </div>
        }
      />

      {/* Mobile / Tablet Navigation (< lg): Horizontal Scrollable Tabs + Secondary Submenu Strip */}
      <div className="flex flex-col gap-3 lg:hidden">
        <Tabs
          value={section}
          onChange={handleNavigateSection}
          items={PRIMARY_SECTIONS.map((item) => ({ id: item.id, label: item.label }))}
        />
        {section === 'containers' && (
          <Tabs
            value={activeContainersSub}
            onChange={(next) => onSelectSection('containers', next)}
            items={CONTAINERS_SUBITEMS.map((item) => ({ id: item.id, label: item.label }))}
          />
        )}
        {section === 'monitoring' && (
          <Tabs
            value={activeMonitoringSub}
            onChange={(next) => onSelectSection('monitoring', next)}
            items={MONITORING_SUBITEMS.map((item) => ({ id: item.id, label: item.label }))}
          />
        )}
      </div>

      {/* Desktop Layout (lg:+): Single Vertical Sub-Menu Sidebar w/ Nested Submenus + Content Area */}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <nav
          aria-label="Application sections"
          className="hidden w-52 shrink-0 flex-col gap-1 lg:flex"
        >
          {PRIMARY_SECTIONS.map((item) => {
            const Icon = item.icon;
            const isActive = section === item.id;
            const hasSubmenu = item.id === 'containers' || item.id === 'monitoring';
            return (
              <div key={item.id} className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => handleNavigateSection(item.id)}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                    isActive
                      ? 'bg-brand-soft font-medium text-brand'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{item.label}</span>
                  {hasSubmenu && (
                    <ChevronDown
                      className={cn(
                        'ml-auto size-4 shrink-0 text-muted-foreground transition-transform',
                        isActive ? 'rotate-0' : '-rotate-90',
                      )}
                    />
                  )}
                </button>

                {item.id === 'containers' && isActive && (
                  <div className="ml-4 flex flex-col gap-0.5 border-l border-border pl-2.5 py-1">
                    {CONTAINERS_SUBITEMS.map((sub) => {
                      const SubIcon = sub.icon;
                      const subActive = activeContainersSub === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => onSelectSection('containers', sub.id)}
                          className={cn(
                            'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                            subActive
                              ? 'bg-brand-soft font-medium text-brand'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )}
                        >
                          <SubIcon className="size-3.5 shrink-0" />
                          <span>{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {item.id === 'monitoring' && isActive && (
                  <div className="ml-4 flex flex-col gap-0.5 border-l border-border pl-2.5 py-1">
                    {MONITORING_SUBITEMS.map((sub) => {
                      const SubIcon = sub.icon;
                      const subActive = activeMonitoringSub === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => onSelectSection('monitoring', sub.id)}
                          className={cn(
                            'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                            subActive
                              ? 'bg-brand-soft font-medium text-brand'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )}
                        >
                          <SubIcon className="size-3.5 shrink-0" />
                          <span>{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1">
          {section === 'source' && (
            <AppSourceTab app={app} onDeployed={() => onSelectSection('deployments')} />
          )}
          {section === 'environment' && (
            <AppEnvironmentTab
              key={app.id}
              app={app}
              onDeployed={() => onSelectSection('deployments')}
            />
          )}
          {section === 'domains' && (
            <ScopedDomainsPanel
              projectSlug={project.slug}
              environmentId={activeEnv.id}
              apps={envApps}
              fixedApp={app}
            />
          )}
          {section === 'deployments' && (
            <ScopedDeploymentsPanel
              projectSlug={project.slug}
              environmentId={activeEnv.id}
              fixedApp={app}
              onJumpToSection={(target) => onSelectSection(target)}
            />
          )}
          {section === 'containers' && <AppContainersTab app={app} subTab={activeContainersSub} />}
          {section === 'backups' && <AppBackupsTab app={app} />}
          {section === 'schedules' && <AppSchedulesTab app={app} />}
          {section === 'monitoring' && <AppMonitoringTab app={app} subTab={activeMonitoringSub} />}
          {section === 'advanced' && <AppAdvancedTab app={app} />}
          {section === 'settings' && <AppSettingsTab app={app} onDeleted={onBackToProject} />}
        </div>
      </div>
    </div>
  );
}
