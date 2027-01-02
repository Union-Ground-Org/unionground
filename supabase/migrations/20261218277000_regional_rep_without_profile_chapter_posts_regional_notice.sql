-- BUG-UNIONGROUND-REGIONAL-REP-WITHOUT-PROFILE-CHAPTER-CANNOT-POST-TO-ITS-REGION-20261220
-- (#15018, gate final of #15008: r3o1, r4), stamp 267000.
--
-- Owner decision project decision, Q49 A: a Regional rep with no chapter on
-- its profile files a regional notice under the first chapter of the region
-- it is sent to.
--
-- Since #15008 the Regional desk shows such a rep its assigned region, but
-- every notice route refused it before the region rule was asked: the
-- publisher check, the audience picker, publish_group_notice and
-- publish_notice_with_decision_guide all took the organization from
-- private.current_member_organization(), which is null without a profile
-- chapter. member_broadcasts.chapter_id must be set for any notice with an
-- audience, so the notice also needs a chapter to be filed under.
--
-- - private.notice_group_publisher_allows gains one arm: with no profile
--   chapter, a Regional rep whose region covers the group, in its one active
--   organization (private.current_mobile_staff_organization()). The admin and
--   vice president arm and the profile-chapter Regional rep arm are unchanged.
-- - public.list_notice_audience_groups reads the staff organization, which is
--   the member organization whenever the profile has a chapter, so the picker
--   offers that rep its region's groups and nobody else's picker changes.
-- - public.publish_group_notice: with no profile chapter, the organization is
--   the staff organization and the publisher check must pass first. A group
--   inside a chapter is filed under that chapter
--   (private.organization_group_chapter); a group above the chapters is filed
--   under the first chapter in its subtree by chapters.order_index then id. A
--   group with neither is refused with a plain message. With a profile
--   chapter nothing changes.
-- - public.publish_notice_with_decision_guide takes the same organization for
--   a group notice from a caller with no profile chapter; every other audience
--   keeps the member organization, and publish_group_notice decides.
-- - public.retract_member_broadcast, public.restore_member_broadcast and
--   public.list_manageable_member_broadcasts take the same fallback for a
--   caller with no profile chapter, so that rep can archive, restore and list
--   the notices it posted. private.member_broadcast_manageable still admits
--   only the author for a notice above the chapters, so nobody gains another
--   person's notice; with a profile chapter nothing changes.
--
-- Members' reach is unchanged: a group notice still reaches everyone in the
-- group and below. A notice to a group above the chapters is an organization
-- notice, which only its author manages, as for every author today; its
-- filing chapter is the chapter it is stored under.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notice_group_publisher_allows(uuid,uuid)'::regprocedure))
    is distinct from 'e0ad2a311952121c04945d97b181196b' then
    raise exception 'unreviewed predecessor: private.notice_group_publisher_allows(uuid, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_notice_audience_groups()'::regprocedure))
    is distinct from '1ec11828775868880657807afb13e429' then
    raise exception 'unreviewed predecessor: public.list_notice_audience_groups()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.publish_group_notice(uuid,text,text,text,uuid)'::regprocedure))
    is distinct from 'b1354cc47f750054b226ed8117d84243' then
    raise exception 'unreviewed predecessor: public.publish_group_notice(uuid, text, text, text, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)'::regprocedure))
    is distinct from '773d6c78e4c042e1c0a303804fa35b8e' then
    raise exception 'unreviewed predecessor: public.publish_notice_with_decision_guide(text, text, text, text, text, uuid, uuid, uuid, jsonb, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.retract_member_broadcast(text)'::regprocedure))
    is distinct from '1cbacecb0a39628c2ae1276c4d33bc28' then
    raise exception 'unreviewed predecessor: public.retract_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.restore_member_broadcast(text)'::regprocedure))
    is distinct from '0f596c777ceedcac4c88d101a2efd2fd' then
    raise exception 'unreviewed predecessor: public.restore_member_broadcast(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)'::regprocedure))
    is distinct from 'a8fd13f48589d658c904588fdf731cd6' then
    raise exception 'unreviewed predecessor: public.list_manageable_member_broadcasts(boolean, integer, timestamp with time zone, text)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.notice_group_publisher_allows(p_organization_id uuid, p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select auth.uid()) is not null
    and not private.member_pin_session_restricted()
    and exists (
      select 1 from private.organization_groups g
      join public.organizations tenant on tenant.id = g.organization_id
        and tenant.kind = 'union' and tenant.status = 'active'
      where g.organization_id = p_organization_id and g.id = p_group_id
        and g.parent_id is not null and g.chapter_id is null and g.unit_id is null)
    and ((p_organization_id = private.current_member_organization()
        and (private.has_organization_role(p_organization_id, array['admin','vp'])
          or private.regional_group_covers(p_organization_id,p_group_id)))
      -- #15018: a Regional rep with no chapter on the
      -- profile, in its one active organization, for the groups its region
      -- covers. regional_group_covers already ties p_organization_id to
      -- current_mobile_staff_organization(); nobody else gains a group.
      or (private.current_member_chapter() is null
        and p_organization_id = private.current_mobile_staff_organization()
        and private.regional_group_covers(p_organization_id,p_group_id))), false);
