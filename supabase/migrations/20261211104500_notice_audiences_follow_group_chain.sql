-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), slice S4.
-- Notices and broadcast audiences follow the group chain.
--
-- A notice may now go to one group of the organization that is neither its root
-- nor a chapter's or unit's own group: a region above chapters, or a department
-- below a unit or chapter (public.member_broadcasts.access_group_id). It reaches
-- everyone placed in that group or any group below it, and everyone in a chapter
-- or unit whose group is below it, and nobody beside it. A notice to a unit now
-- also reaches people placed in a department under that unit, and a chapter's
-- "all members" unit no longer counts them.
--
-- Recipients: one predicate, private.notice_container_allows, decides unit,
-- committee and group audiences for the recipient oracle
-- (private.member_scoped_notice_in_audience), the restrictive row policy, the
-- delivery queue and its send-time rechecks, the Steward list and the read counts,
-- so lists, detail reads, counts and mail agree.
--
-- Publishers: one function, private.notice_group_publisher_allows, says who may
-- choose a group: those who may already post organization-wide (admin, vp), the
-- project decision "S4 notices: A"; nobody gains reach,
-- and a Steward's unit or committee choice is unchanged (#7664). Every manage
-- reader (own notices, receipts, read counts, Pulse reach) checks a group notice
-- through it, so a later publisher arm is a change to that function alone.
--
-- Latent until groups and placements are written (#9491 S6): no Production group
-- is a region or department and nobody is placed in one, so no notice changes its
-- audience today. Chapter, unit, committee and organization notices keep their rows
-- and their recipients. Each replaced body is its latest one on Main with the group
-- arm added; the predecessor guard refuses a database whose stored body differs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.member_scoped_notice_in_audience(uuid,public.member_broadcasts)'::pg_catalog.regprocedure)
      is distinct from '442a9404d3253ad480dffcdf6041d956' then
    raise exception 'unreviewed predecessor: private.member_scoped_notice_in_audience(uuid,public.member_broadcasts)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.queue_member_broadcast_delivery()'::pg_catalog.regprocedure)
      is distinct from 'ae374d765f6749b31f6ec233c7299510' then
    raise exception 'unreviewed predecessor: private.queue_member_broadcast_delivery()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.engagement_delivery_recipient_eligible(uuid,uuid,text,text)'::pg_catalog.regprocedure)
      is distinct from 'c22f6e5cbcf100db9c2e70256b4c1a32' then
    raise exception 'unreviewed predecessor: private.engagement_delivery_recipient_eligible(uuid,uuid,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_engagement_delivery_payload(uuid,uuid)'::pg_catalog.regprocedure)
      is distinct from '3d41a1f71d4c0a11695db2e08d8583ef' then
    raise exception 'unreviewed predecessor: public.get_engagement_delivery_payload(uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_steward_broadcasts(text,text,timestamp with time zone,text,integer)'::pg_catalog.regprocedure)
      is distinct from 'faa31500b3bf74e3a32c2bd091035dd3' then
    raise exception 'unreviewed predecessor: public.list_steward_broadcasts(text,text,timestamp with time zone,text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_broadcast_read_counts()'::pg_catalog.regprocedure)
      is distinct from 'a2ee663c5c0680bf1dcd18de556d8824' then
    raise exception 'unreviewed predecessor: public.get_broadcast_read_counts()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_broadcast_read_counts_for(text[])'::pg_catalog.regprocedure)
      is distinct from '2c6f25dcbc60a4a3a363bb3c834da7ef' then
    raise exception 'unreviewed predecessor: public.get_broadcast_read_counts_for(text[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_my_member_notices(integer,timestamp with time zone,text)'::pg_catalog.regprocedure)
      is distinct from 'd6133d4fed663f006aaff9c3f328e7e0' then
    raise exception 'unreviewed predecessor: public.list_my_member_notices(integer,timestamp with time zone,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_member_notice_receipts(text)'::pg_catalog.regprocedure)
      is distinct from '73a342a3bb98c9a1707d0da75f1b67d7' then
    raise exception 'unreviewed predecessor: public.get_member_notice_receipts(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_notice_reach()'::pg_catalog.regprocedure)
      is distinct from 'd1e9b97ad75aaf2ea174eb57e6b7034d' then
    raise exception 'unreviewed predecessor: public.get_pulse_notice_reach()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_manageable_member_broadcasts(boolean,integer,timestamptz,text)'::pg_catalog.regprocedure)
      is distinct from '0f8d9400d6fdd03d85f3e2f5296f93e7' then
    raise exception 'unreviewed predecessor: public.list_manageable_member_broadcasts(boolean,integer,timestamptz,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid)) from pg_catalog.pg_policy pol
      where pol.polrelid = 'public.member_broadcasts'::pg_catalog.regclass and pol.polname = 'chapter_notice_container_scope')
      is distinct from '3852200f8b14c975f30f19055fb97d99' then
    raise exception 'unreviewed predecessor: policy chapter_notice_container_scope' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.rehome_organization_group_members()'::pg_catalog.regprocedure)
      is distinct from '8127d8655ef40e4e407c2bebdb92a602' then
    raise exception 'unreviewed predecessor: private.rehome_organization_group_members()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.forbid_ownerless_broadcast_write()'::pg_catalog.regprocedure)
      is distinct from '3ced55a88905bd85f4b0c6cee28ca162' then
    raise exception 'unreviewed predecessor: private.forbid_ownerless_broadcast_write()' using errcode = '55000';
  end if;
end;
$predecessor$;

-- A notice may name one group of its organization as its audience. Only groups that
-- are neither the root nor a chapter's or unit's own group are written here (the
-- publisher refuses the rest: those audiences already have their own columns).
-- A group that still has notices cannot be removed.
alter table public.member_broadcasts
  add column access_group_id uuid,
  add constraint member_broadcasts_access_group_fk foreign key (organization_id, access_group_id)
    references private.organization_groups(organization_id, id) on update cascade on delete no action deferrable initially deferred,
  drop constraint member_broadcasts_one_access_scope,
  add constraint member_broadcasts_one_access_scope
    check (pg_catalog.num_nonnulls(access_unit_id, access_committee_id, access_group_id) <= 1);
create index member_broadcasts_access_group_idx on public.member_broadcasts(access_group_id)
  where access_group_id is not null;
comment on column public.member_broadcasts.access_group_id is
  'REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (S4): the group audience (a region or department), reaching everyone in it and below it; see private.notice_container_allows.';

