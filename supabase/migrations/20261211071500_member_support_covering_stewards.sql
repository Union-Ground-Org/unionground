-- Member support covering stewards.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.to_regprocedure('public.get_member_support_workspace(text)') is null
    or pg_catalog.to_regprocedure('public.list_member_accommodation_history(uuid)') is null then
    raise exception 'support worn-hat and status-history prerequisites are required' using errcode = '55000';
  end if;
  -- #13805 (20261211060000) adds the notified count this read returns.
  if not exists (select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.member_emergency_checklists'::regclass and a.attname = 'stewards_notified' and not a.attisdropped) then
    raise exception 'emergency alert notified-count prerequisite is required' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_support_workspace()'::regprocedure)) <> 'cf9e84448a9aace9671019b62d79b111' then
    raise exception 'unreviewed predecessor: public.get_member_support_workspace()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_support_workspace(text)'::regprocedure)) <> '7959ae8cf13eab4026ed4fcb12e86456' then
    raise exception 'unreviewed predecessor: public.get_member_support_workspace(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_member_accommodation_history(uuid)'::regprocedure)) <> '0e1ff22e0d5b2c5fb8dff857e0b7c0ad' then
    raise exception 'unreviewed predecessor: public.list_member_accommodation_history(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.member_support_pair_allowed(uuid,uuid)'::regprocedure)) <> 'd380f7d5cd3196d71f6eb0eaeb8cbf7a' then
    raise exception 'unreviewed predecessor: private.member_support_pair_allowed(uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.transition_member_accommodation_request(uuid,text,text,uuid)'::regprocedure)) <> 'f8016f81f6d91af44f1072c1a2a4e8c2' then
    raise exception 'unreviewed predecessor: public.transition_member_accommodation_request(uuid,text,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.require_sensitive_envelopes()'::regprocedure)) <> '21566aeaa2a3b2cd0a807b3c7f266c08' then
    raise exception 'unreviewed predecessor: private.require_sensitive_envelopes()' using errcode = '55000';
  end if;
end;
$preflight$;

