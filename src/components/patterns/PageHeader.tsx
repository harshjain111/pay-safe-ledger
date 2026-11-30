import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Pattern 1 — the page header. "Title (count)" left, actions right, with an
 * optional one-line description under the title saying what the page is for.
 * Actions convention: outline buttons first, then exactly ONE primary button.
 * Identical geometry on every page — do not hand-roll page headers.
 */
export function PageHeader({
  title,
  description,
  count,
  actions,
  className,
}: {
  title: string;
  /** One line under the title saying what the page does. Omit to hide. */
  description?: string;
  /** Live row count shown as "(N)" in the accent colour. Omit to hide. */
  count?: number | null;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-end gap-3', className)}>
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {title}
          {count != null && (
            <span className="ml-3 inline-flex translate-y-[-3px] items-center rounded-full bg-[hsl(var(--tile-green))] px-3 py-0.5 align-middle text-base font-bold tabular-nums text-[hsl(var(--tile-green-ink))]">
              {count}
            </span>
          )}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
