import {
  useCreateVolume,
  useDeleteVolume,
  useMutateVolumeFile,
  useNodes,
  usePruneVolumes,
  useVolumeFiles,
  useVolumes,
} from '@/api/queries';
import type { VolumeFileEntry, VolumeItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  ArrowUp,
  Check,
  Copy,
  Download,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface VolumesTableProps {
  fixedNodeName?: string;
  allowedContainerNames?: string[];
  showHeaderActions?: boolean;
}

export function VolumesTable({
  fixedNodeName,
  allowedContainerNames,
  showHeaderActions = false,
}: VolumesTableProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: volumes = [] } = useVolumes();
  const { data: nodes = [] } = useNodes();
  const createVolume = useCreateVolume();
  const deleteVolume = useDeleteVolume();
  const pruneVolumes = usePruneVolumes();
  const [copiedVolId, setCopiedVolId] = useState<string | null>(null);
  const mutateFile = useMutateVolumeFile();

  const [searchQuery, setSearchQuery] = useState('');
  const [nodeFilter, setNodeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_use' | 'unused'>('all');
  const [backupFilter, setBackupFilter] = useState<'all' | 'protected' | 'none'>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [newVolName, setNewVolName] = useState('');
  const [newVolNode, setNewVolNode] = useState(fixedNodeName ?? '');
  const [newVolDriver, setNewVolDriver] = useState('local');
  const [deleteTarget, setDeleteTarget] = useState<VolumeItem | null>(null);
  const [pruneOpen, setPruneOpen] = useState(false);

  const [browseTarget, setBrowseTarget] = useState<VolumeItem | null>(null);
  const [currentPath, setCurrentPath] = useState<string>('/');
  const [newDirName, setNewDirName] = useState('');
  const [uploadName, setUploadName] = useState('');
  const [renameEntry, setRenameEntry] = useState<VolumeFileEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const { data: files = [] } = useVolumeFiles(browseTarget?.id ?? null, currentPath);

  const scopedVolumes = useMemo(() => {
    let list = volumes;
    if (fixedNodeName) {
      list = list.filter((v) => v.nodeName === fixedNodeName);
    }
    if (allowedContainerNames !== undefined) {
      const allowed = new Set(allowedContainerNames);
      list = list.filter((v) => v.attachedContainers.some((ctr) => allowed.has(ctr)));
    }
    return list;
  }, [volumes, fixedNodeName, allowedContainerNames]);

  const nodeOptions = useMemo(
    () => Array.from(new Set(scopedVolumes.map((v) => v.nodeName))),
    [scopedVolumes],
  );

  const unusedVolumes = useMemo(() => scopedVolumes.filter((v) => !v.inUse), [scopedVolumes]);
  const reclaimableMb = useMemo(
    () => unusedVolumes.reduce((sum, v) => sum + v.sizeMb, 0),
    [unusedVolumes],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedVolumes.filter((v) => {
      if (!fixedNodeName && nodeFilter !== 'all' && v.nodeName !== nodeFilter) return false;
      if (statusFilter === 'in_use' && !v.inUse) return false;
      if (statusFilter === 'unused' && v.inUse) return false;
      if (backupFilter === 'protected' && !v.backupEnabled) return false;
      if (backupFilter === 'none' && v.backupEnabled) return false;
      if (q) {
        const hay =
          `${v.name} ${v.nodeName} ${v.driver} ${v.attachedContainers.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedVolumes, fixedNodeName, searchQuery, nodeFilter, statusFilter, backupFilter]);

  const handleCreateVolume = () => {
    if (!newVolName.trim()) return;
    createVolume.mutate(
      {
        name: newVolName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '_'),
        nodeName: fixedNodeName ?? newVolNode,
        driver: newVolDriver,
      },
      {
        onSuccess: (created) => {
          toast.push('Volume Created', `${created.name} created on ${created.nodeName}.`);
          setNewVolName('');
          setCreateOpen(false);
        },
      },
    );
  };

  const handleMkdir = () => {
    if (!browseTarget || !newDirName.trim()) return;
    mutateFile.mutate(
      {
        volumeId: browseTarget.id,
        input: { action: 'mkdir', path: currentPath, name: newDirName.trim() },
      },
      {
        onSuccess: () => {
          toast.push('Directory Created', `${newDirName.trim()} added in ${currentPath}`);
          setNewDirName('');
        },
      },
    );
  };

  const handleUpload = () => {
    if (!browseTarget || !uploadName.trim()) return;
    mutateFile.mutate(
      {
        volumeId: browseTarget.id,
        input: { action: 'upload', path: currentPath, name: uploadName.trim() },
      },
      {
        onSuccess: () => {
          toast.push('File Uploaded', `${uploadName.trim()} uploaded to ${browseTarget.name}`);
          setUploadName('');
        },
      },
    );
  };

  const handleConfirmRename = () => {
    if (!browseTarget || !renameEntry || !renameValue.trim()) return;
    mutateFile.mutate(
      {
        volumeId: browseTarget.id,
        input: {
          action: 'rename',
          path: renameEntry.path,
          newName: renameValue.trim(),
        },
      },
      {
        onSuccess: () => {
          toast.push('Renamed', `${renameEntry.name} → ${renameValue.trim()}`);
          setRenameEntry(null);
          setRenameValue('');
        },
      },
    );
  };

  const handleGoUp = () => {
    if (currentPath === '/') return;
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    setCurrentPath(parts.length ? `/${parts.join('/')}` : '/');
  };

  const columns: ColumnDef<VolumeItem>[] = [
    {
      key: 'name',
      header: 'Volume',
      sortValue: (v) => v.name,
      cell: (v) => {
        const isCopied = copiedVolId === v.id;
        return (
          <div className="flex items-center gap-1 font-mono text-xs font-medium">
            <span className="max-w-[220px] truncate" title={v.name}>
              {v.name}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              className="size-5 shrink-0"
              title="Copy volume name"
              aria-label="Copy volume name"
              onClick={(e) => {
                e.stopPropagation();
                void navigator.clipboard?.writeText(v.name);
                setCopiedVolId(v.id);
                toast.push('Volume Name Copied', v.name);
                window.setTimeout(() => setCopiedVolId(null), 1600);
              }}
            >
              {isCopied ? (
                <Check className="size-3 text-status-success" />
              ) : (
                <Copy className="size-3" />
              )}
            </Button>
          </div>
        );
      },
    },
    {
      key: 'node',
      header: 'Node',
      sortValue: (v) => v.nodeName,
      cell: (v) => <span className="font-mono text-xs">{v.nodeName}</span>,
    },
    {
      key: 'usedBy',
      header: 'Used By',
      cell: (v) =>
        v.attachedContainers.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {v.attachedContainers.map((cname) => (
              <Badge key={cname} variant="secondary" className="font-mono">
                {cname}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Not mounted</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (v) => (v.inUse ? 'In Use' : 'Unused'),
      cell: (v) => (
        <StatusBadge status={v.inUse ? 'active' : 'unused'} label={v.inUse ? 'In Use' : 'Unused'} />
      ),
    },
    {
      key: 'size',
      header: 'Size',
      sortValue: (v) => v.sizeBytes ?? v.sizeMb * 1024 * 1024,
      cell: (v) => <span className="font-mono text-xs tabular-nums">{formatVolumeSize(v)}</span>,
    },
    {
      key: 'backup',
      header: 'Backup',
      hideBelowXl: true,
      sortValue: (v) => (v.backupEnabled ? 'Protected' : 'None'),
      cell: (v) =>
        v.backupEnabled ? (
          <StatusBadge status="completed" label="Protected" />
        ) : (
          <StatusBadge status="stopped" label="None" />
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (v) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setBrowseTarget(v);
              setCurrentPath('/');
            }}
          >
            <FolderOpen data-icon="inline-start" className="size-3.5" />
            Browse
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={v.inUse}
            title={v.inUse ? 'Volume is mounted by a container' : 'Delete volume'}
            aria-label="Delete volume"
            onClick={() => setDeleteTarget(v)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' ||
    (!fixedNodeName && nodeFilter !== 'all') ||
    statusFilter !== 'all' ||
    backupFilter !== 'all';

  const actionButtons = (
    <>
      <Button
        variant="outline"
        size={showHeaderActions ? 'sm' : 'default'}
        disabled={unusedVolumes.length === 0}
        onClick={() => setPruneOpen(true)}
      >
        <Trash2 data-icon="inline-start" className="size-3.5" />
        {t('actions.prune')} ({unusedVolumes.length})
      </Button>
      <Button
        variant="default"
        size={showHeaderActions ? 'sm' : 'default'}
        onClick={() => {
          setNewVolNode(fixedNodeName ?? nodes[0]?.name ?? '');
          setCreateOpen(true);
        }}
      >
        <Plus data-icon="inline-start" className="size-4" />
        Create Volume
      </Button>
    </>
  );

  return (
    <>
      {!showHeaderActions && (
        <PageHeader
          title={t('pages.volumes.title')}
          subtitle={t('pages.volumes.subtitle')}
          actions={actionButtons}
        />
      )}

      <ResponsiveDataTable
        title={fixedNodeName ? `Volumes on ${fixedNodeName}` : 'Docker Volumes'}
        headerAction={showHeaderActions ? actionButtons : undefined}
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search volume name, server, or container..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            {!fixedNodeName && (
              <Select value={nodeFilter} onValueChange={setNodeFilter}>
                <SelectTrigger
                  size="sm"
                  aria-label="Filter by Node"
                  className="w-full sm:w-[155px]"
                >
                  <SelectValue placeholder="All Nodes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All Nodes</SelectItem>
                    {nodeOptions.map((n) => (
                      <SelectItem key={n} value={n}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as 'all' | 'in_use' | 'unused')}
            >
              <SelectTrigger
                size="sm"
                aria-label="Filter by Status"
                className="w-full sm:w-[140px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="in_use">In Use</SelectItem>
                  <SelectItem value="unused">Unused</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select
              value={backupFilter}
              onValueChange={(v) => setBackupFilter(v as 'all' | 'protected' | 'none')}
            >
              <SelectTrigger
                size="sm"
                aria-label="Filter by Backup"
                className="w-full sm:w-[145px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Backups</SelectItem>
                  <SelectItem value="protected">Protected</SelectItem>
                  <SelectItem value="none">No Backup</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            {hasFilters && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery('');
                  setNodeFilter('all');
                  setStatusFilter('all');
                  setBackupFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(v) => v.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<HardDrive className="size-5" />}
            title="No volumes match your filters"
            description="Adjust your search query or filters to view other volumes."
          />
        }
        renderMobileCard={(v) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1">
                <span className="truncate font-mono text-xs font-semibold" title={v.name}>
                  {v.name}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="size-5 shrink-0"
                  title="Copy volume name"
                  aria-label="Copy volume name"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard?.writeText(v.name);
                    setCopiedVolId(v.id);
                    toast.push('Volume Name Copied', v.name);
                    window.setTimeout(() => setCopiedVolId(null), 1600);
                  }}
                >
                  {copiedVolId === v.id ? (
                    <Check className="size-3 text-status-success" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                </Button>
              </div>
              <StatusBadge
                status={v.inUse ? 'active' : 'unused'}
                label={v.inUse ? 'In Use' : 'Unused'}
              />
            </div>
            <div className="font-mono text-xs text-muted-foreground">
              {v.nodeName} · {formatVolumeSize(v)} ·{' '}
              {v.attachedContainers.length > 0
                ? `Used by ${v.attachedContainers.join(', ')}`
                : 'Not mounted'}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setBrowseTarget(v);
                  setCurrentPath('/');
                }}
              >
                <FolderOpen data-icon="inline-start" className="size-3.5" />
                Browse Files
              </Button>
              {!v.inUse && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(v)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        )}
      />

      {/* Create Volume Modal */}
      <Modal
        open={createOpen}
        title="Create Docker Volume"
        description="Provision a persistent Docker volume on a selected server."
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleCreateVolume}>
              Create Volume
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="volume-name">Volume Name</FieldLabel>
            <Input
              id="volume-name"
              type="text"
              value={newVolName}
              onChange={(e) => setNewVolName(e.target.value)}
              placeholder="e.g. app_uploads_data"
              className="font-mono text-xs"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="volume-node">Target Server</FieldLabel>
              <Select
                value={fixedNodeName ?? newVolNode}
                onValueChange={setNewVolNode}
                disabled={Boolean(fixedNodeName)}
              >
                <SelectTrigger id="volume-node" className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select server" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {nodes.map((n) => (
                      <SelectItem key={n.id} value={n.name}>
                        {n.name} ({n.privateIp})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="volume-driver">Driver</FieldLabel>
              <Select value={newVolDriver} onValueChange={setNewVolDriver}>
                <SelectTrigger id="volume-driver" className="w-full font-mono text-xs">
                  <SelectValue placeholder="Select driver" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="local">local</SelectItem>
                    <SelectItem value="nfs">nfs</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
        </FieldGroup>
      </Modal>

      {/* Volume Content Browser Modal */}
      <Modal
        open={browseTarget !== null}
        size="lg"
        title={`Volume Browser — ${browseTarget?.name ?? ''}`}
        description={`Browse, upload, download, rename, or remove files inside this volume on ${browseTarget?.nodeName ?? ''}.`}
        onClose={() => {
          setBrowseTarget(null);
          setRenameEntry(null);
        }}
        footer={
          <Button
            variant="outline"
            onClick={() => {
              setBrowseTarget(null);
              setRenameEntry(null);
            }}
          >
            Close
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
            <div className="flex items-center gap-2 font-mono text-xs">
              <Button
                size="sm"
                variant="outline"
                disabled={currentPath === '/'}
                onClick={handleGoUp}
              >
                <ArrowUp data-icon="inline-start" className="size-3.5" />
                Up
              </Button>
              <span className="text-muted-foreground">Path:</span>
              <span className="font-semibold text-foreground">{currentPath}</span>
            </div>
            <Badge variant="secondary">{files.length} items</Badge>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-1.5">
              <Input
                type="text"
                value={newDirName}
                onChange={(e) => setNewDirName(e.target.value)}
                placeholder="New folder name"
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button size="sm" variant="outline" onClick={handleMkdir}>
                <FolderPlus data-icon="inline-start" className="size-3.5" />
                New Folder
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                type="text"
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder="Upload filename (e.g. seed.sql)"
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button size="sm" variant="default" onClick={handleUpload}>
                <Upload data-icon="inline-start" className="size-3.5" />
                Upload
              </Button>
            </div>
          </div>

          {renameEntry && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-brand bg-brand-soft/40 p-2 text-xs">
              <span className="text-foreground">Rename {renameEntry.name}:</span>
              <Input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button size="sm" variant="default" onClick={handleConfirmRename}>
                Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRenameEntry(null)}>
                Cancel
              </Button>
            </div>
          )}

          <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {files.length === 0 ? (
              <div className="p-4 text-center text-xs text-muted-foreground">
                Empty directory. Create a folder or upload a file above.
              </div>
            ) : (
              files.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.kind === 'dir') setCurrentPath(entry.path);
                    }}
                    className={cn(
                      'flex items-center gap-2 font-mono text-left',
                      entry.kind === 'dir'
                        ? 'cursor-pointer font-medium text-brand hover:underline'
                        : 'text-foreground',
                    )}
                  >
                    {entry.kind === 'dir' ? (
                      <Folder className="size-3.5 text-brand" />
                    ) : (
                      <FileText className="size-3.5 text-muted-foreground" />
                    )}
                    <span>{entry.name}</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
                      {entry.permissions} · {entry.sizeLabel} · {entry.modifiedAt}
                    </span>
                    {entry.kind === 'file' && (
                      <Button
                        size="icon-sm"
                        variant="outline"
                        title="Download file"
                        aria-label={`Download ${entry.name}`}
                        onClick={() =>
                          toast.push(
                            'Download Started',
                            `Downloaded ${entry.path} from ${browseTarget?.name}.`,
                          )
                        }
                      >
                        <Download className="size-3.5" />
                      </Button>
                    )}
                    <Button
                      size="icon-sm"
                      variant="outline"
                      title="Rename"
                      aria-label={`Rename ${entry.name}`}
                      onClick={() => {
                        setRenameEntry(entry);
                        setRenameValue(entry.name);
                      }}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="destructive"
                      title="Delete"
                      aria-label={`Delete ${entry.name}`}
                      onClick={() => {
                        if (!browseTarget) return;
                        mutateFile.mutate(
                          {
                            volumeId: browseTarget.id,
                            input: { action: 'delete', path: entry.path },
                          },
                          {
                            onSuccess: () =>
                              toast.push('Removed', `Deleted ${entry.path} from volume.`),
                          },
                        );
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDestructiveDialog
        open={pruneOpen}
        title="Prune unused Docker volumes?"
        description={`Permanently deletes ${unusedVolumes.length} unused volume(s)${fixedNodeName ? ` on ${fixedNodeName}` : ''}, reclaiming approximately ${reclaimableMb} MB. Volumes currently mounted by containers are protected.`}
        confirmPhrase="prune"
        confirmLabel="Prune Unused Volumes"
        onCancel={() => setPruneOpen(false)}
        onConfirm={() => {
          pruneVolumes.mutate(fixedNodeName ?? (nodeFilter === 'all' ? undefined : nodeFilter), {
            onSuccess: (res) => {
              toast.push(
                'Unused Volumes Pruned',
                `Removed ${res.removedCount} volume(s) and reclaimed ${res.reclaimedMb} MB.`,
              );
            },
          });
          setPruneOpen(false);
        }}
      />

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete volume ${deleteTarget?.name ?? ''}?`}
        description="This permanently deletes the unused Docker volume from the server."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteVolume.mutate(deleteTarget.id);
            toast.push('Volume Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}

function formatVolumeSize(v: VolumeItem): string {
  const bytes = v.sizeBytes !== undefined ? v.sizeBytes : v.sizeMb * 1024 * 1024;
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function VolumesPage() {
  return <VolumesTable />;
}