-- The unit a group sits in: its own unit link, or the nearest one above it, never
-- across a chapter link. Null for a chapter's group and for groups above or beside
-- every unit.
create function private.organization_group_unit(p_organization_id uuid, p_group_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $function$
  with recursive chain as (
    select g.parent_id, g.chapter_id, g.unit_id, 0 as depth
    from private.organization_groups g
    where g.organization_id = p_organization_id and g.id = p_group_id
    union all
    select g.parent_id, g.chapter_id, g.unit_id, chain.depth + 1
    from chain
    join private.organization_groups g on g.organization_id = p_organization_id and g.id = chain.parent_id
    where chain.chapter_id is null and chain.unit_id is null and chain.depth < 64
  )
  select chain.unit_id from chain where chain.unit_id is not null order by chain.depth limit 1;
$function$;
revoke all on function private.organization_group_unit(uuid, uuid) from public, anon, authenticated, service_role;

-- Whether p_user is in a group audience: an active member of the organization who
-- is an active member of a chapter whose group is in the subtree, a member of a
-- unit whose group is in it, or placed in it. The walk is bounded like the S2 walk.
create function private.notice_group_has_member(p_organization_id uuid, p_group_id uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive subtree as (
    select g.id, g.chapter_id, g.unit_id, 0 as depth
    from private.organization_groups g
    where g.organization_id = p_organization_id and g.id = p_group_id
    union all
    select child.id, child.chapter_id, child.unit_id, subtree.depth + 1
    from subtree
    join private.organization_groups child on child.organization_id = p_organization_id and child.parent_id = subtree.id
    where subtree.depth < 64
  )
  select coalesce(p_user is not null
    and exists (select 1 from public.organization_memberships om
      where om.organization_id = p_organization_id and om.user_id = p_user and om.status = 'active')
    and (
      exists (select 1 from subtree
        join public.member_chapter_memberships membership on membership.chapter_id = subtree.chapter_id
        join public.chapters chapter on chapter.id = membership.chapter_id and chapter.organization_id = p_organization_id
        where membership.user_id = p_user and membership.status = 'active')
      or exists (select 1 from subtree
        join private.chapter_unit_members unit_member on unit_member.unit_id = subtree.unit_id
        join public.member_chapter_memberships membership on membership.user_id = unit_member.user_id
          and membership.chapter_id = unit_member.chapter_id and membership.status = 'active'
        where unit_member.user_id = p_user)
      or exists (select 1 from subtree
        join private.organization_group_members placed on placed.organization_id = p_organization_id
          and placed.group_id = subtree.id
        join public.member_chapter_memberships membership on membership.user_id = placed.user_id
          and membership.chapter_id = placed.chapter_id and membership.status = 'active'
        where placed.user_id = p_user)
    ), false);
$function$;
revoke all on function private.notice_group_has_member(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Whether p_user is in a unit audience. A unit also reaches people placed in a group
-- below it (a department). The "all members" default excludes implicit membership
-- for people placed under a physical unit, but keeps their explicit membership.
create function private.notice_unit_has_member(p_unit uuid, p_chapter text, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select case when unit.is_default then
        private.chapter_unit_has_member(p_unit, p_chapter, p_user)
        and (exists (select 1 from private.chapter_unit_members explicit_member
          where explicit_member.unit_id = p_unit and explicit_member.chapter_id = p_chapter
            and explicit_member.user_id = p_user)
          or not exists (select 1 from private.organization_group_members placed
            where placed.organization_id = unit.organization_id and placed.user_id = p_user
              and placed.chapter_id = p_chapter
              and private.organization_group_unit(placed.organization_id, placed.group_id) is not null))
      else
        private.chapter_unit_has_member(p_unit, p_chapter, p_user)
        or exists (select 1 from private.organization_group_members placed
          join public.member_chapter_memberships membership on membership.user_id = placed.user_id
            and membership.chapter_id = placed.chapter_id and membership.status = 'active'
          where placed.organization_id = unit.organization_id and placed.user_id = p_user
            and placed.chapter_id = p_chapter
            and private.organization_group_unit(placed.organization_id, placed.group_id) = p_unit)
      end
    from private.chapter_units unit
    where unit.id = p_unit and unit.chapter_id = p_chapter), false);
$function$;
revoke all on function private.notice_unit_has_member(uuid, text, uuid) from public, anon, authenticated, service_role;

-- The one recipient rule for a notice's container: a group, a unit or a committee
-- (at most one is set), or none, which leaves the chapter or organization audience
-- to private.member_notice_in_audience.
create function private.notice_container_allows(p_organization_id uuid, p_chapter text, p_unit uuid, p_committee uuid, p_group uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(case
    when p_group is not null then p_unit is null and p_committee is null
      and private.notice_group_has_member(p_organization_id, p_group, p_user)
    when p_unit is not null then p_committee is null
      and private.notice_unit_has_member(p_unit, p_chapter, p_user)
    when p_committee is not null then exists(select 1 from private.chapter_committees c
      join private.chapter_committee_members m on m.committee_id=c.id and m.chapter_id=c.chapter_id
      where c.id=p_committee and c.chapter_id=p_chapter and m.user_id=p_user
        and c.starts_on<=(select private.chapter_local_day(p_chapter))
        and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_chapter))))
    else true
  end, false);
$function$;
revoke all on function private.notice_container_allows(uuid, text, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Who may choose a group as a notice audience, decided here and only here; every
-- publisher and manage reader asks this function about a group notice.
-- #9491 S4, the project decision "S4 notices: A": those
-- who may already post organization-wide (admin, vp). Nobody gains reach. Any other
-- publisher he adds later gets its arm in this function alone.
create function private.notice_group_publisher_allows(p_organization_id uuid, p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select auth.uid()) is not null
    and not private.member_pin_session_restricted()
    and p_organization_id = private.current_member_organization()
    and exists (
      select 1 from private.organization_groups g
      join public.organizations tenant on tenant.id = g.organization_id
        and tenant.kind = 'union' and tenant.status = 'active'
      where g.organization_id = p_organization_id and g.id = p_group_id
        and g.parent_id is not null and g.chapter_id is null and g.unit_id is null)
    and private.has_organization_role(p_organization_id, array['admin','vp']), false);
$function$;
revoke all on function private.notice_group_publisher_allows(uuid, uuid) from public, anon, authenticated, service_role;

-- The groups the caller may choose as a notice audience (none unless the rule above
-- allows it), for the web and phone pickers. chapterId is the chapter the group sits
-- in, null for a group above the chapters.
create function public.list_notice_audience_groups()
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
    and g.organization_id = private.current_member_organization()
    and private.notice_group_publisher_allows(g.organization_id, g.id);
$function$;
revoke all on function public.list_notice_audience_groups() from public, anon, authenticated, service_role;
grant execute on function public.list_notice_audience_groups() to authenticated;

