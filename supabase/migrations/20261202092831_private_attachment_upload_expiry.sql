-- #10403. Only new form and Knowledge registrations from a client capable
-- of displaying expiry receive a deadline. Backfills, seeded fixtures, old
-- clients and registrations that already exist keep a NULL deadline.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.member_form_files add column upload_expires_at timestamptz;
alter table public.organization_knowledge_files add column upload_expires_at timestamptz;

-- Keep the registration after byte deletion so the uploader can still see
-- why the upload ended. A confirmed form or completed Knowledge upload can
-- keep using the existing inspection and download paths indefinitely.
create function private.private_upload_registration_expired(p_bucket text, p_name text, p_at timestamptz)
returns boolean language sql stable set search_path = '' as $function$
  select case p_bucket
    when 'member-form-files' then exists (
      select 1 from public.member_form_files f
      where f.bucket_id = p_bucket and f.object_name = p_name
        and f.confirmed_at is null and f.upload_expires_at <= p_at
    )
    when 'organization-knowledge' then exists (
      select 1 from public.organization_knowledge_files f
      where f.storage_path = p_name and f.storage_path <> 'pending'
        and f.storage_kind = 'organization_storage' and f.upload_expires_at <= p_at
    )
    else false
  end
$function$;
revoke all on function private.private_upload_registration_expired(text,text,timestamptz)
  from public, anon, authenticated, service_role;

-- Refuse to overwrite changes made since these functions were reviewed.
do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.register_member_form_file(uuid,text,text,bigint)'::regprocedure, '2d30fa2738edde048cd0b77f7aff6c5f'),
    ('public.confirm_member_form_file(uuid)'::regprocedure, 'ad86027b7ef029f1713c122a66ed9280'),
    ('public.sensitive_form_upload_target(uuid)'::regprocedure, '67bac806e5972408b68e3b5893d1fec4'),
    ('public.get_form_filing_status(uuid)'::regprocedure, '100b494bfa546da3c43fd4db4ca4ec24'),
    ('public.prepare_steward_library_upload(text,bigint,text,text,text,text,uuid,text)'::regprocedure, '1c434251f13f237fdea941aaff12fe57'),
    ('public.complete_steward_library_upload(uuid,uuid)'::regprocedure, '02e81c5d778ae92499c65d7c058c955b'),
    ('public.review_steward_library_file(uuid,text)'::regprocedure, '42ce8ec8a71878873d4092e47b4bee40'),
    ('private.mi1_w2_project_knowledge_file(uuid)'::regprocedure, '4bd9a163f627664c224bb896abdacc73'),
    ('public.authorize_private_upload_inspection(text,uuid)'::regprocedure, 'aee54ff41453982ca9e0acb09e7ed46b'),
    ('private.private_upload_is_current(text,text)'::regprocedure, 'a4ca8d9677cf1534d703bb32c1897b2a'),
    ('private.track_private_upload_object()'::regprocedure, 'd0580dd9b462d731875cc3fe97f0c03f'),
    ('public.reconcile_chapter_task_files(integer,jsonb)'::regprocedure, 'e680c1f4a8e9c96730b4c1226308e8fb')
  ) as predecessors(fn, source_hash)
  loop
    if (select md5(prosrc) from pg_proc where oid = reviewed.fn) is distinct from reviewed.source_hash then
      raise exception 'unreviewed upload expiry predecessor: %', reviewed.fn using errcode = '55000';
    end if;
  end loop;
end
$guard$;

