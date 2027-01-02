-- #13805: an urgent steward alert says whether anyone was notified.
-- The steward request notice reaches only the chapter stewards who cover the
-- member (#9307), so an alert can find nobody and still read as sent. The
-- notice trigger now counts the people it really notified, the alert stores
-- that count on the checklist and returns it, and an alert that reached
-- nobody can be sent again instead of standing as a sent alert.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Fail before any write if Main changed under this migration.
do $c972_preflight$
declare predecessor record;
begin
  for predecessor in select * from (values
      ('public.alert_member_emergency_steward(text,integer[],text,uuid)', 'db1ae6e6b238627d7c3d2535b9b76ff6', '67e8b7ecd7367e2eb609a2ebc8b8bf58'),
      ('private.notify_stewards_of_request()', 'a08297582174c453df78b91b528b5d7a', '5be68291e5e09bec123bbb0da9add792'),
      ('public.get_member_support_workspace()', 'fd2591e8a011525571c0985cf0e2ae5d', '8ed8cb7c76af937cfc63c4465fc2e12c')
    ) expected(signature, source_md5, definition_md5)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(predecessor.signature)
        and pg_catalog.md5(p.prosrc) = predecessor.source_md5
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) = predecessor.definition_md5
    ) then
      raise exception 'unreviewed predecessor: %', predecessor.signature using errcode = '55000';
    end if;
  end loop;
  if exists (
    select 1 from private.account_lifecycle_trigger_review
    where kind = 'function' and schema_name = 'private' and table_name = ''
      and object_name = 'notify_stewards_of_request()' and definition_hash is distinct from '5be68291e5e09bec123bbb0da9add792'
  ) then
    raise exception 'stale trigger receipt: private.notify_stewards_of_request()' using errcode = '55000';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.member_emergency_checklists'::regclass
      and a.attname = 'stewards_notified' and not a.attisdropped
  ) then
    raise exception 'member_emergency_checklists.stewards_notified already exists' using errcode = '55000';
  end if;
end;
$c972_preflight$;

-- How many people the checklist's latest urgent alert notified. Null: the
-- checklist was never alerted, or was alerted before this count existed.
alter table public.member_emergency_checklists
  add column stewards_notified integer,
  add constraint member_emergency_checklists_stewards_notified_bounded
    check (stewards_notified is null or stewards_notified >= 0);

comment on column public.member_emergency_checklists.stewards_notified is
  '#13805: people notified by the latest urgent steward alert (0 = nobody could be notified); null before the first alert or for an alert sent before the count existed.';

CREATE OR REPLACE FUNCTION private.notify_stewards_of_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  req_chapter text;
  r record;
  notified integer := 0;
begin
  -- #13805: the writer of the request reads how many people this notice
  -- reached from this transaction-local count. It stays 0 when the notice
  -- fails, because the failure rolls back the block that raised it.
  perform pg_catalog.set_config('union_ground.steward_request_notified', '0', true);
  begin
    select p.chapter_id into req_chapter
    from public.member_profiles p where p.id = new.user_id;

    for r in
      -- #8311: the request's chapter stewards, not legacy role rows.
      select steward.steward_id as user_id
      from private.member_stewards_for_chapter(req_chapter) steward
      where steward.steward_id <> new.user_id
        and private.steward_reader_covers_member(steward.steward_id, new.user_id)
    loop
      perform private.notify_member(r.user_id, 'steward.request.new', '{}'::jsonb, 'cases');
      -- private.notify_member writes no 'cases' notice for a stress-test
      -- account, so that recipient is not counted as notified.
      if not exists (select 1 from private.member_stress_ledger l where l.user_id = r.user_id) then
        notified := notified + 1;
      end if;
    end loop;
    perform pg_catalog.set_config('union_ground.steward_request_notified', notified::text, true);
  exception
    when query_canceled then
      raise warning 'notify_stewards_of_request cancelled for request %', new.id;
    when others then
      raise warning 'notify_stewards_of_request failed for request %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
end;
$function$;

