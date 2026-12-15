import {
  useCreateScheduledTask,
  useDeleteScheduledTask,
  useScheduledTasks,
  useSystemVersion,
  useUpdateScheduledTask,
} from '@/api/queries';
import type { ApplicationItem, ScheduledTaskItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { CronScheduleInput } from '@/components/patterns/CronScheduleInput';
import { Modal } from '@/components/patterns/ModalDialog';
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
import { describeCron, parseCronExpression } from '@/lib/cron';
import { Clock, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

const MODE_LABELS: Record<ScheduledTaskItem['mode'], string> = {
  docker_exec: 'Active Container',
  ephemeral_container: 'Ephemeral Job',
};

export function AppSchedulesTab({ app }: { app: ApplicationItem }) {
  const toast = useToast();
  const { data: allTasks = [] } = useScheduledTasks();
  const { data: sysVer } = useSystemVersion();
  const timezone = sysVer?.timezone || 'UTC';
  const createTask = useCreateScheduledTask();
  const updateTask = useUpdateScheduledTask();
  const deleteTask = useDeleteScheduledTask();

  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'docker_exec' | 'ephemeral_container'>(
    'all',
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledTaskItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScheduledTaskItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [cron, setCron] = useState('* * * * *');
  const [command, setCommand] = useState('php artisan schedule:run');
  const [mode, setMode] = useState<'docker_exec' | 'ephemeral_container'>('docker_exec');
  const [isEnabled, setIsEnabled] = useState(true);

  const scopedTasks = useMemo(() => {
    return allTasks.filter(
      (task) => task.appId === app.id || task.target.startsWith(`${app.name} `),
    );
  }, [allTasks, app]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedTasks.filter((task) => {
      if (modeFilter !== 'all' && task.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        task.name.toLowerCase().includes(q) ||
        task.command.toLowerCase().includes(q) ||
        task.cron.toLowerCase().includes(q)
      );
    });
  }, [scopedTasks, search, modeFilter]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setCron('0 * * * *');
    setCommand(
      app.buildType === 'laravel_preset' ? 'php artisan schedule:run' : 'npm run cron:task',
    );
    setMode('docker_exec');
    setIsEnabled(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (task: ScheduledTaskItem) => {
    setEditing(task);
    setName(task.name);
    setCron(task.cron);
    setCommand(task.command);
    setMode(task.mode);
    setIsEnabled(task.isEnabled);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!name.trim() || !cron.trim() || !command.trim()) {
      setFormError('Task name, cron expression, and command are required.');
      return;
    }
    const parsed = parseCronExpression(cron);
    if (!parsed.valid) {
      setFormError(parsed.error ?? 'Invalid cron expression.');
      return;
    }
    setFormError(null);
    const payload = {
      projectSlug: app.projectSlug,
      appId: app.id,
      name: name.trim(),
      target: `${app.name} (${app.nodeName})`,
      cron: cron.trim(),
      command: command.trim(),
      mode,
      isEnabled,
    };

    if (editing) {
      updateTask.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: () => {
            toast.push('Schedule Updated', `${payload.name} (${payload.cron})`);
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createTask.mutate(payload, {
      onSuccess: (created) => {
        toast.push('Schedule Created', `${created.name} (${created.cron})`);
        setModalOpen(false);
      },
    });
  };

  const columns: ColumnDef<ScheduledTaskItem>[] = [
    {
      key: 'name',
      header: 'Scheduled Command',
      sortValue: (t) => t.name,
      cell: (t) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">{t.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{t.command}</span>
        </div>
      ),
    },
    {
      key: 'cron',
      header: 'Schedule & Mode',
      sortValue: (t) => `${t.mode}-${t.cron}`,
      cell: (t) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs text-foreground">{t.cron}</span>
            <span className="text-[11px] text-muted-foreground">
              {describeCron(t.cron, timezone)}
            </span>
          </div>
          <Badge variant="secondary" className="w-fit text-[10px]">
            {MODE_LABELS[t.mode]}
          </Badge>
        </div>
      ),
    },
    {
      key: 'enabled',
      header: 'Enabled',
      cell: (t) => (
        <Switch
          checked={t.isEnabled}
          aria-label={`Toggle ${t.name}`}
          onCheckedChange={(checked) =>
            updateTask.mutate({ id: t.id, input: { isEnabled: checked } })
          }
        />
      ),
    },
    {
      key: 'last',
      header: 'Last Result',
      sortValue: (t) => t.lastStatus,
      cell: (t) => (
        <div className="flex flex-col gap-1">
          <StatusBadge
            status={t.lastStatus}
            label={t.isEnabled ? `exit ${t.lastExitCode} · ${t.lastDuration}` : 'Paused'}
          />
          <span className="font-mono text-[11px] text-muted-foreground">{t.lastRunAt}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (t) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => toast.push('Command Triggered', `Running "${t.command}" in ${app.name}`)}
          >
            <Play data-icon="inline-start" />
            <span>Run</span>
          </Button>
          <Button size="icon-sm" variant="outline" onClick={() => openEdit(t)}>
            <Pencil />
          </Button>
          <Button size="icon-sm" variant="destructive" onClick={() => setDeleteTarget(t)}>
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <ResponsiveDataTable
        title={`Scheduled Cron Jobs for ${app.name}`}
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Schedule</span>
          </Button>
        }
        toolbar={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search task name, command, or cron..."
                className="pl-8"
              />
            </div>
            <Select
              value={modeFilter}
              onValueChange={(v) =>
                setModeFilter(v as 'all' | 'docker_exec' | 'ephemeral_container')
              }
            >
              <SelectTrigger className="w-full sm:w-[175px]">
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
          </div>
        }
        rows={rows}
        rowKey={(t) => t.id}
        columns={columns}
        emptyState={
          <EmptyState
            icon={<Clock className="size-5" />}
            title="No scheduled commands yet"
            description={`Run recurring cron jobs inside ${app.name}'s containers with overlap protection and exit-code tracking.`}
            action={
              <Button size="sm" variant="default" onClick={openCreate}>
                <Plus data-icon="inline-start" />
                <span>New Schedule</span>
              </Button>
            }
          />
        }
        renderMobileCard={(t) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{t.name}</span>
              <StatusBadge status={t.lastStatus} />
            </div>
            <span className="font-mono text-xs text-muted-foreground">
              {t.cron} · {t.command}
            </span>
            <div className="flex items-center gap-1.5 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEdit(t)}>
                Edit
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(t)}>
                Delete
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit Schedule — ${editing.name}` : `New Cron Job for ${app.name}`}
        description="Execute scheduled commands inside this application's running container or an ephemeral job container."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Schedule'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="app-sched-name">Task Name</FieldLabel>
              <Input
                id="app-sched-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Hourly Report Generation"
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
          <CronScheduleInput
            id="app-sched-cron"
            label="Cron Expression"
            value={cron}
            onChange={setCron}
            presetKind="task"
          />
          <Field>
            <FieldLabel htmlFor="app-sched-cmd">Command</FieldLabel>
            <Input
              id="app-sched-cmd"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="app-sched-enabled">Enable Schedule</FieldLabel>
              <FieldDescription>Pause or resume execution without deleting.</FieldDescription>
            </FieldContent>
            <Switch id="app-sched-enabled" checked={isEnabled} onCheckedChange={setIsEnabled} />
          </Field>
          {formError && <FieldError>{formError}</FieldError>}
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete schedule ${deleteTarget?.name ?? ''}?`}
        description="Removes this recurring cron job permanently."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteTask.mutate(deleteTarget.id);
            toast.push('Schedule Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