-- A held officer role never supplies individual support-record authority.
-- The existing reader resolves chapter, unit, committee and group coverage.
create function private.member_support_covers_member(p_organization_id uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_organization_id = private.member_support_selected_organization()
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member((select auth.uid()), p_member)
    -- #14011 r1: the staff second factor in THIS session, as the replaced
    -- has_organization_role gate required; a key session elsewhere on the
    -- account (which steward_reader_second_factor accepts) is not enough.
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$;
revoke all on function private.member_support_covers_member(uuid,uuid) from public, anon, authenticated, service_role;

create function private.member_support_record_readable(p_organization_id uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_organization_id = private.member_support_selected_organization()
    and ((p_member = (select auth.uid())) or private.member_support_covers_member(p_organization_id, p_member))
$function$;
revoke all on function private.member_support_record_readable(uuid,uuid) from public, anon, authenticated, service_role;

-- Table read policies run as the caller and must answer false, never raise,
-- so they use the organization resolution the earlier policies used.
create function private.member_support_policy_covers(p_organization_id uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select (select auth.uid()) is not null
    and p_organization_id = (select private.current_member_organization())
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member((select auth.uid()), p_member)
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$;
revoke all on function private.member_support_policy_covers(uuid,uuid) from public, anon, service_role;
grant execute on function private.member_support_policy_covers(uuid,uuid) to authenticated;

-- The table boundary also guards sealed-envelope hydration. Restrictive MFA
-- and full-session policies remain in place. Non-alerted notes stay owner-only.
alter policy member_accommodation_requests_authorized_read on public.member_accommodation_requests
  using (organization_id = (select private.current_member_organization())
    and (member_user_id = (select auth.uid()) or private.member_support_policy_covers(organization_id, member_user_id)));
alter policy member_hr_contacts_authorized_read on public.member_hr_contacts
  using (organization_id = (select private.current_member_organization())
    and (member_user_id = (select auth.uid()) or private.member_support_policy_covers(organization_id, member_user_id)));
alter policy member_emergency_checklists_authorized_read on public.member_emergency_checklists
  using (organization_id = (select private.current_member_organization())
    and (member_user_id = (select auth.uid())
      or (status = 'alerted' and private.member_support_policy_covers(organization_id, member_user_id))));

-- Pair participants keep their shared records. A staff reader must cover the
-- mentee. Notes and goals use the same predicate as their parent pair.
create or replace function private.member_support_pair_allowed(p_pair_id uuid, p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_organization_id = private.member_support_selected_organization() and exists (
    select 1 from public.member_mentorship_pairs p
    where p.id = p_pair_id and p.organization_id = p_organization_id
      and (p.mentor_user_id = (select auth.uid()) or p.mentee_user_id = (select auth.uid())
        or private.member_support_covers_member(p_organization_id, p.mentee_user_id)))
$function$;
revoke all on function private.member_support_pair_allowed(uuid,uuid) from public, anon, authenticated, service_role;
alter policy member_mentorship_pairs_authorized_read on public.member_mentorship_pairs
  using (organization_id = (select private.current_member_organization())
    and (mentor_user_id = (select auth.uid()) or mentee_user_id = (select auth.uid())
      or private.member_support_policy_covers(organization_id, mentee_user_id)));
alter policy member_mentorship_notes_authorized_read on public.member_mentorship_notes
  using (exists (select 1 from public.member_mentorship_pairs p
    where p.id = member_mentorship_notes.pair_id and p.organization_id = member_mentorship_notes.organization_id
      and p.organization_id = (select private.current_member_organization())
      and (p.mentor_user_id = (select auth.uid()) or p.mentee_user_id = (select auth.uid())
        or private.member_support_policy_covers(p.organization_id, p.mentee_user_id))));
alter policy member_mentorship_goals_authorized_read on public.member_mentorship_goals
  using (exists (select 1 from public.member_mentorship_pairs p
    where p.id = member_mentorship_goals.pair_id and p.organization_id = member_mentorship_goals.organization_id
      and p.organization_id = (select private.current_member_organization())
      and (p.mentor_user_id = (select auth.uid()) or p.mentee_user_id = (select auth.uid())
        or private.member_support_policy_covers(p.organization_id, p.mentee_user_id))));
-- The event ledger must not disclose who has a request or its state after the
-- record itself is withheld. Staff still read organization-configuration
-- events, which name no member; a member's events need coverage of them.
alter policy member_support_events_staff_read on public.member_support_events
  using (private.has_organization_role(organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    and (member_user_id is null or private.member_support_policy_covers(organization_id, member_user_id)));
comment on policy member_accommodation_requests_authorized_read on public.member_accommodation_requests is
  '#13841 (): an accommodation request, including its sealed envelope, is read only by the member who owns it or a steward whose chapter, unit, committee or group coverage reaches that member; a held officer role is not enough.';
comment on policy member_hr_contacts_authorized_read on public.member_hr_contacts is
  '#13841 (): an HR contact record is read only by the member it concerns or a steward who covers that member; a held officer role is not enough.';
comment on policy member_emergency_checklists_authorized_read on public.member_emergency_checklists is
  '#13841 (): an emergency checklist is read by its member; a covering steward reads it only once it is alerted.';
comment on policy member_mentorship_pairs_authorized_read on public.member_mentorship_pairs is
  '#13841 (): a mentorship pair is read by its mentor, its mentee, or a steward who covers the mentee.';
comment on policy member_mentorship_notes_authorized_read on public.member_mentorship_notes is
  '#13841 (): mentorship notes follow their pair: mentor, mentee, or a steward who covers the mentee.';
comment on policy member_mentorship_goals_authorized_read on public.member_mentorship_goals is
  '#13841 (): mentorship goals follow their pair: mentor, mentee, or a steward who covers the mentee.';
comment on policy member_support_events_staff_read on public.member_support_events is
  '#13841 (): an event about a member is read only by support staff who also cover that member, so the ledger cannot reveal a withheld record; organization-configuration events with no member stay with support staff.';


create or replace function public.get_member_support_workspace(p_selected_hat text)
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
  return pg_catalog.jsonb_build_object(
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
          and (c.member_user_id = caller or (c.status = 'alerted' and private.member_support_covers_member(org, c.member_user_id)))))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'canReview', staff and p_selected_hat = 'steward' and private.member_support_covers_member(org, a.member_user_id),
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from public.member_accommodation_requests a
      where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id)))
    ), '[]'::jsonb),
    'accommodationSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'total', null, 'open', null, 'approved', null, 'denied', null, 'withdrawn', null) else pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id)))),
      'open', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id))) and a.status in ('submitted', 'under_review')),
      'approved', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id))) and a.status = 'approved'),
      'denied', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id))) and a.status = 'denied'),
      'withdrawn', (select pg_catalog.count(*) from public.member_accommodation_requests a where a.organization_id = org and ((not staff and a.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, a.member_user_id))) and a.status = 'withdrawn')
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
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and ((not staff and h.member_user_id = caller) or (staff and p_selected_hat = 'steward' and private.member_support_record_readable(org, h.member_user_id)))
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
          or (staff and p_selected_hat = 'steward' and private.member_support_pair_allowed(p.id, org)))
    ), '[]'::jsonb),
    -- #14011 r1: whom this steward may record an HR contact for (the members
    -- they cover); the website picker offers only these and the caller.
    'hrTargets', case when staff and p_selected_hat = 'steward' then coalesce((
      select pg_catalog.jsonb_agg(m.user_id order by m.user_id)
      from public.organization_memberships m
      where m.organization_id = org and m.status = 'active' and m.user_id <> caller
        and private.member_support_covers_member(org, m.user_id)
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
          or private.member_support_covers_member(org, m.user_id))
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
end;
$function$;

-- Old installed clients send no hat: they may still read their own records,
-- but cannot infer a worn staff identity from held roles.
create or replace function public.get_member_support_workspace()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  perform private.member_support_selected_organization();
  return public.get_member_support_workspace('member'::text);
end
$function$;


create or replace function public.transition_member_accommodation_request(
  p_request_id uuid,
  p_status text,
  p_staff_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid; org uuid; staff boolean; row_out record; prior_event record;
  prior_status text; actor_role text; reason jsonb;
  recipient_lang text; copy_row private.notification_copy;
begin
  -- #14011 r1: NOT IN is NULL for a NULL status; refuse it explicitly.
  if p_status is null or p_status not in ('under_review', 'approved', 'denied', 'withdrawn')
    or pg_catalog.char_length(coalesce(p_staff_note, '')) > 2000 then
    raise exception 'invalid accommodation transition' using errcode = '22023';
  end if;
  -- #13840 (pick 6): a recorded denial carries a written reason the member
  -- reads. Through write_sensitive_content a written reason is the sealed
  -- "[encrypted]" marker; an empty or blank note is refused here.
  if p_status = 'denied' and pg_catalog.btrim(coalesce(p_staff_note, '')) = '' then
    raise exception 'accommodation denial needs a reason' using errcode = '22023';
  end if;
  -- The member notice below writes into the account case graph, so the graph
  -- gate comes before any table is read (only the table-free refusals above
  -- precede it).
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  org := private.member_support_selected_organization();
  -- Authorize before idempotency replay as well as before the update.
  select private.member_support_covers_member(org, r.member_user_id) into staff
  from public.member_accommodation_requests r where r.id = p_request_id and r.organization_id = org;
  if not found or (p_status <> 'withdrawn' and staff is not true) or (p_status = 'withdrawn' and not exists (
    select 1 from public.member_accommodation_requests r
    where r.id = p_request_id and r.organization_id = org and r.member_user_id = caller)) then
    raise exception 'request not found or transition refused' using errcode = '22023';
  end if;
  if p_status <> 'withdrawn' and not staff then
    raise exception 'staff role and MFA required' using errcode = '42501';
  end if;
  -- A replayed idempotency key (a retry after a lost response) changes
  -- nothing: the request may have moved on since, and replaying the old
  -- status would leave the request and its history disagreeing. The key must
  -- be this caller's earlier change of this request in this organization;
  -- any other use of it is refused. A genuine replay answers the request as
  -- it stands now.
  select e.actor_user_id, e.organization_id, e.entity_type, e.entity_id, e.event_type into prior_event
  from public.member_support_events e where e.id = p_idempotency_key;
  if found then
    if prior_event.actor_user_id is distinct from caller
      or prior_event.organization_id is distinct from org
      or prior_event.entity_type is distinct from 'accommodation_request'
      or prior_event.entity_id is distinct from p_request_id
      or prior_event.event_type is distinct from (case when p_status = 'withdrawn' then 'withdrawn' else 'transitioned' end) then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    select r.id, r.status, r.resolved_at into row_out from public.member_accommodation_requests r
    where r.id = p_request_id and r.organization_id = org;
    if row_out.id is null then raise exception 'request not found or transition refused' using errcode = '22023'; end if;
    return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'resolvedAt', row_out.resolved_at);
  end if;
  -- The row lock keeps the recorded "from" status the one this change replaced.
  select r.status into prior_status from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org
  for update;
  if p_status = 'withdrawn' then
    update public.member_accommodation_requests set
      status = 'withdrawn', resolved_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = p_request_id and organization_id = org and member_user_id = caller
      and status in ('submitted', 'under_review')
    returning id, member_user_id, status, resolved_at into row_out;
    actor_role := 'member';
  elsif staff then
    update public.member_accommodation_requests set
      status = p_status, staff_note = coalesce(p_staff_note, ''),
      resolved_at = case when p_status in ('approved', 'denied') then pg_catalog.now() else null end,
      updated_at = pg_catalog.now()
    where id = p_request_id and organization_id = org
      and status not in ('withdrawn')
    returning id, member_user_id, status, resolved_at into row_out;
    actor_role := 'steward';
  else
    raise exception 'staff role and MFA required' using errcode = '42501';
  end if;
  if row_out.id is null then raise exception 'request not found or transition refused' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, row_out.member_user_id, 'accommodation_request', row_out.id, case when p_status = 'withdrawn' then 'withdrawn' else 'transitioned' end);
  -- #13840 (pick 8, P5): each set or change is kept, in the same statement
  -- sequence as the change itself, and staff changes tell the member.
  if p_status <> 'withdrawn' then
    select r.encrypted_content -> 'staff_note' into reason
    from public.member_accommodation_requests r where r.id = row_out.id;
  end if;
  insert into private.member_accommodation_status_history (
    organization_id, request_id, from_status, to_status, actor_role, reason_envelope
  ) values (
    org, row_out.id, prior_status, row_out.status, coalesce(actor_role, 'steward'), reason
  );
  if p_status <> 'withdrawn' then
    -- The notice names the request's organization, so it opens Member
    -- support only while that organization is selected (#14023, 20261211040000).
    -- notify_member writes no organization, so the notice is written here with
    -- notify_member's copy lookup and columns. The copy takes no arguments,
    -- and a 'general' notice is never held back by the stress ledger.
    select coalesce(p.language, 'en') into recipient_lang
    from public.member_profiles p where p.id = row_out.member_user_id;
    select * into copy_row from private.notification_copy c
    where c.key = 'support.accommodation.updated' and c.lang = coalesce(recipient_lang, 'en');
    if copy_row.key is null then
      select * into copy_row from private.notification_copy c
      where c.key = 'support.accommodation.updated' and c.lang = 'en';
    end if;
    if copy_row.key is null then
      raise exception 'unknown notification copy key: %', 'support.accommodation.updated';
    end if;
    insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
    values (row_out.member_user_id, copy_row.title, copy_row.body, 'general', 'support.accommodation.updated',
      private.current_member_chapter(), org);
  end if;
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'resolvedAt', row_out.resolved_at);
end
$function$;

