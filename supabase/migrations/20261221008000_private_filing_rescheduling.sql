-- #15355: repair standalone Pay and proof filing reminder rescheduling.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.schedule_evidence_filing(public.member_evidence_log_entries,text,text)'::regprocedure)
       is distinct from 'db267e2b24e76cbf5434e806feec74db'
     or (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.evidence_log_filing_windows(uuid,text,text,boolean)'::regprocedure)
       is distinct from 'eed7741f066b5b9c3e9626b4c6ec80a4' then
    raise exception 'Unreviewed filing reminder predecessor' using errcode = '55000';
  end if;
end;
$guard$;

create or replace function private.schedule_evidence_filing(e public.member_evidence_log_entries, p_topic text, p_state text)
returns integer language plpgsql set search_path = '' as $function$
declare
  days date[];
  pending integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  select pg_catalog.array_agg(distinct private.casework_filing_window_deadline(
    private.evidence_filing_day(e), w.period_value, w.period_unit))
  into days
  from private.reference_filing_windows w
  where w.jurisdiction in ('US', p_state)
    and w.rule_kind = any(private.casework_filing_window_kinds(p_topic))
    and w.verification_status = 'verified' and w.period_value is not null and w.period_unit is not null;

  delete from private.evidence_filing_reminders r
    where r.entry_id = e.id and r.processed_at is null and not (r.due_on = any(days));

  -- Retain consumed days even across a change away and back. Every row
  -- carries the current choice, including these deduplication markers.
  update private.evidence_filing_reminders r set topic = p_topic, work_state = p_state
    where r.entry_id = e.id and r.processed_at is not null and not (r.due_on = any(days));

  -- Use local 5 pm throughout, including across daylight saving transitions.
  insert into private.evidence_filing_reminders as prior (entry_id, topic, work_state, due_on, reminder_at, processed_at)
  select e.id, p_topic, p_state, d,
    coalesce((select (d - lead_days + time '17:00') at time zone e.time_zone
      from pg_catalog.unnest(array[30,7,1]) lead_days
      where (d - lead_days + time '17:00') at time zone e.time_zone > pg_catalog.now()
      order by lead_days desc limit 1), pg_catalog.now()),
    case when (d + time '17:00') at time zone e.time_zone <= pg_catalog.now() then pg_catalog.now() end
  from pg_catalog.unnest(days) d
  on conflict (entry_id, due_on) do update
    set topic = excluded.topic, work_state = excluded.work_state,
        -- Match the sweep's strict 24-hour cutoff. Do not postpone a
        -- still-deliverable notice or rearm a day already processed.
        reminder_at = case when prior.processed_at is null and excluded.processed_at is null
          and prior.reminder_at <= pg_catalog.now() - interval '24 hours'
          then excluded.reminder_at else prior.reminder_at end,
        processed_at = coalesce(prior.processed_at, excluded.processed_at);

  select pg_catalog.count(*)::integer into pending from private.evidence_filing_reminders r
    where r.entry_id = e.id and r.processed_at is null
      and (r.due_on + time '17:00') at time zone e.time_zone > pg_catalog.now();
  return pending;
end;
$function$;

create or replace function public.evidence_log_filing_windows(p_entry_id uuid, p_topic text, p_state text default null, p_schedule boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  e public.member_evidence_log_entries%rowtype;
  org uuid;
  state_code text;
  result jsonb;
  pending integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  if org is null or not private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log')
     or not private.organization_feature_enabled(org, 'features.cases.wage_claim_deadlines') then
    if p_schedule then raise exception 'filing reminders unavailable' using errcode = '42501'; end if;
    return pg_catalog.jsonb_build_object('enabled', false, 'windows', '[]'::jsonb);
  end if;
  select * into e from public.member_evidence_log_entries
    where id = p_entry_id and user_id = auth.uid() and organization_id = org
      and archived_at is null and attached_case_id is null;
  if not found then raise exception 'entry unavailable' using errcode = '42501'; end if;
  if private.evidence_filing_day(e) not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'invalid filing date' using errcode = '22023';
  end if;
  if p_topic is null or p_topic not in ('wage', 'retaliation') then
    raise exception 'invalid filing topic' using errcode = '22023';
  end if;

  state_code := pg_catalog.upper(nullif(pg_catalog.btrim(p_state), ''));
  if state_code is not null and (state_code = 'US' or not exists (
    select 1 from private.reference_filing_windows w where w.jurisdiction = state_code
  )) then raise exception 'invalid work state' using errcode = '22023'; end if;
  -- Null (including older clients) recalls the saved selection. An explicit
  -- empty picker requests the organization's default, never the previous pick.
  if p_state is null then
    select r.work_state into state_code from private.evidence_filing_reminders r where r.entry_id = e.id limit 1;
  end if;
  result := public.get_filing_windows_for_kind(p_topic, private.evidence_filing_day(e), state_code)
    || pg_catalog.jsonb_build_object('timeZone', e.time_zone);
  -- A home address is not work-state consent. Show the same federal-only
  -- windows the standalone scheduler can actually use in this case.
  if result ->> 'stateSource' = 'member_address' then
    result := result || pg_catalog.jsonb_build_object('state', null, 'stateSource', null,
      'windows', pg_catalog.jsonb_path_query_array(result -> 'windows', '$[*] ? (@.jurisdiction == "US")'));
  end if;
  if p_schedule then
    if (result ->> 'applicable') is distinct from 'true'
       or not private.organization_feature_enabled(org, 'features.casework.deadline_reminders') then
      raise exception 'filing reminders unavailable' using errcode = '42501';
    end if;
    state_code := result ->> 'state';
    pending := private.schedule_evidence_filing(e, p_topic, state_code);
    result := result || pg_catalog.jsonb_build_object('pending', pending);
  end if;
  return result;
end;
$function$;

-- The owner-only RPC and its private helper retain their signatures,
-- grants and graph lock. Neither runs on an account deletion.
update private.account_lifecycle_trigger_review r
set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.table_name = ''
  and (s.schema_name,s.object_name) in (
    ('private','schedule_evidence_filing(e member_evidence_log_entries, p_topic text, p_state text)'),
    ('public','evidence_log_filing_windows(p_entry_id uuid, p_topic text, p_state text, p_schedule boolean)')
  )
  and (r.kind,r.schema_name,r.table_name,r.object_name) = (s.kind,s.schema_name,s.table_name,s.object_name);

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
commit;
