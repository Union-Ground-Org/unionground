-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: a
-- retaliation flag and a dues obligation keep the zone they were set in.
--
-- A flag's filing deadlines and an obligation's due date are counted on a
-- day. A case's zone moves when its deadline is set again (part 4a) and an
-- organization's or chapter's zone can be changed, so neither is read from
-- the case or the group at read time any more:
--
-- 1. casework_retaliation_flags.time_zone and dues_obligations.time_zone
--    store the zone each row was set in: a flag takes its case's zone, an
--    obligation its own group's zone (organization, else its chapter). Every
--    existing row was set on New York's zone, which the column default keeps.
--    private.set_stored_record_time_zone() is the only writer.
-- 2. Retaliation and ULP readers count days left, the warning sweep, a
--    staff-typed incident date's bounds, the open-deadline lists and the
--    member's summary on each flag's own zone. A member's report is dated on
--    its case's zone. Adverse events are returned as instants and the timing
--    detector dates each one (and each prior discipline event) on the
--    protected case's zone, the zone the new flag is set in; a member's typed
--    incident date stays as typed.
-- 3. Dues: overdue, a credit's and a Stripe settlement's effective date and
--    receipt year, and a reminder's month are the obligation's own day,
--    through private.dues_obligation_day. The scheduled planner, given no
--    day, plans each obligation on its own zone's day and month.
--
-- Dark, behind the held switch features.governance.group_time_zones: while
-- it is held every zone here answers New York's, so nothing anyone sees
-- changes until release.

begin;

-- Every body below is replaced from the definition Main holds; refuse a
-- database where one has changed since.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_retaliation_flag_json(public.casework_retaliation_flags,boolean)'::regprocedure)
     is distinct from 'c7396746dc59633afc9ea9c019c7b499' then
    raise exception 'unreviewed predecessor: private.casework_retaliation_flag_json(public.casework_retaliation_flags,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_sweep_ulp_deadlines(integer)'::regprocedure)
     is distinct from '488b5cb06e0d74f476014ec99951683a' then
    raise exception 'unreviewed predecessor: private.casework_sweep_ulp_deadlines(integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.casework_flag_retaliation_incident(uuid,date,text,text)'::regprocedure)
     is distinct from 'fc2d1b9f882933cbe3b816b94d58f186' then
    raise exception 'unreviewed predecessor: public.casework_flag_retaliation_incident(uuid,date,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.casework_list_ulp_deadlines(integer)'::regprocedure)
     is distinct from '9c796d7dcb2203f1147fbb895b043685' then
    raise exception 'unreviewed predecessor: public.casework_list_ulp_deadlines(integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_my_case_ulp_summary()'::regprocedure)
     is distinct from 'a6b3808340b6896ac4f9e3e262c8799b' then
    raise exception 'unreviewed predecessor: public.get_my_case_ulp_summary()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_retaliation_adverse_events(date)'::regprocedure)
     is distinct from '56ca161c93cf67160b109290c2638d62' then
    raise exception 'unreviewed predecessor: private.casework_retaliation_adverse_events(date)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_detect_retaliation_timing(uuid,text,integer)'::regprocedure)
     is distinct from '21dd166b6bc883146b4325c22fba7f43' then
    raise exception 'unreviewed predecessor: private.casework_detect_retaliation_timing(uuid,text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_dues_workspace(text,text,date,uuid,integer,text)'::regprocedure)
     is distinct from 'c1155092a62f57f3db48cbe082c5d8c0' then
    raise exception 'unreviewed predecessor: public.get_dues_workspace(text,text,date,uuid,integer,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_my_dues_workspace(uuid,integer)'::regprocedure)
     is distinct from 'ff48b4416e21cc361ed394415a849fc8' then
    raise exception 'unreviewed predecessor: public.get_my_dues_workspace(uuid,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.apply_dues_credit_event(uuid,text,integer,text,text,text,text)'::regprocedure)
     is distinct from 'dfa675912245516fc8c5748d4741d913' then
    raise exception 'unreviewed predecessor: public.apply_dues_credit_event(uuid,text,integer,text,text,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.queue_dues_reminder(uuid,text,text,text)'::regprocedure)
     is distinct from '28b41de692ced607add994012134b88f' then
    raise exception 'unreviewed predecessor: public.queue_dues_reminder(uuid,text,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.dues_settle_stripe_checkout(uuid,text,text,text,integer,text,text,uuid,uuid)'::regprocedure)
     is distinct from 'd2f0e85fc86403d9061e592504e0d34e' then
    raise exception 'unreviewed predecessor: private.dues_settle_stripe_checkout(uuid,text,text,text,integer,text,text,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.plan_dues_reminder_attempts(integer,date)'::regprocedure)
     is distinct from '609dc669714d69f9f1b0b4e25400cbc2' then
    raise exception 'unreviewed predecessor: public.plan_dues_reminder_attempts(integer,date)' using errcode = '55000';
  end if;
end
$preflight$;

