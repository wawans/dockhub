import {
  useDeleteApplication,
  useNodes,
  useResourcePlans,
  useUpdateApplication,
} from '@/api/queries';
import type { AppProcessItem, ApplicationItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { Cpu, Server, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface AppSettingsTabProps {
  app: ApplicationItem;
  onDeleted: () => void;
}

export function AppSettingsTab({ app, onDeleted }: AppSettingsTabProps) {
  const toast = useToast();
  const sudo = useSudoMode();
  const { data: nodes = [] } = useNodes();
  const { data: plans = [] } = useResourcePlans();
  const updateApp = useUpdateApplication();
  const deleteApp = useDeleteApplication();

  const runtimeNodes = useMemo(() => nodes.filter((n) => n.roles.includes('runtime')), [nodes]);
  const builderNodes = useMemo(() => nodes.filter((n) => n.roles.includes('builder')), [nodes]);

  const [name, setName] = useState(app.name);
  const [nodeName, setNodeName] = useState(app.nodeName);
  const [buildNodeName, setBuildNodeName] = useState(app.buildNodeName);
  const [maxRetained, setMaxRetained] = useState(String(app.maxRetainedReleases));
  const [processes, setProcesses] = useState<AppProcessItem[]>(app.processes);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    setName(app.name);
    setNodeName(app.nodeName);
    setBuildNodeName(app.buildNodeName);
    setMaxRetained(String(app.maxRetainedReleases));
    setProcesses(app.processes);
  }, [app]);

  const planOptions = useMemo(
    () =>
      plans.map((p) => ({
        id: p.id,
        name: p.name,
        label: p.isUnlimited ? 'Unlimited' : `${p.name} (${p.cpu} / ${p.ram})`,
      })),
    [plans],
  );

  const resolveProcessPlanId = (proc: AppProcessItem): string => {
    if (proc.resourcePlanId && planOptions.some((pl) => pl.id === proc.resourcePlanId)) {
      return proc.resourcePlanId;
    }
    const byName = planOptions.find(
      (pl) =>
        pl.name.toLowerCase() === proc.planName.toLowerCase() ||
        pl.label.toLowerCase() === proc.planName.toLowerCase(),
    );
    return byName?.id ?? 'unlimited';
  };

  const handleSaveGeneral = () => {
    const cleaned = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleaned) return;
    updateApp.mutate(
      {
        id: app.id,
        input: {
          name: cleaned,
          nodeName,
          buildNodeName,
          maxRetainedReleases: Math.max(1, Math.min(20, Number(maxRetained) || 3)),
        },
      },
      {
        onSuccess: (updated) => {
          toast.push('Application Settings Saved', `${updated.name} configuration updated.`);
        },
        onError: (err) => {
          toast.push(
            'Save Failed',
            err instanceof Error ? err.message : 'Unable to save application settings.',
            'error',
          );
        },
      },
    );
  };

  const handleSaveProcesses = () => {
    updateApp.mutate(
      { id: app.id, input: { processes } },
      {
        onSuccess: () => {
          toast.push(
            'Processes & Scaling Updated',
            `Saved replicas and resource plans for ${app.name}.`,
          );
        },
        onError: (err) => {
          toast.push(
            'Scaling Save Failed',
            err instanceof Error ? err.message : 'Unable to save process scaling settings.',
            'error',
          );
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* General & Placement */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Server className="size-4 text-brand" />
            <span>General &amp; Server Placement</span>
          </CardTitle>
          <CardDescription>
            Rename this application, choose which runtime and build servers run it, and control
            release retention.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="app-set-name">Application Name</FieldLabel>
                <Input
                  id="app-set-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="app-set-retention">Max Retained Releases</FieldLabel>
                <Input
                  id="app-set-retention"
                  type="number"
                  min={1}
                  max={20}
                  value={maxRetained}
                  onChange={(e) => setMaxRetained(e.target.value)}
                  className="font-mono text-xs"
                />
                <FieldDescription>
                  Active and pinned releases are always protected from automatic pruning.
                </FieldDescription>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Target Runtime Server</FieldLabel>
                <Select value={nodeName} onValueChange={setNodeName}>
                  <SelectTrigger className="w-full font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {runtimeNodes.map((n) => (
                        <SelectItem key={n.id} value={n.name} className="font-mono text-xs">
                          {n.name} ({n.privateIp})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              {app.sourceType === 'git' && (
                <Field>
                  <FieldLabel>Build Server</FieldLabel>
                  <Select value={buildNodeName} onValueChange={setBuildNodeName}>
                    <SelectTrigger className="w-full font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(builderNodes.length > 0 ? builderNodes : nodes).map((n) => (
                          <SelectItem key={n.id} value={n.name} className="font-mono text-xs">
                            {n.name} ({n.architecture})
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex justify-end">
          <Button
            variant="default"
            size="sm"
            disabled={!name.trim() || updateApp.isPending}
            onClick={handleSaveGeneral}
          >
            Save Settings
          </Button>
        </CardFooter>
      </Card>

      {/* Processes & Scaling (Resource Plan & Replicas) */}
      {processes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Cpu className="size-4 text-brand" />
              <span>Processes &amp; Scaling</span>
            </CardTitle>
            <CardDescription>
              Adjust replica counts and Resource Plans for each process type (web, queue workers,
              scheduler).
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {processes.map((proc) => (
              <div
                key={proc.id}
                className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{proc.name}</span>
                    <Badge variant="secondary" className="font-mono text-[10px] uppercase">
                      {proc.type}
                    </Badge>
                    <StatusBadge status={proc.status} />
                  </div>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {proc.command}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Replicas</span>
                    <Input
                      type="number"
                      min={0}
                      max={20}
                      value={proc.replicas}
                      onChange={(e) => {
                        const nextRep = Math.max(0, Math.min(20, Number(e.target.value) || 0));
                        setProcesses((prev) =>
                          prev.map((p) => (p.id === proc.id ? { ...p, replicas: nextRep } : p)),
                        );
                      }}
                      className="h-8 w-20 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <Select
                    value={resolveProcessPlanId(proc)}
                    onValueChange={(nextPlanId) => {
                      const matched = planOptions.find((pl) => pl.id === nextPlanId);
                      setProcesses((prev) =>
                        prev.map((p) =>
                          p.id === proc.id
                            ? {
                                ...p,
                                resourcePlanId: nextPlanId === 'unlimited' ? null : nextPlanId,
                                planName: matched ? matched.name : 'Unlimited',
                              }
                            : p,
                        ),
                      );
                    }}
                  >
                    <SelectTrigger className="w-56 font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {!planOptions.some((pl) => pl.name.toLowerCase() === 'unlimited') && (
                          <SelectItem value="unlimited" className="font-mono text-xs">
                            Unlimited
                          </SelectItem>
                        )}
                        {planOptions.map((pl) => (
                          <SelectItem key={pl.id} value={pl.id} className="font-mono text-xs">
                            {pl.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ))}
          </CardContent>
          <CardFooter className="flex justify-end">
            <Button
              variant="default"
              size="sm"
              disabled={updateApp.isPending}
              onClick={handleSaveProcesses}
            >
              Save Scaling
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* Danger Zone */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
          <CardDescription>
            Deleting {app.name} stops its containers and removes its domain routes and deployment
            settings. Protected by 15-minute Sudo confirmation.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2 data-icon="inline-start" />
            <span>Delete Application</span>
          </Button>
        </CardFooter>
      </Card>

      <ConfirmDestructiveDialog
        open={deleteOpen}
        title={`Delete application ${app.name}?`}
        description="This permanently stops containers and removes this application from the environment."
        confirmPhrase={app.name}
        confirmLabel="Delete Application"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false);
          sudo.requireSudo(`delete application "${app.name}"`, () => {
            deleteApp.mutate(app.id, {
              onSuccess: () => {
                toast.push('Application Deleted', app.name);
                onDeleted();
              },
            });
          });
        }}
      />
    </div>
  );
}
