-- BUG-UNIONGROUND-NOTICE-AUTHOR-WHOSE-PROFILE-CHAPTER-MOVES-ORGANIZATION-CANNOT-MANAGE-OLD-NOTICES-20261220
-- (#15155, gate final r4o1 of #15151, and its P3 lines), stamp 285000.
--
-- retract_member_broadcast, restore_member_broadcast and
-- list_manageable_member_broadcasts take the organization from the caller's
-- profile chapter. An author whose profile chapter moved to a chapter in
-- another organization therefore could not list, archive or restore an
-- organization notice it posted in the first one, and nobody else manages an
-- organization notice they did not write. This predates #15018 and holds for
-- every author; 20261218282000 (#15132) fixed only the chapterless case.
--
-- Now the author of a notice manages it in that notice's own organization
-- while it holds an active membership there, whatever its profile chapter.
-- Everyone else manages through the profile organization and
-- member_broadcast_manageable, as before. The delivery suppression uses the
-- notice's own organization.
--
-- The P3 lines of #15155 settle with it:
-- - a caller with no active organization at all is refused again (42501), on
--   the manage list as well ('verified organization session required');
-- - any other caller who did not write a notice, or names one that does not
--   exist, gets the same 22023 as every other non-author;
-- - receipts and read counts on the manage list stay with the profile
--   organization's publisher rules, so a notice the author wrote elsewhere
--   lists without them.
-- No table, grant or trigger changes.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.retract_member_broadcast(text)'::regprocedure))
    is distinct from '9281ffbfbc6d6b07abee7e5ab3c1aa2f' then
    raise exception 'unreviewed predecessor: public.retract_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.restore_member_broadcast(text)'::regprocedure))
    is distinct from 'c568da800914864077ac36c876484daf' then
    raise exception 'unreviewed predecessor: public.restore_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)'::regprocedure))
    is distinct from '9e691db2251b7480e1acacf2f32cc4fa' then
    raise exception 'unreviewed predecessor: public.list_manageable_member_broadcasts(boolean, integer, timestamp with time zone, text)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.retract_member_broadcast(p_broadcast_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  notice_org uuid;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  -- #15155: only a caller with no active organization at all is refused here.
  if publisher_org is null and not exists (select 1 from public.organization_memberships m
      join public.organizations o on o.id = m.organization_id and o.status = 'active'
      where m.user_id = caller and m.status = 'active') then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = pg_catalog.now(), archived_by = caller
  where b.id = p_broadcast_id and b.retracted_at is null
    -- #15132, #15155: the author of a notice manages it in that notice's own
    -- organization while it holds an active membership there, whatever its
    -- profile chapter; anyone else, as before, through the profile organization.
    and ((b.organization_id = publisher_org and private.member_broadcast_manageable(b, caller))
      or (b.created_by = caller and exists (select 1 from public.organization_memberships m
        join public.organizations o on o.id = m.organization_id and o.status = 'active'
        where m.organization_id = b.organization_id and m.user_id = caller and m.status = 'active')))
  returning b.organization_id into notice_org;
  if not found then
    raise exception 'broadcast not found, not yours, or already retracted' using errcode = '22023';
  end if;

  perform private.suppress_archived_broadcast_delivery(notice_org, p_broadcast_id);
  return pg_catalog.jsonb_build_object('broadcastId', p_broadcast_id, 'retracted', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.restore_member_broadcast(p_broadcast_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  notice_org uuid;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  -- #15155: only a caller with no active organization at all is refused here.
  if publisher_org is null and not exists (select 1 from public.organization_memberships m
      join public.organizations o on o.id = m.organization_id and o.status = 'active'
      where m.user_id = caller and m.status = 'active') then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = null, archived_by = null
  where b.id = p_broadcast_id and b.retracted_at is not null
    -- #15132, #15155: the author of a notice manages it in that notice's own
    -- organization while it holds an active membership there, whatever its
    -- profile chapter; anyone else, as before, through the profile organization.
    and ((b.organization_id = publisher_org and private.member_broadcast_manageable(b, caller))
      or (b.created_by = caller and exists (select 1 from public.organization_memberships m
        join public.organizations o on o.id = m.organization_id and o.status = 'active'
        where m.organization_id = b.organization_id and m.user_id = caller and m.status = 'active')))
  returning b.organization_id into notice_org;
  if not found then
    raise exception 'archived broadcast not found or not yours' using errcode = '22023';
  end if;

  -- Older retractions may still have open delivery rows. Terminate them in
  -- the same transaction before the restored notice becomes visible again.
  perform private.suppress_archived_broadcast_delivery(notice_org, p_broadcast_id);
  return pg_catalog.jsonb_build_object('broadcastId', p_broadcast_id, 'restored', true);
end;
end;
$function$;

create or replace function public.list_manageable_member_broadcasts(
  p_archived boolean, p_limit integer, p_before_published timestamptz, p_before_id text
) returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  can_read_own_receipts boolean;
  page jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;
  -- #15155 (r1o1 of #15151): a caller with no active organization at all is
  -- refused, as before #15132; any other caller lists what it may manage.
  if org is null and not exists (select 1 from public.organization_memberships m
      join public.organizations o on o.id = m.organization_id and o.status = 'active'
      where m.user_id = caller and m.status = 'active') then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;
  if (p_before_published is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  if p_archived is null then
    raise exception 'archive filter required' using errcode = '22023';
  end if;

  -- Keep the publisher role and audience checks from get_member_notice_receipts.
  -- Managing another author's notice never grants access to its receipts.
  can_read_own_receipts := not p_archived and chapter is not null and (
    private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp'])
    or private.chapter_office_role_present(chapter, 'notices')
    or exists (
      select 1 from private.organization_steward_unit_assignments assignment
      where assignment.user_id = caller and assignment.chapter_id = chapter
        and private.chapter_notice_scope_allowed(chapter, assignment.unit_id, null)
    )
  );

  with candidates as (
    select b.id, b.title, b.body, b.locale, b.audience_scope, b.chapter_id, b.published_at, b.retracted_at,
      b.created_by, b.access_unit_id, b.access_committee_id, b.access_group_id, b.organization_id
    from public.member_broadcasts b
    where (b.retracted_at is not null) = p_archived
      -- #15155: the caller's own notices in every organization where it holds an
      -- active membership, whatever its profile chapter, and what it manages
      -- through its profile organization, as before.
      and ((b.organization_id = org and private.member_broadcast_manageable(b, caller))
        or (b.created_by = caller and exists (select 1 from public.organization_memberships m
        join public.organizations o on o.id = m.organization_id and o.status = 'active'
        where m.organization_id = b.organization_id and m.user_id = caller and m.status = 'active')))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit + 1
  ), numbered as (
    select candidates.*, row_number() over (order by published_at desc, id desc) as position,
      -- Receipts stay with the profile organization's publisher rules.
      can_read_own_receipts and created_by = caller and organization_id = org and (
        (access_group_id is null and ((audience_scope = 'chapter' and private.chapter_notice_scope_allowed(chapter_id, access_unit_id, access_committee_id))
        or (audience_scope = 'organization' and private.has_organization_role(org, array['admin','vp']))))
        -- #9491 S4: a group notice is checked by the one publisher rule.
        or (access_group_id is not null and private.notice_group_publisher_allows(org, access_group_id))
      ) as can_read_receipts
    from candidates
  )
  select pg_catalog.jsonb_build_object(
    'notices', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'title', title, 'body', body, 'locale', locale, 'audience', audience_scope,
      'chapterId', chapter_id, 'publishedAt', published_at, 'retractedAt', retracted_at,
      'readCount', case when can_read_receipts then private.member_notice_read_count(id) end,
      'audienceCount', case when can_read_receipts then private.member_scoped_notice_audience_count(id) end
    ) order by published_at desc, id desc) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ) into page from numbered;
  return page;
end;
$function$;

notify pgrst, 'reload schema';
commit;
