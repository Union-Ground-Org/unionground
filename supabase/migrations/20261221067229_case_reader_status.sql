-- BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224 (#16296).
--
-- In a chapter without a ready Grievance coordinator, and without Steward
-- reading, a filed case opens for nobody but the member who filed it. Nobody
-- was told, and the member read that the chapter team would look at it.
--
-- One question now says who a case reaches: private.case_readers. It names the
-- Grievance coordinators who can open it and, without one, the Stewards of the
-- chapter who cover the member, where the chapter opened Steward reading. The
-- Steward named on a case counts too. Never the member themselves.
-- private.case_reader_opens decides about each person. It asks the functions
-- that decide the read itself (private.coordinator_keeps_case,
-- private.actor_role_covers_member, private.actor_case_scope_and_identity_allowed)
-- and adds what a person needs to come that far: an account that can sign in, a
-- chapter of the union to open, and a second step where the union asks for one.
--
-- Three ask it:
-- * private.notify_new_case (#15900), which had this choice in its own
--   text. The words stay the same. Whoever cannot open the case is no longer a
--   reader: they hear nothing, and without another coordinator the Stewards do.
-- * public.get_my_case_reader_status: a member, about themselves or their own case.
-- * public.list_chapters_without_case_reader: whoever may change a chapter's
--   access, about the setup of that chapter. It reads roles, units, memberships
--   and the chapter's setting, never a case, so that it cannot tell that one exists.
--
-- A Steward of another chapter whose reach is the whole local may open such a
-- case, but it is on none of their lists and nobody tells them. They do not
-- count here: the case reaches nobody.
--
-- Nobody can read more than before. No table, policy, trigger or index changes.
-- Rollback: the file of the same name in supabase/rollback.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.notify_new_case(uuid)')) is distinct from '7ea6859faa382c0c15e50d39bfefb692' then
    raise exception 'unreviewed predecessor: private.notify_new_case(uuid)' using errcode = '55000';
  end if;
  -- The rule everything here asks, with the coordinator of the unit a member
  -- left (#16048).
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.role_covers_case(uuid,text,text,uuid)')) is distinct from 'd992b754c5948a415a38b676d9d46df9' then
    raise exception 'unreviewed predecessor: private.role_covers_case(uuid,text,text,uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

-- An account that can sign in, in the union, with a chapter of it to open: a
-- union opens only through one of its chapters (private.current_member_organization).
create function private.case_reader_can_sign_in(p_person uuid, p_organization uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from auth.users account where account.id = p_person and account.deleted_at is null
      and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now())
    and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = p_person)
    and private.engagement_user_in_organization(p_organization, p_person)
    and exists (select 1 from public.member_chapter_memberships place
      join public.chapters c on c.id = place.chapter_id and c.organization_id = p_organization
      join public.organizations o on o.id = c.organization_id and o.status = 'active'
      where place.user_id = p_person and place.status = 'active');
$function$;

-- A union that asks a second step of its staff, or of every member, opens
-- nothing to a person who has none.
create function private.case_reader_lacks_second_step(p_person uuid, p_organization uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
begin
  return (private.staff_mfa_required(p_organization) or private.member_mfa_required(p_person))
    and not private.has_second_factor(p_person);
end;
$function$;

-- A new case of this member in this chapter, as the row it would be. Nothing is
-- stored. Without a member: somebody whom only a role over the whole chapter reaches.
create function private.case_to_be(p_chapter text, p_member uuid)
returns public.member_cases language plpgsql stable security definer set search_path = '' as $function$
declare
  to_be public.member_cases%rowtype;
begin
  select c.organization_id, c.id into to_be.organization_id, to_be.chapter_id
    from public.chapters c where c.id = p_chapter;
  to_be.user_id := p_member;
  to_be.is_restricted := false;
  return to_be;
end;
$function$;

-- Whether this person, in this role, can open this case: the question that
-- private.chapter_case_readable answers for whoever is signed in, asked about
-- somebody else. Whom a role covers and which case a scope or a hidden identity
-- keeps closed is decided by the same functions that decide it there. Two readers
-- are left out on purpose: the member's own role, by the callers, and a Steward
-- who reaches the chapter only through the local-wide reading of another chapter;
-- no list shows them the case.
create function private.case_reader_opens(p_person uuid, p_role text, p_case public.member_cases)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_person is null or p_case.organization_id is null or p_case.chapter_id is null
    or p_case.learning_undone_at is not null
    or not private.case_reader_can_sign_in(p_person, p_case.organization_id)
    or private.case_reader_lacks_second_step(p_person, p_case.organization_id) then
    return false;
  end if;
  if p_role = 'coordinator' then
    if private.coordinator_keeps_case(p_person, p_case) is not true then
      return false;
    end if;
  elsif p_role = 'steward' then
    -- Named on the case, with the role anywhere in its union.
    if not coalesce(p_case.steward_user_id = p_person and (
        exists (select 1 from public.organization_role_grants g
          where g.organization_id = p_case.organization_id and g.user_id = p_person and g.role = 'steward')
        or exists (select 1 from private.effective_chapter_roles r
          join public.chapters c on c.id = r.chapter_id and c.organization_id = p_case.organization_id
          join public.member_chapter_memberships place on place.user_id = r.user_id
            and place.chapter_id = r.chapter_id and place.status = 'active'
          where r.user_id = p_person and r.role = 'steward')), false)
      -- Or the chapter opened Steward reading (#14648) and they cover the member there today.
      and not (p_case.is_restricted is not true
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy
          where policy.chapter_id = p_case.chapter_id), false)
        and private.actor_role_covers_member(p_person, p_case.chapter_id, 'steward', p_case.user_id, true)) then
      return false;
    end if;
  else
    return false;
  end if;
  -- private.member_case_row_visible: a restricted case.
  if p_case.is_restricted
    and p_case.coordinator_user_id is distinct from p_person
    and not (p_role = 'steward' and p_case.steward_user_id is not distinct from p_person)
    and not exists (select 1 from public.casework_access_grants access_grant
      where access_grant.case_id = p_case.id and access_grant.grantee_user_id = p_person and access_grant.revoked_at is null)
    and not exists (select 1 from public.organization_role_grants g
      where g.organization_id = p_case.organization_id and g.user_id = p_person and g.role in ('admin', 'vp')) then
    return false;
  end if;
  -- And its first condition: the person's units and a hidden identity.
  return private.actor_case_scope_and_identity_allowed(p_person, p_case);
end;
$function$;

-- Who holds one of the two roles for this member in this chapter, whether or not
-- they can sign in or have a second step. It only saves asking everybody in a
-- large union: private.case_reader_opens decides about each of them.
create function private.case_role_holders(p_chapter text, p_member uuid, p_role text)
returns table(person uuid) language plpgsql stable security definer
set search_path = '' set plan_cache_mode = 'force_generic_plan' as $function$
declare
  own_organization uuid := (select c.organization_id from public.chapters c where c.id = p_chapter);
  -- Whoever is in no unit belongs to the default one, as private.chapter_unit_has_member counts them.
  units uuid[] := array(
    select u.unit_id from private.chapter_unit_members u where u.chapter_id = p_chapter and u.user_id = p_member
    union all
    select d.id from private.chapter_units d where d.chapter_id = p_chapter and d.is_default and p_member is not null
      and not exists (select 1 from private.chapter_unit_members placed
        where placed.chapter_id = p_chapter and placed.user_id = p_member));
  committees uuid[] := array(
    select m.committee_id from private.chapter_committee_members m
    join private.chapter_committees c on c.id = m.committee_id and c.chapter_id = m.chapter_id
    where m.chapter_id = p_chapter and m.user_id = p_member and c.grievance_access
      and c.starts_on <= private.chapter_local_day(p_chapter)
      and (c.ends_on is null or c.ends_on >= private.chapter_local_day(p_chapter)));
begin
  return query
    with held as materialized (
      select g.user_id from public.organization_role_grants g
        where g.organization_id = own_organization and g.role = p_role
          and (p_role <> 'steward'
            or exists (select 1 from private.effective_chapter_scopes s
              where s.user_id = g.user_id and s.chapter_id = p_chapter and s.role = p_role
                and (s.legacy_chapter_coverage or s.unit_id = any (units)))
            or exists (select 1 from private.organization_steward_unit_assignments s
              where s.user_id = g.user_id and s.chapter_id = p_chapter
                and (s.legacy_chapter_coverage or s.unit_id = any (units))))
      union all
      select r.user_id from private.effective_chapter_roles r
        join public.member_chapter_memberships place on place.user_id = r.user_id
          and place.chapter_id = r.chapter_id and place.status = 'active'
        where r.chapter_id = p_chapter and r.role = p_role
          and (not exists (select 1 from private.effective_chapter_scopes s
                where s.user_id = r.user_id and s.chapter_id = p_chapter and s.role = p_role and not s.legacy_chapter_coverage)
              and not exists (select 1 from private.organization_steward_unit_assignments s
                where s.user_id = r.user_id and s.chapter_id = p_chapter and s.role = p_role and not s.legacy_chapter_coverage)
            or exists (select 1 from private.effective_chapter_scopes s
              where s.user_id = r.user_id and s.chapter_id = p_chapter and s.role = p_role and not s.legacy_chapter_coverage
                and (s.unit_id = any (units) or s.committee_id = any (committees)))
            or exists (select 1 from private.organization_steward_unit_assignments s
              where s.user_id = r.user_id and s.chapter_id = p_chapter and s.role = p_role and not s.legacy_chapter_coverage
                and s.unit_id = any (units)))
      union all
      select s.user_id from private.organization_group_steward_roots s
        where s.organization_id = own_organization and s.role = p_role
          and private.group_anchor_covers(s.user_id, p_role, p_chapter, null)
    )
    select distinct held.user_id from held
    where private.engagement_user_in_organization(own_organization, held.user_id);
end;
$function$;

-- Whom a case reaches, stored or not (private.case_to_be), and in which role.
create function private.case_readers(p_case public.member_cases)
returns table(person uuid, role text) language plpgsql stable security definer set search_path = '' as $function$
begin
  -- The Grievance coordinators who can open it, also through a grant. The
  -- member's own role never counts.
  return query
    with asked as materialized (
      select holder.person from private.case_role_holders(p_case.chapter_id, p_case.user_id, 'coordinator') holder
      union
      select access_grant.grantee_user_id from public.casework_access_grants access_grant
        where access_grant.case_id = p_case.id and access_grant.revoked_at is null
    )
    select asked.person, 'coordinator'::text from asked
    where asked.person is distinct from p_case.user_id
      and private.case_reader_opens(asked.person, 'coordinator', p_case);
  if found then
    -- Beside them only the Steward named on it; the chapter's other Stewards are
    -- asked when no coordinator can open it.
    return query select p_case.steward_user_id, 'steward'::text
      where p_case.steward_user_id is distinct from p_case.user_id
        and private.case_reader_opens(p_case.steward_user_id, 'steward', p_case);
    return;
  end if;
  -- Nobody there: the Steward named on it, and those of the chapter where its
  -- Admin opened Steward reading (#14648).
  return query
    with asked as materialized (
      select holder.person from private.case_role_holders(p_case.chapter_id, p_case.user_id, 'steward') holder
        where exists (select 1 from private.chapter_access_policies policy
          where policy.chapter_id = p_case.chapter_id and policy.steward_grievances)
      union
      select p_case.steward_user_id where p_case.steward_user_id is not null
    )
    select asked.person, 'steward'::text from asked
    where asked.person is distinct from p_case.user_id
      and private.case_reader_opens(asked.person, 'steward', p_case);
end;
$function$;

create function private.case_reader_exists(p_chapter text, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from private.case_readers(private.case_to_be(p_chapter, p_member)));
$function$;

-- What the setup of a chapter leaves open, in one word; null when nothing is.
--   none      nobody can open a member's case
--   two_step  the same, and it changes as soon as a named coordinator turns on two-step sign-in
--   part      some members have nobody who can open theirs
--   single    everybody else has somebody, but a case of the one person who opens cases has nobody
-- A coordinator or Steward is asked about as a member too: nobody opens their own case as staff.
create function private.chapter_case_reader_gap(p_chapter text)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare
  own_organization uuid := (select c.organization_id from public.chapters c where c.id = p_chapter);
  alike record;
  named uuid[];
  alone uuid[] := '{}'::uuid[];
  reached boolean := false;
  missed boolean := false;
  two_step boolean := false;
begin
  -- Two who cover the whole chapter: everybody has one of them, also they themselves.
  named := array(select reader.person from private.case_readers(private.case_to_be(p_chapter, null)) reader);
  if pg_catalog.cardinality(named) > 1 then
    return null;
  end if;
  if pg_catalog.cardinality(named) = 1 then
    -- Everybody else has this one. Only their own case is left to ask about.
    if exists (select 1 from public.member_chapter_memberships m
        where m.chapter_id = p_chapter and m.user_id = named[1] and m.status = 'active')
      and not private.case_reader_exists(p_chapter, named[1]) then
      return 'single';
    end if;
    return null;
  end if;

  -- The rule looks at a member through their units and committees only, so one
  -- member speaks for all who share them, if possible one without a role.
  for alike in
    with members as materialized (
      select m.user_id,
        array(select u.unit_id from private.chapter_unit_members u
          where u.chapter_id = p_chapter and u.user_id = m.user_id order by u.unit_id) as units,
        array(select c.committee_id from private.chapter_committee_members c
          where c.chapter_id = p_chapter and c.user_id = m.user_id order by c.committee_id) as committees,
        exists (select 1 from public.organization_role_grants g
            where g.organization_id = own_organization and g.user_id = m.user_id and g.role in ('coordinator', 'steward'))
          or exists (select 1 from private.effective_chapter_roles r
            where r.chapter_id = p_chapter and r.user_id = m.user_id and r.role in ('coordinator', 'steward'))
          or exists (select 1 from private.organization_group_steward_roots s
            where s.organization_id = own_organization and s.user_id = m.user_id and s.role in ('coordinator', 'steward')) as holds
      from public.member_chapter_memberships m
      where m.chapter_id = p_chapter and m.status = 'active'
        and private.engagement_user_in_organization(own_organization, m.user_id)
    )
    select pg_catalog.array_agg(members.user_id order by members.holds, members.user_id) as people,
      pg_catalog.sum(pg_catalog.count(*)) over () as everybody
    from members group by members.units, members.committees
  loop
    named := array(select reader.person from private.case_readers(private.case_to_be(p_chapter, alike.people[1])) reader);
    if pg_catalog.cardinality(named) > 0 then
      reached := true;
      if pg_catalog.cardinality(named) = 1 and named[1] = any (alike.people) then
        alone := alone || named[1];
      end if;
    elsif private.case_reader_opens(alike.people[1], 'coordinator', private.case_to_be(p_chapter, alike.people[1]))
      or private.case_reader_opens(alike.people[1], 'steward', private.case_to_be(p_chapter, alike.people[1])) then
      -- They are the one who opens cases here: the others have them, they have nobody.
      reached := reached or pg_catalog.cardinality(alike.people) > 1;
      alone := alone || alike.people[1];
    else
      missed := true;
      -- Asked with this member: would it change with a second step?
      two_step := two_step or exists (
        select 1 from private.case_role_holders(p_chapter, alike.people[1], 'coordinator') holder
        -- Their own case alone changes nothing for the others.
        where (holder.person <> alike.people[1] or pg_catalog.cardinality(alike.people) > 1 or alike.everybody = 1)
          and private.case_reader_can_sign_in(holder.person, own_organization)
          and private.case_reader_lacks_second_step(holder.person, own_organization));
    end if;
    exit when reached and missed;
  end loop;

  if reached and missed then
    return 'part';
  end if;
  if not reached and (missed or pg_catalog.cardinality(alone) = 0) then
    if two_step or exists (
      select 1 from private.case_role_holders(p_chapter, null, 'coordinator') holder
      where private.case_reader_can_sign_in(holder.person, own_organization)
        and private.case_reader_lacks_second_step(holder.person, own_organization)
    ) then
      return 'two_step';
    end if;
    return 'none';
  end if;
  if exists (select 1 from pg_catalog.unnest(alone) one(person) where not private.case_reader_exists(p_chapter, one.person)) then
    return 'single';
  end if;
  return null;
end;
$function$;

create function public.get_my_case_reader_status(p_case_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
declare
  caller uuid := (select auth.uid());
  asked public.member_cases%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_case_id is null then
    asked := private.case_to_be(private.current_member_chapter(), caller);
  else
    select c.* into asked from public.member_cases c
      where c.id = p_case_id and c.user_id = caller and c.learning_undone_at is null;
    if not found or asked.chapter_id is null or asked.organization_id is null then
      raise exception 'case not found' using errcode = '42501';
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'canOpen', exists (select 1 from private.case_readers(asked)),
    'stewardMessages', private.chapter_steward_reader_exists(caller)
  );
end;
end;
$function$;

create function public.list_chapters_without_case_reader()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
declare
  org uuid;
  led text[];
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  led := array(select c.id from public.chapters c
    where c.organization_id = org and private.chapter_access_leadership(c.id));
  if pg_catalog.cardinality(led) = 0 then
    raise exception 'chapter leadership required' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'chapterId', gap.id,
      'chapterName', gap.name,
      'reason', gap.reason,
      'stewardReading', gap.steward_reading
    ) order by gap.order_index, gap.name, gap.id)
    from (
      select c.id, c.name, c.order_index, private.chapter_case_reader_gap(c.id) as reason,
        coalesce((select policy.steward_grievances from private.chapter_access_policies policy
          where policy.chapter_id = c.id), false) as steward_reading
      from public.chapters c where c.id = any (led)
    ) gap
    where gap.reason is not null
  ), '[]'::jsonb);
