-- BUG-UNIONGROUND-NAME-SEARCHES-MISS-ACCENTS-20261224 (#15981)
-- A search for a person compared small letters only, so "Adrian" did not find
-- "Adrián" and "Adrián" did not find "Adrian". Every search of a person's name
-- now folds both sides with one function, private.fold_for_search, the twin of
-- foldForSearch in src/lib/nameSearch.js.
--
-- Each function below is its latest text with only the comparing lines
-- changed; a different predecessor stops the file. Who may search, the
-- shortest and longest text, the page sizes, the order and the names shown
-- stay as they are. The shortest length is measured on the folded text, so an
-- accent typed as its own character does not count as a letter. No table, row,
-- policy or grant of an existing function changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare changed text;
begin
  select expected.signature into changed
  from (values
      ('public.admin_search_members(text)', 'd0d51384ebbe7b8cb3b00bdd9b418fa9'),
      ('public.admin_search_recovery_members(text)', '5ff246648018c243825d9482913f8a5f'),
      ('public.export_intake_requests(uuid,uuid,text,text,text)', 'a43048a69f06012ab39b2eee60e91a0e'),
      ('public.get_admin_member_directory(text,text,uuid,integer)', 'a3b372b38e3581e2f87eccdd42e6eda1'),
      ('public.get_chapter_access_workspace(text,integer,integer,integer,text)', 'b24a0cc4e8999a21e8f05cc825cf0300'),
      ('public.get_chapter_roster_office(text,text)', '00c2075ba15a6e95f0544cb08e00a98a'),
      ('public.get_dues_workspace(text,text,date,uuid,integer,text)', 'e8bd125c5a0ded315e19a32fa15023b4'),
      ('public.get_free_cosmetics(uuid,text)', 'af60b0810b7023f2b554be719911f0d2'),
      ('public.get_member_operations_directory(text,text,uuid,integer)', '66a6922e1044c24f4e9e20b79860371d'),
      ('public.list_approved_member_forms(text,timestamp with time zone,uuid,integer)', '21234c0ba2931807dd7e9ce5b32ab149'),
      ('public.list_case_member_candidates(text)', 'eac0ad29bb61867f1caf668b53f33232'),
      ('public.list_case_member_candidates(text,text,text)', '6f08786df00552e1f235155d64e3c30b'),
      ('public.list_channel_mention_candidates(uuid,text,integer)', '46006c2f29649589b481f4359b291a00'),
      ('public.list_chapter_finance_members(uuid,text,integer,text)', '18f04754cd73f72bdfa6c53e839917ee'),
      ('public.list_cross_chapter_peers(text,integer,integer)', '8e141659807164c1a6b792bbb0cadf13'),
      ('public.list_intake_requests(uuid,uuid,text,text,text,timestamp with time zone,uuid,integer)', '1d247c8077993b12ef49ffef4330a7d3'),
      ('public.list_legal_hold_conversations(text,integer)', '72d231ee8e558c619278e6ba197a35e4'),
      ('public.list_member_handoffs_v2(text,text,timestamp with time zone,uuid,integer)', 'ffbf900805e71d6c4bfbfa083fb8c5cb'),
      ('public.list_steward_conversations(text,text,timestamp with time zone,uuid,integer)', '5da018242913dbc509fc370e8eaed155'),
      ('public.list_steward_forms(text,text,text,timestamp with time zone,uuid,integer)', '427531955460f2b82e5367b2fea2bb84'),
      ('public.list_steward_requests(text,text,text,timestamp with time zone,uuid,integer)', 'ff6a4c85184cf87ac87d8ca83a765029'),
      ('public.mi1_get_automation_scope_options(text,text,text,integer,integer)', '8e0d417e40240c56212655c7311a2788'),
      ('private.search_organization_coordination_members(uuid,text)', '312e65085c8109f1ae10df49d1e982be'),
      ('public.search_chapter_seniority_members(text,text)', '031e9c8fa9b61603fe27dd223edd2b4f'),
      ('public.search_chapter_space_members(uuid,text,integer)', '63857272318620731129e27bd322dfa3'),
      ('public.search_coordinator_people_candidates(uuid,text)', '6706cebab56171e58a73341c35ee43ab'),
      ('public.search_handoff_members(text)', 'f76e8133309d7d558e8171745c5cc49d'),
      ('public.search_handoff_stewards(text)', '5fa1e9e13ecf9c896e4219a33057318f'),
      ('public.search_regional_rep_candidates(uuid,text)', '7ab97b6eeb3dfa32866998d3f9ad44cb'),
      ('public.search_twilio_sms_recipients(text)', '5ecc548294f94f926654d85d074c3c91')
    ) expected(signature, definition_md5)
  where pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(expected.signature)))
    is distinct from expected.definition_md5
  limit 1;
  if changed is not null then
    raise exception 'name search is not the reviewed text: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

create function private.fold_for_search(p_text text) returns text
language plpgsql immutable parallel safe set search_path = ''
as $function$
begin
  -- One byte for each character is plain ASCII: no accent to fold.
  if pg_catalog.octet_length(p_text) = pg_catalog.char_length(p_text) then
    return pg_catalog.lower(p_text);
  end if;
  -- Else the accents come off the decomposed letters: the combining marks of
  -- U+0300 through U+036F and the vowel points of Hebrew and Arabic. What is
  -- left is put together again, so a Korean syllable stays one character.
  return pg_catalog.lower(pg_catalog.normalize(pg_catalog.regexp_replace(pg_catalog.normalize(p_text, 'NFD'), '[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670]', '', 'g'), 'NFC'));
end;
$function$;
revoke all on function private.fold_for_search(text) from public, anon, authenticated, service_role;
-- The Steward's own lists run as the person who reads them.
grant execute on function private.fold_for_search(text) to authenticated;
comment on function private.fold_for_search(text) is
  'The one comparison of a typed name search: small letters without accents. Both the name and the typed text go through it; the name shown never does.';

