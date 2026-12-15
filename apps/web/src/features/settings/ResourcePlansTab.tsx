import {
  useCreateResourcePlan,
  useDeleteResourcePlan,
  useResourcePlans,
  useUpdateResourcePlan,
} from '@/api/queries';
import type { ResourcePlanItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Infinity as InfinityIcon, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

export function ResourcePlansTab() {
  const toast = useToast();
  const { data: plans = [] } = useResourcePlans();
  const createPlan = useCreateResourcePlan();
  const updatePlan = useUpdateResourcePlan();
  const deletePlan = useDeleteResourcePlan();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ResourcePlanItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResourcePlanItem | null>(null);

  const [name, setName] = useState('');
  const [isUnlimited, setIsUnlimited] = useState(false);
  const [cpuMillis, setCpuMillis] = useState('1000');
  const [ramMb, setRamMb] = useState('1024');
  const [pids, setPids] = useState('256');
  const [diskMb, setDiskMb] = useState('10240');
  const [logs, setLogs] = useState('20 MB × 3');

  const openCreate = () => {
    setEditing(null);
    setName('');
    setIsUnlimited(false);
    setCpuMillis('1000');
    setRamMb('1024');
    setPids('256');
    setDiskMb('10240');
    setLogs('20 MB × 3');
    setModalOpen(true);
  };

  const openEdit = (plan: ResourcePlanItem) => {
    setEditing(plan);
    setName(plan.name);
    setIsUnlimited(plan.isUnlimited);
    setCpuMillis(plan.cpuMillicores ? String(plan.cpuMillicores) : '1000');
    setRamMb(plan.ramMb ? String(plan.ramMb) : '1024');
    setPids(plan.pids ? String(plan.pids) : '256');
    setDiskMb(plan.diskLimitMb ? String(plan.diskLimitMb) : '10240');
    setLogs(plan.logs);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!name.trim()) return;
    let payload: Omit<ResourcePlanItem, 'id'>;
    if (isUnlimited) {
      payload = {
        name: name.trim(),
        cpu: 'Unlimited',
        cpuMillicores: null,
        ram: 'Unlimited',
        ramMb: null,
        pids: null,
        disk: 'Unlimited',
        diskLimitMb: null,
        logs: logs.trim() || '20 MB × 3',
        isUnlimited: true,
        isSystem: editing?.isSystem,
      };
    } else {
      const cpuVal = Math.max(100, Number.parseInt(cpuMillis, 10) || 1000);
      const ramVal = Math.max(128, Number.parseInt(ramMb, 10) || 512);
      const pidsVal = Math.max(32, Number.parseInt(pids, 10) || 256);
      const diskVal = Math.max(512, Number.parseInt(diskMb, 10) || 5120);
      payload = {
        name: name.trim(),
        cpuMillicores: cpuVal,
        cpu: `${(cpuVal / 1000).toFixed(cpuVal % 1000 === 0 ? 0 : 1)} vCPU`,
        ramMb: ramVal,
        ram:
          ramVal >= 1024
            ? `${(ramVal / 1024).toFixed(ramVal % 1024 === 0 ? 0 : 1)} GB`
            : `${ramVal} MB`,
        pids: pidsVal,
        diskLimitMb: diskVal,
        disk: diskVal >= 1024 ? `${Math.round(diskVal / 1024)} GB` : `${diskVal} MB`,
        logs: logs.trim() || '20 MB × 3',
        isUnlimited: false,
        isSystem: editing?.isSystem,
      };
    }

    if (editing) {
      updatePlan.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: () => {
            toast.push('Resource Plan Updated', payload.name);
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createPlan.mutate(payload, {
      onSuccess: () => {
        toast.push('Resource Plan Created', payload.name);
        setModalOpen(false);
      },
    });
  };

  const columns: ColumnDef<ResourcePlanItem>[] = [
    {
      key: 'name',
      header: 'Plan',
      cell: (p) => (
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground">{p.name}</span>
          {p.isUnlimited && (
            <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
              <InfinityIcon className="size-3" /> Unlimited
            </Badge>
          )}
          {p.isSystem && (
            <Badge variant="outline" className="font-mono text-[10px]">
              System
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'cpu',
      header: 'CPU',
      cell: (p) => <span className="font-mono text-xs tabular-nums">{p.cpu}</span>,
    },
    {
      key: 'ram',
      header: 'RAM',
      cell: (p) => <span className="font-mono text-xs tabular-nums">{p.ram}</span>,
    },
    {
      key: 'pids',
      header: 'PIDs',
      hideBelowXl: true,
      cell: (p) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {p.pids ?? 'Unlimited'}
        </span>
      ),
    },
    {
      key: 'disk',
      header: 'Disk Quota',
      cell: (p) => <span className="font-mono text-xs tabular-nums">{p.disk}</span>,
    },
    {
      key: 'logs',
      header: 'Log Cap',
      hideBelowXl: true,
      cell: (p) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">{p.logs}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (p) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
            <Pencil data-icon="inline-start" />
            <span>Edit</span>
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={Boolean(p.isSystem)}
            title={p.isSystem ? 'System plan cannot be deleted' : 'Delete plan'}
            onClick={() => setDeleteTarget(p)}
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
        title="Container Resource Plans"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Resource Plan</span>
          </Button>
        }
        rows={plans}
        rowKey={(p) => p.id}
        columns={columns}
        renderMobileCard={(p) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-sm">{p.name}</span>
                {p.isUnlimited && <Badge variant="secondary">Unlimited</Badge>}
                {p.isSystem && <Badge variant="outline">System</Badge>}
              </div>
              <span className="font-mono text-xs text-muted-foreground">{p.logs}</span>
            </div>
            <div className="font-mono text-xs tabular-nums text-muted-foreground">
              CPU {p.cpu} · RAM {p.ram} · Disk {p.disk}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </Button>
              {!p.isSystem && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(p)}>
                  <Trash2 data-icon="inline-start" />
                  <span>Delete</span>
                </Button>
              )}
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        title={editing ? `Edit Resource Plan — ${editing.name}` : 'Create Resource Plan'}
        description="Define reusable CPU, memory, disk, and process limit presets for containers."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Plan'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="plan-name">Plan Name</FieldLabel>
            <Input
              id="plan-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. XLarge"
              disabled={Boolean(editing?.isSystem)}
            />
          </Field>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="plan-unlimited">Unlimited Resources</FieldLabel>
              <FieldDescription>
                Removes cgroup CPU, RAM, PIDs, and disk quotas. Container log rotation stays active
                to protect host storage.
              </FieldDescription>
            </FieldContent>
            <Switch
              id="plan-unlimited"
              checked={isUnlimited}
              onCheckedChange={setIsUnlimited}
              disabled={Boolean(editing?.isSystem)}
            />
          </Field>

          {!isUnlimited && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="plan-cpu">CPU (millicores · 1000 = 1 vCPU)</FieldLabel>
                <Input
                  id="plan-cpu"
                  type="number"
                  min={100}
                  step={100}
                  value={cpuMillis}
                  onChange={(e) => setCpuMillis(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="plan-ram">RAM Limit (MB)</FieldLabel>
                <Input
                  id="plan-ram"
                  type="number"
                  min={128}
                  step={128}
                  value={ramMb}
                  onChange={(e) => setRamMb(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="plan-pids">PIDs Limit</FieldLabel>
                <Input
                  id="plan-pids"
                  type="number"
                  min={32}
                  value={pids}
                  onChange={(e) => setPids(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="plan-disk">Disk Quota (MB)</FieldLabel>
                <Input
                  id="plan-disk"
                  type="number"
                  min={512}
                  step={512}
                  value={diskMb}
                  onChange={(e) => setDiskMb(e.target.value)}
                  className="font-mono"
                />
              </Field>
            </div>
          )}

          <Field>
            <FieldLabel htmlFor="plan-logs">Log Rotation Cap</FieldLabel>
            <Input
              id="plan-logs"
              value={logs}
              onChange={(e) => setLogs(e.target.value)}
              placeholder="20 MB × 3"
              className="font-mono"
            />
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete resource plan ${deleteTarget?.name ?? ''}?`}
        description="Existing containers keep their current limits, but this plan will no longer be available for new deployments."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deletePlan.mutate(deleteTarget.id);
            toast.push('Resource Plan Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
