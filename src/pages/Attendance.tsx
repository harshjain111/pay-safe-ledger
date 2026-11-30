import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllPages } from '@/lib/fetch-all-pages';
import { useOnAttendanceChange } from '@/hooks/useAttendanceLive';
import { useLateForDate } from '@/hooks/useLateForDate';
import { useAuth } from '@/contexts/AuthContext';
import { useBreaksEnabled } from '@/hooks/useOrganizationProfile';
import { ErrorState } from '@/components/layout/ErrorState';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

import { HeroKpi, KpiCard, PageTitle } from '@/components/dashboards/Kpi';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { AttendanceSession, formatMinutes } from '@/lib/attendance';
import { SessionDetailsDrawer } from '@/components/attendance/SessionDetailsDrawer';
import { PenaltiesPanel } from '@/components/attendance/PenaltiesPanel';
import { format, eachDayOfInterval, startOfMonth, parseISO, subDays } from 'date-fns';
import {
  CalendarClock,
  Users,
  UserX,
  AlarmClock,
  RefreshCw,
  Search,
  Loader2,
  FileSpreadsheet,
  FileText,
  AlertTriangle,
  MapPinOff,
} from 'lucide-react';
import { exportToPDF, downloadPDF } from '@/lib/pdf-export';
import { toast } from '@/lib/toast';
import { GeoFlaggedPunches } from '@/components/attendance/GeoFlaggedPunches';

interface StaffRow {
  id: string;
  user_id: string | null;
  employee_id: string;
  full_name: string;
  department: string | null;
  designation: string | null;
  date_of_joining?: string | null;
}

type Status = 'FD' | 'HD' | 'P' | 'Absent' | 'Leave';

interface DayCell {
  date: string;
  sessions: AttendanceSession[];
  firstIn: string | null;
  lastOut: string | null;
  worked: number;
  brk: number;
  status: Status;
  onLeave: boolean;
  late: boolean;
  geoFlagged: boolean;
}

const FD_THRESHOLD = 8 * 60; // 8h
const HD_THRESHOLD = 4 * 60; // 4h

function deriveStatus(worked: number, hasSession: boolean, onLeave: boolean): Status {
  if (onLeave) return 'Leave';
  if (!hasSession) return 'Absent';
  if (worked >= FD_THRESHOLD) return 'FD';
  if (worked >= HD_THRESHOLD) return 'HD';
  return 'P';
}

/** Cell chip colours, one per status (also used by the legend). */
const STATUS_CHIP: Record<Status, string> = {
  FD: 'bg-[hsl(var(--tile-green))] text-[hsl(var(--tile-green-ink))]',
  HD: 'bg-[hsl(var(--tile-amber))] text-[hsl(var(--tile-amber-ink))]',
  P: 'bg-[hsl(var(--tile-blue))] text-[hsl(var(--tile-blue-ink))]',
  Absent: 'bg-destructive/10 text-destructive',
  Leave: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
};
const STATUS_NAME: Record<Status, string> = {
  FD: 'Full day ≥8h',
  HD: 'Half day ≥4h',
  P: 'Short <4h',
  Absent: 'Absent',
  Leave: 'Leave',
};

function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  return format(new Date(iso), 'hh:mm a');
}

/** Compact 24h time for matrix chips: "09:41". */
function hm(iso: string | null): string {
  return iso ? format(new Date(iso), 'HH:mm') : '';
}

const isoDay = (d: Date) => format(d, 'yyyy-MM-dd');
const QUICK_RANGES: { label: string; range: () => [string, string] }[] = [
  { label: 'Today', range: () => [isoDay(new Date()), isoDay(new Date())] },
  { label: 'Last 7 days', range: () => [isoDay(subDays(new Date(), 6)), isoDay(new Date())] },
  { label: 'This month', range: () => [isoDay(startOfMonth(new Date())), isoDay(new Date())] },
];

