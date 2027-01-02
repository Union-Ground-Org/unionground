-- #14555 follow-up (gate P2 r1o2/r2o3/r3o2, deferred under project decision):
--
-- 1. A per-officer limit on the officer photo copy route (api/civic-photo-copy.js). Each copy makes
--    the site fetch an outside link and may store up to 1 MiB in public.civic_official_photos, so one
--    officer account may start at most 30 copies an hour. The route consumes the limit, as the
--    officer, before it fetches anything. The counter is one row per account, keyed to auth.users
--    and removed with the account.
-- 2. A cleanup of unused photo copies: public.civic_official_photos rows that no
--    civic_officials.photo_url or civic_local_officials.photo_url names (archived local officials
--    included) and that were written more than a grace period ago. Nothing schedules it here: the
--    owner decides whether a timer runs it. It is bounded per call and refuses to run while the
--    resolver worker holds its run lock.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if to_regclass('public.civic_official_photos') is null
     or to_regprocedure('public.civic_is_org_officer(text)') is null
     or to_regprocedure('private.lock_case_graph_statement()') is null
     or to_regprocedure('private.lock_case_graph_row_keys()') is null
     or to_regprocedure('private.lock_case_graph(uuid[],uuid[])') is null then
    raise exception 'civic photo copy limit predecessors are missing' using errcode = '55000';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------------------------
-- 1. The per-officer copy limit: a fixed one-hour window per account.
create table private.civic_photo_copy_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default pg_catalog.now(),
  copy_count integer not null default 0 check (copy_count between 0 and 31)
);
alter table private.civic_photo_copy_limits enable row level security;
alter table private.civic_photo_copy_limits force row level security;
revoke all on table private.civic_photo_copy_limits from public, anon, authenticated, service_role;
comment on table private.civic_photo_copy_limits is
  'How many officer photo copies (api/civic-photo-copy.js) each account started in its current hour; '
  'written only by public.civic_consume_photo_copy_limit. An abuse-control counter, removed with the account.';

create trigger a00_case_graph_lock before insert or update or delete on private.civic_photo_copy_limits
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.civic_photo_copy_limits
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- Called by the copy route as the signed-in officer, after its officer check and before any fetch.
-- A refusal returns (it never raises), so the counted attempt commits.
create function public.civic_consume_photo_copy_limit(p_org text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  counter private.civic_photo_copy_limits%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'officer session required' using errcode = '42501';
  end if;
  -- The case graph lock for this account first, as every writer of an account-keyed row takes it;
  -- it also serializes this account's concurrent copies.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  if not (select private.mfa_satisfied()) then
    raise exception 'officer session required' using errcode = '42501';
  end if;
  if not public.civic_is_org_officer(p_org) then
    return pg_catalog.jsonb_build_object('allowed', false, 'reason', 'officers_only');
  end if;

  insert into private.civic_photo_copy_limits as limits (user_id, window_started_at, copy_count)
  values (caller, pg_catalog.now(), 1)
  on conflict (user_id) do update
    set window_started_at = case
          when limits.window_started_at <= pg_catalog.now() - interval '1 hour' then pg_catalog.now()
          else limits.window_started_at
        end,
        copy_count = case
          when limits.window_started_at <= pg_catalog.now() - interval '1 hour' then 1
          else least(limits.copy_count + 1, 31)
        end
  returning * into counter;

  -- 30 copies an hour; the counter stops at 31.
  if counter.copy_count > 30 then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'photo_copy_limited',
      'retryAfterSeconds', greatest(1, pg_catalog.ceil(
        extract(epoch from (counter.window_started_at + interval '1 hour' - pg_catalog.now())))::integer));
  end if;
  return pg_catalog.jsonb_build_object('allowed', true);
end;
$function$;

revoke all on function public.civic_consume_photo_copy_limit(text) from public, anon, authenticated, service_role;
grant execute on function public.civic_consume_photo_copy_limit(text) to authenticated;
comment on function public.civic_consume_photo_copy_limit(text) is
  'Counts one officer photo copy for the caller (#14555 follow-up): at most 30 an hour per account. '
  'Returns {allowed}, or {allowed: false, reason, retryAfterSeconds}.';

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'civic_photo_copy_limits', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Abuse-control counter of the officer''s photo copies in the current hour, not member-authored content.',
  'Removed with the account.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'civic_photo_copy_limits')
   or (s.kind = 'function' and s.schema_name = 'public'
     and s.object_name = 'civic_consume_photo_copy_limit(p_org text)')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $assert_civic_photo_copy_limit_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the civic photo copy limit';
  end if;
end;
$assert_civic_photo_copy_limit_review$;

-- ---------------------------------------------------------------------------------------------
-- 2. The unused photo sweep. A photo is in use while any official row names it, whatever the
--    row's state; the resolver worker writes an unchanged image only once, so the grace period is
--    measured from the photo's last write and a photo still named is never removed however old it
--    is. p_dry_run (the default) only counts. Returns the number of photos removed (or that would
--    be), or null when the resolver worker is running.
create function private.civic_sweep_unused_official_photos(
  p_grace interval default interval '30 days',
  p_limit integer default 500,
  p_dry_run boolean default true)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  swept integer;
begin
  if p_grace is null or p_grace < interval '7 days' then
    raise exception 'the grace period must be at least 7 days' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'the batch must be between 1 and 5000 photos' using errcode = '22023';
  end if;
  if p_dry_run is null then
    raise exception 'say whether this is a dry run' using errcode = '22023';
  end if;
  -- The resolver worker holds this lock for its whole run, between writing a photo and the
  -- official row that names it.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtext('ug-civic-resolver')) then
    return null;
  end if;

  with referenced as materialized (
    select pg_catalog.substring(official.photo_url, '/civic-photos/(v1/[0-9a-f]{64}\.(?:jpg|png|webp))') as object_key
    from public.civic_officials official
    where official.photo_url like '%/civic-photos/v1/%'
    union
    select pg_catalog.substring(local_official.photo_url, '/civic-photos/(v1/[0-9a-f]{64}\.(?:jpg|png|webp))')
    from public.civic_local_officials local_official
    where local_official.photo_url like '%/civic-photos/v1/%'
  ), candidates as materialized (
    select photo.object_key
    from public.civic_official_photos photo
    where photo.updated_at < pg_catalog.now() - p_grace
      and not exists (select 1 from referenced where referenced.object_key = photo.object_key)
    order by photo.updated_at, photo.object_key
    limit p_limit
    for update of photo skip locked
  ), removed as (
    delete from public.civic_official_photos photo
    using candidates
    where photo.object_key = candidates.object_key
      and not p_dry_run
    returning photo.object_key
  )
  select case when p_dry_run then (select count(*) from candidates) else (select count(*) from removed) end::integer
  into swept;
  return swept;
end;
$function$;

revoke all on function private.civic_sweep_unused_official_photos(interval, integer, boolean)
  from public, anon, authenticated, service_role;
comment on function private.civic_sweep_unused_official_photos(interval, integer, boolean) is
  'Removes up to p_limit photo copies no official row names and last written before now() - p_grace '
  '(at least 7 days); counts only when p_dry_run (the default). Null while the resolver worker runs. '
  'Not scheduled: run by an operator, or by a timer the owner approves.';

notify pgrst, 'reload schema';
commit;
