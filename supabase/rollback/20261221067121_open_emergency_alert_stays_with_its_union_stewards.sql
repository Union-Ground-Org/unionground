-- Rollback for 20261221067121_open_emergency_alert_stays_with_its_union_stewards.sql (#16029).
-- Restores the exact predecessor policy, functions, table shape, manifest, and trigger review state.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- Restore the predecessor read policy before dropping the new policy helper and column.
alter policy member_emergency_checklists_authorized_read on public.member_emergency_checklists
  using (organization_id = (select private.current_member_organization())
    and (member_user_id = (select auth.uid())
      or (status = 'alerted' and private.member_support_policy_covers(organization_id, member_user_id))));
comment on policy member_emergency_checklists_authorized_read on public.member_emergency_checklists is
  '#13841: an emergency checklist is read by its member; a covering steward reads it only once it is alerted.';

-- Restore exact predecessor function bodies.
-- === private.member_support_covers_member(uuid,uuid) ===
CREATE OR REPLACE FUNCTION private.member_support_covers_member(p_organization_id uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_organization_id = private.member_support_selected_organization()
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member((select auth.uid()), p_member)
    -- #14011 r1: the staff second factor in THIS session, as the replaced
    -- has_organization_role gate required; a key session elsewhere on the
    -- account (which steward_reader_second_factor accepts) is not enough.
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$
;

-- === private.member_support_policy_covers(uuid,uuid) ===
CREATE OR REPLACE FUNCTION private.member_support_policy_covers(p_organization_id uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_organization_id = (select private.current_member_organization())
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member((select auth.uid()), p_member)
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$
;

-- === private.member_support_covered_members(uuid) ===
CREATE OR REPLACE FUNCTION private.member_support_covered_members(p_organization_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as materialized (
    -- Every test that depends on the caller alone, made once. tenant_id is
    -- null for a caller whose own chapter belongs to no organization.
    select (select auth.uid()) as id, home.organization_id as tenant_id,
      home.organization_id is not null
        and exists (select 1 from public.member_chapter_memberships own
          where own.user_id = profile.id and own.chapter_id = home.id and own.status = 'active')
        and exists (select 1 from public.organizations o
          where o.id = home.organization_id and o.status = 'active')
        and exists (select 1 from public.organization_memberships om
          where om.organization_id = home.organization_id and om.user_id = profile.id and om.status = 'active')
        and private.steward_reader_second_factor(profile.id, home.organization_id) as reads_tenant,
      home.organization_id is not null
        and exists (select 1 from public.organization_role_grants grant_row
          where grant_row.organization_id = home.organization_id and grant_row.user_id = profile.id
            and grant_row.role = 'steward') as holds_grant
    from public.member_profiles profile
    left join public.chapters home on home.id = profile.chapter_id
    where profile.id = (select auth.uid())
      and p_organization_id = private.member_support_selected_organization()
      and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
  ), candidates as materialized (
    select membership.user_id, profile.chapter_id, home.organization_id as tenant_id
    from public.organization_memberships membership
    join public.member_profiles profile on profile.id = membership.user_id
    join public.chapters home on home.id = profile.chapter_id
    where membership.organization_id = p_organization_id and membership.status = 'active'
  ), scopes as materialized (
    select scope.chapter_id, scope.unit_id, scope.committee_id, scope.legacy_chapter_coverage
    from caller
    cross join lateral private.steward_assignment_scopes(caller.id, null) scope
    join public.chapters chapter on chapter.id = scope.chapter_id and chapter.organization_id = caller.tenant_id
    where caller.reads_tenant and scope.role = 'steward'
  ), anchors as materialized (
    select anchor.chapter_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.id) anchor
    where caller.reads_tenant and anchor.organization_id = caller.tenant_id
  ), whole_chapters as materialized (
    -- Chapters read in full: everybody whose own chapter this is.
    select scopes.chapter_id from scopes cross join caller
    where caller.holds_grant and scopes.legacy_chapter_coverage
    union
    select anchors.chapter_id from anchors
    union
    select held.chapter_id
    from caller
    join public.member_role_chapters held on held.user_id = caller.id and held.role = 'steward'
    join public.member_chapter_memberships own
      on own.user_id = held.user_id and own.chapter_id = held.chapter_id and own.status = 'active'
    where caller.reads_tenant
      and not exists (select 1 from scopes
        where scopes.chapter_id = held.chapter_id and not scopes.legacy_chapter_coverage)
  ), live_scopes as materialized (
    select scopes.*, unit.organization_id as unit_organization_id, coalesce(unit.is_default, false) as unit_is_default,
      unit.id is not null as unit_stands,
      committee.id is not null as committee_sits
    from scopes
    cross join caller
    left join private.chapter_units unit on unit.id = scopes.unit_id and unit.chapter_id = scopes.chapter_id
    left join private.chapter_committees committee on committee.id = scopes.committee_id
      and committee.chapter_id = scopes.chapter_id
      and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
      and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
    where caller.holds_grant or exists (select 1 from public.member_chapter_memberships own
      where own.user_id = caller.id and own.chapter_id = scopes.chapter_id and own.status = 'active')
  ), reached as (
    -- Members of a chapter an assignment names, whichever chapter is their own.
    select member.user_id
    from live_scopes scope
    join public.member_chapter_memberships member on member.chapter_id = scope.chapter_id and member.status = 'active'
    where scope.legacy_chapter_coverage
      or (scope.unit_stands and (
        exists (select 1 from private.chapter_unit_members placed
          where placed.unit_id = scope.unit_id and placed.chapter_id = scope.chapter_id and placed.user_id = member.user_id)
        -- The default unit holds whoever has no unit in the chapter.
        or (scope.unit_is_default
          and exists (select 1 from public.organization_memberships om
            where om.organization_id = scope.unit_organization_id and om.user_id = member.user_id and om.status = 'active')
          and not exists (select 1 from private.chapter_unit_members placed
            where placed.user_id = member.user_id and placed.chapter_id = scope.chapter_id))))
      or (scope.committee_sits and exists (select 1 from private.chapter_committee_members sitting
        where sitting.committee_id = scope.committee_id and sitting.chapter_id = scope.chapter_id
          and sitting.user_id = member.user_id))
    union
    select member.user_id
    from anchors
    join public.member_chapter_memberships member on member.chapter_id = anchors.chapter_id and member.status = 'active'
  )
  select candidate.user_id
  from caller
  join candidates candidate on candidate.tenant_id = caller.tenant_id
  where caller.reads_tenant
    and (candidate.chapter_id in (select whole_chapters.chapter_id from whole_chapters)
      or (candidate.user_id in (select reached.user_id from reached)
        and exists (select 1 from public.organization_memberships om
          where om.organization_id = caller.tenant_id and om.user_id = candidate.user_id and om.status = 'active')))
  union
  -- A chapter outside every organization is read by a caller from outside one.
  select candidate.user_id
  from caller
  join candidates candidate on candidate.tenant_id is null
  where caller.tenant_id is null
    and exists (select 1 from public.member_roles held
      where held.user_id = caller.id and held.role = 'steward'
        and (held.chapter_id is null or exists (
          select 1 from public.member_role_chapters mapped
          join public.member_chapter_memberships own
            on own.user_id = mapped.user_id and own.chapter_id = mapped.chapter_id and own.status = 'active'
          where mapped.user_id = held.user_id and mapped.role = 'steward' and mapped.chapter_id = candidate.chapter_id)))
    and private.steward_reader_second_factor(caller.id, null);
$function$
;

-- === private.notify_stewards_of_request() ===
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
      select distinct coalesce(private.steward_away_recipient(req_chapter,steward.steward_id,new.user_id),
        steward.steward_id) as user_id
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
$function$
;

-- === public.alert_member_emergency_steward(text,integer[],text,uuid) ===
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
$function$
;

-- === public.get_member_support_workspace(text) ===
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
    and (private.has_organization_role(org, array[p_selected_hat])
      or (p_selected_hat = 'steward' and exists (
        select 1 from public.member_role_chapters rc
        join public.chapters c on c.id = rc.chapter_id and c.organization_id = org
        join public.member_chapter_memberships cm
          on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
        where rc.user_id = caller and rc.role = 'steward')
        and (not private.staff_mfa_required(org) or private.has_second_factor(caller))));
  floor_size integer := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25));
begin
  -- The same people feed HR targets and mentorship: everyone this Steward
  -- covers, worked out once as a set (#16040). The caller is in it only when
  -- they cover themselves: owning a request lets them read it, but only actual
  -- coverage can make canReview true.
  return (
  with covered as materialized (
    select m.user_id
    from private.member_support_covered_members(org) m(user_id)
    where staff and p_selected_hat = 'steward'
  ), readable_requests as materialized (
    select a.id, a.member_user_id, a.request_type, a.description, a.status, a.staff_note,
           a.submitted_at, a.resolved_at, a.updated_at
    from public.member_accommodation_requests a
    where a.organization_id = org
      and ((not staff and a.member_user_id = caller)
        or (staff and p_selected_hat = 'steward' and
          (a.member_user_id = caller or a.member_user_id in (select user_id from covered))))
  )
  select pg_catalog.jsonb_build_object(
    'state', 'ready',
    'organizationId', org,
    'staff', staff,
    'configurationStaff', private.has_organization_role(org, array[p_selected_hat]),
    'supportAccess', pg_catalog.jsonb_build_object(
      'mode', case when not staff then 'member' when p_selected_hat = 'steward' then 'steward' else 'totals' end,
      'hasCoveringSteward', case when not staff then exists (
        select 1 from (
          select g.user_id from public.organization_role_grants g where g.organization_id = org and g.role = 'steward'
          union
          select r.user_id from public.member_role_chapters r
          join public.chapters c on c.id = r.chapter_id and c.organization_id = org
          where r.role = 'steward') candidate
        where private.steward_reader_covers_member(candidate.user_id, caller)) end),
    'supportSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'floor', floor_size,
      'accommodations', (select case when pg_catalog.count(distinct a.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_accommodation_requests a where a.organization_id = org),
      'hrContacts', (select case when pg_catalog.count(distinct h.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_hr_contacts h where h.organization_id = org),
      'emergencyAlerts', (select case when pg_catalog.count(distinct c.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_emergency_checklists c where c.organization_id = org and c.status = 'alerted')) end,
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
        and ((not staff and c.member_user_id = caller) or (staff and p_selected_hat = 'steward'
          and (c.member_user_id = caller or (c.status = 'alerted' and c.member_user_id in (select user_id from covered)))))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'canReview', staff and p_selected_hat = 'steward' and a.member_user_id in (select user_id from covered),
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from readable_requests a
    ), '[]'::jsonb),
    'accommodationSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'total', null, 'open', null, 'approved', null, 'denied', null, 'withdrawn', null) else (
      select pg_catalog.jsonb_build_object(
        'total', pg_catalog.count(*),
        'open', pg_catalog.count(*) filter (where a.status in ('submitted', 'under_review')),
        'approved', pg_catalog.count(*) filter (where a.status = 'approved'),
        'denied', pg_catalog.count(*) filter (where a.status = 'denied'),
        'withdrawn', pg_catalog.count(*) filter (where a.status = 'withdrawn')
      ) from readable_requests a
    ) end,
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
    'hrDirectoryHidden', private.has_organization_role(org, array[p_selected_hat]) and exists (
      select 1 from public.organization_hr_directory d
      where d.organization_id = org and not d.enabled
    ),
    'hrContacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'memberUserId', h.member_user_id,
        'memberLabel', private.member_support_member_label(h.member_user_id),
        'writtenByMe', p_selected_hat = 'member' and h.organization_id = org
          and h.member_user_id = caller and coalesce(h.actor_user_id = caller, false),
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and ((not staff and h.member_user_id = caller) or (staff and p_selected_hat = 'steward' and
        (h.member_user_id = caller or h.member_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    'onboardingProgram', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'title', s.title, 'description', s.description,
        'position', s.position, 'active', s.active
      ) order by s.position, s.id)
      from public.organization_onboarding_steps s
      where s.organization_id = org and (s.active or private.has_organization_role(org, array[p_selected_hat]))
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
    'onboardingRoster', case when private.has_organization_role(org, array[p_selected_hat]) then coalesce((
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
        and ((not staff and (p.mentor_user_id = caller or p.mentee_user_id = caller))
          or (staff and p_selected_hat = 'steward' and
            (p.mentor_user_id = caller or p.mentee_user_id = caller
              or p.mentee_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    -- #14011 r1: whom this steward may record an HR contact for (the members
    -- they cover); the website picker offers only these and the caller.
    'hrTargets', case when staff and p_selected_hat = 'steward' then coalesce((
      select pg_catalog.jsonb_agg(m.user_id order by m.user_id)
      from covered m where m.user_id <> caller
    ), '[]'::jsonb) else '[]'::jsonb end,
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
        -- #13948 final r8s1: under the Steward hat the roster is the caller and
        -- the members they cover, whether the steward is chapter-only or holds
        -- an organization grant; a higher held hat keeps the whole roster that
        -- pairing and onboarding setup choose from.
        and (p_selected_hat <> 'steward' or m.user_id = caller
          or m.user_id in (select user_id from covered))
    ), '[]'::jsonb) else '[]'::jsonb end
  ) || case when p_selected_hat = 'member' then pg_catalog.jsonb_build_object(
    'memberCopyAvailable', true,
    'memberUserId', caller,
    'memberDisplayName', (select p.full_name from public.member_profiles p where p.id = caller),
    'organizationName', (select o.name from public.organizations o where o.id = org)
  ) else '{}'::jsonb end);
end;
end;
$function$
;

-- === public.resolve_member_emergency_checklist(uuid,uuid) ===
CREATE OR REPLACE FUNCTION public.resolve_member_emergency_checklist(p_checklist_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- The case-graph gate comes before the declarations read anything.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  row_out record;
begin
  perform private.member_pin_require_full_session();
  update public.member_emergency_checklists checklist
  set status = 'resolved', resolved_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where checklist.id = p_checklist_id
    and checklist.organization_id = org
    and checklist.status = 'alerted'
    and (checklist.member_user_id = caller or private.member_support_covers_member(org, checklist.member_user_id))
  returning checklist.id, checklist.member_user_id, checklist.resolved_at into row_out;
  if row_out.id is null then
    raise exception 'open emergency alert not found in selected organization' using errcode = '22023';
  end if;
  perform private.member_support_record_event(
    p_idempotency_key, org, row_out.member_user_id,
    'emergency_checklist', row_out.id, 'transitioned'
  );
  return pg_catalog.jsonb_build_object(
    'id', row_out.id, 'status', 'resolved', 'resolvedAt', row_out.resolved_at
  );
end;
end;
$function$
;



revoke all on function private.member_support_covers_member(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.member_support_policy_covers(uuid, uuid) from public, anon, service_role;
grant execute on function private.member_support_policy_covers(uuid, uuid) to authenticated;
revoke all on function private.member_support_covered_members(uuid) from public, anon, authenticated, service_role;
comment on function private.member_support_covered_members(uuid) is
  '#16040: everyone the signed-in Steward covers in this organization, as a set: the same answer as private.member_support_covers_member for each active member. Change both together.';
revoke all on function private.notify_stewards_of_request() from public, anon, authenticated, service_role;
revoke all on function public.alert_member_emergency_steward(text, integer[], text, uuid) from public, anon, service_role;
grant execute on function public.alert_member_emergency_steward(text, integer[], text, uuid) to authenticated;
revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;
grant execute on function public.get_member_support_workspace(text) to authenticated;
revoke all on function public.resolve_member_emergency_checklist(uuid, uuid) from public, anon, service_role;
grant execute on function public.resolve_member_emergency_checklist(uuid, uuid) to authenticated;

-- Drop new helpers, column, and private recipients table.
drop function if exists private.member_support_policy_can_access_emergency_alert(uuid, uuid, uuid, text);
drop function if exists private.member_support_alert_retained_for_steward(uuid, uuid, uuid, uuid, text);
drop function if exists private.member_support_steward_covers_chapter(uuid, uuid, text, text);
drop function if exists private.member_support_is_steward_in_org(uuid, uuid, text);
drop function if exists private.steward_reader_covers_member_in_org(uuid, uuid, uuid);

alter table public.member_emergency_checklists drop column if exists alert_chapter_id;

drop table if exists private.member_emergency_alert_recipients;
delete from private.account_lifecycle_manifest
 where schema_name = 'private' and table_name = 'member_emergency_alert_recipients';

delete from private.account_lifecycle_trigger_review
 where (kind = 'trigger' and schema_name = 'private' and table_name = 'member_emergency_alert_recipients')
    or (kind = 'function' and schema_name = 'private' and object_name like 'steward\_reader\_covers\_member\_in\_org(%');

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private'
  and object_name ~ '^(member_support_covers_member|notify_stewards_of_request)\('
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
