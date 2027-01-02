-- #11120: keep empty workstreams and their historical task names recoverable.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.chapter_workstreams
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null;

create index chapter_workstreams_archive_page
on public.chapter_workstreams (chapter_id, name, id)
where archived_at is not null;

create policy chapter_workstreams_active_only
on public.chapter_workstreams as restrictive for select to authenticated
using (archived_at is null);
comment on policy chapter_workstreams_active_only on public.chapter_workstreams is
  'Only active workstreams appear in the board list. Authorized chapter staff read archived workstreams through the scoped archive RPC.';

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.chapter_workstreams
for each row execute function private.lock_case_graph_row_keys('{archived_by},{created_by}', '');

-- Project the same board events older clients already consume. A workstream
-- leaving the live list is a delete on that list; no archive actor or record
-- is sent to the member-facing chapter topic.
create function private.broadcast_chapter_workstream_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  had_live_row boolean := tg_op <> 'INSERT' and old.archived_at is null;
  has_live_row boolean := tg_op <> 'DELETE' and new.archived_at is null;
  event_kind text;
begin
  if not had_live_row and not has_live_row then
    return null;
  end if;
  event_kind := case when not has_live_row then 'DELETE'
    when not had_live_row then 'INSERT' else 'UPDATE' end;
  perform realtime.send(pg_catalog.jsonb_build_object(
    'operation', event_kind,
    'table', 'chapter_workstreams',
    'record', case when has_live_row then pg_catalog.jsonb_build_object('id', new.id, 'name', new.name) end,
    'old_record', case when had_live_row then pg_catalog.jsonb_build_object('id', old.id, 'name', old.name) end
  ), event_kind, 'chapter-tasks:' || coalesce(new.chapter_id, old.chapter_id), true);
  return null;
exception when others then
  raise warning 'chapter workstream broadcast failed: % (%)', sqlerrm, sqlstate;
  return null;
end;
$$;
revoke all on function private.broadcast_chapter_workstream_change() from public, anon, authenticated, service_role;

create or replace trigger chapter_workstreams_broadcast
after insert or update or delete on public.chapter_workstreams
for each row execute function private.broadcast_chapter_workstream_change();

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values ('public', 'chapter_workstreams', 'archived_by', 'not_applicable', 'excluded_with_reason', 'auth_user_fk',
  'Archive attribution belongs to the chapter workstream. Account erasure clears the actor reference.');

create function private.require_workstream_archive_chapter()
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  caller_chapter text;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'chapter required' using errcode = '42501';
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  return caller_chapter;
end;
$$;

create function public.archive_empty_chapter_workstream(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  if auth.uid() is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-chapter:' || auth.uid()::text, 0));
declare
  caller_chapter text := private.require_workstream_archive_chapter();
  source_row public.chapter_workstreams%rowtype;
begin
  -- Every task writer enters private.lock_case_graph first, which holds the
  -- global case-graph lock until commit, so no live task can be added between
  -- the emptiness check below and the archive. The row lock also keeps a
  -- rename or merge of this workstream out until then.
  select w.* into source_row from public.chapter_workstreams w
  where w.id = p_id and w.chapter_id = caller_chapter
  for update;
  if source_row.id is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;
  if source_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('id', source_row.id, 'name', source_row.name, 'archived', true);
  end if;
  if source_row.name = 'General' then
    raise exception 'default workstream must stay active' using errcode = '22023', detail = 'workstream_archive_default';
  end if;
  if not exists (select 1 from public.chapter_workstreams w
    where w.chapter_id = caller_chapter and w.id <> p_id and w.archived_at is null) then
    raise exception 'last active workstream' using errcode = '22023', detail = 'workstream_archive_last';
  end if;
  if exists (select 1 from public.chapter_tasks t
    where t.chapter_id = caller_chapter and t.workstream = source_row.name and t.deleted_at is null) then
    raise exception 'workstream still has tasks' using errcode = 'PT409', detail = 'workstream_archive_not_empty';
  end if;
  perform private.lock_case_graph(array[source_row.created_by], array[]::uuid[]);
  update public.chapter_workstreams w set archived_at = pg_catalog.now(), archived_by = auth.uid() where w.id = p_id;
  return pg_catalog.jsonb_build_object('id', source_row.id, 'name', source_row.name, 'archived', true);
end;
end;
$$;

create function public.list_archived_chapter_workstreams(p_after_name text default null, p_after_id uuid default null)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if (p_after_name is null) <> (p_after_id is null) then
    raise exception 'invalid workstream archive cursor' using errcode = '22023';
  end if;
declare
  caller_chapter text := private.require_workstream_archive_chapter();
begin
  return (
    select pg_catalog.jsonb_build_object(
      'rows', coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', page.id, 'name', page.name) order by page.name, page.id
      ) filter (where page.position <= 50), '[]'::jsonb),
      'hasMore', pg_catalog.count(*) > 50
    )
    from (
      select w.id, w.name, pg_catalog.row_number() over (order by w.name, w.id) as position
      from public.chapter_workstreams w
      where w.chapter_id = caller_chapter and w.archived_at is not null
        and (p_after_id is null or (w.name, w.id) > (p_after_name, p_after_id))
      order by w.name, w.id
      limit 51
    ) page
  );
end;
end;
$$;

