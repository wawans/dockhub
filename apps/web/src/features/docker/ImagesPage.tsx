import {
  useDeleteImage,
  useImages,
  useNodes,
  usePruneImages,
  usePullImage,
  useRegistries,
} from '@/api/queries';
import type { ImageItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { MetricCard } from '@/components/patterns/MetricCard';
import { Modal } from '@/components/patterns/ModalDialog';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Check, Copy, Disc3, Download, FileCode2, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

function formatSize(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb} MB`;
}

export function ImagesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: images = [] } = useImages();
  const { data: nodes = [] } = useNodes();
  const { data: registries = [] } = useRegistries();
  const pullImage = usePullImage();
  const deleteImage = useDeleteImage();
  const pruneImages = usePruneImages();

  const [searchQuery, setSearchQuery] = useState('');
  const [nodeFilter, setNodeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_use' | 'unused' | 'dangling'>('all');
  const [sourceFilter, setSourceFilter] = useState('all');

  const [pullOpen, setPullOpen] = useState(false);
  const [pullNode, setPullNode] = useState('');
  const [pullRef, setPullRef] = useState('');
  const [pullSource, setPullSource] = useState('Docker Hub');
  const [copiedShaId, setCopiedShaId] = useState<string | null>(null);

  const [inspectTarget, setInspectTarget] = useState<ImageItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ImageItem | null>(null);
  const [pruneOpen, setPruneOpen] = useState(false);

  const nodeOptions = useMemo(() => Array.from(new Set(images.map((i) => i.nodeName))), [images]);
  const sourceOptions = useMemo(
    () => Array.from(new Set(images.map((i) => i.registrySource))),
    [images],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return images.filter((img) => {
      if (nodeFilter !== 'all' && img.nodeName !== nodeFilter) return false;
      if (statusFilter === 'in_use' && !img.inUse) return false;
      if (statusFilter === 'unused' && (img.inUse || img.dangling)) return false;
      if (statusFilter === 'dangling' && !img.dangling) return false;
      if (sourceFilter !== 'all' && img.registrySource !== sourceFilter) return false;
      if (q) {
        const hay =
          `${img.repository}:${img.tag} ${img.shortId} ${img.nodeName} ${img.registrySource} ${img.usedByContainers.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [images, searchQuery, nodeFilter, statusFilter, sourceFilter]);

  const totalSizeMb = useMemo(() => images.reduce((acc, i) => acc + i.sizeMb, 0), [images]);
  const inUseCount = useMemo(() => images.filter((i) => i.inUse).length, [images]);
  const reclaimableMb = useMemo(
    () => images.filter((i) => !i.inUse).reduce((acc, i) => acc + i.sizeMb, 0),
    [images],
  );
  const unusedCount = images.length - inUseCount;

  const handlePull = () => {
    if (!pullRef.trim()) return;
    pullImage.mutate(
      {
        nodeName: pullNode,
        imageRef: pullRef.trim(),
        registrySource: pullSource,
      },
      {
        onSuccess: (created) => {
          toast.push(
            'Image Pulled',
            `${created.repository}:${created.tag} is ready on ${created.nodeName}.`,
          );
          setPullRef('');
          setPullOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<ImageItem>[] = [
    {
      key: 'image',
      header: 'Image',
      sortValue: (i) => `${i.repository}:${i.tag}`,
      cell: (i) => {
        const fullSha = i.digest || i.shortId;
        const shortSha = fullSha.length > 19 ? `${fullSha.slice(0, 19)}…` : fullSha;
        const isCopied = copiedShaId === i.id;
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-medium text-foreground">{i.repository}</span>
              <Badge
                variant={i.dangling ? 'outline' : 'secondary'}
                className="font-mono text-[11px]"
              >
                {i.tag}
              </Badge>
            </div>
            <div className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <span className="max-w-[148px] truncate" title={fullSha}>
                {shortSha}
              </span>
              {fullSha && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="size-5 shrink-0"
                  title="Copy full SHA256"
                  aria-label="Copy SHA256"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard?.writeText(fullSha);
                    setCopiedShaId(i.id);
                    toast.push('SHA256 Copied', shortSha);
                    window.setTimeout(() => setCopiedShaId(null), 1600);
                  }}
                >
                  {isCopied ? (
                    <Check className="size-3 text-status-success" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                </Button>
              )}
              <span>
                · {i.architecture} · {i.registrySource}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      key: 'node',
      header: 'Node',
      sortValue: (i) => i.nodeName,
      cell: (i) => <span className="font-mono text-xs">{i.nodeName}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (i) => (i.inUse ? 'In Use' : i.dangling ? 'Dangling' : 'Unused'),
      cell: (i) =>
        i.inUse ? (
          <StatusBadge status="active" label="In Use" />
        ) : i.dangling ? (
          <StatusBadge status="degraded" label="Dangling" />
        ) : (
          <StatusBadge status="unused" label="Unused" />
        ),
    },
    {
      key: 'size',
      header: 'Size',
      sortValue: (i) => i.sizeMb,
      cell: (i) => <span className="font-mono text-xs tabular-nums">{formatSize(i.sizeMb)}</span>,
    },
    {
      key: 'created',
      header: 'Created',
      hideBelowXl: true,
      sortValue: (i) => i.createdAt,
      cell: (i) => <span className="font-mono text-xs text-muted-foreground">{i.createdAt}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (i) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setInspectTarget(i)}>
            <FileCode2 data-icon="inline-start" className="size-3.5" />
            Inspect
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={i.inUse}
            title={
              i.inUse ? `In use by ${i.usedByContainers.join(', ')}` : 'Delete image from server'
            }
            aria-label="Delete image"
            onClick={() => setDeleteTarget(i)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' ||
    nodeFilter !== 'all' ||
    statusFilter !== 'all' ||
    sourceFilter !== 'all';

  return (
    <>
      <PageHeader
        title={t('pages.images.title')}
        subtitle={t('pages.images.subtitle')}
        actions={
          <>
            <Button
              variant="outline"
              disabled={unusedCount === 0}
              onClick={() => setPruneOpen(true)}
            >
              <Trash2 data-icon="inline-start" className="size-3.5" />
              {t('actions.prune')} ({unusedCount})
            </Button>
            <Button
              variant="default"
              onClick={() => {
                setPullNode(nodes[0]?.name ?? '');
                setPullOpen(true);
              }}
            >
              <Download data-icon="inline-start" className="size-4" />
              Pull Image
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Total Images"
          value={String(images.length)}
          meta={`Across ${nodeOptions.length} servers`}
        />
        <MetricCard
          label="Disk Footprint"
          value={formatSize(totalSizeMb)}
          meta="Combined image layers"
        />
        <MetricCard
          label="In Use"
          value={String(inUseCount)}
          meta="Referenced by containers"
          tone="success"
        />
        <MetricCard
          label="Reclaimable Space"
          value={formatSize(reclaimableMb)}
          meta={`${unusedCount} unused or dangling`}
          tone={reclaimableMb > 500 ? 'warning' : 'brand'}
        />
      </div>

      <ResponsiveDataTable
        title="Container Images"
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search repository, tag, digest, server, or container..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select value={nodeFilter} onValueChange={setNodeFilter}>
              <SelectTrigger size="sm" aria-label="Filter by Node" className="w-full sm:w-[155px]">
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

            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as 'all' | 'in_use' | 'unused' | 'dangling')}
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
                  <SelectItem value="dangling">Dangling</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select value={sourceFilter} onValueChange={setSourceFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by Registry"
                className="w-full sm:w-[175px]"
              >
                <SelectValue placeholder="All Registries" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Registries</SelectItem>
                  {sourceOptions.map((src) => (
                    <SelectItem key={src} value={src}>
                      {src}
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
                  setNodeFilter('all');
                  setStatusFilter('all');
                  setSourceFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(i) => i.id}
        columns={columns}
        defaultSort={{ key: 'size', dir: 'desc' }}
        emptyState={
          <EmptyState
            icon={<Disc3 className="size-5" />}
            title="No images match your filters"
            description="Try clearing your search or selecting another server or status."
          />
        }
        renderMobileCard={(i) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-xs font-semibold">{i.repository}</span>
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {i.tag}
                </Badge>
              </div>
              <StatusBadge
                status={i.inUse ? 'active' : i.dangling ? 'degraded' : 'unused'}
                label={i.inUse ? 'In Use' : i.dangling ? 'Dangling' : 'Unused'}
              />
            </div>
            <div className="font-mono text-xs tabular-nums text-muted-foreground">
              {i.nodeName} · {formatSize(i.sizeMb)} · {i.architecture} · {i.registrySource}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => setInspectTarget(i)}>
                <FileCode2 data-icon="inline-start" className="size-3.5" />
                Inspect
              </Button>
              {!i.inUse && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(i)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        )}
      />

      {/* Pull Image Modal */}
      <Modal
        open={pullOpen}
        title="Pull Container Image"
        description="Download an OCI container image to a target server in your cluster."
        onClose={() => setPullOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setPullOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handlePull} disabled={!pullRef.trim()}>
              Pull Image
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="img-ref">Image Reference</FieldLabel>
            <Input
              id="img-ref"
              value={pullRef}
              onChange={(e) => setPullRef(e.target.value)}
              placeholder="e.g. redis:7-alpine or ghcr.io/org/app:v1.2"
              className="font-mono text-xs"
            />
            <FieldDescription>
              If no tag is specified, <code className="font-mono">:latest</code> will be pulled.
            </FieldDescription>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="img-node">Target Server</FieldLabel>
              <Select value={pullNode} onValueChange={setPullNode}>
                <SelectTrigger id="img-node" className="w-full font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {nodes.map((n) => (
                      <SelectItem key={n.id} value={n.name}>
                        {n.name} ({n.architecture})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="img-reg">Registry Credentials</FieldLabel>
              <Select value={pullSource} onValueChange={setPullSource}>
                <SelectTrigger id="img-reg" className="w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="Docker Hub">Public / Docker Hub</SelectItem>
                    {registries.map((r) => (
                      <SelectItem key={r.id} value={r.name}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
        </FieldGroup>
      </Modal>

      {/* Inspect Image Modal */}
      <Modal
        open={inspectTarget !== null}
        size="lg"
        title={`Image Details — ${inspectTarget ? `${inspectTarget.repository}:${inspectTarget.tag}` : ''}`}
        description={`Stored on ${inspectTarget?.nodeName ?? ''} (${inspectTarget?.architecture ?? ''}).`}
        onClose={() => setInspectTarget(null)}
        footer={
          <Button variant="outline" onClick={() => setInspectTarget(null)}>
            Close
          </Button>
        }
      >
        {inspectTarget && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Size</span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatSize(inspectTarget.sizeMb)}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Layers</span>
                <span className="font-mono tabular-nums">{inspectTarget.layersCount}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Created</span>
                <span className="font-mono">{inspectTarget.createdAt}</span>
              </div>
              <div className="col-span-2 flex flex-col gap-0.5 sm:col-span-3">
                <span className="text-muted-foreground">Full Digest</span>
                <span className="break-all font-mono text-[11px] text-foreground">
                  {inspectTarget.digest}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                <span className="font-medium text-foreground">Used By Containers</span>
                {inspectTarget.usedByContainers.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {inspectTarget.usedByContainers.map((c) => (
                      <Badge key={c} variant="secondary" className="font-mono text-[11px]">
                        {c}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground">Not referenced by any container</span>
                )}
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                <span className="font-medium text-foreground">Exposed Ports</span>
                {inspectTarget.exposedPorts.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {inspectTarget.exposedPorts.map((p) => (
                      <Badge key={p} variant="outline" className="font-mono text-[11px]">
                        {p}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground">None declared</span>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDestructiveDialog
        open={pruneOpen}
        title="Prune unused container images?"
        description={`Removes ${unusedCount} unused and dangling image(s), reclaiming approximately ${formatSize(reclaimableMb)}. Active and pinned releases remain protected.`}
        confirmPhrase="prune"
        confirmLabel="Prune Unused Images"
        onCancel={() => setPruneOpen(false)}
        onConfirm={() => {
          pruneImages.mutate(nodeFilter === 'all' ? undefined : nodeFilter, {
            onSuccess: (res) => {
              toast.push(
                'Images Pruned',
                `Removed ${res.removedCount} image(s) and reclaimed ${formatSize(res.reclaimedMb)}.`,
              );
            },
          });
          setPruneOpen(false);
        }}
      />

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete image ${deleteTarget ? `${deleteTarget.repository}:${deleteTarget.tag}` : ''}?`}
        description="Removes this unused image from the server's local Docker cache."
        confirmPhrase={deleteTarget ? `${deleteTarget.repository}:${deleteTarget.tag}` : ''}
        confirmLabel="Delete Image"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteImage.mutate(deleteTarget.id);
            toast.push('Image Deleted', `${deleteTarget.repository}:${deleteTarget.tag}`);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