-- Every flag and obligation that exists was set on New York's zone. The
-- constant default fills existing rows without rewriting them. The trigger
-- below writes every new value; only a write made with triggers switched off
-- (session_replication_role replica: bulk seeds and proofs) takes the
-- default, which is right while the switch is held. Before the switch is
-- released those writers set the zone themselves (part 7 of #9446).
alter table public.casework_retaliation_flags
  add column time_zone text not null default 'America/New_York'; -- fixed-zone: the zone every existing flag was set in
alter table public.dues_obligations
  add column time_zone text not null default 'America/New_York'; -- fixed-zone: the zone every existing obligation was issued in

create function private.set_stored_record_time_zone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    new.time_zone := old.time_zone;
  elsif tg_table_name = 'casework_retaliation_flags' then
    new.time_zone := coalesce(
      (select c.time_zone from public.member_cases c where c.id = new.case_id),
      private.record_time_zone(new.organization_id, new.chapter_id, null));
  else
    new.time_zone := private.record_time_zone(new.organization_id, new.chapter_id, null);
  end if;
  return new;
end;
$function$;

-- After m10_ulp_jurisdiction_window and before z99_case_graph_keys (triggers
-- of one kind fire in name order).
create trigger m20_retaliation_flag_time_zone
  before insert or update on public.casework_retaliation_flags
  for each row execute function private.set_stored_record_time_zone();
create trigger m20_dues_obligation_time_zone
  before insert or update on public.dues_obligations
  for each row execute function private.set_stored_record_time_zone();

-- An obligation's own day: the day on the zone it was issued in.
create function private.dues_obligation_day(p_organization_id uuid, p_obligation_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $function$
  select private.local_day(coalesce(
    (select o.time_zone from public.dues_obligations o
      where o.organization_id = p_organization_id and o.id = p_obligation_id),
    private.record_time_zone(p_organization_id, null, null)));
$function$;


-- private.casework_retaliation_flag_json
CREATE OR REPLACE FUNCTION private.casework_retaliation_flag_json(p_flag public.casework_retaliation_flags, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'id', p_flag.id,
    'caseId', p_flag.case_id,
    'timeZone', coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null)),
    'source', p_flag.source,
    'incidentOn', p_flag.incident_on,
    'ulpDeadline', case when p_enabled then p_flag.ulp_deadline end,
    'daysLeft', case when p_enabled then p_flag.ulp_deadline - private.local_day(coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null))) end,
    'windowDays', p_flag.ulp_window_days,
    'status', p_flag.status,
    'note', p_flag.note,
    'reviewedAt', p_flag.reviewed_at,
    'warningSentAt', p_flag.warning_sent_at,
    'urgentSentAt', p_flag.urgent_sent_at,
    'createdAt', p_flag.created_at,
    'adverseKind', p_flag.adverse_kind,
    'protectedActivityOn', p_flag.protected_activity_on,
    'daysBetween', p_flag.days_between,
    'confidence', p_flag.confidence,
    'priorDisciplineCount', p_flag.prior_discipline_count,
    'staffNotifiedAt', p_flag.staff_notified_at,
    'windowBasis', p_flag.ulp_window_basis,
    'windowSource', (
      select r.provenance
      from private.reference_ulp_limitation_periods r
      where p_flag.ulp_window_basis = 'jurisdiction:' || r.jurisdiction),
    'protectedActivityCategory', p_flag.protected_activity_category,
    'safetyDeadline', case when p_enabled then p_flag.safety_deadline end,
    'safetyDaysLeft', case when p_enabled then p_flag.safety_deadline - private.local_day(coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null))) end);
$function$;

-- private.casework_sweep_ulp_deadlines
CREATE OR REPLACE FUNCTION private.casework_sweep_ulp_deadlines(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer;
  v_count integer;
  v_report record;
  v_flag public.casework_retaliation_flags%rowtype;
  v_case public.member_cases%rowtype;
  v_warning integer;
  v_critical integer;
  v_days integer;
  v_level text;
  v_staff uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_count := 0;

  -- 1. A member's retaliation report attached to a case is a flagged incident.
  for v_report in
    select r.id, r.case_id, r.organization_id, r.chapter_id, r.incident_at, c.time_zone
    from public.casework_retaliation_reports r
    -- A report is dated on its case's zone, the zone its flag is set in.
    join public.member_cases c on c.id = r.case_id
    where r.case_id is not null
      and r.status <> 'withdrawn'
      and private.member_case_is_live(r.case_id)
      and not exists (
        select 1 from public.casework_retaliation_flags f
        where f.source = 'member_report' and f.source_id = r.id)
      and private.organization_feature_enabled(r.organization_id, 'features.casework.ulp_deadline')
    order by r.created_at, r.id
    limit v_limit
  loop
    insert into public.casework_retaliation_flags
      (case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days)
    values (v_report.case_id, v_report.organization_id, v_report.chapter_id, 'member_report', v_report.id,
      private.local_day(v_report.time_zone, v_report.incident_at),
      private.organization_limit(v_report.organization_id, 'limits.casework.ulp_window_days'))
    on conflict (case_id, source, source_id) where source_id is not null do nothing
    returning * into v_flag;
    if v_flag.id is not null then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, null,
        'pattern_detected', 'retaliation_flag', v_flag.id,
        pg_catalog.jsonb_build_object('source', 'member_report', 'ulpWindowDays', v_flag.ulp_window_days));
      v_count := v_count + 1;
    end if;
    v_flag := null;
  end loop;

  -- 2. A withdrawn report withdraws its flag.
  with withdrawn as (
    select f.id from public.casework_retaliation_flags f
    join public.casework_retaliation_reports r on r.id = f.source_id
    where f.source = 'member_report' and r.status = 'withdrawn' and f.status <> 'withdrawn'
    order by f.id
    limit v_limit
    for update of f skip locked
  )
  update public.casework_retaliation_flags f
    set status = 'withdrawn', updated_at = pg_catalog.now()
    from withdrawn w where f.id = w.id;

  -- 3. Warn once at the first threshold and once more at the urgent one.
  for v_flag in
    select f.* from public.casework_retaliation_flags f
    where f.status in ('open', 'confirmed')
      and private.member_case_is_live(f.case_id)
      -- Constant outer bounds keep the deadline index; each flag's own zone decides.
      and f.ulp_deadline >= (pg_catalog.now() at time zone 'UTC')::date - 1 -- utc-day: outer index bound only, a day wider than any zone
      and f.urgent_sent_at is null
      and f.ulp_deadline <= (pg_catalog.now() at time zone 'UTC')::date + 121 -- utc-day: outer index bound only, a day wider than any zone
      and f.ulp_deadline >= private.local_day(f.time_zone)
      and f.ulp_deadline <= private.local_day(f.time_zone) + 120
    order by f.ulp_deadline, f.id
    for update of f skip locked
    limit v_limit
  loop
    if not private.organization_feature_enabled(v_flag.organization_id, 'features.casework.ulp_deadline') then
      continue;
    end if;
    select t.warning_days, t.critical_days into v_warning, v_critical
    from private.casework_ulp_thresholds(v_flag.organization_id) t;
    v_days := v_flag.ulp_deadline - private.local_day(v_flag.time_zone);
    v_level := case
      when v_days <= v_critical then 'urgent'
      when v_days <= v_warning and v_flag.warning_sent_at is null then 'warning'
    end;
    continue when v_level is null;
    select * into v_case from public.member_cases where id = v_flag.case_id and learning_undone_at is null;
    continue when not found;
    perform private.notify_member(v_case.user_id, 'casework.ulp.member_' || v_level, '{}'::jsonb, 'deadlines');
    for v_staff in
      select distinct u from unnest(array[v_case.steward_user_id, v_case.coordinator_user_id]) u
      where u is not null and u is distinct from v_case.user_id
    loop
      if private.casework_reminder_owner_can_read(v_staff, v_case.id) then
        perform private.notify_member(v_staff, 'casework.ulp.staff_' || v_level, '{}'::jsonb, 'deadlines');
      end if;
    end loop;
    update public.casework_retaliation_flags
      set warning_sent_at = coalesce(warning_sent_at, pg_catalog.now()),
        urgent_sent_at = case when v_level = 'urgent' then pg_catalog.now() else urgent_sent_at end,
        updated_at = pg_catalog.now()
      where id = v_flag.id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

