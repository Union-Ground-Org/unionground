-- REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520): a
-- language that learning content still uses cannot leave the registry.
--
-- Database step A (20261206104040) made every locale column a foreign key to
-- private.languages, so deleting a code those rows use, or renaming it, is
-- refused. The learning content locale lives inside the JSON payload, where a
-- foreign key cannot reach, and 20261206104200 checks it only when content is
-- written. A language could therefore be removed from the registry while
-- published content still named it.
--
-- A BEFORE DELETE OR UPDATE OF code row trigger on private.languages now
-- refuses that change while any private.learning_content payload names the
-- code, with the foreign key's own SQLSTATE (23503), so it behaves like the
-- other locale columns. A change that keeps the code is allowed. No app path
-- deletes or renames a language; this guards the operator's path.
--
-- Concurrency: unlike a real foreign key, the content trigger of
-- 20261206104200 does not take a key-share lock on the registry row. A
-- language removed in the same instant that content in that language is first
-- written could still slip past. Removing a language is an operator step taken
-- with no content writes in flight. Moving the locale to a real column would
-- close the gap, and that belongs to #9520 step B.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if pg_catalog.to_regclass('private.languages') is null
     or pg_catalog.to_regprocedure('private.learning_payload_language_listed()') is null then
    raise exception 'the language registry (20261206104040) and its content check (20261206104200) must be installed first'
      using errcode = '55000';
  end if;
end;
$guard$;

create function private.language_learning_content_in_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and new.code = old.code then
    return new;
  end if;
  if exists (select 1 from private.learning_content c where c.payload ->> 'locale' = old.code) then
    raise exception 'update or delete on table "languages" violates its use by learning content'
      using errcode = '23503',
            detail = pg_catalog.format('Key (code)=(%s) is still named by private.learning_content.', old.code);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

revoke all on function private.language_learning_content_in_use() from public, anon, authenticated, service_role;

create trigger languages_learning_content_locale_in_use
  before delete or update of code on private.languages
  for each row execute function private.language_learning_content_in_use();

-- The account lifecycle review records the new trigger and its function as
-- reviewed: they read private.learning_content and write nothing.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'language_learning_content_in_use()')
   or (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'languages'
       and s.object_name = 'languages_learning_content_locale_in_use')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
