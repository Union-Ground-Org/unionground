begin;

-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Contact Log and legacy contact records". save_chapter_contact_log archives
-- a Contact Log entry (archived_at), and save_scoped_institutional_record
-- archives a legacy contact record (chapter_records of type
-- management_contact or member_contact), but get_institutional_records_workspace
-- reads only live rows, so an archived contact had no way back.
--
-- 1. public.list_archived_chapter_contacts lists both kinds for the caller's
--    chapter. Each kind uses the predicate of the write that restores it:
--    a Contact Log entry the staff context, contact-record reader and
--    per-entry check of restore_chapter_contact_log (the same as
--    save_chapter_contact_log), a legacy record the target check of
--    save_scoped_institutional_record. The list is exactly what can be
--    restored.
-- 2. public.restore_chapter_contact_log clears archived_at on one archived
--    Contact Log entry after rechecking the caller's authority for that entry,
--    and writes the same version and audit rows as an unarchiving save. It
--    changes no other field and sends, schedules or reassigns nothing.
--    A legacy record is restored through save_scoped_institutional_record,
--    version-checked, as archived decisions and milestones are.
--    Unlike a save, the restore does not re-validate the entry's subject
--    membership, case or task: a save checks the links it is given, while a
--    restore keeps the stored ones, so the history of a contact with a member
--    who has since left the chapter can still be restored (final round, r3o1).
--
-- No table, column, policy, trigger, grant or existing function changes.
-- The normal workspace read and the organization export keep excluding
-- archived rows (archived_at is null in both).

create function public.list_archived_chapter_contacts(
  p_expected_chapter text,
  p_expected_organization uuid,
  p_offset integer default 0,
  p_limit integer default 26
)
returns table (
  kind text,
  id uuid,
  record_type text,
  contact_kind text,
  channel text,
  title text,
  body text,
  outcome text,
  occurred_at timestamptz,
  follow_up_at timestamptz,
  subject_name text,
  visibility text,
  pinned_at timestamptz,
  gap_note text,
  version integer,
  access_unit_id uuid,
  access_committee_id uuid,
  archived_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  ctx record;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(false);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 101 then
    raise exception 'invalid archive page' using errcode = '22023';
  end if;
  -- Both kinds need the chapter's contact-record reader, as both writes do.
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then
    return;
  end if;

  return query
    -- Plain rows, so PostgREST returns each entry as its own object.
    select archived.kind, archived.id, archived.record_type, archived.contact_kind,
      archived.channel, archived.title, archived.body, archived.outcome,
      archived.occurred_at, archived.follow_up_at, archived.subject_name,
      archived.visibility, archived.pinned_at, archived.gap_note, archived.version,
      archived.access_unit_id, archived.access_committee_id, archived.archived_at
    from (
      select 'contact'::text as kind, l.id::uuid as id, null::text as record_type,
        l.contact_kind::text as contact_kind, l.channel::text as channel,
        l.purpose::text as title, l.summary::text as body, l.outcome::text as outcome,
        l.occurred_at::timestamptz as occurred_at, l.follow_up_at::timestamptz as follow_up_at,
        p.full_name::text as subject_name, null::text as visibility,
        null::timestamptz as pinned_at, null::text as gap_note, null::integer as version,
        null::uuid as access_unit_id, null::uuid as access_committee_id,
        l.archived_at::timestamptz as archived_at
      from public.chapter_contact_log l
      left join public.member_profiles p on p.id = l.subject_user_id
      where l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id
        and l.archived_at is not null
        -- The restore runs under institutional_context(true): a contact
        -- reader without the chapter staff grant or records office is not
        -- shown entries it could not restore.
        and ctx.staff
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      union all
      select 'record'::text, r.id::uuid, r.record_type::text, null::text, null::text,
        r.title::text, r.body::text, null::text, r.occurred_at::timestamptz,
        null::timestamptz, null::text, r.visibility::text, r.pinned_at::timestamptz,
        r.gap_note::text, r.version::integer, r.access_unit_id::uuid,
        r.access_committee_id::uuid, r.archived_at::timestamptz
      from public.chapter_records r
      where r.chapter_id = ctx.chapter_id
        and r.record_type in ('management_contact', 'member_contact')
        and r.archived_at is not null
        and private.chapter_record_manageable(r.chapter_id, r.access_unit_id, r.access_committee_id)
        and (r.record_type <> 'member_contact'
          or private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          or private.chapter_member_contact_container_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id))
    ) archived
    order by archived.archived_at desc, archived.id desc
    offset p_offset limit p_limit;
end;
$function$;

revoke all on function public.list_archived_chapter_contacts(text, uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_chapter_contacts(text, uuid, integer, integer) to authenticated;
comment on function public.list_archived_chapter_contacts(text, uuid, integer, integer) is
  'List the caller''s chapter''s archived Contact Log entries and archived legacy contact records, each under the authority of the write that restores it (restore_chapter_contact_log, save_scoped_institutional_record).';

create function public.restore_chapter_contact_log(
  p_contact_id uuid,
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
  pre public.chapter_contact_log%rowtype;
  saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then
    raise exception 'contact access required' using errcode = '42501';
  end if;

  select * into pre
  from public.chapter_contact_log l
  where l.id = p_contact_id
    and l.organization_id = ctx.organization_id
    and l.chapter_id = ctx.chapter_id
    and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
  for update;
  if pre.id is null then
    raise exception 'contact log not found' using errcode = 'P0002';
  end if;
  if pre.archived_at is null then
    raise exception 'contact log is not archived' using errcode = 'PT409';
  end if;

  update public.chapter_contact_log l set
    archived_at = null,
    updated_by = ctx.caller_id,
    updated_at = pg_catalog.now()
  where l.id = pre.id
  returning * into saved;

  -- The same history an unarchiving save_chapter_contact_log writes: the
  -- state before the change as the next version, then the audit action.
  insert into public.chapter_contact_log_versions (
    contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
    outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at
  ) values (
    pre.id, pre.chapter_id,
    (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
    pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
    pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
    ctx.caller_id, pg_catalog.now()
  );
  insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
  values (saved.id, ctx.caller_id, 'unarchived', pg_catalog.now());

  return pg_catalog.to_jsonb(saved);
end;
$function$;

revoke all on function public.restore_chapter_contact_log(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.restore_chapter_contact_log(uuid, text, uuid) to authenticated;
comment on function public.restore_chapter_contact_log(uuid, text, uuid) is
  'Restore one archived Contact Log entry in the caller''s chapter after rechecking contact-record access for that entry. Only archived_at changes; the version and audit rows match an unarchiving save.';

commit;
