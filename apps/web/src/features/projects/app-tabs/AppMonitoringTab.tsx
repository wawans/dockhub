import { useAlertRules, useAuditLogs, useContainers, useMetrics, useNodes } from '@/api/queries';
import type { ApplicationItem, AuditLogItem } from '@/api/types';
import { MetricCard } from '@/components/patterns/MetricCard';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Activity, Bell, HeartPulse, History } from 'lucide-react';
import { useMemo, useState } from 'react';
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

export type AppMonitoringSubTab = 'metrics' | 'health' | 'alerts' | 'events';

interface AppMonitoringTabProps {
  app: ApplicationItem;
  subTab: AppMonitoringSubTab;
}

function formatEventActionLabel(action: string): string {
  const map: Record<string, string> = {
    'deployments.triggered': 'Deployment Triggered',
    'deployments.pinned': 'Release Pinned',
    'deployments.unpinned': 'Release Unpinned',
    'deployments.rolled_back': 'Release Rolled Back',
    'domains.created': 'Domain Added',
    'domains.updated': 'Domain Updated',
    'domains.deleted': 'Domain Removed',
    'applications.created': 'Application Created',
    'applications.updated': 'Application Updated',
    'applications.deleted': 'Application Deleted',
    'applications.deploy_hook_regenerated': 'Deploy Hook Rotated',
  };
  return map[action] ?? action.replace(/[._]/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatEventTime(raw: string): string {
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleString();
}

export function AppMonitoringTab({ app, subTab }: AppMonitoringTabProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [range, setRange] = useState<'1h' | '24h' | '7d'>('1h');
  const [mutedIds, setMutedIds] = useState<string[]>([]);

  const { data: nodes = [] } = useNodes();
  const { data: allContainers = [] } = useContainers();
  const { data: alertRules = [] } = useAlertRules();
  const { data: auditLogs = [] } = useAuditLogs({ applicationId: app.id });

  const resolvedNodeId = useMemo(
    () => app.nodeId ?? nodes.find((n) => n.name === app.nodeName)?.id,
    [app.nodeId, app.nodeName, nodes],
  );
  const { data: metrics = [] } = useMetrics(range, resolvedNodeId);

  const appContainers = useMemo(() => {
    const allowed = new Set(app.containerNames);
    if (allowed.size === 0) return [];
    return allContainers.filter((c) => allowed.has(c.name));
  }, [allContainers, app.containerNames]);

  const runningContainers = useMemo(
    () => appContainers.filter((c) => c.state === 'running'),
    [appContainers],
  );

  const unhealthyContainers = useMemo(
    () =>
      appContainers.filter(
        (c) =>
          c.state === 'restarting' ||
          c.state === 'unhealthy' ||
          c.state === 'failed' ||
          c.state === 'stopped',
      ),
    [appContainers],
  );

  if (subTab === 'metrics') {
    const totalCpu = Number(appContainers.reduce((sum, c) => sum + c.cpuPct, 0).toFixed(1));
    const hasUnlimitedCpu =
      app.processes.length === 0 ||
      app.processes.some(
        (p) =>
          p.cpuLimitMillicores === null ||
          p.cpuLimitMillicores === undefined ||
          p.cpuLimitMillicores <= 0,
      );
    const totalCpuLimitMillicores = hasUnlimitedCpu
      ? 0
      : app.processes.reduce(
          (sum, p) => sum + (p.cpuLimitMillicores ?? 0) * Math.max(1, p.replicas),
          0,
        );
    const cpuLimitLabel =
      totalCpuLimitMillicores > 0
        ? `Limit: ${(totalCpuLimitMillicores / 1000).toFixed(totalCpuLimitMillicores % 1000 === 0 ? 1 : 2)} vCPU`
        : 'Limit: Unlimited';
    const cpuBarPct =
      totalCpuLimitMillicores > 0
        ? Math.min(100, Math.round((totalCpu / ((totalCpuLimitMillicores / 1000) * 100)) * 100))
        : Math.min(100, Math.round(totalCpu));

    const totalRam = appContainers.reduce((sum, c) => sum + c.memMb, 0);
    const totalRamLimit =
      appContainers.reduce((sum, c) => sum + c.memLimitMb, 0) ||
      app.processes.reduce((sum, p) => sum + p.ramLimitMb, 0) ||
      0;
    const ramPct =
      totalRamLimit > 0 ? Math.min(100, Math.round((totalRam / totalRamLimit) * 100)) : 0;

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Container CPU"
            value={appContainers.length > 0 ? `${totalCpu.toFixed(1)}%` : '—'}
            meta={cpuLimitLabel}
            percent={cpuBarPct}
          />
          <MetricCard
            label="Container Memory"
            value={appContainers.length > 0 ? `${totalRam} MB` : '—'}
            meta={totalRamLimit > 0 ? `Limit: ${totalRamLimit} MB` : 'Unlimited'}
            percent={ramPct}
            tone={ramPct > 85 ? 'warning' : 'success'}
          />
          <MetricCard
            label="Active Containers"
            value={`${runningContainers.length} / ${appContainers.length}`}
            meta={app.sourceType === 'compose' ? 'Compose services' : 'Managed processes'}
            percent={
              appContainers.length > 0
                ? Math.round((runningContainers.length / appContainers.length) * 100)
                : 0
            }
            tone={runningContainers.length > 0 ? 'success' : 'warning'}
          />
          <MetricCard
            label="Unhealthy / Exited"
            value={String(unhealthyContainers.length)}
            meta={
              unhealthyContainers.length === 0
                ? 'Zero unhealthy containers'
                : `${unhealthyContainers.length} need attention`
            }
            percent={unhealthyContainers.length > 0 ? 100 : 0}
            tone={unhealthyContainers.length > 0 ? 'destructive' : 'success'}
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Activity className="size-4 text-brand" />
              <span>Host Telemetry — {app.nodeName}</span>
            </CardTitle>
            <CardDescription>
              Live CPU and memory telemetry on {app.nodeName} hosting {app.name} (updated every
              15s).
            </CardDescription>
            <CardAction className="flex flex-wrap items-center gap-2">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={range}
                onValueChange={(v) => {
                  if (v === '1h' || v === '24h' || v === '7d') setRange(v);
                }}
              >
                <ToggleGroupItem value="1h" className="font-mono text-xs">
                  1h
                </ToggleGroupItem>
                <ToggleGroupItem value="24h" className="font-mono text-xs">
                  24h
                </ToggleGroupItem>
                <ToggleGroupItem value="7d" className="font-mono text-xs">
                  7d
                </ToggleGroupItem>
              </ToggleGroup>
            </CardAction>
          </CardHeader>
          <CardContent>
            {metrics.length === 0 ? (
              <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                Waiting for live telemetry from {app.nodeName}...
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metrics} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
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
                      name="Host CPU %"
                      stroke="var(--chart-2)"
                      fill="var(--accent-brand-soft)"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="ramPct"
                      name="Host RAM %"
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
      </div>
    );
  }

  if (subTab === 'health') {
    const checkPath = app.advanced.healthCheckPath.trim();
    const healthCheckMeta = checkPath
      ? t('apps.healthCheck.pathMeta', { path: checkPath })
      : t('apps.healthCheck.tcpPortMeta');

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <MetricCard
            label="Application Status"
            value={app.status === 'running' ? 'Running' : app.status}
            meta={
              app.boundEndpoint !== 'pending'
                ? `Upstream: ${app.boundEndpoint}`
                : 'Awaiting container port binding'
            }
            percent={app.status === 'running' ? 100 : 0}
            tone={app.status === 'running' ? 'success' : 'warning'}
          />
          <MetricCard
            label="Healthy Containers"
            value={`${runningContainers.length} / ${appContainers.length}`}
            meta={healthCheckMeta}
            percent={
              appContainers.length > 0
                ? Math.round((runningContainers.length / appContainers.length) * 100)
                : 0
            }
            tone={runningContainers.length > 0 ? 'success' : 'warning'}
          />
          <MetricCard
            label="Probe Policy"
            value={`${app.advanced.healthCheckIntervalSec}s`}
            meta={`Timeout ${app.advanced.healthCheckTimeoutSec}s · Retries ${app.advanced.healthCheckRetries}`}
            percent={100}
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <HeartPulse className="size-4 text-brand" />
              <span>Live Container Health Status</span>
            </CardTitle>
            <CardDescription>
              Real Docker state reported by the worker agent on {app.nodeName}.
            </CardDescription>
            <CardAction>
              <StatusBadge
                status={
                  runningContainers.length > 0 && unhealthyContainers.length === 0
                    ? 'healthy'
                    : appContainers.length === 0
                      ? 'pending'
                      : 'degraded'
                }
                label={
                  runningContainers.length > 0 && unhealthyContainers.length === 0
                    ? 'Healthy'
                    : appContainers.length === 0
                      ? 'Not Deployed'
                      : 'Degraded'
                }
              />
            </CardAction>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {appContainers.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No containers detected yet. Deploy {app.name} to monitor live container health.
              </p>
            ) : (
              appContainers.map((ctr) => (
                <div
                  key={ctr.id}
                  className="flex flex-col gap-1 py-2.5 text-xs first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      status={ctr.state === 'running' ? 'healthy' : 'failed'}
                      label={ctr.state}
                    />
                    <span className="font-mono font-medium text-foreground">{ctr.name}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-muted-foreground tabular-nums">
                    <span>CPU {ctr.cpuPct.toFixed(1)}%</span>
                    <span>RAM {ctr.memMb} MB</span>
                    <span>{ctr.nodeName}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (subTab === 'alerts') {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Bell className="size-4 text-brand" />
            <span>Application Alert Rules</span>
          </CardTitle>
          <CardDescription>
            Alerts triggered by {app.name} are delivered to your workspace notification channels
            configured in Settings → SMTP.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {alertRules.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No alert rules configured yet.
            </p>
          ) : (
            alertRules.map((rule) => {
              const active = rule.enabled && !mutedIds.includes(rule.id);
              return (
                <div
                  key={rule.id}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{rule.rule}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      Channels: {rule.channels} · Cooldown: {rule.cooldown}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={active ? 'secondary' : 'outline'} className="text-[11px]">
                      {active ? 'Active' : 'Muted'}
                    </Badge>
                    <Switch
                      checked={active}
                      aria-label={`Toggle ${rule.rule}`}
                      onCheckedChange={(checked) => {
                        setMutedIds((prev) =>
                          checked ? prev.filter((id) => id !== rule.id) : [...prev, rule.id],
                        );
                        toast.push(
                          checked ? 'Alert Rule Active' : 'Alert Rule Muted for App',
                          `${rule.rule} (${app.name})`,
                          'info',
                        );
                      }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    );
  }

  const eventCols: ColumnDef<AuditLogItem>[] = [
    {
      key: 'action',
      header: 'Event',
      sortValue: (a) => a.action,
      cell: (a) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium text-foreground">
            {formatEventActionLabel(a.action)}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">{a.action}</span>
        </div>
      ),
    },
    {
      key: 'target',
      header: 'Details',
      sortValue: (a) => a.target,
      cell: (a) => <span className="text-xs text-foreground">{a.target}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      sortValue: (a) => a.actor,
      cell: (a) => <span className="text-xs">{a.actor}</span>,
    },
    {
      key: 'time',
      header: 'Time',
      hideBelowXl: true,
      sortValue: (a) => a.createdAt,
      cell: (a) => (
        <span className="font-mono text-xs text-muted-foreground" title={a.createdAt}>
          {formatEventTime(a.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <ResponsiveDataTable
      title={`Events & Activity (${app.name})`}
      headerAction={
        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
          <History className="size-3" />
          <span>Application Scope</span>
        </Badge>
      }
      rows={auditLogs}
      rowKey={(e) => e.id}
      columns={eventCols}
      emptyState={
        <EmptyState
          icon={<History className="size-5" />}
          title={`No events recorded for ${app.name} yet`}
          description="Deployments, configuration changes, and domain updates for this application will appear here."
        />
      }
      renderMobileCard={(e) => (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs font-medium">{e.action}</span>
          <span className="text-xs text-muted-foreground">{e.target}</span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {e.actor} · {e.createdAt}
          </span>
        </div>
      )}
    />
  );
}
