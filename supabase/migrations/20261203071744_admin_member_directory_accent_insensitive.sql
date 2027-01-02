-- BUG-UNIONGROUND-ADMIN-DIRECTORY-MISSES-UNACCENTED-QUERIES-20261202 (#11678)
-- Fold accents in display-name search. Keep the existing scoped reader,
-- grants, result fields, ordering and original-spelling cursor.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.get_admin_member_directory(text,text,uuid,integer)'::regprocedure)
    is distinct from '6cb726bcd4ed359241baecf8e9192e78' then
    raise exception 'unreviewed predecessor body: public.get_admin_member_directory(text,text,uuid,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_member_directory(text,text,uuid,integer)'::regprocedure))
    is distinct from 'ffdbbb8175e5f22a79de6559d7f4a16b' then
    raise exception 'unreviewed predecessor: public.get_admin_member_directory(text,text,uuid,integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.get_admin_member_directory(p_query text DEFAULT NULL::text, p_after_name text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 set search_path = ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_mobile_staff_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
  -- Unicode Combining Diacritical Marks (U+0300 through U+036F).
  diacritics constant text := '[' || pg_catalog.chr(768) || '-' || pg_catalog.chr(879) || ']';
  folded_needle text;
  cap integer := coalesce(p_limit, 25);
  result jsonb;
begin
  if caller is null or caller_org is null
     or not (org_admin
       or (caller_chapter is not null and (private.member_has_chapter_role(caller_chapter, array['admin'])
         or private.member_directory_officer(caller_org, caller_chapter)))) then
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
    folded_needle := pg_catalog.regexp_replace(pg_catalog.normalize(needle, 'NFD'), diacritics, '', 'g');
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
    where (needle = '' or pg_catalog.regexp_replace(pg_catalog.normalize(p.full_name, 'NFD'), diacritics, '', 'g')
        ilike '%' || needle || '%' escape '\')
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

commit;
