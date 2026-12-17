import {
  useContainers,
  useCreateNodeEnrollmentToken,
  useGeneralSettings,
  useMetrics,
  useNodes,
  useRemoveNode,
  useUpdateNode,
  useUpgradeNodeAgent,
  useVolumes,
} from '@/api/queries';
import type { NodeItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { LiveTerminal } from '@/components/patterns/LiveTerminal';
import { MetricCard } from '@/components/patterns/MetricCard';
import { Modal } from '@/components/patterns/ModalDialog';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { SecretField } from '@/components/patterns/SecretField';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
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
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ContainersTable } from '@/features/docker/ContainersPage';
import { VolumesTable } from '@/features/docker/VolumesPage';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type NodeDetailTab = 'overview' | 'containers' | 'volumes' | 'terminal' | 'settings';
type MeshChoice = 'tailscale' | 'headscale' | 'custom';

/**
 * Reports whether a configured hub address points to loopback (127.0.0.0/8, ::1, or localhost).
 * Remote servers cannot connect to a loopback hub until `dockhub server enable-mesh` is run.
 */
export function isLoopbackHubAddr(addr?: string | null): boolean {
  const trimmed = (addr ?? '').trim();
  if (!trimmed) return true;
  let host = trimmed;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end > 1) {
      host = trimmed.slice(1, end);
    }
  } else if ((trimmed.match(/:/g)?.length ?? 0) === 1) {
    host = trimmed.slice(0, trimmed.indexOf(':'));
  }
  const lower = host.trim().toLowerCase();
  return lower === '' || lower === 'localhost' || lower === '::1' || /^127\./.test(lower);
}

/**
 * Returns the control-plane node if multiple servers are enrolled while the control plane still
 * has the builder role enabled (suggesting moving builds off the control plane).
 */
export function findControlPlaneBuilderInMultiNode(nodes: NodeItem[]): NodeItem | null {
  if (nodes.length < 2) return null;
  return nodes.find((n) => Boolean(n.isControlPlane) && n.roles.includes('builder')) ?? null;
}

