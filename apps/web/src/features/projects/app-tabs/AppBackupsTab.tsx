import { apiClient } from '@/api/client';
import {
  useBackupPolicies,
  useContainers,
  useCreateBackupPolicy,
  useDeleteBackupPolicy,
  useS3Destinations,
  useSystemVersion,
  useTriggerBackupPolicy,
  useUpdateBackupPolicy,
  useVolumes,
} from '@/api/queries';
import type {
  ApplicationItem,
  BackupArtifactFormat,
  BackupEngine,
  BackupPolicyItem,
} from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { CronScheduleInput } from '@/components/patterns/CronScheduleInput';
import { Modal } from '@/components/patterns/ModalDialog';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { RetentionPolicyFields } from '@/components/patterns/RetentionPolicyFields';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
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
import { BackupSnapshotsModal } from '@/features/backups/BackupSnapshotsModal';
import { describeCron, parseCronExpression } from '@/lib/cron';
import {
  AlertTriangle,
  Archive,
  Database,
  DatabaseBackup,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';

function formatEngine(engine: BackupEngine): string {
  switch (engine) {
    case 'pg_dump':
      return 'PostgreSQL Backup';
    case 'mysqldump':
      return 'MySQL / MariaDB';
    case 'mongodump':
      return 'MongoDB Backup';
    case 'redis_rdb':
      return 'Redis RDB';
    default:
      return 'Volume Backup (Encrypted)';
  }
}

function formatForEngine(engine: BackupEngine, dbs: string[]): BackupArtifactFormat {
  if (engine === 'restic_volume') return 'restic';
  if (engine === 'mysqldump') return '.sql.gz';
  if (engine === 'mongodump') return '.archive.gz';
  if (engine === 'redis_rdb') return '.rdb';
  const all = dbs.length === 0 || dbs.includes('all') || dbs.includes('*');
  return all ? '.sql.gz' : '.dump';
}

export function AppBackupsTab({ app }: { app: ApplicationItem }) {
  const toast = useToast();
  const { data: allPolicies = [] } = useBackupPolicies();
  const { data: destinations = [] } = useS3Destinations();
  const { data: volumes = [] } = useVolumes();
  const { data: containers = [] } = useContainers();
  const { data: sysVer } = useSystemVersion();
  const timezone = sysVer?.timezone || 'UTC';

  const createPolicy = useCreateBackupPolicy();
  const updatePolicy = useUpdateBackupPolicy();
  const deletePolicy = useDeleteBackupPolicy();
  const triggerPolicy = useTriggerBackupPolicy();

  const [snapshotsPolicyId, setSnapshotsPolicyId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BackupPolicyItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupPolicyItem | null>(null);

  const [name, setName] = useState('');
  const [targetRef, setTargetRef] = useState('');
  const [engine, setEngine] = useState<BackupEngine>('restic_volume');
  const [allDatabases, setAllDatabases] = useState(true);
  const [detectedDbs, setDetectedDbs] = useState<string[]>([]);
  const [selectedDbs, setSelectedDbs] = useState<string[]>([]);
  const [fetchingDbs, setFetchingDbs] = useState(false);
  const [schedule, setSchedule] = useState('0 2 * * *');
  const [selectedDests, setSelectedDests] = useState<string[]>([]);
  const [retentionDaily, setRetentionDaily] = useState(7);
  const [retentionWeekly, setRetentionWeekly] = useState(4);
  const [retentionMonthly, setRetentionMonthly] = useState(3);
  const [isEnabled, setIsEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const appContainerSet = useMemo(() => new Set(app.containerNames), [app.containerNames]);

  // Prioritize volumes attached to this application's containers on this node.
  const candidateVolumes = useMemo(() => {
    const onNode = volumes.filter((v) => !app.nodeName || v.nodeName === app.nodeName);
    return [...onNode].sort((a, b) => {
      const aAttached = a.attachedContainers.some((c) => appContainerSet.has(c)) ? 1 : 0;
      const bAttached = b.attachedContainers.some((c) => appContainerSet.has(c)) ? 1 : 0;
      return (
        bAttached - aAttached || Number(b.inUse) - Number(a.inUse) || a.name.localeCompare(b.name)
      );
    });
  }, [volumes, app.nodeName, appContainerSet]);

  const candidateContainers = useMemo(() => {
    const onNode = containers.filter((c) => !app.nodeName || c.nodeName === app.nodeName);
    return [...onNode].sort((a, b) => {
      const aOwned = appContainerSet.has(a.name) ? 1 : 0;
      const bOwned = appContainerSet.has(b.name) ? 1 : 0;
      return bOwned - aOwned || a.name.localeCompare(b.name);
    });
  }, [containers, app.nodeName, appContainerSet]);

  const missingPassphraseDests = useMemo(() => {
    if (engine !== 'restic_volume') return [];
    return destinations.filter((d) => selectedDests.includes(d.name) && !d.hasEncryptionPassphrase);
  }, [engine, destinations, selectedDests]);

  const scopedPolicies = useMemo(() => {
    const attachedVolNames = new Set(
      candidateVolumes
        .filter((v) => v.attachedContainers.some((c) => appContainerSet.has(c)))
        .map((v) => v.name),
    );
    const names = new Set([app.name, ...app.containerNames, ...attachedVolNames]);
    return allPolicies.filter(
      (p) => p.appId === app.id || names.has(p.targetRef) || p.name.includes(app.name),
    );
  }, [allPolicies, app, candidateVolumes, appContainerSet]);

  const snapshotsPolicy = scopedPolicies.find((p) => p.id === snapshotsPolicyId) ?? null;

  const defaultTargetForEngine = (nextEngine: BackupEngine) => {
    if (nextEngine === 'restic_volume') {
      return candidateVolumes[0]?.name ?? '';
    }
    return app.containerNames[0] ?? candidateContainers[0]?.name ?? '';
  };

  const openCreate = () => {
    const defaultEngine: BackupEngine = candidateVolumes.length > 0 ? 'restic_volume' : 'pg_dump';
    const defaultDest = destinations.find((d) => d.isDefault)?.name ?? destinations[0]?.name ?? '';
    setEditing(null);
    setName(`${app.name} backup`);
    setEngine(defaultEngine);
    setTargetRef(defaultTargetForEngine(defaultEngine));
    setAllDatabases(true);
    setDetectedDbs([]);
    setSelectedDbs([]);
    setSchedule('0 2 * * *');
    setSelectedDests(defaultDest ? [defaultDest] : []);
    setRetentionDaily(7);
    setRetentionWeekly(4);
    setRetentionMonthly(3);
    setIsEnabled(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: BackupPolicyItem) => {
    const existingDbs = p.selectedDatabases ?? [];
    const isAll =
      existingDbs.length === 0 || existingDbs.includes('all') || existingDbs.includes('*');
    setEditing(p);
    setName(p.name);
    setTargetRef(p.targetRef);
    setEngine(p.engine);
    setAllDatabases(isAll);
    setDetectedDbs(isAll ? [] : existingDbs);
    setSelectedDbs(isAll ? [] : existingDbs);
    setSchedule(p.schedule);
    setSelectedDests([...p.destinations]);
    setRetentionDaily(p.retentionDaily);
    setRetentionWeekly(p.retentionWeekly);
    setRetentionMonthly(p.retentionMonthly);
    setIsEnabled(p.isEnabled);
    setFormError(null);
    setModalOpen(true);
  };

  const handleEngineChange = (next: BackupEngine) => {
    setEngine(next);
    setDetectedDbs([]);
    setSelectedDbs([]);
    setAllDatabases(true);
    if (!editing) {
      setTargetRef(defaultTargetForEngine(next));
    }
  };

  const handleFetchDbs = async () => {
    if (!targetRef.trim()) {
      setFormError('Select a target container first before fetching databases.');
      return;
    }
    setFetchingDbs(true);
    try {
      const dbs = await apiClient.fetchContainerDatabases(targetRef.trim(), {
        engine,
        nodeName: app.nodeName,
      });
      setDetectedDbs(dbs);
      if (dbs.length > 0) {
        setAllDatabases(false);
        setSelectedDbs(dbs);
        toast.push('Databases Discovered', `Found ${dbs.length} database(s) inside ${targetRef}.`);
      } else {
        toast.push(
          'No Databases Found',
          `Could not list databases inside ${targetRef}. You can still use "All databases".`,
          'info',
        );
      }
    } catch (err) {
      toast.push(
        'Discovery Failed',
        err instanceof Error ? err.message : 'Unable to inspect databases inside container.',
        'error',
      );
    } finally {
      setFetchingDbs(false);
    }
  };

  const toggleDest = (destName: string) => {
    setSelectedDests((prev) =>
      prev.includes(destName) ? prev.filter((d) => d !== destName) : [...prev, destName],
    );
  };

  const handleSave = () => {
    if (!name.trim() || !targetRef.trim()) {
      setFormError(
        engine === 'restic_volume'
          ? 'Policy name and target Docker volume are required.'
          : 'Policy name and target container are required.',
      );
      return;
    }
    if (selectedDests.length === 0) {
      setFormError('Select at least one S3 destination.');
      return;
    }
    const parsedCron = parseCronExpression(schedule);
    if (!parsedCron.valid) {
      setFormError(parsedCron.error ?? 'Invalid cron expression.');
      return;
    }
    if (
      engine !== 'restic_volume' &&
      engine !== 'redis_rdb' &&
      !allDatabases &&
      selectedDbs.length === 0
    ) {
      setFormError('Select at least one database or enable "All databases".');
      return;
    }
    setFormError(null);

    const dbSelection =
      engine === 'restic_volume' || engine === 'redis_rdb'
        ? undefined
        : allDatabases
          ? ['all']
          : selectedDbs;

    const payload = {
      projectSlug: app.projectSlug,
      appId: app.id,
      name: name.trim(),
      nodeName: app.nodeName,
      targetRef: targetRef.trim(),
      engine,
      schedule: schedule.trim(),
      destinations: selectedDests,
      retention: `${retentionDaily}d / ${retentionWeekly}w / ${retentionMonthly}m`,
      retentionDaily,
      retentionWeekly,
      retentionMonthly,
      isEnabled,
      selectedDatabases: dbSelection,
      format: formatForEngine(engine, dbSelection ?? []),
      useLocalTempBuffer: false,
    };

    if (editing) {
      updatePolicy.mutate(
        { id: editing.id, input: payload },
        {
          onSuccess: () => {
            toast.push('Backup Policy Updated', payload.name);
            setModalOpen(false);
          },
          onError: (err) => {
            setFormError(err instanceof Error ? err.message : 'Unable to update backup policy.');
          },
        },
      );
      return;
    }

    createPolicy.mutate(payload, {
      onSuccess: (created) => {
        toast.push('Backup Policy Created', created.name);
        setModalOpen(false);
      },
      onError: (err) => {
        setFormError(err instanceof Error ? err.message : 'Unable to create backup policy.');
      },
    });
  };

  const columns: ColumnDef<BackupPolicyItem>[] = [
    {
      key: 'name',
      header: 'Policy & Target',
      sortValue: (p) => p.name,
      cell: (p) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">{p.name}</span>
          <span className="font-mono text-xs text-muted-foreground">
            {p.targetRef} · {formatEngine(p.engine)}
          </span>
        </div>
      ),
    },
    {
      key: 'schedule',
      header: 'Schedule & Retention',
      sortValue: (p) => p.schedule,
      cell: (p) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs text-foreground">{p.schedule}</span>
            <span className="text-[11px] text-muted-foreground">
              {describeCron(p.schedule, timezone)}
            </span>
          </div>
          <Badge variant="secondary" className="w-fit font-mono text-[10px]">
            {p.retention} ({p.retainedSnapshotsCount} saved)
          </Badge>
        </div>
      ),
    },
    {
      key: 'enabled',
      header: 'Enabled',
      cell: (p) => (
        <Switch
          checked={p.isEnabled}
          aria-label={`Toggle ${p.name}`}
          onCheckedChange={(checked) =>
            updatePolicy.mutate({ id: p.id, input: { isEnabled: checked } })
          }
        />
      ),
    },
    {
      key: 'last',
      header: 'Last Run',
      sortValue: (p) => p.lastStatus,
      cell: (p) => (
        <div className="flex flex-col gap-1">
          <StatusBadge status={p.lastStatus} label={p.lastSize} />
          <span className="font-mono text-[11px] text-muted-foreground">{p.lastRunAt}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              triggerPolicy.mutate(p.id, {
                onSuccess: () =>
                  toast.push(
                    'Backup Queued',
                    `${p.name} dispatched to ${p.nodeName}. Status updates automatically.`,
                    'info',
                  ),
                onError: (err) =>
                  toast.push(
                    'Backup Failed to Queue',
                    err instanceof Error ? err.message : 'Unable to trigger backup policy.',
                    'error',
                  ),
              })
            }
          >
            <Play data-icon="inline-start" />
            <span>Run</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSnapshotsPolicyId(p.id)}>
            <Archive data-icon="inline-start" />
            <span>Snapshots ({p.retainedSnapshotsCount})</span>
          </Button>
          <Button size="icon-sm" variant="outline" onClick={() => openEdit(p)}>
            <Pencil />
          </Button>
          <Button size="icon-sm" variant="destructive" onClick={() => setDeleteTarget(p)}>
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <ResponsiveDataTable
        title={`Backups for ${app.name}`}
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Backup Policy</span>
          </Button>
        }
        rows={scopedPolicies}
        rowKey={(p) => p.id}
        columns={columns}
        emptyState={
          <EmptyState
            icon={<DatabaseBackup className="size-5" />}
            title="No backup policies configured"
            description={`Schedule automated S3 database or volume backups for ${app.name} with Daily / Weekly / Monthly retention.`}
            action={
              <Button size="sm" variant="default" onClick={openCreate}>
                <Plus data-icon="inline-start" />
                <span>New Backup Policy</span>
              </Button>
            }
          />
        }
        renderMobileCard={(p) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{p.name}</span>
              <StatusBadge status={p.lastStatus} />
            </div>
            <span className="font-mono text-xs text-muted-foreground">
              {p.targetRef} · {p.retention}
            </span>
            <span className="text-xs text-muted-foreground">
              {describeCron(p.schedule, timezone)}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Button size="sm" variant="outline" onClick={() => setSnapshotsPolicyId(p.id)}>
                Snapshots
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                Edit
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(p)}>
                Delete
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit Backup Policy — ${editing.name}` : 'New Application Backup Policy'}
        description={`Stream encrypted backups from ${app.nodeName} to your configured S3 destinations.`}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Policy'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="app-bk-name">Policy Name</FieldLabel>
              <Input
                id="app-bk-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Primary Database Backup"
              />
            </Field>
            <Field>
              <FieldLabel>Backup Engine</FieldLabel>
              <Select value={engine} onValueChange={(v) => handleEngineChange(v as BackupEngine)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="pg_dump">PostgreSQL Database</SelectItem>
                    <SelectItem value="mysqldump">MySQL / MariaDB Database</SelectItem>
                    <SelectItem value="mongodump">MongoDB Database</SelectItem>
                    <SelectItem value="redis_rdb">Redis RDB Snapshot</SelectItem>
                    <SelectItem value="restic_volume">Encrypted Volume Snapshot</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel>
              {engine === 'restic_volume' ? 'Target Docker Volume' : 'Target Container'}
            </FieldLabel>
            {engine === 'restic_volume' ? (
              candidateVolumes.length > 0 ? (
                <Select value={targetRef} onValueChange={setTargetRef}>
                  <SelectTrigger className="w-full font-mono text-xs">
                    <SelectValue placeholder="Select a Docker volume" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {candidateVolumes.map((v) => {
                        const attachedToApp = v.attachedContainers.some((c) =>
                          appContainerSet.has(c),
                        );
                        return (
                          <SelectItem key={v.id} value={v.name} className="font-mono text-xs">
                            {v.name}
                            {attachedToApp
                              ? ' (attached to this app)'
                              : v.attachedContainers.length > 0
                                ? ` (${v.attachedContainers[0]})`
                                : ''}
                          </SelectItem>
                        );
                      })}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  value={targetRef}
                  onChange={(e) => setTargetRef(e.target.value)}
                  placeholder="Exact Docker volume name"
                  className="font-mono text-xs"
                />
              )
            ) : candidateContainers.length > 0 ? (
              <Select value={targetRef} onValueChange={setTargetRef}>
                <SelectTrigger className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select a container" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {candidateContainers.map((c) => (
                      <SelectItem key={c.id} value={c.name} className="font-mono text-xs">
                        {c.name} ({c.image})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                placeholder="Exact container name"
                className="font-mono text-xs"
              />
            )}
          </Field>

          <CronScheduleInput
            id="app-bk-cron"
            label="Cron Schedule"
            value={schedule}
            onChange={setSchedule}
            presetKind="backup"
          />

          {engine !== 'restic_volume' && engine !== 'redis_rdb' && (
            <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">Target Databases</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={fetchingDbs || !targetRef.trim()}
                  onClick={() => void handleFetchDbs()}
                >
                  <Database data-icon="inline-start" />
                  <span>{fetchingDbs ? 'Fetching...' : 'Fetch Databases'}</span>
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="app-bk-db-all"
                  checked={allDatabases}
                  onCheckedChange={(checked) => setAllDatabases(Boolean(checked))}
                />
                <Label htmlFor="app-bk-db-all" className="cursor-pointer text-xs font-normal">
                  All databases (full server dump)
                </Label>
              </div>
              {!allDatabases && detectedDbs.length > 0 && (
                <div className="flex flex-wrap gap-4 pt-1">
                  {detectedDbs.map((db) => {
                    const id = `app-bk-db-${db}`;
                    return (
                      <div key={db} className="flex items-center gap-2">
                        <Checkbox
                          id={id}
                          checked={selectedDbs.includes(db)}
                          onCheckedChange={(checked) =>
                            setSelectedDbs((prev) =>
                              checked ? [...prev, db] : prev.filter((x) => x !== db),
                            )
                          }
                        />
                        <Label
                          htmlFor={id}
                          className="cursor-pointer font-mono text-xs font-normal"
                        >
                          {db}
                        </Label>
                      </div>
                    );
                  })}
                </div>
              )}
              {!allDatabases && detectedDbs.length === 0 && (
                <Input
                  value={selectedDbs.join(', ')}
                  onChange={(e) =>
                    setSelectedDbs(
                      e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    )
                  }
                  placeholder="Enter comma-separated database names or click Fetch Databases"
                  className="font-mono text-xs"
                />
              )}
            </div>
          )}

          <Field>
            <FieldLabel>Target S3 Destinations</FieldLabel>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {destinations.map((dest) => {
                const id = `app-bk-dest-${dest.id}`;
                return (
                  <Label
                    key={dest.id}
                    htmlFor={id}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-normal"
                  >
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={selectedDests.includes(dest.name)}
                        onCheckedChange={() => toggleDest(dest.name)}
                      />
                      <span className="font-medium text-foreground">{dest.name}</span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {dest.bucket}
                    </span>
                  </Label>
                );
              })}
            </div>
            <FieldDescription>
              Select one or multiple S3 destinations to replicate backups automatically.
            </FieldDescription>
          </Field>

          {missingPassphraseDests.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle className="text-xs">Volume Encryption Passphrase Missing</AlertTitle>
              <AlertDescription className="text-xs">
                {missingPassphraseDests.map((d) => d.name).join(', ')} does not have a Volume Backup
                Encryption Passphrase configured. Set it under{' '}
                <strong>Backups → S3 Destinations</strong> before running this volume backup.
              </AlertDescription>
            </Alert>
          )}

          <RetentionPolicyFields
            idPrefix="app-bk"
            daily={retentionDaily}
            weekly={retentionWeekly}
            monthly={retentionMonthly}
            onChange={({ daily, weekly, monthly }) => {
              setRetentionDaily(daily);
              setRetentionWeekly(weekly);
              setRetentionMonthly(monthly);
            }}
          />

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="app-bk-enabled">Schedule Enabled</FieldLabel>
              <FieldDescription>
                Automatically run backups on the configured cron schedule.
              </FieldDescription>
            </FieldContent>
            <Switch id="app-bk-enabled" checked={isEnabled} onCheckedChange={setIsEnabled} />
          </Field>

          {formError && <FieldError>{formError}</FieldError>}
        </FieldGroup>
      </Modal>

      <BackupSnapshotsModal policy={snapshotsPolicy} onClose={() => setSnapshotsPolicyId(null)} />

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete backup policy ${deleteTarget?.name ?? ''}?`}
        description="Stops future scheduled backups. Existing files in S3 remain untouched."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deletePolicy.mutate(deleteTarget.id);
            toast.push('Backup Policy Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
