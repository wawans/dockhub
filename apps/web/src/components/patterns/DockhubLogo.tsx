import { cn } from '@/lib/utils';

export type DockhubMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type DockhubMarkVariant = 'tile' | 'glyph' | 'monochrome';

const TILE_SIZE_CLASSES: Record<DockhubMarkSize, string> = {
  xs: 'size-5 rounded-[5px]',
  sm: 'size-6 rounded-[6px]',
  md: 'size-8 rounded-md',
  lg: 'size-10 rounded-lg',
  xl: 'size-12 rounded-xl',
};

const GLYPH_SIZE_CLASSES: Record<DockhubMarkSize, string> = {
  xs: 'size-4',
  sm: 'size-5',
  md: 'size-6',
  lg: 'size-8',
  xl: 'size-10',
};

export interface DockhubMarkProps {
  size?: DockhubMarkSize;
  variant?: DockhubMarkVariant;
  className?: string;
  decorative?: boolean;
}

/**
 * Official Dockhub geometric brand mark ("Modular D-Bay").
 * Uses semantic tokens from `tokens.css` so it stays crisp across Light and Dark modes.
 */
export function DockhubMark({
  size = 'md',
  variant = 'tile',
  className,
  decorative = true,
}: DockhubMarkProps) {
  if (variant === 'tile') {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center bg-brand-tile text-brand-tile-foreground ring-1 ring-inset ring-brand-tile-border',
          TILE_SIZE_CLASSES[size],
          className,
        )}
        aria-hidden={decorative ? true : undefined}
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : 'Dockhub'}
      >
        <svg viewBox="0 0 32 32" fill="none" className="size-full" aria-hidden="true">
          <rect x="7" y="6.2" width="5.1" height="19.6" rx="1.8" fill="currentColor" />
          <path
            d="M14.2 7.8C14.2 6.916 14.916 6.2 15.8 6.2H17.2C22.06 6.2 25.5 9.48 25.5 13.5C25.5 14.273 24.873 14.9 24.1 14.9H15.8C14.916 14.9 14.2 14.184 14.2 13.3V7.8Z"
            fill="var(--brand-tile-accent)"
          />
          <path
            d="M14.2 18.7C14.2 17.816 14.916 17.1 15.8 17.1H24.1C24.873 17.1 25.5 17.727 25.5 18.5C25.5 22.52 22.06 25.8 17.2 25.8H15.8C14.916 25.8 14.2 25.084 14.2 24.2V18.7Z"
            fill="currentColor"
          />
        </svg>
      </span>
    );
  }

  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={cn('shrink-0 text-foreground', GLYPH_SIZE_CLASSES[size], className)}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Dockhub'}
    >
      <rect x="7" y="6.2" width="5.1" height="19.6" rx="1.8" fill="currentColor" />
      <path
        d="M14.2 7.8C14.2 6.916 14.916 6.2 15.8 6.2H17.2C22.06 6.2 25.5 9.48 25.5 13.5C25.5 14.273 24.873 14.9 24.1 14.9H15.8C14.916 14.9 14.2 14.184 14.2 13.3V7.8Z"
        fill={variant === 'monochrome' ? 'currentColor' : 'var(--accent-brand)'}
        fillOpacity={variant === 'monochrome' ? 0.7 : 1}
      />
      <path
        d="M14.2 18.7C14.2 17.816 14.916 17.1 15.8 17.1H24.1C24.873 17.1 25.5 17.727 25.5 18.5C25.5 22.52 22.06 25.8 17.2 25.8H15.8C14.916 25.8 14.2 25.084 14.2 24.2V18.7Z"
        fill="currentColor"
      />
    </svg>
  );
}

export interface DockhubLogoProps {
  size?: DockhubMarkSize;
  variant?: DockhubMarkVariant;
  subtitle?: string;
  className?: string;
}

export function DockhubLogo({
  size = 'md',
  variant = 'tile',
  subtitle,
  className,
}: DockhubLogoProps) {
  return (
    <div className={cn('inline-flex items-center gap-2.5', className)}>
      <DockhubMark size={size} variant={variant} />
      <div className="grid text-left leading-tight">
        <span className="truncate font-heading text-sm font-semibold tracking-tight text-foreground">
          Dockhub
        </span>
        {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
      </div>
    </div>
  );
}
