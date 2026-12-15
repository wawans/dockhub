import {
  useAuthProviders,
  useGitConnections,
  useNotificationChannels,
  useResourcePlans,
  useRoles,
  useUsers,
} from '@/api/queries';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { AboutTab } from '@/features/settings/AboutTab';
import { GeneralTab } from '@/features/settings/GeneralTab';
import { GitConnectionsTab } from '@/features/settings/GitConnectionsTab';
import { ResourcePlansTab } from '@/features/settings/ResourcePlansTab';
import { RolesTab } from '@/features/settings/RolesTab';
import { SecurityTab } from '@/features/settings/SecurityTab';
import { SmtpNotificationsTab } from '@/features/settings/SmtpNotificationsTab';
import { SsoProvidersTab } from '@/features/settings/SsoProvidersTab';
import { UsersTab } from '@/features/settings/UsersTab';
import { useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type SettingsTab =
  | 'general'
  | 'about'
  | 'security'
  | 'plans'
  | 'git'
  | 'smtp'
  | 'sso'
  | 'users'
  | 'roles';

const VALID_SETTINGS_TABS: ReadonlySet<SettingsTab> = new Set([
  'general',
  'about',
  'security',
  'plans',
  'git',
  'smtp',
  'sso',
  'users',
  'roles',
]);

function readTabFromSearch(searchStr: string): SettingsTab | null {
  const candidate = new URLSearchParams(searchStr).get('tab');
  if (candidate && VALID_SETTINGS_TABS.has(candidate as SettingsTab)) {
    return candidate as SettingsTab;
  }
  return null;
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { data: plans = [] } = useResourcePlans();
  const { data: gitConnections = [] } = useGitConnections();
  const { data: channels = [] } = useNotificationChannels();
  const { data: authProviders = [] } = useAuthProviders();
  const { data: users = [] } = useUsers();
  const { data: roles = [] } = useRoles();

  const searchStr = useRouterState({
    select: (s) => (typeof s.location.searchStr === 'string' ? s.location.searchStr : ''),
  });

  const [tab, setTab] = useState<SettingsTab>(() => {
    const initialSearch =
      searchStr || (typeof window !== 'undefined' ? window.location.search : '');
    return readTabFromSearch(initialSearch) ?? 'general';
  });

  useEffect(() => {
    const next = readTabFromSearch(searchStr);
    if (next && next !== tab) {
      setTab(next);
    }
  }, [searchStr, tab]);

  const handleTabChange = (nextTab: SettingsTab) => {
    setTab(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', nextTab);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    }
  };

  return (
    <>
      <PageHeader title={t('pages.settings.title')} subtitle={t('pages.settings.subtitle')} />

      <Tabs
        value={tab}
        onChange={handleTabChange}
        items={[
          { id: 'general', label: 'General' },
          { id: 'about', label: 'About' },
          { id: 'security', label: 'Security' },
          { id: 'plans', label: 'Resource Plans', count: plans.length },
          { id: 'git', label: 'Git', count: gitConnections.length },
          { id: 'smtp', label: 'SMTP', count: channels.length },
          { id: 'sso', label: 'SSO/OIDC', count: authProviders.length },
          { id: 'users', label: 'Users', count: users.length },
          { id: 'roles', label: 'Roles', count: roles.length },
        ]}
      />

      {tab === 'general' && <GeneralTab />}
      {tab === 'about' && <AboutTab />}
      {tab === 'security' && <SecurityTab />}
      {tab === 'plans' && <ResourcePlansTab />}
      {tab === 'git' && <GitConnectionsTab />}
      {tab === 'smtp' && <SmtpNotificationsTab />}
      {tab === 'sso' && <SsoProvidersTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'roles' && <RolesTab />}
    </>
  );
}
