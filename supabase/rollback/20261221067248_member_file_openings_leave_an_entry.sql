-- Rollback for supabase/migrations/20261221067248_member_file_openings_leave_an_entry.sql (#15959).
-- Takes the function away. The website and the phones then open files without an
-- entry again, as before.
--
-- FIRST, if our own routes for files, filing copies and form answers already ask
-- the function (#15959, step two: api/_lib/sensitiveFileOpening.js): take those
-- changes back and wait until that is live. Without the function they hand out
-- no encrypted file, form answer or filing copy, a member's own file included,
-- so this undo would close what it is meant to open.
--
-- Entries written meanwhile stay in the members' history, so the wider checks
-- stay too as long as one of them stands.
-- LIMIT: they also stay while the check of the role holds #15912's word
-- 'case_access', with or without such an entry. The function goes all the same.
-- The forward file then stops ("unreviewed constraint") until #15912's own undo
-- has taken the word off; with a 'case_access' entry on record that undo leaves
-- it, and the function comes back only by a new file that keeps the word.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  pin record;
begin
  for pin in select * from (values
    ('member_access_events_action_check', array['cc90fe0b8a7a8ceba84160892f98abe4']),
    ('member_access_events_entity_type_check', array['d76bf01283d05b0ead40193025dd0364']),
    ('member_access_events_actor_role_bounded', array['705b26ccbd1f7d046983a02e205ec7eb', 'f1e8e98c06bcfd862bb165f3de43737d'])
  ) as pins(name, digests) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) = any (pin.digests) from pg_catalog.pg_constraint con
        where con.conrelid = 'public.member_access_events'::regclass and con.conname = pin.name) is not true then
      raise exception 'unreviewed constraint: %', pin.name using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- Only the function this file made. A later version belongs to a later file,
-- whose own undo comes first.
do $function_text$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.record_member_file_opening(text,uuid)')))
      = 'ba786d9d6ffea9487018f886c5968ace') is not true then
    raise exception 'unreviewed function: public.record_member_file_opening' using errcode = '55000';
  end if;
end;
$function_text$;

drop function public.record_member_file_opening(text, uuid);

lock table public.member_access_events in access exclusive mode;
do $checks$
begin
  if exists (select 1 from public.member_access_events e
      where e.action in ('viewed_form', 'opened_case_file', 'opened_form_file', 'opened_pay_proof_file'))
    or (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.member_access_events'::regclass and con.conname = 'member_access_events_actor_role_bounded')
      is distinct from '705b26ccbd1f7d046983a02e205ec7eb' then
    return;
  end if;
  alter table public.member_access_events
    drop constraint member_access_events_action_check,
    drop constraint member_access_events_entity_type_check,
    drop constraint member_access_events_actor_role_bounded,
    add constraint member_access_events_action_check check (action in (
      'viewed_profile', 'viewed_case', 'updated_profile', 'updated_case', 'granted_role', 'revoked_role')),
    add constraint member_access_events_entity_type_check check (entity_type in ('member', 'case', 'role_grant')),
    add constraint member_access_events_actor_role_bounded check (
      actor_role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'));
end;
$checks$;

notify pgrst, 'reload schema';
commit;