create or replace function public.register_member_form_file(p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  caller uuid := (select auth.uid());
  rec record;
  file_id uuid := extensions.gen_random_uuid();
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
    'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then
    raise exception 'file type is not accepted' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status into rec from public.member_forms
    where id = p_form_id for update;
  if not found or rec.user_id <> caller or rec.status not in ('draft', 'returned') then
    raise exception 'form not found or attachments are locked' using errcode = '22023';
  end if;
  if (select count(*) from public.member_form_files where form_id = p_form_id) >= 20 then
    raise exception 'attachment limit reached (max 20)' using errcode = '22023';
  end if;
  perform private.invalidate_member_form_signatures(p_form_id);
  insert into public.member_form_files (
    id, form_id, object_name, filename, mime_type, size_bytes, uploaded_by, upload_expires_at
  ) values (
    file_id, p_form_id, p_form_id::text || '/' || file_id::text || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, case
      when nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info' = 'unionground-private-upload-expiry/1'
      then pg_catalog.now() + interval '720 hours'
    end
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'formId', inserted.form_id, 'bucketId', inserted.bucket_id,
    'objectName', inserted.object_name, 'filename', inserted.filename,
    'mimeType', inserted.mime_type, 'sizeBytes', inserted.size_bytes,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at,
    'uploadExpiresAt', inserted.upload_expires_at);
end;
end;
$function$;

create or replace function public.confirm_member_form_file(p_file_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  caller uuid := (select auth.uid());
  form_id uuid;
  rec public.member_form_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select ff.form_id into form_id from public.member_form_files ff where ff.id = p_file_id;
  if form_id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  perform private.lock_member_form(form_id);
  select ff.* into rec from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.id = p_file_id and ff.uploaded_by = caller and f.user_id = caller
      and f.status in ('draft', 'returned')
      and ff.deletion_requested_at is null for update of ff;
  if rec.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = rec.bucket_id and o.name = rec.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = rec.mime_type
      and coalesce(o.metadata ->> 'size', '') = rec.size_bytes::text
    for update;
  if rec.confirmed_at is null and rec.upload_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'private upload expired' using errcode = '22023', hint = 'private-upload-expired';
  end if;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(rec.bucket_id, rec.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  update public.member_form_files set confirmed_at = coalesce(confirmed_at, now())
    where id = rec.id returning * into rec;
  return pg_catalog.jsonb_build_object('id', rec.id, 'confirmedAt', rec.confirmed_at);
end;
end;
$function$;

create or replace function public.sensitive_form_upload_target(p_file_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform private.member_pin_require_full_session();

declare ff public.member_form_files%rowtype; form record;
begin
  perform private.casework_require_mfa();
  select * into ff from public.member_form_files where id = p_file_id
    and uploaded_by = (select auth.uid()) and confirmed_at is null and deletion_requested_at is null;
  if ff.id is null then raise exception 'file unavailable' using errcode = '42501'; end if;
  select f.user_id, f.status, f.template_key, f.organization_id into form from public.member_forms f where f.id = ff.form_id;
  if form.user_id is distinct from (select auth.uid()) or not private.form_template_is_sealed(form.template_key)
    or form.status not in ('draft', 'returned') or form.organization_id is null
    or form.organization_id is distinct from private.mi1_require_selected_organization() then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  if ff.upload_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'private upload expired' using errcode = '22023', hint = 'private-upload-expired';
  end if;
  return to_jsonb(ff) || jsonb_build_object('organization_id', form.organization_id);
end;
end
$function$;

create or replace function public.get_form_filing_status(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  rec record;
  current_digest text;
  filer_signature record;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into rec from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f where f.id = p_form_id;
  if not found or not (public.form_is_owned_by_caller(p_form_id)
    or (rec.status in ('submitted', 'in_review', 'approved')
      and public.member_has_role(array['steward'])
      and public.staff_can_see_user(rec.user_id, 'steward'))) then
    raise exception 'form unavailable' using errcode = '22023';
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select s.signature_kind, s.typed_name into filer_signature
    from private.member_form_signatures s
    where s.form_id = rec.id and s.signer_kind = 'filer'
      and s.signer_user_id = rec.user_id and s.content_digest = current_digest;
  return pg_catalog.jsonb_build_object(
    'formId', rec.id, 'status', rec.status,
    'filerSigned', exists (select 1 from private.member_form_signatures s
      where s.form_id = rec.id and s.signer_kind = 'filer'
        and s.signer_user_id = rec.user_id and s.content_digest = current_digest),
    'filerSignedAt', rec.filer_signed_at,
    'signatureRequired', private.form_template_requires_signature(rec.template_key),
    'filerSignatureKind', filer_signature.signature_kind,
    'filerTypedName', filer_signature.typed_name,
    'cosignatures', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'cosignerId', c.id, 'kind', cs.signature_kind, 'typedName', cs.typed_name)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signer_kind = 'cosigner'
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = current_digest
      where c.form_id = rec.id and c.status = 'accepted'), '[]'::jsonb),
    'contentDigest', rec.content_digest,
    'artifactDigest', rec.artifact_digest,
    'artifactApprovedAt', rec.artifact_approved_at,
    'uploadTimeZone', private.record_time_zone(rec.organization_id,
      (select chapter_id from public.member_profiles where id = caller)),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ff.id, 'bucketId', ff.bucket_id, 'objectName', ff.object_name,
      'filename', ff.filename, 'mimeType', ff.mime_type,
      'sizeBytes', ff.size_bytes, 'confirmedAt', ff.confirmed_at,
      'uploadExpiresAt', case when ff.confirmed_at is null then ff.upload_expires_at end,
      'scanCurrent', private.private_upload_is_current(ff.bucket_id, ff.object_name))
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = rec.id), '[]'::jsonb));
end;
end;
$function$;

