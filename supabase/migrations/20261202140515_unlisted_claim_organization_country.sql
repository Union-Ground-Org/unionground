-- #9513: retain the organization's country and a country-qualified region
-- on new unlisted claims. Existing U.S. state codes retain their old meaning.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid =
      'public.submit_organization_claim(text,text,text,jsonb,jsonb,jsonb,text,text,uuid,uuid)'::regprocedure)
      is distinct from '84f9d7c5ad04b214741adddc03ecb818' then
    raise exception 'unreviewed submit_organization_claim predecessor' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid =
      'public.get_organization_claim(uuid,uuid,uuid)'::regprocedure)
      is distinct from 'f20d885bb740ab13acb228a35cb18b8f' then
    raise exception 'unreviewed get_organization_claim predecessor' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table private.organization_claims
  add column unlisted_country text,
  add column unlisted_subdivision text,
  add constraint organization_claims_unlisted_geography_check check (
    (unlisted_country is null or (unlisted_name is not null and private.catalog_country_valid(unlisted_country)))
    and (unlisted_country is null or unlisted_country = 'US' or unlisted_state is null)
    and (unlisted_subdivision is null or (
      unlisted_country is not null and unlisted_country <> 'US'
      and private.catalog_subdivision_valid(unlisted_subdivision)
      and pg_catalog.split_part(unlisted_subdivision, '-', 1) = unlisted_country
    ))
  );

