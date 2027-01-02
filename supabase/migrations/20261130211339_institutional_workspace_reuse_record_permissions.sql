-- #11087: reuse chapter-scoped record permissions and each relevant
-- member's existing attendance/roster permission for one workspace read.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_institutional_records_workspace()'::regprocedure)) is distinct from '60ef6b4bcc6e7daa6c9936d26c989e79' then
    raise exception 'unreviewed predecessor: public.get_institutional_records_workspace()' using errcode = '55000';
  end if;
  if exists (
    select 1
    from private.account_lifecycle_trigger_review reviewed
    join pg_catalog.pg_proc p on p.oid = 'public.get_institutional_records_workspace()'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from '60ef6b4bcc6e7daa6c9936d26c989e79'
  ) then
    raise exception 'stale trigger receipt: public.get_institutional_records_workspace()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.chapter_records_member_allowed(text,uuid)'::regprocedure)) is distinct from 'f82195217856732bb28a9f0efd9590e3' then
    raise exception 'unreviewed predecessor: private.chapter_records_member_allowed(text,uuid)' using errcode = '55000';
  end if;
  if exists (
    select 1
    from private.account_lifecycle_trigger_review reviewed
    join pg_catalog.pg_proc p on p.oid = 'private.chapter_records_member_allowed(text,uuid)'::regprocedure
    where reviewed.kind = 'function' and reviewed.table_name = ''
      and reviewed.schema_name = p.pronamespace::regnamespace::text
      and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
      and reviewed.definition_hash is distinct from 'f82195217856732bb28a9f0efd9590e3'
  ) then
    raise exception 'stale trigger receipt: private.chapter_records_member_allowed(text,uuid)' using errcode = '55000';
  end if;
  -- The setwise variant retains the row-dependent branch of this check.
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.chapter_staff_member_allowed(text,uuid,text[])'::regprocedure)) is distinct from 'ed3cd707a0c3a7d83ab5602723e63305' then
    raise exception 'unreviewed permission source: private.chapter_staff_member_allowed(text,uuid,text[])' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE FUNCTION private.chapter_records_member_permissions(p_chapter text, p_targets uuid[])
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
                        -- fixed-zone: Preserve the predecessor's committee-window rule for row parity.
                        and committee.starts_on <= (select private.eastern_day()) and (committee.ends_on is null or committee.ends_on >= (select private.eastern_day()))))
                    or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_target)
                      and private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records')))))
      )
    )
  from pg_catalog.unnest(p_targets) targets(p_target);