create or replace function public.list_member_accommodation_history(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); owner uuid;
begin
  perform private.member_pin_require_full_session();
  select r.member_user_id into owner from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org;
  if caller is null or owner is null or (owner <> caller and not private.member_support_covers_member(org, owner)) then
    raise exception 'request not found' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fromStatus', h.from_status,
      'toStatus', h.to_status,
      'role', h.actor_role,
      'changedAt', h.changed_at,
      'hasReason', h.reason_envelope is not null
    ) order by h.position)
    from private.member_accommodation_status_history h
    where h.request_id = p_request_id and h.organization_id = org
  ), '[]'::jsonb);
end
$function$;

create or replace function public.resolve_member_emergency_checklist(
  p_checklist_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.record_member_hr_contact(p_member_user_id uuid, p_channel text, p_purpose text, p_disposition text, p_note text, p_occurred_at timestamp with time zone, p_follow_up_on date, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); target uuid := coalesce(p_member_user_id, caller); row_out record;
begin
  -- #14011 r1: a coverage refusal says so, not "role and MFA".
  if target <> caller and not private.member_support_covers_member(org, target) then raise exception 'member not covered by this steward' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_memberships m where m.organization_id = org and m.user_id = target and m.status = 'active') then raise exception 'member not found' using errcode = '22023'; end if;
  if p_channel not in ('email', 'phone', 'meeting', 'letter', 'portal', 'other')
    or p_disposition not in ('planned', 'attempted', 'reached', 'follow_up_due', 'resolved')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 240
    or pg_catalog.char_length(coalesce(p_note, '')) > 4000
    or (p_disposition = 'follow_up_due' and p_follow_up_on is null) then
    raise exception 'invalid HR contact' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_hr_contacts used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = target) then
    p_idempotency_key := private.scoped_operation_key('hr-contact', org::text || ':' || target::text, p_idempotency_key, org, null);
  end if;

  insert into public.member_hr_contacts (
    id, organization_id, member_user_id, actor_user_id, channel, purpose,
    disposition, note, occurred_at, follow_up_on
  ) values (
    p_idempotency_key, org, target, caller, p_channel, pg_catalog.btrim(p_purpose),
    p_disposition, coalesce(p_note, ''), coalesce(p_occurred_at, pg_catalog.now()), p_follow_up_on
  ) on conflict (id) do nothing
  returning id, disposition, occurred_at into row_out;
  if row_out.id is null then
    select id, disposition, occurred_at into row_out from public.member_hr_contacts
    where id = p_idempotency_key and organization_id = org and member_user_id = target;
  end if;
  if row_out.id is null then raise exception 'idempotency key belongs to another contact' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, target, 'hr_contact', row_out.id, 'created');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'disposition', row_out.disposition, 'occurredAt', row_out.occurred_at);
