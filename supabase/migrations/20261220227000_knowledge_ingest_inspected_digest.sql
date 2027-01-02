begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

-- #15193: 20261202225119 returned only the optional registration digest.
-- Roll back the handler first, then restore that function. No data changes.
do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.authorize_knowledge_ingest(uuid)')))
     is distinct from 'b83998168de9135cdad5c66578da4ae9' then
    raise exception 'unreviewed predecessor: public.authorize_knowledge_ingest(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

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
  inspected_sha256 text;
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
  -- Read the digest and check currency in one snapshot. The ledger key
  -- (bucket_id, object_name) is unique even after deletion; the predicate
  -- also binds the scan to the live object's id and version.
  select scan.sha256 into inspected_sha256
  from private.private_upload_scans scan
  where file.storage_kind = 'organization_storage'
    and scan.bucket_id = 'organization-knowledge' and scan.object_name = file.storage_path
    and private.private_upload_is_current('organization-knowledge', file.storage_path);
  if inspected_sha256 is null or inspected_sha256 !~ '^[0-9a-f]{64}$'
     or (file.content_sha256 is not null and file.content_sha256 is distinct from inspected_sha256) then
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
    'inspectedSha256', inspected_sha256,
    'category', file.category, 'chapterId', file.chapter_id,
    'actorUserId', actor, 'rateLimited', false
  );
end;
end;
$function$;

revoke all on function public.authorize_knowledge_ingest(uuid) from public, anon, authenticated, service_role;
grant execute on function public.authorize_knowledge_ingest(uuid) to authenticated;

commit;
