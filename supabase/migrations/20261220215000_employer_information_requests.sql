-- REQ-UNIONGROUND-EMPLOYER-INFORMATION-REQUESTS-20261218 (#14674), slice 1 of 2
-- (database and website; the phone apps follow, Closes #14674). Owner pick 9A
--.
--
-- A steward or grievance coordinator logs an information request sent to the
-- employer for a case: what was asked, the day it was sent and the day it is
-- due (days in the chapter's time zone), and later the response with any
-- received files. Open requests that are due soon or overdue show on the
-- steward and coordinator desks, and the staff deadline notices remind the
-- assigned steward and coordinator before the due day.
--
-- 1. public.casework_information_requests, shaped like public.casework_deadlines:
--    the case's composite key, the same read policy, the case-graph gate
--    triggers, and writes only through the RPCs below (no table writes for
--    any API role). The day fields are dates in the zone stored on the row
--    (private.record_time_zone of the case's organization and chapter).
-- 2. public.casework_information_request_files links a request to files
--    already uploaded to the same case through the existing case file upload
--    (inspection, size, type and assigned-steward rights unchanged).
-- 3. RPCs, each lock first, MFA and private.casework_staff_can_access, with a
--    public.casework_audit_events row: casework_log_information_request,
--    casework_record_information_response, casework_withdraw_information_request,
--    casework_list_information_requests(case) and list_due_information_requests().
-- 4. private.staff_deadline_notice_sweep() gains a third source,
--    'information_request': open requests on active cases, due within the same
--    window and stages as case and step deadlines, in the row's own zone, with
--    the same notice copy (no case content). This changes the sweep itself;
--    every other byte is its latest definition.
-- Rollback: supabase/rollback/20261220215000_employer_information_requests.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef('private.staff_deadline_notice_sweep()'::regprocedure)))
     is distinct from '69e1c0f51da2b3fcc7d7a3410abd3260' then
    raise exception 'unreviewed predecessor: private.staff_deadline_notice_sweep' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_graph_digest(uuid)'::regprocedure))
     is distinct from 'a3f02454b9f735de72ffa8b395952633' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_graph_digest(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_activity(uuid)'::regprocedure))
     is distinct from '585ae2083b4e702342666cb75b05fdb8' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_activity(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.to_regclass('public.casework_information_requests') is not null then
    raise exception 'information requests already installed' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table private.staff_deadline_notice_marks
  drop constraint staff_deadline_notice_marks_source_check,
  add constraint staff_deadline_notice_marks_source_check
    check (source in ('member_case', 'casework_deadline', 'information_request'));

alter table public.casework_audit_events
  drop constraint casework_audit_events_event_type_check;
alter table public.casework_audit_events
  add constraint casework_audit_events_event_type_check check (event_type in (
    'strength_scored', 'deadline_requested', 'deadline_decided', 'checklist_created', 'checklist_item_changed', 'step_advanced', 'restriction_changed', 'access_granted', 'access_revoked', 'alert_created', 'alert_acknowledged', 'alert_escalated', 'behavior_logged', 'retaliation_submitted', 'retaliation_withdrawn', 'pattern_detected', 'draft_saved', 'bulk_updated', 'entity_linked', 'reminder_changed', 'bargaining_changed', 'behavior_addendum_added', 'pattern_reviewed', 'macro_saved', 'macro_applied', 'note_added', 'note_mentioned', 'case_assigned', 'cases_exported', 'deadline_created', 'procedure_starter_loaded', 'case_renamed', 'information_request_logged', 'information_request_answered', 'information_request_withdrawn'
  ));

create table public.casework_information_requests (
  id uuid primary key default extensions.gen_random_uuid(),
  case_id uuid not null,
  organization_id uuid not null references public.organizations(id) on update cascade on delete restrict,
  chapter_id text not null references public.chapters(id) on update cascade on delete restrict,
  asked text not null check (pg_catalog.char_length(pg_catalog.btrim(asked)) between 3 and 2000),
  sent_on date not null,
  due_on date not null,
  time_zone text not null,
  status text not null default 'open' check (status in ('open', 'answered', 'withdrawn')),
  response_note text check (response_note is null or pg_catalog.char_length(pg_catalog.btrim(response_note)) between 1 and 4000),
  answered_on date,
  created_by uuid references auth.users(id) on delete set null,
  answered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  foreign key (case_id, organization_id, chapter_id)
    references public.member_cases(id, organization_id, chapter_id) on delete cascade,
  unique (id, case_id),
  constraint casework_information_request_due_after_sent check (due_on >= sent_on),
  constraint casework_information_request_answer_day check ((status = 'answered') = (answered_on is not null)),
  constraint casework_information_request_answered_after_sent check (answered_on is null or answered_on >= sent_on)
);
create index casework_information_requests_due_idx
  on public.casework_information_requests (organization_id, chapter_id, status, due_on);
create index casework_information_requests_case_idx
  on public.casework_information_requests (case_id, sent_on desc);
comment on table public.casework_information_requests is
  'REQ-UNIONGROUND-EMPLOYER-INFORMATION-REQUESTS-20261218 (#14674): information requests a steward or grievance coordinator sent to the employer for a case; days are in time_zone. Written only through the casework_*information* RPCs.';

create table public.casework_information_request_files (
  request_id uuid not null,
  case_id uuid not null,
  file_id uuid not null references public.member_case_files(id) on delete cascade,
  linked_by uuid references auth.users(id) on delete set null,
  linked_at timestamptz not null default pg_catalog.now(),
  primary key (request_id, file_id),
  foreign key (request_id, case_id)
    references public.casework_information_requests(id, case_id) on delete cascade
);
create index casework_information_request_files_file_idx
  on public.casework_information_request_files (file_id);
comment on table public.casework_information_request_files is
  'REQ-UNIONGROUND-EMPLOYER-INFORMATION-REQUESTS-20261218 (#14674): files received with an information request, linked from the same case''s member_case_files.';

alter table public.casework_information_requests enable row level security;
alter table public.casework_information_requests force row level security;
alter table public.casework_information_request_files enable row level security;
alter table public.casework_information_request_files force row level security;
revoke all on table public.casework_information_requests from public, anon, authenticated, service_role;
revoke all on table public.casework_information_request_files from public, anon, authenticated, service_role;
grant select on table public.casework_information_requests to authenticated, service_role;
grant select on table public.casework_information_request_files to authenticated, service_role;
create policy casework_information_requests_select on public.casework_information_requests
  for select to authenticated
  using (private.casework_can_read(case_id) or private.casework_staff_can_read(case_id));
comment on policy casework_information_requests_select on public.casework_information_requests is
  '#14674: the same readers as casework_deadlines_select: the case''s member and the staff who may read the case.';
create policy casework_information_request_files_select on public.casework_information_request_files
  for select to authenticated
  using (private.casework_can_read(case_id) or private.casework_staff_can_read(case_id));
comment on policy casework_information_request_files_select on public.casework_information_request_files is
  '#14674: the same readers as the request the files belong to.';
create policy mfa_assurance on public.casework_information_requests as restrictive
  for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on public.casework_information_requests is 'Restrictive session assurance in addition to the RPC full-session checks.';
create policy mfa_assurance on public.casework_information_request_files as restrictive
  for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on public.casework_information_request_files is 'Restrictive session assurance in addition to the RPC full-session checks.';

create trigger a00_case_graph_lock before insert or update or delete on public.casework_information_requests
for each statement execute function private.lock_case_graph_statement();
create trigger a01_guard_shared_demo_case_write before insert or update or delete on public.casework_information_requests for each row execute function private.guard_shared_demo_case_write();
create trigger z99_case_graph_keys before insert or update or delete on public.casework_information_requests
for each row execute function private.lock_case_graph_row_keys('{answered_by},{created_by}', '{case_id,organization_id,chapter_id}');
create trigger a00_case_graph_lock before insert or update or delete on public.casework_information_request_files
for each statement execute function private.lock_case_graph_statement();
create trigger a01_guard_shared_demo_case_write before insert or update or delete on public.casework_information_request_files for each row execute function private.guard_shared_demo_case_write();
create trigger z99_case_graph_keys before insert or update or delete on public.casework_information_request_files
for each row execute function private.lock_case_graph_row_keys('{linked_by}', '');

create function private.casework_information_request_json(p_request public.casework_information_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', p_request.id,
    'caseId', p_request.case_id,
    'asked', p_request.asked,
    'sentOn', p_request.sent_on,
    'dueOn', p_request.due_on,
    'timeZone', p_request.time_zone,
    'status', p_request.status,
    'overdue', p_request.status = 'open' and p_request.due_on < private.local_day(p_request.time_zone, pg_catalog.now()),
    'responseNote', p_request.response_note,
    'answeredOn', p_request.answered_on,
    'createdAt', p_request.created_at,
    'files', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', file.id, 'name', file.filename) order by link.linked_at, file.id)
        from public.casework_information_request_files link
        join public.member_case_files file on file.id = link.file_id
       where link.request_id = p_request.id
         and file.removal_requested_at is null
         and file.archived_at is null
    ), '[]'::jsonb));
$function$;
revoke all on function private.casework_information_request_json(public.casework_information_requests) from public, anon, authenticated, service_role;

create function public.casework_log_information_request(p_case_id uuid, p_asked text, p_sent_on date, p_due_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_row public.casework_information_requests%rowtype;
  v_zone text;
begin
  -- The case's own lock before any authorization read: this writes the
  -- request and public.casework_audit_events for the case.
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id;
  if not found or not private.casework_staff_can_access(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_asked is null or pg_catalog.char_length(pg_catalog.btrim(p_asked)) not between 3 and 2000 then
    raise exception 'information request text invalid' using errcode = '22023', hint = 'asked_length:3-2000';
  end if;
  v_zone := private.record_time_zone(v_case.organization_id, v_case.chapter_id, null);
  if p_sent_on is null or p_sent_on > private.local_day(v_zone, pg_catalog.now()) then
    raise exception 'information request sent day invalid' using errcode = '22023', hint = 'sent_on_not_future';
  end if;
  if p_due_on is null or p_due_on < p_sent_on then
    raise exception 'information request due day invalid' using errcode = '22023', hint = 'due_on_after_sent_on';
  end if;
  insert into public.casework_information_requests (
    case_id, organization_id, chapter_id, asked, sent_on, due_on, time_zone, created_by)
  values (
    v_case.id, v_case.organization_id, v_case.chapter_id, pg_catalog.btrim(p_asked),
    p_sent_on, p_due_on, v_zone, (select auth.uid()))
  returning * into v_row;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_logged', 'information_request', v_row.id,
    pg_catalog.jsonb_build_object('sentOn', v_row.sent_on, 'dueOn', v_row.due_on));
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

create function public.casework_record_information_response(p_request_id uuid, p_answered_on date, p_response_note text, p_file_ids uuid[] default '{}'::uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_row public.casework_information_requests%rowtype;
  v_case_id uuid;
  v_files uuid[] := coalesce(p_file_ids, '{}'::uuid[]);
begin
  select r.case_id into v_case_id from public.casework_information_requests r where r.id = p_request_id;
  perform private.lock_case_graph(array[auth.uid()], array[v_case_id]);
  perform private.casework_require_mfa();
  select * into v_row from public.casework_information_requests where id = p_request_id for update;
  if not found or not private.casework_staff_can_access(v_row.case_id) then
    raise exception 'information request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'information request is not open' using errcode = '55000', hint = 'status:' || v_row.status;
  end if;
  if p_answered_on is null or p_answered_on < v_row.sent_on or p_answered_on > private.local_day(v_row.time_zone, pg_catalog.now()) then
    raise exception 'information response day invalid' using errcode = '22023', hint = 'answered_on_between_sent_and_today';
  end if;
  if p_response_note is not null and pg_catalog.char_length(pg_catalog.btrim(p_response_note)) > 4000 then
    raise exception 'information response note too long' using errcode = '22023', hint = 'response_note_max:4000';
  end if;
  if pg_catalog.cardinality(v_files) > 20 then
    raise exception 'too many files' using errcode = '22023', hint = 'files_max:20';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_files) wanted(id)
     where not exists (
       select 1 from public.member_case_files file
        where file.id = wanted.id and file.case_id = v_row.case_id
          and file.confirmed_at is not null and file.removal_requested_at is null and file.archived_at is null)
  ) then
    raise exception 'file not on this case' using errcode = '22023', hint = 'file_ids_same_case';
  end if;
  update public.casework_information_requests
     set status = 'answered', answered_on = p_answered_on,
         response_note = nullif(pg_catalog.btrim(coalesce(p_response_note, '')), ''),
         answered_by = (select auth.uid()), updated_at = pg_catalog.now()
   where id = v_row.id
  returning * into v_row;
  insert into public.casework_information_request_files (request_id, case_id, file_id, linked_by)
  select v_row.id, v_row.case_id, wanted.id, (select auth.uid())
    from (select distinct unnest_id as id from pg_catalog.unnest(v_files) unnest_id) wanted
  on conflict (request_id, file_id) do nothing;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_answered', 'information_request', v_row.id,
    pg_catalog.jsonb_build_object('answeredOn', v_row.answered_on, 'fileCount', pg_catalog.cardinality(v_files)));
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

create function public.casework_withdraw_information_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_row public.casework_information_requests%rowtype;
  v_case_id uuid;
begin
  select r.case_id into v_case_id from public.casework_information_requests r where r.id = p_request_id;
  perform private.lock_case_graph(array[auth.uid()], array[v_case_id]);
  perform private.casework_require_mfa();
  select * into v_row from public.casework_information_requests where id = p_request_id for update;
  if not found or not private.casework_staff_can_access(v_row.case_id) then
    raise exception 'information request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'information request is not open' using errcode = '55000', hint = 'status:' || v_row.status;
  end if;
  update public.casework_information_requests
     set status = 'withdrawn', updated_at = pg_catalog.now()
   where id = v_row.id
  returning * into v_row;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_withdrawn', 'information_request', v_row.id, '{}'::jsonb);
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

-- The two reads take the shared case-graph read gate, a volatile call, so
-- they are VOLATILE like the other gated reads (plpgsql_check).
create function public.casework_list_information_requests(p_case_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
  perform private.casework_require_mfa();
  if not private.casework_staff_can_access(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(private.casework_information_request_json(r) order by r.status = 'open' desc, r.due_on, r.id)
      from public.casework_information_requests r
     where r.case_id = p_case_id
  ), '[]'::jsonb);
end;
$function$;

create function public.list_due_information_requests()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
  perform private.casework_require_mfa();
  -- Open requests on active cases the caller may work on, overdue or due in
  -- the next seven days of each request's own zone, nearest first (at most
  -- 100, and truncated says whether more exist). Only the organizations the
  -- caller is staff in are read, so the (organization, chapter, status,
  -- due_on) index narrows the rows before the per-case access check.
  return (
    with orgs as (
      select private.current_member_organization() as id
      union
      select ch.organization_id from public.chapters ch
       where private.actor_has_chapter_staff_role((select auth.uid()), ch.id)
    ), due as (
        select r.due_on, r.id,
               private.casework_information_request_json(r)
                 || pg_catalog.jsonb_build_object(
                    'reference', c.reference, 'caseType', c.case_type, 'step', c.step,
                    'title', private.case_row_title(r.case_id), 'topicShown', private.case_row_topic_shown(r.case_id)) as item
          from public.casework_information_requests r
          join public.member_cases c on c.id = r.case_id and c.organization_id = r.organization_id
         where r.organization_id in (select o.id from orgs o where o.id is not null)
           and r.status = 'open'
           and c.status = 'active'
           and r.due_on <= private.local_day(r.time_zone, pg_catalog.now()) + 7
           and private.casework_staff_can_access(r.case_id)
         order by r.due_on, r.id
         limit 101
    ), ranked as (
      select d.item, d.due_on, d.id, pg_catalog.row_number() over (order by d.due_on, d.id) as n from due d
    )
    select pg_catalog.jsonb_build_object(
      'rows', coalesce(pg_catalog.jsonb_agg(x.item order by x.due_on, x.id) filter (where x.n <= 100), '[]'::jsonb),
      'truncated', pg_catalog.count(*) > 100)
      from ranked x
  );
