-- REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
-- (#12625, part 4a): first-party error reports for troubleshooting.
--
-- When something fails for a signed-in person, the web and phone apps may
-- send one error report: the page or screen id, the app version, the
-- platform, the error class, a short scrubbed message, the request id that
-- matches the server logs, and a short trail of the person's recent steps
-- (screen opened, control pressed, form sent, request failed). A report
-- names no person: it carries a random per-session id and the internal id of
-- the person's organization, never the account. The trail holds labels and
-- numbers only; this function rebuilds every entry from a fixed list of keys
-- and patterns, so typed text, form values and addresses cannot be stored.
--
-- Capture stays off until the privacy text that describes it is published
-- (the switch below starts off and only a database owner can turn it on).
-- Reports are kept for 30 days: expired rows go on every write, every day
-- on the existing organization retention job, and all rows go when the
-- switch is turned off. Only an operator query reads them; no screen does
-- (the owner removed the admin page from #12625 on Dec 6, 2026).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- One row: whether reports are accepted. Off until the privacy release.
create table private.troubleshooting_capture_switch (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  changed_at timestamptz not null default pg_catalog.now()
);
alter table private.troubleshooting_capture_switch enable row level security;
alter table private.troubleshooting_capture_switch force row level security;
revoke all on private.troubleshooting_capture_switch from public, anon, authenticated, service_role;
insert into private.troubleshooting_capture_switch (id, enabled) values (true, false);
comment on table private.troubleshooting_capture_switch is
  'Single row: whether first-party error reports are accepted (#12625). Off until the privacy text describing them is published.';

create table private.client_error_reports (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default pg_catalog.now(),
  session_id uuid not null,
  organization_id uuid references public.organizations(id) on delete cascade,
  platform text not null check (platform in ('web', 'ios', 'android')),
  app_version text not null check (app_version ~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'),
  page_id text not null check (pg_catalog.char_length(page_id) <= 80 and page_id ~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'),
  error_class text not null check (error_class ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
  message text check (pg_catalog.char_length(message) <= 160),
  request_id uuid,
  http_status integer check (http_status between 0 and 599),
  endpoint text check (endpoint ~ '^[a-z0-9][a-z0-9_/.-]{0,79}$'),
  trail jsonb not null default '[]'::jsonb check (
    pg_catalog.jsonb_typeof(trail) = 'array'
    and pg_catalog.jsonb_array_length(trail) <= 30
    and pg_catalog.pg_column_size(trail) <= 8192
  )
);
alter table private.client_error_reports enable row level security;
alter table private.client_error_reports force row level security;
revoke all on private.client_error_reports from public, anon, authenticated, service_role;
create index client_error_reports_occurred_at_idx on private.client_error_reports (occurred_at);
create index client_error_reports_session_idx on private.client_error_reports (session_id, occurred_at);
create index client_error_reports_organization_idx on private.client_error_reports (organization_id) where organization_id is not null;
create trigger a00_case_graph_lock before insert or update or delete on private.client_error_reports
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.client_error_reports
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='client_error_reports'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
comment on table private.client_error_reports is
  'First-party error reports for troubleshooting (#12625): no account id, a random session id, labels-only trail; kept 30 days; read by operator query only.';

-- Message scrub: the client already redacts; this is the floor. Links (with
-- or without a scheme), email addresses, UUIDs, digit groups (phone or member
-- numbers, with or without separators) and runs of four or more digits go,
-- and the text is bounded.
create function private.client_error_scrub(p_text text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select nullif(pg_catalog.left(pg_catalog.btrim(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(coalesce(p_text, ''), '[[:cntrl:]]+', ' ', 'g'),
      '[A-Za-z][A-Za-z0-9+.-]*://[^[:space:]]+', '[url]', 'g'),
      '[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+/[^[:space:]]*', '[url]', 'g'),
      '[^[:space:]@]+@[^[:space:]@]+', '[email]', 'g'),
      '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '[id]', 'g'),
      '[0-9][0-9 ().-]{5,}[0-9]', '[number]', 'g'),
      '[0-9]{4,}', '[number]', 'g')), 160), '')
$function$;
revoke all on function private.client_error_scrub(text) from public, anon, authenticated, service_role;

-- The trail, rebuilt from allowed keys only. An entry without a known kind
-- and a valid page id is dropped; any other key that fails its pattern is
-- left out, and a control or endpoint label holding four or more digits in a
-- row is left out too (it could be a number someone typed). The last 30
-- entries are kept (the steps nearest the failure), oldest first, and the
-- rebuilt trail stays under the column's 8 KB bound.
create function private.client_error_trail(p_trail jsonb)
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
      or pg_catalog.char_length(entry->>'page') > 80 then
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
    if coalesce(entry->>'error', '') ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$' then
      clean := clean || pg_catalog.jsonb_build_object('error', entry->>'error');
    end if;
    exit when pg_catalog.pg_column_size(pg_catalog.jsonb_build_array(clean) || kept) > 8000;
    kept := pg_catalog.jsonb_build_array(clean) || kept;
  end loop;
  return kept;
end;
$function$;
revoke all on function private.client_error_trail(jsonb) from public, anon, authenticated, service_role;

create function private.purge_expired_client_error_reports()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  removed integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delete from private.client_error_reports r
  where r.occurred_at < pg_catalog.now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$function$;
revoke all on function private.purge_expired_client_error_reports() from public, anon, authenticated, service_role;

-- Turning capture off deletes every report. Owner-run only (no role holds it).
create function private.set_troubleshooting_capture(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_enabled is null then
    raise exception 'capture state required' using errcode = '22023';
  end if;
  update private.troubleshooting_capture_switch
  set enabled = p_enabled, changed_at = pg_catalog.now()
  where id;
  if not p_enabled then
    delete from private.client_error_reports;
  end if;
  return p_enabled;
end;
$function$;
revoke all on function private.set_troubleshooting_capture(boolean) from public, anon, authenticated, service_role;

-- One report from a signed-in person. Returns {recorded: true} or
-- {recorded: false, reason}; a refused report never raises, so a failing
-- report never adds a second error to the page.
create function public.record_client_error(p_report jsonb)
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
  if p_report is null or pg_catalog.jsonb_typeof(p_report) <> 'object' or pg_catalog.pg_column_size(p_report) > 16384
    or coalesce(p_report->>'session', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(p_report->>'platform', '') not in ('web', 'ios', 'android')
    or coalesce(p_report->>'version', '') !~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'
    or coalesce(p_report->>'page', '') !~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'
    or pg_catalog.char_length(p_report->>'page') > 80
    or coalesce(p_report->>'error', '') !~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$' then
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

  perform private.purge_expired_client_error_reports();
  insert into private.client_error_reports
    (session_id, organization_id, platform, app_version, page_id, error_class, message, request_id, http_status, endpoint, trail)
  values (
    session, org, p_report->>'platform', p_report->>'version', p_report->>'page', p_report->>'error',
    private.client_error_scrub(p_report->>'message'), request, status,
    case when coalesce(p_report->>'endpoint', '') ~ '^[a-z0-9][a-z0-9_/.-]{0,79}$' then p_report->>'endpoint' end,
    private.client_error_trail(p_report->'trail')
  );
  return pg_catalog.jsonb_build_object('recorded', true);
end;
$function$;
revoke all on function public.record_client_error(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_client_error(jsonb) to authenticated;
comment on function public.record_client_error(jsonb) is
  'One first-party error report from a signed-in person (#12625): no account id stored, labels-only trail, off until the privacy release, 30-day retention.';

-- Daily purge on the existing monitored retention job, keeping its schedule
-- and its other work (as 20261027060200 did for Compass training samples).
do $$
declare job_id bigint; old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing'; end if;
    if pg_catalog.strpos(old_command, 'private.purge_expired_client_error_reports()') = 0 then
      perform cron.alter_job(job_id, command := old_command || ' select private.purge_expired_client_error_reports();');
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
