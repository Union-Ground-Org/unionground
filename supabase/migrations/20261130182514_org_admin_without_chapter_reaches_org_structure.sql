-- BUG-UNIONGROUND-ADMIN-IN-NO-CHAPTER-CANNOT-OPEN-ORG-STRUCTURE-OR-ADD-CHAPTER-20261123 (#9687)
--
-- An organization administrator whose profile names no chapter (a founder,
-- or an Admin of an organization that has no chapter yet, still holding an
-- active organization membership) was refused by the functions an
-- administrator uses to add or repair a chapter. Each took its organization
-- from private.current_member_organization(), which is null without a profile
-- chapter, and three of them also refused a null profile chapter before they
-- asked about the organization Administrator role.
--
-- The class, each restated from Main's installed definition with only these
-- edits:
--   public.get_admin_org_structure()                       Organization & chapters
--   public.create_admin_chapter(text,text,text,integer)     Add chapter
--   public.update_admin_chapter(text,text,text,integer)     edit a chapter
--   public.get_admin_member_directory(text,text,uuid,integer)  find a person (Multi-chapter membership)
--   public.get_member_chapter_memberships_for_admin(uuid)   a person's chapters (Multi-chapter membership)
-- The organization now comes from private.current_mobile_staff_organization(),
-- the resolver private.has_organization_role already compares against: it is
-- exactly private.current_member_organization() whenever the profile names a
-- chapter, so nothing changes for anyone who has one; with no profile chapter
-- it is the caller's single active organization, and null with two or more.
-- A null profile chapter no longer refuses an organization Administrator; it
-- still refuses every chapter-scoped path (chapter Admin, directory officer).
-- public.create_admin_chapter also selects the new chapter for a creator whose
-- profile names none, as public.grant_member_chapter_membership already does
-- for a granted chapter (20261104113000), and takes the message lifecycle lock
-- after the case-graph lock for that write, in the order the membership
-- writers take them. Grants and every other check are unchanged (CREATE OR
-- REPLACE keeps the ACL). public.grant_member_chapter_membership needs no
-- change: it takes the organization from the chapter it grants.
--
-- Stamped after Main's newest migration when the pull request was brought up to
-- Main on November 30, 2026; the predecessor guards still match Main there.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Source and complete-definition guards: newest Main, so a changed body,
-- security or header setting cannot be overwritten unreviewed.
do $c501_9687_predecessors$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='public.get_admin_org_structure()'::regprocedure)
    is distinct from 'e1ecc602da37e50ffaeac7a4791cbc6b' then
    raise exception 'unreviewed predecessor body: public.get_admin_org_structure()' using errcode='55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_org_structure()'::regprocedure))) is distinct from '4f636fde149da161067faee864327adb' then
    raise exception 'unreviewed predecessor: public.get_admin_org_structure()' using errcode='55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='public.create_admin_chapter(text,text,text,integer)'::regprocedure)
    is distinct from '7c493d834335d4a7e17daf4d47138925' then
    raise exception 'unreviewed predecessor body: public.create_admin_chapter(text,text,text,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.create_admin_chapter(text,text,text,integer)'::regprocedure))) is distinct from 'ab3e8a79fcd1dc3fddd9079d5c1717a6' then
    raise exception 'unreviewed predecessor: public.create_admin_chapter(text,text,text,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='public.update_admin_chapter(text,text,text,integer)'::regprocedure)
    is distinct from 'ea818e21e81234a722bc278bed4ab661' then
    raise exception 'unreviewed predecessor body: public.update_admin_chapter(text,text,text,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.update_admin_chapter(text,text,text,integer)'::regprocedure))) is distinct from '7d8becb83417fad01307fc1bdfb88251' then
    raise exception 'unreviewed predecessor: public.update_admin_chapter(text,text,text,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='public.get_admin_member_directory(text,text,uuid,integer)'::regprocedure)
    is distinct from 'e36f0bf9ec10ddc43d1610463b4198b6' then
    raise exception 'unreviewed predecessor body: public.get_admin_member_directory(text,text,uuid,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_member_directory(text,text,uuid,integer)'::regprocedure))) is distinct from '8f119fa1923f6e9e704674de2cf15566' then
    raise exception 'unreviewed predecessor: public.get_admin_member_directory(text,text,uuid,integer)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='public.get_member_chapter_memberships_for_admin(uuid)'::regprocedure)
    is distinct from '45e98eab9f8e496f5f8fce56d291a9a6' then
    raise exception 'unreviewed predecessor body: public.get_member_chapter_memberships_for_admin(uuid)' using errcode='55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_chapter_memberships_for_admin(uuid)'::regprocedure))) is distinct from '0ebe569ffdd5c760fbe530750672b158' then
    raise exception 'unreviewed predecessor: public.get_member_chapter_memberships_for_admin(uuid)' using errcode='55000';
  end if;
  -- Relied on, not changed: the resolver and the role check it feeds.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='private.current_mobile_staff_organization()'::regprocedure)
    is distinct from '34858f2d59905e66aaf7c8570621635f' then
    raise exception 'unreviewed helper body: private.current_mobile_staff_organization()' using errcode='55000';
  end if;
  -- Relied on, not changed: the resolver and the role check it feeds.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid='private.has_organization_role(uuid,text[])'::regprocedure)
    is distinct from '7cf1397390cf92ae5a93ea8e9d0361f5' then
    raise exception 'unreviewed helper body: private.has_organization_role(uuid,text[])' using errcode='55000';
  end if;
