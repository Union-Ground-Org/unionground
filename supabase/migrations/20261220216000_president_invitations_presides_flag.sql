-- BUG-UNIONGROUND-PRESIDENT-INVITATIONS-LIST-ADVISED-CHAPTERS-20261221 (#15250).
--
-- Since 20261218279000, public.get_member_invitations also lists the chapters
-- an Advisor reaches. The President desk's invitation card listed every
-- chapter the read returned, so a President who is also an Advisor (or an
-- Admin) saw, and could resend or revoke, invitations there that belong to
-- the Advisor or Admin desk. The read files a chapter under one heading only
-- (administered, then advised, then presided), so the website could not tell
-- which chapters the caller presides over.
--
-- What changes: each chapter row gains 'presides', the result of
-- private.member_invitation_chapter_presided(c.id) (20261030233000, the
-- predicate the presided list already uses), computed for every listed chapter
-- whatever heading it falls under. The President desk keeps only those
-- chapters and their plain-member invitations.
--
-- Nothing else changes: the same callers are admitted, the same chapters and
-- invitations are returned, and no write path is touched. The flag only says
-- what the caller already may do; it grants nothing.
--
-- Rollback: re-run the 20261218279000 definition of
-- public.get_member_invitations(integer); the website reads a missing flag as
-- "presided only where the read lists no starting roles" (fail closed).

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_member_invitations(integer)'))
      is distinct from 'b4d96e68e287371d106b3d2af026eb95' then
    raise exception 'public.get_member_invitations predecessor changed' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.member_invitation_chapter_presided(text)') is null then
    raise exception 'private.member_invitation_chapter_presided(text) is missing' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.get_member_invitations(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.member_invitation_manager_chapter_read();
  cap integer := greatest(1, least(coalesce(p_limit, 50), 100));
  chapter_name text;
  caller_org uuid;
  administrable text[];
  presided text[];
  advised text[];
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id, c.name, c.organization_id into caller_chapter, chapter_name, caller_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null or caller_org is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  -- Chapters the caller administers (every invitation, any starting access)
  -- and, separately, chapters the caller presides over without administering
  -- them (plain-member invitations only).
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into administrable
  from public.chapters c
  where c.organization_id = caller_org
    and private.member_invitation_chapter_administrable(c.id);
  -- #14661: chapters an Advisor reaches without administering them (plain
  -- members, or starting as Steward, Grievance coordinator or Advisor).
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into advised
  from public.chapters c
  where c.organization_id = caller_org
    and not (c.id = any(administrable))
    and private.advisor_reaches_chapter(c.id);
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into presided
  from public.chapters c
  where c.organization_id = caller_org
    and not (c.id = any(administrable))
    and not (c.id = any(advised))
    and private.member_invitation_chapter_presided(c.id);

  return pg_catalog.jsonb_build_object(
    'chapter', pg_catalog.jsonb_build_object('id', caller_chapter, 'name', chapter_name),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name,
          'grantsAccess', c.id = any(administrable),
          -- #15250: whether the caller presides over this chapter, from the
          -- same predicate as the presided list but independent of it, so a
          -- chapter the caller also administers or advises still says so.
          -- The President desk lists only these chapters.
          'presides', private.member_invitation_chapter_presided(c.id),
          -- null: any starting access (grantsAccess); otherwise the only
          -- starting roles this caller may give in the chapter.
          'grantableRoles', case
            when c.id = any(administrable) then null
            when c.id = any(advised) then '["steward","coordinator","advisor"]'::jsonb
            else '[]'::jsonb end)
        order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.id = any(administrable) or c.id = any(advised) or c.id = any(presided)
    ), '[]'::jsonb),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'kind', s.kind,
        'normalizedEmail', s.normalized_email,
        'fullName', s.full_name,
        'chapterId', s.chapter_id,
        'chapterName', s.chapter_name,
        'initialRole', s.initial_role,
        'locale', s.locale,
        'status', case when s.status = 'pending' and s.expires_at <= clock_timestamp()
                  then 'expired' else s.status end,
        'deliveryVersion', s.delivery_version,
        'replacesId', s.replaces_id,
        'expiresAt', s.expires_at,
        'createdAt', s.created_at,
        'acceptedAt', s.accepted_at,
        'revokedAt', s.revoked_at,
        -- #8171: who sent it. A member-sent invitation names its member, even
        -- after an administrator resent it.
        'source', s.source,
        'sentByMemberName', case when s.source = 'member' then (
          select p.full_name from public.member_profiles p
          where p.id = private.member_sent_invitation_sender(s.id)) end
      ) order by s.created_at desc, s.id)
      -- The cap applies per chapter to history, as it did when the desk saw one
      -- chapter; actionable rows are never pushed out by it.
      from pg_catalog.unnest(administrable || advised || presided) as a(chapter_id)
      cross join lateral (
        select i.*, c.name as chapter_name
        from public.member_invitations i
        join public.chapters c on c.id = i.chapter_id
        where i.chapter_id = a.chapter_id and i.status <> 'superseded'
          and (a.chapter_id = any(administrable)
               or (i.kind = 'provision' and (i.initial_role is null
                   or (a.chapter_id = any(advised) and i.initial_role in ('steward','coordinator','advisor')))))
          -- Newest history up to the cap, plus every invitation still
          -- actionable (live, accepting or failed delivery): a roster import
          -- keeps hundreds live for 7 days, and each must stay revocable.
          and (i.id in (
                 select newest.id from public.member_invitations newest
                 where newest.chapter_id = a.chapter_id and newest.status <> 'superseded'
                   and (a.chapter_id = any(administrable)
                        or (newest.kind = 'provision' and (newest.initial_role is null
                            or (a.chapter_id = any(advised) and newest.initial_role in ('steward','coordinator','advisor')))))
                 order by newest.created_at desc, newest.id
                 limit cap)
               or i.status in ('accepting', 'delivery_failed')
               or (i.status = 'pending' and i.expires_at > clock_timestamp()))
        order by i.created_at desc, i.id
      ) s
    ), '[]'::jsonb)
  );
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;
