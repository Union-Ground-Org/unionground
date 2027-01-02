-- Ledger 1242 (#12653 review, rounds 3 to 18): bounds for first-party error
-- reports (REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206).
--
-- 1. The 30-day purge no longer deletes every expired row in one statement.
--    The daily job deletes in batches of at most 20,000, each picked once with
--    for update skip locked (as 20261113123500 does for the other cleanups),
--    and keeps going until a batch comes back short or about 10 seconds have
--    passed, so a backlog from a burst still clears within a run or two
--    without holding the case-graph gate for long. An accepted write removes
--    at most 100 expired rows inside the caller's request instead of running
--    the whole purge.
-- 2. The page id, the error class and the endpoint, and the trail's page and
--    error labels, never keep four or more digits in a row (a number someone
--    typed): a report whose page or error class holds one is refused, an
--    endpoint holding one is stored as null, a trail entry whose page holds
--    one is dropped and a trail error label holding one is left out. Column
--    checks hold the same rule. Real page ids, error classes and endpoint
--    names never carry such a run. The app version keeps its own pattern (a
--    build id or release number).
-- 3. A token whose session was revoked is refused (42501, through
--    private.require_member_session()) while capture is on, as a signed-out
--    caller already is; while capture is off every caller still gets 'off'.
--
-- Capture is still off until the privacy release, and turning it off deletes
-- every report, so the table should be empty here. Any row that would break
-- the new checks is deleted first, so the migration cannot stop on one.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

delete from private.client_error_reports r
where r.page_id ~ '[0-9]{4,}' or r.error_class ~ '[0-9]{4,}' or r.endpoint ~ '[0-9]{4,}';

alter table private.client_error_reports
  add constraint client_error_reports_page_id_no_digit_run check (page_id !~ '[0-9]{4,}'),
  add constraint client_error_reports_error_class_no_digit_run check (error_class !~ '[0-9]{4,}'),
  add constraint client_error_reports_endpoint_no_digit_run check (endpoint is null or endpoint !~ '[0-9]{4,}');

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
revoke all on function private.purge_expired_client_error_reports() from public, anon, authenticated, service_role;

create or replace function private.client_error_trail(p_trail jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  entry jsonb;
  kept jsonb := '[]'::jsonb;
  clean jsonb;
  label_pattern constant text := '^[a-z0-9][a-z0-9_-]{0,63}$';
begin
  if p_trail is null or pg_catalog.jsonb_typeof(p_trail) <> 'array' then
    return kept;
  end if;
  -- Newest first, each kept entry put in front, so both bounds drop the
  -- oldest steps and the result reads oldest first.
  for entry in select e.value from pg_catalog.jsonb_array_elements(p_trail) with ordinality as e(value, n)
      order by e.n desc limit 30 loop
    if pg_catalog.jsonb_typeof(entry) <> 'object'
      or coalesce(entry->>'kind', '') not in ('screen', 'press', 'submit', 'request-failed', 'error')
      or coalesce(entry->>'page', '') !~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'
      or pg_catalog.char_length(entry->>'page') > 80
      or (entry->>'page') ~ '[0-9]{4,}' then
      continue;
    end if;
    clean := pg_catalog.jsonb_build_object('kind', entry->>'kind', 'page', entry->>'page');
    if pg_catalog.jsonb_typeof(entry->'t') = 'number' and (entry->>'t') ~ '^[0-9]{1,5}$' and (entry->>'t')::integer <= 86400 then
      clean := clean || pg_catalog.jsonb_build_object('t', (entry->>'t')::integer);
    end if;
    if coalesce(entry->>'control', '') ~ label_pattern and (entry->>'control') !~ '[0-9]{4,}' then
      clean := clean || pg_catalog.jsonb_build_object('control', entry->>'control');
    end if;
    if coalesce(entry->>'endpoint', '') ~ '^[a-z0-9][a-z0-9_/.-]{0,79}$' and (entry->>'endpoint') !~ '[0-9]{4,}' then
      clean := clean || pg_catalog.jsonb_build_object('endpoint', entry->>'endpoint');
    end if;
    if pg_catalog.jsonb_typeof(entry->'status') = 'number' and (entry->>'status') ~ '^[0-9]{1,3}$' and (entry->>'status')::integer <= 599 then
      clean := clean || pg_catalog.jsonb_build_object('status', (entry->>'status')::integer);
    end if;
    if pg_catalog.jsonb_typeof(entry->'ms') = 'number' and (entry->>'ms') ~ '^[0-9]{1,6}$' then
      clean := clean || pg_catalog.jsonb_build_object('ms', (entry->>'ms')::integer);
    end if;
    if coalesce(entry->>'request', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      clean := clean || pg_catalog.jsonb_build_object('request', entry->>'request');
    end if;
    if coalesce(entry->>'error', '') ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$' and (entry->>'error') !~ '[0-9]{4,}' then
      clean := clean || pg_catalog.jsonb_build_object('error', entry->>'error');
    end if;
    exit when pg_catalog.pg_column_size(pg_catalog.jsonb_build_array(clean) || kept) > 8000;
    kept := pg_catalog.jsonb_build_array(clean) || kept;
  end loop;
  return kept;
end;
$function$;
revoke all on function private.client_error_trail(jsonb) from public, anon, authenticated, service_role;

create or replace function public.record_client_error(p_report jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  session uuid;
  org uuid;
  request uuid;
  status integer;
begin
  -- Take the shared case graph's write gate before any read or write.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'sign-in required' using errcode = '42501';
  end if;
  if not coalesce((select s.enabled from private.troubleshooting_capture_switch s where s.id), false) then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'off');
  end if;
  -- A token whose session was revoked is refused like a signed-out caller
  -- (42501 "member session required"); the clients drop a refused report.
  perform private.require_member_session();
  if p_report is null or pg_catalog.jsonb_typeof(p_report) <> 'object' or pg_catalog.pg_column_size(p_report) > 16384
    or coalesce(p_report->>'session', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(p_report->>'platform', '') not in ('web', 'ios', 'android')
    or coalesce(p_report->>'version', '') !~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'
    or coalesce(p_report->>'page', '') !~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'
    or pg_catalog.char_length(p_report->>'page') > 80
    or (p_report->>'page') ~ '[0-9]{4,}'
    or coalesce(p_report->>'error', '') !~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'
    or (p_report->>'error') ~ '[0-9]{4,}' then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid');
  end if;
  session := (p_report->>'session')::uuid;
  if coalesce(p_report->>'request', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    request := (p_report->>'request')::uuid;
  end if;
  if pg_catalog.jsonb_typeof(p_report->'status') = 'number' and (p_report->>'status') ~ '^[0-9]{1,3}$'
    and (p_report->>'status')::integer <= 599 then
    status := (p_report->>'status')::integer;
  end if;

  -- The organization is the caller's own active one, read here, never sent.
  org := private.current_member_organization();

  -- 30 a minute from one session; because the session id is the client's,
  -- also 300 a minute from one organization, 100 a minute from all callers
  -- without one, and 1,000 a minute in all.
  if (select pg_catalog.count(*) from private.client_error_reports r
      where r.session_id = session and r.occurred_at >= pg_catalog.now() - interval '1 minute') >= 30
    or (select pg_catalog.count(*) from private.client_error_reports r
      where r.organization_id is not distinct from org and r.occurred_at >= pg_catalog.now() - interval '1 minute')
      >= (case when org is null then 100 else 300 end)
    or (select pg_catalog.count(*) from private.client_error_reports r
      where r.occurred_at >= pg_catalog.now() - interval '1 minute') >= 1000 then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'limited');
  end if;

  -- At most 100 expired reports go with each accepted write (each write adds
  -- one, so expired rows never pile up); the daily job takes up to 20,000.
  with picked as materialized (
    select r.id as row_key from private.client_error_reports r
    where r.occurred_at < pg_catalog.now() - interval '30 days'
    order by r.occurred_at
    limit 100
    for update skip locked
  )
  delete from private.client_error_reports r
  where r.id in (select picked.row_key from picked);
  insert into private.client_error_reports
    (session_id, organization_id, platform, app_version, page_id, error_class, message, request_id, http_status, endpoint, trail)
  values (
    session, org, p_report->>'platform', p_report->>'version', p_report->>'page', p_report->>'error',
    private.client_error_scrub(p_report->>'message'), request, status,
    case when coalesce(p_report->>'endpoint', '') ~ '^[a-z0-9][a-z0-9_/.-]{0,79}$'
      and (p_report->>'endpoint') !~ '[0-9]{4,}' then p_report->>'endpoint' end,
    private.client_error_trail(p_report->'trail')
  );
  return pg_catalog.jsonb_build_object('recorded', true);
end;
$function$;
revoke all on function public.record_client_error(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_client_error(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
