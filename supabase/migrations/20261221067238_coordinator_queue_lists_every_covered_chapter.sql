-- Preparation for #16459 and #16514, and nothing more. It replaces the version
-- of this file that was merged on December 26, 2026 and never ran on any site.
--
-- What it changes:
-- * private.notify_member can take the chapter of a case from its caller
--   (notice_case_chapter_id), for the four notices of a new case only. Nobody
--   passes it yet, so every notice is the same as before.
-- * private.case_reads_for_caller no longer asks case by case about a member the
--   coordinator covers when that coordinator is also a Steward of one unit, and
--   asks about a hidden identity once per case. Same answers, less work.
-- * private.coordinator_role_chapters, private.desk_queue_cases and
--   private.coordinator_queue_page are added. Nothing calls them, and no role a
--   client signs in with may execute them.
--
-- What it leaves as it is: the Case queue and its order, the due list and
-- private.coordinator_due_case_ids, the figures, trends and dashboards, Compass,
-- which notice of a new case is sent and the correction of its chapter
-- afterwards. So the queue still lists the open chapter and shared cases only.
-- A later change of its own switches those over.
--
-- Only the lifecycle review pin for notify_member changes. No member data, table
-- definitions, policies or indexes change. Rollback: the file of the same name in
-- supabase/rollback.
begin;
-- Empty, so that a definition below names the schema of every type.
set local search_path = '';
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  -- What this file replaces or leaves in use: definition, owner and rights.
  select pg_catalog.string_agg(expected.routine, ', ' order by expected.routine) into changed
  from (values
    ('private.notify_member(uuid, text, jsonb, text)', '87c1884c563607211e46e363da019a90', 'postgres=X/postgres'),
    ('private.case_reads_for_caller(uuid[])', '1d0ac0056b40fa5f295e910829330ce5', 'postgres=X/postgres'),
    ('private.notify_new_case_reader(uuid, public.member_cases, text)', '25e17e638b00b2272d48f16e9115f706', 'postgres=X/postgres'),
    ('private.coordinator_due_case_ids()', '28a801baa6e91a4ab5707b87bafbd2a2', 'authenticated=X/postgres postgres=X/postgres'),
    ('private.casework_dashboard_open_cases()', '7ca31343fd39bad8c4c18026ce086834', 'postgres=X/postgres'),
    ('public.list_coordinator_cases(text, date, uuid, integer)', '8b7816bd0bcab3a3848a548b957931f6', 'authenticated=X/postgres postgres=X/postgres service_role=X/postgres'),
    ('public.get_coordinator_kpis()', '797ed6393cb726cc7cb09edd1345ef88', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.get_coordinator_desk_trends(text, integer)', 'b4fd6c7ef0521b1b41ec251f43128981', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_dashboard_median_days_per_step()', 'ea4548f41c594a8b5ad6175955c25b25', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.casework_dashboard_open_case_tiles()', 'bcd07e35c56d6e845aaae9c9f1412de0', 'authenticated=X/postgres postgres=X/postgres'),
    ('public.get_compass_staff_data_context(text[])', 'c1642e37addeb225200c5d7f275b0281', 'authenticated=X/postgres postgres=X/postgres')
  ) expected(routine, definition_md5, rights)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.routine)
  where pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) is distinct from expected.definition_md5
    or p.proowner::pg_catalog.regrole::text is distinct from 'postgres'
    or (select pg_catalog.string_agg(held::text, ' ' order by held::text collate "C") from pg_catalog.unnest(p.proacl) held)
      is distinct from expected.rights;
  if changed is not null then
    raise exception 'reviewed predecessor changed: %', changed using errcode = '55000';
  end if;
  -- Any of these names is a trace of the version that never ran, or of a later one.
  select pg_catalog.string_agg(p.oid::pg_catalog.regprocedure::text, ', ') into changed
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where (n.nspname, p.proname) in (('private', 'coordinator_role_chapters'), ('private', 'desk_queue_cases'),
    ('private', 'coordinator_queue_page'), ('public', 'list_my_coordinator_chapters'), ('public', 'list_coordinator_chapter_stewards'));
  if changed is not null then
    raise exception 'already installed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create function private.coordinator_role_chapters()
