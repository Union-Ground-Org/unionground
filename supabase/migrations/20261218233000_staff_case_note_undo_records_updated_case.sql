-- #14679 (BUG-UNIONGROUND-WEB-CASE-DESKS-STOP-SENDING-UPDATED-CASE-AFTER-THE-SERVER-RECORDS-IT-20261218),
-- database part. Follow-up to #14598 (20261218174000), which made every staff
-- case write record the member's "updated your case" access-history entry in
-- the write's own transaction. With the website desks no longer sending a
-- second entry after each write (same pull request), two gaps from the
-- #14658 gate are closed here:
--
-- 1. r3o1: a learning-period undo of a staff case note
--    (private.learning_undo_case_note sets member_case_updates.learning_undone_at)
--    recorded no entry, because the member_case_updates trigger fires on
--    INSERT only. An AFTER UPDATE OF learning_undone_at trigger, only on the
--    change from not undone to undone, now calls the same recorder.
-- 2. r6o1: private.record_staff_case_update wrote its tenant audit line only
--    when the case's organization equals private.current_member_organization(),
--    which is null for an organization admin whose profile names no chapter.
--    It now compares with private.current_mobile_staff_organization(), the
--    organization private.mi1_write_tenant_audit itself requires
--    (20261202234440); that is the member organization whenever the profile
--    names a chapter, so nothing changes for anyone else.
--
-- The third note from that gate, r5o1 (moving record_member_access_event's
-- ten-minute follow-up guard ahead of its hat refusal, for released phone
-- builds), is left to the next restatement of that function, after #14734
-- (20261218232000) restates it; it is on the function's follow-up list.
begin;
set local lock_timeout = '5s';

-- 1. The note undo records the entry in its own transaction.
create trigger record_staff_case_update_access_undo
after update of learning_undone_at on public.member_case_updates
for each row
when (old.learning_undone_at is null and new.learning_undone_at is not null)
execute function private.record_staff_case_update_from_case_row();

-- 2. Unchanged from 20261218174000 except the organization the audit line is
-- compared with.
create or replace function private.record_staff_case_update(p_case_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  subject uuid;
  org uuid;
  hat_role text;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or p_case_id is null then
    return;
  end if;
  select c.user_id, c.organization_id
    into subject, org
  from public.member_cases c
  where c.id = p_case_id;
  if subject is null or org is null or subject = caller then
    return;
  end if;
  if not exists (select 1 from auth.users u where u.id = caller) then
    return;
  end if;
  -- Every row written in this transaction carries this transaction's start
  -- time, so an entry already written for this person and case is found here
  -- and a multi-row write records once.
  if exists (
    select 1
    from public.member_access_events e
    where e.organization_id = org
      and e.subject_user_id = subject
      and e.occurred_at = pg_catalog.now()
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = p_case_id::text
  ) then
    return;
  end if;
  -- The actor's staff hat in the case's organization, read as the profile
  -- writes' recorder reads it.
  hat_role := private.member_access_actor_role(org, caller);
  if hat_role is null then
    return;
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, subject, caller, hat_role, 'updated_case', 'case', p_case_id::text
  );
  -- The tenant audit line the browser-sent entry wrote. The audit writer takes
  -- its organization from private.current_mobile_staff_organization() (also
  -- for an admin with no profile chapter, #14679 r6o1), so a write outside it
  -- keeps its entry without the line rather than failing.
  if org = private.current_mobile_staff_organization() then
    perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
      'organizationId', org,
      'userId', subject,
      'action', 'updated_case',
      'entityType', 'case',
      'entityId', p_case_id::text
    ));
  end if;
end;
$function$;
revoke all on function private.record_staff_case_update(uuid) from public, anon, authenticated, service_role;

-- Review the new trigger and the recorder's changed closure; an unreviewed
-- dependency blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name = 'record_staff_case_update_access_undo'
       and schema_name = 'public' and table_name = 'member_case_updates')
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'record_staff_case_update(p_case_id uuid)',
        'record_staff_case_update_from_case_row()',
        'mi1_write_tenant_audit(p_organization_id uuid, p_event_type text, p_metadata jsonb)',
        'current_mobile_staff_organization()'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_note_undo_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the note undo trigger: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_note_undo_lifecycle$;

notify pgrst, 'reload schema';
commit;
