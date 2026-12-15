import {
  useBackupPolicies,
  useClusterDomains,
  useDeployments,
  useMetrics,
  useNodes,
} from '@/api/queries';
import type { AppRouteId } from '@/components/patterns/AppShell';
import { MetricCard } from '@/components/patterns/MetricCard';
import { PageHeader } from '@/components/patterns/PageHeader';
import { StatusBadge } from '@/components/patterns/StatusBadge';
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
import { ArrowRight, DatabaseBackup, Globe } from 'lucide-react';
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

export function DashboardPage({ onNavigate }: { onNavigate: (route: AppRouteId) => void }) {
  const { t } = useTranslation();
  const { data: nodes = [] } = useNodes();
  const { data: deployments = [] } = useDeployments();
  const { data: backups = [] } = useBackupPolicies();
  const { data: clusterDomains = [] } = useClusterDomains();
  const { data: metrics = [] } = useMetrics('24h');

  const onlineNodes = nodes.filter((n) => n.status === 'online');
  const runtimeCount = nodes.filter((n) => n.roles.includes('runtime')).length;
  const builderCount = nodes.filter((n) => n.roles.includes('builder')).length;
  const onlinePct = nodes.length > 0 ? Math.round((onlineNodes.length / nodes.length) * 100) : 0;

  const avgCpuPct =
    nodes.length > 0
      ? Number((nodes.reduce((sum, n) => sum + n.cpuPct, 0) / nodes.length).toFixed(1))
      : 0;
  const totalRamUsedGb = Number(nodes.reduce((sum, n) => sum + n.ramUsedGb, 0).toFixed(1));
  const totalRamTotalGb = Number(nodes.reduce((sum, n) => sum + n.ramTotalGb, 0).toFixed(1));
  const ramPct =
    totalRamTotalGb > 0 ? Math.min(100, Math.round((totalRamUsedGb / totalRamTotalGb) * 100)) : 0;

  const avgDiskPct =
    nodes.length > 0
      ? Math.round(nodes.reduce((sum, n) => sum + n.diskUsedPct, 0) / nodes.length)
      : 0;
  const avgPruneThreshold =
    nodes.length > 0
      ? Math.round(nodes.reduce((sum, n) => sum + n.diskCleanupThresholdPct, 0) / nodes.length)
      : 85;

  const primaryWildcard =
    clusterDomains.find((cd) => cd.isDefault && cd.isWildcard) ??
    clusterDomains.find((cd) => cd.isWildcard) ??
    clusterDomains[0] ??
    null;

  const enabledBackups = backups.filter((b) => b.isEnabled);
  const failedBackups = enabledBackups.filter((b) => b.lastStatus === 'failed');

  return (
    <>
      <PageHeader
        title={t('pages.dashboard.title')}
        subtitle={t('pages.dashboard.subtitle')}
        actions={
          <Button variant="default" onClick={() => onNavigate('projects')}>
            <span>Go to Projects</span>
            <ArrowRight data-icon="inline-end" />
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-4">
        <MetricCard
          label="Nodes Online"
          value={`${onlineNodes.length} / ${nodes.length}`}
          meta={
            nodes.length > 0
              ? `${runtimeCount} runtime · ${builderCount} builder`
              : 'No servers enrolled yet'
          }
          percent={onlinePct}
          tone={nodes.length > 0 && onlineNodes.length === nodes.length ? 'success' : 'warning'}
        />
        <MetricCard
          label="Cluster CPU"
          value={nodes.length > 0 ? `${avgCpuPct.toFixed(1)}%` : '—'}
          meta={
            nodes.length > 0
              ? `Avg across ${nodes.length} ${nodes.length === 1 ? 'server' : 'servers'}`
              : 'Waiting for telemetry'
          }
          percent={Math.round(avgCpuPct)}
          tone={avgCpuPct > 85 ? 'destructive' : avgCpuPct > 70 ? 'warning' : 'brand'}
        />
        <MetricCard
          label="Cluster RAM"
          value={totalRamTotalGb > 0 ? `${totalRamUsedGb.toFixed(1)} GB` : '—'}
          meta={
            totalRamTotalGb > 0
              ? `of ${totalRamTotalGb.toFixed(1)} GB (${ramPct}%)`
              : 'No memory data yet'
          }
          percent={ramPct}
          tone={ramPct > 85 ? 'warning' : 'brand'}
        />
        <MetricCard
          label="Avg Disk Usage"
          value={nodes.length > 0 ? `${avgDiskPct}%` : '—'}
          meta={`Auto-prune threshold ${avgPruneThreshold}%`}
          percent={avgDiskPct}
          tone={avgDiskPct > 85 ? 'destructive' : avgDiskPct > 70 ? 'warning' : 'success'}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Cluster CPU &amp; Memory Trend (24h)</CardTitle>
          <CardDescription>Live cluster usage updated every 15 seconds</CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('monitoring')}>
              <span>Open Monitoring</span>
              <ArrowRight data-icon="inline-end" />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {metrics.length === 0 ? (
            <div className="flex h-52 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
              Waiting for live host telemetry samples...
            </div>
          ) : (
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metrics} margin={{ top: 6, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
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

      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent Deployments</CardTitle>
            <CardDescription>Zero-downtime rollouts with image retention active</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => onNavigate('deployments')}>
                <span>View all</span>
                <ArrowRight data-icon="inline-end" />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {deployments.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No deployments yet. Create an application in Projects to roll out your first build.
              </p>
            ) : (
              deployments.slice(0, 6).map((dep) => (
                <div
                  key={dep.id}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{dep.appName}</span>
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {dep.commitSha}
                      </Badge>
                      <StatusBadge status={dep.status} />
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{dep.commitMessage}</p>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-muted-foreground">
                    <span>
                      {dep.buildNode} → {dep.targetNode}
                    </span>
                    <span>{dep.duration}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Mesh Server Pool</CardTitle>
              <CardAction>
                <Button variant="ghost" size="sm" onClick={() => onNavigate('nodes')}>
                  Manage
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5">
              {nodes.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">No servers connected yet.</p>
              ) : (
                nodes.map((node) => (
                  <div
                    key={node.id}
                    className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{node.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {node.privateIp} · {node.meshProvider}
                      </div>
                    </div>
                    <StatusBadge status={node.status} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Quick Health</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Globe className="size-3.5" />
                  {primaryWildcard
                    ? `Wildcard ${primaryWildcard.isWildcard ? '*.' : ''}${primaryWildcard.baseDomain}`
                    : 'Wildcard Domain'}
                </span>
                {primaryWildcard ? (
                  <StatusBadge
                    status={primaryWildcard.sslStatus === 'active' ? 'ssl_active' : 'pending'}
                    label={primaryWildcard.sslStatus === 'active' ? 'SSL Active' : 'Pending'}
                  />
                ) : (
                  <StatusBadge status="stopped" label="Not Configured" />
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <DatabaseBackup className="size-3.5" /> Backups ({backups.length}{' '}
                  {backups.length === 1 ? 'policy' : 'policies'})
                </span>
                {backups.length === 0 ? (
                  <StatusBadge status="stopped" label="None" />
                ) : failedBackups.length > 0 ? (
                  <StatusBadge status="failed" label={`${failedBackups.length} Failed`} />
                ) : (
                  <StatusBadge status="completed" label={`${enabledBackups.length} Active`} />
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
