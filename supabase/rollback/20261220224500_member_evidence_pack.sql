-- #14371: only while held and unused. Never delete audit history.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';
lock table public.platform_setting_definitions in share row exclusive mode;
do $guard$
begin
  if not exists (select from public.platform_setting_definitions
    where key = 'features.rights.evidence_pack' and release_at = 'infinity')
    or exists (select from private.member_account_lifecycle_audit where event_type = 'evidence_pack_generated') then
    raise exception 'Evidence pack released or used; roll forward instead.';
  end if;
end;
$guard$;
delete from private.account_lifecycle_trigger_review where kind = 'function' and schema_name = 'public'
  and split_part(object_name, '(', 1) = 'export_my_evidence_pack';
drop function public.export_my_evidence_pack(uuid[], uuid[]);
alter table private.member_account_lifecycle_audit
  drop constraint member_account_lifecycle_audit_event_type_check,
  add constraint member_account_lifecycle_audit_event_type_check check (event_type in (
    'export_generated', 'deletion_authorized', 'deletion_claimed',
    'deletion_completed', 'deletion_failed'));
delete from public.platform_setting_definitions where key = 'features.rights.evidence_pack';
commit;
