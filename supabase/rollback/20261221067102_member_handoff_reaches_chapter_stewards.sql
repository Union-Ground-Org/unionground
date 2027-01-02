-- #15783 rollback: restore the four bodies that accept only an organization-wide
-- Steward and drop the two helpers. No row is read or written: a handoff already
-- sent to a chapter Steward stays, and the person who sent it can cancel it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.search_handoff_stewards(text)')))
     is distinct from '5fa1e9e13ecf9c896e4219a33057318f' then
    raise exception 'unreviewed successor: public.search_handoff_stewards(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.initiate_member_handoff(uuid, uuid, text, uuid)')))
     is distinct from '502e6777951f55217361a26a9e35bf5b' then
    raise exception 'unreviewed successor: public.initiate_member_handoff(uuid, uuid, text, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.mi1_w2_resolve_handoff(uuid, text)')))
     is distinct from '7fb16c38c18652202524bc19043b4f8b' then
    raise exception 'unreviewed successor: private.mi1_w2_resolve_handoff(uuid, text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_member_handoffs_v2(text, text, timestamptz, uuid, integer)')))
     is distinct from 'ffbf900805e71d6c4bfbfa083fb8c5cb' then
    raise exception 'unreviewed successor: public.list_member_handoffs_v2(text, text, timestamptz, uuid, integer)' using errcode = '55000';
  end if;
end;
$check$;

