import {
  useCreateWorkspace,
  useCurrentUser,
  useDeleteWorkspace,
  useGeneralSettings,
  useSwitchWorkspace,
  useUpdateGeneralSettings,
  useUpdateWorkspace,
} from '@/api/queries';
import type { GeneralSettingsUpdateInput } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { TimezoneCombobox } from '@/components/patterns/TimezoneCombobox';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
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
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Globe,
  Network,
  PackageCheck,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function GeneralTab() {
  const { t } = useTranslation();
  const { data: currentUser } = useCurrentUser();
  const { data: settings, isLoading } = useGeneralSettings();
  const updateSettings = useUpdateGeneralSettings();
  const createWorkspace = useCreateWorkspace();
  const updateWorkspace = useUpdateWorkspace();
  const deleteWorkspace = useDeleteWorkspace();
  const switchWorkspace = useSwitchWorkspace();
  const sudo = useSudoMode();
  const toast = useToast();

  const activeWorkspace =
    currentUser?.workspaces.find((w) => w.id === currentUser.activeWorkspaceId) ??
    currentUser?.workspaces[0];

  const [wsName, setWsName] = useState(activeWorkspace?.name ?? '');
  const [wsSlug, setWsSlug] = useState(activeWorkspace?.slug ?? '');
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [deleteWsTarget, setDeleteWsTarget] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (activeWorkspace) {
      setWsName(activeWorkspace.name);
      setWsSlug(activeWorkspace.slug);
    }
  }, [activeWorkspace]);

  const handleSaveWorkspace = () => {
    if (!activeWorkspace || !wsName.trim()) return;
    updateWorkspace.mutate(
      {
        id: activeWorkspace.id,
        input: {
          name: wsName.trim(),
          slug: wsSlug.trim() || undefined,
        },
      },
      {
        onSuccess: (updated) => {
          toast.push('Workspace Updated', `Workspace renamed to "${updated.name}".`);
        },
        onError: (err) => {
          toast.push(
            'Workspace Update Failed',
            err instanceof Error ? err.message : 'Unable to update workspace details.',
            'error',
          );
        },
      },
    );
  };

  const handleCreateWorkspace = () => {
    if (!newWsName.trim()) return;
    createWorkspace.mutate(
      { name: newWsName.trim() },
      {
        onSuccess: (created) => {
          toast.push('Workspace Created', `"${created.name}" is ready.`);
          setNewWsName('');
          setNewWsModalOpen(false);
          switchWorkspace.mutate(created.id);
        },
        onError: (err) => {
          toast.push(
            'Create Workspace Failed',
            err instanceof Error ? err.message : 'Unable to create workspace.',
            'error',
          );
        },
      },
    );
  };

  const [instanceName, setInstanceName] = useState('Dockhub');
  const [panelUrl, setPanelUrl] = useState('');
  const [hubMeshAddr, setHubMeshAddr] = useState('127.0.0.1:9443');
  const [defaultMeshProvider, setDefaultMeshProvider] = useState<
    'tailscale' | 'headscale' | 'custom'
  >('tailscale');
  const [timezone, setTimezone] = useState('UTC');
  const [syncTraefikPanelConfig, setSyncTraefikPanelConfig] = useState(true);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (!settings || hydrated) return;
    setInstanceName(settings.instanceName);
    setPanelUrl(settings.panelUrl);
    setHubMeshAddr(settings.hubMeshAddr);
    setDefaultMeshProvider(settings.defaultMeshProvider);
    setTimezone(settings.timezone);
    setSyncTraefikPanelConfig(settings.syncTraefikPanelConfig);
    setHydrated(true);
  }, [settings, hydrated]);

  const configuredHostPreview = hubMeshAddr.trim().split(':')[0] ?? '';
  const cert = settings?.hubCertificate;
  const isDraftCoveredByCert =
    cert?.certLoaded &&
    configuredHostPreview.length > 0 &&
    (cert.sanIps.includes(configuredHostPreview) || cert.sanDns.includes(configuredHostPreview));

  const handleSave = () => {
    const payload: GeneralSettingsUpdateInput = {
      instanceName: instanceName.trim(),
      panelUrl: panelUrl.trim().replace(/\/+$/, ''),
      hubMeshAddr: hubMeshAddr.trim(),
      defaultMeshProvider,
      timezone,
      syncTraefikPanelConfig,
    };

    sudo.requireSudo('update Control Plane general settings', () => {
      updateSettings.mutate(payload, {
        onSuccess: (updated) => {
          setInstanceName(updated.instanceName);
          setPanelUrl(updated.panelUrl);
          setHubMeshAddr(updated.hubMeshAddr);
          setDefaultMeshProvider(updated.defaultMeshProvider);
          setTimezone(updated.timezone);
          setSyncTraefikPanelConfig(updated.syncTraefikPanelConfig);
          toast.push(
            'General Settings Saved',
            updated.traefikSynced
              ? 'Control Plane URL, mesh address, and ingress panel routing updated.'
              : 'Control Plane URL and mesh address updated for enrollment and webhooks.',
          );
        },
        onError: (err) => {
          toast.push(
            'Unable to Save Settings',
            err instanceof Error ? err.message : 'Please check your panel URL and private mesh IP.',
            'error',
          );
        },
      });
    });
  };

  const canManage = settings?.canManage ?? true;
  const isDirty =
    settings !== undefined &&
    (instanceName.trim() !== settings.instanceName ||
      panelUrl.trim().replace(/\/+$/, '') !== settings.panelUrl ||
      hubMeshAddr.trim() !== settings.hubMeshAddr ||
      defaultMeshProvider !== settings.defaultMeshProvider ||
      timezone !== settings.timezone ||
      syncTraefikPanelConfig !== settings.syncTraefikPanelConfig);

  return (
    <div className="flex flex-col gap-4">
      {activeWorkspace && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="size-4 text-brand" />
                  <span>Workspace Management</span>
                </CardTitle>
                <CardDescription>
                  Rename your active workspace, switch teams, or create an additional isolated
                  workspace.
                </CardDescription>
              </div>
              <Button size="sm" variant="outline" onClick={() => setNewWsModalOpen(true)}>
                <Plus data-icon="inline-start" />
                <span>New Workspace</span>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ws-name">Workspace Name</FieldLabel>
                <Input
                  id="ws-name"
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="Default Workspace"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ws-slug">Workspace Slug</FieldLabel>
                <Input
                  id="ws-slug"
                  value={wsSlug}
                  onChange={(e) =>
                    setWsSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))
                  }
                  placeholder="default"
                  className="font-mono text-xs"
                />
              </Field>
            </FieldGroup>

            {(currentUser?.workspaces.length ?? 0) > 1 && (
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <span className="text-xs font-medium text-muted-foreground">Your Workspaces</span>
                <div className="flex flex-wrap gap-2">
                  {(currentUser?.workspaces ?? []).map((ws) => {
                    const isCurrent = ws.id === activeWorkspace.id;
                    return (
                      <div
                        key={ws.id}
                        className="flex items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-xs"
                      >
                        <span className="font-medium text-foreground">{ws.name}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {ws.role}
                        </Badge>
                        {isCurrent ? (
                          <Badge variant="secondary" className="text-[10px]">
                            Active
                          </Badge>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              switchWorkspace.mutate(ws.id);
                              toast.push('Workspace Switched', ws.name);
                            }}
                          >
                            Switch
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <div>
              {(currentUser?.workspaces.length ?? 0) > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() =>
                    setDeleteWsTarget({ id: activeWorkspace.id, name: activeWorkspace.name })
                  }
                >
                  <Trash2 data-icon="inline-start" />
                  <span>Delete Workspace</span>
                </Button>
              )}
            </div>
            <Button
              variant="default"
              size="sm"
              disabled={
                updateWorkspace.isPending ||
                !wsName.trim() ||
                (wsName.trim() === activeWorkspace.name && wsSlug.trim() === activeWorkspace.slug)
              }
              onClick={handleSaveWorkspace}
            >
              <Save data-icon="inline-start" />
              <span>{updateWorkspace.isPending ? 'Saving...' : 'Save Workspace'}</span>
            </Button>
          </CardFooter>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="size-4 text-brand" />
              <span>Control Plane Configuration</span>
            </CardTitle>
            <CardDescription>
              Configure the primary panel URL and private cluster hub address used for worker
              enrollment commands, deploy hooks, and OAuth callbacks.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="cp-instance-name">Instance Name</FieldLabel>
                <Input
                  id="cp-instance-name"
                  value={instanceName}
                  disabled={isLoading || !canManage}
                  onChange={(e) => setInstanceName(e.target.value)}
                  placeholder="Dockhub"
                />
                <FieldDescription>
                  Display label for this Control Plane across notifications and audit records.
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="cp-panel-url">Control Plane URL</FieldLabel>
                <Input
                  id="cp-panel-url"
                  type="url"
                  className="font-mono"
                  value={panelUrl}
                  disabled={isLoading || !canManage}
                  onChange={(e) => setPanelUrl(e.target.value)}
                  placeholder="https://app.example.com"
                />
                <FieldDescription>
                  Public HTTPS address where operators and worker installers reach this Control
                  Plane. Make sure DNS points to this server before changing it.
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="cp-hub-mesh-addr">Hub Private Mesh Address</FieldLabel>
                <Input
                  id="cp-hub-mesh-addr"
                  className="font-mono"
                  value={hubMeshAddr}
                  disabled={isLoading || !canManage}
                  onChange={(e) => setHubMeshAddr(e.target.value)}
                  placeholder="100.64.0.10:9443"
                />
                <FieldDescription>
                  Private mesh or loopback address (<code className="font-mono">ip:9443</code>) used
                  by worker agents to connect over mTLS. Public IPs and{' '}
                  <code className="font-mono">0.0.0.0</code> are strictly blocked.
                </FieldDescription>
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="cp-default-mesh">Default Mesh Network</FieldLabel>
                  <Select
                    value={defaultMeshProvider}
                    disabled={isLoading || !canManage}
                    onValueChange={(v) =>
                      setDefaultMeshProvider(v as 'tailscale' | 'headscale' | 'custom')
                    }
                  >
                    <SelectTrigger id="cp-default-mesh" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="tailscale">Tailscale</SelectItem>
                        <SelectItem value="headscale">Headscale (Self-hosted)</SelectItem>
                        <SelectItem value="custom">Custom WireGuard / Private LAN</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="cp-timezone">
                    {t('settings.general.timezoneLabel')}
                  </FieldLabel>
                  <TimezoneCombobox
                    id="cp-timezone"
                    value={timezone}
                    disabled={isLoading || !canManage}
                    onValueChange={setTimezone}
                    placeholder={t('settings.general.timezonePlaceholder')}
                    searchPlaceholder={t('settings.general.timezoneSearchPlaceholder')}
                    emptyMessage={t('settings.general.timezoneEmpty')}
                  />
                </Field>
              </div>

              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="cp-sync-traefik">
                    Auto-sync Reverse Proxy Panel Routing
                  </FieldLabel>
                  <FieldDescription>
                    Automatically update Control Plane ingress rules when the Panel URL changes so
                    HTTPS routes reload without manual edits.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="cp-sync-traefik"
                  checked={syncTraefikPanelConfig}
                  disabled={isLoading || !canManage}
                  onCheckedChange={setSyncTraefikPanelConfig}
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="size-4 text-brand" />
              <span>Protected by Super Admin role and 15-minute Sudo confirmation.</span>
            </div>
            <Button
              variant="default"
              disabled={!canManage || !isDirty || updateSettings.isPending}
              onClick={handleSave}
            >
              <Save data-icon="inline-start" />
              <span>{updateSettings.isPending ? 'Saving...' : 'Save Changes'}</span>
            </Button>
          </CardFooter>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Network className="size-4 text-brand" />
                <span>Hub mTLS Certificate Check</span>
              </CardTitle>
              <CardDescription>
                Verifies that the configured mesh IP is trusted by the Control Plane mTLS
                certificate.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {cert?.certLoaded ? (
                isDraftCoveredByCert ? (
                  <Alert>
                    <CheckCircle2 className="size-4 text-status-healthy" />
                    <AlertTitle>Mesh IP covered by certificate</AlertTitle>
                    <AlertDescription>
                      <code className="font-mono text-xs">{configuredHostPreview}</code> is listed
                      in the hub TLS certificate SANs and ready for multi-node mTLS connections.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertTitle>Mesh IP not in hub certificate</AlertTitle>
                    <AlertDescription>
                      <code className="font-mono text-xs">
                        {configuredHostPreview || '(empty)'}
                      </code>{' '}
                      is not listed in the hub certificate SANs. Re-issue the hub certificate or
                      pick one of the covered IPs below, and ensure the hub container binds to that
                      IP.
                    </AlertDescription>
                  </Alert>
                )
              ) : (
                <div className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  Internal hub mTLS certificate is not mounted in this environment.
                </div>
              )}

              {cert && cert.sanIps.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Covered Certificate IPs
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {cert.sanIps.map((ip) => (
                      <Badge
                        key={ip}
                        variant={ip === configuredHostPreview ? 'default' : 'secondary'}
                        className="cursor-pointer font-mono text-xs"
                        onClick={() => {
                          if (!canManage) return;
                          const port = hubMeshAddr.split(':')[1] ?? '9443';
                          setHubMeshAddr(`${ip}:${port}`);
                        }}
                      >
                        {ip}
                      </Badge>
                    ))}
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    Click any covered IP to fill the Hub Private Mesh Address field.
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <PackageCheck className="size-4 text-brand" />
                <span>Published Worker Agent</span>
              </CardTitle>
              <CardDescription>
                Binaries served by this Control Plane for one-line installs and remote agent
                updates.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5 text-sm">
              {settings?.latestAgentRelease ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">Latest Version</span>
                    <StatusBadge status="healthy" label={settings.latestAgentRelease.version} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">Architectures</span>
                    <div className="flex flex-wrap gap-1">
                      {settings.latestAgentRelease.architectures.map((arch) => (
                        <Badge key={arch} variant="secondary" className="font-mono text-xs">
                          linux/{arch}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  {settings.latestAgentRelease.builtAt && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">Built</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {settings.latestAgentRelease.builtAt}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No agent release bundle is published yet. Publish amd64/arm64 binaries to enable
                  auto-downloads and one-click remote agent upgrades from the Nodes page.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Modal
        open={newWsModalOpen}
        title="Create New Workspace"
        description="Organize projects, team members, and resources in a separate workspace."
        onClose={() => setNewWsModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setNewWsModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={!newWsName.trim() || createWorkspace.isPending}
              onClick={handleCreateWorkspace}
            >
              {createWorkspace.isPending ? 'Creating...' : 'Create Workspace'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="new-ws-name">Workspace Name</FieldLabel>
            <Input
              id="new-ws-name"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="e.g. Production Infrastructure"
            />
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteWsTarget !== null}
        title={`Delete workspace ${deleteWsTarget?.name ?? ''}?`}
        description="Deleting a workspace removes its membership access. Protected by 15-minute Sudo confirmation."
        confirmPhrase={deleteWsTarget?.name ?? ''}
        confirmLabel="Delete Workspace"
        onCancel={() => setDeleteWsTarget(null)}
        onConfirm={() => {
          const target = deleteWsTarget;
          setDeleteWsTarget(null);
          if (!target) return;
          sudo.requireSudo(`delete workspace "${target.name}"`, () => {
            deleteWorkspace.mutate(target.id, {
              onSuccess: () => {
                toast.push('Workspace Deleted', target.name);
              },
              onError: (err) => {
                toast.push(
                  'Delete Failed',
                  err instanceof Error ? err.message : 'Unable to delete workspace.',
                  'error',
                );
              },
            });
          });
        }}
      />
    </div>
  );
}