-- Publish a notice to one group. A group inside a chapter is a chapter notice of
-- that chapter; a group above the chapters is an organization notice. The checks,
-- daily limit and retry key are those of public.publish_chapter_office_notice.
create function public.publish_group_notice(p_group uuid, p_title text, p_body text, p_locale text default 'en'::text, p_idempotency_key uuid default null::uuid)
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
  if publisher_org is null or publisher_chapter is null or not exists (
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
      'locale', clean_locale, 'scope', clean_scope, 'chapter', notice_chapter, 'group', p_group);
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
revoke all on function public.publish_group_notice(uuid, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.publish_group_notice(uuid, text, text, text, uuid) to authenticated;

-- The row policy's form of the recipient rule: for the signed-in person only (it
-- takes no person, so it answers nothing about anyone else), in the selected
-- organization, by the rule the oracle uses.
create function private.notice_row_readable(p_organization_id uuid, p_chapter text, p_audience_scope text,
  p_unit uuid, p_committee uuid, p_group uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select auth.uid()) is not null
    and p_organization_id = private.current_member_organization()
    and private.member_notice_in_audience((select auth.uid()), p_organization_id, p_chapter, p_audience_scope)
    and private.notice_container_allows(p_organization_id, p_chapter, p_unit, p_committee, p_group, (select auth.uid())), false);
