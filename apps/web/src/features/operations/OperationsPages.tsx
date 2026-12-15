import {
  useAlertRules,
  useAuditLogs,
  useContainers,
  useCreateScheduledTask,
  useDeleteScheduledTask,
  useMetrics,
  useScheduledTasks,
  useSystemVersion,
  useUpdateScheduledTask,
} from '@/api/queries';
import type { AuditLogItem, ScheduledTaskItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { CronScheduleInput } from '@/components/patterns/CronScheduleInput';
import { MetricCard } from '@/components/patterns/MetricCard';
import { Modal } from '@/components/patterns/ModalDialog';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { StatusBadge } from '@/components/patterns/StatusBadge';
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { describeCron, parseCronExpression } from '@/lib/cron';
import { Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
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

const EXECUTION_MODE_LABELS: Record<ScheduledTaskItem['mode'], string> = {
  docker_exec: 'Active Container',
  ephemeral_container: 'Ephemeral Job',
};

export function SchedulerPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: tasks = [] } = useScheduledTasks();
  const { data: sysVer } = useSystemVersion();
  const timezone = sysVer?.timezone || 'UTC';
  const createTask = useCreateScheduledTask();
  const updateTask = useUpdateScheduledTask();
  const deleteTask = useDeleteScheduledTask();

  const [tab, setTab] = useState<'app' | 'system'>('app');
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'docker_exec' | 'ephemeral_container'>(
    'all',
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'paused'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledTaskItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScheduledTaskItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [taskName, setTaskName] = useState('');
  const [targetRef, setTargetRef] = useState('');
  const [cronExpr, setCronExpr] = useState('0 * * * *');
  const [command, setCommand] = useState('php artisan schedule:run');
  const [mode, setMode] = useState<'docker_exec' | 'ephemeral_container'>('docker_exec');
  const [isEnabled, setIsEnabled] = useState(true);

  const openCreate = () => {
    setEditing(null);
    setTaskName('');
    setTargetRef('');
    setCronExpr('0 * * * *');
    setCommand('php artisan schedule:run');
    setMode('docker_exec');
    setIsEnabled(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (task: ScheduledTaskItem) => {
    setEditing(task);
    setTaskName(task.name);
    setTargetRef(task.target);
    setCronExpr(task.cron);
    setCommand(task.command);
    setMode(task.mode);
    setIsEnabled(task.isEnabled);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!taskName.trim() || !cronExpr.trim() || !command.trim()) {
      setFormError('Task name, cron expression, and command are required.');
      return;
    }
    const parsed = parseCronExpression(cronExpr);
    if (!parsed.valid) {
      setFormError(parsed.error ?? 'Invalid cron expression.');
      return;
    }
    setFormError(null);
    const payload = {
      name: taskName.trim(),
      target: targetRef.trim() || 'Default target',
      cron: cronExpr.trim(),
      command: command.trim(),
      mode,
      isEnabled,
    };

    if (editing) {
      updateTask.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: (updated) => {
            toast.push('Scheduled Task Updated', `${updated.name} (${updated.cron})`);
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createTask.mutate(payload, {
      onSuccess: (created) => {
        toast.push('Scheduled Task Added', `${created.name} (${created.cron})`);
        setModalOpen(false);
      },
    });
  };

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (modeFilter !== 'all' && task.mode !== modeFilter) return false;
      if (statusFilter === 'enabled' && !task.isEnabled) return false;
      if (statusFilter === 'paused' && task.isEnabled) return false;
      if (!q) return true;
      return (
        task.name.toLowerCase().includes(q) ||
        task.target.toLowerCase().includes(q) ||
        task.command.toLowerCase().includes(q) ||
        task.cron.toLowerCase().includes(q)
      );
    });
  }, [tasks, search, modeFilter, statusFilter]);

  const columns: ColumnDef<ScheduledTaskItem>[] = [
    {
      key: 'name',
      header: 'Scheduled Task',
      sortValue: (task) => task.name,
      cell: (task) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{task.name}</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {task.target}
            </Badge>
          </div>
          <span className="font-mono text-xs text-muted-foreground">{task.command}</span>
        </div>
      ),
    },
    {
      key: 'cron',
      header: 'Schedule & Mode',
      sortValue: (task) => `${task.mode}-${task.cron}`,
      cell: (task) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs font-medium text-foreground">{task.cron}</span>
            <span className="text-[11px] text-muted-foreground">
              {describeCron(task.cron, timezone)}
            </span>
          </div>
          <Badge variant="secondary" className="w-fit text-[10px]">
            {EXECUTION_MODE_LABELS[task.mode]}
          </Badge>
        </div>
      ),
    },
    {
      key: 'enabled',
      header: 'Enabled',
      sortValue: (task) => (task.isEnabled ? 1 : 0),
      cell: (task) => (
        <Switch
          checked={task.isEnabled}
          aria-label={`Toggle ${task.name}`}
          onCheckedChange={(checked) =>
            updateTask.mutate(
              { id: task.id, input: { isEnabled: checked } },
              {
                onSuccess: () =>
                  toast.push(
                    checked ? 'Scheduled Task Enabled' : 'Scheduled Task Paused',
                    task.name,
                    'info',
                  ),
              },
            )
          }
        />
      ),
    },
    {
      key: 'last',
      header: 'Last Result',
      sortValue: (task) => task.lastStatus,
      cell: (task) => (
        <div className="flex flex-col gap-1">
          <StatusBadge
            status={task.lastStatus}
            label={task.isEnabled ? `exit ${task.lastExitCode} · ${task.lastDuration}` : 'Paused'}
          />
          <span className="font-mono text-[11px] text-muted-foreground">{task.lastRunAt}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (task) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              toast.push('Task Triggered', `Running ${task.name} with overlap protection`)
            }
          >
            <Play data-icon="inline-start" />
            <span>{t('actions.runNow')}</span>
          </Button>
          <Button size="icon-sm" variant="outline" title="Edit task" onClick={() => openEdit(task)}>
            <Pencil />
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete task"
            onClick={() => setDeleteTarget(task)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('pages.scheduler.title')}
        subtitle={t('pages.scheduler.subtitle')}
        actions={
          <Button variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Cron Task</span>
          </Button>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'app', label: 'Application Cron Jobs', count: tasks.length },
          { id: 'system', label: 'System Jobs & Queue Monitor', count: 4 },
        ]}
      />
      {tab === 'app' ? (
        <ResponsiveDataTable
          title="Application Cron Tasks"
          toolbar={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tasks, target, command, or cron..."
                  className="pl-8"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={modeFilter}
                  onValueChange={(v) =>
                    setModeFilter(v as 'all' | 'docker_exec' | 'ephemeral_container')
                  }
                >
                  <SelectTrigger className="w-[175px]">
                    <SelectValue placeholder="Execution Mode" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">All Modes</SelectItem>
                      <SelectItem value="docker_exec">Active Container</SelectItem>
                      <SelectItem value="ephemeral_container">Ephemeral Job</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select
                  value={statusFilter}
                  onValueChange={(v) => setStatusFilter(v as 'all' | 'enabled' | 'paused')}
                >
                  <SelectTrigger className="w-[145px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="enabled">Enabled</SelectItem>
                      <SelectItem value="paused">Paused</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>
          }
          rows={filteredTasks}
          rowKey={(item) => item.id}
          columns={columns}
          emptyMessage="No scheduled tasks match your current filters."
          renderMobileCard={(item) => (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-foreground">{item.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{item.target}</span>
                </div>
                <Switch
                  checked={item.isEnabled}
                  aria-label={`Toggle ${item.name}`}
                  onCheckedChange={(checked) =>
                    updateTask.mutate({ id: item.id, input: { isEnabled: checked } })
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {item.cron}
                </Badge>
                <Badge variant="outline" className="text-[10px]">
                  {EXECUTION_MODE_LABELS[item.mode]}
                </Badge>
                <StatusBadge status={item.lastStatus} />
              </div>
              <span className="truncate font-mono text-xs text-muted-foreground">
                {item.command}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    toast.push('Task Triggered', `Running ${item.name} with overlap protection`)
                  }
                >
                  <Play data-icon="inline-start" />
                  <span>{t('actions.runNow')}</span>
                </Button>
                <Button size="sm" variant="outline" onClick={() => openEdit(item)}>
                  <Pencil data-icon="inline-start" />
                  <span>Edit</span>
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(item)}>
                  <Trash2 data-icon="inline-start" />
                  <span>Delete</span>
                </Button>
              </div>
            </div>
          )}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            {
              name: 'Background Queue Supervisor',
              status: 'healthy' as const,
              meta: '0 failed jobs · 4 workers active',
            },
            {
              name: 'Scheduled Backup Dispatcher',
              status: 'completed' as const,
              meta: 'Last run 2h ago · 3/3 succeeded',
            },
            {
              name: 'Image Retention & Disk Pruner',
              status: 'completed' as const,
              meta: 'Reclaimed 1.8 GB across 3 nodes',
            },
            {
              name: 'SSL Certificate Expiry Sweep',
              status: 'ssl_active' as const,
              meta: 'All certificates > 60 days valid',
            },
          ].map((job) => (
            <Card key={job.name} size="sm">
              <CardHeader>
                <CardTitle>{job.name}</CardTitle>
                <CardDescription className="font-mono">{job.meta}</CardDescription>
                <CardAction>
                  <StatusBadge status={job.status} />
                </CardAction>
              </CardHeader>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit Cron Task — ${editing.name}` : 'New Cron Task'}
        description="Runs automatically on schedule with overlap protection and timeout limits."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Task'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="cron-task-name">Task Name</FieldLabel>
              <Input
                id="cron-task-name"
                value={taskName}
                onChange={(e) => setTaskName(e.target.value)}
                placeholder="e.g. Hourly Inventory Sync"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="cron-task-target">Target App / Container</FieldLabel>
              <Input
                id="cron-task-target"
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                placeholder="e.g. my-app (worker-01)"
                className="font-mono text-xs"
              />
            </Field>
          </div>
          <CronScheduleInput
            id="cron-expr"
            label="Cron Expression"
            value={cronExpr}
            onChange={setCronExpr}
            presetKind="task"
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="cron-cmd">Command</FieldLabel>
              <Input
                id="cron-cmd"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel>Execution Mode</FieldLabel>
              <Select
                value={mode}
                onValueChange={(v) => setMode(v as 'docker_exec' | 'ephemeral_container')}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="docker_exec">Active Container</SelectItem>
                    <SelectItem value="ephemeral_container">Ephemeral Job Container</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="cron-enabled-switch">Enable Schedule</FieldLabel>
              <FieldDescription>
                Pause or resume automatic execution without deleting this task.
              </FieldDescription>
            </FieldContent>
            <Switch id="cron-enabled-switch" checked={isEnabled} onCheckedChange={setIsEnabled} />
          </Field>
          {formError && <FieldError>{formError}</FieldError>}
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete scheduled task ${deleteTarget?.name ?? ''}?`}
        description="This removes the recurring cron schedule permanently. Active running jobs are not terminated."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteTask.mutate(deleteTarget.id);
            toast.push('Scheduled Task Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}

export function MonitoringPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'metrics' | 'alerts' | 'audit'>('metrics');
  const [range, setRange] = useState<'1h' | '24h' | '7d'>('24h');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCategory, setAuditCategory] = useState<string>('all');

  const { data: metrics = [] } = useMetrics(range);
  const { data: containers = [] } = useContainers();
  const { data: alertRules = [] } = useAlertRules();
  const { data: auditLogs = [] } = useAuditLogs();

  const eventsLast24h = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return auditLogs.filter((l) => {
      const ts = Date.parse(l.createdAt);
      return Number.isNaN(ts) || ts >= cutoff;
    }).length;
  }, [auditLogs]);

  const unhealthyCount = useMemo(
    () =>
      containers.filter(
        (c) =>
          c.state === 'restarting' ||
          c.state === 'unhealthy' ||
          c.state === 'failed' ||
          c.state === 'stopped',
      ).length,
    [containers],
  );

  const auditCategories = useMemo(() => {
    const prefixes = new Set<string>();
    for (const log of auditLogs) {
      const prefix = log.action.split('.')[0];
      if (prefix) prefixes.add(prefix);
    }
    return Array.from(prefixes).sort();
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (auditCategory !== 'all' && !entry.action.startsWith(`${auditCategory}.`)) {
        return false;
      }
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.target.toLowerCase().includes(q) ||
        entry.actor.toLowerCase().includes(q) ||
        entry.ip.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditCategory]);

  const auditCols: ColumnDef<AuditLogItem>[] = [
    {
      key: 'action',
      header: 'Action',
      sortValue: (a) => a.action,
      cell: (a) => <span className="font-mono text-xs font-medium">{a.action}</span>,
    },
    {
      key: 'target',
      header: 'Target',
      sortValue: (a) => a.target,
      cell: (a) => <span className="text-xs text-muted-foreground">{a.target}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      sortValue: (a) => a.actor,
      cell: (a) => <span className="text-xs">{a.actor}</span>,
    },
    {
      key: 'ip',
      header: 'IP / Time',
      hideBelowXl: true,
      sortValue: (a) => a.createdAt,
      cell: (a) => (
        <span className="font-mono text-xs text-muted-foreground">
          {a.ip} · {a.createdAt}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader title={t('pages.monitoring.title')} subtitle={t('pages.monitoring.subtitle')} />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'metrics', label: 'Cluster Metrics' },
          { id: 'alerts', label: 'Alert Rules', count: alertRules.length },
          { id: 'audit', label: 'Audit Logs', count: auditLogs.length },
        ]}
      />
      {tab === 'metrics' && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Metrics Retention"
              value="30 days"
              meta="Rolling 30-day history"
              percent={100}
              tone="success"
            />
            <MetricCard
              label="Metrics Interval"
              value="15s"
              meta="Live server telemetry"
              percent={25}
            />
            <MetricCard
              label="Disk Usage Check"
              value="5m"
              meta="Automatic storage scan"
              percent={50}
            />
            <MetricCard
              label="Events / 24h"
              value={String(eventsLast24h)}
              meta={
                unhealthyCount === 0
                  ? `${containers.length} containers healthy`
                  : `${unhealthyCount} unhealthy or exited`
              }
              percent={unhealthyCount > 0 ? 100 : 0}
              tone={unhealthyCount > 0 ? 'warning' : 'success'}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Cluster Telemetry (CPU / RAM / Network)</CardTitle>
              <CardDescription>
                Live CPU, memory, and disk usage across your cluster.
              </CardDescription>
              <CardAction>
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
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metrics} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis
                      dataKey="time"
                      tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    />
                    <YAxis unit="%" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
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
                    <Area
                      type="monotone"
                      dataKey="diskPct"
                      name="Disk %"
                      stroke="var(--status-warning)"
                      fill="var(--status-warning-bg)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {tab === 'alerts' && (
        <Card>
          <CardHeader>
            <CardTitle>Cluster Alert Rules</CardTitle>
            <CardDescription>
              Notifications are routed through channels configured in Settings → SMTP.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {alertRules.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col">
                  <span className="text-sm font-medium">{item.rule}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    Channels: {item.channels} · Cooldown: {item.cooldown}
                  </span>
                </div>
                <StatusBadge
                  status={item.enabled ? 'active' : 'stopped'}
                  label={item.enabled ? 'Enabled' : 'Disabled'}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {tab === 'audit' && (
        <ResponsiveDataTable
          title="Immutable Audit Trail"
          toolbar={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search action, target, actor, or IP address..."
                  className="pl-8"
                />
              </div>
              <Select value={auditCategory} onValueChange={setAuditCategory}>
                <SelectTrigger className="w-full sm:w-[190px]">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Categories</SelectItem>
                    {auditCategories.map((cat) => (
                      <SelectItem key={cat} value={cat} className="capitalize">
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          }
          rows={filteredAuditLogs}
          rowKey={(a) => a.id}
          columns={auditCols}
          emptyMessage="No audit log entries match your current filters."
          renderMobileCard={(a) => (
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs font-medium">{a.action}</span>
              <span className="text-xs text-muted-foreground">{a.target}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {a.actor} · {a.ip} · {a.createdAt}
              </span>
            </div>
          )}
        />
      )}
    </>
  );
}