update private.account_lifecycle_trigger_review
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notify_stewards_of_request()'::regprocedure))
 where kind = 'function' and schema_name = 'private' and table_name = ''
   and object_name = 'notify_stewards_of_request()';

CREATE OR REPLACE FUNCTION public.alert_member_emergency_steward(p_scenario text, p_completed_steps integer[], p_notes text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  row_out record;
  request_key uuid := p_idempotency_key;
  steward_request_id uuid;
  prior_status text;
  prior_notified integer;
  notified integer;
  recent_alerts integer;
  -- Five first-alert notifications per rolling hour per member per
  -- organization. Three documented scenarios can each open once, plus a
  -- small allowance for a genuine re-alert after resolution, while a burst
  -- of new urgent pings is refused. Coalesced repeats of an unresolved
  -- (organization, member, scenario) alert do not consume this budget.
  emergency_alert_hour_limit constant integer := 5;
begin
  if p_scenario not in ('disciplinary_meeting', 'pre_discipline_response', 'unsafe_work')
    or coalesce(pg_catalog.cardinality(p_completed_steps), 0) > 16
    or exists (select 1 from pg_catalog.unnest(coalesce(p_completed_steps, '{}')) step where step not between 0 and 3)
    or pg_catalog.char_length(coalesce(p_notes, '')) > 4000 then
    raise exception 'invalid emergency alert' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('emergency-steward-alert', org::text || ':' || caller::text, p_idempotency_key, org, caller);
  end if;

  if exists (select 1 from public.member_support_events used
    where used.id=request_key and used.organization_id=org and used.member_user_id=caller) then
    -- Authorized legacy receipts used the request ID for both identities.
    steward_request_id := request_key;
  else
    steward_request_id := private.scoped_operation_key('emergency-steward-request', org::text || ':' || caller::text, request_key, org, caller);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'emergency-steward-alert:' || org::text || ':' || caller::text || ':' || p_scenario,
      509
    )
  );

  select checklist.status, checklist.stewards_notified
    into prior_status, prior_notified
  from public.member_emergency_checklists checklist
  where checklist.organization_id = org
    and checklist.member_user_id = caller
    and checklist.scenario = p_scenario
  for update;

  insert into public.member_emergency_checklists (
    organization_id, member_user_id, scenario, status, completed_steps, notes, alerted_at
  ) values (org, caller, p_scenario, 'alerted', coalesce(p_completed_steps, '{}')::smallint[], coalesce(p_notes, ''), pg_catalog.now())
  on conflict (organization_id, member_user_id, scenario) do update set
    status = 'alerted', completed_steps = excluded.completed_steps, notes = excluded.notes,
    -- #13805: a coalesced repeat keeps its alert's time; every new attempt
    -- (a resolved, draft or unreached checklist sent again) takes this one,
    -- so its answer is never older than the state it replaces.
    alerted_at = case
      when prior_status is not distinct from 'alerted' and coalesce(prior_notified, 0) <> 0
        then coalesce(public.member_emergency_checklists.alerted_at, pg_catalog.now())
      else pg_catalog.now()
    end,
    resolved_at = null, updated_at = pg_catalog.now()
  returning id, alerted_at into row_out;

  -- #13805: only an open alert that notified someone is coalesced. One that
  -- reached nobody, or one sent before the count existed, is sent again, so
  -- the member gets a definite answer.
  if prior_status is distinct from 'alerted' or coalesce(prior_notified, 0) = 0 then
    select count(*)::integer
      into recent_alerts
    from public.member_support_events events
    where events.organization_id = org
      and events.member_user_id = caller
      and events.entity_type = 'emergency_checklist'
      and events.event_type = 'alerted'
      and events.occurred_at > pg_catalog.now() - interval '1 hour';
    if recent_alerts >= emergency_alert_hour_limit then
      raise exception 'emergency steward alert rate limited' using errcode = '22023';
    end if;

    if exists (
      select 1
      from public.member_support_events used
      where used.id = p_idempotency_key
        and (used.organization_id, used.member_user_id, used.entity_type, used.entity_id, used.event_type)
          is distinct from (org, caller, 'emergency_checklist', row_out.id, 'alerted')
    ) then
      raise exception 'emergency steward alert key already used' using errcode = '22023';
    end if;

    -- The request's notice trigger sets this count; a request that already
    -- existed fires no notice and leaves it empty, which counts as nobody.
    perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);
    insert into public.member_steward_requests (id, user_id, lesson_id)
    values (steward_request_id, caller, null)
    on conflict (id) do nothing;
    notified := coalesce(nullif(pg_catalog.current_setting('union_ground.steward_request_notified', true), '')::integer, 0);
    perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);

    update public.member_emergency_checklists checklist
       set stewards_notified = notified
     where checklist.id = row_out.id;
    perform private.member_support_record_event(p_idempotency_key, org, caller, 'emergency_checklist', row_out.id, 'alerted');
  else
    notified := prior_notified;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', row_out.id, 'status', 'alerted', 'alertedAt', row_out.alerted_at,
    'stewardsNotified', notified
  );
