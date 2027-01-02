-- BUG-UNIONGROUND-HANDOFF-CANNOT-REACH-A-CHAPTER-STEWARD-20261224 (#15783).
--
-- Member support, Handoffs, passes a member to another Steward. The search and
-- the send accepted only an organization-wide Steward
-- (public.organization_role_grants). Invitations and the chapter role screen
-- give the chapter role (public.member_role_chapters), so in an organization
-- whose Stewards all belong to a chapter nobody could be chosen, and the list
-- refused a chapter Steward, so they could not have seen a handoff either.
--
-- private.member_handoff_stewards says, in one place, who may receive a member
-- of a chapter: an organization-wide Steward as before, or an active Steward
-- of that chapter. A Steward of another chapter or organization, a person whose
-- role, membership or term has ended and a paused or deleted account are not in
-- it. The search, the send and now the accept ask it; the caller can no longer
-- choose themself. Who may start a handoff is unchanged. The search still
-- answers an id and a name.
--
-- Apply after the screens of #15858 are live on the website: before them a
-- chapter Steward has no Handoffs tab, so nobody could answer what they are sent.
--
-- Schema only: no row is read or written and no table is locked. Signatures,
-- owners and grants of the four functions are unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.search_handoff_stewards(text)')))
     is distinct from '2b3dda9e4fe8b9558cf935dcf2032a22' then
    raise exception 'unreviewed predecessor: public.search_handoff_stewards(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.initiate_member_handoff(uuid, uuid, text, uuid)')))
     is distinct from 'f3802b2110edef19613ea03f74710f5b' then
    raise exception 'unreviewed predecessor: public.initiate_member_handoff(uuid, uuid, text, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.mi1_w2_resolve_handoff(uuid, text)')))
     is distinct from '1a5cd96d96b8b2d68dade623e6c77681' then
    raise exception 'unreviewed predecessor: private.mi1_w2_resolve_handoff(uuid, text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_member_handoffs_v2(text, text, timestamptz, uuid, integer)')))
     is distinct from 'd3d23eae26697304fa97bedf11c70f73' then
    raise exception 'unreviewed predecessor: public.list_member_handoffs_v2(text, text, timestamptz, uuid, integer)' using errcode = '55000';
  end if;
end;
$check$;

create function private.member_handoff_stewards(p_organization_id uuid, p_chapter_id text)
returns table(steward_id uuid)
language sql
stable security definer
set search_path = ''
as $function$
  select candidate.user_id
  from (
    -- An organization-wide Steward, as before.
    select grant_row.user_id
    from public.organization_role_grants grant_row
    where grant_row.organization_id = p_organization_id and grant_row.role = 'steward'
    union
    -- A Steward of this chapter, whichever unit they are assigned to, while they
    -- are an active member of it. The scope check is the shared guard for every
    -- chapter role; a Steward's scope has no committee term today.
    select role_row.user_id
    from private.effective_chapter_roles role_row
    join public.chapters chapter
      on chapter.id = role_row.chapter_id and chapter.organization_id = p_organization_id
    join public.member_chapter_memberships chapter_member
      on chapter_member.user_id = role_row.user_id
     and chapter_member.chapter_id = role_row.chapter_id
     and chapter_member.status = 'active'
    where role_row.chapter_id = p_chapter_id
      and role_row.role = 'steward'
      and not private.chapter_role_scope_expired(role_row.user_id, role_row.chapter_id, role_row.role)
  ) candidate
  join public.organization_memberships membership
    on membership.organization_id = p_organization_id
   and membership.user_id = candidate.user_id
   and membership.status = 'active'
   and membership.revoked_at is null
  join auth.users account
    on account.id = candidate.user_id
   and account.deleted_at is null
   and (account.banned_until is null or account.banned_until <= pg_catalog.now())
$function$;

create function private.member_handoff_chapter_steward(p_organization_id uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  -- The caller is a Steward of a chapter of this organization now, with the
  -- second factor staff need. The same chapter rule as above, never another.
  select coalesce((
    select private.mfa_satisfied()
      and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
      and exists (
        select 1
        from private.effective_chapter_roles role_row
        join public.chapters chapter
          on chapter.id = role_row.chapter_id and chapter.organization_id = p_organization_id
        where role_row.user_id = (select auth.uid())
          and role_row.role = 'steward'
          and (select auth.uid()) in (
            select receiver.steward_id
            from private.member_handoff_stewards(p_organization_id, role_row.chapter_id) receiver)
      )
  ), false)
$function$;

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
      -- #15783: the Stewards of the caller's selected chapter too, and never
      -- the caller: a handoff goes to another person.
      from private.member_handoff_stewards(org, private.current_member_chapter()) receiver
      join public.member_profiles profile on profile.id = receiver.steward_id
      where receiver.steward_id is distinct from (select auth.uid())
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
  -- #15783: checked again here, because the role can end after the search.
  -- One refusal for everyone who may not receive it, the caller included.
  if p_to_steward_id = (select auth.uid()) or not exists (
    select 1 from private.member_handoff_stewards(org, chapter) receiver
    where receiver.steward_id = p_to_steward_id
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
  -- #15783: a receiver whose Steward role, chapter or account ended while the
  -- handoff waited no longer takes the member over, and taking a member over
  -- needs the second factor staff need. Declining gives nothing and stays open.
  if p_action = 'acknowledged' and (
    not exists (
      select 1 from private.member_handoff_stewards(org, handoff.chapter_id) receiver
      where receiver.steward_id = actor
    )
    or (private.staff_mfa_required(org) and not private.has_second_factor(actor))
  ) then
    raise exception 'not authorized' using errcode = '42501';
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

revoke all on function private.member_handoff_stewards(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.member_handoff_chapter_steward(uuid) from public, anon, authenticated, service_role;

comment on function private.member_handoff_stewards(uuid, text) is
  'Who may receive a member of this chapter in a handoff: an organization-wide Steward, or an active Steward of the chapter (#15783).';
comment on function private.member_handoff_chapter_steward(uuid) is
  'The caller is a Steward of a chapter of this organization now, with the second factor staff need (#15783).';

commit;
