import { apiClient } from '@/api/client';
import {
  useBackupPolicies,
  useContainers,
  useCreateBackupPolicy,
  useDeleteBackupPolicy,
  useNodes,
  useS3Destinations,
  useSystemVersion,
  useTriggerBackupPolicy,
  useUpdateBackupPolicy,
  useVolumes,
} from '@/api/queries';
import type { BackupArtifactFormat, BackupEngine, BackupPolicyItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { CronScheduleInput } from '@/components/patterns/CronScheduleInput';
import { Modal } from '@/components/patterns/ModalDialog';
import { Tabs } from '@/components/patterns/NavTabs';
import { PageHeader } from '@/components/patterns/PageHeader';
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
import { describeCron, parseCronExpression } from '@/lib/cron';
import {
  AlertTriangle,
  Archive,
  Database,
  DatabaseBackup,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackupSnapshotsModal } from './BackupSnapshotsModal';
import { S3DestinationsTab } from './S3DestinationsTab';

type BackupTab = 'policies' | 'destinations';

function formatEngineLabel(engine: BackupEngine): string {
  switch (engine) {
    case 'pg_dump':
      return 'PostgreSQL Backup';
    case 'mysqldump':
      return 'MySQL / MariaDB Backup';
    case 'mongodump':
      return 'MongoDB Backup';
    case 'redis_rdb':
      return 'Redis RDB Backup';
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

function isDatabaseImage(image: string): boolean {
  const lower = image.toLowerCase();
  return (
    lower.includes('postgres') ||
    lower.includes('mysql') ||
    lower.includes('mariadb') ||
    lower.includes('mongo') ||
    lower.includes('redis') ||
    lower.includes('valkey')
  );
}

export function BackupsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: policies = [] } = useBackupPolicies();
  const { data: destinations = [] } = useS3Destinations();
  const { data: nodes = [] } = useNodes();
  const { data: containers = [] } = useContainers();
  const { data: volumes = [] } = useVolumes();
  const { data: sysVer } = useSystemVersion();
  const timezone = sysVer?.timezone || 'UTC';

  const createPolicy = useCreateBackupPolicy();
  const updatePolicy = useUpdateBackupPolicy();
  const deletePolicy = useDeleteBackupPolicy();
  const triggerPolicy = useTriggerBackupPolicy();

  const [tab, setTab] = useState<BackupTab>('policies');
  const [searchQuery, setSearchQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'all' | BackupEngine>('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [snapshotsPolicyId, setSnapshotsPolicyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupPolicyItem | null>(null);

  // Create / Edit Backup Policy Modal state
  const [policyModal, setPolicyModal] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<BackupPolicyItem | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [policyName, setPolicyName] = useState('');
  const [policyNode, setPolicyNode] = useState('');
  const [targetRef, setTargetRef] = useState('');
  const [engine, setEngine] = useState<BackupEngine>('pg_dump');
  const [allDatabases, setAllDatabases] = useState(true);
  const [detectedDbs, setDetectedDbs] = useState<string[]>([]);
  const [selectedDbs, setSelectedDbs] = useState<string[]>([]);
  const [fetchingDbs, setFetchingDbs] = useState(false);
  const [cronExpr, setCronExpr] = useState('0 2 * * *');
  const [selectedDestNames, setSelectedDestNames] = useState<string[]>([]);
  const [retentionDaily, setRetentionDaily] = useState(7);
  const [retentionWeekly, setRetentionWeekly] = useState(4);
  const [retentionMonthly, setRetentionMonthly] = useState(3);
  const [policyEnabled, setPolicyEnabled] = useState(true);
  const [useTempBuffer, setUseTempBuffer] = useState(false);

  const snapshotsPolicy = policies.find((p) => p.id === snapshotsPolicyId) ?? null;

  const nodeVolumes = useMemo(() => {
    return volumes
      .filter((v) => !policyNode || v.nodeName === policyNode)
      .sort((a, b) => Number(b.inUse) - Number(a.inUse) || a.name.localeCompare(b.name));
  }, [volumes, policyNode]);

  const nodeContainers = useMemo(() => {
    return containers
      .filter((c) => !policyNode || c.nodeName === policyNode)
      .sort(
        (a, b) =>
          Number(isDatabaseImage(b.image)) - Number(isDatabaseImage(a.image)) ||
          a.name.localeCompare(b.name),
      );
  }, [containers, policyNode]);

  const missingPassphraseDests = useMemo(() => {
    if (engine !== 'restic_volume') return [];
    return destinations.filter(
      (d) => selectedDestNames.includes(d.name) && !d.hasEncryptionPassphrase,
    );
  }, [engine, destinations, selectedDestNames]);

  const statusOptions = useMemo(
    () => Array.from(new Set(policies.map((p) => p.lastStatus))),
    [policies],
  );

  const filteredPolicies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return policies.filter((p) => {
      if (engineFilter !== 'all' && p.engine !== engineFilter) return false;
      if (statusFilter !== 'all' && p.lastStatus !== statusFilter) return false;
      if (q) {
        const hay =
          `${p.name} ${p.targetRef} ${p.nodeName} ${p.destinations.join(' ')} ${p.retention}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [policies, searchQuery, engineFilter, statusFilter]);

  const pickDefaultTarget = (nextEngine: BackupEngine, nextNode: string) => {
    if (nextEngine === 'restic_volume') {
      const vol = volumes.find((v) => !nextNode || v.nodeName === nextNode);
      return vol?.name ?? '';
    }
    const ctr =
      containers.find((c) => (!nextNode || c.nodeName === nextNode) && isDatabaseImage(c.image)) ??
      containers.find((c) => !nextNode || c.nodeName === nextNode);
    return ctr?.name ?? '';
  };

  const openCreatePolicy = () => {
    const defaultDest = destinations.find((d) => d.isDefault)?.name ?? destinations[0]?.name ?? '';
    const defaultNode = nodes[0]?.name ?? '';
    setEditingPolicy(null);
    setPolicyError(null);
    setPolicyName('');
    setPolicyNode(defaultNode);
    setEngine('pg_dump');
    setTargetRef(pickDefaultTarget('pg_dump', defaultNode));
    setAllDatabases(true);
    setDetectedDbs([]);
    setSelectedDbs([]);
    setCronExpr('0 2 * * *');
    setSelectedDestNames(defaultDest ? [defaultDest] : []);
    setRetentionDaily(7);
    setRetentionWeekly(4);
    setRetentionMonthly(3);
    setPolicyEnabled(true);
    setUseTempBuffer(false);
    setPolicyModal(true);
  };

  const openEditPolicy = (policy: BackupPolicyItem) => {
    const existingDbs = policy.selectedDatabases ?? [];
    const isAll =
      existingDbs.length === 0 || existingDbs.includes('all') || existingDbs.includes('*');
    setEditingPolicy(policy);
    setPolicyError(null);
    setPolicyName(policy.name);
    setPolicyNode(policy.nodeName);
    setTargetRef(policy.targetRef);
    setEngine(policy.engine);
    setAllDatabases(isAll);
    setDetectedDbs(isAll ? [] : existingDbs);
    setSelectedDbs(isAll ? [] : existingDbs);
    setCronExpr(policy.schedule);
    setSelectedDestNames(policy.destinations);
    setRetentionDaily(policy.retentionDaily);
    setRetentionWeekly(policy.retentionWeekly);
    setRetentionMonthly(policy.retentionMonthly);
    setPolicyEnabled(policy.isEnabled);
    setUseTempBuffer(policy.useLocalTempBuffer);
    setPolicyModal(true);
  };

  const handleEngineChange = (next: BackupEngine) => {
    setEngine(next);
    setDetectedDbs([]);
    setSelectedDbs([]);
    setAllDatabases(true);
    if (!editingPolicy) {
      setTargetRef(pickDefaultTarget(next, policyNode));
    }
  };

  const handleNodeChange = (nextNode: string) => {
    setPolicyNode(nextNode);
    if (!editingPolicy) {
      setTargetRef(pickDefaultTarget(engine, nextNode));
    }
  };

  const handleFetchDbs = async () => {
    if (!targetRef.trim()) {
      setPolicyError('Select a target container first before fetching databases.');
      return;
    }
    setFetchingDbs(true);
    try {
      const dbs = await apiClient.fetchContainerDatabases(targetRef.trim(), {
        engine,
        nodeName: policyNode,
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

  const toggleDestSelection = (destName: string) => {
    setSelectedDestNames((prev) =>
      prev.includes(destName) ? prev.filter((x) => x !== destName) : [...prev, destName],
    );
  };

  const handleSavePolicy = () => {
    if (!policyNode.trim()) {
      setPolicyError('Select a target server node.');
      return;
    }
    if (!targetRef.trim()) {
      setPolicyError(
        engine === 'restic_volume'
          ? 'Select a target Docker volume.'
          : 'Select a target database container.',
      );
      return;
    }
    if (selectedDestNames.length === 0) {
      setPolicyError('Select at least one S3 storage destination.');
      return;
    }
    const parsedCron = parseCronExpression(cronExpr);
    if (!parsedCron.valid) {
      setPolicyError(parsedCron.error ?? 'Invalid cron expression.');
      return;
    }
    if (
      engine !== 'restic_volume' &&
      engine !== 'redis_rdb' &&
      !allDatabases &&
      selectedDbs.length === 0
    ) {
      setPolicyError('Select at least one database or enable "All databases".');
      return;
    }
    setPolicyError(null);

    const daily = Math.max(1, Number(retentionDaily) || 1);
    const weekly = Math.max(0, Number(retentionWeekly) || 0);
    const monthly = Math.max(0, Number(retentionMonthly) || 0);
    const retentionLabel = `${daily}d / ${weekly}w / ${monthly}m`;
    const dbSelection =
      engine === 'restic_volume' || engine === 'redis_rdb'
        ? undefined
        : allDatabases
          ? ['all']
          : selectedDbs;

    const payload = {
      name:
        policyName.trim() ||
        `${targetRef.trim()} (${engine === 'restic_volume' ? 'volume' : allDatabases ? 'all' : selectedDbs.join(', ')})`,
      nodeName: policyNode,
      targetRef: targetRef.trim(),
      engine,
      schedule: cronExpr.trim(),
      destinations: selectedDestNames,
      retention: retentionLabel,
      retentionDaily: daily,
      retentionWeekly: weekly,
      retentionMonthly: monthly,
      isEnabled: policyEnabled,
      selectedDatabases: dbSelection,
      format: formatForEngine(engine, dbSelection ?? []),
      useLocalTempBuffer: useTempBuffer,
    };

    if (editingPolicy) {
      updatePolicy.mutate(
        { id: editingPolicy.id, input: payload },
        {
          onSuccess: (updated) => {
            toast.push('Backup Policy Updated', `${updated.name} (${updated.retention}) saved.`);
            setPolicyModal(false);
            setEditingPolicy(null);
          },
          onError: (err) => {
            setPolicyError(err instanceof Error ? err.message : 'Unable to update backup policy.');
          },
        },
      );
      return;
    }

    createPolicy.mutate(payload, {
      onSuccess: (created) => {
        toast.push('Backup Policy Created', `${created.name} backup schedule saved.`);
        setPolicyModal(false);
        setPolicyName('');
      },
      onError: (err) => {
        setPolicyError(err instanceof Error ? err.message : 'Unable to create backup policy.');
      },
    });
  };

  const handleRunNow = (policy: BackupPolicyItem) => {
    triggerPolicy.mutate(policy.id, {
      onSuccess: () => {
        toast.push(
          'Backup Queued',
          `${policy.name} dispatched to ${policy.nodeName}. Status updates automatically.`,
          'info',
        );
      },
      onError: (err) => {
        toast.push(
          'Backup Failed to Queue',
          err instanceof Error ? err.message : 'Unable to trigger backup policy.',
          'error',
        );
      },
    });
  };

  const columns: ColumnDef<BackupPolicyItem>[] = [
    {
      key: 'name',
      header: 'Policy & Engine',
      sortValue: (b) => b.name,
      cell: (b) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{b.name}</span>
            {!b.isEnabled && (
              <Badge variant="outline" className="text-[10px]">
                Paused
              </Badge>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            {formatEngineLabel(b.engine)} · {b.targetRef} · {b.nodeName}
          </span>
        </div>
      ),
    },
    {
      key: 'schedule',
      header: 'Schedule / Destinations',
      sortValue: (b) => b.schedule,
      cell: (b) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-xs text-foreground">{b.schedule}</span>
            <span className="text-[11px] text-muted-foreground">
              {describeCron(b.schedule, timezone)}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {b.destinations.map((dest) => (
              <Badge key={dest} variant="secondary" className="text-[10px]">
                {dest}
              </Badge>
            ))}
          </div>
        </div>
      ),
    },
    {
      key: 'retention',
      header: 'Retention',
      hideBelowXl: true,
      sortValue: (b) => b.retainedSnapshotsCount,
      cell: (b) => (
        <button
          type="button"
          onClick={() => setSnapshotsPolicyId(b.id)}
          className="flex cursor-pointer flex-col items-start gap-0.5 text-left hover:underline"
          title="View retained backup snapshots"
        >
          <span className="font-mono text-xs text-foreground">{b.retention}</span>
          <span className="font-mono text-[11px] text-brand">
            {b.retainedSnapshotsCount} snapshot{b.retainedSnapshotsCount === 1 ? '' : 's'} kept
          </span>
        </button>
      ),
    },
    {
      key: 'last',
      header: 'Last Run',
      sortValue: (b) => b.lastRunAt,
      cell: (b) => (
        <div className="flex flex-col gap-0.5">
          <StatusBadge status={b.lastStatus} />
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {b.lastSize} · {b.lastRunAt}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (b) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Switch
            checked={b.isEnabled}
            aria-label={`Toggle ${b.name}`}
            onCheckedChange={(checked) =>
              updatePolicy.mutate(
                { id: b.id, input: { isEnabled: checked } },
                {
                  onSuccess: () =>
                    toast.push(checked ? 'Schedule Enabled' : 'Schedule Paused', b.name, 'info'),
                },
              )
            }
          />
          <Button size="sm" variant="outline" onClick={() => setSnapshotsPolicyId(b.id)}>
            <Archive data-icon="inline-start" className="size-3.5" />
            <span>Snapshots ({b.retainedSnapshotsCount})</span>
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            title="Run backup now"
            aria-label="Run backup now"
            onClick={() => handleRunNow(b)}
          >
            <Play className="size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            title="Edit backup policy"
            aria-label="Edit backup policy"
            onClick={() => openEditPolicy(b)}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            title="Inspect & restore snapshots"
            aria-label="Inspect & restore snapshots"
            onClick={() => setSnapshotsPolicyId(b.id)}
          >
            <RotateCcw className="size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            title="Delete backup policy"
            aria-label="Delete backup policy"
            onClick={() => setDeleteTarget(b)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters = searchQuery.trim() !== '' || engineFilter !== 'all' || statusFilter !== 'all';

  return (
    <>
      <PageHeader
        title={t('pages.backups.title')}
        subtitle={t('pages.backups.subtitle')}
        actions={
          <Button variant="default" onClick={openCreatePolicy}>
            <Plus data-icon="inline-start" />
            <span>New Backup Policy</span>
          </Button>
        }
      />

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'policies', label: 'Policies & Runs', count: policies.length },
          { id: 'destinations', label: 'S3 Destinations', count: destinations.length },
        ]}
      />

      {tab === 'policies' && (
        <ResponsiveDataTable
          title="Active Backup Policies"
          toolbar={
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative flex-1 sm:min-w-[220px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search policy name, target, server, or destination..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <Select
                value={engineFilter}
                onValueChange={(v) => setEngineFilter(v as 'all' | BackupEngine)}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Engine"
                  className="w-full sm:w-[180px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Backup Types</SelectItem>
                    <SelectItem value="pg_dump">PostgreSQL Backup</SelectItem>
                    <SelectItem value="mysqldump">MySQL / MariaDB</SelectItem>
                    <SelectItem value="mongodump">MongoDB Backup</SelectItem>
                    <SelectItem value="redis_rdb">Redis RDB</SelectItem>
                    <SelectItem value="restic_volume">Volume Backup</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Status"
                  className="w-full capitalize sm:w-[140px]"
                >
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Statuses</SelectItem>
                    {statusOptions.map((st) => (
                      <SelectItem key={st} value={st} className="capitalize">
                        {st}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              {hasFilters && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchQuery('');
                    setEngineFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  Reset
                </Button>
              )}
            </div>
          }
          rows={filteredPolicies}
          rowKey={(b) => b.id}
          columns={columns}
          defaultSort={{ key: 'name', dir: 'asc' }}
          emptyState={
            <EmptyState
              icon={<DatabaseBackup className="size-5" />}
              title="No backup policies match your filters"
              description="Create a backup policy or clear your search filters."
            />
          }
          renderMobileCard={(b) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{b.name}</span>
                <StatusBadge status={b.lastStatus} />
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                {formatEngineLabel(b.engine)} · {b.targetRef} · {b.retention}
              </span>
              <span className="text-xs text-muted-foreground">
                {describeCron(b.schedule, timezone)} · {b.destinations.join(' + ')}
              </span>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Button size="sm" variant="outline" onClick={() => setSnapshotsPolicyId(b.id)}>
                  <Archive data-icon="inline-start" className="size-3.5" />
                  Snapshots
                </Button>
                <Button size="sm" variant="outline" onClick={() => handleRunNow(b)}>
                  Run Now
                </Button>
                <Button size="sm" variant="outline" onClick={() => openEditPolicy(b)}>
                  Edit
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(b)}>
                  Delete
                </Button>
              </div>
            </div>
          )}
        />
      )}

      {tab === 'destinations' && <S3DestinationsTab />}

      {/* Create / Edit Backup Policy Modal */}
      <Modal
        open={policyModal}
        size="lg"
        title={editingPolicy ? `Edit Backup Policy — ${editingPolicy.name}` : 'New Backup Policy'}
        description="Automatically detects database credentials and streams encrypted backups directly to your selected S3 destinations."
        onClose={() => setPolicyModal(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setPolicyModal(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSavePolicy}>
              {editingPolicy ? 'Save Changes' : 'Save Policy'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="bk-policy-name">Policy Name</FieldLabel>
              <Input
                id="bk-policy-name"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
                placeholder="e.g. Nightly Postgres Backup"
              />
            </Field>
            <Field>
              <FieldLabel>Backup Type</FieldLabel>
              <Select value={engine} onValueChange={(v) => handleEngineChange(v as BackupEngine)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="pg_dump">PostgreSQL Database Backup</SelectItem>
                    <SelectItem value="mysqldump">MySQL / MariaDB Database Backup</SelectItem>
                    <SelectItem value="mongodump">MongoDB Database Backup</SelectItem>
                    <SelectItem value="redis_rdb">Redis RDB Snapshot</SelectItem>
                    <SelectItem value="restic_volume">Docker Volume Backup (Encrypted)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Server</FieldLabel>
              <Select value={policyNode} onValueChange={handleNodeChange}>
                <SelectTrigger className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select worker server" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {nodes.map((n) => (
                      <SelectItem key={n.id} value={n.name}>
                        {n.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>
                {engine === 'restic_volume' ? 'Target Docker Volume' : 'Target Container'}
              </FieldLabel>
              {engine === 'restic_volume' ? (
                nodeVolumes.length > 0 ? (
                  <Select value={targetRef} onValueChange={setTargetRef}>
                    <SelectTrigger className="w-full font-mono text-xs">
                      <SelectValue placeholder="Select a Docker volume" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {nodeVolumes.map((v) => (
                          <SelectItem key={v.id} value={v.name} className="font-mono text-xs">
                            {v.name}
                            {v.attachedContainers.length > 0 ? ` (${v.attachedContainers[0]})` : ''}
                          </SelectItem>
                        ))}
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
              ) : nodeContainers.length > 0 ? (
                <Select value={targetRef} onValueChange={setTargetRef}>
                  <SelectTrigger className="w-full font-mono text-xs">
                    <SelectValue placeholder="Select a container" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {nodeContainers.map((c) => (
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
          </div>

          <CronScheduleInput
            id="bk-cron"
            label="Cron Schedule"
            value={cronExpr}
            onChange={setCronExpr}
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
                  id="bk-db-all"
                  checked={allDatabases}
                  onCheckedChange={(checked) => setAllDatabases(Boolean(checked))}
                />
                <Label htmlFor="bk-db-all" className="cursor-pointer text-xs font-normal">
                  All databases (full server dump)
                </Label>
              </div>
              {!allDatabases && detectedDbs.length > 0 && (
                <div className="flex flex-wrap gap-4 pt-1">
                  {detectedDbs.map((db) => {
                    const id = `bk-db-${db}`;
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

          {/* Target S3 Destinations (Multi-S3) */}
          <Field>
            <FieldLabel>Target S3 Destinations</FieldLabel>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {destinations.map((dest) => {
                const id = `bk-dest-${dest.id}`;
                const checked = selectedDestNames.includes(dest.name);
                return (
                  <Label
                    key={dest.id}
                    htmlFor={id}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-normal"
                  >
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={() => toggleDestSelection(dest.name)}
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
            idPrefix="bk"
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
              <FieldLabel htmlFor="bk-enabled">Schedule Enabled</FieldLabel>
              <FieldDescription>
                Automatically run backups on the configured cron schedule.
              </FieldDescription>
            </FieldContent>
            <Switch id="bk-enabled" checked={policyEnabled} onCheckedChange={setPolicyEnabled} />
          </Field>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="bk-temp-buffer">
                Use Local Temporary Buffer (Optional)
              </FieldLabel>
              <FieldDescription>
                Enable only on unstable network uplinks; by default backups stream directly without
                extra disk usage.
              </FieldDescription>
            </FieldContent>
            <Switch
              id="bk-temp-buffer"
              checked={useTempBuffer}
              onCheckedChange={setUseTempBuffer}
            />
          </Field>

          {policyError && <FieldError>{policyError}</FieldError>}
        </FieldGroup>
      </Modal>

      <BackupSnapshotsModal policy={snapshotsPolicy} onClose={() => setSnapshotsPolicyId(null)} />

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete backup policy ${deleteTarget?.name ?? ''}?`}
        description="Stops future scheduled backups for this policy. Existing backup files already stored in your S3 buckets remain untouched."
        confirmPhrase={deleteTarget?.name ?? ''}
        confirmLabel="Delete Policy"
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