CREATE OR REPLACE FUNCTION public.submit_organization_claim(p_scope_hash text, p_email_scope_hash text, p_catalog_key text, p_unlisted jsonb, p_claimant jsonb, p_attestation jsonb, p_locale text, p_confirm_token_hash text, p_requesting_user_id uuid, p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  moment timestamptz;
  clean_claimant_name text;
  clean_claimant_title text;
  clean_claimant_email text;
  clean_claimant_statement text;
  clean_unlisted_name text;
  clean_unlisted_city text;
  clean_unlisted_state text;
  claim_country text;
  claim_subdivision text;
  allowed boolean;
  target_normalized text;
  new_claim_id uuid;
begin
  perform private.lock_case_graph(array[p_requesting_user_id], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  moment := clock_timestamp();

  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;
  if p_confirm_token_hash is null or p_confirm_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid confirmation token' using errcode = '22023';
  end if;
  if p_locale is null or p_locale not in ('en', 'es') then
    raise exception 'invalid locale' using errcode = '22023';
  end if;
  if p_attestation is null or p_attestation is distinct from
       '{"version":"claim-attest/1","officer":true,"verifyFirst":true,"noPersonalData":true,"notEmployer":true}'::jsonb then
    raise exception 'attestation required' using errcode = '22023';
  end if;

  -- Exactly one target: a catalog key, or an unlisted organization.
  if pg_catalog.num_nonnulls(p_catalog_key, p_unlisted) <> 1 then
    raise exception 'claim target invalid' using errcode = '22023';
  end if;
  if p_catalog_key is not null and p_catalog_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'claim target invalid' using errcode = '22023';
  end if;
  if p_unlisted is not null then
    if pg_catalog.jsonb_typeof(p_unlisted) is distinct from 'object'
       or p_unlisted - array['name', 'city', 'state', 'country', 'subdivision'] <> '{}'::jsonb
       or pg_catalog.jsonb_typeof(p_unlisted -> 'name') is distinct from 'string'
       or (p_unlisted ? 'city' and pg_catalog.jsonb_typeof(p_unlisted -> 'city') not in ('string', 'null'))
       or (p_unlisted ? 'state' and pg_catalog.jsonb_typeof(p_unlisted -> 'state') not in ('string', 'null'))
       or (p_unlisted ? 'country' and pg_catalog.jsonb_typeof(p_unlisted -> 'country') is distinct from 'string')
       or (p_unlisted ? 'subdivision' and pg_catalog.jsonb_typeof(p_unlisted -> 'subdivision') is distinct from 'string') then
      raise exception 'claim target invalid' using errcode = '22023';
    end if;
    clean_unlisted_name := pg_catalog.btrim(p_unlisted ->> 'name');
    clean_unlisted_city := nullif(pg_catalog.btrim(coalesce(p_unlisted ->> 'city', '')), '');
    clean_unlisted_state := nullif(pg_catalog.btrim(coalesce(p_unlisted ->> 'state', '')), '');
    -- The unlisted name is shown to a vouching organization's admins, so it
    -- gets 4a's placement-name filter: no email, link or phone number.
    if pg_catalog.char_length(clean_unlisted_name) not between 3 and 200
       or clean_unlisted_name ~ '[[:cntrl:]]'
       or clean_unlisted_name !~ '[[:alnum:]]'
       or pg_catalog.strpos(clean_unlisted_name, '@') > 0
       or pg_catalog.strpos(clean_unlisted_name, '://') > 0
       or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_unlisted_name,
           '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
           '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
           '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}'
       or (clean_unlisted_city is not null and (pg_catalog.char_length(clean_unlisted_city) > 120 or clean_unlisted_city ~ '[[:cntrl:]]'
           or pg_catalog.strpos(clean_unlisted_city, '@') > 0
           or pg_catalog.strpos(clean_unlisted_city, '://') > 0
           or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_unlisted_city,
               '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
               '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
               '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}'))
       or (clean_unlisted_state is not null and clean_unlisted_state !~ '^[A-Z]{2}$') then
      raise exception 'claim target invalid' using errcode = '22023';
    end if;
  end if;

  -- The claimant: exactly name, title, email and statement, all strings.
  if pg_catalog.jsonb_typeof(p_claimant) is distinct from 'object'
     or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_claimant) as k)
          is distinct from array['email', 'name', 'statement', 'title']
     or pg_catalog.jsonb_typeof(p_claimant -> 'name') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'title') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'email') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'statement') <> 'string' then
    raise exception 'claimant invalid' using errcode = '22023';
  end if;
  clean_claimant_name := pg_catalog.btrim(p_claimant ->> 'name');
  clean_claimant_title := pg_catalog.btrim(p_claimant ->> 'title');
  clean_claimant_email := pg_catalog.btrim(p_claimant ->> 'email');
  clean_claimant_statement := nullif(pg_catalog.btrim(p_claimant ->> 'statement'), '');
  if pg_catalog.char_length(clean_claimant_name) not between 2 and 120 or clean_claimant_name ~ '[[:cntrl:]]'
     or pg_catalog.char_length(clean_claimant_title) not between 1 and 120 or clean_claimant_title ~ '[[:cntrl:]]'
     or pg_catalog.char_length(clean_claimant_email) not between 3 and 254
     or clean_claimant_email <> pg_catalog.lower(clean_claimant_email)
     or clean_claimant_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
     or pg_catalog.char_length(coalesce(clean_claimant_statement, '')) > 1000 then
    raise exception 'claimant invalid' using errcode = '22023';
  end if;

  -- The requesting admin of an existing organization (organizations are
  -- created at signup, never by a claim).
  if p_requesting_user_id is null or p_organization_id is null then
    raise exception 'claim requester invalid' using errcode = '22023';
  end if;
  if not exists (
       select 1 from public.organizations as o
        where o.id = p_organization_id and o.status = 'active' and o.kind = 'union')
     or not exists (
       select 1 from public.organization_memberships as m
        where m.organization_id = p_organization_id
          and m.user_id = p_requesting_user_id
          and m.status = 'active')
     or not exists (
       select 1 from public.organization_role_grants as g
        where g.organization_id = p_organization_id
          and g.user_id = p_requesting_user_id
          and g.role = 'admin') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Resolve geography after authorization so a caller cannot learn another
  -- organization's settings. Save the country at submission time.
  if p_unlisted is not null then
    select o.country into claim_country from public.organizations as o where o.id = p_organization_id;
    claim_subdivision := p_unlisted ->> 'subdivision';
    if (p_unlisted ? 'country' and p_unlisted ->> 'country' is distinct from claim_country)
       or (claim_country <> 'US' and clean_unlisted_state is not null)
       or (claim_subdivision is not null and
         (claim_country = 'US' or not (p_unlisted ? 'country')
          or not private.catalog_subdivision_valid(claim_subdivision)
          or pg_catalog.split_part(claim_subdivision, '-', 1) <> claim_country)) then
      raise exception 'claim location invalid' using errcode = '22023';
    end if;
  end if;

  -- Limits, then silent refusals. Every refusal answers exactly like success.
  allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'claim-network-hour', 5, interval '1 hour');
  if allowed then
    allowed := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'claim-email-day', 3, interval '1 day');
  end if;
  if allowed then
    allowed := private.consume_public_interest_submission_limit(
      pg_catalog.encode(extensions.digest('organization-claim-org:' || p_organization_id::text, 'sha256'), 'hex'),
      'claim-org-day', 3, interval '1 day');
  end if;

  if allowed then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('union-catalog-claim-target:' || coalesce(p_catalog_key, 'unlisted'), 509));
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('union-catalog-claim-org:' || p_organization_id::text, 509));

    target_normalized := coalesce(p_catalog_key, 'unlisted:' || pg_catalog.lower(clean_unlisted_name));

    -- A claim whose confirmation deadline has passed is lapsed even before the
    -- daily sweep runs: expire it here, exactly as the sweep would, so it never
    -- blocks this organization or this listing.
    with lapsed as (
      update private.organization_claims as c
         set status = 'expired',
             confirm_token_hash = null,
             closed_at = pg_catalog.now(),
             updated_at = pg_catalog.now()
       where c.status = 'awaiting_email'
         and c.confirm_expires_at <= pg_catalog.now()
         and (c.organization_id = p_organization_id
              or coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized)
      returning c.id, c.organization_id, c.catalog_key
    )
    insert into private.catalog_review_events (
      event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
    )
    select 'claim_expired', 'system', null, 'claim', lapsed.id, lapsed.organization_id,
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'catalogKey', lapsed.catalog_key, 'fromStatus', 'awaiting_email', 'toStatus', 'expired')),
           extensions.gen_random_uuid()
      from lapsed;

    if p_catalog_key is not null and not exists (
         select 1 from private.catalog_organizations as o
          where o.catalog_key = p_catalog_key
            and o.retired_release_id is null
            and o.duplicate_of is null
            and (private.catalog_registry_identity_visible(o.union_org_id)
              or private.organization_owns_fictional_registry(p_organization_id, o.union_org_id))) then
      allowed := false;
    elsif (select pg_catalog.count(*)
             from private.organization_claims as c
            where coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized
              and c.status in ('awaiting_email', 'under_review', 'held')) >= 20 then
      allowed := false;
    elsif exists (
         select 1 from private.organization_claims as c
          where c.claimant_email_scope = p_email_scope_hash
            and coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized
            and c.status in ('awaiting_email', 'under_review', 'held')) then
      allowed := false;
    elsif exists (
         select 1 from private.organization_claims as c
          where c.organization_id = p_organization_id
            and c.status in ('awaiting_email', 'under_review', 'held')) then
      allowed := false;
    elsif private.organization_is_verified(p_organization_id) then
      allowed := false;
    elsif exists (
         select 1 from private.public_interest_suppressions as suppression
          where suppression.suppression_scope_hash = private.public_interest_suppression_scope(clean_claimant_email)) then
      allowed := false;
    end if;
  end if;

  if allowed then
    insert into private.organization_claims (
      catalog_key, unlisted_name, unlisted_city, unlisted_state, unlisted_country, unlisted_subdivision,
      organization_id, claimant_user_id,
      claimant_name, claimant_title, claimant_email, statement, claimant_email_scope,
      locale, attestation_version, attested_at, confirm_token_hash, confirm_expires_at, status
    ) values (
      p_catalog_key, clean_unlisted_name, clean_unlisted_city, clean_unlisted_state,
      claim_country, claim_subdivision,
      p_organization_id, p_requesting_user_id,
      clean_claimant_name, clean_claimant_title, clean_claimant_email, clean_claimant_statement, p_email_scope_hash,
      p_locale, 'claim-attest/1', pg_catalog.now(), p_confirm_token_hash, pg_catalog.now() + interval '24 hours',
      'awaiting_email'
    )
    returning id into new_claim_id;

    insert into private.catalog_review_events (
      event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
    ) values (
      'claim_submitted', 'organization_admin',
      p_requesting_user_id, 'claim', new_claim_id, p_organization_id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'catalogKey', p_catalog_key, 'toStatus', 'awaiting_email')),
      extensions.gen_random_uuid()
    );

    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      p_organization_id, 'administration', 'organization_catalog_verification_requested', 'create',
      p_requesting_user_id, 'organization', p_organization_id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', p_organization_id,
        'entityType', 'catalog_organization',
        'entityId', coalesce(p_catalog_key, 'unlisted'),
        'toStatus', 'awaiting_email'
      )
    );
  end if;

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

  return pg_catalog.jsonb_build_object('accepted', true, 'deliver', allowed);
