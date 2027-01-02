-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Steward private reminders (steward_delete_private_reminder)": removing a
-- steward's own private reminder archives it instead of deleting it, the
-- steward can list what they archived, and restore brings one back.
--
-- What changes, and nothing else:
--   * private.steward_private_reminders gains archived_at. An archived row
--     keeps its title, date and case link; nothing else reads the table.
--   * The active list (private.steward_private_reminder_rows) and the
--     200-reminder cap count only reminders that are not archived; attaching
--     a case refuses an archived reminder as not found.
--   * public.steward_delete_private_reminder keeps its name and answer for
--     older clients but archives the row.
--   * New public.steward_set_private_reminder_archived(id, archived) archives
--     or restores one of the caller's reminders and answers the active list
--     and the archive's first page, and new
--     public.steward_list_archived_private_reminders(before) pages the
--     caller's archived ones, newest first, 50 at a time with a "more" flag,
--     so every archived reminder can be reached and restored.
--   * The account export carries archived_at; account deletion still removes
--     every row (archived ones included) through the owner cascade.
--
-- Restore checks again, at the moment it runs: the caller is still chapter
-- staff (private.casework_dashboard_require_staff), the reminder is theirs
-- in their selected organization and archived, and restoring keeps them
-- within 200 active reminders. A private reminder sends nothing and books
-- nothing, so restore has no delivery or calendar to recheck; its case link
-- is still shown only while the caller can work that case, read at list time
-- exactly as before, so restore grants no access.
--
-- An archived reminder keeps its row and case link, so a reminder attached to
-- a demo case stays visible to the demo-seed case census; the census trigger
-- on delete (20261201175250) still marks a deletion, which now happens only
-- through the owner's account removal.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table private.steward_private_reminders add column archived_at timestamptz;

create index steward_private_reminders_archive_idx
  on private.steward_private_reminders (owner_id, organization_id, archived_at desc, id desc)
  where archived_at is not null;

comment on column private.steward_private_reminders.archived_at is
  '#12411: when the owner archived this reminder; null while it is active. Archived rows are left out of the active list and the 200-reminder cap and are listed by steward_list_archived_private_reminders.';

-- The caller's own active reminders in the selected organization. A case link
-- is shown only while the caller can still work that case.
create or replace function private.steward_private_reminder_rows()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id,
      'title', r.title,
      'remindOn', r.remind_on,
      'caseId', case when private.casework_staff_can_access(r.case_id) then r.case_id end,
      'caseReference', case when private.casework_staff_can_access(r.case_id) then c.reference end,
      'createdAt', r.created_at)
      order by r.remind_on, r.created_at, r.id), '[]'::jsonb)
  from private.steward_private_reminders r
  left join public.member_cases c on c.id = r.case_id
  where r.owner_id = (select auth.uid())
    and r.organization_id = private.current_member_organization()
    and r.archived_at is null;
$function$;

revoke all on function private.steward_private_reminder_rows() from public, anon, authenticated, service_role;

-- One page of the caller's own archived reminders, newest archive first, 50
-- at a time: { items, more }. p_before is the last reminder of the previous
-- page; it must be one of the caller's archived reminders in the selected
-- organization, or the page is refused as not found.
create function private.steward_private_reminder_archived_rows(p_before uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_org uuid := private.current_member_organization();
  cursor_at timestamptz;
  cursor_id uuid;
  page jsonb;
  v_more boolean;
begin
  if p_before is not null then
    select r.archived_at, r.id into cursor_at, cursor_id
    from private.steward_private_reminders r
    where r.id = p_before and r.owner_id = (select auth.uid()) and r.organization_id = v_org
      and r.archived_at is not null;
    if cursor_id is null then
      raise exception 'reminder not found' using errcode = 'P0002';
    end if;
  end if;
  with candidates as (
    select r.id, r.title, r.remind_on, r.case_id, r.archived_at
    from private.steward_private_reminders r
    where r.owner_id = (select auth.uid())
      and r.organization_id = v_org
      and r.archived_at is not null
      and (cursor_id is null or (r.archived_at, r.id) < (cursor_at, cursor_id))
    order by r.archived_at desc, r.id desc
    limit 51
  ), shown as (
    select * from candidates order by archived_at desc, id desc limit 50
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', shown.id,
      'title', shown.title,
      'remindOn', shown.remind_on,
      'caseId', case when private.casework_staff_can_access(shown.case_id) then shown.case_id end,
      'caseReference', case when private.casework_staff_can_access(shown.case_id) then c.reference end,
      'archivedAt', shown.archived_at)
      order by shown.archived_at desc, shown.id desc), '[]'::jsonb),
    (select pg_catalog.count(*) from candidates) > 50
  into page, v_more
  from shown
  left join public.member_cases c on c.id = shown.case_id;
  return pg_catalog.jsonb_build_object('items', page, 'more', v_more);