CREATE OR REPLACE FUNCTION public.search_handoff_stewards(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  needle text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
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
      from public.organization_role_grants grant_row
      join public.organization_memberships membership
        on membership.organization_id = grant_row.organization_id
       and membership.user_id = grant_row.user_id
       and membership.status = 'active'
      join public.member_profiles profile on profile.id = grant_row.user_id
      where grant_row.organization_id = org
        and grant_row.role = 'steward'
        and (
          needle is null
          or pg_catalog.strpos(pg_catalog.lower(profile.full_name), pg_catalog.lower(needle)) > 0
          or pg_catalog.strpos(pg_catalog.lower(profile.first_name), pg_catalog.lower(needle)) > 0
        )
      order by profile.full_name, profile.id
      limit 20
    ) p
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.initiate_member_handoff(p_member_user_id uuid, p_to_steward_id uuid, p_note text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  chapter text := private.current_member_chapter();
  existing public.member_handoffs%rowtype;
  created uuid;
  current_steward uuid;
  hourly integer;
  daily integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_member_user_id is null or p_to_steward_id is null or p_idempotency_key is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_member_user_id = p_to_steward_id then
    raise exception 'A member cannot be handed off to themselves.' using errcode = '22023';
  end if;
  -- A handoff writes chapter_id, so it still needs a selected chapter. Say that
  -- instead of reusing the opaque refusal a foreign chapter gets: after the
  -- workspace load was widened to chapterless staff, the generic message read
  -- as the whole desk failing again.
  if chapter is null then
    raise exception 'A handoff records a chapter. Select a chapter before transferring responsibility for a member.'
      using errcode = '42501';
  end if;
  if not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_memberships m
    where m.organization_id = org and m.user_id = p_member_user_id and m.status = 'active'
  ) or not exists (
    select 1 from public.member_chapter_memberships cm
    where cm.user_id = p_member_user_id and cm.chapter_id = chapter and cm.status = 'active'
  ) then raise exception 'not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1
    from public.organization_memberships m
    join public.organization_role_grants g
      on g.organization_id = m.organization_id and g.user_id = m.user_id
    where m.organization_id = org and m.user_id = p_to_steward_id
      and m.status = 'active' and g.role = 'steward'
  ) then raise exception 'not found' using errcode = 'P0002'; end if;
  select pg_catalog.count(*) into hourly from public.member_handoffs h
  where h.organization_id = org and h.initiated_by = (select auth.uid())
    and h.created_at >= pg_catalog.now() - interval '1 hour';
  select pg_catalog.count(*) into daily from public.member_handoffs h
  where h.organization_id = org and h.initiated_by = (select auth.uid())
    and h.created_at >= pg_catalog.now() - interval '1 day';
  if hourly >= 20 or daily >= 80 then
    raise exception 'handoff rate limit exceeded' using errcode = '54000';
  end if;
  select * into existing
  from public.member_handoffs
  where organization_id = org and idempotency_key = p_idempotency_key;
  if found then
    if existing.member_user_id is distinct from p_member_user_id
       or existing.to_steward_id is distinct from p_to_steward_id
       or existing.initiated_by is distinct from (select auth.uid())
       or existing.note is distinct from nullif(pg_catalog.btrim(coalesce(p_note, '')), '') then
      raise exception 'That idempotency key already started a different handoff.' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'status', existing.status, 'kind', 'reuse');
  end if;
  perform 1 from public.member_handoffs
  where organization_id = org and chapter_id = chapter
    and member_user_id = p_member_user_id and status = 'pending';
  if found then raise exception 'This member already has a pending handoff.' using errcode = 'P0001'; end if;
  select r.steward_user_id into current_steward
  from public.member_steward_relationships r
  where r.organization_id = org and r.chapter_id = chapter and r.member_user_id = p_member_user_id;
  insert into public.member_handoffs (
    organization_id, chapter_id, member_user_id, from_steward_id, to_steward_id,
    initiated_by, note, idempotency_key, status
  ) values (
    org, chapter, p_member_user_id, current_steward, p_to_steward_id,
    (select auth.uid()), nullif(pg_catalog.btrim(coalesce(p_note, '')), ''), p_idempotency_key, 'pending'
  ) returning id into created;
  perform private.mi1_w2_write_audit(org, 'member_handoff_initiated', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'userId', p_member_user_id,
    'status', 'pending', 'handoffId', created,
    'fromStewardId', current_steward, 'toStewardId', p_to_steward_id
  ));
  return pg_catalog.jsonb_build_object('id', created, 'status', 'pending', 'kind', 'initiate');
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.mi1_w2_resolve_handoff(p_handoff_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  handoff public.member_handoffs%rowtype;
  actor uuid := (select auth.uid());
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- A missing handoff and one the caller may not see get the same refusal,
  -- and no lock is taken on a handoff the caller may not see (#8914): read
  -- and check without a lock, then lock and check again.
  select * into handoff from public.member_handoffs where id = p_handoff_id;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into handoff from public.member_handoffs where id = p_handoff_id for update;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_action in ('acknowledged', 'declined') and handoff.to_steward_id is distinct from actor then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_action = 'cancelled'
     and handoff.initiated_by is distinct from actor
     and not private.mi1_w2_handoff_can_oversee(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if handoff.status = p_action then
    return pg_catalog.jsonb_build_object('id', handoff.id, 'status', handoff.status, 'kind', 'reuse');
  end if;
  if handoff.status <> 'pending' then
    raise exception 'This handoff is no longer pending.' using errcode = 'P0001';
  end if;
  update public.member_handoffs
  set status = p_action,
      acknowledged_at = case when p_action = 'acknowledged' then pg_catalog.now() else null end,
      resolved_at = pg_catalog.now()
  where id = handoff.id;
  if p_action = 'acknowledged' then
    insert into public.member_steward_relationships (
      organization_id, chapter_id, member_user_id, steward_user_id
    ) values (
      org, handoff.chapter_id, handoff.member_user_id, handoff.to_steward_id
    )
    on conflict (organization_id, chapter_id, member_user_id) do update
      set steward_user_id = excluded.steward_user_id,
          updated_at = pg_catalog.now();
  end if;
  -- The locked pending -> acknowledged transition owns the notice. A reuse
  -- returned above, and a failed insert rolls back the relationship as well.
  -- Recipient and scope come from the authorized handoff, never the browser.
  if p_action = 'acknowledged' then
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
    -- The copy catalogue requires a body. This single-line event instead
    -- writes its fixed localized title here, without inventing a second line.
    select handoff.member_user_id,
           case when recipient.language = 'es' then 'Cambió tu delegado' else 'Your steward changed' end,
           '', 'general', 'member_support.steward_changed',
           handoff.chapter_id, handoff.organization_id
    from public.member_profiles recipient
    where recipient.id = handoff.member_user_id;
  end if;
  perform private.mi1_w2_write_audit(org, 'member_handoff_' || p_action, pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', handoff.chapter_id,
    'userId', handoff.member_user_id, 'status', p_action,
    'handoffId', handoff.id, 'fromStewardId', handoff.from_steward_id,
    'toStewardId', handoff.to_steward_id
  ));
  return pg_catalog.jsonb_build_object('id', handoff.id, 'status', p_action, 'kind', p_action);
end;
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
  needle text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  cap integer := coalesce(p_limit, 20);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.mi1_w2_handoff_can_initiate(org)
     and not private.mi1_w2_handoff_can_oversee(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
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
        and (needle is null or member.full_name ilike '%' || needle || '%' or to_profile.full_name ilike '%' || needle || '%')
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
        'canAcknowledge', page.status = 'pending' and page.to_steward_id = actor,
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

drop function private.member_handoff_chapter_steward(uuid);
drop function private.member_handoff_stewards(uuid, text);

commit;
