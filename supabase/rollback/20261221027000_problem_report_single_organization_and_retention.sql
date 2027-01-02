-- Rollback for supabase/migrations/20261221027000_problem_report_single_organization_and_retention.sql (#15558).
-- It puts back both 20261221021500 bodies and the 20261206104140 body of the
-- error report purge. A person with one active organization whose chapter
-- names none is refused again, and steps are kept as long as their report, 90
-- days, against the owner decision of Dec 23, 2026. So it refuses while Report
-- a problem is switched on: turn it off first and keep it off after.
-- Steps already emptied stay gone, and sending such a report again is then
-- refused as changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Nobody can switch reporting on between the check and the commit.
lock table private.troubleshooting_capture_switch in share mode;

do $predecessor$
begin
  if exists (select 1 from private.troubleshooting_capture_switch where problem_reports_enabled) then
    raise exception 'problem reports are switched on; turn them off before this rollback' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.submit_problem_report(jsonb)')))
      is distinct from 'd0144eeb7b8c28e30bde90199e185dab' then
    raise exception 'unreviewed predecessor: public.submit_problem_report(jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.purge_expired_client_problem_reports()')))
      is distinct from 'bb1ae274c3b6ead07dc69d383b534bbc' then
    raise exception 'unreviewed predecessor: private.purge_expired_client_problem_reports()' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.purge_expired_client_error_reports()')))
      is distinct from 'e58450461b40fe48cdc9a9948ba8e134' then
    raise exception 'unreviewed predecessor: private.purge_expired_client_error_reports()' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.submit_problem_report(p_report jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  description text;
  reference uuid;
  number text;
  steps boolean;
  diagnostics jsonb;
  org uuid;
  prior private.client_problem_reports%rowtype;
  retry_key uuid;
begin
  -- Take the shared case graph's write gate before any read or write.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'sign-in required' using errcode = '42501';
  end if;
  perform private.require_member_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'member authentication required' using errcode = '42501';
  end if;
  if p_report is null or pg_catalog.jsonb_typeof(p_report) <> 'object' or pg_catalog.pg_column_size(p_report) > 16384 then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid');
  end if;
  if public.prepare_problem_report(p_report->>'release') is null then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'off');
  end if;
  if coalesce(p_report->>'submissionKey','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or not (p_report ? 'expectedOrganization')
    or (p_report ? 'description' and pg_catalog.jsonb_typeof(p_report->'description') <> 'string')
    or pg_catalog.char_length(p_report->>'description') > 500
    or pg_catalog.jsonb_typeof(p_report->'version') is distinct from 'string'
    or (p_report->>'page') not like (case when p_report->>'platform' = 'web' then 'w.%' else 'p.%' end)
    or coalesce(p_report->>'platform', '') not in ('web', 'ios', 'android')
    or coalesce(p_report->>'version', '') !~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'
    or coalesce(p_report->>'page', '') !~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'
    or pg_catalog.char_length(p_report->>'page') > 80
    or (p_report->>'page') ~ '[0-9]{4,}'
    or coalesce(p_report->>'category', '') not in ('not-loading', 'not-saving', 'looks-wrong', 'other') then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid');
  end if;
  description := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(p_report->>'description', '[[:cntrl:]]+', ' ', 'g')), '');
  steps := coalesce(p_report->'includeSteps' = 'true'::jsonb, false);
  if steps then
    if coalesce(p_report->>'session', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid');
    end if;
    -- Strip all free labels, even if they look like valid control names.
    select coalesce(pg_catalog.jsonb_agg(e.value - 'control' - 'endpoint' - 'error' order by e.n), '[]'::jsonb)
      into diagnostics
      from pg_catalog.jsonb_array_elements(private.client_error_trail(p_report->'trail')) with ordinality e(value,n);
    select (e.value->>'request')::uuid into reference
      from pg_catalog.jsonb_array_elements(diagnostics) with ordinality e(value,n)
      where e.value->>'kind' = 'request-failed' and e.value ? 'request'
      order by e.n desc limit 1;
  end if;

  -- The graph lock serializes membership changes, retries and quota for
  -- this caller. Never use a supplied ID as the stored organization. Both
  -- clients read it this way: the selected chapter's, or the only active
  -- organization of a person with no chapter.
  org := private.current_mobile_staff_organization();
  -- Several active organizations and none selected: never pick one.
  if org is null and exists (
    select 1 from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    where m.user_id = caller and m.status = 'active'
  ) then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'organization');
  end if;
  if p_report->'expectedOrganization' is distinct from coalesce(pg_catalog.to_jsonb(org), 'null'::jsonb) then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'scope');
  end if;
  retry_key := (p_report->>'submissionKey')::uuid;
  select r.* into prior from private.client_problem_reports r
    where r.user_id = caller and r.submission_key = retry_key;
  if found then
    if row(prior.organization_id, prior.session_id, prior.platform, prior.app_version, prior.page_id,
           prior.category, prior.description, prior.trail)
       is distinct from row(org, case when steps then (p_report->>'session')::uuid end,
           p_report->>'platform', p_report->>'version', p_report->>'page', p_report->>'category',
           description, coalesce(diagnostics, '[]'::jsonb)) then
      return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid');
    end if;
    return pg_catalog.jsonb_build_object('recorded', true, 'number', prior.report_number);
  end if;

  -- Five a day from one person.
  if (select pg_catalog.count(*) from private.client_problem_reports r
      where r.user_id = caller and r.created_at > pg_catalog.now() - interval '24 hours') >= 5 then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'limited');
  end if;

  for attempt in 1..5 loop
    number := private.client_problem_report_number();
    insert into private.client_problem_reports
      (report_number, user_id, organization_id, submission_key, session_id, platform, app_version, page_id, category, description, reference_request_id, trail)
    values (
      number, caller, org, retry_key, case when steps then (p_report->>'session')::uuid end,
      p_report->>'platform', p_report->>'version', p_report->>'page', p_report->>'category', description,
      reference, coalesce(diagnostics, '[]'::jsonb)
    ) on conflict (report_number) do nothing;
    if found then
      return pg_catalog.jsonb_build_object('recorded', true, 'number', number);
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'unavailable');
end;
$function$;

