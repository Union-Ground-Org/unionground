-- Undo of 20261221067251_restricted_cases_and_case_assignment_answers, both parts, the later one first.
-- Part 2 (#15957, #15900).
-- The six functions go back to the text they had before it, and the two new
-- checks go with their notice texts; a notice already written keeps its words.
-- The list then no longer says who would be refused, and the screens
-- show it as they did before.
-- No row is read or written.
-- Part 1 (#16158). Puts the two functions back; the preview then names restricted cases again.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.name, ', ') into changed
  from (values
    ('private.assign_member_case_implementation', 'cb8e720cf69494d975eddf60896eaf65'),
    ('private.learning_undo_case_assignment', 'ddf0fef5f8da5374b400d6d0149ca79a'),
    ('public.list_member_case_assignment_candidates', 'a22b19a02664b0cd8e42a44033947e65'),
    ('public.list_case_steward_candidates', '8672aabb8407207027e1d524cc0dc4b8'),
    ('private.casework_reminder_owner_can_read', '1d8ce92011ee63d283968559d65b1811'),
    ('private.notify_case_assignments', '6a0648e20ec0e5aafc9c0dab03e66f64'),
    ('private.case_on_own_list', '8c67077cbd72170cdc7da09aa1cdb5d1'),
    ('private.case_assignment_refusal', '878821cb4581284663418d8a2ec87d3a')
  ) expected(name, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = expected.name and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'case assignment functions are not the ones this file replaces: %', changed using errcode = '55000';
  end if;
end;
$check$;

do $predecessor$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.member_offboarding_state(uuid,uuid)', '46fc7a5287856097a4772abf0964e339'),
    ('public.preview_member_offboarding(uuid)', '4697a2010e2366e8bdfeb65f8d708101'),
    ('private.member_offboarding_case_hidden(public.member_cases)', '40b7bad60a7ac8e8a6f632cfd398f5d7'),
    ('private.member_offboarding_case_seal(public.member_cases)', 'bd7bdaa9a5eb95f1958cc98a47e2995b')
  ) as pins(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(pin.signature)) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.assign_member_case_implementation(p_case_id uuid, p_steward uuid, p_coordinator uuid, p_expected_steward_id uuid, p_scoped boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
declare
  caller uuid := (select auth.uid());
  unchanged uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  case_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
  before_value jsonb;
  after_value jsonb;
  new_steward uuid;
  new_coordinator uuid;
begin
  if p_scoped then perform private.member_pin_require_full_session(); end if;
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  select c.* into case_row from public.member_cases c where c.id = p_case_id for update;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.coordinator_covers_case(case_row) or not private.chapter_case_staff_readable(case_row) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_scoped and case_row.steward_user_id is distinct from p_expected_steward_id then
    raise exception 'steward assignment changed' using errcode='PT409',detail='case_steward_changed';
  end if;
  -- #15854: the case's own chapter.
  case_chapter := coalesce(case_row.chapter_id,
    (select p.chapter_id from public.member_profiles p where p.id = case_row.user_id));

  -- The leave-unchanged intent is resolved against the locked row before any
  -- validation: a role the caller did not name is carried over byte-for-byte,
  -- never re-checked, never re-labelled, and never written as a null.
  new_steward := case when p_steward = unchanged then case_row.steward_user_id else p_steward end;
  new_coordinator := case when p_coordinator = unchanged then case_row.coordinator_user_id else p_coordinator end;

  -- Scope checks run only for a role that is actually being written. The
  -- stored display name follows the same three-way intent as the user id: a
  -- named person is looked up, the leave-unchanged sentinel keeps the existing
  -- label, and an explicit null clears the label with the id.
  if p_steward is not null and p_steward <> unchanged then
    select p.full_name into steward_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_steward and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = case_chapter)
      and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id);
    if not found then raise exception 'steward is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_steward = unchanged then
    steward_label := case_row.steward_name;
  else
    steward_label := null;
  end if;
  if p_coordinator is not null and p_coordinator <> unchanged then
    select p.full_name into coordinator_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_coordinator and r.role = 'coordinator'
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      and (r.chapter_id is null or r.chapter_id = case_chapter
        or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null))
      and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id);
    if not found then raise exception 'coordinator is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_coordinator = unchanged then
    coordinator_label := case_row.coordinator_name;
  else
    coordinator_label := null;
  end if;

  before_value := pg_catalog.jsonb_build_object(
    'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
    'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name
  );
  after_value := pg_catalog.jsonb_build_object(
    'stewardUserId', new_steward, 'stewardName', steward_label,
    'coordinatorUserId', new_coordinator, 'coordinatorName', coordinator_label
  );
  if before_value = after_value then return; end if;

  update public.member_cases set
    steward_user_id = new_steward, steward_name = steward_label,
    coordinator_user_id = new_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when new_steward is null and new_coordinator is null then null else now() end
  where id = p_case_id;

  actor_label := coalesce(
    (select p.full_name from public.member_profiles p where p.id = caller),
    'Staff member'
  );
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (p_case_id, caller, actor_label, before_value, after_value);

  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103: a
  -- practice reassignment can be undone while the ones set here stay.
  if private.learning_case_in_own_organization(p_case_id) then
    perform private.learning_journal_append(
      'case_assign', 'public.member_case_assignment_audit', p_case_id::text, null,
      private.learning_fingerprint(private.learning_case_assignment_state(p_case_id)), null,
      pg_catalog.jsonb_build_object('steward_user_id', case_row.steward_user_id,
        'coordinator_user_id', case_row.coordinator_user_id, 'assigned_at', case_row.assigned_at,
        'audit_floor', (select pg_catalog.max(a.id) from public.member_case_assignment_audit a where a.case_id = p_case_id)));
  end if;
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_case_assignment(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  restored_steward uuid := (p_entry -> 'before_image' ->> 'steward_user_id')::uuid;
  restored_coordinator uuid := (p_entry -> 'before_image' ->> 'coordinator_user_id')::uuid;
  case_row public.member_cases%rowtype;
  restored_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_assignment_state(target);
  elsif p_mode = 'before' then
    return pg_catalog.jsonb_build_object(
      'steward_user_id', image -> 'steward_user_id', 'coordinator_user_id', image -> 'coordinator_user_id');
  end if;

  select c.* into case_row from public.member_cases c where c.id = target;
  -- #15854: the case's own chapter.
  case_chapter := coalesce(case_row.chapter_id,
    (select p.chapter_id from public.member_profiles p where p.id = case_row.user_id));
  if p_mode = 'check' then
    -- Checks precede every apply. Newer entries in this chain may already
    -- have projected a different assignment; use that state for authority
    -- and unchanged-assignee comparisons, never the still-live assignment.
    case_row := pg_catalog.jsonb_populate_record(case_row,
      coalesce(nullif(p_entry -> 'projected_state', 'null'::jsonb), '{}'::jsonb));
    if case_row.id is null or case_row.organization_id is distinct from (p_entry ->> 'organization_id')::uuid
       or not private.mfa_satisfied() then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- Someone else changed the assignment since, even through a path no
    -- learning period journals: their decision stands.
    if exists (
      select 1 from public.member_case_assignment_audit a
      where a.case_id = target and a.id > coalesce((image ->> 'audit_floor')::bigint, 0)
        and a.actor_id is distinct from caller
    ) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    if p_entry ->> 'action_kind' = 'case_claim' then
      -- Recheck claim_member_case's current steward authority and scope.
      -- Keeping membership after losing that role is insufficient.
      if not public.member_has_role(array['steward'])
         or case_row.organization_id is distinct from private.current_member_organization()
         or not (private.has_organization_role(case_row.organization_id, array['steward'])
           or private.member_has_chapter_role(case_row.chapter_id, array['steward'])
           or private.chapter_scoped_role_allows(case_row.chapter_id, 'steward', case_row.user_id, true))
         or not private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
         or private.chapter_case_readable(case_row) is not true then
        raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
      end if;
      return null;
    end if;
    -- Today's rule for assigning this case (assign_member_case) ...
    if not public.member_has_role(array['coordinator', 'admin'])
       or not private.coordinator_covers_case(case_row)
       or not private.chapter_case_staff_readable(case_row) then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- ... and for each person put back: they must still hold the role in the
    -- case's scope, as assign_member_case requires of anyone it names.
    if restored_steward is not null and restored_steward is distinct from case_row.steward_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_steward and r.role = 'steward'
           and (r.chapter_id is null or r.chapter_id = case_chapter)
           and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id)) then
      raise exception 'the earlier steward can no longer be assigned to this case' using errcode = '42501';
    end if;
    if restored_coordinator is not null and restored_coordinator is distinct from case_row.coordinator_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_coordinator and r.role = 'coordinator'
           -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
           and (r.chapter_id is null or r.chapter_id = case_chapter
             or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null))
           and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id)) then
      raise exception 'the earlier coordinator can no longer be assigned to this case' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  steward_label := case
    when restored_steward is null then null
    when restored_steward = case_row.steward_user_id then case_row.steward_name
    else (select p.full_name from public.member_profiles p where p.id = restored_steward) end;
  coordinator_label := case
    when restored_coordinator is null then null
    when restored_coordinator = case_row.coordinator_user_id then case_row.coordinator_name
    else (select p.full_name from public.member_profiles p where p.id = restored_coordinator) end;
  update public.member_cases set
    steward_user_id = restored_steward, steward_name = steward_label,
    coordinator_user_id = restored_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when restored_steward is null and restored_coordinator is null then null
      else coalesce((image ->> 'assigned_at')::timestamptz, pg_catalog.now()) end
  where id = target returning * into restored_row;
  -- On a restricted case the assignment may be what lets you in: an undo
  -- that would leave you unable to reach it (and so unable to lift or undo
  -- its restriction) is refused, as casework_set_restriction refuses a
  -- restriction that locks you out. Undo the restriction first.
  if restored_row.is_restricted
     and (not private.casework_staff_can_access(target) or private.member_case_row_visible(restored_row) is not true) then
    raise exception 'undoing this would remove your own access to this restricted case' using errcode = '22023', detail = 'casework_restriction_self_lockout';
  end if;
  actor_label := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (target, caller, actor_label,
    pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name),
    pg_catalog.jsonb_build_object(
      'stewardUserId', restored_steward, 'stewardName', steward_label,
      'coordinatorUserId', restored_coordinator, 'coordinatorName', coordinator_label));
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_case_assignment_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  case_chapter text;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  -- #15854: the case's own chapter.
  select coalesce(c.chapter_id, p.chapter_id) into case_chapter
  from (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c
  join public.member_profiles p on p.id = c.user_id
  where c.id = p_case_id;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.coordinator_covers_case_id(p_case_id) then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select r.user_id, p.full_name,
             pg_catalog.jsonb_agg(r.role order by r.role) as roles
      from public.member_roles r
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = r.user_id
      where r.role in ('steward', 'coordinator')
        -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
        and (r.chapter_id is null or r.chapter_id = case_chapter
          or (r.role = 'coordinator' and private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null)))
      group by r.user_id, p.full_name
      order by p.full_name, r.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_case_steward_candidates(p_case_id uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare c public.member_cases%rowtype; chapter text;
begin
  perform private.member_pin_require_full_session();
  if auth.uid() is null or not private.mfa_satisfied()
    or not public.member_has_role(array['coordinator','admin']) then
    raise exception 'coordinator role and MFA required' using errcode='42501';
  end if;
  select * into c from public.member_cases where id=p_case_id;
  if not found or private.coordinator_covers_case(c) is not true
    or private.chapter_case_staff_readable(c) is not true then
    raise exception 'case not found' using errcode='P0002';
  end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid page' using errcode='22023';
  end if;
  -- #15854: the case's own chapter.
  chapter:=coalesce(c.chapter_id,(select p.chapter_id from public.member_profiles p where p.id=c.user_id));
  return (with eligible as (
    select distinct p.id,p.full_name,private.case_intake_normalized_name(p.full_name) as nk,
      ch.name as chapter_name,private.case_intake_normalized_name(ch.name) as ck
    from public.member_roles r join public.member_profiles p on p.id=r.user_id
    join public.chapters ch on ch.id=chapter
    where r.role='steward' and (r.chapter_id is null or r.chapter_id=chapter)
      and private.role_covers_case(r.user_id,r.role,chapter,c.user_id)
  ), peers as (
    select *,count(*) over(partition by nk,ck)>1 as collision from eligible
  ), units as (
    -- Eligibility to take a case alone does not authorize a directory read.
    -- Only a chapter-wide reader can distinguish namesakes by membership.
    select e.id,e.nk,u.name,private.case_intake_normalized_name(u.name) as uk
    from peers e join private.chapter_unit_members m on m.user_id=e.id and m.chapter_id=chapter
    join private.chapter_units u on u.id=m.unit_id and u.chapter_id=chapter and u.organization_id=c.organization_id
    where e.collision and u.kind='unit' and private.case_intake_active(e.id,chapter)
      and private.actor_role_covers_member(auth.uid(),chapter,'coordinator',null,true)
      and public.staff_can_see_user(e.id,'coordinator')
  ), labels as (
    select e.*,unit.name as unit_label,
      e.nk||' · '||e.ck||coalesce(' · '||unit.uk,'') as rendered
    from peers e left join lateral (
      select u.name,u.uk from units u where u.id=e.id and u.uk<>''
        and u.uk !~ '[a-f0-9]{8}(-?[a-f0-9]{4}){3}-?[a-f0-9]{12}'
        and not exists(select 1 from units v where v.id<>u.id and v.nk=u.nk and v.uk=u.uk)
      order by u.uk,u.name limit 1
    ) unit on true
  ), page as (
    select *, (collision and unit_label is null) or count(*) over(partition by rendered)>1 as ambiguous,
      row_number() over(order by nk,id) as n
    from labels order by nk,id offset p_offset limit p_limit+1
  ) select jsonb_build_object('has_more',count(*)>p_limit,'candidates',coalesce(jsonb_agg(jsonb_build_object(
      'userId',id,'fullName',full_name,'chapterName',chapter_name,'unitName',unit_label,'is_ambiguous',ambiguous) order by n)
      filter(where n<=p_offset::bigint+p_limit),'[]'::jsonb)) from page);
end;
$function$;

CREATE OR REPLACE FUNCTION private.casework_reminder_owner_can_read(p_owner uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_staff as (
    select c.id as case_id,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('advisor', 'admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as elevated,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as restriction_elevated
    from public.member_cases c
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
  )
  select p_owner is not null and exists (
    select 1
    from public.member_cases c
    join org_staff s on s.case_id = c.id
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
      and (
        c.user_id = p_owner
        or (
          c.organization_id is not null
          and c.chapter_id is not null
          and private.actor_has_chapter_staff_role(p_owner, c.chapter_id)
          and (
            c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.elevated
            or exists (
              select 1
              from private.active_acting_officers live
              -- The member can select another chapter without moving this case.
              where live.user_id = p_owner and live.role = 'coordinator'
                and live.chapter_id = c.chapter_id and live.organization_id = c.organization_id
                and private.role_covers_case(p_owner, 'coordinator', c.chapter_id, c.user_id)
            )
            -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
            or (exists (select 1 from private.organization_group_steward_roots held
                where held.user_id = p_owner and held.organization_id = c.organization_id and held.role = 'coordinator')
              and private.coordinator_keeps_case(p_owner, c))
            or exists (
              select 1
              from public.member_roles r
              where r.user_id = p_owner
                and r.role = 'coordinator'
                -- #15854: a coordinator is reminded of a case exactly while they work it.
                and private.coordinator_keeps_case(p_owner, c)
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships cm
                      on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and cm.status = 'active'
                  )
                )
            )
          )
          and (
            not c.is_restricted
            or c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.restriction_elevated
            or exists (
              select 1
              from public.casework_access_grants ag
              where ag.case_id = c.id
                and ag.grantee_user_id = p_owner
                and ag.revoked_at is null
            )
          )
        )
      )
  );
$function$;

create or replace function private.notify_case_assignments(p_changes jsonb, p_leave_out uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  concerned record;
  notice_key text;
  answer text;
  result jsonb := '{}'::jsonb;
begin
  for concerned in
    with changes as (
      select c.id as case_id, c.user_id as subject, c.chapter_id as chapter,
        (item -> 'before' ->> 'stewardUserId')::uuid as steward_before,
        (item -> 'after' ->> 'stewardUserId')::uuid as steward_after,
        (item -> 'before' ->> 'coordinatorUserId')::uuid as coordinator_before,
        (item -> 'after' ->> 'coordinatorUserId')::uuid as coordinator_after
      from pg_catalog.jsonb_array_elements(p_changes) item
      join public.member_cases c on c.id = (item ->> 'caseId')::uuid
    ), people as materialized (
      -- One row for each part a person has in a change, the new holders first.
      -- Someone who still holds the case in the other role has not lost it.
      select changes.case_id, changes.chapter, parts.*
      from changes cross join lateral (values
        (1, 'steward', steward_after, 'case.steward.assigned',
          steward_after is distinct from steward_before),
        (2, 'coordinator', coordinator_after, 'case.coordinator.assigned',
          coordinator_after is distinct from coordinator_before),
        (3, 'formerSteward', steward_before, 'case.steward.ended',
          steward_before is distinct from steward_after and steward_before is distinct from coordinator_after),
        (4, 'formerCoordinator', coordinator_before, 'case.coordinator.ended',
          coordinator_before is distinct from coordinator_after and coordinator_before is distinct from steward_after),
        (5, 'member', subject,
          'case.steward_changed', steward_after is distinct from steward_before)
      ) parts(place, part, person, copy_key, changed)
      where parts.changed and parts.person is not null
        and not (parts.person = any(coalesce(p_leave_out, array[]::uuid[])))
    ), allowed as (
      -- Not told: a new holder who may not open the case, and a former holder who
      -- no longer works for the chapter.
      select people.*, person is distinct from actor and case when part = 'member' then true
          when part in ('formerSteward', 'formerCoordinator') then private.actor_has_chapter_staff_role(person, chapter)
          else private.casework_reminder_owner_can_read(person, case_id) end as may
      from people
    )
    select person, pg_catalog.array_agg(distinct part) as parts,
      pg_catalog.count(distinct case_id) filter (where may) as cases,
      (pg_catalog.array_agg(copy_key order by place, case_id) filter (where may))[1] as copy_key
    from allowed group by person order by pg_catalog.min(place), person
  loop
    if concerned.person = actor then
      answer := 'self';
    elsif concerned.copy_key is null then
      answer := 'not_told';
    else
      -- One notice for each person, however many cases or parts they have in it.
      notice_key := case when concerned.cases > 1 and concerned.copy_key <> 'case.steward_changed'
        then pg_catalog.regexp_replace(concerned.copy_key, '[^.]+$', 'several') else concerned.copy_key end;
      -- The member already has theirs: private.notify_member_of_case_steward (#14158)
      -- sends it from the history row of every change of Steward.
      if notice_key <> 'case.steward_changed' then
        perform private.notify_member(concerned.person, notice_key, '{}'::jsonb, 'cases');
      end if;
      -- A notice can be dropped without saying so: report only one that is stored.
      answer := case when exists (
        select 1 from public.member_notifications n
        where n.user_id = concerned.person and n.copy_key = notice_key and n.created_at = pg_catalog.now()
      ) then 'told' else 'not_told' end;
    end if;
    result := result || (select pg_catalog.jsonb_object_agg(part, answer) from pg_catalog.unnest(concerned.parts) part);
  end loop;
  return result;
end;
end;
$function$;

delete from private.notification_copy where key in ('case.steward.assigned.other_chapter', 'case.coordinator.assigned.other_chapter',
  'case.steward.several.other_chapter', 'case.coordinator.several.other_chapter', 'case.steward.assigned.unlisted', 'case.coordinator.assigned.unlisted',
  'case.steward.several.unlisted', 'case.coordinator.several.unlisted');
drop function private.case_assignment_refusal(uuid, text, text, uuid);
drop function private.case_on_own_list(uuid, text, public.member_cases);
delete from private.account_lifecycle_trigger_review where kind = 'function'
  and ((schema_name = 'private' and (object_name like 'case_assignment_refusal(%' or object_name like 'case_on_own_list(%')));
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name || '.' || pg_catalog.split_part(s.object_name,'(',1) in (
    'private.assign_member_case_implementation',
    'private.learning_undo_case_assignment',
    'public.list_member_case_assignment_candidates',
    'public.list_case_steward_candidates',
    'private.casework_reminder_owner_can_read',
    'private.notify_case_assignments')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

create or replace function private.member_offboarding_state(p_organization_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  state jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'userId', p_user_id,
    'fullName', (select p.full_name from public.member_profiles p where p.id = p_user_id),
    'organizationRoles', coalesce((
      select pg_catalog.jsonb_agg(g.role order by g.role)
      from public.organization_role_grants g
      where g.organization_id = p_organization_id and g.user_id = p_user_id), '[]'::jsonb),
    'chapterRoles', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'role', r.role, 'unitId', s.unit_id, 'committeeId', s.committee_id)
        order by r.chapter_id, r.role)
      from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization_id
      left join private.chapter_role_scopes s
        on s.user_id = r.user_id and s.chapter_id = r.chapter_id and s.role = r.role
      where r.user_id = p_user_id), '[]'::jsonb),
    'stewardUnits', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('chapterId', a.chapter_id, 'unitId', a.unit_id)
        order by a.chapter_id)
      from private.organization_steward_unit_assignments a
      where a.organization_id = p_organization_id and a.user_id = p_user_id), '[]'::jsonb),
    'regions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('groupId', g.group_id, 'role', g.role)
        order by g.group_id)
      from private.organization_group_steward_roots g
      where g.organization_id = p_organization_id and g.user_id = p_user_id), '[]'::jsonb),
    'cases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'caseId', mc.id, 'chapterId', mc.chapter_id, 'reference', mc.reference,
          'steward', mc.steward_user_id is not distinct from p_user_id,
          'coordinator', mc.coordinator_user_id is not distinct from p_user_id)
        order by mc.id)
      from public.member_cases mc
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and private.member_offboarding_live_member(p_organization_id, mc.chapter_id, mc.user_id)), '[]'::jsonb),
    -- An open case whose member is no longer a live member of its chapter
    -- can take no successor (private.actor_role_covers_member refuses every
    -- one), so the person's role on it is cleared.
    'staleCases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'caseId', mc.id, 'chapterId', mc.chapter_id, 'reference', mc.reference,
          'steward', mc.steward_user_id is not distinct from p_user_id,
          'coordinator', mc.coordinator_user_id is not distinct from p_user_id)
        order by mc.id)
      from public.member_cases mc
      where mc.organization_id = p_organization_id and mc.status = 'active' and mc.learning_undone_at is null
        and (mc.steward_user_id = p_user_id or mc.coordinator_user_id = p_user_id)
        and not private.member_offboarding_live_member(p_organization_id, mc.chapter_id, mc.user_id)), '[]'::jsonb),
    'tasks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'taskId', t.id, 'chapterId', t.chapter_id, 'title', t.title, 'status', t.status)
        order by t.id)
      from public.chapter_tasks t
      join public.chapters c on c.id = t.chapter_id and c.organization_id = p_organization_id
      where t.deleted_at is null and t.status <> 'done'
        and (t.assignee_id = p_user_id or exists (
          select 1 from public.chapter_task_assignments a where a.task_id = t.id and a.assignee_id = p_user_id))), '[]'::jsonb),
    'coverage', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'memberUserId', r.member_user_id, 'memberName', p.full_name)
        order by r.chapter_id, r.member_user_id)
      from public.member_steward_relationships r
      left join public.member_profiles p on p.id = r.member_user_id
      where r.organization_id = p_organization_id and r.steward_user_id = p_user_id
        and private.member_offboarding_live_member(p_organization_id, r.chapter_id, r.member_user_id)), '[]'::jsonb),
    -- Coverage of someone who is no longer a live member of that chapter is
    -- left over (nothing deletes it when a membership ends) and is removed.
    'staleCoverage', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', r.chapter_id, 'memberUserId', r.member_user_id)
        order by r.chapter_id, r.member_user_id)
      from public.member_steward_relationships r
      where r.organization_id = p_organization_id and r.steward_user_id = p_user_id
        and not private.member_offboarding_live_member(p_organization_id, r.chapter_id, r.member_user_id)), '[]'::jsonb),
    -- Pending handoffs to or from the person: the person could still accept
    -- one, and one they started would replace the successor named here.
    'handoffs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'handoffId', h.id, 'chapterId', h.chapter_id, 'memberUserId', h.member_user_id,
          'fromStewardId', h.from_steward_id, 'toStewardId', h.to_steward_id)
        order by h.id)
      from public.member_handoffs h
      where h.organization_id = p_organization_id and h.status = 'pending'
        and (h.to_steward_id = p_user_id or h.from_steward_id = p_user_id)), '[]'::jsonb),
    'invitations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'invitationId', i.id, 'chapterId', i.chapter_id, 'fullName', i.full_name,
          'initialRole', i.initial_role, 'status', i.status,
          'action', case when i.initial_role is null then 'keep' else 'revoke' end)
        order by i.id)
      from public.member_invitations i
      join public.chapters c on c.id = i.chapter_id and c.organization_id = p_organization_id
      where i.invited_by = p_user_id and i.status in ('pending', 'accepting')), '[]'::jsonb),
    -- A chapter budget office rides on the membership row
    -- (private.chapter_budget_context reads it) and is cleared.
    'budgetOffices', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('chapterId', m.chapter_id, 'office', m.budget_office)
        order by m.chapter_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = p_organization_id
      where m.user_id = p_user_id and m.budget_office is not null), '[]'::jsonb),
    -- Open access grants to restricted cases: they read only with a staff
    -- role, which offboarding removes, and are revoked so a later role does
    -- not bring them back.
    'caseAccess', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('grantId', g.id, 'caseId', g.case_id, 'chapterId', g.chapter_id)
        order by g.id)
      from public.casework_access_grants g
      where g.organization_id = p_organization_id and g.grantee_user_id = p_user_id and g.revoked_at is null), '[]'::jsonb),
    -- A pending claim to lead an inactive chapter: the scheduled job would
    -- grant it after its waiting period, so it is rejected.
    'leadershipClaims', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('claimId', l.id, 'chapterId', l.chapter_id)
        order by l.id)
      from public.chapter_leadership_claims l
      where l.organization_id = p_organization_id and l.claimant_user_id = p_user_id and l.status = 'pending'), '[]'::jsonb),
    'scimManaged', exists (
      select 1 from public.scim_users su
      where su.organization_id = p_organization_id and su.auth_user_id = p_user_id),
    'blocked', coalesce((
      select pg_catalog.jsonb_agg(b.item order by b.reason, b.chapter_id nulls first)
      from (
        select 'learning_period'::text reason, null::text chapter_id,
          pg_catalog.jsonb_build_object('reason', 'learning_period') item
        where private.learning_period_running(p_organization_id) is not null
        union all
        -- One rule for the organization's last Admin: Admin grants held with
        -- an active membership, as SCIM deprovisioning counts them.
        select 'last_organization_admin', null,
          pg_catalog.jsonb_build_object('reason', 'last_organization_admin')
        where exists (
            select 1 from public.organization_role_grants g
            join public.organization_memberships m
              on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
            where g.organization_id = p_organization_id and g.user_id = p_user_id and g.role = 'admin')
          and (
            select pg_catalog.count(*) from public.organization_role_grants g
            join public.organization_memberships m
              on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
            where g.organization_id = p_organization_id and g.role = 'admin') <= 1
        union all
        -- The only live Admin of a chapter (an Admin row with an active
        -- chapter membership), as z97_chapter_keeps_an_admin decides it.
        select 'last_chapter_admin', r.chapter_id,
          pg_catalog.jsonb_build_object('reason', 'last_chapter_admin', 'chapterId', r.chapter_id)
        from public.member_role_chapters r
        join public.member_chapter_memberships m
          on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
        join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization_id
        where r.user_id = p_user_id and r.role = 'admin'
          and not exists (
            select 1
            from public.member_role_chapters other_admin
            join public.member_chapter_memberships other_membership
              on other_membership.user_id = other_admin.user_id
             and other_membership.chapter_id = other_admin.chapter_id
             and other_membership.status = 'active'
            where other_admin.chapter_id = r.chapter_id and other_admin.role = 'admin'
              and other_admin.user_id <> p_user_id)
      ) b), '[]'::jsonb)
  ) into state;
  return state;
end;
$function$;

create or replace function public.preview_member_offboarding(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  state jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  org := private.member_offboarding_organization(p_user_id);
  state := private.member_offboarding_state(org, p_user_id);
  return state || pg_catalog.jsonb_build_object(
    'sessions', (select pg_catalog.count(*) from auth.sessions s where s.user_id = p_user_id),
    'fingerprint', pg_catalog.md5(state::text));
end;
$function$;
revoke all on function private.member_offboarding_state(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function public.preview_member_offboarding(uuid) from public, anon, authenticated, service_role;
grant execute on function public.preview_member_offboarding(uuid) to authenticated;

drop function private.member_offboarding_case_seal(public.member_cases);
drop function private.member_offboarding_case_hidden(public.member_cases);

notify pgrst, 'reload schema';
commit;