$function$;

CREATE OR REPLACE FUNCTION public.list_notice_audience_groups()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', g.id, 'name', g.name, 'kind', g.kind, 'parentId', g.parent_id,
      'chapterId', private.organization_group_chapter(g.organization_id, g.id))
    order by g.name, g.id), '[]'::jsonb)
  from private.organization_groups g
  where (select private.mfa_satisfied())
    -- #15018: the staff organization is the member organization whenever the
    -- profile has a chapter, and the one active organization when it has none.
    and g.organization_id = private.current_mobile_staff_organization()
    and private.notice_group_publisher_allows(g.organization_id, g.id);
$function$;

create or replace function public.publish_group_notice(p_group uuid, p_title text, p_body text, p_locale text default 'en'::text, p_idempotency_key uuid default null::uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  publisher_chapter text := private.current_member_chapter();
  group_chapter text;
  notice_chapter text;
  clean_scope text;
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_locale text := coalesce(nullif(pg_catalog.btrim(coalesce(p_locale, '')), ''), 'en');
  recent integer;
  new_id text;
  next_index integer;
  attempts integer := 0;
  sender_label text;
  request_payload jsonb;
  replayed jsonb;
  published jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  if publisher_chapter is null then
    -- #15018: a Regional rep with no chapter on the
    -- profile posts in its one active organization, and the notice is filed
    -- under the first chapter of the group it is sent to, by the chapter
    -- list's order, so the same group always gives the same chapter. The
    -- publisher check below admits only a Regional rep whose region covers
    -- the group.
    publisher_org := private.current_mobile_staff_organization();
    if publisher_org is null or p_group is null or not private.notice_group_publisher_allows(publisher_org, p_group) then
      raise exception 'organization required' using errcode = '42501';
    end if;
    -- A group inside a chapter is filed under that chapter (gate r2o1);
    -- a group above the chapters under the first chapter below it.
    publisher_chapter := private.organization_group_chapter(publisher_org, p_group);
    if publisher_chapter is null then
    with recursive subtree as (
      select g.id, g.chapter_id, 0 as depth from private.organization_groups g
        where g.organization_id = publisher_org and g.id = p_group
      union all
      select child.id, child.chapter_id, subtree.depth + 1 from subtree
        join private.organization_groups child on child.organization_id = publisher_org and child.parent_id = subtree.id
        where subtree.depth < 64
    )
    select c.id into publisher_chapter
      from subtree join public.chapters c on c.id = subtree.chapter_id and c.organization_id = publisher_org
      order by c.order_index, c.id limit 1;
    end if;
    if publisher_chapter is null then
      raise exception 'This group has no chapter yet, so a notice to it has nowhere to be filed.' using errcode = '22023';
    end if;
  elsif publisher_org is null or not exists (
    select 1 from public.chapters c where c.id = publisher_chapter and c.organization_id = publisher_org
  ) then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if p_group is null or not private.notice_group_publisher_allows(publisher_org, p_group) then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  group_chapter := private.organization_group_chapter(publisher_org, p_group);
  clean_scope := case when group_chapter is null then 'organization' else 'chapter' end;
  notice_chapter := coalesce(group_chapter, publisher_chapter);
  sender_label := case
    when private.has_organization_role(publisher_org, array['steward']) then 'Chapter steward'
    else 'Union officers'
  end;

  if clean_title = '' or pg_catalog.char_length(clean_title) > 120 then
    raise exception 'title must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if clean_title ~ '[[:cntrl:]]' then
    raise exception 'title contains unsupported control characters' using errcode = '22023';
  end if;
  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'body must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'body contains unsupported control characters' using errcode = '22023';
  end if;
  if not private.is_language(clean_locale) then
    raise exception 'locale must be en or es' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-broadcast-publish:' || caller::text, 509));

  if p_idempotency_key is not null then
    request_payload := pg_catalog.jsonb_build_object('title', clean_title, 'body', clean_body,
      'locale', clean_locale, 'group', p_group);
    replayed := private.member_operations_replay(publisher_org, 'publish_notice', p_idempotency_key, request_payload);
    if replayed is not null then
      return replayed;
    end if;
  end if;

  select count(*) into recent
  from public.member_broadcasts
  where created_by = caller
    and published_at >= now() - interval '24 hours';
  if recent >= 5 then
    raise exception 'broadcast limit reached: 5 per steward per day' using errcode = '54000';
  end if;

  loop
    begin
      new_id := 'bc-' || extensions.gen_random_uuid();
      select coalesce(min(order_index), 1) - 1 into next_index from public.member_broadcasts;
      insert into public.member_broadcasts (
        id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope, access_group_id
      )
      values (
        new_id, sender_label, clean_title, clean_body, now(), next_index, caller, clean_locale,
        publisher_org, notice_chapter, clean_scope, p_group
      );
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 3 then
        raise;
      end if;
    end;
  end loop;

  published := pg_catalog.jsonb_build_object('broadcastId', new_id);
  if p_idempotency_key is not null then
    perform private.member_operations_store_receipt(publisher_org, 'publish_notice', p_idempotency_key, request_payload, published);
  end if;
  return published;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_notice_with_decision_guide(
  p_title text, p_body text, p_locale text, p_audience_scope text,
  p_chapter text, p_unit uuid, p_committee uuid, p_group uuid,
  p_decision_guide jsonb, p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize retries and take the same first lock as each parent writer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  -- #15018: a group notice from a Regional rep with no profile chapter is
  -- posted in its one active organization; publish_group_notice decides
  -- whether it may. Every other audience keeps the member organization.
  org uuid := coalesce(private.current_member_organization(),
    case when private.current_member_chapter() is null and p_audience_scope = 'group'
      then private.current_mobile_staff_organization() end);
  -- One operation name with the plain writers (publish_notice): a key that
  -- already published through either writer meets that receipt here or there.
  -- This fingerprint is a JSON string and theirs an object, so a cross-writer
  -- key is refused with the existing 22023 instead of posting a second notice.
  operation text := 'publish_notice';
  fingerprint jsonb;
  result jsonb;
begin
  if actor is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'notice access required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or not coalesce(private.valid_decision_guide(p_decision_guide), false) then
    raise exception 'A valid decision guide and operation key are required.' using errcode = '22023';
  end if;

  -- Keep only the request hash in the retry receipt. Guide text lives on the
  -- notice and follows its retention; the receipt cannot recover that text.
  fingerprint := pg_catalog.to_jsonb(pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_array(actor, p_title, p_body, p_locale, p_audience_scope,
      p_chapter, p_unit, p_committee, p_group, p_decision_guide)::text, 'UTF8'), 'sha256'), 'hex'));
  -- A guided call that was already running the earlier body while this
  -- migration applied stored its receipt under the old name after the rename
  -- above. Answer that receipt too (or refuse a different request with 22023).
  result := private.member_operations_replay(org, 'publish_notice_with_guide', p_idempotency_key, fingerprint);
  if result is not null then
    return result;
  end if;
  result := private.member_operations_replay(org, operation, p_idempotency_key, fingerprint);
  if result is not null then
    return result;
  end if;

  case
    when p_audience_scope = 'group' and p_group is not null and p_unit is null and p_committee is null then
      result := public.publish_group_notice(p_group, p_title, p_body, p_locale, null);
    when p_audience_scope = 'organization' and p_group is null and p_unit is null and p_committee is null then
      result := public.publish_member_broadcast(p_title, p_body, p_locale, 'organization', null);
    when p_audience_scope = 'chapter' and p_chapter is not null and p_group is null and not (p_unit is not null and p_committee is not null) then
      result := public.publish_chapter_office_notice(p_chapter, p_title, p_body, p_locale, p_unit, p_committee, null);
    else raise exception 'A valid notice audience is required.' using errcode = '22023';
  end case;

  update public.member_broadcasts n
    set decision_guide = p_decision_guide
    where n.id = result ->> 'broadcastId' and n.created_by = actor and n.organization_id = org and n.decision_guide is null;
  if not found then
    raise exception 'The decision guide was not attached.' using errcode = '55000';
  end if;
  perform private.member_operations_store_receipt(org, operation, p_idempotency_key, fingerprint, result);
  return result;
