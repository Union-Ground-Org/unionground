-- #10112: reuse the plans of the two nested staff case read predicates.
-- A Coordinator queue repeatedly reaches both from its next actions read;
-- so does the Steward variant. These are the same single SELECTs as Main,
-- executed from PL/pgSQL. Ownership, ACLs and access checks stay in place.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.chapter_case_staff_readable(public.member_cases)'::regprocedure))
      is distinct from '468954d5d5b9843420843d0bfb705207' then
    raise exception 'unreviewed predecessor: private.chapter_case_staff_readable(public.member_cases)' using errcode = '55000';
  end if;
  if exists (
    select 1
    from private.account_lifecycle_trigger_review reviewed
    join pg_catalog.pg_proc p on p.oid = 'private.chapter_case_staff_readable(public.member_cases)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '468954d5d5b9843420843d0bfb705207'
  ) then
    raise exception 'stale trigger receipt: private.chapter_case_staff_readable(public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_staff_can_read(uuid)'::regprocedure))
      is distinct from 'e71a70877b578d32a0fb8d85e1a83a29' then
    raise exception 'unreviewed predecessor: private.casework_staff_can_read(uuid)' using errcode = '55000';
  end if;
  if exists (
    select 1
    from private.account_lifecycle_trigger_review reviewed
    join pg_catalog.pg_proc p on p.oid = 'private.casework_staff_can_read(uuid)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from 'e71a70877b578d32a0fb8d85e1a83a29'
  ) then
    raise exception 'stale trigger receipt: private.casework_staff_can_read(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.chapter_case_staff_readable(p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select p_case.learning_undone_at is null and private.mfa_satisfied() and (p_case.user_id=(select auth.uid())
    or private.casework_staff_can_read(p_case.id)));
end;
$function$;

CREATE OR REPLACE FUNCTION private.casework_staff_can_read(p_case_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select private.casework_staff_can_access(p_case_id)
    or exists(select 1 from public.member_cases c where c.id=p_case_id
      and c.user_id<>(select auth.uid()) and not c.is_restricted
      and c.organization_id=private.current_member_organization()
      and coalesce((select p.steward_grievances from private.chapter_access_policies p where p.chapter_id=c.chapter_id),true)
      and private.chapter_grievance_steward_scope(c.chapter_id,c.user_id)
      and private.member_case_row_visible(c)));
end;
$function$;

-- Keep any existing lifecycle review receipts tied to the installed bodies.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
      'private.chapter_case_staff_readable(public.member_cases)'::regprocedure,
      'private.casework_staff_can_read(uuid)'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