create or replace function private.purge_expired_client_problem_reports()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  removed integer;
  batch integer;
  started timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  removed := 0;
  started := pg_catalog.clock_timestamp();
  loop
    with picked as materialized (
      select expired.id from private.client_problem_reports expired
      where expired.created_at < pg_catalog.now() - interval '90 days'
      order by expired.created_at
      limit 20000
      for update skip locked
    )
    delete from private.client_problem_reports r
    where r.id in (select picked.id from picked);
    get diagnostics batch = row_count;
    removed := removed + batch;
    exit when batch < 20000 or pg_catalog.clock_timestamp() - started > interval '10 seconds';
  end loop;
  return removed;
end;
$function$;

create or replace function private.purge_expired_client_error_reports()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  removed integer;
  batch integer;
  started timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  removed := 0;
  started := pg_catalog.clock_timestamp();
  loop
    with picked as materialized (
      select r.id as row_key from private.client_error_reports r
      where r.occurred_at < pg_catalog.now() - interval '30 days'
      order by r.occurred_at
      limit 20000
      for update skip locked
    )
    delete from private.client_error_reports r
    where r.id in (select picked.row_key from picked);
    get diagnostics batch = row_count;
    removed := removed + batch;
    exit when batch < 20000 or pg_catalog.clock_timestamp() - started > interval '10 seconds';
  end loop;
  return removed;
end;
$function$;

comment on table private.client_problem_reports is
  'Report a problem (#12625): the person''s own short report with their account, page id and optional labels-only trail; scheduled for cleanup after 90 days; read by operator query only.';
comment on function public.submit_problem_report(jsonb) is
  'Report a problem (#12625): one report from a signed-in person with their account, off until the privacy release, five a day, scheduled for cleanup after 90 days.';

do $manifest$
begin
  update private.account_lifecycle_manifest set
    note = 'Report a problem (#12625); deleted with the account or linked organization, eligible for daily batch cleanup once older than 90 days.',
    reviewed_at = date '2026-12-22'
  where schema_name = 'private' and table_name = 'client_problem_reports' and user_column = 'user_id';
  if not found then
    raise exception 'problem report lifecycle row missing' using errcode = '55000';
  end if;
end;
$manifest$;

notify pgrst, 'reload schema';
commit;
