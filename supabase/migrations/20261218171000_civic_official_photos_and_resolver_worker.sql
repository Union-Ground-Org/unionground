-- Civic action, three records in one change (the database default of December 15, 2026):
--
-- #14548 (REQ-UNIONGROUND-CIVIC-OFFICIAL-PHOTOS-SELF-HOSTED-20261217): officials' photos are copied
--   into Union Ground's own storage and served from the site's own address (project decision), so the
--   website's image policy (img-src 'self' data: blob:) stays as it is. The copies live in
--   public.civic_official_photos, one row per image, keyed v1/<sha256 of the source URL>.<ext>.
--   The database itself refuses anything but a JPEG, PNG or WebP of at most 1 MiB whose first bytes
--   match its type, whoever writes it. Nobody signed in reads the table: the site's
--   /civic-photos/<key> route reads it with the service role and serves the bytes.
--   Why a table and not a Storage bucket: the resolver worker's only credential is a Postgres login,
--   and every HTTP credential Supabase Storage accepts for writing is project-wide (the service-role
--   key, S3 keys), which would give the worker far more than photos.
-- #14540: civic_local_officials.photo_url, the photo an officer links for a hand-entered local
--   official. It holds only the relative self-hosted path (/civic-photos/v1/<hash>.<ext>); the site's
--   copy route fetches the officer's link on the server and stores the copy. The members' officials
--   view passes it through for local rows (it was always null there).
-- #14550 (database half): civic_resolver_worker, the least-privilege role the resolver worker in
--   a separate repository connects as. It is created here NOLOGIN and without a password; the operator who applies this migration
--   sets LOGIN and a password outside the repository and stores the connection string only in that
--   repository's Actions secret DATABASE_URL. It may touch exactly the tables the worker's adapter
--   uses (districts, aliases, officials, member district links and changes, quarantine, the run
--   ledger, the photos), read and requeue the consent table's lookup columns, and lock those rows.
--   It has no access to schema private, to any other table, or to member names.
begin;

set local lock_timeout = '5s';

-- Refuse a stale re-emission of the members' officials view if another migration changed it since
-- this one was written. The fingerprint was read with the definition printed under search_path
-- public, so the check runs under it.
set local search_path = public;
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_viewdef('public.civic_member_officials_keyed'::regclass))
    is distinct from '8bf850e604c6e2853051984d4e2c46de' then
    raise exception 'unreviewed predecessor: public.civic_member_officials_keyed' using errcode = '55000';
  end if;
end;
$review$;

-- Every name below is schema-qualified.
set local search_path = pg_catalog;

-- ---------------------------------------------------------------------------------------------
-- #14548: the self-hosted photo copies.
create table public.civic_official_photos (
  object_key text primary key
    check (object_key ~ '^v1/[0-9a-f]{64}\.(jpg|png|webp)$'),
  content_type text not null
    check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  bytes bytea not null
    check (pg_catalog.octet_length(bytes) between 12 and 1048576),
  byte_sha256 text generated always as (pg_catalog.encode(pg_catalog.sha256(bytes), 'hex')) stored,
  updated_at timestamptz not null default pg_catalog.now(),
  -- The extension names the type, and the first bytes prove it: JPEG FF D8 FF, PNG's eight-byte
  -- signature, WebP's RIFF....WEBP. SVG and everything else is refused.
  constraint civic_official_photos_type_matches check (
    case content_type
      when 'image/jpeg' then object_key like '%.jpg'
        and pg_catalog.substr(bytes, 1, 3) = '\xffd8ff'::bytea
      when 'image/png' then object_key like '%.png'
        and pg_catalog.substr(bytes, 1, 8) = '\x89504e470d0a1a0a'::bytea
      when 'image/webp' then object_key like '%.webp'
        and pg_catalog.substr(bytes, 1, 4) = '\x52494646'::bytea
        and pg_catalog.substr(bytes, 9, 4) = '\x57454250'::bytea
      else false
    end)
);

comment on table public.civic_official_photos is
  'Copies of public officials'' published photos (#14548), served by the site at /civic-photos/<object_key>. '
  'Written by the resolver worker (civic_resolver_worker) and the officer photo copy route (service role); '
  'no client role reads it.';