CREATE OR REPLACE FUNCTION public.admin_search_members(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if caller is null or caller_org is null or caller_chapter is null
     or not (org_admin or private.member_has_chapter_role(caller_chapter, array['admin'])) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) < 2 then
    raise exception 'query too short' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
    needle, '\', '\\'), '%', '\%'), '_', '\_');
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', s.id,
      'fullName', s.full_name,
      'initials', s.initials,
      'memberSince', s.member_since,
      'chapterId', s.chapter_id,
      'chapterName', s.chapter_name,
      'roles', s.roles
    ) order by s.full_name, s.id)
    from (
      select p.id, p.full_name, p.initials, p.member_since,
        located.chapter_id, located.chapter_name,
        private.organization_member_roles(
          p.id, caller_org, case when org_admin then null else caller_chapter end
        ) as roles
      from public.member_profiles p
      join public.organization_memberships om
        on om.user_id = p.id
       and om.organization_id = caller_org
       and om.status = 'active'
      join lateral (
        select c.id as chapter_id, c.name as chapter_name
        from public.member_chapter_memberships cm
        join public.chapters c
          on c.id = cm.chapter_id
         and c.organization_id = caller_org
        where cm.user_id = p.id
          and cm.status = 'active'
          and (org_admin or c.id = caller_chapter)
        order by (c.id = p.chapter_id) desc, c.order_index, c.id
        limit 1
      ) located on true
      where private.fold_for_search(p.full_name) like '%' || needle || '%' escape '\'
      order by p.full_name, p.id
      limit 20
    ) s
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_search_recovery_members(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if caller is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter from public.member_profiles p where p.id = caller;
  if caller_chapter is null or pg_catalog.char_length(needle) < 2 then
    raise exception 'recovery unavailable' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', s.id,
      'fullName', s.full_name,
      'initials', s.initials,
      'memberSince', s.member_since,
      'roles', coalesce((
        select pg_catalog.jsonb_agg(r.role order by r.role)
        from public.member_roles r where r.user_id = s.id
      ), '[]'::jsonb)
    ) order by s.full_name, s.id)
    from (
      select p.id, p.full_name, p.initials, p.member_since
      from public.member_profiles p
      where p.chapter_id = caller_chapter
        and p.id <> caller
        and private.fold_for_search(p.full_name) like '%' || needle || '%' escape '\'
      order by p.full_name, p.id
      limit 20
    ) s
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.export_intake_requests(p_operator_user_id uuid, p_operator_session_id uuid, p_kind text, p_status text, p_search text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  search_text text;
  pattern text;
  rows_json jsonb;
  fetched integer;
  total integer;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.intake_review_require_operator(p_operator_user_id, p_operator_session_id);
  search_text := private.intake_review_filters(p_kind, p_status, p_search);
  pattern := case when search_text is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      coalesce(nullif(private.fold_for_search(search_text), ''), search_text), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select coalesce(pg_catalog.jsonb_agg(private.intake_review_row(r) order by r.last_submitted_at desc, r.id), '[]'::jsonb)
  into rows_json
  from (
    select s.*
    from public.public_interest_submissions s
    where s.organization_id is null
      and (p_kind is null or private.intake_review_kind(s.source) = p_kind)
      and (p_status is null or s.status = p_status)
      and (pattern is null
        or private.fold_for_search(s.email) like pattern
        or private.fold_for_search(coalesce(s.name, '')) like pattern
        or private.fold_for_search(coalesce(s.organization_name, '')) like pattern
        or s.campaign_code = pg_catalog.lower(search_text))
    order by s.last_submitted_at desc, s.id
    limit 5001
  ) r;

  fetched := pg_catalog.jsonb_array_length(rows_json);
  if fetched > 5000 then
    rows_json := rows_json - 5000;
  end if;
  total := pg_catalog.jsonb_array_length(rows_json);

  insert into private.intake_review_events (action, actor_user_id, kind_filter, status_filter, searched, row_count)
  values ('export', p_operator_user_id, p_kind, p_status, search_text is not null, total);

  return pg_catalog.jsonb_build_object('requests', rows_json, 'truncated', fetched > 5000);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_member_directory(p_query text DEFAULT NULL::text, p_after_name text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_mobile_staff_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
  -- Accents and capitals fold in private.fold_for_search, as in every name search.
  folded_needle text;
  cap integer := coalesce(p_limit, 25);
  result jsonb;
begin
  if caller is null or caller_org is null
     or not (org_admin
       or (caller_chapter is not null and (private.member_has_chapter_role(caller_chapter, array['admin'])
         or private.member_directory_officer(caller_org, caller_chapter)
         or private.chapter_roster_office_holder(caller_org, caller_chapter)))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if cap < 1 or cap > 50 then
    raise exception 'limit out of range' using errcode = '22023';
  end if;
  if (p_after_name is null and p_after_id is not null)
     or (p_after_name is not null and p_after_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  -- Decompose accented letters before matching, without changing the name
  -- returned to the caller or used by keyset pagination.
  if needle <> '' then
    folded_needle := private.fold_for_search(needle);
    if least(pg_catalog.char_length(needle), pg_catalog.char_length(folded_needle)) < 2 then
      raise exception 'query too short' using errcode = '22023';
    end if;
    needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      folded_needle, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  with candidates as materialized (
    select p.id, p.full_name, p.initials,
      p.member_since::integer as member_since_year,
      located.chapter_id, located.chapter_name, located.display_title,
      private.organization_member_roles(
        p.id, caller_org, case when org_admin then null else caller_chapter end
      ) as roles,
      -- Only the fields the member shared with administrators leave this row.
      case when d.details_visibility = 'admins' then d.pronouns end as shared_pronouns,
      case when d.details_visibility = 'admins' then d.job_title end as shared_job_title,
      case when d.details_visibility = 'admins' then d.worksite end as shared_worksite,
      case when d.details_visibility = 'admins' then d.shift end as shared_shift,
      case when d.details_visibility = 'admins' then d.classification end as shared_classification,
      case when d.phone_visibility = 'admins' then d.phone end as shared_phone
    from public.member_profiles p
    join public.organization_memberships om
      on om.user_id = p.id
     and om.organization_id = caller_org
     and om.status = 'active'
    join lateral (
      select c.id as chapter_id, c.name as chapter_name, cm.display_title
      from public.member_chapter_memberships cm
      join public.chapters c
        on c.id = cm.chapter_id
       and c.organization_id = caller_org
      where cm.user_id = p.id
        and cm.status = 'active'
        and (org_admin or c.id = caller_chapter)
      order by (c.id = p.chapter_id) desc, c.order_index, c.id
      limit 1
    ) located on true
    left join public.member_profile_details d on d.user_id = p.id
    where (needle = '' or private.fold_for_search(p.full_name)
        like '%' || needle || '%' escape '\')
      and (p_after_name is null or (p.full_name, p.id) > (p_after_name, p_after_id))
    order by p.full_name, p.id
    limit cap + 1
  ), page as (
    select * from candidates order by full_name, id limit cap
  )
  select pg_catalog.jsonb_build_object(
    -- The context these rows were read under; the export binds to it.
    'context', pg_catalog.jsonb_build_object('organizationId', caller_org, 'chapterId', caller_chapter),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', s.id,
        'fullName', s.full_name,
        'initials', s.initials,
        'memberSince', s.member_since_year,
        'chapterId', s.chapter_id,
        'chapterName', s.chapter_name,
        'displayTitle', s.display_title,
        'displayTitleEditable', private.member_invitation_chapter_administrable(s.chapter_id),
        'roles', s.roles,
        'profileDetails', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'pronouns', s.shared_pronouns,
          'jobTitle', s.shared_job_title,
          'worksite', s.shared_worksite,
          'shift', s.shared_shift, 'classification', s.shared_classification,
          'phone', s.shared_phone
        ))
      ) order by s.full_name, s.id)
      from page s
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then (
      select pg_catalog.jsonb_build_object('name', s.full_name, 'id', s.id)
      from page s order by s.full_name desc, s.id desc limit 1
    ) else null end
  ) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_access_workspace(p_chapter text, p_member_page integer DEFAULT 0, p_unit_page integer DEFAULT 0, p_committee_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- #14661 (owner pick 1A, project decision): an Advisor in reach
  -- (private.advisor_reaches_chapter) opens the panel too, to give and remove
  -- Steward, Grievance coordinator and Advisor from the Advisor desk.
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or private.advisor_reaches_chapter(p_chapter)) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  if p_member_page is null or p_unit_page is null or p_committee_page is null
    or p_member_page not between 0 and 10000 or p_unit_page not between 0 and 10000 or p_committee_page not between 0 and 10000
    or pg_catalog.char_length(coalesce(p_query,''))>120 then raise exception 'invalid access page' using errcode='22023'; end if;
  return (with members as materialized (
    select m.user_id,p.full_name from public.member_chapter_memberships m join public.member_profiles p on p.id=m.user_id
    join public.organization_memberships om on om.user_id=m.user_id and om.organization_id=private.current_member_organization() and om.status='active'
    where m.chapter_id=p_chapter and m.status='active' and (coalesce(p_query,'')='' or private.fold_for_search(p.full_name) like '%'||(select private.fold_for_search(p_query))||'%')
    order by m.user_id limit 31 offset p_member_page*30
  ), visible_members as materialized (select * from members order by user_id limit 30),
  units as materialized (select * from private.chapter_units where chapter_id=p_chapter order by id limit 31 offset p_unit_page*30),
  committees as materialized (select * from private.chapter_committees where chapter_id=p_chapter order by id limit 31 offset p_committee_page*30),
  organization_stewards as materialized (select s.*,profile.full_name from private.organization_steward_unit_assignments s join public.member_profiles profile on profile.id=s.user_id where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization() and (coalesce(p_query,'')='' or private.fold_for_search(profile.full_name) like '%'||(select private.fold_for_search(p_query))||'%') order by s.user_id limit 31 offset p_member_page*30)
  select pg_catalog.jsonb_build_object(
    'chapterId',p_chapter,'memberPage',p_member_page,'unitPage',p_unit_page,'committeePage',p_committee_page,
    'grantableRoles',(select pg_catalog.jsonb_agg(role order by role) from (
      select distinct role from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')
        and private.chapter_access_leadership(p_chapter)
      union select value from pg_catalog.unnest(case when private.member_has_chapter_role(p_chapter,array['admin']) or private.has_organization_role(private.current_member_organization(),array['admin']) then array['steward','coordinator','advisor','admin','vp'] else array[]::text[] end) value
      -- #14661: the three roles an Advisor in reach gives (set_member_access_role, 20261218279000).
      union select value from pg_catalog.unnest(case when private.advisor_reaches_chapter(p_chapter) then array['steward','coordinator','advisor'] else array[]::text[] end) value) allowed),
    'hasMoreMembers',((select pg_catalog.count(*)>30 from members) or (select pg_catalog.count(*)>30 from organization_stewards)),
    'hasMoreUnits',(select pg_catalog.count(*)>30 from units),
    'hasMoreCommittees',(select pg_catalog.count(*)>30 from committees),
    'policy',coalesce((select pg_catalog.to_jsonb(p) from private.chapter_access_policies p where chapter_id=p_chapter),pg_catalog.jsonb_build_object('steward_grievances',false,'steward_breadth','chapter')),
    'roles',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',role,'capability',capability) order by role,capability) from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')),
    'settings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)) from private.chapter_role_settings s where s.chapter_id=p_chapter),'[]'::jsonb),
    'members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.user_id,'name',m.full_name) order by m.user_id) from visible_members m),'[]'::jsonb),
    'grants',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId',r.user_id,'role',r.role,'unitId',s.unit_id,'committeeId',s.committee_id,'legacyChapterCoverage',coalesce(s.legacy_chapter_coverage,false),
      'scopeName',coalesce((select name from private.chapter_units u where u.id=s.unit_id),(select name from private.chapter_committees c where c.id=s.committee_id))))
      from public.member_role_chapters r join visible_members m on m.user_id=r.user_id
      left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role where r.chapter_id=p_chapter),'[]'::jsonb) || coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId',s.user_id,'name',s.full_name,'role','steward','unitId',s.unit_id,'committeeId',null,
      'legacyChapterCoverage',s.legacy_chapter_coverage,'organizationGrantBacked',true,
      'scopeName',(select name from private.chapter_units unit where unit.id=s.unit_id)) order by s.user_id)
      from (select * from organization_stewards order by user_id limit 30) s),'[]'::jsonb),
    -- #15832: everybody who holds a role in this chapter, whatever page or
    -- search of members is open: the first 200 by role and name, and how many.
    'holders',(with held as (
        select r.user_id,p.full_name,r.role::text as role,s.unit_id,s.committee_id,coalesce(s.legacy_chapter_coverage,false) as legacy,false as organization_backed
        from public.member_role_chapters r
        join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
        join public.member_profiles p on p.id=r.user_id
        join public.organization_memberships om on om.user_id=r.user_id and om.organization_id=private.current_member_organization() and om.status='active'
        left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role
        where r.chapter_id=p_chapter
        union all
        select s.user_id,p.full_name,'steward',s.unit_id,null,s.legacy_chapter_coverage,true
        from private.organization_steward_unit_assignments s join public.member_profiles p on p.id=s.user_id
        where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization()
      ), first as (select * from held order by role,pg_catalog.lower(full_name),user_id,organization_backed limit 200)
      select pg_catalog.jsonb_build_object('count',(select pg_catalog.count(*) from held),'rows',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId',f.user_id,'name',f.full_name,'role',f.role,'unitId',f.unit_id,'committeeId',f.committee_id,'legacyChapterCoverage',f.legacy,'organizationGrantBacked',f.organization_backed,
        'scopeName',coalesce((select name from private.chapter_units u where u.id=f.unit_id),(select name from private.chapter_committees c where c.id=f.committee_id)))
        order by f.role,pg_catalog.lower(f.full_name),f.user_id,f.organization_backed),'[]'::jsonb)) from first f),
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name,'isDefault',u.is_default,
      'members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_unit_member_ids(u.id,p_chapter) m(user_id) join visible_members v on v.user_id=m.user_id),'[]'::jsonb)) order by u.id)
      from (select * from units order by id limit 30) u),'[]'::jsonb),
    'committees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)||pg_catalog.jsonb_build_object('members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_committee_members m join visible_members v on v.user_id=m.user_id where m.committee_id=c.id),'[]'::jsonb)) order by c.id)
      from (select * from committees order by id limit 30) c),'[]'::jsonb)
  ));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_roster_office(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_org uuid;
  enabled boolean;
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  select c.organization_id into target_org from public.chapters c where c.id = p_chapter_id;
  if (select auth.uid()) is null or target_org is null or not private.mfa_satisfied()
     or target_org is distinct from private.current_member_organization()
     or not (private.has_organization_role(target_org, array['admin'])
       or (p_chapter_id = private.current_member_chapter()
         and private.member_has_chapter_role(p_chapter_id, array['admin']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if not private.roster_office_session() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  -- While the switch is off (held, or turned off by the organization) the
  -- office cannot be granted, so only people still holding it are listed,
  -- for an administrator to remove them.
  enabled := private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office');
  if pg_catalog.char_length(needle) > 120 then
    raise exception 'invalid query' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'enabled', enabled,
    'holders', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', h.user_id, 'name', h.full_name) order by h.full_name, h.user_id)
      from (
        select rc.user_id, p.full_name
        from public.member_role_chapters rc
        join public.member_profiles p on p.id = rc.user_id
        join public.member_chapter_memberships m on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        join public.organization_memberships om on om.user_id = rc.user_id and om.organization_id = target_org and om.status = 'active'
        where rc.chapter_id = p_chapter_id and rc.role = 'roster'
        order by p.full_name, rc.user_id
        limit 100
      ) h), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', c.user_id, 'name', c.full_name) order by c.full_name, c.user_id)
      from (
        select m.user_id, p.full_name
        from public.member_chapter_memberships m
        join public.member_profiles p on p.id = m.user_id
        join public.organization_memberships om on om.user_id = m.user_id and om.organization_id = target_org and om.status = 'active'
        where enabled and m.chapter_id = p_chapter_id and m.status = 'active'
          and not exists (select 1 from public.member_role_chapters rc
            where rc.user_id = m.user_id and rc.chapter_id = p_chapter_id and rc.role = 'roster')
          and (needle = '' or private.fold_for_search(p.full_name) like '%' || needle || '%' escape '\')
        order by p.full_name, m.user_id
        limit 25
      ) c), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_dues_workspace(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_due_on date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25, p_selected_hat text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  query_value text := nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), '');
  limit_value integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if query_value is not null and pg_catalog.char_length(query_value) > 120 then
    raise exception 'dues search too long' using errcode = '22023';
  end if;
  if p_status is not null
     and p_status not in ('open', 'partial', 'overdue', 'paid', 'waived') then
    raise exception 'invalid dues status' using errcode = '22023';
  end if;
  return (
    with calculated as (
      select obligation.*, batch.title as assessment_title, subject.user_id,
        coalesce(profile.full_name, 'Member') as member_label,
        coalesce((
          select sum(case event.event_kind
            when 'payment' then event.amount_cents
            when 'waiver' then event.amount_cents
            when 'credit_adjustment' then event.amount_cents
            when 'debit_adjustment' then -event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as settled_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'payment')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as paid_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'waiver')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as waived_cents,
        coalesce((
          select sum(case event.event_kind
            when 'credit_adjustment' then -event.amount_cents
            when 'debit_adjustment' then event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as adjustment_cents
      from public.dues_obligations obligation
      join public.dues_assessment_batches batch
        on batch.organization_id = obligation.organization_id
       and batch.id = obligation.batch_id
      join public.dues_member_subjects subject
        on subject.organization_id = obligation.organization_id
       and subject.id = obligation.member_subject_id
      left join public.member_profiles profile on profile.id = subject.user_id
      where obligation.organization_id = org
    ), classified as (
      select *, case
        when issued_cents - settled_cents <= 0
          and waived_cents > 0 and paid_cents = 0 then 'waived'
        when issued_cents - settled_cents <= 0 then 'paid'
        when paid_cents > 0 or waived_cents > 0
          or adjustment_cents < 0 then 'partial'
        when due_on < private.local_day(time_zone) then 'overdue'
        else 'open'
      end as standing
      from calculated
    ), filtered as (
      select * from classified
      where (p_due_on is null or due_on = p_due_on)
        and (p_status is null or standing = p_status)
        and (query_value is null
          or private.fold_for_search(member_label) like '%' || query_value || '%' escape '\'
          or private.fold_for_search(assessment_title) like '%' || query_value || '%' escape '\')
    ), page as (
      select * from filtered
      where p_after_id is null or id > p_after_id
      order by id
      limit limit_value + 1
    ), visible as (
      select * from page order by id limit limit_value
    )
    select pg_catalog.jsonb_build_object(
      'state', 'ready',
      'staff', true,
      'summary', pg_catalog.jsonb_build_object(
        'outstandingCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0)) from classified
        ), 0),
        'overdueCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0))
          from classified where due_on < private.local_day(time_zone)
        ), 0),
        'collectedCents', coalesce((select sum(paid_cents) from classified), 0),
        'memberCount', (select count(distinct member_subject_id) from classified)
      ),
      'obligations', pg_catalog.jsonb_build_object(
        'items', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id,
            'memberSubjectId', member_subject_id,
            'memberLabel', member_label,
            'assessmentTitle', assessment_title,
            'issuedCents', issued_cents,
            'settledCents', settled_cents,
            'balanceCents', greatest(issued_cents - settled_cents, 0),
            'dueOn', due_on,
            'standing', standing,
            'chapterId', chapter_id
          ) order by id) from visible
        ), '[]'::jsonb),
        'nextCursor', case
          when (select count(*) from page) > limit_value
          then (select id from visible order by id desc limit 1)
          else null
        end
      ),
      'chapters', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', chapter.id, 'name', chapter.name
        ) order by chapter.name)
        from public.chapters chapter
        where chapter.organization_id = org
      ), '[]'::jsonb),
      'provider', private.dues_provider_projection(org)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_free_cosmetics(p_organization_id uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; caller uuid := auth.uid(); can_grant boolean; result jsonb;
  directory_chapter text;
  can_read_directory boolean := false;
begin
  perform private.lock_case_graph_read();
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  can_grant := private.has_organization_role(org,array['admin']);
  -- A cosmetic history row alone does not authorize the actor's identity.
  -- Match get_admin_member_directory's organization, chapter and role checks.
  if private.current_member_organization() = org and not private.member_pin_session_restricted() then
    directory_chapter := private.current_member_chapter();
    can_read_directory := directory_chapter is not null
      and (can_grant or private.member_has_chapter_role(directory_chapter, array['admin'])
        or private.member_directory_officer(org, directory_chapter));
  end if;
  select jsonb_build_object('organizationId',org,'canGrant',can_grant,
    'points',private.free_cosmetic_points(caller,org),
    'items',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'kind',c.kind,
      'labelEn',c.label_en,'labelEs',c.label_es,'earned',a.id is not null,
      'selected',s.item_key=c.key,'price',pr.price_points,'websiteOnly',c.website_only) order by c.kind,c.key)
      from private.free_cosmetic_catalog c
      left join private.free_cosmetic_awards a on a.item_key=c.key and a.organization_id=org and a.user_id=caller
      left join private.free_cosmetic_selections s on s.item_key=c.key and s.organization_id=org and s.user_id=caller
      left join private.free_cosmetic_prices pr on pr.item_key=c.key and pr.organization_id=org
      where c.retired_at is null),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h."createdAt" desc,h.id) from (
      select a.id,a.user_id as "userId",a.item_key as "itemKey",a.granted_by as "grantedBy",
        a.source,a.reason,a.created_at as "createdAt",p.full_name as "memberName",
        a.points_spent as "pointsSpent",
        case when can_read_directory and a.source = 'admin' then (
          select nullif(pg_catalog.btrim(g.full_name), '')
          from public.member_profiles g
          where g.id = a.granted_by
            and exists (
              select 1 from public.organization_memberships gm
              where gm.user_id = g.id and gm.organization_id = org
                and gm.status = 'active' and gm.revoked_at is null
            )
            and exists (
              select 1 from public.member_chapter_memberships cm
              join public.chapters gc on gc.id = cm.chapter_id and gc.organization_id = org
              where cm.user_id = g.id and cm.status = 'active'
                and (can_grant or gc.id = directory_chapter)
            )
        ) end as "grantorDisplayName"
      from private.free_cosmetic_awards a left join public.member_profiles p on p.id=a.user_id
      where a.organization_id=org and (a.user_id=caller or can_grant)
      order by a.created_at desc,a.id limit 100) h),'[]'::jsonb),
    'recipients',case when can_grant then coalesce((select jsonb_agg(to_jsonb(r) order by r.name,r.id) from (
      select m.user_id as id,coalesce(nullif(p.full_name,''),'Member') as name
      from public.organization_memberships m left join public.member_profiles p on p.id=m.user_id
      where m.organization_id=org and m.status='active' and m.revoked_at is null
        and (coalesce(p_search,'')='' or private.fold_for_search(coalesce(p.full_name,'')) like '%' || (select private.fold_for_search(left(p_search,100))) || '%')
      order by name,m.user_id limit 100) r),'[]'::jsonb) else '[]'::jsonb end) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_member_operations_directory(p_query text DEFAULT NULL::text, p_after_name text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.require_member_operations_admin();
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
  cap integer := coalesce(p_limit, 25);
begin
  if cap not between 1 and 50 or (needle <> '' and pg_catalog.char_length(needle) < 2) then
    raise exception 'invalid directory request' using errcode = '22023';
  end if;
  if (p_after_name is null) <> (p_after_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return (
    with candidates as materialized (
      select profile.id, profile.full_name, profile.initials,
        located.chapter_id, located.chapter_name,
        private.organization_member_roles(profile.id, org, null) as roles,
        coalesce(operational.version, 0) as version,
        operational.updated_at,
        editor.full_name as updated_by_name,
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'memberNumber', operational.member_number, 'jobTitle', operational.job_title,
          'department', operational.department, 'workLocation', operational.work_location,
          'hireDate', operational.hire_date, 'membershipClass', operational.membership_class,
          'preferredLanguage', operational.preferred_language,
          'administrativeNotes', operational.administrative_notes
        )) as operational_profile
      from public.organization_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      left join public.organization_member_operational_profiles operational
        on operational.organization_id = membership.organization_id and operational.member_user_id = membership.user_id
      left join public.member_profiles editor on editor.id = operational.updated_by
      left join lateral (
        select chapter.id as chapter_id, chapter.name as chapter_name
        from public.member_chapter_memberships chapter_membership
        join public.chapters chapter on chapter.id = chapter_membership.chapter_id and chapter.organization_id = org
        where chapter_membership.user_id = membership.user_id and chapter_membership.status = 'active'
        order by (chapter.id = profile.chapter_id) desc, chapter.order_index, chapter.id limit 1
      ) located on true
      where membership.organization_id = org and membership.status = 'active' and membership.revoked_at is null
        and (needle = '' or private.fold_for_search(profile.full_name) like '%' || needle || '%' escape '\')
        and (p_after_name is null or (profile.full_name, profile.id) > (p_after_name, p_after_id))
      order by profile.full_name, profile.id limit cap + 1
    ), page as (select * from candidates order by full_name, id limit cap)
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', page.id, 'fullName', page.full_name, 'initials', page.initials,
        'chapterId', page.chapter_id, 'chapterName', page.chapter_name, 'roles', page.roles,
        'version', page.version, 'profile', page.operational_profile,
        'updatedAt', page.updated_at, 'updatedByName', page.updated_by_name
      ) order by page.full_name, page.id) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('name', page.full_name, 'id', page.id)
         from page order by page.full_name desc, page.id desc limit 1) else null end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_approved_member_forms(p_search text DEFAULT NULL::text, p_before_approved timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  needle text := nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_search, ''))), '');
  pattern text;
  covered uuid[];
  candidate record;
  looked integer := 0;
  page uuid[] := array[]::uuid[];
  at_approved timestamptz;
  at_id uuid;
  more boolean := false;
  items jsonb;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if (p_before_approved is null) <> (p_before_id is null) or pg_catalog.char_length(needle) > 100 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  org := private.current_member_organization();
  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- Only to look at fewer forms. Whether a form is shown, the two checks of the official copy say.
  covered := array(select visible.id from private.steward_item_member_ids() visible(id)) || caller;
  for candidate in
    select f.id, f.artifact_approved_at as approved_at
    from public.member_forms f
    where f.user_id = any(covered) and f.status = 'approved' and f.artifact_digest is not null and f.artifact_approved_at is not null
      and (f.organization_id is null or f.organization_id = org)
      and (p_before_id is null or (f.artifact_approved_at, f.id) < (p_before_approved, p_before_id))
      and (pattern is null or exists (select 1 from public.member_profiles p where p.id = f.user_id and private.fold_for_search(p.full_name) like pattern))
    order by f.artifact_approved_at desc, f.id desc
  loop
    -- At most 200 forms are asked about in one call. A page can then be short, or empty, and still have a next one.
    if pg_catalog.cardinality(page) = page_limit or looked = 200 then more := true; exit; end if;
    looked := looked + 1;
    at_approved := candidate.approved_at;
    at_id := candidate.id;
    if public.can_access_form_filing(candidate.id) and exists (select 1 from public.member_forms f
        where f.id = candidate.id and private.member_form_actor_scope_and_identity_allowed(caller, f)
          -- The caller's own form too belongs to one union, and this list is the open union's.
          and private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))) then
      page := page || candidate.id;
    end if;
  end loop;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', f.id, 'userId', f.user_id, 'memberName', member.full_name, 'memberInitials', member.initials,
      'templateKey', f.template_key, 'templateVersion', f.template_version,
      'templateScope', pg_catalog.to_jsonb(f)->>'template_scope',
      'approvedAt', f.artifact_approved_at, 'approvedByName', approver.full_name,
      -- The signature the official copy prints, and only its date.
      'signedAt', (select s.consented_at from private.member_form_signatures s
        where s.form_id = f.id and s.signer_kind = 'filer' and s.signer_user_id = f.user_id
          and s.signature_digest = f.filer_signature_digest and s.content_digest = f.content_digest))
      order by f.artifact_approved_at desc, f.id desc), '[]'::jsonb) into items
  from public.member_forms f
  left join public.member_profiles member on member.id = f.user_id
  left join public.member_profiles approver on approver.id = f.artifact_approved_by
  where f.id = any(page);
  return pg_catalog.jsonb_build_object('items', items,
    'next', case when more then pg_catalog.jsonb_build_object('approvedAt', at_approved, 'id', at_id) end);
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
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', found.id, 'fullName', found.full_name, 'chapterName', found.chapter_name
    ) order by found.full_name, found.id)
    from (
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
        and (private.chapter_case_intake_role_allows(p.id, 'steward')
             or private.chapter_case_intake_role_allows(p.id, 'coordinator')
             or private.chapter_case_intake_role_allows(p.id, 'admin'))
      order by p.full_name, p.id
      limit 20
    ) found
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_case_member_candidates(p_query text, p_acting_role text, p_expected_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare needle text; people uuid[]:=array[]::uuid[]; names text[]:=array[]::text[]; r record;
begin
  perform private.member_pin_require_full_session();
  if auth.uid() is null or not private.mfa_satisfied()
    or p_acting_role is null or p_acting_role not in ('steward','coordinator','admin')
    or not public.member_has_role(array[p_acting_role])
    or private.current_member_chapter() is distinct from p_expected_chapter_id
    or not private.case_intake_active(auth.uid(),p_expected_chapter_id) then
    raise exception 'case intake unavailable' using errcode='42501';
  end if;
  if p_query is null or length(p_query)>400 then raise exception 'invalid search' using errcode='22023'; end if;
  needle:=private.fold_for_search(private.case_intake_normalized_name(p_query));
  if length(needle) not between 2 and 100 then raise exception 'invalid search' using errcode='22023'; end if;
  -- Start from the people this role can see at all, then authorize matching
  -- names in order and stop once the page is full. The set only narrows: every
  -- person returned still passes the filing check itself.
  for r in select c.user_id,c.name_key from private.case_intake_chapter_names(p_expected_chapter_id) c
    where c.user_id<>auth.uid() and strpos(private.fold_for_search(c.name_key),needle)>0
      and c.user_id in (select private.staff_visible_member_ids(p_acting_role))
    order by c.name_key,c.user_id loop
    if private.case_intake_active(r.user_id,p_expected_chapter_id)
        and private.chapter_case_intake_role_allows(r.user_id,p_acting_role) then
      people:=people||r.user_id; names:=names||r.name_key;
      exit when cardinality(people)=21;
    end if;
  end loop;
  return (with matches as (
    select *, row_number() over(order by name_key,user_id) as n
    from private.case_intake_candidates(p_acting_role,p_expected_chapter_id,names)
    where user_id=any(people)
  ) select jsonb_build_object('has_more',count(*)>20,'candidates',coalesce(jsonb_agg(jsonb_build_object(
      'userId',user_id,'fullName',full_name,'chapterName',chapter_name,'unitName',unit_name,
      'is_ambiguous',is_ambiguous) order by n) filter(where n<=20),'[]'::jsonb)) from matches);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_channel_mention_candidates(p_space_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 8)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  space public.chapter_spaces%rowtype;
  org uuid;
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
  cap integer := least(greatest(coalesce(p_limit, 8), 1), 10);
  staff boolean;
  ordinary jsonb;
  regional jsonb := '[]'::jsonb;
  ordinary_keep integer;
  regional_keep integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 60 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  org := private.channel_settings_target(p_space_id);
  select s.* into space from public.chapter_spaces s where s.id = p_space_id;
  if not private.organization_feature_enabled(org, 'features.messaging.mentions') then
    return '[]'::jsonb;
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  staff := public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']);
  ordinary := coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', picked.id, 'name', picked.name, 'initials', picked.initials) order by picked.name, picked.id)
    from (
      select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
        coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
      from public.member_profiles p
      where p.id <> caller
        and (
          (staff and exists (
            select 1 from public.member_chapter_memberships cm
            where cm.user_id = p.id and cm.chapter_id = space.chapter_id and cm.status = 'active')
            and (
              p.id in (select private.staff_visible_member_ids(readable_role)
                from pg_catalog.unnest(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) readable_role)
              or p.id = space.created_by
              or exists (
                select 1 from public.chapter_space_members sm
                where sm.space_id = space.id and sm.user_id = p.id)))
          or exists (
            select 1 from public.chapter_thread_posts post
            join public.chapter_threads thread on thread.id = post.thread_id
            where thread.space_id = space.id and post.author_id = p.id and post.deleted_at is null)
          or exists (
            select 1 from private.member_roster_stewards_for_chapter(space.chapter_id) roster
            where roster.steward_id = p.id)
        )
        -- The name first: the rule is asked only about the people it finds.
        and case when needle = ''
          or private.fold_for_search(coalesce(p.full_name, '')) like needle || '%' escape '\'
          or private.fold_for_search(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\'
          then private.channel_member_can_read_space(p.id, space.id) else false end
      order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
      limit cap
    ) picked
  ), '[]'::jsonb);
  -- #14987: in a whole-chapter channel, anyone who can
  -- post may also mention a Regional rep whose region covers the chapter; it
  -- gets the author's name and the channel's name only (nameOnly), never the
  -- message, and the composer tells the author so.
  if space.visibility = 'chapter' and space.archived_at is null then
    regional := coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', picked.id, 'name', picked.name, 'initials', picked.initials, 'nameOnly', true) order by picked.name, picked.id)
      from (
        select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
          coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
        from public.member_profiles p
        where p.id <> caller
          and exists (select 1 from public.organization_role_grants g
            where g.organization_id = org and g.user_id = p.id and g.role = 'regional_rep')
          and (needle = ''
            or private.fold_for_search(coalesce(p.full_name, '')) like needle || '%' escape '\'
            or private.fold_for_search(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\')
          and not private.channel_member_can_read_space(p.id, space.id)
          and private.regional_rep_covers_chapter(p.id, org, space.chapter_id)
        order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
        limit cap
      ) picked
    ), '[]'::jsonb);
  end if;
  -- #15112: keep room for covered Regional reps when more readers match than
  -- the limit (up to half the list, at least one), and give unused room to
  -- the other part. Readers come first, then the name-only reps. Every person
  -- offered is one prepare_chapter_post_mentions keeps: readers as mentions,
  -- covered reps who cannot read as name-only notices; the caller, who would
  -- be the post's author, is never offered.
  regional_keep := least(pg_catalog.jsonb_array_length(regional), greatest(1, cap / 2));
  ordinary_keep := least(pg_catalog.jsonb_array_length(ordinary), cap - regional_keep);
  regional_keep := least(pg_catalog.jsonb_array_length(regional), cap - ordinary_keep);
  return coalesce((
    select pg_catalog.jsonb_agg(entry.value order by entry.part, entry.ordinality)
    from (
      select 1 as part, value, ordinality from pg_catalog.jsonb_array_elements(ordinary) with ordinality
      where ordinality <= ordinary_keep
      union all
      select 2 as part, value, ordinality from pg_catalog.jsonb_array_elements(regional) with ordinality
      where ordinality <= regional_keep
    ) entry
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_finance_members(p_org uuid, p_chapter text, p_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  perform private.chapter_finance_context(p_org,p_chapter);
  if not private.chapter_finance_can(p_chapter,'finance_roster') then raise exception 'finance roster access required' using errcode='42501'; end if;
  if p_page is null or p_page not between 0 and 10000 or p_query is null or char_length(p_query)>120 then raise exception 'invalid member page' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.full_name) order by m.user_id) from (
    select cm.user_id,p.full_name from public.member_chapter_memberships cm
    join public.organization_memberships om on om.user_id=cm.user_id and om.organization_id=p_org and om.status='active'
    join public.member_profiles p on p.id=cm.user_id
    where cm.chapter_id=p_chapter and cm.status='active' and (p_query='' or private.fold_for_search(p.full_name) like '%'||(select private.fold_for_search(p_query))||'%')
    order by cm.user_id limit 21 offset p_page*20) m),'[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_cross_chapter_peers(p_query text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  needle text := nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), '');
  page jsonb;
  more boolean;
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(coalesce(needle, '')) > 80
     or p_offset is null or p_offset not between 0 and 100000
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'list page unavailable' using errcode = '22023';
  end if;

  -- Name, display title and chapter only: no contact detail, membership data
  -- or casework travels through this list. Ordered by name, then id. One row
  -- past the page is read only to say whether there is another; rows are
  -- numbered within the page, so at most p_limit are returned.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', person.user_id,
           'name', person.name,
           'title', person.title,
           'chapters', pg_catalog.to_jsonb(person.chapters),
           'levels', pg_catalog.to_jsonb(person.levels)
         ) order by person.name, person.user_id) filter (where person.position <= p_limit), '[]'::jsonb),
         pg_catalog.count(*) > p_limit
    into page, more
  from (
    select fetched.*, pg_catalog.row_number() over (order by fetched.name, fetched.user_id) as position
    from (
      select found.*
      from (
        select peer.user_id,
          private.member_peer_profile_label(peer.user_id) ->> 'name' as name,
          -- Shown beside the name only; access is the level above.
          (pg_catalog.array_agg(nullif(pg_catalog.btrim(membership.display_title), '') order by peer.chapter_name, peer.chapter_id)
            filter (where nullif(pg_catalog.btrim(membership.display_title), '') is not null))[1] as title,
          pg_catalog.array_agg(distinct peer.chapter_name) as chapters,
          pg_catalog.array_agg(distinct peer.role) as levels
        from private.cross_chapter_reachable_peers(caller) peer
        join public.member_chapter_memberships membership
          on membership.user_id = peer.user_id and membership.chapter_id = peer.chapter_id
        group by peer.user_id
      ) found
      where needle is null
         or pg_catalog.strpos(private.fold_for_search(found.name), needle) > 0
         or exists (select 1 from pg_catalog.unnest(found.chapters) chapter(name) where pg_catalog.strpos(private.fold_for_search(chapter.name), needle) > 0)
      order by found.name, found.user_id
      offset p_offset
      limit p_limit + 1
    ) fetched
  ) person;

  return pg_catalog.jsonb_build_object(
    'available', exists (select 1 from private.cross_chapter_peer_caller_levels(caller)),
    'levels', coalesce((
      select pg_catalog.jsonb_agg(distinct mine.role)
      from private.cross_chapter_peer_caller_levels(caller) mine), '[]'::jsonb),
    'muted', exists (select 1 from private.cross_chapter_peer_mutes mute where mute.user_id = caller),
    'peers', page,
    'nextOffset', case when more then p_offset + p_limit end
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_intake_requests(p_operator_user_id uuid, p_operator_session_id uuid, p_kind text, p_status text, p_search text, p_before timestamp with time zone, p_before_id uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  search_text text;
  pattern text;
  page_size integer := coalesce(p_limit, 50);
  requests_json jsonb;
  fetched integer;
  total integer;
  has_more boolean;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.intake_review_require_operator(p_operator_user_id, p_operator_session_id);
  search_text := private.intake_review_filters(p_kind, p_status, p_search);
  if page_size not between 1 and 100 then
    raise exception 'invalid page size' using errcode = '22023';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'cursor needs both parts' using errcode = '22023';
  end if;
  pattern := case when search_text is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      coalesce(nullif(private.fold_for_search(search_text), ''), search_text), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- One statement, one snapshot: the page and whether an older page exists.
  select coalesce(pg_catalog.jsonb_agg(private.intake_review_row(r) order by r.last_submitted_at desc, r.id), '[]'::jsonb)
  into requests_json
  from (
    select s.*
    from public.public_interest_submissions s
    where s.organization_id is null
      and (p_kind is null or private.intake_review_kind(s.source) = p_kind)
      and (p_status is null or s.status = p_status)
      and (pattern is null
        or private.fold_for_search(s.email) like pattern
        or private.fold_for_search(coalesce(s.name, '')) like pattern
        or private.fold_for_search(coalesce(s.organization_name, '')) like pattern
        or s.campaign_code = pg_catalog.lower(search_text))
      and (p_before is null
        or s.last_submitted_at < p_before
        or (s.last_submitted_at = p_before and s.id > p_before_id))
    order by s.last_submitted_at desc, s.id
    limit page_size + 1
  ) r;

  fetched := pg_catalog.jsonb_array_length(requests_json);
  has_more := fetched > page_size;
  if has_more then
    requests_json := requests_json - page_size;
  end if;
  total := pg_catalog.jsonb_array_length(requests_json);

  insert into private.intake_review_events (action, actor_user_id, kind_filter, status_filter, searched, row_count)
  values ('list', p_operator_user_id, p_kind, p_status, search_text is not null, total);

  return pg_catalog.jsonb_build_object(
    'requests', requests_json,
    'hasMore', has_more,
    'cursorSubmittedAt', case when total > 0 then requests_json -> (total - 1) -> 'lastSubmittedAt' end,
    'cursorId', case when total > 0 then requests_json -> (total - 1) -> 'id' end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_legal_hold_conversations(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(conversation_id uuid, conversation_title text, member_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
begin
  caller := (select auth.uid());
  org := (select private.current_member_organization());
  if caller is null or org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 100000
     or pg_catalog.length(coalesce(p_search, '')) > 200 then
    raise exception 'invalid page' using errcode = '22023';
  end if;

  return query
  select v.id, v.title, p.full_name
  from public.member_conversations v
  join public.member_profiles p on p.id = v.user_id
  -- #15944: the conversation's own union, asked only of this union's people.
  where v.user_id in (select m.user_id from public.organization_memberships m where m.organization_id = org)
    and (v.organization_id is null or v.organization_id = org)
    and private.item_union(v.user_id, v.organization_id, v.created_at) = org
    and (coalesce(p_search, '') = ''
         or private.fold_for_search(p.full_name) like '%' || (select private.fold_for_search(p_search)) || '%'
         or private.fold_for_search(v.title) like '%' || (select private.fold_for_search(p_search)) || '%')
  order by v.updated_at desc, v.id
  limit 26 offset p_offset;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_handoffs_v2(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  actor uuid := (select auth.uid());
  needle text := nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), '');
  cap integer := coalesce(p_limit, 20);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  -- #15783: a chapter Steward reads the handoffs they are part of; the row
  -- test below (private.mi1_w2_handoff_visible) gives them no other.
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
     and not private.member_handoff_chapter_steward(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if cap not between 1 and 50 or (p_status is not null and p_status not in ('pending','acknowledged','declined','cancelled'))
     or (p_before_created_at is null) <> (p_before_id is null) or pg_catalog.char_length(coalesce(needle, '')) > 100 then
    raise exception 'invalid handoff list request' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select handoff.*, member.full_name as member_name,
        coalesce(from_profile.full_name, 'Unassigned') as from_name,
        to_profile.full_name as to_name
      from public.member_handoffs handoff
      join public.member_profiles member on member.id = handoff.member_user_id
      left join public.member_profiles from_profile on from_profile.id = handoff.from_steward_id
      join public.member_profiles to_profile on to_profile.id = handoff.to_steward_id
      where handoff.organization_id = org and private.mi1_w2_handoff_visible(org, handoff)
        and (p_status is null or handoff.status = p_status)
        and (needle is null or private.fold_for_search(member.full_name) like '%' || needle || '%' or private.fold_for_search(to_profile.full_name) like '%' || needle || '%')
        and (p_before_created_at is null or (handoff.created_at, handoff.id) < (p_before_created_at, p_before_id))
      order by handoff.created_at desc, handoff.id desc limit cap + 1
    ), page as (select * from candidates order by created_at desc, id desc limit cap)
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.id, 'memberId', page.member_user_id, 'memberName', page.member_name,
        'fromStewardId', page.from_steward_id, 'fromStewardName', page.from_name,
        'toStewardId', page.to_steward_id, 'toStewardName', page.to_name,
        'direction', case when page.to_steward_id = actor then 'incoming' when page.initiated_by = actor or page.from_steward_id = actor then 'outgoing' else 'overseen' end,
        'status', page.status, 'note', page.note, 'createdAt', page.created_at,
        'acknowledgedAt', page.acknowledged_at, 'resolvedAt', page.resolved_at,
        -- The same test the accept makes, so no action is offered that it refuses.
        'canAcknowledge', page.status = 'pending' and page.to_steward_id = actor and exists (
          select 1 from private.member_handoff_stewards(org, page.chapter_id) receiver
          where receiver.steward_id = actor),
        'canDecline', page.status = 'pending' and page.to_steward_id = actor,
        'canCancel', page.status = 'pending' and (
          page.initiated_by = actor or private.mi1_w2_handoff_can_oversee(org)
        )
      ) order by page.created_at desc, page.id desc) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('createdAt', page.created_at, 'id', page.id)
         from page order by page.created_at, page.id limit 1) else null end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_conversations(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_updated timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, title text, updated_at timestamp with time zone, member_name text, member_initials text, last_body text, last_sender_kind text, last_created_at timestamp with time zone, message_count bigint, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := nullif(private.fold_for_search(trim(coalesce(p_search, ''))), '');
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'awaiting') then
    raise exception 'unknown thread filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_updated is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- "Awaiting reply" is a property of the latest message, so the count has to
  -- evaluate the same latest-message subquery the page does — counting rows
  -- the page would not serve is exactly the KPI drift this wave removes.
  select count(*) into total
  from public.member_conversations c
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles pr
        where pr.id = c.user_id and private.fold_for_search(pr.full_name) like pattern)
      or c.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern))
    and (p_filter = 'all' or (
      select m.sender_kind from public.member_messages m
      where m.conversation_id = c.id and m.learning_removal_held_at is null
      order by m.created_at desc, m.id desc
      limit 1) = 'member');

  return query
  select c.id, c.user_id, c.title, c.updated_at,
         coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials),
         last.body, last.sender_kind, last.created_at,
         (select count(*) from public.member_messages mc where mc.conversation_id = c.id and mc.learning_removal_held_at is null),
         total
  from public.member_conversations c
  left join public.member_profiles pr on pr.id = c.user_id
  -- #15944: the name beside an item of this union while the member has another union open.
  left join private.steward_item_members_away() away on away.member_id = c.user_id
  left join lateral (
    select m.body, m.sender_kind, m.created_at
    from public.member_messages m
    where m.conversation_id = c.id and m.learning_removal_held_at is null
    order by m.created_at desc, m.id desc
    limit 1
  ) last on true
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles p2
        where p2.id = c.user_id and private.fold_for_search(p2.full_name) like pattern)
      or c.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
    and (p_filter = 'all' or last.sender_kind = 'member')
    and (p_after_id is null or (c.updated_at, c.id) < (p_after_updated, p_after_id))
  order by c.updated_at desc, c.id desc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_forms(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'oldest'::text, p_after_submitted timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, template_key text, template_version integer, status text, answers jsonb, step integer, submitted_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := nullif(private.fold_for_search(trim(coalesce(p_search, ''))), '');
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

  -- Materialize the RLS-authorized rows once for both count and page. No
  -- definer shortcut: the caller's existing form/profile policies still apply.
  return query
  with visible_forms as materialized (
    select f.*
    from public.member_forms f
    where f.status in ('submitted','in_review')
      and (p_status='all' or f.status=p_status)
      and (pattern is null or exists(select 1 from public.member_profiles search_profile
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
  from page f cross join totals left join public.member_profiles pr on pr.id=f.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id=f.user_id
  order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
    case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
    case when p_sort='oldest' then f.id end asc,
    case when p_sort is distinct from 'oldest' then f.id end desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_requests(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_after_created timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, user_id uuid, lesson_id text, status text, created_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  needle text := nullif(private.fold_for_search(trim(coalesce(p_search, ''))), '');
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'open', 'requested', 'acknowledged', 'closed') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('newest', 'oldest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_created is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into total
  from public.member_steward_requests r
  where (p_status = 'all'
      or (p_status = 'open' and r.status <> 'closed')
      or r.status = p_status)
    and (pattern is null or exists (
      select 1 from public.member_profiles pr
      where pr.id = r.user_id and private.fold_for_search(pr.full_name) like pattern)
      or r.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern));

  if p_sort = 'newest' then
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) < (p_after_created, p_after_id))
    order by r.created_at desc, r.id desc
    limit page_limit;
  else
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) > (p_after_created, p_after_id))
    order by r.created_at asc, r.id asc
    limit page_limit;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mi1_get_automation_scope_options(p_source text, p_chapter_id text DEFAULT NULL::text, p_search text DEFAULT ''::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid:=private.automation_v3_require_author(); chapters jsonb; people jsonb; chapter_total integer; people_total integer; open_chapters text[]; holders uuid[];
begin
 perform private.automation_v2_page_guard(p_page,p_page_size);
 if p_source is null or p_source not in ('task','case','appointment','event') or p_search is null or length(p_search)>80 then raise exception 'invalid scope filter' using errcode='22023'; end if;
 if p_chapter_id is not null and not exists(select 1 from public.chapters where id=p_chapter_id and organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id)) then raise exception 'chapter unavailable' using errcode='42501'; end if;
 select count(*) into chapter_total from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and (p_search='' or position((select private.fold_for_search(p_search)) in private.fold_for_search(name))>0);
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.name) order by x.name,x.id),'[]'::jsonb) into chapters from (select id,name from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and (p_search='' or position((select private.fold_for_search(p_search)) in private.fold_for_search(name))>0) order by name,id limit p_page_size offset (p_page-1)*p_page_size) x;
 open_chapters := array(select id from public.chapters where organization_id=org and (p_chapter_id is null or id=p_chapter_id) and private.actor_has_chapter_staff_role(auth.uid(),id));
 holders := array(select distinct held.user_id from pg_catalog.unnest(open_chapters) open_chapter(id) cross join lateral private.staff_role_holders(open_chapter.id, array['steward','coordinator','advisor','admin','vp']) held(user_id));
 select count(*) into people_total from public.member_profiles p
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=org and m.status='active'
 where (p_search='' or position((select private.fold_for_search(p_search)) in private.fold_for_search(p.full_name))>0)
 -- a role in one of these chapters counts whichever chapter the person has open (#16077)
 and case when p.id = any(holders) then exists(select 1 from public.member_chapter_memberships cm where cm.user_id=p.id and cm.status='active' and cm.chapter_id = any(open_chapters) and private.actor_has_chapter_staff_role(p.id,cm.chapter_id)) else false end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.full_name) order by x.full_name,x.id),'[]'::jsonb) into people from (
 select p.id,p.full_name from public.member_profiles p
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=org and m.status='active'
 where (p_search='' or position((select private.fold_for_search(p_search)) in private.fold_for_search(p.full_name))>0)
 -- a role in one of these chapters counts whichever chapter the person has open (#16077)
 and case when p.id = any(holders) then exists(select 1 from public.member_chapter_memberships cm where cm.user_id=p.id and cm.status='active' and cm.chapter_id = any(open_chapters) and private.actor_has_chapter_staff_role(p.id,cm.chapter_id)) else false end
 order by p.full_name,p.id limit p_page_size offset (p_page-1)*p_page_size) x;
 return jsonb_build_object('organizationId',org,'chapters',jsonb_build_object('rows',chapters,'total',chapter_total,'page',p_page,'pageSize',p_page_size),'assignees',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size),'recipients',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size)); end; $function$;

