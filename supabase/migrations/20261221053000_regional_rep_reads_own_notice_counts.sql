-- BUG-UNIONGROUND-REGIONAL-REP-NOTICE-READ-COUNTS-MISSING-20261224 (#15717).
--
-- A Regional rep who posts a notice to a region never saw how many people can
-- read it or did: list_manageable_member_broadcasts gave the counts only to a
-- Steward, Admin or President of the profile chapter, or a chapter office
-- that sends notices.
--
-- Now the author of a group notice also reads its two counts while it holds
-- the Regional rep role and an assigned region that covers the group, by the
-- rule that lets it post there (private.regional_group_covers): two-step
-- sign-in, no PIN session, and its one current organization. A former rep, a
-- rep whose region moved, and a rep with no chapter and two organizations keep
-- the notice in the list without counts. The numbers follow the same recipient
-- rule as for every other role (private.member_scoped_notice_in_audience), now
-- read once per destination and not once per notice, so a page of twenty
-- regional notices asks it once per member. The names of the readers
-- (get_member_notice_receipts) stay with the roles that had them, and the new
-- key readersAvailable tells the screen so.
--
-- When the counts cannot be read, the notices are still listed and the new key
-- countsFailed says it, for every role. No other role's counts change. No
-- table, grant, trigger or policy changes, and no row is written.
begin;
set local lock_timeout = '5s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)'))
     is distinct from '091dd17d0b2effd94509904477812342' then
    raise exception 'unreviewed predecessor: public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)' using errcode = '55000';
  end if;
end;
$check$;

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
  counted text[];
  counts jsonb;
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
  ), counting as (
    -- #15717: a Regional rep also reads the counts, never the reader names, of
    -- a notice it wrote to a group that its region covers now.
    select numbered.*, can_read_receipts or (not p_archived and created_by = caller
      and access_group_id is not null
      and private.regional_group_covers(organization_id, access_group_id)) as can_read_counts
    from numbered
  )
  select pg_catalog.jsonb_build_object(
    'notices', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'title', title, 'body', body, 'locale', locale, 'audience', audience_scope,
      'chapterId', chapter_id, 'publishedAt', published_at, 'retractedAt', retracted_at,
      'readCount', null, 'audienceCount', null, 'countsFailed', false, 'readersAvailable', can_read_receipts
    ) order by published_at desc, id desc) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ), pg_catalog.array_agg(id) filter (where position <= page_limit and can_read_counts)
  into page, counted from counting;
  if counted is null then
    return page;
  end if;

  -- #15717: only the counts may fail, or meet the statement limit, and leave
  -- the notices listed. The audience is read once per destination, by the one
  -- recipient rule: member_notice_read_count and
  -- member_scoped_notice_audience_count ask it again for every notice.
  begin
    with notice as materialized (
      select b.id, pg_catalog.min(b.id) over (partition by b.organization_id, b.chapter_id,
        b.audience_scope, b.access_unit_id, b.access_committee_id, b.access_group_id) as destination
      from public.member_broadcasts b where b.id = any(counted)
    ), audience as materialized (
      select d.id as destination, m.user_id
      from public.member_broadcasts d
      join public.organization_memberships m on m.organization_id = d.organization_id and m.status = 'active'
      where d.id in (select notice.destination from notice)
        and private.member_scoped_notice_in_audience(m.user_id, d)
    ), size as (
      select audience.destination, pg_catalog.count(*) as people from audience group by audience.destination
    ), reads as (
      select notice.id, pg_catalog.count(*) as people
      from notice
      join public.member_broadcast_receipts r on r.broadcast_id = notice.id
      join audience on audience.destination = notice.destination and audience.user_id = r.user_id
      group by notice.id
    )
    select pg_catalog.jsonb_object_agg(notice.id, pg_catalog.jsonb_build_object(
      'readCount', coalesce(reads.people, 0), 'audienceCount', coalesce(size.people, 0)))
    into counts
    from notice
    left join size on size.destination = notice.destination
    left join reads on reads.id = notice.id;
  exception when query_canceled or others then
    raise warning 'notice counts could not be read: %', sqlstate;
    counts := null;
  end;

  return pg_catalog.jsonb_set(page, '{notices}', (
    select pg_catalog.jsonb_agg(case when item->>'id' = any(counted)
      then item || coalesce(counts->(item->>'id'), pg_catalog.jsonb_build_object('countsFailed', true)) else item end order by place)
    from pg_catalog.jsonb_array_elements(page->'notices') with ordinality as listed(item, place)));
end;
$function$;

notify pgrst, 'reload schema';
commit;