create function public.restore_chapter_workstream(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  if auth.uid() is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-chapter:' || auth.uid()::text, 0));
declare
  caller_chapter text := private.require_workstream_archive_chapter();
  source_row public.chapter_workstreams%rowtype;
begin
  select w.* into source_row from public.chapter_workstreams w
  where w.id = p_id and w.chapter_id = caller_chapter;
  if source_row.id is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;
  if source_row.archived_at is not null then
    perform private.lock_case_graph(array[source_row.created_by, source_row.archived_by], array[]::uuid[]);
    update public.chapter_workstreams w set archived_at = null, archived_by = null where w.id = p_id;
  end if;
  return pg_catalog.jsonb_build_object('id', source_row.id, 'name', source_row.name, 'restored', true);
end;
end;
$$;

revoke all on function private.require_workstream_archive_chapter() from public, anon, authenticated, service_role;
revoke all on function public.archive_empty_chapter_workstream(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_chapter_workstreams(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_chapter_workstream(uuid) from public, anon, authenticated, service_role;
grant execute on function public.archive_empty_chapter_workstream(uuid) to authenticated;
grant execute on function public.list_archived_chapter_workstreams(text, uuid) to authenticated;
grant execute on function public.restore_chapter_workstream(uuid) to authenticated;

-- Current assignment, merge and restore entry points respect the active workstream list.
create or replace function private.assert_chapter_workstream()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.chapter_workstreams w
    where w.chapter_id = new.chapter_id
      and w.name = new.workstream
      and (w.archived_at is null or new.deleted_at is not null)
  ) then
    raise exception 'unknown workstream for this chapter: %', new.workstream
      using errcode = '22023';
  end if;
  return new;
end
$$;

create or replace function public.rename_chapter_workstream(
  p_workstream_id uuid,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  clean_name text := btrim(coalesce(p_name, ''));
  row_before public.chapter_workstreams;
  moved integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if char_length(clean_name) not between 1 and 60 then
    raise exception 'a workstream name must be 1 to 60 characters' using errcode = '22023';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  select w.* into row_before
  from public.chapter_workstreams w
  where w.id = p_workstream_id and w.chapter_id = caller_chapter and w.archived_at is null
  for update;

  if row_before.id is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;
  if row_before.name = clean_name then
    return pg_catalog.jsonb_build_object('id', row_before.id, 'name', clean_name, 'movedTasks', 0);
  end if;

  begin
    update public.chapter_workstreams set name = clean_name where id = row_before.id;
  exception when unique_violation then
    -- Merging two workstreams is a different, lossier operation than renaming
    -- one, and it needs its own confirmation. Refuse rather than silently
    -- merging someone's reporting history.
    raise exception 'that name is already in use in this chapter' using errcode = '23505';
  end;

  update public.chapter_tasks
    set workstream = clean_name
    where chapter_id = caller_chapter and workstream = row_before.name;
  get diagnostics moved = row_count;

  return pg_catalog.jsonb_build_object('id', row_before.id, 'name', clean_name, 'movedTasks', moved);
end;
end
$$;

create or replace function public.preview_chapter_workstream_merge(
  p_source_id uuid,
  p_target_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  source_row public.chapter_workstreams;
  target_row public.chapter_workstreams;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  select w.* into source_row from public.chapter_workstreams w
  where w.id = p_source_id and w.chapter_id = caller_chapter and w.archived_at is null;
  select w.* into target_row from public.chapter_workstreams w
  where w.id = p_target_id and w.chapter_id = caller_chapter and w.archived_at is null;

  if source_row.id is null or target_row.id is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;
  if source_row.id = target_row.id then
    raise exception 'a workstream cannot be merged into itself' using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object(
    'sourceName', source_row.name,
    'targetName', target_row.name,
    -- Live cards that will change name.
    'movingTasks', (
      select pg_catalog.count(*) from public.chapter_tasks t
      where t.chapter_id = caller_chapter and t.workstream = source_row.name and t.deleted_at is null),
    -- Finished cards move too, which is the part that changes history: every
    -- past report attributing this work to the source name will attribute it
    -- to the target name from now on. Counted separately so the dialog can
    -- say so instead of burying it in one total.
    'movingDoneTasks', (
      select pg_catalog.count(*) from public.chapter_tasks t
      where t.chapter_id = caller_chapter and t.workstream = source_row.name
        and t.deleted_at is null and t.status = 'done'),
    'targetExistingTasks', (
      select pg_catalog.count(*) from public.chapter_tasks t
      where t.chapter_id = caller_chapter and t.workstream = target_row.name and t.deleted_at is null)
  );
end
$$;

create or replace function public.merge_chapter_workstreams(p_source_id uuid, p_target_id uuid, p_expected_moving integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  source_row public.chapter_workstreams;
  target_row public.chapter_workstreams;
  moved integer;
  actual_moving integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  select w.* into source_row from public.chapter_workstreams w
  where w.id = p_source_id and w.chapter_id = caller_chapter and w.archived_at is null for update;
  select w.* into target_row from public.chapter_workstreams w
  where w.id = p_target_id and w.chapter_id = caller_chapter and w.archived_at is null for update;

  if source_row.id is null or target_row.id is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;
  if source_row.id = target_row.id then
    raise exception 'a workstream cannot be merged into itself' using errcode = '22023';
  end if;

  -- Optimistic concurrency against the preview the coordinator actually read.
  -- Someone else filing three cards between the dialog opening and the button
  -- being pressed should not silently widen an irreversible operation.
  select pg_catalog.count(*) into actual_moving
  from public.chapter_tasks t
  where t.chapter_id = caller_chapter and t.workstream = source_row.name and t.deleted_at is null;

  if p_expected_moving is not null then
    if actual_moving <> p_expected_moving then
      raise exception 'this workstream changed while you were looking at it; review the merge again'
        using errcode = 'PT409';
    end if;
  end if;

  -- The old empty-removal screen called merge with an expected count of zero.
  -- Keep its successful response shape without rewriting any historical tasks.
  if actual_moving = 0 then
    perform public.archive_empty_chapter_workstream(source_row.id);
    return pg_catalog.jsonb_build_object(
      'targetId', target_row.id, 'targetName', target_row.name,
      'removedName', source_row.name, 'movedTasks', 0
    );
  end if;

  -- Cards first: the target name already exists, so the assert trigger passes
  -- and there is no window where a card names a list row that is gone.
  update public.chapter_tasks
    set workstream = target_row.name
    where chapter_id = caller_chapter and workstream = source_row.name;
  get diagnostics moved = row_count;

  delete from public.chapter_workstreams where id = source_row.id;

  return pg_catalog.jsonb_build_object(
    'targetId', target_row.id,
    'targetName', target_row.name,
    'removedName', source_row.name,
    'movedTasks', moved
  );
end;
end;
end;
$function$;

create or replace function public.ensure_chapter_default_workstream()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  caller_chapter text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'chapter required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chapter_workstreams:default:' || caller_chapter, 509));
  if not exists (select 1 from public.chapter_workstreams w where w.chapter_id = caller_chapter and w.archived_at is null) then
    insert into public.chapter_workstreams (chapter_id, name, created_by)
    values (caller_chapter, 'General', null)
    on conflict (chapter_id, name) do nothing;
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', w.id, 'name', w.name) order by w.name, w.id)
    from public.chapter_workstreams w
    where w.chapter_id = caller_chapter and w.archived_at is null
  ), '[]'::jsonb);
end;
$function$;

-- #11120: rebuilt on #11906's installed body (20261203145626), adding only the
-- active-workstream filter, so #11906's current intake owner authority stays.
do $guard$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.convert_member_intake_report(uuid,text,uuid)'::regprocedure))
    is distinct from 'c9af23d96be0cd65a93eab75a688f94e' then
    raise exception 'unreviewed predecessor: public.convert_member_intake_report';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION public.convert_member_intake_report(p_report_id uuid, p_target text, p_space_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  learning_parent uuid;
  learning_report jsonb;
  caller uuid := (select auth.uid());
  report_row public.member_intake_reports%rowtype;
  updated public.member_intake_reports%rowtype;
  target_id uuid;
  attachment_id uuid;
  ref text;
  attempts integer := 0;
  case_type text;
  outcome_owner uuid;
  outcome_roles text[];
  outcome_owner_name text;
  outcome_owner_is_steward boolean := false;
  outcome_owner_is_coordinator boolean := false;
  task_workstream text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_target is null or p_target not in ('case', 'task', 'thread') then
    raise exception 'invalid intake conversion target' using errcode = '22023';
  end if;

  select r.* into report_row
  from public.member_intake_reports r
  join (select access_row.* from public.member_profiles access_row where (private.chapter_member_readable(access_row.id))) caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;
  -- A retried request is safe. Repeating the same target returns the existing
  -- result; changing targets after conversion is refused.
  if pg_catalog.num_nonnulls(report_row.case_id, report_row.task_id, report_row.thread_id) > 0 then
    target_id := case p_target
      when 'case' then report_row.case_id
      when 'task' then report_row.task_id
      when 'thread' then report_row.thread_id
    end;
    if target_id is null then
      raise exception 'intake report already converted to another target' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'report', pg_catalog.to_jsonb(report_row),
      'target', p_target,
      'targetId', target_id
    );
  end if;
  if report_row.status = 'closed' then
    raise exception 'closed intake reports cannot be converted' using errcode = '22023';
  end if;

  -- A retained assignee may have lost their chapter authority. In that case
  -- conversion leaves the report unassigned rather than transferring it.
  outcome_owner := coalesce(report_row.assigned_to, caller);
  outcome_roles := private.intake_owner_roles(outcome_owner, report_row.chapter_id);
  if pg_catalog.cardinality(outcome_roles) = 0 then
    outcome_owner := null;
  end if;

  if p_target = 'case' then
    case_type := case report_row.category when 'safety' then 'Safety' else 'Other' end;
    select p.full_name,
           'steward' = any(outcome_roles),
           'coordinator' = any(outcome_roles)
      into outcome_owner_name, outcome_owner_is_steward, outcome_owner_is_coordinator
    from public.member_profiles p
    where p.id = outcome_owner;
    loop
      attempts := attempts + 1;
      ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
      begin
        insert into public.member_cases (
          user_id, reference, title, case_type, articles, step, status,
          steward_user_id, steward_name, coordinator_user_id, coordinator_name, assigned_at
        ) values (
          report_row.reporter_id,
          ref,
          pg_catalog.left('Intake follow-up: ' || report_row.title, 200),
          case_type,
          '',
          'Intake',
          'active',
          case when outcome_owner_is_steward then outcome_owner else null end,
          case when outcome_owner_is_steward then outcome_owner_name else null end,
          case when outcome_owner_is_coordinator then outcome_owner else null end,
          case when outcome_owner_is_coordinator then outcome_owner_name else null end,
          case when outcome_owner_is_steward or outcome_owner_is_coordinator then now() else null end
        ) returning id into target_id;
        exit;
      exception when unique_violation then
        if attempts >= 5 then
          raise exception 'could not allocate a case reference' using errcode = '23505';
        end if;
      end;
    end loop;
  elsif p_target = 'task' then
    -- Standard Task defaults are deliberate. Sensitive report text is not
    -- copied into the card; the attachment is an authorized in-app link whose
    -- destination remains protected by intake RLS.
    -- `General` is preferred while it exists, but workstream rename is a
    -- supported chapter operation. Lock the chosen row so a concurrent rename
    -- cannot invalidate it between selection and the task trigger's check.
    select w.name into task_workstream
    from public.chapter_workstreams w
    where w.chapter_id = report_row.chapter_id and w.archived_at is null
    order by (w.name = 'General') desc, w.name, w.id
    limit 1
    for key share of w;

    if task_workstream is null then
      raise exception 'chapter has no available task workstream' using errcode = '22023';
    end if;

    insert into public.chapter_tasks (
      title, description, status, priority, task_type, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index
    ) values (
      'Follow up on intake report', '', 'to_do', 'medium', 'general', task_workstream,
      null, null, null, 0, false, false, 0
    ) returning id into target_id;

    insert into public.chapter_task_attachments (
      task_id, chapter_id, label, record_url, created_by
    ) values (
      target_id,
      report_row.chapter_id,
      'Authorized intake report',
      '/m/organize?intake=' || report_row.id::text,
      caller
    ) returning id into attachment_id;

    insert into public.chapter_task_activity (
      task_id, chapter_id, actor_id, action, to_value
    ) values (
      target_id, report_row.chapter_id, caller, 'attachment_added', attachment_id::text
    );
  else
    if p_space_id is null or not exists (
      select 1
      from public.chapter_spaces s
      where s.id = p_space_id
        and s.chapter_id = report_row.chapter_id
        and s.archived_at is null
        and private.can_read_chapter_space(s)
    ) then
      raise exception 'choose an available same-chapter space' using errcode = '22023';
    end if;

    insert into public.chapter_threads (space_id, title, kind)
    values (p_space_id, 'Intake follow-up', 'intake')
    returning id into target_id;
  end if;

  update public.member_intake_reports r
     set status = 'in_progress',
         assigned_to = outcome_owner,
         case_id = case when p_target = 'case' then target_id else null end,
         task_id = case when p_target = 'task' then target_id else null end,
         thread_id = case when p_target = 'thread' then target_id else null end
   where r.id = report_row.id
  returning r.* into updated;

  -- The created case or task keeps the report as it stood and as conversion
  -- left it, so undoing the creation puts the report back.
  learning_report := pg_catalog.jsonb_build_object('intake_report', pg_catalog.jsonb_build_object('id', report_row.id,
    'before', private.learning_intake_report_fields(report_row), 'after', private.learning_intake_report_fields(updated)));
  if p_target = 'case' then
    perform private.learning_casework_journal('case_intake_convert', target_id, false, learning_report);
  elsif p_target = 'task' then
    learning_parent := private.learning_journal_append('task_create', 'public.chapter_tasks', target_id::text, null,
      private.learning_fingerprint(private.learning_task_state(target_id) - 'order_index'), null, learning_report);
    perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_id::text, learning_parent,
      private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_id::text)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'report', pg_catalog.to_jsonb(updated),
    'target', p_target,
    'targetId', target_id
  );
