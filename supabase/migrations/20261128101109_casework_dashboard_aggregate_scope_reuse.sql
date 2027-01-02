-- PERF-UNIONGROUND-STEWARD-CASE-DASHBOARDS-WAIT-20261127 (#10332).
-- The median scopes distinct cases before expanding their full step history.
-- The open tiles share their authorized cases and next deadlines.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare
  expected record;
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
      from pg_catalog.pg_proc p
      where p.oid = 'public.casework_dashboard_median_days_per_step()'::regprocedure)
     is distinct from 'c5b2c42fb570ca8d3ea4129add23c0b5' then
    raise exception 'unreviewed predecessor: public.casework_dashboard_median_days_per_step()' using errcode = '55000';
  end if;

  if pg_catalog.pg_get_function_result('private.case_next_deadline(uuid,date,text)'::regprocedure)
     is distinct from 'TABLE(due_on date, days integer, kind text, label text, deadline_kind text)' then
    raise exception 'the #10235 next-deadline schema must be installed first' using errcode = '55000';
  end if;

  -- The combined query projects the same payloads as these installed reads.
  for expected in select * from (values
    ('public.casework_dashboard_open_cases_by_step()', '2d807318fc70704f3e551d6493a06708'),
    ('public.casework_dashboard_deadlines_due_soon()', '90b7c9c31a1598ef16728c76ec9fe858'),
    ('private.casework_dashboard_next_overdue()', 'e1cb6d919169c65fc140d30101fdc3d1'),
    ('public.casework_dashboard_overdue_deadlines()', 'a44b1b680c63daceb0d60fd1b4bface8'),
    ('public.casework_dashboard_open_cases_by_assignee()', '83c2d0ac325076980f6efa7f889c1569')
  ) as predecessor(signature, source_md5)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(expected.signature)) is distinct from expected.source_md5 then
      raise exception 'unreviewed dashboard predecessor: %', expected.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.casework_dashboard_median_days_per_step()
 RETURNS TABLE(step text, median_days numeric, transition_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.casework_dashboard_require_staff();
  return query
  with candidates as (
    select transition.case_id,
      (transition.organization_id = (select private.current_member_organization())
        and transition.chapter_id = (select private.current_member_chapter())) as in_chapter
    from public.casework_step_transitions transition
    where transition.created_at >= pg_catalog.now() - interval '90 days'
  ),
  -- Deduplicate before applying the staff predicate. An inlined visibility
  -- filter can otherwise run once per qualifying transition.
  recent_cases as materialized (
    select candidates.case_id, pg_catalog.bool_or(candidates.in_chapter) as in_chapter
    from candidates
    where candidates.in_chapter
      or candidates.case_id in (
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = (select auth.uid())
          and g.revoked_at is null
      )
    group by candidates.case_id
  ),
  visible as materialized (
    select c.id as case_id, c.created_at as opened_at
    from recent_cases
    join public.member_cases c on c.id = recent_cases.case_id
    where (recent_cases.in_chapter or public.staff_can_see_user(c.user_id, 'coordinator'))
      and (private.chapter_case_staff_readable(c)
        or (c.organization_id is null and private.current_member_organization() is null))
      and private.casework_staff_can_read(c.id)
      and not private.organization_is_platform(c.organization_id)
  ),
  history as (
    select
      transition.case_id,
      transition.from_step,
      transition.created_at,
      visible.opened_at,
      lag(transition.created_at) over (
        partition by transition.case_id
        order by transition.created_at, transition.id
      ) as entered_at
    from public.casework_step_transitions transition
    join visible on visible.case_id = transition.case_id
  ),
  measured as (
    select
      history.from_step,
      extract(epoch from (
        history.created_at - coalesce(history.entered_at, history.opened_at)
      )) / 86400.0 as days_in_step
    from history
    where history.created_at >= pg_catalog.now() - interval '90 days'
  )
  select
    measured.from_step,
    pg_catalog.round(
      (pg_catalog.percentile_cont(0.5) within group (order by measured.days_in_step))::numeric,
      2
    ),
    pg_catalog.count(*)
  from measured
  group by measured.from_step
  order by pg_catalog.count(*) desc, measured.from_step asc;
end;
$function$
;

create function public.casework_dashboard_open_case_tiles()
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
    next_deadlines as materialized (
      select c.id as case_id, next_deadline.due_on, next_deadline.days,
             coalesce(next_deadline.deadline_kind, 'case') as kind
      from scoped
      join public.member_cases c on c.id = scoped.case_id
      cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
      -- Deadline tiles and drill-down use the narrower case-detail scope.
      where private.chapter_case_readable(c)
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

alter function public.casework_dashboard_open_case_tiles() owner to postgres;
revoke all on function public.casework_dashboard_open_case_tiles() from public, anon, service_role;
grant execute on function public.casework_dashboard_open_case_tiles() to authenticated;

comment on function public.casework_dashboard_open_case_tiles() is
  'Four open-case dashboard tiles over the same caller-authorized cases and next deadlines.';

commit;
