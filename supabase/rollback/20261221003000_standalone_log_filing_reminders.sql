-- #14376: rollback discards private reminder schedules. The evidence stays intact.
-- Restore the #14377 archive including its private consent cleanup.
begin;
set local lock_timeout = '5s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $predecessors$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'public.archive_member_evidence_log_entry(uuid)'::regprocedure)
     is distinct from '78ab7abf7302d17430839cbe5cab09a6' then
    raise exception 'unreviewed predecessor: public.archive_member_evidence_log_entry(uuid)';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'private.account_lifecycle_export_member_evidence_log_entries(uuid)'::regprocedure)
     is distinct from '9646c3d13aa572573f26d8bebdb0a369' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_member_evidence_log_entries(uuid)';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_sweep_deadline_reminders(integer)'::regprocedure)))
     is distinct from '0bd9c1d665ffcb3864a94e2578c3689c' then
    raise exception 'unreviewed predecessor: private.casework_sweep_deadline_reminders(integer)';
  end if;
end;
$predecessors$;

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

  return v_count;
end;
$function$;

drop function public.evidence_log_filing_windows(uuid, text, text, boolean);
drop function private.schedule_evidence_filing(public.member_evidence_log_entries, text, text);
drop function private.evidence_filing_day(public.member_evidence_log_entries);
drop table private.evidence_filing_reminders;
delete from private.notification_copy where key = 'deadline.private.reminder';
delete from private.account_lifecycle_trigger_review
where (schema_name = 'private' and table_name = 'evidence_filing_reminders')
  or (schema_name = 'private' and object_name in ('evidence_filing_day(e member_evidence_log_entries)', 'schedule_evidence_filing(e member_evidence_log_entries, p_topic text, p_state text)'))
  or (schema_name = 'public' and object_name = 'evidence_log_filing_windows(p_entry_id uuid, p_topic text, p_state text, p_schedule boolean)');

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
