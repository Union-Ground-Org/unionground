begin;

create table private.private_upload_signature_lease (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null,
  confirmed_version bigint check (confirmed_version > 0),
  pending_version bigint check (pending_version > 0),
  pending_seen_at timestamptz,
  active_version bigint check (active_version > 0),
  published_at timestamptz, -- Publisher time of the confirmed version, retained when revoked.
  expires_at timestamptz,
  check ((confirmed_version is null) = (published_at is null)),
  check ((pending_version is null) = (pending_seen_at is null)),
  check (
    (active_version is null and expires_at is null)
    or (active_version is not null and confirmed_version is not null and active_version = confirmed_version
      and pending_version is null and expires_at is not null)
  )
);
alter table private.private_upload_signature_lease enable row level security;
revoke all on private.private_upload_signature_lease from public, anon, authenticated, service_role;
insert into private.private_upload_signature_lease (checked_at) values ('-infinity');

create function public.private_upload_signature_observation()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'signature observer service required' using errcode = '42501';
  end if;
  return (
    select pg_catalog.jsonb_build_object(
      'now', pg_catalog.statement_timestamp(),
      'version', case when lease.expires_at > pg_catalog.statement_timestamp() then lease.active_version end,
      'expiresAt', lease.expires_at,
      'pendingVersion', lease.pending_version
    )
    from private.private_upload_signature_lease lease where lease.singleton
  );
end
$function$;
revoke all on function public.private_upload_signature_observation() from public, anon, authenticated, service_role;
grant execute on function public.private_upload_signature_observation() to service_role;