create or replace function public.prepare_steward_library_upload(
  p_file_name text,
  p_byte_size bigint,
  p_content_sha256 text,
  p_title text,
  p_summary text,
  p_category text,
  p_idempotency_key uuid,
  p_chapter_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  actor_chapter text := private.current_member_chapter();
  safe_name text := private.mi1_w2_safe_file_name(p_file_name);
  actor_id uuid := (select auth.uid());
  requested_category text := coalesce(nullif(pg_catalog.btrim(p_category), ''), 'general');
  selected_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  target_chapter text;
  cached jsonb;
  cached_request jsonb;
  request_payload jsonb;
  created uuid;
  handle uuid;
  result jsonb;
  expires_at timestamptz := case
      when nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info' = 'unionground-private-upload-expiry/1'
      then pg_catalog.now() + interval '720 hours'
    end;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_category = 'contract' then
    target_chapter := selected_chapter;
    if target_chapter is null then
      raise exception 'active organization chapter required for contract upload' using errcode = '42501';
    end if;
    if not private.mi1_w2_same_org_chapter(org, target_chapter) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif actor_chapter is not null and private.mi1_w2_same_org_chapter(org, actor_chapter) then
    target_chapter := actor_chapter;
  end if;
  if p_byte_size is null or p_byte_size <= 0 or p_byte_size > 10485760 then
    raise exception 'file size is outside the allowed range' using errcode = '22023';
  end if;
  if p_idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  request_payload := pg_catalog.jsonb_build_object(
    'fileName', safe_name,
    'byteSize', p_byte_size,
    'contentSha256', coalesce(p_content_sha256, ''),
    'title', coalesce(pg_catalog.btrim(p_title), ''),
    'summary', coalesce(pg_catalog.btrim(p_summary), ''),
    'category', requested_category,
    'chapterId', target_chapter
  );
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'prepare_steward_library_upload:' || org::text || ':' || actor_id::text || ':' || p_idempotency_key::text, 509
  ));
  select receipt.result, receipt.request_payload into cached, cached_request
  from private.mi1_w2_operation_receipts receipt
  where receipt.organization_id = org
    and receipt.operation = 'prepare_steward_library_upload'
    and receipt.idempotency_key = p_idempotency_key;
  if found then
    if cached_request is distinct from request_payload then
      raise exception 'idempotency key reused for a different request' using errcode = '22023';
    end if;
    return cached;
  end if;
  insert into public.organization_knowledge_files (
    organization_id, chapter_id, library, title, summary, category, file_name,
    byte_size, content_sha256, storage_path, idempotency_key, created_by, upload_expires_at
  ) values (
    org, target_chapter, 'steward',
    coalesce(nullif(pg_catalog.btrim(coalesce(p_title, '')), ''), safe_name),
    pg_catalog.btrim(coalesce(p_summary, '')), requested_category,
    safe_name, p_byte_size, nullif(p_content_sha256, ''), 'pending',
    p_idempotency_key, actor_id, expires_at
  ) returning id, storage_handle into created, handle;
  update public.organization_knowledge_files
  set storage_path = 'org/' || org::text || '/' || created::text || '/' || safe_name
  where id = created;
  perform private.mi1_w2_write_audit(org, 'knowledge_file_uploaded', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', target_chapter, 'fileId', created,
    'library', 'steward', 'category', requested_category,
    'reviewStatus', 'pending_scan', 'byteSize', p_byte_size, 'action', 'uploaded'
  ));
  result := pg_catalog.jsonb_build_object(
    'uploadId', created, 'fileId', created, 'storageHandle', handle,
    'chapterId', target_chapter,
    'uploadExpiresAt', expires_at
  );
  insert into private.mi1_w2_operation_receipts (
    organization_id, operation, idempotency_key, request_payload, result
  ) values (org, 'prepare_steward_library_upload', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

create or replace function public.complete_steward_library_upload(p_upload_id uuid, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
  object storage.objects%rowtype;
  cached jsonb;
  cached_request jsonb;
  request_payload jsonb := pg_catalog.jsonb_build_object('uploadId', p_upload_id);
  result jsonb;
begin
  if not private.mfa_satisfied()
     or not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'complete_steward_library_upload:' || org::text || ':' || p_idempotency_key::text, 509
  ));
  select receipt.result, receipt.request_payload into cached, cached_request
  from private.mi1_w2_operation_receipts receipt
  where receipt.organization_id = org and receipt.operation = 'complete_steward_library_upload'
    and receipt.idempotency_key = p_idempotency_key;
  if found then
    if cached_request is distinct from request_payload then
      raise exception 'idempotency key reused for a different request' using errcode = '22023';
    end if;
    return cached;
  end if;
  select * into file from public.organization_knowledge_files source
  where source.id = p_upload_id and source.organization_id = org for update;
  if not found or file.created_by is distinct from (select auth.uid()) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if file.storage_kind = 'organization_storage' then
    select o.* into object from storage.objects o
      where o.bucket_id = 'organization-knowledge' and o.name = file.storage_path
      for update;
    if file.upload_expires_at <= pg_catalog.clock_timestamp() then
      raise exception 'private upload expired' using errcode = '22023', hint = 'private-upload-expired';
    end if;
    if object.id is null then
      raise exception 'uploaded file was not found' using errcode = '22023';
    end if;
    if not private.private_upload_is_current('organization-knowledge', file.storage_path) then
      raise exception 'file inspection required' using errcode = '42501';
    end if;
  end if;
  -- scan_status is retained here only as a workflow marker for the row's own
  -- lifecycle; it is no longer read as a malware verdict anywhere.
  update public.organization_knowledge_files
  set scan_status = 'pending', review_status = 'pending_scan', index_status = 'pending',
      upload_expires_at = null, updated_at = pg_catalog.now()
  where id = file.id and organization_id = org;
  insert into public.organization_knowledge_sources (
    organization_id, file_id, source_kind, label, doc_type, health, last_ingest_at
  ) select org, file.id, 'steward_file', file.title, file.doc_type, 'partial', null
  where not exists (
    select 1 from public.organization_knowledge_sources source
    where source.organization_id = org and source.file_id = file.id
  );
  result := private.mi1_w2_project_knowledge_file(file.id) || pg_catalog.jsonb_build_object(
    'sourceId', (
      select source.id from public.organization_knowledge_sources source
      where source.organization_id = org and source.file_id = file.id
      order by source.created_at, source.id limit 1
    )
  );
  insert into private.mi1_w2_operation_receipts (
    organization_id, operation, idempotency_key, request_payload, result
  ) values (org, 'complete_steward_library_upload', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

create or replace function public.review_steward_library_file(p_file_id uuid, p_decision text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
  conversion_source uuid;
  next_status text;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'quarantined') then
    raise exception 'invalid review decision' using errcode = '22023';
  end if;
  select * into file from public.organization_knowledge_files where id = p_file_id for update;
  if not found or file.organization_id is distinct from org then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_decision = 'approved' and file.upload_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'private upload expired' using errcode = '22023', hint = 'private-upload-expired';
  end if;
  if p_decision = 'approved' and file.storage_kind = 'organization_storage'
     and not private.private_upload_is_current('organization-knowledge', file.storage_path) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  if p_decision = 'approved' then
    for conversion_source in select id from public.organization_knowledge_sources
      where file_id = file.id and organization_id = org order by id
    loop
      perform private.record_knowledge_workflow_provenance(conversion_source, null, null, false, true);
    end loop;
  end if;
  next_status := p_decision;
  update public.organization_knowledge_files
  set review_status = next_status,
      index_status = case when next_status = 'approved' then 'skipped_unset' else index_status end,
      upload_expires_at = case when next_status = 'approved' then null else upload_expires_at end,
      updated_at = pg_catalog.now()
  where id = file.id;
  perform private.mi1_w2_write_audit(org, 'knowledge_file_reviewed', pg_catalog.jsonb_build_object(
    'organizationId', org, 'fileId', file.id, 'reviewStatus', next_status, 'action', 'reviewed'
  ));
  return private.mi1_w2_project_knowledge_file(file.id);
end;
end;
$function$;

create or replace function private.mi1_w2_project_knowledge_file(p_file_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', f.id,
    'organizationId', f.organization_id,
    'chapterId', f.chapter_id,
    'library', f.library,
    'title', f.title,
    'summary', f.summary,
    'category', f.category,
    'docType', f.doc_type,
    'fileName', f.file_name,
    'byteSize', f.byte_size,
    'storageHandle', f.storage_handle,
    'reviewStatus', f.review_status,
    'indexStatus', f.index_status,
    'visibility', f.visibility,
    'publishedToCatalog', f.published_to_catalog,
    'createdAt', f.created_at,
    'updatedAt', f.updated_at,
    'uploadExpiresAt', f.upload_expires_at,
    'uploadTimeZone', case when f.upload_expires_at is not null then
      private.record_time_zone(f.organization_id, (select chapter_id from public.member_profiles where id = auth.uid())) end
  )
  from public.organization_knowledge_files f
  where f.id = p_file_id
$function$;

create or replace function public.authorize_private_upload_inspection(p_kind text, p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_kind in ('case', 'form') then
    perform private.member_pin_require_full_session();
  end if;

declare
  actor uuid := (select auth.uid());
  target jsonb;
  allowed boolean := false;
  object storage.objects%rowtype;
  quota private.private_upload_inspection_limits%rowtype;
  attempt private.private_upload_inspection_attempts%rowtype;
  attempt_id uuid := extensions.gen_random_uuid();
  checked_at timestamptz := pg_catalog.now();
begin
  -- A caller that is not an authenticated end user has no business here at
  -- all, and says nothing about any file by being refused.
  if (select auth.role()) is distinct from 'authenticated' or actor is null then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  -- A STALE MFA SESSION IS A FACT ABOUT THE CALLER, NOT ABOUT ANY ROW.
  -- It is evaluated before p_file_id is looked at, so answering it distinctly
  -- reveals nothing about whether that file exists, belongs to this actor, or
  -- was removed — the enumeration surface is unchanged. Every row-shaped
  -- refusal below stays merged into one indistinguishable 42501: unknown,
  -- foreign, removed and unauthorized all answer identically.
  --
  -- Making this one distinguishable is what lets a client tell "verify it is
  -- you" from "this file is not available to you". Native durable recovery
  -- needed exactly that: after the service reconciler deletes a rejected
  -- upload's row, the missing row produced the same refusal as a stale MFA
  -- session, so the client kept a recovery marker no amount of
  -- reauthentication could ever clear (see apps/mobile/src/services/
  -- attachments.ts). It is returned rather than raised so it travels as a
  -- structured answer alongside 'busy' and 'rateLimited', and it is returned
  -- BEFORE any lookup, lock or quota charge.
  if not private.mfa_satisfied() then
    return pg_catalog.jsonb_build_object('reauthRequired', true);
  end if;
  if p_kind = 'case' then
    select pg_catalog.jsonb_build_object('bucketId', f.bucket_id, 'objectName', f.object_name,
      'filename', f.filename, 'mimeType', f.mime_type, 'sizeBytes', f.size_bytes),
      private.can_read_member_case_object(f.bucket_id, f.object_name)
        or private.can_write_member_case_object(f.bucket_id, f.object_name)
    into target, allowed from public.member_case_files f
    where f.id = p_file_id and f.removal_requested_at is null and f.cleanup_requested_at is null;
  elsif p_kind = 'task' then
    select pg_catalog.jsonb_build_object('bucketId', f.bucket_id, 'objectName', f.object_name,
      'filename', f.filename, 'mimeType', f.mime_type, 'sizeBytes', f.size_bytes),
      private.can_read_chapter_task_object(f.bucket_id, f.object_name)
        or private.can_write_chapter_task_object(f.bucket_id, f.object_name)
    into target, allowed from public.chapter_task_files f
    where f.id = p_file_id and f.removal_requested_at is null and f.cleanup_requested_at is null;
  elsif p_kind = 'form' then
    select pg_catalog.jsonb_build_object('bucketId', f.bucket_id, 'objectName', f.object_name,
      'filename', f.filename, 'mimeType', f.mime_type, 'sizeBytes', f.size_bytes),
      private.can_read_member_form_object(f.bucket_id, f.object_name)
        or private.can_write_member_form_object(f.bucket_id, f.object_name)
    into target, allowed from public.member_form_files f
    where f.id = p_file_id and f.deletion_requested_at is null;
  elsif p_kind = 'knowledge' then
    select pg_catalog.jsonb_build_object('bucketId', 'organization-knowledge', 'objectName', f.storage_path,
      'filename', f.file_name, 'mimeType', f.mime_type, 'sizeBytes', f.byte_size, 'sha256', f.content_sha256),
      private.can_insert_organization_knowledge_object('organization-knowledge', f.storage_path)
        or private.can_read_organization_knowledge_object('organization-knowledge', f.storage_path)
    into target, allowed from public.organization_knowledge_files f
    where f.id = p_file_id and f.storage_kind = 'organization_storage';
  end if;
  -- Unknown, foreign, removed and unauthorized identities have one response.
  if target is null or allowed is distinct from true then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  -- Serialize an actor's quota before taking any Storage lock. All functions
  -- that touch both object and attempt rows lock Storage first, then attempt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private-upload:' || actor::text, 509));
  select * into object from storage.objects
  where bucket_id = target->>'bucketId' and name = target->>'objectName' for update;
  if private.private_upload_registration_expired(target->>'bucketId', target->>'objectName', pg_catalog.clock_timestamp()) then
    return pg_catalog.jsonb_build_object('uploadExpired', true);
  end if;
  if object.id is null then raise exception 'file unavailable' using errcode = '42501'; end if;
  -- Knowledge preparation reserves name/size/digest before MIME is recorded.
  -- The immutable Storage declaration is still only a claim: the inspector
  -- validates it against the filename and the actual downloaded bytes.
  if target->>'mimeType' is null then
    target := target || pg_catalog.jsonb_build_object('mimeType', object.metadata->>'mimetype');
  end if;
  if private.private_upload_is_current(object.bucket_id, object.name) then
    return pg_catalog.jsonb_build_object('fileId', p_file_id, 'current', true);
  end if;
  select * into attempt from private.private_upload_inspection_attempts a where a.object_id = object.id for update;
  if attempt.completed_at is null and attempt.expires_at > checked_at then
    return pg_catalog.jsonb_build_object('busy', true);
  end if;
  insert into private.private_upload_inspection_limits(user_id, hour_started, hour_count, day_started, day_count)
  values(actor, checked_at, 0, checked_at, 0) on conflict (user_id) do nothing;
  select * into quota from private.private_upload_inspection_limits where user_id = actor for update;
  if quota.hour_started <= checked_at - interval '1 hour' then quota.hour_started := checked_at; quota.hour_count := 0; end if;
  if quota.day_started <= checked_at - interval '24 hours' then quota.day_started := checked_at; quota.day_count := 0; end if;
  if quota.hour_count >= 20 or quota.day_count >= 100 then
    return pg_catalog.jsonb_build_object('rateLimited', true);
  end if;
  update private.private_upload_inspection_limits set hour_started = quota.hour_started, hour_count = quota.hour_count + 1,
    day_started = quota.day_started, day_count = quota.day_count + 1 where user_id = actor;
  insert into private.private_upload_inspection_attempts(object_id, id, object_version, bucket_id, object_name, actor_user_id, expires_at)
  values(object.id, attempt_id, object.version, object.bucket_id, object.name, actor, checked_at + interval '60 seconds')
  on conflict (object_id) do update set id = excluded.id, object_version = excluded.object_version,
    actor_user_id = excluded.actor_user_id, expires_at = excluded.expires_at, completed_at = null;
  return target || pg_catalog.jsonb_build_object('fileId', p_file_id, 'attemptId', attempt_id,
    'objectId', object.id, 'objectVersion', object.version, 'current', false);
end;
end;
$function$;

create or replace function private.private_upload_is_current(p_bucket_id text, p_object_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select ((select auth.uid()) is not null or (select auth.role()) = 'service_role') and exists (
    select 1 from private.private_upload_scans scan
    join storage.objects object on object.bucket_id = scan.bucket_id and object.name = scan.object_name
      and object.id = scan.object_id and object.version is not distinct from scan.object_version
    where scan.bucket_id = p_bucket_id and scan.object_name = p_object_name
      and not private.private_upload_registration_expired(p_bucket_id, p_object_name, pg_catalog.statement_timestamp())
      and scan.status = 'clean' and scan.deleted_at is null
      and scan.clean_until > pg_catalog.statement_timestamp()
      and private.private_upload_signature_is_current(
        scan.signature_version, scan.signature_updated_at, pg_catalog.statement_timestamp()
      )
  )
$function$;

create or replace function private.track_private_upload_object()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'UPDATE' then
    if old.bucket_id in ('case-files','chapter-task-files','member-form-files','organization-knowledge')
       or new.bucket_id in ('case-files','chapter-task-files','member-form-files','organization-knowledge') then
      if new.id is distinct from old.id or new.bucket_id is distinct from old.bucket_id
        or new.name is distinct from old.name or new.version is distinct from old.version
        or new.metadata is distinct from old.metadata then
        raise exception 'private upload objects are immutable' using errcode = '42501';
      end if;
    end if;
    return new;
  elsif tg_op = 'INSERT' then
    if private.private_upload_registration_expired(new.bucket_id, new.name, pg_catalog.clock_timestamp()) then
      raise exception 'private upload expired' using errcode = '22023', hint = 'private-upload-expired';
    end if;
    if new.bucket_id in ('case-files','chapter-task-files','member-form-files','organization-knowledge') then
      -- A duplicate tombstone is an error, including for service-role uploads.
      insert into private.private_upload_scans (bucket_id, object_name, object_id, object_version)
      values (new.bucket_id, new.name, new.id, new.version);
    end if;
    return new;
  else
    if old.bucket_id in ('case-files','chapter-task-files','member-form-files','organization-knowledge') then
      update private.private_upload_scans set status = 'deleted', deleted_at = pg_catalog.now(), clean_until = null
      where bucket_id = old.bucket_id and object_name = old.name and object_id = old.id;
    end if;
    return old;
  end if;
end
$function$;

create or replace function public.reconcile_chapter_task_files(
  p_max_orphan_objects integer default 500,
  p_expected_deleted_objects jsonb default '[]'::jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  object_cap integer := least(greatest(coalesce(p_max_orphan_objects, 0), 0), 500);
  expected_deleted_objects jsonb := coalesce(p_expected_deleted_objects, '[]'::jsonb);
  expected_objects_remaining jsonb := '[]'::jsonb;
  case_bucket_visible boolean;
  task_bucket_visible boolean;
  form_bucket_visible boolean;
  knowledge_bucket_visible boolean;
  case_stale bigint := 0;
  task_stale bigint := 0;
  case_claimed integer := 0;
  task_claimed integer := 0;
  case_removed integer := 0;
  task_removed integer := 0;
  case_removal_retired integer := 0;
  task_removal_retired integer := 0;
  removal_object_total bigint := 0;
  object_delete_total bigint := 0;
  orphan_total bigint := 0;
  object_deletes jsonb := '[]'::jsonb;
begin
  if pg_catalog.jsonb_typeof(expected_deleted_objects) <> 'array' then
    raise exception 'invalid expected deletion targets' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(expected_deleted_objects) > 500 then
    raise exception 'too many expected deletion targets' using errcode = '22023';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(expected_deleted_objects) target(value)
    where pg_catalog.jsonb_typeof(target.value) <> 'object'
      or coalesce(target.value ->> 'bucketId', '') not in (
        'case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      or coalesce(pg_catalog.length(target.value ->> 'objectName'), 0) not between 1 and 1024
  ) then
    raise exception 'invalid expected deletion target' using errcode = '22023';
  end if;

  delete from private.attachment_removal_receipts
  where deleted_at < now() - interval '30 days';

  select exists(select 1 from storage.buckets b where b.id = 'case-files') into case_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'chapter-task-files') into task_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'member-form-files') into form_bucket_visible;
  select exists(select 1 from storage.buckets b where b.id = 'organization-knowledge') into knowledge_bucket_visible;

  with expected as (
    select distinct
      target.value ->> 'bucketId' as bucket_id,
      target.value ->> 'objectName' as object_name
    from pg_catalog.jsonb_array_elements(expected_deleted_objects) target(value)
  ), remaining as (
    select expected.bucket_id, expected.object_name
    from expected
    where (expected.bucket_id = 'case-files' and not case_bucket_visible)
      or (expected.bucket_id = 'chapter-task-files' and not task_bucket_visible)
      or (expected.bucket_id = 'member-form-files' and not form_bucket_visible)
      or (expected.bucket_id = 'organization-knowledge' and not knowledge_bucket_visible)
      or exists (
        select 1
        from storage.objects o
        where o.bucket_id = expected.bucket_id
          and o.name = expected.object_name
      )
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'bucketId', remaining.bucket_id,
    'objectName', remaining.object_name
  ) order by remaining.bucket_id, remaining.object_name), '[]'::jsonb)
  into expected_objects_remaining
  from remaining;

  select count(*) into case_stale from public.member_case_files f
  where f.removal_requested_at is null
    and (
      f.cleanup_requested_at is not null
      or (f.created_at < now() - interval '24 hours' and (
        not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        or (f.confirmed_at is null and f.cleanup_requested_at is null and exists (
          select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name
            and o.created_at < now() - interval '1 hour'))
      ))
    );
  select count(*) into task_stale from public.chapter_task_files f
  where f.removal_requested_at is null
    and (
      f.cleanup_requested_at is not null
      or (f.created_at < now() - interval '24 hours' and (
        not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        or (f.confirmed_at is null and f.cleanup_requested_at is null and exists (
          select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name
            and o.created_at < now() - interval '1 hour'))
      ))
    );

  if case_bucket_visible then
    with claimed_case_candidates as (
      select f.id
      from public.member_case_files f
      join storage.objects o
        on o.bucket_id = f.bucket_id and o.name = f.object_name
      where f.confirmed_at is null and f.cleanup_requested_at is null
        and f.removal_requested_at is null
        and f.created_at < now() - interval '24 hours'
        and o.created_at < now() - interval '1 hour'
      order by f.created_at, f.id
      for update of f skip locked
      limit object_cap
    ), claimed_case_pending as (
      update public.member_case_files f
      set cleanup_requested_at = coalesce(f.cleanup_requested_at, now())
      from claimed_case_candidates candidate
      where f.id = candidate.id and f.confirmed_at is null
        and f.cleanup_requested_at is null
        and f.removal_requested_at is null
      returning f.id
    )
    select count(*) into case_claimed from claimed_case_pending;

    delete from public.member_case_files f
    where f.removal_requested_at is null
      and (
        f.cleanup_requested_at is not null
        or f.created_at < now() - interval '24 hours'
      )
      and not exists (select 1 from storage.objects o
        where o.bucket_id = f.bucket_id and o.name = f.object_name);
    get diagnostics case_removed = row_count;

    with retired_case_removal_candidates as (
      select f.id, f.removal_id, f.removal_requested_by
      from public.member_case_files f
      where f.removal_requested_at is not null
        and f.removal_id is not null
        and f.removal_requested_by is not null
        and f.removal_requested_at < now() - interval '15 minutes'
        and not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
      order by f.removal_requested_at, f.id
      for update of f skip locked
      limit 500
    ), recorded_case_removal_receipts as (
      insert into private.attachment_removal_receipts
        (file_kind, file_id, removal_id, requested_by)
      select 'member_case', candidate.id, candidate.removal_id, candidate.removal_requested_by
      from retired_case_removal_candidates candidate
      on conflict (file_kind, file_id, removal_id, requested_by) do update
        set deleted_at = excluded.deleted_at
      returning file_id
    ), retired_case_removals as (
      delete from public.member_case_files f
      using retired_case_removal_candidates candidate, recorded_case_removal_receipts receipt
      where f.id = candidate.id and receipt.file_id = candidate.id
      returning f.id
    )
    select count(*) into case_removal_retired from retired_case_removals;
  end if;
  if task_bucket_visible then
    with claimed_task_candidates as (
      select f.id
      from public.chapter_task_files f
      join storage.objects o
        on o.bucket_id = f.bucket_id and o.name = f.object_name
      where f.confirmed_at is null and f.cleanup_requested_at is null
        and f.removal_requested_at is null
        and f.created_at < now() - interval '24 hours'
        and o.created_at < now() - interval '1 hour'
      order by f.created_at, f.id
      for update of f skip locked
      limit greatest(object_cap - case_claimed, 0)
    ), claimed_task_pending as (
      update public.chapter_task_files f
      set cleanup_requested_at = coalesce(f.cleanup_requested_at, now())
      from claimed_task_candidates candidate
      where f.id = candidate.id and f.confirmed_at is null
        and f.cleanup_requested_at is null
        and f.removal_requested_at is null
      returning f.id
    )
    select count(*) into task_claimed from claimed_task_pending;

    delete from public.chapter_task_files f
    where f.archived_at is null and f.removal_requested_at is null
      and (
        f.cleanup_requested_at is not null
        or f.created_at < now() - interval '24 hours'
      )
      and not exists (select 1 from storage.objects o
        where o.bucket_id = f.bucket_id and o.name = f.object_name);
    get diagnostics task_removed = row_count;

    with retired_task_removal_candidates as (
      select f.id, f.removal_id, f.removal_requested_by
      from public.chapter_task_files f
      where f.removal_requested_at is not null
        and f.removal_id is not null
        and f.removal_requested_by is not null
        and f.removal_requested_at < now() - interval '15 minutes'
        and not exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
      order by f.removal_requested_at, f.id
      for update of f skip locked
      limit 500
    ), recorded_task_removal_receipts as (
      insert into private.attachment_removal_receipts
        (file_kind, file_id, removal_id, requested_by)
      select 'chapter_task', candidate.id, candidate.removal_id, candidate.removal_requested_by
      from retired_task_removal_candidates candidate
      on conflict (file_kind, file_id, removal_id, requested_by) do update
        set deleted_at = excluded.deleted_at
      returning file_id
    ), retired_task_removals as (
      delete from public.chapter_task_files f
      using retired_task_removal_candidates candidate, recorded_task_removal_receipts receipt
      where f.id = candidate.id and receipt.file_id = candidate.id
      returning f.task_id, f.chapter_id, f.removal_requested_by, f.filename
    ), removal_activity as (
      insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, from_value)
      select retired.task_id, retired.chapter_id, retired.removal_requested_by,
        'file_removed', retired.filename
      from retired_task_removals retired
      returning 1
    )
    select count(*) into task_removal_retired from retired_task_removals;
  end if;

  with candidates as (
    select o.bucket_id, o.name as object_name, o.created_at
    from storage.objects o
    where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      and (
        (o.created_at < now() - interval '1 hour' and (
          (o.bucket_id = 'case-files' and not exists (
            select 1 from public.member_case_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'chapter-task-files' and not exists (
            select 1 from public.chapter_task_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          -- Registration rows are written before an upload is admitted
          -- (member_form_files_storage_insert, the organization-knowledge
          -- insert policy), so an object an hour old with no row is an orphan.
          or (o.bucket_id = 'member-form-files' and not exists (
            select 1 from public.member_form_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'organization-knowledge' and not exists (
            select 1 from public.organization_knowledge_files f
            where f.storage_path = o.name and f.storage_path <> 'pending'))
        ))
        or (private.private_upload_registration_expired(o.bucket_id, o.name, now())
          and not exists (select 1 from private.private_upload_inspection_attempts a
            where a.object_id = o.id and a.completed_at is null and a.expires_at > now()))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < now() - interval '15 minutes'))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < now() - interval '15 minutes'))
      )
  )
  select count(*) into object_delete_total from candidates;

  select count(*) into removal_object_total
  from storage.objects o
  where (o.bucket_id = 'case-files' and exists (
      select 1 from public.member_case_files f
      where f.bucket_id = o.bucket_id and f.object_name = o.name
        and f.removal_requested_at is not null
        and f.removal_requested_at < now() - interval '15 minutes'))
    or (o.bucket_id = 'chapter-task-files' and exists (
      select 1 from public.chapter_task_files f
      where f.bucket_id = o.bucket_id and f.object_name = o.name
        and f.removal_requested_at is not null
        and f.removal_requested_at < now() - interval '15 minutes'));

  select count(*) into orphan_total
  from storage.objects o
  where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
    and o.created_at < now() - interval '1 hour'
    and (
      (o.bucket_id = 'case-files' and not exists (
        select 1 from public.member_case_files f
        where f.bucket_id = o.bucket_id and f.object_name = o.name))
      or (o.bucket_id = 'chapter-task-files' and not exists (
        select 1 from public.chapter_task_files f
        where f.bucket_id = o.bucket_id and f.object_name = o.name))
      or (o.bucket_id = 'member-form-files' and not exists (
        select 1 from public.member_form_files f
        where f.bucket_id = o.bucket_id and f.object_name = o.name))
      or (o.bucket_id = 'organization-knowledge' and not exists (
        select 1 from public.organization_knowledge_files f
        where f.storage_path = o.name and f.storage_path <> 'pending'))
    );

  with candidates as (
    select o.bucket_id, o.name as object_name, o.created_at
    from storage.objects o
    where o.bucket_id in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
      and (
        (o.created_at < now() - interval '1 hour' and (
          (o.bucket_id = 'case-files' and not exists (
            select 1 from public.member_case_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'chapter-task-files' and not exists (
            select 1 from public.chapter_task_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          -- Registration rows are written before an upload is admitted
          -- (member_form_files_storage_insert, the organization-knowledge
          -- insert policy), so an object an hour old with no row is an orphan.
          or (o.bucket_id = 'member-form-files' and not exists (
            select 1 from public.member_form_files f
            where f.bucket_id = o.bucket_id and f.object_name = o.name))
          or (o.bucket_id = 'organization-knowledge' and not exists (
            select 1 from public.organization_knowledge_files f
            where f.storage_path = o.name and f.storage_path <> 'pending'))
        ))
        or (private.private_upload_registration_expired(o.bucket_id, o.name, now())
          and not exists (select 1 from private.private_upload_inspection_attempts a
            where a.object_id = o.id and a.completed_at is null and a.expires_at > now()))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.confirmed_at is null and f.cleanup_requested_at is not null))
        or (o.bucket_id = 'case-files' and exists (
          select 1 from public.member_case_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < now() - interval '15 minutes'))
        or (o.bucket_id = 'chapter-task-files' and exists (
          select 1 from public.chapter_task_files f
          where f.bucket_id = o.bucket_id and f.object_name = o.name
            and f.removal_requested_at is not null
            and f.removal_requested_at < now() - interval '15 minutes'))
      )
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'bucketId', page.bucket_id, 'objectName', page.object_name
  ) order by page.created_at, page.bucket_id, page.object_name), '[]'::jsonb)
  into object_deletes
  from (
    select * from candidates
    order by created_at, bucket_id, object_name
    limit object_cap
  ) page;

  return pg_catalog.jsonb_build_object(
    'staleRowsRemoved', case_removed + task_removed,
    'pendingRowsClaimed', case_claimed + task_claimed,
    'removalRowsRetired', case_removal_retired + task_removal_retired,
    'removalObjectTotal', removal_object_total,
    'staleRowsSkippedBlind',
      (case when case_bucket_visible then 0 else case_stale end)
      + (case when task_bucket_visible then 0 else task_stale end),
    'objectDeletes', object_deletes,
    'expectedObjectsRemaining', expected_objects_remaining,
    'objectDeleteTotal', object_delete_total,
    'orphanObjects', '[]'::jsonb,
    'orphanTotal', orphan_total,
    'ranAt', now());
