-- Rollback for supabase/migrations/20261221033300_regional_rep_shared_demo_person.sql (#14790).
-- The list of shared demo people goes back to the six of 20261107120000. The
-- Regional rep account would then be an ordinary account that every visitor
-- can change, so this refuses while the account exists: remove it first. It
-- also refuses when a later migration has changed the list, whose addresses it
-- would drop.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $account_gone$
begin
  if exists (select 1 from auth.users u where pg_catalog.lower(u.email) = 'rowan.vale@loadtest.example.com') then
    raise exception 'remove the Regional rep demo account before this rollback' using errcode = '55000';
  end if;
end;
$account_gone$;

do $installed$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.is_shared_demo_persona_email(text)'::pg_catalog.regprocedure))
    is distinct from '4c578a04e73972a179a3446d7ccd1898' then
    raise exception 'the shared demo people changed since 20261221033300' using errcode = '55000';
  end if;
end;
$installed$;

create or replace function private.is_shared_demo_persona_email(p_email text)
returns boolean language sql immutable set search_path = ''
as $function$
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, ''))) = any (array[
    'darnell.foster@example.invalid',
    'elena.cruz@example.invalid',
    'maya.thompson@example.invalid',
    'andre.lewis@example.invalid',
    'priya.shah@example.invalid',
    'rosa.martinez@example.invalid',
    'jordan.kim@example.invalid'
  ]::text[]);
$function$;
revoke all on function private.is_shared_demo_persona_email(text) from public, anon, authenticated, service_role;
comment on function private.is_shared_demo_persona_email(text) is
  'Whether an address is one of the six shared SAMPLE demo entry personas (config/sample-backend.json samplePersonas).';

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'is_shared_demo_persona_email(p_email text)'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after the shared demo people rollback' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
