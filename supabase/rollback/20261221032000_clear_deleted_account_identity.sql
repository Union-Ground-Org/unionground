-- Rollback for supabase/migrations/20261221032000_clear_deleted_account_identity.sql
-- (#15592). It stops clearing: it removes the trigger on auth.users and its two
-- functions, so from then on deleting an account again leaves the person's name
-- and address in accepted invitations, decided suggestions and import rows, and
-- their name on their posts and replies in chapter threads. Fix forward instead
-- unless account deletion itself is failing.
--
-- It CANNOT bring back a name, an address or an import row that was cleared.
-- Nothing stores them, on purpose. Posts of deleted accounts keep "Deleted
-- account"; their names do not come back. The two checks therefore stay as the
-- migration left them while any cleared row exists, because the earlier checks
-- refuse such a row; with none, they go back to the earlier ones.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $gate$ begin perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]); end; $gate$;
lock table public.member_invitations, public.member_requests in access exclusive mode;

do $guard$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.clear_deleted_account_identity(uuid[],text[],timestamp with time zone)', '58161ca72ca21c62079270d9facf4498'),
    ('private.clear_deleted_account_identity_before_delete()', '18e1b5ddf19d32177df2cef564c5439b'),
    ('private.stamp_channel_post_author()', '22931816c09579385db4ea7717da4eb1')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'not the definition this migration installed: %', pin.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosrc ~ '\mclear_deleted_account_identity'
        and p.proname not like 'clear\_deleted\_account\_identity%') then
    raise exception 'still used by a later migration: private.clear_deleted_account_identity' using errcode = '55000';
  end if;
end;
$guard$;

drop trigger clear_deleted_account_identity on auth.users;
drop function private.clear_deleted_account_identity_before_delete();
drop function private.clear_deleted_account_identity(uuid[], text[], timestamptz);
CREATE OR REPLACE FUNCTION private.stamp_channel_post_author()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- BEFORE-trigger name ordering runs this ahead of stamp_product_identity,
  -- so author_id may still be unset here; resolve the author the same way it
  -- will be stamped.
  post_author uuid := coalesce(new.author_id, (select auth.uid()));
  display_name text;
  display_initials text;
  display_role text;
begin
  if tg_op = 'UPDATE' then
    -- Author identity is immutable once written.
    new.author_name := old.author_name;
    new.author_initials := old.author_initials;
    new.author_role := old.author_role;
    return new;
  end if;

  select p.full_name, p.initials into display_name, display_initials
  from public.member_profiles p
  where p.id = post_author;

  select case
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'vp'
      ) then 'president'
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'steward'
      ) then 'steward'
    end into display_role;

  new.author_name := coalesce(display_name, 'Chapter member');
  new.author_initials := coalesce(display_initials, '·');
  new.author_role := display_role;
  return new;
end;
$function$;
revoke all on function private.stamp_channel_post_author() from public, anon, authenticated, service_role;

do $restored$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.stamp_channel_post_author()'))) is distinct from '44a4b5e9f4793cfc4ce34a5ad74345ed' then
    raise exception 'private.stamp_channel_post_author() is not its earlier definition' using errcode = '55000';
  end if;
end;
$restored$;

update private.account_lifecycle_trigger_review r
set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'stamp_channel_post_author()'
  and r.kind = s.kind and r.schema_name = s.schema_name and r.object_name = s.object_name;
delete from private.account_lifecycle_trigger_review
where (kind = 'trigger' and schema_name = 'auth' and table_name = 'users' and object_name = 'clear_deleted_account_identity')
  or (kind = 'function' and schema_name = 'private' and object_name like 'clear\_deleted\_account\_identity%');

do $checks$
begin
  if exists (select 1 from public.member_invitations where normalized_email = '') then
    raise notice 'cleared invitations stay: the address check keeps allowing an empty address on finished ones';
  else
    alter table public.member_invitations drop constraint member_invitations_normalized_email_check;
    alter table public.member_invitations add constraint member_invitations_normalized_email_check
      CHECK (((normalized_email = lower(btrim(normalized_email))) AND ((char_length(normalized_email) >= 3) AND (char_length(normalized_email) <= 254)) AND (normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text)));
  end if;
  if exists (select 1 from public.member_requests where kind = 'invitation_suggestion' and invitee_email is null) then
    raise notice 'cleared suggestions stay: the request check keeps allowing a decided one with no name';
  else
    alter table public.member_requests drop constraint member_requests_shape;
    alter table public.member_requests add constraint member_requests_shape
      CHECK ((((kind = 'invitation_suggestion'::text) AND (invitee_name IS NOT NULL) AND (invitee_email IS NOT NULL) AND (requested_role IS NULL)) OR ((kind = 'access_request'::text) AND (invitee_name IS NULL) AND (invitee_email IS NULL) AND (requested_role = ANY (ARRAY['steward'::text, 'coordinator'::text, 'advisor'::text])))));
  end if;
end;
$checks$;

commit;