CREATE OR REPLACE FUNCTION private.search_organization_coordination_members(p_organization_id uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  organization uuid := private.current_member_organization();
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if (select auth.uid()) is null
    or organization is null
    or organization is distinct from p_organization_id
    or not private.mfa_satisfied()
    or not private.organization_coordination_is_staff(organization) then
    raise exception 'organization assignment role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) not between 2 and 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;

  return (
    with candidates as materialized (
      select profile.id, profile.full_name, profile.chapter_id
      from public.organization_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.organization_id = organization
        and membership.status = 'active'
        and pg_catalog.strpos(private.fold_for_search(profile.full_name), needle) > 0
      order by profile.full_name, profile.id
      limit 21
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'userId', candidate.id, 'name', candidate.full_name, 'chapterName', chapter.name
          ) order by candidate.full_name, candidate.id
        )
        from (select * from candidates order by full_name, id limit 20) candidate
        left join lateral (
          select c.name
          from public.member_chapter_memberships membership
          join public.chapters c on c.id = membership.chapter_id and c.organization_id = organization
          where membership.user_id = candidate.id and membership.status = 'active'
          order by (c.id = candidate.chapter_id) desc nulls last, c.order_index, c.id
          limit 1
        ) chapter on true
      ), '[]'::jsonb),
      'hasMore', (select count(*) > 20 from candidates)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_chapter_seniority_members(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 80 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  return coalesce((
    with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and (select private.seniority_staff_can_manage(p_chapter_id))
      and (
        (select private.member_has_chapter_role(p_chapter_id, array['steward','coordinator']))
        or (select private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator']))
        or ((select private.has_organization_role((select private.current_mobile_staff_organization()),array['steward']))
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
)
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', found.user_id, 'name', found.name, 'listed', found.listed) order by found.name, found.user_id)
    from (
      select membership.user_id,
        coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member') as name,
        exists (select 1 from private.chapter_seniority_entries e
          where e.chapter_id = p_chapter_id and e.user_id = membership.user_id and e.archived_at is null) as listed
      from public.member_chapter_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.chapter_id = p_chapter_id
        and membership.status = 'active'
        and private.seniority_chapter_member(p_chapter_id, membership.user_id)
        and membership.user_id in (select user_id from permitted_members)
        and (needle = '' or pg_catalog.strpos(private.fold_for_search(coalesce(profile.full_name, '')), needle) > 0)
      order by 2, 1
      limit 25
    ) found
  ), '[]'::jsonb);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_chapter_space_members(p_space_id uuid, p_query text, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare space public.chapter_spaces := private.assert_space_manager(p_space_id); clean text:=private.fold_for_search(btrim(coalesce(p_query,'')));
begin
  if char_length(clean)<2 then raise exception 'query too short' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(x.obj order by x.name) from (select p.full_name name,jsonb_build_object('userId',p.id,'fullName',p.full_name,'initials',p.initials) obj
    from public.member_profiles p where p.chapter_id=space.chapter_id and p.id<>space.created_by
      and private.fold_for_search(p.full_name) like '%'||clean||'%' and not exists(select 1 from public.chapter_space_members sm where sm.space_id=space.id and sm.user_id=p.id)
      and (p.id = (select auth.uid())
        or p.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))
    order by p.full_name limit least(greatest(coalesce(p_limit,20),1),50)) x),'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.search_coordinator_people_candidates(p_list uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  needle text;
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

  return (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', candidate.id, 'fullName', candidate.full_name, 'chapterName', candidate.chapter_name
    ) order by candidate.full_name, candidate.id), '[]'::jsonb)
    from (
      select p.id, p.full_name, ch.name as chapter_name
      from private.coordinator_people_lists l
      join public.chapters ch on ch.organization_id = l.organization_id and ch.id = l.chapter_id
      join public.organization_memberships om on om.organization_id = l.organization_id and om.status = 'active'
      join public.member_profiles p on p.id = om.user_id
      where l.id = p_list and l.archived_at is null
        -- Literal substring: %, _ and backslash are ordinary input.
        -- The name first: the rule is asked only about the people it finds.
        and case when pg_catalog.strpos(private.fold_for_search(p.full_name), needle) > 0
          then private.coordinator_people_target_allowed(p_list, p.id) else false end
      order by p.full_name, p.id
      limit 20
    ) candidate
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_handoff_members(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  chapter text := private.current_member_chapter();
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.mfa_satisfied() or not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) < 2 or pg_catalog.char_length(needle) > 100 then
    raise exception 'invalid search' using errcode = '22023';
  end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'userId', candidate.id, 'displayName', candidate.full_name
  ) order by candidate.full_name, candidate.id)
  from (
    select profile.id, profile.full_name
    from public.organization_memberships membership
    join public.member_profiles profile on profile.id = membership.user_id
    join public.member_chapter_memberships chapter_membership
      on chapter_membership.user_id = membership.user_id
      and chapter_membership.chapter_id = chapter
      and chapter_membership.status = 'active'
    where membership.organization_id = org and membership.status = 'active'
      and pg_catalog.strpos(private.fold_for_search(profile.full_name), needle) > 0
    order by profile.full_name, profile.id
    limit 20
  ) candidate), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_handoff_stewards(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  needle text := nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), '');
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if needle is not null and pg_catalog.char_length(needle) > 100 then
    raise exception 'search is too long' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', p.id,
      'displayName', coalesce(nullif(p.full_name, ''), p.first_name)
    ) order by p.full_name, p.id)
    from (
      select profile.id, profile.full_name, profile.first_name
      -- #15783: the Stewards of the caller's selected chapter too, and never
      -- the caller: a handoff goes to another person.
      from private.member_handoff_stewards(org, private.current_member_chapter()) receiver
      join public.member_profiles profile on profile.id = receiver.steward_id
      where receiver.steward_id is distinct from (select auth.uid())
        and (
          needle is null
          or pg_catalog.strpos(private.fold_for_search(profile.full_name), needle) > 0
          or pg_catalog.strpos(private.fold_for_search(profile.first_name), needle) > 0
        )
      order by profile.full_name, profile.id
      limit 20
    ) p
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_regional_rep_candidates(p_organization_id uuid, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  if char_length(private.fold_for_search(trim(coalesce(p_name,'')))) not between 3 and 120 then
    raise exception 'enter at least three characters' using errcode='22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('userId',m.id,'name',m.full_name,
      -- #15799: the active chapters beside the name, so two people are not mixed up. No contact details.
      'chapters',coalesce((select jsonb_agg(chapter.name order by chapter.name,chapter.id)
        from public.member_chapter_memberships held join public.chapters chapter
          on chapter.id=held.chapter_id and chapter.organization_id=p_organization_id
        where held.user_id=m.id and held.status='active'),'[]'::jsonb)) order by m.full_name,m.id)
    from (select p.id,p.full_name from public.organization_memberships om
      join public.member_profiles p on p.id=om.user_id
      where om.organization_id=p_organization_id and om.status='active' and p.id<>(select auth.uid())
        and strpos(private.fold_for_search(p.full_name),(select private.fold_for_search(trim(p_name))))>0
        and not exists(select 1 from public.organization_role_grants r
          where r.organization_id=om.organization_id and r.user_id=p.id and r.role='regional_rep')
      order by p.full_name,p.id limit 25) m),'[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_twilio_sms_recipients(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_integration_admin();
  needle text := private.fold_for_search(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if pg_catalog.char_length(needle) < 2 then raise exception 'query too short' using errcode = '22023'; end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', candidate.id, 'fullName', candidate.full_name,
      'chapterId', candidate.chapter_id, 'phoneLast4', pg_catalog.right(candidate.phone_e164, 4)
    ) order by candidate.full_name, candidate.id)
    from (select profile.id, profile.full_name, profile.chapter_id, preference.phone_e164
      from public.member_profiles profile
      join public.chapters chapter on chapter.id = profile.chapter_id and chapter.organization_id = org
      join public.organization_memberships organization_membership on organization_membership.organization_id = org and organization_membership.user_id = profile.id and organization_membership.status = 'active'
      join public.member_chapter_memberships chapter_membership on chapter_membership.user_id = profile.id and chapter_membership.chapter_id = profile.chapter_id and chapter_membership.status = 'active'
      join private.member_sms_preferences preference on preference.organization_id = org and preference.user_id = profile.id and preference.consented and preference.revoked_at is null
      where private.fold_for_search(profile.full_name) like '%' || needle || '%' escape '\'
      order by profile.full_name, profile.id limit 20) candidate
  ), '[]'::jsonb);
