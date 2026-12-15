import {
  useAuthProviders,
  useCreateAuthProvider,
  useDeleteAuthProvider,
  useGeneralSettings,
  useUpdateAuthProvider,
} from '@/api/queries';
import type { AuthProviderDriver, AuthProviderItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { AlertCircle, Check, Copy, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

const DRIVER_LABELS: Record<AuthProviderDriver, string> = {
  google: 'Google OAuth 2.0',
  github: 'GitHub OAuth',
  oidc: 'Generic OIDC',
};

export function SsoProvidersTab() {
  const toast = useToast();
  const sudo = useSudoMode();
  const { data: providers = [] } = useAuthProviders();
  const { data: generalSettings } = useGeneralSettings();
  const createProvider = useCreateAuthProvider();
  const updateProvider = useUpdateAuthProvider();
  const deleteProvider = useDeleteAuthProvider();

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const panelOrigin =
    generalSettings?.panelUrl?.replace(/\/+$/, '') ||
    (typeof window !== 'undefined' ? window.location.origin : '');

  const copyCallbackUrl = (id: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedId(id);
    toast.push('Callback URL Copied', url);
    window.setTimeout(() => setCopiedId(null), 1600);
  };
  const [editing, setEditing] = useState<AuthProviderItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthProviderItem | null>(null);

  const [driver, setDriver] = useState<AuthProviderDriver>('oidc');
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [discoveryUrl, setDiscoveryUrl] = useState('');
  const [scopes, setScopes] = useState('openid email profile');
  const [allowedDomainsText, setAllowedDomainsText] = useState('');
  const [allowAutoRegister, setAllowAutoRegister] = useState(false);
  const [isEnabled, setIsEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setDriver('oidc');
    setName('');
    setClientId('');
    setClientSecret('');
    setDiscoveryUrl('');
    setScopes('openid email profile');
    setAllowedDomainsText('');
    setAllowAutoRegister(false);
    setIsEnabled(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: AuthProviderItem) => {
    setEditing(p);
    setDriver(p.driver);
    setName(p.name);
    setClientId(p.clientId);
    setClientSecret('');
    setDiscoveryUrl(p.discoveryUrl ?? '');
    setScopes(p.scopes);
    setAllowedDomainsText(p.allowedDomains.join(', '));
    setAllowAutoRegister(p.allowAutoRegister);
    setIsEnabled(p.isEnabled);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!name.trim()) {
      setFormError('Display name is required.');
      return;
    }
    if (!clientId.trim()) {
      setFormError('Client ID is required.');
      return;
    }
    if (!editing && !clientSecret.trim()) {
      setFormError('Client Secret is required when adding a new provider.');
      return;
    }
    if (driver === 'oidc' && !discoveryUrl.trim()) {
      setFormError('Discovery URL is required for Generic OIDC providers.');
      return;
    }

    setFormError(null);
    const allowedDomains = allowedDomainsText
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    const payload = {
      driver,
      name: name.trim(),
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim() || undefined,
      discoveryUrl: driver === 'oidc' ? discoveryUrl.trim() || null : null,
      scopes: scopes.trim() || 'openid email profile',
      allowedDomains,
      allowAutoRegister,
      isEnabled,
    };

    sudo.requireSudo(
      editing ? `update SSO provider "${payload.name}"` : `add SSO provider "${payload.name}"`,
      () => {
        if (editing) {
          updateProvider.mutate(
            { id: editing.id, input: payload },
            {
              onSuccess: () => {
                toast.push('SSO Provider Updated', payload.name);
                setModalOpen(false);
              },
              onError: (err) => {
                const msg = err instanceof Error ? err.message : 'Unable to update SSO provider.';
                setFormError(msg);
                toast.push('SSO Provider Update Failed', msg, 'error');
              },
            },
          );
          return;
        }

        createProvider.mutate(payload, {
          onSuccess: (created) => {
            toast.push(
              'SSO Provider Added',
              `Copy the Callback URL (${created.callbackUrl}) into your Identity Provider settings.`,
            );
            setEditing(created);
            setClientSecret('');
            setFormError(null);
          },
          onError: (err) => {
            const msg = err instanceof Error ? err.message : 'Unable to add SSO provider.';
            setFormError(msg);
            toast.push('SSO Provider Rejected', msg, 'error');
          },
        });
      },
    );
  };

  const columns: ColumnDef<AuthProviderItem>[] = [
    {
      key: 'name',
      header: 'Provider',
      cell: (p) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{p.name}</span>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {DRIVER_LABELS[p.driver]}
            </Badge>
          </div>
          <span className="max-w-sm truncate font-mono text-xs text-muted-foreground">
            {p.discoveryUrl ?? `Client ID: ${p.clientId}`}
          </span>
        </div>
      ),
    },
    {
      key: 'policy',
      header: 'Registration Policy',
      hideBelowXl: true,
      cell: (p) => (
        <div className="flex flex-col gap-1">
          <Badge
            variant={p.allowAutoRegister ? 'secondary' : 'outline'}
            className="w-fit text-[11px]"
          >
            {p.allowAutoRegister ? 'Auto-Register On' : 'Invite / Allowlist Only'}
          </Badge>
          {p.allowedDomains.length > 0 && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {p.allowedDomains.join(', ')}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'enabled',
      header: 'Enabled',
      cell: (p) => (
        <Switch
          checked={p.isEnabled}
          aria-label={`Toggle ${p.name}`}
          onCheckedChange={(checked) =>
            updateProvider.mutate(
              {
                id: p.id,
                input: {
                  driver: p.driver,
                  name: p.name,
                  clientId: p.clientId,
                  discoveryUrl: p.discoveryUrl,
                  scopes: p.scopes,
                  allowedDomains: p.allowedDomains,
                  allowAutoRegister: p.allowAutoRegister,
                  isEnabled: checked,
                },
              },
              {
                onSuccess: () =>
                  toast.push(
                    checked ? 'SSO Provider Enabled' : 'SSO Provider Disabled',
                    p.name,
                    'info',
                  ),
                onError: (err) =>
                  toast.push(
                    'SSO Provider Update Failed',
                    err instanceof Error ? err.message : 'Unable to toggle provider status.',
                    'error',
                  ),
              },
            )
          }
        />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (p) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            title="Copy Callback URL (Redirect URI)"
            onClick={() => copyCallbackUrl(p.id, p.callbackUrl)}
          >
            {copiedId === p.id ? (
              <Check data-icon="inline-start" className="text-status-success" />
            ) : (
              <Copy data-icon="inline-start" />
            )}
            <span>Callback URL</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
            <Pencil data-icon="inline-start" />
            <span>Edit</span>
          </Button>
          <Button size="icon-sm" variant="destructive" onClick={() => setDeleteTarget(p)}>
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <ResponsiveDataTable
        title="SSO / OIDC Authentication Providers"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>Add Provider</span>
          </Button>
        }
        rows={providers}
        rowKey={(p) => p.id}
        columns={columns}
        renderMobileCard={(p) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="font-medium text-sm">{p.name}</span>
                <Badge variant="secondary" className="w-fit font-mono text-[10px]">
                  {DRIVER_LABELS[p.driver]}
                </Badge>
              </div>
              <Switch
                checked={p.isEnabled}
                onCheckedChange={(checked) =>
                  updateProvider.mutate({
                    id: p.id,
                    input: {
                      driver: p.driver,
                      name: p.name,
                      clientId: p.clientId,
                      discoveryUrl: p.discoveryUrl,
                      scopes: p.scopes,
                      allowedDomains: p.allowedDomains,
                      allowAutoRegister: p.allowAutoRegister,
                      isEnabled: checked,
                    },
                  })
                }
              />
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground">
              {p.discoveryUrl ?? p.clientId}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyCallbackUrl(p.id, p.callbackUrl)}
              >
                {copiedId === p.id ? (
                  <Check data-icon="inline-start" className="text-status-success" />
                ) : (
                  <Copy data-icon="inline-start" />
                )}
                <span>Callback URL</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(p)}>
                <Trash2 data-icon="inline-start" />
                <span>Delete</span>
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit SSO Provider — ${editing.name}` : 'Add SSO / OIDC Provider'}
        description="Configure Google, GitHub, or Generic OpenID Connect (Authentik, Pocket ID, Keycloak) login."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={createProvider.isPending || updateProvider.isPending}
              onClick={handleSave}
            >
              {createProvider.isPending || updateProvider.isPending
                ? 'Saving...'
                : editing
                  ? 'Save Changes'
                  : 'Add Provider'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          {formError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle className="text-xs">Unable to Save Provider</AlertTitle>
              <AlertDescription className="text-xs">{formError}</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Provider Type</FieldLabel>
              <Select
                value={driver}
                onValueChange={(v) => {
                  const next = v as AuthProviderDriver;
                  setDriver(next);
                  setScopes(next === 'github' ? 'read:user user:email' : 'openid email profile');
                }}
                disabled={Boolean(editing)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="google">Google OAuth 2.0</SelectItem>
                    <SelectItem value="github">GitHub OAuth</SelectItem>
                    <SelectItem value="oidc">Generic OIDC (Discovery URL)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="sso-name">Display Name</FieldLabel>
              <Input
                id="sso-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Authentik SSO"
              />
            </Field>
          </div>

          {editing ? (
            <Field>
              <FieldLabel htmlFor="sso-callback-url">Callback URL (Redirect URI)</FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="sso-callback-url"
                  value={editing.callbackUrl}
                  readOnly
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => copyCallbackUrl(`modal-${editing.id}`, editing.callbackUrl)}
                >
                  {copiedId === `modal-${editing.id}` ? (
                    <Check data-icon="inline-start" className="text-status-success" />
                  ) : (
                    <Copy data-icon="inline-start" />
                  )}
                  <span>Copy</span>
                </Button>
              </div>
              <FieldDescription>
                Required in your Identity Provider (Authentik, Pocket ID, Keycloak, Google, or
                GitHub) under Allowed Redirect / Callback URIs.
              </FieldDescription>
            </Field>
          ) : (
            <Alert>
              <Info />
              <AlertTitle className="text-xs">
                Callback URL (Redirect URI) Required in IdP
              </AlertTitle>
              <AlertDescription className="text-xs">
                Save this provider first to generate its unique Callback URL (
                <code className="font-mono">
                  {panelOrigin}/api/v1/auth/oauth/&lt;provider-id&gt;/callback
                </code>
                ), then paste it into your Identity Provider&apos;s Redirect URI settings.
              </AlertDescription>
            </Alert>
          )}

          {driver === 'oidc' && (
            <Field>
              <FieldLabel htmlFor="sso-discovery">OIDC Discovery URL</FieldLabel>
              <Input
                id="sso-discovery"
                value={discoveryUrl}
                onChange={(e) => {
                  setDiscoveryUrl(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="https://auth.example.com/.well-known/openid-configuration"
                className="font-mono"
              />
            </Field>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sso-client-id">Client ID</FieldLabel>
              <Input
                id="sso-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="OAuth / OIDC Client ID"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="sso-client-secret">Client Secret</FieldLabel>
              <PasswordInput
                id="sso-client-secret"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={editing ? 'Leave blank to keep existing secret' : '••••••••••••'}
                className="font-mono"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sso-scopes">Scopes</FieldLabel>
              <Input
                id="sso-scopes"
                value={scopes}
                onChange={(e) => setScopes(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="sso-domains">Allowed Email Domains (Optional)</FieldLabel>
              <Input
                id="sso-domains"
                value={allowedDomainsText}
                onChange={(e) => setAllowedDomainsText(e.target.value)}
                placeholder="example.com, company.com"
                className="font-mono"
              />
            </Field>
          </div>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="sso-autoreg">Allow Auto-Register</FieldLabel>
              <FieldDescription>
                Default OFF. When disabled, only existing/invited users can sign in with this
                provider.
              </FieldDescription>
            </FieldContent>
            <Switch
              id="sso-autoreg"
              checked={allowAutoRegister}
              onCheckedChange={setAllowAutoRegister}
            />
          </Field>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="sso-enabled">Enable Provider</FieldLabel>
              <FieldDescription>Show this sign-in option on the login screen.</FieldDescription>
            </FieldContent>
            <Switch id="sso-enabled" checked={isEnabled} onCheckedChange={setIsEnabled} />
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete SSO provider ${deleteTarget?.name ?? ''}?`}
        description="Removes this OAuth/OIDC provider configuration. Users with passwords or other providers can still sign in."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) return;
          sudo.requireSudo(`delete SSO provider "${target.name}"`, () => {
            deleteProvider.mutate(target.id, {
              onSuccess: () => {
                toast.push('SSO Provider Removed', target.name);
              },
              onError: (err) => {
                toast.push(
                  'Unable to Delete Provider',
                  err instanceof Error ? err.message : 'Failed to remove SSO provider.',
                  'error',
                );
              },
            });
          });
        }}
      />
    </>
  );
}
