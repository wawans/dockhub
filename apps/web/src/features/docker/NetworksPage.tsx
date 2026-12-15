import {
  useAttachNetworkContainer,
  useContainers,
  useCreateNetwork,
  useDeleteNetwork,
  useDetachNetworkContainer,
  useNetworks,
  useNodes,
} from '@/api/queries';
import type { NetworkItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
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
import { Link2, Network, Plus, Search, Trash2, Unlink } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function NetworksPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: networks = [] } = useNetworks();
  const { data: nodes = [] } = useNodes();
  const { data: containers = [] } = useContainers();
  const createNetwork = useCreateNetwork();
  const deleteNetwork = useDeleteNetwork();
  const attachContainer = useAttachNetworkContainer();
  const detachContainer = useDetachNetworkContainer();

  const [searchQuery, setSearchQuery] = useState('');
  const [nodeFilter, setNodeFilter] = useState('all');
  const [driverFilter, setDriverFilter] = useState<'all' | 'bridge' | 'macvlan' | 'overlay'>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'managed' | 'custom' | 'unused'>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [netName, setNetName] = useState('');
  const [netNode, setNetNode] = useState('');
  const [netDriver, setNetDriver] = useState<'bridge' | 'macvlan' | 'overlay'>('bridge');
  const [netSubnet, setNetSubnet] = useState('172.30.0.0/16');
  const [netInternal, setNetInternal] = useState(false);

  const [manageNetId, setManageNetId] = useState<string | null>(null);
  const [attachCandidate, setAttachCandidate] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<NetworkItem | null>(null);

  const manageNet = networks.find((n) => n.id === manageNetId) ?? null;

  const nodeOptions = useMemo(
    () => Array.from(new Set(networks.map((n) => n.nodeName))),
    [networks],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return networks.filter((n) => {
      if (nodeFilter !== 'all' && n.nodeName !== nodeFilter) return false;
      if (driverFilter !== 'all' && n.driver !== driverFilter) return false;
      if (scopeFilter === 'managed' && !n.managed) return false;
      if (scopeFilter === 'custom' && n.managed) return false;
      if (scopeFilter === 'unused' && n.inUse) return false;
      if (q) {
        const hay =
          `${n.name} ${n.nodeName} ${n.subnet} ${n.driver} ${n.attachedContainers.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [networks, searchQuery, nodeFilter, driverFilter, scopeFilter]);

  const availableToAttach = manageNet
    ? containers
        .filter(
          (c) =>
            c.nodeName === manageNet.nodeName && !manageNet.attachedContainers.includes(c.name),
        )
        .map((c) => c.name)
    : [];

  const handleCreateNetwork = () => {
    if (!netName.trim()) return;
    createNetwork.mutate(
      {
        name: netName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '_'),
        nodeName: netNode || nodes[0]?.name || '',
        driver: netDriver,
        subnet: netSubnet.trim() || '172.30.0.0/16',
        internalOnly: netInternal,
      },
      {
        onSuccess: (created) => {
          toast.push(
            'Network Created',
            `${created.name} (${created.subnet}) on ${created.nodeName}.`,
          );
          setNetName('');
          setCreateOpen(false);
        },
      },
    );
  };

  const handleAttach = () => {
    const targetName = attachCandidate || availableToAttach[0];
    if (!manageNet || !targetName) return;
    attachContainer.mutate(
      { networkId: manageNet.id, containerName: targetName },
      {
        onSuccess: () => {
          toast.push('Container Attached', `${targetName} connected to ${manageNet.name}.`);
          setAttachCandidate('');
        },
      },
    );
  };

  const columns: ColumnDef<NetworkItem>[] = [
    {
      key: 'name',
      header: 'Network',
      sortValue: (n) => n.name,
      cell: (n) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">{n.name}</div>
          <div className="text-[11px] text-muted-foreground">
            {n.internalOnly ? 'Internal only' : 'Bridge egress'}
            {n.managed ? ' · Dockhub managed' : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'node',
      header: 'Node',
      sortValue: (n) => n.nodeName,
      cell: (n) => <span className="font-mono text-xs">{n.nodeName}</span>,
    },
    {
      key: 'subnet',
      header: 'Subnet / Driver',
      sortValue: (n) => `${n.driver} ${n.subnet}`,
      cell: (n) => (
        <span className="font-mono text-xs">
          {n.subnet} ({n.driver})
        </span>
      ),
    },
    {
      key: 'containers',
      header: 'Attached Containers',
      sortValue: (n) => n.attachedContainers.length,
      cell: (n) =>
        n.attachedContainers.length > 0 ? (
          <Badge variant="secondary" className="font-mono tabular-nums">
            {n.attachedContainers.length}{' '}
            {n.attachedContainers.length === 1 ? 'container' : 'containers'}
          </Badge>
        ) : (
          <StatusBadge status="unused" label="Unused" />
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (n) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setManageNetId(n.id);
              setAttachCandidate('');
            }}
          >
            <Link2 data-icon="inline-start" className="size-3.5" />
            Containers
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={n.inUse || n.managed}
            title={
              n.managed
                ? 'Managed project network cannot be deleted directly'
                : n.inUse
                  ? 'Detach all containers before deleting'
                  : 'Delete network'
            }
            aria-label="Delete network"
            onClick={() => setDeleteTarget(n)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' ||
    nodeFilter !== 'all' ||
    driverFilter !== 'all' ||
    scopeFilter !== 'all';

  return (
    <>
      <PageHeader
        title={t('pages.networks.title')}
        subtitle={t('pages.networks.subtitle')}
        actions={
          <Button
            variant="default"
            onClick={() => {
              setNetNode(nodes[0]?.name ?? '');
              setCreateOpen(true);
            }}
          >
            <Plus data-icon="inline-start" className="size-4" />
            Create Network
          </Button>
        }
      />

      <ResponsiveDataTable
        title="Docker Networks"
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search network name, subnet, server, or container..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select value={nodeFilter} onValueChange={setNodeFilter}>
              <SelectTrigger size="sm" aria-label="Filter by Node" className="w-full sm:w-[155px]">
                <SelectValue placeholder="All Nodes" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Nodes</SelectItem>
                  {nodeOptions.map((n) => (
                    <SelectItem key={n} value={n}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select
              value={driverFilter}
              onValueChange={(v) => setDriverFilter(v as 'all' | 'bridge' | 'macvlan' | 'overlay')}
            >
              <SelectTrigger
                size="sm"
                aria-label="Filter by Driver"
                className="w-full sm:w-[140px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Drivers</SelectItem>
                  <SelectItem value="bridge">bridge</SelectItem>
                  <SelectItem value="macvlan">macvlan</SelectItem>
                  <SelectItem value="overlay">overlay</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select
              value={scopeFilter}
              onValueChange={(v) => setScopeFilter(v as 'all' | 'managed' | 'custom' | 'unused')}
            >
              <SelectTrigger size="sm" aria-label="Filter by Scope" className="w-full sm:w-[145px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Networks</SelectItem>
                  <SelectItem value="managed">Managed</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                  <SelectItem value="unused">Unused</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            {hasFilters && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery('');
                  setNodeFilter('all');
                  setDriverFilter('all');
                  setScopeFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(n) => n.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Network className="size-5" />}
            title="No networks match your filters"
            description="Adjust your search query or filters to see other networks."
          />
        }
        renderMobileCard={(n) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-mono text-xs font-medium">{n.name}</div>
                <div className="font-mono text-xs text-muted-foreground">
                  {n.nodeName} · {n.subnet} ({n.driver})
                </div>
              </div>
              <StatusBadge
                status={n.inUse ? 'active' : 'unused'}
                label={`${n.attachedContainers.length} attached`}
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => setManageNetId(n.id)}>
                <Link2 data-icon="inline-start" className="size-3.5" />
                Manage Containers
              </Button>
              {!n.inUse && !n.managed && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(n)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        )}
      />

      {/* Create Network Modal */}
      <Modal
        open={createOpen}
        title="Create Docker Network"
        description="Provision a custom bridge, macvlan, or overlay network on a selected server."
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleCreateNetwork}>
              Create Network
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="net-name">Network Name</FieldLabel>
              <Input
                id="net-name"
                type="text"
                value={netName}
                onChange={(e) => setNetName(e.target.value)}
                placeholder="e.g. internal_payments"
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="net-node">Target Server</FieldLabel>
              <Select value={netNode} onValueChange={setNetNode}>
                <SelectTrigger id="net-node" className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select server" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {nodes.map((n) => (
                      <SelectItem key={n.id} value={n.name}>
                        {n.name} ({n.privateIp})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="net-driver">Driver</FieldLabel>
              <Select
                value={netDriver}
                onValueChange={(v) => setNetDriver(v as 'bridge' | 'macvlan' | 'overlay')}
              >
                <SelectTrigger id="net-driver" className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select driver" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="bridge">bridge</SelectItem>
                    <SelectItem value="macvlan">macvlan</SelectItem>
                    <SelectItem value="overlay">overlay</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="net-subnet">Subnet CIDR</FieldLabel>
              <Input
                id="net-subnet"
                type="text"
                value={netSubnet}
                onChange={(e) => setNetSubnet(e.target.value)}
                placeholder="172.30.0.0/16"
                className="font-mono text-xs"
              />
            </Field>
          </div>
          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldTitle>Internal Network Only</FieldTitle>
              <FieldDescription>
                Restricts external internet egress for isolated backend services.
              </FieldDescription>
            </FieldContent>
            <Switch id="net-internal" checked={netInternal} onCheckedChange={setNetInternal} />
          </Field>
        </FieldGroup>
      </Modal>

      {/* Attach / Detach Containers Modal */}
      <Modal
        open={manageNet !== null}
        title={`Network Containers — ${manageNet?.name ?? ''}`}
        description={`Connect or disconnect running containers on ${manageNet?.nodeName ?? ''} for this network.`}
        onClose={() => setManageNetId(null)}
        footer={
          <Button variant="outline" onClick={() => setManageNetId(null)}>
            Done
          </Button>
        }
      >
        {manageNet && (
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="attach-container">Connect Container</FieldLabel>
              {availableToAttach.length > 0 ? (
                <div className="flex items-center gap-2">
                  <Select
                    value={attachCandidate || availableToAttach[0]}
                    onValueChange={setAttachCandidate}
                  >
                    <SelectTrigger id="attach-container" className="flex-1 font-mono text-xs">
                      <SelectValue placeholder="Select container" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {availableToAttach.map((cname) => (
                          <SelectItem key={cname} value={cname}>
                            {cname}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button variant="default" size="sm" onClick={handleAttach}>
                    <Link2 data-icon="inline-start" className="size-3.5" />
                    Attach
                  </Button>
                </div>
              ) : (
                <div className="rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                  All containers on {manageNet.nodeName} are already connected to this network.
                </div>
              )}
            </Field>

            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                Connected Containers ({manageNet.attachedContainers.length})
              </div>
              {manageNet.attachedContainers.length === 0 ? (
                <div className="rounded-md border border-border bg-background p-3 text-xs text-muted-foreground">
                  No containers connected.
                </div>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border">
                  {manageNet.attachedContainers.map((cname) => (
                    <div
                      key={cname}
                      className="flex items-center justify-between px-3 py-2 font-mono text-xs"
                    >
                      <span>{cname}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          detachContainer.mutate(
                            { networkId: manageNet.id, containerName: cname },
                            {
                              onSuccess: () =>
                                toast.push(
                                  'Container Detached',
                                  `${cname} disconnected from ${manageNet.name}.`,
                                ),
                            },
                          )
                        }
                      >
                        <Unlink data-icon="inline-start" className="size-3.5" />
                        Detach
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete network ${deleteTarget?.name ?? ''}?`}
        description="Permanently removes this unused Docker network from the server."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteNetwork.mutate(deleteTarget.id);
            toast.push('Network Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