create function public.record_private_upload_signature_observation(
  p_started_at timestamptz, p_agreed_version bigint, p_highest_report bigint, p_published_at timestamptz
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  lease private.private_upload_signature_lease%rowtype;
  observed_at timestamptz;
  approved_version bigint;
  current_agreement boolean;
  overlapping_check boolean;
  unconfirmed_higher boolean;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'signature observer service required' using errcode = '42501';
  end if;
  select * into strict lease from private.private_upload_signature_lease where singleton for update;
  observed_at := pg_catalog.clock_timestamp();
  if p_started_at is null or not pg_catalog.isfinite(p_started_at)
    or p_started_at > observed_at or p_started_at + interval '10 minutes' <= observed_at
    or (p_highest_report is not null and p_highest_report <= 0)
    or (p_agreed_version is not null and (
      p_agreed_version is distinct from p_highest_report or p_published_at is null
      or not pg_catalog.isfinite(p_published_at) or p_published_at > observed_at + interval '5 minutes'
      or p_published_at + interval '12 hours' <= observed_at
    ))
    or (p_agreed_version is null and p_published_at is not null) then
    raise exception 'invalid signature observation' using errcode = '22023';
  end if;
  -- Resolver caches can return an earlier publisher timestamp for the same
  -- version. Changing the confirmed version still requires a later record.
  current_agreement := p_agreed_version is not null and (
    p_agreed_version = lease.confirmed_version or lease.published_at is null
    or p_published_at > lease.published_at
  );
  unconfirmed_higher := p_agreed_version is null
    and coalesce(p_highest_report > coalesce(lease.confirmed_version, 0), false);

  overlapping_check := p_started_at <= lease.checked_at;
  if overlapping_check and not (
    (current_agreement and (lease.published_at is null or p_published_at > lease.published_at))
    or (unconfirmed_higher and p_started_at + interval '5 minutes' > observed_at
      and (lease.pending_seen_at is null or p_started_at > lease.pending_seen_at
        or p_highest_report > lease.pending_version))
  ) then
    return public.private_upload_signature_observation();
  end if;

  if current_agreement then
    -- Remember newer consensus even when a pending report suspends the lease.
    lease.confirmed_version := p_agreed_version;
    lease.published_at := greatest(lease.published_at, p_published_at);
    if overlapping_check then
      -- An older check cannot mint or extend a lease. Keep the existing
      -- expiry only if the confirmed version still matches the active one.
      if p_agreed_version = lease.active_version then approved_version := lease.active_version; end if;
    elsif lease.pending_version is null or p_agreed_version >= lease.pending_version
      or p_started_at >= lease.pending_seen_at + interval '5 minutes' then
      approved_version := p_agreed_version;
      lease.pending_version := null;
      lease.pending_seen_at := null;
    end if;
  elsif unconfirmed_higher then
    lease.pending_version := greatest(lease.pending_version, p_highest_report);
    lease.pending_seen_at := greatest(lease.pending_seen_at, p_started_at);
  end if;
  update private.private_upload_signature_lease set
    checked_at = greatest(lease.checked_at, p_started_at),
    confirmed_version = lease.confirmed_version, published_at = lease.published_at,
    pending_version = lease.pending_version, pending_seen_at = lease.pending_seen_at,
    active_version = approved_version,
    expires_at = case
      when approved_version is null then null
      when overlapping_check then lease.expires_at
      else least(p_started_at + interval '10 minutes', p_published_at + interval '12 hours')
    end
  where singleton;
  return public.private_upload_signature_observation();
end
$function$;
revoke all on function public.record_private_upload_signature_observation(timestamptz,bigint,bigint,timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.record_private_upload_signature_observation(timestamptz,bigint,bigint,timestamptz)
  to service_role;

create function private.private_upload_signature_is_current(
  p_version bigint, p_built_at timestamptz, p_now timestamptz
)
returns boolean language plpgsql stable set search_path = '' as $function$
begin
  if p_version is null or p_version <= 0 or p_built_at is null or not pg_catalog.isfinite(p_built_at)
    or p_built_at > p_now + interval '5 minutes' then return false; end if;
  if p_built_at > p_now - interval '48 hours' then return true; end if;
  if p_built_at <= p_now - interval '168 hours' then return false; end if;
  -- Listings and Storage reach only this plain, single-row MVCC read.
  return exists (
    select 1 from private.private_upload_signature_lease lease
    where lease.singleton and lease.active_version = p_version and lease.expires_at > p_now
  );
end
$function$;
revoke all on function private.private_upload_signature_is_current(bigint,timestamptz,timestamptz)
  from public, anon, authenticated, service_role;

create or replace function private.private_upload_is_current(p_bucket_id text, p_object_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select ((select auth.uid()) is not null or (select auth.role()) = 'service_role') and exists (
    select 1 from private.private_upload_scans scan
    join storage.objects object on object.bucket_id = scan.bucket_id and object.name = scan.object_name
      and object.id = scan.object_id and object.version is not distinct from scan.object_version
    where scan.bucket_id = p_bucket_id and scan.object_name = p_object_name
      and scan.status = 'clean' and scan.deleted_at is null
      and scan.clean_until > pg_catalog.statement_timestamp()
      and private.private_upload_signature_is_current(
        scan.signature_version, scan.signature_updated_at, pg_catalog.statement_timestamp()
      )
  )
$function$;


create or replace function private.record_private_upload_scan(
  p_bucket_id text, p_object_name text, p_object_id uuid, p_object_version text,
  p_verdict text, p_sha256 text, p_engine text, p_signature_version bigint,
  p_signature_updated_at timestamptz, p_scanned_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  object storage.objects%rowtype;
  previous private.private_upload_scans%rowtype;
  expires timestamptz;
  claims_provenance boolean;
  checked_at timestamptz;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'scanner service required' using errcode = '42501';
  end if;
  if p_verdict is null or p_verdict not in ('clean','blocked','failed') then
    raise exception 'invalid scanner verdict' using errcode = '22023';
  end if;
  -- Keep the Storage-row -> ledger-row lock order used by the triggers.
  select * into object from storage.objects
  where bucket_id = p_bucket_id and name = p_object_name for update;
  if object.id is null or object.id is distinct from p_object_id
    or object.version is distinct from p_object_version then
    raise exception 'stored object changed or unavailable' using errcode = '22023';
  end if;
  select * into previous from private.private_upload_scans
  where bucket_id = p_bucket_id and object_name = p_object_name for update;
  if previous.object_id is distinct from p_object_id or previous.deleted_at is not null
    or previous.object_version is distinct from p_object_version then
    raise exception 'stored object changed or unavailable' using errcode = '22023';
  end if;
  claims_provenance := pg_catalog.num_nonnulls(
    p_sha256, p_engine, p_signature_version, p_signature_updated_at, p_scanned_at) > 0;
  -- A structural refusal is the only verdict allowed to carry no provenance,
  -- and it must carry none of it: all five arguments null together.
  if p_verdict = 'clean' or (p_verdict = 'blocked' and claims_provenance) then
    checked_at := pg_catalog.clock_timestamp();
    if p_signature_updated_at <= checked_at - interval '48 hours'
      and p_signature_updated_at > checked_at - interval '168 hours' then
      -- Finish a verdict against a consistent observation. Read-only callers
      -- of the shared predicate never acquire this row lock.
      perform 1 from private.private_upload_signature_lease where singleton for share;
      checked_at := pg_catalog.clock_timestamp();
    end if;
    if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
      or p_engine is null or p_engine !~ '^ClamAV [0-9]+\.[0-9]+\.[0-9]+$'
      or p_signature_version is null or p_signature_version <= 0
      or not private.private_upload_signature_is_current(p_signature_version, p_signature_updated_at, checked_at)
      or p_scanned_at is null or p_scanned_at < checked_at - interval '5 minutes'
      or p_scanned_at > checked_at + interval '5 minutes' then
      raise exception 'invalid or stale scanner provenance' using errcode = '22023';
    end if;
    if previous.sha256 is not null and previous.sha256 is distinct from p_sha256 then
      raise exception 'immutable object digest changed' using errcode = '22023';
    end if;
    if previous.scanned_at > p_scanned_at or previous.signature_version > p_signature_version then
      raise exception 'older scan cannot supersede current verdict' using errcode = '22023';
    end if;
  end if;
  expires := case when p_verdict = 'clean' then least(
    p_scanned_at + interval '24 hours', p_signature_updated_at + interval '168 hours'
  ) else null end;
  -- A provenance-free refusal quarantines the object and keeps whatever
  -- provenance an earlier scan recorded; clean_until is cleared either way, so
  -- private_upload_is_current stops returning true immediately. Fail closed.
  update private.private_upload_scans set status = p_verdict,
    sha256 = coalesce(p_sha256, previous.sha256), engine = coalesce(p_engine, previous.engine),
    signature_version = coalesce(p_signature_version, previous.signature_version),
    signature_updated_at = coalesce(p_signature_updated_at, previous.signature_updated_at),
    scanned_at = coalesce(p_scanned_at, previous.scanned_at), clean_until = expires
  where bucket_id = p_bucket_id and object_name = p_object_name;
  return pg_catalog.jsonb_build_object('status', p_verdict, 'cleanUntil', expires);
end
$function$;

create or replace function public.finish_union_document_file_inspection(
  p_attempt_id uuid,
  p_verdict text,
  p_sha256 text,
  p_engine text,
  p_signature_version bigint,
  p_signature_updated_at timestamptz,
  p_scanned_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  file_row public.union_document_contribution_files%rowtype;
  verdict text := p_verdict;
  checked_at timestamptz;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_attempt_id is null or p_verdict is null or p_verdict not in ('clean', 'blocked', 'failed') then
    raise exception 'invalid inspection verdict' using errcode = '22023';
  end if;
  if p_verdict = 'clean' and (
    p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
    or p_engine is null or char_length(p_engine) not between 1 and 120
    or p_signature_version is null or p_signature_version < 1
    or p_signature_updated_at is null or p_scanned_at is null
  ) then
    raise exception 'clean verdict needs scanner provenance' using errcode = '22023';
  end if;
  if p_sha256 is not null and p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid digest' using errcode = '22023';
  end if;

  select * into file_row
  from public.union_document_contribution_files as candidate
  where candidate.inspection_attempt_id = p_attempt_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('recorded', false, 'refusal', 'stale');
  end if;
  checked_at := pg_catalog.clock_timestamp();
  if verdict = 'clean' and file_row.inspection_lease_until > checked_at
    and p_signature_updated_at <= checked_at - interval '48 hours'
    and p_signature_updated_at > checked_at - interval '168 hours' then
    -- Lock order: contribution file, shared signature observation, then the
    -- existing parent contribution update. The observer locks only its row.
    perform 1 from private.private_upload_signature_lease where singleton for share;
    checked_at := pg_catalog.clock_timestamp();
  end if;
  if file_row.inspection_lease_until <= checked_at then
    update public.union_document_contribution_files
    set inspection_attempt_id = null, inspection_lease_until = null
    where id = file_row.id;
    return pg_catalog.jsonb_build_object('recorded', false, 'refusal', 'stale');
  end if;

  if verdict = 'clean' and not private.private_upload_signature_is_current(
    p_signature_version, p_signature_updated_at, checked_at
  ) then
    raise exception 'invalid or stale scanner provenance' using errcode = '22023';
  end if;

  -- The object the lease bound must still be the one at that path.
  if verdict = 'clean' and not exists (
    select 1 from storage.objects as stored
    where stored.id = file_row.storage_object_id
      and stored.bucket_id = file_row.bucket and stored.name = file_row.object_path
  ) then
    verdict := 'failed';
  end if;

  update public.union_document_contribution_files
  set inspection_status = verdict,
    inspected_at = coalesce(p_scanned_at, clock_timestamp()),
    sha256 = case when verdict = 'failed' then sha256 else coalesce(p_sha256, sha256) end,
    scan_engine = case when verdict = 'failed' then scan_engine else coalesce(p_engine, scan_engine) end,
    signature_version = case when verdict = 'failed' then signature_version else coalesce(p_signature_version, signature_version) end,
    signature_updated_at = case when verdict = 'failed' then signature_updated_at else coalesce(p_signature_updated_at, signature_updated_at) end,
    inspection_attempt_id = null,
    inspection_lease_until = null
  where id = file_row.id;

  if verdict = 'clean' then
    update public.union_document_contributions
    set status = 'received', status_changed_at = clock_timestamp()
    where id = file_row.contribution_id and status = 'pending';
  end if;

  return pg_catalog.jsonb_build_object('recorded', true, 'fileId', file_row.id, 'status', verdict);
end;
$$;

create or replace function public.private_upload_currency_canary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  candidate private.private_upload_scans%rowtype;
  observed boolean;
  live_count bigint;
  expired_count bigint;
  withheld_count bigint;
  gap_count bigint;
  checked_at timestamptz := pg_catalog.statement_timestamp();
begin
  -- The ledger is service-owned. `security definer` would otherwise let any
  -- granted role read verdict provenance for objects it cannot see.
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'private upload currency canary is service-only' using errcode = '42501';
  end if;

  select
    count(*) filter (where row_current),
    count(*) filter (where clean_until <= checked_at),
    count(*) filter (where clean_until > checked_at and not row_current),
    count(*) filter (where row_current and signature_updated_at <= checked_at - interval '48 hours')
  into live_count, expired_count, withheld_count, gap_count
  from (
    select scan.clean_until, scan.signature_updated_at,
      case when scan.clean_until > checked_at then private.private_upload_signature_is_current(
        scan.signature_version, scan.signature_updated_at, checked_at
      ) else false end as row_current
    from private.private_upload_scans scan
    where scan.status = 'clean' and scan.deleted_at is null and scan.clean_until is not null
  ) candidates;

  -- Use ledger eligibility to choose a witness. The independent Storage join
  -- in private_upload_is_current is still part of the assertion below.
  select scan.* into candidate
  from private.private_upload_scans scan
  where scan.status = 'clean' and scan.deleted_at is null
    and scan.clean_until > checked_at
    and private.private_upload_signature_is_current(scan.signature_version, scan.signature_updated_at, checked_at)
  order by scan.clean_until asc
  limit 1;

  if not found then
    -- The caller distinguishes idle observations from unavailable coverage
    -- and from a still-live verdict withheld by the signature rule.
    return pg_catalog.jsonb_build_object(
      'checked', false,
      'reason', 'no-current-clean-object',
      'liveCleanObjects', live_count,
      'expiredCleanObjects', expired_count,
      'signaturePolicyWithheld', withheld_count,
      'publishingGapObjects', gap_count,
      'signatureObservation', public.private_upload_signature_observation(),
      'now', checked_at
    );
  end if;

  -- coalesce, not a bare call: an unknown answer is a failed assertion, never a
  -- silent pass.
  observed := coalesce(
    private.private_upload_is_current(candidate.bucket_id, candidate.object_name), false);

  return pg_catalog.jsonb_build_object(
    'checked', true,
    'current', observed,
    'bucketId', candidate.bucket_id,
    'cleanUntil', candidate.clean_until,
    'signatureUpdatedAt', candidate.signature_updated_at,
    'signatureVersion', candidate.signature_version,
    'scannedAt', candidate.scanned_at,
    'liveCleanObjects', live_count,
    'expiredCleanObjects', expired_count,
    'signaturePolicyWithheld', withheld_count,
    'publishingGapObjects', gap_count,
    'signatureObservation', public.private_upload_signature_observation(),
    'now', checked_at
  );
end;
$function$;

notify pgrst, 'reload schema';

commit;
