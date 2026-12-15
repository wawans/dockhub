import {
  useClusterDomains,
  useCreateClusterDomain,
  useDeleteClusterDomain,
  useTraefikConfig,
  useUpdateClusterDomain,
  useVerifyClusterDomain,
} from '@/api/queries';
import type { ClusterDomainItem, DnsProviderId } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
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
import { DNS_PROVIDER_PRESETS, formatDnsProviderLabel } from '@/features/ingress/traefikPresets';
import {
  Copy,
  Globe,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';

interface WildcardDomainsTabProps {
  onOpenTraefikConfig: () => void;
}

export function WildcardDomainsTab({ onOpenTraefikConfig }: WildcardDomainsTabProps) {
  const toast = useToast();
  const { requireSudo } = useSudoMode();
  const { data: clusterDomains = [] } = useClusterDomains();
  const { data: traefikConfig } = useTraefikConfig();

  const createDomain = useCreateClusterDomain();
  const updateDomain = useUpdateClusterDomain();
  const deleteDomain = useDeleteClusterDomain();
  const verifyDomain = useVerifyClusterDomain();

  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | DnsProviderId>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClusterDomainItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClusterDomainItem | null>(null);

  const [baseDomain, setBaseDomain] = useState('');
  const [isWildcard, setIsWildcard] = useState(true);
  const [dnsProvider, setDnsProvider] = useState<DnsProviderId>('cloudflare');
  const [zoneId, setZoneId] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clusterDomains.filter((d) => {
      if (providerFilter !== 'all' && d.dnsProvider !== providerFilter) return false;
      if (q) {
        const hay =
          `${d.baseDomain} ${d.zoneId} ${formatDnsProviderLabel(d.dnsProvider)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clusterDomains, searchQuery, providerFilter]);

  const openCreate = () => {
    setEditing(null);
    setBaseDomain('');
    setIsWildcard(true);
    setDnsProvider(traefikConfig?.dnsProviderPreset ?? 'cloudflare');
    setZoneId('');
    setIsDefault(clusterDomains.length === 0);
    setModalOpen(true);
  };

  const openEdit = (item: ClusterDomainItem) => {
    setEditing(item);
    setBaseDomain(item.baseDomain);
    setIsWildcard(item.isWildcard);
    setDnsProvider(item.dnsProvider);
    setZoneId(item.zoneId);
    setIsDefault(item.isDefault);
    setModalOpen(true);
  };

  const handleSave = () => {
    const clean = baseDomain.replace(/^\*\./, '').trim().toLowerCase();
    if (!clean) return;
    const payload = {
      baseDomain: clean,
      isWildcard,
      dnsProvider,
      zoneId,
      isDefault,
    };

    if (editing) {
      updateDomain.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: (updated) => {
            toast.push(
              'Cluster Domain Updated',
              `${updated.isWildcard ? `*.${updated.baseDomain}` : updated.baseDomain} saved.`,
            );
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createDomain.mutate(payload, {
      onSuccess: (created) => {
        toast.push(
          'Cluster Domain Added',
          `${created.isWildcard ? `*.${created.baseDomain}` : created.baseDomain} is ready for wildcard subdomains.`,
        );
        setModalOpen(false);
      },
    });
  };

  const copyCli = () => {
    void navigator.clipboard?.writeText('dockhub traefik restart');
    toast.push('CLI Command Copied', 'dockhub traefik restart');
  };

  const columns: ColumnDef<ClusterDomainItem>[] = [
    {
      key: 'domain',
      header: 'Cluster Domain',
      sortValue: (d) => d.baseDomain,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-medium text-brand">
              {d.isWildcard ? `*.${d.baseDomain}` : d.baseDomain}
            </span>
            {d.isDefault && (
              <Badge variant="default" className="text-[10px]">
                Default
              </Badge>
            )}
          </div>
          {d.zoneId && (
            <span className="font-mono text-[11px] text-muted-foreground">Zone: {d.zoneId}</span>
          )}
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'DNS Provider',
      sortValue: (d) => formatDnsProviderLabel(d.dnsProvider),
      cell: (d) => (
        <Badge variant="outline" className="text-[11px]">
          {formatDnsProviderLabel(d.dnsProvider)}
        </Badge>
      ),
    },
    {
      key: 'ssl',
      header: 'Wildcard SSL',
      sortValue: (d) => d.sslStatus,
      cell: (d) => (
        <StatusBadge
          status={d.sslStatus}
          label={d.sslStatus === 'ssl_active' ? `Valid until ${d.sslExpiresAt}` : d.sslExpiresAt}
        />
      ),
    },
    {
      key: 'verified',
      header: 'Last Checked',
      hideBelowXl: true,
      sortValue: (d) => d.lastVerifiedAt,
      cell: (d) => <span className="text-xs text-muted-foreground">{d.lastVerifiedAt}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              verifyDomain.mutate(d.id, {
                onSuccess: (res) => toast.push('DNS & SSL Checked', res.message),
              })
            }
          >
            <ShieldCheck data-icon="inline-start" className="size-3.5" />
            <span>Verify DNS</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEdit(d)}>
            <Pencil data-icon="inline-start" className="size-3.5" />
            <span>Edit</span>
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete cluster domain"
            aria-label="Delete cluster domain"
            onClick={() =>
              requireSudo(`Delete cluster domain ${d.baseDomain}`, () => setDeleteTarget(d))
            }
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasEnvCredentials = (traefikConfig?.envVars ?? []).some(
    (v) => v.isSecret && v.value.trim().length > 0,
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Terminal className="size-4 text-brand" />
            <span>Traefik DNS-01 Credentials &amp; Runtime Status</span>
          </CardTitle>
          <CardDescription>
            Wildcard SSL certificates are issued natively by Traefik using the DNS-01 provider and
            environment variables configured under Traefik Config.
          </CardDescription>
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                status={hasEnvCredentials ? 'verified' : 'pending'}
                label={
                  hasEnvCredentials
                    ? `${formatDnsProviderLabel(traefikConfig?.dnsProviderPreset ?? 'cloudflare')} Ready`
                    : 'Credentials Needed'
                }
              />
              {traefikConfig?.restartRequired && (
                <StatusBadge status="pending" label="Restart Required" />
              )}
            </div>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>ACME Email:</span>
              <Badge variant="secondary" className="font-mono text-[11px]">
                {traefikConfig?.acmeEmail || 'Not configured'}
              </Badge>
              <span>· Host CLI:</span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 font-mono text-[11px]"
                onClick={copyCli}
              >
                <span>dockhub traefik restart</span>
                <Copy data-icon="inline-end" className="size-3" />
              </Button>
            </div>
            <Button size="sm" variant="outline" onClick={onOpenTraefikConfig}>
              <Settings2 data-icon="inline-start" className="size-3.5" />
              <span>Configure DNS-01 &amp; Traefik Env</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <ResponsiveDataTable
        title="Wildcard Cluster Domains"
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>Add Wildcard Domain</span>
          </Button>
        }
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search base domain, provider, or zone ID..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Select
              value={providerFilter}
              onValueChange={(v) => setProviderFilter(v as 'all' | DnsProviderId)}
            >
              <SelectTrigger size="sm" className="w-full sm:w-[210px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All DNS Providers</SelectItem>
                  {DNS_PROVIDER_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        }
        rows={filtered}
        rowKey={(d) => d.id}
        columns={columns}
        defaultSort={{ key: 'domain', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Globe className="size-5" />}
            title="No wildcard cluster domains"
            description="Add a base domain (e.g. apps.company.com) to automatically generate wildcard subdomains for new applications."
            action={
              <Button size="sm" variant="default" onClick={openCreate}>
                <Plus data-icon="inline-start" />
                <span>Add Wildcard Domain</span>
              </Button>
            }
          />
        }
        renderMobileCard={(d) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium text-brand">
                {d.isWildcard ? `*.${d.baseDomain}` : d.baseDomain}
              </span>
              <StatusBadge status={d.sslStatus} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <Badge variant="outline" className="text-[10px]">
                {formatDnsProviderLabel(d.dnsProvider)}
              </Badge>
              {d.isDefault && (
                <Badge variant="default" className="text-[10px]">
                  Default
                </Badge>
              )}
              <span>Expires {d.sslExpiresAt}</span>
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEdit(d)}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() =>
                  requireSudo(`Delete cluster domain ${d.baseDomain}`, () => setDeleteTarget(d))
                }
              >
                Delete
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="md"
        title={
          editing ? `Edit Wildcard Domain — ${editing.baseDomain}` : 'Add Wildcard Cluster Domain'
        }
        description="Register a base domain for automatic app subdomains and wildcard SSL certificates."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" disabled={!baseDomain.trim()} onClick={handleSave}>
              {editing ? 'Save Changes' : 'Add Wildcard Domain'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="cdom-base">Base Domain</FieldLabel>
            <Input
              id="cdom-base"
              value={baseDomain}
              onChange={(e) => setBaseDomain(e.target.value)}
              placeholder="apps.example.com"
              className="font-mono"
            />
            <FieldDescription>
              Point a wildcard A record (*.{baseDomain.replace(/^\*\./, '').trim() || 'example.com'}
              ) to your Control Plane Public IP.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel>DNS-01 Provider</FieldLabel>
            <Select value={dnsProvider} onValueChange={(v) => setDnsProvider(v as DnsProviderId)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {DNS_PROVIDER_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              Provider API credentials are managed securely in Traefik Config → Environment
              Variables.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="cdom-zone">DNS Zone ID (Optional)</FieldLabel>
            <Input
              id="cdom-zone"
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              placeholder="Optional provider zone identifier"
              className="font-mono text-xs"
            />
          </Field>

          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-foreground">
                Enable Wildcard Certificate
              </span>
              <span className="text-[11px] text-muted-foreground">
                Issue a single *.domain certificate covering all app subdomains.
              </span>
            </div>
            <Switch checked={isWildcard} onCheckedChange={setIsWildcard} />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-foreground">
                Set as Default Cluster Domain
              </span>
              <span className="text-[11px] text-muted-foreground">
                Used automatically when generating default preview URLs for new apps.
              </span>
            </div>
            <Switch checked={isDefault} onCheckedChange={setIsDefault} />
          </div>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete cluster domain ${deleteTarget?.baseDomain ?? ''}?`}
        description="Existing application domains remain untouched, but new apps will no longer auto-assign subdomains under this base domain."
        confirmPhrase={deleteTarget?.baseDomain ?? ''}
        confirmLabel="Delete Cluster Domain"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteDomain.mutate(deleteTarget.id);
            toast.push('Cluster Domain Removed', deleteTarget.baseDomain);
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
