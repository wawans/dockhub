import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

export const RETENTION_PRESETS = [
  { label: 'Compact (3d / 2w / 1m)', daily: 3, weekly: 2, monthly: 1 },
  { label: 'Standard (7d / 4w / 3m)', daily: 7, weekly: 4, monthly: 3 },
  { label: 'Extended (14d / 8w / 12m)', daily: 14, weekly: 8, monthly: 12 },
] as const;

interface RetentionPolicyFieldsProps {
  idPrefix: string;
  daily: number;
  weekly: number;
  monthly: number;
  onChange: (next: { daily: number; weekly: number; monthly: number }) => void;
}

export function RetentionPolicyFields({
  idPrefix,
  daily,
  weekly,
  monthly,
  onChange,
}: RetentionPolicyFieldsProps) {
  const totalKept = Math.max(1, daily) + Math.max(0, weekly) + Math.max(0, monthly);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">Retention Policy</span>
        <div className="flex flex-wrap gap-1.5">
          {RETENTION_PRESETS.map((preset) => {
            const active =
              daily === preset.daily && weekly === preset.weekly && monthly === preset.monthly;
            return (
              <Button
                key={preset.label}
                type="button"
                size="xs"
                variant={active ? 'secondary' : 'outline'}
                onClick={() =>
                  onChange({
                    daily: preset.daily,
                    weekly: preset.weekly,
                    monthly: preset.monthly,
                  })
                }
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-ret-daily`}>Keep Daily</FieldLabel>
          <Input
            id={`${idPrefix}-ret-daily`}
            type="number"
            min={1}
            max={365}
            value={daily}
            onChange={(e) =>
              onChange({
                daily: Math.max(1, Number(e.target.value) || 1),
                weekly,
                monthly,
              })
            }
            className="font-mono text-xs"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-ret-weekly`}>Keep Weekly</FieldLabel>
          <Input
            id={`${idPrefix}-ret-weekly`}
            type="number"
            min={0}
            max={52}
            value={weekly}
            onChange={(e) =>
              onChange({
                daily,
                weekly: Math.max(0, Number(e.target.value) || 0),
                monthly,
              })
            }
            className="font-mono text-xs"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-ret-monthly`}>Keep Monthly</FieldLabel>
          <Input
            id={`${idPrefix}-ret-monthly`}
            type="number"
            min={0}
            max={36}
            value={monthly}
            onChange={(e) =>
              onChange({
                daily,
                weekly,
                monthly: Math.max(0, Number(e.target.value) || 0),
              })
            }
            className="font-mono text-xs"
          />
        </Field>
      </div>

      <FieldDescription>
        Keeps up to {totalKept} snapshots per destination ({daily} daily, {weekly} weekly, {monthly}{' '}
        monthly). Older backups are automatically pruned only after a new backup completes cleanly.
      </FieldDescription>
    </div>
  );
}
