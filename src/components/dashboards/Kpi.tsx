import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/** ₹14.2L / ₹1.25Cr — compact rupee figures for headline cards. */
export function compactINR(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function Wrap({ href, onClick, children }: { href?: string; onClick?: () => void; children: ReactNode }) {
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="block h-full w-full rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {children}
      </button>
    );
  }
  return href ? (
    <Link to={href} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

export type ChipTone = 'green' | 'amber' | 'red' | 'blue' | 'lime' | 'grey';
const CHIP: Record<ChipTone, string> = {
  green: 'bg-[hsl(var(--tile-green))] text-[hsl(var(--tile-green-ink))]',
  amber: 'bg-[hsl(var(--tile-amber))] text-[hsl(var(--tile-amber-ink))]',
  red: 'bg-destructive/10 text-destructive',
  blue: 'bg-[hsl(var(--tile-blue))] text-[hsl(var(--tile-blue-ink))]',
  lime: 'bg-[hsl(var(--tile-lime))] text-[hsl(var(--tile-lime-ink))]',
  grey: 'bg-muted text-muted-foreground',
};

/** A soft rounded chip (status, counts, notes). */
export function Chip({ tone = 'green', className, children }: { tone?: ChipTone; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-3 py-1 text-xs font-semibold', CHIP[tone], className)}>
      {children}
    </span>
  );
}

/** A white headline card: label, big figure, one soft chip. */
export function KpiCard({
  icon: Icon,
  label,
  value,
  chip,
  chipTone = 'green',
  href,
  onClick,
  active,
  valueClassName,
  loading,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  chip?: ReactNode;
  chipTone?: ChipTone;
  href?: string;
  /** Makes the card a button (e.g. to filter the list below). */
  onClick?: () => void;
  /** Selected state when the card acts as a filter. */
  active?: boolean;
  valueClassName?: string;
  loading?: boolean;
}) {
  return (
    <Wrap href={href} onClick={onClick}>
      <div
        className={cn(
          'h-full rounded-2xl border border-border/60 bg-card p-5 shadow-card transition sm:p-6',
          (href || onClick) && 'hover:-translate-y-0.5 hover:shadow-card-hover',
          active && 'ring-2 ring-primary',
        )}
      >
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Icon className="h-5 w-5 text-primary" /> {label}
        </div>
        {loading ? (
          <span className="mt-3 block h-12 w-20 animate-pulse rounded-lg bg-muted" />
        ) : (
          <p className={cn('mt-2 truncate text-4xl font-extrabold tabular-nums tracking-tight text-foreground sm:text-5xl', valueClassName)}>{value}</p>
        )}
        {chip != null && !loading && <Chip tone={chipTone} className="mt-4">{chip}</Chip>}
      </div>
    </Wrap>
  );
}

/** The deep-green hero card: "33 / 119" with a lime chip. */
export function HeroKpi({
  icon: Icon,
  label,
  value,
  of,
  chip,
  href,
  onClick,
  active,
  loading,
  className,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  of?: ReactNode;
  chip?: ReactNode;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  loading?: boolean;
  className?: string;
}) {
  const body = (
    <div className={cn('hero-card h-full rounded-2xl p-5 shadow-card transition sm:p-6', (href || onClick) && 'hover:-translate-y-0.5', active && 'ring-2 ring-lime ring-offset-2 ring-offset-background')}>
      <div className="flex items-center gap-2 text-sm font-medium text-white/85">
        <Icon className="h-5 w-5" /> {label}
      </div>
      {loading ? (
        <span className="mt-3 block h-12 w-32 animate-pulse rounded-lg bg-white/15" />
      ) : (
        <p className="mt-2 text-5xl font-extrabold tabular-nums tracking-tight">
          {value}
          {of != null && <span className="text-3xl font-bold text-white/70"> / {of}</span>}
        </p>
      )}
      {chip != null && !loading && (
        <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-lime px-3 py-1 text-xs font-bold text-lime-foreground">
          <ArrowUpRight className="h-3.5 w-3.5" /> {chip}
        </span>
      )}
    </div>
  );
  return <div className={className}><Wrap href={href} onClick={onClick}>{body}</Wrap></div>;
}

/** Big page title with subtitle and actions on the right. */
export function PageTitle({
  title,
  count,
  subtitle,
  actions,
}: {
  title: string;
  count?: number | null;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {title}
          {count != null && (
            <span className="ml-3 inline-flex translate-y-[-3px] items-center rounded-full bg-[hsl(var(--tile-green))] px-3 py-0.5 align-middle text-base font-bold tabular-nums text-[hsl(var(--tile-green-ink))]">
              {count}
            </span>
          )}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
