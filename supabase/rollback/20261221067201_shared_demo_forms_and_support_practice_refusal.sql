-- Rollback for supabase/migrations/20261221067201_shared_demo_forms_and_support_practice_refusal.sql (#16388).
-- Takes the guard off the nine tables of forms, member support, the pay and
-- proof log, requests and Steward contact details, and nothing else; the guard
-- and its other tables stay. What a demo visitor types there would then be saved
-- again by whatever client does not keep it as practice.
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
      ('public', 'member_forms'),
      ('public', 'member_form_cosigners'),
      ('private', 'member_form_signatures'),
      ('public', 'member_accommodation_requests'),
      ('public', 'member_hr_contacts'),
      ('public', 'member_emergency_checklists'),
      ('public', 'member_evidence_log_entries'),
      ('public', 'member_requests'),
      ('public', 'steward_contact_preferences'))
           and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure) <> 9 then
    raise exception 'unexpected forms and support guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

-- All nine together in short tries, as the migration takes them. Dropping a
-- trigger also stops reading, so each table is taken for this file alone.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table public.member_forms, public.member_form_cosigners, private.member_form_signatures, public.member_accommodation_requests, public.member_hr_contacts, public.member_emergency_checklists, public.member_evidence_log_entries, public.member_requests, public.steward_contact_preferences in access exclusive mode;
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

drop trigger a01_guard_shared_demo_practice_write on public.member_forms restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_form_cosigners restrict;
drop trigger a01_guard_shared_demo_practice_write on private.member_form_signatures restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_accommodation_requests restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_hr_contacts restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_emergency_checklists restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_evidence_log_entries restrict;
drop trigger a01_guard_shared_demo_practice_write on public.member_requests restrict;
drop trigger a01_guard_shared_demo_practice_write on public.steward_contact_preferences restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_forms', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_form_cosigners', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'member_form_signatures', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_accommodation_requests', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_hr_contacts', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_emergency_checklists', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_evidence_log_entries', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'member_requests', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'steward_contact_preferences', 'a01_guard_shared_demo_practice_write')
  );
  get diagnostics removed = row_count;
  if removed <> 9 then
    raise exception 'incomplete shared demo forms and support guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
