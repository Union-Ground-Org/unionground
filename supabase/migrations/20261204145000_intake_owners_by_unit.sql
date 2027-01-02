-- REQ-UNIONGROUND-UNIT-STEWARD-INTAKE-OWNERS-BY-UNIT-20261204 (#12339).
-- PROVISIONAL stamp: HOLD; restamp at the controller's migration turn.
-- Project decision: "intake owners by unit". A unit-limited
-- steward's intake owner list and new owner assignments are limited to staff in
-- that steward's own units; chapter-wide staff keep the chapter list. Both
-- functions are replaced from their live definitions (#11906, 20261203145626).
-- convert_member_intake_report is unchanged: it never picks a new owner (it
-- keeps the current owner or the caller).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.list_intake_triage_owners()', '88d36aed03a25193628e0c70c4fcbb3a'),
    ('public.triage_member_intake_report(uuid,text,uuid)', '73c4dde08d13659d0f71228fa90ed385')
  ) as checked(signature, hash) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
    if exists (
      select 1
      from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(previous.signature)
      where reviewed.kind = 'function' and reviewed.table_name = ''
        and reviewed.schema_name = p.pronamespace::regnamespace::text
        and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
        and reviewed.definition_hash is distinct from previous.hash
    ) then
      raise exception 'stale trigger receipt: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- #12339 (owner, Dec 4, 2026: "intake owners by unit"): whether p_actor may
-- name p_owner as an intake owner in p_chapter. Chapter-wide intake staff may
-- name any eligible owner of the chapter. A steward whose authority in the
-- chapter comes only from unit or committee scopes may name themself and
-- staff in those units or committees. The caller checks that p_owner is an
-- eligible intake owner (private.intake_owner_roles).
create function private.intake_owner_in_actor_scope(p_actor uuid, p_owner uuid, p_chapter text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select p_actor is not null and p_owner is not null and (
    p_owner = p_actor
    or exists (
      select 1
      from public.chapters chapter
      where chapter.id = p_chapter
        and pg_catalog.cardinality(private.intake_owner_roles(p_actor, chapter.id)) > 0
        and (
          chapter.organization_id is null
          or exists (
            select 1 from public.organization_role_grants granted
            where granted.user_id = p_actor and granted.organization_id = chapter.organization_id
              and granted.role = 'coordinator'
          )
          or exists (
            select 1 from public.member_role_chapters granted
            where granted.user_id = p_actor and granted.chapter_id = chapter.id
              and granted.role in ('steward', 'coordinator')
              and not exists (
                select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
                where scope.chapter_id = chapter.id and scope.role = granted.role
                  and not scope.legacy_chapter_coverage
              )
          )
          or exists (
            select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
            where scope.chapter_id = chapter.id and scope.role in ('steward', 'coordinator')
              and scope.legacy_chapter_coverage
          )
        )
    )
    or exists (
      select 1 from private.steward_assignment_scopes(p_actor, p_chapter) scope
      where scope.chapter_id = p_chapter and scope.role in ('steward', 'coordinator')
        and (
          (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_owner))
          or (scope.committee_id is not null and exists (
            select 1 from private.chapter_committees committee
            join private.chapter_committee_members member
              on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
            where committee.id = scope.committee_id and committee.chapter_id = p_chapter
              and member.user_id = p_owner
              and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
              and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
          ))
        )
    )
  );
$function$;

revoke all on function private.intake_owner_in_actor_scope(uuid,uuid,text)
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_intake_triage_owners()
 RETURNS TABLE(user_id uuid, full_name text, initials text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller;

  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '42501';
  end if;

  return query
  -- The intake desk shares only these identity fields for eligible staff of
  -- its own chapter, even when they have another workspace open.
  select p.id, p.full_name, p.initials
  from public.member_chapter_memberships membership
  join public.member_profiles p on p.id = membership.user_id
  where membership.chapter_id = caller_chapter
    and membership.status = 'active' and membership.revoked_at is null
    and pg_catalog.cardinality(private.intake_owner_roles(p.id, caller_chapter)) > 0
    -- #12339: a unit-limited steward sees only eligible staff in their units.
    and private.intake_owner_in_actor_scope(caller, p.id, caller_chapter)
  order by p.full_name, p.id;
end
$function$;

CREATE OR REPLACE FUNCTION public.triage_member_intake_report(p_report_id uuid, p_status text, p_assigned_to uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  report_row public.member_intake_reports%rowtype;
  updated public.member_intake_reports%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('new', 'triaged', 'in_progress', 'closed') then
    raise exception 'invalid intake status' using errcode = '22023';
  end if;

  select r.* into report_row
  from public.member_intake_reports r
  join public.member_profiles caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;

  if p_assigned_to is not null and not exists (
    select 1
    from public.member_profiles owner_profile
    where owner_profile.id = p_assigned_to
      and pg_catalog.cardinality(private.intake_owner_roles(owner_profile.id, report_row.chapter_id)) > 0
  ) then
    raise exception 'intake owner must be same-chapter staff' using errcode = '22023';
  end if;

  -- #12339: a new owner follows the caller's intake owner scope. Keeping the
  -- current owner while changing status is not a new assignment.
  if p_assigned_to is not null and p_assigned_to is distinct from report_row.assigned_to
    and not private.intake_owner_in_actor_scope(caller, p_assigned_to, report_row.chapter_id) then
    raise exception 'intake owner must be staff in your unit' using errcode = '22023',
      detail = 'intake_owner_outside_unit';
  end if;

  update public.member_intake_reports r
     set status = p_status,
         assigned_to = p_assigned_to
   where r.id = report_row.id
  returning r.* into updated;

  return pg_catalog.to_jsonb(updated);
end;
end;
$function$;

-- Refresh existing lifecycle receipts without creating new exceptions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.list_intake_triage_owners()'::regprocedure,
     'public.triage_member_intake_report(uuid,text,uuid)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