end
$c501_9687_predecessors$;

CREATE OR REPLACE FUNCTION public.get_admin_org_structure()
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
  chapters_json jsonb;
begin
  if caller is null or caller_org is null
     or not (org_admin
       or (caller_chapter is not null and private.member_has_chapter_role(caller_chapter, array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  with scoped_chapter as (
    select c.id, c.name, c.region, c.is_default, c.order_index
    from public.chapters c
    where c.organization_id = caller_org
      and (org_admin or c.id = caller_chapter)
  ),
  active_member as (
    -- One row per active chapter membership whose holder is an active member
    -- of the caller's organization: the population every count is drawn from.
    select cm.chapter_id, cm.user_id
    from public.member_chapter_memberships cm
    join scoped_chapter sc on sc.id = cm.chapter_id
    join public.organization_memberships om
      on om.user_id = cm.user_id
     and om.organization_id = caller_org
     and om.status = 'active'
    where cm.status = 'active'
  ),
  member_role as (
    -- Organization-wide grants apply in every chapter; chapter roles apply in
    -- the chapter they name. Mirrors private.organization_member_roles().
    select am.chapter_id, am.user_id, g.role
    from active_member am
    join public.organization_role_grants g
      on g.user_id = am.user_id
     and g.organization_id = caller_org
    union
    select am.chapter_id, am.user_id, rc.role
    from active_member am
    join public.member_role_chapters rc
      on rc.user_id = am.user_id
     and rc.chapter_id = am.chapter_id
  ),
  chapter_count as (
    select sc.id,
      (select pg_catalog.count(distinct am.user_id)::integer from active_member am where am.chapter_id = sc.id) as member_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id) as staff_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'steward') as steward_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'organizer') as organizer_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'coordinator') as coordinator_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'advisor') as advisor_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'admin') as admin_count,
      (select pg_catalog.count(distinct mr.user_id)::integer from member_role mr where mr.chapter_id = sc.id and mr.role = 'vp') as vp_count
    from scoped_chapter sc
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', sc.id,
    'name', sc.name,
    'region', sc.region,
    'isDefault', sc.is_default,
    'orderIndex', sc.order_index,
    'memberCount', cc.member_count,
    'staffCount', cc.staff_count,
    'roleCounts', pg_catalog.jsonb_build_object(
      'steward', cc.steward_count,
      'organizer', cc.organizer_count,
      'coordinator', cc.coordinator_count,
      'advisor', cc.advisor_count,
      'admin', cc.admin_count,
      'vp', cc.vp_count
    )
  ) order by sc.order_index, sc.name, sc.id), '[]'::jsonb)
  into chapters_json
  from scoped_chapter sc
  join chapter_count cc on cc.id = sc.id;

  return pg_catalog.jsonb_build_object(
    'scope', case when org_admin then 'organization' else 'chapter' end,
    'chapterId', case when org_admin then null else caller_chapter end,
    'canCreateChapter', org_admin,
    'chapters', chapters_json
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_admin_chapter(p_id text, p_name text, p_region text DEFAULT NULL::text, p_order_index integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- #9687: the creator's profile may be written below; take the message
  -- lifecycle lock in the order every membership writer takes it.
  perform private.lock_message_lifecycle();
declare
  caller uuid := (select auth.uid());
  org_id uuid := private.current_mobile_staff_organization();
  locked_org uuid;
  clean_id text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_id, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  clean_region text := nullif(pg_catalog.btrim(coalesce(p_region, '')), '');
  clean_order integer;
begin
  if caller is null
     or org_id is null
     or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  if clean_id !~ '^[a-z0-9][a-z0-9-]{0,31}$'
     or pg_catalog.char_length(clean_name) < 2
     or pg_catalog.char_length(clean_name) > 120
     or clean_name ~ '[[:cntrl:]]'
     or (clean_region is not null and (pg_catalog.char_length(clean_region) > 120 or clean_region ~ '[[:cntrl:]]'))
     or (p_order_index is not null and (p_order_index < 1 or p_order_index > 10000)) then
    raise exception 'invalid chapter' using errcode = '22023';
  end if;

  locked_org := org_id;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || locked_org::text, 509));

  -- Re-resolve tenant and authority after the shared organization lock. A
  -- queued create cannot survive an intervening admin revocation or chapter
  -- switch.
  org_id := private.current_mobile_staff_organization();
  if org_id is distinct from locked_org
     or not private.has_organization_role(locked_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('chapters:admin'));
  if exists (select 1 from public.chapters c where c.id = clean_id) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.chapters c
    where c.organization_id = org_id
      and (pg_catalog.lower(c.name) = pg_catalog.lower(clean_name) or c.slug = clean_id)
  ) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  clean_order := coalesce(
    p_order_index,
    (select coalesce(pg_catalog.max(c.order_index), 0) + 1 from public.chapters c where c.organization_id = org_id)
  );

  insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
  values (clean_id, clean_name, clean_region, false, clean_order, org_id, clean_id);
  -- The creator joins the chapter they made, so they can invite into it and
  -- run it under the 20261004010000 rule.
  insert into public.member_chapter_memberships (user_id, chapter_id, status)
  values (caller, clean_id, 'active')
  on conflict (user_id, chapter_id) do update
    set status = 'active', revoked_at = null;
  -- #9687: as grant_member_chapter_membership does, a creator whose profile
  -- names no chapter now has this one selected, so the chapter-scoped pages
  -- work for them at once.
  update public.member_profiles
  set chapter_id = clean_id
  where id = caller and chapter_id is null;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'create_chapter', pg_catalog.jsonb_build_object(
    'chapterId', clean_id, 'fields', pg_catalog.jsonb_build_array('name', 'region', 'orderIndex'),
    'creatorMembership', true));

  return pg_catalog.jsonb_build_object(
    'id', clean_id, 'name', clean_name, 'region', clean_region,
    'isDefault', false, 'orderIndex', clean_order, 'created', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_admin_chapter(p_chapter_id text, p_name text, p_region text DEFAULT NULL::text, p_order_index integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  org_id uuid := private.current_mobile_staff_organization();
  org_admin boolean;
  chapter_row record;
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  clean_region text := nullif(pg_catalog.btrim(coalesce(p_region, '')), '');
  clean_order integer := p_order_index;
  changed text[] := '{}'::text[];
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) < 2
     or pg_catalog.char_length(clean_name) > 120
     or clean_name ~ '[[:cntrl:]]'
     or (clean_region is not null and (pg_catalog.char_length(clean_region) > 120 or clean_region ~ '[[:cntrl:]]'))
     or clean_order is null or clean_order < 1 or clean_order > 10000 then
    raise exception 'invalid chapter' using errcode = '22023';
  end if;

  org_admin := private.has_organization_role(org_id, array['admin']);
  select c.* into chapter_row
  from public.chapters c
  where c.id = p_chapter_id and c.organization_id = org_id
    and (org_admin or (c.id = private.current_member_chapter()
      and private.member_has_chapter_role(c.id, array['admin'])))
  for update of c;
  if not found then
    raise exception 'chapter unavailable' using errcode = '22023';
  end if;
  if not org_admin and (
       clean_region is distinct from chapter_row.region
       or clean_order is distinct from chapter_row.order_index
     ) then
    raise exception 'organization admin required for chapter structure' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.chapters c
    where c.organization_id = org_id
      and c.id <> p_chapter_id
      and pg_catalog.lower(c.name) = pg_catalog.lower(clean_name)
  ) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  if clean_name is distinct from chapter_row.name then changed := pg_catalog.array_append(changed, 'name'); end if;
  if clean_region is distinct from chapter_row.region then changed := pg_catalog.array_append(changed, 'region'); end if;
  if clean_order is distinct from chapter_row.order_index then changed := pg_catalog.array_append(changed, 'orderIndex'); end if;

  if pg_catalog.cardinality(changed) > 0 then
    update public.chapters
    set name = clean_name, region = clean_region, order_index = clean_order
    where id = p_chapter_id;
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'update_chapter', pg_catalog.jsonb_build_object(
      'chapterId', p_chapter_id, 'fields', pg_catalog.to_jsonb(changed)));
  end if;

  return pg_catalog.jsonb_build_object(
    'id', p_chapter_id, 'name', clean_name, 'region', clean_region,
    'isDefault', chapter_row.is_default, 'orderIndex', clean_order,
    'updated', pg_catalog.cardinality(changed) > 0);
