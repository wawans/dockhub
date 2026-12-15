import { useContainers, useNodes, useVolumes } from '@/api/queries';
import type { ApplicationItem } from '@/api/types';
import { LiveTerminal } from '@/components/patterns/LiveTerminal';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ContainersTable } from '@/features/docker/ContainersPage';
import { VolumesTable } from '@/features/docker/VolumesPage';
import { Box, HardDrive, Terminal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

export type AppContainersSubTab = 'containers' | 'volumes' | 'logs';

interface AppContainersTabProps {
  app: ApplicationItem;
  subTab: AppContainersSubTab;
}

export function AppContainersTab({ app, subTab }: AppContainersTabProps) {
  const { data: allContainers = [] } = useContainers();
  const { data: allVolumes = [] } = useVolumes();
  const { data: nodes = [] } = useNodes();

  const appContainers = useMemo(() => {
    const allowed = new Set(app.containerNames);
    if (allowed.size === 0) return [];
    return allContainers.filter((c) => allowed.has(c.name));
  }, [allContainers, app.containerNames]);

  const appVolumes = useMemo(() => {
    const allowed = new Set(app.containerNames);
    if (allowed.size === 0) return [];
    return allVolumes.filter((v) => v.attachedContainers.some((ctr) => allowed.has(ctr)));
  }, [allVolumes, app.containerNames]);

  const [selectedContainerId, setSelectedContainerId] = useState(appContainers[0]?.id ?? '');

  useEffect(() => {
    if (appContainers.length === 0) {
      setSelectedContainerId('');
      return;
    }
    if (!appContainers.some((c) => c.id === selectedContainerId)) {
      setSelectedContainerId(appContainers[0]?.id ?? '');
    }
  }, [appContainers, selectedContainerId]);

  const selectedContainer =
    appContainers.find((c) => c.id === selectedContainerId) ?? appContainers[0] ?? null;
  const resolvedNodeId =
    nodes.find((n) => n.name === (selectedContainer?.nodeName ?? app.nodeName))?.id ??
    app.nodeId ??
    '';

  if (subTab === 'containers') {
    if (appContainers.length === 0) {
      return (
        <EmptyState
          icon={<Box className="size-5" />}
          title="No running containers yet"
          description={`Deploy ${app.name} first to provision and inspect live containers on ${app.nodeName}.`}
        />
      );
    }
    return <ContainersTable allowedNames={app.containerNames} />;
  }

  if (subTab === 'volumes') {
    if (appVolumes.length === 0) {
      return (
        <EmptyState
          icon={<HardDrive className="size-5" />}
          title="No volumes attached to this application"
          description={
            appContainers.length === 0
              ? `Deploy ${app.name} first. Any named Docker volumes mounted by its containers will appear here.`
              : `No named Docker volumes are currently mounted by ${app.name}'s containers.`
          }
        />
      );
    }
    return (
      <VolumesTable
        allowedContainerNames={app.containerNames}
        fixedNodeName={app.nodeName}
        showHeaderActions
      />
    );
  }

  if (!selectedContainer || !resolvedNodeId) {
    return (
      <EmptyState
        icon={<Terminal className="size-5" />}
        title="No container logs available yet"
        description={`Deploy ${app.name} to stream live stdout & stderr logs directly from its container.`}
      />
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="inline-flex items-center gap-2">
          <Terminal className="size-4 text-brand" />
          <span>Container Logs</span>
        </CardTitle>
        <CardDescription>
          Live container stdout &amp; stderr output for {app.name}. Registered secrets are
          automatically redacted.
        </CardDescription>
        <CardAction className="flex flex-wrap items-center gap-2">
          <StatusBadge
            status={selectedContainer.state === 'running' ? 'online' : 'stopped'}
            label={selectedContainer.state}
          />
          <Badge variant="outline" className="font-mono text-[10px]">
            Secrets redacted
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {appContainers.length > 1 && (
          <div className="flex items-center gap-2">
            <Select value={selectedContainer.id} onValueChange={setSelectedContainerId}>
              <SelectTrigger className="w-full font-mono text-xs sm:w-72">
                <SelectValue placeholder="Select container" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {appContainers.map((ctr) => (
                    <SelectItem key={ctr.id} value={ctr.id} className="font-mono text-xs">
                      {ctr.name} ({ctr.state})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        )}

        <LiveTerminal
          key={`${resolvedNodeId}:${selectedContainer.id}`}
          kind="container_logs"
          nodeId={resolvedNodeId}
          containerId={selectedContainer.name}
          targetLabel={selectedContainer.name}
          readOnly
        />
      </CardContent>
    </Card>
  );
}
