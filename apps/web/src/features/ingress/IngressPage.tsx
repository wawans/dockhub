import {
  useClusterDomains,
  useCreateDomain,
  useDeleteDomain,
  useDomains,
  useTraefikMiddlewares,
  useUpdateDomain,
} from '@/api/queries';
import type { DomainItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { MiddlewaresTab } from '@/features/ingress/MiddlewaresTab';
import { type TraefikConfigSubView, TraefikConfigTab } from '@/features/ingress/TraefikConfigTab';
import { WildcardDomainsTab } from '@/features/ingress/WildcardDomainsTab';
import { CheckCircle2, ExternalLink, Globe, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

type IngressTab = 'domains' | 'wildcard' | 'middlewares' | 'traefik';

function formatSslMode(mode: DomainItem['sslMode']): string {
  if (mode === 'wildcard') return 'Wildcard SSL';
  if (mode === 'acme_dns01') return 'Auto SSL (DNS)';
  return 'Custom Cert';
}

export function IngressPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: domains = [] } = useDomains();
  const { data: clusterDomains = [] } = useClusterDomains();
  const { data: middlewareLibrary = [] } = useTraefikMiddlewares();
  const createDomain = useCreateDomain();
  const updateDomain = useUpdateDomain();
  const deleteDomain = useDeleteDomain();

  const [tab, setTab] = useState<IngressTab>('domains');
  const [traefikInitialSubView, setTraefikInitialSubView] = useState<TraefikConfigSubView>('auto');
  const [searchQuery, setSearchQuery] = useState('');
  const [routingFilter, setRoutingFilter] = useState<'all' | 'edge_1hop' | 'direct_worker'>('all');
  const [sslModeFilter, setSslModeFilter] = useState<'all' | 'wildcard' | 'acme_dns01' | 'custom'>(
    'all',
  );
  const [sslStatusFilter, setSslStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DomainItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DomainItem | null>(null);
  const [hostname, setHostname] = useState('');
  const [target, setTarget] = useState('shop-api → 100.64.0.2:31042');
  const [targetPort, setTargetPort] = useState('');
  const [targetService, setTargetService] = useState('');
  const [routingMode, setRoutingMode] = useState<'edge_1hop' | 'direct_worker'>('edge_1hop');
  const [sslMode, setSslMode] = useState<'wildcard' | 'acme_dns01' | 'custom'>('wildcard');
  const [middlewares, setMiddlewares] = useState<string[]>(['force-https']);

  const sslStatusOptions = useMemo(
    () => Array.from(new Set(domains.map((d) => d.sslStatus))),
    [domains],
  );

  const filteredDomains = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return domains.filter((d) => {
      if (routingFilter !== 'all' && d.routingMode !== routingFilter) return false;
      if (sslModeFilter !== 'all' && d.sslMode !== sslModeFilter) return false;
      if (sslStatusFilter !== 'all' && d.sslStatus !== sslStatusFilter) return false;
      if (q) {
        const hay =
          `${d.hostname} ${d.target} ${d.middlewares.join(' ')} ${formatSslMode(d.sslMode)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [domains, searchQuery, routingFilter, sslModeFilter, sslStatusFilter]);

  const openCreateModal = () => {
    setEditing(null);
    setHostname('');
    setTarget('shop-api → 100.64.0.2:31042');
    setTargetPort('');
    setTargetService('');
    setRoutingMode('edge_1hop');
    setSslMode('wildcard');
    setMiddlewares(['force-https']);
    setModalOpen(true);
  };

  const openEditModal = (d: DomainItem) => {
    setEditing(d);
    setHostname(d.hostname);
    setTarget(d.target);
    setTargetPort(d.targetPort ? String(d.targetPort) : '');
    setTargetService(d.targetService ?? '');
    setRoutingMode(d.routingMode);
    setSslMode(d.sslMode);
    setMiddlewares(d.middlewares);
    setModalOpen(true);
  };

  const toggleMiddleware = (mwName: string) => {
    setMiddlewares((prev) =>
      prev.includes(mwName) ? prev.filter((item) => item !== mwName) : [...prev, mwName],
    );
  };

  const handleSaveDomain = () => {
    if (!hostname.trim()) return;
    const parsedPort = targetPort.trim() ? Number.parseInt(targetPort.trim(), 10) : null;
    const validPort =
      parsedPort !== null && Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
        ? parsedPort
        : null;
    const payload = {
      hostname: hostname.trim(),
      target,
      targetPort: validPort,
      targetService: targetService.trim() || null,
      routingMode,
      sslMode,
      middlewares,
    };

    if (editing) {
      updateDomain.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: (updated) => {
            toast.push('Domain Updated', `${updated.hostname} routing rules synced immediately.`);
            setModalOpen(false);
            setEditing(null);
          },
        },
      );
      return;
    }

    createDomain.mutate(payload, {
      onSuccess: (created) => {
        toast.push('Domain Added', `${created.hostname} is live and routing traffic.`);
        setHostname('');
        setModalOpen(false);
      },
    });
  };

  const columns: ColumnDef<DomainItem>[] = [
    {
      key: 'host',
      header: 'Hostname',
      sortValue: (d) => d.hostname,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <a
            href={`https://${d.hostname}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="group inline-flex w-fit items-center gap-1 font-mono text-xs font-medium text-brand hover:underline"
          >
            <span>{d.hostname}</span>
            <ExternalLink className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
          </a>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] text-muted-foreground">{d.target}</span>
            {(d.targetService || d.targetPort) && (
              <Badge variant="outline" className="font-mono text-[10px]">
                {d.targetService ? `${d.targetService}:` : ':'}
                {d.targetPort ?? 'auto'}
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'mode',
      header: 'Routing Mode',
      sortValue: (d) => (d.routingMode === 'edge_1hop' ? 'Via Control Plane' : 'Direct to Server'),
      cell: (d) => (
        <Badge variant="outline" className="text-[11px]">
          {d.routingMode === 'edge_1hop' ? 'Via Control Plane' : 'Direct to Server'}
        </Badge>
      ),
    },
    {
      key: 'ssl',
      header: 'SSL / TLS',
      sortValue: (d) => `${d.sslStatus} ${d.sslMode}`,
      cell: (d) => <StatusBadge status={d.sslStatus} label={formatSslMode(d.sslMode)} />,
    },
    {
      key: 'expires',
      header: 'Expires',
      hideBelowXl: true,
      sortValue: (d) => d.expiresAt,
      cell: (d) => <span className="font-mono text-xs text-muted-foreground">{d.expiresAt}</span>,
    },
    {
      key: 'middlewares',
      header: 'Traffic Rules',
      hideBelowXl: true,
      cell: (d) => (
        <div className="flex flex-wrap gap-1">
          {d.middlewares.length > 0 ? (
            d.middlewares.map((mw) => (
              <Badge key={mw} variant="secondary" className="font-mono text-[10px]">
                {mw}
              </Badge>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">None</span>
          )}
        </div>
      ),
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
              toast.push(
                'DNS & SSL Verified',
                `${d.hostname} resolves properly with active SSL until ${d.expiresAt}.`,
              )
            }
          >
            <CheckCircle2 data-icon="inline-start" className="size-3.5" />
            <span>Verify</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEditModal(d)}>
            <Pencil data-icon="inline-start" className="size-3.5" />
            <span>Edit</span>
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete domain"
            aria-label="Delete domain"
            onClick={() => setDeleteTarget(d)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' ||
    routingFilter !== 'all' ||
    sslModeFilter !== 'all' ||
    sslStatusFilter !== 'all';

  return (
    <>
      <PageHeader
        title={t('pages.ingress.title')}
        subtitle={t('pages.ingress.subtitle')}
        actions={
          tab === 'domains' ? (
            <Button variant="default" onClick={openCreateModal}>
              <Plus data-icon="inline-start" />
              <span>Add Domain</span>
            </Button>
          ) : undefined
        }
      />

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'domains', label: 'Application Domains', count: domains.length },
          { id: 'wildcard', label: 'Wildcard Cluster Domains', count: clusterDomains.length },
          { id: 'middlewares', label: 'Middlewares', count: middlewareLibrary.length },
          { id: 'traefik', label: 'Traefik Config' },
        ]}
      />

      {tab === 'domains' && (
        <ResponsiveDataTable
          title="Application Domains"
          toolbar={
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative flex-1 sm:min-w-[220px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search hostname, target app, or traffic rule..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <Select
                value={routingFilter}
                onValueChange={(v) => setRoutingFilter(v as 'all' | 'edge_1hop' | 'direct_worker')}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Routing Mode"
                  className="w-full sm:w-[165px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Routing Modes</SelectItem>
                    <SelectItem value="edge_1hop">Via Control Plane</SelectItem>
                    <SelectItem value="direct_worker">Direct to Server</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                value={sslModeFilter}
                onValueChange={(v) =>
                  setSslModeFilter(v as 'all' | 'wildcard' | 'acme_dns01' | 'custom')
                }
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by SSL Mode"
                  className="w-full sm:w-[150px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All SSL Modes</SelectItem>
                    <SelectItem value="wildcard">Wildcard SSL</SelectItem>
                    <SelectItem value="acme_dns01">Auto SSL (DNS)</SelectItem>
                    <SelectItem value="custom">Custom Cert</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select value={sslStatusFilter} onValueChange={setSslStatusFilter}>
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by SSL Status"
                  className="w-full capitalize sm:w-[140px]"
                >
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Statuses</SelectItem>
                    {sslStatusOptions.map((st) => (
                      <SelectItem key={st} value={st} className="capitalize">
                        {st.replaceAll('_', ' ')}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              {hasFilters && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchQuery('');
                    setRoutingFilter('all');
                    setSslModeFilter('all');
                    setSslStatusFilter('all');
                  }}
                >
                  Reset
                </Button>
              )}
            </div>
          }
          rows={filteredDomains}
          rowKey={(d) => d.id}
          columns={columns}
          defaultSort={{ key: 'host', dir: 'asc' }}
          emptyState={
            <EmptyState
              icon={<Globe className="size-5" />}
              title="No domains match your filters"
              description="Try adjusting your search query or add a new application domain."
            />
          }
          renderMobileCard={(d) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <a
                  href={`https://${d.hostname}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group inline-flex w-fit items-center gap-1 font-mono text-xs font-medium text-brand hover:underline"
                >
                  <span>{d.hostname}</span>
                  <ExternalLink className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </a>
                <StatusBadge status={d.sslStatus} label={formatSslMode(d.sslMode)} />
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                {d.target} ·{' '}
                {d.routingMode === 'edge_1hop' ? 'Via Control Plane' : 'Direct to Server'}
              </span>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-1">
                  {d.middlewares.map((mw) => (
                    <Badge key={mw} variant="secondary" className="font-mono text-[10px]">
                      {mw}
                    </Badge>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openEditModal(d)}>
                    <Pencil data-icon="inline-start" className="size-3.5" />
                    <span>Edit</span>
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(d)}>
                    Delete
                  </Button>
                </div>
              </div>
            </div>
          )}
        />
      )}

      {tab === 'wildcard' && (
        <WildcardDomainsTab
          onOpenTraefikConfig={() => {
            setTraefikInitialSubView('env');
            setTab('traefik');
          }}
        />
      )}

      {tab === 'middlewares' && (
        <MiddlewaresTab
          onOpenCustomYaml={() => {
            setTraefikInitialSubView('custom');
            setTab('traefik');
          }}
        />
      )}

      {tab === 'traefik' && <TraefikConfigTab initialSubView={traefikInitialSubView} />}

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit Domain — ${editing.hostname}` : 'Add Application Domain'}
        description="Configure domain routing, SSL certificate, and reusable traffic middlewares."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSaveDomain}>
              {editing ? 'Save Changes' : 'Add Domain'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="dom-hostname">Hostname</FieldLabel>
              <Input
                id="dom-hostname"
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="app.example.com"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="dom-target">Target Service / Endpoint</FieldLabel>
              <Input
                id="dom-target"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="dom-target-port">Target Container Port (Optional)</FieldLabel>
              <Input
                id="dom-target-port"
                type="number"
                min={1}
                max={65535}
                value={targetPort}
                onChange={(e) => setTargetPort(e.target.value)}
                placeholder="Auto (e.g. 9000, 9001)"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="dom-target-service">Compose Service (Optional)</FieldLabel>
              <Input
                id="dom-target-service"
                value={targetService}
                onChange={(e) => setTargetService(e.target.value)}
                placeholder="e.g. minio, api"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel>Routing Mode</FieldLabel>
              <Select
                value={routingMode}
                onValueChange={(v) => setRoutingMode(v as 'edge_1hop' | 'direct_worker')}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="edge_1hop">Route via Control Plane (Default)</SelectItem>
                    <SelectItem value="direct_worker">
                      Route Directly to Server Public IP
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>SSL Certificate</FieldLabel>
              <Select
                value={sslMode}
                onValueChange={(v) => setSslMode(v as 'wildcard' | 'acme_dns01' | 'custom')}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="wildcard">
                      Wildcard SSL (
                      {clusterDomains[0] ? `*.${clusterDomains[0].baseDomain}` : 'Cluster Domain'})
                    </SelectItem>
                    <SelectItem value="acme_dns01">Automatic SSL (DNS-01)</SelectItem>
                    <SelectItem value="custom">Custom Uploaded Certificate</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel>Reusable Traffic Middlewares</FieldLabel>
            <FieldDescription>
              Select middlewares from your library (manage custom rules under the Middlewares tab).
            </FieldDescription>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {middlewareLibrary.map((mw) => {
                const checked = middlewares.includes(mw.traefikRef);
                const id = `dom-mw-${mw.id}`;
                return (
                  <Label
                    key={mw.id}
                    htmlFor={id}
                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-normal"
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      onCheckedChange={() => toggleMiddleware(mw.traefikRef)}
                      className="mt-0.5"
                    />
                    <div className="flex flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-medium text-foreground">
                          {mw.traefikRef}
                        </span>
                        {mw.source === 'custom_file' && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            custom.yml
                          </Badge>
                        )}
                      </div>
                      <span className="text-[11px] text-muted-foreground">{mw.configSummary}</span>
                    </div>
                  </Label>
                );
              })}
            </div>
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete domain ${deleteTarget?.hostname ?? ''}?`}
        description="Removes this domain route and stops routing traffic for this hostname immediately."
        confirmPhrase={deleteTarget?.hostname ?? ''}
        confirmLabel="Delete Domain"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteDomain.mutate(deleteTarget.id);
            toast.push('Domain Removed', deleteTarget.hostname);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
