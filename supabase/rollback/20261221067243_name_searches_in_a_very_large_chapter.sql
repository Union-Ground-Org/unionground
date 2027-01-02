-- Undo of supabase/migrations/20261221067243_name_searches_in_a_very_large_chapter.sql: the former three bodies.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $installed$
declare
  changed text;
begin
  select reviewed.signature into changed
  from (values
    ('public.list_steward_forms(text,text,text,timestamp with time zone,uuid,integer)', '62c67eb62949669788e6c121894c7e1e'),
    ('public.list_case_member_candidates(text)', '6477578f7b25bef27fe24e2fb72b493b'),
    ('public.search_coordinator_people_candidates(uuid,text)', '610617d352f77ef76f487e5d92203f8b'),
    ('private.steward_open_forms_for_caller(text)', '37465fbb7cc38fe074efa7b2ebd4b775')
  ) reviewed(signature, body_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(reviewed.signature)
  where pg_catalog.md5(p.prosrc) is distinct from reviewed.body_md5
  order by 1 limit 1;
  if changed is not null then
    raise exception 'large chapter search was changed after this file: %', changed using errcode = '55000';
  end if;
end;
$installed$;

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

drop function private.steward_open_forms_for_caller(text);

notify pgrst, 'reload schema';
commit;
