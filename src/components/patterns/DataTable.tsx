import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { Paginator } from './Paginator';

export type CellTone = 'positive' | 'negative' | undefined;

export interface DataTableColumn<T> {
  key: string;
  /** Header content — plain text or a <ConfigurableHeader>. */
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Money columns are right-aligned tabular numerals. */
  align?: 'left' | 'right' | 'center';
  /** Per-cell green/red tint. */
  cellTone?: (row: T) => CellTone;
  bold?: boolean;
  /** Fixed width in px — REQUIRED on sticky columns (used to compute offsets). */
  width?: number;
  headerClassName?: string;
}

const DEFAULT_STICKY_WIDTH = 180;
const CHECKBOX_COL_WIDTH = 40;
/** Frozen columns may claim at most this share of the visible table width. */
const MAX_FROZEN_RATIO = 0.6;

/**
 * Pattern 4 — the data table. Sticky left columns with a right shadow edge,
 * ~30px rows, tabular numerals, horizontal scroll INSIDE its own container
 * (the page body never scrolls sideways), a built-in "Showing X–Y of Z"
 * footer with a page-size select and pager, and an optional selection footer.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  stickyColumns = 0,
  selectable = false,
  rowUnselectableReason,
  selected,
  onSelectedChange,
  loading = false,
  empty,
  visibleColumnKeys,
  selectionSummary,
  defaultPageSize = 20,
  className,
}: {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Number of left columns frozen while the rest scroll. */
  stickyColumns?: number;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  loading?: boolean;
  /** Rendered when rows is empty and not loading (use <EmptyState>). */
  empty?: ReactNode;
  /** When provided (from <ColumnChooser>), only these column keys render. */
  visibleColumnKeys?: string[];
  /**
   * Why this row cannot be selected, or null if it can. When it returns a
   * reason the checkbox is disabled and says so on hover, and the row is
   * tinted — rather than the row silently refusing to tick, which is what
   * happens when a caller filters the selection set behind the table's back.
   */
  rowUnselectableReason?: (row: T) => string | null;
  /** Left side of the selection footer bar, e.g. "3 selected · Net ₹X". */
  selectionSummary?: ReactNode;
  defaultPageSize?: number;
  className?: string;
}) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const visible = useMemo(
    () => (visibleColumnKeys ? columns.filter((c) => visibleColumnKeys.includes(c.key)) : columns),
    [columns, visibleColumnKeys],
  );

  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const firstShown = total === 0 ? 0 : safePage * pageSize + 1;
  const lastShown = Math.min(total, (safePage + 1) * pageSize);

  // ---------------------------------------------------------------------
  // Sticky columns have to earn their place on a narrow screen.
  //
  // Freezing is measured in absolute pixels, so a config that reads fine on a
  // desktop can freeze more than a phone even has. Process Payroll asks for
  // two sticky columns of 210 and 150 plus a 40px checkbox — 400px — while a
  // 375px phone offers 343px of content. The frozen block was wider than the
  // screen, so the scrollable part started off-screen and no pay column could
  // ever be reached.
  //
  // So: measure the container and keep only as many leading columns as fit in
  // MAX_FROZEN_RATIO of it. Dropping to zero is fine — the table still scrolls
  // horizontally, which is the same thing every other narrow table does.
  // ---------------------------------------------------------------------
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  // A callback ref, not useEffect + useRef: the scroll container is not always
  // mounted on the first render (an empty table shows a placeholder instead),
  // and an effect with [] deps would have observed nothing and never run
  // again. This attaches the moment the node appears, however late that is.
  const attachScrollRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setContainerWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    ro.observe(el);
    observerRef.current = ro;
  }, []);

  useEffect(() => () => observerRef.current?.disconnect(), []);

  const effectiveStickyColumns = useMemo(() => {
    if (stickyColumns <= 0) return 0;
    // Until the container has been measured, honour what was asked for — on a
    // desktop that is correct, and one frame of over-freezing is invisible.
    if (containerWidth == null || containerWidth === 0) return stickyColumns;

    const budget = containerWidth * MAX_FROZEN_RATIO;
    let used = selectable ? CHECKBOX_COL_WIDTH : 0;
    let allowed = 0;
    for (let i = 0; i < stickyColumns && i < visible.length; i++) {
      used += visible[i].width ?? DEFAULT_STICKY_WIDTH;
      if (used > budget) break;
      allowed++;
    }
    return allowed;
  }, [stickyColumns, containerWidth, selectable, visible]);

  // Cumulative left offsets for sticky cells (checkbox column counts first).
  const stickyOffsets = useMemo(() => {
    const offsets: number[] = [];
    let left = selectable ? CHECKBOX_COL_WIDTH : 0;
    for (let i = 0; i < visible.length; i++) {
      offsets.push(left);
      left += visible[i].width ?? DEFAULT_STICKY_WIDTH;
    }
    return offsets;
  }, [visible, selectable]);

  const stickyStyle = (i: number): React.CSSProperties | undefined => {
    if (i >= effectiveStickyColumns) return undefined;
    const style: React.CSSProperties = {
      position: 'sticky',
      left: stickyOffsets[i],
      zIndex: 2,
      width: visible[i].width ?? DEFAULT_STICKY_WIDTH,
      minWidth: visible[i].width ?? DEFAULT_STICKY_WIDTH,
      maxWidth: visible[i].width ?? DEFAULT_STICKY_WIDTH,
    };
    if (i === effectiveStickyColumns - 1) style.boxShadow = '2px 0 4px -2px hsl(var(--foreground) / 0.18)';
    return style;
  };

  // Select-all works on the rows that CAN be selected. Counting the others
  // meant "all selected" was never true on a page holding one locked row, so
  // the header checkbox only ever added and clicking it again did nothing.
  const selectableKeys = pageRows
    .filter((r) => !rowUnselectableReason?.(r))
    .map(rowKey);
  const allPageSelected = selectable && selectableKeys.length > 0
    && selectableKeys.every((k) => selected?.has(k));
  const toggleAllPage = () => {
    if (!onSelectedChange) return;
    const next = new Set(selected ?? []);
    if (allPageSelected) for (const k of selectableKeys) next.delete(k);
    else for (const k of selectableKeys) next.add(k);
    onSelectedChange(next);
  };
  const toggleRow = (key: string) => {
    if (!onSelectedChange) return;
    const next = new Set(selected ?? []);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  };

  const alignClass = (c: DataTableColumn<T>) =>
    c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left';
  const toneClass = (tone: CellTone) =>
    tone === 'positive' ? 'bg-success/10 text-success' : tone === 'negative' ? 'bg-destructive/10 text-destructive' : '';

  if (!loading && total === 0 && empty) {
    return <div className={cn('rounded-2xl border border-border/60 bg-card shadow-card', className)}>{empty}</div>;
  }

  return (
    <div className={cn('overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card', className)}>
      {/* The table scrolls horizontally inside its OWN container. */}
      <div ref={attachScrollRef} className="overflow-x-auto" data-testid="datatable-scroll">
        <table className="w-full border-collapse text-sm [font-variant-numeric:tabular-nums]">
          <thead>
            <tr className="border-b border-border/60 bg-muted/60">
              {selectable && (
                <th
                  className="bg-muted/60 px-2 py-2"
                  style={{ position: 'sticky', left: 0, zIndex: 3, width: CHECKBOX_COL_WIDTH, minWidth: CHECKBOX_COL_WIDTH }}
                >
                  <Checkbox checked={allPageSelected} onCheckedChange={toggleAllPage} aria-label="Select page" />
                </th>
              )}
              {visible.map((c, i) => (
                <th
                  key={c.key}
                  data-sticky={i < effectiveStickyColumns ? 'true' : undefined}
                  className={cn(
                    'whitespace-nowrap px-2.5 py-1.5 text-xs font-medium text-muted-foreground',
                    i < effectiveStickyColumns && 'bg-secondary',
                    alignClass(c),
                    c.headerClassName,
                  )}
                  style={{ ...(stickyStyle(i) ?? {}), ...(stickyStyle(i) ? { zIndex: 3 } : {}) }}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading
              ? Array.from({ length: 8 }).map((_, r) => (
                  <tr key={r} className="h-[30px]">
                    {selectable && (
                      <td className="px-2 py-1"><Skeleton className="h-3.5 w-4" /></td>
                    )}
                    {visible.map((c) => (
                      <td key={c.key} className="px-2.5 py-1"><Skeleton className="h-3.5 w-full" /></td>
                    ))}
                  </tr>
                ))
              : pageRows.map((row) => {
                  const key = rowKey(row);
                  const locked = rowUnselectableReason?.(row) ?? null;
                  // Sticky cells paint their own background, so the row tint
                  // has to be handed to them or it stops at the frozen columns.
                  const rowBg = locked ? 'bg-muted/50' : 'bg-card';
                  return (
                    <tr
                      key={key}
                      className={cn('h-[30px] hover:bg-muted/40', locked && 'bg-muted/50 text-muted-foreground')}
                      aria-disabled={locked ? true : undefined}
                    >
                      {selectable && (
                        <td
                          className={cn('px-2 py-0.5', rowBg)}
                          style={{ position: 'sticky', left: 0, zIndex: 2, width: CHECKBOX_COL_WIDTH, minWidth: CHECKBOX_COL_WIDTH }}
                        >
                          {/* title on the wrapper, not the control: a disabled
                              checkbox fires no hover events of its own, so the
                              explanation would never appear. */}
                          <span title={locked ?? undefined} className={cn(locked && 'cursor-not-allowed')}>
                            <Checkbox
                              checked={!locked && (selected?.has(key) ?? false)}
                              disabled={!!locked}
                              onCheckedChange={() => toggleRow(key)}
                              aria-label={locked ? `Cannot select: ${locked}` : 'Select row'}
                            />
                          </span>
                        </td>
                      )}
                      {visible.map((c, i) => {
                        const tone = c.cellTone?.(row);
                        return (
                          <td
                            key={c.key}
                            data-sticky={i < effectiveStickyColumns ? 'true' : undefined}
                            className={cn(
                              'whitespace-nowrap px-2.5 py-0.5',
                              i < effectiveStickyColumns && rowBg,
                              alignClass(c),
                              c.bold && 'font-semibold',
                              toneClass(tone),
                            )}
                            style={stickyStyle(i)}
                          >
                            {c.render(row)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>

      {/* Selection footer bar. */}
      {selectable && (selected?.size ?? 0) > 0 && (
        <div className="flex items-center gap-3 border-t bg-primary/5 px-3 py-2 text-sm">
          <span className="font-medium">{selected!.size} selected</span>
          {selectionSummary}
        </div>
      )}

      {/* The shared pager, so this and every raw-table page look and behave
          identically. */}
      <Paginator
        page={safePage}
        pageCount={pageCount}
        pageSize={pageSize}
        total={total}
        firstShown={firstShown}
        lastShown={lastShown}
        setPage={setPage}
        setPageSize={(n) => { setPageSize(n); setPage(0); }}
      />
    </div>
  );
}
