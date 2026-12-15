import {
  Background,
  BackgroundVariant,
  type Edge,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ApplicationItem, DomainItem, NodeItem, ProjectItem } from '@/api/types';
import { EmptyState } from '@/components/patterns/States';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import {
  Activity,
  Cpu,
  Database,
  Gauge,
  Globe,
  Info,
  Layers,
  Lock,
  Plus,
  Rocket,
  Server,
  Shield,
  Waypoints,
} from 'lucide-react';
import { useMemo } from 'react';

interface ZoneGroupData extends Record<string, unknown> {
  label: string;
  sublabel?: string;
  infoTooltip?: string;
  width: number;
  height: number;
}

interface EdgeNetworkData extends Record<string, unknown> {
  active: boolean;
}

interface AppNodeData extends Record<string, unknown> {
  app: ApplicationItem;
  appDomains: string[];
  onOpen: () => void;
}

type StatusTone = 'success' | 'warning' | 'danger' | 'neutral';

function resolveAppStatus(status: ApplicationItem['status']): {
  tone: StatusTone;
  label: string;
} {
  switch (status) {
    case 'running':
    case 'healthy':
    case 'active':
    case 'online':
      return { tone: 'success', label: 'Running' };
    case 'deploying':
      return { tone: 'warning', label: 'Deploying' };
    case 'building':
      return { tone: 'warning', label: 'Building' };
    case 'degraded':
      return { tone: 'warning', label: 'Degraded' };
    case 'failed':
    case 'error':
      return { tone: 'danger', label: 'Failed' };
    case 'stopped':
    case 'paused':
      return { tone: 'neutral', label: status === 'paused' ? 'Paused' : 'Stopped' };
    default:
      return { tone: 'neutral', label: 'Pending' };
  }
}

