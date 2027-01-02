-- Undo 20261221067238, the preparation for #16459 and #16514: the notice writer and
-- the case reader as 20261221067237 left them, and the three helpers gone.
-- A later change that replaced or uses one of the five has to be undone first.
begin;
-- Empty, so that a definition below names the schema of every type.
set local search_path = '';
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  -- All five functions this file restores or drops: definition, owner and rights.
  select pg_catalog.string_agg(expected.routine, ', ' order by expected.routine) into changed
  from (values
    ('private.notify_member(uuid, text, jsonb, text)', 'b961f16955d3d8c95005de9897a9a8d8', 'postgres=X/postgres'),
    ('private.case_reads_for_caller(uuid[])', '1562f0cae3954781475c4c6ced23c897', 'postgres=X/postgres'),
    ('private.coordinator_role_chapters()', '769a47c9412b67e02e81eb3c1c7df5e4', 'postgres=X/postgres'),
    ('private.desk_queue_cases(text)', '1d673801c545da7b585605e534a83209', 'postgres=X/postgres'),
    ('private.coordinator_queue_page(text, date, uuid, integer)', 'cc45a11fbeb599737c4bfd5a88998eb1', 'postgres=X/postgres')
  ) expected(routine, definition_md5, rights)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.routine)
  where pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) is distinct from expected.definition_md5
    or p.proowner::pg_catalog.regrole::text is distinct from 'postgres'
    or (select pg_catalog.string_agg(held::text, ' ' order by held::text collate "C") from pg_catalog.unnest(p.proacl) held)
      is distinct from expected.rights;
  if changed is not null then
    raise exception 'reviewed successor changed: %', changed using errcode = '55000';
  end if;
  -- Nothing else may still call a helper or hand the writer a case's chapter.
  select pg_catalog.string_agg(p.oid::pg_catalog.regprocedure::text, ', ') into changed
  from pg_catalog.pg_proc p
  where p.prosrc ~ '\m(coordinator_role_chapters|desk_queue_cases|coordinator_queue_page|notice_case_chapter_id)\M'
    and p.oid not in (
      'private.notify_member(uuid,text,jsonb,text)'::pg_catalog.regprocedure,
      'private.desk_queue_cases(text)'::pg_catalog.regprocedure,
      'private.coordinator_queue_page(text,date,uuid,integer)'::pg_catalog.regprocedure);
  if changed is not null then
    raise exception 'still in use by: %', changed using errcode = '55000';
  end if;
end;
$check$;

CREATE OR REPLACE FUNCTION private.notify_member(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'general'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
  -- #15601: whom the text names, and the same text without the name.
  used_name text := coalesce(p_args ->> 'name', p_args ->> 'member');
  named_account uuid;
  nameless_title text;
  nameless_body text;
  nameless_value text;
  notice_id uuid;
begin
  if p_kind in ('deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments')
    and exists (
      select 1
      from private.member_stress_ledger l
      where l.user_id = p_user_id
    )
  then
    return;
  end if;

  select coalesce(p.language, 'en') into recipient_lang
  from public.member_profiles p where p.id = p_user_id;

  select * into copy_row
  from private.notification_copy c
  where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');

  if copy_row.key is null then
    select * into copy_row
    from private.notification_copy c
    where c.key = p_key and c.lang = 'en';
  end if;

  if copy_row.key is null then
    raise exception 'unknown notification copy key: %', p_key;
  end if;

  rendered_title := copy_row.title;
  rendered_body := copy_row.body;
  nameless_title := copy_row.title;
  nameless_body := copy_row.body;

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id' - 'named_account_id')
  loop
    nameless_value := case when arg.key in ('name', 'member') then private.deleted_account_label(copy_row.lang) else arg.value end;
    nameless_title := pg_catalog.replace(nameless_title, '{' || arg.key || '}', nameless_value);
    nameless_body := pg_catalog.replace(nameless_body, '{' || arg.key || '}', nameless_value);
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key, private.current_member_chapter(),
    case when p_kind = 'votes' and p_key in ('vote.opened', 'vote.closing', 'vote.results')
      then nullif(p_args ->> 'notice_ballot_id', '') end)
  returning id into notice_id;

  -- A writer that names somebody else than the person signed in says whom in
  -- named_account_id. Otherwise it is the signed-in person, when the name used
  -- is theirs: a stand-in ('Someone', 'Automation') names nobody.
  if used_name is not null then
    named_account := case when p_args ? 'named_account_id' then (p_args ->> 'named_account_id')::uuid
      else (select p.id from public.member_profiles p
        where p.id = (select auth.uid()) and pg_catalog.btrim(p.full_name) = pg_catalog.btrim(used_name)) end;
    if named_account is not null then
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (notice_id, named_account, nameless_title, nameless_body);
    end if;
  end if;
end;
end;
$function$;

