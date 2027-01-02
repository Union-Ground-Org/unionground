-- Rollback for supabase/migrations/20261221033000_catalog_visitor_answer_checks_each_value_once.sql (#15621).
-- It returns private.catalog_public_json to its 20261113132000 body and removes
-- the helper it used. Answers do not change; the profiles of the largest unions
-- run past the visitor statement limit again.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('private.catalog_public_json(jsonb,text[])'))
     is distinct from '5b67da816156a19501281c3c8ba4130d' then
    raise exception 'catalog visitor answer changed since 20261221033000' using errcode = '55000';
  end if;
end;
$check$;

create or replace function private.catalog_public_json(p_value jsonb, p_withheld text[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
begin
  case pg_catalog.jsonb_typeof(p_value)
    when 'string' then
      return pg_catalog.to_jsonb(private.catalog_public_text(p_value #>> '{}', p_withheld));
    when 'array' then
      return (select coalesce(pg_catalog.jsonb_agg(private.catalog_public_json(e.value, p_withheld) order by e.n), '[]'::jsonb)
                from pg_catalog.jsonb_array_elements(p_value) with ordinality as e(value, n));
    when 'object' then
      -- A valid locale value is a code, never a link or prose: it is returned
      -- as stored, so a visitor reads what a member reads (#8742).
      return (select coalesce(pg_catalog.jsonb_object_agg(e.key,
                case when private.catalog_public_locale_value(e.key, e.value) then e.value
                     else private.catalog_public_json(e.value, p_withheld) end), '{}'::jsonb)
                from pg_catalog.jsonb_each(p_value) as e(key, value));
    else
      return p_value;
  end case;
end;
$function$;

drop function private.catalog_public_json_from(jsonb, jsonb, jsonb);

revoke all on function private.catalog_public_json(jsonb, text[]) from public, anon, authenticated, service_role;

comment on function private.catalog_public_json(jsonb, text[]) is
  'A JSON answer as a visitor with no account may see it: every string at any depth through private.catalog_public_text, except a valid locale value under a locale key (private.catalog_public_locale_value), which is returned as stored (REQ-UNIONGROUND-CATALOG-DOCUMENTS-MEMBERS-ONLY-20261110; BUG-UNIONGROUND-CATALOG-VISITOR-TIMEZONE-BLANKED-BY-PUBLIC-TEXT-RULE-20261114).';

commit;
