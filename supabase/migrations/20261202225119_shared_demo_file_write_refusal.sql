begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- #10335 part 2b. Prevent shared demo sessions from persisting files and imports.
-- A separate practice flow on web and native still gives the visitor feedback.
do $preflight$
declare predecessor record;
begin
  for predecessor in select * from (values
    ('public.accept_organization_form_document(text,text,text,text,integer,boolean)', 'e70c00fa82a152ff8e62e5b7511865ec'),
    ('public.authorize_google_drive_operation(text)', '4207dce0e0cc351041f656349e639324'),
    ('public.authorize_knowledge_ingest(uuid)', 'a6cb8325b9494876026f69b60ab7a2ee'),
    ('public.commit_member_operations_import(uuid,uuid)', '10539ae7fe7d82d0a29d939e084cf613'),
    ('public.complete_steward_library_upload(uuid,uuid)', '6fea3737f118ee21c952af264c167161'),
    ('public.import_chapter_seniority(text,jsonb,boolean)', 'a376ea93a133a567a013245ad783195b'),
    ('public.import_member_economics_items(jsonb,uuid,text)', '056f05374188cd021b03021550d562a0'),
    ('public.prepare_steward_library_upload(text,bigint,text,text,text,text,uuid,text)', '208126954b45788412a56a65f6805976'),
    ('public.stage_member_operations_import(text,text,jsonb,jsonb,uuid)', '37d9f0194ba8fffe6fe6bb79aa9d374f'),
    ('public.validate_member_operations_import(uuid,uuid)', 'eff5ca872e0669a69fc1d163894fbcef')
  ) as reviewed(signature, definition_md5) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(predecessor.signature)
    )) is distinct from predecessor.definition_md5 then
      raise exception 'unreviewed predecessor: %', predecessor.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.accept_organization_form_document(p_title text, p_form_key text, p_document_html text, p_source_sha256 text, p_cleared_field_count integer, p_attested boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
  clean_title text;
  clean_key text;
  digest text;
  next_version integer;
  new_row record;
begin
  -- Case-graph gate first, like every writer of an organization-linked table.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  caller := (select auth.uid());
  org := private.current_mobile_staff_organization();
  clean_title := pg_catalog.btrim(coalesce(p_title, ''));
  clean_key := nullif(pg_catalog.btrim(coalesce(p_form_key, '')), '');
  if caller is null or org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator and MFA required' using errcode = '42501';
  end if;
  if p_attested is not true then
    raise exception 'administrator attestation required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) not between 1 and 160 then
    raise exception 'title must be 1 to 160 characters' using errcode = '22023';
  end if;
  if clean_key is not null and clean_key !~ '^[a-z][a-z0-9_]{2,49}$' then
    raise exception 'invalid form key' using errcode = '22023';
  end if;
  if p_document_html is null or pg_catalog.octet_length(p_document_html) not between 1 and 4194304 then
    raise exception 'form document must be 1 byte to 4 MiB' using errcode = '22023';
  end if;
  if p_document_html !~* '<(input|textarea|select)[[:space:]/>]' then
    raise exception 'a fillable form needs at least one field' using errcode = '22023';
  end if;
  -- A completed form is a member's private data: never a template.
  if pg_catalog.strpos(p_document_html, 'data-ug-form-instance') > 0
    or pg_catalog.strpos(p_document_html, 'ug-saved-signatures') > 0 then
    raise exception 'a completed form cannot become a template' using errcode = '22023';
  end if;
  if p_source_sha256 is not null and p_source_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid source digest' using errcode = '22023';
  end if;
  if p_cleared_field_count is null or p_cleared_field_count not between 0 and 100000 then
    raise exception 'invalid cleared field count' using errcode = '22023';
  end if;

  digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_document_html, 'UTF8')), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-form-document-' || org::text || '-' || pg_catalog.lower(clean_title), 509));
  select coalesce(max(d.version), 0) + 1 into next_version
    from private.organization_form_documents d
    where d.organization_id = org and pg_catalog.lower(d.title) = pg_catalog.lower(clean_title);

  update private.organization_form_documents d
    set active = false, retired_at = pg_catalog.now()
    where d.organization_id = org and pg_catalog.lower(d.title) = pg_catalog.lower(clean_title) and d.active;

  insert into private.organization_form_documents
    (organization_id, title, form_key, document_html, document_sha256, source_sha256, cleared_field_count, version)
  values
    (org, clean_title, clean_key, p_document_html, digest, p_source_sha256, p_cleared_field_count, next_version)
  returning id, version, document_sha256 into new_row;

  return pg_catalog.jsonb_build_object('id', new_row.id, 'version', new_row.version,
    'documentSha256', new_row.document_sha256);