$function$;
revoke all on function private.notice_row_readable(uuid, text, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.notice_row_readable(uuid, text, text, uuid, uuid, uuid) to authenticated;

-- The restrictive row policy reads the same recipient rule as the oracle.
alter policy chapter_notice_container_scope on public.member_broadcasts
  using ((access_unit_id is null and access_committee_id is null and access_group_id is null)
    or private.notice_row_readable(organization_id, chapter_id, audience_scope, access_unit_id,
      access_committee_id, access_group_id));
comment on policy chapter_notice_container_scope on public.member_broadcasts is
  'Limit every read of a unit, committee or group notice (#9491 S4: a region or department) to the people in its audience, by private.notice_row_readable (private.notice_container_allows), the rule the recipient oracle private.member_scoped_notice_in_audience also uses; chapter and organization notices are left to the other read policies.';

-- private.member_scoped_notice_in_audience: latest body from 20261202154322_committee_mentorship_group_zones.sql, group audience arm added.
CREATE OR REPLACE FUNCTION private.member_scoped_notice_in_audience(p_user uuid, p_notice public.member_broadcasts)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.member_notice_in_audience(p_user,p_notice.organization_id,p_notice.chapter_id,p_notice.audience_scope)
    -- #9491 S4: one container rule (group, unit or committee) for every recipient reader.
    and private.notice_container_allows(p_notice.organization_id,p_notice.chapter_id,p_notice.access_unit_id,p_notice.access_committee_id,p_notice.access_group_id,p_user);
$function$;

-- private.queue_member_broadcast_delivery: latest body from 20261102005607_unit_committee_scoped_access.sql, group audience arm added.
CREATE OR REPLACE FUNCTION private.queue_member_broadcast_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  if new.organization_id is null then return new; end if;
  insert into public.engagement_delivery_outbox (
    organization_id, recipient_user_id, delivery_kind, source_kind, source_id, locale
  )
  select new.organization_id, membership.user_id, 'broadcast', 'broadcast', new.id, new.locale
  from public.organization_memberships membership
  left join public.member_profiles profile on profile.id = membership.user_id
  where membership.organization_id = new.organization_id
    and membership.status = 'active'
    and membership.revoked_at is null
    and (((new.access_unit_id is null and new.access_committee_id is null and new.access_group_id is null) and (new.audience_scope = 'organization' or profile.chapter_id = new.chapter_id)) or ((new.access_unit_id is not null or new.access_committee_id is not null or new.access_group_id is not null) and private.member_scoped_notice_in_audience(membership.user_id,new)))
    and not private.engagement_email_opted_out(membership.user_id, 'broadcast')
  on conflict (delivery_kind, source_id, recipient_user_id) do nothing;
  return new;
end;
end;
$function$;

-- private.engagement_delivery_recipient_eligible: latest body from 20261102005607_unit_committee_scoped_access.sql, group audience arm added.
CREATE OR REPLACE FUNCTION private.engagement_delivery_recipient_eligible(p_organization_id uuid, p_recipient_user_id uuid, p_source_kind text, p_source_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
      select 1
      from public.organization_memberships membership
      where membership.organization_id = p_organization_id
        and membership.user_id = p_recipient_user_id
        and membership.status = 'active'
        and membership.revoked_at is null
    )
    and case p_source_kind
      when 'broadcast' then not exists (
        select 1
        from public.member_broadcasts broadcast
        left join public.member_profiles profile on profile.id = p_recipient_user_id
        where broadcast.id = p_source_id
          and broadcast.organization_id = p_organization_id
          and (((broadcast.access_unit_id is null and broadcast.access_committee_id is null and broadcast.access_group_id is null) and broadcast.audience_scope <> 'organization' and profile.chapter_id is distinct from broadcast.chapter_id) or ((broadcast.access_unit_id is not null or broadcast.access_committee_id is not null or broadcast.access_group_id is not null) and not private.member_scoped_notice_in_audience(p_recipient_user_id,broadcast)))
      )
      when 'survey' then not exists (
        select 1
        from public.organization_surveys survey
        left join public.member_profiles profile on profile.id = p_recipient_user_id
        where survey.id::text = p_source_id
          and survey.organization_id = p_organization_id
          and survey.chapter_id is not null
          and profile.chapter_id is distinct from survey.chapter_id
      )
      else true
    end
$function$;

-- public.get_engagement_delivery_payload: latest body from 20261123091000_email_footer_organization_postal_address.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.get_engagement_delivery_payload(p_delivery_id uuid, p_lease_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  row public.engagement_delivery_outbox%rowtype;
  email text;
  title text;
  body text;
  action_path text;
  category text;
  unsubscribe_token text;
begin
  select * into row from public.engagement_delivery_outbox
  where id = p_delivery_id and state = 'leased' and lease_token = p_lease_token
    and lease_expires_at >= pg_catalog.now();
  if not found then raise exception 'delivery lease not found' using errcode = 'P0002'; end if;
  -- The member may have opted out after this row was queued.
  if private.engagement_email_opted_out(row.recipient_user_id, row.delivery_kind) then
    return pg_catalog.jsonb_build_object('available', false, 'suppressed', true, 'reason', 'recipient_opted_out');
  end if;
  -- The newest Main contract rechecks active membership and the current
  -- broadcast or survey audience at send time. Revoked rows are terminally
  -- suppressed by complete_engagement_delivery.
  if not private.engagement_delivery_recipient_eligible(
    row.organization_id, row.recipient_user_id, row.source_kind, row.source_id
  ) then
    return pg_catalog.jsonb_build_object('available', false, 'suppressed', true, 'reason', 'recipient_access_revoked');
  end if;
  category := private.engagement_email_category(row.delivery_kind);
  unsubscribe_token := private.engagement_email_unsubscribe_token(row.recipient_user_id, category);
  select user_row.email into email from auth.users user_row where user_row.id = row.recipient_user_id;
  if row.source_kind = 'broadcast' then
    select broadcast.title, broadcast.body, '/m/messages?broadcast=' || row.source_id into title, body, action_path
    from public.member_broadcasts broadcast where broadcast.id = row.source_id
      and broadcast.organization_id = row.organization_id and broadcast.retracted_at is null
      and ((broadcast.access_unit_id is null and broadcast.access_committee_id is null and broadcast.access_group_id is null) or private.member_scoped_notice_in_audience(row.recipient_user_id,broadcast));
  elsif row.source_kind = 'survey' then
    select survey.title, case row.delivery_kind when 'survey_reminder'
      then 'A survey is still waiting for your response in Union Ground.'
      else 'A survey is ready for you in Union Ground.' end,
      '/m/voice?survey=' || row.source_id into title, body, action_path
    from public.organization_surveys survey where survey.id = row.source_id::uuid
      and survey.organization_id = row.organization_id and survey.status = 'open'
      -- An email queued before the close time is not sent after it.
      and (survey.closes_at is null or survey.closes_at > pg_catalog.now());
  elsif row.source_kind = 'first_signin_welcome' then
    -- Restored first-sign-in welcome (20261003031000): sent only while the
    -- member still belongs to the organization.
    select row.subject_snapshot, row.body_snapshot, row.action_path_snapshot into title, body, action_path
    from public.organization_memberships membership
    where membership.organization_id = row.organization_id
      and membership.user_id = row.recipient_user_id
      and membership.status = 'active' and membership.revoked_at is null;
  else
    select row.subject_snapshot, row.body_snapshot, row.action_path_snapshot into title, body, action_path
    from public.member_welcome_enrollments enrollment
    join public.organization_memberships membership
      on membership.organization_id = enrollment.organization_id
      and membership.user_id = enrollment.member_user_id
    where enrollment.id = pg_catalog.split_part(row.source_id, ':', 1)::uuid
      and enrollment.organization_id = row.organization_id and enrollment.member_user_id = row.recipient_user_id
      and enrollment.state in ('active','completed')
      and membership.status = 'active' and membership.revoked_at is null;
  end if;
  if email is null or title is null or unsubscribe_token is null then
    return pg_catalog.jsonb_build_object('available', false);
  end if;
  return pg_catalog.jsonb_build_object(
    'available', true, 'email', email, 'locale', row.locale,
    'subject', title, 'body', body, 'path', action_path,
    'category', category, 'transactional', false,
    'unsubscribeToken', unsubscribe_token,
    -- #9507: the sending organization's own office address for the footer;
    -- null when it has none on file.
    'postalAddress', (select lp.office_address from private.organization_local_profiles lp
      where lp.organization_id = row.organization_id)
  );
end;
$function$;

-- public.list_steward_broadcasts: latest body from 20261202155236_archive_member_broadcasts.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.list_steward_broadcasts(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_published timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS TABLE(id text, sender text, title text, body text, published_at timestamp with time zone, retracted_at timestamp with time zone, locale text, audience_scope text, chapter_id text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  needle text := nullif(pg_catalog.btrim(coalesce(p_search, '')), '');
  desk_org uuid := private.current_member_organization();
  pattern text;
  total bigint;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'active', 'retracted') then
    raise exception 'unknown broadcast filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_published is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  -- An orphan or organization-less session has no desk feed.
  if desk_org is null then
    return;
  end if;
  pattern := case when needle is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- Active pages keep the old audience and author rules. The legacy
  -- retracted filter exposes archive rows only to their managers.
  select count(*) into total
  from public.member_broadcasts b
  where b.organization_id = desk_org
    and case when p_filter = 'retracted' then
      b.retracted_at is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
        and private.member_broadcast_manageable(b, caller)
    else b.retracted_at is null
      and ((b.id in (select private.visible_member_broadcast_ids())
        and ((b.access_unit_id is null and b.access_committee_id is null and b.access_group_id is null)
          -- #9491 S4: unit, committee and group audiences by the one recipient rule.
          or (b.access_group_id is null and private.chapter_scope_member_allowed(b.chapter_id, null, null, caller)
            and private.notice_container_allows(b.organization_id, b.chapter_id, b.access_unit_id, b.access_committee_id, null, caller))
          or (b.access_group_id is not null
            and private.notice_container_allows(b.organization_id, b.chapter_id, null, null, b.access_group_id, caller))))
      or (b.created_by is not null and b.created_by = caller))
    end
    and (pattern is null or b.title ilike pattern or b.body ilike pattern);

  return query
  select b.id, b.sender, b.title, b.body, b.published_at, b.retracted_at,
         b.locale, b.audience_scope, b.chapter_id, total
  from public.member_broadcasts b
  where b.organization_id = desk_org
    and case when p_filter = 'retracted' then
      b.retracted_at is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
        and private.member_broadcast_manageable(b, caller)
    else b.retracted_at is null
      and ((b.id in (select private.visible_member_broadcast_ids())
        and ((b.access_unit_id is null and b.access_committee_id is null and b.access_group_id is null)
          -- #9491 S4: unit, committee and group audiences by the one recipient rule.
          or (b.access_group_id is null and private.chapter_scope_member_allowed(b.chapter_id, null, null, caller)
            and private.notice_container_allows(b.organization_id, b.chapter_id, b.access_unit_id, b.access_committee_id, null, caller))
          or (b.access_group_id is not null
            and private.notice_container_allows(b.organization_id, b.chapter_id, null, null, b.access_group_id, caller))))
      or (b.created_by is not null and b.created_by = caller))
    end
    and (pattern is null or b.title ilike pattern or b.body ilike pattern)
    and (p_after_id is null or (b.published_at, b.id) < (p_after_published, p_after_id))
  order by b.published_at desc, b.id desc
  limit page_limit;
end;
$function$;

-- public.get_broadcast_read_counts: latest body from 20261202154322_committee_mentorship_group_zones.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.get_broadcast_read_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
  publisher_org uuid := private.current_member_organization();
begin
  if (select auth.uid()) is null
     or not (private.member_has_chapter_role(private.current_member_chapter(), array['steward', 'admin', 'vp']) or private.chapter_office_role_present(private.current_member_chapter(),'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=private.current_member_chapter() and private.chapter_notice_scope_allowed(private.current_member_chapter(),notice_assignment.unit_id,null))) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if publisher_org is null then
    return '[]'::jsonb;
  end if;

  with candidate as materialized (
    -- Candidates from the selected organization; the audience gate
    -- follows the cached publisher decisions below.
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.created_by, b.access_group_id
    from public.member_broadcasts b
    where b.organization_id = publisher_org

  ),
  publisher_scope as materialized (
    -- The chapter publisher checks once per chapter, unit and committee.
    select s.chapter_id, s.access_unit_id, s.access_committee_id,
      private.chapter_notice_scope_allowed(s.chapter_id,s.access_unit_id,s.access_committee_id) as allowed
    from (
      select distinct candidate.chapter_id, candidate.access_unit_id, candidate.access_committee_id
      from candidate
      where candidate.audience_scope = 'chapter' and candidate.access_group_id is null
    ) s
  ),
  group_publisher as materialized (
    -- #9491 S4: a group notice is checked by the one publisher rule.
    select g.access_group_id, private.notice_group_publisher_allows(publisher_org, g.access_group_id) as allowed
    from (select distinct candidate.access_group_id from candidate where candidate.access_group_id is not null) g
  ),
  organization_publisher as materialized (
    select private.has_organization_role(publisher_org,array['admin','vp']) as allowed
  ),
  readable as materialized (
    -- Membership readers and the author with current publisher authority.
    -- The latter may serve a unit without belonging to its member audience.
    -- Both publisher decisions are cached by distinct scope, never per row.
    select b.* from candidate b
    left join group_publisher g on g.access_group_id = b.access_group_id
    left join publisher_scope s
      on b.audience_scope='chapter' and b.access_group_id is null and s.chapter_id=b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where b.id in (select private.visible_member_broadcast_ids())
       or (b.created_by is not null and b.created_by=(select auth.uid())
         and ((b.access_group_id is null and ((b.audience_scope='chapter' and s.allowed)
           or (b.audience_scope='organization' and o.allowed)))
           or (b.access_group_id is not null and coalesce(g.allowed, false))))
  ),
  recent as materialized (
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.access_group_id
    from readable b
    left join group_publisher g on g.access_group_id = b.access_group_id
    left join publisher_scope s
      on b.audience_scope = 'chapter' and b.access_group_id is null
     and s.chapter_id = b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where (b.access_group_id is null and ((b.audience_scope = 'chapter' and s.allowed) or (b.audience_scope = 'organization' and o.allowed)))
      or (b.access_group_id is not null and coalesce(g.allowed, false))
    order by b.published_at desc
    limit 20
  ),
  reads as (
    -- Receipts from readers still in the notice's audience: the predicate of
    -- private.member_scoped_notice_in_audience, counted in one pass.
    select b.id, pg_catalog.count(*) as read_count
    from recent b
    join public.member_broadcast_receipts r on r.broadcast_id = b.id
    where exists (
        select 1
        from public.organization_memberships om
        where om.user_id = r.user_id
          and om.organization_id = publisher_org
          and om.status = 'active'
      )
      and (
        b.audience_scope = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships m
          where m.user_id = r.user_id
            and m.chapter_id = b.chapter_id
            and m.status = 'active'
        )
      )
      and (
        (b.access_unit_id is null and b.access_committee_id is null and b.access_group_id is null)
        -- #9491 S4: a group audience, by the one recipient rule.
        or (b.access_group_id is not null and private.notice_group_has_member(publisher_org, b.access_group_id, r.user_id))
        or (exists (
          select 1
          from private.chapter_unit_members m
          where m.unit_id = b.access_unit_id
            and m.chapter_id = b.chapter_id
            and m.user_id = r.user_id
        ) or exists(select 1 from private.chapter_units default_unit where default_unit.id=b.access_unit_id and default_unit.chapter_id=b.chapter_id and default_unit.is_default and not exists(select 1 from private.chapter_unit_members physical_unit_member where physical_unit_member.chapter_id=b.chapter_id and physical_unit_member.user_id=r.user_id)
          -- #9491 S4: someone placed below another unit is not in the "all members" unit.
          and not exists(select 1 from private.organization_group_members placed
            where placed.organization_id=publisher_org and placed.user_id=r.user_id and placed.chapter_id=b.chapter_id
              and private.organization_group_unit(placed.organization_id,placed.group_id) is not null)))
        -- #9491 S4: a unit also reaches people placed in a group below it.
        or exists(select 1 from private.organization_group_members placed
            where placed.organization_id=publisher_org and placed.user_id=r.user_id and placed.chapter_id=b.chapter_id
              and private.organization_group_unit(placed.organization_id,placed.group_id) = b.access_unit_id)
        or exists (
          select 1
          from private.chapter_committees c
          join private.chapter_committee_members m on m.committee_id = c.id and m.chapter_id = c.chapter_id
          where c.id = b.access_committee_id
            and c.chapter_id = b.chapter_id
            and m.user_id = r.user_id
            and c.starts_on <= private.chapter_local_day(c.chapter_id)
            and (c.ends_on is null or c.ends_on >= private.chapter_local_day(c.chapter_id))
        )
      )
    group by b.id
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'broadcastId', recent.id,
      'readCount', coalesce(reads.read_count, 0)
    ) order by recent.published_at desc
  ), '[]'::jsonb)
  into result
  from recent
  left join reads on reads.id = recent.id;

  return result;
end;
$function$;

-- public.get_broadcast_read_counts_for: latest body from 20261202154322_committee_mentorship_group_zones.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.get_broadcast_read_counts_for(p_broadcast_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
  publisher_org uuid := private.current_member_organization();
begin
  if (select auth.uid()) is null
     or not (private.member_has_chapter_role(private.current_member_chapter(), array['steward', 'admin', 'vp']) or private.chapter_office_role_present(private.current_member_chapter(),'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=private.current_member_chapter() and private.chapter_notice_scope_allowed(private.current_member_chapter(),notice_assignment.unit_id,null))) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_broadcast_ids is null
     or pg_catalog.cardinality(p_broadcast_ids) < 1
     or pg_catalog.cardinality(p_broadcast_ids) > 100 then
    raise exception 'between 1 and 100 broadcast ids' using errcode = '22023';
  end if;
  if publisher_org is null then
    return '[]'::jsonb;
  end if;

  with candidate as materialized (
    -- Candidates among the requested ids in the selected organization;
    -- the audience gate follows the cached publisher decisions below.
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.created_by, b.access_group_id
    from public.member_broadcasts b
    where b.id = any(p_broadcast_ids)
      and b.organization_id = publisher_org

  ),
  publisher_scope as materialized (
    -- The chapter publisher checks once per chapter, unit and committee.
    select s.chapter_id, s.access_unit_id, s.access_committee_id,
      private.chapter_notice_scope_allowed(s.chapter_id,s.access_unit_id,s.access_committee_id) as allowed
    from (
      select distinct candidate.chapter_id, candidate.access_unit_id, candidate.access_committee_id
      from candidate
      where candidate.audience_scope = 'chapter' and candidate.access_group_id is null
    ) s
  ),
  group_publisher as materialized (
    -- #9491 S4: a group notice is checked by the one publisher rule.
    select g.access_group_id, private.notice_group_publisher_allows(publisher_org, g.access_group_id) as allowed
    from (select distinct candidate.access_group_id from candidate where candidate.access_group_id is not null) g
  ),
  organization_publisher as materialized (
    select private.has_organization_role(publisher_org,array['admin','vp']) as allowed
  ),
  readable as materialized (
    -- Membership readers and the author with current publisher authority.
    -- The latter may serve a unit without belonging to its member audience.
    -- Both publisher decisions are cached by distinct scope, never per row.
    select b.* from candidate b
    left join group_publisher g on g.access_group_id = b.access_group_id
    left join publisher_scope s
      on b.audience_scope='chapter' and b.access_group_id is null and s.chapter_id=b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where b.id in (select private.visible_member_broadcast_ids())
       or (b.created_by is not null and b.created_by=(select auth.uid())
         and ((b.access_group_id is null and ((b.audience_scope='chapter' and s.allowed)
           or (b.audience_scope='organization' and o.allowed)))
           or (b.access_group_id is not null and coalesce(g.allowed, false))))
  ),
  asked as materialized (
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.access_group_id
    from readable b
    left join group_publisher g on g.access_group_id = b.access_group_id
    left join publisher_scope s
      on b.audience_scope = 'chapter' and b.access_group_id is null
     and s.chapter_id = b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where (b.access_group_id is null and ((b.audience_scope = 'chapter' and s.allowed) or (b.audience_scope = 'organization' and o.allowed)))
      or (b.access_group_id is not null and coalesce(g.allowed, false))
  ),
  reads as (
    -- Receipts from readers still in the notice's audience: the predicate of
    -- private.member_scoped_notice_in_audience, counted in one pass.
    select b.id, pg_catalog.count(*) as read_count
    from asked b
    join public.member_broadcast_receipts r on r.broadcast_id = b.id
    where exists (
        select 1
        from public.organization_memberships om
        where om.user_id = r.user_id
          and om.organization_id = publisher_org
          and om.status = 'active'
      )
      and (
        b.audience_scope = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships m
          where m.user_id = r.user_id
            and m.chapter_id = b.chapter_id
            and m.status = 'active'
        )
      )
      and (
        (b.access_unit_id is null and b.access_committee_id is null and b.access_group_id is null)
        -- #9491 S4: a group audience, by the one recipient rule.
        or (b.access_group_id is not null and private.notice_group_has_member(publisher_org, b.access_group_id, r.user_id))
        or (exists (
          select 1
          from private.chapter_unit_members m
          where m.unit_id = b.access_unit_id
            and m.chapter_id = b.chapter_id
            and m.user_id = r.user_id
        ) or exists(select 1 from private.chapter_units default_unit where default_unit.id=b.access_unit_id and default_unit.chapter_id=b.chapter_id and default_unit.is_default and not exists(select 1 from private.chapter_unit_members physical_unit_member where physical_unit_member.chapter_id=b.chapter_id and physical_unit_member.user_id=r.user_id)
          -- #9491 S4: someone placed below another unit is not in the "all members" unit.
          and not exists(select 1 from private.organization_group_members placed
            where placed.organization_id=publisher_org and placed.user_id=r.user_id and placed.chapter_id=b.chapter_id
              and private.organization_group_unit(placed.organization_id,placed.group_id) is not null)))
        -- #9491 S4: a unit also reaches people placed in a group below it.
        or exists(select 1 from private.organization_group_members placed
            where placed.organization_id=publisher_org and placed.user_id=r.user_id and placed.chapter_id=b.chapter_id
              and private.organization_group_unit(placed.organization_id,placed.group_id) = b.access_unit_id)
        or exists (
          select 1
          from private.chapter_committees c
          join private.chapter_committee_members m on m.committee_id = c.id and m.chapter_id = c.chapter_id
          where c.id = b.access_committee_id
            and c.chapter_id = b.chapter_id
            and m.user_id = r.user_id
            and c.starts_on <= private.chapter_local_day(c.chapter_id)
            and (c.ends_on is null or c.ends_on >= private.chapter_local_day(c.chapter_id))
        )
      )
    group by b.id
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'broadcastId', b.id,
      'readCount', coalesce(reads.read_count, 0)
    ) order by b.published_at desc
  ), '[]'::jsonb)
  into result
  from asked b
  left join reads on reads.id = b.id;

  return result;
end;
$function$;

-- public.list_my_member_notices: latest body from 20261202155236_archive_member_broadcasts.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.list_my_member_notices(p_limit integer DEFAULT 20, p_before_published timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  rows jsonb;
  more boolean;
begin
  if caller is null or org is null or chapter is null
     or not (private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp']) or private.chapter_office_role_present(chapter,'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=chapter and private.chapter_notice_scope_allowed(chapter,notice_assignment.unit_id,null))) then
    raise exception 'notice publisher role required' using errcode = '42501';
  end if;
  if (p_before_published is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'locale', n.locale,
      'audience', n.audience_scope,
      'chapterId', n.chapter_id,
      'publishedAt', n.published_at,
      'retractedAt', n.retracted_at,
      'readCount', private.member_notice_read_count(n.id),
      'audienceCount', private.member_scoped_notice_audience_count(n.id)
    ) order by n.published_at desc, n.id desc), '[]'::jsonb)
    into rows
  from (
    select b.id, b.title, b.body, b.locale, b.audience_scope, b.chapter_id,
           b.organization_id, b.published_at, b.retracted_at
    from public.member_broadcasts b
    where b.created_by = caller
      and b.organization_id = org
      and b.retracted_at is null
      and ((b.access_group_id is null and ((b.audience_scope='chapter' and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id)) or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))) or (b.access_group_id is not null and private.notice_group_publisher_allows(org,b.access_group_id)))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit
  ) n;

  -- One row past the page says whether an older page exists.
  select exists (
    select 1
    from public.member_broadcasts b
    where b.created_by = caller
      and b.organization_id = org
      and b.retracted_at is null
      and ((b.access_group_id is null and ((b.audience_scope='chapter' and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id)) or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))) or (b.access_group_id is not null and private.notice_group_publisher_allows(org,b.access_group_id)))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    offset page_limit
  ) into more;

  return pg_catalog.jsonb_build_object('notices', rows, 'hasMore', more);