-- public.casework_flag_retaliation_incident
CREATE OR REPLACE FUNCTION public.casework_flag_retaliation_incident(p_case_id uuid, p_incident_on date, p_note text DEFAULT NULL::text, p_protected_activity_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_flag public.casework_retaliation_flags%rowtype;
  v_note text;
  v_category text;
  v_safety_period_days integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if p_case_id is null or not private.casework_staff_can_access(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id for update;
  if not private.organization_feature_enabled(v_case.organization_id, 'features.casework.ulp_deadline') then
    raise exception 'ulp deadline tracking is turned off' using errcode = '55000';
  end if;
  v_note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_category := nullif(pg_catalog.btrim(coalesce(p_protected_activity_category, '')), '');
  if p_incident_on is null
     or p_incident_on > private.local_day(v_case.time_zone)
     or p_incident_on < private.local_day(v_case.time_zone) - 3650
     or (v_note is not null and pg_catalog.char_length(v_note) not between 3 and 1000)
     or (v_category is not null and v_category not in ('safety_health', 'other')) then
    raise exception 'invalid retaliation incident' using errcode = '22023';
  end if;
  select * into v_flag from public.casework_retaliation_flags f
  where f.case_id = v_case.id and f.source = 'staff' and f.incident_on = p_incident_on
    and f.protected_activity_category is not distinct from v_category
    and f.status in ('open', 'confirmed')
  order by f.created_at limit 1;
  if found then
    return private.casework_retaliation_flag_json(v_flag, true);
  end if;
  if v_category = 'safety_health' then
    select r.period_days into v_safety_period_days
    from private.reference_safety_retaliation_periods r
    where r.filing_route = private.casework_safety_retaliation_route(v_case.organization_id);
  end if;
  insert into public.casework_retaliation_flags
    (case_id, organization_id, chapter_id, source, incident_on, ulp_window_days, note, created_by,
     protected_activity_category, safety_deadline)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, 'staff', p_incident_on,
    private.organization_limit(v_case.organization_id, 'limits.casework.ulp_window_days'),
    v_note, (select auth.uid()),
    v_category, p_incident_on + v_safety_period_days)
  returning * into v_flag;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
    'pattern_detected', 'retaliation_flag', v_flag.id,
    pg_catalog.jsonb_build_object('source', 'staff', 'ulpWindowDays', v_flag.ulp_window_days)
      || case when v_category is not null
        then pg_catalog.jsonb_build_object('protectedActivityCategory', v_category)
        else '{}'::jsonb end);
  return private.casework_retaliation_flag_json(v_flag, true);
end;
$function$;

-- public.casework_list_ulp_deadlines
CREATE OR REPLACE FUNCTION public.casework_list_ulp_deadlines(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
begin
  perform private.casework_require_mfa();
  return coalesce((
    select pg_catalog.jsonb_agg(row_data order by deadline, flag_id)
    from (
      select case when f.safety_deadline >= private.local_day(f.time_zone) and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end as deadline,
        f.id as flag_id,
        pg_catalog.jsonb_build_object(
          'flagId', f.id,
          'caseId', c.id,
          'timeZone', f.time_zone,
          'reference', c.reference,
          'title', private.case_row_title(c.id),
          'topicShown', private.case_row_topic_shown(c.id),
          'caseType', c.case_type,
          'step', c.step,
          'source', f.source,
          'status', f.status,
          'incidentOn', f.incident_on,
          'ulpDeadline', f.ulp_deadline,
          'daysLeft', f.ulp_deadline - private.local_day(f.time_zone),
          'warningDays', t.warning_days,
          'criticalDays', t.critical_days,
          'protectedActivityCategory', f.protected_activity_category,
          'safetyDeadline', f.safety_deadline,
          'safetyRoute', private.casework_safety_retaliation_route(f.organization_id)) as row_data
      from public.casework_retaliation_flags f
      join public.member_cases c on c.id = f.case_id
      cross join lateral private.casework_ulp_thresholds(f.organization_id) t
      where f.status in ('open', 'confirmed')
        and (c.status <> 'resolved'
          or greatest(f.ulp_deadline, f.safety_deadline) >= private.local_day(f.time_zone))
        and f.organization_id = org
        and private.casework_staff_can_read(f.case_id)
        and private.organization_feature_enabled(f.organization_id, 'features.casework.ulp_deadline')
      order by case when f.safety_deadline >= private.local_day(f.time_zone) and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end, f.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) rows
  ), '[]'::jsonb);
end;
$function$;

-- public.get_my_case_ulp_summary
CREATE OR REPLACE FUNCTION public.get_my_case_ulp_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'caseId', s.case_id,
      'ulpDeadline', case when s.enabled then s.ulp_deadline end,
      'retaliationFlagged', true,
      'stewardNotified', s.steward_notified,
      'ulpWarningDays', s.warning_days,
      'ulpCriticalDays', s.critical_days,
      'ulpSource', case when s.enabled then (
        select r.provenance
        from (
          select d.ulp_window_basis
          from public.casework_retaliation_flags d
          where d.case_id = s.case_id and d.status in ('open', 'confirmed')
            and d.ulp_deadline = s.ulp_deadline
          order by d.created_at, d.id
          limit 1
        ) b
        join private.reference_ulp_limitation_periods r
          on b.ulp_window_basis = 'jurisdiction:' || r.jurisdiction) end)
      || case when s.enabled and s.safety_flagged
        then pg_catalog.jsonb_build_object(
          'safetyDeadline', s.safety_deadline,
          'safetyRoute', case when s.safety_deadline is null then 'unknown'
            else private.casework_safety_retaliation_route(s.organization_id) end)
        else '{}'::jsonb end
      order by s.ulp_deadline, s.case_id)
    from (
      select c.id as case_id,
        c.organization_id,
        private.organization_feature_enabled(c.organization_id, 'features.casework.ulp_deadline') as enabled,
        coalesce(
          min(f.ulp_deadline) filter (where f.ulp_deadline >= private.local_day(f.time_zone)),
          max(f.ulp_deadline)) as ulp_deadline,
        coalesce(
          min(f.safety_deadline) filter (where f.safety_deadline >= private.local_day(f.time_zone)),
          max(f.safety_deadline)) as safety_deadline,
        bool_or(f.protected_activity_category = 'safety_health') as safety_flagged,
        bool_or(f.staff_notified_at is not null) as steward_notified,
        t.warning_days,
        t.critical_days
      from public.member_cases c
      join public.casework_retaliation_flags f on f.case_id = c.id and f.status in ('open', 'confirmed')
      cross join lateral private.casework_ulp_thresholds(c.organization_id) t
      where c.user_id = caller and c.learning_undone_at is null
      group by c.id, c.organization_id, t.warning_days, t.critical_days
    ) s
  ), '[]'::jsonb);
