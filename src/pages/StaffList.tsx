import { useState, useEffect } from 'react';
import { Paginator } from '@/components/patterns';
import { usePagination } from '@/hooks/usePagination';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PageTitle, Chip } from '@/components/dashboards/Kpi';
import { useBiometricEnrolment } from '@/hooks/useBiometricEnrolment';
import { supabase } from '@/integrations/supabase/client';
import { fetchOutlets } from '@/lib/masters-cache';
import { useAuth } from '@/contexts/AuthContext';
import { RowMenu, ColumnChooser, useColumnPrefs } from '@/components/patterns';
import { ExportButton } from '@/components/common/ExportButton';
import type { ExportColumn } from '@/lib/table-export';
import { EmptyState } from '@/components/layout/EmptyState';
import { ListSkeleton } from '@/components/layout/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Amount } from '@/components/ui/amount';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';
import { Plus, Search, Users, MoreHorizontal, Eye, Edit, FileText, ChevronDown, Upload, Wallet, Fingerprint, PhoneOff, X } from 'lucide-react';
import { PhoneCell } from '@/components/staff/PhoneCell';
import { ImportPhonesDialog } from '@/components/staff/ImportPhonesDialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { format } from 'date-fns';
import type { Staff } from '@/types/database';
import { staffSelect } from '@/lib/staff-fields';
import { StaffStatusDialog, STAFF_STATUS_LABEL, type StaffStatus } from '@/components/staff/StaffStatusDialog';
import { cn } from '@/lib/utils';

type ViewKey = 'active' | 'inactive' | 'left' | 'terminated';

const STATUS_DOT: Record<StaffStatus, string> = {
  active: 'bg-success',
  inactive: 'bg-warning',
  left: 'bg-destructive',
  terminated: 'bg-destructive',
};

const STATUS_CHIP: Record<StaffStatus, string> = {
  active: 'bg-[hsl(var(--tile-green))] text-[hsl(var(--tile-green-ink))]',
  inactive: 'bg-[hsl(var(--tile-amber))] text-[hsl(var(--tile-amber-ink))]',
  left: 'bg-destructive/10 text-destructive',
  terminated: 'bg-destructive/10 text-destructive',
};

function getStatus(member: Staff): StaffStatus {
  return (member.status as StaffStatus) || (member.is_active ? 'active' : 'inactive');
}

