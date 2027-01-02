-- Rollback of 20261221067218_case_note_keeps_its_key.sql (#16004): case notes lose their key. Run it before the rollback of 20261221067086, whose private bodies two of these forms call.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

drop function public.casework_add_case_note(uuid, text, uuid[], uuid);
drop function public.coordinator_add_case_note(uuid, text, uuid);
drop function public.steward_add_case_note(uuid, text, date, uuid);
drop function private.keep_case_note_key(jsonb, uuid);
drop function private.case_note_under_key(uuid, text, uuid[], uuid);
drop index public.member_case_updates_save_operation_uidx;
alter table public.member_case_updates drop column save_operation_id;

notify pgrst, 'reload schema';
commit;