end;

end;
$function$;

-- private.casework_retaliation_adverse_events
drop function private.casework_retaliation_adverse_events(date);
create function private.casework_retaliation_adverse_events(p_since date)
returns table(adverse_kind text, adverse_id uuid, organization_id uuid, member_id uuid,
  adverse_at timestamp with time zone, adverse_typed_on date, linked_case_id uuid,
  is_discipline boolean, severity numeric)
language sql
stable security definer
set search_path to ''
as $function$
  select 'management_entry', e.id, e.organization_id, c.user_id,
    e.occurred_at, null::date, e.case_id,
    pg_catalog.lower(pg_catalog.btrim(e.category)) = 'discipline',
    private.casework_retaliation_severity(e.summary)
  from public.casework_management_entries e
  join public.member_cases c on c.id = e.case_id and c.learning_undone_at is null
  where e.case_id is not null
    and pg_catalog.lower(pg_catalog.btrim(e.category)) in ('discipline', 'retaliation')
    and e.occurred_at >= ((p_since - 2)::timestamp at time zone 'UTC') -- utc-day: an instant bound two days wider than any zone's day
  union all
  select 'discipline_case', d.id, d.organization_id, d.user_id,
    d.created_at,
    (select (f.answers ->> 'incident_date')::date from public.member_forms f
      where f.case_id = d.id and f.user_id = d.user_id
        and coalesce(f.answers ->> 'incident_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
      order by f.created_at, f.id limit 1),
    null::uuid, true, private.casework_retaliation_severity(d.title)
  from public.member_cases d
  where d.organization_id is not null and d.learning_undone_at is null
    and pg_catalog.lower(pg_catalog.btrim(d.case_type)) = 'discipline'
    and d.created_at >= (((p_since - 2)::timestamp - interval '1 year') at time zone 'UTC'); -- utc-day: an instant bound two days wider than any zone's day
$function$;

-- private.casework_detect_retaliation_timing
CREATE OR REPLACE FUNCTION private.casework_detect_retaliation_timing(p_organization_id uuid DEFAULT NULL::uuid, p_chapter_id text DEFAULT NULL::text, p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer;
  v_count integer;
  v_match record;
  v_flag public.casework_retaliation_flags%rowtype;
  v_case public.member_cases%rowtype;
  v_staff uuid;
  v_notified boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_count := 0;
  for v_match in
    with adverse as (
      select * from private.casework_retaliation_adverse_events((pg_catalog.now() at time zone 'UTC')::date - 401) -- utc-day: a day wider than any zone
    ),
    matches as (
      select a.adverse_kind, a.adverse_id, dated.adverse_on, a.severity,
        g.id as case_id, g.organization_id, g.user_id as member_id, g.time_zone,
        dated.protected_on
      from adverse a
      join public.member_cases g
        on g.user_id = a.member_id and g.organization_id = a.organization_id
      -- Both days on the protected case's zone, the zone its new flag is set in.
      cross join lateral (
        select coalesce(a.adverse_typed_on, private.local_day(g.time_zone, a.adverse_at)) as adverse_on,
               private.local_day(g.time_zone, g.created_at) as protected_on
      ) dated
      where g.id is distinct from a.adverse_id
        and (case when a.adverse_kind = 'management_entry' then private.local_day(g.time_zone, a.adverse_at) >= private.local_day(g.time_zone) - 400
             else private.local_day(g.time_zone, a.adverse_at) >= (private.local_day(g.time_zone) - 400) - interval '1 year' end)
        and (a.is_discipline or a.linked_case_id = g.id)
        and (p_organization_id is null or g.organization_id = p_organization_id)
        and (p_chapter_id is null or g.chapter_id = p_chapter_id)
        and dated.adverse_on >= dated.protected_on
        and dated.adverse_on <= dated.protected_on
          + private.organization_limit(g.organization_id, 'limits.casework.retaliation_window_days')
        and private.organization_feature_enabled(g.organization_id, 'features.casework.retaliation_timing_detector')
        and not exists (
          select 1 from public.casework_retaliation_flags f
          where f.case_id = g.id and f.source = 'timing_detector' and f.source_id = a.adverse_id)
    )
    select m.*,
      (select pg_catalog.count(*)::integer from adverse p
        where p.member_id = m.member_id and p.organization_id = m.organization_id and p.is_discipline
          and (case when p.adverse_kind = 'management_entry' then private.local_day(m.time_zone, p.adverse_at) >= private.local_day(m.time_zone) - 400
             else private.local_day(m.time_zone, p.adverse_at) >= (private.local_day(m.time_zone) - 400) - interval '1 year' end)
          and coalesce(p.adverse_typed_on, private.local_day(m.time_zone, p.adverse_at)) < m.protected_on
          and coalesce(p.adverse_typed_on, private.local_day(m.time_zone, p.adverse_at)) >= m.protected_on - pg_catalog.make_interval(months =>
            private.organization_limit(m.organization_id, 'limits.casework.retaliation_prior_discipline_months'))
      ) as prior_count
    from matches m
    order by m.adverse_on, m.case_id, m.adverse_id
    limit v_limit
  loop
    select * into v_case from public.member_cases where id = v_match.case_id;
    continue when not found;
    insert into public.casework_retaliation_flags
      (case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days,
       adverse_kind, protected_activity_on, days_between, confidence, prior_discipline_count)
    values (v_case.id, v_case.organization_id, v_case.chapter_id, 'timing_detector', v_match.adverse_id,
      v_match.adverse_on, private.organization_limit(v_case.organization_id, 'limits.casework.ulp_window_days'),
      v_match.adverse_kind, v_match.protected_on, v_match.adverse_on - v_match.protected_on,
      private.casework_retaliation_confidence(v_match.adverse_on - v_match.protected_on, v_match.severity),
      v_match.prior_count)
    on conflict (case_id, source, source_id) where source_id is not null do nothing
    returning * into v_flag;
    if v_flag.id is null then
      continue;
    end if;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, null,
      'pattern_detected', 'retaliation_flag', v_flag.id,
      pg_catalog.jsonb_build_object('source', 'timing_detector', 'confidence', v_flag.confidence,
        'adverseKind', v_flag.adverse_kind));
    v_notified := false;
    for v_staff in
      select distinct u from unnest(array[v_case.steward_user_id, v_case.coordinator_user_id]) u
      where u is not null and u is distinct from v_case.user_id
    loop
      if private.casework_reminder_owner_can_read(v_staff, v_case.id) then
        perform private.notify_member(v_staff, 'casework.retaliation.staff_flagged', '{}'::jsonb, 'cases');
        v_notified := true;
      end if;
    end loop;
    if v_notified then
      perform private.notify_member(v_case.user_id, 'casework.retaliation.member_steward_notified', '{}'::jsonb, 'cases');
      update public.casework_retaliation_flags set staff_notified_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = v_flag.id;
    end if;
    v_count := v_count + 1;
    v_flag := null;
  end loop;
  return v_count;
end;
$function$;

-- public.get_dues_workspace
CREATE OR REPLACE FUNCTION public.get_dues_workspace(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_due_on date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25, p_selected_hat text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  query_value text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  limit_value integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if query_value is not null and pg_catalog.char_length(query_value) > 120 then
    raise exception 'dues search too long' using errcode = '22023';
  end if;
  if p_status is not null
     and p_status not in ('open', 'partial', 'overdue', 'paid', 'waived') then
    raise exception 'invalid dues status' using errcode = '22023';
  end if;
  return (
    with calculated as (
      select obligation.*, batch.title as assessment_title, subject.user_id,
        coalesce(profile.full_name, 'Member') as member_label,
        coalesce((
          select sum(case event.event_kind
            when 'payment' then event.amount_cents
            when 'waiver' then event.amount_cents
            when 'credit_adjustment' then event.amount_cents
            when 'debit_adjustment' then -event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as settled_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'payment')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as paid_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'waiver')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as waived_cents,
        coalesce((
          select sum(case event.event_kind
            when 'credit_adjustment' then -event.amount_cents
            when 'debit_adjustment' then event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as adjustment_cents
      from public.dues_obligations obligation
      join public.dues_assessment_batches batch
        on batch.organization_id = obligation.organization_id
       and batch.id = obligation.batch_id
      join public.dues_member_subjects subject
        on subject.organization_id = obligation.organization_id
       and subject.id = obligation.member_subject_id
      left join public.member_profiles profile on profile.id = subject.user_id
      where obligation.organization_id = org
    ), classified as (
      select *, case
        when issued_cents - settled_cents <= 0
          and waived_cents > 0 and paid_cents = 0 then 'waived'
        when issued_cents - settled_cents <= 0 then 'paid'
        when paid_cents > 0 or waived_cents > 0
          or adjustment_cents < 0 then 'partial'
        when due_on < private.local_day(time_zone) then 'overdue'
        else 'open'
      end as standing
      from calculated
    ), filtered as (
      select * from classified
      where (p_due_on is null or due_on = p_due_on)
        and (p_status is null or standing = p_status)
        and (query_value is null
          or member_label ilike '%' || query_value || '%' escape '\'
          or assessment_title ilike '%' || query_value || '%' escape '\')
    ), page as (
      select * from filtered
      where p_after_id is null or id > p_after_id
      order by id
      limit limit_value + 1
    ), visible as (
      select * from page order by id limit limit_value
    )
    select pg_catalog.jsonb_build_object(
      'state', 'ready',
      'staff', true,
      'summary', pg_catalog.jsonb_build_object(
        'outstandingCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0)) from classified
        ), 0),
        'overdueCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0))
          from classified where due_on < private.local_day(time_zone)
        ), 0),
        'collectedCents', coalesce((select sum(paid_cents) from classified), 0),
        'memberCount', (select count(distinct member_subject_id) from classified)
      ),
      'obligations', pg_catalog.jsonb_build_object(
        'items', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id,
            'memberSubjectId', member_subject_id,
            'memberLabel', member_label,
            'assessmentTitle', assessment_title,
            'issuedCents', issued_cents,
            'settledCents', settled_cents,
            'balanceCents', greatest(issued_cents - settled_cents, 0),
            'dueOn', due_on,
            'standing', standing,
            'chapterId', chapter_id
          ) order by id) from visible
        ), '[]'::jsonb),
        'nextCursor', case
          when (select count(*) from page) > limit_value
          then (select id from visible order by id desc limit 1)
          else null
        end
      ),
      'chapters', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', chapter.id, 'name', chapter.name
        ) order by chapter.name)
        from public.chapters chapter
        where chapter.organization_id = org
      ), '[]'::jsonb),
      'provider', private.dues_provider_projection(org)
    )
  );
