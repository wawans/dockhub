import { cn } from '@/lib/utils';

export interface ProviderPresetOption<T extends string> {
  id: T;
  name: string;
  hint: string;
}

interface ProviderPresetPickerProps<T extends string> {
  items: ProviderPresetOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function ProviderPresetPicker<T extends string>({
  items,
  value,
  onChange,
}: ProviderPresetPickerProps<T>) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={cn(
              'flex cursor-pointer flex-col items-start gap-0.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
              selected
                ? 'border-brand bg-brand-soft'
                : 'border-border bg-background hover:bg-muted',
            )}
          >
            <span className="text-xs font-semibold text-foreground">{item.name}</span>
            <span className="line-clamp-1 text-[11px] text-muted-foreground">{item.hint}</span>
          </button>
        );
      })}
    </div>
  );
}