end;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_google_drive_operation(p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_action = 'upload' and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  org uuid := private.mi1_w2_selected_organization();
  actor uuid := (select auth.uid());
  integration public.organization_integrations%rowtype;
  recent_count integer;
  hourly_limit integer;
begin
  if not private.mfa_satisfied()
     or p_action not in ('list', 'upload', 'download')
     or not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into integration from public.organization_integrations
  where organization_id = org and provider = 'google_drive'
    and status = 'connected' and credential_ref is not null;
  if not found then raise exception 'google drive is not connected' using errcode = '55000'; end if;
  hourly_limit := case when p_action = 'list' then 240 else 60 end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'authorize_google_drive_operation:' || org::text || ':' || actor::text || ':' || p_action, 509
  ));
  select pg_catalog.count(*) into recent_count
  from public.organization_audit_events event
  where event.organization_id = org
    and event.actor_user_id = actor
    and event.event_type = 'google_drive_operation_authorized'
    and event.metadata ->> 'action' = p_action
    and event.created_at >= pg_catalog.now() - interval '1 hour';
  if recent_count >= hourly_limit then
    return pg_catalog.jsonb_build_object('rateLimited', true, 'action', p_action);
  end if;
  perform private.mi1_w2_write_audit(org, 'google_drive_operation_authorized', pg_catalog.jsonb_build_object(
    'organizationId', org, 'provider', 'google_drive', 'action', p_action
  ));
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'rootFolderId', integration.default_settings ->> 'rootFolderId',
    'action', p_action, 'rateLimited', false
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_knowledge_ingest(p_source_id uuid)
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
  org uuid := private.mi1_w2_selected_organization();
  actor uuid := (select auth.uid());
  source public.organization_knowledge_sources%rowtype;
  file public.organization_knowledge_files%rowtype;
  recent_count integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  select * into source from public.organization_knowledge_sources row
  where row.id = p_source_id and row.organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into file from public.organization_knowledge_files row
  where row.id = source.file_id and row.organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if not private.has_organization_role(org, array['advisor', 'admin', 'vp'])
     and not (
       file.created_by = actor
       and file.review_status = 'pending_scan' and file.index_status = 'pending'
     ) then raise exception 'not authorized' using errcode = '42501'; end if;
  if file.category = 'contract' and (
    file.chapter_id is null
    or not exists (
      select 1 from public.chapters chapter
      where chapter.id = file.chapter_id and chapter.organization_id = org
    )
  ) then raise exception 'active organization chapter required for contract ingestion' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'authorize_knowledge_ingest:' || org::text || ':' || actor::text, 509
  ));
  select pg_catalog.count(*) into recent_count
  from public.organization_audit_events event
  where event.organization_id = org
    and event.actor_user_id = actor
    and event.event_type = 'knowledge_ingest_authorized'
    and event.created_at >= pg_catalog.now() - interval '1 hour';
  if recent_count >= 20 then
    return pg_catalog.jsonb_build_object('rateLimited', true);
  end if;
  if file.storage_kind = 'organization_storage'
     and not private.private_upload_is_current('organization-knowledge', file.storage_path) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  perform private.mi1_w2_write_audit(org, 'knowledge_ingest_authorized', pg_catalog.jsonb_build_object(
    'organizationId', org, 'fileId', file.id, 'sourceId', source.id, 'action', 'ingest'
  ));
  return pg_catalog.jsonb_build_object(
    'organizationId', org, 'sourceId', source.id, 'fileId', file.id,
    'bucketId', 'organization-knowledge', 'objectName', file.storage_path,
    'fileName', file.file_name, 'mimeType', file.mime_type,
    'byteSize', file.byte_size, 'contentSha256', file.content_sha256,
    'category', file.category, 'chapterId', file.chapter_id,
    'actorUserId', actor, 'rateLimited', false
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.commit_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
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
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  imported integer := 0;
  row_item public.organization_import_rows%rowtype;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
  validation_result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state <> 'validated' then raise exception 'batch must be validated' using errcode = '55000'; end if;
  validation_result := public.validate_member_operations_import(batch.id, extensions.gen_random_uuid());
  select * into batch from public.organization_import_batches
  where id = p_batch_id and organization_id = org for update;
  if batch.error_count > 0 or exists (select 1 from public.organization_import_rows row
    where row.batch_id = batch.id and row.organization_id = org
      and pg_catalog.jsonb_array_length(row.validation_errors) > 0) then
    result := validation_result || pg_catalog.jsonb_build_object(
      'state', 'validated', 'committed', false, 'reason', 'revalidation_failed'
    );
    perform private.member_operations_store_receipt(
      org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
    );
    return result;
  end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number for update
  loop
    if batch.kind = 'member' then
      insert into public.organization_member_operational_profiles as existing_profile (
        organization_id, member_user_id, member_number, job_title, department, work_location,
        hire_date, membership_class, preferred_language, administrative_notes, updated_by
      ) values (
        org, (row_item.normalized_data ->> '_resolved_member_id')::uuid,
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'job_title'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'department'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'work_location'), ''),
        private.regional_import_date(row_item.normalized_data ->> 'hire_date', batch.regional_date_order),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'membership_class'), ''),
        nullif(row_item.normalized_data ->> 'preferred_language', ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'administrative_notes'), ''),
        (select auth.uid())
      ) on conflict (organization_id, member_user_id) do update
        set member_number = case when row_item.normalized_data ? 'member_number'
              then excluded.member_number else existing_profile.member_number end,
            job_title = case when row_item.normalized_data ? 'job_title'
              then excluded.job_title else existing_profile.job_title end,
            department = case when row_item.normalized_data ? 'department'
              then excluded.department else existing_profile.department end,
            work_location = case when row_item.normalized_data ? 'work_location'
              then excluded.work_location else existing_profile.work_location end,
            hire_date = coalesce(excluded.hire_date, existing_profile.hire_date),
            membership_class = case when row_item.normalized_data ? 'membership_class'
              then excluded.membership_class else existing_profile.membership_class end,
            preferred_language = case when row_item.normalized_data ? 'preferred_language'
              then excluded.preferred_language else existing_profile.preferred_language end,
            administrative_notes = case when row_item.normalized_data ? 'administrative_notes'
              then excluded.administrative_notes else existing_profile.administrative_notes end,
            version = existing_profile.version + 1,
            updated_by = excluded.updated_by, updated_at = pg_catalog.now();
    else
      insert into public.member_cases (
        user_id, organization_id, chapter_id, reference, title, deadline, case_type, articles, step, status
      ) values (
        (row_item.normalized_data ->> '_resolved_member_id')::uuid, org,
        row_item.normalized_data ->> 'chapter_id', pg_catalog.btrim(row_item.normalized_data ->> 'reference'),
        pg_catalog.btrim(row_item.normalized_data ->> 'title'), nullif(row_item.normalized_data ->> 'deadline', '')::date,
        'Other', coalesce(row_item.normalized_data ->> 'articles', ''), 'Intake', 'active'
      );
    end if;
    imported := imported + 1;
  end loop;
  update public.organization_import_batches set state = 'committed', committed_at = pg_catalog.now() where id = batch.id;
  perform private.mi1_w2_write_audit(org, 'member_operations_import_committed', pg_catalog.jsonb_build_object(
    'organizationId', org, 'batchId', batch.id, 'kind', batch.kind, 'count', imported
  ));
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'committed', 'importedCount', imported
  );
  perform private.member_operations_store_receipt(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
  );
  perform private.learning_casework_journal('case_operations_import', null, true);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_steward_library_upload(p_upload_id uuid, p_idempotency_key uuid)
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