returns setof text language plpgsql stable security definer set search_path = ''
as $function$
declare
  me uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  -- The chapters of the open union where the signed-in person is a coordinator in
  -- some form: for the union, in the chapter, or over a group that holds it. A
  -- place, not a right: private.role_covers_case decides about each case.
  if me is null or org is null or not private.person_may_hold_role(me, 'coordinator') then
    return;
  end if;
  return query
  select place.id from public.chapters place
  where place.organization_id = org
    and (exists (select 1 from public.organization_role_grants held
        where held.organization_id = org and held.user_id = me and held.role = 'coordinator')
      or exists (select 1 from private.effective_chapter_roles held
        join public.member_chapter_memberships belongs on belongs.user_id = held.user_id
          and belongs.chapter_id = held.chapter_id and belongs.status = 'active'
        where held.chapter_id = place.id and held.user_id = me and held.role = 'coordinator')
      or place.id in (select reach.chapter_id from private.group_anchor_chapters(me, 'coordinator') reach));
end;
$function$;
revoke all on function private.coordinator_role_chapters() from public, anon, authenticated, service_role;
comment on function private.coordinator_role_chapters() is
  '#16459: the chapters of the open union where the signed-in person holds the coordinator role in some form. It gives no access.';

create function private.desk_queue_cases(p_status text default null)
returns table(case_id uuid, staff_can_read boolean, readable boolean)
language plpgsql stable security definer set search_path = ''
as $function$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  open_chapter text := private.current_member_chapter();
  covered text[] := '{}'::text[];
  unions uuid[];
  shared uuid[];
  own uuid[];
  others uuid[] := '{}'::uuid[];
