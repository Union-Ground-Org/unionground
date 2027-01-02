-- #14376: a private log entry does not need a case or a share.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

-- #14377 must already be installed: preserve its opt-in cleanup on archive.
do $predecessors$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'public.archive_member_evidence_log_entry(uuid)'::regprocedure)
     is distinct from '1f2ca396ea2d6c524cabd83a8df9dd4e' then
    raise exception 'unreviewed predecessor: public.archive_member_evidence_log_entry(uuid)';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'private.account_lifecycle_export_member_evidence_log_entries(uuid)'::regprocedure)
     is distinct from 'a6487a2d025ac196884066252d060f64' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_member_evidence_log_entries(uuid)';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_sweep_deadline_reminders(integer)'::regprocedure)))
     is distinct from '43d2ae5c323b5bf820af7c25806556f8' then
    raise exception 'unreviewed predecessor: private.casework_sweep_deadline_reminders(integer)';
  end if;
end;
$predecessors$;

-- Keep the choice of topic and work state out of every shared evidence read.
-- One generic notification per distinct due day, even for overlapping rules.
create table private.evidence_filing_reminders (
  entry_id uuid not null references public.member_evidence_log_entries(id) on delete cascade,
  topic text not null check (topic in ('wage', 'retaliation')),
  work_state text check (work_state ~ '^[A-Z]{2}$' and work_state <> 'US'),
  due_on date not null,
  reminder_at timestamptz not null,
  processed_at timestamptz,
  primary key (entry_id, due_on)
);
alter table private.evidence_filing_reminders enable row level security;
alter table private.evidence_filing_reminders force row level security;
revoke all on table private.evidence_filing_reminders from public, anon, authenticated, service_role;
create index evidence_filing_reminders_due_idx on private.evidence_filing_reminders (reminder_at)
  where processed_at is null;

create trigger a00_case_graph_lock before insert or update or delete on private.evidence_filing_reminders
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.evidence_filing_reminders
for each row execute function private.lock_case_graph_row_keys('', '');

insert into private.notification_copy (key, lang, title, body) values
  ('deadline.private.reminder', 'en', 'A deadline is approaching', 'Open Union Ground to review your deadlines.'),
  ('deadline.private.reminder', 'es', 'Se acerca un plazo', 'Abre Union Ground para revisar tus plazos.');

-- The same calendar day used when attaching the entry to a case.
create function private.evidence_filing_day(e public.member_evidence_log_entries)
returns date language sql stable set search_path = '' as $function$
  select coalesce(e.pay_offer_shift_date, e.work_date,
    private.local_day(e.time_zone, coalesce(e.occurred_at, e.recorded_at)))
$function$;
revoke all on function private.evidence_filing_day(public.member_evidence_log_entries) from public, anon, authenticated, service_role;

-- Called under the graph lock with a server-read entry. Never look up a home address.
create function private.schedule_evidence_filing(e public.member_evidence_log_entries, p_topic text, p_state text)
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
    where r.entry_id = e.id and not (r.due_on = any(days));

  -- Use local 5 pm throughout, including across daylight saving transitions.
  insert into private.evidence_filing_reminders (entry_id, topic, work_state, due_on, reminder_at, processed_at)
  select e.id, p_topic, p_state, d,
    coalesce((select (d - lead_days + time '17:00') at time zone e.time_zone
      from pg_catalog.unnest(array[30,7,1]) lead_days
      where (d - lead_days + time '17:00') at time zone e.time_zone > pg_catalog.now()
      order by lead_days desc limit 1), pg_catalog.now()),
    case when (d + time '17:00') at time zone e.time_zone <= pg_catalog.now() then pg_catalog.now() end
  from pg_catalog.unnest(days) d
  on conflict (entry_id, due_on) do update
    set topic = excluded.topic, work_state = excluded.work_state;

  select pg_catalog.count(*)::integer into pending from private.evidence_filing_reminders r
    where r.entry_id = e.id and r.processed_at is null
      and (r.due_on + time '17:00') at time zone e.time_zone > pg_catalog.now();
  return pending;
