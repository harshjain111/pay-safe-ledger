import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { fetchActiveMaster } from '@/lib/masters-cache';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Amount } from '@/components/ui/amount';
import { DashboardCard } from './DashboardCard';
import { WeekAttendanceCard, DeviceHealthCard, TodayPunchesCard, PendingApprovalsCard } from './OverviewWidgets';
import { cn } from '@/lib/utils';
import { SalaryReviewDueCard } from './SalaryReviewDueCard';
import { QuickActionsCard, QuickAction } from './QuickActionsCard';
import { LeaveBalancesCard } from './LeaveBalancesCard';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import { useAttendanceSummary } from '@/hooks/useAttendanceSummary';
import { useBiometricEnrolment } from '@/hooks/useBiometricEnrolment';
import { useBreaksEnabled } from '@/hooks/useOrganizationProfile';
import { useLateForDate } from '@/hooks/useLateForDate';
import {
  Users,
  Wallet,
  ArrowUpRight,
  Calculator,
  Plus,
  ClipboardList,
  CreditCard,
  Banknote,
  TrendingUp,
  UserPlus,
  FileText,
  UserCheck,
  LogIn,
  Coffee,
  CheckCircle2,
  UserX,
  Fingerprint,
  AlarmClock,
  Play,
  Store,
  type LucideIcon,
} from 'lucide-react';
import { format } from 'date-fns';