create or replace function private.case_reads_for_caller(p_cases uuid[])
 RETURNS TABLE(case_id uuid, staff_can_read boolean, readable boolean, coordinated boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  -- A role the person holds in no form can give no reach through that role.
  may_steward boolean := private.person_may_hold_role(me, 'steward');
  may_coordinate boolean := private.person_may_hold_role(me, 'coordinator');
  steward_hat boolean;
  limited boolean;
begin
  if private.mfa_satisfied() is not true then
    return query
    select c.id, coalesce(private.casework_staff_can_read(c.id), false), coalesce(private.chapter_case_readable(c), false),
      coalesce(private.coordinator_covers_case(c), false)
    from public.member_cases c
    where c.id = any (p_cases);
    return;
  end if;
  steward_hat := may_steward and public.member_has_role(array['steward']);
  limited := exists (select 1 from private.steward_assignment_scopes(me, null) scope where not scope.legacy_chapter_coverage);

  return query
  with wanted as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id, c.is_restricted,
      c.learning_undone_at is not null as undone,
      coalesce(c.user_id = me, false) as own,
      coalesce(c.steward_user_id = me, false) as my_steward_case,
      coalesce(c.coordinator_user_id = me, false) as my_coordinator_case,
      -- private.casework_actor_has_active_grant
      exists (select 1 from public.casework_access_grants held
        where held.case_id = c.id and held.grantee_user_id = me and held.revoked_at is null) as granted,
      exists (select 1 from private.case_identity_privacy privacy where privacy.case_id = c.id) as private_identity,
      exists (select 1 from public.organization_memberships member_org
        join public.member_chapter_memberships member_chapter on member_chapter.user_id = member_org.user_id
          and member_chapter.chapter_id = c.chapter_id and member_chapter.status = 'active'
        where member_org.user_id = c.user_id and member_org.organization_id = org and member_org.status = 'active') as active_member,
      exists (select 1 from public.chapters own
        join public.organization_memberships union_member on union_member.organization_id = own.organization_id
          and union_member.user_id = c.user_id and union_member.status = 'active'
        where own.id = c.chapter_id) as in_chapter_union,
      exists (select 1 from public.organization_memberships union_member
        where union_member.organization_id = c.organization_id and union_member.user_id = c.user_id and union_member.status = 'active') as in_case_union
    from public.member_cases c
    where c.id = any (p_cases)
  ), places as materialized (
    -- What the caller holds in each chapter, asked once for all of its cases.
    select place.organization_id, place.chapter_id,
      private.organization_steward_unassigned(me, place.chapter_id) as unassigned,
      private.actor_has_chapter_staff_role(me, place.chapter_id) as chapter_staff,
      private.has_organization_role(place.organization_id, array['advisor','admin','vp']) as officer,
      private.has_organization_role(place.organization_id, array['admin','vp']) as restricted_officer,
      (select policy.steward_grievances from private.chapter_access_policies policy
        where policy.chapter_id = place.chapter_id) as stewards_read,
      may_steward and exists (select 1 from public.chapters home
        where home.id = place.chapter_id and home.organization_id = org
          and (not private.staff_mfa_required(home.organization_id) or private.has_second_factor(me))) as steward_place,
      may_steward and (private.chapter_organization_role_allowed(place.chapter_id, array['steward'])
        or private.member_has_chapter_role(place.chapter_id, array['steward'])
        or exists (select 1 from public.member_role_chapters held
          join public.chapters home on home.id = place.chapter_id
          join public.chapters source on source.id = held.chapter_id and source.organization_id = home.organization_id
          join public.member_chapter_memberships membership on membership.chapter_id = held.chapter_id
            and membership.user_id = held.user_id and membership.status = 'active'
          join private.chapter_access_policies policy on policy.chapter_id = held.chapter_id
            and policy.steward_breadth = 'local' and policy.steward_grievances
          join private.chapter_access_policies target_policy on target_policy.chapter_id = home.id
            and target_policy.steward_grievances
          where held.user_id = me and held.role = 'steward'
            and private.member_has_chapter_role(held.chapter_id, array['steward']))) as steward_chapter_wide,
      may_steward and private.role_covers_unlisted(me, place.chapter_id, 'steward') as steward_unlisted,
      steward_hat and private.engagement_user_in_organization(place.organization_id, me) as steward_in_union,
      may_coordinate and private.actor_role_covers_member(me, place.chapter_id, 'coordinator', null, true) as coordinator_whole,
      may_coordinate and private.role_covers_unlisted(me, place.chapter_id, 'coordinator') as coordinator_unlisted
    from (select distinct wanted.organization_id, wanted.chapter_id from wanted
      where wanted.organization_id is not null and wanted.chapter_id is not null) place
  ), coordinated as materialized (
    select private.staff_visible_member_ids('coordinator') as user_id
    where may_coordinate
  ), listed as materialized (
    select private.role_listed_people(me, null, 'steward') as user_id
    where may_steward
  ), coordinator_listed as materialized (
    select private.role_listed_people(me, null, 'coordinator') as user_id
    where may_coordinate
  ), reached as materialized (
    select w.id, w.own, w.undone, w.is_restricted, w.my_steward_case, w.my_coordinator_case, w.granted, w.private_identity, w.case_row,
      p.unassigned, p.steward_in_union, p.chapter_staff, p.officer, p.restricted_officer, p.stewards_read,
      w.organization_id = org as in_my_organization,
      -- private.coordinator_covers_case in two halves. The first is a member of
      -- the case's own chapter. The second is somebody who left that chapter and
      -- not the union, for the whole chapter's coordinator, or for the one of the
      -- unit they were in, as private.role_covers_case decides (#16048): a unit
      -- that still names them, or the default unit, which names nobody;
      -- and a case shared with the caller, or of somebody who left the union,
      -- under the rule about the person.
      case when not may_coordinate or w.organization_id is distinct from org or not w.active_member then false
        when p.coordinator_whole then true
        when not p.coordinator_unlisted and w.user_id not in (select coordinator_listed.user_id from coordinator_listed) then false
        else private.actor_role_covers_member(me, w.chapter_id, 'coordinator', w.user_id, true) end as covered,
      (may_coordinate and w.organization_id = org and w.in_chapter_union and (p.coordinator_whole
          or (not w.active_member and (p.coordinator_unlisted or w.user_id in (select coordinator_listed.user_id from coordinator_listed))
            and private.role_covers_case(me, 'coordinator', w.chapter_id, w.user_id))))
        or (coalesce(w.user_id in (select coordinated.user_id from coordinated), false)
          and (w.granted or (w.organization_id = org and not w.in_case_union))) as kept,
      -- private.chapter_grievance_steward_scope
      case when not p.steward_place then false
        when not w.active_member then false
        when p.steward_chapter_wide then true
        when not p.steward_unlisted and w.user_id not in (select listed.user_id from listed) then false
        else private.actor_role_covers_member(me, w.chapter_id, 'steward', w.user_id, true) end as stewarded
    from wanted w
    join places p on p.organization_id = w.organization_id and p.chapter_id = w.chapter_id
  ), judged as (
    select r.*, r.covered or r.kept as coordinated,
      -- private.case_scope_and_identity_allowed, asked only for a case that
      -- something else in the two rules reaches.
      case
        when r.undone then false
        when r.own then true
        when not (r.my_steward_case or r.my_coordinator_case or r.covered or r.kept or r.officer or r.stewarded or may_coordinate) then false
        when r.unassigned and not r.granted then false
        when not limited and not r.private_identity then true
        else private.actor_case_scope_and_identity_allowed(me, r.case_row) end as in_scope
    from reached r
  ), visible as (
    -- The restriction clause of private.member_case_row_visible
    select j.*, j.in_scope and (not j.is_restricted or j.own or (j.my_steward_case and steward_hat)
      or j.my_coordinator_case or j.restricted_officer or j.granted) as row_visible
    from judged j
  )
  select v.id,
    -- private.casework_staff_can_read, with private.casework_staff_can_access
    coalesce(case
      when v.in_scope and v.chapter_staff
        and (v.my_steward_case or v.my_coordinator_case or v.coordinated or v.officer)
        and (not v.is_restricted or v.my_steward_case or v.my_coordinator_case or v.restricted_officer or v.granted) then true
      when not v.own and not v.is_restricted and v.in_my_organization and coalesce(v.stewards_read, true)
        and v.stewarded and v.row_visible then true
      when v.in_scope and v.covered and (not v.is_restricted or v.my_coordinator_case or v.granted) then true
      else false end, false),
    -- private.chapter_case_readable
    coalesce(v.row_visible and (v.own or (v.my_steward_case and v.steward_in_union) or v.coordinated
      or (not v.is_restricted and coalesce(v.stewards_read, false) and v.stewarded)), false),
    -- private.coordinator_covers_case
    coalesce(v.coordinated, false)
  from visible v
  union all
  -- A case without a chapter or an organization is rare; it is asked one at a time.
  select w.id, coalesce(private.casework_staff_can_read(w.id), false), coalesce(private.chapter_case_readable(w.case_row), false),
    coalesce(private.coordinator_covers_case(w.case_row), false)
  from wanted w
  where w.organization_id is null or w.chapter_id is null;
end;
$function$;

drop function private.coordinator_queue_page(text, date, uuid, integer);
drop function private.desk_queue_cases(text);
drop function private.coordinator_role_chapters();

-- Only the shared notice writer is reachable from a deletion trigger. Move
-- its exact review pin with the function, refusing a missing or changed review.
do $notice_review$
begin
  update private.account_lifecycle_trigger_review
  set definition_hash = '87c1884c563607211e46e363da019a90'
  where kind = 'function' and schema_name = 'private' and table_name = ''
    and object_name = 'notify_member(p_user_id uuid, p_key text, p_args jsonb, p_kind text)'
    and definition_hash = 'b961f16955d3d8c95005de9897a9a8d8'
    and pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notify_member(uuid,text,jsonb,text)'::regprocedure))
      = '87c1884c563607211e46e363da019a90';
  if not found then
    raise exception 'notify_member lifecycle review changed' using errcode = '55000';
  end if;
end;
$notice_review$;

commit;