end;
$function$;

create or replace function public.get_organization_claim(
  p_operator_user_id uuid,
  p_claim_id uuid,
  p_operator_session_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  claim private.organization_claims%rowtype;
  target jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.organization_claim_require_operator(p_operator_user_id, p_operator_session_id);
  select * into claim from private.organization_claims as c where c.id = p_claim_id;
  if not found then
    raise exception 'claim unavailable' using errcode = '22023';
  end if;

  if claim.catalog_key is not null then
    select pg_catalog.jsonb_build_object(
      'name', o.name, 'city', o.city, 'state', o.state, 'website', o.website,
      'confidence', o.confidence, 'researchedOn', o.researched_on, 'nextElectionOn', o.next_election_on,
      'active', o.retired_release_id is null and o.duplicate_of is null,
      'officePhone', (
        select contact.value from private.catalog_contacts as contact
         where contact.catalog_key = o.catalog_key
           and contact.contact_kind = 'phone'
           and contact.retired_release_id is null
         order by contact.contact_key
         limit 1))
      into target
      from private.catalog_organizations as o
     where o.catalog_key = claim.catalog_key;
  end if;

  return pg_catalog.jsonb_build_object(
    'claimId', claim.id,
    'status', claim.status,
    'holdReason', claim.hold_reason,
    'catalogKey', claim.catalog_key,
    'target', target,
    'unlisted', case when claim.unlisted_name is null then null else pg_catalog.jsonb_build_object(
      'name', claim.unlisted_name, 'city', claim.unlisted_city, 'state', claim.unlisted_state)
      || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'country', claim.unlisted_country, 'subdivision', claim.unlisted_subdivision)) end,
    'organizationId', claim.organization_id,
    'organizationName', (select o.name from public.organizations as o where o.id = claim.organization_id),
    'claimant', case when claim.personal_data_purged_at is not null then null else pg_catalog.jsonb_build_object(
      'name', claim.claimant_name, 'title', claim.claimant_title,
      'email', claim.claimant_email, 'statement', claim.statement) end,
    'locale', claim.locale,
    'createdAt', claim.created_at,
    'confirmedAt', claim.email_confirmed_at,
    'signals', claim.signals,
    'verificationMethod', claim.verification_method,
    'verifierKind', claim.verifier_kind,
    'vouchingOrganizationId', claim.vouching_organization_id,
    'scope', claim.scope,
    'autoApproved', claim.auto_approved,
    'reviewedAt', claim.reviewed_at,
    'reasonCode', claim.reason_code,
    'reviewNote', claim.review_note,
    'closedAt', claim.closed_at,
    'mailback', pg_catalog.jsonb_build_object(
      'issuedAt', claim.mailback_issued_at, 'expiresAt', claim.mailback_expires_at,
      'attempts', claim.mailback_attempts, 'active', claim.mailback_code_hmac is not null),
    'personalDataPurgedAt', claim.personal_data_purged_at,
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'type', e.event_type, 'actorKind', e.actor_kind, 'at', e.created_at,
        'method', e.metadata ->> 'method', 'holdReason', e.metadata ->> 'holdReason',
        'reasonCode', e.metadata ->> 'reasonCode', 'toStatus', e.metadata ->> 'toStatus'
      ) order by e.created_at, e.id)
      from private.catalog_review_events as e
      where e.claim_id = claim.id
    ), '[]'::jsonb)
  );
end;
$function$;

commit;