/** ₹14.2L / ₹1.25Cr — the headline payroll figure. */
function compactINR(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

/** A white headline card: label, big figure, one soft chip. */
function KpiCard({
  icon: Icon,
  label,
  value,
  chip,
  href,
  loading,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  chip?: React.ReactNode;
  href?: string;
  loading?: boolean;
}) {
  const body = (
    <div className={cn('h-full rounded-2xl border border-border/60 bg-card p-5 shadow-card transition sm:p-6', href && 'hover:-translate-y-0.5 hover:shadow-card-hover')}>
      <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon className="h-5 w-5 text-primary" /> {label}
      </div>
      {loading ? (
        <span className="mt-3 block h-12 w-20 animate-pulse rounded-lg bg-muted" />
      ) : (
        <p className="mt-2 truncate text-4xl font-extrabold tabular-nums tracking-tight text-foreground sm:text-5xl">{value}</p>
      )}
      {chip && !loading && (
        <span className="mt-4 inline-flex max-w-full truncate rounded-full bg-[hsl(var(--tile-green))] px-3 py-1 text-xs font-semibold text-[hsl(var(--tile-green-ink))]">
          {chip}
        </span>
      )}
    </div>
  );
  return href ? (
    <Link to={href} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link>
  ) : body;
}

const CHIP = {
  blue: 'bg-info/10 text-info',
  purple: 'bg-purple-50 text-purple-600 dark:bg-purple-500/10 dark:text-purple-400',
  orange: 'bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-400',
  pink: 'bg-pink-50 text-pink-600 dark:bg-pink-500/10 dark:text-pink-400',
  green: 'bg-success/10 text-success',
  amber: 'bg-warning/10 text-warning',
  red: 'bg-destructive/10 text-destructive',
  grey: 'bg-muted text-muted-foreground',
};

export function OwnerDashboard() {
  const { stats, isLoading } = useDashboardStats();
  const { canViewSalaries } = useAuth();
  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');
  const currentMonth = format(now, 'MMMM yyyy');

  // Outlet-wise filter for the attendance figures.
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [outletFilter, setOutletFilter] = useState('all');
  const outletId = outletFilter === 'all' ? undefined : outletFilter;
  useEffect(() => {
    fetchActiveMaster('outlets').then(setOutlets).catch(() => setOutlets([]));
  }, []);

  // Today's roll-up feeds the KPI; the band has its own date control.
  const [attDate, setAttDate] = useState(todayStr);
  const today = useAttendanceSummary(todayStr, outletId);
  const band = useAttendanceSummary(attDate, outletId);
  const late = useLateForDate(attDate, true, outletId);
  const lateToday = useLateForDate(todayStr, true, outletId);
  const bio = useBiometricEnrolment();
  const breaksEnabled = useBreaksEnabled();

  const totalPendingApprovals = stats.pendingRequests;
  const totalPendingApprovalsAmount = stats.totalPendingRequestsAmount;

  const totalPendingPayouts = stats.approvedRequests + stats.pendingSalarySettlements;
  const totalPendingPayoutsAmount = stats.totalApprovedRequestsAmount + stats.totalPendingSalaryAmount;

  const allQuickActions: QuickAction[] = [
    {
      label: 'Settle Salary',
      description: 'Process monthly salary settlements',
      icon: Calculator,
      href: '/settlements',
      variant: 'secondary',
      badge: stats.pendingSalarySettlements || undefined,
      badgeVariant: 'destructive',
    },
    {
      label: 'Approve Requests',
      description: 'Review pending advance requests',
      icon: ClipboardList,
      href: '/approvals',
      variant: 'primary',
      badge: totalPendingApprovals || undefined,
      badgeVariant: 'destructive',
    },
    {
      label: 'Execute Payouts',
      description: 'Pay approved advance requests',
      icon: Wallet,
      href: '/payouts',
      variant: 'accent',
      badge: totalPendingPayouts || undefined,
    },
    {
      label: 'Add Salary to Staff',
      description: 'Set up salary for new staff members',
      icon: UserPlus,
      href: '/staff?salary=missing',
      variant: 'muted',
      badge: stats.staffMissingSalary || undefined,
      badgeVariant: 'destructive',
    },
  ];

  // Hide salary-specific quick actions from roles without the salary permission.
  const quickActions = allQuickActions.filter((a) => canViewSalaries || (a.label !== 'Settle Salary' && a.label !== 'Add Salary to Staff'));

  // One action tile: accent + "Action needed" badge when there's work, muted
  // "All caught up" otherwise.
  const actionTile = (cfg: {
    label: string;
    count: number;
    amount?: number;
    subtitle: string;
    icon: LucideIcon;
    href: string;
  }) => {
    const needs = cfg.count > 0;
    return (
      <DashboardCard
        key={cfg.label}
        icon={cfg.icon}
        label={cfg.label}
        value={cfg.count}
        subtitle={needs ? cfg.subtitle : 'All caught up'}
        iconChip={needs ? CHIP.amber : CHIP.grey}
        href={needs ? cfg.href : undefined}
        tone={needs ? 'accent' : 'muted'}
        loading={isLoading}
        badge={
          needs ? (
            <span className="inline-flex rounded-full bg-destructive/15 px-2 py-0.5 text-[10px] font-semibold text-destructive">
              Action needed
            </span>
          ) : undefined
        }
        rightSlot={
          needs && cfg.amount !== undefined ? (
            <Amount value={cfg.amount} size="sm" className="font-semibold" />
          ) : undefined
        }
      />
    );
  };

  const presentToday = today.summary?.present ?? 0;
  const trackedToday = today.summary?.totalTracked ?? 0;
  const presentPct = trackedToday ? Math.round((presentToday / trackedToday) * 100) : 0;

  return (
    <div className="space-y-6 pb-6">
      {/* Title row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Attendance, people and payroll · {currentMonth}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {outlets.length > 0 && (
            <Select value={outletFilter} onValueChange={setOutletFilter}>
              <SelectTrigger className="h-10 w-40 rounded-full bg-card sm:w-48" aria-label="Filter attendance by outlet">
                <Store className="mr-1.5 h-4 w-4 text-muted-foreground" />
                <SelectValue placeholder="All outlets" />
              </SelectTrigger>
              <SelectContent className="bg-popover">
                <SelectItem value="all">All outlets</SelectItem>
                {outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" asChild>
            <Link to="/staff/new"><Plus className="h-4 w-4" /> Add staff</Link>
          </Button>
          {canViewSalaries && (
            <Button asChild>
              <Link to="/payroll/process"><Play className="h-4 w-4" /> Process payroll</Link>
            </Button>
          )}
        </div>
      </div>

      {/* Headline figures */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Link
          to="/attendance?status=present"
          className="hero-card col-span-2 rounded-2xl p-5 shadow-card transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6 lg:col-span-1"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-white/85">
            <Users className="h-5 w-5" /> Present today
          </div>
          {today.isLoading ? (
            <span className="mt-3 block h-12 w-32 animate-pulse rounded-lg bg-white/15" />
          ) : (
            <p className="mt-2 text-5xl font-extrabold tabular-nums tracking-tight">
              {presentToday}
              <span className="text-3xl font-bold text-white/70"> / {trackedToday}</span>
            </p>
          )}
          <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-lime px-3 py-1 text-xs font-bold text-lime-foreground">
            <ArrowUpRight className="h-3.5 w-3.5" /> {presentPct}% attendance
          </span>
        </Link>
        <KpiCard
          icon={AlarmClock}
          label="Late arrivals"
          value={lateToday.count}
          chip={presentToday ? `${Math.round((lateToday.count / presentToday) * 100)}% of present` : 'Nobody in yet'}
          href="/attendance?status=late"
          loading={lateToday.isLoading}
        />
        <KpiCard
          icon={UserX}
          label="Absent today"
          value={today.summary?.absent ?? 0}
          chip={`${today.summary?.onLeave ?? 0} on leave`}
          href="/attendance?status=absent"
          loading={today.isLoading}
        />
        {canViewSalaries ? (
          <KpiCard
            icon={Wallet}
            label="Monthly payroll"
            value={compactINR(stats.monthlyPayroll)}
            chip={`${stats.activeStaff} active staff`}
            href="/salaries-advances"
            loading={isLoading}
          />
        ) : (
          <KpiCard
            icon={Users}
            label="Active staff"
            value={stats.activeStaff}
            chip={stats.staffMissingSalary > 0 ? `${stats.staffMissingSalary} missing salary` : 'All set up'}
            href="/staff"
            loading={isLoading}
          />
        )}
      </div>

      {/* This week + device */}
      <div className="grid gap-4 lg:grid-cols-3">
        <WeekAttendanceCard outletId={outletId} className="lg:col-span-2" />
        <DeviceHealthCard />
      </div>

      {/* Live punches + approvals */}
      <div className="grid gap-4 lg:grid-cols-2">
        <TodayPunchesCard />
        <PendingApprovalsCard />
      </div>

      {/* PHASE 4 — salary reviews due (admin/HR/owner; fires the crossing notification) */}
      <SalaryReviewDueCard />

      {/* Secondary figures */}
      <div className="grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-4">
        <DashboardCard
          icon={Users}
          label="Active Staff"
          value={stats.activeStaff}
          subtitle={stats.staffMissingSalary > 0 ? `${stats.staffMissingSalary} missing salary` : 'All set up'}
          tint="green"
          href="/staff"
          loading={isLoading}
        />
        <DashboardCard
          icon={ArrowUpRight}
          label="Advances Outstanding"
          value={`₹${stats.advancesOutstanding.toLocaleString('en-IN')}`}
          subtitle="To be adjusted"
          tint="amber"
          href="/salaries-advances"
          loading={isLoading}
        />
        <DashboardCard
          icon={Calculator}
          label="Current Period"
          value={format(now, 'MMM yyyy')}
          subtitle="Settlement period"
          tint="blue"
          href="/settlements"
        />
        <DashboardCard
          icon={Fingerprint}
          label="Not enrolled"
          value={bio.pending}
          subtitle={`of ${bio.total} tracked staff`}
          tint="lime"
          href="/biometric-enrolment"
          loading={bio.isLoading}
        />
      </div>

      {/* Band 2 — Live attendance summary */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base sm:text-lg lg:text-xl font-semibold text-foreground">Live Attendance</h2>
          <Input
            type="date"
            value={attDate}
            max={todayStr}
            onChange={(e) => setAttDate(e.target.value || todayStr)}
            aria-label="Attendance date"
            className="h-9 w-auto"
          />
        </div>
        <div className={`grid gap-3 sm:gap-4 grid-cols-2 ${breaksEnabled ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
          <DashboardCard icon={LogIn} label="Checked In" value={band.summary?.checkedIn ?? 0} iconChip={CHIP.blue} href="/attendance?status=checkedIn" loading={band.isLoading} />
          <DashboardCard icon={AlarmClock} label="Late" value={late.count} iconChip={late.count > 0 ? CHIP.amber : CHIP.grey} href="/attendance?status=late" loading={late.isLoading} />
          {breaksEnabled && (
            <DashboardCard icon={Coffee} label="On Break" value={band.summary?.onBreak ?? 0} iconChip={CHIP.amber} href="/attendance" loading={band.isLoading} />
          )}
          <DashboardCard icon={CheckCircle2} label="Completed" value={band.summary?.completed ?? 0} iconChip={CHIP.green} href="/attendance?status=completed" loading={band.isLoading} />
          <DashboardCard icon={UserX} label="Absent" value={band.summary?.absent ?? 0} iconChip={CHIP.red} href="/attendance?status=absent" loading={band.isLoading} />
        </div>
      </div>

      {/* Band 3 — Action Required */}
      <div className="space-y-2 sm:space-y-3">
        <h2 className="text-base sm:text-lg lg:text-xl font-semibold text-foreground">Action Required</h2>
        <div className="grid gap-3 sm:gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
          {actionTile({ label: 'Pending Approvals', count: totalPendingApprovals, amount: totalPendingApprovalsAmount, subtitle: `${stats.pendingRequests} advances`, icon: ClipboardList, href: '/approvals' })}
          {actionTile({ label: 'Salary Settlements Due', count: stats.pendingSalarySettlements, amount: stats.totalPendingSalaryAmount, subtitle: 'Pending salary payments', icon: Calculator, href: '/settlements?status=pending' })}
          {actionTile({ label: 'Payouts Pending', count: totalPendingPayouts, amount: totalPendingPayoutsAmount, subtitle: 'Approved and ready to pay', icon: CreditCard, href: '/payouts?status=approved' })}
          {actionTile({ label: 'Pending Advances', count: stats.pendingRequests, amount: stats.totalPendingRequestsAmount, subtitle: 'Advance requests awaiting approval', icon: Banknote, href: '/approvals' })}
          {actionTile({ label: 'Staff Missing Salary', count: stats.staffMissingSalary, subtitle: 'Staff without salary setup', icon: UserPlus, href: '/staff?salary=missing' })}
        </div>
      </div>

      {/* Pending leave balances */}
      <LeaveBalancesCard />

      {/* Quick Actions & Reports */}
      <div className="grid gap-4 sm:gap-6 grid-cols-1 lg:grid-cols-2">
        <QuickActionsCard actions={quickActions} />

        <QuickActionsCard
          title="Reports & Insights"
          description="View financial summaries"
          actions={[
            {
              label: 'View Reports',
              description: 'Generate payroll reports',
              icon: TrendingUp,
              href: '/reports',
              variant: 'muted',
            },
            {
              label: 'View Ledger',
              description: 'All financial transactions',
              icon: FileText,
              href: '/ledger',
              variant: 'muted',
            },
          ]}
        />
      </div>
    </div>
  );
}
