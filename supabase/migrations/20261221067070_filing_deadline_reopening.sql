-- BUG-UNIONGROUND-HELD-RIGHTS-AND-PAY-FEATURES-FIXES-BEFORE-RELEASE-20261223
-- (#15633): what the final review of the file before it (#15705) found, before the
-- held filing-deadline switch opens.
--  1. A statutory window somebody reopens gets a reminder that is still ahead,
--     unless one was sent (r3o1), and keeps the date of an approved extension
--     (r3o2).
--  2. Reopening asks at once whether the window applies, so a change of state
--     a moment later retires it like any other (r3o5).
--  3. A window that comes back with a date already past is not called missed
--     here. The reminder sweep decides, by the organization's switch and grace
--     hours (r4o1, r3o4).
--  4. The end of an exemption no longer reads as a reopening by somebody in
--     the case history (r3o3, r4o2).
--  5. Keep waived leaves a trace on the row, so the screens offer it only for
--     a window Union Ground waived by itself (r3o6).
-- And the open removal line of the pay and proof log (#14386 r3o3, r4o2):
--  6. A pay and proof file the sweep has removed leaves a receipt, like a case
--     file, so repeating the removal succeeds. The receipt table takes one more
--     kind of file.
-- Signatures and grants are unchanged. features.cases.wage_claim_deadlines
-- stays held (release_at = 'infinity'). No index or trigger changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('private.casework_upsert_wage_filing_deadlines_for_case(uuid,text,boolean,uuid)', '354c22c47021eb302a1dbd78651de7d4'),
    ('public.casework_set_deadline_status(uuid,text)', '394d2d97570dbd146f369e7d705e4d69'),
    ('public.reconcile_chapter_task_files(integer,jsonb)', '46384073835e808d9cf139f35a42dcca'),
    ('public.request_member_evidence_log_file_removal(uuid)', 'd6983139e0ec7cd820083e0e7ddf1b85')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'Unreviewed filing deadline predecessor: %', changed using errcode = '55000';
  end if;
  if (select release_at from public.platform_setting_definitions
      where key = 'features.cases.wage_claim_deadlines') is distinct from 'infinity'::timestamptz then
    raise exception 'features.cases.wage_claim_deadlines must stay held' using errcode = '55000';
  end if;
end;
$guard$;

alter table private.attachment_removal_receipts
  drop constraint attachment_removal_receipts_file_kind_check,
  add constraint attachment_removal_receipts_file_kind_check check (file_kind in ('member_case', 'chapter_task', 'evidence_log'));

-- When a statutory window's reminder is due: 30, 7 or 1 day before the date,
-- whichever is still ahead, otherwise at once. A date already past has none.
create function private.casework_filing_reminder_at(p_due_at timestamptz, p_now timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $function$
  select case
    when p_due_at <= p_now then null
    when p_due_at - interval '30 days' > p_now then p_due_at - interval '30 days'
    when p_due_at - interval '7 days' > p_now then p_due_at - interval '7 days'
    when p_due_at - interval '1 day' > p_now then p_due_at - interval '1 day'
    else p_now
  end;
$function$;
revoke all on function private.casework_filing_reminder_at(timestamptz, timestamptz) from public, anon, authenticated, service_role;

create or replace function private.casework_upsert_wage_filing_deadlines_for_case(
  p_case_id uuid,
  p_state text default null,
  p_require_incident_date boolean default false,
  p_actor_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_case public.member_cases%rowtype;
  v_is_owner boolean;
  v_kinds text[];
  v_state_info jsonb;
  v_saved_state text;
  v_state text;
  v_requested_state text;
  v_incident_on date;
  v_zone text;
  v_now timestamptz;
  v_win record;
  v_retired record;
  v_restored text;
  v_existing public.casework_deadlines%rowtype;
  v_inserted public.casework_deadlines%rowtype;
  v_deadline_date date;
  v_due_at timestamptz;
  v_reminder_at timestamptz;
  v_label text;
  v_changed integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  v_now := pg_catalog.now();
  v_changed := 0;

  select * into v_case
  from public.member_cases
  where id = p_case_id
    and status = 'active'
    and learning_undone_at is null
  for share;
  if not found then
    return 0;
  end if;

  if not private.organization_feature_enabled(v_case.organization_id, 'features.cases.wage_claim_deadlines') then
    return 0;
  end if;

  v_kinds := private.casework_filing_window_kinds(v_case.case_type);
  if exists (
    select 1 from public.casework_retaliation_flags f
    where f.case_id = v_case.id and f.status in ('open', 'confirmed')
  ) then
    select coalesce(pg_catalog.array_agg(distinct k), array[]::text[]) into v_kinds
    from pg_catalog.unnest(v_kinds || array['labor_retaliation', 'fair_employment']::text[]) k;
  end if;
  -- No early return without a kind: rows of a claim the case no longer makes
  -- are retired below, and the window loop then finds nothing to add.
  v_kinds := coalesce(v_kinds, array[]::text[]);

  -- Never read civic_member_addresses when persisting casework_deadlines labels.
  v_state_info := private.member_filing_state(v_case.user_id, v_case.organization_id, false);
  if coalesce(v_state_info ->> 'country', '') <> 'US' then
    return 0;
  end if;

  -- Only the case owner may choose or persist a filing state. Every caller
  -- (owner, staff sync and the system sweep) computes rows from the owner's
  -- saved state inside this definer, so a staff sync never adds rows for the
  -- organization's jurisdiction beside the member's chosen state (#14575
  -- review r4o2). Staff callers never write the saved
  -- state, and casework_sync_case_filing_deadlines never returns it to them.
  v_is_owner := (p_actor_user_id is not null and p_actor_user_id = v_case.user_id);

  select cfs.filing_state into v_saved_state
  from private.case_filing_states cfs
  where cfs.case_id = v_case.id
  for update;

  -- The owner's explicit empty choice (Use default) clears the saved state;
  -- null keeps it, as for a private log entry (20261221008000).
  if v_is_owner and p_state is not null and pg_catalog.btrim(p_state) = '' and v_saved_state is not null then
    delete from private.case_filing_states where case_id = v_case.id;
    v_saved_state := null;
  end if;

  v_requested_state := case
    when v_is_owner then pg_catalog.upper(nullif(pg_catalog.btrim(coalesce(p_state, '')), ''))
    else null
  end;
  if v_is_owner
     and v_requested_state is not null
     and v_requested_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_requested_state) then
    if v_saved_state is distinct from v_requested_state then
      insert into private.case_filing_states (case_id, user_id, filing_state, updated_at)
      values (v_case.id, v_case.user_id, v_requested_state, v_now)
      on conflict (case_id) do update
        set filing_state = excluded.filing_state,
            updated_at = excluded.updated_at;
      v_saved_state := v_requested_state;
    end if;
    v_state := v_requested_state;
  elsif v_saved_state is not null
     and v_saved_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_saved_state) then
    v_state := v_saved_state;
  else
    v_state := v_state_info ->> 'state';
  end if;

  -- Retire every open row this function generated that no longer applies,
  -- with an audit trail: another state than the effective one, a claim the
  -- case no longer makes (a closed retaliation flag, a changed case type), or
  -- a reference window that is no longer verified. An extended or missed row
  -- is as open as an active one (private.case_next_deadline counts all three).
  -- A row a person set active again after such a waiver stays as they left it;
  -- any other reopening does not exempt it (#15420 r8o1). Steward-made filing
  -- deadlines (another creator or label) are untouched.
  for v_retired in
    select d.id, d.organization_id, d.chapter_id, d.case_id, d.status as previous_status,
      case
        when d.label not like 'Federal %' and pg_catalog.left(d.label, 2) is distinct from v_state then 'filing_state_changed'
        when exists (
          select 1 from private.reference_filing_windows w
          where w.verification_status = 'verified'
            and w.period_value is not null
            and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
        ) then 'claim_kind_changed'
        else 'reference_window_withdrawn'
      end as reason
     from public.casework_deadlines d
     where d.case_id = v_case.id
       and d.kind = 'filing'
       and d.status in ('active', 'extended', 'missed')
       and d.created_by is not distinct from v_case.user_id
       and d.label ~ '^(Federal|[A-Z]{2}) filing window: '
       and not exists (
         select 1 from private.reference_filing_windows w
         where w.rule_kind = any(v_kinds)
           and w.verification_status = 'verified'
           and w.period_value is not null
           and w.period_unit is not null
           and (w.jurisdiction = 'US' or w.jurisdiction = v_state)
           and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
       )
       and private.casework_filing_row_decision(d.case_id, d.id) is distinct from 'kept'
     order by d.id
     for update of d
  loop
    update public.casework_deadlines
      set status = 'waived',
          reminder_at = null,
          reminder_disposition = 'expired',
          reminder_sent_at = null
      where id = v_retired.id;
    insert into public.casework_audit_events (
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
    ) values (
      v_retired.organization_id, v_retired.chapter_id, v_retired.case_id, p_actor_user_id,
      'deadline_decided', 'deadline', v_retired.id,
      pg_catalog.jsonb_build_object('decision', 'waived', 'previousStatus', v_retired.previous_status, 'reason', v_retired.reason)
    );
    v_changed := v_changed + 1;
  end loop;

  -- An open row a person kept that applies (again) is an ordinary row from
  -- here on: recorded once, this ends its exemption, so the next change of
  -- state or claim retires it like any other. The row does not change and
  -- nobody decided anything, so the entry names no person and no status.
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
  )
  select d.organization_id, d.chapter_id, d.case_id, null, 'deadline_decided', 'deadline', d.id,
    pg_catalog.jsonb_build_object('decision', 'applies_again', 'reason', 'filing_window_restored')
  from public.casework_deadlines d
  where d.case_id = v_case.id
    and d.kind = 'filing'
    and d.status in ('active', 'extended', 'missed')
    and d.created_by is not distinct from v_case.user_id
    and d.label ~ '^(Federal|[A-Z]{2}) filing window: '
    and exists (
      select 1 from private.reference_filing_windows w
      where w.rule_kind = any(v_kinds)
        and w.verification_status = 'verified'
        and w.period_value is not null
        and w.period_unit is not null
        and (w.jurisdiction = 'US' or w.jurisdiction = v_state)
        and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
    )
    and private.casework_filing_row_decision(d.case_id, d.id) = 'kept';

  v_zone := coalesce(v_case.time_zone, private.record_time_zone(v_case.organization_id, v_case.chapter_id, null));
  v_incident_on := coalesce(v_case.incident_date, private.local_day(v_zone, v_case.created_at));

  for v_win in
    select w.jurisdiction, w.rule_kind, w.period_value, w.period_unit
    from private.reference_filing_windows w
    where w.rule_kind = any(v_kinds)
      and w.verification_status = 'verified'
      and w.period_value is not null
      and w.period_unit is not null
      and (w.jurisdiction = 'US' or (v_state is not null and w.jurisdiction = v_state))
    order by
      case when w.jurisdiction = 'US' then 0 else 1 end,
      w.rule_kind
  loop
    v_deadline_date := private.casework_filing_window_deadline(v_incident_on, v_win.period_value, v_win.period_unit);
    continue when v_deadline_date is null;
    v_due_at := ((v_deadline_date::timestamp + interval '17 hours') at time zone v_zone);
    v_label := private.casework_filing_deadline_label(v_win.jurisdiction, v_win.rule_kind);

    -- Look up any existing row BEFORE the past-due check so a moved incident_date
    -- that places an active deadline into the past still updates and expires it.
    select * into v_existing
    from public.casework_deadlines d
    where d.case_id = v_case.id
      and d.kind = 'filing'
      and d.label = v_label
    order by d.created_at desc, d.id desc
    limit 1
    for update;

    if found then
      if v_existing.status = 'active' and v_existing.due_at is distinct from v_due_at then
        if v_due_at <= v_now then
          v_reminder_at := null;
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = null,
                reminder_disposition = 'expired',
                reminder_sent_at = null
            where id = v_existing.id;
        else
          v_reminder_at := private.casework_filing_reminder_at(v_due_at, v_now);
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = v_reminder_at,
                reminder_disposition = null,
                reminder_sent_at = null
            where id = v_existing.id;
        end if;
        if p_actor_user_id is not null then
          insert into public.casework_audit_events (
            organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
          ) values (
            v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
            'reminder_changed', 'deadline', v_existing.id,
            pg_catalog.jsonb_build_object(
              'kind', 'filing',
              'dueAt', v_due_at,
              'reminderSet', v_reminder_at is not null
            )
          );
        end if;
        v_changed := v_changed + 1;
      elsif (v_existing.status = 'missed' and v_due_at > v_now)
         or (v_existing.status = 'waived'
           and private.casework_filing_row_decision(v_case.id, v_existing.id) = 'automatic') then
        -- The window applies again: the state or the claim came back, or a
        -- corrected incident date moved a missed deadline into the future (only
        -- the reminder sweep marks a row missed). Any caller,
        -- the minute sweep included, restores the row with recomputed dates;
        -- an extension staff approved keeps its own date. A date already past
        -- comes back without a reminder, and the reminder sweep alone decides
        -- whether and when it is missed (the organization's switch and grace
        -- hours). A person's own waiver stands.
        v_restored := 'active';
        if v_existing.status = 'waived' and exists (
          select 1 from public.casework_deadline_extensions e
          where e.deadline_id = v_existing.id
            and e.status = 'approved'
            and e.requested_due_at = v_existing.due_at
        ) then
          v_restored := 'extended';
          v_due_at := v_existing.due_at;
        end if;
        v_reminder_at := private.casework_filing_reminder_at(v_due_at, v_now);
        update public.casework_deadlines
          set status = v_restored,
              due_at = v_due_at,
              reminder_at = v_reminder_at,
              reminder_disposition = case when v_reminder_at is null then 'expired' end,
              reminder_sent_at = null
          where id = v_existing.id;
        insert into public.casework_audit_events (
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
        ) values (
          v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
          'deadline_decided', 'deadline', v_existing.id,
          pg_catalog.jsonb_build_object(
            'decision', v_restored,
            'previousStatus', v_existing.status,
            'reason', 'filing_window_restored',
            'dueAt', v_due_at
          )
        );
        v_changed := v_changed + 1;
      end if;
      continue;
    end if;

    -- Without an incident date the sweep adds no row; it only keeps the rows
    -- the member or staff scheduled in step with the case.
    continue when v_due_at <= v_now or (p_require_incident_date is true and v_case.incident_date is null);

    v_reminder_at := private.casework_filing_reminder_at(v_due_at, v_now);

    insert into public.casework_deadlines
      (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
    values
      (v_case.id, v_case.organization_id, v_case.chapter_id, 'filing', v_label, v_due_at, v_reminder_at, v_case.user_id)
    returning * into v_inserted;

    if p_actor_user_id is not null then
      insert into public.casework_audit_events (
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
      ) values (
        v_inserted.organization_id, v_inserted.chapter_id, v_inserted.case_id, p_actor_user_id,
        'deadline_created', 'deadline', v_inserted.id,
        pg_catalog.jsonb_build_object(
          'kind', v_inserted.kind,
          'dueAt', v_inserted.due_at,
          'reminderSet', v_inserted.reminder_at is not null
        )
      );
    end if;

    v_changed := v_changed + 1;
  end loop;

  if v_changed > 0 and p_actor_user_id is not null then
    perform private.learning_casework_journal('casework_deadline_create', v_case.id);
  end if;

  return v_changed;
end;
$function$;
revoke all on function private.casework_upsert_wage_filing_deadlines_for_case(uuid, text, boolean, uuid) from public, anon, authenticated, service_role;

create or replace function public.casework_set_deadline_status(p_deadline_id uuid, p_status text)
returns public.casework_deadlines
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_previous text;
  v_status text;
  v_window boolean;
  v_reset boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('met', 'waived', 'active') then
    raise exception 'invalid deadline status' using errcode = '22023';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for update;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  v_previous := v_deadline.status;
  -- A statutory window casework_upsert_wage_filing_deadlines_for_case added.
  -- Open again, it keeps the date of an extension staff approved.
  v_window := v_deadline.kind = 'filing' and v_deadline.label ~ '^(Federal|[A-Z]{2}) filing window: '
    and v_deadline.created_by is not distinct from (select c.user_id from public.member_cases c where c.id = v_deadline.case_id);
  v_status := case
    when p_status = 'active' and v_window and exists (
      select 1 from public.casework_deadline_extensions e
      where e.deadline_id = v_deadline.id and e.status = 'approved' and e.requested_due_at = v_deadline.due_at
    ) then 'extended'
    else p_status
  end;
  if v_previous = v_status then
    -- Keeping a filing deadline waived that Union Ground waived by itself is a
    -- decision: recorded once, it stops the row from coming back when its
    -- state or claim applies again (#15420 r3o3). Without the writer's
    -- 'expired' the screens no longer offer Keep waived.
    if p_status = 'waived' and v_deadline.kind = 'filing'
       and private.casework_filing_row_decision(v_deadline.case_id, v_deadline.id) = 'automatic' then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
        'deadline_decided', 'deadline', v_deadline.id,
        pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
      update public.casework_deadlines set reminder_disposition = null, reminder_sent_at = null
        where id = v_deadline.id returning * into v_deadline;
    end if;
    return v_deadline;
  end if;
  if p_status in ('met', 'waived') then
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because the deadline was settled.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  -- Reopening a statutory window asks the writer at once whether it applies,
  -- so that a later change of state meets an ordinary row. One that a person
  -- had waived and that no longer applies gets the writer's own waiver on
  -- record first; the second pass then records the person's reopening after it,
  -- and that stands.
  for pass in 1..2 loop
    -- Open again, a window whose reminder never went out gets a fresh one: the
    -- writer clears it, and one that came due while the row was settled is
    -- stale. A person's waiver only clears the writer's mark.
    v_reset := v_window and case p_status
      when 'active' then v_deadline.reminder_at is null or v_deadline.reminder_disposition is distinct from 'sent'
      when 'waived' then v_deadline.reminder_at is null
      else false
    end;
    update public.casework_deadlines
      set status = v_status, updated_at = pg_catalog.now(),
          reminder_at = case when v_reset and p_status = 'active'
            then private.casework_filing_reminder_at(due_at, pg_catalog.now()) else reminder_at end,
          reminder_disposition = case when v_reset then null else reminder_disposition end,
          reminder_sent_at = case when v_reset then null else reminder_sent_at end
      where id = v_deadline.id returning * into v_deadline;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
      'deadline_decided', 'deadline', v_deadline.id,
      pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
    if pass = 1 then
      -- Before the writer runs: a practice action covers this deadline, never
      -- what the writer then settles beside it.
      perform private.learning_casework_journal('casework_deadline_status', v_deadline.case_id);
    end if;
    exit when not v_window or p_status <> 'active';
    perform private.casework_upsert_wage_filing_deadlines_for_case(v_deadline.case_id, null, true, null);
    select * into v_deadline from public.casework_deadlines where id = v_deadline.id;
    exit when v_deadline.status <> 'waived';
    v_previous := 'waived';
  end loop;
  return v_deadline;
end;
$function$;

create or replace function public.reconcile_chapter_task_files(
  p_max_orphan_objects integer default 500,
  p_expected_deleted_objects jsonb default '[]'::jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  object_cap integer := least(greatest(coalesce(p_max_orphan_objects, 0), 0), 500);
  expected_deleted_objects jsonb := coalesce(p_expected_deleted_objects, '[]'::jsonb);
  expected_objects_remaining jsonb := '[]'::jsonb;
  case_bucket_visible boolean;
  task_bucket_visible boolean;
  form_bucket_visible boolean;
  knowledge_bucket_visible boolean;
  case_stale bigint := 0;
  task_stale bigint := 0;
  evidence_stale bigint := 0;
  case_claimed integer := 0;
  task_claimed integer := 0;
  evidence_claimed integer := 0;
  case_removed integer := 0;
  task_removed integer := 0;
  evidence_removed integer := 0;
  case_removal_retired integer := 0;
  task_removal_retired integer := 0;
  evidence_removal_retired integer := 0;
  removal_object_total bigint := 0;
  object_delete_total bigint := 0;
  orphan_total bigint := 0;
  object_deletes jsonb := '[]'::jsonb;
begin
  if pg_catalog.jsonb_typeof(expected_deleted_objects) <> 'array' then
    raise exception 'invalid expected deletion targets' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(expected_deleted_objects) > 500 then
    raise exception 'too many expected deletion targets' using errcode = '22023';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(expected_deleted_objects) target(value)
    where pg_catalog.jsonb_typeof(target.value) <> 'object'
      or coalesce(target.value ->> 'bucketId', '') not in (
        'case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      or coalesce(pg_catalog.length(target.value ->> 'objectName'), 0) not between 1 and 1024
  ) then
    raise exception 'invalid expected deletion target' using errcode = '22023';
  end if;

  delete from private.attachment_removal_receipts
  where deleted_at < now() - interval '30 days';

  select exists(select 1 from storage.buckets b where b.id = 'case-files') into case_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'chapter-task-files') into task_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'member-form-files') into form_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'organization-knowledge') into knowledge_bucket_visible;

  with expected as (
    select distinct
      target.value ->> 'bucketId' as bucket_id,
      target.value ->> 'objectName' as object_name
    from pg_catalog.jsonb_array_elements(expected_deleted_objects) target(value)
  ), remaining as (
    select expected.bucket_id, expected.object_name
    from expected
    where (expected.bucket_id = 'case-files' and not case_bucket_visible)
      or (expected.bucket_id = 'chapter-task-files' and not task_bucket_visible)
      or (expected.bucket_id = 'member-form-files' and not form_bucket_visible)
      or (expected.bucket_id = 'organization-knowledge' and not knowledge_bucket_visible)
      or exists (
        select 1
        from storage.objects o
        where o.bucket_id = expected.bucket_id
          and o.name = expected.object_name
      )
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'bucketId', remaining.bucket_id,
    'objectName', remaining.object_name
  ) order by remaining.bucket_id, remaining.object_name), '[]'::jsonb)
  into expected_objects_remaining
  from remaining;

  select pg_catalog.count(*) into case_stale from public.member_case_files f
  where f.removal_requested_at is null
    and (
      f.cleanup_requested_at is not null
      or (f.created_at < pg_catalog.now() - interval '24 hours' and (
        not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        or (f.confirmed_at is null and f.cleanup_requested_at is null and exists (
          select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name
            and o.created_at < pg_catalog.now() - interval '1 hour'))
      ))
    );
  select pg_catalog.count(*) into evidence_stale from public.member_evidence_log_files f
  where f.removal_requested_at is null
    and (
      f.cleanup_requested_at is not null
      or (f.created_at < pg_catalog.now() - interval '24 hours' and (
        not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        or (f.confirmed_at is null and f.cleanup_requested_at is null and exists (
          select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name
            and o.created_at < pg_catalog.now() - interval '1 hour'))
      ))
    );
  select pg_catalog.count(*) into task_stale from public.chapter_task_files f
  where f.removal_requested_at is null
    and (
      f.cleanup_requested_at is not null
      or (f.created_at < pg_catalog.now() - interval '24 hours' and (
        not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        or (f.confirmed_at is null and f.cleanup_requested_at is null and exists (
          select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name
            and o.created_at < pg_catalog.now() - interval '1 hour'))
      ))
    );

  if case_bucket_visible then
    with claimed_case_candidates as (
      select f.id
      from public.member_case_files f
      join storage.objects o
        on o.bucket_id = f.bucket_id and o.name = f.object_name
      where f.confirmed_at is null and f.cleanup_requested_at is null
        and f.removal_requested_at is null
        and f.created_at < pg_catalog.now() - interval '24 hours'
        and o.created_at < pg_catalog.now() - interval '1 hour'
      order by f.created_at, f.id
      for update of f skip locked
      limit object_cap
    ), claimed_case_pending as (
      update public.member_case_files f
      set cleanup_requested_at = coalesce(f.cleanup_requested_at, now())
      from claimed_case_candidates candidate
      where f.id = candidate.id and f.confirmed_at is null
        and f.cleanup_requested_at is null
        and f.removal_requested_at is null
      returning f.id
    )
    select pg_catalog.count(*) into case_claimed from claimed_case_pending;

    delete from public.member_case_files f
    where f.removal_requested_at is null
      and (
        f.cleanup_requested_at is not null
        or f.created_at < now() - interval '24 hours'
      )
      and not exists (select 1 from storage.objects o
        where o.bucket_id = f.bucket_id and o.name = f.object_name);
    get diagnostics case_removed = row_count;

    with retired_case_removal_candidates as (
      select f.id, f.removal_id, f.removal_requested_by
      from public.member_case_files f
      where f.removal_requested_at is not null
        and f.removal_id is not null
        and f.removal_requested_by is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'
        and not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
      order by f.removal_requested_at, f.id
      for update of f skip locked
      limit 500
    ), recorded_case_removal_receipts as (
      insert into private.attachment_removal_receipts
        (file_kind, file_id, removal_id, requested_by)
      select 'member_case', candidate.id, candidate.removal_id, candidate.removal_requested_by
      from retired_case_removal_candidates candidate
      on conflict (file_kind, file_id, removal_id, requested_by) do update
        set deleted_at = excluded.deleted_at
      returning file_id
    ), retired_case_removals as (
      delete from public.member_case_files f
      using retired_case_removal_candidates candidate, recorded_case_removal_receipts receipt
      where f.id = candidate.id and receipt.file_id = candidate.id
      returning f.id
    )
    select pg_catalog.count(*) into case_removal_retired from retired_case_removals;

    with claimed_evidence_candidates as (
      select f.id
      from public.member_evidence_log_files f
      join storage.objects o
        on o.bucket_id = f.bucket_id and o.name = f.object_name
      where f.confirmed_at is null and f.cleanup_requested_at is null
        and f.removal_requested_at is null
        and f.created_at < pg_catalog.now() - interval '24 hours'
        and o.created_at < pg_catalog.now() - interval '1 hour'
      order by f.created_at, f.id
      for update of f skip locked
      limit greatest(object_cap - case_claimed, 0)
    ), claimed_evidence_pending as (
      update public.member_evidence_log_files f
      set cleanup_requested_at = coalesce(f.cleanup_requested_at, pg_catalog.now())
      from claimed_evidence_candidates candidate
      where f.id = candidate.id and f.confirmed_at is null
        and f.cleanup_requested_at is null
        and f.removal_requested_at is null
      returning f.id
    )
    select pg_catalog.count(*) into evidence_claimed from claimed_evidence_pending;

    delete from public.member_evidence_log_files f
    where f.removal_requested_at is null
      and (
        f.cleanup_requested_at is not null
        or f.created_at < pg_catalog.now() - interval '24 hours'
      )
      and not exists (select 1 from storage.objects o
        where o.bucket_id = f.bucket_id and o.name = f.object_name);
    get diagnostics evidence_removed = row_count;

    -- Only its owner can remove a pay and proof file, so the receipt names them.
    with retired_evidence_removal_candidates as (
      select f.id, coalesce(f.removal_id, f.id) as removal_id, f.user_id
      from public.member_evidence_log_files f
      where f.removal_requested_at is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'
        and not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
      order by f.removal_requested_at, f.id
      for update of f skip locked
      limit 500
    ), recorded_evidence_removal_receipts as (
      insert into private.attachment_removal_receipts
        (file_kind, file_id, removal_id, requested_by)
      select 'evidence_log', candidate.id, candidate.removal_id, candidate.user_id
      from retired_evidence_removal_candidates candidate
      on conflict (file_kind, file_id, removal_id, requested_by) do update
        set deleted_at = excluded.deleted_at
      returning file_id
    ), retired_evidence_removals as (
      delete from public.member_evidence_log_files f
      using retired_evidence_removal_candidates candidate, recorded_evidence_removal_receipts receipt
      where f.id = candidate.id and receipt.file_id = candidate.id
      returning f.id
    )
    select pg_catalog.count(*) into evidence_removal_retired from retired_evidence_removals;
  end if;

  if task_bucket_visible then
    with claimed_task_candidates as (
      select f.id
      from public.chapter_task_files f
      join storage.objects o
        on o.bucket_id = f.bucket_id and o.name = f.object_name
      where f.confirmed_at is null and f.cleanup_requested_at is null
        and f.removal_requested_at is null
        and f.created_at < pg_catalog.now() - interval '24 hours'
        and o.created_at < pg_catalog.now() - interval '1 hour'
      order by f.created_at, f.id
      for update of f skip locked
      limit greatest(object_cap - case_claimed - evidence_claimed, 0)
    ), claimed_task_pending as (
      update public.chapter_task_files f
      set cleanup_requested_at = coalesce(f.cleanup_requested_at, pg_catalog.now())
      from claimed_task_candidates candidate
      where f.id = candidate.id and f.confirmed_at is null
        and f.cleanup_requested_at is null
        and f.removal_requested_at is null
      returning f.id
    )
    select pg_catalog.count(*) into task_claimed from claimed_task_pending;

    delete from public.chapter_task_files f
    where f.archived_at is null and f.removal_requested_at is null
      and (
        f.cleanup_requested_at is not null
        or f.created_at < pg_catalog.now() - interval '24 hours'
      )
      and not exists (select 1 from storage.objects o
        where o.bucket_id = f.bucket_id and o.name = f.object_name);
    get diagnostics task_removed = row_count;

    with retired_task_removal_candidates as (
      select f.id, f.removal_id, f.removal_requested_by
      from public.chapter_task_files f
      where f.removal_requested_at is not null
        and f.removal_id is not null
        and f.removal_requested_by is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'
        and not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
      order by f.removal_requested_at, f.id
      for update of f skip locked
      limit 500
    ), recorded_task_removal_receipts as (
      insert into private.attachment_removal_receipts
        (file_kind, file_id, removal_id, requested_by)
      select 'chapter_task', candidate.id, candidate.removal_id, candidate.removal_requested_by
      from retired_task_removal_candidates candidate
      on conflict (file_kind, file_id, removal_id, requested_by) do update
        set deleted_at = excluded.deleted_at
      returning file_id
    ), retired_task_removals as (
      delete from public.chapter_task_files f
      using retired_task_removal_candidates candidate, recorded_task_removal_receipts receipt
      where f.id = candidate.id and receipt.file_id = candidate.id
      returning f.task_id, f.chapter_id, f.removal_requested_by, f.filename
    ), removal_activity as (
      insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, from_value)
      select retired.task_id, retired.chapter_id, retired.removal_requested_by,
        'file_removed', retired.filename
      from retired_task_removals retired
      returning 1
    )
    select pg_catalog.count(*) into task_removal_retired from retired_task_removals;
  end if;

  with candidates as (
    select o.bucket_id, o.name as object_name, o.created_at
    from storage.objects o
    where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      and (
        (o.created_at < pg_catalog.now() - interval '1 hour' and (
          (o.bucket_id = 'case-files'
            and not exists (select 1 from public.member_case_files f where f.bucket_id = o.bucket_id and f.object_name = o.name)
            and not exists (select 1 from public.member_evidence_log_files ef where ef.bucket_id = o.bucket_id and ef.object_name = o.name))
          or (o.bucket_id = 'chapter-task-files' and not exists (
            select 1 from public.chapter_task_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'member-form-files' and not exists (
            select 1 from public.member_form_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'organization-knowledge' and not exists (
            select 1 from public.organization_knowledge_files f
            where f.storage_path = o.name and f.storage_path <> 'pending'))
        ))
        or (private.private_upload_registration_expired(o.bucket_id, o.name, pg_catalog.now())
          and not exists (select 1 from private.private_upload_inspection_attempts a
            where a.object_id = o.id and a.completed_at is null and a.expires_at > pg_catalog.now()))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_evidence_log_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_evidence_log_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
      )
  )
  select pg_catalog.count(*) into object_delete_total from candidates;

  select pg_catalog.count(*) into removal_object_total
  from storage.objects o
  where (o.bucket_id = 'case-files' and exists (
      select 1 from public.member_case_files f
      where f.bucket_id = o.bucket_id and f.object_name = o.name
        and f.removal_requested_at is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
    or (o.bucket_id = 'case-files' and exists (
      select 1 from public.member_evidence_log_files f
      where f.bucket_id = o.bucket_id and f.object_name = o.name
        and f.removal_requested_at is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
    or (o.bucket_id = 'chapter-task-files' and exists (
      select 1 from public.chapter_task_files f
      where f.bucket_id = o.bucket_id and f.object_name = o.name
        and f.removal_requested_at is not null
        and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'));

  select pg_catalog.count(*) into orphan_total
  from storage.objects o
  where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
    and o.created_at < pg_catalog.now() - interval '1 hour'
    and (
      (o.bucket_id = 'case-files'
        and not exists (select 1 from public.member_case_files f where f.bucket_id = o.bucket_id and f.object_name = o.name)
        and not exists (select 1 from public.member_evidence_log_files ef where ef.bucket_id = o.bucket_id and ef.object_name = o.name))
      or (o.bucket_id = 'chapter-task-files' and not exists (
        select 1 from public.chapter_task_files f
        where f.bucket_id = o.bucket_id and f.object_name = o.name))
      or (o.bucket_id = 'member-form-files' and not exists (
        select 1 from public.member_form_files f
        where f.bucket_id = o.bucket_id and f.object_name = o.name))
      or (o.bucket_id = 'organization-knowledge' and not exists (
        select 1 from public.organization_knowledge_files f
        where f.storage_path = o.name and f.storage_path <> 'pending'))
    );

  with candidates as (
    select o.bucket_id, o.name as object_name, o.created_at
    from storage.objects o
    where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      and (
        (o.created_at < pg_catalog.now() - interval '1 hour' and (
          (o.bucket_id = 'case-files'
            and not exists (select 1 from public.member_case_files f where f.bucket_id = o.bucket_id and f.object_name = o.name)
            and not exists (select 1 from public.member_evidence_log_files ef where ef.bucket_id = o.bucket_id and ef.object_name = o.name))
          or (o.bucket_id = 'chapter-task-files' and not exists (
            select 1 from public.chapter_task_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'member-form-files' and not exists (
            select 1 from public.member_form_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'organization-knowledge' and not exists (
            select 1 from public.organization_knowledge_files f
            where f.storage_path = o.name and f.storage_path <> 'pending'))
        ))
        or (private.private_upload_registration_expired(o.bucket_id, o.name, pg_catalog.now())
          and not exists (select 1 from private.private_upload_inspection_attempts a
            where a.object_id = o.id and a.completed_at is null and a.expires_at > pg_catalog.now()))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_evidence_log_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_evidence_log_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < pg_catalog.now() - interval '15 minutes'))
      )
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'bucketId', page.bucket_id, 'objectName', page.object_name
  ) order by page.created_at, page.bucket_id, page.object_name), '[]'::jsonb)
  into object_deletes
  from (
    select * from candidates
    order by created_at, bucket_id, object_name
    limit object_cap
  ) page;

  return pg_catalog.jsonb_build_object(
    'staleRowsRemoved', case_removed + task_removed + evidence_removed,
    'pendingRowsClaimed', case_claimed + task_claimed + evidence_claimed,
    'removalRowsRetired', case_removal_retired + task_removal_retired + evidence_removal_retired,
    'removalObjectTotal', removal_object_total,
    'staleRowsSkippedBlind',
      (case when case_bucket_visible then 0 else case_stale + evidence_stale end)
      + (case when task_bucket_visible then 0 else task_stale end),
    'objectDeletes', object_deletes,
    'expectedObjectsRemaining', expected_objects_remaining,
    'objectDeleteTotal', object_delete_total,
    'orphanObjects', '[]'::jsonb,
    'orphanTotal', orphan_total,
    'ranAt', pg_catalog.now());
end;
end;
$function$;

create or replace function public.request_member_evidence_log_file_removal(p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  file_row public.member_evidence_log_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or not private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log') then
    raise exception 'pay and proof log off' using errcode = '42501';
  end if;
  select * into file_row from public.member_evidence_log_files
  where id = p_file_id and user_id = caller and organization_id = org
  for update;
  if file_row.id is null then
    -- The sweep already finished this removal; asking again changes nothing.
    if exists (
      select 1 from private.attachment_removal_receipts r
      where r.file_kind = 'evidence_log' and r.file_id = p_file_id and r.requested_by = caller
    ) then
      return pg_catalog.jsonb_build_object('removed', true, 'id', p_file_id);
    end if;
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  update public.member_evidence_log_files
     set removal_requested_at = coalesce(removal_requested_at, pg_catalog.now()),
         removal_id = coalesce(removal_id, extensions.gen_random_uuid()),
         cleanup_requested_at = case when confirmed_at is null then coalesce(cleanup_requested_at, pg_catalog.now()) else cleanup_requested_at end
   where id = file_row.id;
  return pg_catalog.jsonb_build_object('removed', true, 'id', file_row.id);
end;
end;
$function$;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;

commit;