end;
end $$;

comment on function public.reconcile_chapter_task_files(integer,jsonb) is
  'Service-only two-pass cleanup of stale private file objects. Adds exact expired form and Knowledge byte targets after active inspection leases finish. Registration metadata stays readable for the expiry notice. Never deletes storage.objects in SQL.';

-- Refresh the existing lifecycle review receipts for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = md5(pg_get_functiondef(p.oid))
  from pg_proc p
 where p.oid in (
    'public.register_member_form_file(uuid,text,text,bigint)'::regprocedure,
    'public.confirm_member_form_file(uuid)'::regprocedure,
    'public.sensitive_form_upload_target(uuid)'::regprocedure,
    'public.get_form_filing_status(uuid)'::regprocedure,
    'public.prepare_steward_library_upload(text,bigint,text,text,text,text,uuid,text)'::regprocedure,
    'public.complete_steward_library_upload(uuid,uuid)'::regprocedure,
    'public.review_steward_library_file(uuid,text)'::regprocedure,
    'private.mi1_w2_project_knowledge_file(uuid)'::regprocedure,
    'public.authorize_private_upload_inspection(text,uuid)'::regprocedure,
    'private.private_upload_is_current(text,text)'::regprocedure,
    'private.track_private_upload_object()'::regprocedure,
    'public.reconcile_chapter_task_files(integer,jsonb)'::regprocedure
   )
   and reviewed.kind = 'function' and reviewed.table_name = ''
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')';

notify pgrst, 'reload schema';
commit;