end;
$function$;

-- public.get_my_dues_workspace
CREATE OR REPLACE FUNCTION public.get_my_dues_workspace(p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.current_member_organization();
  member_subject uuid;
  limit_value integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if org is null or (select auth.uid()) is null then
    raise exception 'dues authorization required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'dues MFA required' using errcode = '42501';
  end if;
  select subject.id into member_subject
  from public.dues_member_subjects subject
  where subject.organization_id = org
    and subject.user_id = (select auth.uid());
  if member_subject is null then
    raise exception 'dues subject provisioning incomplete' using errcode = '55000';
  end if;
  return (
    with calculated as (
      select obligation.*, batch.title as assessment_title,
        coalesce((
          select sum(case event.event_kind
            when 'payment' then event.amount_cents
            when 'waiver' then event.amount_cents
            when 'credit_adjustment' then event.amount_cents
            when 'debit_adjustment' then -event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as settled_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'payment')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as paid_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'waiver')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as waived_cents,
        coalesce((
          select sum(case event.event_kind
            when 'credit_adjustment' then -event.amount_cents
            when 'debit_adjustment' then event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as adjustment_cents
      from public.dues_obligations obligation
      join public.dues_assessment_batches batch
        on batch.organization_id = obligation.organization_id
       and batch.id = obligation.batch_id
      where obligation.organization_id = org
        and obligation.member_subject_id = member_subject
    ), page as (
      select * from calculated
      where p_after_id is null or id > p_after_id
      order by id
      limit limit_value + 1
    ), visible as (
      select * from page order by id limit limit_value
    )
    select pg_catalog.jsonb_build_object(
      'state', 'ready',
      'staff', false,
      'summary', pg_catalog.jsonb_build_object(
        'outstandingCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0)) from calculated
        ), 0),
        'overdueCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0))
          from calculated where due_on < private.local_day(time_zone)
        ), 0),
        'collectedCents', coalesce((select sum(paid_cents) from calculated), 0),
        'memberCount', 1,
        'authoritative', pg_catalog.jsonb_build_object(
          'outstandingCents', coalesce((
            select sum(greatest(issued_cents - settled_cents, 0)) from calculated
          ), 0),
          'overdueCents', coalesce((
            select sum(greatest(issued_cents - settled_cents, 0))
            from calculated where due_on < private.local_day(time_zone)
          ), 0),
          'nextDueOn', (
            select min(due_on) from calculated
            where issued_cents - settled_cents > 0
          )
        )
      ),
      'obligations', pg_catalog.jsonb_build_object(
        'items', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id,
            'assessmentTitle', assessment_title,
            'issuedCents', issued_cents,
            'settledCents', settled_cents,
            'balanceCents', greatest(issued_cents - settled_cents, 0),
            'dueOn', due_on,
            'checkoutInFlight', exists (
              select 1 from public.dues_checkout_reservations reservation
              where reservation.organization_id = org
                and reservation.obligation_id = visible.id
                and reservation.state in ('creating', 'open', 'cancel_requested', 'reconciling', 'attention_required')
            ),
            'standing', case
              when issued_cents - settled_cents <= 0
                and waived_cents > 0 and paid_cents = 0 then 'waived'
              when issued_cents - settled_cents <= 0 then 'paid'
              when paid_cents > 0 or waived_cents > 0
                or adjustment_cents < 0 then 'partial'
              when due_on < private.local_day(time_zone) then 'overdue'
              else 'open'
            end,
            'events', coalesce((
              select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', event.id,
                'kind', event.event_kind,
                'amountCents', event.amount_cents,
                'effectiveOn', event.effective_on,
                'receiptNumber', event.receipt_number,
                'paymentMethod', event.payment_method
              ) order by event.effective_on desc, event.id desc)
              from public.dues_ledger_events event
              where event.organization_id = org
                and event.obligation_id = visible.id
            ), '[]'::jsonb)
          ) order by id) from visible
        ), '[]'::jsonb),
        'nextCursor', case
          when (select count(*) from page) > limit_value
          then (select id from visible order by id desc limit 1)
          else null
        end
      ),
      'chapters', '[]'::jsonb,
      'provider', private.dues_provider_projection(org)
    )
  );