end;
$function$;

-- public.get_member_notice_receipts: latest body from 20261113121000_unit_steward_notice_audiences.sql, group audience arm added.
CREATE OR REPLACE FUNCTION public.get_member_notice_receipts(p_broadcast_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  notice record;
  readers jsonb;
begin
  if caller is null or org is null or chapter is null
     or not (private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp']) or private.chapter_office_role_present(chapter,'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=chapter and private.chapter_notice_scope_allowed(chapter,notice_assignment.unit_id,null))) then
    raise exception 'notice publisher role required' using errcode = '42501';
  end if;

  select b.id, b.organization_id, b.chapter_id, b.audience_scope
    into notice
  from public.member_broadcasts b
  where b.id = p_broadcast_id
    and b.created_by = caller
    and b.organization_id = org
      and ((b.access_group_id is null and ((b.audience_scope='chapter' and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id)) or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))) or (b.access_group_id is not null and private.notice_group_publisher_allows(org,b.access_group_id)));
  if not found then
    raise exception 'notice not found or not yours' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', nullif(pg_catalog.btrim(coalesce(p.full_name, '')), ''),
      'readAt', r.read_at
    ) order by r.read_at desc, r.user_id), '[]'::jsonb)
    into readers
  from (
    select receipt.user_id, receipt.read_at
    from public.member_broadcast_receipts receipt
    where receipt.broadcast_id = notice.id
      and private.member_scoped_notice_in_audience(receipt.user_id,(select b from public.member_broadcasts b where b.id=notice.id))
    order by receipt.read_at desc, receipt.user_id
    limit 500
  ) r
  left join public.member_profiles p on p.id = r.user_id;

  return pg_catalog.jsonb_build_object(
    'id', notice.id,
    'readCount', private.member_notice_read_count(notice.id),
    'audienceCount', private.member_scoped_notice_audience_count(notice.id),
    'readers', readers
  );