end;
end;
$$;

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
  -- #15018 (gate r1o1, r2o2): a Regional rep with no profile chapter posts in
  -- its one active organization, so it manages its own notices there too;
  -- member_broadcast_manageable still limits it to the notices it wrote.
  publisher_org uuid := coalesce(private.current_member_organization(),
    case when private.current_member_chapter() is null then private.current_mobile_staff_organization() end);
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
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
  -- #15018 (gate r1o1, r2o2): a Regional rep with no profile chapter posts in
  -- its one active organization, so it manages its own notices there too;
  -- member_broadcast_manageable still limits it to the notices it wrote.
  publisher_org uuid := coalesce(private.current_member_organization(),
    case when private.current_member_chapter() is null then private.current_mobile_staff_organization() end);
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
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
  -- #15018 (gate r1o1, r2o2): a Regional rep with no profile chapter posts in
  -- its one active organization, so it manages its own notices there too;
  -- member_broadcast_manageable still limits it to the notices it wrote.
  org uuid := coalesce(private.current_member_organization(),
    case when private.current_member_chapter() is null then private.current_mobile_staff_organization() end);
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  can_read_own_receipts boolean;
  page jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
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
    where b.organization_id = org and (b.retracted_at is not null) = p_archived
      and private.member_broadcast_manageable(b, caller)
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
