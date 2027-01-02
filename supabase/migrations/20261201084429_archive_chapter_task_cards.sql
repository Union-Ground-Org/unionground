begin;

-- Task cards already use deleted_at/deleted_by as a reversible tombstone.
-- Keep their existing graph-gated archive/restore RPCs, journal and retention.
-- The ordinary task policy excludes tombstones. Give current archive/restore
-- operators a narrow read in their selected chapter, using the same staff
-- grant check as the existing write RPCs. The extra row marks the next page.
create function public.list_archived_chapter_tasks(
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table(id uuid, title text, archived_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null or not private.member_has_chapter_staff_grant(
    caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;

  return query
  select t.id, t.title, t.deleted_at
  from public.chapter_tasks t
  where t.chapter_id = caller_chapter
    and t.deleted_at is not null
    and (p_before is null or (t.deleted_at, t.id) < (p_before, p_before_id))
  order by t.deleted_at desc, t.id desc
  limit 51;
end;
$$;

revoke all on function public.list_archived_chapter_tasks(timestamptz, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_chapter_tasks(timestamptz, uuid) to authenticated;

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

insert into private.notification_copy (key, lang, title, body) values
  ('task.deleted', 'en', 'A task was archived', '{name} archived a task that was on your list.'),
  ('task.deleted', 'es', 'Se archivó una tarea', '{name} archivó una tarea que estaba en tu lista.'),
  ('task.restored', 'en', 'A task is back on your list', '{name} restored an archived task.'),
  ('task.restored', 'es', 'Una tarea volvió a tu lista', '{name} restauró una tarea archivada.')
on conflict (key, lang) do update
  set title = excluded.title, body = excluded.body;



-- An archived part stays tied to the same task and keeps its original identity.
alter table public.chapter_task_attachments
  add column archived_at timestamptz, add column archived_by uuid references auth.users(id) on delete set null;
alter table public.chapter_task_dependencies
  add column archived_at timestamptz, add column archived_by uuid references auth.users(id) on delete set null;
alter table public.chapter_task_subtasks
  add column archived_at timestamptz, add column archived_by uuid references auth.users(id) on delete set null;
alter table public.chapter_task_files
  add column archived_at timestamptz, add column archived_by uuid references auth.users(id) on delete set null;

create policy chapter_task_attachments_current on public.chapter_task_attachments
  as restrictive for select to authenticated using (archived_at is null);
comment on policy chapter_task_attachments_current on public.chapter_task_attachments is
  'Current task reads exclude archives. The scoped staff archive RPC is the archive read path.';
create policy chapter_task_dependencies_current on public.chapter_task_dependencies
  as restrictive for select to authenticated using (archived_at is null);
comment on policy chapter_task_dependencies_current on public.chapter_task_dependencies is
  'Current task reads exclude archives. The scoped staff archive RPC is the archive read path.';
create policy chapter_task_subtasks_current on public.chapter_task_subtasks
  as restrictive for select to authenticated using (archived_at is null);
comment on policy chapter_task_subtasks_current on public.chapter_task_subtasks is
  'Current task reads exclude archives. The scoped staff archive RPC is the archive read path.';
create policy chapter_task_files_current on public.chapter_task_files
  as restrictive for select to authenticated using (archived_at is null);
comment on policy chapter_task_files_current on public.chapter_task_files is
  'Current task reads exclude archives. The scoped staff archive RPC is the archive read path.';

-- Preserve the history of actual deletions while describing archives as archives.
alter table public.chapter_task_activity drop constraint chapter_task_activity_action_check;
alter table public.chapter_task_activity add constraint chapter_task_activity_action_check
  check (action in (
    'created', 'status_changed', 'assignee_changed', 'type_changed',
    'blocked', 'unblocked', 'board_changed', 'deleted', 'restored',
    'attachment_added', 'attachment_removed', 'attachment_archived', 'attachment_restored',
    'file_added', 'file_removed', 'file_archived',
    'template_flow_changed', 'checkoff_list_created', 'checkoff_list_status_changed',
    'checkoff_entry_changed'
  ));

-- A historical edge must neither reserve a current relationship nor count
-- in cycle detection. Reinstating it uses the same validator as adding one.
alter table public.chapter_task_dependencies
  drop constraint chapter_task_dependencies_task_id_depends_on_id_key;
create unique index chapter_task_dependencies_task_id_depends_on_id_key
  on public.chapter_task_dependencies (task_id, depends_on_id) where archived_at is null;
alter table public.chapter_task_subtasks
  drop constraint chapter_task_subtasks_one_parent,
  drop constraint chapter_task_subtasks_parent_task_id_subtask_id_key;
create unique index chapter_task_subtasks_one_parent
  on public.chapter_task_subtasks (subtask_id) where archived_at is null;
create unique index chapter_task_subtasks_parent_task_id_subtask_id_key
  on public.chapter_task_subtasks (parent_task_id, subtask_id) where archived_at is null;

-- The Storage DELETE policy was usable by older clients with a live ticket.
-- Only the bounded service reconciler may physically remove task objects.
drop policy if exists chapter_task_files_storage_delete on storage.objects;



create or replace function private.prepare_chapter_task_dependency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  task_chapter text;
  dep_chapter text;
begin
  if tg_op = 'UPDATE' and (old.archived_at is null or new.archived_at is not null) then
    return new;
  end if;

  if caller is null then
    raise exception 'authentication required';
  end if;

  select p.chapter_id
    into caller_chapter
  from public.member_profiles p
  where p.id = caller;

  if caller_chapter is null then
    raise exception 'member chapter required';
  end if;

  select t.chapter_id into task_chapter
  from public.chapter_tasks t
  where t.id = new.task_id and t.deleted_at is null;

  select t.chapter_id into dep_chapter
  from public.chapter_tasks t
  where t.id = new.depends_on_id and t.deleted_at is null;

  -- Another chapter's task is refused exactly as a missing one.
  if task_chapter is null or dep_chapter is null
    or task_chapter <> caller_chapter or dep_chapter <> caller_chapter then
    raise exception 'dependency endpoints must be live tasks'
      using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    new.chapter_id := caller_chapter;
    new.created_by := caller;
    new.created_at := now();
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chapter_task_dependencies:' || caller_chapter, 0));

  -- Adding T -> D closes a loop exactly when D already reaches T through
  -- existing depends-on edges. UNION (not UNION ALL) dedupes visited nodes,
  -- so the walk terminates even if a cycle somehow already existed.
  if exists (
    with recursive reach(id) as (
      select new.depends_on_id
      union
      select d.depends_on_id
      from public.chapter_task_dependencies d
      join reach r on d.task_id = r.id
      where d.archived_at is null
    )
    select 1 from reach where reach.id = new.task_id
  ) then
    raise exception 'dependency would create a cycle'
      using errcode = '22023';
  end if;

  return new;
end;
end;
$function$;

create or replace trigger chapter_task_dependencies_prepare
before insert or update of archived_at on public.chapter_task_dependencies
for each row execute function private.prepare_chapter_task_dependency();

create or replace function public.remove_chapter_task_dependency(p_dependency_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  removed public.chapter_task_dependencies%rowtype;
  learning_before jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select d.* into removed from public.chapter_task_dependencies d
  join public.chapter_tasks t on t.id = d.task_id and t.chapter_id = d.chapter_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = d.chapter_id
  where d.id = p_dependency_id for update of d;
  if removed.id is null then
    return null;
  end if;
  if removed.archived_at is not null then
    return pg_catalog.jsonb_build_object('id', removed.id);
  end if;
  learning_before := private.learning_task_edge_state('public.chapter_task_dependencies', removed.id::text);
  update public.chapter_task_dependencies d
  set archived_at = now(), archived_by = caller where d.id = removed.id;
  perform private.learning_edge_journal('task_dependency_remove', 'public.chapter_task_dependencies', removed.id::text, learning_before);
  return pg_catalog.jsonb_build_object('id', removed.id);
end;
end;
$function$;

create or replace function private.prepare_chapter_task_subtask()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  parent_chapter text;
  child_chapter text;
begin
  if tg_op = 'UPDATE' and (old.archived_at is null or new.archived_at is not null) then
    return new;
  end if;

  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '42501';
  end if;

  select t.chapter_id into parent_chapter
  from public.chapter_tasks t
  where t.id = new.parent_task_id and t.deleted_at is null;
  select t.chapter_id into child_chapter
  from public.chapter_tasks t
  where t.id = new.subtask_id and t.deleted_at is null;
  -- Another chapter's task is refused exactly as a missing one.
  if parent_chapter is null or child_chapter is null
    or parent_chapter <> caller_chapter or child_chapter <> caller_chapter then
    raise exception 'subtask endpoints must be live tasks' using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    new.chapter_id := caller_chapter;
    new.created_by := caller;
    new.created_at := now();
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chapter_task_subtasks:' || caller_chapter, 0));

  -- parent -> child closes a loop when child already reaches parent.
  if exists (
    with recursive descendants(id) as (
      select new.subtask_id
      union
      select s.subtask_id
      from public.chapter_task_subtasks s
      join descendants d on s.parent_task_id = d.id
      where s.archived_at is null
    )
    select 1 from descendants where id = new.parent_task_id
  ) then
    raise exception 'subtask link would create a cycle' using errcode = '22023';
  end if;
  return new;
end;
end;
$function$;

create or replace trigger chapter_task_subtasks_prepare
before insert or update of archived_at on public.chapter_task_subtasks
for each row execute function private.prepare_chapter_task_subtask();

create or replace function public.remove_chapter_task_subtask(p_subtask_link_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  removed public.chapter_task_subtasks%rowtype;
  learning_before jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select s.* into removed from public.chapter_task_subtasks s
  join public.chapter_tasks t on t.id = s.parent_task_id and t.chapter_id = s.chapter_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = s.chapter_id
  where s.id = p_subtask_link_id for update of s;
  if removed.id is null then
    return null;
  end if;
  if removed.archived_at is not null then
    return pg_catalog.jsonb_build_object('id', removed.id);
  end if;
  learning_before := private.learning_task_edge_state('public.chapter_task_subtasks', removed.id::text);
  update public.chapter_task_subtasks s
  set archived_at = now(), archived_by = caller where s.id = removed.id;
  perform private.learning_edge_journal('task_subtask_remove', 'public.chapter_task_subtasks', removed.id::text, learning_before);
  return pg_catalog.jsonb_build_object('id', removed.id);
end;
end;
$function$;

create or replace function public.remove_chapter_task_attachment(p_attachment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  learning_before jsonb;
  caller uuid := (select auth.uid());
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select a.* into attachment_row
  from public.chapter_task_attachments a
  join public.chapter_tasks t on t.id = a.task_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where a.id = p_attachment_id
  for update of a;
  if attachment_row.id is null then
    raise exception 'attachment unavailable' using errcode = '22023';
  end if;
  if attachment_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('id', attachment_row.id, 'deleted', true);
  end if;
  learning_before := private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text);

  update public.chapter_task_attachments
  set archived_at = now(), archived_by = caller where id = attachment_row.id;
  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, from_value
  ) values (
    attachment_row.task_id, attachment_row.chapter_id, caller,
    'attachment_archived', attachment_row.id::text
  );

  perform private.learning_edge_journal('task_link_remove', 'public.chapter_task_attachments', attachment_row.id::text, learning_before);
  return pg_catalog.jsonb_build_object('id', attachment_row.id, 'deleted', true);
end;
end
$$;

create or replace function private.learning_task_edge_state(p_table text, p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(case p_table
    when 'public.chapter_task_attachments' then (
      select pg_catalog.jsonb_build_object('live', true, 'task_id', a.task_id, 'label', a.label, 'record_url', a.record_url,
        'created_by', a.created_by, 'source_kind', a.source_kind, 'source_id', a.source_id)
      from public.chapter_task_attachments a where a.id::text = p_id and a.archived_at is null)
    when 'public.chapter_task_dependencies' then (
      select pg_catalog.jsonb_build_object('live', true, 'task_id', d.task_id, 'depends_on_id', d.depends_on_id, 'created_by', d.created_by)
      from public.chapter_task_dependencies d where d.id::text = p_id and d.archived_at is null)
    when 'public.chapter_task_subtasks' then (
      select pg_catalog.jsonb_build_object('live', true, 'parent_task_id', s.parent_task_id, 'subtask_id', s.subtask_id, 'created_by', s.created_by)
      from public.chapter_task_subtasks s where s.id::text = p_id and s.archived_at is null)
    when 'public.chapter_task_watchers' then (
      select pg_catalog.jsonb_build_object('live', true, 'task_id', w.task_id, 'user_id', w.user_id)
      from public.chapter_task_watchers w where w.task_id::text || ':' || w.user_id::text = p_id)
  end, '{"live": false}'::jsonb);
$function$;

create or replace function private.learning_undo_task_edge(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_table text := p_entry ->> 'target_table';
  target text := p_entry ->> 'target_id';
  image jsonb := p_entry -> 'before_image';
  adding boolean := p_entry ->> 'action_kind' in ('task_link_add', 'task_dependency_add', 'task_subtask_add', 'task_watch',
    'task_link_restore', 'task_dependency_restore', 'task_subtask_restore');
  state jsonb;
  task uuid;
  other uuid;
begin
  if p_mode = 'lock' then
    if target_table = 'public.chapter_task_attachments' then perform 1 from public.chapter_task_attachments a where a.id::text = target for update;
    elsif target_table = 'public.chapter_task_dependencies' then perform 1 from public.chapter_task_dependencies d where d.id::text = target for update;
    elsif target_table = 'public.chapter_task_subtasks' then perform 1 from public.chapter_task_subtasks s where s.id::text = target for update;
    else perform 1 from public.chapter_task_watchers w where w.task_id::text || ':' || w.user_id::text = target for update;
    end if;
    return null;
  elsif p_mode = 'state' then
    return private.learning_task_edge_state(target_table, target);
  elsif p_mode = 'before' then
    return case when adding then '{"live": false}'::jsonb else image end;
  end if;

  -- An added edge is judged as it stood after the add: in check mode the
  -- engine passes that projected state, since a later removal in the same
  -- chain has already taken the row away.
  state := case when adding then coalesce(
      case when p_mode = 'check' then nullif(p_entry -> 'projected_state', 'null'::jsonb) end,
      private.learning_task_edge_state(target_table, target))
    else image end;
  task := coalesce(state ->> 'task_id', state ->> 'parent_task_id')::uuid;
  if p_mode = 'check' then
    -- Each end is judged as this undo leaves it: a task a newer step in the
    -- chain puts back is live, one it takes away is not.
    other := case when not adding then coalesce(state ->> 'depends_on_id', state ->> 'subtask_id')::uuid end;
    if not exists (
        select 1 from public.chapter_tasks t join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
        where t.id = task
          and case when p_entry -> 'projected' ? ('public.chapter_tasks:' || t.id::text)
            then coalesce((p_entry -> 'projected' -> ('public.chapter_tasks:' || t.id::text) ->> 'live')::boolean, false)
            else t.deleted_at is null end)
      or (target_table = 'public.chapter_task_watchers' and (state ->> 'user_id')::uuid is distinct from caller)
      or (target_table <> 'public.chapter_task_watchers' and not private.member_has_chapter_staff_grant(
        (select t.chapter_id from public.chapter_tasks t where t.id = task), array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
      -- Putting a dependency or subtask link back needs its other end live,
      -- as the edge triggers require; refuse here instead of failing there.
      or (other is not null and not exists (
        select 1 from public.chapter_tasks t
        where t.id = other
          and case when p_entry -> 'projected' ? ('public.chapter_tasks:' || t.id::text)
            then coalesce((p_entry -> 'projected' -> ('public.chapter_tasks:' || t.id::text) ->> 'live')::boolean, false)
            else t.deleted_at is null end)) then
      raise exception 'you can no longer change this task' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if adding then
    if target_table = 'public.chapter_task_attachments' then
      update public.chapter_task_attachments a
      set archived_at = now(), archived_by = caller where a.id::text = target;
      insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value)
      select t.id, t.chapter_id, caller, 'attachment_archived', target from public.chapter_tasks t where t.id = task;
    elsif target_table = 'public.chapter_task_dependencies' then
      update public.chapter_task_dependencies d
      set archived_at = now(), archived_by = caller where d.id::text = target;
    elsif target_table = 'public.chapter_task_subtasks' then
      update public.chapter_task_subtasks s
      set archived_at = now(), archived_by = caller where s.id::text = target;
    else
      delete from public.chapter_task_watchers w where w.task_id::text || ':' || w.user_id::text = target;
    end if;
  elsif target_table = 'public.chapter_task_attachments' then
    update public.chapter_task_attachments
    set archived_at = null, archived_by = null where id = target::uuid;
    -- Journal entries from before archival may still refer to a deleted row.
    if not found then
      insert into public.chapter_task_attachments (id, task_id, chapter_id, label, record_url, created_by, source_kind, source_id)
      select target::uuid, t.id, t.chapter_id, image ->> 'label', image ->> 'record_url', (image ->> 'created_by')::uuid,
        image ->> 'source_kind', image ->> 'source_id'
      from public.chapter_tasks t where t.id = task;
    end if;
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, to_value)
    select t.id, t.chapter_id, caller, 'attachment_added', target from public.chapter_tasks t where t.id = task;
  elsif target_table = 'public.chapter_task_dependencies' then
    update public.chapter_task_dependencies
    set archived_at = null, archived_by = null where id = target::uuid;
    -- Journal entries from before archival may still refer to a deleted row.
    if not found then
      insert into public.chapter_task_dependencies (id, task_id, depends_on_id, created_by)
      values (target::uuid, task, (image ->> 'depends_on_id')::uuid, (image ->> 'created_by')::uuid);
    end if;
  elsif target_table = 'public.chapter_task_subtasks' then
    update public.chapter_task_subtasks
    set archived_at = null, archived_by = null where id = target::uuid;
    -- Journal entries from before archival may still refer to a deleted row.
    if not found then
      insert into public.chapter_task_subtasks (id, parent_task_id, subtask_id, created_by)
      values (target::uuid, task, (image ->> 'subtask_id')::uuid, (image ->> 'created_by')::uuid);
    end if;
  else
    insert into public.chapter_task_watchers (task_id, user_id) values (task, caller);
  end if;
  return null;
end;
end;
$function$;

create or replace function private.can_read_chapter_task_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.chapter_task_files f
    join public.chapter_tasks t
      on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
    join public.member_profiles p
      on p.id = (select auth.uid()) and p.chapter_id = t.chapter_id
    where f.bucket_id = p_bucket and f.object_name = p_name
      and f.confirmed_at is not null
      and f.removal_requested_at is null and f.archived_at is null
  );
$$;

create or replace function private.can_write_chapter_task_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.chapter_task_files f
    join public.chapter_tasks t
      on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
    join public.member_profiles p
      on p.id = (select auth.uid()) and p.chapter_id = t.chapter_id
    where f.bucket_id = p_bucket and f.object_name = p_name
      and ((f.confirmed_at is null and f.uploaded_by = (select auth.uid()))
        or f.confirmed_at is not null)
      and (f.confirmed_at is not null or f.cleanup_requested_at is null)
      and f.removal_requested_at is null and f.archived_at is null
      and public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  );
$$;

create or replace function private.can_delete_chapter_task_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.chapter_task_files f
    join public.chapter_tasks t
      on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
    join public.member_profiles p
      on p.id = (select auth.uid()) and p.chapter_id = t.chapter_id
    where f.bucket_id = p_bucket and f.object_name = p_name
      and f.confirmed_at is not null
      and f.removal_requested_at is null and f.archived_at is null
      and public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
  );
$$;

create or replace function public.confirm_chapter_task_file_upload(p_file_id uuid)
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
  file_row public.chapter_task_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select f.* into file_row from public.chapter_task_files f
  join public.chapter_tasks t on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where f.id = p_file_id and f.uploaded_by = caller
    and f.cleanup_requested_at is null
    and f.removal_requested_at is null and f.archived_at is null
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = file_row.mime_type
      and coalesce(o.metadata ->> 'size', '') = file_row.size_bytes::text
    for update;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(file_row.bucket_id, file_row.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  if file_row.confirmed_at is null then
    update public.chapter_task_files set confirmed_at = coalesce(confirmed_at, now())
      where id = file_row.id returning * into file_row;
    insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, to_value)
    values (file_row.task_id, file_row.chapter_id, caller, 'file_added', file_row.id::text);
    perform private.learning_journal_append('task_file_upload', 'public.chapter_task_files', file_row.id::text, null, private.learning_fingerprint(private.learning_task_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', file_row.id, 'taskId', file_row.task_id, 'chapterId', file_row.chapter_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end
$function$;

create or replace function private.learning_task_file_state(p_file_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select pg_catalog.jsonb_build_object('live', true, 'task_id', f.task_id, 'filename', f.filename)
    from public.chapter_task_files f
    where f.id = p_file_id and f.confirmed_at is not null and f.removal_id is null and f.cleanup_requested_at is null and f.archived_at is null
  ), '{"live": false}'::jsonb);
$function$;

create or replace function private.learning_undo_task_file(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  file_row public.chapter_task_files%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.chapter_task_files f where f.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_task_file_state(target);
  elsif p_mode = 'before' then
    return '{"live": false}'::jsonb;
  end if;
  select f.* into file_row from public.chapter_task_files f where f.id = target;
  if p_mode = 'check' then
    -- An upload must be yours. A restore may concern a teammate's file, so
    -- its journal ownership and the current chapter staff grant govern it.
    if file_row.id is null
       or (p_entry ->> 'action_kind' = 'task_file_upload' and file_row.uploaded_by is distinct from caller)
       or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       or not exists (
      select 1 from public.chapter_tasks t join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
      where t.id = file_row.task_id and t.chapter_id = file_row.chapter_id and t.deleted_at is null) then
      raise exception 'you can no longer remove this file' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  update public.chapter_task_files f
  set archived_at = pg_catalog.now(), archived_by = caller
  where f.id = target and f.removal_id is null;
  return null;
end;
end;
$function$;

create or replace function public.request_chapter_task_file_removal(p_file_id uuid, p_removal_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  file_row public.chapter_task_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_file_id is null or p_removal_id is null then
    raise exception 'file and removal ids required' using errcode = '22023';
  end if;

  if exists (
    select 1 from private.attachment_removal_receipts r
    where r.file_kind = 'chapter_task'
      and r.file_id = p_file_id
      and r.removal_id = p_removal_id
      and r.requested_by = caller
  ) then
    return pg_catalog.jsonb_build_object(
      'deleted', false, 'absent', true, 'id', p_file_id, 'removalId', p_removal_id);
  end if;

  select f.* into file_row from public.chapter_task_files f
  where f.id = p_file_id
    and (
      (f.removal_id = p_removal_id and f.removal_requested_by = caller)
      or (
        f.removal_id is null
        and f.confirmed_at is not null
        and public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
        and exists (
          select 1
          from public.chapter_tasks t
          join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
          where t.id = f.task_id
            and t.chapter_id = f.chapter_id
            and t.deleted_at is null
        )
      )
    )
  for update;
  if file_row.id is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.confirmed_at is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.removal_id is not null then
    if file_row.removal_id <> p_removal_id or file_row.removal_requested_by <> caller then
      raise exception 'file unavailable' using errcode = '22023';
    end if;
  else
    -- Old clients accept an exact absent receipt for an item no longer on
    -- their current list. Saving it also protects a later restore from a
    -- lost reply replaying the same archive attempt.
    if file_row.archived_at is null then
      update public.chapter_task_files
      set archived_at = now(), archived_by = caller where id = file_row.id;
      insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, from_value)
      values (file_row.task_id, file_row.chapter_id, caller, 'file_archived', file_row.filename);
      perform private.learning_journal_append('task_file_remove', 'public.chapter_task_files', file_row.id::text);
    end if;
    insert into private.attachment_removal_receipts (file_kind, file_id, removal_id, requested_by)
    values ('chapter_task', file_row.id, p_removal_id, caller)
    on conflict do nothing;
    return pg_catalog.jsonb_build_object(
      'deleted', false, 'absent', true, 'id', p_file_id, 'removalId', p_removal_id);
  end if;

  return pg_catalog.jsonb_build_object(
    'id', file_row.id, 'taskId', file_row.task_id, 'chapterId', file_row.chapter_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at,
    'removalId', file_row.removal_id,
    'removalRequestedAt', file_row.removal_requested_at);
end;
end
$$;

create or replace function public.remove_chapter_task_file(p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  file_row public.chapter_task_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select f.* into file_row
  from public.chapter_task_files f
  join public.chapter_tasks t on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = f.chapter_id
  where f.id = p_file_id and f.confirmed_at is not null
    and f.removal_requested_at is null
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  if file_row.archived_at is not null then
    return pg_catalog.jsonb_build_object('deleted', true, 'id', file_row.id);
  end if;
  update public.chapter_task_files
  set archived_at = now(), archived_by = caller where id = file_row.id;
  insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, from_value)
  values (file_row.task_id, file_row.chapter_id, caller, 'file_archived', file_row.filename);
  perform private.learning_journal_append('task_file_remove', 'public.chapter_task_files', file_row.id::text);
  return pg_catalog.jsonb_build_object('deleted', true, 'id', file_row.id);
end;
end
$$;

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
  where w.chapter_id = caller_chapter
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
  where w.chapter_id = caller_chapter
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

create or replace function public.get_connected_workflow_context(p_kind text, p_id text, p_chapter_id text default NULL::text, p_organization_id uuid default NULL::uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  src jsonb;
  src_state text;
  caller_chapter text;
  is_staff boolean;
  storage_kind text;
  attach public.chapter_task_attachments%rowtype;
  linked_task public.chapter_tasks%rowtype;
  linked jsonb := null;
  can_remind boolean := false;
  can_task boolean := false;
  can_message boolean := false;
  reason_remind text := null;
  reason_task text := null;
  reason_message text := null;
  discussion text := null;
  route text;
  links jsonb := '[]'::jsonb;
  link_row record;
  link_src jsonb;
  ev public.member_events%rowtype;
  organizer jsonb := null;
  opt_in boolean := false;
  can_manage boolean := false;
  can_opt boolean := false;
  contact_role text := null;
  starts jsonb := null;
begin
  if caller is null or not private.mfa_satisfied() then
    perform private.cw_fail('not_authorized', '42501', 'authentication required');
  end if;
  if p_kind is null or p_kind not in ('private_message', 'channel_post', 'task_message', 'task', 'event') then
    perform private.cw_fail('invalid_input', '22023', 'invalid reference', 'kind');
  end if;
  -- Exact tenant membership: an active chapter AND organization membership.
  if private.current_member_organization() is null then
    return private.cw_unavailable_context('source_unavailable', p_kind);
  end if;

  src := private.cw_resolve_source(caller, p_kind, p_id);
  if not coalesce((src ->> 'ok')::boolean, false) then
    return private.cw_unavailable_context('source_unavailable', p_kind);
  end if;
  if not private.cw_scope_matches(src, p_chapter_id, p_organization_id) then
    return private.cw_unavailable_context('scope_changed', p_kind);
  end if;
  src_state := src ->> 'state';

  caller_chapter := private.current_member_chapter();
  is_staff := caller_chapter is not null and private.member_has_chapter_staff_grant(
    caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']);

  storage_kind := case p_kind
    when 'private_message' then 'private' when 'channel_post' then 'channel'
    when 'task_message' then 'task' when 'task' then 'task_item' else 'event' end;

  -- Reminder
  if src_state = 'removed' then reason_remind := 'source_removed';
  elsif src_state = 'cancelled' then reason_remind := 'event_cancelled';
  elsif private.cw_active_reminder_count(caller, storage_kind, src ->> 'id') >= 20 then reason_remind := 'limit_reached';
  else can_remind := true; end if;

  -- Linked task (staff only) and creation
  if p_kind = 'task_message' then
    -- A task message already belongs to a task: offer that task (never a new
    -- one) to staff of the caller's current chapter, under the ordinary task
    -- read predicate.
    if not is_staff then
      reason_task := 'staff_grant_required';
    elsif src ->> 'chapterId' is distinct from caller_chapter then
      reason_task := 'chapter_mismatch';
    else
      select t.* into linked_task from public.chapter_tasks t
      where t.id = (src ->> 'taskId')::uuid and t.deleted_at is null
        and private.cw_task_readable(caller, t.id);
      if found then
        linked := pg_catalog.to_jsonb(linked_task) || pg_catalog.jsonb_build_object(
          'taskKey', pg_catalog.lower(linked_task.chapter_id) || '-' || linked_task.task_number::text,
          'href', '/m/tasks?task=' || linked_task.id::text);
        can_task := true;
      else
        reason_task := 'source_removed';
      end if;
    end if;
  elsif p_kind not in ('private_message', 'channel_post', 'event') then
    reason_task := 'not_offered';
  elsif not is_staff then
    reason_task := 'staff_grant_required';
  elsif src ->> 'chapterId' is distinct from caller_chapter then
    -- Work is created in the caller's current chapter for a source of that chapter.
    reason_task := 'chapter_mismatch';
  else
    -- Retained source keys still reserve their task. Match creation's lookup
    -- while keeping the archived link itself out of active task reads.
    select a.* into attach
    from public.chapter_task_attachments a
    where a.chapter_id = caller_chapter
      and a.source_kind = case p_kind when 'private_message' then 'message' else p_kind end
      and a.source_id = src ->> 'id';
    if found then
      select t.* into linked_task from public.chapter_tasks t where t.id = attach.task_id and t.deleted_at is null;
      if found then
        linked := pg_catalog.to_jsonb(linked_task) || pg_catalog.jsonb_build_object(
          'taskKey', pg_catalog.lower(linked_task.chapter_id) || '-' || linked_task.task_number::text,
          'href', '/m/tasks?task=' || linked_task.id::text);
        can_task := true;
      else
        reason_task := 'linked_task_deleted';
      end if;
    elsif src_state = 'removed' then
      reason_task := 'source_removed';
    else
      can_task := true;
    end if;
  end if;

  -- Message audience (tasks: existing boundaries; events: organizer/participant thread)
  if p_kind not in ('task', 'event') then
    reason_message := 'not_offered';
  elsif exists (select 1 from private.cw_recipients(caller, src)) then
    can_message := true;
  elsif p_kind = 'event' then
    reason_message := case
      when src_state = 'cancelled' then 'event_cancelled'
      when not exists (select 1 from public.member_events e where e.id = src ->> 'id' and e.organizer_id is not null) then 'organizer_required'
      when exists (select 1 from private.member_event_contact_opt_ins o
                   join public.member_events e on e.id = o.event_id and e.organizer_id = o.organizer_id
                   where o.event_id = src ->> 'id' and o.user_id = caller) then 'organizer_not_reachable'
      else 'no_authorized_audience' end;
  else
    reason_message := 'no_authorized_audience';
  end if;

  -- Event organizer / consent
  if p_kind = 'event' then
    select e.* into ev from public.member_events e where e.id = src ->> 'id';
    if ev.organizer_id is not null and private.cw_event_organizer_ok(ev.organizer_id, ev.id) then
      select pg_catalog.jsonb_build_object(
        'id', pr.id, 'label', coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), 'Organizer'))
      into organizer from public.member_profiles pr where pr.id = ev.organizer_id;
    end if;
    opt_in := exists (
      select 1 from private.member_event_contact_opt_ins o
      where o.event_id = ev.id and o.user_id = caller and o.organizer_id = ev.organizer_id);
    can_manage := private.member_can_manage_events() and ev.chapter_id = caller_chapter;
    can_opt := opt_in or (
      ev.cancelled_at is null and organizer is not null and ev.organizer_id <> caller
      and exists (select 1 from public.member_event_rsvps r
                  where r.event_id = ev.id and r.user_id = caller and r.status = 'going'));
    contact_role := case
      when ev.organizer_id = caller and private.cw_event_organizer_ok(caller, ev.id) then 'organizer'
      when opt_in then 'participant' end;
    -- Discussion is offered only for a thread the caller may read right now:
    -- a participant's own history (the event is still readable, checked above),
    -- or the current, authorized organizer with a consenting participant. Each
    -- link is confirmed against the canonical private-message read predicate.
    if exists (select 1 from private.member_event_contact_links l
               where l.event_id = ev.id and l.participant_id = caller
                 and private.can_read_message_source(caller, 'private', l.message_id, null, null))
       or (ev.organizer_id = caller
           and private.cw_event_organizer_ok(caller, ev.id)
           and exists (select 1 from private.member_event_contact_links l
                       where l.event_id = ev.id and l.organizer_id = caller
                         and private.cw_event_contact_ready(l.participant_id, ev.id)
                         and private.can_read_message_source(caller, 'private', l.message_id, null, null))) then
      discussion := '/m/events?event=' || ev.id || '&discussion=1';
    end if;
    starts := pg_catalog.jsonb_build_object('basis', 'instant', 'startsAt', ev.starts_at, 'eventZone', null);
  end if;

  -- Task: the caller's own task thread and the sources the task was created from
  if p_kind in ('task', 'task_message') then
    if p_kind = 'task_message' then
      discussion := src ->> 'href';
    elsif exists (
      select 1 from public.chapter_task_messages m
      where m.task_id = (src ->> 'id')::uuid and caller in (m.sender_id, m.recipient_id)) then
      discussion := '/m/messages?taskThread=' || (src ->> 'id');
    end if;
  end if;
  if p_kind = 'task' then
    for link_row in
      select a.source_kind, a.source_id
      from public.chapter_task_attachments a
      where a.task_id = (src ->> 'id')::uuid
        and a.archived_at is null
        and a.chapter_id = src ->> 'chapterId'
        and a.source_kind in ('message', 'channel_post', 'event')
      order by a.created_at, a.id
      limit 20
    loop
      link_src := private.cw_resolve_source(caller,
        case link_row.source_kind when 'message' then 'private_message' else link_row.source_kind end,
        link_row.source_id);
      if coalesce((link_src ->> 'ok')::boolean, false) then
        links := links || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'reference', pg_catalog.jsonb_build_object(
            'kind', link_src ->> 'kind', 'id', link_src ->> 'id',
            'organizationId', link_src -> 'organizationId', 'chapterId', link_src -> 'chapterId'),
          'label', case link_src ->> 'kind'
            when 'private_message' then 'Linked message'
            when 'channel_post' then 'Linked channel post'
            else 'Linked event' end));
      end if;
    end loop;
  end if;

  route := src ->> 'href';
  if p_kind = 'task' and not private.member_has_chapter_staff_grant(
       src ->> 'chapterId', array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    route := null;
  end if;

  return pg_catalog.jsonb_build_object(
    'available', true, 'reason', null, 'kind', p_kind, 'id', src ->> 'id',
    'organizationId', src -> 'organizationId', 'chapterId', src -> 'chapterId',
    'state', src_state, 'href', route,
    'canMessage', can_message, 'canRemind', can_remind, 'canCreateTask', can_task,
    'reasons', pg_catalog.jsonb_build_object(
      'message', reason_message, 'remind', reason_remind, 'task', reason_task),
    'linkedTask', linked, 'discussionHref', discussion, 'sourceLinks', links,
    'timezone', starts, 'cancelled', src_state = 'cancelled',
    'organizer', organizer, 'contactOptIn', opt_in,
    'canManageOrganizer', can_manage,
    -- The version an organizer change sends back; event staff only.
    'eventVersion', case when can_manage then ev.version end, 'canContactOptIn', can_opt, 'contactRole', contact_role);
end;
$function$;


-- The legacy remove RPCs already require staff in the selected task chapter.
-- Archive reads return labels only and never expose a private file locator.
create function private.chapter_task_part_archive_chapter(p_task_id uuid)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  task_chapter text;
begin
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select t.chapter_id into task_chapter
  from public.chapter_tasks t
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where t.id = p_task_id and t.deleted_at is null;
  if task_chapter is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;
  return task_chapter;
end;
$$;
revoke all on function private.chapter_task_part_archive_chapter(uuid) from public, anon, authenticated, service_role;

create function public.list_archived_chapter_task_parts(
  p_task_id uuid,
  p_kind text default null,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table(id uuid, kind text, label text, archived_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  task_chapter text;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  task_chapter := private.chapter_task_part_archive_chapter(p_task_id);
  if (p_before is null) <> (p_before_id is null)
    or (p_kind is not null and p_kind not in ('link', 'dependency', 'subtask', 'file')) then
    raise exception 'invalid archive filter' using errcode = '22023';
  end if;
  return query
  select part.id, part.kind, part.label, part.archived_at
  from (
    select a.id, 'link'::text as kind, a.label, a.archived_at
    from public.chapter_task_attachments a
    where (p_kind is null or p_kind = 'link')
      and a.task_id = p_task_id and a.chapter_id = task_chapter and a.archived_at is not null
    union all
    select d.id, 'dependency', t.title, d.archived_at
    from public.chapter_task_dependencies d
    join public.chapter_tasks t on t.id = case when d.task_id = p_task_id then d.depends_on_id else d.task_id end
      and t.chapter_id = task_chapter
    where (p_kind is null or p_kind = 'dependency')
      and p_task_id in (d.task_id, d.depends_on_id) and d.chapter_id = task_chapter and d.archived_at is not null
    union all
    select s.id, 'subtask', t.title, s.archived_at
    from public.chapter_task_subtasks s
    join public.chapter_tasks t on t.id = s.subtask_id and t.chapter_id = task_chapter
    where (p_kind is null or p_kind = 'subtask')
      and s.parent_task_id = p_task_id and s.chapter_id = task_chapter and s.archived_at is not null
    union all
    select f.id, 'file', f.filename, f.archived_at
    from public.chapter_task_files f
    where (p_kind is null or p_kind = 'file')
      and f.task_id = p_task_id and f.chapter_id = task_chapter and f.archived_at is not null
  ) part
  where p_before is null or (part.archived_at, part.id) < (p_before, p_before_id)
  order by part.archived_at desc, part.id desc
  limit 51;
end;
$$;
revoke all on function public.list_archived_chapter_task_parts(uuid, text, timestamptz, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_chapter_task_parts(uuid, text, timestamptz, uuid) to authenticated;

insert into private.learning_action_kinds
  (action_kind, domain, disposition, target_table, creates, handler, before_image_columns, note)
values
  ('task_link_restore', 'tasks', 'reverse', 'public.chapter_task_attachments', true,
    'private.learning_undo_task_edge', array[]::text[], 'Restoring a record link; undo archives the same link.'),
  ('task_dependency_restore', 'tasks', 'reverse', 'public.chapter_task_dependencies', true,
    'private.learning_undo_task_edge', array[]::text[], 'Restoring a dependency; undo archives the same dependency.'),
  ('task_subtask_restore', 'tasks', 'reverse', 'public.chapter_task_subtasks', true,
    'private.learning_undo_task_edge', array[]::text[], 'Restoring a subtask link; undo archives the same link.'),
  ('task_file_restore', 'tasks', 'reverse', 'public.chapter_task_files', true,
    'private.learning_undo_task_file', array[]::text[], 'Restoring a task file; undo archives its registration.');

create function public.restore_chapter_task_part(p_task_id uuid, p_kind text, p_part_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  task_chapter text;
  part jsonb;
  file_row public.chapter_task_files%rowtype;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  task_chapter := private.chapter_task_part_archive_chapter(p_task_id);
  case p_kind
    when 'link' then
      select pg_catalog.to_jsonb(a) into part
      from public.chapter_task_attachments a
      where a.id = p_part_id and a.task_id = p_task_id and a.chapter_id = task_chapter;
      if part ->> 'archived_at' is not null then
        update public.chapter_task_attachments a
        set archived_at = null, archived_by = null where a.id = p_part_id
        returning pg_catalog.to_jsonb(a) into part;
        insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, to_value)
        values (p_task_id, task_chapter, auth.uid(), 'attachment_restored', p_part_id::text);
        perform private.learning_edge_journal('task_link_restore', 'public.chapter_task_attachments', p_part_id::text, null);
      end if;
    when 'dependency' then
      select pg_catalog.to_jsonb(d) into part
      from public.chapter_task_dependencies d
      where d.id = p_part_id and p_task_id in (d.task_id, d.depends_on_id) and d.chapter_id = task_chapter;
      if part ->> 'archived_at' is not null then
        update public.chapter_task_dependencies d
        set archived_at = null, archived_by = null where d.id = p_part_id
        returning pg_catalog.to_jsonb(d) into part;
        perform private.learning_edge_journal('task_dependency_restore', 'public.chapter_task_dependencies', p_part_id::text, null);
      end if;
    when 'subtask' then
      select pg_catalog.to_jsonb(s) into part
      from public.chapter_task_subtasks s
      where s.id = p_part_id and s.parent_task_id = p_task_id and s.chapter_id = task_chapter;
      if part ->> 'archived_at' is not null then
        update public.chapter_task_subtasks s
        set archived_at = null, archived_by = null where s.id = p_part_id
        returning pg_catalog.to_jsonb(s) into part;
        perform private.learning_edge_journal('task_subtask_restore', 'public.chapter_task_subtasks', p_part_id::text, null);
      end if;
    when 'file' then
      select f.* into file_row
      from public.chapter_task_files f
      where f.id = p_part_id and f.task_id = p_task_id and f.chapter_id = task_chapter
        and f.confirmed_at is not null and f.cleanup_requested_at is null and f.removal_requested_at is null
      for update;
      if file_row.id is not null and exists (
        select 1 from storage.objects o
        where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      ) then
        -- Storage still checks the current upload verdict on every byte read.
        if file_row.archived_at is not null then
          update public.chapter_task_files f
          set archived_at = null, archived_by = null where f.id = file_row.id
          returning * into file_row;
          perform private.learning_journal_append('task_file_restore', 'public.chapter_task_files', file_row.id::text, null,
            private.learning_fingerprint(private.learning_task_file_state(file_row.id)), null, '{}'::jsonb);
        end if;
        part := pg_catalog.to_jsonb(file_row);
      end if;
    else
      raise exception 'invalid task item type' using errcode = '22023';
  end case;
  if part is null then
    raise exception 'archived task item unavailable' using errcode = '22023';
  end if;
  return part - 'archived_by' - 'archived_at';
end;
end;
$$;
revoke all on function public.restore_chapter_task_part(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.restore_chapter_task_part(uuid, text, uuid) to authenticated;

-- Account erasure removes the actor pointer while the archived content stays
-- under its chapter. These are shared audit fields outside the portable export.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
select 'public', parts.name, 'archived_by', 'not_applicable', 'excluded_with_reason', 'auth_user_fk',
  'Archive actor attribution belongs to the shared chapter task.'
from (values ('chapter_task_attachments'), ('chapter_task_dependencies'),
             ('chapter_task_subtasks'), ('chapter_task_files')) parts(name);

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.chapter_task_attachments
for each row execute function private.lock_case_graph_row_keys('{archived_by},{created_by}', '');

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.chapter_task_dependencies
for each row execute function private.lock_case_graph_row_keys('{archived_by},{created_by}', '');

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.chapter_task_subtasks
for each row execute function private.lock_case_graph_row_keys('{archived_by},{created_by}', '');

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.chapter_task_files
for each row execute function private.lock_case_graph_row_keys('{archived_by},{uploaded_by}', '');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'function' and schema_name = 'private'
  and object_name in ('prepare_chapter_task_dependency()', 'prepare_chapter_task_subtask()'))
  or (kind = 'trigger' and schema_name = 'public'
  and ((table_name in ('chapter_task_attachments', 'chapter_task_dependencies', 'chapter_task_subtasks', 'chapter_task_files')
    and object_name = 'z99_case_graph_keys')
    or object_name in ('chapter_task_dependencies_prepare', 'chapter_task_subtasks_prepare')))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
