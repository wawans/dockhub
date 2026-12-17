import { useDeployments, useRollbackDeployment, useToggleDeploymentPin } from '@/api/queries';
import type { DeploymentItem } from '@/api/types';
import { Modal } from '@/components/patterns/ModalDialog';
import { MultiSelectFilter } from '@/components/patterns/MultiSelectFilter';
import { PageHeader } from '@/components/patterns/PageHeader';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { canRollbackDeployment } from '@/lib/deployments';
import {
  AlertTriangle,
  FileText,
  Pin,
  PinOff,
  Rocket,
  RotateCcw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function DeploymentsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: deployments = [] } = useDeployments();
  const togglePin = useToggleDeploymentPin();
  const rollbackMutation = useRollbackDeployment();

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilters, setScopeFilters] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [envFilter, setEnvFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<DeploymentItem | null>(null);

  const statusOptions = useMemo(
    () => Array.from(new Set(deployments.map((d) => d.status))),
    [deployments],
  );
  const envOptions = useMemo(
    () => Array.from(new Set(deployments.map((d) => d.environment))),
    [deployments],
  );

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployments.filter((d) => {
      if (scopeFilters.length > 0) {
        const matchesScope =
          (scopeFilters.includes('active') && d.isActive) ||
          (scopeFilters.includes('pinned') && d.isPinned);
        if (!matchesScope) return false;
      }
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (envFilter !== 'all' && d.environment !== envFilter) return false;
      if (q) {
        const hay =
          `${d.appName} ${d.commitSha} ${d.commitMessage} ${d.environment} ${d.buildNode} ${d.targetNode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deployments, searchQuery, scopeFilters, statusFilter, envFilter]);

  // Only show Build & Rollout Logs when user explicitly selects an item
  const selected: DeploymentItem | null = selectedId
    ? (deployments.find((d) => d.id === selectedId) ?? null)
    : null;

  const confirmRollback = () => {
    if (!rollbackTarget) return;
    rollbackMutation.mutate(rollbackTarget.id, {
      onSuccess: () => {
        toast.push(
          'Rollback Completed',
          `Traffic for ${rollbackTarget.appName} swapped back to commit ${rollbackTarget.commitSha}.`,
        );
        setRollbackTarget(null);
      },
    });
  };

  const columns: ColumnDef<DeploymentItem>[] = [
    {
      key: 'app',
      header: 'Application',
      sortValue: (d) => `${d.appName} ${d.commitSha}`,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{d.appName}</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {d.environment}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[11px]">
              {d.commitSha}
            </Badge>
            {d.isActive && (
              <Badge
                variant="outline"
                className="border-status-success-border bg-status-success-bg font-mono text-[10px] text-status-success"
              >
                Active
              </Badge>
            )}
            {d.isPinned && <Pin className="size-3.5 text-brand" />}
          </div>
          <span className="text-xs text-muted-foreground">{d.commitMessage}</span>
        </div>
      ),
    },
    {
      key: 'nodes',
      header: 'Build → Runtime',
      sortValue: (d) => `${d.buildNode} ${d.targetNode}`,
      cell: (d) => (
        <span className="font-mono text-xs text-muted-foreground">
          {d.buildNode} → {d.targetNode}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (d) => d.status,
      cell: (d) => <StatusBadge status={d.status} />,
    },
    {
      key: 'meta',
      header: 'Duration',
      hideBelowXl: true,
      sortValue: (d) => d.duration,
      cell: (d) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {d.duration} · {d.createdAt}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={selectedId === d.id ? 'default' : 'outline'}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedId((prev) => (prev === d.id ? null : d.id));
            }}
          >
            <FileText data-icon="inline-start" className="size-3.5" />
            <span>Logs</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              togglePin.mutate(d.id);
              toast.push(
                'Release Pin Updated',
                'Pinned releases are protected from automatic image cleanup.',
              );
            }}
          >
            {d.isPinned ? (
              <PinOff data-icon="inline-start" className="size-3.5" />
            ) : (
              <Pin data-icon="inline-start" className="size-3.5" />
            )}
            <span>{d.isPinned ? 'Unpin' : 'Pin'}</span>
          </Button>
          {canRollbackDeployment(d) && (
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                setRollbackTarget(d);
              }}
            >
              <RotateCcw data-icon="inline-start" className="size-3.5" />
              <span>{t('actions.rollback')}</span>
            </Button>
          )}
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' ||
    scopeFilters.length > 0 ||
    statusFilter !== 'all' ||
    envFilter !== 'all';

  return (
    <>
      <PageHeader title={t('pages.deployments.title')} subtitle={t('pages.deployments.subtitle')} />

      <ResponsiveDataTable
        title="Cluster Deployment History"
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search app, commit, message, or server..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <MultiSelectFilter
              label="Scope"
              selected={scopeFilters}
              onChange={setScopeFilters}
              options={[
                {
                  value: 'active',
                  label: 'Active',
                  count: deployments.filter((d) => d.isActive).length,
                },
                {
                  value: 'pinned',
                  label: 'Pinned',
                  count: deployments.filter((d) => d.isPinned).length,
                },
              ]}
            />

            <Select value={envFilter} onValueChange={setEnvFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by Environment"
                className="w-full sm:w-[155px]"
              >
                <SelectValue placeholder="All Environments" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Environments</SelectItem>
                  {envOptions.map((envName) => (
                    <SelectItem key={envName} value={envName}>
                      {envName}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by Status"
                className="w-full capitalize sm:w-[145px]"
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
                  setScopeFilters([]);
                  setStatusFilter('all');
                  setEnvFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={filteredDeployments}
        rowKey={(d) => d.id}
        columns={columns}
        onRowClick={(d) => setSelectedId((prev) => (prev === d.id ? null : d.id))}
        emptyState={
          <EmptyState
            icon={<Rocket className="size-5" />}
            title="No deployments match your filters"
            description="Adjust your search query or filters to view past releases."
          />
        }
        renderMobileCard={(d) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <span>{d.appName}</span>
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {d.commitSha}
                </Badge>
                {d.isActive && (
                  <Badge
                    variant="outline"
                    className="border-status-success-border bg-status-success-bg font-mono text-[10px] text-status-success"
                  >
                    Active
                  </Badge>
                )}
              </div>
              <StatusBadge status={d.status} />
            </div>
            <p className="text-xs text-muted-foreground">{d.commitMessage}</p>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-muted-foreground">
              <span>
                {d.buildNode} → {d.targetNode}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant={selectedId === d.id ? 'default' : 'outline'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId((prev) => (prev === d.id ? null : d.id));
                  }}
                >
                  Logs
                </Button>
                {canRollbackDeployment(d) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRollbackTarget(d);
                    }}
                  >
                    <RotateCcw data-icon="inline-start" className="size-3.5" />
                    <span>Rollback</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      />

      {selected && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Terminal className="size-4 text-brand" />
              <span>
                Build &amp; Rollout Logs — {selected.appName} ({selected.commitSha})
              </span>
            </CardTitle>
            <CardDescription>
              Sensitive values are automatically masked in deployment logs.
            </CardDescription>
            <CardAction className="flex items-center gap-2">
              <StatusBadge status={selected.status} />
              <Button
                size="icon-sm"
                variant="ghost"
                title="Close logs"
                aria-label="Close logs"
                onClick={() => setSelectedId(null)}
              >
                <X className="size-4" />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-terminal-bg p-4 font-mono text-xs leading-relaxed text-terminal-fg">
              {selected.logs.length > 0
                ? selected.logs.join('\n')
                : 'No deployment logs recorded yet.'}
            </pre>
          </CardContent>
        </Card>
      )}

      {/* Rollback Confirmation Warning Modal */}
      <Modal
        open={rollbackTarget !== null}
        title={`Confirm Rollback — ${rollbackTarget?.appName ?? ''}`}
        description={`Revert live traffic back to retained release ${rollbackTarget?.commitSha ?? ''}.`}
        onClose={() => setRollbackTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRollbackTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmRollback}>
              <RotateCcw data-icon="inline-start" />
              <span>Confirm Rollback</span>
            </Button>
          </>
        }
      >
        <Alert>
          <AlertTriangle />
          <AlertTitle>Traffic &amp; Schema Warning</AlertTitle>
          <AlertDescription>
            Live traffic will immediately switch to image{' '}
            <code className="font-mono">{rollbackTarget?.commitSha}</code>. Database migrations
            executed by newer releases are not automatically rolled back—verify backward
            compatibility before proceeding.
          </AlertDescription>
        </Alert>
      </Modal>
    </>
  );
}
