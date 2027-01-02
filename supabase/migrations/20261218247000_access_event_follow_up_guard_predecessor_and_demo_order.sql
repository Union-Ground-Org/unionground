-- #14989 (BUG-UNIONGROUND-ACCESS-EVENT-WRITER-PREDECESSOR-GUARD-AND-DEMO-ORDER-20261220),
-- gate notes r1o1/r2o2 and r1o2/r2o1 on #14983 (20261218237000, record #14895).
--
-- 1. The restatement of public.record_member_access_event in 20261218237000
--    had no predecessor check, unlike 20261218232000, so a concurrent rewrite
--    of the function could have been replaced silently. This restatement first
--    checks that the live body is exactly the one 20261218237000 wrote (its
--    pg_get_functiondef md5, the bodyMd5 in scripts/db-contract.json) and
--    stops with 55000 'unreviewed predecessor' otherwise.
-- 2. 20261218237000 moved the ten-minute updated_case follow-up guard ahead of
--    every refusal, which also put it ahead of #14734's shared demo persona
--    practice answer: a shared SAMPLE staff persona with a matching own entry
--    from the last ten minutes got {ok, id} instead of
--    {ok, id: null, practice: true}. The guard now skips a shared demo
--    persona, which goes on through the same refusals to the practice answer,
--    as it did under 20261218232000. Nothing else changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.to_regprocedure('private.is_shared_demo_persona_user(uuid)') is null then
    raise exception 'shared demo persona predicate is missing' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure)) is distinct from '3eae379e28b027c4f9d167b6ef2cf24b' then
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
    where e.organization_id = org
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
    from public.member_role_chapters rc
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
  -- #14734: a shared SAMPLE demo persona's case entry stays in the visit, as
  -- the website's desks already keep it. The checks above still ran; answer
  -- as recorded and write nothing (no entry, no tenant audit row), so the
  -- shared account's history gains nothing and a released phone build, which
  -- opens a case only after its entry answers, still opens the seeded case.
  if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then
    return pg_catalog.jsonb_build_object('ok', true, 'id', null, 'organizationId', org, 'practice', true);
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

notify pgrst, 'reload schema';
commit;
