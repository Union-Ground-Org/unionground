-- #12411 (REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204), civic line,
-- second slice: an officer's "Delete" of a hand-entered local place
-- (civic_local_jurisdictions) or local official (civic_local_officials) keeps
-- the row as archived instead of removing it. The web and phone officer desks
-- delete straight through the table, and older phone builds keep doing so, so
-- the delete itself becomes the archive: a signed-in caller's delete that the
-- officer delete policy admits sets archived_at and removes nothing. A delete
-- with no signed-in user (service maintenance, seed reloads) still removes rows,
-- and a place removed that way still takes its officials and reports with it.
--
-- Archiving a place hides its officials with it without archiving them, so
-- restoring the place brings back exactly the officials that were current
-- before, and an official archived on its own stays archived. Archived rows
-- leave every reader at once:
--   * client reads: the read policies require archived_at is null, and the
--     officials policy asks private.civic_local_jurisdiction_readable, which now
--     also requires a current place (shared exact places included);
--   * the members' officials view public.civic_member_officials_keyed (security
--     invoker, and read as definer by public.civic_member_officials_for_org) names
--     archived_at itself, so archived places and officials leave it for every
--     reader;
--   * the definer readers civic_member_place_counts, civic_local_flags_for_org,
--     civic_local_jurisdictions_for_org and civic_local_officials_for_org skip
--     archived rows, and civic_mark_jurisdiction_reviewed refuses them.
-- Officers list them through list_archived_civic_local_items and put them back
-- through restore_civic_local_item, which rechecks the officer's rights, refuses
-- a place whose name or exact place is in use again by a current entry, and
-- refuses an official whose place is archived. Nothing is published, sent or
-- notified by an archive or a restore.
begin;

set local lock_timeout = '5s';
-- Every name below is schema-qualified, and the predecessor definitions are
-- read under this path, so a SETOF table type prints schema-qualified.
set local search_path = pg_catalog;

-- Refuse a stale re-emission if another migration changed what this one
-- replaces since it was written.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_member_place_counts(text)'::regprocedure))
    is distinct from '53dc908accb9f2895c3d2bef358784b2' then
    raise exception 'unreviewed predecessor: public.civic_member_place_counts(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_local_flags_for_org(text)'::regprocedure))
    is distinct from 'bd4fec813caa13aa31055dfef8035903' then
    raise exception 'unreviewed predecessor: public.civic_local_flags_for_org(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_mark_jurisdiction_reviewed(uuid)'::regprocedure))
    is distinct from '8c5948f49c8cf961ae2940e6ffc30550' then
    raise exception 'unreviewed predecessor: public.civic_mark_jurisdiction_reviewed(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_local_jurisdictions_for_org(text)'::regprocedure))
    is distinct from 'f02462de0cfd2f9fd49c894f3baf3556' then
    raise exception 'unreviewed predecessor: public.civic_local_jurisdictions_for_org(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.civic_local_officials_for_org(text)'::regprocedure))
    is distinct from '43612ecf86e3681c645681d016ff36e1' then
    raise exception 'unreviewed predecessor: public.civic_local_officials_for_org(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.civic_local_jurisdiction_readable(uuid)'::regprocedure))
    is distinct from 'c53160a60cb7d5cfb2e2669e47d38eca' then
    raise exception 'unreviewed predecessor: private.civic_local_jurisdiction_readable(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.civic_local_jurisdiction_officer(uuid)'::regprocedure))
    is distinct from 'ded71eb8dea714f67a446e945579b1f2' then
    raise exception 'unreviewed predecessor: private.civic_local_jurisdiction_officer(uuid)' using errcode = '55000';
  end if;
end;
$review$;

alter table public.civic_local_jurisdictions add column archived_at timestamptz;
alter table public.civic_local_officials add column archived_at timestamptz;

-- The view and the policies below name archived_at under the reader's role.
-- Readers only ever see current rows, so the column is always empty for them.
grant select (archived_at) on public.civic_local_jurisdictions, public.civic_local_officials to authenticated;

create index civic_local_jurisdictions_archive_page_idx
  on public.civic_local_jurisdictions (org_id, archived_at desc, id desc)
  where archived_at is not null;
create index civic_local_officials_archive_page_idx
  on public.civic_local_officials (jurisdiction_id, archived_at desc, id desc)
  where archived_at is not null;

-- One current entry per chapter, state and name, and per chapter and exact
-- place; an archived entry does not block a new one. The indexes keep their
-- names, and the web still says "already there" for 23505.
alter table public.civic_local_jurisdictions
  drop constraint civic_local_jurisdictions_org_id_state_name_key;
