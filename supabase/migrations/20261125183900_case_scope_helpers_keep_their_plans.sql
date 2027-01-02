-- PERF-UNIONGROUND-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112),
-- demo walk row 35 (Coordinator: switch to Case queue), slice 2.
--
-- After 20261125160304 the Coordinator desk's first-wave reads still spend most
-- of their database time inside the per-case scope check. A read-only probe on
-- the demo database (Nov 25, 2026, Coordinator persona) counted the helper
-- calls: in public.get_coordinator_kpis, 1,322 of 1,381 ms were the own time of
-- private.case_scope_and_identity_allowed and the helpers it calls, and across
-- the probe's reads (the case list ran twice) the SQL-language access helpers
-- below were about 5.6 of 7.6 s. Each is a SQL-language function that
-- PostgreSQL 17 cannot inline, because it is SECURITY DEFINER and carries
-- SET search_path. They call one
-- another (member_case_row_visible -> case_scope_and_identity_allowed ->
-- actor_case_scope_and_identity_allowed -> organization_steward_unassigned
-- and steward_assignment_scopes), once or more per case row. A SQL function
-- keeps its plan only for the life of its call site, and each run of an outer
-- SQL helper starts its query again, so every inner SQL helper is planned
-- again on every call of the one above it. PL/pgSQL keeps each query's plan
-- for the session. On a disposable stack the whole chain took about 0.33 ms a
-- call as SQL and about 0.05 ms as PL/pgSQL (empty tables, so this is the
-- per-call overhead alone). 20261106221000 settled the same cost for eleven
-- other helpers the same way.
--
-- This migration does the same for the eight helpers on the per-case scope
-- chain:
--   private.organization_steward_unassigned(uuid,text)
--   private.steward_assignment_scopes(uuid,text)            (set-returning)
--   private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)
--   public.member_has_role(text[])
--   private.case_scope_and_identity_allowed(public.member_cases)
--   private.member_case_row_visible(public.member_cases)
--   private.casework_staff_can_access(uuid)
--   private.chapter_organization_role_allowed(text,text[])
-- Each keeps its exact query text, signature, return type, volatility,
-- SECURITY DEFINER, owner, search_path and grants (create or replace keeps the
-- owner and the ACL). Only LANGUAGE sql becomes LANGUAGE plpgsql, and the body
-- runs the unchanged query: return (<query>) for the seven that return one
-- boolean (each query is a single SELECT with no FROM at its top level, so it
-- always yields exactly one row, as the SQL function did), and
-- return query <query> for steward_assignment_scopes (the same rows). No access
-- rule, caller, table, index, policy or trigger changes.
--
-- The predecessor guard refuses a database where any of the eight definitions
-- differs from the one Main installs (md5 of pg_get_functiondef under
-- search_path pg_catalog, read from a disposable stack built from Main) or
-- whose trigger-review receipt for it is stale.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef qualifies types the same way under this path on every
-- database, so the definition hashes are stable.
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.organization_steward_unassigned(uuid,text)'::regprocedure)) is distinct from '649e15ba0d06e53af454d54a5dab9359' then
    raise exception 'unreviewed predecessor: private.organization_steward_unassigned(uuid,text)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.organization_steward_unassigned(uuid,text)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '649e15ba0d06e53af454d54a5dab9359') then
    raise exception 'stale trigger receipt: private.organization_steward_unassigned(uuid,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.steward_assignment_scopes(uuid,text)'::regprocedure)) is distinct from '6ee5749e42655c1f8816da4e8e44dc32' then
    raise exception 'unreviewed predecessor: private.steward_assignment_scopes(uuid,text)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.steward_assignment_scopes(uuid,text)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '6ee5749e42655c1f8816da4e8e44dc32') then
    raise exception 'stale trigger receipt: private.steward_assignment_scopes(uuid,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)'::regprocedure)) is distinct from 'b70db296b3779ff58829b32ad80066f9' then
    raise exception 'unreviewed predecessor: private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from 'b70db296b3779ff58829b32ad80066f9') then
    raise exception 'stale trigger receipt: private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.member_has_role(text[])'::regprocedure)) is distinct from '2d8f8d36f65c4f7b1c55bd473416a163' then
    raise exception 'unreviewed predecessor: public.member_has_role(text[])' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'public.member_has_role(text[])'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '2d8f8d36f65c4f7b1c55bd473416a163') then
    raise exception 'stale trigger receipt: public.member_has_role(text[])' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.case_scope_and_identity_allowed(public.member_cases)'::regprocedure)) is distinct from '0d9172ec9d0a34b7d6cd2a1cf5033fa2' then
    raise exception 'unreviewed predecessor: private.case_scope_and_identity_allowed(public.member_cases)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.case_scope_and_identity_allowed(public.member_cases)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '0d9172ec9d0a34b7d6cd2a1cf5033fa2') then
    raise exception 'stale trigger receipt: private.case_scope_and_identity_allowed(public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.member_case_row_visible(public.member_cases)'::regprocedure)) is distinct from 'a2d90566e7bfee8f7af32e587b19e9f7' then
    raise exception 'unreviewed predecessor: private.member_case_row_visible(public.member_cases)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.member_case_row_visible(public.member_cases)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from 'a2d90566e7bfee8f7af32e587b19e9f7') then
    raise exception 'stale trigger receipt: private.member_case_row_visible(public.member_cases)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_staff_can_access(uuid)'::regprocedure)) is distinct from '221754c8a9f957d6283a323e8bcf6409' then
    raise exception 'unreviewed predecessor: private.casework_staff_can_access(uuid)' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.casework_staff_can_access(uuid)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '221754c8a9f957d6283a323e8bcf6409') then
    raise exception 'stale trigger receipt: private.casework_staff_can_access(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.chapter_organization_role_allowed(text,text[])'::regprocedure)) is distinct from 'ec60dcb66183afb26b6bc9d36a13d258' then
    raise exception 'unreviewed predecessor: private.chapter_organization_role_allowed(text,text[])' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = 'private.chapter_organization_role_allowed(text,text[])'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from 'ec60dcb66183afb26b6bc9d36a13d258') then
    raise exception 'stale trigger receipt: private.chapter_organization_role_allowed(text,text[])' using errcode = '55000';
  end if;
