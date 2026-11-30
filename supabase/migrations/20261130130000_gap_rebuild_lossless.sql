-- ============================================================================
-- The daily gap rebuild (outlets without a fixed day start) no longer loses
-- punches, and leaves hand-edited days alone.
--
-- Before: rebuild_sessions_by_gap() read its punches only from the sessions it
-- had built the day before (check-in + check-out), deleted them and rebuilt.
-- Any punch in the middle of a session was gone for good, which is how Milli
-- Milli lost 321 check-ins/outs before it moved to the 08:00 day start.
--
-- Now:
--  • punches come from punch_events (the raw log every device/connector punch
--    is written to) PLUS the existing session ends (for history imported
--    straight into sessions), so nothing already received can disappear;
--  • a day edited by hand (attendance_manual_days) is never deleted or
--    rebuilt — the same rule the day-start outlets already follow;
--  • hand edits are recorded for every outlet, not only day-start ones.
-- ============================================================================

-- Record hand edits for every staff member.
create or replace function public.mark_attendance_manual_day()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if auth.uid() is null or current_setting('attendance.rebuilding', true) = 'on' then return null; end if;
  for r in
    select distinct d.staff_id, d.work_date
      from (select case when tg_op <> 'INSERT' then old.staff_id end, case when tg_op <> 'INSERT' then old.work_date end
            union all
            select case when tg_op <> 'DELETE' then new.staff_id end, case when tg_op <> 'DELETE' then new.work_date end
           ) d(staff_id, work_date)
     where d.staff_id is not null and d.work_date is not null
  loop
    insert into public.attendance_manual_days (staff_id, work_date, edited_by)
    values (r.staff_id, r.work_date, auth.uid())
    on conflict (staff_id, work_date) do update set edited_by = excluded.edited_by, edited_at = now();
  end loop;
  return null;
end;
$$;
revoke all on function public.mark_attendance_manual_day() from public, anon, authenticated;

create or replace function public.rebuild_sessions_by_gap(_max_gap_min integer default 720)
returns jsonb language plpgsql security definer set search_path to 'public' set statement_timeout to '300s' as $$
declare
  v_before int; v_after int; v_today date;
  v_morning_end int := 10;    -- IST hour before which no shift starts here
  v_late_merge  int := 1200;  -- minutes (20h): attach a trailing early-morning checkout this far back
  v_dedup_sec   int := 300;   -- punches <= 5 min apart are the same punch
begin
  perform set_config('attendance.rebuilding', 'on', true);
  v_today := (now() at time zone 'Asia/Kolkata')::date;
  select count(*) into v_before from public.attendance_sessions
   where source = 'biometric' and not public.staff_uses_day_start(staff_id);

  -- Every punch instant we hold for gap-rule staff: the raw punch log plus the
  -- ends of existing sessions, minus hand-edited days.
  drop table if exists pg_temp._inst, pg_temp._canon;
  create temp table _inst on commit drop as
    select x.staff_id, max(st.user_id::text)::uuid as user_id, x.ts
      from (
        select pe.staff_id, pe.ts
          from public.punch_events pe
         where pe.method in ('biometric', 'face')
        union
        select s.staff_id, v.ts
          from public.attendance_sessions s
          cross join lateral (values (s.check_in_at), (s.check_out_at)) as v(ts)
         where s.source = 'biometric' and v.ts is not null
           and not exists (select 1 from public.attendance_manual_days m
                            where m.staff_id = s.staff_id and m.work_date = s.work_date)
      ) x
      join public.staff st on st.id = x.staff_id
     where not public.staff_uses_day_start(x.staff_id)
       and not exists (
             select 1 from public.attendance_manual_days m
              where m.staff_id = x.staff_id
                and m.work_date in ((x.ts at time zone 'Asia/Kolkata')::date,
                                    case when extract(hour from (x.ts at time zone 'Asia/Kolkata')) < v_morning_end
                                         then (x.ts at time zone 'Asia/Kolkata')::date - 1 end))
     group by x.staff_id, x.ts;

  create temp table _canon on commit drop as
  with d_ordered as (
    select staff_id, user_id, ts, lag(ts) over (partition by staff_id order by ts) as p from _inst
  ),
  d_grouped as (
    select staff_id, user_id, ts,
      sum(case when p is null or extract(epoch from (ts - p)) > v_dedup_sec then 1 else 0 end)
        over (partition by staff_id order by ts) as cl
    from d_ordered
  ),
  coalesced as (
    select staff_id, max(user_id::text)::uuid as user_id, min(ts) as ts from d_grouped group by staff_id, cl
  ),
  ordered as (
    select staff_id, user_id, ts, lag(ts) over (partition by staff_id order by ts) as prev_ts from coalesced
  ),
  grouped as (
    select staff_id, user_id, ts,
      sum(case
            when prev_ts is null then 1
            when extract(epoch from (ts - prev_ts)) / 60 > _max_gap_min
                 and not (extract(hour from (ts at time zone 'Asia/Kolkata')) < v_morning_end
                          and extract(epoch from (ts - prev_ts)) / 60 <= v_late_merge)
            then 1 else 0 end) over (partition by staff_id order by ts) as grp
    from ordered
  ),
  sess as (
    select staff_id, grp, max(user_id::text)::uuid as user_id, min(ts) as new_in, max(ts) as new_last
    from grouped group by staff_id, grp
  )
  select staff_id, grp, user_id, new_in, new_last,
    case when new_last = new_in and extract(hour from (new_in at time zone 'Asia/Kolkata')) < v_morning_end
         then ((new_in at time zone 'Asia/Kolkata')::date - 1)
         else (new_in at time zone 'Asia/Kolkata')::date end as work_date
  from sess;

  delete from public.attendance_sessions a
   where a.source = 'biometric' and not public.staff_uses_day_start(a.staff_id)
     and not exists (select 1 from public.attendance_manual_days m
                      where m.staff_id = a.staff_id and m.work_date = a.work_date);

  insert into public.attendance_sessions
    (staff_id, user_id, work_date, check_in_at, check_out_at, worked_minutes, status, source, check_in_photo_url)
  select staff_id, user_id, work_date, new_in,
    case when new_last > new_in then new_last end,
    case when new_last > new_in then greatest(0, round(extract(epoch from (new_last - new_in)) / 60))::int end,
    case when new_last > new_in then 'completed'
         when work_date < v_today then 'completed'
         when row_number() over (partition by staff_id order by new_in desc) = 1 then 'active'
         else 'completed' end,
    'biometric', 'biometric'
  from _canon c
  where not exists (select 1 from public.attendance_manual_days m
                     where m.staff_id = c.staff_id and m.work_date = c.work_date)
  on conflict (staff_id, check_in_at) do nothing;

  select count(*) into v_after from public.attendance_sessions
   where source = 'biometric' and not public.staff_uses_day_start(staff_id);
  perform public.rebuild_sessions_from_punches();

  return jsonb_build_object('before', v_before, 'after', v_after,
    'max_gap_min', _max_gap_min, 'morning_end_hour', v_morning_end, 'dedup_sec', v_dedup_sec, 'today', v_today);
end;
$$;
