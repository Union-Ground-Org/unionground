-- Tooling ledger 1661 (record #12882, finding U07-140): every event follow-up
-- task was titled "Follow up on event", so on SAMPLE two such tasks looked like
-- test leftovers. create_connected_workflow_task now names the event:
-- "Follow up: <event title>", or "Seguimiento: <título del evento>" when the
-- staff member creating it uses Spanish, within the 160-character title limit.
-- An event with no title keeps the generic title in the same language.
--
-- Rebuilt from the definition installed on Production and SAMPLE (pg_get_functiondef,
-- md5 3fa75b9f7ec6ad2b70a19afa1d46b3d9, Dec 11, 2026), changing only the title.
-- Existing tasks are not retitled here.

begin;

do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.create_connected_workflow_task(text,text,text,uuid)'::regprocedure))
    is distinct from '3fa75b9f7ec6ad2b70a19afa1d46b3d9' then
    raise exception 'unreviewed predecessor: public.create_connected_workflow_task(text,text,text,uuid)' using errcode = '55000';
  end if;
end;
$review$;

CREATE OR REPLACE FUNCTION public.create_connected_workflow_task(p_kind text, p_id text, p_chapter_id text DEFAULT NULL::text, p_organization_id uuid DEFAULT NULL::uuid)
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
  src jsonb;
  src_id text;
  storage_kind text;
  task_title text;
  task_spanish boolean;
  event_name text;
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
  select p.chapter_id, coalesce(pg_catalog.left(p.language, 2) = 'es', false)
    into caller_chapter, task_spanish
  from public.member_profiles p where p.id = caller;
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

  -- An event follow-up names its event (tooling ledger 1661), in the creating
  -- staff member's language. The event is in the caller's chapter, and the
  -- task's readers are held to the event's own readers (policy below); message
  -- and post follow-ups keep generic titles and never carry source text.
  event_name := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(src ->> 'title', ''), '[[:space:]]+', ' ', 'g'));
  task_title := case p_kind
    when 'private_message' then case when src ->> 'senderKind' = 'member' then 'Follow up on member message' else 'Follow up on message' end
    when 'channel_post' then 'Follow up on channel post'
    when 'event' then case
      when event_name = '' then case when task_spanish then 'Seguimiento del evento' else 'Follow up on event' end
      else pg_catalog.btrim(pg_catalog.left(
        case when task_spanish then 'Seguimiento: ' else 'Follow up: ' end || event_name, 160))
    end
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

revoke all on function public.create_connected_workflow_task(text, text, text, uuid) from public, anon, service_role;
grant execute on function public.create_connected_workflow_task(text, text, text, uuid) to authenticated;

-- Gate round 1 on #14083 (P1): the event's name now sits in a task title, so
-- whoever reads the task must be someone the event's own check admits
-- (private.member_can_access_event_scope_for_user): an active chapter
-- membership, an active organization membership and an active organization.
-- chapter_tasks_select_chapter asked only for a matching profile chapter, so a
-- person whose memberships had lapsed could still read task titles. This
-- restrictive read policy adds the event check's conditions for every task
-- row; definer read paths already require them (member_has_role and
-- current_member_organization). The helper answers only for the caller.
create function private.member_reads_chapter_tasks(p_chapter_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id and c.organization_id is not null
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.member_chapter_memberships cm
      on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships om
      on om.user_id = p.id and om.organization_id = c.organization_id and om.status = 'active'
    where p.id = (select auth.uid())
      and p.chapter_id = p_chapter_id
  );
$function$;

revoke all on function private.member_reads_chapter_tasks(text) from public, anon, service_role;
grant execute on function private.member_reads_chapter_tasks(text) to authenticated;

create policy chapter_tasks_read_active_membership on public.chapter_tasks
  as restrictive
  for select
  to authenticated
  using (private.member_reads_chapter_tasks(chapter_id));

comment on policy chapter_tasks_read_active_membership on public.chapter_tasks is
  'Restrictive read: a task is readable only by someone the event read check admits (active chapter and organization membership, active organization), because an event follow-up task title names its event. Tooling ledger 1661, review on #14083.';

-- Gate final on #14083 (P1, r3s1/r4s1), and #14116: with the event's name in a
-- task title, the Later list became a second way to read it. list_member_later
-- projects a saved task message's task title ('place') and first line through
-- private.member_later_visible, which followed the source
-- (can_read_message_source: the profile's chapter and participation) but not
-- whether the person still belongs there. member_later_visible now also asks
-- for the conditions of chapter_tasks_read_active_membership above: an active
-- chapter membership, an active organization membership and an active
-- organization for the person's chapter. Nothing is deleted: a saved row is
-- hidden while those are absent, shows again when they return, and can still
-- be removed (remove_member_later_item does not ask this check). Rebuilt from
-- the installed definition (md5 8761ec208726909a92fe0e2b9ea6d25b).
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.member_later_visible(uuid,text,uuid,uuid,uuid)'::regprocedure))
    is distinct from '8761ec208726909a92fe0e2b9ea6d25b' then
    raise exception 'unreviewed predecessor: private.member_later_visible(uuid,text,uuid,uuid,uuid)' using errcode = '55000';
  end if;
end;
$review$;

CREATE OR REPLACE FUNCTION private.member_later_visible(p_caller uuid, p_source_kind text, p_private_message uuid, p_channel_post uuid, p_task_message uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    private.can_read_message_source(p_caller, p_source_kind, p_private_message, p_channel_post, p_task_message)
    and (p_source_kind <> 'private' or (
      not private.member_pin_session_restricted()
      and exists (select 1 from public.member_messages m
        where m.id = p_private_message and m.redacted_at is null))),
    false)
  -- #14116: a saved row shows only while the person still stands where its
  -- source lives: the event read check's conditions for their chapter (an
  -- active chapter membership, an active organization membership and an
  -- active organization). A task or channel source is in that chapter
  -- (can_read_message_source holds the profile's chapter to the source's).
  and exists (
    select 1
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id and c.organization_id is not null
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.member_chapter_memberships cm
      on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships om
      on om.user_id = p.id and om.organization_id = c.organization_id and om.status = 'active'
    where p.id = p_caller)
$function$;

revoke all on function private.member_later_visible(uuid, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Refresh only the reviewed hash of the function changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='private'
  and pg_catalog.split_part(object_name,'(',1) = 'member_later_visible'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;
