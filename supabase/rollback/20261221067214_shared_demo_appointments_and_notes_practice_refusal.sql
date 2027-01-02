-- Rollback for supabase/migrations/20261221067214_shared_demo_appointments_and_notes_practice_refusal.sql (#16388).
-- Takes the guard off the twelve tables of appointments, handoffs, mentoring,
-- reminders, Questions, suggested poll questions and work hours, and nothing
-- else; the guard and its other tables stay. What a demo visitor types there
-- would then be saved again by whatever client does not keep it as practice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or (select pg_catalog.count(*) from pg_catalog.pg_trigger t
         join pg_catalog.pg_class c on c.oid = t.tgrelid
         join pg_catalog.pg_namespace n on n.oid = c.relnamespace
         where t.tgname = 'a01_guard_shared_demo_practice_write' and not t.tgisinternal and t.tgenabled = 'O'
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
      ('private', 'steward_private_reminders'))
           and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure) <> 12 then
    raise exception 'unexpected appointments and notes guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

-- All twelve together in short tries, as the migration takes them. Dropping a
-- trigger also stops reading, so each table is taken for this file alone.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table public.member_appointments, public.member_appointment_notes, public.member_appointment_schedules, public.member_handoffs, public.member_mentorship_goals, public.member_mentorship_notes, public.member_message_reminders, public.member_qa_questions, public.member_qa_replies, public.member_weekly_questions, private.platform_work_sessions, private.steward_private_reminders in access exclusive mode;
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

drop trigger a01_guard_shared_demo_practice_write on public.member_appointments restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_appointment_notes restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_appointment_schedules restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_handoffs restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_mentorship_goals restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_mentorship_notes restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_message_reminders restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_qa_questions restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_qa_replies restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_weekly_questions restrict;
drop trigger a01_guard_shared_demo_practice_write on private.platform_work_sessions restrict;
drop trigger a01_guard_shared_demo_practice_write on private.steward_private_reminders restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_appointments', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_appointment_notes', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_appointment_schedules', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_handoffs', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_mentorship_goals', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_mentorship_notes', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_message_reminders', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_qa_questions', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_qa_replies', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_weekly_questions', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'platform_work_sessions', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'steward_private_reminders', 'a01_guard_shared_demo_practice_write')
  );
  get diagnostics removed = row_count;
  if removed <> 12 then
    raise exception 'incomplete shared demo appointments and notes guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
