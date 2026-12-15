import { useSystemVersion } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  BACKUP_CRON_PRESETS,
  TASK_CRON_PRESETS,
  describeCron,
  formatCronNextRun,
  parseCronExpression,
} from '@/lib/cron';
import { CalendarClock, Clock } from 'lucide-react';
import { useMemo } from 'react';

interface CronScheduleInputProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  presetKind?: 'backup' | 'task';
  className?: string;
}

export function CronScheduleInput({
  id,
  label = 'Cron Schedule',
  value,
  onChange,
  presetKind = 'task',
  className,
}: CronScheduleInputProps) {
  const { data: sysVer } = useSystemVersion();
  const timezone = sysVer?.timezone || 'UTC';
  const presets = presetKind === 'backup' ? BACKUP_CRON_PRESETS : TASK_CRON_PRESETS;

  const parsed = useMemo(() => parseCronExpression(value), [value]);
  const description = useMemo(() => describeCron(value, timezone), [value, timezone]);
  const nextRun = useMemo(
    () => (parsed.valid ? formatCronNextRun(value, timezone) : null),
    [parsed.valid, value, timezone],
  );

  return (
    <Field className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>
          {label}{' '}
          <span className="font-mono text-[11px] font-normal text-muted-foreground">
            ({timezone})
          </span>
        </FieldLabel>
        <div className="flex flex-wrap items-center gap-1">
          {presets.map((preset) => {
            const active = value.trim() === preset.expression;
            return (
              <Button
                key={preset.expression}
                type="button"
                size="xs"
                variant={active ? 'secondary' : 'outline'}
                onClick={() => onChange(preset.expression)}
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      </div>

      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={presetKind === 'backup' ? '0 2 * * *' : '0 * * * *'}
        className="font-mono text-xs"
        aria-invalid={!parsed.valid}
      />

      <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-foreground">
            <Clock className="size-3.5 shrink-0 text-brand" />
            <span className="font-medium">
              {parsed.valid ? description : 'Invalid cron expression'}
            </span>
          </div>
          {nextRun && (
            <div className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <CalendarClock className="size-3 shrink-0" />
              <span>Next: {nextRun}</span>
            </div>
          )}
        </div>
        <div className="font-mono text-[11px] text-muted-foreground">
          Format: min (0–59) · hour (0–23) · day (1–31) · month (1–12) · weekday (0–6, Sun=0)
        </div>
      </div>

      {!parsed.valid && parsed.error && <FieldError>{parsed.error}</FieldError>}
    </Field>
  );
}