end;
end;
end;
$function$;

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
  if needle <> '' and pg_catalog.char_length(needle) < 2 then
    raise exception 'query too short' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
    needle, '\', '\\'), '%', '\%'), '_', '\_');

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
    where (needle = '' or p.full_name ilike '%' || needle || '%' escape '\')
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

CREATE OR REPLACE FUNCTION public.get_member_chapter_memberships_for_admin(p_user_id uuid)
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
  active_count integer;
  result jsonb;
begin
  if caller is null or caller_org is null
     or not (org_admin
       or (caller_chapter is not null and private.member_has_chapter_role(caller_chapter, array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organization_memberships om
    where om.organization_id = caller_org
      and om.user_id = p_user_id
      and om.status = 'active'
  ) then
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id,
      'scope', case when org_admin then 'organization' else 'chapter' end,
      'chapters', '[]'::jsonb);
  end if;

  select pg_catalog.count(*)::integer into active_count
  from public.member_chapter_memberships m
  join public.chapters c
    on c.id = m.chapter_id
   and c.organization_id = caller_org
  where m.user_id = p_user_id
    and m.status = 'active';

  select pg_catalog.jsonb_build_object(
    'userId', p_user_id,
    'scope', case when org_admin then 'organization' else 'chapter' end,
    'chapters', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'chapterId', held.chapter_id,
      'home', held.home,
      'lastChapter', active_count = 1,
      'roles', held.roles
    ) order by held.home desc, held.order_index, held.chapter_id), '[]'::jsonb)
  ) into result
  from (
    select c.id as chapter_id,
      c.order_index,
      coalesce(p.chapter_id = c.id, false) as home,
      coalesce((
        select pg_catalog.jsonb_agg(rc.role order by rc.role)
        from public.member_role_chapters rc
        where rc.user_id = p_user_id
          and rc.chapter_id = c.id
      ), '[]'::jsonb) as roles
    from public.member_chapter_memberships m
    join public.chapters c
      on c.id = m.chapter_id
     and c.organization_id = caller_org
    left join public.member_profiles p on p.id = p_user_id
    where m.user_id = p_user_id
      and m.status = 'active'
      and (org_admin or c.id = caller_chapter)
  ) held;
  return result;
end;
$function$;

notify pgrst, 'reload schema';
commit;