end;
end;
$function$;

-- The member's own reads carry the count, so a reloaded page says the same as
-- the alert's answer. The zero-argument read is the one app builds already
-- installed on phones call; it is its newest definition
-- (20261113112000_selected_chapter_own_organization_only.sql) with one field
-- added to the checklist object.
CREATE OR REPLACE FUNCTION public.get_member_support_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  staff boolean := private.member_support_is_staff(org);
begin
  return pg_catalog.jsonb_build_object(
    'state', 'ready',
    'organizationId', org,
    'staff', staff,
    'emergencyChecklists', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'memberUserId', c.member_user_id,
        'memberLabel', private.member_support_member_label(c.member_user_id),
        'scenario', c.scenario, 'status', c.status,
        'completedSteps', c.completed_steps, 'notes', c.notes,
        'alertedAt', c.alerted_at, 'resolvedAt', c.resolved_at, 'updatedAt', c.updated_at,
        -- #13805: how many people the latest urgent alert notified.
        'stewardsNotified', c.stewards_notified
      ) order by c.updated_at desc)
      from public.member_emergency_checklists c
      where c.organization_id = org
        and (c.member_user_id = caller or (staff and c.status = 'alerted'))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from public.member_accommodation_requests a
      where a.organization_id = org and (a.member_user_id = caller or staff)
    ), '[]'::jsonb),
    'accommodationSummary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff)),
      'open', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status in ('submitted', 'under_review')),
      'approved', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'approved'),
      'denied', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'denied'),
      'withdrawn', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'withdrawn')
    ),
    'hrDirectory', (
      select pg_catalog.jsonb_build_object(
        'id', d.organization_id, 'name', d.name, 'title', d.title,
        'department', d.department, 'email', d.email, 'phone', d.phone,
        'hours', d.hours, 'notes', d.notes, 'enabled', d.enabled
      ) from public.organization_hr_directory d
      where d.organization_id = org and d.enabled
    ),
    'hrContacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'memberUserId', h.member_user_id,
        'memberLabel', private.member_support_member_label(h.member_user_id),
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and (h.member_user_id = caller or staff)
    ), '[]'::jsonb),
    'onboardingProgram', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'title', s.title, 'description', s.description,
        'position', s.position, 'active', s.active
      ) order by s.position, s.id)
      from public.organization_onboarding_steps s
      where s.organization_id = org and (s.active or staff)
    ), '[]'::jsonb),
    'onboardingPlan', (
      select pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id, 'status', p.status,
        'completedStepIds', p.completed_step_ids, 'startedAt', p.started_at,
        'completedAt', p.completed_at,
        'assignedByLabel', private.member_support_member_label(p.assigned_by)
      ) from public.member_onboarding_plans p
      where p.organization_id = org and p.member_user_id = caller
    ),
    'onboardingRoster', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id,
        'memberLabel', private.member_support_member_label(p.member_user_id),
        'status', p.status, 'completedStepIds', p.completed_step_ids,
        'startedAt', p.started_at, 'completedAt', p.completed_at
      ) order by p.updated_at desc)
      from public.member_onboarding_plans p where p.organization_id = org
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipPairs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'mentorUserId', p.mentor_user_id, 'menteeUserId', p.mentee_user_id,
        'mentorLabel', private.member_support_member_label(p.mentor_user_id),
        'menteeLabel', private.member_support_member_label(p.mentee_user_id),
        'status', p.status, 'startedOn', p.started_on, 'endedOn', p.ended_on,
        'outcome', p.outcome,
        'goals', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', g.id, 'title', g.title, 'completed', g.completed,
          'completedAt', g.completed_at
        ) order by g.created_at) from public.member_mentorship_goals g where g.pair_id = p.id), '[]'::jsonb),
        'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', n.id, 'authorLabel', private.member_support_member_label(n.author_user_id),
          'body', n.body, 'createdAt', n.created_at
        ) order by n.created_at desc) from public.member_mentorship_notes n where n.pair_id = p.id), '[]'::jsonb)
      ) order by p.updated_at desc)
      from public.member_mentorship_pairs p
      where p.organization_id = org
        and (p.mentor_user_id = caller or p.mentee_user_id = caller or staff)
    ), '[]'::jsonb),
    'mentorshipDirectory', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', m.user_id, 'label', private.member_support_member_label(m.user_id),
        'chapterId', own_chapter.id
      ) order by private.member_support_member_label(m.user_id), m.user_id)
      from public.organization_memberships m
      join public.member_profiles p on p.id = m.user_id
      -- #8368: the selected chapter only when it belongs to this organization.
      left join public.chapters own_chapter
        on own_chapter.id = p.chapter_id and own_chapter.organization_id = org
      where m.organization_id = org and m.status = 'active'
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
end;
$function$;

