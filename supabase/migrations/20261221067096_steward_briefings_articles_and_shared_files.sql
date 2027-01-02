-- BUG-UNIONGROUND-STEWARD-TOOLS-NEED-A-ROLE-NO-STEWARD-CAN-HOLD-20261224 (#15805).
--
-- Since 20261113115000 a Steward is appointed in a chapter, and nobody can be
-- given the organization-wide Steward role any more. Three things a Steward is
-- offered, or that carry their name, still asked for that role:
--   * "Brief this thread" and "Prepare task" in Messages. The briefing gets a
--     gate of its own, public.authorize_message_briefing: a live staff role in
--     the caller's current chapter, also one limited to a unit, or the
--     organization-wide role as before. It answers the role only. The thread is
--     read under the caller's own row rules (public.get_message_briefing_context),
--     and "Prepare task" takes only a message in a conversation they can read.
--   * A correction to an article imported from a file.
--     public.save_chapter_kb_article accepted it, and the history step after it
--     refused and undid the save. The step now accepts the same person for the
--     version they just saved, and signs that correction only.
--   * The Steward file library. A person who may approve files marks a file
--     "Stewards may read this", for the file's chapter or for the whole
--     organization, and can take it back. Those Stewards then list and download
--     it while it is approved and past the safety check. Nothing approved
--     earlier opens by itself: the new column starts empty for every file.
-- Unchanged: private.engagement_require_staff and public.authorize_engagement_staff
-- (project decision 57), so surveys, live polls, prompts, delivery and poll drafts;
-- the other four sources of public.propose_compass_workspace_action;
-- public.review_knowledge_conversion and public.reject_knowledge_conversion;
-- upload, approval and publishing of files; and what members see.
-- One empty column is added (no table rewrite). No row of a
-- member is read or written. Signatures and grants of the replaced functions stay.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.propose_compass_workspace_action(text,text,text)', '94d691bafdae326c07fc0ab956ff9f1b'),
    ('private.record_knowledge_workflow_provenance(uuid,uuid,integer,boolean,boolean)', '65c7c6c22a5c276293da82933310d089'),
    ('public.review_steward_library_file(uuid,text)', 'c97ae7bc4ff3d26f1091abc7f3b1b795'),
    ('private.mi1_w2_project_knowledge_file(uuid)', 'ca2cb0064a909b93e92a37bd72c748bf'),
    ('private.mi1_w2_download_knowledge_file(uuid,boolean)', 'b5376da0a385ee5907f3c90de083870c'),
    ('public.get_knowledge_file_storage_target(uuid,uuid,text)', '41604ddbb6369efa14dcb2b7e4e5744a'),
    ('private.can_read_organization_knowledge_object(text,text)', '3064836fd1fa5ffb1bb32106e86fea46')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'steward gate predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

alter table public.organization_knowledge_files
  add column steward_audience text
    constraint organization_knowledge_files_steward_audience_check check (steward_audience in ('chapter', 'organization'));
comment on column public.organization_knowledge_files.steward_audience is
  'Which Stewards may read and download this file (public.set_steward_file_audience): null for none, chapter for those of the file''s chapter, organization for all. Counts only while the file is approved; a refused or newly approved file starts at null.';

create function private.message_briefing_staff(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
select (select private.mfa_satisfied())
    and (
      private.has_organization_role(p_organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
      or (
        p_organization_id is not distinct from (select private.current_member_organization())
        and coalesce(private.member_has_chapter_staff_grant(
          private.current_member_chapter(), array['steward', 'coordinator', 'advisor', 'admin', 'vp']), false)
      )
    )
$function$;
revoke all on function private.message_briefing_staff(uuid) from public, anon, authenticated, service_role;
comment on function private.message_briefing_staff(uuid) is
  'True when the caller holds a live staff role for this organization, organization-wide or in their current chapter, also one limited to a unit. A role test only: it opens no thread (BUG-UNIONGROUND-STEWARD-TOOLS-NEED-A-ROLE-NO-STEWARD-CAN-HOLD-20261224).';

create function public.authorize_message_briefing()
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
declare
  org uuid := private.engagement_selected_organization();
begin
  if not coalesce(private.message_briefing_staff(org), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return true;
end;
$function$;
revoke all on function public.authorize_message_briefing() from public, anon, authenticated, service_role;
grant execute on function public.authorize_message_briefing() to authenticated;
comment on function public.authorize_message_briefing() is
  'Answers whether the caller may ask Compass to brief a message thread, and nothing else: raises 42501 unless private.message_briefing_staff accepts them. Which threads they can brief is decided by the row rules of the thread itself.';

create function private.steward_may_read_knowledge_file(p_file_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
select (select private.mfa_satisfied())
    and not private.member_pin_session_restricted()
    and coalesce(private.member_has_chapter_staff_grant(private.current_member_chapter(), array['steward']), false)
    and exists (
      select 1 from public.organization_knowledge_files file
      where file.id = p_file_id
        and file.organization_id = (select private.current_member_organization())
        and file.library = 'steward'
        and (file.steward_audience = 'organization'
          or (file.steward_audience = 'chapter' and file.chapter_id = private.current_member_chapter()))
        and file.review_status = 'approved'
        and file.storage_kind = 'organization_storage'
    )
$function$;
revoke all on function private.steward_may_read_knowledge_file(uuid) from public, anon, authenticated, service_role;
comment on function private.steward_may_read_knowledge_file(uuid) is
  'True when the caller holds a live Steward role in their current chapter and this file is approved and marked for every Steward of the organization, or for the Stewards of the file''s chapter when that is theirs. Whether its safety check is current is asked where the bytes are handed out (BUG-UNIONGROUND-STEWARD-TOOLS-NEED-A-ROLE-NO-STEWARD-CAN-HOLD-20261224).';

create function public.list_steward_shared_files_page(p_cursor_created_at timestamptz, p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  chapter text := private.current_member_chapter();
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if private.member_pin_session_restricted()
     or not coalesce(private.member_has_chapter_staff_grant(chapter, array['steward']), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_cursor_created_at is null) <> (p_cursor_id is null) then
    raise exception 'invalid page cursor' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', shared.id,
      'audience', shared.steward_audience,
      'title', shared.title,
      'summary', shared.summary,
      'category', shared.category,
      'fileName', shared.file_name,
      'byteSize', shared.byte_size,
      'createdAt', shared.created_at,
      'needsRecheck', not private.private_upload_is_current('organization-knowledge', shared.storage_path)
    ) order by shared.created_at desc, shared.id)
    from (
      select source.id, source.steward_audience, source.title, source.summary, source.category,
             source.file_name, source.byte_size, source.created_at, source.storage_path
      from public.organization_knowledge_files source
      -- The stored bytes passed the safety check once; a check that has aged is
      -- asked again before the download, as in the member catalog.
      join private.private_upload_scans scan
        on scan.bucket_id = 'organization-knowledge' and scan.object_name = source.storage_path
      join storage.objects object on object.bucket_id = scan.bucket_id and object.name = scan.object_name
        and object.id = scan.object_id and object.version is not distinct from scan.object_version
      where source.organization_id = org
        and source.library = 'steward'
        and (source.steward_audience = 'organization'
          or (source.steward_audience = 'chapter' and source.chapter_id = chapter))
        and source.review_status = 'approved'
        and not source.published_to_catalog
        and source.storage_kind = 'organization_storage'
        and scan.status = 'clean'
        and scan.deleted_at is null
        and (
          p_cursor_created_at is null
          or source.created_at < p_cursor_created_at
          or (source.created_at = p_cursor_created_at and source.id > p_cursor_id)
        )
      order by source.created_at desc, source.id
      limit 80
    ) shared
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_steward_shared_files_page(timestamptz,uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_steward_shared_files_page(timestamptz,uuid) to authenticated;
comment on function public.list_steward_shared_files_page(timestamptz,uuid) is
  'The files a chapter Steward may read: approved, marked for every Steward of the organization or for those of their current chapter, and once past the safety check. Newest first, 80 at a time. Names no reviewer and no storage address.';

create function public.set_steward_file_audience(p_file_id uuid, p_audience text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
  audience text;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_audience is null or p_audience not in ('none', 'chapter', 'organization') then
    raise exception 'invalid steward audience' using errcode = '22023';
  end if;
  audience := nullif(p_audience, 'none');
  select * into file from public.organization_knowledge_files where id = p_file_id for update;
  if not found or file.organization_id is distinct from org or file.library <> 'steward' then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if audience is not null then
    if file.review_status <> 'approved' or file.storage_kind <> 'organization_storage' then
      raise exception 'only approved files can be shared with stewards' using errcode = '22023';
    end if;
    -- A contract belongs to its chapter. Any other file carries the chapter its
    -- uploader stood in, so the person who marks it says who it is for.
    if (audience = 'organization' and file.category = 'contract') or (audience = 'chapter' and file.chapter_id is null) then
      raise exception 'this file cannot be shared with these stewards' using errcode = '22023';
    end if;
    if not private.private_upload_is_current('organization-knowledge', file.storage_path) then
      raise exception 'file inspection required' using errcode = '42501';
    end if;
  end if;
  if file.steward_audience is distinct from audience then
    update public.organization_knowledge_files
    set steward_audience = audience, updated_at = pg_catalog.now()
    where id = file.id;
    perform private.mi1_w2_write_audit(org, 'knowledge_file_reviewed', pg_catalog.jsonb_build_object(
      'organizationId', org, 'fileId', file.id, 'reviewStatus', file.review_status,
      'visibility', 'stewards:' || p_audience,
      'action', case when audience is null then 'steward_reading_ended' else 'steward_reading_allowed' end
    ));
  end if;
  return private.mi1_w2_project_knowledge_file(file.id);
end;
end;
$function$;
revoke all on function public.set_steward_file_audience(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.set_steward_file_audience(uuid,text) to authenticated;
comment on function public.set_steward_file_audience(uuid,text) is
  'Says which Stewards may read an approved Steward library file: none, those of the file''s chapter, or every Steward of the organization. The same organization-wide roles that approve files. Every change is written to the audit log.';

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
  -- #15805: a chapter's own staff may act on a message they can already read.
  -- Every other source keeps the engagement studio's gate.
  if p_source_kind = 'message' then
    if not coalesce(private.message_briefing_staff(org), false) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  else
    perform private.engagement_require_staff(org);
  end if;
  if p_source_kind not in ('message', 'broadcast', 'notification', 'survey', 'case') then
    raise exception 'invalid action source' using errcode = '22023';
  end if;
  if p_source_kind = 'message' then
    perform private.lock_message_lifecycle();
    if not exists (select 1 from public.member_messages m
      where m.id::text = p_source_id and m.redacted_at is null and m.learning_removal_held_at is null
        and private.engagement_can_read_message_target('private', m.conversation_id)
        -- #15805: for chapter staff, also the read rule of the conversation
        -- itself (member_conversations_select, member_pin_step_up).
        and (
          private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          or (not private.member_pin_session_restricted() and exists (
            select 1 from public.member_conversations conversation
            where conversation.id = m.conversation_id
              and (conversation.user_id = actor or private.steward_actor_reads_conversation(actor, conversation.id))))
        )) then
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
  organization_staff boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  org := private.mi1_w2_selected_organization();
  actor := (select auth.uid());
  if actor is null or not private.mfa_satisfied() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  organization_staff := coalesce(
    private.has_organization_role(org, array['steward','coordinator','advisor','admin','vp']), false);
  -- #15805: public.save_chapter_kb_article also accepts a live staff role in the
  -- caller's own chapter. That person records the article version they just
  -- saved there, and nothing else of the file.
  if not organization_staff and not coalesce(
    private.member_has_chapter_staff_grant(
      private.current_member_chapter(), array['steward','coordinator','advisor','admin','vp'])
    and exists (select 1 from public.member_kb_articles article
      where article.id = p_article_id and article.version = p_article_version
        and article.knowledge_source_id = p_source_id and article.updated_by = actor
        and article.chapter_id = private.current_member_chapter()), false) then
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
  if not organization_staff then
    -- Signs the caller's own correction only. The import of the file itself
    -- stays with the organization's reviewers (public.review_knowledge_conversion).
    if p_review and p_manual_correction then
      update public.organization_knowledge_conversions
      set conversion_reviewed_at = pg_catalog.now(),
          conversion_reviewed_by = actor,
          review_status = 'approved'
      where id = current_id and organization_id = org and conversion_reviewed_at is null;
    end if;
  elsif p_review and (p_manual_correction or previous.conversion_reviewed_at is null) then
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
      -- #15805: Stewards keep a file only while it stays approved. A file that
      -- was refused, or is approved again, is marked again by a person.
      steward_audience = case when review_status = 'approved' and next_status = 'approved' then steward_audience end,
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
    'stewardAudience', f.steward_audience,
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
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       and not coalesce(private.steward_may_read_knowledge_file(file.id), false) then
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
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       and not coalesce(private.steward_may_read_knowledge_file(file.id), false) then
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
          or private.steward_may_read_knowledge_file(file.id)
        )
    )
  end
$function$;

notify pgrst, 'reload schema';
commit;