end;
$predecessor$;

-- private.organization_steward_unassigned(uuid,text): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.organization_steward_unassigned(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role='steward')
    and not exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) scope
      where scope.user_id=p_actor and scope.chapter_id=p_chapter and scope.role='steward')
    and not exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role=any(array['coordinator','advisor','admin','vp']))
    and not exists(select 1 from public.member_role_chapters grant_row
      join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
        and membership.chapter_id=grant_row.chapter_id and membership.status='active'
      where grant_row.user_id=p_actor and grant_row.chapter_id=p_chapter
        and grant_row.role=any(array['steward','coordinator','advisor','admin','vp']))
  );
end;
$function$;

-- private.steward_assignment_scopes(uuid,text): set-returning, the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.steward_assignment_scopes(p_actor uuid, p_chapter text DEFAULT NULL::text)
 RETURNS TABLE(user_id uuid, chapter_id text, role text, unit_id uuid, committee_id uuid, legacy_chapter_coverage boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  select s.user_id,s.chapter_id,s.role,s.unit_id,s.committee_id,s.legacy_chapter_coverage from private.chapter_role_scopes s where s.user_id=p_actor and (p_chapter is null or s.chapter_id=p_chapter)
  union all
  select s.user_id,s.chapter_id,s.role,s.unit_id,null::uuid,s.legacy_chapter_coverage from private.organization_steward_unit_assignments s where s.user_id=p_actor and (p_chapter is null or s.chapter_id=p_chapter);
end;
$function$;

-- private.actor_case_scope_and_identity_allowed(uuid,public.member_cases): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.actor_case_scope_and_identity_allowed(p_actor uuid, p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  -- Existing unscoped, unmarked cases keep their established read cost. CASE
  -- makes the expensive role composition conditional even under SQL planning.
  select coalesce(case when p_case.user_id=p_actor then true
    -- #8589 re-final and stage 148: an organization steward grant with no
    -- assignment in the case's chapter (one created after the backfill) is not
    -- coverage there, unless a live case-access chapter role, a higher
    -- organization role or an explicit grant to this case reaches it.
    when private.organization_steward_unassigned(p_actor,p_case.chapter_id)
      and not exists(select 1 from public.casework_access_grants access_grant
        where access_grant.case_id=p_case.id and access_grant.grantee_user_id=p_actor and access_grant.revoked_at is null) then false
    when not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id) then true
    else (
    (not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))
    -- A separate chapter-wide grant continues to cover retained cases whose
    -- owner no longer has a live membership. Scoped grants never cover null.
    and (not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id)
      or (p_case.steward_user_id=p_actor and (private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true) or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)))
      or (p_case.coordinator_user_id=p_actor and (private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true) or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)))
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))) end,false)
  );
end;
$function$;