end;
end;
end;
$function$;

create or replace function public.create_chapter_task_from_template(
  p_template_key text,
  p_title text,
  p_workstream text,
  p_fields jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  locked_caller_role text;
  locked_reviewer_role text;
  selected_template private.chapter_task_template_catalog%rowtype;
  initial_step private.chapter_task_template_flow_steps%rowtype;
  clean_workstream text;
  checklist_body text := '';
  scheduled_value date;
  start_value time;
  end_value time;
  venue_value text;
  review_value text;
  reviewer_value uuid;
  contact_value text;
  follow_up_value date;
  category_value text;
  source_value text;
  occurred_value date;
  severity_value text;
  task_start date;
  task_due date;
  inserted_task public.chapter_tasks%rowtype;
  inserted_detail public.chapter_task_template_details%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Preserve the organization policy that requires an enrolled, verified
  -- second factor before any staff grant is effective. The scoped row lock
  -- below is still required to keep that effective grant stable through the
  -- write; member_has_role is the policy gate, not a substitute for the lock.
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 160 then
    raise exception 'task title invalid' using errcode = '22023';
  end if;

  -- The held profile and one held effective staff grant, so a revoke or
  -- chapter move cannot race the write. The staff check above accepts an
  -- organization grant of the caller's chapter or a chapter grant, and role
  -- grants are now written as organization grants, so those are held first;
  -- a legacy role row still counts (#8391).
  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller
  for share of p;
  select org_role.role into locked_caller_role
  from public.organization_role_grants org_role
  join public.chapters caller_chapter_row on caller_chapter_row.organization_id = org_role.organization_id
  where caller_chapter_row.id = caller_chapter
    and org_role.user_id = caller
    and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  order by org_role.role
  limit 1
  for share of org_role;
  if locked_caller_role is null then
    select chapter_role.role into locked_caller_role
    from public.member_role_chapters chapter_role
    where chapter_role.user_id = caller
      and chapter_role.chapter_id = caller_chapter
      and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
    order by chapter_role.role
    limit 1
    for share of chapter_role;
  end if;
  if locked_caller_role is null then
    select staff_role.role into locked_caller_role
    from public.member_roles staff_role
    where staff_role.user_id = caller
      and staff_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
      and (staff_role.chapter_id is null or staff_role.chapter_id = caller_chapter)
    order by (staff_role.chapter_id = caller_chapter) desc, staff_role.role
    limit 1
    for share of staff_role;
  end if;
  if caller_chapter is null or locked_caller_role is null then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select c.* into selected_template
  from private.chapter_task_template_catalog c
  where c.template_key = p_template_key and c.active;
  if selected_template.template_key is null then
    raise exception 'template unavailable' using errcode = '22023';
  end if;

  select w.name into clean_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
    and lower(w.name) = lower(btrim(coalesce(p_workstream, '')))
  order by w.id
  limit 1
  for share of w;
  if clean_workstream is null then
    raise exception 'workstream unavailable' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_typeof(coalesce(p_fields, 'null'::jsonb)) <> 'object'
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_fields) submitted(field_key)
       where not exists (
         select 1 from private.chapter_task_template_fields f
         where f.template_key = selected_template.template_key
           and f.field_key = submitted.field_key
       )
     )
     or exists (
       select 1 from private.chapter_task_template_fields f
       where f.template_key = selected_template.template_key and f.required
         and (not p_fields ? f.field_key or nullif(btrim(p_fields ->> f.field_key), '') is null)
     ) then
    raise exception 'template fields invalid' using errcode = '22023';
  end if;

  begin
    if selected_template.template_key = 'meeting_event' then
      if pg_catalog.jsonb_typeof(p_fields->'scheduled_on') <> 'string'
         or (p_fields->>'scheduled_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'venue_mode') <> 'string' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      scheduled_value := (p_fields->>'scheduled_on')::date;
      venue_value := p_fields->>'venue_mode';
      if venue_value not in ('in_person','phone','video','hybrid') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'starts_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'starts_at') <> 'string'
           or (p_fields->>'starts_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        start_value := (p_fields->>'starts_at')::time;
      end if;
      if nullif(p_fields->>'ends_at', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'ends_at') <> 'string'
           or (p_fields->>'ends_at') !~ '^\d{2}:\d{2}$' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        end_value := (p_fields->>'ends_at')::time;
      end if;
      if end_value is not null and (start_value is null or end_value <= start_value) then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      task_start := scheduled_value;
      task_due := scheduled_value;
    elsif selected_template.template_key = 'review_approval' then
      review_value := p_fields->>'review_kind';
      if pg_catalog.jsonb_typeof(p_fields->'review_kind') <> 'string'
         or review_value not in ('document','publication','decision','other') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      if nullif(p_fields->>'reviewer_id', '') is not null then
        if pg_catalog.jsonb_typeof(p_fields->'reviewer_id') <> 'string' then
          raise exception 'template fields invalid' using errcode = '22023';
        end if;
        reviewer_value := (p_fields->>'reviewer_id')::uuid;
        locked_reviewer_role := null;
        -- The reviewer is eligible exactly as the offered reviewer roster
        -- offers it (actor_has_chapter_staff_role), and its profile and one
        -- effective grant are held through the write.
        perform 1 from public.member_profiles p
          where p.id = reviewer_value and p.chapter_id = caller_chapter
          for share of p;
        if found and private.actor_has_chapter_staff_role(reviewer_value, caller_chapter) then
          select org_role.role into locked_reviewer_role
            from public.organization_role_grants org_role
            join public.chapters reviewer_chapter on reviewer_chapter.organization_id = org_role.organization_id
            where reviewer_chapter.id = caller_chapter
              and org_role.user_id = reviewer_value
              and org_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            order by org_role.role
            limit 1
            for share of org_role;
          if locked_reviewer_role is null then
            select chapter_role.role into locked_reviewer_role
              from public.member_role_chapters chapter_role
              where chapter_role.user_id = reviewer_value
                and chapter_role.chapter_id = caller_chapter
                and chapter_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
              order by chapter_role.role
              limit 1
              for share of chapter_role;
          end if;
          if locked_reviewer_role is null then
            select reviewer_role.role into locked_reviewer_role
              from public.member_roles reviewer_role
              where reviewer_role.user_id = reviewer_value
                and reviewer_role.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
                and (reviewer_role.chapter_id is null or reviewer_role.chapter_id = caller_chapter)
              order by (reviewer_role.chapter_id = caller_chapter) desc, reviewer_role.role
              limit 1
              for share of reviewer_role;
          end if;
        end if;
        if locked_reviewer_role is null then
          raise exception 'reviewer must belong to this chapter' using errcode = '22023';
        end if;
      end if;
    elsif selected_template.template_key = 'member_follow_up' then
      contact_value := p_fields->>'contact_method';
      if pg_catalog.jsonb_typeof(p_fields->'contact_method') <> 'string'
         or contact_value not in ('phone','email','in_person','message','other')
         or pg_catalog.jsonb_typeof(p_fields->'follow_up_on') <> 'string'
         or (p_fields->>'follow_up_on') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      follow_up_value := (p_fields->>'follow_up_on')::date;
      task_due := follow_up_value;
    elsif selected_template.template_key = 'document_request' then
      category_value := p_fields->>'record_category';
      source_value := p_fields->>'record_source';
      if pg_catalog.jsonb_typeof(p_fields->'record_category') <> 'string'
         or category_value not in ('workplace_record','policy','correspondence','other')
         or pg_catalog.jsonb_typeof(p_fields->'record_source') <> 'string'
         or source_value not in ('member','employer','union','third_party') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
    elsif selected_template.template_key = 'issue_incident' then
      severity_value := p_fields->>'incident_severity';
      if pg_catalog.jsonb_typeof(p_fields->'occurred_on') <> 'string'
         or (p_fields->>'occurred_on') !~ '^\d{4}-\d{2}-\d{2}$'
         or pg_catalog.jsonb_typeof(p_fields->'incident_severity') <> 'string'
         or severity_value not in ('low','medium','high','urgent') then
        raise exception 'template fields invalid' using errcode = '22023';
      end if;
      occurred_value := (p_fields->>'occurred_on')::date;
      task_start := occurred_value;
    end if;
  exception
    when invalid_text_representation or datetime_field_overflow then
      raise exception 'template fields invalid' using errcode = '22023';
  end;

  select s.* into initial_step
  from private.chapter_task_template_flow_steps s
  where s.template_key = selected_template.template_key
  order by s.position
  limit 1;

  select coalesce(pg_catalog.string_agg('- [ ] ' || item.label_en, pg_catalog.chr(10) order by item.position), '')
    into checklist_body
  from private.chapter_task_template_checklist_items item
  where item.template_key = selected_template.template_key;

  perform pg_catalog.set_config('sg.creating_template_task', '1', true);
  insert into public.chapter_tasks (
    chapter_id, title, description, status, priority, workstream,
    assignee_name, start_date, due_date, task_type, created_by, updated_by
  ) values (
    caller_chapter, btrim(p_title), checklist_body, selected_template.default_status,
    selected_template.default_priority, clean_workstream, '', task_start, task_due,
    selected_template.template_key, caller, caller
  ) returning * into inserted_task;

  insert into public.chapter_task_template_details (
    task_id, chapter_id, template_key, flow_step,
    scheduled_on, starts_at, ends_at, venue_mode,
    review_kind, reviewer_id, contact_method, follow_up_on,
    record_category, record_source, occurred_on, incident_severity,
    created_by, updated_by
  ) values (
    inserted_task.id, inserted_task.chapter_id, selected_template.template_key, initial_step.step_key,
    scheduled_value, start_value, end_value, venue_value,
    review_value, reviewer_value, contact_value, follow_up_value,
    category_value, source_value, occurred_value, severity_value,
    caller, caller
  ) returning * into inserted_detail;

  perform private.notify_chapter_task_template_change(
    inserted_task.id, caller, selected_template.notification_copy_key
  );

  perform private.learning_task_journal('task_create', inserted_task.id, null);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(inserted_task),
    'details', pg_catalog.to_jsonb(inserted_detail)
  );
end;
end
$$;

create or replace function public.create_chapter_task_from_source(p_source_kind text, p_source_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  learning_parent uuid;
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid;
  clean_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_source_kind, '')));
  clean_source_id text := pg_catalog.btrim(coalesce(p_source_id, ''));
  source_uuid uuid;
  source_found boolean := false;
  source_is_current boolean := true;
  task_title text;
  attachment_label text;
  record_url text;
  task_workstream text;
  message_owner uuid;
  message_conversation uuid;
  case_row public.member_cases%rowtype;
  task_row public.chapter_tasks%rowtype;
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean_kind not in ('message', 'broadcast', 'notification', 'survey', 'case')
     or clean_source_id = ''
     or pg_catalog.char_length(clean_source_id) > 200 then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  if clean_kind in ('message', 'notification', 'case') then
    begin
      source_uuid := clean_source_id::uuid;
      clean_source_id := source_uuid::text;
    exception when invalid_text_representation then
      raise exception 'source unavailable' using errcode = '22023';
    end;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));

  select p.chapter_id, c.organization_id into caller_chapter, caller_org
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null then
    raise exception 'source unavailable' using errcode = '22023';
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  case clean_kind
    when 'message' then
      select m.user_id, m.conversation_id into message_owner, message_conversation
      from public.member_messages m
      where m.id = source_uuid
        and m.learning_removal_held_at is null
        and m.sender_kind = 'member'
        and (
          m.user_id = caller
          or public.staff_can_see_user(m.user_id, 'steward')
        );
      source_found := found;
      task_title := 'Follow up on member message';
      attachment_label := 'Authorized member message';
      record_url := case when message_owner = caller
        then '/m/messages?conversation=' || message_conversation::text
        else '/m/steward?thread=' || message_conversation::text
      end;
    when 'broadcast' then
      select b.retracted_at is null into source_is_current
      from public.member_broadcasts b
      where b.id = clean_source_id
        and b.organization_id is not null
        and caller_org is not null
        and b.organization_id = caller_org
        and private.can_read_member_broadcast(b.id);
      source_found := found;
      task_title := 'Review chapter broadcast';
      attachment_label := 'Authorized chapter broadcast';
      record_url := '/m/messages?broadcast=' || clean_source_id;
    when 'notification' then
      select true into source_found
      from public.member_notifications n
      where n.id = source_uuid
        and n.user_id = caller;
      source_found := found;
      task_title := 'Review notification';
      attachment_label := 'Authorized notification';
      record_url := '/m/messages?notification=' || clean_source_id;
    when 'survey' then
      select s.active into source_is_current
      from public.member_surveys s
      where s.id = clean_source_id
        and s.chapter_id is not null
        and s.chapter_id = caller_chapter;
      source_found := found;
      task_title := 'Follow up on survey';
      attachment_label := 'Authorized survey';
      record_url := '/m/voting?survey=' || clean_source_id;
    when 'case' then
      select c.* into case_row
      from public.member_cases c
      where c.id = source_uuid and private.casework_can_read(c.id)
        and (
          c.user_id = caller
          or (
            c.steward_user_id = caller
            and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, c.user_id, array['steward']))
          )
          or public.staff_can_see_user(c.user_id, 'coordinator')
        );
      source_found := found;
      source_is_current := case_row.status = 'active';
      task_title := 'Follow up on grievance';
      attachment_label := 'Authorized grievance';
      record_url := case
        when case_row.user_id = caller then '/m/cases?case=' || clean_source_id
        when case_row.steward_user_id = caller
          and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, case_row.user_id, array['steward']))
          then '/m/steward?case=' || clean_source_id
        else '/m/coordinator?case=' || clean_source_id
      end;
  end case;

  if not source_found then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      caller_chapter || pg_catalog.chr(31) || clean_kind || pg_catalog.chr(31) || clean_source_id,
      0
    )
  );

  select a.* into attachment_row
  from public.chapter_task_attachments a
  where a.chapter_id = caller_chapter
    and a.source_kind = clean_kind
    and a.source_id = clean_source_id;
  if found then
    select t.* into task_row
    from public.chapter_tasks t
    where t.id = attachment_row.task_id and t.deleted_at is null;
    if not found then
      raise exception 'linked task was archived' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
      'created', false
    );
  end if;

  if not source_is_current then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  select w.name into task_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
  order by
    (pg_catalog.lower(pg_catalog.btrim(w.name)) = 'general') desc,
    pg_catalog.lower(pg_catalog.btrim(w.name)),
    w.name,
    w.id
  limit 1
  for key share of w;
  if task_workstream is null then
    raise exception 'chapter has no available task workstream' using errcode = '22023';
  end if;

  insert into public.chapter_tasks (
    title, description, status, priority, task_type, workstream,
    assignee_id, start_date, due_date, progress, blocked, milestone, order_index
  ) values (
    task_title, '', 'to_do', 'medium', 'general', task_workstream,
    null, null, null, 0, false, false, 0
  ) returning * into task_row;

  insert into public.chapter_task_attachments (
    task_id, chapter_id, label, record_url, created_by, source_kind, source_id
  ) values (
    task_row.id, caller_chapter, attachment_label, record_url, caller,
    clean_kind, clean_source_id
  ) returning * into attachment_row;

  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, to_value
  ) values (
    task_row.id, caller_chapter, caller, 'attachment_added', attachment_row.id::text
  );

  learning_parent := private.learning_task_journal('task_create', task_row.id, null);
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_row.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(task_row),
    'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
    'created', true
  );
