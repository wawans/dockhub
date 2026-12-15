import { useCheckSystemUpdates, useSystemVersion } from '@/api/queries';
import { DockhubMark } from '@/components/patterns/DockhubLogo';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Copy, ExternalLink, RefreshCw, Terminal } from 'lucide-react';

const UPDATE_STEPS = [
  '1. Pre-Flight Check (Docker daemon, compose file & .env verification)',
  '2. Verify Release Checksum (SHA-256 verification on official release assets)',
  '3. Pre-Upgrade Snapshot (PostgreSQL pg_dump + .env & compose backup)',
  '4. Apply Update (Update DOCKHUB_VERSION, pull images, recreate & migrate DB)',
  '5. Post-Upgrade Health Verification (Internal /api/v1/health check)',
  '6. Auto-Rollback on Failure (Restore previous .env & Control Plane version)',
];

export function AboutTab() {
  const toast = useToast();
  const sudo = useSudoMode();
  const { data: versionInfo, isLoading } = useSystemVersion();
  const checkUpdates = useCheckSystemUpdates();

  const installedVersion = versionInfo?.installedVersion ?? (isLoading ? 'Checking...' : '1.0.0');
  const latestVersion = versionInfo?.latestVersion ?? installedVersion;
  const updateAvailable = versionInfo?.updateAvailable ?? false;
  const updateCommand =
    versionInfo?.updateCommand ?? `sudo dockhub server update --version=${latestVersion}`;
  const checkedLabel = versionInfo?.checkedAt
    ? new Date(versionInfo.checkedAt).toLocaleString()
    : 'Not checked yet';

  const copyUpdateCommand = () => {
    sudo.requireSudo(`copy Control Plane update command for ${latestVersion}`, () => {
      void navigator.clipboard.writeText(updateCommand);
      toast.push(
        'Update Command Copied',
        'Run this command on your Control Plane host to execute the 6-step safe self-update.',
      );
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <DockhubMark size="sm" />
              <span>Dockhub Control Plane</span>
            </CardTitle>
            <CardDescription>
              Self-hosted multi-server Docker orchestration control plane
            </CardDescription>
            <CardAction>
              <StatusBadge
                status={updateAvailable ? 'pending' : 'active'}
                label={installedVersion}
              />
            </CardAction>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Installed Version</span>
                <span className="font-semibold text-foreground">{installedVersion}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Latest Available</span>
                <span
                  className={
                    updateAvailable
                      ? 'font-semibold text-status-warning'
                      : 'font-semibold text-status-success'
                  }
                >
                  {latestVersion}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Runtime Stack</span>
                <span className="text-foreground">
                  {versionInfo?.runtimeStack ?? 'PHP 8.4 · Laravel 13 · Go 1.24 · React 19'}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">Last Checked</span>
                <span className="text-foreground">{checkedLabel}</span>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={checkUpdates.isPending}
              onClick={() => {
                checkUpdates.mutate(undefined, {
                  onSuccess: (res) => {
                    toast.push(
                      res.updateAvailable ? 'Update Available' : 'Up to Date',
                      res.updateAvailable
                        ? `Found ${res.latestVersion} (installed: ${res.installedVersion}).`
                        : `Control Plane is running the latest version (${res.installedVersion}).`,
                    );
                  },
                  onError: (err) => {
                    toast.push(
                      'Version Check Failed',
                      err instanceof Error ? err.message : 'Unable to reach release feed.',
                    );
                  },
                });
              }}
            >
              <RefreshCw
                data-icon="inline-start"
                className={checkUpdates.isPending ? 'animate-spin' : ''}
              />
              <span>Check for Updates</span>
            </Button>
            <Button variant="default" size="sm" onClick={copyUpdateCommand}>
              <Copy data-icon="inline-start" />
              <span>Copy Update Command</span>
            </Button>
            {versionInfo?.releaseUrl && (
              <Button variant="ghost" size="sm" asChild>
                <a href={versionInfo.releaseUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink data-icon="inline-start" />
                  <span>Releases</span>
                </a>
              </Button>
            )}
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Terminal className="size-4 text-brand" />
              <span>Host Upgrade Command</span>
            </CardTitle>
            <CardDescription>
              Run via the detached host CLI or systemd unit so worker workloads remain unaffected
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="rounded-lg border border-border bg-terminal-bg p-3 font-mono text-xs text-terminal-fg">
              {updateCommand}
            </div>
            {versionInfo?.releaseNotes ? (
              <div className="flex flex-col gap-1 rounded-lg border border-border bg-background p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="secondary" className="font-mono font-semibold">
                    {latestVersion}
                  </Badge>
                  {versionInfo.publishedAt && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {new Date(versionInfo.publishedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {versionInfo.releaseNotes}
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No newer release notes available yet. Click <strong>Check for Updates</strong> to
                query the latest release metadata.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>6-Step Safe Self-Update Pipeline</CardTitle>
          <CardDescription>
            Executed on the Control Plane host via{' '}
            <code className="font-mono">dockhub server update</code> or{' '}
            <code className="font-mono">systemctl start dockhub-updater</code>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {UPDATE_STEPS.map((label) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
            >
              <span className="text-foreground">{label}</span>
              <Badge variant="outline" className="font-mono text-[11px]">
                host CLI
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
