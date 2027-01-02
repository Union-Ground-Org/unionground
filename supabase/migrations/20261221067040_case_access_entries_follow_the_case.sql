-- #15953 (BUG-UNIONGROUND-FORMER-MEMBERS-CASE-CANNOT-BE-OPENED-20261224).
-- The website and the phones open a member's case only after its entry stands in
-- the member's access history. For a case, public.record_member_access_event
-- asked whether the member belongs to the selected organization now and whether
-- the caller sees that member. The rules for reading a case ask neither that
-- way, so a case somebody may read could stay closed: a former member's, or one
-- of a member who has another organization open.
-- For a case it now asks one question: may this person read this case
-- (private.chapter_case_readable or private.casework_can_read). The member and
-- the organization of the entry come from the case. A case that does not exist,
-- is not the named member's or may not be read gets the flat refusal of before.
-- The actor's role is read as private.record_staff_case_update reads it, so an
-- opening and a change by one person carry one role: the highest they hold in the
-- case's union. Without one there, the assigned Steward is named as that.
-- The follow-up of an older phone build finds the entry of the change under the
-- case's union, also while the caller has another union open.
-- Unchanged: who may read a case; profile entries; the two-step sign-in; no
-- entry on one's own case; the practice answer of shared demo personas.
-- Applies after 20261221034050, whose reading rules it asks. One function; no
-- row, table or grant changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure)) is distinct from '23d9bf046314a61c1e753e278d34f567' then
    raise exception 'unreviewed predecessor: public.record_member_access_event(uuid,uuid,text,text,text)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.record_member_access_event(p_expected_organization_id uuid, p_subject_user_id uuid, p_action text, p_entity_type text, p_entity_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  caller uuid := (select auth.uid());
  selected_chapter text := private.current_member_chapter();
  role text;
  saved public.member_access_events%rowtype;
  target public.member_cases%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- #14598: a staff case write records its own updated_case entry in the
  -- write's transaction. A released phone build still sends one after the
  -- write; answer it with the entry this caller already has on record instead
  -- of a second. #14895 (r5o1 of the #14658 gate): this runs before the hat
  -- and role refusals, for a well-formed updated_case on a case only, so a
  -- write the trigger recorded is never reported back to the phone as refused.
  -- #14989: a shared demo persona skips this guard and gets #14734's practice
  -- answer below, as it did before #14895, even with an entry of its own.
  if p_action = 'updated_case'
    and p_entity_type = 'case'
    and p_subject_user_id is not null
    and p_subject_user_id is distinct from caller
    and p_entity_id is not null
    and pg_catalog.char_length(p_entity_id) between 1 and 80
    and not private.is_shared_demo_persona_user(caller)
  then
    select e.* into saved
    from public.member_access_events e
    -- #15953: the write records under the case's own union, which the caller need not have open.
    where e.organization_id in (org, (select c.organization_id from public.member_cases c
        where c.user_id = p_subject_user_id and c.id::text = p_entity_id))
      and e.subject_user_id = p_subject_user_id
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = p_entity_id
      and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    order by e.occurred_at desc
    limit 1;
    if saved.id is not null then
      return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
    end if;
  end if;
  -- #15953: an opening or a change of a case: whoever may read it is recorded.
  -- The reading rules decide, not the member's present place in the union or
  -- the chapter they have open, so a former member's case opens too. The member
  -- and the union of the entry are the case's own. A case that does not exist,
  -- is not this member's or may not be read gets the one flat refusal.
  if p_action in ('viewed_case', 'updated_case') and p_entity_type = 'case'
    and p_subject_user_id is not null and p_subject_user_id is distinct from caller
    and p_entity_id is not null and pg_catalog.char_length(p_entity_id) between 1 and 80
  then
    if p_entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select c.* into target from public.member_cases c
      where c.id = p_entity_id::uuid and c.user_id = p_subject_user_id
        and (private.chapter_case_readable(c) or private.casework_can_read(c.id));
    end if;
    if target.id is not null then
      -- The caller's role in the case's union. Without one there, the assigned
      -- Steward is named as that, never by an office held in another union.
      role := coalesce(private.member_access_actor_role(target.organization_id, caller),
        case when target.organization_id is not null and target.steward_user_id = caller then 'steward' end,
        private.member_access_actor_role(org, caller));
    end if;
    if role is null then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    -- #14734: a shared SAMPLE demo persona's case entry stays in the visit, as
    -- the website's desks already keep it. The checks above still ran; answer
    -- as recorded and write nothing (no entry, no tenant audit row), so the
    -- shared account's history gains nothing and a released phone build, which
    -- opens a case only after its entry answers, still opens the seeded case.
    if private.is_shared_demo_persona_user(caller) then
      return pg_catalog.jsonb_build_object('ok', true, 'id', null, 'organizationId', org, 'practice', true);
    end if;
    insert into public.member_access_events (
      organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
    ) values (
      coalesce(target.organization_id, org), target.user_id, caller, role, p_action, 'case', target.id::text
    )
    returning * into saved;
    -- The audit writer accepts only the session's own union.
    if saved.organization_id = private.current_mobile_staff_organization() then
      perform private.mi1_write_tenant_audit(saved.organization_id, 'member_access_recorded', pg_catalog.jsonb_build_object(
        'organizationId', saved.organization_id,
        'userId', saved.subject_user_id,
        'action', p_action,
        'entityType', 'case',
        'entityId', saved.entity_id
      ));
    end if;
    return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
  end if;
  if not (
    private.has_organization_role(
      org,
      array['steward', 'coordinator', 'advisor', 'admin', 'vp']
    )
    or (
      selected_chapter is not null
      and exists (
        select 1
        from public.chapters chapter
        where chapter.id = selected_chapter
          and chapter.organization_id = org
      )
      and private.member_has_chapter_staff_grant(
        selected_chapter,
        array['steward', 'coordinator', 'advisor', 'admin', 'vp']
      )
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_subject_user_id is null or p_subject_user_id is not distinct from caller then
    raise exception 'cannot record self access' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('viewed_profile', 'viewed_case', 'updated_profile', 'updated_case') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if p_entity_type is null or p_entity_type not in ('member', 'case') then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if (p_action in ('viewed_profile', 'updated_profile') and p_entity_type <> 'member')
    or (p_action in ('viewed_case', 'updated_case') and p_entity_type <> 'case')
    or (p_entity_id is not null and pg_catalog.char_length(p_entity_id) not between 1 and 80)
    or (p_entity_type = 'case' and p_entity_id is null)
  then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.user_id = p_subject_user_id
      and membership.status = 'active'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select hat.role into role
  from (
    select r.role
    from public.organization_role_grants r
    where r.organization_id = org
      and r.user_id = caller
    union
    select rc.role
    from private.effective_chapter_roles rc
    join public.chapters chapter
      on chapter.id = rc.chapter_id
     and chapter.organization_id = org
    join public.member_chapter_memberships m
      on m.user_id = rc.user_id
     and m.chapter_id = rc.chapter_id
     and m.status = 'active'
    where rc.user_id = caller
      and rc.chapter_id = selected_chapter
  ) hat
  where hat.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    and public.staff_can_see_user(p_subject_user_id, hat.role)
  order by case hat.role
    when 'admin' then 1
    when 'vp' then 2
    when 'coordinator' then 3
    when 'advisor' then 4
    when 'steward' then 5
    else 6
  end
  limit 1;
  if role is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, p_subject_user_id, caller, role, p_action, p_entity_type, nullif(p_entity_id, '')
  )
  returning * into saved;
  perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'userId', p_subject_user_id,
    'action', p_action,
    'entityType', p_entity_type,
    'entityId', nullif(p_entity_id, '')
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
end;
end;
$function$;

commit;