end;
end
$function$;

create or replace function public.create_connected_workflow_task(
  p_kind text,
  p_id text,
  p_chapter_id text default null,
  p_organization_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  learning_parent uuid;
  caller uuid := (select auth.uid());
  caller_chapter text;
  src jsonb;
  src_id text;
  storage_kind text;
  task_title text;
  attachment_label text;
  task_workstream text;
  task_row public.chapter_tasks%rowtype;
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    perform private.cw_fail('not_authorized', '42501', 'authentication required');
  end if;
  if p_kind is null or p_kind not in ('private_message', 'channel_post', 'event', 'task_message') then
    perform private.cw_fail('capability_unavailable', '22023', 'task creation is not offered for this source', 'not_offered');
  end if;

  -- Same serialization the chapter switcher uses, so the caller's chapter is
  -- authorized and used under one lock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
  select p.chapter_id into caller_chapter from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
  end if;
  if not private.member_has_chapter_staff_grant(
       caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    perform private.cw_fail('not_authorized', '42501', 'staff role required', 'staff_grant_required');
  end if;

  src := private.cw_resolve_source(caller, p_kind, p_id);
  if not coalesce((src ->> 'ok')::boolean, false) then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
  end if;
  if not private.cw_scope_matches(src, p_chapter_id, p_organization_id) then
    perform private.cw_fail('scope_changed', '22023', 'source scope changed');
  end if;
  -- A task is created in the caller's CURRENT chapter for a source of that same
  -- chapter. A stale reference (the caller switched chapter after opening it)
  -- never lands work in a different chapter than the source belongs to.
  if src ->> 'chapterId' is distinct from caller_chapter then
    perform private.cw_fail('scope_changed', '22023', 'source is not in your current chapter', 'chapter_mismatch');
  end if;
  if p_kind = 'task_message' then
    -- The message already belongs to a task. Open that task (never create a
    -- second one) for staff of this chapter, under the ordinary task read predicate.
    select t.* into task_row from public.chapter_tasks t
    where t.id = (src ->> 'taskId')::uuid and t.deleted_at is null;
    if not found or not private.cw_task_readable(caller, task_row.id) then
      perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
    end if;
    return pg_catalog.jsonb_build_object(
      'created', false,
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', null,
      'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
      'href', '/m/tasks?task=' || task_row.id::text);
  end if;
  src_id := src ->> 'id';
  storage_kind := case p_kind when 'private_message' then 'message' else p_kind end;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      caller_chapter || pg_catalog.chr(31) || storage_kind || pg_catalog.chr(31) || src_id, 0));

  select a.* into attachment_row
  from public.chapter_task_attachments a
  where a.chapter_id = caller_chapter and a.source_kind = storage_kind and a.source_id = src_id;
  if found then
    select t.* into task_row from public.chapter_tasks t
    where t.id = attachment_row.task_id and t.deleted_at is null;
    if not found then
      perform private.cw_fail('capability_unavailable', '22023', 'linked task was deleted', 'linked_task_deleted');
    end if;
    return pg_catalog.jsonb_build_object(
      'created', false,
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
      'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
      'href', '/m/tasks?task=' || task_row.id::text);
  end if;

  if src ->> 'state' = 'removed' then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable', 'source_removed');
  end if;

  task_title := case p_kind
    when 'private_message' then case when src ->> 'senderKind' = 'member' then 'Follow up on member message' else 'Follow up on message' end
    when 'channel_post' then 'Follow up on channel post'
    else 'Follow up on event' end;
  attachment_label := case p_kind
    when 'private_message' then case when src ->> 'senderKind' = 'member' then 'Authorized member message' else 'Authorized message' end
    when 'channel_post' then 'Authorized channel post'
    else 'Authorized event' end;

  select w.name into task_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
  order by
    (pg_catalog.lower(pg_catalog.btrim(w.name)) = 'general') desc,
    pg_catalog.lower(pg_catalog.btrim(w.name)),
    w.name,
    w.id
  limit 1
  for key share of w;
  if task_workstream is null then
    perform private.cw_fail('capability_unavailable', '22023', 'chapter has no available task workstream', 'no_workstream');
  end if;

  insert into public.chapter_tasks (
    title, description, status, priority, task_type, workstream,
    assignee_id, start_date, due_date, progress, blocked, milestone, order_index
  ) values (
    task_title, '', 'to_do', 'medium', 'general', task_workstream,
    null, null, null, 0, false, false, 0
  ) returning * into task_row;

  insert into public.chapter_task_attachments (
    task_id, chapter_id, label, record_url, created_by, source_kind, source_id
  ) values (
    task_row.id, caller_chapter, attachment_label, src ->> 'href', caller, storage_kind, src_id
  ) returning * into attachment_row;

  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, to_value
  ) values (
    task_row.id, caller_chapter, caller, 'attachment_added', attachment_row.id::text
  );

  learning_parent := private.learning_task_journal('task_create', task_row.id, null);
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_row.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'created', true,
    'task', pg_catalog.to_jsonb(task_row),
    'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
    'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
    'href', '/m/tasks?task=' || task_row.id::text);