create unique index civic_local_jurisdictions_org_id_state_name_key
  on public.civic_local_jurisdictions (org_id, state, name)
  where archived_at is null;
drop index public.civic_local_jurisdictions_one_per_place;
create unique index civic_local_jurisdictions_one_per_place
  on public.civic_local_jurisdictions (org_id, place_geoid)
  where place_geoid is not null and archived_at is null;

-- Client reads and writes see only current rows.
alter policy civic_local_jurisdictions_read on public.civic_local_jurisdictions
  using (archived_at is null
    and (public.civic_is_org_member(org_id) or public.civic_is_org_officer(org_id)
         or (shared and place_geoid is not null)));
alter policy civic_local_jurisdictions_officer_insert on public.civic_local_jurisdictions
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_local_jurisdictions_officer_update on public.civic_local_jurisdictions
  using (archived_at is null and public.civic_is_org_officer(org_id))
  with check (archived_at is null and public.civic_is_org_officer(org_id));
alter policy civic_local_jurisdictions_officer_delete on public.civic_local_jurisdictions
  using (archived_at is null and public.civic_is_org_officer(org_id));

alter policy civic_local_officials_read on public.civic_local_officials
  using (archived_at is null and private.civic_local_jurisdiction_readable(jurisdiction_id));
alter policy civic_local_officials_officer_insert on public.civic_local_officials
  with check (archived_at is null and private.civic_local_jurisdiction_officer(jurisdiction_id));
alter policy civic_local_officials_officer_update on public.civic_local_officials
  using (archived_at is null and private.civic_local_jurisdiction_officer(jurisdiction_id))
  with check (archived_at is null and private.civic_local_jurisdiction_officer(jurisdiction_id));
alter policy civic_local_officials_officer_delete on public.civic_local_officials
  using (archived_at is null and private.civic_local_jurisdiction_officer(jurisdiction_id));

comment on policy civic_local_jurisdictions_read on public.civic_local_jurisdictions is
  'Admits members and officers of the entering chapter to its local jurisdictions; exact-place entries marked shared are readable by every signed-in member so one entry serves every chapter living there. #12411: archived entries excepted; officers list them through list_archived_civic_local_items.';
comment on policy civic_local_jurisdictions_officer_insert on public.civic_local_jurisdictions is
  'Admits only officers of the chapter to enter local jurisdictions for it, never already archived (#12411).';
comment on policy civic_local_jurisdictions_officer_update on public.civic_local_jurisdictions is
  'Admits only officers of the jurisdiction''s chapter to edit a current entry, keeping it within a chapter they run. #12411: archiving goes through the delete and restoring through restore_civic_local_item, never a direct update.';
comment on policy civic_local_jurisdictions_officer_delete on public.civic_local_jurisdictions is
  'Admits only officers of the jurisdiction''s chapter to delete a current entry; #12411: a signed-in delete archives it (z90_civic_local_archive_instead_of_delete).';
comment on policy civic_local_officials_read on public.civic_local_officials is
  'Admits readers of the parent jurisdiction (its chapter''s members and officers, or everyone for a shared exact place) to the local officials who serve it, decided by private.civic_local_jurisdiction_readable. #12411: archived officials, and officials of an archived jurisdiction, excepted.';
comment on policy civic_local_officials_officer_insert on public.civic_local_officials is
  'Only officers of a current jurisdiction''s chapter enter its officials, never already archived (#12411). Through private.civic_local_jurisdiction_officer.';
comment on policy civic_local_officials_officer_update on public.civic_local_officials is
  'Only officers of a current jurisdiction''s chapter edit its current officials. #12411: archiving goes through the delete and restoring through restore_civic_local_item. Through private.civic_local_jurisdiction_officer.';
comment on policy civic_local_officials_officer_delete on public.civic_local_officials is
  'Only officers of a current jurisdiction''s chapter delete its current officials; #12411: a signed-in delete archives the official (z90_civic_local_archive_instead_of_delete). Through private.civic_local_jurisdiction_officer.';

-- Yes or no about one current jurisdiction for the caller; never its chapter.
create or replace function private.civic_local_jurisdiction_readable(p_jurisdiction uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.civic_local_jurisdictions j
     where j.id = p_jurisdiction
       and j.archived_at is null
       and (public.civic_is_org_member(j.org_id) or public.civic_is_org_officer(j.org_id)
            or (j.shared and j.place_geoid is not null)));