end;
$function$;

revoke all on function public.casework_log_information_request(uuid, text, date, date) from public, anon, authenticated, service_role;
revoke all on function public.casework_record_information_response(uuid, date, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.casework_withdraw_information_request(uuid) from public, anon, authenticated, service_role;
revoke all on function public.casework_list_information_requests(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_due_information_requests() from public, anon, authenticated, service_role;
grant execute on function public.casework_log_information_request(uuid, text, date, date) to authenticated;
grant execute on function public.casework_record_information_response(uuid, date, text, uuid[]) to authenticated;
grant execute on function public.casework_withdraw_information_request(uuid) to authenticated;
grant execute on function public.casework_list_information_requests(uuid) to authenticated;
grant execute on function public.list_due_information_requests() to authenticated;

CREATE OR REPLACE FUNCTION private.staff_deadline_notice_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline record;
  v_today date;
  v_recipient uuid;
  v_sent integer;
  v_read integer;
  v_batch_rows integer;
  v_batch_size integer;
  v_max_rows integer;
  v_after_due date;
  v_after_source text;
  v_after_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Only the clean-up of old marks and the outer bound on a case's
  -- deadline read one day for everyone; their margins (a week, two days)
  -- cover every zone's day, which is never more than one day from it.
  v_today := (pg_catalog.now() at time zone 'America/New_York')::date; -- fixed-zone: clean-up horizon and outer index bound only, with margins past any zone's day
  v_sent := 0;
  v_read := 0;
  -- The case-graph lock is held for this transaction, so one run reads at
  -- most v_max_rows due deadlines in keyset batches. Only work that is due
  -- (inside the organization's window and not yet announced at today's
  -- stage) is read; switched-off organizations never enter the scan. Nearer
  -- deadlines come first and the remainder is reached on the next run.
  v_batch_size := 100;
  v_max_rows := 500;
  v_after_due := '-infinity'::date;
  v_after_source := '';
  v_after_id := '00000000-0000-0000-0000-000000000000'::uuid;
  delete from private.staff_deadline_notice_marks mark
   where mark.due_on < v_today - 7;
  loop
    v_batch_rows := 0;
    for v_deadline in
      select candidate.source, candidate.deadline_id, candidate.case_id,
             candidate.organization_id, candidate.owner_id,
             candidate.steward_user_id, candidate.coordinator_user_id,
             candidate.due_on, stage.days, stage.stage
        from (
          select 'member_case'::text as source, c.id as deadline_id, c.id as case_id,
                 c.organization_id, c.user_id as owner_id,
                 c.steward_user_id, c.coordinator_user_id, c.deadline as due_on,
                 private.local_day(c.time_zone, pg_catalog.now()) as today
            from public.member_cases c
           where c.status = 'active'
             -- A constant range keeps the (status, deadline) index (#9678
             -- round 1); the day in the case's own zone decides.
             and c.deadline between v_today - 2 and v_today + 32
             and c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          select 'casework_deadline', d.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, private.local_day(d.time_zone, d.due_at),
                 private.local_day(d.time_zone, pg_catalog.now())
            from public.casework_deadlines d
            join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id
           where d.status in ('active', 'extended')
             and c.status = 'active'
             -- A wide window on the moment keeps the index; the day in the
             -- deadline's own zone decides.
             and d.due_at >= pg_catalog.now() - interval '2 days'
             and d.due_at < pg_catalog.now() + interval '33 days'
             and private.local_day(d.time_zone, d.due_at) between private.local_day(d.time_zone, pg_catalog.now()) and private.local_day(d.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          -- #14674: an open information request to the employer, due on a day
          -- of its own zone; the same window, stages and notice copy.
          select 'information_request', r.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, r.due_on,
                 private.local_day(r.time_zone, pg_catalog.now())
            from public.casework_information_requests r
            join public.member_cases c on c.id = r.case_id and c.organization_id = r.organization_id
           where r.status = 'open'
             and c.status = 'active'
             -- A constant range keeps the (organization, chapter, status,
             -- due_on) index; the day in the request's own zone decides.
             and r.due_on between v_today - 2 and v_today + 32
             and r.due_on between private.local_day(r.time_zone, pg_catalog.now()) and private.local_day(r.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
        ) candidate
        cross join lateral (
          select candidate.due_on - candidate.today as days,
                 (case
                    when candidate.due_on - candidate.today <= 0 then 3
                    when candidate.due_on - candidate.today = 1 then 2
                    when candidate.due_on - candidate.today <= least(greatest(coalesce(private.organization_limit(
                      candidate.organization_id, 'limits.notifications.steward_deadline_reminder_days'), 3), 1), 30) then 1
                  end)::smallint as stage
        ) stage
       where stage.stage is not null
         and (candidate.due_on, candidate.source, candidate.deadline_id)
             > (v_after_due, v_after_source, v_after_id)
         and not exists (
           select 1 from private.staff_deadline_notice_marks mark
            where mark.source = candidate.source
              and mark.deadline_id = candidate.deadline_id
              and mark.due_on = candidate.due_on
              and mark.eastern_day
              and mark.stage >= stage.stage
         )
       order by candidate.due_on, candidate.source, candidate.deadline_id
       limit least(v_batch_size, v_max_rows - v_read)
    loop
      v_batch_rows := v_batch_rows + 1;
      v_read := v_read + 1;
      v_after_due := v_deadline.due_on;
      v_after_source := v_deadline.source;
      v_after_id := v_deadline.deadline_id;
      insert into private.staff_deadline_notice_marks as mark (source, deadline_id, due_on, stage, marked_at, eastern_day)
      values (v_deadline.source, v_deadline.deadline_id, v_deadline.due_on, v_deadline.stage, pg_catalog.clock_timestamp(), true)
      on conflict (source, deadline_id, due_on) do update
        set stage = excluded.stage, marked_at = pg_catalog.clock_timestamp(), eastern_day = true
        where not mark.eastern_day or mark.stage < excluded.stage;
      if not found then
        continue;
      end if;
      for v_recipient in
        select distinct assignee.user_id
          from (values (v_deadline.steward_user_id), (v_deadline.coordinator_user_id)) as assignee(user_id)
         where assignee.user_id is not null
           -- The case owner already gets the member deadline notice.
           and not (v_deadline.source = 'member_case' and assignee.user_id = v_deadline.owner_id)
      loop
        if private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member(
            v_recipient,
            case v_deadline.stage when 3 then 'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days' end,
            case when v_deadline.stage = 1 then pg_catalog.jsonb_build_object('days', v_deadline.days::text) else '{}'::jsonb end,
            'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
    end loop;
    exit when v_batch_rows < v_batch_size or v_read >= v_max_rows;
  end loop;
  return v_sent;
end;
$function$;

-- The SAMPLE case reset (private.demo_seed_case_graph_digest and
-- private.demo_seed_case_activity) reads every table tied to a case, so a
-- request logged or answered on a demo case counts as activity there too.
CREATE OR REPLACE FUNCTION private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;
revoke all on function private.demo_seed_case_graph_digest(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.demo_seed_case_activity(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'versions:' || v.record_table as tbl, max(v.at) as at from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
      group by v.record_table
    union all
    select 'versions:other', max(v.at) from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table not in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
    union all
    select 'public.casework_retaliation_flags', max(greatest(x.created_at, x.updated_at, x.reviewed_at))
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates', max(x.created_at)
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts', max(x.created_at)
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes', max(greatest(x.recorded_at, x.updated_at))
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit', max(x.created_at)
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit', max(x.created_at)
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', max(x.created_at)
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.member_vp_case_reviews', max(x.reviewed_at)
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports', max(greatest(x.created_at, x.updated_at))
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes', max(greatest(x.created_at, x.reviewed_at))
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log', max(greatest(x.created_at, x.updated_at, x.archived_at))
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions', max(x.changed_at)
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms', max(greatest(x.created_at, x.updated_at, x.submitted_at, x.reviewed_at, x.filer_signed_at, x.artifact_approved_at))
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners', max(greatest(x.invited_at, x.responded_at, x.signed_at))
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files', max(greatest(x.created_at, x.confirmed_at, x.deletion_requested_at))
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures', max(greatest(x.created_at, x.consented_at))
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'public.chapter_threads', max(greatest(x.created_at, x.updated_at, x.resolved_at))
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts', max(greatest(x.created_at, x.edited_at, x.deleted_at))
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions', max(x.created_at)
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages', max(x.saved_at)
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders', max(greatest(x.created_at, x.delivered_at))
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries', max(x.delivered_at)
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options', max(x.created_at)
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications', max(greatest(x.created_at, x.read_at))
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'public.member_notification_deliveries', max(greatest(x.created_at, x.updated_at, x.sent_at))
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts', max(x.delivered_at)
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries', max(greatest(x.created_at, x.updated_at))
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects', max(greatest(x.created_at, x.rolled_back_at))
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records', max(greatest(x.created_at, x.updated_at, x.archived_at, x.published_at, x.pinned_at))
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions', max(x.created_at)
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance', max(x.recorded_at)
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches', max(greatest(x.created_at, x.delivered_at))
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices', max(greatest(x.created_at, x.updated_at, x.processed_at))
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags', max(greatest(x.created_at, x.updated_at))
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states', max(x.updated_at)
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'public.casework_audit_events:actor', max(x.created_at) from public.casework_audit_events x
      where x.case_id = p_case_id and x.actor_user_id is not null
    union all
    select 'public.casework_entity_links:target', max(x.created_at) from public.casework_entity_links x where x.target_case_id = p_case_id
    union all
    select 'public.member_case_files:seed-file-removed', max(greatest(x.removal_requested_at, x.cleanup_requested_at)) from public.member_case_files x
      join private.demo_seed_case_files r on r.file_id = x.id and r.row_created_at = x.created_at
        and r.object_name = x.object_name and r.uploaded_by = x.uploaded_by
        and r.removal_id is null and r.closed_at is null where x.case_id = p_case_id
    union all
    select 'private.learning_action_journal:case', max(x.created_at) from private.learning_action_journal x
      where x.target_table = 'public.member_cases' and x.target_id = p_case_id::text and x.actor_user_id is not null
    union all
    select 'private.demo_seed_case_transient_activity', x.changed_at
      from private.demo_seed_case_transient_activity x where x.case_id = p_case_id
    union all
    select 'private.chapter_workplace_issues', max(greatest(x.created_at, x.updated_at, x.closed_at))
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members', max(x.added_at)
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events', max(x.at)
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements', max(greatest(x.created_at, x.updated_at))
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests', max(greatest(x.created_at, x.updated_at))
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files', max(x.linked_at)
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(tbl, at order by tbl) filter (where at is not null), '{}'::jsonb) from parts
$function$;
revoke all on function private.demo_seed_case_activity(uuid) from public, anon, authenticated, service_role;

-- Information requests are the case's business: deleting a staff account
-- keeps each request and its answer and drops who logged, answered or linked
-- it. Staff-only records, so none is in the member's data export.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('public', 'casework_information_requests', 'created_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who logged a request to the employer on a case; read by the case''s member and by staff who may read the case. Case business, not the logger''s personal data.',
   'The logger becomes null on account deletion; the request is kept.'),
  ('public', 'casework_information_requests', 'answered_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who recorded the employer''s answer on a case; case business.',
   'The person who recorded the answer becomes null on account deletion; the answer is kept.'),
  ('public', 'casework_information_request_files', 'linked_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who linked a case document to the employer''s answer; case business.',
   'The person who linked it becomes null on account deletion; the link is kept.');

-- Review the new triggers and the functions they reach; an unreviewed
-- dependency blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public'
       and table_name in ('casework_information_requests', 'casework_information_request_files'))
on conflict do nothing;
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('private.staff_deadline_notice_sweep()'::regprocedure,
                 'private.demo_seed_case_graph_digest(uuid)'::regprocedure,
                 'private.demo_seed_case_activity(uuid)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;
