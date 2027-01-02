-- Rollback for supabase/migrations/20261221067230_tell_leaders_when_a_member_deletes_their_account.sql
-- (#15744). Nobody is told any more when a member deletes their account. The
-- notices already sent stay, but lose the name at once: without keep_until the
-- daily job would treat them as every other notice of a deleted account anyway.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.clear_deleted_account_notice_names(uuid,integer)', '4238889367448e28ce9a3b043692f0cc'),
    ('private.clear_deleted_account_identity_before_delete()', 'd53a10a854a9fd04aa6c021b7768a658'),
    ('private.general_notice_outbound_topic(text)', 'a7d3200ee2e43e7274e124a08d9c55d0')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'not the definition this migration installed: %', pin.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
end;
$predecessors$;

-- As in the migration: both tables and the case lock together, or nothing.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table private.member_account_deletions, private.member_notification_named_accounts in access exclusive mode;
      perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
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

update public.member_notifications n set title = s.title, body = s.body
from private.member_notification_named_accounts s where s.notification_id = n.id and s.keep_until is not null;
delete from private.member_notification_named_accounts where keep_until is not null;

create or replace function private.clear_deleted_account_notice_names(p_account_id uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  due uuid[];
begin
  if p_limit is null or p_limit not between 1 and 20000 then
    raise exception 'invalid notification limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[p_account_id], array[]::uuid[]);
  if p_account_id is not null then
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where s.account_id = p_account_id limit p_limit) picked;
  else
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where not exists (select 1 from auth.users u where u.id = s.account_id) limit p_limit) picked;
  end if;
  if due is null then return 0; end if;
  update public.member_notifications n
  set title = s.title, body = s.body
  from private.member_notification_named_accounts s
  where s.notification_id = any(due) and n.id = s.notification_id;
  delete from private.member_notification_named_accounts s where s.notification_id = any(due);
  return pg_catalog.cardinality(due);
end;
$function$;
revoke all on function private.clear_deleted_account_notice_names(uuid, integer) from public, anon, authenticated, service_role;

create or replace function private.clear_deleted_account_identity_before_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  addresses text[];
begin
  perform private.lock_case_graph(array[old.id], array[]::uuid[]);
  -- An account being set up for an invitation is removed when that fails; the
  -- invitation is still open and keeps what it was sent with.
  if coalesce(old.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = old.id and i.status = 'accepted') then
    return old;
  end if;
  -- The address now, and the one each invitation bound to the account went to: a
  -- person may have changed it since, also when the last step of accepting never
  -- finished (#15627).
  select coalesce(pg_catalog.array_agg(distinct known.address), array[]::text[]) into addresses
  from (
    select pg_catalog.lower(pg_catalog.btrim(old.email::text)) as address
    union all
    select i.normalized_email from public.member_invitations i
    where i.auth_user_id = old.id
  ) known
  where known.address <> '' and not exists (
    select 1 from auth.users other
    where other.id <> old.id and pg_catalog.lower(pg_catalog.btrim(other.email::text)) = known.address
  );
  perform private.clear_deleted_account_identity(array[old.id], addresses, 'infinity'::timestamptz);
  return old;
end;
$function$;
revoke all on function private.clear_deleted_account_identity_before_delete() from public, anon, authenticated, service_role;

create or replace function private.general_notice_outbound_topic(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'member_support.steward_changed' then 'cases'
    when 'member_qa.official_reply' then 'messages'
    when 'digital_action.published' then 'events'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
    when 'bid.results.posted' then 'deadlines'
    when 'bid.results.corrected' then 'deadlines'
    when 'contract.expiry.180' then 'deadlines'
    when 'contract.expiry.60' then 'deadlines'
  end;
$function$;
revoke all on function private.general_notice_outbound_topic(text) from public, anon, authenticated, service_role;

drop function private.tell_leaders_of_account_deletion(uuid);
drop function public.mark_member_account_deletion_notice_shown(uuid);
alter table private.member_notification_named_accounts drop column keep_until;
alter table private.member_account_deletions drop column leaders_notice_shown;
delete from private.notification_copy where key in ('chapter.member_account_deleted', 'chapter.member_account_deleted.nameless');
delete from public.organization_setting_values where setting_key = 'features.notifications.member_account_deleted';
delete from public.platform_setting_definitions where key = 'features.notifications.member_account_deleted';

delete from private.account_lifecycle_trigger_review
where kind = 'function' and schema_name = 'private' and object_name like any (array['tell\_leaders\_of\_account\_deletion(%', 'contract\_notice\_date(%']);
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private'
  and s.object_name like any (array['clear\_deleted\_account\_identity\_before\_delete(%', 'clear\_deleted\_account\_notice\_names(%', 'general\_notice\_outbound\_topic(%'])
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