end;
$function$;

-- public.apply_dues_credit_event
CREATE OR REPLACE FUNCTION public.apply_dues_credit_event(p_obligation_id uuid, p_event_kind text, p_amount_cents integer, p_reason text, p_idempotency_key text, p_selected_hat text, p_currency text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  balance integer;
begin
  perform private.dues_validate_idempotency_key(p_idempotency_key);
  if p_event_kind not in ('waiver', 'credit_adjustment', 'debit_adjustment')
     or p_amount_cents is null or p_amount_cents <= 0
     or nullif(pg_catalog.btrim(coalesce(p_reason, '')), '') is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) > 500 then
    raise exception 'invalid dues credit event' using errcode = '22023';
  end if;
  select * into existing
  from public.dues_ledger_events event
  where event.organization_id = org and event.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing.event_kind <> p_event_kind or existing.obligation_id <> p_obligation_id
       or existing.amount_cents <> p_amount_cents
       -- fixed-zone: unchanged from the live body; #9446 moves the dues day to the group's zone.
       or existing.effective_on <> private.dues_obligation_day(org, p_obligation_id)
       or existing.reason <> pg_catalog.btrim(p_reason) then
      raise exception 'dues idempotency payload mismatch' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'idempotent', true);
  end if;
  -- #11327: the amount was parsed in this currency. A replayed key has
  -- already returned its stored event above.
  perform private.money_currency_require(org, p_currency);
  select * into obligation
  from public.dues_obligations row
  where row.organization_id = org and row.id = p_obligation_id
  for update;
  if not found then
    raise exception 'dues obligation not found' using errcode = '42501';
  end if;
  balance := private.dues_balance_cents(org, obligation.id);
  if p_event_kind in ('waiver', 'credit_adjustment') and p_amount_cents > balance then
    raise exception 'dues credit exceeds balance' using errcode = '22023';
  end if;
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, idempotency_key, created_by
  ) values (
    -- fixed-zone: unchanged from the live body; #9446 moves the dues day to the group's zone.
    org, obligation.id, p_event_kind, p_amount_cents, private.dues_obligation_day(org, p_obligation_id),
    pg_catalog.btrim(p_reason), p_idempotency_key, (select auth.uid())
  ) returning * into existing;
  perform private.mi1_write_tenant_audit(org, 'dues_credit_event_applied', pg_catalog.jsonb_build_object(
    'obligationId', obligation.id, 'eventKind', p_event_kind, 'amountCents', p_amount_cents
  ));
  return pg_catalog.jsonb_build_object('id', existing.id, 'idempotent', false);
