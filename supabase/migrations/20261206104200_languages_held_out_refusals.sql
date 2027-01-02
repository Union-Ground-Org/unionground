-- REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520): the two
-- refusals database step A (20261206104040) held out now ask the language
-- registry it created (private.languages, private.is_language).
--
-- 1. public.submit_public_interest(text x 8): re-emitted from its current
--    definition (20261206093400, the #12616 fix). Only the language test
--    changes, from `p_locale not in ('en', 'es')` to
--    `not private.is_language(p_locale)`. is_language is STRICT and the
--    condition already refuses a null locale first, so the answers are the same.
-- 2. private.learning_payload_valid(jsonb): IMMUTABLE behind the CHECK on
--    private.learning_content.payload, so it must not read a table. It drops
--    only its `p->>'locale' not in ('en','es')` test; it still requires the
--    locale to be a string. A BEFORE INSERT OR UPDATE OF payload trigger on
--    private.learning_content refuses a string locale the registry does not
--    list, with the same 22023 'invalid content limits or fields' that
--    public.save_learning_content raises for an invalid payload, so its
--    callers get the same answer. A missing or non-string locale still fails
--    the CHECK, as before. public.save_learning_content is unchanged.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Each function below is re-emitted from the definition this migration was
-- reviewed against. If the live source differs, stop instead of replacing it.
do $guard$
declare
  reviewed constant jsonb := '{
    "private.learning_payload_valid(jsonb)": "1fc5a64f51cfb39f80a2d88612939fa2",
    "public.submit_public_interest(text, text, text, text, text, text, text, text)": "12048618fba09e9f592755dd85a5ec98"
  }'::jsonb;
  entry record;
begin
  if pg_catalog.to_regprocedure('private.is_language(text)') is null then
    raise exception 'the language registry (20261206104040) is not installed' using errcode = '55000';
  end if;
  for entry in select key, value from pg_catalog.jsonb_each_text(reviewed) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(entry.key)) is distinct from entry.value then
      raise exception 'unreviewed language predecessor: %', entry.key using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

-- public.submit_public_interest: current definition from 20261206093400_public_interest_submit_cleanup_picked_once.sql; only the language test changes.
create or replace function public.submit_public_interest(
  p_email text,
  p_name text,
  p_interest text,
  p_locale text,
  p_source text,
  p_website text,
  p_scope_hash text,
  p_email_scope_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  normalized_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
  moment timestamptz := clock_timestamp();
  derived_suppression_scope_hash text;
  network_allowed boolean;
  payload_invalid boolean;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;

  network_allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'network-15m', 20, interval '15 minutes'
  );

  payload_invalid := char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or (normalized_name is not null and char_length(normalized_name) > 100)
    or p_interest is null or p_interest not in ('chapter_updates', 'public_meetings', 'union_news')
    or p_locale is null or not private.is_language(p_locale)
    or p_source is distinct from 'public-landing';

  if network_allowed and not payload_invalid then
    if private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'email-interest-day', 3, interval '1 day'
    ) then
      derived_suppression_scope_hash := private.public_interest_suppression_scope(normalized_email);
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'public-interest-suppression:' || derived_suppression_scope_hash,
          509
        )
      );

      if not exists (
        select 1
        from private.public_interest_suppressions as suppression
        where suppression.suppression_scope_hash = derived_suppression_scope_hash
      ) then
        insert into public.public_interest_submissions (
          email, name, interest, locale, source
        ) values (
          normalized_email, normalized_name, p_interest, p_locale, p_source
        )
        on conflict (email, interest) do nothing;
      end if;
    end if;
  end if;

  -- #12616: pick the stale rows once. A limited locking subquery inside the
  -- delete can be re-run by the planner and remove more than 200 rows.
  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object('accepted', true);
end;
$$;

-- private.learning_payload_valid: current definition from 20260928233000_governed_learning_content.sql; only the locale pair test is removed.
create or replace function private.learning_payload_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare k text; max_len integer;
begin
  if p is null or jsonb_typeof(p) <> 'object' or octet_length(p::text) > 64000 then return false; end if;
  if not (p ?& array['kind','locale','locale_state','title','body','attribution','source','rights_note','review_note','bullets','direction','topics','audience','tone','learning_outcome','factual_claims','priority','is_default']) then return false; end if;
  if exists(select 1 from jsonb_object_keys(p) key where key <> all(array['kind','locale','locale_state','title','body','attribution','source','rights_note','review_note','bullets','direction','topics','audience','tone','learning_outcome','factual_claims','priority','is_default'])) then return false; end if;
  if p->>'kind' not in ('quote','mini_lesson')
     or p->>'locale_state' not in ('draft','reviewed') or p->>'audience' not in ('all','members','staff')
     or jsonb_typeof(p->'factual_claims') <> 'boolean' or jsonb_typeof(p->'is_default') <> 'boolean'
     or jsonb_typeof(p->'priority') <> 'number' or (p->>'priority') !~ '^[0-9]{1,3}$'
     or (p->>'priority')::int > 100 then return false; end if;
  foreach k in array array['kind','locale','locale_state','title','body','attribution','source','rights_note','review_note','direction','audience','tone','learning_outcome'] loop
    if jsonb_typeof(p->k) <> 'string' then return false; end if;
    max_len := case k when 'title' then 100 when 'body' then case when p->>'kind'='quote' then 500 else 2000 end when 'attribution' then 200 when 'tone' then 100 when 'learning_outcome' then 500 else 1000 end;
    if char_length(p->>k) > max_len or (k in ('title','body') and private.learning_trim(p->>k) = '') then return false; end if;
  end loop;
  return private.learning_strings_valid(p->'bullets',5,200) and private.learning_strings_valid(p->'topics',5,80);
end;
$$;

create function private.learning_payload_language_listed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.jsonb_typeof(new.payload -> 'locale') = 'string'
     and not private.is_language(new.payload ->> 'locale') then
    raise exception 'invalid content limits or fields' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function private.learning_payload_language_listed() from public, anon, authenticated, service_role;

create trigger learning_content_payload_language_listed
  before insert or update of payload on private.learning_content
  for each row execute function private.learning_payload_language_listed();

-- The account lifecycle review records the new trigger, its function and the
-- registry check it now reaches (private.is_language) as reviewed: they read
-- private.languages and write nothing.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'learning_payload_language_listed()')
   or (s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'is_language(p_code text)')
   or (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'learning_content'
       and s.object_name = 'learning_content_payload_language_listed')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