export default function StaffList() {
  const navigate = useNavigate();
  const { canViewSalaries, isOwner, isAdmin, isAccountant, isHR, canEditStaff } = useAuth();
  // Salary columns are only ever fetched for the owner (staffSelect), so other
  // roles must not be shown "Salary not set" for data they simply don't receive.
  const showSalary = canViewSalaries && isOwner;
  const [staff, setStaff] = useState<Staff[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [view, setView] = useState<ViewKey>('active');
  const [outletMap, setOutletMap] = useState<Map<string, string>>(new Map());
  const [deptFilter, setDeptFilter] = useState('all');
  const [desigFilter, setDesigFilter] = useState('all');
  const [outletFilter, setOutletFilter] = useState('all');
  const [searchParams, setSearchParams] = useSearchParams();
  const salaryMissingOnly = searchParams.get('salary') === 'missing';
  const toggleSalaryMissing = () => {
    const next = new URLSearchParams(searchParams);
    if (salaryMissingOnly) next.delete('salary'); else next.set('salary', 'missing');
    setSearchParams(next, { replace: true });
  };
  const bio = useBiometricEnrolment();

  const [statusDialog, setStatusDialog] = useState<{
    open: boolean;
    staff: Staff | null;
    next: StaffStatus;
  }>({ open: false, staff: null, next: 'active' });

  const canAddStaff = isOwner || isAdmin || isAccountant || isHR;
  const canChangeStatus = isOwner || isAdmin || isHR;

  // PHASE 7 — Attendo's "Edit Columns" on the desktop table (persisted per user).
  const ALL_COLUMNS = [
    { key: 'employee', label: 'Employee' },
    { key: 'department', label: 'Department' },
    { key: 'designation', label: 'Designation' },
    { key: 'phone', label: 'Phone' },
    { key: 'outlet', label: 'Outlet' },
    ...(showSalary ? [{ key: 'salary', label: 'Salary' }] : []),
    { key: 'status', label: 'Status' },
    { key: 'dates', label: 'Joined / Left' },
  ];
  const { visibleKeys, save: saveColumns, reset: resetColumns } = useColumnPrefs('employees-list', ALL_COLUMNS.map((c) => c.key));
  const col = (key: string) => visibleKeys.includes(key);

  useEffect(() => {
    fetchStaff();
    (async () => {
      const rows = await fetchOutlets().catch(() => []);
      setOutletMap(new Map(rows.map((o) => [o.id, o.name] as [string, string])));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

  const outletOf = (s: Staff) => {
    const id = (s as unknown as { outlet_id?: string | null }).outlet_id;
    return id ? outletMap.get(id) ?? null : null;
  };

  const fetchStaff = async () => {
    try {
      const { data, error } = await supabase
        .from('staff')
        .select(staffSelect(isOwner))
        .order('full_name');
      if (error) throw error;
      setStaff((data as unknown as Staff[]) || []);
    } catch (error) {
      console.error('Error fetching staff:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const counts = staff.reduce(
    (acc, s) => {
      const st = getStatus(s);
      acc[st] = (acc[st] || 0) + 1;
      return acc;
    },
    { active: 0, inactive: 0, left: 0, terminated: 0 } as Record<StaffStatus, number>,
  );

  const NONE = '__none__';
  const deptOptions = Array.from(new Set(staff.map((s) => (s.department ?? '').trim()).filter(Boolean))).sort();
  const desigOptions = Array.from(new Set(staff.map((s) => (s.designation ?? '').trim()).filter(Boolean))).sort();
  const outletOptions = Array.from(new Set(staff.map(outletOf).filter(Boolean) as string[])).sort();

  const filteredStaff = staff
    .filter((s) => getStatus(s) === view)
    .filter(
      (s) =>
        s.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.employee_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.email.toLowerCase().includes(searchQuery.toLowerCase()),
    )
    .filter((s) => (deptFilter === 'all' ? true : deptFilter === NONE ? !(s.department ?? '').trim() : (s.department ?? '').trim() === deptFilter))
    .filter((s) => (desigFilter === 'all' ? true : desigFilter === NONE ? !(s.designation ?? '').trim() : (s.designation ?? '').trim() === desigFilter))
    .filter((s) => {
      if (outletFilter === 'all') return true;
      const o = outletOf(s);
      return outletFilter === NONE ? !o : o === outletFilter;
    })
    .filter((s) => !salaryMissingOnly || !(s.monthly_salary > 0));

  const activeStaff = staff.filter((s) => getStatus(s) === 'active');
  const missingSalary = activeStaff.filter((s) => !(s.monthly_salary > 0)).length;
  const missingPhone = activeStaff.filter((s) => !(s.phone ?? '').trim()).length;
  const anyFilter = deptFilter !== 'all' || desigFilter !== 'all' || outletFilter !== 'all' || salaryMissingOnly;


  // 214 staff rendered in one go; the list is paged now.
  const pager = usePagination(filteredStaff);
  const getInitials = (name: string) =>
    name
      .split(' ')
      .map((p) => p[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);

  const requestStatusChange = (member: Staff, next: StaffStatus) => {
    const current = getStatus(member);
    if (current === next) return;
    setStatusDialog({ open: true, staff: member, next });
  };

  const StatusPill = ({ member }: { member: Staff }) => {
    const status = getStatus(member);
    const pill = (
      <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', STATUS_CHIP[status])}>
        <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[status])} />
        {STAFF_STATUS_LABEL[status]}
        {canChangeStatus && <ChevronDown className="h-3.5 w-3.5 opacity-70" />}
      </span>
    );

    if (!canChangeStatus) return pill;

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="rounded-full outline-none transition hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Change status"
          >
            {pill}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="bg-popover">
          <DropdownMenuLabel>Set status</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={status}
            onValueChange={(v) => requestStatusChange(member, v as StaffStatus)}
          >
            {(['active', 'inactive', 'left', 'terminated'] as StaffStatus[]).map((s) => (
              <DropdownMenuRadioItem key={s} value={s}>
                <span className={cn('mr-2 inline-block h-2 w-2 rounded-full', STATUS_DOT[s])} />
                {STAFF_STATUS_LABEL[s]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const exportColumns: ExportColumn<typeof filteredStaff[number]>[] = [
    { header: 'Code', value: (s) => s.employee_id },
    { header: 'Name', value: (s) => s.full_name },
    { header: 'Department', value: (s) => s.department ?? '' },
    { header: 'Designation', value: (s) => s.designation ?? '' },
    { header: 'Outlet', value: (s) => outletOf(s) ?? '' },
    { header: 'Phone', value: (s) => s.phone ?? '' },
    { header: 'Status', value: (s) => getStatus(s) },
    { header: 'Date of Joining', value: (s) => s.date_of_joining ?? '' },
    ...(showSalary
      ? [{ header: 'Monthly Salary', value: (s: typeof filteredStaff[number]) => s.monthly_salary ?? 0 }]
      : []),
  ];

  return (
    <div className="space-y-4 sm:space-y-6 pb-6">
      <PageTitle
        title="Employees"
        count={filteredStaff.length}
        subtitle="Everyone on the payroll, by outlet, role and status"
        actions={
          <>
            <ColumnChooser pageId="employees-list" columns={ALL_COLUMNS} visibleKeys={visibleKeys} onSave={saveColumns} onReset={resetColumns} />
            <ExportButton filename="employees" sheetName="Employees" rows={filteredStaff} columns={exportColumns} />
            {canEditStaff && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4" />
                <span className="hidden sm:inline">Import phones</span>
                <span className="sm:hidden">Phones</span>
              </Button>
            )}
            {canAddStaff && (
              <Button asChild>
                <Link to="/staff/new">
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline">Add employee</span>
                  <span className="sm:hidden">Add</span>
                </Link>
              </Button>
            )}
          </>
        }
      />

      {/* What needs fixing, at a glance */}
      {!isLoading && (
        <div className="flex flex-wrap items-center gap-2">
          {showSalary && missingSalary > 0 && (
            <button type="button" onClick={toggleSalaryMissing} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Chip tone="amber" className={cn('cursor-pointer', salaryMissingOnly && 'ring-2 ring-[hsl(var(--tile-amber-ink))]/40')}>
                <Wallet className="h-3.5 w-3.5" /> {missingSalary} missing salary
                {salaryMissingOnly && <X className="h-3.5 w-3.5" />}
              </Chip>
            </button>
          )}
          {!bio.isLoading && bio.pending > 0 && (
            <Link to="/biometric-enrolment" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Chip tone="lime"><Fingerprint className="h-3.5 w-3.5" /> {bio.pending} not on the biometric device</Chip>
            </Link>
          )}
          {missingPhone > 0 && (
            <Chip tone="grey"><PhoneOff className="h-3.5 w-3.5" /> {missingPhone} without a phone number</Chip>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card sm:p-4 lg:flex-row lg:flex-wrap lg:items-center">
        <Tabs value={view} onValueChange={(v) => setView(v as ViewKey)}>
          <TabsList className="grid h-auto w-full grid-cols-4 sm:inline-flex sm:w-auto">
            {(['active', 'inactive', 'left', 'terminated'] as ViewKey[]).map((k) => (
              <TabsTrigger key={k} value={k} className="gap-1.5">
                {STAFF_STATUS_LABEL[k as StaffStatus]}
                <span className="rounded-full bg-black/5 px-1.5 text-[11px] tabular-nums dark:bg-white/10">{counts[k as StaffStatus]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search staff"
            placeholder="Search name, code or email"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-10 rounded-full pl-10"
          />
        </div>
        <div className="flex flex-wrap gap-2 lg:basis-full">
          <Select value={deptFilter} onValueChange={setDeptFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Department"><SelectValue placeholder="All departments" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              <SelectItem value={NONE}>— No department —</SelectItem>
              {deptOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={desigFilter} onValueChange={setDesigFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Designation"><SelectValue placeholder="All designations" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All designations</SelectItem>
              <SelectItem value={NONE}>— No designation —</SelectItem>
              {desigOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={outletFilter} onValueChange={setOutletFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Outlet"><SelectValue placeholder="All outlets" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All outlets</SelectItem>
              <SelectItem value={NONE}>— No outlet —</SelectItem>
              {outletOptions.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
          {anyFilter && (
            <Button
              variant="ghost"
              className="h-10"
              onClick={() => {
                setDeptFilter('all'); setDesigFilter('all'); setOutletFilter('all');
                if (salaryMissingOnly) toggleSalaryMissing();
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {isLoading ? (
            <ListSkeleton variant="rows" />
          ) : filteredStaff.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No ${STAFF_STATUS_LABEL[view as StaffStatus].toLowerCase()} staff`}
              description={searchQuery ? 'Try adjusting your search' : view === 'active' ? 'Add your first team member' : 'Nothing here yet'}
              action={
                !searchQuery && canAddStaff && view === 'active'
                  ? <Link to="/staff/new"><Button>Add Staff</Button></Link>
                  : undefined
              }
            />
          ) : (
            <>
              {/* Mobile Card View */}
              <div className="block lg:hidden divide-y">
                {pager.pageRows.map((member) => (
                  <div key={member.id} className="p-3 sm:p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                        <Avatar className="h-8 w-8 sm:h-9 sm:w-9 shrink-0">
                          <AvatarFallback className="bg-[hsl(var(--tile-green))] text-xs font-bold text-[hsl(var(--tile-green-ink))] sm:text-sm">
                            {getInitials(member.full_name)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-sm sm:text-base truncate">{member.full_name}</p>
                          <p className="text-[10px] sm:text-xs text-muted-foreground">{member.employee_id}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                        <StatusPill member={member} />
                        <RowMenu items={[
                          { label: 'View Details', icon: Eye, onSelect: () => navigate(`/staff/${member.id}`) },
                          ...(canEditStaff ? [{ label: 'Edit', icon: Edit, onSelect: () => navigate(`/staff/${member.id}/edit`) }] : []),
                          { label: 'View Ledger', icon: FileText, onSelect: () => navigate(`/ledger?staff=${member.id}`) },
                          ...(canChangeStatus && getStatus(member) === 'active'
                            ? [{ label: 'Mark as Left', icon: MoreHorizontal, destructive: true, onSelect: () => requestStatusChange(member, 'left') }]
                            : []),
                        ]} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs sm:text-sm text-muted-foreground">
                      <span>{[member.designation || member.department, outletOf(member)].filter(Boolean).join(' · ') || '-'}</span>
                      {showSalary && (
                        member.monthly_salary > 0 ? (
                          <Amount value={member.monthly_salary} size="sm" />
                        ) : (
                          <Chip tone="amber">Salary not set</Chip>
                        )
                      )}
                    </div>
                    {(view === 'left' || view === 'inactive' || view === 'terminated') && member.date_of_leaving && (
                      <p className="text-[10px] sm:text-xs text-muted-foreground">
                        {view === 'terminated' ? 'Terminated' : 'Left'} on {format(new Date(member.date_of_leaving), 'dd MMM yyyy')}
                        {member.separation_reason ? ` — ${member.separation_reason}` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table View */}
              <div className="hidden lg:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/60 hover:bg-muted/60 [&>th]:h-11 [&>th]:text-xs [&>th]:font-semibold">
                      {col('employee') && <TableHead className="pl-6">Employee</TableHead>}
                      {col('department') && <TableHead>Department</TableHead>}
                      {col('designation') && <TableHead>Designation</TableHead>}
                      {col('phone') && <TableHead>Phone</TableHead>}
                      {col('outlet') && <TableHead>Outlet</TableHead>}
                      {showSalary && col('salary') && <TableHead className="text-right">Salary</TableHead>}
                      {col('status') && <TableHead>Status</TableHead>}
                      {col('dates') && <TableHead>{view === 'left' || view === 'terminated' ? 'Date of Leaving' : 'Joined'}</TableHead>}
                      <TableHead className="w-[50px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pager.pageRows.map((member) => (
                      <TableRow key={member.id} className="hover:bg-muted/40">
                        {col('employee') && (
                          <TableCell className="py-3 pl-6">
                            <Link to={`/staff/${member.id}`} className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <Avatar className="h-10 w-10">
                                <AvatarFallback className="bg-[hsl(var(--tile-green))] text-sm font-bold text-[hsl(var(--tile-green-ink))]">
                                  {getInitials(member.full_name)}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-foreground hover:underline">{member.full_name}</p>
                                <p className="text-xs text-muted-foreground">{member.employee_id}</p>
                              </div>
                            </Link>
                          </TableCell>
                        )}
                        {col('department') && <TableCell className="text-sm text-muted-foreground">{member.department || '—'}</TableCell>}
                        {col('designation') && <TableCell className="text-sm">{member.designation || '—'}</TableCell>}
                        {col('phone') && (
                          <TableCell>
                            <PhoneCell
                              staffId={member.id}
                              value={member.phone ?? null}
                              canEdit={canEditStaff}
                              onSaved={(phone) => setStaff((prev) => prev.map((x) => (x.id === member.id ? { ...x, phone } : x)))}
                            />
                          </TableCell>
                        )}
                        {col('outlet') && (
                          <TableCell>
                            {outletOf(member) ? (
                              <Chip tone="green">{outletOf(member)}</Chip>
                            ) : (
                              <Chip tone="amber">Not set</Chip>
                            )}
                          </TableCell>
                        )}
                        {showSalary && col('salary') && (
                          <TableCell className="text-right">
                            {member.monthly_salary > 0 ? (
                              <Amount value={member.monthly_salary} className="font-semibold" />
                            ) : (
                              <Chip tone="amber">Salary not set</Chip>
                            )}
                          </TableCell>
                        )}
                        {col('status') && (
                          <TableCell>
                            <StatusPill member={member} />
                            {(view === 'left' || view === 'terminated') && member.separation_reason && (
                              <p className="text-xs text-muted-foreground mt-1 max-w-[260px] truncate" title={member.separation_reason}>
                                {member.separation_reason}
                              </p>
                            )}
                          </TableCell>
                        )}
                        {col('dates') && (
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {view === 'left' || view === 'terminated'
                              ? member.date_of_leaving
                                ? format(new Date(member.date_of_leaving), 'dd MMM yyyy')
                                : '-'
                              : format(new Date(member.date_of_joining), 'dd MMM yyyy')}
                          </TableCell>
                        )}
                        <TableCell>
                          <RowMenu items={[
                            { label: 'View Details', icon: Eye, onSelect: () => navigate(`/staff/${member.id}`) },
                            ...(canEditStaff ? [{ label: 'Edit', icon: Edit, onSelect: () => navigate(`/staff/${member.id}/edit`) }] : []),
                            { label: 'View Ledger', icon: FileText, onSelect: () => navigate(`/ledger?staff=${member.id}`) },
                            ...(canChangeStatus && getStatus(member) === 'active'
                              ? [{ label: 'Mark as Left', icon: MoreHorizontal, destructive: true, onSelect: () => requestStatusChange(member, 'left') }]
                              : []),
                          ]} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Paginator {...pager} noun="Employees" />
            </>
          )}
        </CardContent>
      </Card>

      {statusDialog.staff && (
        <StaffStatusDialog
          open={statusDialog.open}
          onOpenChange={(o) => setStatusDialog((s) => ({ ...s, open: o }))}
          staffId={statusDialog.staff.id}
          staffName={statusDialog.staff.full_name}
          nextStatus={statusDialog.next}
          dateOfJoining={statusDialog.staff.date_of_joining}
          onSaved={fetchStaff}
        />
      )}

      <ImportPhonesDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        staff={staff.map((s) => ({ id: s.id, employee_id: s.employee_id, full_name: s.full_name, phone: s.phone ?? null }))}
        onImported={fetchStaff}
      />
    </div>
  );
}