-- CREATE OR REPLACE keeps the read's authenticated-only ACL. Renew an existing
-- reviewed account-lifecycle receipt; never add a receipt.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = 'public.get_member_support_workspace()'::regprocedure
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

-- The worn-hat read (#13791, 20261210200000), which the website and the apps'
-- shared adapter call, carries the same field. It is that migration's
-- definition, re-copied from its newest text, with the one field added.
do $c972_worn_hat_preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.get_member_support_workspace(text)')
      and pg_catalog.md5(p.prosrc) = '9ffa16d7bd7d6b16667bbaf616cfa3e7'
      and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) = 'c909f6112e5c52643ecf66a79dbc78b8'
  ) then
    raise exception 'unreviewed predecessor: public.get_member_support_workspace(text)' using errcode = '55000';
  end if;
end;
$c972_worn_hat_preflight$;

CREATE OR REPLACE FUNCTION public.get_member_support_workspace(p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  if p_selected_hat is null
     or p_selected_hat not in ('member', 'steward', 'coordinator', 'advisor', 'admin', 'vp') then
    raise exception 'invalid hat' using errcode = '22023';
  end if;

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  -- #13791: the worn hat, not a held role, decides what staff rows leave.
  staff boolean := p_selected_hat <> 'member'
    and private.has_organization_role(org, array[p_selected_hat]);
begin
  return pg_catalog.jsonb_build_object(
    'state', 'ready',
    'organizationId', org,
    'staff', staff,
    'emergencyChecklists', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'memberUserId', c.member_user_id,
        'memberLabel', private.member_support_member_label(c.member_user_id),
        'scenario', c.scenario, 'status', c.status,
        'completedSteps', c.completed_steps, 'notes', c.notes,
        'alertedAt', c.alerted_at, 'resolvedAt', c.resolved_at, 'updatedAt', c.updated_at,
        -- #13805: how many people the latest urgent alert notified.
        'stewardsNotified', c.stewards_notified
      ) order by c.updated_at desc)
      from public.member_emergency_checklists c
      where c.organization_id = org
        and (c.member_user_id = caller or (staff and c.status = 'alerted'))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from public.member_accommodation_requests a
      where a.organization_id = org and (a.member_user_id = caller or staff)
    ), '[]'::jsonb),
    'accommodationSummary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff)),
      'open', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status in ('submitted', 'under_review')),
      'approved', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'approved'),
      'denied', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'denied'),
      'withdrawn', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and (a.member_user_id = caller or staff) and a.status = 'withdrawn')
    ),
    'hrDirectory', (
      select pg_catalog.jsonb_build_object(
        'id', d.organization_id, 'name', d.name, 'title', d.title,
        'department', d.department, 'email', d.email, 'phone', d.phone,
        'hours', d.hours, 'notes', d.notes, 'enabled', d.enabled
      ) from public.organization_hr_directory d
      where d.organization_id = org and d.enabled
    ),
    -- #13808: staff learn that a contact exists but is switched off, so a
    -- save from the apps keeps it off; members learn nothing of it.
    'hrDirectoryHidden', staff and exists (
      select 1 from public.organization_hr_directory d
      where d.organization_id = org and not d.enabled
    ),
    'hrContacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'memberUserId', h.member_user_id,
        'memberLabel', private.member_support_member_label(h.member_user_id),
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and (h.member_user_id = caller or staff)
    ), '[]'::jsonb),
    'onboardingProgram', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'title', s.title, 'description', s.description,
        'position', s.position, 'active', s.active
      ) order by s.position, s.id)
      from public.organization_onboarding_steps s
      where s.organization_id = org and (s.active or staff)
    ), '[]'::jsonb),
    'onboardingPlan', (
      select pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id, 'status', p.status,
        'completedStepIds', p.completed_step_ids, 'startedAt', p.started_at,
        'completedAt', p.completed_at,
        'assignedByLabel', private.member_support_member_label(p.assigned_by)
      ) from public.member_onboarding_plans p
      where p.organization_id = org and p.member_user_id = caller
    ),
    'onboardingRoster', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id,
        'memberLabel', private.member_support_member_label(p.member_user_id),
        'status', p.status, 'completedStepIds', p.completed_step_ids,
        'startedAt', p.started_at, 'completedAt', p.completed_at
      ) order by p.updated_at desc)
      from public.member_onboarding_plans p where p.organization_id = org
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipPairs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'mentorUserId', p.mentor_user_id, 'menteeUserId', p.mentee_user_id,
        'mentorLabel', private.member_support_member_label(p.mentor_user_id),
        'menteeLabel', private.member_support_member_label(p.mentee_user_id),
        'status', p.status, 'startedOn', p.started_on, 'endedOn', p.ended_on,
        'outcome', p.outcome,
        'goals', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', g.id, 'title', g.title, 'completed', g.completed,
          'completedAt', g.completed_at
        ) order by g.created_at) from public.member_mentorship_goals g where g.pair_id = p.id), '[]'::jsonb),
        'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', n.id, 'authorLabel', private.member_support_member_label(n.author_user_id),
          'body', n.body, 'createdAt', n.created_at
        ) order by n.created_at desc) from public.member_mentorship_notes n where n.pair_id = p.id), '[]'::jsonb)
      ) order by p.updated_at desc)
      from public.member_mentorship_pairs p
      where p.organization_id = org
        and (p.mentor_user_id = caller or p.mentee_user_id = caller or staff)
    ), '[]'::jsonb),
    'mentorshipDirectory', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', m.user_id, 'label', private.member_support_member_label(m.user_id),
        'chapterId', own_chapter.id
      ) order by private.member_support_member_label(m.user_id), m.user_id)
      from public.organization_memberships m
      join public.member_profiles p on p.id = m.user_id
      -- #8368: the selected chapter only when it belongs to this organization.
      left join public.chapters own_chapter
        on own_chapter.id = p.chapter_id and own_chapter.organization_id = org
      where m.organization_id = org and m.status = 'active'
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
end;
$function$;

-- CREATE OR REPLACE keeps the read's authenticated-only ACL and its comment.
-- Renew an existing reviewed account-lifecycle receipt; never add a receipt.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = 'public.get_member_support_workspace(text)'::regprocedure
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