$function$;

create or replace function private.civic_local_jurisdiction_officer(p_jurisdiction uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.civic_local_jurisdictions j
     where j.id = p_jurisdiction and j.archived_at is null and public.civic_is_org_officer(j.org_id));
$function$;

comment on function private.civic_local_jurisdiction_readable(uuid) is
  'True when the caller may read the current local jurisdiction: a member or officer of its chapter, or any signed-in member for a shared exact place. Used by the civic_local_officials read policy so the policy names no chapter id under the member''s role. #8322; #12411: an archived jurisdiction is never readable.';
comment on function private.civic_local_jurisdiction_officer(uuid) is
  'True when the caller is an officer of the current local jurisdiction''s chapter. Used by the civic_local_officials write policies. #8322; #12411: false for an archived jurisdiction.';

-- The delete policy has already admitted the row (an officer of its chapter,
-- MFA). A signed-in delete archives it and skips the removal.
create function private.civic_local_archive_instead_of_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then
    return old;
  end if;
  perform private.member_pin_require_full_session();
  if tg_table_name = 'civic_local_jurisdictions' then
    update public.civic_local_jurisdictions
    set archived_at = pg_catalog.now()
    where id = old.id and archived_at is null;
  elsif tg_table_name = 'civic_local_officials' then
    update public.civic_local_officials
    set archived_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = old.id and archived_at is null;
  else
    raise exception 'civic local archive trigger on an unexpected table' using errcode = '55000';
  end if;
  return null;
end;
$function$;
revoke all on function private.civic_local_archive_instead_of_delete() from public, anon, authenticated, service_role;

create trigger z90_civic_local_archive_instead_of_delete
before delete on public.civic_local_jurisdictions
for each row execute function private.civic_local_archive_instead_of_delete();
create trigger z90_civic_local_archive_instead_of_delete
before delete on public.civic_local_officials
for each row execute function private.civic_local_archive_instead_of_delete();

-- The account-lifecycle trigger review follows the new archive trigger on both
-- tables and the function it runs (identity deletion still only clears
-- created_by; the trigger archives only a signed-in delete).
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select surface.kind,surface.schema_name,surface.table_name,surface.object_name,surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where (surface.kind = 'trigger' and surface.schema_name = 'public'
        and surface.table_name in ('civic_local_jurisdictions', 'civic_local_officials')
        and surface.object_name = 'z90_civic_local_archive_instead_of_delete')
   or (surface.kind = 'function' and surface.schema_name = 'private'
        and surface.object_name = 'civic_local_archive_instead_of_delete()')
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

-- The members' officials: same columns, same order; archived places and
-- officials are left out for every reader (the definer rating picker reads it
-- too, so row-level security alone would not be enough).
create or replace view public.civic_member_officials_keyed
with (security_invoker = on) as
select mo.user_id, mo.ocd_id, mo.district_level, mo.state, mo.district_name, mo.district_number, mo.map_version,
       mo.district_valid_to, mo.office, mo.full_name, mo.party, mo.email, mo.phone, mo.contact_form_url, mo.website,
       mo.photo_url, mo.social, mo.external_ids, mo.term_end, mo.official_source, mo.resolved_at, mo.level_rank,
       mo.resolution_stale,
       coalesce('bioguide:' || nullif(mo.external_ids->>'bioguide', ''),
                'openstates:' || nullif(mo.external_ids->>'openstates', '')) as official_key,
       true as match_exact
from public.civic_member_officials mo
union all
select m.user_id, 'local:' || m.jurisdiction_id, 'local', m.state, m.name, null, 'manual',
       null::date, o.office, o.full_name, o.party, o.email, o.phone, o.contact_form_url, o.website,
       null, '{}'::jsonb, jsonb_build_object('local', o.id, 'jurisdiction', m.jurisdiction_id), o.term_end, 'manual',
       o.updated_at, 6,
       false,
       'local:' || o.id,
       m.match_exact
from (
  select distinct on (a.user_id, coalesce(j.place_geoid, j.id::text))
         a.user_id, j.id as jurisdiction_id, j.state, j.name, (j.place_geoid is not null) as match_exact
  from public.civic_member_addresses a
  join public.civic_local_jurisdictions j on j.state = a.state and j.archived_at is null and (
        (j.place_geoid is not null and exists (
          select 1 from public.civic_user_places up where up.user_id = a.user_id and up.geoid = j.place_geoid))
     or (j.place_geoid is null and (left(a.postal_code, 5) = any (j.match_zips)
                                    or lower(regexp_replace(btrim(a.city), '\s+', ' ', 'g')) = any (j.match_cities))))
  order by a.user_id, coalesce(j.place_geoid, j.id::text), public.civic_local_jurisdiction_own(j.id) desc, j.reviewed_at desc
) m
join public.civic_local_officials o on o.jurisdiction_id = m.jurisdiction_id and o.is_current and o.archived_at is null;

