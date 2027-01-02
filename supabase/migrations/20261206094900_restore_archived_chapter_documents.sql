begin;

-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), chapter
-- documents. Archive (update_chapter_document_content 'archive') already
-- keeps the row; this adds the restore. An archived document returns as a
-- draft at the same version: nothing is published, no version is added and
-- published_at keeps its history. Publishing it again stays the separate,
-- explicit republish. The caller's authority is checked again, exactly as an
-- edit checks it.
create function public.restore_chapter_document(p_id uuid, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  row public.chapter_documents%rowtype;
  chapter text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  chapter := private.current_member_chapter();
  if (select auth.uid()) is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select d.* into row from public.chapter_documents d
  where d.id = p_id and d.chapter_id = chapter
    and private.chapter_document_container_allows(chapter, d.access_unit_id, d.access_committee_id)
  for update of d;
  if row.id is null then raise exception 'document unavailable' using errcode = '22023'; end if;
  if not ((private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp'])
      and private.chapter_document_container_allows(chapter, row.access_unit_id, row.access_committee_id)
      and private.unit_staff_capability_allows(chapter, row.access_unit_id, 'documents'))
    or private.chapter_officer_can_for_scope(chapter, 'documents', row.access_unit_id, row.access_committee_id)) then
    raise exception 'document outside access scope' using errcode = '42501';
  end if;
  if row.status <> 'archived' then raise exception 'document is not archived' using errcode = '55000'; end if;
  if p_expected_version is distinct from row.version then
    raise exception 'document changed; reload before restoring' using errcode = 'PT409';
  end if;

  update public.chapter_documents d set status = 'draft', updated_at = pg_catalog.now()
  where d.id = row.id and d.chapter_id = chapter
  returning d.* into row;
  return pg_catalog.jsonb_build_object('id', row.id, 'status', row.status, 'version', row.version);
end;
$function$;

revoke all on function public.restore_chapter_document(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.restore_chapter_document(uuid, integer) to authenticated;
comment on function public.restore_chapter_document(uuid, integer) is
  'Restore an archived chapter document as a draft at the expected version, with the edit authority checked again. Publishes nothing and adds no version.';

notify pgrst, 'reload schema';
commit;
