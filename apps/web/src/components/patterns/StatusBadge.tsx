import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type StatusKind =
  | 'online'
  | 'connected'
  | 'running'
  | 'healthy'
  | 'ssl_active'
  | 'verified'
  | 'completed'
  | 'active'
  | 'queued'
  | 'deploying'
  | 'building'
  | 'restarting'
  | 'pending'
  | 'pending_registration'
  | 'pending_install'
  | 'degraded'
  | 'failed'
  | 'offline'
  | 'unhealthy'
  | 'oom_killed'
  | 'error'
  | 'superseded'
  | 'stopped'
  | 'paused'
  | 'unused'
  | 'maintenance'
  | 'draining'
  | 'unmanaged';

type StatusTone = 'success' | 'warning' | 'destructive' | 'neutral';

const toneByStatus: Record<StatusKind, StatusTone> = {
  online: 'success',
  connected: 'success',
  running: 'success',
  healthy: 'success',
  ssl_active: 'success',
  verified: 'success',
  completed: 'success',
  active: 'success',
  queued: 'warning',
  deploying: 'warning',
  building: 'warning',
  restarting: 'warning',
  pending: 'warning',
  pending_registration: 'warning',
  pending_install: 'warning',
  degraded: 'warning',
  failed: 'destructive',
  offline: 'destructive',
  unhealthy: 'destructive',
  oom_killed: 'destructive',
  error: 'destructive',
  superseded: 'neutral',
  stopped: 'neutral',
  paused: 'neutral',
  unused: 'neutral',
  maintenance: 'neutral',
  draining: 'neutral',
  unmanaged: 'warning',
};

const toneStyles: Record<StatusTone, string> = {
  success: 'text-status-success bg-status-success-bg border-status-success-border',
  warning: 'text-status-warning bg-status-warning-bg border-status-warning-border',
  destructive: 'text-status-destructive bg-status-destructive-bg border-status-destructive-border',
  neutral: 'text-status-neutral bg-status-neutral-bg border-status-neutral-border',
};

interface StatusBadgeProps {
  status: StatusKind;
  label?: string;
  className?: string;
}

export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const tone = toneByStatus[status];
  const display = label ?? status.replaceAll('_', ' ');

  return (
    <Badge
      variant="outline"
      className={cn(
        'gap-1.5 rounded-md px-2 py-0.5 font-medium capitalize',
        toneStyles[tone],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      <span>{display}</span>
    </Badge>
  );
}
