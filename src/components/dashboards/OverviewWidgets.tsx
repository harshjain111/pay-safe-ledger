import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, differenceInMinutes, format, formatDistanceToNowStrict } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllPages } from '@/lib/fetch-all-pages';
import { useOnAttendanceChange } from '@/hooks/useAttendanceLive';
import { cn } from '@/lib/utils';
import {
  ArrowRight,
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  Cpu,
  Fingerprint,
  HandCoins,
  ScanFace,
  ClipboardCheck,
  AlertTriangle,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// The dashboard's overview widgets: this week's attendance, the biometric
// terminal's health, the latest punches and what is waiting for approval.
// Each reads only what it shows and refreshes when a punch arrives.
// ---------------------------------------------------------------------------

/** A dashboard panel: white, 24px radius, a title row with an icon. */
export function Panel({
  icon: Icon,
  title,
  action,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-2xl border border-border/60 bg-card p-5 shadow-card sm:p-6', className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-foreground">
          <Icon className="h-5 w-5 text-primary" />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const IST_OFFSET_MIN = 330;
/** The attendance day "now" for an outlet with a fixed day start (Milli Milli = 08:00). */
function todayWorkDate(dayStartHour = 0) {
  const now = new Date();
  const ist = new Date(now.getTime() + (IST_OFFSET_MIN + now.getTimezoneOffset()) * 60000);
  return format(addDays(ist, ist.getHours() < dayStartHour ? -1 : 0), 'yyyy-MM-dd');
}

// ---- This week -------------------------------------------------------------

interface DayBar {
  date: string;
  pct: number | null; // null = day not reached yet
  present: number;
}

function useWeekAttendance(outletId?: string) {
  const [bars, setBars] = useState<DayBar[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const today = todayWorkDate(8);
    const first = addDays(new Date(`${today}T12:00:00`), -6);
    const days = Array.from({ length: 7 }, (_, i) => format(addDays(first, i), 'yyyy-MM-dd'));
    try {
      let staffQ = supabase.from('staff').select('id').eq('is_active', true).eq('attendance_tracked', true);
      if (outletId) staffQ = staffQ.eq('outlet_id', outletId);
      const { data: staff, error } = await staffQ;
      if (error) throw error;
      const tracked = new Set((staff ?? []).map((s) => s.id as string));
      const sessions = await fetchAllPages<{ staff_id: string; work_date: string }>((f, t) =>
        supabase
          .from('attendance_sessions' as never)
          .select('staff_id, work_date')
          .gte('work_date', days[0])
          .lte('work_date', days[6])
          .order('id')
          .range(f, t),
      );
      const perDay = new Map<string, Set<string>>();
      for (const s of sessions) {
        if (!tracked.has(s.staff_id)) continue;
        (perDay.get(s.work_date) ?? perDay.set(s.work_date, new Set()).get(s.work_date)!).add(s.staff_id);
      }
      setBars(
        days.map((d) => {
          const present = perDay.get(d)?.size ?? 0;
          return {
            date: d,
            present,
            pct: d > today || tracked.size === 0 ? null : Math.round((present / tracked.size) * 100),
          };
        }),
      );
    } catch {
      setBars([]);
    } finally {
      setLoading(false);
    }
  }, [outletId]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  useOnAttendanceChange(load);
  return { bars, loading, today: todayWorkDate(8) };
}

export function WeekAttendanceCard({ outletId, className }: { outletId?: string; className?: string }) {
  const { bars, loading, today } = useWeekAttendance(outletId);
  const max = 100;
  return (
    <Panel
      className={className}
      icon={BarChart3}
      title="Attendance, last 7 days"
      action={
        <Link to="/attendance" className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          Open attendance
        </Link>
      }
    >
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl bg-muted" />
      ) : (
        <div className="grid h-52 grid-cols-7 items-end gap-2 sm:gap-3" role="list" aria-label="Attendance by day, last 7 days">
          {bars.map((b) => {
            const isToday = b.date === today;
            const future = b.pct === null;
            const label = isToday ? 'Today' : format(new Date(`${b.date}T12:00:00`), 'EEE');
            const h = future ? 100 : Math.max(6, ((b.pct ?? 0) / max) * 100);
            const d = new Date(`${b.date}T12:00:00`);
            return (
              <div key={b.date} role="listitem" className="flex h-full flex-col items-center justify-end gap-2">
                <span
                  className={cn(
                    'text-xs font-semibold tabular-nums',
                    isToday ? 'rounded-full bg-lime px-2 py-0.5 text-lime-foreground' : 'text-foreground',
                    future && 'invisible',
                  )}
                >
                  {b.pct ?? 0}%
                </span>
                <div className="relative flex w-full flex-1 items-end">
                  <div
                    title={future ? 'Not yet' : `${b.present} present`}
                    className={cn(
                      'w-full rounded-xl transition-all',
                      future ? 'hatch border border-dashed border-primary/20' : isToday ? 'bg-primary' : 'bg-primary/25',
                    )}
                    style={{ height: `${h}%` }}
                  />
                </div>
                <div className="text-center leading-tight">
                  <div className={cn('text-xs font-semibold', isToday ? 'text-foreground' : 'text-muted-foreground')}>
                    {label}
                  </div>
                  <div className="text-[10px] text-muted-foreground">{format(d, 'd MMM')}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

// ---- Device health ---------------------------------------------------------

interface DeviceRow {
  id: string;
  label: string;
  last_seen_at: string | null;
}

/** Direct-push terminals (those with a pinned push token), newest contact first. */
export function useDeviceStatus() {
  const [device, setDevice] = useState<DeviceRow | null>(null);
  const [counts, setCounts] = useState({ matched: 0, unmatched: 0, open: 0 });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('biometric_devices')
        .select('id, label, last_seen_at')
        .eq('is_active', true)
        .not('push_token_hash', 'is', null)
        .order('last_seen_at', { ascending: false, nullsFirst: false })
        .limit(1);
      const dev = ((data ?? [])[0] as DeviceRow | undefined) ?? null;
      setDevice(dev);
      if (dev) {
        const since = new Date(Date.now() - 24 * 3600_000).toISOString();
        const [m, u, o] = await Promise.all([
          supabase.from('punch_events').select('id', { count: 'exact', head: true }).eq('device_id', dev.id).gte('ts', since),
          supabase.from('device_unmatched_punches').select('id', { count: 'exact', head: true }).eq('device_id', dev.id).gte('ts', since),
          supabase.from('device_unmatched_punches').select('id', { count: 'exact', head: true }).is('resolved_at', null),
        ]);
        setCounts({ matched: m.count ?? 0, unmatched: u.count ?? 0, open: o.count ?? 0 });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useOnAttendanceChange(load);

  const minutesQuiet = device?.last_seen_at ? differenceInMinutes(new Date(), new Date(device.last_seen_at)) : null;
  // The terminal only calls in when someone punches; daytime gaps stay under 3h.
  const online = minutesQuiet !== null && minutesQuiet < 240;
  return { device, counts, loading, online, minutesQuiet };
}

function Ring({ value, total }: { value: number; total: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? value / total : 1;
  return (
    <svg viewBox="0 0 128 128" className="h-32 w-32 -rotate-90" aria-hidden="true">
      <circle cx="64" cy="64" r={r} fill="none" strokeWidth="14" className="stroke-lime" />
      <circle
        cx="64"
        cy="64"
        r={r}
        fill="none"
        strokeWidth="14"
        strokeLinecap="round"
        strokeDasharray={`${c * frac} ${c}`}
        className="stroke-primary transition-all"
      />
    </svg>
  );
}

export function DeviceHealthCard() {
  const { device, counts, loading, online, minutesQuiet } = useDeviceStatus();
  const total = counts.matched + counts.unmatched;
  const pct = (n: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : '—');
  return (
    <Panel
      icon={Cpu}
      title="Device health"
      action={
        <Link to="/biometric-enrolment" className="text-xs font-semibold text-primary hover:underline">
          Enrolment
        </Link>
      }
    >
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl bg-muted" />
      ) : !device ? (
        <p className="text-sm text-muted-foreground">No biometric device is sending punches directly yet.</p>
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row lg:flex-col xl:flex-row">
          <div className="relative shrink-0">
            <Ring value={counts.matched} total={total} />
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-extrabold tabular-nums tracking-tight">{total.toLocaleString('en-IN')}</span>
              <span className="text-[11px] leading-tight text-muted-foreground">punches<br />last 24h</span>
            </div>
          </div>
          <div className="w-full min-w-0 space-y-3">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 text-muted-foreground"><span className="h-2.5 w-2.5 rounded-full bg-primary" />Matched</span>
              <span className="whitespace-nowrap font-semibold tabular-nums">{counts.matched} <span className="font-normal text-muted-foreground">({pct(counts.matched)})</span></span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 text-muted-foreground"><span className="h-2.5 w-2.5 rounded-full bg-lime" />Unknown ID</span>
              <span className="whitespace-nowrap font-semibold tabular-nums">{counts.unmatched} <span className="font-normal text-muted-foreground">({pct(counts.unmatched)})</span></span>
            </div>
            <div
              className={cn(
                'flex items-start gap-2 rounded-2xl px-3 py-2 text-xs font-semibold',
                online ? 'bg-[hsl(var(--tile-green))] text-[hsl(var(--tile-green-ink))]' : 'bg-[hsl(var(--tile-amber))] text-[hsl(var(--tile-amber-ink))]',
              )}
            >
              {online ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
              <span>
                {device.label} · {online ? 'Online' : 'Quiet'}
                {minutesQuiet !== null && ` · last punch ${formatDistanceToNowStrict(new Date(device.last_seen_at!), { addSuffix: true })}`}
              </span>
            </div>
            {counts.open > 0 && (
              <Link to="/biometric-enrolment" className="block text-xs font-medium text-warning hover:underline">
                {counts.open} punch{counts.open === 1 ? '' : 'es'} waiting for an unknown ID →
              </Link>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

// ---- Today's punches ---------------------------------------------------------

interface PunchRow {
  id: string;
  ts: string;
  method: string;
  staff: { full_name: string; employee_id: string | null } | null;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
}

export function TodayPunchesCard() {
  const [rows, setRows] = useState<PunchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    try {
      const since = new Date(Date.now() - 18 * 3600_000).toISOString();
      const { data } = await supabase
        .from('punch_events')
        .select('id, ts, method, staff:staff_id(full_name, employee_id)')
        .gte('ts', since)
        .in('method', ['face', 'biometric'])
        .order('ts', { ascending: false })
        .limit(7);
      setRows((data as unknown as PunchRow[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useOnAttendanceChange(load);

  return (
    <Panel
      icon={Fingerprint}
      title="Latest punches"
      action={
        <span className="flex items-center gap-1.5 rounded-full bg-lime px-2.5 py-1 text-[11px] font-semibold text-lime-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-lime-foreground" /> Live
        </span>
      }
    >
      {loading ? (
        <div className="space-y-3">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-muted" />)}</div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No punches yet today.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((r) => {
            const name = r.staff?.full_name ?? 'Unknown';
            const Icon = r.method === 'face' ? ScanFace : Fingerprint;
            return (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--tile-green))] text-xs font-bold text-[hsl(var(--tile-green-ink))]">
                  {initials(name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                  <p className="text-xs text-muted-foreground">{r.staff?.employee_id ?? '—'}</p>
                </div>
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-label={r.method === 'face' ? 'Face' : 'Fingerprint'} />
                <span className="shrink-0 whitespace-nowrap text-right text-sm font-semibold tabular-nums">{format(new Date(r.ts), 'h:mm a')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ---- Pending approvals -----------------------------------------------------

interface Pending {
  key: string;
  kind: 'Leave' | 'Advance';
  name: string;
  detail: string;
  at: string;
  href: string;
}

export function PendingApprovalsCard() {
  const [items, setItems] = useState<Pending[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        const [leave, adv] = await Promise.all([
          supabase
            .from('leave_records')
            .select('id, leave_date, leave_type, created_at, request_group_id, staff:staff_id(full_name)')
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(30),
          supabase
            .from('payment_requests')
            .select('id, amount, created_at, staff:staff_id(full_name)')
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(10),
        ]);
        const out: Pending[] = [];
        const seen = new Set<string>();
        for (const l of (leave.data ?? []) as unknown as { id: string; leave_date: string; leave_type: string; created_at: string; request_group_id: string | null; staff: { full_name: string } | null }[]) {
          const g = l.request_group_id ?? l.id;
          if (seen.has(g)) continue;
          seen.add(g);
          out.push({
            key: `l-${g}`,
            kind: 'Leave',
            name: l.staff?.full_name ?? 'Unknown',
            detail: `${String(l.leave_type).replace(/_/g, ' ')} · ${format(new Date(`${l.leave_date}T12:00:00`), 'd MMM')}`,
            at: l.created_at,
            href: '/leave-approvals',
          });
        }
        for (const a of (adv.data ?? []) as unknown as { id: string; amount: number; created_at: string; staff: { full_name: string } | null }[]) {
          out.push({
            key: `a-${a.id}`,
            kind: 'Advance',
            name: a.staff?.full_name ?? 'Unknown',
            detail: `₹${Number(a.amount).toLocaleString('en-IN')}`,
            at: a.created_at,
            href: '/approvals',
          });
        }
        setItems(out.sort((x, y) => y.at.localeCompare(x.at)));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const shown = useMemo(() => items.slice(0, 5), [items]);
  return (
    <Panel
      icon={ClipboardCheck}
      title="Pending approvals"
      action={
        items.length > 0 ? (
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-muted-foreground">{items.length}</span>
        ) : undefined
      }
    >
      {loading ? (
        <div className="space-y-3">{Array.from({ length: 4 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-muted" />)}</div>
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 className="h-8 w-8 text-success" />
          <p className="text-sm font-medium text-foreground">All caught up</p>
          <p className="text-xs text-muted-foreground">No leave or advance requests waiting.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border/60">
          {shown.map((p) => (
            <li key={p.key}>
              <Link to={p.href} className="group flex items-center gap-3 py-2.5">
                <span
                  className={cn(
                    'inline-flex w-[84px] shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
                    p.kind === 'Leave'
                      ? 'bg-[hsl(var(--tile-green))] text-[hsl(var(--tile-green-ink))]'
                      : 'bg-[hsl(var(--tile-lime))] text-[hsl(var(--tile-lime-ink))]',
                  )}
                >
                  {p.kind === 'Leave' ? <CalendarCheck className="h-3.5 w-3.5" /> : <HandCoins className="h-3.5 w-3.5" />}
                  {p.kind}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{p.name}</p>
                  <p className="truncate text-xs capitalize text-muted-foreground">{p.detail}</p>
                </div>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{format(new Date(p.at), 'd MMM')}</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
