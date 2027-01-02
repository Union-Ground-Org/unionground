begin;

-- REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130
-- A lifecycle change is not an edit. In particular, do not rebuild the
-- attendance roster from the part the current caller can see.
create function public.set_chapter_minutes_archived(
  p_record_id uuid,
  p_expected_version integer,
  p_archive boolean,
  p_expected_chapter text,
  p_expected_organization uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  ctx record;
  target public.chapter_records%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || private.current_member_organization()::text, 509));
  select * into ctx from private.institutional_context(false);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if p_archive is null then raise exception 'archive state required' using errcode = '22023'; end if;

  select * into target from public.chapter_records r
  where r.id = p_record_id and r.chapter_id = ctx.chapter_id and r.record_type = 'minutes'
    and private.chapter_record_manageable(r.chapter_id, r.access_unit_id, r.access_committee_id)
  for update;
  if not found then raise exception 'minutes not found' using errcode = 'P0002'; end if;
  if p_expected_version is distinct from target.version or p_archive = (target.archived_at is not null) then
    raise exception 'minutes changed; reload before saving' using errcode = 'PT409';
  end if;

  update public.chapter_records r set
    lifecycle_status = case when p_archive then 'archived' else 'draft' end,
    archived_at = case when p_archive then pg_catalog.now() end,
    version = r.version + 1,
    updated_at = pg_catalog.now()
  where r.id = target.id
  returning * into target;

  insert into public.chapter_record_versions (
    record_id, chapter_id, version, record_type, title, body, occurred_at,
    lifecycle_status, visibility, gap_note, changed_by,
    access_unit_id, access_committee_id, access_scope_captured
  ) values (
    target.id, target.chapter_id, target.version, target.record_type, target.title, target.body,
    target.occurred_at, target.lifecycle_status, target.visibility, target.gap_note, ctx.caller_id,
    target.access_unit_id, target.access_committee_id, true
  );

  return pg_catalog.jsonb_build_object('id', target.id, 'version', target.version,
    'lifecycle_status', target.lifecycle_status, 'archived_at', target.archived_at);
end;
$function$;

revoke all on function public.set_chapter_minutes_archived(uuid, integer, boolean, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_chapter_minutes_archived(uuid, integer, boolean, text, uuid) to authenticated;
comment on function public.set_chapter_minutes_archived(uuid, integer, boolean, text, uuid) is
  'Archive or restore meeting minutes as a draft at the expected version and scope, without rewriting attendance or publishing.';

commit;
