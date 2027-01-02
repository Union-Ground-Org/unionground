-- OPS-UNIONGROUND-CATALOG-EUROPE-RESEARCH-RELEASE-20261204 (refs #12425)
--
-- The catalog's timezone checks read pg_catalog.pg_timezone_names, a
-- set-returning function that opens all of the server's zone files on every
-- call and has no index. private.catalog_locale_valid is the CHECK on every
-- catalog table, so activating a release ran it once per row that has a
-- timezone: 87,744 rows in release 20261205-02, about 4 ms each, 629 of the
-- 653 seconds of a disposable activation sized like Production. Production
-- activation ran past 30 minutes twice (Dec 6, 2026) and rolled back.
-- private.catalog_public_locale_value runs the same scan for each timezone
-- value in a visitor's catalog answer.
--
-- Both now look a timezone up in private.iana_timezone_names first (filled
-- from pg_timezone_names by 20261027070000, primary key on name; the member
-- focus and group time zone checks use it the same way) and fall back to the
-- pg_timezone_names scan only when it is not there. A known name costs one
-- index probe; a zone a later zone database adds, and every unknown value,
-- still gets the scan's answer. If the table is empty, as while pg_restore
-- loads the catalog tables before it, the scan answers and the CHECK still
-- holds. Every other line of both bodies is unchanged. No catalog row is
-- read or written, and existing rows are not revalidated.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '90s';

create or replace function private.catalog_locale_valid(
  country text, subdivision text, postal_code text, language text, timezone text, locale_unknowns jsonb
) returns boolean language plpgsql stable set search_path = '' as $function$
declare
  field text;
  value text;
  reason text;
begin
  if country is not null and not private.catalog_country_valid(country) then return false; end if;
  if subdivision is not null and (country is null or not private.catalog_subdivision_valid(subdivision)
     or pg_catalog.split_part(subdivision, '-', 1) <> country) then return false; end if;
  if postal_code is not null and (pg_catalog.char_length(postal_code) not between 1 and 32
     or postal_code !~ '^[[:alnum:]][[:alnum:] -]*$') then return false; end if;
  if language is not null and not private.catalog_language_valid(language) then return false; end if;
  if timezone is not null and (pg_catalog.char_length(timezone) > 100
     or timezone !~ '^([A-Za-z_+-]+/)+[A-Za-z0-9_+/-]+$|^UTC$'
     or not (exists (select 1 from private.iana_timezone_names as known where known.name = timezone)
          or exists (select 1 from pg_catalog.pg_timezone_names as tz where tz.name = timezone))) then return false; end if;
  if locale_unknowns is null or pg_catalog.jsonb_typeof(locale_unknowns) <> 'object' then return false; end if;
  for field, reason in select kv.key, kv.value from pg_catalog.jsonb_each_text(locale_unknowns) as kv loop
    if field not in ('country','subdivision','postal_code','language','timezone')
       or reason is null or reason not in ('not_published','not_applicable','unconfirmed','legacy_not_recorded') then return false; end if;
    value := case field when 'country' then country when 'subdivision' then subdivision
       when 'postal_code' then postal_code when 'language' then language when 'timezone' then timezone end;
    if value is not null then return false; end if;
  end loop;
  foreach field in array array['country','subdivision','postal_code','language','timezone'] loop
    value := case field when 'country' then country when 'subdivision' then subdivision
       when 'postal_code' then postal_code when 'language' then language when 'timezone' then timezone end;
    if value is null and not (locale_unknowns ? field) then return false; end if;
  end loop;
  return true;
end;
$function$;

create or replace function private.catalog_public_locale_value(p_key text, p_value jsonb)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'string' then false
    when p_key = 'country' then private.catalog_country_valid(p_value #>> '{}')
    when p_key = 'subdivision' then private.catalog_subdivision_valid(p_value #>> '{}')
    when p_key = 'postalCode' then pg_catalog.char_length(p_value #>> '{}') between 1 and 32
      and (p_value #>> '{}') ~ '^[[:alnum:]][[:alnum:] -]*$'
    when p_key = 'language' then private.catalog_language_valid(p_value #>> '{}')
    when p_key = 'timezone' then pg_catalog.char_length(p_value #>> '{}') <= 100
      and (p_value #>> '{}') ~ '^([A-Za-z_+-]+/)+[A-Za-z0-9_+/-]+$|^UTC$'
      and (exists (select 1 from private.iana_timezone_names as known where known.name = p_value #>> '{}')
           or exists (select 1 from pg_catalog.pg_timezone_names as tz where tz.name = p_value #>> '{}'))
    else false
  end;
$function$;

revoke all on function private.catalog_locale_valid(text,text,text,text,text,jsonb) from public, anon, authenticated, service_role;
revoke all on function private.catalog_public_locale_value(text, jsonb) from public, anon, authenticated, service_role;

comment on function private.catalog_public_locale_value(text, jsonb) is
  'Whether a catalog answer value under a locale key (country, subdivision, postalCode, language, timezone) is a valid value of its kind, by the same checks private.catalog_locale_valid applies to the tables; a timezone is looked up in private.iana_timezone_names, then pg_catalog.pg_timezone_names. Called by catalog_public_json; no role executes it directly (BUG-UNIONGROUND-CATALOG-VISITOR-TIMEZONE-BLANKED-BY-PUBLIC-TEXT-RULE-20261114; OPS-UNIONGROUND-CATALOG-EUROPE-RESEARCH-RELEASE-20261204).';

commit;
