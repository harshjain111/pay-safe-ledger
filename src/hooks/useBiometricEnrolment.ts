import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { fetchOutlets } from '@/lib/masters-cache';

export type EnrolmentStatus = 'enrolled' | 'pending' | 'failed' | 'none';

export interface EnrolmentRow {
  staffId: string;
  fullName: string;
  employeeId: string;
  outletId: string | null;
  outletName: string | null;
  status: EnrolmentStatus;
  kind: string | null;
  enrolledAt: string | null;
  /** biometric_enrolments.id of the staff's global enrolment, if one exists. */
  enrolmentId: string | null;
  faceVectorRef: string | null;
  /** The User ID this person has on the biometric terminal (staff.device_user_id). */
  deviceUserId: string | null;
}

/** Punches from the terminal whose User ID is not linked to any staff yet. */
export interface UnmatchedUserId {
  deviceUserId: string;
  count: number;
  lastAt: string;
}

interface EnrolmentSummary {
  rows: EnrolmentRow[];
  total: number;
  enrolled: number;
  pending: number;
  unmatched: UnmatchedUserId[];
}

const EMPTY: EnrolmentSummary = { rows: [], total: 0, enrolled: 0, pending: 0, unmatched: [] };

/**
 * Tracks biometric enrolment across attendance-tracked staff.
 *
 * "Pending biometrics" = active, attendance-tracked staff with no enrolled
 * record. Enrolment is treated at the staff level (the global, device-independent
 * enrolment, device_id IS NULL); per-device rows are ignored here.
 */
export function useBiometricEnrolment() {
  const [data, setData] = useState<EnrolmentSummary>(EMPTY);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [staffRes, enrolRes, outletRes, unmatchedRes] = await Promise.all([
        supabase
          .from('staff')
          .select('id, full_name, employee_id, outlet_id, device_user_id')
          .eq('is_active', true)
          .eq('attendance_tracked', true)
          .order('full_name'),
        supabase
          .from('biometric_enrolments')
          .select('id, staff_id, device_id, kind, status, enrolled_at, face_vector_ref'),
        fetchOutlets(),
        supabase
          .from('device_unmatched_punches')
          .select('device_user_id, ts')
          .is('resolved_at', null)
          .order('ts', { ascending: false })
          .limit(1000),
      ]);

      if (staffRes.error) throw staffRes.error;
      if (enrolRes.error) throw enrolRes.error;

      const outletName = new Map<string, string>();
      for (const o of outletRes) outletName.set(o.id, o.name);

      // One row per staff: an 'enrolled' row wins (a punch from a terminal
      // marks the person enrolled on it); otherwise prefer the GLOBAL row
      // (device_id null); otherwise any.
      const rank = (e: { status: string; device_id: string | null }) =>
        (e.status === 'enrolled' ? 2 : 0) + (e.device_id === null ? 1 : 0);
      const byStaff = new Map<string, (typeof enrolRes.data)[number]>();
      for (const e of enrolRes.data ?? []) {
        const existing = byStaff.get(e.staff_id);
        if (!existing || rank(e) > rank(existing)) byStaff.set(e.staff_id, e);
      }

      const rows: EnrolmentRow[] = (staffRes.data ?? []).map((s) => {
        const e = byStaff.get(s.id);
        const status: EnrolmentStatus = e
          ? e.status === 'enrolled'
            ? 'enrolled'
            : e.status === 'failed'
            ? 'failed'
            : 'pending'
          : 'none';
        return {
          staffId: s.id,
          fullName: s.full_name,
          employeeId: s.employee_id,
          outletId: s.outlet_id ?? null,
          outletName: s.outlet_id ? outletName.get(s.outlet_id) ?? null : null,
          status,
          kind: e?.kind ?? null,
          enrolledAt: e?.enrolled_at ?? null,
          enrolmentId: e?.id ?? null,
          faceVectorRef: e?.face_vector_ref ?? null,
          deviceUserId: s.device_user_id ?? null,
        };
      });

      // Optional: the table may not exist yet if the migration has not run.
      const unmatchedMap = new Map<string, UnmatchedUserId>();
      for (const u of unmatchedRes.error ? [] : unmatchedRes.data ?? []) {
        const ex = unmatchedMap.get(u.device_user_id);
        if (ex) ex.count++;
        else unmatchedMap.set(u.device_user_id, { deviceUserId: u.device_user_id, count: 1, lastAt: u.ts });
      }
      const unmatched = [...unmatchedMap.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));

      const enrolled = rows.filter((r) => r.status === 'enrolled').length;
      setData({ rows, total: rows.length, enrolled, pending: rows.length - enrolled, unmatched });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load enrolment data');
      setData(EMPTY);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...data, isLoading, error, reload };
}
