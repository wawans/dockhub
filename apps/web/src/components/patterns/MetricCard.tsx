import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface MetricCardProps {
  label: string;
  value: string;
  meta?: string;
  percent?: number;
  tone?: 'brand' | 'success' | 'warning' | 'destructive';
}

const barTone = {
  brand: 'bg-brand',
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  destructive: 'bg-status-destructive',
};

export function MetricCard({ label, value, meta, percent, tone = 'brand' }: MetricCardProps) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col justify-between gap-2.5">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          <span className="font-mono text-xl font-semibold tracking-tight tabular-nums text-foreground sm:text-2xl">
            {value}
          </span>
          {meta && (
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{meta}</span>
          )}
        </div>
        {typeof percent === 'number' && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn('h-full rounded-full transition-all', barTone[tone])}
              style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
