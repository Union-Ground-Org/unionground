-- Rollback for supabase/migrations/20261221067161_steward_case_handoff.sql (#14158).
-- Cases already handed over stay with the Steward who accepted them, and notices
-- already sent stay. It refuses while a note is stored, also on an open offer, so
-- that nobody loses one: read private.case_handoffs first and decide where it goes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $pin$
begin
  if exists (select 1 from private.case_handoffs where status in ('pending', 'accepted') and note is not null) then
    raise exception 'handoff notes are stored; keep them before rollback' using errcode = '55000';
  end if;
end;
$pin$;

drop trigger notify_member_of_case_steward on public.member_case_assignment_audit;
drop function private.notify_member_of_case_steward();
drop function public.get_my_caseload_balance();
drop function public.save_case_handoff(text, uuid, uuid, uuid, text, boolean);
drop function public.list_case_handoff_offers();
drop function public.get_case_handoff(uuid);
drop function private.case_handoff_eligible(uuid, uuid);
drop function private.case_handoff_block(public.member_cases);
drop function private.case_handoff_open(private.case_handoffs);
drop table private.case_handoffs;

delete from private.account_lifecycle_manifest where schema_name = 'private' and table_name = 'case_handoffs';
delete from private.account_lifecycle_trigger_review
where (kind = 'trigger' and schema_name = 'private' and table_name = 'case_handoffs')
  or (kind = 'trigger' and schema_name = 'public' and table_name = 'member_case_assignment_audit'
    and object_name = 'notify_member_of_case_steward')
  or (kind = 'function' and schema_name = 'private' and object_name = 'notify_member_of_case_steward()');
-- The copy stays: a notice already stored may still be shown by its key.

notify pgrst, 'reload schema';
commit;
