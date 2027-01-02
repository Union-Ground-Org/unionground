-- REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
-- Report a problem: a signed-in person can send a short report from Help:
-- a category, an optional description in their own words (500 characters at
-- most), the page or screen id, the app version and, unless they untick it,
-- their recent steps on that device (a subset of the error trail). A report
-- carries the account and a random retry key. Five per rolling 24 hours,
-- eligible for daily cleanup after 90 days; deleted with the account or
-- linked organization. A submission is accepted only
-- while its own switch is on. Automatic errors stay separate. Wait until the
-- privacy text that describes both is published. Each report gets a short
-- number to quote to support.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';


-- NULL until an operator verifies the live disclosure and pins its exact
-- published versions. Enabling automatic errors alone never opens this path.
alter table private.troubleshooting_capture_switch
  add column problem_reports_enabled boolean not null default false,
  add column problem_report_versions jsonb,
  add column problem_report_release text;

-- The operator must independently verify publication before pinning its
-- content digest and versions. The pre-disclosure baseline cannot be pinned.

-- A fresh, non-authorizing retry key, even on clients without a UUID
-- source. Preparation stores nothing. Submission rechecks the same gate.
create function public.prepare_problem_report(p_release text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  -- Clients probe this on every focus and it writes nothing, so it joins the
  -- shared read admission (#12895). Under submit's write gate it re-enters.
  perform private.lock_case_graph_read();
  perform private.require_member_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'member authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from private.troubleshooting_capture_switch s
    where s.id and s.problem_reports_enabled and s.problem_report_versions is not null
      and s.problem_report_release = p_release and p_release ~ '^[0-9a-f]{64}$'
      and p_release <> 'b85599bc6fdc253ace3a775199cc6949c625302659701fe16aa248d082caed49'
      and public.legal_acceptance_pack_ready(s.problem_report_versions)
  ) or pg_catalog.to_regclass('cron.job') is null then
    return null;
  end if;
  if not exists (
    select 1 from cron.job j where j.jobname = 'union-ground-organization-retention'
      and j.active and pg_catalog.strpos(j.command, 'private.purge_expired_client_problem_reports()') > 0
  ) then
    return null;
  end if;
  return pg_catalog.gen_random_uuid();
end;
$function$;
revoke all on function public.prepare_problem_report(text) from public, anon, authenticated, service_role;
grant execute on function public.prepare_problem_report(text) to authenticated;

create table private.client_problem_reports (
  id bigint generated always as identity primary key,
  report_number text not null unique check (report_number ~ '^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$'),
  created_at timestamptz not null default pg_catalog.now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid references public.organizations(id) on delete cascade,
  submission_key uuid not null,
  unique (user_id, submission_key),
  session_id uuid,
  platform text not null check (platform in ('web', 'ios', 'android')),
  app_version text not null check (app_version ~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$'),
  page_id text not null check (pg_catalog.char_length(page_id) <= 80 and page_id !~ '[0-9]{4,}' and page_id ~ '^[wp]\.[a-z0-9]+([.-][a-z0-9]+)*$'),
  category text not null check (category in ('not-loading', 'not-saving', 'looks-wrong', 'other')),
  description text check (pg_catalog.char_length(description) between 1 and 500),
  reference_request_id uuid,
  trail jsonb not null default '[]'::jsonb check (
    pg_catalog.jsonb_typeof(trail) = 'array'
    and pg_catalog.jsonb_array_length(trail) <= 30
    and pg_catalog.pg_column_size(trail) <= 8192
  )
);
alter table private.client_problem_reports enable row level security;
alter table private.client_problem_reports force row level security;
revoke all on private.client_problem_reports from public, anon, authenticated, service_role;
create index client_problem_reports_user_idx on private.client_problem_reports (user_id, created_at);
create index client_problem_reports_created_at_idx on private.client_problem_reports (created_at);
create index client_problem_reports_organization_idx on private.client_problem_reports (organization_id) where organization_id is not null;
create trigger a00_case_graph_lock before insert or update or delete on private.client_problem_reports
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.client_problem_reports
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='client_problem_reports'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
comment on table private.client_problem_reports is
  'Report a problem (#12625): the person''s own short report with their account, page id and optional labels-only trail; scheduled for cleanup after 90 days; read by operator query only.';

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_projection,
   export_inventory_basis, export_projection_version, export_domain, export_columns, exclusion_reason, note, reviewed_at)
values
  ('private', 'client_problem_reports', 'user_id', 'cascade', 'excluded_with_reason', null,
   'auth_user_fk', null, null, null,
   'Restricted support record containing internal request links. No reviewed self-export projection is defined for this record.',
   'Report a problem (#12625); deleted with the account or linked organization, eligible for daily batch cleanup once older than 90 days.', date '2026-12-22');

create function private.purge_expired_client_problem_reports()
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
revoke all on function private.purge_expired_client_problem_reports() from public, anon, authenticated, service_role;

-- A short number to quote to support: six letters and digits that cannot be
-- confused (no 0, O, 1, I), from the database's random source.
create function private.client_problem_report_number()
returns text
language plpgsql
volatile
set search_path = ''
as $function$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  raw bytea := extensions.gen_random_bytes(6);
  code text := '';
begin
  for i in 0..5 loop
    code := code || pg_catalog.substr(alphabet, (pg_catalog.get_byte(raw, i) % 32) + 1, 1);
  end loop;
  return pg_catalog.substr(code, 1, 3) || '-' || pg_catalog.substr(code, 4, 3);
end;
$function$;
revoke all on function private.client_problem_report_number() from public, anon, authenticated, service_role;

-- One report from a signed-in person. Returns {recorded: true, number} or
-- {recorded: false, reason}; a missing or insufficient session raises 42501.
create function public.submit_problem_report(p_report jsonb)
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
revoke all on function public.submit_problem_report(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.submit_problem_report(jsonb) to authenticated;
comment on function public.submit_problem_report(jsonb) is
  'Report a problem (#12625): one report from a signed-in person with their account, off until the privacy release, five a day, scheduled for cleanup after 90 days.';

-- Daily purge on the existing monitored retention job, as 20261206095000 did.
do $$
declare job_id bigint; old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing'; end if;
    if pg_catalog.strpos(old_command, 'private.purge_expired_client_problem_reports()') = 0 then
      perform cron.alter_job(job_id, command := old_command || ' select private.purge_expired_client_problem_reports();');
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
