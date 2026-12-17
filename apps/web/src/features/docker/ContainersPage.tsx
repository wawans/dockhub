import {
  useAdoptContainer,
  useContainerAction,
  useContainers,
  useNodes,
  useResizeContainer,
  useResourcePlans,
  useUpdateContainer,
} from '@/api/queries';
import type { ContainerItem, ContainerRestartPolicy, ResourcePlanItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { LiveTerminal } from '@/components/patterns/LiveTerminal';
import { Modal } from '@/components/patterns/ModalDialog';
import { MultiSelectFilter } from '@/components/patterns/MultiSelectFilter';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  Box,
  Check,
  Eye,
  FileCode2,
  FileText,
  Lock,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  RotateCw,
  Search,
  Sliders,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const RESTART_POLICIES: { value: ContainerRestartPolicy; label: string }[] = [
  { value: 'unless-stopped', label: 'Unless Stopped' },
  { value: 'always', label: 'Always' },
  { value: 'on-failure', label: 'On Failure' },
  { value: 'no', label: 'Never (no)' },
];

function recordToLines(record: Record<string, string>): string {
  return Object.entries(record)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

function linesToRecord(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) {
      result[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }
  return result;
}

interface ContainersTableProps {
  fixedNodeName?: string;
  allowedNames?: string[];
}

export function ContainersTable({ fixedNodeName, allowedNames }: ContainersTableProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: containers = [] } = useContainers();
  const { data: nodes = [] } = useNodes();
  const { data: plans = [] } = useResourcePlans();
  const adoptMutation = useAdoptContainer();
  const resizeMutation = useResizeContainer();
  const updateContainerMutation = useUpdateContainer();
  const actionMutation = useContainerAction();

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilters, setScopeFilters] = useState<string[]>([]);
  const [nodeOwnerFilter, setNodeOwnerFilter] = useState<string>('all');
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [showSystem, setShowSystem] = useState(false);

  const [detailTarget, setDetailTarget] = useState<ContainerItem | null>(null);
  const [editTarget, setEditTarget] = useState<ContainerItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editRestartPolicy, setEditRestartPolicy] =
    useState<ContainerRestartPolicy>('unless-stopped');
  const [editPlanId, setEditPlanId] = useState<string>('plan-med');
  const [editEnvText, setEditEnvText] = useState('');
  const [editLabelsText, setEditLabelsText] = useState('');

  const [resizeTarget, setResizeTarget] = useState<ContainerItem | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('plan-med');
  const [logsTarget, setLogsTarget] = useState<ContainerItem | null>(null);
  const [shellTarget, setShellTarget] = useState<ContainerItem | null>(null);
  const [shellBin, setShellBin] = useState<'/bin/sh' | '/bin/bash'>('/bin/sh');
  const [inspectTarget, setInspectTarget] = useState<ContainerItem | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ContainerItem | null>(null);

  const scopedContainers = useMemo(() => {
    let list = containers;
    if (fixedNodeName) {
      list = list.filter((c) => c.nodeName === fixedNodeName);
    }
    if (allowedNames !== undefined) {
      const allowed = new Set(allowedNames);
      list = list.filter((c) => allowed.has(c.name));
    }
    return list;
  }, [containers, fixedNodeName, allowedNames]);

  const systemContainersCount = useMemo(
    () => scopedContainers.filter((c) => Boolean(c.isSystem)).length,
    [scopedContainers],
  );
  const visibleScopedContainers = useMemo(
    () => (showSystem ? scopedContainers : scopedContainers.filter((c) => !c.isSystem)),
    [scopedContainers, showSystem],
  );

  const nodeOptions = useMemo(
    () => Array.from(new Set(visibleScopedContainers.map((c) => c.nodeName))),
    [visibleScopedContainers],
  );
  const ownerOptions = useMemo(
    () =>
      Array.from(
        new Set(
          visibleScopedContainers.map((c) => c.managedOwner).filter((v): v is string => Boolean(v)),
        ),
      ),
    [visibleScopedContainers],
  );
  const stateOptions = useMemo(
    () => Array.from(new Set(visibleScopedContainers.map((c) => c.state))),
    [visibleScopedContainers],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleScopedContainers.filter((c) => {
      if (scopeFilters.length > 0) {
        const matchesScope =
          (scopeFilters.includes('managed') && c.managed) ||
          (scopeFilters.includes('unmanaged') && !c.managed && !c.isSystem);
        if (!matchesScope) return false;
      }
      if (!fixedNodeName && nodeOwnerFilter !== 'all') {
        if (nodeOwnerFilter.startsWith('node:') && c.nodeName !== nodeOwnerFilter.slice(5)) {
          return false;
        }
        if (nodeOwnerFilter.startsWith('owner:') && c.managedOwner !== nodeOwnerFilter.slice(6)) {
          return false;
        }
      }
      if (stateFilter !== 'all' && c.state !== stateFilter) return false;
      if (q) {
        const hay =
          `${c.name} ${c.shortId} ${c.image} ${c.nodeName} ${c.managedOwner ?? ''} ${c.planName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    visibleScopedContainers,
    fixedNodeName,
    scopeFilters,
    nodeOwnerFilter,
    stateFilter,
    searchQuery,
  ]);

  const liveDetail = detailTarget
    ? (containers.find((c) => c.id === detailTarget.id) ?? detailTarget)
    : null;

  const isRunningState = (state: ContainerItem['state']) =>
    state === 'running' || state === 'healthy' || state === 'unmanaged';

  const handleAdopt = (c: ContainerItem) => {
    adoptMutation.mutate(c.id, {
      onSuccess: () =>
        toast.push(
          'Container Adopted',
          `${c.name} is now managed by Dockhub with health monitoring and backup hooks.`,
        ),
    });
  };

  const handleLifecycle = (
    c: ContainerItem,
    action: 'start' | 'pause' | 'unpause' | 'stop' | 'restart',
  ) => {
    actionMutation.mutate(
      { id: c.id, action },
      {
        onSuccess: () => {
          const labels: Record<typeof action, string> = {
            start: 'Started',
            pause: 'Paused',
            unpause: 'Resumed',
            stop: 'Stopped',
            restart: 'Restarted',
          };
          toast.push(`Container ${labels[action]}`, `${c.name} on ${c.nodeName}.`);
        },
      },
    );
  };

  const openEditModal = (c: ContainerItem) => {
    setEditTarget(c);
    setEditName(c.name);
    setEditRestartPolicy(c.restartPolicy);
    const matchedPlan = plans.find((p) => c.planName.startsWith(p.name));
    setEditPlanId(matchedPlan?.id ?? plans[0]?.id ?? 'plan-med');
    setEditEnvText(recordToLines(c.envPreview));
    setEditLabelsText(recordToLines(c.labels));
  };

  const handleSaveEdit = () => {
    if (!editTarget || !editName.trim()) return;
    const plan = plans.find((p) => p.id === editPlanId);
    updateContainerMutation.mutate(
      {
        id: editTarget.id,
        input: {
          name: editName.trim(),
          restartPolicy: editRestartPolicy,
          plan,
          envPreview: linesToRecord(editEnvText),
          labels: linesToRecord(editLabelsText),
        },
      },
      {
        onSuccess: (updated) => {
          toast.push('Container Updated', `${updated.name} configuration saved.`);
          setEditTarget(null);
        },
      },
    );
  };

  const resolveNodeId = (nodeName: string): string =>
    nodes.find((n) => n.name === nodeName)?.id ?? '';

  const handleOpenShell = (c: ContainerItem) => {
    setShellTarget(c);
    setShellBin('/bin/sh');
  };

  const handleApplyResize = () => {
    const plan: ResourcePlanItem | undefined = plans.find((p) => p.id === selectedPlanId);
    if (!resizeTarget || !plan) return;
    resizeMutation.mutate(
      { id: resizeTarget.id, plan },
      {
        onSuccess: () => {
          toast.push(
            'Resources Updated Live',
            `${resizeTarget.name} updated to ${plan.name} (${plan.isUnlimited ? 'Unlimited' : `${plan.cpu} / ${plan.ram}`}) without restarting.`,
          );
          setResizeTarget(null);
        },
      },
    );
  };

  const renderRowActions = (c: ContainerItem) => {
    if (c.isSystem) {
      return (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="icon-sm"
            variant="outline"
            title="View detail"
            aria-label="View detail"
            onClick={() => setDetailTarget(c)}
          >
            <Eye className="size-3.5" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                title="Inspect system container"
                aria-label="Inspect system container"
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => setDetailTarget(c)}>
                  <Eye />
                  <span>View Detail</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLogsTarget(c)}>
                  <FileText />
                  <span>Stream Logs</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setInspectTarget(c)}>
                  <FileCode2 />
                  <span>Inspect JSON</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    }

    const running = isRunningState(c.state);
    const paused = c.state === 'paused';

    return (
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="icon-sm"
          variant="outline"
          title="View detail"
          aria-label="View detail"
          onClick={() => setDetailTarget(c)}
        >
          <Eye className="size-3.5" />
        </Button>

        {running ? (
          <Button
            size="icon-sm"
            variant="outline"
            title="Pause container"
            aria-label="Pause container"
            onClick={() => handleLifecycle(c, 'pause')}
          >
            <Pause className="size-3.5" />
          </Button>
        ) : paused ? (
          <Button
            size="icon-sm"
            variant="outline"
            title="Resume container"
            aria-label="Resume container"
            onClick={() => handleLifecycle(c, 'unpause')}
          >
            <Play className="size-3.5" />
          </Button>
        ) : (
          <Button
            size="icon-sm"
            variant="outline"
            title="Start container"
            aria-label="Start container"
            onClick={() => handleLifecycle(c, 'start')}
          >
            <Play className="size-3.5" />
          </Button>
        )}

        <Button
          size="icon-sm"
          variant="outline"
          title="Restart container"
          aria-label="Restart container"
          onClick={() => handleLifecycle(c, 'restart')}
        >
          <RotateCw className="size-3.5" />
        </Button>

        {!c.managed && (
          <Button size="sm" variant="default" onClick={() => handleAdopt(c)}>
            <Check data-icon="inline-start" className="size-3.5" />
            {t('actions.adopt')}
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="outline"
              title="More container actions"
              aria-label="More container actions"
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => setDetailTarget(c)}>
                <Eye />
                <span>View Detail</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openEditModal(c)}>
                <Pencil />
                <span>Edit Container</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {!running && !paused && (
                <DropdownMenuItem onClick={() => handleLifecycle(c, 'start')}>
                  <Play />
                  <span>Start</span>
                </DropdownMenuItem>
              )}
              {running && (
                <DropdownMenuItem onClick={() => handleLifecycle(c, 'pause')}>
                  <Pause />
                  <span>Pause</span>
                </DropdownMenuItem>
              )}
              {paused && (
                <DropdownMenuItem onClick={() => handleLifecycle(c, 'unpause')}>
                  <Play />
                  <span>Resume</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => handleLifecycle(c, 'restart')}>
                <RotateCw />
                <span>Restart</span>
              </DropdownMenuItem>
              {c.state !== 'stopped' && (
                <DropdownMenuItem onClick={() => handleLifecycle(c, 'stop')}>
                  <Square />
                  <span>Stop</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => setLogsTarget(c)}>
                <FileText />
                <span>Stream Logs</span>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!running} onClick={() => handleOpenShell(c)}>
                <Terminal />
                <span>Interactive Terminal</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setInspectTarget(c)}>
                <FileCode2 />
                <span>Inspect JSON</span>
              </DropdownMenuItem>
              {c.managed && (
                <DropdownMenuItem
                  onClick={() => {
                    setResizeTarget(c);
                    const match = plans.find((p) => c.planName.startsWith(p.name));
                    setSelectedPlanId(match?.id ?? plans[0]?.id ?? 'plan-med');
                  }}
                >
                  <Sliders />
                  <span>Resize Plan</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={() => setRemoveTarget(c)}>
                <Trash2 />
                <span>Delete Container</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const columns: ColumnDef<ContainerItem>[] = [
    {
      key: 'name',
      header: 'Container',
      sortValue: (c) => c.name,
      cell: (c) => (
        <button
          type="button"
          onClick={() => setDetailTarget(c)}
          className="flex max-w-[260px] flex-col text-left cursor-pointer hover:underline"
        >
          <span className="truncate font-mono text-xs font-medium text-foreground" title={c.name}>
            {c.name}
          </span>
          <span className="truncate font-mono text-[11px] text-muted-foreground" title={c.image}>
            {c.image}
          </span>
        </button>
      ),
    },
    {
      key: 'node',
      header: 'Node / Owner',
      sortValue: (c) => `${c.nodeName} ${c.managedOwner ?? ''}`,
      cell: (c) => (
        <div className="flex flex-col gap-0.5">
          <div className="font-mono text-xs text-foreground">{c.nodeName}</div>
          {c.isSystem ? (
            <Badge
              variant="outline"
              className="w-fit gap-1 border-brand/40 bg-brand/10 text-[10px] text-brand"
            >
              <Lock className="size-2.5" />
              <span>{t('containers.systemBadge')}</span>
            </Badge>
          ) : (
            <div className="text-[11px] text-muted-foreground">
              {c.managedOwner ?? 'Unmanaged container'}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'state',
      header: 'State',
      sortValue: (c) => c.state,
      cell: (c) => <StatusBadge status={c.state} />,
    },
    {
      key: 'cpu',
      header: 'CPU / RAM',
      sortValue: (c) => c.cpuPct,
      cell: (c) => (
        <div className="font-mono text-xs tabular-nums">
          <div>
            {c.cpuPct}% CPU · {c.memMb} MB RAM
          </div>
          <div className="text-muted-foreground">{c.planName}</div>
        </div>
      ),
    },
    {
      key: 'disk',
      header: 'Disk',
      hideBelowXl: true,
      sortValue: (c) => c.diskMb,
      cell: (c) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">{c.diskMb} MB</span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: renderRowActions,
    },
  ];

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    scopeFilters.length > 0 ||
    (!fixedNodeName && nodeOwnerFilter !== 'all') ||
    stateFilter !== 'all';

  return (
    <>
      <ResponsiveDataTable
        title={fixedNodeName ? `Containers on ${fixedNodeName}` : 'Cluster Containers'}
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search container name, ID, image, or server..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <MultiSelectFilter
              label="Scope"
              selected={scopeFilters}
              onChange={setScopeFilters}
              options={[
                {
                  value: 'managed',
                  label: 'Managed',
                  count: visibleScopedContainers.filter((c) => c.managed).length,
                },
                {
                  value: 'unmanaged',
                  label: 'Adoptable',
                  count: visibleScopedContainers.filter((c) => !c.managed && !c.isSystem).length,
                },
              ]}
            />

            {systemContainersCount > 0 && (
              <div className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1">
                <Switch
                  id={`show-system-containers-${fixedNodeName ?? 'all'}`}
                  checked={showSystem}
                  onCheckedChange={setShowSystem}
                />
                <Label
                  htmlFor={`show-system-containers-${fixedNodeName ?? 'all'}`}
                  className="cursor-pointer text-xs font-normal text-muted-foreground"
                >
                  {t('containers.showSystem')} ({systemContainersCount})
                </Label>
              </div>
            )}

            {!fixedNodeName && (
              <Select value={nodeOwnerFilter} onValueChange={setNodeOwnerFilter}>
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Node or Owner"
                  className="w-full sm:w-[190px]"
                >
                  <SelectValue placeholder="All Nodes & Owners" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Nodes &amp; Owners</SelectItem>
                  </SelectGroup>
                  {nodeOptions.length > 0 && (
                    <>
                      <SelectSeparator />
                      <SelectGroup>
                        <SelectLabel>Nodes</SelectLabel>
                        {nodeOptions.map((n) => (
                          <SelectItem key={`node:${n}`} value={`node:${n}`}>
                            Node: {n}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </>
                  )}
                  {ownerOptions.length > 0 && (
                    <>
                      <SelectSeparator />
                      <SelectGroup>
                        <SelectLabel>Owners</SelectLabel>
                        {ownerOptions.map((o) => (
                          <SelectItem key={`owner:${o}`} value={`owner:${o}`}>
                            Owner: {o}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </>
                  )}
                </SelectContent>
              </Select>
            )}

            <Select value={stateFilter} onValueChange={setStateFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by State"
                className="w-full capitalize sm:w-[145px]"
              >
                <SelectValue placeholder="All States" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All States</SelectItem>
                  {stateOptions.map((st) => (
                    <SelectItem key={st} value={st} className="capitalize">
                      {st}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {hasActiveFilters && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery('');
                  setScopeFilters([]);
                  setNodeOwnerFilter('all');
                  setStateFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(c) => c.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Box className="size-5" />}
            title="No containers match your filters"
            description="Try adjusting your search query, server filter, or state filter."
          />
        }
        renderMobileCard={(c) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailTarget(c)}
                className="font-mono text-xs font-semibold text-left hover:underline"
              >
                {c.name}
              </button>
              <StatusBadge status={c.state} />
            </div>
            <div className="font-mono text-xs tabular-nums text-muted-foreground">
              {c.nodeName} · {c.cpuPct}% CPU · {c.memMb} MB · Disk {c.diskMb} MB
            </div>
            <div className="pt-1">{renderRowActions(c)}</div>
          </div>
        )}
      />

      {/* Container Detail Modal */}
      <Modal
        open={liveDetail !== null}
        size="lg"
        title={`Container Detail — ${liveDetail?.name ?? ''}`}
        description={`Running on ${liveDetail?.nodeName ?? ''} · Short ID ${liveDetail?.shortId ?? ''}`}
        onClose={() => setDetailTarget(null)}
        footer={
          liveDetail && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              {liveDetail.isSystem ? (
                <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="size-3.5 text-brand" />
                  <span>{t('containers.protectedNotice')}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {isRunningState(liveDetail.state) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleLifecycle(liveDetail, 'pause')}
                    >
                      <Pause data-icon="inline-start" />
                      <span>Pause</span>
                    </Button>
                  ) : liveDetail.state === 'paused' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleLifecycle(liveDetail, 'unpause')}
                    >
                      <Play data-icon="inline-start" />
                      <span>Resume</span>
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => handleLifecycle(liveDetail, 'start')}
                    >
                      <Play data-icon="inline-start" />
                      <span>Start</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleLifecycle(liveDetail, 'restart')}
                  >
                    <RotateCw data-icon="inline-start" />
                    <span>Restart</span>
                  </Button>
                  {liveDetail.state !== 'stopped' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleLifecycle(liveDetail, 'stop')}
                    >
                      <Square data-icon="inline-start" />
                      <span>Stop</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = liveDetail;
                      setDetailTarget(null);
                      openEditModal(target);
                    }}
                  >
                    <Pencil data-icon="inline-start" />
                    <span>Edit</span>
                  </Button>
                </div>
              )}
              <Button variant="outline" onClick={() => setDetailTarget(null)}>
                Close
              </Button>
            </div>
          )
        }
      >
        {liveDetail && (
          <div className="flex flex-col gap-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Status</span>
                <div>
                  <StatusBadge status={liveDetail.state} />
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Restart Policy</span>
                <span className="font-mono font-medium">{liveDetail.restartPolicy}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Created</span>
                <span className="font-mono">{liveDetail.createdAt}</span>
              </div>
              <div className="col-span-2 flex flex-col gap-0.5 sm:col-span-3">
                <span className="text-muted-foreground">Image</span>
                <span className="font-mono text-foreground">{liveDetail.image}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">CPU / RAM</span>
                <span className="font-mono tabular-nums">
                  {liveDetail.cpuPct}% · {liveDetail.memMb} MB
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Resource Plan</span>
                <span className="font-medium">{liveDetail.planName}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Disk Footprint</span>
                <span className="font-mono tabular-nums">{liveDetail.diskMb} MB</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                <span className="font-medium text-foreground">Ports</span>
                {liveDetail.ports.length > 0 ? (
                  liveDetail.ports.map((p) => (
                    <Badge key={p} variant="secondary" className="w-fit font-mono text-[11px]">
                      {p}
                    </Badge>
                  ))
                ) : (
                  <span className="text-muted-foreground">Internal only</span>
                )}
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                <span className="font-medium text-foreground">Volumes &amp; Mounts</span>
                {liveDetail.mounts.length > 0 ? (
                  liveDetail.mounts.map((m) => (
                    <span key={m} className="truncate font-mono text-[11px] text-muted-foreground">
                      {m}
                    </span>
                  ))
                ) : (
                  <span className="text-muted-foreground">No persistent mounts</span>
                )}
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                <span className="font-medium text-foreground">Networks</span>
                <div className="flex flex-wrap gap-1">
                  {liveDetail.networks.map((n) => (
                    <Badge key={n} variant="secondary" className="font-mono text-[11px]">
                      {n}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
              <span className="font-medium text-foreground">Environment Variables (Masked)</span>
              <div className="grid grid-cols-1 gap-1 font-mono text-[11px] sm:grid-cols-2">
                {Object.entries(liveDetail.envPreview).map(([k, v]) => (
                  <div key={k} className="truncate text-muted-foreground">
                    <span className="text-foreground">{k}</span>={v}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Container Modal */}
      <Modal
        open={editTarget !== null}
        size="lg"
        title={`Edit Container — ${editTarget?.name ?? ''}`}
        description="Update container name, restart policy, resource plan, environment variables, and labels."
        onClose={() => setEditTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSaveEdit}>
              Save Changes
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="ctr-edit-name">Container Name</FieldLabel>
              <Input
                id="ctr-edit-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ctr-edit-restart">Restart Policy</FieldLabel>
              <Select
                value={editRestartPolicy}
                onValueChange={(v) => setEditRestartPolicy(v as ContainerRestartPolicy)}
              >
                <SelectTrigger id="ctr-edit-restart" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {RESTART_POLICIES.map((rp) => (
                      <SelectItem key={rp.value} value={rp.value}>
                        {rp.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="ctr-edit-plan">Resource Plan</FieldLabel>
            <Select value={editPlanId} onValueChange={setEditPlanId}>
              <SelectTrigger id="ctr-edit-plan" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {plans.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} — {p.isUnlimited ? 'Unlimited' : `${p.cpu} / ${p.ram}`}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="ctr-edit-env">Environment Variables</FieldLabel>
            <Textarea
              id="ctr-edit-env"
              rows={4}
              value={editEnvText}
              onChange={(e) => setEditEnvText(e.target.value)}
              placeholder="KEY=value"
              className="font-mono text-xs"
            />
            <FieldDescription>One KEY=VALUE pair per line.</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="ctr-edit-labels">Labels</FieldLabel>
            <Textarea
              id="ctr-edit-labels"
              rows={3}
              value={editLabelsText}
              onChange={(e) => setEditLabelsText(e.target.value)}
              placeholder="dockhub.env=production"
              className="font-mono text-xs"
            />
          </Field>
        </FieldGroup>
      </Modal>

      {/* Container Logs Modal */}
      <Modal
        open={logsTarget !== null}
        size="lg"
        title={`Runtime Logs — ${logsTarget?.name ?? ''}`}
        description={`Live logs from ${logsTarget?.nodeName ?? ''} (${logsTarget?.shortId ?? ''}). Sensitive values are masked.`}
        onClose={() => setLogsTarget(null)}
        footer={
          <Button variant="outline" onClick={() => setLogsTarget(null)}>
            Close
          </Button>
        }
      >
        {logsTarget && (
          <LiveTerminal
            kind="container_logs"
            nodeId={resolveNodeId(logsTarget.nodeName)}
            containerId={logsTarget.shortId}
            targetLabel={logsTarget.name}
            readOnly
          />
        )}
      </Modal>

      {/* Container Interactive Terminal Modal */}
      <Modal
        open={shellTarget !== null}
        size="lg"
        title={`Container Terminal — ${shellTarget?.name ?? ''}`}
        description={`Live terminal session on ${shellTarget?.nodeName ?? ''}. Activity is recorded in audit logs.`}
        onClose={() => setShellTarget(null)}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Shell:</span>
              <Select
                value={shellBin}
                onValueChange={(v) => setShellBin(v as '/bin/sh' | '/bin/bash')}
              >
                <SelectTrigger size="sm" aria-label="Shell binary" className="w-[120px] font-mono">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="/bin/sh">/bin/sh</SelectItem>
                    <SelectItem value="/bin/bash">/bin/bash</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" onClick={() => setShellTarget(null)}>
              Disconnect
            </Button>
          </div>
        }
      >
        {shellTarget && (
          <LiveTerminal
            kind="container_exec"
            nodeId={resolveNodeId(shellTarget.nodeName)}
            containerId={shellTarget.shortId}
            shell={shellBin}
            targetLabel={shellTarget.name}
          />
        )}
      </Modal>

      {/* Container Inspect Modal */}
      <Modal
        open={inspectTarget !== null}
        size="lg"
        title={`Inspect — ${inspectTarget?.name ?? ''}`}
        description="Read-only container metadata with sensitive environment values automatically masked."
        onClose={() => setInspectTarget(null)}
        footer={
          <Button variant="outline" onClick={() => setInspectTarget(null)}>
            Close
          </Button>
        }
      >
        <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">
          {JSON.stringify(
            inspectTarget
              ? {
                  id: inspectTarget.shortId,
                  name: inspectTarget.name,
                  node: inspectTarget.nodeName,
                  image: inspectTarget.image,
                  state: inspectTarget.state,
                  restartPolicy: inspectTarget.restartPolicy,
                  managedByDockhub: inspectTarget.managed,
                  owner: inspectTarget.managedOwner,
                  resources: {
                    plan: inspectTarget.planName,
                    cpuPct: inspectTarget.cpuPct,
                    memMb: inspectTarget.memMb,
                    memLimitMb: inspectTarget.memLimitMb,
                    diskMb: inspectTarget.diskMb,
                  },
                  ports: inspectTarget.ports,
                  mounts: inspectTarget.mounts,
                  networks: inspectTarget.networks,
                  envPreview: inspectTarget.envPreview,
                }
              : {},
            null,
            2,
          )}
        </pre>
      </Modal>

      {/* Resize Container Resources Modal */}
      <Modal
        open={resizeTarget !== null}
        title={`Resize Resources — ${resizeTarget?.name ?? ''}`}
        description="Updates CPU and memory limits live without restarting the container."
        onClose={() => setResizeTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setResizeTarget(null)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleApplyResize}>
              Apply Live Update
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {plans.map((plan) => (
            <button
              key={plan.id}
              type="button"
              onClick={() => setSelectedPlanId(plan.id)}
              className={cn(
                'flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors cursor-pointer',
                selectedPlanId === plan.id
                  ? 'border-brand bg-brand-soft'
                  : 'border-border bg-background hover:bg-muted',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{plan.name}</span>
                {plan.isUnlimited && <Badge variant="secondary">Unlimited</Badge>}
              </div>
              <div className="font-mono text-xs tabular-nums text-muted-foreground">
                {plan.isUnlimited
                  ? 'Unrestricted host CPU, RAM & Disk'
                  : `${plan.cpu} · ${plan.ram} · Disk ${plan.disk}`}
              </div>
            </button>
          ))}
        </div>
      </Modal>

      <ConfirmDestructiveDialog
        open={removeTarget !== null}
        title={`Delete container ${removeTarget?.name ?? ''}?`}
        description="Stops and permanently removes this container from the server. Named volumes are preserved unless deleted separately."
        confirmPhrase={removeTarget?.name ?? ''}
        confirmLabel="Delete Container"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget) {
            actionMutation.mutate({ id: removeTarget.id, action: 'remove' });
            toast.push(
              'Container Deleted',
              `${removeTarget.name} removed from ${removeTarget.nodeName}.`,
            );
          }
          setRemoveTarget(null);
        }}
      />
    </>
  );
}

export function ContainersPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('pages.containers.title')} subtitle={t('pages.containers.subtitle')} />
      <ContainersTable />
    </>
  );
}
