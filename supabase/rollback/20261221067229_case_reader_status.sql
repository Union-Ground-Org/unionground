-- Undo of the migration of the same name (#16296).
-- private.notify_new_case gets back its own choice of readers, the text of
-- #15900. The two questions about who can open a case are gone; a client
-- that asks them says that it could not check.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.notify_new_case(uuid)')) is distinct from '323cdaca14afafee814a07bbe4eeaa30' then
    raise exception 'unreviewed predecessor: private.notify_new_case(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function private.notify_new_case(p_case_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  opened public.member_cases%rowtype;
  person uuid;
  staffed boolean := false;
begin
  select c.* into opened from public.member_cases c where c.id = p_case_id;
  if not found or opened.organization_id is null or opened.chapter_id is null
    or opened.learning_undone_at is not null then
    return;
  end if;
  -- Every Grievance coordinator who covers the case in its own chapter, as their
  -- Case queue lists it (#15854). The member's own role never counts here.
  for person in
    select distinct held.user_id from (
      select g.user_id from public.organization_role_grants g
        where g.organization_id = opened.organization_id and g.role = 'coordinator'
      union all
      select r.user_id from private.effective_chapter_roles r
        where r.chapter_id = opened.chapter_id and r.role = 'coordinator'
      union all
      select s.user_id from private.organization_group_steward_roots s
        where s.organization_id = opened.organization_id and s.role = 'coordinator'
    ) held
    where held.user_id is distinct from opened.user_id
      and private.role_covers_case(held.user_id, 'coordinator', opened.chapter_id, opened.user_id)
    order by held.user_id
  loop
    staffed := true;
    perform private.notify_new_case_reader(person, opened, 'case.queue.new');
  end loop;
  -- Nobody there: the Stewards who may read a case nobody holds, which is only
  -- where the chapter's Admin opened Steward reading (#14648).
  if not staffed and opened.steward_user_id is null and not opened.is_restricted
    and coalesce((select policy.steward_grievances from private.chapter_access_policies policy
      where policy.chapter_id = opened.chapter_id), false) then
    for person in
      select distinct held.user_id from (
        select g.user_id from public.organization_role_grants g
          where g.organization_id = opened.organization_id and g.role = 'steward'
        union all
        select r.user_id from private.effective_chapter_roles r
          where r.chapter_id = opened.chapter_id and r.role = 'steward'
      ) held
      where held.user_id is distinct from opened.user_id
        and private.role_covers_case(held.user_id, 'steward', opened.chapter_id, opened.user_id)
      order by held.user_id
    loop
      perform private.notify_new_case_reader(person, opened, 'case.waiting.new');
    end loop;
  end if;
end;
end;
$function$;
revoke all on function private.notify_new_case(uuid) from public, anon, authenticated, service_role;

drop function public.list_chapters_without_case_reader() restrict;
drop function public.get_my_case_reader_status(uuid) restrict;
drop function private.chapter_case_reader_gap(text) restrict;
drop function private.case_reader_exists(text,uuid) restrict;
drop function private.case_readers(public.member_cases) restrict;
drop function private.case_role_holders(text,uuid,text) restrict;
drop function private.case_reader_opens(uuid,text,public.member_cases) restrict;
drop function private.case_to_be(text,uuid) restrict;
drop function private.case_reader_lacks_second_step(uuid,uuid) restrict;
drop function private.case_reader_can_sign_in(uuid,uuid) restrict;

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
delete from private.account_lifecycle_trigger_review
  where kind = 'function' and schema_name = 'private'
    and pg_catalog.split_part(object_name, '(', 1) in ('case_reader_can_sign_in', 'case_reader_lacks_second_step', 'case_reader_opens', 'case_readers', 'case_role_holders');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function'
  and s.schema_name = 'private' and pg_catalog.split_part(s.object_name, '(', 1) = 'notify_new_case'
  on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
