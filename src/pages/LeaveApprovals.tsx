import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { CalendarCheck, CheckCircle2, Inbox, UserCheck } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader, DataTable, EmptyState, InlineNote, type DataTableColumn } from '@/components/patterns';
import { ScopeFilters, scopeMatches, EMPTY_SCOPE, type StaffScope } from '@/components/common/ScopeFilters';
import { LeaveApprovalDialog } from '@/components/leave/LeaveApprovalDialog';
import { LeaveSectionNav, LeaveKpis } from '@/components/leave/LeaveOverview';
import { Chip } from '@/components/dashboards/Kpi';
import { LEAVE_TYPE_CONFIG } from '@/types/leave';
import { StatusTabs, DEFAULT_STATUS_TABS } from '@/components/ui/status-tabs';
import type { LeaveRecord, LeaveStatus } from '@/types/leave';
import { groupLeaveRequests, type LeaveRequestGroup } from '@/lib/leave-requests';

// ---------------------------------------------------------------------------
// Approve Leave — the queue for leave the staff app raised.
//
// Employees request leave from their own app; until now the only place to act
// on it was a card on a manager's dashboard, so an owner, admin or HR had to
// know to open Leave Records and filter to Pending. This is that queue as a
// page, gated on leave.approve so an owner decides who gets it from Rights
// Templates rather than it being wired to a role.
//
// The decision itself is unchanged: LeaveApprovalDialog is the same component
// the dashboard card and Leave Records use, so leave is approved one way.
// Who can SEE which rows stays with RLS — a manager's query returns their
// reports, an owner's returns everyone.
// ---------------------------------------------------------------------------

interface Row extends LeaveRequestGroup {
  staffName: string;
  employeeCode: string;
}

export default function LeaveApprovals() {
  const { staffData, user, isOwner, can } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<StaffScope>(EMPTY_SCOPE);
  const [status, setStatus] = useState<LeaveStatus | 'all'>('pending');
  const [selected, setSelected] = useState<Row | null>(null);

  const canApprove = isOwner || can('leave.approve');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase
        .from('leave_records')
        .select('*, staff:staff_id ( id, full_name, employee_id, user_id, reporting_manager_id, is_manager, department, outlet_id )')
        .order('leave_date', { ascending: true });
      if (status !== 'all') q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw error;

      const all = ((data as unknown as LeaveRecord[]) ?? []).filter((r) => {
        // Nobody decides their own leave — the same guard the dashboard card applies.
        if (r.staff?.user_id && r.staff.user_id === user?.id) return false;
        return true;
      });

      setRows(groupLeaveRequests(all).map((r) => ({
        ...r,
        staffName: r.staff?.full_name ?? 'Unknown',
        employeeCode: r.staff?.employee_id ?? '—',
      })));
    } finally {
      setLoading(false);
    }
  }, [status, user?.id]);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(
    () => rows.filter((r) => scopeMatches(scope, r.staff as { department?: string | null; outlet_id?: string | null } | undefined)),
    [rows, scope],
  );

  // The department/outlet options come from the staff actually in the queue,
  // so the filters never offer a scope with nothing behind it.
  const scopeStaff = useMemo(
    () => rows.map((r) => ({
      department: (r.staff as { department?: string | null } | undefined)?.department ?? null,
      outlet_id: (r.staff as { outlet_id?: string | null } | undefined)?.outlet_id ?? null,
    })),
    [rows],
  );

  // Requests, not days: five days from one person is one thing to decide.
  const pendingCount = rows.filter((r) => r.status === 'pending').length;

  const statusBadge = (s: LeaveStatus) =>
    s === 'approved' ? <Chip tone="green">Approved</Chip>
      : s === 'rejected' ? <Chip tone="red">Rejected</Chip>
        : <Chip tone="lime">Pending</Chip>;

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'staff', header: 'Employee',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-2.5 py-1">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--tile-green))] text-[11px] font-bold text-[hsl(var(--tile-green-ink))]">
            {r.staffName.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}
          </span>
          <div className="min-w-0">
            <div className="truncate font-semibold">{r.staffName}</div>
            <div className="truncate text-xs text-muted-foreground">{r.employeeCode}</div>
          </div>
        </div>
      ),
    },
    {
      key: 'type', header: 'Type',
      render: (r) => (
        <Chip tone={r.leave_type === 'paid' ? 'green' : r.leave_type === 'unpaid' ? 'amber' : r.leave_type === 'penalty' ? 'red' : 'blue'}>
          {LEAVE_TYPE_CONFIG[r.leave_type]?.label ?? r.leave_type}
        </Chip>
      ),
    },
    {
      key: 'date', header: 'Leave Dates',
      render: (r) => (
        <span className="whitespace-nowrap">
          {r.dateLabel}
          {r.ids.length > 1 && (
            <span className="ml-1.5 text-xs text-muted-foreground">({r.ids.length} days)</span>
          )}
        </span>
      ),
    },
    { key: 'reason', header: 'Reason', render: (r) => r.remarks || '—' },
    { key: 'status', header: 'Status', align: 'center', render: (r) => statusBadge(r.status) },
    {
      key: 'action', header: '', align: 'right',
      render: (r) => (
        r.status === 'pending' && canApprove ? (
          <Button
            size="sm"
            className="h-8 gap-1.5 px-3 text-xs whitespace-nowrap"
            onClick={() => setSelected(r)}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Review
          </Button>
        ) : null
      ),
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        title="Approve Leave"
        description="Leave requested from the employee app — approve or decline it here."
        count={loading ? undefined : visible.length}
        actions={
          pendingCount > 0 ? (
            <span className="rounded-full bg-destructive/15 px-3 py-1 text-sm font-semibold text-destructive">
              {pendingCount} pending
            </span>
          ) : undefined
        }
      />

      <LeaveSectionNav />
      <LeaveKpis />

      {!canApprove && (
        <InlineNote>
          You can see leave requests here but cannot decide them — that needs the
          "Approve leave" right, which an owner grants from Rights Templates.
        </InlineNote>
      )}

      <div className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card p-3 shadow-card sm:flex-row sm:flex-wrap sm:items-center sm:p-4">
        <StatusTabs
          value={status}
          onValueChange={(v) => setStatus(v as LeaveStatus | 'all')}
          tabs={DEFAULT_STATUS_TABS}
        />
        <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row sm:items-center">
          <ScopeFilters staff={scopeStaff} value={scope} onChange={setScope} />
        </div>
      </div>

      {loading ? null : visible.length === 0 ? (
        <EmptyState
          icon={status === 'pending' ? CalendarCheck : Inbox}
          title={status === 'pending' ? 'No leave awaiting a decision' : 'Nothing to show'}
          instruction={
            status === 'pending'
              ? 'Leave requested from the employee app arrives here for approval.'
              : 'Change the status tabs above to see other leave records.'
          }
        />
      ) : (
        <DataTable<Row>
          rows={visible}
          columns={columns}
          rowKey={(r) => r.ids.join(',')}
        />
      )}

      <LeaveApprovalDialog
        open={!!selected}
        onOpenChange={(o) => { if (!o) setSelected(null); }}
        leaveRecord={selected}
        groupIds={selected?.ids}
        groupLabel={selected?.dateLabel}
        onSuccess={() => { setSelected(null); void load(); }}
      />
    </div>
  );
}
