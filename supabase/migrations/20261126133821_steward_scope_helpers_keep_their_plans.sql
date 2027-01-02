-- PERF-UNIONGROUND-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112),
-- demo walk row 35 (Coordinator: switch to Case queue), slice 3.
--
-- 20261125183900 ran eight per-case scope helpers from PL/pgSQL so their
-- plans are kept for the session. Two SQL-language SECURITY DEFINER helpers on
-- the same chain were left as they were, and they are now the largest own time
-- in public.get_case_queue_next_actions: on a disposable stack with a tenant
-- shaped like the demo's (731 cases in the Coordinator's chapter), after
-- 20261125183900, private.organization_steward_scope_allows took 164 calls and
-- 72 ms, and private.chapter_grievance_steward_scope 77 calls and 35 ms, of a
-- 282 ms read (about 0.44 ms a call each). Both are nested, once or more per
-- case or member: the first inside actor_role_covers_member,
-- chapter_organization_role_allowed and staff_can_see_user, the second inside
-- chapter_case_readable, casework_staff_can_read and get_coordinator_kpis.
-- PostgreSQL 17 cannot inline them (SECURITY DEFINER with SET search_path),
-- and a SQL function keeps its plan only for the life of its call site, so
-- each is parsed and planned again on every call of the helper above it.
--
-- This migration does the same for these two as 20261125183900 and
-- 20261106221000 did for the others:
--   private.organization_steward_scope_allows(uuid,text,uuid)
--   private.chapter_grievance_steward_scope(text,uuid)
-- Each keeps its exact query text, signature (the p_target default included),
-- return type, volatility, SECURITY DEFINER, owner, search_path and grants
-- (create or replace keeps the owner and the ACL). LANGUAGE sql becomes
-- LANGUAGE plpgsql, and the body runs the unchanged query as return (<query>):
-- each query is a single SELECT with no FROM at its top level, so it always
-- yields exactly one row, as the SQL function did. No access rule, caller,
-- table, index, policy or trigger changes.
--
-- organization_steward_scope_allows also gets SET plan_cache_mode TO
-- 'force_generic_plan'. Its callers pass a null p_target on some calls
-- (actor_role_covers_member's chapter-wide checks, chapter_organization_role_allowed).
-- With a null target a custom plan folds away the target arm, so it looks
-- cheaper than the generic plan and PL/pgSQL's plan cache keeps building a
-- custom plan on every call: measured on the disposable stack, 0.39 ms a call
-- (planning about 0.7 ms against 0.04 ms of execution), no better than the SQL
-- function nested, and 39 times the 0.010 ms the SQL function costs when its
-- caller's query keeps its plan. With the generic plan it costs 0.011 ms a call
-- in every one of those patterns. The setting holds only while the function
-- runs and changes which plan is used, never the result.
--
-- The predecessor guard refuses a database where either definition differs
-- from the one Main installs (md5 of pg_get_functiondef under search_path
-- pg_catalog, read from a disposable stack built from Main) or whose
-- trigger-review receipt for it is stale.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef qualifies types the same way under this path on every
-- database, so the definition hashes are stable.
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.organization_steward_scope_allows(uuid,text,uuid)'::regprocedure)) is distinct from '29aac0289a8b7443d4018f6392a48de1' then
    raise exception 'unreviewed predecessor: private.organization_steward_scope_allows(uuid,text,uuid)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.organization_steward_scope_allows(uuid,text,uuid)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '29aac0289a8b7443d4018f6392a48de1') then
    raise exception 'stale trigger receipt: private.organization_steward_scope_allows(uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.chapter_grievance_steward_scope(text,uuid)'::regprocedure)) is distinct from '3e0b3d40c9299a2a696fb5d3256c9e87' then
    raise exception 'unreviewed predecessor: private.chapter_grievance_steward_scope(text,uuid)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.chapter_grievance_steward_scope(text,uuid)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '3e0b3d40c9299a2a696fb5d3256c9e87') then
    raise exception 'stale trigger receipt: private.chapter_grievance_steward_scope(text,uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- private.organization_steward_scope_allows(uuid,text,uuid): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.organization_steward_scope_allows(p_actor uuid, p_chapter text, p_target uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
begin
  return (
  select exists(select 1 from public.chapters chapter
    join public.organizations organization on organization.id=chapter.organization_id and organization.status='active'
    join public.organization_role_grants grant_row on grant_row.organization_id=chapter.organization_id
      and grant_row.user_id=p_actor and grant_row.role='steward'
    join public.organization_memberships membership on membership.organization_id=chapter.organization_id
      and membership.user_id=p_actor and membership.status='active'
    join private.steward_assignment_scopes(p_actor,p_chapter) scope on scope.chapter_id=chapter.id
      and scope.user_id=p_actor and scope.role='steward'
    where chapter.id=p_chapter
      and (not private.staff_mfa_required(chapter.organization_id) or private.has_second_factor(p_actor))
      and (scope.legacy_chapter_coverage or (p_target is not null
        and exists(select 1 from public.member_chapter_memberships target
          join public.organization_memberships target_org on target_org.user_id=target.user_id
            and target_org.organization_id=chapter.organization_id and target_org.status='active'
          where target.user_id=p_target and target.chapter_id=chapter.id and target.status='active')
        and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))
  );
end;
$function$;

-- private.chapter_grievance_steward_scope(text,uuid): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.chapter_grievance_steward_scope(p_chapter text, p_target uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select (select auth.uid()) is not null and private.mfa_satisfied()
    and exists(select 1 from public.chapters c
      join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=p_target and om.status='active'
      join public.member_chapter_memberships cm on cm.chapter_id=c.id and cm.user_id=p_target and cm.status='active'
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (private.chapter_organization_role_allowed(p_chapter,array['steward'])
          or private.member_has_chapter_role(p_chapter,array['steward'])
          or private.actor_role_covers_member((select auth.uid()),p_chapter,'steward',p_target,true)
          or exists(select 1 from public.member_role_chapters r
            join public.chapters source on source.id=r.chapter_id and source.organization_id=c.organization_id
            join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
            join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
            where r.user_id=(select auth.uid()) and r.role='steward'
              and private.member_has_chapter_role(r.chapter_id,array['steward']))))
  );
end;
$function$;

-- Grants, owner and security are unchanged by create or replace. A helper the
-- account-lifecycle trigger surface reaches keeps a current receipt; absent
-- receipts stay absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
     'private.organization_steward_scope_allows(uuid,text,uuid)'::regprocedure,
     'private.chapter_grievance_steward_scope(text,uuid)'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