function StatusDot({ tone, label }: { tone: StatusTone; label: string }) {
  const dotClass =
    tone === 'success'
      ? 'bg-status-success'
      : tone === 'warning'
        ? 'bg-status-warning'
        : tone === 'danger'
          ? 'bg-status-danger'
          : 'bg-muted-foreground/50';
  const textClass =
    tone === 'success'
      ? 'text-status-success'
      : tone === 'warning'
        ? 'text-status-warning'
        : tone === 'danger'
          ? 'text-status-danger'
          : 'text-muted-foreground';

  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', textClass)}>
      <span className={cn('size-1.5 rounded-full', dotClass)} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function ZoneGroupNode({ data }: NodeProps<Node<ZoneGroupData>>) {
  return (
    <div
      style={{ width: data.width, height: data.height }}
      className="pointer-events-none rounded-2xl border border-border/60 bg-muted/55 p-3.5 dark:bg-muted/30"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1.5 truncate text-xs font-medium text-muted-foreground">
          <span className="truncate">{data.label}</span>
          {data.sublabel && (
            <span className="font-mono text-[11px] opacity-75">· {data.sublabel}</span>
          )}
        </div>
        {data.infoTooltip && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="pointer-events-auto text-muted-foreground/70 transition-colors hover:text-foreground"
                aria-label="Zone details"
              >
                <Info className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs">
              {data.infoTooltip}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function EdgeNetworkNode({ data }: NodeProps<Node<EdgeNetworkData>>) {
  const statusTone: StatusTone = data.active ? 'success' : 'neutral';
  const sslLabel = data.active ? 'Enabled' : 'Pending';
  return (
    <div className="w-[260px] rounded-xl border border-border bg-card text-card-foreground shadow-xs">
      <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
        <Waypoints className="size-4 text-muted-foreground" />
        <span className="text-[13px] font-semibold">Dockhub Edge</span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 py-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Shield className="size-3.5" />
            <span>Wildcard SSL</span>
          </span>
          <StatusDot tone={statusTone} label={sslLabel} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Lock className="size-3.5" />
            <span>HTTPS Redirect</span>
          </span>
          <StatusDot tone={statusTone} label={sslLabel} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Gauge className="size-3.5" />
            <span>Rate Limiting</span>
          </span>
          <StatusDot tone={statusTone} label={sslLabel} />
        </div>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!pointer-events-none !size-2 !border-0 !bg-transparent !opacity-0"
      />
    </div>
  );
}

function AppClusterNode({ data }: NodeProps<Node<AppNodeData>>) {
  const { app, appDomains, onOpen } = data;
  const primaryProc = app.processes[0];
  const totalReplicas = app.processes.reduce((sum, p) => sum + p.replicas, 0);
  const { tone: statusTone, label: statusLabel } = resolveAppStatus(app.status);
  const primaryDomain = appDomains[0] ?? null;
  const extraDomainCount = Math.max(0, appDomains.length - 1);

  const runtimeLabel =
    app.buildType === 'laravel_preset'
      ? 'Laravel'
      : app.buildType === 'railpack'
        ? 'Auto-detected'
        : app.buildType === 'dockerfile'
          ? 'Dockerfile'
          : app.buildType === 'compose'
            ? 'Compose'
            : 'Prebuilt Image';

  const headerTag =
    app.sourceType === 'git'
      ? app.branch || 'main'
      : app.sourceType === 'image'
        ? 'Image'
        : 'Compose';

  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-[272px] cursor-pointer rounded-xl border border-border bg-card text-left text-card-foreground shadow-xs transition-all hover:border-brand/60 hover:ring-2 hover:ring-brand/15"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Server className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-semibold">{app.name}</span>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{headerTag}</span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 py-3 text-xs">
        {primaryDomain && (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
              <Globe className="size-3.5" />
              <span>Domain</span>
            </span>
            <span
              className="flex min-w-0 items-center gap-1 font-mono text-[11px] font-medium text-brand"
              title={appDomains.join(', ')}
            >
              <span className="truncate">{primaryDomain}</span>
              {extraDomainCount > 0 && (
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  +{extraDomainCount}
                </span>
              )}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Cpu className="size-3.5" />
            <span>Compute</span>
          </span>
          <span className="truncate font-mono text-[11px] font-medium tabular-nums text-foreground">
            {primaryProc?.planName ?? 'Standard'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Layers className="size-3.5" />
            <span>Runtime</span>
          </span>
          <span className="truncate text-foreground">
            {runtimeLabel}
            {totalReplicas > 0
              ? ` · ${totalReplicas} ${totalReplicas === 1 ? 'replica' : 'replicas'}`
              : ''}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Activity className="size-3.5" />
            <span>Status</span>
          </span>
          <StatusDot tone={statusTone} label={statusLabel} />
        </div>
      </div>
      <Handle
        type="target"
        position={Position.Left}
        className="!pointer-events-none !size-2 !border-0 !bg-transparent !opacity-0"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!pointer-events-none !size-2 !border-0 !bg-transparent !opacity-0"
      />
    </button>
  );
}

function ComposeAppNode({ data }: NodeProps<Node<AppNodeData>>) {
  const { app, appDomains, onOpen } = data;
  const serviceNames = app.services?.map((s) => s.name).join(' · ') || 'compose';
  const { tone: statusTone, label: statusLabel } = resolveAppStatus(app.status);
  const primaryDomain = appDomains[0] ?? null;
  const extraDomainCount = Math.max(0, appDomains.length - 1);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-[272px] cursor-pointer rounded-xl border border-border bg-card text-left text-card-foreground shadow-xs transition-all hover:border-brand/60 hover:ring-2 hover:ring-brand/15"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Database className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-semibold">{app.name}</span>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">Compose</span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 py-3 text-xs">
        {primaryDomain && (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
              <Globe className="size-3.5" />
              <span>Domain</span>
            </span>
            <span
              className="flex min-w-0 items-center gap-1 font-mono text-[11px] font-medium text-brand"
              title={appDomains.join(', ')}
            >
              <span className="truncate">{primaryDomain}</span>
              {extraDomainCount > 0 && (
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  +{extraDomainCount}
                </span>
              )}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Layers className="size-3.5" />
            <span>Services</span>
          </span>
          <span className="truncate font-mono text-[11px] text-foreground">{serviceNames}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Layers className="size-3.5" />
            <span>Runtime</span>
          </span>
          <span className="truncate text-foreground">Compose Stack</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-2 text-muted-foreground">
            <Activity className="size-3.5" />
            <span>Status</span>
          </span>
          <StatusDot tone={statusTone} label={statusLabel} />
        </div>
      </div>
      <Handle
        type="target"
        position={Position.Left}
        className="!pointer-events-none !size-2 !border-0 !bg-transparent !opacity-0"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!pointer-events-none !size-2 !border-0 !bg-transparent !opacity-0"
      />
    </button>
  );
}

const NODE_TYPES = {
  zoneGroup: ZoneGroupNode,
  edgeNetwork: EdgeNetworkNode,
  appCluster: AppClusterNode,
  composeApp: ComposeAppNode,
} as const;

interface ProjectCanvasProps {
  project: ProjectItem;
  envName: string;
  apps: ApplicationItem[];
  nodes: NodeItem[];
  domains: DomainItem[];
  domainCount?: number;
  onOpenApp: (app: ApplicationItem) => void;
  onNewApplication: () => void;
  onManageDomains?: () => void;
}

function CanvasInner({
  project,
  envName,
  apps,
  nodes,
  domains,
  onOpenApp,
  onNewApplication,
}: ProjectCanvasProps) {
  const { flowNodes, flowEdges } = useMemo(() => {
    const builtNodes: Node[] = [];
    const builtEdges: Edge[] = [];
    const hasWorkloads = apps.length > 0;

    const domainsByApp = new Map<string, string[]>();
    for (const d of domains) {
      if (!d.appId || !d.hostname) continue;
      const list = domainsByApp.get(d.appId) ?? [];
      if (!list.includes(d.hostname)) {
        list.push(d.hostname);
      }
      domainsByApp.set(d.appId, list);
    }

    const resolveAppDomains = (app: ApplicationItem): string[] => {
      const matched = domainsByApp.get(app.id) ?? [];
      if (matched.length > 0) return matched;
      if (app.hostname?.trim()) return [app.hostname.trim()];
      return [];
    };

    const netZoneX = 24;
    const netZoneY = 24;
    builtNodes.push({
      id: 'zone-network',
      type: 'zoneGroup',
      position: { x: netZoneX, y: netZoneY },
      draggable: false,
      selectable: false,
      zIndex: 0,
      data: {
        label: 'Network',
        infoTooltip: `Public routing, automatic wildcard SSL, and HTTPS edge protection for ${project.name} (${envName}).`,
        width: 288,
        height: 196,
      } satisfies ZoneGroupData,
    });

    builtNodes.push({
      id: 'card-edge-network',
      type: 'edgeNetwork',
      position: { x: netZoneX + 14, y: netZoneY + 38 },
      draggable: false,
      selectable: false,
      zIndex: 10,
      data: { active: hasWorkloads } satisfies EdgeNetworkData,
    });

    const serverOrder: string[] = [];
    const byServer = new Map<string, ApplicationItem[]>();

    for (const app of apps) {
      if (!byServer.has(app.nodeName)) {
        serverOrder.push(app.nodeName);
        byServer.set(app.nodeName, []);
      }
      byServer.get(app.nodeName)?.push(app);
    }

    const edgeStyle = { stroke: 'var(--border)', strokeWidth: 1.5 };
    let cursorX = 356;
    let previousGroupAnchors: string[] = ['card-edge-network'];

    for (let sIdx = 0; sIdx < serverOrder.length; sIdx++) {
      const serverName = serverOrder[sIdx];
      if (!serverName) continue;
      const serverApps = byServer.get(serverName) ?? [];
      if (serverApps.length === 0) continue;

      const nodeMeta = nodes.find((n) => n.name === serverName);
      const cardGap = 14;
      const cardHeights = serverApps.map((app) => (resolveAppDomains(app).length > 0 ? 168 : 142));
      const totalCardsHeight = cardHeights.reduce((sum, h) => sum + h, 0);
      const zoneHeight = 38 + totalCardsHeight + Math.max(0, serverApps.length - 1) * cardGap + 14;

      builtNodes.push({
        id: `zone-server-${serverName}`,
        type: 'zoneGroup',
        position: { x: cursorX, y: netZoneY },
        draggable: false,
        selectable: false,
        zIndex: 0,
        data: {
          label: serverName,
          sublabel: nodeMeta?.privateIp,
          width: 300,
          height: zoneHeight,
        } satisfies ZoneGroupData,
      });

      const currentCardIds: string[] = [];
      let cardY = netZoneY + 38;

      for (let i = 0; i < serverApps.length; i++) {
        const app = serverApps[i];
        if (!app) continue;
        const appDomains = resolveAppDomains(app);
        const cardH = cardHeights[i] ?? 142;

        builtNodes.push({
          id: app.id,
          type: app.sourceType === 'compose' ? 'composeApp' : 'appCluster',
          position: { x: cursorX + 14, y: cardY },
          draggable: false,
          zIndex: 10,
          data: {
            app,
            appDomains,
            onOpen: () => onOpenApp(app),
          } satisfies AppNodeData,
        });
        currentCardIds.push(app.id);
        cardY += cardH + cardGap;
      }

      const primaryTarget = currentCardIds[0];
      if (primaryTarget) {
        for (const src of previousGroupAnchors) {
          builtEdges.push({
            id: `e-${src}-${primaryTarget}`,
            source: src,
            target: primaryTarget,
            type: 'smoothstep',
            style: edgeStyle,
          });
        }
        if (sIdx === 0) {
          for (const extraTarget of currentCardIds.slice(1)) {
            builtEdges.push({
              id: `e-card-edge-network-${extraTarget}`,
              source: 'card-edge-network',
              target: extraTarget,
              type: 'smoothstep',
              style: edgeStyle,
            });
          }
        }
      }

      previousGroupAnchors = currentCardIds[0] ? [currentCardIds[0]] : [];
      cursorX += 344;
    }

    return { flowNodes: builtNodes, flowEdges: builtEdges };
  }, [project.name, envName, apps, nodes, domains, onOpenApp]);

  if (apps.length === 0) {
    return (
      <EmptyState
        icon={<Rocket className="size-5" />}
        title={`No applications in ${envName} yet`}
        description="Create your first application from a Git repository, Docker Compose YAML, or prebuilt container image."
        action={
          <Button variant="default" onClick={onNewApplication}>
            <Plus data-icon="inline-start" />
            <span>New Application</span>
          </Button>
        }
      />
    );
  }

  return (
    <div className="relative hidden h-[480px] w-full overflow-hidden rounded-xl border border-border bg-background md:block lg:h-[520px]">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.16, maxZoom: 1 }}
        minZoom={0.5}
        maxZoom={1.4}
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--canvas-dot)" />
      </ReactFlow>
    </div>
  );
}

export function ProjectCanvas(props: ProjectCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