export function NodesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const sudo = useSudoMode();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<NodeDetailTab>('overview');
  const [terminalConnected, setTerminalConnected] = useState(false);
  const [hostShellBin, setHostShellBin] = useState<'/bin/bash' | '/bin/sh'>('/bin/bash');
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [meshChoice, setMeshChoice] = useState<MeshChoice>('tailscale');
  const [reusableToken, setReusableToken] = useState(false);
  const [roleRuntime, setRoleRuntime] = useState(true);
  const [roleBuilder, setRoleBuilder] = useState(false);
  const [maxConcurrentBuilds, setMaxConcurrentBuilds] = useState(1);
  const [customIpOrIface, setCustomIpOrIface] = useState('');
  const [hubMeshAddr, setHubMeshAddr] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<NodeItem | null>(null);
  const [generatedCmd, setGeneratedCmd] = useState<string | null>(null);
  const [newLabelInput, setNewLabelInput] = useState('');
  const [labelsModalOpen, setLabelsModalOpen] = useState(false);

  const { data: nodes = [] } = useNodes({
    refetchInterval: enrollOpen && generatedCmd ? 3_000 : 10_000,
  });
  const { data: containers = [] } = useContainers();
  const { data: volumes = [] } = useVolumes();
  const { data: metrics = [] } = useMetrics('1h', selectedId ?? undefined);
  const {
    data: generalSettings,
    refetch: refetchGeneralSettings,
    isFetching: isFetchingGeneralSettings,
  } = useGeneralSettings();
  const updateNode = useUpdateNode();
  const removeNode = useRemoveNode();
  const upgradeNodeAgent = useUpgradeNodeAgent();
  const createEnrollmentToken = useCreateNodeEnrollmentToken();

  // Node detail settings toggles
  const [nodeDisplayName, setNodeDisplayName] = useState('');
  const [nodeRuntimeEnabled, setNodeRuntimeEnabled] = useState(true);
  const [nodeBuilderEnabled, setNodeBuilderEnabled] = useState(false);
  const [nodeMaxConcurrentBuilds, setNodeMaxConcurrentBuilds] = useState(1);
  const [nodeDirectEdge, setNodeDirectEdge] = useState(false);

  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;

  const openNodeDetail = (n: NodeItem) => {
    setSelectedId(n.id);
    setDetailTab('overview');
    setTerminalConnected(false);
    setNodeDisplayName(n.name);
    setNodeRuntimeEnabled(n.roles.includes('runtime'));
    setNodeBuilderEnabled(n.roles.includes('builder'));
    setNodeMaxConcurrentBuilds(n.maxConcurrentBuilds);
    setNodeDirectEdge(n.enableDirectEdge);
  };

  const handleTabChange = (next: NodeDetailTab) => {
    setDetailTab(next);
    if (next !== 'terminal') {
      setTerminalConnected(false);
    }
  };

  const resetEnrollModal = (open: boolean) => {
    setEnrollOpen(open);
    setGeneratedCmd(null);
    if (open && generalSettings?.defaultMeshProvider) {
      setMeshChoice(generalSettings.defaultMeshProvider);
    }
  };

  const handleUpgradeAgent = (node: NodeItem) => {
    upgradeNodeAgent.mutate(node.id, {
      onSuccess: (res) => {
        toast.push(
          'Agent Upgrade Dispatched',
          `Upgrading ${node.name} to ${res.targetVersion}. The agent will reconnect in a few seconds without restarting running containers.`,
        );
      },
      onError: (err) => {
        toast.push(
          'Agent Upgrade Failed',
          err instanceof Error ? err.message : `Could not upgrade agent on ${node.name}.`,
          'error',
        );
      },
    });
  };

  const formatGeneratedCommand = (rawCmd: string): string => {
    if (meshChoice !== 'custom') return rawCmd;
    const trimmed = customIpOrIface.trim();
    const customFlag =
      trimmed.length === 0
        ? ''
        : /^\d+\.\d+\.\d+\.\d+$/.test(trimmed)
          ? ` --private-ip=${trimmed}`
          : ` --mesh-iface=${trimmed}`;
    const addr = hubMeshAddr.trim();
    if (addr && rawCmd.includes('--hub-addr=')) {
      return `${rawCmd.replace(/--hub-addr=\S+/, `--hub-addr=${addr}`)}${customFlag}`;
    }
    return `${rawCmd}${addr ? ` --hub-addr=${addr}` : ''}${customFlag}`;
  };

  const handleAddNodeLabel = () => {
    if (!selectedNode) return;
    const nextLabel = newLabelInput.trim();
    if (!nextLabel) return;
    if (selectedNode.labels.includes(nextLabel)) {
      toast.push('Label already exists', nextLabel, 'info');
      return;
    }
    updateNode.mutate(
      {
        id: selectedNode.id,
        input: { labels: [...selectedNode.labels, nextLabel] },
      },
      {
        onSuccess: () => {
          setNewLabelInput('');
          toast.push('Label Added', `${nextLabel} added to ${selectedNode.name}.`);
        },
      },
    );
  };

  const handleRemoveNodeLabel = (labelToRemove: string) => {
    if (!selectedNode) return;
    updateNode.mutate(
      {
        id: selectedNode.id,
        input: { labels: selectedNode.labels.filter((l) => l !== labelToRemove) },
      },
      {
        onSuccess: () => {
          toast.push(
            'Label Removed',
            `${labelToRemove} removed from ${selectedNode.name}.`,
            'info',
          );
        },
      },
    );
  };

  const columns: ColumnDef<NodeItem>[] = [
    {
      key: 'name',
      header: 'Node',
      cell: (n) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground">{n.name}</span>
            {n.isControlPlane && (
              <Badge
                variant="outline"
                className="border-brand/40 bg-brand/10 text-[10px] text-brand"
              >
                {t('nodes.controlPlaneBadge')}
              </Badge>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            {n.hostname && n.hostname !== n.name ? `${n.hostname} · ` : ''}
            {n.architecture} · Docker {n.dockerVersion}
          </span>
        </div>
      ),
    },
    {
      key: 'mesh',
      header: 'Mesh IP & Roles',
      cell: (n) => (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-foreground">{n.privateIp}</span>
          <div className="flex flex-wrap gap-1">
            {n.roles.map((r) => (
              <Badge key={r} variant="secondary" className="font-mono text-[10px]">
                {r}
              </Badge>
            ))}
            <Badge variant="outline" className="font-mono text-[10px] capitalize">
              {n.meshProvider}
            </Badge>
          </div>
        </div>
      ),
    },
    { key: 'status', header: 'Status', cell: (n) => <StatusBadge status={n.status} /> },
    {
      key: 'usage',
      header: 'CPU / RAM / Disk',
      cell: (n) => (
        <div className="flex flex-col font-mono text-xs tabular-nums">
          <span>
            CPU {n.cpuPct.toFixed(1)}% · RAM {n.ramUsedGb}/{n.ramTotalGb} GB
          </span>
          <span className="text-muted-foreground">Disk {n.diskUsedPct}%</span>
        </div>
      ),
    },
    {
      key: 'quota',
      header: 'Disk Quota',
      hideBelowXl: true,
      cell: (n) =>
        n.supportsDiskQuota ? (
          <StatusBadge status="healthy" label="Hard Quota" />
        ) : (
          <StatusBadge status="stopped" label="ext4 Soft" />
        ),
    },
    {
      key: 'agent',
      header: 'Agent',
      hideBelowXl: true,
      cell: (n) => (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {n.agentVersion} · {n.uptime}
          </span>
          {n.agentUpdateAvailable && n.latestAgentVersion && (
            <Badge variant="outline" className="w-fit border-brand/40 text-[10px] text-brand">
              Update {n.latestAgentVersion}
            </Badge>
          )}
        </div>
      ),
    },
  ];

  const controlPlaneBuilderWarningNode = findControlPlaneBuilderInMultiNode(nodes);
  const hubIsLoopback =
    Boolean(generalSettings?.hubIsLoopback) || isLoopbackHubAddr(generalSettings?.hubMeshAddr);

  if (selectedNode) {
    const nodeContainers = containers.filter(
      (c) => c.nodeName === selectedNode.name && !c.isSystem,
    );
    const nodeVolumes = volumes.filter((v) => v.nodeName === selectedNode.name);

    return (
      <>
        <PageHeader
          title={selectedNode.name}
          subtitle={`${selectedNode.hostname && selectedNode.hostname !== selectedNode.name ? `${selectedNode.hostname} · ` : ''}${selectedNode.privateIp} (${selectedNode.meshProvider}) · ${selectedNode.architecture} · Docker ${selectedNode.dockerVersion}`}
          breadcrumbs={[
            { label: t('nav.nodes'), onClick: () => setSelectedId(null) },
            { label: selectedNode.name },
          ]}
          actions={
            <>
              <Button variant="outline" onClick={() => setSelectedId(null)}>
                <ArrowLeft data-icon="inline-start" />
                <span>Back</span>
              </Button>
              {selectedNode.latestAgentVersion && (
                <Button
                  variant={selectedNode.agentUpdateAvailable ? 'default' : 'outline'}
                  disabled={selectedNode.status !== 'online' || upgradeNodeAgent.isPending}
                  onClick={() => handleUpgradeAgent(selectedNode)}
                >
                  <ArrowUpCircle data-icon="inline-start" />
                  <span>
                    {upgradeNodeAgent.isPending
                      ? 'Upgrading...'
                      : selectedNode.agentUpdateAvailable
                        ? `Update Agent (${selectedNode.latestAgentVersion})`
                        : 'Re-sync Agent'}
                  </span>
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() =>
                  toast.push(
                    'Docker Prune Scheduled',
                    `Cleaning unused images & build cache on ${selectedNode.name}`,
                  )
                }
              >
                {t('actions.prune')}
              </Button>
              <Button variant="destructive" onClick={() => setDeleteTarget(selectedNode)}>
                <Trash2 data-icon="inline-start" />
                <span>Remove</span>
              </Button>
            </>
          }
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="CPU Usage"
            value={`${selectedNode.cpuPct.toFixed(1)}%`}
            meta={selectedNode.architecture}
            percent={selectedNode.cpuPct}
          />
          <MetricCard
            label="Memory"
            value={`${selectedNode.ramUsedGb} GB`}
            meta={`of ${selectedNode.ramTotalGb} GB`}
            percent={
              selectedNode.ramTotalGb > 0
                ? Math.round((selectedNode.ramUsedGb / selectedNode.ramTotalGb) * 100)
                : 0
            }
          />
          <MetricCard
            label="Disk Space"
            value={`${selectedNode.diskUsedPct}%`}
            meta={`Auto-prune @ ${selectedNode.diskCleanupThresholdPct}%`}
            percent={selectedNode.diskUsedPct}
            tone={selectedNode.diskUsedPct > 80 ? 'destructive' : 'warning'}
          />
          <MetricCard
            label="Containers"
            value={`${selectedNode.containersCount}`}
            meta={`Agent ${selectedNode.agentVersion}`}
            percent={100}
            tone="success"
          />
        </div>

        <Tabs
          value={detailTab}
          onChange={handleTabChange}
          items={[
            { id: 'overview', label: 'Overview & Metrics' },
            { id: 'containers', label: 'Containers', count: nodeContainers.length },
            { id: 'volumes', label: 'Volumes', count: nodeVolumes.length },
            { id: 'terminal', label: 'Host Terminal' },
            { id: 'settings', label: 'Node Settings' },
          ]}
        />

        {detailTab === 'overview' && (
          <div className="flex flex-col gap-4">
            {selectedNode.isControlPlane &&
              controlPlaneBuilderWarningNode?.id === selectedNode.id && (
                <Alert className="border-status-warning-border bg-status-warning-bg/60">
                  <AlertTriangle className="text-status-warning" />
                  <AlertTitle>{t('nodes.multiNodeBuilderBanner.title')}</AlertTitle>
                  <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      {t('nodes.multiNodeBuilderBanner.description', { name: selectedNode.name })}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-fit shrink-0"
                      onClick={() => handleTabChange('settings')}
                    >
                      {t('nodes.multiNodeBuilderBanner.action')}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
            <Card>
              <CardHeader>
                <CardTitle>Live Host Telemetry (Last 1h)</CardTitle>
              </CardHeader>
              <CardContent>
                {metrics.length === 0 ? (
                  <div className="flex h-48 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                    Waiting for live telemetry from {selectedNode.name}...
                  </div>
                ) : (
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={metrics}
                        margin={{ top: 6, right: 12, left: -18, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis
                          dataKey="time"
                          tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                        />
                        <YAxis
                          unit="%"
                          domain={[0, 100]}
                          tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--popover)',
                            borderColor: 'var(--border)',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="cpuPct"
                          name="CPU %"
                          stroke="var(--chart-2)"
                          fill="var(--accent-brand-soft)"
                          strokeWidth={2}
                        />
                        <Area
                          type="monotone"
                          dataKey="ramPct"
                          name="RAM %"
                          stroke="var(--status-success)"
                          fill="var(--status-success-bg)"
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Capabilities &amp; Networking</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-md border border-border bg-background p-3">
                      <dt className="text-xs text-muted-foreground">Verified Mesh IP</dt>
                      <dd className="mt-1 font-mono text-sm">{selectedNode.privateIp}</dd>
                    </div>
                    <div className="rounded-md border border-border bg-background p-3">
                      <dt className="text-xs text-muted-foreground">Public IP / Direct Edge</dt>
                      <dd className="mt-1 font-mono text-sm">
                        {selectedNode.publicIp ?? 'None (Behind NAT)'} ·{' '}
                        {selectedNode.enableDirectEdge ? 'Direct Edge ON' : 'Via Control Plane'}
                      </dd>
                    </div>
                    <div className="rounded-md border border-border bg-background p-3">
                      <dt className="text-xs text-muted-foreground">Disk Quota Engine</dt>
                      <dd className="mt-1 font-mono text-sm">
                        {selectedNode.supportsDiskQuota
                          ? 'Hard Disk Quota'
                          : 'ext4 (Soft Quota + Alerts)'}
                      </dd>
                    </div>
                    <div className="rounded-md border border-border bg-background p-3">
                      <dt className="text-xs text-muted-foreground">Node Roles</dt>
                      <dd className="mt-1 flex flex-wrap items-center gap-2 font-mono text-sm">
                        <span>{selectedNode.roles.join(', ')}</span>
                        {selectedNode.isControlPlane && (
                          <Badge
                            variant="outline"
                            className="border-brand/40 bg-brand/10 font-sans text-[11px] text-brand"
                          >
                            {t('nodes.controlPlaneBadge')}
                          </Badge>
                        )}
                        {selectedNode.roles.includes('builder') && (
                          <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                            Max {selectedNode.maxConcurrentBuilds} concurrent{' '}
                            {selectedNode.maxConcurrentBuilds === 1 ? 'build' : 'builds'}
                          </Badge>
                        )}
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>

              <Card className="justify-between">
                <CardHeader>
                  <CardTitle>Installed Agent</CardTitle>
                  <CardDescription>Worker daemon status and version details.</CardDescription>
                  <CardAction>
                    <Button
                      size="icon-sm"
                      variant="outline"
                      title={`Manage node labels (${selectedNode.labels.length})`}
                      aria-label="Manage node labels"
                      onClick={() => setLabelsModalOpen(true)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Agent Version</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-foreground">
                        {selectedNode.agentVersion}
                      </span>
                      {generalSettings?.latestAgentRelease?.version &&
                      generalSettings.latestAgentRelease.version !== selectedNode.agentVersion ? (
                        <Badge
                          variant="outline"
                          className="border-status-warning-border bg-status-warning-bg font-mono text-[10px] text-status-warning"
                        >
                          {generalSettings.latestAgentRelease.version}
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="text-[10px]">
                          Up to date
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Uptime</span>
                    <span className="font-mono text-foreground">{selectedNode.uptime}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Mesh Transport</span>
                    <span className="font-mono text-foreground">
                      {selectedNode.meshProvider} · {selectedNode.privateIp}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Runtime / Host</span>
                    <span className="truncate font-mono text-foreground">
                      Docker {selectedNode.dockerVersion} · {selectedNode.architecture}
                    </span>
                  </div>
                  {selectedNode.labels.length > 0 && (
                    <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                      <span className="text-muted-foreground">Labels</span>
                      <div className="flex flex-wrap justify-end gap-1">
                        {selectedNode.labels.slice(0, 3).map((l) => (
                          <Badge key={l} variant="secondary" className="font-mono text-[10px]">
                            {l}
                          </Badge>
                        ))}
                        {selectedNode.labels.length > 3 && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            +{selectedNode.labels.length - 3}
                          </Badge>
                        )}
                      </div>
                    </div>
                  )}
                </CardContent>
                <CardFooter>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={
                      selectedNode.status !== 'online' ||
                      upgradeNodeAgent.isPending ||
                      !generalSettings?.latestAgentRelease?.version
                    }
                    onClick={() => handleUpgradeAgent(selectedNode)}
                  >
                    <ArrowUpCircle data-icon="inline-start" className="size-3.5" />
                    <span>
                      {upgradeNodeAgent.isPending
                        ? 'Upgrading Agent...'
                        : generalSettings?.latestAgentRelease?.version &&
                            generalSettings.latestAgentRelease.version !== selectedNode.agentVersion
                          ? `Update Agent to ${generalSettings.latestAgentRelease.version}`
                          : `Reinstall / Sync Agent (${selectedNode.agentVersion})`}
                    </span>
                  </Button>
                </CardFooter>
              </Card>
            </div>
          </div>
        )}

        <Modal
          open={labelsModalOpen}
          title={`Manage Node Labels — ${selectedNode.name}`}
          description="Organize servers with custom key=value tags for workload placement and filtering."
          onClose={() => setLabelsModalOpen(false)}
          footer={
            <Button variant="outline" onClick={() => setLabelsModalOpen(false)}>
              Done
            </Button>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5">
              {selectedNode.labels.length === 0 ? (
                <span className="text-xs text-muted-foreground">No labels assigned yet.</span>
              ) : (
                selectedNode.labels.map((l) => (
                  <Badge key={l} variant="secondary" className="gap-1 font-mono text-xs">
                    <span>{l}</span>
                    <button
                      type="button"
                      aria-label={`Remove label ${l}`}
                      className="ml-0.5 rounded-xs text-muted-foreground hover:text-foreground"
                      onClick={() => handleRemoveNodeLabel(l)}
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))
              )}
            </div>
            <div className="flex items-center gap-2">
              <Input
                value={newLabelInput}
                onChange={(e) => setNewLabelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddNodeLabel();
                  }
                }}
                placeholder="e.g. env=staging or region=sg"
                className="font-mono text-xs"
              />
              <Button
                size="sm"
                variant="default"
                disabled={!newLabelInput.trim() || updateNode.isPending}
                onClick={handleAddNodeLabel}
              >
                <Plus data-icon="inline-start" className="size-3.5" />
                <span>Add</span>
              </Button>
            </div>
          </div>
        </Modal>

        {detailTab === 'containers' && <ContainersTable fixedNodeName={selectedNode.name} />}

        {detailTab === 'volumes' && (
          <VolumesTable fixedNodeName={selectedNode.name} showHeaderActions />
        )}

        {detailTab === 'terminal' && (
          <Card>
            <CardHeader>
              <CardTitle className="inline-flex items-center gap-2">
                <Terminal className="size-4 text-brand" />
                <span>Server Terminal ({selectedNode.name})</span>
              </CardTitle>
              <CardDescription>Secure, audited terminal session on this server.</CardDescription>
              <CardAction className="flex items-center gap-2">
                <StatusBadge
                  status={terminalConnected ? 'online' : 'stopped'}
                  label={terminalConnected ? 'Connected' : 'Disconnected'}
                />
                {terminalConnected && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTerminalConnected(false);
                      toast.push('Terminal Disconnected', selectedNode.name, 'info');
                    }}
                  >
                    <Unplug data-icon="inline-start" className="size-3.5" />
                    <span>Disconnect</span>
                  </Button>
                )}
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {!terminalConnected ? (
                <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-border bg-muted/30 px-4 py-10 text-center">
                  <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
                    <Terminal className="size-5" />
                  </div>
                  <div className="flex max-w-md flex-col gap-1">
                    <p className="text-sm font-medium text-foreground">
                      Ready to connect to {selectedNode.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Terminal sessions stay idle until you explicitly connect. All session activity
                      is recorded in workspace audit logs.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Select
                      value={hostShellBin}
                      onValueChange={(v) => setHostShellBin(v as '/bin/bash' | '/bin/sh')}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label="Shell binary"
                        className="w-[125px] font-mono"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="/bin/bash">/bin/bash</SelectItem>
                          <SelectItem value="/bin/sh">/bin/sh</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => {
                        setTerminalConnected(true);
                        toast.push(
                          'Terminal Connected',
                          `Opened ${hostShellBin} on ${selectedNode.name}.`,
                        );
                      }}
                    >
                      <Plug data-icon="inline-start" className="size-3.5" />
                      <span>Connect Terminal</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <LiveTerminal
                  kind="host_terminal"
                  nodeId={selectedNode.id}
                  shell={hostShellBin}
                  targetLabel={selectedNode.name}
                />
              )}
            </CardContent>
          </Card>
        )}

        {detailTab === 'settings' && (
          <Card>
            <CardHeader>
              <CardTitle>Server Identity, Build Placement &amp; Cleanup Policy</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="node-display-name">Display Name</FieldLabel>
                <Input
                  id="node-display-name"
                  value={nodeDisplayName}
                  onChange={(e) => setNodeDisplayName(e.target.value)}
                  placeholder="OCI Singapore Prod"
                  maxLength={80}
                />
                <FieldDescription>
                  Human-friendly name shown across Dockhub (OS hostname:{' '}
                  <code className="font-mono">{selectedNode.hostname ?? selectedNode.name}</code>).
                  Renaming never interrupts the agent or running containers.
                </FieldDescription>
              </Field>
              <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field orientation="horizontal" className="rounded-lg border border-border p-3">
                  <FieldContent>
                    <FieldLabel htmlFor="node-role-runtime">Runtime Worker Role</FieldLabel>
                    <FieldDescription>Runs containers &amp; Compose stacks.</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="node-role-runtime"
                    checked={nodeRuntimeEnabled}
                    onCheckedChange={setNodeRuntimeEnabled}
                  />
                </Field>
                <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="node-role-builder">
                        Dedicated Build Server Role
                      </FieldLabel>
                      <FieldDescription>Builds application images.</FieldDescription>
                    </FieldContent>
                    <Switch
                      id="node-role-builder"
                      checked={nodeBuilderEnabled}
                      onCheckedChange={setNodeBuilderEnabled}
                    />
                  </Field>
                  {nodeBuilderEnabled && (
                    <div className="flex flex-col gap-2 border-t border-border pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label
                          htmlFor="node-settings-max-builds"
                          className="text-xs font-medium text-foreground"
                        >
                          Max Concurrent Builds
                        </Label>
                        <Input
                          id="node-settings-max-builds"
                          type="number"
                          min={1}
                          max={16}
                          value={nodeMaxConcurrentBuilds}
                          onChange={(e) =>
                            setNodeMaxConcurrentBuilds(Math.max(1, Number(e.target.value) || 1))
                          }
                          className="h-8 w-24 font-mono text-xs"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Keep set to 1 unless this server has dedicated CPU and memory for parallel
                        builds.
                      </p>
                    </div>
                  )}
                </div>
                <Field orientation="horizontal" className="rounded-lg border border-border p-3">
                  <FieldContent>
                    <FieldLabel htmlFor="node-direct-edge">Direct Public Routing</FieldLabel>
                    <FieldDescription>Local Traefik on public-IP worker nodes.</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="node-direct-edge"
                    checked={nodeDirectEdge}
                    onCheckedChange={setNodeDirectEdge}
                  />
                </Field>
                <div className="flex flex-col justify-center rounded-lg border border-border bg-background p-3">
                  <span className="text-xs text-muted-foreground">Disk Auto-Prune Threshold</span>
                  <span className="mt-1 font-mono text-sm font-medium tabular-nums">
                    {selectedNode.diskCleanupThresholdPct}%
                  </span>
                </div>
              </FieldGroup>
            </CardContent>
            <CardFooter>
              <Button
                variant="default"
                onClick={() => {
                  const nextRoles: ('runtime' | 'builder')[] = [
                    ...(nodeRuntimeEnabled ? (['runtime'] as const) : []),
                    ...(nodeBuilderEnabled ? (['builder'] as const) : []),
                  ];
                  if (nextRoles.length === 0) {
                    toast.push(
                      'Select at least one role',
                      'A server must have Runtime Worker or Build Server enabled.',
                      'info',
                    );
                    return;
                  }
                  const trimmedName = nodeDisplayName.trim();
                  if (trimmedName.length < 2) {
                    toast.push(
                      'Invalid Display Name',
                      'Server display name must be at least 2 characters.',
                      'error',
                    );
                    return;
                  }
                  updateNode.mutate(
                    {
                      id: selectedNode.id,
                      input: {
                        name: trimmedName,
                        roles: nextRoles,
                        maxConcurrentBuilds: nodeMaxConcurrentBuilds,
                        enableDirectEdge: nodeDirectEdge,
                      },
                    },
                    {
                      onSuccess: (updated) => {
                        setNodeDisplayName(updated.name);
                        toast.push(
                          'Node Settings Saved',
                          updated.roles.includes('builder')
                            ? `${updated.name} updated (Max ${updated.maxConcurrentBuilds} concurrent builds).`
                            : `${updated.name} settings saved.`,
                        );
                      },
                      onError: (err) => {
                        toast.push(
                          'Unable to Save Node Settings',
                          err instanceof Error
                            ? err.message
                            : 'Server display name may already be in use.',
                          'error',
                        );
                      },
                    },
                  );
                }}
              >
                {t('actions.save')}
              </Button>
            </CardFooter>
          </Card>
        )}

        <ConfirmDestructiveDialog
          open={deleteTarget !== null}
          title={`Remove node ${deleteTarget?.name ?? ''}?`}
          description="This disconnects the server, revokes its access token, and removes it from your cluster."
          confirmPhrase={deleteTarget?.name ?? ''}
          confirmLabel="Remove Node"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            if (!target) return;
            sudo.requireSudo(`remove server "${target.name}" from the cluster`, () => {
              removeNode.mutate(target.id);
              toast.push('Node removed', target.name);
              setSelectedId(null);
            });
          }}
        />
      </>
    );
  }

  const onlineNodes = nodes.filter((n) => n.status === 'online');
  const runtimeNodes = nodes.filter((n) => n.roles.includes('runtime'));
  const builderNodes = nodes.filter((n) => n.roles.includes('builder'));
  const outdatedOnlineNodes = onlineNodes.filter((n) => n.agentUpdateAvailable);
  const totalPoolRamGb = Number(nodes.reduce((sum, n) => sum + n.ramTotalGb, 0).toFixed(1));
  const usedPoolRamGb = Number(nodes.reduce((sum, n) => sum + n.ramUsedGb, 0).toFixed(1));
  const poolRamPct =
    totalPoolRamGb > 0 ? Math.min(100, Math.round((usedPoolRamGb / totalPoolRamGb) * 100)) : 0;

  const handleUpgradeAllOutdated = async () => {
    for (const target of outdatedOnlineNodes) {
      try {
        await upgradeNodeAgent.mutateAsync(target.id);
      } catch (err) {
        toast.push(
          `Upgrade failed on ${target.name}`,
          err instanceof Error ? err.message : 'Unable to upgrade agent.',
          'error',
        );
      }
    }
    toast.push(
      'Cluster Agent Upgrade Dispatched',
      `Triggered agent updates on ${outdatedOnlineNodes.length} server(s). They will reconnect in ~3 seconds.`,
    );
  };

  return (
    <>
      <PageHeader
        title={t('pages.nodes.title')}
        subtitle={t('pages.nodes.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {outdatedOnlineNodes.length > 0 && (
              <Button
                variant="outline"
                disabled={upgradeNodeAgent.isPending}
                onClick={() => void handleUpgradeAllOutdated()}
              >
                <ArrowUpCircle data-icon="inline-start" />
                <span>
                  {upgradeNodeAgent.isPending
                    ? 'Upgrading...'
                    : `Update Outdated Agents (${outdatedOnlineNodes.length})`}
                </span>
              </Button>
            )}
            <Button variant="default" onClick={() => resetEnrollModal(true)}>
              <Plus data-icon="inline-start" />
              <span>{t('actions.addServer')}</span>
            </Button>
          </div>
        }
      />

      {controlPlaneBuilderWarningNode && (
        <Alert className="border-status-warning-border bg-status-warning-bg/60">
          <AlertTriangle className="text-status-warning" />
          <AlertTitle>{t('nodes.multiNodeBuilderBanner.title')}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {t('nodes.multiNodeBuilderBanner.description', {
                name: controlPlaneBuilderWarningNode.name,
              })}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="w-fit shrink-0"
              onClick={() => {
                openNodeDetail(controlPlaneBuilderWarningNode);
                setDetailTab('settings');
              }}
            >
              {t('nodes.multiNodeBuilderBanner.action')}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Nodes Online"
          value={`${onlineNodes.length} / ${nodes.length}`}
          meta={nodes.length > 0 ? 'Encrypted mTLS agent link' : 'No servers connected yet'}
          percent={nodes.length > 0 ? Math.round((onlineNodes.length / nodes.length) * 100) : 0}
          tone={nodes.length > 0 && onlineNodes.length === nodes.length ? 'success' : 'warning'}
        />
        <MetricCard
          label="Runtime Workers"
          value={String(runtimeNodes.length)}
          meta={
            runtimeNodes.length > 0
              ? runtimeNodes.map((n) => n.name).join(', ')
              : 'No runtime workers'
          }
          percent={nodes.length > 0 ? Math.round((runtimeNodes.length / nodes.length) * 100) : 0}
        />
        <MetricCard
          label="Build Servers"
          value={String(builderNodes.length)}
          meta={
            builderNodes.length > 0
              ? builderNodes.map((n) => n.name).join(', ')
              : 'No dedicated builders'
          }
          percent={nodes.length > 0 ? Math.round((builderNodes.length / nodes.length) * 100) : 0}
          tone={builderNodes.length > 0 ? 'brand' : 'warning'}
        />
        <MetricCard
          label="Total Pool RAM"
          value={totalPoolRamGb > 0 ? `${totalPoolRamGb.toFixed(1)} GB` : '—'}
          meta={
            totalPoolRamGb > 0
              ? `${usedPoolRamGb.toFixed(1)} GB used (${poolRamPct}%)`
              : 'Waiting for telemetry'
          }
          percent={poolRamPct}
        />
      </div>

      <ResponsiveDataTable
        title="Cluster Nodes (Click any row to inspect)"
        rows={nodes}
        rowKey={(n) => n.id}
        columns={columns}
        onRowClick={openNodeDetail}
        renderMobileCard={(n) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground">{n.name}</span>
                  {n.isControlPlane && (
                    <Badge
                      variant="outline"
                      className="border-brand/40 bg-brand/10 text-[10px] text-brand"
                    >
                      {t('nodes.controlPlaneBadge')}
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {n.privateIp} · {n.meshProvider}
                </span>
              </div>
              <StatusBadge status={n.status} />
            </div>
            <div className="flex items-center justify-between font-mono text-xs tabular-nums text-muted-foreground">
              <span>
                CPU {n.cpuPct}% · RAM {n.ramUsedGb}/{n.ramTotalGb}G
              </span>
              <span>Disk {n.diskUsedPct}%</span>
            </div>
          </div>
        )}
      />

      {/* Add Server Popup Modal */}
      <Modal
        open={enrollOpen}
        size="lg"
        title="Add New Server"
        description={
          hubIsLoopback
            ? t('nodes.loopbackMeshRequired.title')
            : 'Configure your server options, then generate a fresh one-line enrollment command.'
        }
        onClose={() => resetEnrollModal(false)}
        footer={
          <div className="flex items-center gap-2">
            {hubIsLoopback && (
              <Button
                variant="outline"
                disabled={isFetchingGeneralSettings}
                onClick={() => void refetchGeneralSettings()}
              >
                <RefreshCw
                  data-icon="inline-start"
                  className={isFetchingGeneralSettings ? 'animate-spin' : undefined}
                />
                <span>{t('nodes.loopbackMeshRequired.refresh')}</span>
              </Button>
            )}
            <Button variant="outline" onClick={() => resetEnrollModal(false)}>
              Close
            </Button>
          </div>
        }
      >
        {hubIsLoopback ? (
          <div className="flex flex-col gap-4">
            <Alert className="border-status-warning-border bg-status-warning-bg/60">
              <AlertTriangle className="text-status-warning" />
              <AlertTitle>{t('nodes.loopbackMeshRequired.title')}</AlertTitle>
              <AlertDescription>
                {t('nodes.loopbackMeshRequired.description', {
                  addr: generalSettings?.hubMeshAddr ?? '127.0.0.1:9443',
                })}
              </AlertDescription>
            </Alert>
            <SecretField
              label={t('nodes.loopbackMeshRequired.commandLabel')}
              value="sudo dockhub server enable-mesh --mesh-ip <your-mesh-ip>"
              maskedDisplay="sudo dockhub server enable-mesh --mesh-ip <your-mesh-ip>"
            />
            <p className="text-xs text-muted-foreground">{t('nodes.loopbackMeshRequired.note')}</p>
          </div>
        ) : (
          <FieldGroup>
            {/* Private Mesh Network Picker */}
            <Field>
              <FieldLabel>Private Mesh Network</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={meshChoice}
                onValueChange={(v) => {
                  if (v === 'tailscale' || v === 'headscale' || v === 'custom') {
                    setMeshChoice(v);
                    setGeneratedCmd(null);
                  }
                }}
              >
                <ToggleGroupItem value="tailscale">Tailscale</ToggleGroupItem>
                <ToggleGroupItem value="headscale">Headscale</ToggleGroupItem>
                <ToggleGroupItem value="custom">Custom</ToggleGroupItem>
              </ToggleGroup>
            </Field>

            {/* 1. Server Roles (ordered BEFORE Enrollment Token Policy) */}
            <Field>
              <FieldLabel>Server Roles</FieldLabel>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-6">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="enroll-role-runtime"
                    checked={roleRuntime}
                    onCheckedChange={(v) => {
                      setRoleRuntime(Boolean(v));
                      setGeneratedCmd(null);
                    }}
                  />
                  <Label
                    htmlFor="enroll-role-runtime"
                    className="cursor-pointer text-xs font-normal"
                  >
                    Runtime Worker (runs containers &amp; Compose stacks)
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="enroll-role-builder"
                    checked={roleBuilder}
                    onCheckedChange={(v) => {
                      setRoleBuilder(Boolean(v));
                      setGeneratedCmd(null);
                    }}
                  />
                  <Label
                    htmlFor="enroll-role-builder"
                    className="cursor-pointer text-xs font-normal"
                  >
                    Build Server (builds application images)
                  </Label>
                </div>
              </div>

              {roleBuilder && (
                <div className="mt-2 flex flex-col gap-3 rounded-lg border border-status-warning-border bg-status-warning-bg/60 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <Label htmlFor="max-concurrent-builds" className="text-xs font-medium">
                      Max Concurrent Builds
                    </Label>
                    <Input
                      id="max-concurrent-builds"
                      type="number"
                      min={1}
                      max={16}
                      value={maxConcurrentBuilds}
                      onChange={(e) => {
                        setMaxConcurrentBuilds(Math.max(1, Number(e.target.value) || 1));
                        setGeneratedCmd(null);
                      }}
                      className="w-24 font-mono text-xs"
                    />
                  </div>
                  <Alert className="border-status-warning-border bg-background/80">
                    <AlertTriangle className="text-status-warning" />
                    <AlertTitle className="text-xs">Resource Impact Warning</AlertTitle>
                    <AlertDescription className="text-xs">
                      Running multiple concurrent builds heavily impacts CPU, memory (OOM risk), and
                      disk I/O. Keep this set to <strong>1</strong> unless this server has dedicated
                      high-spec build resources.
                    </AlertDescription>
                  </Alert>
                </div>
              )}
            </Field>

            {/* 2. Enrollment Token Policy Switch */}
            <Field orientation="horizontal" className="rounded-lg border border-border p-3">
              <FieldContent>
                <FieldLabel htmlFor="enroll-reusable-switch">
                  Reusable Enrollment Token (
                  {reusableToken ? 'Reusable · Multi-Server' : 'Single-Use · 15m'})
                </FieldLabel>
                <FieldDescription>
                  {reusableToken
                    ? 'Allows enrolling multiple servers with this token until revoked or expired (24h). Revoke immediately after batch provisioning.'
                    : 'Default (Safest): Token expires automatically after enrolling 1 server or after 15 minutes.'}
                </FieldDescription>
              </FieldContent>
              <Switch
                id="enroll-reusable-switch"
                checked={reusableToken}
                onCheckedChange={(v) => {
                  setReusableToken(v);
                  setGeneratedCmd(null);
                }}
              />
            </Field>

            {/* Custom Mesh Options */}
            {meshChoice === 'custom' && (
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="mesh-hub-addr">Manager Mesh Endpoint (Optional)</FieldLabel>
                  <Input
                    id="mesh-hub-addr"
                    placeholder="e.g. 100.64.0.1:9443"
                    value={hubMeshAddr}
                    onChange={(e) => {
                      setHubMeshAddr(e.target.value);
                      setGeneratedCmd(null);
                    }}
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mesh-worker-ip">
                    Worker IP or Interface (Optional)
                  </FieldLabel>
                  <Input
                    id="mesh-worker-ip"
                    placeholder="Auto-detect (or wg0 / 10.99.0.10)"
                    value={customIpOrIface}
                    onChange={(e) => {
                      setCustomIpOrIface(e.target.value);
                      setGeneratedCmd(null);
                    }}
                    className="font-mono text-xs"
                  />
                </Field>
                <FieldDescription className="sm:col-span-2">
                  Leave blank to automatically detect this server&apos;s private network IP during
                  setup.
                </FieldDescription>
              </div>
            )}

            <div className="flex flex-col gap-3 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  Server Enrollment Command
                </span>
                <Button
                  size="sm"
                  variant="default"
                  disabled={createEnrollmentToken.isPending}
                  onClick={() => {
                    const selectedRoles: ('runtime' | 'builder')[] = [];
                    if (roleRuntime) selectedRoles.push('runtime');
                    if (roleBuilder) selectedRoles.push('builder');
                    if (selectedRoles.length === 0) selectedRoles.push('runtime');
                    createEnrollmentToken.mutate(
                      {
                        meshProvider: meshChoice,
                        roles: selectedRoles,
                        maxConcurrentBuilds,
                        reusable: reusableToken,
                      },
                      {
                        onSuccess: (res) => {
                          setGeneratedCmd(formatGeneratedCommand(res.installCommand));
                          toast.push(
                            'Enrollment Token Generated',
                            `Fresh ${res.reusable ? 'reusable' : 'single-use'} token ready. Copy and run on your server.`,
                          );
                        },
                      },
                    );
                  }}
                >
                  <Plus data-icon="inline-start" className="size-3.5" />
                  <span>
                    {generatedCmd ? 'Regenerate Enrollment Command' : 'Generate Enrollment Command'}
                  </span>
                </Button>
              </div>
              {generatedCmd ? (
                <div className="flex flex-col gap-1.5">
                  <SecretField
                    label="Run this command on your server"
                    value={generatedCmd}
                    maskedDisplay={generatedCmd}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Listening for new server connection automatically — newly enrolled nodes will
                    appear in the list within a few seconds.
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-center text-xs text-muted-foreground">
                  Select your mesh network and server roles above, then click{' '}
                  <strong className="text-foreground">Generate Enrollment Command</strong> to issue
                  a fresh one-line setup command.
                </div>
              )}
            </div>
          </FieldGroup>
        )}
      </Modal>
    </>
  );
}