begin
  if me is null or private.mfa_satisfied() is not true then
    return;
  end if;
  -- The two bounds below are arrays and each statement reads member_cases once,
  -- joined to nothing, so that no plan reads it once per union or chapter (#14597).
  unions := array(select tenant.id from public.organizations tenant where tenant.kind = 'union');
  -- It only narrows what is asked about; the rule below decides each case.
  -- Only for the desk of a coordinator in the open chapter: whoever is a Steward
  -- here and a coordinator elsewhere has this chapter's figures here.
  if public.member_has_role(array['coordinator']) then
    covered := array(select place from private.coordinator_role_chapters() place where place is distinct from open_chapter);
  end if;
  shared := array(select held.case_id from public.casework_access_grants held
    where held.grantee_user_id = me and held.revoked_at is null);
  own := array(
    select c.id from public.member_cases c
    where c.organization_id = org and c.chapter_id = open_chapter
      and c.organization_id = any (unions) and (p_status is null or c.status = p_status));
  if pg_catalog.cardinality(covered) + pg_catalog.cardinality(shared) > 0 then
    others := array(
      select c.id from public.member_cases c
      where ((c.organization_id = org and c.chapter_id = any (covered)) or c.id = any (shared))
        and (c.organization_id = org and c.chapter_id = open_chapter) is not true
        and c.chapter_id is not null
        and c.organization_id = any (unions) and (p_status is null or c.status = p_status));
  end if;
  return query
  select reading.case_id, reading.staff_can_read, reading.readable
  from private.case_reads_for_caller(own) reading
  where reading.staff_can_read or reading.readable
  union all
  -- Another chapter's case only as its coordinator, and only when it also opens.
  select reading.case_id, reading.staff_can_read, reading.readable
  from private.case_reads_for_caller(others) reading
  where reading.coordinated and reading.staff_can_read and reading.readable;
end;
$function$;
revoke all on function private.desk_queue_cases(text) from public, anon, authenticated, service_role;
comment on function private.desk_queue_cases(text) is
  '#16459: the cases of the signed-in person''s desk, of one status or of all. The open chapter''s cases with what the person may do with each, for a Grievance coordinator in that chapter every other case they cover in the union, and the cases shared with the person. private.case_reads_for_caller decides each case; this function gives no access. Nothing calls it yet.';

create function private.coordinator_queue_page(p_focus text, p_after_deadline date, p_after_id uuid, p_limit integer)
returns uuid[]
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if public.member_has_role(array['coordinator']) is not true then
    return '{}'::uuid[];
  end if;
  return array(
    with listed as materialized (
      select c.id, c.deadline as own_date,
        case when p_focus = 'due' then next_deadline.due_on else c.deadline end as sort_date
      from public.member_cases c
      left join lateral (
        select upcoming.due_on, upcoming.days
        from private.case_next_deadline(c.id, c.deadline, c.time_zone) upcoming
        where p_focus = 'due'
      ) next_deadline on true
      where c.id = any (array(select queue.case_id from private.desk_queue_cases('active') queue where queue.readable))
        -- #15888: due by the deadline a case runs to next, an open step's or its
        -- own; seven days with today (#8568).
        and (p_focus <> 'due' or next_deadline.days between 0 and 6)
        and (p_focus <> 'arbitration' or c.step ~* 'arb' or c.step = 'Step 4')
    ), page_start as (
      -- #16347: an older client names the last row of a due page by the case's own
      -- date; the page goes on from the deadline the row was sorted by.
      select case when p_focus = 'due' then coalesce((
          select previous.sort_date from listed previous
          where previous.id = p_after_id
            and (p_after_deadline is null
              or (previous.own_date = p_after_deadline and previous.sort_date < previous.own_date))
        ), p_after_deadline) else p_after_deadline end as sort_date
    )
    select listed.id
    from listed cross join page_start
    where p_after_id is null
      or (page_start.sort_date is not null and (
        listed.sort_date > page_start.sort_date
        or (listed.sort_date = page_start.sort_date and listed.id > p_after_id)
        or listed.sort_date is null))
      or (page_start.sort_date is null and listed.sort_date is null and listed.id > p_after_id)
    order by listed.sort_date asc nulls last, listed.id asc
    limit p_limit);
end;
$function$;
revoke all on function private.coordinator_queue_page(text, date, uuid, integer) from public, anon, authenticated, service_role;
comment on function private.coordinator_queue_page(text, date, uuid, integer) is
  '#16459: the ids of one page of the signed-in Coordinator''s Case queue in its order. Prepared for public.list_coordinator_cases; nothing calls it yet.';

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

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id' - 'named_account_id' - 'notice_case_chapter_id')
  loop
    nameless_value := case when arg.key in ('name', 'member') then private.deleted_account_label(copy_row.lang) else arg.value end;
    nameless_title := pg_catalog.replace(nameless_title, '{' || arg.key || '}', nameless_value);
    nameless_body := pg_catalog.replace(nameless_body, '{' || arg.key || '}', nameless_value);
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key,
    case when p_kind = 'cases' and p_key in ('case.queue.new', 'case.queue.new.other_chapter', 'case.waiting.new', 'case.waiting.new.other_chapter')
        and p_args ? 'notice_case_chapter_id'
      then p_args ->> 'notice_case_chapter_id' else private.current_member_chapter() end,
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
  ), judged as materialized (
    select r.*, r.covered or r.kept as coordinated,
      -- private.case_scope_and_identity_allowed, asked only for a case that
      -- something else in the two rules reaches.
      case
        when r.undone then false
        when r.own then true
        when not (r.my_steward_case or r.my_coordinator_case or r.covered or r.kept or r.officer or r.stewarded or may_coordinate) then false
        when r.unassigned and not r.granted then false
        -- #16459: private.role_covers_case holds for a covered member, and it is one
        -- of the ways past a unit limit; so a list over many chapters is not asked
        -- case by case because its reader is a Steward of one unit as well.
        when not r.private_identity and (not limited or r.covered) then true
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

-- Only the shared notice writer is reachable from a deletion trigger. Move
-- its exact review pin with the function, refusing a missing or changed review.
do $notice_review$
begin
  update private.account_lifecycle_trigger_review
  set definition_hash = 'b961f16955d3d8c95005de9897a9a8d8'
  where kind = 'function' and schema_name = 'private' and table_name = ''
    and object_name = 'notify_member(p_user_id uuid, p_key text, p_args jsonb, p_kind text)'
    and definition_hash = '87c1884c563607211e46e363da019a90'
    and pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notify_member(uuid,text,jsonb,text)'::regprocedure))
      = 'b961f16955d3d8c95005de9897a9a8d8';
  if not found then
    raise exception 'notify_member lifecycle review changed' using errcode = '55000';
  end if;
end;
$notice_review$;

commit;
