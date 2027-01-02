-- UX-UNIONGROUND-REPORT-PROBLEM-FORM-FOLLOWUPS-20261223 (#15558).
--
-- 1. A person with one active organization whose chapter belongs to none was
--    told they belong to more than one and could never send a report. Only
--    several active organizations with none selected are refused now (gap 4).
-- 2. Owner decision, Dec 23, 2026: a report is kept 90 days and its recent
--    steps 30. The daily job keeps its 90-day delete and now also empties the
--    steps after 30 days. The session number and the last failed request
--    number stay with the report. Sending the same report again after its
--    steps are gone still answers with the original number.
-- 3. Each batch of that job is found by primary key, so its time does not
--    depend on when the table was last analyzed. The daily purge of error
--    reports had the same fault (second line of the #15558 follow-up list) and
--    gets the same form; its 30 days, limits and order do not change.
--
-- Every other byte is the 20261221021500 body of the two problem report
-- functions and the 20261206104140 body of the error report purge, checked
-- below. The daily job's command does not change. Reporting stays off.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.submit_problem_report(jsonb)')))
      is distinct from '00ec9875cc9ad4eb00bdf77e69ce4770' then
    raise exception 'unreviewed predecessor: public.submit_problem_report(jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.purge_expired_client_problem_reports()')))
      is distinct from '37c23ca810ad07f9b6cb5e7d3604a1cc' then
    raise exception 'unreviewed predecessor: private.purge_expired_client_problem_reports()' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.purge_expired_client_error_reports()')))
      is distinct from 'd8a37d84a69f9ddb3935218f61bb76fa' then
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
  -- Several active organizations and none selected: never pick one. A person
  -- with one, whose own chapter names none, is shown none by both clients;
  -- the report is kept under none, never under one they were not shown.
  if org is null and (
    select pg_catalog.count(distinct m.organization_id) from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    where m.user_id = caller and m.status = 'active'
  ) > 1 then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'organization');
  end if;
  if p_report->'expectedOrganization' is distinct from coalesce(pg_catalog.to_jsonb(org), 'null'::jsonb) then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'scope');
  end if;
  retry_key := (p_report->>'submissionKey')::uuid;
  select r.* into prior from private.client_problem_reports r
    where r.user_id = caller and r.submission_key = retry_key;
  if found then
    -- The daily job empties the steps after 30 days. The rest must still
    -- match; the steps sent again are neither compared nor stored.
    if prior.trail = '[]'::jsonb and prior.created_at < pg_catalog.now() - interval '30 days' then
      diagnostics := '[]'::jsonb;
    end if;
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
    -- Picked as one array and found by primary key. Joined to the picked
    -- rows, a batch took 18 seconds instead of a fraction of one when the
    -- table had last been analyzed while empty.
    delete from private.client_problem_reports r
    where r.id = any (array(
      select expired.id from private.client_problem_reports expired
      where expired.created_at < pg_catalog.now() - interval '90 days'
      order by expired.created_at
      limit 20000
      for update skip locked
    ));
    get diagnostics batch = row_count;
    removed := removed + batch;
    exit when batch < 20000 or pg_catalog.clock_timestamp() - started > interval '10 seconds';
  end loop;
  -- The recent steps go after 30 days, in the same bounded batches. A report
  -- already emptied is not picked, so no row is rewritten twice. One batch
  -- always runs, even after a delete that used up the 10 seconds.
  loop
    update private.client_problem_reports r set trail = '[]'::jsonb
    where r.id = any (array(
      select aged.id from private.client_problem_reports aged
      where aged.created_at < pg_catalog.now() - interval '30 days'
        and aged.trail <> '[]'::jsonb
      order by aged.created_at
      limit 20000
      for update skip locked
    ));
    get diagnostics batch = row_count;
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
    -- Picked as one array and found by primary key, as in
    -- private.purge_expired_client_problem_reports().
    delete from private.client_error_reports r
    where r.id = any (array(
      select expired.id from private.client_error_reports expired
      where expired.occurred_at < pg_catalog.now() - interval '30 days'
      order by expired.occurred_at
      limit 20000
      for update skip locked
    ));
    get diagnostics batch = row_count;
    removed := removed + batch;
    exit when batch < 20000 or pg_catalog.clock_timestamp() - started > interval '10 seconds';
  end loop;
  return removed;
end;
$function$;

comment on table private.client_problem_reports is
  'Report a problem (#12625): the person''s own short report with their account, page id and optional labels-only trail; its steps are emptied after 30 days and the report is deleted after 90, by the daily job; read by operator query only.';
comment on function public.submit_problem_report(jsonb) is
  'Report a problem (#12625): one report from a signed-in person with their account, off until the privacy release, five a day, its steps kept 30 days and the report 90.';

do $manifest$
begin
  update private.account_lifecycle_manifest set
    note = 'Report a problem (#12625); deleted with the account or linked organization, its recent steps are emptied once older than 30 days and the report is deleted once older than 90, in daily batches.',
    reviewed_at = date '2026-12-23'
  where schema_name = 'private' and table_name = 'client_problem_reports' and user_column = 'user_id';
  if not found then
    raise exception 'problem report lifecycle row missing' using errcode = '55000';
  end if;
end;
$manifest$;

notify pgrst, 'reload schema';
commit;
