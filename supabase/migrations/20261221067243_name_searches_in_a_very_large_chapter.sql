-- BUG-UNIONGROUND-NAME-SEARCH-FOLLOWUPS-AFTER-16381-20261225 (#16383), second part.
-- Three searches were slow in a chapter of 10,000 members, because the rule
-- about one person or one form was asked about every person or form with the
-- name: list_case_member_candidates with one argument (about 25 seconds for a
-- common name), list_steward_forms with 5,000 open grievance forms (6 to 9),
-- search_coordinator_people_candidates (1 to 5).
-- The first and the last now ask in name order until the 20 places are taken,
-- and only about people the role can reach at all. The Steward's forms are
-- worked out once for the list. The rules themselves do not change, and each
-- person or form shown still passes them. No table, policy, index or grant of
-- an existing function changes. It stands on 20261221067242: undo this first.
-- Rollback: supabase/rollback/20261221067243_name_searches_in_a_very_large_chapter.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare
  changed text;
begin
  select reviewed.signature into changed
  from (values
    ('public.list_steward_forms(text,text,text,timestamp with time zone,uuid,integer)', '5c65331b7c163d56593386497908b759'),
    ('public.list_case_member_candidates(text)', 'ff531f2fb5348e0b9312a5b04be6a07d'),
    ('public.search_coordinator_people_candidates(uuid,text)', '10774929e8fef79075f9d470792f6603')
  ) reviewed(signature, body_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(reviewed.signature)
  where pg_catalog.md5(p.prosrc) is distinct from reviewed.body_md5
  order by 1 limit 1;
  if changed is not null then
    raise exception 'large chapter search is not the reviewed text: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE FUNCTION private.steward_open_forms_for_caller(p_status text)
 RETURNS TABLE(id uuid, user_id uuid, submitted_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  -- The submitted and in-review forms the caller may read: the policies
  -- mfa_assurance, member_pin_step_up, member_forms_select and
  -- member_forms_case_identity_scope, worked out once for the whole list. The
  -- policies stay the reference. A grievance form was asked one at a time, about
  -- 1.5 ms each. A shared draft and an archived form are never submitted or in
  -- review.
  if me is null or private.mfa_satisfied() is not true or private.member_pin_session_restricted() then return; end if;
  return query
  with coverage as materialized (
    select private.steward_item_member_ids() as user_id
  ), only_here as materialized (
    select private.members_of_open_union_only() as user_id
  ), listed as materialized (
    select private.role_listed_people(me, null, 'steward') as user_id
  ), open_forms as materialized (
    select f as form_row, f.id, f.user_id, f.submitted_at, f.case_id, f.template_key, f.organization_id,
      f.user_id = me or (f.template_key = 'alliance_grievance' and public.caller_is_accepted_cosigner(f.id)) as own,
      f.user_id in (select only_here.user_id from only_here) and (f.organization_id is null or f.organization_id = org) as only_union
    from public.member_forms f
    where f.status in ('submitted', 'in_review') and (p_status = 'all' or f.status = p_status)
  ), readable as materialized (
    -- member_forms_select
    select o.* from open_forms o
    where o.own or (o.user_id in (select coverage.user_id from coverage)
      and (o.organization_id is null or o.organization_id = org)
      and (o.only_union or private.item_in_open_union(o.user_id, o.organization_id, coalesce(o.submitted_at, (o.form_row).created_at))))
  ), cases as materialized (
    select reading.case_id from private.case_reads_for_caller(
      array(select distinct r.case_id from readable r where r.case_id is not null and not r.own)) reading
    where reading.readable
  ), places as materialized (
    -- A grievance without a case, of somebody who belongs to this union alone
    -- and has a chapter of it open: the rule about the person, by chapter.
    select r.id, profile.chapter_id,
      exists (select 1 from public.organization_memberships union_member
        where union_member.organization_id = org and union_member.user_id = r.user_id and union_member.status = 'active')
      and exists (select 1 from public.member_chapter_memberships member
        where member.chapter_id = profile.chapter_id and member.user_id = r.user_id and member.status = 'active') as active_member
    from readable r
    join public.member_profiles profile on profile.id = r.user_id
    join public.chapters home on home.id = profile.chapter_id and home.organization_id = org
    where r.only_union and not r.own and r.case_id is null and r.template_key in ('grievance', 'alliance_grievance')
  ), reach as materialized (
    select place.chapter_id, private.actor_role_covers_member(me, place.chapter_id, 'steward', null, true) as whole,
      private.role_covers_unlisted(me, place.chapter_id, 'steward') as unlisted
    from (select distinct places.chapter_id from places) place
  )
  select r.id, r.user_id, r.submitted_at
  from readable r
  left join places on places.id = r.id
  left join reach on reach.chapter_id = places.chapter_id
  -- member_forms_case_identity_scope
  where case
    when r.own then true
    when r.case_id is not null then r.case_id in (select cases.case_id from cases)
    when r.template_key not in ('grievance', 'alliance_grievance') then true
    when places.id is null then private.member_form_scope_and_identity_allowed(r.form_row)
    when not places.active_member then false
    when reach.whole then true
    when not reach.unlisted and r.user_id not in (select listed.user_id from listed) then false
    else private.actor_role_covers_member(me, places.chapter_id, 'steward', r.user_id, true) end;
end;
$function$;
revoke all on function private.steward_open_forms_for_caller(text) from public, anon, authenticated, service_role;
-- list_steward_forms runs as the Steward who reads it.
grant execute on function private.steward_open_forms_for_caller(text) to authenticated;
comment on function private.steward_open_forms_for_caller(text) is
  '#16383: the submitted and in-review forms the caller may read, worked out once for a list as the read policies of public.member_forms decide it one form at a time. The policies stay the reference: tests/large-chapter-reads-db.test.js compares both for every kind of reach.';

CREATE OR REPLACE FUNCTION public.list_steward_forms(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'oldest'::text, p_after_submitted timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, template_key text, template_version integer, status text, answers jsonb, step integer, submitted_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := coalesce(nullif(private.fold_for_search(trim(coalesce(p_search, ''))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'submitted', 'in_review') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('oldest', 'newest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- #16383: which open forms the caller may read is worked out once for the
  -- list, by private.steward_open_forms_for_caller, and counted here. The rows
  -- shown still come through the caller's own form and profile policies.
  return query
  with visible_forms as materialized (
    select f.id, f.user_id, f.submitted_at
    from private.steward_open_forms_for_caller(p_status) f
    where (pattern is null or exists(select 1 from public.member_profiles search_profile
        where search_profile.id=f.user_id and private.fold_for_search(search_profile.full_name) like pattern)
        or f.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
  ), totals as (select count(*) as count from visible_forms),
  page as (
    select f.* from visible_forms f
    where p_after_id is null
      or (p_after_submitted is not null and (
        (p_sort='oldest' and f.submitted_at>p_after_submitted)
        or (p_sort is distinct from 'oldest' and f.submitted_at<p_after_submitted)
        or (f.submitted_at=p_after_submitted and (
          (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
        or f.submitted_at is null))
      or (p_after_submitted is null and f.submitted_at is null and (
        (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
    order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
      case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
      case when p_sort='oldest' then f.id end asc,
      case when p_sort is distinct from 'oldest' then f.id end desc
    limit page_limit
  )
  select f.id,f.user_id,f.template_key,f.template_version,f.status,f.answers,
    f.step::integer,f.submitted_at,coalesce(pr.full_name,away.full_name),coalesce(pr.initials,away.initials),totals.count
  from page shown join public.member_forms f on f.id=shown.id cross join totals left join public.member_profiles pr on pr.id=f.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id=f.user_id
  order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
    case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
    case when p_sort='oldest' then f.id end asc,
    case when p_sort is distinct from 'oldest' then f.id end desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_case_member_candidates(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
  person record;
  found jsonb := '[]'::jsonb;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward', 'coordinator', 'admin']) then
    raise exception 'steward, coordinator or admin role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) < 2 or pg_catalog.char_length(needle) > 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
    needle, '\', '\\'), '%', '\%'), '_', '\_');
  -- #16383: the three rules cost about 2.5 ms a person and were asked about
  -- everybody with the name. The people these roles can see at all come first;
  -- then the rules are asked in name order, until the list is full. The set
  -- only narrows: nobody is offered whom the rules do not admit.
  if private.member_pin_session_restricted() then return found; end if;
  for person in
    select p.id, p.full_name, ch.name as chapter_name
    from public.member_profiles p
    join public.chapters ch
      on ch.id = p.chapter_id
     and ch.organization_id = (select private.current_member_organization())
    join public.organization_memberships om
      on om.user_id = p.id
     and om.organization_id = ch.organization_id
     and om.status = 'active'
    where p.id <> caller
      and private.fold_for_search(p.full_name) like '%' || needle || '%' escape '\'
      and p.id in (select private.staff_visible_member_ids(role_seen.name)
        from pg_catalog.unnest(array['steward', 'coordinator', 'admin']) role_seen(name))
    order by p.full_name, p.id
  loop
    if private.chapter_case_intake_role_allows(person.id, 'steward')
       or private.chapter_case_intake_role_allows(person.id, 'coordinator')
       or private.chapter_case_intake_role_allows(person.id, 'admin') then
      found := found || pg_catalog.jsonb_build_object(
        'userId', person.id, 'fullName', person.full_name, 'chapterName', person.chapter_name);
      exit when pg_catalog.jsonb_array_length(found) = 20;
    end if;
  end loop;
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_coordinator_people_candidates(p_list uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  needle text;
  person record;
  found jsonb := '[]'::jsonb;
  everyone boolean;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.coordinator_people_list_allowed(p_list) then
    raise exception 'people access refused' using errcode = '42501';
  end if;

  -- Trim the same whitespace as the picker's String.trim(), before folding case.
  needle := pg_catalog.btrim(p_query,
    pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13)
    || pg_catalog.chr(32) || pg_catalog.chr(160) || pg_catalog.chr(5760)
    || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195)
    || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199)
    || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202)
    || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239)
    || pg_catalog.chr(8287) || pg_catalog.chr(12288) || pg_catalog.chr(65279));
  needle := private.fold_for_search(needle);
  if needle is null or pg_catalog.char_length(needle) not between 2 and 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;
  needle := pg_catalog.lower(needle);

  -- #16383: the rule was asked about everybody with the name. It admits only
  -- active members of the list's chapter, and for a coordinator of units or
  -- committees alone only the people those name. It is asked in name order,
  -- until the list is full, and still decides about each person offered.
  select private.regional_chapter_covers(l.organization_id, l.chapter_id)
      or private.role_covers_unlisted((select auth.uid()), l.chapter_id, 'coordinator')
    into everyone
  from private.coordinator_people_lists l where l.id = p_list;
  for person in
    select p.id, p.full_name, ch.name as chapter_name
    from private.coordinator_people_lists l
    join public.chapters ch on ch.organization_id = l.organization_id and ch.id = l.chapter_id
    join public.organization_memberships om on om.organization_id = l.organization_id and om.status = 'active'
    join public.member_profiles p on p.id = om.user_id
    where l.id = p_list and l.archived_at is null
      and exists (select 1 from public.member_chapter_memberships m
        where m.user_id = p.id and m.chapter_id = l.chapter_id and m.status = 'active')
      and (everyone or p.id in (select private.role_listed_people((select auth.uid()), l.chapter_id, 'coordinator')))
      -- Literal substring: %, _ and backslash are ordinary input.
      and pg_catalog.strpos(private.fold_for_search(p.full_name), needle) > 0
    order by p.full_name, p.id
  loop
    if private.coordinator_people_target_allowed(p_list, person.id) then
      found := found || pg_catalog.jsonb_build_object(
        'userId', person.id, 'fullName', person.full_name, 'chapterName', person.chapter_name);
      exit when pg_catalog.jsonb_array_length(found) = 20;
    end if;
  end loop;
  return found;
end;
$function$;

notify pgrst, 'reload schema';
commit;