end;
$function$;
revoke all on function private.schedule_evidence_filing(public.member_evidence_log_entries, text, text) from public, anon, authenticated, service_role;

create function public.evidence_log_filing_windows(p_entry_id uuid, p_topic text, p_state text default null, p_schedule boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  e public.member_evidence_log_entries%rowtype;
  org uuid;
  state_code text;
  saved text;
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
  select r.work_state into saved from private.evidence_filing_reminders r where r.entry_id = e.id limit 1;
  result := public.get_filing_windows_for_kind(p_topic, private.evidence_filing_day(e), coalesce(state_code, saved))
    || pg_catalog.jsonb_build_object('timeZone', e.time_zone);
  if p_schedule then
    if (result ->> 'applicable') is distinct from 'true'
       or not private.organization_feature_enabled(org, 'features.casework.deadline_reminders') then
      raise exception 'filing reminders unavailable' using errcode = '42501';
    end if;
    if result ->> 'stateSource' <> 'member_address' then state_code := result ->> 'state'; end if;
    pending := private.schedule_evidence_filing(e, p_topic, state_code);
    result := result || pg_catalog.jsonb_build_object('pending', pending);
  end if;
  return result;
end;
$function$;
revoke all on function public.evidence_log_filing_windows(uuid, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.evidence_log_filing_windows(uuid, text, text, boolean) to authenticated;

create or replace function public.archive_member_evidence_log_entry(p_entry_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  entry_row public.member_evidence_log_entries%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or not private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log') then
    raise exception 'pay and proof log off' using errcode = '42501';
  end if;
  select * into entry_row from public.member_evidence_log_entries
  where id = p_entry_id and user_id = caller and organization_id = org and archived_at is null
  for update;
  if entry_row.id is null then
    raise exception 'entry unavailable' using errcode = '42501';
  end if;
  delete from private.pay_offer_pool_consents where entry_id = entry_row.id;
  delete from private.evidence_filing_reminders where entry_id = entry_row.id;
  delete from public.sensitive_evidence_log_chunks c
  where c.file_id in (
    select f.id from public.member_evidence_log_files f where f.entry_id = entry_row.id
  );
  update public.member_evidence_log_files
     set removal_requested_at = coalesce(removal_requested_at, pg_catalog.now()),
         removal_id = coalesce(removal_id, extensions.gen_random_uuid()),
         cleanup_requested_at = case when confirmed_at is null then coalesce(cleanup_requested_at, pg_catalog.now()) else cleanup_requested_at end
   where entry_id = entry_row.id;
  update public.member_evidence_log_entries
     set archived_at = pg_catalog.now(),
         title = '[deleted]',
         notes = null,
         occurred_at = null,
         hours_worked = null,
         work_date = null,
         pay_offer_facility = null,
         pay_offer_shift_date = null,
         pay_offer_shift_start = null,
         pay_offer_shift_end = null,
         pay_offer_role = null,
         pay_offer_rate_cents = null,
         pay_offer_currency = null,
         pay_offer_agency = null,
         witness_name = null,
         witness_contact = null,
         shared_with_steward = false,
         shared_at = null,
         attached_case_id = null,
         attached_at = null,
         updated_at = pg_catalog.now()
   where id = entry_row.id;
  return pg_catalog.jsonb_build_object('archived', true, 'deleted', true, 'id', entry_row.id);
end;
end;
$function$;

create or replace function private.account_lifecycle_export_member_evidence_log_entries(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', e.id,
    'organization_id', e.organization_id,
    'chapter_id', e.chapter_id,
    'entry_kind', e.entry_kind,
    'filing_reminders', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'topic', r.topic, 'work_state', r.work_state, 'due_on', r.due_on,
      'reminder_at', r.reminder_at, 'processed_at', r.processed_at
    ) order by r.due_on), '[]'::jsonb) from private.evidence_filing_reminders r where r.entry_id = e.id),
    'title', e.title,
    'notes', e.notes,
    'occurred_at', e.occurred_at,
    'time_zone', e.time_zone,
    'recorded_at', e.recorded_at,
    'hours_worked', e.hours_worked,
    'work_date', e.work_date,
    'pay_offer_facility', e.pay_offer_facility,
    'pay_offer_shift_date', e.pay_offer_shift_date,
    'pay_offer_shift_start', e.pay_offer_shift_start,
    'pay_offer_shift_end', e.pay_offer_shift_end,
    'pay_offer_role', e.pay_offer_role,
    'pay_offer_rate_cents', e.pay_offer_rate_cents,
    'pay_offer_currency', e.pay_offer_currency,
    'pay_offer_agency', e.pay_offer_agency,
    'witness_name', e.witness_name,
    'witness_contact', e.witness_contact,
    'shared_with_steward', e.shared_with_steward,
    'shared_at', e.shared_at,
    'attached_case_id', e.attached_case_id,
    'attached_at', e.attached_at,
    'archived_at', e.archived_at,
    'created_at', e.created_at,
    'updated_at', e.updated_at
  ) order by e.recorded_at, e.id), '[]'::jsonb)
  from public.member_evidence_log_entries e
  where e.user_id = p_caller
    and e.archived_at is null;
