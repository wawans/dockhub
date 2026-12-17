import {
  useDeployments,
  useRollbackDeployment,
  useToggleDeploymentPin,
  useTriggerApplicationDeploy,
} from '@/api/queries';
import type { ApplicationItem, DeploymentItem } from '@/api/types';
import { Modal } from '@/components/patterns/ModalDialog';
import { MultiSelectFilter } from '@/components/patterns/MultiSelectFilter';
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
  Globe,
  KeyRound,
  Pin,
  PinOff,
  Rocket,
  RotateCcw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

interface ScopedDeploymentsPanelProps {
  projectSlug: string;
  environmentId: string;
  fixedApp?: ApplicationItem;
  onJumpToSection?: (section: 'environment' | 'domains') => void;
}

export function ScopedDeploymentsPanel({
  projectSlug,
  environmentId,
  fixedApp,
  onJumpToSection,
}: ScopedDeploymentsPanelProps) {
  const toast = useToast();
  const { data: allDeployments = [] } = useDeployments();
  const togglePin = useToggleDeploymentPin();
  const rollbackMutation = useRollbackDeployment();
  const triggerDeploy = useTriggerApplicationDeploy();

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilters, setScopeFilters] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<DeploymentItem | null>(null);

  const scopedDeployments = useMemo(() => {
    return allDeployments.filter((d) => {
      if (fixedApp) {
        return (
          d.appId === fixedApp.id || (d.appName === fixedApp.name && d.projectSlug === projectSlug)
        );
      }
      return d.projectSlug === projectSlug && d.environmentId === environmentId;
    });
  }, [allDeployments, projectSlug, environmentId, fixedApp]);

  const statusOptions = useMemo(
    () => Array.from(new Set(scopedDeployments.map((d) => d.status))),
    [scopedDeployments],
  );

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedDeployments.filter((d) => {
      if (scopeFilters.length > 0) {
        const matchesScope =
          (scopeFilters.includes('active') && d.isActive) ||
          (scopeFilters.includes('pinned') && d.isPinned);
        if (!matchesScope) return false;
      }
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (q) {
        const hay =
          `${d.appName} ${d.commitSha} ${d.commitMessage} ${d.buildNode} ${d.targetNode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedDeployments, searchQuery, scopeFilters, statusFilter]);

  const activeInFlight = useMemo(
    () =>
      scopedDeployments.find((d) => ['queued', 'building', 'deploying'].includes(d.status)) ?? null,
    [scopedDeployments],
  );

  const selected: DeploymentItem | null = selectedId
    ? (scopedDeployments.find((d) => d.id === selectedId) ?? activeInFlight)
    : activeInFlight;

  const handleDeployNow = () => {
    if (!fixedApp) return;
    triggerDeploy.mutate(fixedApp.id, {
      onSuccess: (created) => {
        setSelectedId(created.id);
        toast.push(
          'Deployment Started',
          `${fixedApp.name} is rolling out on ${fixedApp.nodeName}.`,
        );
      },
    });
  };

  // Dedicated first-deploy empty state for newly created applications
  if (fixedApp && scopedDeployments.length === 0) {
    return (
      <Card>
        <CardContent className="py-10">
          <EmptyState
            icon={<Rocket className="size-6 text-brand" />}
            title="Ready for first deployment"
            description={`${fixedApp.name} has been created and saved in ${fixedApp.environment}. Configure your environment variables or domains first, then deploy when ready.`}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onJumpToSection && (
                  <>
                    <Button variant="outline" onClick={() => onJumpToSection('environment')}>
                      <KeyRound data-icon="inline-start" />
                      <span>Environment</span>
                    </Button>
                    <Button variant="outline" onClick={() => onJumpToSection('domains')}>
                      <Globe data-icon="inline-start" />
                      <span>Domains</span>
                    </Button>
                  </>
                )}
                <Button
                  variant="default"
                  disabled={triggerDeploy.isPending}
                  onClick={handleDeployNow}
                >
                  <Rocket data-icon="inline-start" />
                  <span>Deploy</span>
                </Button>
              </div>
            }
          />
        </CardContent>
      </Card>
    );
  }

  const columns: ColumnDef<DeploymentItem>[] = [
    {
      key: 'app',
      header: fixedApp ? 'Release / Commit' : 'Application',
      sortValue: (d) => `${d.appName} ${d.commitSha}`,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {!fixedApp && <span className="font-medium">{d.appName}</span>}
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
          <span className="max-w-md truncate text-xs text-muted-foreground">{d.commitMessage}</span>
        </div>
      ),
    },
    {
      key: 'nodes',
      header: 'Build → Target',
      hideBelowXl: true,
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
      cell: (d) => (
        <div className="flex flex-col gap-1">
          <StatusBadge status={d.status} />
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {d.duration} · {d.createdAt}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={selectedId === d.id ? 'default' : 'outline'}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedId(selectedId === d.id ? null : d.id);
            }}
          >
            <FileText data-icon="inline-start" />
            <span>Logs</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              togglePin.mutate(d.id);
              toast.push(
                d.isPinned ? 'Release Unpinned' : 'Release Pinned',
                `${d.appName}@${d.commitSha}`,
                'info',
              );
            }}
          >
            {d.isPinned ? <PinOff data-icon="inline-start" /> : <Pin data-icon="inline-start" />}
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
              <RotateCcw data-icon="inline-start" />
              <span>Rollback</span>
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <ResponsiveDataTable
        title={fixedApp ? `Deployments for ${fixedApp.name}` : 'Project Deployment History'}
        headerAction={
          fixedApp ? (
            <Button
              size="sm"
              variant="default"
              disabled={triggerDeploy.isPending}
              onClick={handleDeployNow}
            >
              <Rocket data-icon="inline-start" />
              <span>Deploy</span>
            </Button>
          ) : undefined
        }
        toolbar={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search commit, message, or server..."
                className="pl-8"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <MultiSelectFilter
                label="Scope"
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'pinned', label: 'Pinned' },
                ]}
                selected={scopeFilters}
                onChange={setScopeFilters}
              />
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[140px]">
                  <SelectValue placeholder="Status" />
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
            </div>
          </div>
        }
        rows={filteredDeployments}
        rowKey={(d) => d.id}
        onRowClick={(d) => setSelectedId(selectedId === d.id ? null : d.id)}
        columns={columns}
        emptyMessage="No deployments found in this environment."
        renderMobileCard={(d) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium">{d.appName}</span>
                <Badge variant="secondary" className="font-mono text-[10px]">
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
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedId(selectedId === d.id ? null : d.id);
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
                  Rollback
                </Button>
              )}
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
                Build &amp; Rollout Logs — {selected.appName}@{selected.commitSha}
              </span>
            </CardTitle>
            <CardDescription>
              {selected.commitMessage} · {selected.buildNode} → {selected.targetNode}
            </CardDescription>
            <CardAction>
              <Button size="icon-sm" variant="ghost" onClick={() => setSelectedId(null)}>
                <X />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/40 p-3.5 font-mono text-xs leading-relaxed text-foreground">
              {selected.logs.join('\n')}
            </pre>
          </CardContent>
        </Card>
      )}

      <Modal
        open={rollbackTarget !== null}
        title={`Rollback ${rollbackTarget?.appName ?? ''}?`}
        description="Traffic will switch immediately back to this retained release image."
        onClose={() => setRollbackTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRollbackTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={() => {
                if (!rollbackTarget) return;
                rollbackMutation.mutate(rollbackTarget.id, {
                  onSuccess: () => {
                    toast.push(
                      'Rollback Completed',
                      `Switched ${rollbackTarget.appName} back to ${rollbackTarget.commitSha}.`,
                    );
                    setRollbackTarget(null);
                  },
                });
              }}
            >
              Confirm Rollback
            </Button>
          </>
        }
      >
        <Alert className="border-status-warning-border bg-status-warning-bg/60">
          <AlertTriangle className="text-status-warning" />
          <AlertTitle className="text-xs">Database migrations are not reversed</AlertTitle>
          <AlertDescription className="text-xs">
            Rolling back restores container release{' '}
            <code className="font-mono">{rollbackTarget?.commitSha}</code>. Ensure your database
            schema remains backward compatible.
          </AlertDescription>
        </Alert>
      </Modal>
    </div>
  );
}