end;
$function$;

-- A function a trigger reaches keeps its review entry at its new text.
update private.account_lifecycle_trigger_review r set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where r.kind = s.kind and r.schema_name = s.schema_name and r.table_name = s.table_name
  and r.object_name = s.object_name and r.definition_hash is distinct from s.definition_hash
  and s.kind = 'function' and pg_catalog.split_part(s.object_name, '(', 1) = any (array[
    'admin_search_members', 'admin_search_recovery_members', 'export_intake_requests',
    'get_admin_member_directory', 'get_chapter_access_workspace', 'get_chapter_roster_office',
    'get_dues_workspace', 'get_free_cosmetics', 'get_member_operations_directory',
    'list_approved_member_forms',
    'list_case_member_candidates', 'list_channel_mention_candidates', 'list_chapter_finance_members',
    'list_cross_chapter_peers', 'list_intake_requests', 'list_legal_hold_conversations',
    'list_member_handoffs_v2', 'list_steward_conversations', 'list_steward_forms',
    'list_steward_requests', 'mi1_get_automation_scope_options', 'search_chapter_seniority_members',
    'search_chapter_space_members', 'search_coordinator_people_candidates', 'search_handoff_members',
    'search_handoff_stewards', 'search_organization_coordination_members', 'search_regional_rep_candidates',
    'search_twilio_sms_recipients'
  ]);
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after the name searches' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