end;
end;
$function$;

create or replace function public.restore_chapter_task(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  task_row public.chapter_tasks%rowtype;
  archived_workstream_id uuid;
  learning_before jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));

  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller;
  if caller_chapter is null or not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select t.* into task_row
  from public.chapter_tasks t
  where t.id = p_task_id
    and t.chapter_id = caller_chapter
    and t.deleted_at is not null
  for update of t;

  if task_row.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;
  select w.id into archived_workstream_id from public.chapter_workstreams w
  where w.chapter_id = task_row.chapter_id and w.name = task_row.workstream and w.archived_at is not null;
  if archived_workstream_id is not null then
    -- Both web and phone can recover a task into its original workstream.
    -- The scoped workstream restore runs in the same transaction; a failed
    -- task restore rolls it back too.
    perform public.restore_chapter_workstream(archived_workstream_id);
  end if;
  learning_before := private.learning_task_state(task_row.id);

  update public.chapter_tasks
    set deleted_at = null, deleted_by = null
    where id = task_row.id
    returning * into task_row;
  perform private.learning_task_journal('task_restore', task_row.id, learning_before);

  if task_row.assignee_id is not null and task_row.assignee_id <> caller then
    perform private.notify_member(task_row.assignee_id, 'task.restored',
      pg_catalog.jsonb_build_object('name',
        coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Someone')),
      'tasks');
  end if;

  return pg_catalog.jsonb_build_object('id', task_row.id, 'restored', true, 'task', pg_catalog.to_jsonb(task_row));
end;
end
$function$;

create or replace function private.issue_new_member_starter_items(
  p_organization_id uuid, p_user_id uuid, p_added_by uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  v_chapter text;
  v_chapter_name text;
  v_name text;
  v_lang text;
  v_checklist text;
  v_line text;
  v_workstream text;
  v_claims text;
  v_claim_sub text;
begin
  if p_organization_id is null or p_user_id is null then
    return false;
  end if;
  if not private.organization_feature_enabled(p_organization_id, 'features.guidance_onboarding.new_member_starter_items') then
    return false;
  end if;
  -- Resolve the member's active chapter before claiming issuance. A member
  -- without one can be retried after chapter assignment.
  select nullif(pg_catalog.btrim(p.full_name), ''), case when p.language = 'es' then 'es' else 'en' end, c.id, c.name
  into v_name, v_lang, v_chapter, v_chapter_name
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id and c.organization_id = p_organization_id
    and exists (select 1 from public.member_chapter_memberships m
      where m.user_id = p.id and m.chapter_id = c.id and m.status = 'active')
  where p.id = p_user_id;

  if v_chapter is null then
    return false;
  end if;
  -- Exactly one set per membership, claimed only when a task can be created.
  update public.organization_memberships
  set starter_items_issued_at = pg_catalog.clock_timestamp()
  where organization_id = p_organization_id and user_id = p_user_id
    and status = 'active' and starter_items_issued_at is null;
  if not found then
    return false;
  end if;

    -- The organization's own active onboarding steps become the checklist,
    -- within the task description bound.
    v_checklist := '';
    for v_line in
      select '- [ ] ' || pg_catalog.btrim(s.title) from public.organization_onboarding_steps s
      where s.organization_id = p_organization_id and s.active
      order by s.position, s.id limit 100
    loop
      exit when pg_catalog.char_length(v_checklist) + pg_catalog.char_length(v_line) + 1 > 2000;
      v_checklist := v_checklist || case when v_checklist = '' then '' else pg_catalog.chr(10) end || v_line;
    end loop;
    -- A task must name one of the chapter's workstreams. 'General' is the
    -- column default every chapter was given when workstreams were introduced
    -- (20260728221223); a chapter created since then that has none gets it
    -- here, exactly as that migration did, rather than a task that cannot be
    -- filed.
    select w.name into v_workstream from public.chapter_workstreams w
    where w.chapter_id = v_chapter and w.archived_at is null
    order by (w.name = 'General') desc, w.created_at, w.name
    limit 1;
    if v_workstream is null then
      insert into public.chapter_workstreams (chapter_id, name, created_by)
      values (v_chapter, 'General', null)
      on conflict (chapter_id, name) do nothing;
      v_workstream := 'General';
    end if;
    v_claims := pg_catalog.current_setting('request.jwt.claims', true);
    v_claim_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user_id::text, true);
    insert into public.chapter_tasks (
      chapter_id, title, description, status, priority, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index, task_type
    ) values (
      v_chapter, case when v_lang = 'es' then 'Primeros pasos' else 'Get started' end,
      v_checklist, 'to_do', 'medium', v_workstream,
      p_user_id, null, null, 0, false, false, 0, 'general'
    );
    perform pg_catalog.set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(v_claim_sub, ''), true);
  -- The mentor prompt goes to the person who added the member, only while
  -- they are still an active member of the same organization.
  if p_added_by is not null and p_added_by <> p_user_id and v_name is not null and exists (
    select 1 from public.organization_memberships om
    where om.organization_id = p_organization_id and om.user_id = p_added_by and om.status = 'active'
  ) then
    perform private.notify_member(p_added_by, 'member.mentor_pairing',
      pg_catalog.jsonb_build_object('name', v_name, 'chapter', coalesce(v_chapter_name, '')), 'general');
  end if;
  return true;
