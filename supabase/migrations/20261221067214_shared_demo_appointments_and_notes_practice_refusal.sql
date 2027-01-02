-- Shared demo appointments and notes practice refusal.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('private.guard_shared_demo_practice_write()')
      and p.prosecdef and pg_catalog.md5(p.prosrc) = '056fecec5cee137cf1e8e346e0b14da9'
  ) then
    raise exception 'missing or unreviewed shared demo practice guard' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed predecessor in lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

-- All twelve together in short tries, before the first trigger: functions write
-- these tables in different orders, so taking one after another could stop a
-- booking or a reply. A try waits at most 0.1 seconds for
-- each busy table, then lets go of all. After eight seconds the file gives up
-- with a code of its own: nothing is changed then, and it can be applied again.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table public.member_appointments, public.member_appointment_notes, public.member_appointment_schedules, public.member_handoffs, public.member_mentorship_goals, public.member_mentorship_notes, public.member_message_reminders, public.member_qa_questions, public.member_qa_replies, public.member_weekly_questions, private.platform_work_sessions, private.steward_private_reminders in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available or deadlock_detected then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
    end;
    perform pg_catalog.pg_sleep(0.02 + 0.08 * pg_catalog.random());
  end loop;
end;
$lock$;

create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_appointments
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_appointment_notes
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_appointment_schedules
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_handoffs
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_mentorship_goals
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_mentorship_notes
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_message_reminders
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or delete or update of title, body, status, accepted_reply_id, deleted_at, archived_at, removed_at, removed_by, removal_reason on public.member_qa_questions
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or delete or update of kind, body, accepted, deleted_at, archived_at, removed_at, removed_by, removal_reason on public.member_qa_replies
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_weekly_questions
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.platform_work_sessions
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.steward_private_reminders
for each row execute function private.guard_shared_demo_practice_write();

-- The review rows of the twelve triggers above, with the hashes
-- private.account_lifecycle_trigger_surface() gives them, taken directly, so the
-- twelve tables are not closed to writes while that function reads the whole
-- site. The inventory is checked above, before any lock; the database test
-- compares these rows with the function's own.
do $review$
declare
  added integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select 'trigger', n.nspname::text, c.relname::text, t.tgname::text,
    pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure
    and (n.nspname, c.relname) in (values
      ('public', 'member_appointments'),
      ('public', 'member_appointment_notes'),
      ('public', 'member_appointment_schedules'),
      ('public', 'member_handoffs'),
      ('public', 'member_mentorship_goals'),
      ('public', 'member_mentorship_notes'),
      ('public', 'member_message_reminders'),
      ('public', 'member_qa_questions'),
      ('public', 'member_qa_replies'),
      ('public', 'member_weekly_questions'),
      ('private', 'platform_work_sessions'),
      ('private', 'steward_private_reminders'));
  get diagnostics added = row_count;
  if added <> 12 then
    raise exception 'incomplete shared demo appointments and notes trigger review' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