end;
$function$;

revoke all on function private.steward_private_reminder_archived_rows(uuid) from public, anon, authenticated, service_role;

create or replace function public.steward_save_private_reminder(
  p_title text,
  p_remind_on date,
  p_case_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_title text;
  v_org uuid;
  v_count integer;
begin
  perform private.lock_case_graph(array[auth.uid()], case when p_case_id is null then array[]::uuid[] else array[p_case_id] end);
  perform private.casework_dashboard_require_staff();
  v_org := private.current_member_organization();
  v_title := pg_catalog.btrim(coalesce(p_title, ''));
  if pg_catalog.char_length(v_title) not between 1 and 200 or v_title ~ '[[:cntrl:]]' then
    raise exception 'reminder title must be 1 to 200 characters' using errcode = '22023';
  end if;
  if p_remind_on is null or not pg_catalog.isfinite(p_remind_on)
     or p_remind_on not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'reminder date must be between 0001-01-01 and 9999-12-31' using errcode = '22023';
  end if;
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c
    where c.id = p_case_id and c.organization_id = v_org and private.casework_staff_can_access(c.id)
  ) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  -- #12411: archived reminders do not count toward the cap.
  select pg_catalog.count(*)::integer into v_count
  from private.steward_private_reminders r
  where r.owner_id = (select auth.uid()) and r.organization_id = v_org and r.archived_at is null;
  if v_count >= 200 then
    raise exception 'a steward keeps at most 200 private reminders' using errcode = '54000';
  end if;
  insert into private.steward_private_reminders (owner_id, organization_id, title, remind_on, case_id, attached_at)
  values ((select auth.uid()), v_org, v_title, p_remind_on, p_case_id,
          case when p_case_id is not null then pg_catalog.now() end);
  return private.steward_private_reminder_rows();
end;
$function$;

create or replace function public.steward_attach_private_reminder(
  p_reminder_id uuid,
  p_case_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], case when p_case_id is null then array[]::uuid[] else array[p_case_id] end);
  perform private.casework_dashboard_require_staff();
  v_org := private.current_member_organization();
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c
    where c.id = p_case_id and c.organization_id = v_org and private.casework_staff_can_access(c.id)
  ) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  -- #12411: an archived reminder is restored before it can be attached.
  update private.steward_private_reminders
  set case_id = p_case_id,
      attached_at = case when p_case_id is not null then pg_catalog.now() end,
      updated_at = pg_catalog.now()
  where id = p_reminder_id and owner_id = (select auth.uid()) and organization_id = v_org
    and archived_at is null;
  if not found then
    raise exception 'reminder not found' using errcode = 'P0002';
  end if;
  return private.steward_private_reminder_rows();
end;
$function$;