alter table public.civic_official_photos enable row level security;
revoke all on table public.civic_official_photos from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.civic_official_photos to service_role;

create policy mfa_assurance on public.civic_official_photos
as restrictive for all to authenticated
using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on public.civic_official_photos is
  'The repository-wide MFA step-up for signed-in callers; they hold no grant on this table in any case.';

-- ---------------------------------------------------------------------------------------------
-- #14540: the officer's photo for a hand-entered local official, only ever the self-hosted path.
alter table public.civic_local_officials
  add column photo_url text
  constraint civic_local_officials_photo_url_self_hosted
    check (photo_url is null or photo_url ~ '^/civic-photos/v1/[0-9a-f]{64}\.(jpg|png|webp)$');

comment on column public.civic_local_officials.photo_url is
  'The self-hosted copy of the photo an officer linked (#14540): /civic-photos/v1/<sha256 of the link>.<ext>, '
  'written by the site after its copy route stored the image in public.civic_official_photos.';

-- Officers and members read it beside the other public contact columns (SELECT is column-scoped on
-- this table since 20261113111000; INSERT and UPDATE are table-wide and so already cover it).
grant select (photo_url) on table public.civic_local_officials to authenticated;

-- The members' officials: same columns, same order; a local row now carries its official's photo, and an
-- official with neither a Bioguide nor an OpenStates id is keyed by Wikidata (worker review finding 7:
-- the President has no Bioguide id, so he had no key and fell out of the officers' gradable roster).
-- civic_member_officials_for_org reads this view, so the grading reader follows; src/features/civic/
-- letter.js officialKeyOf uses the same order.
create or replace view public.civic_member_officials_keyed
with (security_invoker = on) as
select mo.user_id, mo.ocd_id, mo.district_level, mo.state, mo.district_name, mo.district_number, mo.map_version,
       mo.district_valid_to, mo.office, mo.full_name, mo.party, mo.email, mo.phone, mo.contact_form_url, mo.website,
       mo.photo_url, mo.social, mo.external_ids, mo.term_end, mo.official_source, mo.resolved_at, mo.level_rank,
       mo.resolution_stale,
       coalesce('bioguide:' || nullif(mo.external_ids->>'bioguide', ''),
                'openstates:' || nullif(mo.external_ids->>'openstates', ''),
                'wikidata:' || nullif(mo.external_ids->>'wikidata', '')) as official_key,
       true as match_exact
from public.civic_member_officials mo
union all
select m.user_id, 'local:' || m.jurisdiction_id, 'local', m.state, m.name, null, 'manual',
       null::date, o.office, o.full_name, o.party, o.email, o.phone, o.contact_form_url, o.website,
       o.photo_url, '{}'::jsonb, jsonb_build_object('local', o.id, 'jurisdiction', m.jurisdiction_id), o.term_end, 'manual',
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

-- ---------------------------------------------------------------------------------------------
-- #14550: the resolver worker's role. Created without LOGIN or a password, and with no other
-- attribute (superuser, createdb, createrole, replication and bypassrls all default off, and the
-- migration role could not grant them). A role is shared by every database of the cluster, so an
-- existing one is reused, set back to NOLOGIN; if this migration's role cannot administer it, the
-- alter fails and so does the migration.
do $role$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'civic_resolver_worker') then
    create role civic_resolver_worker nologin noinherit;
  else
    alter role civic_resolver_worker nologin noinherit;
  end if;
end;
$role$;

comment on role civic_resolver_worker is
  'Civic resolver worker (a separate program), #14550. Least privilege: '
  'the civic resolver tables, the consent table''s lookup columns and the photo copies. LOGIN and its password '
  'are set outside the repository.';

-- Start from nothing on everything it is about to be given.
revoke all on table public.civic_districts, public.civic_district_aliases, public.civic_officials,
  public.civic_user_districts, public.civic_user_district_changes, public.civic_quarantine,
  public.resolver_runs, public.civic_member_addresses, public.civic_official_photos
  from civic_resolver_worker;

