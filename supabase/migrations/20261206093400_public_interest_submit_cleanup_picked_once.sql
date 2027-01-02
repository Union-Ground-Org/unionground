-- [BUG-UNIONGROUND-PUBLIC-INTEREST-SUBMIT-CLEANUP-NOT-PICKED-ONCE-20261206] (#12616)
--
-- public.submit_public_interest(text x 8), the service-only write the public
-- interest form uses, still bounded its stale-limit cleanup with a limited
-- locking subquery inside the delete. The planner can re-run that subquery
-- and delete more than the 200 rows it picks; 20261113123500 replaced the same
-- shape in its sibling functions. This re-emits the live definition
-- (20260831105356) with the rows picked once in a materialized WITH query,
-- as there, and changes nothing else. The language check stays ('en', 'es')
-- until the #9520 language registry is on Main.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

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
    or p_locale is null or p_locale not in ('en', 'es')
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

revoke all on function public.submit_public_interest(text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_public_interest(text, text, text, text, text, text, text, text)
  to service_role;

comment on function public.submit_public_interest(text, text, text, text, text, text, text, text) is
  'Service-only public-interest write with Vault-keyed global suppression, durable limits, uniform responses, and non-mutating duplicates.';

notify pgrst, 'reload schema';

commit;
