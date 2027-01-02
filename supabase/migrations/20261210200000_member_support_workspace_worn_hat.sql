-- Member support workspace worn hat.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.to_regprocedure('public.get_member_support_workspace()') is null then
    raise exception 'public.get_member_support_workspace() is missing' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('public.get_member_support_workspace(text)') is not null then
    raise exception 'public.get_member_support_workspace(text) already exists' using errcode = '55000';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_policies p
    where p.schemaname = 'public' and p.tablename = 'organization_hr_directory'
      and p.policyname = 'organization_hr_directory_member_read' and p.cmd = 'SELECT'
      and p.qual = 'private.is_organization_member(organization_id)'
  ) then
    raise exception 'unreviewed predecessor: policy organization_hr_directory_member_read' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE FUNCTION public.get_member_support_workspace(p_selected_hat text)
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
        'alertedAt', c.alerted_at, 'resolvedAt', c.resolved_at, 'updatedAt', c.updated_at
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

-- Hosted databases grant a new public function to service_role by default
-- (20261102174600_staff_function_service_role_execute_revoke.sql); this read
-- is for signed-in callers only, as its contract entry says.
revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;
grant execute on function public.get_member_support_workspace(text) to authenticated;

comment on function public.get_member_support_workspace(text) is
  'Member support workspace for the worn hat (#13791): staff rows only when p_selected_hat is a member-support staff hat the caller holds in the selected organization; otherwise the caller''s own rows.';

-- -- (#13808): the readers show the HR contact to members only while "Show to
-- members" is on, but the table's own read rule let any member of the
-- organization select the row, notes included, whatever the switch said. A
-- member now reads it only while it is on; staff who hold a member-support
-- role (the people save_organization_hr_directory lets manage it) still can.
alter policy organization_hr_directory_member_read on public.organization_hr_directory
  using (
    private.is_organization_member(organization_id)
    and (enabled or private.has_organization_role(organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
  );
comment on policy organization_hr_directory_member_read on public.organization_hr_directory is
  'Members read the organization HR contact only while Show to members is on; staff holding a member-support role read it always (#13808).';

-- The new read is named like the reviewed zero-argument read, so the account
-- lifecycle inventory reaches it the same way; record its receipt.
insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'public'
  and object_name = 'get_member_support_workspace(p_selected_hat text)'
on conflict (kind, schema_name, table_name, object_name) do update
  set definition_hash = excluded.definition_hash;
commit;
