import {
  useBackupSnapshots,
  useDeleteBackupSnapshot,
  useDownloadBackupSnapshot,
  useRestoreBackupSnapshot,
} from '@/api/queries';
import type { BackupPolicyItem, BackupSnapshotItem, RetentionTier } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Archive, Download, FileText, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface BackupSnapshotsModalProps {
  policy: BackupPolicyItem | null;
  onClose: () => void;
}

const TIER_LABELS: Record<RetentionTier, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  manual: 'Manual',
  pre_restore: 'Pre-Restore',
};

function formatTotalMb(totalMb: number): string {
  if (totalMb <= 0) return '0 MB';
  if (totalMb >= 1024) return `${(totalMb / 1024).toFixed(2)} GB`;
  if (totalMb < 1) return `${Math.max(1, Math.round(totalMb * 1024))} KB`;
  return `${totalMb.toFixed(1)} MB`;
}

export function BackupSnapshotsModal({ policy, onClose }: BackupSnapshotsModalProps) {
  const toast = useToast();
  const sudo = useSudoMode();
  const { data: snapshots = [] } = useBackupSnapshots(policy?.id ?? null);
  const deleteSnapshot = useDeleteBackupSnapshot();
  const downloadSnapshot = useDownloadBackupSnapshot();
  const restoreSnapshot = useRestoreBackupSnapshot();

  const [tierFilter, setTierFilter] = useState<'all' | RetentionTier>('all');
  const [destFilter, setDestFilter] = useState('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupSnapshotItem | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupSnapshotItem | null>(null);
  const [skipPreRestore, setSkipPreRestore] = useState(false);

  // Auto-expand the newest failed run log so failure causes are visible immediately.
  useEffect(() => {
    if (!policy) {
      setExpandedLogId(null);
      return;
    }
    const firstFailed = snapshots.find((s) => s.status === 'failed');
    if (firstFailed && expandedLogId === null) {
      setExpandedLogId(firstFailed.id);
    }
  }, [policy, snapshots, expandedLogId]);

  const destOptions = useMemo(
    () => Array.from(new Set(snapshots.map((s) => s.destinationName))),
    [snapshots],
  );

  const filtered = useMemo(() => {
    return snapshots.filter((s) => {
      if (tierFilter !== 'all' && s.retentionTier !== tierFilter) return false;
      if (destFilter !== 'all' && s.destinationName !== destFilter) return false;
      return true;
    });
  }, [snapshots, tierFilter, destFilter]);

  const completedSnapshots = useMemo(
    () => snapshots.filter((s) => s.status === 'healthy'),
    [snapshots],
  );
  const totalSizeMb = useMemo(
    () => completedSnapshots.reduce((sum, s) => sum + s.sizeMb, 0),
    [completedSnapshots],
  );

  const handleConfirmRestore = () => {
    if (!policy || !restoreTarget) return;
    const snap = restoreTarget;
    const skip = skipPreRestore;
    setRestoreTarget(null);
    setSkipPreRestore(false);

    sudo.requireSudo(`restore snapshot ${snap.createdAt}`, () => {
      restoreSnapshot.mutate(
        { snapshotId: snap.id, policyId: policy.id, skipPreRestore: skip },
        {
          onSuccess: (res) => {
            toast.push('Restore Complete', res.message, 'success');
          },
          onError: (err) => {
            toast.push(
              'Restore Failed',
              err instanceof Error ? err.message : 'Unable to restore snapshot.',
              'error',
            );
          },
        },
      );
    });
  };

  return (
    <>
      <Modal
        open={policy !== null}
        size="lg"
        title={`Retained Backups & History — ${policy?.name ?? ''}`}
        description="Inspect snapshots retained under this policy, view run logs, download, or restore any point in time."
        onClose={() => {
          setExpandedLogId(null);
          onClose();
        }}
        footer={
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        }
      >
        {policy && (
          <div className="flex flex-col gap-4">
            {/* Retention Policy Summary Banner */}
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  <Archive className="size-4 text-brand" />
                  <span>
                    Retention Policy: {policy.retentionDaily} daily · {policy.retentionWeekly}{' '}
                    weekly · {policy.retentionMonthly} monthly
                  </span>
                </div>
                <Badge variant="secondary" className="font-mono tabular-nums">
                  {completedSnapshots.length} retained · {formatTotalMb(totalSizeMb)}
                </Badge>
              </div>
              <p className="text-muted-foreground">
                Backups older than these retention limits are automatically pruned only after a new
                backup completes cleanly.
              </p>
            </div>

            {/* Filter Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={tierFilter}
                onValueChange={(v) => setTierFilter(v as 'all' | RetentionTier)}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Retention Tier"
                  className="w-[170px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Retention Tiers</SelectItem>
                    <SelectItem value="daily">Daily</SelectItem>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="manual">Manual</SelectItem>
                    <SelectItem value="pre_restore">Pre-Restore</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select value={destFilter} onValueChange={setDestFilter}>
                <SelectTrigger size="sm" aria-label="Filter by Destination" className="w-[200px]">
                  <SelectValue placeholder="All Destinations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Destinations</SelectItem>
                    {destOptions.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {/* Snapshots List */}
            {filtered.length === 0 ? (
              <div className="rounded-lg border border-border p-6 text-center text-xs text-muted-foreground">
                No retained snapshots found for the selected filter. Click <strong>Run Now</strong>{' '}
                to create a new backup.
              </div>
            ) : (
              <div className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {filtered.map((snap) => {
                  const logOpen = expandedLogId === snap.id;
                  const isCompleted = snap.status === 'healthy';
                  const isRestic = snap.format === 'restic';
                  return (
                    <div key={snap.id} className="flex flex-col gap-2 p-3 text-xs">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-medium text-foreground">
                              {snap.createdAt}
                            </span>
                            <Badge variant="secondary" className="text-[10px]">
                              {TIER_LABELS[snap.retentionTier]}
                            </Badge>
                            <StatusBadge status={snap.status} />
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {snap.destinationName} · {snap.sizeLabel} · {snap.durationLabel} ·{' '}
                            {snap.expiresLabel}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!isCompleted || restoreSnapshot.isPending}
                            title={
                              isCompleted
                                ? 'Restore this snapshot'
                                : 'Only completed snapshots can be restored'
                            }
                            onClick={() => {
                              setSkipPreRestore(false);
                              setRestoreTarget(snap);
                            }}
                          >
                            <RotateCcw data-icon="inline-start" className="size-3.5" />
                            Restore
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="outline"
                            title={
                              isRestic
                                ? 'Encrypted volume snapshots are restored directly via Restore'
                                : isCompleted
                                  ? 'Download backup'
                                  : 'Only completed snapshots can be downloaded'
                            }
                            aria-label="Download backup"
                            disabled={!isCompleted || isRestic || downloadSnapshot.isPending}
                            onClick={() =>
                              downloadSnapshot.mutate(snap.id, {
                                onSuccess: (res) => {
                                  window.open(res.downloadUrl, '_blank', 'noopener,noreferrer');
                                  toast.push(
                                    'Download Link Ready',
                                    `Presigned download link generated for ${res.objectKey} (expires in ${Math.round(res.expiresInSeconds / 60)}m).`,
                                  );
                                },
                                onError: (err) =>
                                  toast.push(
                                    'Download Failed',
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to generate download link.',
                                    'error',
                                  ),
                              })
                            }
                          >
                            <Download className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant={logOpen ? 'default' : 'outline'}
                            title="Toggle backup log"
                            aria-label="Toggle backup log"
                            onClick={() => setExpandedLogId(logOpen ? null : snap.id)}
                          >
                            <FileText className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="destructive"
                            title="Delete snapshot"
                            aria-label="Delete snapshot"
                            onClick={() => setDeleteTarget(snap)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>

                      {logOpen && (
                        <div className="flex flex-col gap-1 overflow-x-auto rounded-md border border-border bg-terminal-bg p-2.5 font-mono text-[11px] text-terminal-fg">
                          {snap.logSummary.map((line, idx) => (
                            <div key={`${snap.id}-log-${idx}`} className="break-all">
                              {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={restoreTarget !== null}
        size="md"
        title={`Restore ${policy?.name ?? 'Backup'}?`}
        description="This overwrites live data in the target database or Docker volume with the selected snapshot."
        onClose={() => {
          setRestoreTarget(null);
          setSkipPreRestore(false);
        }}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setRestoreTarget(null);
                setSkipPreRestore(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={restoreSnapshot.isPending}
              onClick={handleConfirmRestore}
            >
              {restoreSnapshot.isPending ? 'Restoring...' : 'Confirm Restore'}
            </Button>
          </>
        }
      >
        {restoreTarget && policy && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="rounded-lg border border-border bg-muted/40 p-3 font-mono">
              <div className="font-medium text-foreground">Target: {policy.targetRef}</div>
              <div className="text-muted-foreground">
                Snapshot: {restoreTarget.createdAt} ({restoreTarget.sizeLabel})
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-border p-3">
              <Checkbox
                id="skip-pre-restore-snap"
                checked={skipPreRestore}
                onCheckedChange={(checked) => setSkipPreRestore(Boolean(checked))}
              />
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="skip-pre-restore-snap" className="cursor-pointer text-xs">
                  Skip pre-restore safety snapshot
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  By default, Dockhub captures an automatic safety snapshot before restoring. Enable
                  this only if the current target is empty or corrupted.
                </span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title="Delete retained backup snapshot?"
        description={`Permanently deletes snapshot from ${deleteTarget?.createdAt ?? ''} (${deleteTarget?.sizeLabel ?? ''}) in ${deleteTarget?.destinationName ?? ''}, including its remote S3/Restic artifact.`}
        confirmPhrase="delete"
        confirmLabel="Delete Snapshot"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget && policy) {
            deleteSnapshot.mutate(
              { snapshotId: deleteTarget.id, policyId: policy.id },
              {
                onSuccess: () =>
                  toast.push('Snapshot Deleted', `${deleteTarget.createdAt} removed from storage.`),
              },
            );
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