end;
$function$;

-- public.get_pulse_notice_reach: latest body from 20261206104030_pulse_reads_shared_case_graph_admission.sql, group audience arm added.
create or replace function public.get_pulse_notice_reach()
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid:=(select auth.uid());
  org uuid:=private.current_member_organization();
  chapter text:=private.current_member_chapter();
  notice public.member_broadcasts;
  groups jsonb:='[]'::jsonb;
  rows jsonb:='[]'::jsonb;
  audience jsonb;
  readers jsonb;
  unread jsonb;
  safe boolean;
begin
  if caller is null or not private.mfa_satisfied() or not private.is_organization_member(org)
    or not private.organization_is_union(org)
    or not exists(select 1 from pg_catalog.jsonb_array_elements(public.pulse_ready_chart_options()) o where o->>'key'='ready:notice-reach') then
    return pg_catalog.jsonb_build_object('state','unavailable','notices','[]'::jsonb);
  end if;
  for notice in select b.* from public.member_broadcasts b
    where b.created_by=caller and b.organization_id=org and b.retracted_at is null
      -- #9491 S4: a group notice is checked by the one publisher rule.
      and ((b.access_group_id is not null and private.notice_group_publisher_allows(org,b.access_group_id))
        or (b.access_group_id is null and ((b.audience_scope='chapter' and b.chapter_id=chapter and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id))
        or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))))
    order by b.published_at desc,b.id desc limit 3 loop
    select coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id),'[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id) filter(where r.user_id is not null),'[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id) filter(where r.user_id is null),'[]'::jsonb)
    into audience,readers,unread
    from public.organization_memberships m
    left join public.member_broadcast_receipts r on r.broadcast_id=notice.id and r.user_id=m.user_id
    where m.organization_id=org and m.status='active' and private.member_scoped_notice_in_audience(m.user_id,notice);
    groups:=groups||pg_catalog.jsonb_build_array(audience,readers,unread);
    rows:=rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',notice.id,'title',notice.title,'publishedAt',notice.published_at,
      'audience',pg_catalog.jsonb_array_length(audience),'read',pg_catalog.jsonb_array_length(readers),'unread',pg_catalog.jsonb_array_length(unread)));
  end loop;
  if pg_catalog.jsonb_array_length(rows)=0 then return pg_catalog.jsonb_build_object('state','missing','notices',rows); end if;
  safe:=private.pulse_release_safe(org,groups);
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r->'id','title',r->'title','publishedAt',r->'publishedAt',
    'state',case when not safe then 'withheld' when (r->>'audience')::integer=0 then 'no_eligible_records' else 'ready' end,
    'audience',case when safe then r->'audience' end,'read',case when safe then r->'read' end,'unread',case when safe then r->'unread' end,
    'percentage',case when safe and (r->>'audience')::integer>0 then pg_catalog.round(100.0*(r->>'read')::numeric/(r->>'audience')::numeric,2) end) order by n)
    into rows from pg_catalog.jsonb_array_elements(rows) with ordinality as x(r,n);
  return pg_catalog.jsonb_build_object('state',case when safe then 'ready' else 'withheld' end,'notices',rows);
