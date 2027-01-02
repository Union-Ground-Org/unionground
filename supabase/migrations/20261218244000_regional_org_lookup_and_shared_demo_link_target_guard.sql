-- Regional org lookup and shared demo link target guard.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_regional_notice_groups()'::regprocedure)) is distinct from '6a049f4381c9695e089b7108b1df1d22' then
    raise exception 'unreviewed predecessor: public.list_regional_notice_groups()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_case_write()'::regprocedure)) is distinct from '1672e2dde5b7e8d93afe01cc4f701264' then
    raise exception 'unreviewed predecessor: private.guard_shared_demo_case_write()' using errcode = '55000';
  end if;
end;
$predecessor$;

-- 1. The coverage line reads the organization the grant check compares against.
create or replace function public.list_regional_notice_groups()
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,
    'parentId',g.parent_id,'chapterId',private.organization_group_chapter(g.organization_id,g.id))
    order by g.name,g.id),'[]'::jsonb)
  from private.organization_groups g
  where (select private.mfa_satisfied()) and g.organization_id=private.current_mobile_staff_organization()
    and g.parent_id is not null and g.chapter_id is null and g.unit_id is null
    and private.regional_group_covers(g.organization_id,g.id);
$function$;

-- 2. A link's target case, when it names one, must be the persona's own too.
create or replace function private.guard_shared_demo_case_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor uuid := (select auth.uid());
  row_data jsonb;
  target_case uuid;
  case_owner uuid;
begin
  if actor is null
     or coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on'
     or not private.is_shared_demo_persona_user(actor) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- The row as it stood: an update or delete is judged by the case it was on.
  row_data := pg_catalog.to_jsonb(case when tg_op = 'INSERT' then new else old end);
  target_case := case tg_table_name
    when 'member_cases' then (row_data ->> 'id')::uuid
    when 'casework_entity_links' then (row_data ->> 'source_case_id')::uuid
    when 'casework_alert_acknowledgements' then (select p.case_id from public.casework_alerts p where p.id = (row_data ->> 'alert_id')::uuid)
    when 'casework_checklist_items' then (select p.case_id from public.casework_checklists p where p.id = (row_data ->> 'checklist_id')::uuid)
    when 'casework_deadline_extensions' then (select p.case_id from public.casework_deadlines p where p.id = (row_data ->> 'deadline_id')::uuid)
    when 'casework_management_addenda' then (select p.case_id from public.casework_management_entries p where p.id = (row_data ->> 'entry_id')::uuid)
    else (row_data ->> 'case_id')::uuid
  end;
  if tg_table_name = 'member_cases' then
    case_owner := (row_data ->> 'user_id')::uuid;
  else
    select c.user_id into case_owner from public.member_cases c where c.id = target_case;
  end if;
  -- A retaliation report not yet on a case belongs to the member who made it.
  if case_owner is null and tg_table_name = 'casework_retaliation_reports' then
    case_owner := (row_data ->> 'reporter_user_id')::uuid;
  end if;
  -- #14894: a link also names a target case, before and after an update; each
  -- one named must be the persona's own too.
  if tg_table_name = 'casework_entity_links' and exists (
    select 1
    from (values (row_data ->> 'target_case_id'),
                 (case when tg_op = 'UPDATE' then pg_catalog.to_jsonb(new) ->> 'target_case_id' end)) named(case_id)
    left join public.member_cases c on c.id = named.case_id::uuid
    where named.case_id is not null and c.user_id is distinct from actor
  ) then
    case_owner := null;
  end if;
  -- A member persona's own case stays theirs to work, as on the website.
  if case_owner is not null and case_owner = actor then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'shared demo case writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;
revoke all on function private.guard_shared_demo_case_write() from public, anon, authenticated, service_role;

-- The guard is in the account lifecycle trigger graph: review its new body, or
-- account deletion is blocked.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and table_name = '' and object_name = 'guard_shared_demo_case_write()'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_link_target_guard_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the shared demo link target guard: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_link_target_guard_lifecycle$;

notify pgrst, 'reload schema';
commit;