$function$;

create or replace function private.casework_sweep_deadline_reminders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_entry public.member_evidence_log_entries%rowtype;
  v_notice record;
  v_limit integer;
  v_now timestamptz;
  v_count integer;
  v_deadline public.casework_deadlines%rowtype;
  v_case public.member_cases%rowtype;
  v_recipient uuid;
  v_cover uuid;
  v_sent integer;
  v_disposition text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_now := pg_catalog.now();
  v_count := 0;

  -- 1. reminder_at delivery, once per deadline. A reminder of an organization
  -- that switched reminders off stays pending (it is honored if they are
  -- switched back on while it is fresh) and is recorded suppressed once it
  -- goes stale. Every processed reminder records its disposition, and only a
  -- created notice records reminder_sent_at.
  for v_deadline in
    select d.* from public.casework_deadlines d
    where d.reminder_at is not null
      and d.reminder_disposition is null
      and d.status in ('active', 'extended')
      and d.reminder_at <= v_now
      and (d.reminder_at <= v_now - interval '1 day'
        or private.organization_feature_enabled(d.organization_id, 'features.casework.deadline_reminders'))
    order by d.reminder_at, d.id
    for update of d skip locked
    limit v_limit
  loop
    v_sent := 0;
    if v_deadline.reminder_at <= v_now - interval '1 day' then
      v_disposition := case
        when private.organization_feature_enabled(v_deadline.organization_id, 'features.casework.deadline_reminders')
          then 'expired' else 'suppressed' end;
    elsif v_deadline.due_at <= v_now then
      v_disposition := 'expired';
    else
      select * into v_case from public.member_cases where id = v_deadline.case_id;
      v_cover := private.steward_away_deadline_cover(v_deadline.case_id);
      for v_recipient in
        select distinct u from unnest(array[
          case when v_deadline.created_by is distinct from v_case.steward_user_id then v_deadline.created_by end,
          coalesce(v_cover,v_case.steward_user_id), v_case.coordinator_user_id]) u
        where u is not null
      loop
        if v_recipient = v_cover or private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member(v_recipient, 'casework.deadline.reminder', '{}'::jsonb, 'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
      v_disposition := case when v_sent > 0 then 'sent' else 'no_recipient' end;
    end if;
    v_count := v_count + v_sent;
    update public.casework_deadlines
      set reminder_disposition = v_disposition,
          reminder_sent_at = case when v_disposition = 'sent' then v_now end
      where id = v_deadline.id;
  end loop;

  -- 2. Passed, unmet deadlines become missed, once the organization's grace
  -- hours have run.
  for v_deadline in
    select d.* from public.casework_deadlines d
    where d.status in ('active', 'extended')
      and d.due_at < v_now
      and private.organization_feature_enabled(d.organization_id, 'features.casework.mark_missed_deadlines')
      and d.due_at + pg_catalog.make_interval(hours =>
        private.organization_limit(d.organization_id, 'limits.casework.deadline_missed_grace_hours')) <= v_now
    order by d.due_at, d.id
    for update of d skip locked
    limit v_limit
  loop
    update public.casework_deadlines set status = 'missed', updated_at = v_now where id = v_deadline.id;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, null,
      'deadline_decided', 'deadline', v_deadline.id,
      pg_catalog.jsonb_build_object('decision', 'missed', 'automatic', true, 'kind', v_deadline.kind));
    v_count := v_count + 1;
  end loop;

  -- Standalone entries: automatically track structured wage evidence. Other
  -- evidence gets a topic only from an explicit owner choice, never from text.
  for v_entry in
    select e.* from public.member_evidence_log_entries e
    join public.organizations o on o.id = e.organization_id and o.country = 'US' and o.status = 'active'
    join public.member_profiles p on p.id = e.user_id
    join public.chapters c on c.id = p.chapter_id and c.organization_id = e.organization_id
    join public.member_chapter_memberships cm on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships m on m.organization_id = e.organization_id
      and m.user_id = e.user_id and m.status = 'active'
    where e.archived_at is null and e.attached_case_id is null
      and e.entry_kind in ('hours', 'pay_offer', 'pay_stub')
      -- An out-of-range date from an older client must not abort the case sweep.
      and private.evidence_filing_day(e) between date '0001-01-01' and date '9999-12-31'
      and not exists (select 1 from private.evidence_filing_reminders r where r.entry_id = e.id)
      and private.organization_feature_enabled(e.organization_id, 'features.rights.pay_and_proof_log')
      and private.organization_feature_enabled(e.organization_id, 'features.cases.wage_claim_deadlines')
    order by e.recorded_at, e.id
    for update of e skip locked limit v_limit
  loop
    perform private.schedule_evidence_filing(v_entry, 'wage',
      private.member_filing_state(v_entry.user_id, v_entry.organization_id, false) ->> 'state');
  end loop;

  for v_notice in
    select r.entry_id, r.due_on, r.reminder_at, e.user_id, e.time_zone
    from private.evidence_filing_reminders r
    join public.member_evidence_log_entries e on e.id = r.entry_id
    join public.organizations o on o.id = e.organization_id and o.country = 'US' and o.status = 'active'
    join public.member_profiles p on p.id = e.user_id
    join public.chapters c on c.id = p.chapter_id and c.organization_id = e.organization_id
    join public.member_chapter_memberships cm on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships m on m.organization_id = e.organization_id
      and m.user_id = e.user_id and m.status = 'active'
    where r.processed_at is null and r.reminder_at <= v_now
      and e.archived_at is null and e.attached_case_id is null
      and private.organization_feature_enabled(e.organization_id, 'features.rights.pay_and_proof_log')
      and private.organization_feature_enabled(e.organization_id, 'features.cases.wage_claim_deadlines')
      and private.organization_feature_enabled(e.organization_id, 'features.casework.deadline_reminders')
    order by r.reminder_at, r.entry_id, r.due_on
    for update of r skip locked limit v_limit
  loop
    if v_notice.reminder_at > v_now - interval '24 hours'
       and (v_notice.due_on + time '17:00') at time zone v_notice.time_zone > v_now then
      perform private.notify_member(v_notice.user_id, 'deadline.private.reminder', '{}'::jsonb, 'deadlines');
      v_count := v_count + 1;
    end if;
    update private.evidence_filing_reminders set processed_at = v_now
      where entry_id = v_notice.entry_id and due_on = v_notice.due_on;
  end loop;

  return v_count;
end;
$function$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and s.schema_name = 'private' and s.object_name in (
    'casework_sweep_deadline_reminders(p_limit integer)',
    'account_lifecycle_export_member_evidence_log_entries(p_caller uuid)',
    'evidence_filing_day(e member_evidence_log_entries)',
    'schedule_evidence_filing(e member_evidence_log_entries, p_topic text, p_state text)'
  ))
  or (s.kind = 'function' and s.schema_name = 'public' and s.object_name in (
    'archive_member_evidence_log_entry(p_entry_id uuid)',
    'evidence_log_filing_windows(p_entry_id uuid, p_topic text, p_state text, p_schedule boolean)'
  ))
  or (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'evidence_filing_reminders'
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
