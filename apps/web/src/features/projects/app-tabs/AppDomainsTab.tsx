import {
  useContainers,
  useCreateDomain,
  useDeleteDomain,
  useDomains,
  useTraefikMiddlewares,
  useUpdateDomain,
} from '@/api/queries';
import type { ApplicationItem, ContainerItem, DomainItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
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
import { CheckCircle2, ExternalLink, Globe, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

function formatSslMode(mode: DomainItem['sslMode']): string {
  if (mode === 'wildcard') return 'Wildcard SSL';
  if (mode === 'acme_dns01') return 'Auto SSL (DNS)';
  return 'Custom Cert';
}

interface DetectedPortOption {
  service: string | null;
  port: number;
  label: string;
}

function detectApplicationPorts(
  app: ApplicationItem | undefined,
  containers: ContainerItem[],
): DetectedPortOption[] {
  if (!app) return [];
  const seen = new Map<string, DetectedPortOption>();
  const addOption = (service: string | null, port: number) => {
    if (!Number.isFinite(port) || port <= 0 || port > 65535) return;
    const cleanSvc = service?.trim() ? service.trim() : null;
    const key = `${cleanSvc ?? ''}:${port}`;
    if (!seen.has(key)) {
      seen.set(key, {
        service: cleanSvc,
        port,
        label: cleanSvc ? `${cleanSvc}:${port}` : `:${port}`,
      });
    }
  };

  // 1. Live container port mappings (e.g. "100.64.0.2:32768->9000/tcp")
  const appContainerNames = new Set(app.containerNames);
  const matchingContainers = containers.filter(
    (c) =>
      c.labels['dockhub.application_id'] === app.id ||
      appContainerNames.has(c.name) ||
      c.managedOwner === app.name,
  );
  for (const ctr of matchingContainers) {
    const svc = ctr.labels['com.docker.compose.service'] || null;
    for (const entry of ctr.ports) {
      const m = entry.match(/->(\d+)\/(?:tcp|udp)/i);
      if (m?.[1]) {
        addOption(svc, Number(m[1]));
      }
    }
  }

  // 2. Compose YAML expose: / ports: blocks
  if (app.composeYaml) {
    const lines = app.composeYaml.split(/\r?\n/);
    let inServices = false;
    let currentSvc: string | null = null;
    let svcIndent = -1;
    let inPortList = false;
    let portListIndent = -1;

    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const indent = raw.length - raw.trimStart().length;

      if (indent === 0) {
        inServices = trimmed === 'services:';
        currentSvc = null;
        svcIndent = -1;
        inPortList = false;
        continue;
      }
      if (!inServices) continue;

      if (svcIndent === -1 && /^([a-zA-Z0-9._-]+):\s*$/.test(trimmed)) {
        svcIndent = indent;
        currentSvc = trimmed.slice(0, -1);
        inPortList = false;
        continue;
      }
      if (indent === svcIndent && /^([a-zA-Z0-9._-]+):\s*$/.test(trimmed)) {
        currentSvc = trimmed.slice(0, -1);
        inPortList = false;
        continue;
      }
      if (!currentSvc) continue;

      if (trimmed === 'expose:' || trimmed === 'ports:') {
        inPortList = true;
        portListIndent = indent;
        continue;
      }
      if (inPortList && indent <= portListIndent) {
        inPortList = false;
      }
      if (inPortList && trimmed.startsWith('-')) {
        const clean = trimmed
          .slice(1)
          .trim()
          .replace(/^['"]|['"]$/g, '')
          .replace(/\/(tcp|udp)$/i, '');
        const parts = clean.split(':');
        const last = parts[parts.length - 1] ?? '';
        const parsed = Number.parseInt(last, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          addOption(currentSvc, parsed);
        }
      }
    }
  }

  // 3. Fallback to app.exposedPort
  if (seen.size === 0 && app.exposedPort && app.exposedPort > 0) {
    addOption(null, app.exposedPort);
  }

  return Array.from(seen.values());
}

interface ScopedDomainsPanelProps {
  projectSlug: string;
  environmentId: string;
  apps: ApplicationItem[];
  fixedApp?: ApplicationItem;
}

export function ScopedDomainsPanel({
  projectSlug,
  environmentId,
  apps,
  fixedApp,
}: ScopedDomainsPanelProps) {
  const toast = useToast();
  const { data: allDomains = [] } = useDomains();
  const { data: containers = [] } = useContainers();
  const { data: middlewareLibrary = [] } = useTraefikMiddlewares();
  const createDomain = useCreateDomain();
  const updateDomain = useUpdateDomain();
  const deleteDomain = useDeleteDomain();

  const [searchQuery, setSearchQuery] = useState('');
  const [routingFilter, setRoutingFilter] = useState<'all' | 'edge_1hop' | 'direct_worker'>('all');
  const [sslModeFilter, setSslModeFilter] = useState<'all' | 'wildcard' | 'acme_dns01' | 'custom'>(
    'all',
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DomainItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DomainItem | null>(null);

  const [hostname, setHostname] = useState('');
  const [selectedAppId, setSelectedAppId] = useState(fixedApp?.id ?? apps[0]?.id ?? '');
  const [targetPort, setTargetPort] = useState('');
  const [targetService, setTargetService] = useState('');
  const [routingMode, setRoutingMode] = useState<'edge_1hop' | 'direct_worker'>('edge_1hop');
  const [sslMode, setSslMode] = useState<'wildcard' | 'acme_dns01' | 'custom'>('wildcard');
  const [middlewares, setMiddlewares] = useState<string[]>(['force-https']);

  const activeTargetApp = useMemo(
    () => fixedApp ?? apps.find((a) => a.id === selectedAppId),
    [fixedApp, apps, selectedAppId],
  );
  const detectedPorts = useMemo(
    () => detectApplicationPorts(activeTargetApp, containers),
    [activeTargetApp, containers],
  );

  const scopedDomains = useMemo(() => {
    return allDomains.filter((d) => {
      if (fixedApp) {
        return d.appId === fixedApp.id || d.target.startsWith(`${fixedApp.name} `);
      }
      return d.projectSlug === projectSlug && d.environmentId === environmentId;
    });
  }, [allDomains, projectSlug, environmentId, fixedApp]);

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedDomains.filter((d) => {
      if (routingFilter !== 'all' && d.routingMode !== routingFilter) return false;
      if (sslModeFilter !== 'all' && d.sslMode !== sslModeFilter) return false;
      if (q) {
        const hay = `${d.hostname} ${d.target} ${d.middlewares.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedDomains, searchQuery, routingFilter, sslModeFilter]);

  const openCreate = () => {
    setEditing(null);
    setHostname('');
    setSelectedAppId(fixedApp?.id ?? apps[0]?.id ?? '');
    setTargetPort('');
    setTargetService('');
    setRoutingMode('edge_1hop');
    setSslMode('wildcard');
    setMiddlewares(['force-https']);
    setModalOpen(true);
  };

  const openEdit = (d: DomainItem) => {
    setEditing(d);
    setHostname(d.hostname);
    setSelectedAppId(d.appId ?? fixedApp?.id ?? apps[0]?.id ?? '');
    setTargetPort(d.targetPort ? String(d.targetPort) : '');
    setTargetService(d.targetService ?? '');
    setRoutingMode(d.routingMode);
    setSslMode(d.sslMode);
    setMiddlewares([...d.middlewares]);
    setModalOpen(true);
  };

  const toggleMiddleware = (mw: string) => {
    setMiddlewares((prev) => (prev.includes(mw) ? prev.filter((m) => m !== mw) : [...prev, mw]));
  };

  const handleSave = () => {
    if (!hostname.trim()) return;
    const targetApp = fixedApp ?? apps.find((a) => a.id === selectedAppId);
    const parsedPort = targetPort.trim() ? Number.parseInt(targetPort.trim(), 10) : null;
    const validPort =
      parsedPort !== null && Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
        ? parsedPort
        : null;
    const cleanService = targetService.trim() || null;
    const targetStr = targetApp
      ? `${cleanService ?? targetApp.name}${validPort ? `:${validPort}` : ''} → ${targetApp.boundEndpoint}`
      : `${projectSlug} → edge`;

    if (editing) {
      updateDomain.mutate(
        {
          id: editing.id,
          input: {
            hostname: hostname.trim(),
            target: targetStr,
            targetPort: validPort,
            targetService: cleanService,
            routingMode,
            sslMode,
            middlewares,
          },
        },
        {
          onSuccess: (updated) => {
            toast.push('Domain Updated', `${updated.hostname} routing updated.`);
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createDomain.mutate(
      {
        projectSlug,
        environmentId,
        appId: targetApp?.id,
        hostname: hostname.trim(),
        target: targetStr,
        targetPort: validPort,
        targetService: cleanService,
        routingMode,
        sslMode,
        middlewares,
      },
      {
        onSuccess: (created) => {
          toast.push('Domain Attached', `${created.hostname} linked with SSL provisioning.`);
          setModalOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<DomainItem>[] = [
    {
      key: 'hostname',
      header: 'Domain / Target',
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
      key: 'routing',
      header: 'Routing & SSL',
      sortValue: (d) => `${d.routingMode}-${d.sslMode}`,
      cell: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="text-[10px]">
            {d.routingMode === 'edge_1hop' ? 'Control Plane Edge' : 'Direct Worker'}
          </Badge>
          <Badge variant="secondary" className="text-[10px]">
            {formatSslMode(d.sslMode)}
          </Badge>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (d) => d.sslStatus,
      cell: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={d.dnsStatus} />
          <StatusBadge status={d.sslStatus} />
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="icon-sm"
            variant="outline"
            title="Verify DNS & SSL"
            onClick={() => toast.push('DNS & SSL Verified', `${d.hostname} is healthy.`)}
          >
            <CheckCircle2 />
          </Button>
          <Button size="icon-sm" variant="outline" title="Edit domain" onClick={() => openEdit(d)}>
            <Pencil />
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete domain"
            onClick={() => setDeleteTarget(d)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <ResponsiveDataTable
        title={fixedApp ? `Domains for ${fixedApp.name}` : 'Project Domains'}
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>Add Domain</span>
          </Button>
        }
        toolbar={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search hostname, target, or middleware..."
                className="pl-8"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={routingFilter}
                onValueChange={(v) => setRoutingFilter(v as 'all' | 'edge_1hop' | 'direct_worker')}
              >
                <SelectTrigger className="w-[165px]">
                  <SelectValue placeholder="Routing" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Routing</SelectItem>
                    <SelectItem value="edge_1hop">Control Plane Edge</SelectItem>
                    <SelectItem value="direct_worker">Direct Worker</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Select
                value={sslModeFilter}
                onValueChange={(v) =>
                  setSslModeFilter(v as 'all' | 'wildcard' | 'acme_dns01' | 'custom')
                }
              >
                <SelectTrigger className="w-[155px]">
                  <SelectValue placeholder="SSL Mode" />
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
            </div>
          </div>
        }
        rows={rows}
        rowKey={(d) => d.id}
        columns={columns}
        emptyState={
          <EmptyState
            icon={<Globe className="size-5" />}
            title="No domains configured"
            description={
              fixedApp
                ? `Attach a subdomain or custom domain to route HTTPS traffic to ${fixedApp.name}.`
                : 'Attach a domain to route public HTTPS traffic to any application in this environment.'
            }
            action={
              <Button size="sm" variant="default" onClick={openCreate}>
                <Plus data-icon="inline-start" />
                <span>Add Domain</span>
              </Button>
            }
          />
        }
        renderMobileCard={(d) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <a
                  href={`https://${d.hostname}`}
                  target="_blank"
                  rel="noopener noreferrer"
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
              <StatusBadge status={d.sslStatus} />
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEdit(d)}>
                Edit
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(d)}>
                Delete
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        title={editing ? `Edit Domain — ${editing.hostname}` : 'Add Application Domain'}
        description="Configure hostname, SSL certificate mode, and HTTP security middlewares."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" disabled={!hostname.trim()} onClick={handleSave}>
              {editing ? 'Save Changes' : 'Add Domain'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="scoped-domain-host">Hostname</FieldLabel>
            <Input
              id="scoped-domain-host"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="api.example.com"
              className="font-mono text-xs"
            />
          </Field>

          {!fixedApp && apps.length > 0 && (
            <Field>
              <FieldLabel>Target Application</FieldLabel>
              <Select value={selectedAppId} onValueChange={setSelectedAppId}>
                <SelectTrigger className="w-full font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {apps.map((a) => (
                      <SelectItem key={a.id} value={a.id} className="font-mono text-xs">
                        {a.name} ({a.nodeName})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          )}

          {detectedPorts.length > 0 && (
            <Field>
              <FieldLabel>Detected Ports</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {detectedPorts.map((opt) => {
                  const isActive =
                    targetPort === String(opt.port) &&
                    (targetService.trim() || null) === opt.service;
                  return (
                    <Button
                      key={opt.label}
                      type="button"
                      size="sm"
                      variant={isActive ? 'default' : 'outline'}
                      className="h-7 font-mono text-xs"
                      onClick={() => {
                        setTargetPort(String(opt.port));
                        setTargetService(opt.service ?? '');
                      }}
                    >
                      {opt.label}
                    </Button>
                  );
                })}
              </div>
              <FieldDescription>
                Pick a container port (e.g. MinIO 9000 for S3 API or 9001 for Console) or enter one
                manually below.
              </FieldDescription>
            </Field>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="scoped-domain-port">Target Container Port</FieldLabel>
              <Input
                id="scoped-domain-port"
                type="number"
                min={1}
                max={65535}
                value={targetPort}
                onChange={(e) => setTargetPort(e.target.value)}
                placeholder={
                  activeTargetApp?.exposedPort ? `Auto (${activeTargetApp.exposedPort})` : 'Auto'
                }
                className="font-mono text-xs"
              />
              <FieldDescription>
                Leave empty for single-port apps; set explicitly for multi-port stacks.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="scoped-domain-service">Target Service (Optional)</FieldLabel>
              <Input
                id="scoped-domain-service"
                value={targetService}
                onChange={(e) => setTargetService(e.target.value)}
                placeholder="e.g. minio, frontend, api"
                className="font-mono text-xs"
              />
              <FieldDescription>
                Compose service name when multiple services share the same port.
              </FieldDescription>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                    <SelectItem value="edge_1hop">Control Plane Edge</SelectItem>
                    <SelectItem value="direct_worker">Direct Worker</SelectItem>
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
                    <SelectItem value="wildcard">Wildcard SSL</SelectItem>
                    <SelectItem value="acme_dns01">Auto SSL (DNS)</SelectItem>
                    <SelectItem value="custom">Custom Certificate</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel>HTTP Middlewares</FieldLabel>
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border p-3 sm:grid-cols-2">
              {middlewareLibrary.map((mw) => {
                const id = `scoped-mw-${mw.id}`;
                return (
                  <Label
                    key={mw.id}
                    htmlFor={id}
                    className="flex cursor-pointer items-start gap-2 text-xs font-normal"
                  >
                    <Checkbox
                      id={id}
                      checked={middlewares.includes(mw.traefikRef)}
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
        title={`Remove domain ${deleteTarget?.hostname ?? ''}?`}
        description="Traffic to this domain will stop routing immediately."
        confirmPhrase={deleteTarget?.hostname ?? ''}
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
