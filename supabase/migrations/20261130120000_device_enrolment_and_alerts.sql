-- ============================================================================
-- Biometric enrolment follows the terminals, and owners/admins are told when
-- punches stop arriving or arrive for nobody.
--
-- 1. A punch recorded from a terminal proves the person is enrolled on it, so
--    every punch_events insert keeps biometric_enrolments (staff, device) at
--    'enrolled'. Enrolment status no longer depends on someone remembering to
--    tick it (the old Milli Milli rows were assumed, not checked).
--
-- 2. check_device_health(), every 15 minutes:
--    • a direct-push terminal (pinned push token) with no contact for 4 hours
--      between 11:00 and 24:00 IST -> "device quiet" (once per outage). The
--      terminal only calls in when someone punches, and normal daytime gaps
--      at Milli Milli are under 3 hours.
--    • punches waiting in device_unmatched_punches for a User ID nobody in the
--      app has -> "unknown ID" (once per ID per day, until it is resolved).
--    Notifications go to owners and admins through the in-app bell.
-- ============================================================================

-- ---- 1. enrolment from punches ---------------------------------------------
create or replace function public.trg_enrol_from_punch()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.device_id is null or new.staff_id is null or new.method not in ('face', 'biometric') then
    return null;
  end if;
  insert into public.biometric_enrolments (staff_id, device_id, kind, status, enrolled_at)
  values (new.staff_id, new.device_id,
          case when new.method = 'face' then 'face' else 'fingerprint' end,
          'enrolled', new.ts)
  on conflict (staff_id, device_id) do update
     set status = 'enrolled',
         enrolled_at = coalesce(public.biometric_enrolments.enrolled_at, excluded.enrolled_at)
   where public.biometric_enrolments.status <> 'enrolled';
  return null;
end;
$$;
revoke all on function public.trg_enrol_from_punch() from public, anon, authenticated;

drop trigger if exists trg_enrol_from_punch on public.punch_events;
create trigger trg_enrol_from_punch after insert on public.punch_events
  for each row execute function public.trg_enrol_from_punch();

-- ---- 2. device health alerts -----------------------------------------------
create table if not exists public.device_alert_state (
  key        text primary key,          -- 'quiet:<device id>' | 'unknown:<org>:<USERKEY>'
  alerted_at timestamptz not null default now()
);
alter table public.device_alert_state enable row level security;
-- No policies: only the SECURITY DEFINER function below touches it.

create or replace function public.check_device_health()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  d record; u record;
  v_hour int := extract(hour from (now() at time zone 'Asia/Kolkata'));
  v_quiet int := 0; v_back int := 0; v_unknown int := 0;
  v_key text;
begin
  -- Terminals that push to us directly (they have a pinned push token).
  for d in
    select id, label, last_seen_at from public.biometric_devices
     where is_active and push_token_hash is not null and last_seen_at is not null
  loop
    v_key := 'quiet:' || d.id;
    if d.last_seen_at < now() - interval '4 hours' then
      if v_hour >= 11 and not exists (select 1 from public.device_alert_state where key = v_key) then
        insert into public.device_alert_state (key) values (v_key);
        perform public.notify_users_by_role(
          array['owner', 'admin']::app_role[],
          'No punches from ' || d.label || ' for 4 hours',
          format('The %s biometric device last sent a punch at %s IST. Check that it has power and Wi-Fi, '
                 'and that Push Server is still 3.108.28.82 port 8090. Punches it stores meanwhile are sent when it reconnects.',
                 d.label, to_char(d.last_seen_at at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI')),
          'warning', 'biometric_device', d.id, false);
        v_quiet := v_quiet + 1;
      end if;
    elsif exists (select 1 from public.device_alert_state where key = v_key) then
      delete from public.device_alert_state where key = v_key;
      perform public.notify_users_by_role(
        array['owner', 'admin']::app_role[],
        d.label || ' is sending punches again',
        format('Punches from the %s biometric device are arriving again (latest %s IST).',
               d.label, to_char(d.last_seen_at at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI')),
        'success', 'biometric_device', d.id, false);
      v_back := v_back + 1;
    end if;
  end loop;

  -- Punches waiting for a User ID that no one in the app has.
  for u in
    select organization_id, upper(regexp_replace(device_user_id, '\s', '', 'g')) as ukey,
           min(device_user_id) as shown, count(*) as n, min(ts) as first_ts
      from public.device_unmatched_punches
     where resolved_at is null and created_at < now() - interval '10 minutes'
     group by 1, 2
  loop
    v_key := 'unknown:' || coalesce(u.organization_id::text, '-') || ':' || u.ukey;
    if not exists (select 1 from public.device_alert_state
                    where key = v_key and alerted_at > now() - interval '24 hours') then
      insert into public.device_alert_state (key) values (v_key)
        on conflict (key) do update set alerted_at = now();
      perform public.notify_users_by_role(
        array['owner', 'admin']::app_role[],
        format('Punches from unknown ID "%s"', u.shown),
        format('%s punch%s since %s IST came from device User ID "%s", but no employee in the app has that code, '
               'so they are not in attendance yet. Add the employee with this code, or set it as their Device User ID '
               'in Biometric Enrolment; the waiting punches are then added automatically.',
               u.n, case when u.n = 1 then '' else 'es' end,
               to_char(u.first_ts at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI'), u.shown),
        'warning', 'biometric_device', null, false);
      v_unknown := v_unknown + 1;
    end if;
  end loop;

  -- Forget IDs whose punches have all been resolved.
  delete from public.device_alert_state s
   where s.key like 'unknown:%'
     and not exists (select 1 from public.device_unmatched_punches p
                      where p.resolved_at is null
                        and 'unknown:' || coalesce(p.organization_id::text, '-') || ':' ||
                            upper(regexp_replace(p.device_user_id, '\s', '', 'g')) = s.key);

  return jsonb_build_object('quiet', v_quiet, 'back_online', v_back, 'unknown_ids', v_unknown);
end;
$$;
revoke all on function public.check_device_health() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'device-health';
select cron.schedule('device-health', '*/15 * * * *', $$ select public.check_device_health(); $$);
