import { useEffect, useState } from 'react';
import { differenceInCalendarDays, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { CalendarCheck, CalendarDays, Hourglass, Plane } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllPages } from '@/lib/fetch-all-pages';
import { useNotificationCounts } from '@/hooks/useNotificationCounts';
import { SectionNav } from '@/components/layout/SectionNav';
import { HeroKpi, KpiCard } from '@/components/dashboards/Kpi';

/** Approve · Records · Assign · Balances */
export function LeaveSectionNav() {
  const { counts } = useNotificationCounts();
  return (
    <SectionNav
      items={[
        { label: 'Approve', href: '/leave-approvals', badge: counts.pendingLeave },
        { label: 'Records', href: '/leave-records' },
        { label: 'Assign', href: '/leave-assign' },
        { label: 'Balances', href: '/leave-balance' },
      ]}
    />
  );
}

interface Figures {
  pending: number;
  oldestDays: number | null;
  onLeaveToday: number;
  approvedMonth: number;
  daysMonth: number;
}

/** This month's leave at a glance. Counts are of requests (grouped days), except "days taken". */
export function LeaveKpis() {
  const [f, setF] = useState<Figures | null>(null);
  useEffect(() => {
    (async () => {
      const now = new Date();
      const today = format(now, 'yyyy-MM-dd');
      const mFrom = format(startOfMonth(now), 'yyyy-MM-dd');
      const mTo = format(endOfMonth(now), 'yyyy-MM-dd');
      try {
        const [pending, month] = await Promise.all([
          supabase.from('leave_records').select('id, request_group_id, created_at').eq('status', 'pending'),
          fetchAllPages<{ id: string; staff_id: string; leave_date: string; status: string; deduction_days: number; request_group_id: string | null }>((a, b) =>
            supabase
              .from('leave_records')
              .select('id, staff_id, leave_date, status, deduction_days, request_group_id')
              .gte('leave_date', mFrom)
              .lte('leave_date', mTo)
              .order('id')
              .range(a, b),
          ),
        ]);
        const p = pending.data ?? [];
        const groups = new Set(p.map((r) => r.request_group_id ?? r.id));
        const oldest = p.reduce<string | null>((m, r) => (!m || r.created_at < m ? r.created_at : m), null);
        const approved = month.filter((r) => r.status === 'approved');
        setF({
          pending: groups.size,
          oldestDays: oldest ? differenceInCalendarDays(now, parseISO(oldest)) : null,
          onLeaveToday: new Set(approved.filter((r) => r.leave_date === today).map((r) => r.staff_id)).size,
          approvedMonth: new Set(approved.map((r) => r.request_group_id ?? r.id)).size,
          daysMonth: approved.length,
        });
      } catch {
        setF({ pending: 0, oldestDays: null, onLeaveToday: 0, approvedMonth: 0, daysMonth: 0 });
      }
    })();
  }, []);
  const loading = f === null;
  const month = format(new Date(), 'MMMM');
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <HeroKpi
        className="col-span-2 lg:col-span-1"
        icon={Hourglass}
        label="Waiting for approval"
        value={f?.pending ?? 0}
        chip={f?.oldestDays != null ? `oldest ${f.oldestDays === 0 ? 'today' : `${f.oldestDays} day${f.oldestDays === 1 ? '' : 's'}`}` : 'nothing waiting'}
        href="/leave-approvals"
        loading={loading}
      />
      <KpiCard icon={Plane} label="On leave today" value={f?.onLeaveToday ?? 0} chip="approved leave" loading={loading} />
      <KpiCard icon={CalendarCheck} label={`Approved in ${month}`} value={f?.approvedMonth ?? 0} chip="requests" chipTone="blue" loading={loading} />
      <KpiCard icon={CalendarDays} label={`Leave days in ${month}`} value={f?.daysMonth ?? 0} chip="approved days" chipTone="lime" href="/leave-records" loading={loading} />
    </div>
  );
}