$function$;
revoke all on function private.chapter_records_member_permissions(text, uuid[]) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_institutional_records_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
begin
  select * into ctx from private.institutional_context(false);
  return (
    -- The selected chapter and caller are fixed for this read. Compute the
    -- existing scoped permission once per container and per relevant member.
    with chapter_rows as materialized (
      select r
      from public.chapter_records r
      where r.chapter_id = ctx.chapter_id and r.archived_at is null
    ), containers as (
      select distinct (c.r).access_unit_id as unit_id, (c.r).access_committee_id as committee_id
      from chapter_rows c
    ), permissions as materialized (
      select pg_catalog.jsonb_build_array(ctx.chapter_id, c.unit_id, c.committee_id)::text as key,
        private.chapter_record_manageable(ctx.chapter_id, c.unit_id, c.committee_id) as manageable
      from containers c
    ), visible_records as materialized (
      select c.r, permission.manageable
      from chapter_rows c
      cross join lateral (select (c.r).*) r
      join permissions permission
        on permission.key = pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text
      where (r.record_type <> 'member_contact' or coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> r.chapter_id))::boolean, (private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or private.chapter_member_contact_container_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id))
        and ((r.access_unit_id is null and r.access_committee_id is null) or coalesce((((select private.chapter_records_scope_memo('manageable')) ->> pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text))::boolean, permission.manageable) or (((r.access_unit_id is null and r.access_committee_id is null) or coalesce((((select private.chapter_records_scope_memo('container')) ->> pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text))::boolean, (permission.manageable or private.chapter_scope_member_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id, (select auth.uid()))))) and (coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> r.chapter_id))::boolean, (private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or (private.chapter_record_publication(r.record_type)='chapter_members' and r.lifecycle_status='published' and r.visibility='chapter'))))
        and (private.chapter_record_publication(r.record_type)='chapter_members' or private.can_read_chapter_contact_record(ctx.chapter_id))
        and ((private.chapter_record_publication(r.record_type)='chapter_members' and permission.manageable) or private.can_read_chapter_contact_record(ctx.chapter_id) or (r.lifecycle_status='published' and r.visibility='chapter' and private.chapter_record_publication(r.record_type)='chapter_members' and private.chapter_scope_member_allowed(r.chapter_id,r.access_unit_id,r.access_committee_id,(select auth.uid()))))
    ), attendance_rows as materialized (
      select a.*, p.full_name
      from visible_records r
      join public.meeting_attendance a on a.record_id = (r.r).id
      join public.member_profiles p on p.id = a.user_id
      where r.manageable
    ), roster_rows as materialized (
      select p.id, p.full_name
      from public.member_chapter_memberships cm
      join public.member_profiles p on p.id = cm.user_id
      where ctx.staff and cm.chapter_id = ctx.chapter_id and cm.status = 'active'
    ), relevant_members as (
      select a.user_id from attendance_rows a
      union
      select r.id from roster_rows r
    ), allowed_members as materialized (
      select m.user_id
      from private.chapter_records_member_permissions(ctx.chapter_id, array(select r.user_id from relevant_members r)) m
      where m.allowed
    )
    select pg_catalog.jsonb_build_object(
    'canManage', ctx.staff,
    'chapterId',ctx.chapter_id,'organizationId',ctx.organization_id,
    'canContacts', private.can_read_chapter_contact_record(ctx.chapter_id),
    'canManageUnscoped', private.chapter_record_manageable(ctx.chapter_id,null,null),
    'recordScopes', case when private.member_pin_session_restricted() then '[]'::jsonb else public.get_chapter_office_access()->'scopes' end,
    'canExport', private.has_organization_role(ctx.organization_id, array['admin','vp']),
    'records', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(visible.r) || pg_catalog.jsonb_build_object(
        'canManage', visible.manageable,
        'versions', case when visible.manageable then coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.version desc) from public.chapter_record_versions v where v.record_id = r.id and (v.record_type <> 'member_contact' or private.can_read_chapter_contact_record(v.chapter_id)) and (v.record_type <> 'member_contact' or coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> v.chapter_id))::boolean, (private.member_has_chapter_role(v.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(v.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or (v.access_scope_captured and private.chapter_member_contact_container_allowed(v.chapter_id, v.access_unit_id, v.access_committee_id)))), '[]'::jsonb) else '[]'::jsonb end,
        'attendance', case when visible.manageable then coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', a.user_id, 'status', a.attendance_status) order by a.full_name) from attendance_rows a join allowed_members m using (user_id) where a.record_id = r.id), '[]'::jsonb) else '[]'::jsonb end,
        'dispatch', case when visible.manageable then coalesce((select pg_catalog.jsonb_build_object('delivered', pg_catalog.count(*) filter (where d.status = 'delivered'), 'failed', pg_catalog.count(*) filter (where d.status = 'failed')) from public.meeting_minutes_dispatches d where d.record_id = r.id and d.version = r.version), pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0)) else pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0) end
      ) order by r.pinned_at desc nulls last, r.occurred_at desc, r.id)
      from visible_records visible
      cross join lateral (select (visible.r).*) r
    ), '[]'::jsonb),
    'contacts', case when private.can_read_chapter_contact_record(ctx.chapter_id) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) || pg_catalog.jsonb_build_object('subjectName', p.full_name) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      left join public.member_profiles p on p.id = l.subject_user_id
      where l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id and l.archived_at is null and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'roster', case when ctx.staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', p.id, 'name', p.full_name) order by p.full_name)
      from roster_rows p
      join allowed_members m on m.user_id = p.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'exportRuns', case when private.has_organization_role(ctx.organization_id, array['admin','vp']) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) order by e.created_at desc)
      from (select * from public.organization_data_export_runs where organization_id = ctx.organization_id order by created_at desc limit 20) e
    ), '[]'::jsonb) else '[]'::jsonb end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_records_member_allowed(p_chapter text, p_target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.allowed
  from private.chapter_records_member_permissions(p_chapter, array[p_target]) m;
$function$;

-- Keep existing lifecycle receipts tied to the redefined functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
      'public.get_institutional_records_workspace()'::regprocedure,
      'private.chapter_records_member_allowed(text,uuid)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
