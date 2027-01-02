-- Rollback for supabase/migrations/20261221067052_dues_context_read_keeps_the_stored_choice.sql (#16022).
-- It returns the former body: the exclusive gate, and the removal of a stored
-- dues office whenever the role check does not confirm it. No row is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_mobile_dues_context()')))
      is distinct from '07ae147e6ca382d3ca0cb2ae30f7bc4e' then
    raise exception 'dues context function changed' using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.get_mobile_dues_context()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.current_member_organization();
  selected text;
begin
  if org is null or (select auth.uid()) is null then
    raise exception 'dues authorization required' using errcode = '42501';
  end if;
  select selection.selected_hat into selected
  from private.dues_financial_identity_selections selection
  where selection.organization_id = org and selection.user_id = (select auth.uid());
  if selected is not null and not private.has_organization_role(org, array[selected]) then
    delete from private.dues_financial_identity_selections
      where organization_id = org and user_id = (select auth.uid());
    selected := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', private.current_member_chapter(),
    'activeFinancialHat', selected
  );
end;
end;
$function$;

-- Keep the account-lifecycle review current for the replaced function, then
-- prove the trigger inventory is still complete.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'public' and s.table_name = ''
  and s.object_name = 'get_mobile_dues_context()'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review' using errcode = '55000';
  end if;
end;
$inventory$;

notify pgrst, 'reload schema';
commit;
