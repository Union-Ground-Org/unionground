-- #15912 (BUG-UNIONGROUND-CASE-HISTORY-NAMES-AN-OFFICE-FROM-ANOTHER-UNION-20261224).
-- Somebody can still read a case of a union in which they no longer hold a
-- role: access given to that case stands, and the member and they now share
-- another union in which they hold an office. The entry in the member's access
-- history then named that other office. Who may read the case was right.
--
-- public.record_member_access_event names such a reader 'case_access'. The
-- order before it is unchanged: the highest role in the case's own union, then
-- the assigned Steward. Whoever was refused is still refused.
-- public.list_my_access_history gives such an entry the neutral "staff" where
-- it gave the role, and a new key "byCaseAccess", so a phone build from before
-- this file never shows the raw word. Every other entry reads as before.
-- One check of public.member_access_events takes the new word.
--
-- Applies after member_file_openings_leave_an_entry (#15959), which changes the
-- same check. Entries written before stay as they are: nothing stored says
-- which of them name an office of another union.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- The reviewed text, or this file's own list and check, which its undo leaves
-- standing where entries of the new kind exist. Anybody else's text stops it.
do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.record_member_access_event(uuid,uuid,text,text,text)')))
      = any (array['3a4b138f9ec6c66095a7e9ebb77576fd'])) is not true then
    raise exception 'unreviewed function: public.record_member_access_event' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_my_access_history(integer)')))
      = any (array['856f6e170388bf722348145eb39ee36e', 'bae16dfd4dbeb2dbca9ef7c06923b17d'])) is not true then
    raise exception 'unreviewed function: public.list_my_access_history' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) = any (array['705b26ccbd1f7d046983a02e205ec7eb', 'f1e8e98c06bcfd862bb165f3de43737d']) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.member_access_events'::regclass and con.conname = 'member_access_events_actor_role_bounded') is not true then
    raise exception 'unreviewed constraint: member_access_events_actor_role_bounded' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table public.member_access_events
  drop constraint member_access_events_actor_role_bounded,
  add constraint member_access_events_actor_role_bounded check (
    actor_role in ('steward', 'coordinator', 'advisor', 'admin', 'vp', 'member', 'case_access'));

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
      -- #15912: whoever else reads it from there, on access given to this case
      -- or because the member is theirs in that other union, is named as
      -- somebody with access to the case. A case of no union takes the open one.
      role := coalesce(private.member_access_actor_role(target.organization_id, caller),
        case when target.organization_id is not null and target.steward_user_id = caller then 'steward' end,
        case when private.member_access_actor_role(org, caller) is null then null
          when target.organization_id is null then private.member_access_actor_role(org, caller)
          else 'case_access' end);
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

CREATE OR REPLACE FUNCTION public.list_my_access_history(p_range_days integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  caller uuid := (select auth.uid());
  cutoff timestamptz;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_range_days is not null and p_range_days not in (30, 90, 365) then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  cutoff := case
    when p_range_days is null then null
    else pg_catalog.now() - (p_range_days || ' days')::interval
  end;
  return coalesce((
    select pg_catalog.jsonb_agg(row_to_json(feed) order by feed."occurredAt" desc)
    from (
      select
        e.id::text as id,
        e.organization_id as "organizationId",
        e.subject_user_id as "subjectUserId",
        -- #15912: a phone build that does not know "case_access" yet must never
        -- show the word, so such an entry carries "staff", as the role changes
        -- below do, and says what it is in "byCaseAccess".
        case when e.actor_role = 'case_access'
          then coalesce(nullif(split_part(pg_catalog.btrim(p.full_name), ' ', 1), ''), 'staff')
          else split_part(coalesce(p.full_name, e.actor_role), ' ', 1) end as "actorLabel",
        case when e.actor_role = 'case_access' then 'staff' else e.actor_role end as "actorRole",
        e.action,
        e.entity_type as "entityType",
        e.entity_id as "entityId",
        e.occurred_at as "occurredAt",
        false as "actorIsSelf",
        e.actor_role = 'case_access' as "byCaseAccess"
      from public.member_access_events e
      left join public.member_profiles p on p.id = e.actor_user_id
      where e.organization_id = org
        and e.subject_user_id = caller
        and (cutoff is null or e.occurred_at >= cutoff)
      union all
      select
        a.id::text as id,
        a.organization_id as "organizationId",
        caller as "subjectUserId",
        split_part(coalesce(p.full_name, 'staff'), ' ', 1) as "actorLabel",
        'staff'::text as "actorRole",
        case
          when a.event_type = 'organization_role_granted' then 'granted_role'
          else 'revoked_role'
        end as action,
        'role_grant'::text as "entityType",
        null::text as "entityId",
        a.created_at as "occurredAt",
        coalesce(a.actor_user_id = caller, false) as "actorIsSelf",
        false as "byCaseAccess"
      from public.organization_audit_events a
      left join public.member_profiles p on p.id = a.actor_user_id
      where a.organization_id = org
        and a.event_type in ('organization_role_granted', 'organization_role_revoked')
        and a.metadata ->> 'userId' = caller::text
        and (cutoff is null or a.created_at >= cutoff)
      union all
      -- Chapter-role grants and revocations (public.set_member_chapter_role),
      -- limited to chapters of the selected organization; entityId names the
      -- chapter so the scope is explicit.
      select
        r.id::text as id,
        org as "organizationId",
        caller as "subjectUserId",
        split_part(coalesce(p.full_name, 'staff'), ' ', 1) as "actorLabel",
        'staff'::text as "actorRole",
        case
          when r.action = 'grant_role' then 'granted_role'
          else 'revoked_role'
        end as action,
        'role_grant'::text as "entityType",
        r.detail ->> 'chapterId' as "entityId",
        r.created_at as "occurredAt",
        coalesce(r.actor = caller, false) as "actorIsSelf",
        false as "byCaseAccess"
      from public.member_admin_audit r
      join public.chapters c on c.id = r.detail ->> 'chapterId'
      left join public.member_profiles p on p.id = r.actor
      where r.target_user = caller
        and r.action in ('grant_role', 'revoke_role')
        and c.organization_id = org
        and (cutoff is null or r.created_at >= cutoff)
    ) feed
  ), '[]'::jsonb);
end;
$function$;

notify pgrst, 'reload schema';
commit;