end;

end;
$function$;

-- #11120: Learning Period undo of a task delete restores the task's
-- since-archived workstream. Replace only the reviewed live definition.
do $guard$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.learning_undo_task(text,jsonb)'::regprocedure))
    is distinct from '3a4da31afeb8a678192c7ca96cb1707a' then
    raise exception 'unreviewed predecessor: private.learning_undo_task';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION private.learning_undo_task(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  task_row public.chapter_tasks%rowtype;
  wanted uuid[];
  current_ids uuid[];
  was_live boolean;
  caller_name text;
  recipient uuid;
begin
  if p_mode = 'lock' then
    perform 1 from public.chapter_tasks t where t.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_task_state(target) - 'order_index';
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'task_create' then return null; end if;
    return image - 'order_index';
  elsif p_mode = 'check' then
    -- Today's rule for changing a task: staff of the task's own chapter.
    select t.* into task_row
    from public.chapter_tasks t
    join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
    where t.id = target;
    if task_row.id is null or not private.member_has_chapter_staff_grant(task_row.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
      raise exception 'you can no longer change this task' using errcode = '42501';
    end if;
    -- Undoing a creation hides the task; refuse when someone else's
    -- check-off work hangs off it, which would be hidden with it.
    if p_entry ->> 'action_kind' = 'task_create' and (
        exists (select 1 from private.task_checkoff_lists l where l.task_id = target and l.created_by is distinct from caller)
        or exists (select 1 from private.task_checkoff_entries e
          where e.task_id = target and e.actioned_by is not null and e.actioned_by is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id)) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  select p.full_name into caller_name from public.member_profiles p where p.id = caller;
  if p_entry ->> 'action_kind' = 'task_create' then
    update public.chapter_tasks t
    set deleted_at = pg_catalog.now(), deleted_by = caller
    where t.id = target and t.deleted_at is null
    returning t.* into task_row;
    -- The task goes away as a deletion does, and its assignee hears so.
    if task_row.assignee_id is not null and task_row.assignee_id <> caller then
      perform private.notify_member(task_row.assignee_id, 'task.deleted',
        pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
    end if;
    -- An intake report converted into the task goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;

  select t.deleted_at is null into was_live from public.chapter_tasks t where t.id = target;
  -- #11120: a live before-image returns the task to its workstream. When that
  -- workstream was archived after the task left the board, restore it first
  -- through the scoped staff restore, in this transaction. A chapter has at
  -- most one workstream of a name (unique chapter_id, name).
  if (image ->> 'live')::boolean then
    declare
      archived_workstream uuid;
    begin
      select w.id into archived_workstream
      from public.chapter_tasks t
      join public.chapter_workstreams w on w.chapter_id = t.chapter_id and w.name = image ->> 'workstream'
      where t.id = target and w.archived_at is not null
      for update of w;
      if archived_workstream is not null then
        perform public.restore_chapter_workstream(archived_workstream);
      end if;
    end;
  end if;

  update public.chapter_tasks t
  set title = image ->> 'title',
      description = image ->> 'description',
      status = image ->> 'status',
      priority = image ->> 'priority',
      workstream = image ->> 'workstream',
      start_date = (image ->> 'start_date')::date,
      due_date = (image ->> 'due_date')::date,
      progress = (image ->> 'progress')::smallint,
      blocked = (image ->> 'blocked')::boolean,
      milestone = (image ->> 'milestone')::boolean,
      task_type = image ->> 'task_type',
      order_index = coalesce((image ->> 'order_index')::integer, t.order_index),
      deleted_at = case when (image ->> 'live')::boolean then null else coalesce(t.deleted_at, pg_catalog.now()) end,
      deleted_by = case when (image ->> 'live')::boolean then null else coalesce(t.deleted_by, caller) end
  where t.id = target
  returning t.* into task_row;

  -- Assignees as they were, in order, the way set_chapter_task_assignees
  -- writes them, and told the way it tells them: the task's own trigger
  -- notifies the primary assignee it gains or loses, and each co-assignee
  -- added or removed hears so here. What was already sent stays sent; each
  -- person's newest notice matches the task again.
  select coalesce(pg_catalog.array_agg(e.id::uuid order by e.position), '{}') into wanted
  from pg_catalog.jsonb_array_elements_text(coalesce(image -> 'assignee_ids', '[]'::jsonb)) with ordinality as e(id, position);
  select coalesce(pg_catalog.array_agg(a.assignee_id order by a.position), '{}') into current_ids
  from public.chapter_task_assignments a where a.task_id = target;
  if wanted is distinct from current_ids then
    delete from public.chapter_task_assignments a where a.task_id = target;
    insert into public.chapter_task_assignments (task_id, chapter_id, assignee_id, position, assigned_by)
    select target, task_row.chapter_id, ids.assignee_id, ids.ordinality - 1, caller
    from pg_catalog.unnest(wanted) with ordinality as ids(assignee_id, ordinality);
  end if;
  if task_row.assignee_id is distinct from wanted[1] then
    perform pg_catalog.set_config('sg.setting_task_assignees', '1', true);
    update public.chapter_tasks t set assignee_id = wanted[1] where t.id = target;
    -- Only this update skips the assignment sync; later writes in the same
    -- undo (or transaction) get it again.
    perform pg_catalog.set_config('sg.setting_task_assignees', '', true);
  end if;
  for recipient in
    select id from pg_catalog.unnest(wanted) id
    where not (id = any(current_ids)) and id is distinct from wanted[1] and id <> caller
  loop
    perform private.notify_member(recipient, 'task.assigned',
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
  end loop;
  for recipient in
    select id from pg_catalog.unnest(current_ids) id
    where not (id = any(wanted)) and id is distinct from task_row.assignee_id and id <> caller
  loop
    perform private.notify_member(recipient, 'task.unassigned',
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
  end loop;
  -- Putting a deleted task back, or taking a restored one away, tells its
  -- assignee the way soft_delete_chapter_task and restore_chapter_task do,
  -- so the last notice they hold matches the task.
  if was_live is distinct from (image ->> 'live')::boolean
     and wanted[1] is not null and wanted[1] <> caller then
    perform private.notify_member(wanted[1],
      case when (image ->> 'live')::boolean then 'task.restored' else 'task.deleted' end,
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
  end if;
  return null;
end;
end;
$function$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'function' and schema_name = 'private'
  and object_name in ('assert_chapter_workstream()', 'broadcast_chapter_workstream_change()',
    'issue_new_member_starter_items(p_organization_id uuid, p_user_id uuid, p_added_by uuid)',
    'learning_undo_task(p_mode text, p_entry jsonb)',
    'require_workstream_archive_chapter()'))
  or (kind = 'function' and schema_name = 'public' and object_name in (
    'archive_empty_chapter_workstream(p_id uuid)',
    'convert_member_intake_report(p_report_id uuid, p_target text, p_space_id uuid)',
    'create_chapter_task_from_source(p_source_kind text, p_source_id text)',
    'create_chapter_task_from_template(p_template_key text, p_title text, p_workstream text, p_fields jsonb)',
    'create_connected_workflow_task(p_kind text, p_id text, p_chapter_id text, p_organization_id uuid)',
    'ensure_chapter_default_workstream()',
    'merge_chapter_workstreams(p_source_id uuid, p_target_id uuid, p_expected_moving integer)',
    'preview_chapter_workstream_merge(p_source_id uuid, p_target_id uuid)',
    'rename_chapter_workstream(p_workstream_id uuid, p_name text)',
    'restore_chapter_task(p_task_id uuid)',
    'restore_chapter_workstream(p_id uuid)'))
  or (kind = 'trigger' and schema_name = 'public' and table_name = 'chapter_workstreams'
    and object_name in ('z99_case_graph_keys', 'chapter_workstreams_broadcast'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