end;
end;
$function$;


-- #13840 looked up the staff role an outcome was recorded in; only a covering
-- steward records one now, so the lookup has no caller and is retired.
drop function private.member_support_actor_role(uuid);
delete from private.account_lifecycle_trigger_review
where kind = 'function' and schema_name = 'private' and object_name like 'member_support_actor_role(%';

-- #14011 (final 2): the sealed-content trigger admits a staff-note change only
-- from the stewards the transition itself authorizes (covering stewards); it
-- required an organization staff role, which refused a chapter-only covering
-- steward's denial reason. Every other branch is unchanged.
create or replace function private.require_sensitive_envelopes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  source jsonb := '{}'::jsonb; operation text; allowed text[] := array[]::text[];
  maintenance boolean := session_user in ('postgres','supabase_admin')
    and current_setting('role') in ('none','postgres','supabase_admin')
    and current_setting('app.sensitive_maintenance',true) = 'on';
  fields text[]; field_name text; envelope jsonb; value text; previous jsonb;
begin
  if maintenance then
    source := coalesce(nullif(current_setting('app.sensitive_envelopes',true),'')::jsonb,'{}'::jsonb);
  else
    select t.envelopes, t.operation into source, operation from private.sensitive_write_tickets t
      where t.id = nullif(current_setting('app.sensitive_ticket',true),'')::uuid
      and t.actor = (select auth.uid()) and t.expires_at > clock_timestamp();
  end if;
  fields := case tg_table_name
    when 'casework_retaliation_patterns' then array['subject_label']
    when 'member_accommodation_requests' then array['description','staff_note']
    when 'casework_retaliation_reports' then array['management_person','protected_activity','adverse_action','requested_support','withdrawal_reason']
  end;
  -- Only the audited maintenance channel can bypass per-operation tickets.
  if maintenance then allowed := fields;
  elsif tg_table_name = 'casework_retaliation_patterns' and tg_op = 'INSERT'
    and operation = 'casework_scan_retaliation_patterns'
    and private.member_has_chapter_role(to_jsonb(new)->>'chapter_id', array['coordinator','advisor','admin','vp']) then
    select jsonb_build_object('subject_label',g->'label') into source
      from jsonb_array_elements(source->'groups') g where g->>'id' = new.id::text;
    allowed := array['subject_label'];
  elsif tg_table_name = 'member_accommodation_requests' then
    if tg_op = 'INSERT' and operation = 'create_member_accommodation_request'
      and (to_jsonb(new)->>'member_user_id')::uuid = (select auth.uid()) then allowed := array['description'];
    elsif tg_op = 'UPDATE' and operation = 'transition_member_accommodation_request'
      and new.status <> 'withdrawn' and old.status <> 'withdrawn' then
      -- #14011 (final 2): the reason may be written by exactly the stewards the
      -- transition authorizes, those who cover the request's member.
      if private.member_support_covers_member(new.organization_id, new.member_user_id) then allowed := array['staff_note']; end if;
    end if;
  elsif tg_table_name = 'casework_retaliation_reports' then
    if tg_op = 'INSERT' and operation = 'casework_submit_retaliation_report'
      and (to_jsonb(new)->>'reporter_user_id')::uuid = (select auth.uid()) then
      allowed := array['management_person','protected_activity','adverse_action','requested_support'];
    elsif tg_op = 'UPDATE' and operation = 'casework_withdraw_retaliation_report'
      and new.status = 'withdrawn' and old.status <> 'withdrawn'
      and (to_jsonb(new)->>'reporter_user_id')::uuid = (select auth.uid()) then allowed := array['withdrawal_reason']; end if;
  end if;
  previous := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  if tg_op = 'UPDATE' and (new.id <> old.id or new.organization_id <> old.organization_id) then
    raise exception 'sensitive-data-identity-immutable' using errcode = '22023';
  end if;
  -- Metadata is writable only through this transaction's envelope channel.
  if tg_op = 'UPDATE' then new.encrypted_content := old.encrypted_content;
  else new.encrypted_content := '{}'::jsonb; end if;
  foreach field_name in array fields loop
    value := to_jsonb(new)->>field_name;
    envelope := source->field_name;
    if not (field_name = any(allowed)) then
      -- Ignore surplus ciphertext on a no-op field, including a member's
      -- withdrawal, but reject any actual plaintext/marker change.
      if coalesce(value,'') is distinct from coalesce(previous->>field_name,'') then
        raise exception 'sensitive-data-encryption-required' using errcode = '22023';
      end if;
      continue;
    end if;
    if envelope is not null then
      if value is distinct from '[encrypted]'
        or envelope->>'organization' is distinct from new.organization_id::text
        or envelope->>'record' is distinct from new.id::text
        or envelope->>'field' is distinct from field_name
        or envelope->>'purpose' is distinct from tg_table_name
        or envelope->>'schema' is distinct from '1'
        or jsonb_typeof(envelope->'payload') is distinct from 'object'
        or jsonb_typeof(envelope->'wrappedKey') is distinct from 'object'
        or coalesce(envelope->>'keyVersion','') !~ '^[a-zA-Z0-9_-]{1,64}$'
        or coalesce(envelope->>'dataVersion','') !~ '^[0-9a-f-]{36}$'
      then raise exception 'sensitive-data-envelope-required' using errcode = '22023'; end if;
      new.encrypted_content := new.encrypted_content || jsonb_build_object(field_name, envelope);
    elsif coalesce(value, '') <> '' and (tg_op = 'INSERT' or value is distinct from previous->>field_name) then
      raise exception 'sensitive-data-encryption-required' using errcode = '22023';
    elsif coalesce(value, '') = '' and value is distinct from previous->>field_name then
      new.encrypted_content := new.encrypted_content - field_name;
    end if;
  end loop;
  return new;
