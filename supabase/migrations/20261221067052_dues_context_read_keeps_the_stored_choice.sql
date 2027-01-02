-- Dues context read keeps the stored choice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_mobile_dues_context()')))
      is distinct from '8666e942a2422bd4d869af9d7987c28e' then
    raise exception 'dues context predecessor changed' using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.get_mobile_dues_context()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  selected text;
begin
  perform private.lock_case_graph_read();
  org := private.current_member_organization();
  if org is null or (select auth.uid()) is null then
    raise exception 'dues authorization required' using errcode = '42501';
  end if;
  select selection.selected_hat into selected
  from private.dues_financial_identity_selections selection
  where selection.organization_id = org and selection.user_id = (select auth.uid());
  -- An unconfirmed role hides the choice and never removes it: the role check
  -- also answers false while the second sign-in step is still open.
  if selected is not null and not coalesce(private.has_organization_role(org, array[selected]), false) then
    selected := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', private.current_member_chapter(),
    'activeFinancialHat', selected
  );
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