end;
end;
$function$;

-- public.queue_dues_reminder
CREATE OR REPLACE FUNCTION public.queue_dues_reminder(p_obligation_id uuid, p_channel text, p_idempotency_key text, p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  attempt public.dues_reminder_attempts%rowtype;
begin
  perform private.dues_validate_idempotency_key(p_idempotency_key);
  if p_channel not in ('in_app', 'email') then
    raise exception 'invalid dues reminder channel' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.dues_obligations obligation
    where obligation.organization_id = org and obligation.id = p_obligation_id
  ) then
    raise exception 'dues obligation not found' using errcode = '42501';
  end if;
  insert into public.dues_reminder_attempts (
    organization_id, obligation_id, policy_window, channel, request_idempotency_key, created_by
  ) values (
    org, p_obligation_id, date_trunc('month', private.dues_obligation_day(org, p_obligation_id))::date, p_channel, p_idempotency_key, (select auth.uid())
  ) on conflict do nothing
  returning * into attempt;
  if not found then
    select * into attempt from public.dues_reminder_attempts existing
    where existing.organization_id = org and existing.request_idempotency_key = p_idempotency_key;
    if not found then
      select * into strict attempt from public.dues_reminder_attempts existing
      where existing.organization_id = org
        and existing.obligation_id = p_obligation_id
        and existing.policy_window = date_trunc('month', private.dues_obligation_day(org, p_obligation_id))::date
        and existing.channel = p_channel;
      return pg_catalog.jsonb_build_object('id', attempt.id, 'state', attempt.state, 'alreadyQueued', true);
    end if;
  end if;
  if attempt.obligation_id <> p_obligation_id
     or attempt.channel <> p_channel
     or attempt.policy_window <> date_trunc('month', private.dues_obligation_day(org, p_obligation_id))::date then
    raise exception 'dues idempotency payload mismatch' using errcode = '22023';
  end if;
  perform private.mi1_write_tenant_audit(org, 'dues_reminder_queued', pg_catalog.jsonb_build_object(
    'obligationId', p_obligation_id, 'channel', p_channel, 'attemptId', attempt.id
  ));
  return pg_catalog.jsonb_build_object('id', attempt.id, 'state', attempt.state);
end;
end;
$function$;

-- private.dues_settle_stripe_checkout
CREATE OR REPLACE FUNCTION private.dues_settle_stripe_checkout(p_reservation_id uuid, p_stripe_session_id text, p_payment_intent text, p_payment_status text, p_amount_total integer, p_currency text, p_connected_account_id text, p_client_reference_id uuid, p_metadata_reservation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reservation public.dues_checkout_reservations%rowtype;
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  receipt text;
  balance integer;
  reference text := 'stripe-session:' || p_stripe_session_id;
begin
  if p_stripe_session_id !~ '^[A-Za-z0-9_:-]{3,255}$'
     or p_connected_account_id !~ '^[A-Za-z0-9_:-]{3,255}$'
     or (p_payment_intent is not null and p_payment_intent !~ '^[A-Za-z0-9_:-]{3,255}$')
     or p_payment_status <> 'paid'
     or p_amount_total is null or p_amount_total <= 0
     or p_currency is null or p_currency !~ '^[a-z]{3}$'
     or p_client_reference_id is distinct from p_reservation_id
     or p_metadata_reservation_id is distinct from p_reservation_id then
    raise exception 'invalid Stripe settlement' using errcode = '22023';
  end if;
  select * into reservation
  from public.dues_checkout_reservations row
  where row.id = p_reservation_id
  for update;
  if not found
     or reservation.stripe_session_id is distinct from p_stripe_session_id
     or reservation.connected_account_id is distinct from p_connected_account_id
     or reservation.reserved_cents is distinct from p_amount_total
     or reservation.checkout_currency is distinct from p_currency then
    raise exception 'dues checkout settlement unavailable' using errcode = '42501';
  end if;
  select * into existing
  from public.dues_ledger_events event
  where event.organization_id = reservation.organization_id
    and event.external_reference = reference
  for update;
  if found then
    if existing.obligation_id <> reservation.obligation_id
       or existing.event_kind <> 'payment'
       or existing.payment_method <> 'stripe'
       or existing.amount_cents <> reservation.reserved_cents then
      raise exception 'dues Stripe settlement conflict' using errcode = '22023';
    end if;
    update public.dues_checkout_reservations
    set state = 'settled', reconcile_lease_owner = null,
        reconcile_lease_expires_at = null, reconcile_lease_kind = null,
        definitive_failure_class = null, updated_at = now()
    where id = reservation.id;
    return pg_catalog.jsonb_build_object(
      'reservationId', reservation.id,
      'receiptNumber', existing.receipt_number,
      'idempotent', true
    );
  end if;
  select * into obligation
  from public.dues_obligations row
  where row.organization_id = reservation.organization_id
    and row.id = reservation.obligation_id
  for update;
  if not found then
    raise exception 'dues obligation unavailable' using errcode = '42501';
  end if;
  balance := private.dues_balance_cents(
    reservation.organization_id, reservation.obligation_id
  );
  if balance <> reservation.reserved_cents then
    raise exception 'dues checkout balance changed' using errcode = '55000';
  end if;
  -- fixed-zone: unchanged from 20261113145000; #9446 moves the dues day to the group's zone.
  receipt := private.dues_receipt_number(reservation.organization_id, private.dues_obligation_day(reservation.organization_id, reservation.obligation_id));
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, payment_method, external_reference, receipt_number,
    idempotency_key, created_by
  ) values (
    reservation.organization_id, reservation.obligation_id, 'payment',
    -- fixed-zone: unchanged from 20261113145000; #9446 moves the dues day to the group's zone.
    reservation.reserved_cents, private.dues_obligation_day(reservation.organization_id, reservation.obligation_id), 'Stripe Checkout settlement',
    'stripe', reference, receipt,
    'dues-stripe-session:' || p_stripe_session_id, null
  ) returning * into existing;
  update public.dues_checkout_reservations
  set state = 'settled', reconcile_lease_owner = null,
      reconcile_lease_expires_at = null, reconcile_lease_kind = null,
      definitive_failure_class = null, updated_at = now()
  where id = reservation.id;
  return pg_catalog.jsonb_build_object(
    'reservationId', reservation.id,
    'receiptNumber', receipt,
    'idempotent', false
  );
