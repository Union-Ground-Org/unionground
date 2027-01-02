-- PERF-UNIONGROUND-STEWARD-CASE-DASHBOARDS-WAIT-20261127 (#10332).
-- Bound the existing authorization inputs before per-case scope and deadline work.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare
  expected record;
begin
  for expected in select * from (values
    ('private.casework_dashboard_open_cases()', '69da0d02b8aa7cdf047da202492257ba'),
    ('public.casework_dashboard_open_case_tiles()', 'b24919466355923a37d6ce4a508a45e3')
  ) as predecessor(signature, definition_md5)
  loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
        from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(expected.signature)) is distinct from expected.definition_md5 then
      raise exception 'unreviewed dashboard predecessor: %', expected.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION private.casework_dashboard_open_cases()
 RETURNS TABLE(case_id uuid, step_name text, steward_id uuid, steward_label text, coordinator_id uuid, coordinator_label text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as materialized (
    select auth.uid() as user_id, private.current_member_organization() as organization_id,
           private.current_member_chapter() as chapter_id
  ),
  candidates as materialized (
    -- The two disjoint arms use the chapter key and explicit grant IDs.
    -- Put them before the existing, more expensive per-case read checks.
    select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id,
           c.coordinator_name, c.user_id, c.organization_id, false as grant_only
    from caller
    join public.member_cases c on c.organization_id = caller.organization_id
                             and c.chapter_id = caller.chapter_id
    where c.status = 'active'
    union all
    select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id,
           c.coordinator_name, c.user_id, c.organization_id, true as grant_only
    from caller
    cross join lateral (
      select distinct g.case_id
      from public.casework_access_grants g
      where g.grantee_user_id = caller.user_id and g.revoked_at is null
    ) grants
    join public.member_cases c on c.id = grants.case_id
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and (c.organization_id = caller.organization_id and c.chapter_id = caller.chapter_id) is not true
  )
  select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id, c.coordinator_name
  from candidates c
  where (not c.grant_only or public.staff_can_see_user(c.user_id, 'coordinator'))
    and private.casework_staff_can_read(c.id)
    and not private.organization_is_platform(c.organization_id);
$function$
;

create or replace function public.casework_dashboard_open_case_tiles()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');

  return (
    with scoped as materialized (
      select * from private.casework_dashboard_open_cases()
    ),
    deadline_inputs as materialized (
      select (detail.case_row).id, (detail.case_row).deadline, (detail.case_row).time_zone
      from scoped
      -- Resolve only this already scoped ID; id is the member_cases primary key.
      cross join lateral (
        select c as case_row
        from public.member_cases c
        where c.id = scoped.case_id
        limit 1
      ) detail
      -- Check the narrower raw visibility before any next-deadline lookup.
      where private.chapter_case_readable(detail.case_row)
    ),
    next_deadlines as materialized (
      select c.id as case_id, next_deadline.due_on, next_deadline.days,
             coalesce(next_deadline.deadline_kind, 'case') as kind
      from deadline_inputs c
      cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
    ),
    steps as (
      select scoped.step_name as step, pg_catalog.count(*) as case_count
      from scoped
      group by scoped.step_name
    ),
    due_soon as (
      select d.days as days_out, pg_catalog.count(*) as deadline_count,
             pg_catalog.count(distinct d.case_id) as case_count
      from next_deadlines d
      where d.days >= 0 and d.days < lookahead
      group by d.days
    ),
    overdue as (
      select d.kind, pg_catalog.count(*) as deadline_count,
             pg_catalog.count(distinct d.case_id) as case_count,
             (pg_catalog.min(d.due_on) + time '12:00') at time zone 'UTC' as oldest_due_at,
             pg_catalog.min(d.due_on) as oldest_due_on
      from next_deadlines d
      where d.days < 0
      group by d.kind
    ),
    assignees as (
      select 'steward'::text as assignee_role, scoped.steward_id as assignee_user_id,
             scoped.steward_label as assignee_name, pg_catalog.count(*) as case_count
      from scoped
      where scoped.steward_id is not null
      group by scoped.steward_id, scoped.steward_label
      union all
      select 'coordinator'::text, scoped.coordinator_id, scoped.coordinator_label, pg_catalog.count(*)
      from scoped
      where scoped.coordinator_id is not null
      group by scoped.coordinator_id, scoped.coordinator_label
      union all
      select 'unassigned'::text, null::uuid, null::text, pg_catalog.count(*)
      from scoped
      where scoped.steward_id is null and scoped.coordinator_id is null
      having pg_catalog.count(*) > 0
    )
    select pg_catalog.jsonb_build_object(
      'by_step', (select coalesce(pg_catalog.jsonb_agg(s order by s.case_count desc, s.step asc), '[]'::jsonb) from steps s),
      'due_soon', (select coalesce(pg_catalog.jsonb_agg(d order by d.days_out), '[]'::jsonb) from due_soon d),
      'overdue', (select coalesce(pg_catalog.jsonb_agg(o order by o.deadline_count desc, o.kind asc), '[]'::jsonb) from overdue o),
      'by_assignee', (select coalesce(pg_catalog.jsonb_agg(a order by a.case_count desc, a.assignee_role asc,
        a.assignee_name asc nulls last), '[]'::jsonb) from assignees a)
    )
  );
end;
$function$;

commit;