-- Kept for older clients: removing a reminder now archives it.
create or replace function public.steward_delete_private_reminder(p_reminder_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_dashboard_require_staff();
  update private.steward_private_reminders
  set archived_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_reminder_id and owner_id = (select auth.uid())
    and organization_id = private.current_member_organization()
    and archived_at is null;
  if not found then
    raise exception 'reminder not found' using errcode = 'P0002';
  end if;
  return private.steward_private_reminder_rows();
end;
$function$;

-- Archive (p_archived true) or restore (false) one of the caller's reminders.
-- A reminder that is not the caller's, not in their selected organization,
-- absent, or already in the asked state is refused alike as not found.
create function public.steward_set_private_reminder_archived(p_reminder_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
  v_count integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_dashboard_require_staff();
  if p_archived is null then
    raise exception 'archive state is required' using errcode = '22023';
  end if;
  v_org := private.current_member_organization();
  if p_archived then
    update private.steward_private_reminders
    set archived_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = p_reminder_id and owner_id = (select auth.uid()) and organization_id = v_org
      and archived_at is null;
    if not found then
      raise exception 'reminder not found' using errcode = 'P0002';
    end if;
  else
    perform 1 from private.steward_private_reminders r
    where r.id = p_reminder_id and r.owner_id = (select auth.uid()) and r.organization_id = v_org
      and r.archived_at is not null
    for update;
    if not found then
      raise exception 'reminder not found' using errcode = 'P0002';
    end if;
    select pg_catalog.count(*)::integer into v_count
    from private.steward_private_reminders r
    where r.owner_id = (select auth.uid()) and r.organization_id = v_org and r.archived_at is null;
    if v_count >= 200 then
      raise exception 'a steward keeps at most 200 private reminders' using errcode = '54000';
    end if;
    update private.steward_private_reminders
    set archived_at = null, updated_at = pg_catalog.now()
    where id = p_reminder_id and owner_id = (select auth.uid()) and organization_id = v_org
      and archived_at is not null;
  end if;
  return pg_catalog.jsonb_build_object(
    'reminders', private.steward_private_reminder_rows(),
    'archived', private.steward_private_reminder_archived_rows());
end;
$function$;

create function public.steward_list_archived_private_reminders(p_before_reminder_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.casework_dashboard_require_staff();
  return private.steward_private_reminder_archived_rows(p_before_reminder_id);
end;
$function$;

revoke all on function public.steward_save_private_reminder(text, date, uuid) from public, anon, authenticated, service_role;
revoke all on function public.steward_attach_private_reminder(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.steward_delete_private_reminder(uuid) from public, anon, authenticated, service_role;
revoke all on function public.steward_set_private_reminder_archived(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.steward_list_archived_private_reminders(uuid) from public, anon, authenticated, service_role;
grant execute on function public.steward_save_private_reminder(text, date, uuid) to authenticated;
grant execute on function public.steward_attach_private_reminder(uuid, uuid) to authenticated;
grant execute on function public.steward_delete_private_reminder(uuid) to authenticated;
grant execute on function public.steward_set_private_reminder_archived(uuid, boolean) to authenticated;
grant execute on function public.steward_list_archived_private_reminders(uuid) to authenticated;

comment on function public.steward_set_private_reminder_archived(uuid, boolean) is
  '#12411: archive or restore one of the caller''s own private reminders in their selected organization; restore rechecks chapter staff and the 200 active reminder cap. Answers {reminders, archived}, archived being the archive''s first page {items, more}.';
comment on function public.steward_list_archived_private_reminders(uuid) is
  '#12411: one page of the caller''s own archived private reminders in their selected organization, newest archive first, 50 at a time after p_before_reminder_id: {items, more}.';

-- The steward's own export now carries the archive time.
update private.account_lifecycle_manifest
set export_columns = export_columns || array['archived_at']::text[],
    note = note || ' The archive time is the steward''s own (#12411).',
    reviewed_at = date '2026-12-05'
where schema_name = 'private' and table_name = 'steward_private_reminders' and user_column = 'owner_id';

create or replace function private.account_lifecycle_export_steward_private_reminders(p_caller uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', t.id, 'owner_id', t.owner_id, 'organization_id', t.organization_id, 'title', t.title,
    'remind_on', t.remind_on, 'case_id', t.case_id, 'attached_at', t.attached_at, 'archived_at', t.archived_at,
    'created_at', t.created_at, 'updated_at', t.updated_at) order by t.created_at, t.id), '[]'::jsonb)
  from private.steward_private_reminders t where t.owner_id = p_caller;
$$;

revoke all on function private.account_lifecycle_export_steward_private_reminders(uuid) from public, anon, authenticated, service_role;

commit;
