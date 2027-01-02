-- BUG-UNIONGROUND-LARGE-UNION-PROFILES-TIME-OUT-20261223 (#15621).
--
-- The public profile of a large union never opened for a visitor with no
-- account: the read ran past the 3 second statement limit. The time goes to
-- its last step, private.catalog_public_json, which puts every value of the
-- finished answer through the visitor rules one at a time:
--   * private.catalog_subdivision_valid is an SQL function whose body lists
--     5,046 codes. PostgreSQL parses that body again for each object of the
--     answer, about 1 ms each: 646 of 1,429 ms for olms-519355 (597 calls).
--   * a link is judged again on every row that repeats it: 570 sub-unit and
--     seat rows of that union carry 116 different links.
--
-- catalog_public_json now asks each question once per answer. It first judges
-- every different string (private.catalog_public_text) and every different
-- locale value (private.catalog_public_locale_value), then writes the answer
-- from those results. Both rules are unchanged and depend only on the value,
-- its key and p_withheld, so a repeated value gets the result it got before.
-- A string without a result is written as null, never as it is stored.
-- Schema only: no row is read or written, no table is locked, and signatures
-- and grants are unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('private.catalog_public_json(jsonb,text[])'))
     is distinct from 'c5184b131866103ba971a76d1ae92151' then
    raise exception 'catalog visitor answer predecessor changed' using errcode = '55000';
  end if;
end;
$check$;

create function private.catalog_public_json_from(p_value jsonb, p_texts jsonb, p_codes jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
begin
  case pg_catalog.jsonb_typeof(p_value)
    when 'string' then
      return nullif(p_texts -> (p_value #>> '{}'), 'null'::jsonb);
    when 'array' then
      return (select coalesce(pg_catalog.jsonb_agg(private.catalog_public_json_from(e.value, p_texts, p_codes) order by e.n), '[]'::jsonb)
                from pg_catalog.jsonb_array_elements(p_value) with ordinality as e(value, n));
    when 'object' then
      -- A valid locale value is a code, never a link or prose: it is returned
      -- as stored, so a visitor reads what a member reads (#8742).
      return (select coalesce(pg_catalog.jsonb_object_agg(e.key,
                case pg_catalog.jsonb_typeof(e.value)
                  when 'string' then
                    case when p_codes -> e.key ? (e.value #>> '{}') then e.value
                         else p_texts -> (e.value #>> '{}') end
                  when 'array' then private.catalog_public_json_from(e.value, p_texts, p_codes)
                  when 'object' then private.catalog_public_json_from(e.value, p_texts, p_codes)
                  else e.value
                end), '{}'::jsonb)
                from pg_catalog.jsonb_each(p_value) as e(key, value));
    else
      return p_value;
  end case;
end;
$function$;

create or replace function private.catalog_public_json(p_value jsonb, p_withheld text[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  texts jsonb;
  codes jsonb;
begin
  -- Every different string at any depth, once, as a visitor may see it.
  select coalesce(pg_catalog.jsonb_object_agg(s.value, private.catalog_public_text(s.value, p_withheld)), '{}'::jsonb)
    into texts
    from (select distinct item.value #>> '{}' as value
            from pg_catalog.jsonb_path_query(p_value, 'strict $.** ? (@.type() == "string")') as item(value)) as s;
  -- Per locale key, its different values that are valid codes of that kind.
  -- "offset 0" keeps the check after "distinct"; without it the planner runs
  -- the check on every repeated value.
  select pg_catalog.jsonb_object_agg(k.key, (
           select coalesce(pg_catalog.jsonb_agg(c.value), '[]'::jsonb)
             from (select distinct item.value from pg_catalog.jsonb_path_query(p_value, k.path) as item(value) offset 0) as c
            where private.catalog_public_locale_value(k.key, c.value)))
    into codes
    from (values ('country', '$.**.country'::jsonpath), ('subdivision', '$.**.subdivision'), ('postalCode', '$.**.postalCode'),
                 ('language', '$.**.language'), ('timezone', '$.**.timezone')) as k(key, path);
  return private.catalog_public_json_from(p_value, texts, codes);
end;
$function$;

revoke all on function private.catalog_public_json_from(jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.catalog_public_json(jsonb, text[]) from public, anon, authenticated, service_role;

comment on function private.catalog_public_json_from(jsonb, jsonb, jsonb) is
  'Writes a catalog answer from the results private.catalog_public_json worked out once per different value: p_texts maps each string to its visitor text, p_codes lists the valid codes under each locale key. A string missing from p_texts becomes null. No role executes it directly (BUG-UNIONGROUND-LARGE-UNION-PROFILES-TIME-OUT-20261223).';
comment on function private.catalog_public_json(jsonb, text[]) is
  'A JSON answer as a visitor with no account may see it: every string at any depth through private.catalog_public_text, except a valid locale value under a locale key (private.catalog_public_locale_value), which is returned as stored. Each different value is checked once per answer (REQ-UNIONGROUND-CATALOG-DOCUMENTS-MEMBERS-ONLY-20261110; BUG-UNIONGROUND-CATALOG-VISITOR-TIMEZONE-BLANKED-BY-PUBLIC-TEXT-RULE-20261114; BUG-UNIONGROUND-LARGE-UNION-PROFILES-TIME-OUT-20261223).';

commit;