grant select, insert, update, delete on table public.civic_districts to civic_resolver_worker;
grant select, insert, delete on table public.civic_district_aliases to civic_resolver_worker;
grant select, insert, update, delete on table public.civic_officials to civic_resolver_worker;
grant select, insert, delete on table public.civic_user_districts to civic_resolver_worker;
grant select, insert on table public.civic_user_district_changes to civic_resolver_worker;
grant select, insert, update, delete on table public.civic_quarantine to civic_resolver_worker;
grant select, insert, update on table public.resolver_runs to civic_resolver_worker;
grant select, insert, update on table public.civic_official_photos to civic_resolver_worker;
-- The consent table: the address string the provider receives, and the lookup state, never the
-- member's name or the address parts. UPDATE on the two lookup columns is also what lets the adapter
-- hold FOR UPDATE on the row from its consent check through the result commit.
grant select (user_id, full_address, civic_lookup_status, consented_at, consent_version, updated_at)
  on table public.civic_member_addresses to civic_resolver_worker;
grant update (civic_lookup_status, lookup_requested_at)
  on table public.civic_member_addresses to civic_resolver_worker;
grant usage on sequence public.civic_officials_id_seq, public.resolver_runs_run_id_seq,
  public.civic_user_district_changes_id_seq to civic_resolver_worker;

-- Every one of these tables has row-level security on; the worker gets one policy on each, which
-- names only this role. What it may do there is decided by the grants above.
create policy civic_resolver_worker_all on public.civic_districts
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_districts is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_district_aliases
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_district_aliases is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_officials
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_officials is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_user_districts
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_user_districts is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_user_district_changes
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_user_district_changes is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_quarantine
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_quarantine is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.resolver_runs
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.resolver_runs is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_member_addresses
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_member_addresses is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';
create policy civic_resolver_worker_all on public.civic_official_photos
  for all to civic_resolver_worker using (true) with check (true);
comment on policy civic_resolver_worker_all on public.civic_official_photos is
  'Only the resolver worker role (#14550); what it may do here is limited by its table and column grants.';

-- ---------------------------------------------------------------------------------------------
-- #14550 (worker review finding 2): account deletion removes the member's consent row first, then the
-- district links and the rest. The worker holds that row FOR UPDATE through a lookup or backfill and
-- writes links only while it holds it, so either the worker has committed and the links it wrote are
-- removed after it, or the row is already gone and the worker finds nothing to resolve. Before this the
-- links went first, and a worker holding the row could add a link the sweep had already passed; the
-- links table has no account foreign key to catch it. Nothing else changes: same lock, same tables.
do $review_delete$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.civic_delete_for_deleted_identities()'::regprocedure))
    is distinct from '7b63f340ba487778d1f1e3634ae673d3' then
    raise exception 'unreviewed predecessor: private.civic_delete_for_deleted_identities()' using errcode = '55000';
  end if;
end;
$review_delete$;

create or replace function private.civic_delete_for_deleted_identities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Re-entrant: the auth.users statement gate already holds the case-graph
  -- lock for this deletion, so this adds no new lock order.
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  -- The consent row first: it waits for a resolver run that holds it, and once
  -- it is gone no run can write new results for this member.
  delete from public.civic_member_addresses
  where user_id in (select id from deleted_identities);
  delete from public.civic_member_messages
  where user_id in (select id from deleted_identities);
  delete from public.civic_local_flags
  where user_id in (select id from deleted_identities);
  delete from public.civic_user_places
  where user_id in (select id from deleted_identities);
  delete from public.civic_user_districts
  where user_id in (select id from deleted_identities);
  delete from public.civic_quarantine
  where user_id in (select id from deleted_identities);
  delete from public.civic_user_district_changes
  where user_id in (select id from deleted_identities);
  update public.civic_campaigns set created_by = null
  where created_by in (select id from deleted_identities);
  update public.civic_official_ratings set rated_by = null
  where rated_by in (select id from deleted_identities);
  update public.civic_local_jurisdictions set created_by = null
  where created_by in (select id from deleted_identities);
  update public.civic_local_officials set created_by = null
  where created_by in (select id from deleted_identities);
  return null;
end;
$function$;
revoke all on function private.civic_delete_for_deleted_identities() from public, anon, authenticated, service_role;

-- The account-lifecycle trigger review follows the new function body.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select surface.kind,surface.schema_name,surface.table_name,surface.object_name,surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function' and surface.schema_name = 'private'
  and surface.object_name = 'civic_delete_for_deleted_identities()'
on conflict(kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;

commit;
