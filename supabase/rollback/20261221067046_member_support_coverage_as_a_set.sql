-- Undo of 20261221067046 (#16040): the workspace read asks for each member of
-- the union again, and the set function goes. No row is touched.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_member_support_workspace(text)')) is distinct from '9bc719db4c1fc39bb410e410bb940080' then
    raise exception 'unreviewed successor: public.get_member_support_workspace(text)' using errcode = '55000';
  end if;
end;
$preflight$;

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
  -- The same active roster feeds HR targets and mentorship. Run the full
  -- session, membership and steward-scope predicate once per person in this
  -- snapshot. Include the caller in the check: owning a request lets them
  -- read it, but only actual coverage can make canReview true.
  return (
  with covered as materialized (
    select m.user_id
    from public.organization_memberships m
    where staff and p_selected_hat = 'steward'
      and m.organization_id = org and m.status = 'active'
      and private.member_support_covers_member(org, m.user_id)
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
$function$;

revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;
grant execute on function public.get_member_support_workspace(text) to authenticated;
drop function private.member_support_covered_members(uuid);
notify pgrst, 'reload schema';
commit;
