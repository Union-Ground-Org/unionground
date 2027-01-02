begin;

-- #10410: finish the lease without erasing an expired Knowledge verdict
-- when the scanner was unreachable and returned no rejection.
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
  if p_verdict is null or p_verdict not in ('clean','blocked','failed','unavailable') then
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
  -- A transport outage has no verdict. Keep only the previously clean,
  -- expired Knowledge row so the catalog can offer a retry for these bytes.
  if p_verdict = 'unavailable' then
    if claims_provenance then
      raise exception 'scanner outage cannot carry provenance' using errcode = '22023';
    end if;
    if p_bucket_id = 'organization-knowledge' and previous.status = 'clean'
      and previous.clean_until is not null
      and previous.clean_until <= pg_catalog.statement_timestamp() then
      return pg_catalog.jsonb_build_object('status', 'unavailable', 'cleanUntil', null);
    end if;
    p_verdict := 'failed';
  end if;
  -- A structural refusal may carry no provenance. If any is supplied, the
  -- same complete-provenance checks as a clean verdict still apply.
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

commit;