end;
end;
$function$;

-- public.plan_dues_reminder_attempts
CREATE OR REPLACE FUNCTION public.plan_dues_reminder_attempts(p_limit integer, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  inserted_count integer;
begin
  -- A case-graph writer (dues_reminder_attempts): the transaction entry gate
  -- comes first, as 20260907151000 installed it for the prior definition.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid dues reminder planning limit' using errcode = '22023';
  end if;
  -- An obligation already planned this month is left out before the limit, so
  -- a full run never re-reads the same oldest rows (#9548). What is left is
  -- taken in turns across organizations, each one's oldest first, so one
  -- organization's backlog cannot fill a run for the others.
  with candidates as materialized (
    select ranked.organization_id, ranked.id, ranked.reminder_window
    from (
      select obligation.organization_id, obligation.id, obligation.due_on, dated.reminder_window,
        pg_catalog.row_number() over (
          partition by obligation.organization_id
          order by obligation.due_on asc, obligation.id asc
        ) as organization_turn
      from public.dues_obligations obligation
      cross join lateral (
        select named.today, pg_catalog.date_trunc('month', named.today)::date as reminder_window
        from (select coalesce(p_today, private.local_day(obligation.time_zone)) as today) named
      ) dated
      where obligation.due_on < dated.today
        and not exists (
          select 1 from public.dues_reminder_attempts attempt
          where attempt.organization_id = obligation.organization_id
            and attempt.obligation_id = obligation.id
            and attempt.policy_window = dated.reminder_window
            and attempt.channel = 'in_app'
        )
        and private.organization_feature_enabled(obligation.organization_id, 'features.notifications.dues_reminders')
        and private.organization_feature_enabled(obligation.organization_id, 'features.dues.enabled')
        and obligation.due_on <= dated.today - private.organization_limit(obligation.organization_id, 'limits.notifications.dues_reminder_days_past_due')
        and private.dues_balance_cents(obligation.organization_id, obligation.id) > 0
    ) ranked
    order by ranked.organization_turn asc, ranked.due_on asc, ranked.id asc
    limit p_limit
  ), inserted as (
    insert into public.dues_reminder_attempts (organization_id, obligation_id, policy_window, channel)
    select organization_id, id, reminder_window, 'in_app'
    from candidates
    on conflict (organization_id, obligation_id, policy_window, channel) do nothing
    returning id
  )
  select count(*) into inserted_count from inserted;
  return inserted_count;
end;
$function$;

revoke all on function private.set_stored_record_time_zone() from public, anon, authenticated, service_role;
revoke all on function private.dues_obligation_day(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.casework_retaliation_adverse_events(date) from public, anon, authenticated, service_role;

comment on column public.casework_retaliation_flags.time_zone is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: the zone this flag''s days (days left, the warning sweep) are counted in: its case''s zone when the flag was set. Written only by private.set_stored_record_time_zone.';
comment on column public.dues_obligations.time_zone is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: the zone this obligation''s days (overdue, credits, settlement, reminder month) are counted in: its group''s zone when it was issued. Written only by private.set_stored_record_time_zone.';
comment on function private.set_stored_record_time_zone() is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: the only writer of casework_retaliation_flags.time_zone (its case''s zone) and dues_obligations.time_zone (its group''s zone), set when the row is created and kept after.';
comment on function private.dues_obligation_day(uuid, uuid) is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: the day on the zone the obligation was issued in (its organization''s zone if it is not found).';
comment on function private.casework_retaliation_adverse_events(date) is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: adverse events since p_since (two days wider, any zone): the instant each happened, and a member''s typed incident date when one was given; the timing detector dates them on the protected case''s zone.';

-- Reviewed call-graph change (account lifecycle inventory): the two zone
-- triggers, what they reach, and every function restated here.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where (s.kind = 'trigger' and s.schema_name = 'public' and s.table_name in ('casework_retaliation_flags', 'dues_obligations')
        and s.object_name in ('m20_retaliation_flag_time_zone', 'm20_dues_obligation_time_zone'))
    or (s.kind = 'function' and s.schema_name in ('public', 'private')
        and pg_catalog.split_part(s.object_name, '(', 1) in ('set_stored_record_time_zone', 'dues_obligation_day',
          'casework_retaliation_flag_json', 'casework_sweep_ulp_deadlines', 'casework_flag_retaliation_incident',
          'casework_list_ulp_deadlines', 'get_my_case_ulp_summary', 'casework_retaliation_adverse_events',
          'casework_detect_retaliation_timing', 'get_dues_workspace', 'get_my_dues_workspace',
          'apply_dues_credit_event', 'queue_dues_reminder', 'dues_settle_stripe_checkout',
          'plan_dues_reminder_attempts'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