end
$$;

-- Keep both overloads signed-in only, including hosted default grants.
revoke all on function public.get_member_support_workspace() from public, anon, service_role;
revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;
grant execute on function public.get_member_support_workspace() to authenticated;
grant execute on function public.get_member_support_workspace(text) to authenticated;

-- Refresh reviewed lifecycle paths after their authority changes; no account
-- deletion or export disposition is changed by this migration.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (schema_name = 'private' and object_name ~ '^(member_support_covers_member|member_support_record_readable|member_support_policy_covers|member_support_pair_allowed|require_sensitive_envelopes)\(')
  or (schema_name = 'public' and object_name ~ '^(get_member_support_workspace|transition_member_accommodation_request|list_member_accommodation_history|resolve_member_emergency_checklist|record_member_hr_contact)\(')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
-- The sealed-content trigger no longer reaches private.member_support_is_staff,
-- so its review row follows the surface: refreshed while a trigger still reaches
-- it, removed once none does.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and object_name like 'member\_support\_is\_staff(%'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
delete from private.account_lifecycle_trigger_review r
where r.kind = 'function' and r.schema_name = 'private' and r.object_name like 'member\_support\_is\_staff(%'
  and not exists (select 1 from private.account_lifecycle_trigger_surface() s
    where (s.kind, s.schema_name, s.table_name, s.object_name) = (r.kind, r.schema_name, r.table_name, r.object_name));
notify pgrst, 'reload schema';
commit;
