-- The shared demo persona guard, restated.
-- Upstream adds a seventh shared person here. This edition's list already names
-- its own seven demo personas (20261125160100), so the function keeps that list
-- and only its review receipt is refreshed.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.is_shared_demo_persona_email(text)'::pg_catalog.regprocedure))
    is distinct from '4c578a04e73972a179a3446d7ccd1898' then
    raise exception 'unreviewed predecessor: private.is_shared_demo_persona_email(text)' using errcode = '55000';
  end if;
end;
$predecessor$;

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
  'Whether an address is one of the seven shared demo entry personas (config/sample-backend.json samplePersonas).';

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'is_shared_demo_persona_email(p_email text)'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after the seventh shared demo person' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