-- The officer's place picker counts only current entries and their current
-- officials; an archived own entry no longer marks the place as taken.
create or replace function public.civic_member_place_counts(p_org text)
returns table (geoid text, kind text, name text, state text, members bigint, entered_by text,
               officials bigint, own_jurisdiction_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  return query
  with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
)
  select place.geoid, place.kind, place.name, place.state,
         count(distinct user_place.user_id),
         (select public.civic_org_display_name(entry.org_id)
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)
           order by (entry.org_id = p_org) desc, entry.reviewed_at desc
           limit 1),
         (select count(*)
            from public.civic_local_officials official
            join public.civic_local_jurisdictions entry on entry.id = official.jurisdiction_id
           where entry.place_geoid = place.geoid and official.is_current
             and official.archived_at is null and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)),
         (select entry.id
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.org_id = p_org and entry.archived_at is null)
  from public.civic_user_places user_place
  join public.civic_places place on place.geoid = user_place.geoid
  where user_place.user_id in (select public.civic_org_member_ids(p_org))
    and user_place.user_id in (select user_id from visible_members)
  group by place.geoid, place.kind, place.name, place.state
  -- A place with fewer than three members is left out entirely: returning the
  -- place while hiding its count would still say where one or two members live.
  having count(distinct user_place.user_id) >= 3
  order by count(distinct user_place.user_id) desc, place.name;
end;
$function$;

-- Officers see what was reported about current places, never who reported it.
-- Open reports about an archived place come back with the place.
create or replace function public.civic_local_flags_for_org(p_org text)
returns table (id uuid, jurisdiction_id uuid, jurisdiction_name text, official_id uuid, official_name text,
               note text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  return query
    select flag.id, entry.id, entry.name, official.id, official.full_name, flag.note, flag.created_at
    from public.civic_local_flags flag
    join public.civic_local_jurisdictions entry on entry.id = flag.jurisdiction_id
    left join public.civic_local_officials official on official.id = flag.official_id
    where entry.org_id = p_org and entry.archived_at is null and flag.status = 'open'
    order by flag.created_at;
end;
$function$;

create or replace function public.civic_mark_jurisdiction_reviewed(p_jurisdiction uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied()) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  update public.civic_local_jurisdictions entry
     set reviewed_at = now()
   where entry.id = p_jurisdiction and entry.archived_at is null and public.civic_is_org_officer(entry.org_id);
  if not found then
    raise exception 'officers only' using errcode = '42501';
  end if;
end;
$function$;

-- The chapter's own current entries, with org_id and created_by, for its
-- members and officers.
create or replace function public.civic_local_jurisdictions_for_org(p_org text)
returns setof public.civic_local_jurisdictions
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied())
     or not (public.civic_is_org_member(p_org) or public.civic_is_org_officer(p_org)) then
    raise exception 'members of this chapter only' using errcode = '42501';
  end if;
  return query
  select j.* from public.civic_local_jurisdictions j where j.org_id = p_org and j.archived_at is null order by j.name;
end;
$function$;

create or replace function public.civic_local_officials_for_org(p_org text)
returns setof public.civic_local_officials
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied())
     or not (public.civic_is_org_member(p_org) or public.civic_is_org_officer(p_org)) then
    raise exception 'members of this chapter only' using errcode = '42501';
  end if;
  return query
  select o.* from public.civic_local_officials o
    join public.civic_local_jurisdictions j on j.id = o.jurisdiction_id
   where j.org_id = p_org and j.archived_at is null and o.archived_at is null
   order by o.full_name, o.id;
end;
$function$;