CREATE OR REPLACE FUNCTION public.import_chapter_seniority(p_chapter_id text, p_rows jsonb, p_apply boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if p_apply is true and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'between 1 and 500 rows are required' using errcode = '22023', detail = 'seniority_import_size';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
), source as (
    select item.ordinality::integer as row_number,
      pg_catalog.lower(pg_catalog.btrim(coalesce(item.value ->> 'email', ''))) as email,
      coalesce(item.value ->> 'seniorityDate', '') as raw_date,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'classification', '')), 120), '') as classification,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'tieBreakNote', '')), 300), '') as tie_break_note
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  ), dated as (
    select source.*, private.regional_import_date(source.raw_date, o.regional_date_order) as seniority_date
    from source
    join public.chapters c on c.id = p_chapter_id
    join public.organizations o on o.id = c.organization_id
  ), members as (
    -- Active members of this chapter of its organization, by sign-in email.
    select account.id, pg_catalog.lower(account.email) as email, profile.full_name
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    join auth.users account on account.id = membership.user_id
    join public.member_profiles profile on profile.id = membership.user_id
    where membership.chapter_id = p_chapter_id
      and membership.status = 'active'
      and account.id in (select user_id from permitted_members)
  ), matched as (
    select dated.*, members.id as user_id, members.full_name as name,
      pg_catalog.row_number() over (partition by members.id order by dated.row_number) as copy
    from dated
    left join members on members.email = dated.email and dated.email <> ''
  ), judged as (
    select matched.*,
      case
        when matched.seniority_date is null then 'invalid_date'
        when matched.user_id is null then 'no_member'
        when matched.copy > 1 then 'duplicate'
        else 'ready'
      end as outcome
    from matched
  ), saved as (
    insert into private.chapter_seniority_entries as e
      (organization_id, chapter_id, user_id, seniority_date, classification, tie_break_note)
    select chapter.organization_id, chapter.id, judged.user_id, judged.seniority_date, judged.classification, judged.tie_break_note
    from judged
    join public.chapters chapter on chapter.id = p_chapter_id
    where coalesce(p_apply, false) and judged.outcome = 'ready'
    on conflict (chapter_id, user_id) do update set
      seniority_date = excluded.seniority_date,
      classification = excluded.classification,
      tie_break_note = excluded.tie_break_note,
      updated_at = pg_catalog.now()
    returning 1
  )
  select pg_catalog.jsonb_build_object(
    'applied', coalesce(p_apply, false),
    'saved', (select pg_catalog.count(*)::integer from saved),
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'row', judged.row_number,
      'outcome', judged.outcome,
      'userId', case when judged.outcome in ('ready', 'duplicate') then judged.user_id end,
      'name', case when judged.outcome in ('ready', 'duplicate') then judged.name end,
      'seniorityDate', judged.seniority_date,
      'classification', judged.classification
    ) order by judged.row_number) from judged), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_member_economics_items(p_bundle jsonb, p_expected_organization_id uuid, p_currency text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  item jsonb;
  missing text;
  imported integer;
  previous text;
  saved text;
  outcomes jsonb;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  -- Each call names the organization the page rendered, so a batch sent after
  -- the session switched account or organization is refused, not re-scoped.
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle) is distinct from 'object'
     or p_bundle ->> 'format' is distinct from 'union-ground.member-economics/1'
     or pg_catalog.jsonb_typeof(p_bundle -> 'items') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'items') not between 1 and 200 then
    raise exception 'invalid member economics bundle' using errcode = '22023';
  end if;
  -- #11327: the bundle's amounts are in this currency, whole minor units.
  perform private.money_currency_require(org, p_currency);
  if pg_catalog.jsonb_path_exists(p_bundle, '$.items[*].payload.plans[*].grades[*].steps[*].biweekly_cents ? (@ != @.floor())') then
    raise exception 'invalid member economics bundle' using errcode = '22023';
  end if;
  imported := 0;
  outcomes := '[]'::jsonb;
  for item in select e.value from pg_catalog.jsonb_array_elements(p_bundle -> 'items') e loop
    if pg_catalog.jsonb_typeof(item -> 'provenance') is distinct from 'object'
       or pg_catalog.jsonb_typeof(item -> 'payload') is distinct from 'object'
       or pg_catalog.jsonb_typeof(item -> 'source_records') is distinct from 'array'
       or pg_catalog.jsonb_typeof(coalesce(item -> 'provenance' -> 'derived_from', '[]'::jsonb)) is distinct from 'array' then
      raise exception 'invalid member economics item' using errcode = '22023';
    end if;
    if not private.member_economics_record_complete(item -> 'provenance')
       or exists (
         select 1 from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          where not private.member_economics_record_complete(s.record)
       ) then
      raise exception 'member economics item carries an incomplete provenance record' using errcode = '22023';
    end if;
    if not private.member_economics_payload_valid(item ->> 'kind', item -> 'payload') then
      raise exception 'member economics item payload is not renderable or shows a cell under five people' using errcode = '22023';
    end if;
    -- Fail closed: every prov- id the item, its payload or any carried record
    -- cites must travel with it, so the whole chain resolves, not one level.
    select r.reference into missing
      from (
        select d.reference
          from pg_catalog.jsonb_array_elements_text(coalesce(item -> 'provenance' -> 'derived_from', '[]'::jsonb)) d(reference)
        union all
        select d.reference
          from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          cross join lateral pg_catalog.jsonb_array_elements_text(coalesce(s.record -> 'derived_from', '[]'::jsonb)) d(reference)
        union all
        select v #>> '{}'
          from pg_catalog.jsonb_path_query(item -> 'payload', 'lax $.**.provenance_id') v
        union all
        select v #>> '{}'
          from pg_catalog.jsonb_path_query(item -> 'payload', 'lax $.**.derived_from[*]') v
      ) r(reference)
     where r.reference like 'prov-%'
       and r.reference is distinct from item -> 'provenance' ->> 'provenance_id'
       and not exists (
         select 1 from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          where s.record ->> 'provenance_id' = r.reference
       )
     limit 1;
    if missing is not null then
      raise exception 'member economics item cites an input without its source record' using errcode = '22023';
    end if;
    -- The stored status before this write, so the caller learns which
    -- published items this import withdrew.
    select i.status into previous
      from private.content_member_economics_items i
     where i.organization_id = org and i.kind = item ->> 'kind' and i.item_key = item ->> 'item_key'
     for update;
    insert into private.content_member_economics_items as t (
      organization_id, kind, item_key, chapter_code, audience, as_of, payload, source_records, provenance
    ) values (
      org, item ->> 'kind', item ->> 'item_key', nullif(item ->> 'chapter_code', ''), item ->> 'audience',
      (item ->> 'as_of')::date, item -> 'payload', item -> 'source_records', item -> 'provenance'
    )
    on conflict (organization_id, kind, item_key) do update
      set chapter_code = excluded.chapter_code,
          audience = excluded.audience,
          as_of = excluded.as_of,
          payload = excluded.payload,
          source_records = excluded.source_records,
          provenance = excluded.provenance,
          imported_at = pg_catalog.now(),
          -- Only a byte-identical re-import keeps its status; any change to
          -- what members would see, or to its sources, returns it to draft.
          status = case
            when (t.chapter_code, t.audience, t.as_of, t.payload, t.source_records, t.provenance)
                 is not distinct from
                 (excluded.chapter_code, excluded.audience, excluded.as_of, excluded.payload, excluded.source_records, excluded.provenance)
              then t.status
            else 'draft'
          end,
          status_changed_at = case
            when (t.chapter_code, t.audience, t.as_of, t.payload, t.source_records, t.provenance)
                 is not distinct from
                 (excluded.chapter_code, excluded.audience, excluded.as_of, excluded.payload, excluded.source_records, excluded.provenance)
              then t.status_changed_at
            else pg_catalog.now()
          end
    returning t.status into saved;
    imported := imported + 1;
    outcomes := outcomes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', item ->> 'kind', 'itemKey', item ->> 'item_key', 'status', saved,
      'returnedToDraft', previous is not distinct from 'published' and saved = 'draft'
    ));
  end loop;
  perform private.mi1_w2_write_audit(org, 'member_economics_items_imported', pg_catalog.jsonb_build_object(
    'organizationId', org, 'entityType', 'member_economics_bundle', 'action', 'import', 'status', 'draft'
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'organizationId', org, 'imported', imported, 'items', outcomes);
end;
$function$;

CREATE OR REPLACE FUNCTION public.prepare_steward_library_upload(p_file_name text, p_byte_size bigint, p_content_sha256 text, p_title text, p_summary text, p_category text, p_idempotency_key uuid, p_chapter_id text DEFAULT NULL::text)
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

CREATE OR REPLACE FUNCTION public.stage_member_operations_import(p_kind text, p_filename text, p_mapping jsonb, p_rows jsonb, p_idempotency_key uuid)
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
  org uuid := private.require_member_operations_admin();
  created_batch_id uuid;
  request_payload jsonb;
  prior jsonb;
  result jsonb;
  allowed_fields text[];
begin
  if p_idempotency_key is null or p_kind not in ('member','grievance')
     or pg_catalog.jsonb_typeof(p_mapping) <> 'object'
     or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_mapping)) > 64
     or pg_catalog.octet_length(pg_catalog.convert_to(p_mapping::text, 'UTF8')) > 65536
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_mapping) key
       where pg_catalog.char_length(key) > 200)
     or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) < 1
     or pg_catalog.jsonb_array_length(p_rows) > 500
     or pg_catalog.octet_length(pg_catalog.convert_to(p_rows::text, 'UTF8')) > 2097152
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_filename, ''))) not between 1 and 240 then
    raise exception 'import kind must be member or grievance and contain 1 to 500 rows' using errcode = '22023';
  end if;
  allowed_fields := case when p_kind = 'member' then array[
    'member_id','email','member_number','job_title','department','work_location',
    'hire_date','membership_class','preferred_language','administrative_notes'
  ] else array[
    'member_id','member_email','chapter_id','reference','title','deadline','articles'
  ] end;
  if exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value <> '' and mapped.value <> all(allowed_fields)
    ) or (
      select pg_catalog.count(*) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) <> (
      select pg_catalog.count(distinct mapped.value) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) or not exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value in ('member_id', case when p_kind = 'member' then 'email' else 'member_email' end)
    ) or (p_kind = 'grievance' and exists (
      select required.field from pg_catalog.unnest(array['chapter_id','reference','title']) required(field)
      where not exists (select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value = required.field)
    )) then
    raise exception 'import mapping is incomplete, duplicated, or unsupported' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) item(value)
       where pg_catalog.jsonb_typeof(item.value) <> 'object')
     or (select pg_catalog.count(*)
      from pg_catalog.jsonb_array_elements(p_rows) item(value)
      cross join lateral pg_catalog.jsonb_object_keys(case
        when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end)) > 10000
     or exists (
       select 1
       from pg_catalog.jsonb_array_elements(p_rows) item(value)
       cross join lateral pg_catalog.jsonb_each(case
         when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end) cell
       where cell.key <> all(allowed_fields)
          or pg_catalog.jsonb_typeof(cell.value) not in ('string','null')
          or pg_catalog.char_length(coalesce(cell.value #>> '{}', '')) > 10000
     ) then
    raise exception 'import rows exceed the bounded allowlist' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'kind', p_kind,
    'filename', pg_catalog.btrim(p_filename),
    'mapping', p_mapping,
    'rowCount', pg_catalog.jsonb_array_length(p_rows),
    'rowsSha256', pg_catalog.encode(extensions.digest(p_rows::text, 'sha256'), 'hex')
  );
  prior := private.member_operations_replay(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  insert into public.organization_import_batches (
    organization_id, kind, filename, mapping, row_count, created_by, regional_date_order
  ) values (org, p_kind, pg_catalog.btrim(p_filename), p_mapping, pg_catalog.jsonb_array_length(p_rows), (select auth.uid()),
    (select o.regional_date_order from public.organizations as o where o.id = org))
  returning id into created_batch_id;
  insert into public.organization_import_rows (organization_id, batch_id, row_number, normalized_data)
  select org, created_batch_id, item.ordinality::integer, item.value
  from pg_catalog.jsonb_array_elements(p_rows) with ordinality item(value, ordinality)
  where pg_catalog.jsonb_typeof(item.value) = 'object'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item.value)) <= 64;
  if (select pg_catalog.count(*) from public.organization_import_rows row where row.batch_id = created_batch_id)
     <> pg_catalog.jsonb_array_length(p_rows) then
    raise exception 'every import row must be a bounded object' using errcode = '22023';
  end if;
  result := pg_catalog.jsonb_build_object(
    'id', created_batch_id, 'state', 'uploaded', 'rowCount', pg_catalog.jsonb_array_length(p_rows)
  );
  perform private.member_operations_store_receipt(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.validate_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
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
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  row_item public.organization_import_rows%rowtype;
  errors jsonb;
  member_id uuid;
  raw_member_id text;
  raw_hire_date text;
  raw_deadline text;
  valid_rows integer;
  invalid_rows integer;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state in ('committed','discarded') then raise exception 'batch is not editable' using errcode = '55000'; end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number
  loop
    errors := '[]'::jsonb;
    member_id := null;
    raw_member_id := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_id', '')), '');
    if raw_member_id is not null then
      if raw_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        member_id := raw_member_id::uuid;
      else
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','member_id','code','invalid_uuid','message','Member ID must be a UUID'
        ));
      end if;
    end if;
    if member_id is null and coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email') is not null then
      select membership.user_id into member_id
      from public.organization_memberships membership join auth.users user_row on user_row.id = membership.user_id
      where membership.organization_id = org and membership.status = 'active'
        and pg_catalog.lower(user_row.email) = pg_catalog.lower(coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email'))
      limit 1;
    end if;
    if member_id is null or not exists (select 1 from public.organization_memberships membership
      where membership.organization_id = org and membership.user_id = member_id and membership.status = 'active') then
      -- A supplied id outside this organization is an unresolved member.
      -- Do not use it for chapter, case-reference or stored resolution lookups.
      member_id := null;
      errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member','code','member_not_found','message','Existing active member not found'));
    end if;
    if batch.kind = 'member' then
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'member_number', '')) > 80 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','too_long','message','Member number is limited to 80 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'job_title', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','job_title','code','too_long','message','Job title is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'department', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','department','code','too_long','message','Department is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'work_location', '')) > 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','work_location','code','too_long','message','Work location is limited to 200 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'membership_class', '')) > 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','membership_class','code','too_long','message','Membership classification is limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'administrative_notes', '')) > 4000 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','administrative_notes','code','too_long','message','Administrative notes are limited to 4,000 characters'));
      end if;
      if nullif(row_item.normalized_data ->> 'preferred_language', '') is not null
         and row_item.normalized_data ->> 'preferred_language' not in ('en','es') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','preferred_language','code','invalid_language','message','Preferred language must be en or es'));
      end if;
      -- Keep an empty cell's legacy meaning. A supplied nonempty value must parse.
      raw_hire_date := nullif(row_item.normalized_data ->> 'hire_date', '');
      if raw_hire_date is not null and private.regional_import_date(raw_hire_date, batch.regional_date_order) is null then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','hire_date','code','ambiguous_or_invalid_date','message','Use an unambiguous hire date or YYYY-MM-DD'));
      end if;
      if nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_number', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'member_number'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        ) or exists (
          select 1 from public.organization_member_operational_profiles profile
          where profile.organization_id = org and profile.member_user_id is distinct from member_id
            and pg_catalog.lower(profile.member_number) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','duplicate','message','Member number must be unique'));
      end if;
    else
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'title', ''))) not between 1 and 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','title','code','invalid_title','message','Title is required and limited to 200 characters'));
      end if;
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', ''))) not between 1 and 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','invalid_reference','message','Reference is required and limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'articles', '')) > 500 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','articles','code','too_long','message','Articles are limited to 500 characters'));
      end if;
      if not exists (select 1 from public.chapters chapter where chapter.id = row_item.normalized_data ->> 'chapter_id' and chapter.organization_id = org) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','chapter_id','code','chapter_not_found','message','Chapter not found'));
      end if;
      if member_id is not null and not exists (
        select 1
        from public.member_profiles profile
        where profile.id = member_id
          and profile.chapter_id = row_item.normalized_data ->> 'chapter_id'
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','chapter_id','code','case_owner_chapter_mismatch',
          'message','Grievance chapter must match the member case-owning chapter'
        ));
      end if;
      raw_deadline := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'deadline', '')), '');
      if raw_deadline is not null then
        begin
          perform raw_deadline::date;
          -- fixed-zone: retain the grievance import range while changing roster hire date parsing.
          if raw_deadline::date < private.local_day(private.record_time_zone(org, null, null)) - 3650 or raw_deadline::date > private.local_day(private.record_time_zone(org, null, null)) + 3650 then
            errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','out_of_range','message','Deadline must be within 10 years'));
          end if;
        exception when others then
          errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','invalid_date','message','Deadline must be a valid date'));
        end;
      end if;
      if member_id is not null and nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and duplicate_row.normalized_data ->> '_resolved_member_id' = member_id::text
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'reference'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        ) or exists (
          select 1 from public.member_cases existing_case
          where existing_case.user_id = member_id
            and pg_catalog.lower(existing_case.reference) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','duplicate','message','Reference already exists for this member'));
      end if;
    end if;
    update public.organization_import_rows set normalized_data = normalized_data || pg_catalog.jsonb_build_object('_resolved_member_id', member_id),
      validation_errors = errors where batch_id = batch.id and row_number = row_item.row_number;
  end loop;
  select pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) = 0),
    pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) > 0)
  into valid_rows, invalid_rows from public.organization_import_rows row where row.batch_id = batch.id;
  update public.organization_import_batches set state = 'validated', valid_count = valid_rows, error_count = invalid_rows,
    validated_at = pg_catalog.now() where id = batch.id;
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'validated', 'validCount', valid_rows, 'errorCount', invalid_rows
  );
  perform private.member_operations_store_receipt(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

-- Storage writes require both the existing bucket authorization and this guard.
-- Reads and deletes keep their existing policies. The seed uses service_role.
-- These authenticated policies prevent shared demo sessions from uploading,
-- overwriting, or moving files in the private attachment buckets, even if an
-- upload was staged earlier. Ordinary members still need the existing grants.
-- The hosted migration role can create Storage policies, but only the vendor
-- table owner can COMMENT ON POLICY (see 20260928140000 for SQLSTATE 42501).
-- This migration's policy-comment exception keeps the rationale here without
-- changing ownership or privileges.
create function private.shared_demo_file_storage_write_allowed()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select not private.is_shared_demo_persona_user((select auth.uid()));
$function$;
revoke all on function private.shared_demo_file_storage_write_allowed() from public, anon, authenticated, service_role;
grant execute on function private.shared_demo_file_storage_write_allowed() to authenticated;

create policy shared_demo_file_storage_insert on storage.objects as restrictive
for insert to authenticated with check (
  bucket_id not in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
  or (select private.shared_demo_file_storage_write_allowed())
);

create policy shared_demo_file_storage_update on storage.objects as restrictive
for update to authenticated using (
  bucket_id not in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
  or (select private.shared_demo_file_storage_write_allowed())
) with check (
  bucket_id not in ('case-files', 'chapter-task-files', 'member-form-files', 'organization-knowledge')
  or (select private.shared_demo_file_storage_write_allowed())
);

commit;
