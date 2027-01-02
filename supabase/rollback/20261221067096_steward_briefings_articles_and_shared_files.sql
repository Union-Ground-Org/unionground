-- Rollback for supabase/migrations/20261221067096_steward_briefings_articles_and_shared_files.sql (#15805).
-- It returns the seven functions to their former bodies and removes the five new
-- ones and the mark. A chapter Steward is then refused again by "Brief this
-- thread", "Prepare task" and a correction to an imported article, and reads no
-- Steward file. Which files were marked is lost; the audit log keeps who marked
-- what. No file and no other row is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.propose_compass_workspace_action(text,text,text)', '729bb2169de459a39698da2231979eb9'),
    ('private.record_knowledge_workflow_provenance(uuid,uuid,integer,boolean,boolean)', 'd9ecb809ffe14efca733f93c42080c1e'),
    ('public.review_steward_library_file(uuid,text)', '877baadec2b5fee2e9ee8ecb5cdda7ae'),
    ('private.mi1_w2_project_knowledge_file(uuid)', 'b47b3db7d96502341b647cbfcd92b1d3'),
    ('private.mi1_w2_download_knowledge_file(uuid,boolean)', 'b4587d3699d3e0d25df96060ca949b6f'),
    ('public.get_knowledge_file_storage_target(uuid,uuid,text)', 'e9bd964c3b8ca72c3592ac3af5224f01'),
    ('private.can_read_organization_knowledge_object(text,text)', '243a951769c83f537033f090926de0e0')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'steward gate function changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.propose_compass_workspace_action(p_source_kind text, p_source_id text, p_title text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  org uuid;
  actor uuid;
  created public.compass_workspace_actions%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  org := private.engagement_selected_organization();
  actor := (select auth.uid());
  perform private.engagement_require_staff(org);
  if p_source_kind not in ('message', 'broadcast', 'notification', 'survey', 'case') then
    raise exception 'invalid action source' using errcode = '22023';
  end if;
  if p_source_kind = 'message' then
    perform private.lock_message_lifecycle();
    if not exists (select 1 from public.member_messages m
      where m.id::text = p_source_id and m.redacted_at is null and m.learning_removal_held_at is null
        and private.engagement_can_read_message_target('private', m.conversation_id)) then
      raise exception 'not found' using errcode = 'P0002';
    end if;
  end if;
  insert into public.compass_workspace_actions (
    organization_id, actor_user_id, action_kind, source_kind, source_id, title
  ) values (
    org, actor, 'create_task', p_source_kind,
    pg_catalog.btrim(coalesce(p_source_id, '')),
    case when p_source_kind = 'message' then 'Follow up on member message'
      else pg_catalog.btrim(coalesce(p_title, '')) end
  ) returning * into created;
  return pg_catalog.jsonb_build_object(
    'id', created.id, 'actionKind', created.action_kind,
    'sourceKind', created.source_kind, 'sourceId', created.source_id,
    'title', created.title, 'state', created.state
  );
end;
$function$;

create or replace function private.record_knowledge_workflow_provenance(
  p_source_id uuid, p_article_id uuid, p_article_version integer, p_manual_correction boolean, p_review boolean
) returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare
  org uuid;
  actor uuid;
  source public.organization_knowledge_sources%rowtype;
  previous public.organization_knowledge_conversions%rowtype;
  current_id uuid;
  next_attempt integer;
  digest text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  org := private.mi1_w2_selected_organization();
  actor := (select auth.uid());
  if actor is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['steward','coordinator','advisor','admin','vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into source from public.organization_knowledge_sources
  where id = p_source_id and organization_id = org for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into previous from public.organization_knowledge_conversions
  where source_id = source.id order by attempt desc limit 1;
  if not found then return; end if;
  if not private.knowledge_source_object_verdict_locked(org, source.id) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  select content_sha256 into digest from public.organization_knowledge_files where id = source.file_id;
  if previous.outcome <> 'succeeded' or previous.source_sha256 is distinct from digest then
    raise exception 'conversion is not current for this source' using errcode = '42501';
  end if;
  next_attempt := previous.attempt + 1;
  select * into previous from public.organization_knowledge_conversions
  where source_id = source.id
    and (change_kind <> 'manual-correction' or corrected_article_id = p_article_id)
  order by attempt desc limit 1;
  if not found then raise exception 'conversion binding is unavailable' using errcode = '42501'; end if;
  current_id := previous.id;
  if p_manual_correction then
    if not exists (select 1 from public.member_kb_articles
      where id = p_article_id and version = p_article_version
        and knowledge_source_id = source.id and content_origin = 'derived') then
      raise exception 'correction is not bound to this article version' using errcode = '42501';
    end if;
    insert into public.organization_knowledge_conversions (
      organization_id, source_id, file_id, attempt, source_sha256, source_byte_size,
      source_format, converter_name, converter_version, pipeline_version,
      outcome, change_kind, conversion_metadata, parent_conversion_id,
      corrected_article_id, corrected_article_version, corrected_by
    ) values (
      org, source.id, source.file_id, next_attempt, previous.source_sha256,
      previous.source_byte_size, previous.source_format, previous.converter_name,
      previous.converter_version, previous.pipeline_version, 'succeeded',
      'manual-correction', '{}'::jsonb, previous.id, p_article_id, p_article_version, actor
    ) returning id into current_id;
  end if;
  if p_review and (p_manual_correction or previous.conversion_reviewed_at is null) then
    perform public.review_knowledge_conversion(org, current_id);
  end if;
end;
$function$;

create or replace function public.review_steward_library_file(p_file_id uuid, p_decision text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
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
returns jsonb language sql stable security definer set search_path = ''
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

create or replace function private.mi1_w2_download_knowledge_file(p_file_id uuid, p_catalog_only boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
  expires timestamptz := pg_catalog.now() + interval '5 minutes';
  handle text;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  select * into file from public.organization_knowledge_files where id = p_file_id;
  if not found or file.organization_id is distinct from org then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_catalog_only then
    if not private.is_organization_member(org)
       or not file.published_to_catalog
       or file.review_status <> 'approved'
       or (file.storage_kind = 'organization_storage'
         and not private.private_upload_is_current('organization-knowledge', file.storage_path)) then
      raise exception 'not found' using errcode = 'P0002';
    end if;
  else
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if file.storage_kind = 'organization_storage'
       and not private.private_upload_is_current('organization-knowledge', file.storage_path) then
      raise exception 'file inspection required' using errcode = '42501';
    end if;
  end if;
  handle := replace(extensions.gen_random_uuid()::text, '-', '');
  perform private.mi1_w2_write_audit(org, 'knowledge_file_downloaded', pg_catalog.jsonb_build_object(
    'organizationId', org, 'fileId', file.id, 'library', file.library, 'action', 'downloaded'
  ));
  return pg_catalog.jsonb_build_object(
    'fileId', file.id,
    'fileName', file.file_name,
    'disposition', 'attachment',
    'expiresAt', expires,
    'href', 'knowledge:' || file.storage_handle::text || ':' || handle
  );
end;
end;
$function$;

create or replace function public.get_knowledge_file_storage_target(p_file_id uuid, p_storage_handle uuid, p_mode text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  -- An upload target only reads. A download records its audit row through
  -- helpers that take the exclusive gate, so it is ordered as a writer.
  if p_mode = 'upload' then
    perform private.lock_case_graph_read();
  else
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end if;

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
begin
  if not private.mfa_satisfied() or p_mode not in ('upload', 'steward_download', 'catalog_download') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into file from public.organization_knowledge_files source
  where source.id = p_file_id and source.organization_id = org;
  if not found or file.storage_handle is distinct from p_storage_handle then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_mode = 'upload' then
    if file.created_by is distinct from (select auth.uid())
       or file.review_status <> 'pending_scan' then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif p_mode = 'steward_download' then
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    perform private.mi1_w2_download_knowledge_file(file.id, false);
  else
    perform private.mi1_w2_download_knowledge_file(file.id, true);
  end if;
  if file.storage_kind is distinct from 'organization_storage' then
    raise exception 'file is not stored here' using errcode = '22023', detail = 'knowledge_file_external_unsupported';
  end if;
  return pg_catalog.jsonb_build_object(
    'fileId', file.id,
    'bucketId', 'organization-knowledge',
    'objectName', file.storage_path,
    'fileName', file.file_name,
    'mimeType', file.mime_type,
    'storageHandle', file.storage_handle
  );
end;
end;
$function$;

create or replace function private.can_read_organization_knowledge_object(p_bucket_id text, p_name text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select case
    when p_bucket_id is distinct from 'organization-knowledge' then false
    when not private.mfa_satisfied() then false
    when private.current_mobile_staff_organization() is null then false
    else exists (
      select 1
      from public.organization_knowledge_files file
      where file.storage_path = p_name
        and file.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(
            file.organization_id,
            array['steward', 'coordinator', 'advisor', 'admin', 'vp']
          )
          or (
            private.is_organization_member(file.organization_id)
            and file.published_to_catalog
            and file.review_status = 'approved'
          )
        )
    )
  end
$function$;

drop function public.set_steward_file_audience(uuid,text);
drop function public.list_steward_shared_files_page(timestamptz,uuid);
drop function private.steward_may_read_knowledge_file(uuid);
drop function public.authorize_message_briefing();
drop function private.message_briefing_staff(uuid);
alter table public.organization_knowledge_files drop column steward_audience;
notify pgrst, 'reload schema';
commit;