end;
end;
$function$;

-- public.list_manageable_member_broadcasts: latest body from 20261202155236_archive_member_broadcasts.sql, group audience arm added.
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

-- Keep the original immutable publication boundary except for a verified group rehome.
create or replace function private.forbid_ownerless_broadcast_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  group_chapter text;
  group_rehome boolean := false;
begin
  if tg_op = 'INSERT' and new.organization_id is null then
    raise exception 'ownerless broadcast writes are prohibited' using errcode = '42501';
  end if;
  if tg_op = 'INSERT'
     and new.organization_id is not null
     and (new.chapter_id is null or new.audience_scope is null) then
    raise exception 'broadcast audience is required' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    -- A nested group move may refresh metadata for the same fixed audience.
    -- Direct edits and every other audience keep the original immutability.
    if pg_catalog.pg_trigger_depth() > 1 and old.access_group_id is not null
       and new.access_group_id = old.access_group_id
       and new.organization_id = old.organization_id
       and new.access_unit_id is not distinct from old.access_unit_id
       and new.access_committee_id is not distinct from old.access_committee_id then
      group_chapter := private.organization_group_chapter(old.organization_id, old.access_group_id);
      group_rehome := new.chapter_id is not distinct from coalesce(group_chapter, old.chapter_id)
        and new.audience_scope = case when group_chapter is null then 'organization' else 'chapter' end;
    end if;
    if new.access_group_id is distinct from old.access_group_id then
      raise exception 'broadcast group is immutable' using errcode = '42501';
    end if;
    if old.organization_id is not null
       and new.organization_id is distinct from old.organization_id then
      raise exception 'broadcast organization is immutable' using errcode = '42501';
    end if;
    if old.organization_id is null and new.organization_id is not null then
      raise exception 'legacy broadcast reassignment is operator disposition' using errcode = '42501';
    end if;
    if old.audience_scope is not null
       and new.audience_scope is distinct from old.audience_scope and not group_rehome then
      raise exception 'broadcast audience is immutable' using errcode = '42501';
    end if;
    if old.chapter_id is not null
       and new.chapter_id is distinct from old.chapter_id and not group_rehome then
      raise exception 'broadcast chapter is immutable' using errcode = '42501';
    end if;
    if new.chapter_id is not null and new.organization_id is not null
       and not exists (
         select 1
         from public.chapters c
         where c.id = new.chapter_id
           and c.organization_id is not distinct from new.organization_id
       ) then
      raise exception 'broadcast chapter is outside organization' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT'
     and new.chapter_id is not null
     and new.organization_id is not null
     and not exists (
       select 1
       from public.chapters c
       where c.id = new.chapter_id
         and c.organization_id is not distinct from new.organization_id
     ) then
    raise exception 'broadcast chapter is outside organization' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- Keep notice metadata and placements in the same group-move transaction.
