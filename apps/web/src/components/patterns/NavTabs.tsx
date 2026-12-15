import { Badge } from '@/components/ui/badge';
import { Tabs as ShadcnTabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

interface NavTabsProps<T extends string> {
  items: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function Tabs<T extends string>({ items, value, onChange, className }: NavTabsProps<T>) {
  return (
    <ShadcnTabs
      value={value}
      onValueChange={(next) => onChange(next as T)}
      className={cn('w-full', className)}
    >
      <div className="w-full overflow-x-auto overflow-y-hidden border-b border-border">
        <TabsList
          variant="line"
          className="w-max min-w-full justify-start p-0 pb-1.5 group-data-horizontal/tabs:h-auto"
        >
          {items.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className="flex-none px-3 py-1.5 after:bg-brand data-active:text-foreground"
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                  {item.count}
                </Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    </ShadcnTabs>
  );
}