-- An officer of the chapter puts an archived place or official back, as it
-- was. A place is refused (23505) while a current entry of the chapter has
-- its name in that state or its exact place; an official is refused (55000)
-- while its place is archived. Officials archived on their own stay archived
-- when their place returns. Nothing is published, sent or notified.
create function public.restore_civic_local_item(p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_org text;
  target_state text;
  target_name text;
  target_place text;
  place_archived timestamptz;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if p_kind = 'place' then
    select j.org_id, j.state, j.name, j.place_geoid into target_org, target_state, target_name, target_place
    from public.civic_local_jurisdictions j
    where j.id = p_id and j.archived_at is not null
    for update;
  elsif p_kind = 'official' then
    select j.org_id, j.archived_at into target_org, place_archived
    from public.civic_local_officials o
    join public.civic_local_jurisdictions j on j.id = o.jurisdiction_id
    where o.id = p_id and o.archived_at is not null
    for update of o;
  else
    raise exception 'unknown civic archive kind' using errcode = '22023';
  end if;
  if target_org is null or not coalesce(public.civic_is_org_officer(target_org), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if p_kind = 'place' then
    if exists (
      select 1 from public.civic_local_jurisdictions current_entry
      where current_entry.org_id = target_org and current_entry.archived_at is null
        and ((current_entry.state = target_state and current_entry.name = target_name)
             or (target_place is not null and current_entry.place_geoid = target_place))
    ) then
      raise exception 'civic_place_exists: this local already has a current entry with that name or place'
        using errcode = '23505', detail = 'civic_place_exists';
    end if;
    update public.civic_local_jurisdictions set archived_at = null where id = p_id;
  else
    if place_archived is not null then
      raise exception 'civic_place_archived: restore the place first'
        using errcode = '55000', detail = 'civic_place_archived';
    end if;
    update public.civic_local_officials set archived_at = null, updated_at = pg_catalog.now() where id = p_id;
  end if;
  return pg_catalog.jsonb_build_object('restored', true, 'kind', p_kind, 'id', p_id);
end;
$function$;

-- One chapter's archived places or officials, newest first, a bounded page at
-- a time, for that chapter's officers.
create function public.list_archived_civic_local_items(
  p_org text,
  p_kind text,
  p_after_archived_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  result jsonb;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) or not coalesce(public.civic_is_org_officer(p_org), false) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if (p_after_archived_at is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;
  if p_kind = 'place' then
    with page as materialized (
      select j.id, j.name, j.kind, j.state, j.archived_at,
        (select pg_catalog.count(*) from public.civic_local_officials o
          where o.jurisdiction_id = j.id and o.archived_at is null) as officials,
        exists (
          select 1 from public.civic_local_jurisdictions current_entry
          where current_entry.org_id = j.org_id and current_entry.archived_at is null
            and ((current_entry.state = j.state and current_entry.name = j.name)
                 or (j.place_geoid is not null and current_entry.place_geoid = j.place_geoid))
        ) as place_in_use
      from public.civic_local_jurisdictions j
      where j.org_id = p_org and j.archived_at is not null
        and (p_after_archived_at is null or (j.archived_at, j.id) < (p_after_archived_at, p_after_id))
      order by j.archived_at desc, j.id desc
      limit cap + 1
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id, 'name', p.name, 'placeKind', p.kind, 'state', p.state, 'archivedAt', p.archived_at,
          'officials', p.officials, 'placeInUse', p.place_in_use
        ) order by p.archived_at desc, p.id desc)
        from (select * from page order by archived_at desc, id desc limit cap) p
      ), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
        select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
        from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
      ) end
    ) into result;
  elsif p_kind = 'official' then
    with page as materialized (
      select o.id, o.full_name, o.office, j.name as place_name, o.archived_at,
        (j.archived_at is not null) as place_archived
      from public.civic_local_officials o
      join public.civic_local_jurisdictions j on j.id = o.jurisdiction_id
      where j.org_id = p_org and o.archived_at is not null
        and (p_after_archived_at is null or (o.archived_at, o.id) < (p_after_archived_at, p_after_id))
      order by o.archived_at desc, o.id desc
      limit cap + 1
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id, 'fullName', p.full_name, 'office', p.office, 'placeName', p.place_name,
          'archivedAt', p.archived_at, 'placeArchived', p.place_archived
        ) order by p.archived_at desc, p.id desc)
        from (select * from page order by archived_at desc, id desc limit cap) p
      ), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
        select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
        from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
      ) end
    ) into result;
  else
    raise exception 'unknown civic archive kind' using errcode = '22023';
  end if;
  return result;
end;
$function$;

revoke all on function public.restore_civic_local_item(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_civic_local_items(text, text, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.restore_civic_local_item(text, uuid) to authenticated;
grant execute on function public.list_archived_civic_local_items(text, text, timestamptz, uuid, integer) to authenticated;

notify pgrst, 'reload schema';

commit;