create or replace function private.rehome_organization_group_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  linked boolean;
  former_unit uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'INSERT' then
    linked := new.unit_id is not null or new.chapter_id is not null;
  else
    linked := (new.unit_id is not null and new.unit_id is distinct from old.unit_id)
      or (new.chapter_id is not null and new.chapter_id is distinct from old.chapter_id);
  end if;
  if linked then
    insert into private.chapter_unit_members(unit_id, chapter_id, user_id)
    select u.id, u.chapter_id, m.user_id
    from private.organization_group_members m
    join private.chapter_units u on u.id = private.organization_group_legacy_unit(m.organization_id, m.group_id)
    where m.organization_id = new.organization_id and m.group_id = new.id
    on conflict do nothing;
    insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
    select new.organization_id, new.id, m.user_id, m.chapter_id
    from private.chapter_unit_members m
    where m.unit_id = private.organization_group_legacy_unit(new.organization_id, new.id)
    on conflict do nothing;
  end if;
  if tg_op = 'INSERT' then
    return null;
  end if;
  -- A group that stops standing for its unit or chapter (the unit or chapter
  -- went, or moved to another organization) keeps nobody placed directly in
  -- it: those placements were that unit's or chapter's memberships, and the
  -- memberships go with them (read from the link the group had).
  if (old.unit_id is not null and new.unit_id is null) or (old.chapter_id is not null and new.chapter_id is null) then
    if old.unit_id is not null and new.unit_id is null then
      former_unit := old.unit_id;
    else
      select u.id into former_unit from private.chapter_units u where u.chapter_id = old.chapter_id and u.is_default;
    end if;
    if former_unit is not null then
      delete from private.chapter_unit_members cm
      using private.organization_group_members m
      where cm.unit_id = former_unit and cm.user_id = m.user_id
        and m.organization_id = new.organization_id and m.group_id = new.id;
    end if;
    delete from private.organization_group_members m
    where m.organization_id = new.organization_id and m.group_id = new.id;
  end if;
  with recursive subtree as (
    select new.id as id, 0 as depth
    union all
    select g.id, subtree.depth + 1
    from subtree
    join private.organization_groups g on g.organization_id = new.organization_id and g.parent_id = subtree.id
    where subtree.depth < 64
  ), placed as (
    select m.group_id, m.user_id, private.organization_group_chapter(new.organization_id, m.group_id) as chapter_id
    from private.organization_group_members m
    join subtree on subtree.id = m.group_id
    where m.organization_id = new.organization_id
  ), released as (
    delete from private.organization_group_members m
    using placed
    where placed.chapter_id is null and m.organization_id = new.organization_id
      and m.group_id = placed.group_id and m.user_id = placed.user_id
    returning m.group_id
  )
  update private.organization_group_members m
  set chapter_id = placed.chapter_id
  from placed
  where placed.chapter_id is not null and m.organization_id = new.organization_id
    and m.group_id = placed.group_id and m.user_id = placed.user_id
    and m.chapter_id is distinct from placed.chapter_id;
  -- #9491 S4: a group's existing notices follow its current chapter ancestry,
  -- including departments below a unit moved by the public unit editor.
  -- A group above every chapter has organization scope; its required chapter
  -- anchor stays in the same organization until the group enters a chapter.
  with recursive notice_subtree as (
    select new.id as id, 0 as depth
    union all
    select g.id, notice_subtree.depth + 1
    from notice_subtree
    join private.organization_groups g on g.organization_id = new.organization_id and g.parent_id = notice_subtree.id
    where notice_subtree.depth < 64
  ), notice_scope as (
    select b.id, coalesce(private.organization_group_chapter(new.organization_id, b.access_group_id), b.chapter_id) as chapter_id,
      case when private.organization_group_chapter(new.organization_id, b.access_group_id) is null
        then 'organization' else 'chapter' end as audience_scope
    from public.member_broadcasts b
    join notice_subtree on notice_subtree.id = b.access_group_id
    where b.organization_id = new.organization_id
  )
  update public.member_broadcasts b
  set chapter_id = scope.chapter_id, audience_scope = scope.audience_scope
  from notice_scope scope
  where b.id = scope.id and b.organization_id = new.organization_id
    and (b.chapter_id, b.audience_scope) is distinct from (scope.chapter_id, scope.audience_scope);
  return null;
end;
$function$;

-- create or replace keeps owners and grants. The account-lifecycle trigger surface reaches the new helpers through
-- the delivery queue; record their review, and keep any receipt a replaced function already has current.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and object_name ~ '^(organization_group_unit|notice_group_has_member|notice_unit_has_member|notice_container_allows|notice_group_publisher_allows)\('
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and reviewed.kind = surface.kind
   and reviewed.schema_name = surface.schema_name and reviewed.table_name = surface.table_name
   and reviewed.object_name = surface.object_name
   and surface.schema_name || '.' || pg_catalog.split_part(surface.object_name, '(', 1) = any(array[
     'private.member_scoped_notice_in_audience',
     'private.queue_member_broadcast_delivery',
     'private.engagement_delivery_recipient_eligible',
     'public.get_engagement_delivery_payload',
     'public.list_steward_broadcasts',
     'public.get_broadcast_read_counts',
     'public.get_broadcast_read_counts_for',
     'public.list_my_member_notices',
     'public.get_member_notice_receipts',
     'public.get_pulse_notice_reach',
     'public.list_manageable_member_broadcasts',
     'private.rehome_organization_group_members',
     'private.forbid_ownerless_broadcast_write'
   ]);

commit;
