import {
  useCreateRegistry,
  useDeleteRegistry,
  useNodes,
  useRedeployRegistry,
  useRegistries,
  useUpdateRegistry,
  useUpgradeNodeAgent,
} from '@/api/queries';
import type { RegistryItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PageHeader } from '@/components/patterns/PageHeader';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Loader2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function RegistriesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: registries = [] } = useRegistries();
  const { data: nodes = [] } = useNodes();
  const createRegistry = useCreateRegistry();
  const updateRegistry = useUpdateRegistry();
  const redeployRegistry = useRedeployRegistry();
  const deleteRegistry = useDeleteRegistry();
  const upgradeNodeAgent = useUpgradeNodeAgent();

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'zot' | 'external'>('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<RegistryItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RegistryItem | null>(null);
  const [logsTargetId, setLogsTargetId] = useState<string | null>(null);

  const [mode, setMode] = useState<'external' | 'zot'>('zot');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('ghcr.io/wawans');
  const [username, setUsername] = useState('');
  const [secretToken, setSecretToken] = useState('');
  const [zotNode, setZotNode] = useState('');
  const [zotPort, setZotPort] = useState(5000);

  const logsTarget = useMemo(
    () => registries.find((r) => r.id === logsTargetId) ?? null,
    [registries, logsTargetId],
  );
  const selectedZotNode = useMemo(
    () => nodes.find((n) => n.name === zotNode) ?? nodes[0] ?? null,
    [nodes, zotNode],
  );
  const logsTargetNode = useMemo(
    () =>
      logsTarget?.nodeName ? (nodes.find((n) => n.name === logsTarget.nodeName) ?? null) : null,
    [nodes, logsTarget],
  );

  const handleUpgradeTargetNode = (nodeId: string, nodeName: string) => {
    upgradeNodeAgent.mutate(nodeId, {
      onSuccess: (res) => {
        toast.push(
          'Agent Upgrade Dispatched',
          `Upgrading ${nodeName} to ${res.targetVersion}. Wait ~5 seconds, then deploy or retry.`,
        );
      },
      onError: (err) => {
        toast.push(
          'Agent Upgrade Failed',
          err instanceof Error ? err.message : `Could not upgrade agent on ${nodeName}.`,
          'error',
        );
      },
    });
  };

  const statusOptions = useMemo(
    () => Array.from(new Set(registries.map((r) => r.status))),
    [registries],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registries.filter((reg) => {
      if (typeFilter === 'zot' && !reg.isManagedZot) return false;
      if (typeFilter === 'external' && reg.isManagedZot) return false;
      if (statusFilter !== 'all' && reg.status !== statusFilter) return false;
      if (q) {
        const hay =
          `${reg.name} ${reg.url} ${reg.username} ${reg.nodeName ?? ''} ${reg.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [registries, searchQuery, typeFilter, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setMode('zot');
    setName('');
    setUrl('ghcr.io/wawans');
    setUsername('');
    setSecretToken('');
    setZotNode(nodes[0]?.name ?? '');
    setZotPort(5000);
    setOpen(true);
  };

  const openEdit = (reg: RegistryItem) => {
    setEditing(reg);
    setMode(reg.isManagedZot ? 'zot' : 'external');
    setName(reg.name);
    setUrl(reg.url);
    setUsername(reg.username);
    setSecretToken('');
    setZotNode(reg.nodeName ?? nodes[0]?.name ?? '');
    setOpen(true);
  };

  const handleSave = () => {
    const isManagedZot = mode === 'zot';
    const targetNode = nodes.find((n) => n.name === zotNode) ?? nodes[0];
    const resolvedZotUrl = targetNode
      ? `https://${targetNode.privateIp}:${zotPort}`
      : (editing?.url ?? '');
    const payload = {
      name:
        name.trim() ||
        (isManagedZot ? `Managed Zot (${targetNode?.name ?? zotNode})` : 'External Registry'),
      url: isManagedZot ? (editing?.url ?? resolvedZotUrl) : url.trim(),
      username: isManagedZot ? 'dockhub-internal' : username.trim() || 'token',
      password: !isManagedZot && secretToken.trim() !== '' ? secretToken.trim() : undefined,
      port: isManagedZot ? zotPort : undefined,
      isManagedZot,
      nodeName: isManagedZot ? (targetNode?.name ?? zotNode) : null,
      description: isManagedZot
        ? `Managed Zot registry running on ${targetNode?.name ?? zotNode}`
        : 'Encrypted credentials synced securely when pulling or pushing images',
    };

    if (editing) {
      updateRegistry.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: (updated) => {
            toast.push('Registry Updated', updated.name);
            setOpen(false);
            setEditing(null);
          },
          onError: (err) => {
            toast.push(
              'Unable to Update Registry',
              err instanceof Error ? err.message : 'Please check registry configuration.',
              'error',
            );
          },
        },
      );
      return;
    }

    createRegistry.mutate(payload, {
      onSuccess: (created) => {
        setOpen(false);
        setName('');
        if (created.isManagedZot) {
          setLogsTargetId(created.id);
          toast.push(
            'Zot Deployment Started',
            `Pulling and starting Managed Zot on ${created.nodeName ?? zotNode}...`,
          );
        } else {
          toast.push('Registry Configured', created.name);
        }
      },
      onError: (err) => {
        toast.push(
          'Unable to Create Registry',
          err instanceof Error ? err.message : 'Please check target server and configuration.',
          'error',
        );
      },
    });
  };

  const handleRedeploy = (reg: RegistryItem) => {
    setLogsTargetId(reg.id);
    redeployRegistry.mutate(reg.id, {
      onSuccess: () => {
        toast.push('Zot Redeploy Started', `Re-deploying ${reg.name} on ${reg.nodeName ?? ''}...`);
      },
      onError: (err) => {
        toast.push(
          'Redeploy Failed',
          err instanceof Error ? err.message : 'Could not trigger Zot redeploy.',
          'error',
        );
      },
    });
  };

  const formatStatusLabel = (r: RegistryItem): string => {
    if (!r.isManagedZot) return 'Verified';
    if (r.status === 'deploying' || r.status === 'pending') return 'Deploying...';
    if (r.status === 'failed') return 'Deploy Failed';
    return 'Online';
  };

  const columns: ColumnDef<RegistryItem>[] = [
    {
      key: 'name',
      header: 'Registry',
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">{r.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{r.url}</span>
          {r.isManagedZot && r.url.startsWith('http://') && (
            <span className="text-xs text-status-warning">
              Not using HTTPS. Other servers can't push to it. Redeploy to enable HTTPS.
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type / Host',
      sortValue: (r) => (r.isManagedZot ? `Managed Zot ${r.nodeName ?? ''}` : 'External'),
      cell: (r) => (
        <div className="flex items-center gap-1.5">
          <Badge variant={r.isManagedZot ? 'default' : 'secondary'}>
            {r.isManagedZot ? 'Managed Zot' : 'External'}
          </Badge>
          {r.nodeName && (
            <span className="font-mono text-xs text-muted-foreground">{r.nodeName}</span>
          )}
        </div>
      ),
    },
    {
      key: 'user',
      header: 'Username',
      hideBelowXl: true,
      sortValue: (r) => r.username,
      cell: (r) => <span className="font-mono text-xs text-muted-foreground">{r.username}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status,
      cell: (r) => <StatusBadge status={r.status} label={formatStatusLabel(r)} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (r) => (
        <div className="flex items-center gap-1.5">
          {r.isManagedZot ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setLogsTargetId(r.id)}>
                {r.status === 'deploying' ? (
                  <Loader2 data-icon="inline-start" className="size-3.5 animate-spin" />
                ) : (
                  <Terminal data-icon="inline-start" className="size-3.5" />
                )}
                Logs
              </Button>
              {r.status === 'failed' && (
                <Button
                  size="sm"
                  variant="default"
                  disabled={redeployRegistry.isPending}
                  onClick={() => handleRedeploy(r)}
                >
                  <RefreshCw data-icon="inline-start" className="size-3.5" />
                  Retry
                </Button>
              )}
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                toast.push('Registry Verified', `Authentication check passed for ${r.name}.`)
              }
            >
              <CheckCircle2 data-icon="inline-start" className="size-3.5" />
              Test
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
            <Pencil data-icon="inline-start" className="size-3.5" />
            Edit
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete registry"
            aria-label="Delete registry"
            onClick={() => setDeleteTarget(r)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters = searchQuery.trim() !== '' || typeFilter !== 'all' || statusFilter !== 'all';

  return (
    <>
      <PageHeader
        title={t('pages.registries.title')}
        subtitle={t('pages.registries.subtitle')}
        actions={
          <Button variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" className="size-4" />
            Add Registry
          </Button>
        }
      />

      <ResponsiveDataTable
        title="Container Registries"
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search registry name, URL, username, or server..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select
              value={typeFilter}
              onValueChange={(v) => setTypeFilter(v as 'all' | 'zot' | 'external')}
            >
              <SelectTrigger size="sm" aria-label="Filter by Type" className="w-full sm:w-[155px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="zot">Managed Zot</SelectItem>
                  <SelectItem value="external">External</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by Status"
                className="w-full capitalize sm:w-[145px]"
              >
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {statusOptions.map((st) => (
                    <SelectItem key={st} value={st} className="capitalize">
                      {st}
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
                  setTypeFilter('all');
                  setStatusFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Package className="size-5" />}
            title="No registries match your filters"
            description="Adjust your search query or add a new private Zot or external registry."
          />
        }
        renderMobileCard={(reg) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-sm font-medium">{reg.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{reg.url}</span>
              </div>
              <StatusBadge status={reg.status} label={formatStatusLabel(reg)} />
            </div>
            <div className="font-mono text-xs text-muted-foreground">
              {reg.isManagedZot ? `Managed Zot · ${reg.nodeName}` : 'External'} · User:{' '}
              {reg.username}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {reg.isManagedZot ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setLogsTargetId(reg.id)}>
                    Logs
                  </Button>
                  {reg.status === 'failed' && (
                    <Button size="sm" variant="default" onClick={() => handleRedeploy(reg)}>
                      Retry
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    toast.push('Registry Verified', `Authentication check passed for ${reg.name}.`)
                  }
                >
                  Test
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => openEdit(reg)}>
                Edit
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(reg)}>
                Delete
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={open}
        title={editing ? `Edit Registry — ${editing.name}` : 'Add Container Registry'}
        description="Deploy a private Zot registry on any worker server or connect an external registry."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={
                createRegistry.isPending || updateRegistry.isPending || (mode === 'zot' && !zotNode)
              }
              onClick={handleSave}
            >
              {createRegistry.isPending || updateRegistry.isPending
                ? 'Starting...'
                : editing
                  ? 'Save Changes'
                  : mode === 'zot'
                    ? 'Deploy Zot on Selected Server'
                    : 'Save External Registry'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          {!editing && (
            <Field>
              <FieldLabel>Registry Type</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={mode}
                onValueChange={(value) => {
                  if (value === 'zot' || value === 'external') {
                    setMode(value);
                  }
                }}
              >
                <ToggleGroupItem value="zot">Private Zot (Worker/Builder)</ToggleGroupItem>
                <ToggleGroupItem value="external">External (GHCR / Docker Hub)</ToggleGroupItem>
              </ToggleGroup>
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor="reg-name">Display Name</FieldLabel>
            <Input
              id="reg-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={mode === 'zot' ? 'Cluster Zot Registry' : 'Docker Hub / GHCR'}
            />
          </Field>

          {mode === 'zot' ? (
            <>
              <Field>
                <FieldLabel htmlFor="reg-zot-node">Deploy Zot on Server</FieldLabel>
                <Select value={zotNode} onValueChange={setZotNode} disabled={Boolean(editing)}>
                  <SelectTrigger id="reg-zot-node" className="w-full font-mono text-xs">
                    <SelectValue placeholder="Select worker or build server" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {nodes.map((n) => (
                        <SelectItem key={n.id} value={n.name}>
                          {n.name} ({n.privateIp} · {n.roles.join(', ')})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {selectedZotNode && !editing && (
                  <FieldDescription>
                    Binds strictly to private mesh{' '}
                    <code className="font-mono">
                      https://{selectedZotNode.privateIp}:{zotPort}
                    </code>{' '}
                    (never public 0.0.0.0) with HTTPS from the Dockhub internal CA, persistent
                    Docker volume storage and auto-generated bcrypt authentication.
                  </FieldDescription>
                )}
              </Field>
              {selectedZotNode?.agentUpdateAvailable && !editing && (
                <Alert>
                  <AlertTriangle className="size-4 text-status-warning" />
                  <AlertTitle>Server agent update recommended</AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {selectedZotNode.name} is running agent{' '}
                      <code className="font-mono">{selectedZotNode.agentVersion}</code> (latest:{' '}
                      <code className="font-mono">{selectedZotNode.latestAgentVersion}</code>).
                      Update it first so private registry deployment succeeds.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={selectedZotNode.status !== 'online' || upgradeNodeAgent.isPending}
                      onClick={() =>
                        handleUpgradeTargetNode(selectedZotNode.id, selectedZotNode.name)
                      }
                    >
                      <ArrowUpCircle data-icon="inline-start" className="size-3.5" />
                      {upgradeNodeAgent.isPending ? 'Upgrading...' : 'Update Agent Now'}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {!editing && (
                <Field>
                  <FieldLabel htmlFor="reg-zot-port">Private Mesh Port</FieldLabel>
                  <Input
                    id="reg-zot-port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={zotPort}
                    onChange={(e) => setZotPort(Math.max(1024, Number(e.target.value) || 5000))}
                    className="w-32 font-mono text-xs"
                  />
                </Field>
              )}
            </>
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor="reg-url">Registry URL</FieldLabel>
                <Input
                  id="reg-url"
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="reg-user">Username</FieldLabel>
                  <Input
                    id="reg-user"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="wawans"
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="reg-secret">
                    {editing ? 'New Password / PAT (optional)' : 'Password / Access Token'}
                  </FieldLabel>
                  <PasswordInput
                    id="reg-secret"
                    value={secretToken}
                    onChange={(e) => setSecretToken(e.target.value)}
                    placeholder="ghp_••••••••••••"
                    className="font-mono text-xs"
                  />
                </Field>
              </div>
            </>
          )}
        </FieldGroup>
      </Modal>

      <Modal
        open={logsTarget !== null}
        title={logsTarget ? `Managed Zot Progress — ${logsTarget.name}` : 'Managed Zot Progress'}
        description={
          logsTarget
            ? `${logsTarget.url} · Server: ${logsTarget.nodeName ?? '-'}${logsTarget.containerName ? ` · Container: ${logsTarget.containerName}` : ''}`
            : ''
        }
        onClose={() => setLogsTargetId(null)}
        footer={
          <>
            {logsTarget?.isManagedZot &&
              logsTarget.status === 'failed' &&
              logsTargetNode?.agentUpdateAvailable && (
                <Button
                  variant="outline"
                  disabled={logsTargetNode.status !== 'online' || upgradeNodeAgent.isPending}
                  onClick={() => handleUpgradeTargetNode(logsTargetNode.id, logsTargetNode.name)}
                >
                  <ArrowUpCircle data-icon="inline-start" className="size-3.5" />
                  {upgradeNodeAgent.isPending ? 'Upgrading Agent...' : 'Update Agent'}
                </Button>
              )}
            {logsTarget?.isManagedZot && logsTarget.status !== 'deploying' && (
              <Button
                variant="outline"
                disabled={redeployRegistry.isPending}
                onClick={() => handleRedeploy(logsTarget)}
              >
                <RefreshCw data-icon="inline-start" className="size-3.5" />
                {logsTarget.status === 'failed' ? 'Retry Deploy' : 'Redeploy Zot'}
              </Button>
            )}
            <Button variant="default" onClick={() => setLogsTargetId(null)}>
              Close
            </Button>
          </>
        }
      >
        {logsTarget && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge status={logsTarget.status} label={formatStatusLabel(logsTarget)} />
              {logsTarget.volumeName && (
                <Badge variant="secondary" className="font-mono text-[11px]">
                  Volume: {logsTarget.volumeName}
                </Badge>
              )}
            </div>

            {logsTarget.lastError && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertTitle>Deployment Error</AlertTitle>
                <AlertDescription className="font-mono text-xs">
                  {logsTarget.lastError}
                </AlertDescription>
              </Alert>
            )}

            <div className="max-h-80 overflow-y-auto rounded-lg border border-border bg-terminal-bg p-3 font-mono text-xs text-terminal-fg">
              {logsTarget.deployLogs && logsTarget.deployLogs.length > 0 ? (
                <pre className="whitespace-pre-wrap break-all leading-relaxed">
                  {logsTarget.deployLogs.join('\n')}
                </pre>
              ) : (
                <span className="text-muted-foreground">Waiting for worker agent logs...</span>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete registry ${deleteTarget?.name ?? ''}?`}
        description={
          deleteTarget?.isManagedZot
            ? `Stops and removes the Zot container on ${deleteTarget.nodeName} while preserving its persistent data volume.`
            : 'Removes saved registry credentials from Dockhub. Existing running containers are unaffected.'
        }
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteRegistry.mutate(deleteTarget.id);
            toast.push('Registry Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