-- public.member_has_role(text[]): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION public.member_has_role(p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select case
    when (select auth.uid()) is null then false
    when not (select private.mfa_satisfied()) then false
    when not exists (
      select 1
      from public.member_profiles p
      join public.chapters selected on selected.id = p.chapter_id
      join public.organizations selected_org
        on selected_org.id = selected.organization_id
       and selected_org.status = 'active'
      join public.member_chapter_memberships cm
        on cm.user_id = p.id
       and cm.chapter_id = selected.id
       and cm.status = 'active'
      join public.organization_memberships om
        on om.user_id = p.id
       and om.organization_id = selected.organization_id
       and om.status = 'active'
      where p.id = (select auth.uid())
        and selected.organization_id is not null
        and (
          exists (
            select 1
            from public.organization_role_grants organization_role
            where organization_role.organization_id = selected.organization_id
              and organization_role.user_id = p.id
              and organization_role.role = any(p_roles)
          )
          or exists (
            select 1
            from public.member_role_chapters chapter_role
            where chapter_role.user_id = p.id
              and chapter_role.chapter_id = selected.id
              and chapter_role.role = any(p_roles)
          )
        )
    ) and not exists (
      select 1
      from public.member_profiles p
      left join public.chapters selected on selected.id = p.chapter_id
      join public.member_roles legacy_role
        on legacy_role.user_id = p.id
       and legacy_role.role = any(p_roles)
      where p.id = (select auth.uid())
        and (select private.current_member_organization()) is null
        and (selected.id is null or selected.organization_id is null)
        and (
          legacy_role.chapter_id is null
          or exists (
            select 1
            from public.member_role_chapters chapter_role
            join public.member_chapter_memberships membership
              on membership.user_id = chapter_role.user_id
             and membership.chapter_id = chapter_role.chapter_id
            join public.chapters mapped on mapped.id = chapter_role.chapter_id
            where chapter_role.user_id = legacy_role.user_id
              and chapter_role.role = legacy_role.role
              and mapped.organization_id is null
              and membership.status = 'active'
              and chapter_role.chapter_id = p.chapter_id
          )
        )
    ) then false
    when not (select private.staff_mfa_required()) then true
    else (select private.has_second_factor((select auth.uid())))
  end
  );
end;
$function$;

-- private.case_scope_and_identity_allowed(public.member_cases): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.case_scope_and_identity_allowed(p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select p_case.learning_undone_at is null
    and private.actor_case_scope_and_identity_allowed((select auth.uid()),p_case)
  );
end;
$function$;

-- private.member_case_row_visible(public.member_cases): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.member_case_row_visible(p_case public.member_cases)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select private.case_scope_and_identity_allowed(p_case) and (
    not p_case.is_restricted
    or p_case.user_id = (select auth.uid())
    or (p_case.steward_user_id = (select auth.uid()) and public.member_has_role(array['steward']))
    or p_case.coordinator_user_id = (select auth.uid())
    or private.has_organization_role(p_case.organization_id, array['advisor','admin','vp'])
    or private.casework_actor_has_active_grant(p_case.id))
  );
end;
$function$;

-- private.casework_staff_can_access(uuid): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.casework_staff_can_access(p_case_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.member_cases c where c.id=p_case_id
    and c.organization_id is not null and c.chapter_id is not null
    and private.case_scope_and_identity_allowed(c)
    and (
      (private.actor_has_chapter_staff_role((select auth.uid()),c.chapter_id)
        and (c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or public.staff_can_see_user(c.user_id,'coordinator')
          or private.has_organization_role(c.organization_id,array['advisor','admin','vp']))
        and (not c.is_restricted or c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or private.has_organization_role(c.organization_id,array['advisor','admin','vp'])
          or private.casework_actor_has_active_grant(c.id)))
      or (c.organization_id=private.current_member_organization()
        and private.actor_role_covers_member((select auth.uid()),c.chapter_id,'coordinator',c.user_id,true)
        and (not c.is_restricted or c.coordinator_user_id=(select auth.uid()) or private.casework_actor_has_active_grant(c.id)))
    ))
  );
end;
$function$;

-- private.chapter_organization_role_allowed(text,text[]): the query is Main's, unchanged.
CREATE OR REPLACE FUNCTION private.chapter_organization_role_allowed(p_chapter text, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select private.mfa_satisfied() and exists(select 1 from public.chapters chapter
    where chapter.id=p_chapter and chapter.organization_id=private.current_mobile_staff_organization()
      and (private.has_organization_role(chapter.organization_id,pg_catalog.array_remove(p_roles,'steward'))
        or ('steward'=any(p_roles)
          and private.organization_steward_scope_allows((select auth.uid()),chapter.id,null))))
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
     'private.organization_steward_unassigned(uuid,text)'::regprocedure,
     'private.steward_assignment_scopes(uuid,text)'::regprocedure,
     'private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)'::regprocedure,
     'public.member_has_role(text[])'::regprocedure,
     'private.case_scope_and_identity_allowed(public.member_cases)'::regprocedure,
     'private.member_case_row_visible(public.member_cases)'::regprocedure,
     'private.casework_staff_can_access(uuid)'::regprocedure,
     'private.chapter_organization_role_allowed(text,text[])'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
