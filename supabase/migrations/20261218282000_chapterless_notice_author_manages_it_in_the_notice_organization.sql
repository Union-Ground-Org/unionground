-- BUG-UNIONGROUND-CHAPTERLESS-NOTICE-AUTHOR-WITH-TWO-ORGANIZATIONS-CANNOT-MANAGE-IT-20261220
-- (#15132, gate final r4o2 and r4o1 of #15118), stamp 282000.
--
-- 20261218277000 (#15018) let a Regional rep with no profile chapter post a
-- regional notice in its one active organization, and gave
-- retract_member_broadcast, restore_member_broadcast and
-- list_manageable_member_broadcasts the same organization,
-- private.current_mobile_staff_organization(). That is null once a caller
-- with no profile chapter holds a second active membership, so an author who
-- posted and later joined another organization could no longer list, archive
-- or restore its notice, and nobody else manages an organization notice they
-- did not write. The same fallback also turned a chapterless non-author's
-- refusal from 42501 'organization required' into 22023.
--
-- For a caller with no profile chapter the organization now comes from the
-- notice row: a notice it wrote, in an active organization where it holds an
-- active membership. retract and restore resolve it from the notice named;
-- the manage list shows the caller's own notices in each such organization.
-- A chapterless caller resolves no one else's notice, so a non-author gets
-- 'organization required' (42501) again. Everyone with a profile chapter
-- keeps current_member_organization() and member_broadcast_manageable,
-- unchanged. No table, grant or trigger changes.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.retract_member_broadcast(text)'::regprocedure))
    is distinct from '745492bf965bbf3a1190549fb14a96a9' then
    raise exception 'unreviewed predecessor: public.retract_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.restore_member_broadcast(text)'::regprocedure))
    is distinct from '4724752c8797dcd30acbc4740ee9e6fb' then
    raise exception 'unreviewed predecessor: public.restore_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)'::regprocedure))
    is distinct from 'f28ea30cafa6c88d325236dadd9a6b64' then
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
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  -- #15132 (gate r4o2 of #15118): a caller with no profile chapter manages a
  -- notice it wrote in that notice's own organization while it holds an active
  -- membership there, however many organizations it belongs to. Nobody else's
  -- notice resolves, so a non-author still gets 'organization required'.
  if publisher_org is null and private.current_member_chapter() is null then
    select b.organization_id into publisher_org
      from public.member_broadcasts b
      join public.organizations o on o.id = b.organization_id and o.status = 'active'
      join public.organization_memberships m on m.organization_id = b.organization_id
        and m.user_id = caller and m.status = 'active'
      where b.id = p_broadcast_id and b.created_by = caller;
  end if;
  if publisher_org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = pg_catalog.now(), archived_by = caller
  where b.id = p_broadcast_id and b.retracted_at is null and b.organization_id = publisher_org
    and private.member_broadcast_manageable(b, caller);
  if not found then
    raise exception 'broadcast not found, not yours, or already retracted' using errcode = '22023';
  end if;

  perform private.suppress_archived_broadcast_delivery(publisher_org, p_broadcast_id);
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
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  -- #15132 (gate r4o2 of #15118): a caller with no profile chapter manages a
  -- notice it wrote in that notice's own organization while it holds an active
  -- membership there, however many organizations it belongs to. Nobody else's
  -- notice resolves, so a non-author still gets 'organization required'.
  if publisher_org is null and private.current_member_chapter() is null then
    select b.organization_id into publisher_org
      from public.member_broadcasts b
      join public.organizations o on o.id = b.organization_id and o.status = 'active'
      join public.organization_memberships m on m.organization_id = b.organization_id
        and m.user_id = caller and m.status = 'active'
      where b.id = p_broadcast_id and b.created_by = caller;
  end if;
  if publisher_org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = null, archived_by = null
  where b.id = p_broadcast_id and b.retracted_at is not null and b.organization_id = publisher_org
    and private.member_broadcast_manageable(b, caller);
  if not found then
    raise exception 'archived broadcast not found or not yours' using errcode = '22023';
  end if;

  -- Older retractions may still have open delivery rows. Terminate them in
  -- the same transaction before the restored notice becomes visible again.
  perform private.suppress_archived_broadcast_delivery(publisher_org, p_broadcast_id);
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
  -- #15132: a caller with no profile chapter lists the notices it wrote, in
  -- every organization where it holds an active membership (below).
  if caller is null or (org is null and chapter is not null) or not private.mfa_satisfied() or private.member_pin_session_restricted() then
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
      b.created_by, b.access_unit_id, b.access_committee_id, b.access_group_id
    from public.member_broadcasts b
    where (b.retracted_at is not null) = p_archived
      and ((chapter is not null and b.organization_id = org and private.member_broadcast_manageable(b, caller))
        or (chapter is null and b.created_by = caller and exists (
          select 1 from public.organization_memberships m
          join public.organizations o on o.id = m.organization_id and o.status = 'active'
          where m.organization_id = b.organization_id and m.user_id = caller and m.status = 'active')))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit + 1
  ), numbered as (
    select candidates.*, row_number() over (order by published_at desc, id desc) as position,
      can_read_own_receipts and created_by = caller and (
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