end;
end;
$function$;

create or replace function private.notify_new_case(p_case_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  opened public.member_cases%rowtype;
  reader record;
begin
  select c.* into opened from public.member_cases c where c.id = p_case_id;
  if not found or opened.organization_id is null or opened.chapter_id is null
    or opened.learning_undone_at is not null then
    return;
  end if;
  -- private.case_readers is the one choice of whom a case reaches. A Steward
  -- hears only of a case that nobody holds and that is not restricted.
  for reader in
    select r.person, r.role from private.case_readers(opened) r
    where r.role = 'coordinator' or (opened.steward_user_id is null and not opened.is_restricted)
    order by r.person
  loop
    perform private.notify_new_case_reader(reader.person, opened,
      case reader.role when 'coordinator' then 'case.queue.new' else 'case.waiting.new' end);
  end loop;
end;
end;
$function$;

revoke all on function private.case_reader_can_sign_in(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function private.case_reader_lacks_second_step(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function private.case_to_be(text,uuid) from public, anon, authenticated, service_role;
revoke all on function private.case_reader_opens(uuid,text,public.member_cases) from public, anon, authenticated, service_role;
revoke all on function private.case_role_holders(text,uuid,text) from public, anon, authenticated, service_role;
revoke all on function private.case_readers(public.member_cases) from public, anon, authenticated, service_role;
revoke all on function private.case_reader_exists(text,uuid) from public, anon, authenticated, service_role;
revoke all on function private.chapter_case_reader_gap(text) from public, anon, authenticated, service_role;
revoke all on function private.notify_new_case(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_case_reader_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_my_case_reader_status(uuid) to authenticated;
revoke all on function public.list_chapters_without_case_reader() from public, anon, authenticated, service_role;
grant execute on function public.list_chapters_without_case_reader() to authenticated;

comment on function private.case_reader_can_sign_in(uuid,uuid) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: false for an account that is deleted, banned or under two-step recovery, for whoever is not in the union, and for whoever has no chapter of it to open. Internal.';
comment on function private.case_reader_lacks_second_step(uuid,uuid) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: true when the union asks this person for a second step and they have none. Internal.';
comment on function private.case_to_be(text,uuid) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: a new case of this member in this chapter as a row that is not stored, to ask private.case_readers about it. Internal.';
comment on function private.case_reader_opens(uuid,text,public.member_cases) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: whether this person can open this case in this role: private.chapter_case_readable asked about somebody else, through the same rules. Gives nobody a right. Internal.';
comment on function private.case_role_holders(text,uuid,text) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: who holds this role for this member in this chapter, ready to work or not. Only a selection; private.case_reader_opens decides. Internal.';
comment on function private.case_readers(public.member_cases) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: whom a case reaches, and in which role: the Grievance coordinators who can open it, or, without one, the Stewards where the chapter opened Steward reading, and the Steward named on it. Gives nobody a right. Internal.';
comment on function private.case_reader_exists(text,uuid) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: true when a new case of this member in this chapter reaches somebody. Internal.';
comment on function private.chapter_case_reader_gap(text) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: what a chapter''s setup leaves open: none, two_step, part, single or null. Reads roles, units and settings, never a case. Internal.';
comment on function public.get_my_case_reader_status(uuid) is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: the caller about themselves: whether somebody can open a case they file in the chapter they have open, or their own named case, and whether a Steward can read their messages.';
comment on function public.list_chapters_without_case_reader() is
  'BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: for whoever may change a chapter''s access: the chapters whose setup leaves a member''s case without anybody who can open it, and why. Never says whether a case exists.';

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function'
  and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'case_reader_can_sign_in'),
    ('private', 'case_reader_lacks_second_step'),
    ('private', 'case_reader_opens'),
    ('private', 'case_readers'),
    ('private', 'case_role_holders'),
    ('private', 'notify_new_case')
  ) on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