export default function Attendance() {
  const { isOwner, isAdmin, isCA, isHR, isOutletManager } = useAuth();
  const breaksEnabled = useBreaksEnabled();
  const canView = isOwner || isAdmin || isCA || isHR || isOutletManager;

  // Drill-down from dashboard cards: ?status=present|checkedIn|completed|absent|late
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFilter = searchParams.get('status');
  const lateData = useLateForDate(format(new Date(), 'yyyy-MM-dd'), canView);
  const setStatusFilter = (v: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (v) next.set('status', v); else next.delete('status');
    setSearchParams(next);
  };

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd');
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(todayStr);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState<string>('all');
  

  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [leaveDates, setLeaveDates] = useState<Set<string>>(new Set()); // `${staffId}|${date}`
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [selected, setSelected] = useState<AttendanceSession | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!canView) return;
    fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  // A punch on the biometric device refreshes the grid in place (no spinner).
  useOnAttendanceChange(() => {
    if (canView) fetchAll({ silent: true });
  });

  const fetchAll = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setHasError(false);
    try {
      const [staffRes, sessionRows, leaveRows] = await Promise.all([
        supabase
          .from('staff')
          .select('id, user_id, employee_id, full_name, department, designation, date_of_joining, is_active, attendance_tracked')
          .eq('is_active', true)
          .eq('attendance_tracked', true)
          .order('employee_id', { ascending: true }),
        fetchAllPages<AttendanceSession>((f, t) =>
          supabase
            .from('attendance_sessions' as never)
            .select('*')
            .gte('work_date', from)
            .lte('work_date', to)
            .order('check_in_at', { ascending: true })
            .order('id')
            .range(f, t)),
        fetchAllPages<{ staff_id: string; leave_date: string }>((f, t) =>
          supabase
            .from('leave_records')
            .select('staff_id, leave_date, status')
            .eq('status', 'approved')
            .gte('leave_date', from)
            .lte('leave_date', to)
            .order('id')
            .range(f, t)),
      ]);

      if (staffRes.error) throw staffRes.error;

      setStaff((staffRes.data as StaffRow[]) ?? []);
      setSessions(sessionRows);
      const set = new Set<string>();
      leaveRows.forEach((l) =>
        set.add(`${l.staff_id}|${l.leave_date}`),
      );
      setLeaveDates(set);
    } catch (e) {
      console.error('Attendance fetch error', e);
      setHasError(true);
    } finally {
      setLoading(false);
    }
  };

  const departments = useMemo(() => {
    const ds = new Set<string>();
    staff.forEach((s) => s.department && ds.add(s.department));
    return Array.from(ds).sort();
  }, [staff]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter((s) => {
      if (department !== 'all' && s.department !== department) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.employee_id.toLowerCase().includes(q)
      );
    });
  }, [staff, department, search]);

  const dates = useMemo(() => {
    try {
      return eachDayOfInterval({ start: parseISO(from), end: parseISO(to) }).map((d) =>
        format(d, 'yyyy-MM-dd'),
      );
    } catch {
      return [];
    }
  }, [from, to]);

  // Build staff×date map of aggregated DayCell
  const grid = useMemo(() => {
    const sessByStaff: Record<string, Record<string, AttendanceSession[]>> = {};
    sessions.forEach((s) => {
      const key = s.staff_id ?? s.user_id;
      if (!key) return;
      sessByStaff[key] ??= {};
      sessByStaff[key][s.work_date] ??= [];
      sessByStaff[key][s.work_date].push(s);
    });

    const out: Record<string, Record<string, DayCell>> = {};
    filteredStaff.forEach((st) => {
      out[st.id] = {};
      dates.forEach((d) => {
        // Before the joining date there is nothing to mark (shown as "—").
        if (st.date_of_joining && d < st.date_of_joining) return;
        const sList =
          sessByStaff[st.id]?.[d] ??
          (st.user_id ? sessByStaff[st.user_id]?.[d] : undefined) ??
          [];
        const sorted = [...sList].sort(
          (a, b) => new Date(a.check_in_at).getTime() - new Date(b.check_in_at).getTime(),
        );
        const worked = sorted.reduce((sum, s) => sum + (s.worked_minutes || 0), 0);
        const brk = sorted.reduce((sum, s) => sum + (s.total_break_minutes || 0), 0);
        const onLeave = leaveDates.has(`${st.id}|${d}`);
        const firstIn = sorted[0]?.check_in_at ?? null;
        const lastOut = [...sorted].reverse().find((s) => s.check_out_at)?.check_out_at ?? null;
        const late = sorted.some((s) => s.late_checkout);
        out[st.id][d] = {
          date: d,
          sessions: sorted,
          firstIn,
          lastOut,
          worked,
          brk,
          status: deriveStatus(worked, sorted.length > 0, onLeave),
          onLeave,
          late,
          geoFlagged: sorted.some((s) => s.geo_flagged === true),
        };
      });
    });
    return out;
  }, [filteredStaff, dates, sessions, leaveDates]);

  // Flatten for daily detail view: one row per (staff × date)
  const dailyRows = useMemo(() => {
    const rows: Array<{ staff: StaffRow; cell: DayCell }> = [];
    filteredStaff.forEach((st) => {
      dates.forEach((d) => {
        const cell = grid[st.id]?.[d];
        if (cell) rows.push({ staff: st, cell });
      });
    });
    // Sort: latest date first, then employee id desc
    return rows.sort((a, b) => {
      if (a.cell.date !== b.cell.date) return a.cell.date < b.cell.date ? 1 : -1;
      return a.staff.employee_id < b.staff.employee_id ? 1 : -1;
    });
  }, [filteredStaff, dates, grid]);

  const stats = useMemo(() => {
    const todayRows = sessions.filter((r) => r.work_date === todayStr);
    return {
      checkedIn: todayRows.filter((r) => r.status === 'active').length,
      onBreak: todayRows.filter((r) => r.status === 'on_break').length,
      completed: todayRows.filter((r) => r.status === 'completed').length,
      absentToday: filteredStaff.filter((st) => {
        const c = grid[st.id]?.[todayStr];
        return c && c.status === 'Absent';
      }).length,
      presentToday: filteredStaff.filter((st) => (grid[st.id]?.[todayStr]?.sessions.length ?? 0) > 0).length,
      onLeaveToday: filteredStaff.filter((st) => grid[st.id]?.[todayStr]?.status === 'Leave').length,
      trackedToday: filteredStaff.filter((st) => !!grid[st.id]?.[todayStr]).length,
    };
  }, [sessions, filteredStaff, grid, todayStr]);

  // Focused "today" list driven by the ?status= drill-down from dashboard cards.
  const FILTER_LABEL: Record<string, string> = {
    present: 'Present today', checkedIn: 'Checked in today', completed: 'Completed today', absent: 'Absent today', late: 'Late today',
  };
  const focusList = useMemo(() => {
    if (!statusFilter) return null;
    if (statusFilter === 'absent') {
      return filteredStaff
        .filter((st) => grid[st.id]?.[todayStr]?.status === 'Absent')
        .map((st) => ({ staff: st, session: null as AttendanceSession | null }))
        .sort((a, b) => a.staff.employee_id.localeCompare(b.staff.employee_id));
    }
    // One representative session per staff for today (latest check-in wins).
    const byStaff = new Map<string, AttendanceSession>();
    for (const s of sessions) {
      if (s.work_date !== todayStr) continue;
      const cur = byStaff.get(s.staff_id);
      if (!cur || (s.check_in_at ?? '') > (cur.check_in_at ?? '')) byStaff.set(s.staff_id, s);
    }
    const staffById = new Map(filteredStaff.map((st) => [st.id, st]));
    const rows: { staff: StaffRow; session: AttendanceSession | null }[] = [];
    for (const [sid, s] of byStaff) {
      const st = staffById.get(sid);
      if (!st) continue; // not in current dept/search filter
      if (statusFilter === 'checkedIn' && s.status !== 'active') continue;
      if (statusFilter === 'completed' && s.status !== 'completed') continue;
      rows.push({ staff: st, session: s });
    }
    return rows.sort((a, b) => (a.session?.check_in_at ?? '').localeCompare(b.session?.check_in_at ?? ''));
  }, [statusFilter, sessions, filteredStaff, grid, todayStr]);

  const periodLabel = `${format(parseISO(from), 'dd MMM yyyy')} – ${format(parseISO(to), 'dd MMM yyyy')}`;

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    // Daily Detail sheet
    const detailHeaders = [
      'Employee ID',
      'Employee Name',
      'Department',
      'Designation',
      'Date',
      'Day',
      'First Punch',
      'Last Punch',
      'Total Working Hours',
      'Total Break Hours',
      'Status',
    ];
    const detailData = dailyRows.map(({ staff: st, cell }) => [
      st.employee_id,
      st.full_name,
      st.department ?? '',
      st.designation ?? '',
      format(parseISO(cell.date), 'dd-MM-yyyy'),
      format(parseISO(cell.date), 'EEEE'),
      fmtTime(cell.firstIn),
      fmtTime(cell.lastOut),
      formatMinutes(cell.worked),
      formatMinutes(cell.brk),
      cell.status + (cell.late ? ' (Late)' : ''),
    ]);
    const ws1 = XLSX.utils.aoa_to_sheet([detailHeaders, ...detailData]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Daily Detail');

    // Matrix sheet
    const matrixHeaders = [
      'Employee ID',
      'Employee Name',
      'Department',
      'Designation',
      ...dates.map((d) => format(parseISO(d), 'dd-MM-yyyy')),
    ];
    const matrixData = filteredStaff.map((st) => [
      st.employee_id,
      st.full_name,
      st.department ?? '',
      st.designation ?? '',
      ...dates.map((d) => {
        const c = grid[st.id]?.[d];
        if (!c) return '-';
        if (c.status === 'Leave') return 'Leave';
        if (c.status === 'Absent') return 'A';
        const parts = [fmtTime(c.firstIn)];
        if (c.lastOut) parts.push(fmtTime(c.lastOut));
        return parts.join(' / ');
      }),
    ]);
    const ws2 = XLSX.utils.aoa_to_sheet([matrixHeaders, ...matrixData]);
    XLSX.utils.book_append_sheet(wb, ws2, 'Date Matrix');

    XLSX.writeFile(wb, `Attendance_${from}_to_${to}.xlsx`);
    toast.success('Excel exported');
  };

  const handleExportPDF = async () => {
    const doc = await exportToPDF({
      title: 'Attendance Report — Daily Punch Detail',
      subtitle: department !== 'all' ? `Department: ${department}` : 'All Departments',
      headers: [
        'Emp ID',
        'Name',
        'Department',
        'Designation',
        ...dates.map((d) => format(parseISO(d), 'dd-MM')),
      ],
      data: filteredStaff.map((st) => [
        st.employee_id,
        st.full_name,
        st.department ?? '',
        st.designation ?? '',
        ...dates.map((d) => {
          const c = grid[st.id]?.[d];
          if (!c) return '-';
          if (c.status === 'Leave') return 'L';
          if (c.status === 'Absent') return 'A';
          const parts = [fmtTime(c.firstIn)];
          if (c.lastOut) parts.push(fmtTime(c.lastOut));
          return parts.join(' / ');
        }),
      ]),
      dateRange: { from: parseISO(from), to: parseISO(to) },
    });
    downloadPDF(doc, 'attendance_report');
    toast.success('PDF exported');
  };

  if (!canView) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-muted-foreground">You don't have access to this page.</p>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div className="space-y-6 min-w-0 max-w-full overflow-x-clip">
        <PageTitle
          title="Attendance"
          subtitle={`Daily punches, hours and absences · ${periodLabel}`}
          actions={
            <>
              <Button variant="outline" size="icon" onClick={() => fetchAll()} aria-label="Refresh attendance" title="Refresh">
                <RefreshCw className="h-4 w-4" />
              </Button>
              <Button variant="outline" onClick={handleExportExcel}>
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </Button>
              <Button variant="outline" onClick={handleExportPDF}>
                <FileText className="h-4 w-4" /> PDF
              </Button>
            </>
          }
        />

        {/* Out-of-geofence check-ins awaiting a decision (renders nothing when empty). */}
        <GeoFlaggedPunches />

        <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <HeroKpi
            className="col-span-2 lg:col-span-1"
            icon={Users}
            label="Present today"
            value={stats.presentToday}
            of={stats.trackedToday}
            chip={`${stats.trackedToday ? Math.round((stats.presentToday / stats.trackedToday) * 100) : 0}% attendance`}
            href="/attendance?status=present"
            loading={loading}
          />
          <KpiCard
            icon={CalendarClock}
            label="Checked in now"
            value={stats.checkedIn + stats.onBreak}
            chip={breaksEnabled ? `${stats.onBreak} on break` : `${stats.completed} finished`}
            href="/attendance?status=checkedIn"
            loading={loading}
          />
          <KpiCard
            icon={UserX}
            label="Absent today"
            value={stats.absentToday}
            chip={`${stats.onLeaveToday} on leave`}
            chipTone="red"
            href="/attendance?status=absent"
            loading={loading}
          />
          <KpiCard
            icon={AlarmClock}
            label="Late today"
            value={lateData.rows.length}
            chip={stats.presentToday ? `${Math.round((lateData.rows.length / stats.presentToday) * 100)}% of present` : 'Nobody in yet'}
            chipTone="amber"
            href="/attendance?status=late"
            loading={lateData.isLoading}
          />
        </div>

        {hasError && (
          <ErrorState
            onRetry={() => fetchAll()}
            title="Couldn't load attendance"
            description="We couldn't load attendance for this period. Please try again."
          />
        )}

        {/* Drill-down: focused list for today from a dashboard card */}
        {statusFilter && (
          <Card className="rounded-2xl border-0 shadow-card">
            <CardContent className="p-4 md:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{FILTER_LABEL[statusFilter] ?? 'Today'}</h2>
                  <p className="text-sm text-muted-foreground">
                    {format(new Date(), 'EEEE, dd MMM yyyy')} · {(statusFilter === 'late' ? lateData.rows.length : (focusList?.length ?? 0))} {(statusFilter === 'late' ? lateData.rows.length : (focusList?.length ?? 0)) === 1 ? 'person' : 'people'}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setStatusFilter(null)}>View full report</Button>
              </div>
              {statusFilter === 'late' ? (
                lateData.isLoading ? (
                  <div className="py-8 text-center text-sm text-muted-foreground">Loading…</div>
                ) : lateData.rows.length === 0 ? (
                  <div className="py-8 text-center text-sm text-muted-foreground">No late arrivals today.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-secondary/50">
                          <TableHead>Employee</TableHead>
                          <TableHead>Code</TableHead>
                          <TableHead>Scheduled in</TableHead>
                          <TableHead>Actual in</TableHead>
                          <TableHead>Late by</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {lateData.rows.map((r) => (
                          <TableRow key={r.staff_id}>
                            <TableCell className="font-medium whitespace-nowrap">{r.full_name}</TableCell>
                            <TableCell className="text-muted-foreground">{r.employee_id}</TableCell>
                            <TableCell className="whitespace-nowrap">{format(new Date(r.scheduledISO), 'hh:mm a')}</TableCell>
                            <TableCell className="whitespace-nowrap">{format(new Date(r.checkInISO), 'dd MMM, hh:mm a')}</TableCell>
                            <TableCell>
                              <span className="inline-flex rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                                {r.lateMinutes >= 60 ? `${Math.floor(r.lateMinutes / 60)}h ${r.lateMinutes % 60}m` : `${r.lateMinutes}m`}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )
              ) : loading ? (
                <div className="py-8 text-center text-sm text-muted-foreground">Loading…</div>
              ) : !focusList || focusList.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground">No staff match this filter for today.</div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-secondary/50">
                        <TableHead>Employee</TableHead>
                        <TableHead>Code</TableHead>
                        <TableHead>Shift date</TableHead>
                        <TableHead>Check-in</TableHead>
                        <TableHead>Check-out</TableHead>
                        <TableHead>Worked</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {focusList.map(({ staff: st, session: s }) => (
                        <TableRow
                          key={st.id}
                          className={s ? 'cursor-pointer hover:bg-secondary/30' : ''}
                          onClick={() => { if (s) { setSelected(s); setDrawerOpen(true); } }}
                        >
                          <TableCell className="font-medium whitespace-nowrap">{st.full_name}</TableCell>
                          <TableCell className="text-muted-foreground">{st.employee_id}</TableCell>
                          <TableCell className="whitespace-nowrap">{s?.work_date ? format(new Date(s.work_date + 'T00:00:00'), 'dd MMM yyyy') : format(new Date(), 'dd MMM yyyy')}</TableCell>
                          <TableCell className="whitespace-nowrap">{s?.check_in_at ? format(new Date(s.check_in_at), 'dd MMM, hh:mm a') : '—'}</TableCell>
                          <TableCell className="whitespace-nowrap">{s?.check_out_at ? format(new Date(s.check_out_at), 'dd MMM, hh:mm a') : '—'}</TableCell>
                          <TableCell>{s?.worked_minutes != null ? formatMinutes(s.worked_minutes) : '—'}</TableCell>
                          <TableCell>
                            {!s ? (
                              <span className="inline-flex rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">Absent</span>
                            ) : s.status === 'active' ? (
                              <span className="inline-flex rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">Checked in</span>
                            ) : s.status === 'completed' ? (
                              <span className="inline-flex rounded-full bg-info/10 px-2 py-0.5 text-xs font-medium text-info">Completed</span>
                            ) : (
                              <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium capitalize">{s.status}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {!statusFilter && (
        <Card className="max-w-full min-w-0 overflow-hidden">
          <CardContent className="min-w-0 space-y-4 p-4 md:p-6">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-full border border-input bg-card px-2 py-1">
                <Input
                  type="date"
                  aria-label="From date"
                  value={from}
                  max={to}
                  onChange={(e) => setFrom(e.target.value || monthStart)}
                  className="h-8 w-[140px] rounded-full border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                />
                <span className="text-muted-foreground">–</span>
                <Input
                  type="date"
                  aria-label="To date"
                  value={to}
                  min={from}
                  onChange={(e) => setTo(e.target.value || todayStr)}
                  className="h-8 w-[140px] rounded-full border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                />
              </div>
              <div className="flex items-center gap-1 rounded-full bg-muted p-1" role="group" aria-label="Quick ranges">
                {QUICK_RANGES.map((r) => {
                  const [qf, qt] = r.range();
                  const active = qf === from && qt === to;
                  return (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => { setFrom(qf); setTo(qt); }}
                      className={cn(
                        'rounded-full px-3 py-1.5 text-xs font-semibold transition',
                        active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger className="h-10 w-[190px] rounded-full" aria-label="Department">
                  <SelectValue placeholder="All departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All departments</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d} value={d}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Search attendance by name or employee ID"
                  placeholder="Search name or employee ID"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-10 rounded-full pl-10"
                />
              </div>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(['FD', 'HD', 'P', 'Absent', 'Leave'] as Status[]).map((st) => (
                <span key={st} className={cn('inline-flex items-center rounded-full px-2.5 py-1 font-semibold', STATUS_CHIP[st])}>
                  {STATUS_NAME[st]}
                </span>
              ))}
              <span className="inline-flex items-center gap-1 text-muted-foreground"><AlertTriangle className="h-3.5 w-3.5 text-warning" /> late</span>
              <span className="text-muted-foreground">· — before joining</span>
              <span className="ml-auto text-muted-foreground">{filteredStaff.length} employees</span>
            </div>

            <AttendanceMatrix
              loading={loading}
              staff={filteredStaff}
              dates={dates}
              grid={grid}
              onSelectSession={(s) => {
                setSelected(s);
                setDrawerOpen(true);
              }}
            />
          </CardContent>
        </Card>
        )}

        <PenaltiesPanel />

        <SessionDetailsDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          session={selected}
        />
      </div>
    </TooltipProvider>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Matrix view (employees × dates) — image-1 layout, paginated 10 / page
// ─────────────────────────────────────────────────────────────────────────────

interface MatrixProps {
  loading: boolean;
  staff: StaffRow[];
  dates: string[];
  grid: Record<string, Record<string, DayCell>>;
  onSelectSession: (s: AttendanceSession) => void;
}

function AttendanceMatrix({ loading, staff, dates, grid, onSelectSession }: MatrixProps) {
  const PAGE_SIZE = 15;
  const todayISO = format(new Date(), 'yyyy-MM-dd');
  const scroller = useRef<HTMLDivElement>(null);
  // Open on the latest days: the right-hand end is what people look at first.
  const lastDate = dates[dates.length - 1];
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [lastDate, loading]);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(staff.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = staff.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    if (page > totalPages) setPage(1);
  }, [totalPages, page]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (staff.length === 0 || dates.length === 0) {
    return <div className="py-12 text-center text-muted-foreground">No records found.</div>;
  }

  const start = (safePage - 1) * PAGE_SIZE + 1;
  const end = Math.min(safePage * PAGE_SIZE, staff.length);

  return (
    <div className="space-y-3 min-w-0">
      <div ref={scroller} className="max-w-full overflow-x-auto overscroll-x-contain rounded-2xl border border-border/70 bg-card">
        <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-20 w-[220px] min-w-[220px] border-b border-r border-border/70 bg-muted px-4 py-3 text-left text-xs font-semibold text-muted-foreground"
              >
                Employee
              </th>
              {dates.map((d) => {
                const isToday = d === todayISO;
                return (
                  <th key={d} scope="col" className="w-[104px] min-w-[104px] border-b border-border/70 bg-muted px-1 py-2 text-center">
                    <div
                      className={cn(
                        'mx-auto inline-flex flex-col items-center rounded-xl px-2.5 py-1 leading-tight',
                        isToday && 'bg-lime text-lime-foreground',
                      )}
                    >
                      <span className={cn('text-[11px] font-medium', isToday ? '' : 'text-muted-foreground')}>
                        {format(parseISO(d), 'EEE')}
                      </span>
                      <span className="text-sm font-bold tabular-nums">{format(parseISO(d), 'd MMM')}</span>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((st) => (
              <tr key={st.id} className="group">
                <td className="sticky left-0 z-10 w-[220px] min-w-[220px] border-b border-r border-border/60 bg-card px-4 py-2.5 group-hover:bg-muted/40">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--tile-green))] text-xs font-bold text-[hsl(var(--tile-green-ink))]">
                      {initialsOf(st.full_name)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground" title={st.full_name}>{st.full_name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {st.employee_id}
                        {st.department ? ` · ${st.department}` : st.designation ? ` · ${st.designation}` : ''}
                      </p>
                    </div>
                  </div>
                </td>
                {dates.map((d) => {
                  const c = grid[st.id]?.[d];
                  const isToday = d === todayISO;
                  const tdCls = cn('w-[104px] min-w-[104px] border-b border-border/60 px-1 py-1.5 text-center group-hover:bg-muted/40', isToday && 'bg-lime/5');
                  if (!c) {
                    return (
                      <td key={d} className={cn(tdCls, 'text-muted-foreground/60')} title="Before joining">
                        —
                      </td>
                    );
                  }
                  const clickable = c.sessions.length > 0;
                  if (isToday && c.status === 'Absent') {
                    // The day isn't over: no punch yet is not an absence yet.
                    return (
                      <td key={d} className={tdCls}>
                        <span className="mx-auto flex min-h-[40px] w-[94px] items-center justify-center rounded-xl bg-muted text-[11px] font-semibold text-muted-foreground">
                          not in yet
                        </span>
                      </td>
                    );
                  }
                  return (
                    <td key={d} className={tdCls}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            disabled={!clickable}
                            onClick={() => clickable && onSelectSession(c.sessions[0])}
                            className={cn(
                              'relative mx-auto flex min-h-[40px] w-[94px] flex-col items-center justify-center rounded-xl px-1 py-1 text-[11px] font-semibold leading-tight tabular-nums transition',
                              STATUS_CHIP[c.status],
                              clickable && 'hover:ring-2 hover:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              !clickable && 'cursor-default',
                            )}
                          >
                            {c.status === 'Absent' ? (
                              <span className="text-xs">A</span>
                            ) : c.status === 'Leave' ? (
                              <span className="text-xs">L</span>
                            ) : (
                              <>
                                <span>
                                  {(c.status === 'HD' || c.status === 'P') && <b className="mr-1">{c.status === 'HD' ? 'H' : 'S'}</b>}
                                  {hm(c.firstIn)}{c.lastOut ? ` – ${hm(c.lastOut)}` : ''}
                                </span>
                                <span className="font-medium opacity-75">{c.worked > 0 ? formatMinutes(c.worked) : 'in'}</span>
                              </>
                            )}
                            {(c.late || c.geoFlagged) && (
                              <span className="absolute -right-1 -top-1 flex gap-0.5">
                                {c.late && (
                                  <span className="rounded-full bg-card p-0.5 shadow-sm"><AlertTriangle className="h-3 w-3 text-warning" aria-label="Late" /></span>
                                )}
                                {c.geoFlagged && (
                                  <span className="rounded-full bg-card p-0.5 shadow-sm"><MapPinOff className="h-3 w-3 text-warning" aria-label="Out of geofence" /></span>
                                )}
                              </span>
                            )}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <div className="text-xs">
                            <div className="font-semibold">
                              {STATUS_NAME[c.status]}
                              {c.late && ' • Late'}
                            </div>
                            {c.firstIn && <div>In {fmtTime(c.firstIn)}{c.lastOut ? ` · Out ${fmtTime(c.lastOut)}` : ''}</div>}
                            {c.worked > 0 && <div>Worked: {formatMinutes(c.worked)}</div>}
                            {c.brk > 0 && <div>Break: {formatMinutes(c.brk)}</div>}
                            {c.sessions.length > 1 && <div>{c.sessions.length} sessions</div>}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="text-sm text-muted-foreground">
          Showing <span className="font-medium text-foreground">{start}</span> to{' '}
          <span className="font-medium text-foreground">{end}</span> of{' '}
          <span className="font-medium text-foreground">{staff.length}</span> Employees
        </div>
        <Pagination className="m-0 w-auto">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={(e) => {
                  e.preventDefault();
                  setPage((p) => Math.max(1, p - 1));
                }}
                aria-disabled={safePage === 1}
                className={safePage === 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
              />
            </PaginationItem>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === totalPages || Math.abs(p - safePage) <= 2)
              .map((p) => (
                <PaginationItem key={p}>
                  <PaginationLink
                    isActive={p === safePage}
                    onClick={(e) => {
                      e.preventDefault();
                      setPage(p);
                    }}
                    className="cursor-pointer"
                  >
                    {p}
                  </PaginationLink>
                </PaginationItem>
              ))}
            <PaginationItem>
              <PaginationNext
                onClick={(e) => {
                  e.preventDefault();
                  setPage((p) => Math.min(totalPages, p + 1));
                }}
                aria-disabled={safePage === totalPages}
                className={
                  safePage === totalPages ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                }
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}

