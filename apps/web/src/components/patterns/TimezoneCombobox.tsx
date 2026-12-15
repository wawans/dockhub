import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { buildTimezoneOptions, filterTimezoneOptions } from '@/lib/timezones';
import { cn } from '@/lib/utils';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useMemo, useState } from 'react';

export interface TimezoneComboboxProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  className?: string;
}

export function TimezoneCombobox({
  id,
  value,
  onValueChange,
  disabled = false,
  placeholder = 'Select timezone...',
  searchPlaceholder = 'Search timezone or UTC offset...',
  emptyMessage = 'No matching timezone found.',
  className,
}: TimezoneComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const options = useMemo(() => buildTimezoneOptions(value), [value]);
  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );
  const filteredOptions = useMemo(() => filterTimezoneOptions(options, search), [options, search]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch('');
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          // biome-ignore lint/a11y/useSemanticElements: searchable Popover + Command combobox trigger
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('w-full justify-between gap-2 font-normal', className)}
        >
          {value ? (
            <span className="min-w-0 truncate font-mono text-xs sm:text-sm">
              {selectedOption?.value ?? value}
            </span>
          ) : (
            <span className="min-w-0 truncate text-muted-foreground">{placeholder}</span>
          )}
          <span className="flex shrink-0 items-center gap-1.5">
            {selectedOption && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {selectedOption.offsetLabel}
              </span>
            )}
            <ChevronsUpDown data-icon="inline-end" className="opacity-60" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-72 max-w-[calc(100vw-2rem)] p-0"
      >
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            <CommandGroup>
              {filteredOptions.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => {
                    onValueChange(option.value);
                    setOpen(false);
                    setSearch('');
                  }}
                >
                  <Check
                    className={cn(
                      'size-4 shrink-0',
                      option.value === value ? 'opacity-100' : 'opacity-0',
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{option.value}</span>
                  <CommandShortcut className="font-mono tracking-normal tabular-nums">
                    {option.offsetLabel}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
