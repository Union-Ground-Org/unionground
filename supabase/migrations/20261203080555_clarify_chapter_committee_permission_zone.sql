-- #9446 follow-up: remove a stale fixed-zone marker once the committee
-- window uses the chapter's date. The ACL, attributes and SQL are unchanged.
begin;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.chapter_records_member_permissions(text,uuid[])'::regprocedure) is distinct from '8e8dba2d08300fe92414efc74a4cdd33' then
    raise exception 'unreviewed predecessor: private.chapter_records_member_permissions(text,uuid[])' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION private.chapter_records_member_permissions(p_chapter text, p_targets uuid[])
 RETURNS TABLE(user_id uuid, allowed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with chapter_roles as materialized (
    select r.role,
      (private.member_has_chapter_staff_grant(p_chapter, array[r.role])
        or private.chapter_organization_role_allowed(p_chapter,array[r.role])) as broad
    from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) r(role)
  )
  select p_target as user_id, p_target is not null and (select private.mfa_satisfied())
    and (
      ((p_target is not null
    and (select private.mfa_satisfied())
    and exists (
      select 1 from chapter_roles requested
      -- Keep the chapter gate ahead of the per-target check. Ordinary AND
      -- lets the planner try staff_can_see_user for roles that cannot qualify.
      where case
        when requested.broad or (
          requested.role = 'steward'
          and private.organization_steward_scope_allows((select auth.uid()), p_chapter, p_target)
        ) then public.staff_can_see_user(p_target, requested.role)
        else false
      end
    ))
        and private.unit_staff_member_capability_allows(p_chapter, p_target, 'records'))
      or exists (
        select 1 from private.chapter_role_capabilities capability
        left join private.chapter_role_settings setting
          on setting.chapter_id = p_chapter and setting.role = capability.role
         and setting.capability = capability.capability
        where capability.capability = 'records' and coalesce(setting.enabled, true)
          and private.actor_role_covers_member(
            (select auth.uid()), p_chapter, capability.role, p_target, false)
          -- Coverage that comes only through units whose settings turn
          -- records off for this role does not count (#7667).
          and (not exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and scope.unit_id is not null and not scope.legacy_chapter_coverage
                  and not private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records'))
            or exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and not scope.legacy_chapter_coverage
                  and ((scope.unit_id is null and exists (select 1 from private.chapter_committees committee
                      join private.chapter_committee_members m on m.committee_id = committee.id and m.chapter_id = committee.chapter_id
                      where committee.id = scope.committee_id and committee.chapter_id = p_chapter and m.user_id = p_target
                        -- Read the committee window on the chapter's calendar.
                        and committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter)))))
                    or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_target)
                      and private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records')))))
      )
    )
  from pg_catalog.unnest(p_targets) targets(p_target);
$function$;

commit;
