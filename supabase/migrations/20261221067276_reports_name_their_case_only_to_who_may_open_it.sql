-- #16466, first of two: a Steward can hide whose case it is. Such a case stays
-- in the list of private cases by its id, without a name. The member's own
-- intake report carried that same id beside the member, for every Steward who
-- covers them; a restricted case's id as well.
--
-- This file adds the question the website asks from now on: which of the
-- reports I may read became a case I may open (public.list_intake_report_cases).
-- The two calls that work on a report stop answering with the id of a case the
-- caller may not open. No table right and no row rule changes, so a page or an
-- app loaded before this reads what it read.
-- THIS IS NOT THE WHOLE REPAIR: the table of reports still gives the case id to
-- everybody who reads the report. #16466 stays open until the second file has
-- closed the two case columns, once the website that names its columns is live.
-- Rollback: supabase/rollback/20261221067276_reports_name_their_case_only_to_who_may_open_it.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.triage_member_intake_report(uuid,text,uuid)', '63692f37d42803f5a02ddd73e767b5ac'),
    ('private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean)', '91ff7a9940ab3cd5503e36e1f7465d30')
  ) v(signature, body_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.body_md5 then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.case_words_open(uuid)') is null then
    raise exception 'private.case_words_open is missing: 20261221067228 comes first' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.intake_report_case_shown(p_report_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return (
    select r.case_id from public.member_intake_reports r
    where r.id = p_report_id and r.case_id is not null
      and private.mfa_satisfied() and not private.member_pin_session_restricted()
      and (r.reporter_id = (select auth.uid()) or private.case_words_open(r.case_id))
  );
end;
$function$;
revoke all on function private.intake_report_case_shown(uuid) from public, anon, authenticated, service_role;
-- The list below runs with the reader's rights.
grant execute on function private.intake_report_case_shown(uuid) to authenticated;
comment on function private.intake_report_case_shown(uuid) is
  '#16466: the case an intake report became, for its member and for whoever may open that case. Null otherwise, as for a report without a case.';

create function public.list_intake_report_cases()
returns table (report_id uuid, case_id uuid)
language plpgsql
stable
set search_path = ''
as $function$
begin
  if not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
  select page.id, shown.case_id
  from (
    select r.id from public.member_intake_reports r
    order by r.created_at desc
    limit 200
  ) page
  cross join lateral (select private.intake_report_case_shown(page.id) as case_id) shown
  where shown.case_id is not null;
end;
$function$;
revoke all on function public.list_intake_report_cases() from public, anon, authenticated, service_role;
grant execute on function public.list_intake_report_cases() to authenticated;
comment on function public.list_intake_report_cases() is
  '#16466: the cases behind the newest 200 reports the caller may read (their own row rule), only where private.intake_report_case_shown gives one.';

CREATE OR REPLACE FUNCTION public.triage_member_intake_report(p_report_id uuid, p_status text, p_assigned_to uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  report_row public.member_intake_reports%rowtype;
  updated public.member_intake_reports%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('new', 'triaged', 'in_progress', 'closed') then
    raise exception 'invalid intake status' using errcode = '22023';
  end if;

  select r.* into report_row
  from public.member_intake_reports r
  join public.member_profiles caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
    -- #12830: a unit-limited steward reaches only reports filed by members of
    -- their own units; chapter-wide intake staff keep the chapter.
    and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id)
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;

  if p_assigned_to is not null and not exists (
    select 1
    from public.member_profiles owner_profile
    where owner_profile.id = p_assigned_to
      and pg_catalog.cardinality(private.intake_owner_roles(owner_profile.id, report_row.chapter_id)) > 0
  ) then
    raise exception 'intake owner must be same-chapter staff' using errcode = '22023';
  end if;

  -- #12339: a new owner follows the caller's intake owner scope. Keeping the
  -- current owner while changing status is not a new assignment.
  if p_assigned_to is not null and p_assigned_to is distinct from report_row.assigned_to
    and not private.intake_owner_in_actor_scope(caller, p_assigned_to, report_row.chapter_id) then
    raise exception 'intake owner must be staff in your unit' using errcode = '22023',
      detail = 'intake_owner_outside_unit';
  end if;
  -- #12830: a new owner must also be able to reach the report, so chapter-wide
  -- staff cannot hand it to a steward limited to other units.
  if p_assigned_to is not null and p_assigned_to is distinct from report_row.assigned_to
    and not private.intake_owner_in_actor_scope(p_assigned_to, report_row.reporter_id, report_row.chapter_id) then
    raise exception 'intake owner cannot reach this report' using errcode = '22023',
      detail = 'intake_owner_outside_report_scope';
  end if;

  update public.member_intake_reports r
     set status = p_status,
         assigned_to = p_assigned_to
   where r.id = report_row.id
  returning r.* into updated;

  -- #16466: the case id goes only to somebody who may open that case.
  return pg_catalog.to_jsonb(updated)
    || pg_catalog.jsonb_build_object('case_id', private.intake_report_case_shown(updated.id));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.convert_member_intake_report_implementation(p_report_id uuid, p_target text, p_space_id uuid, p_expected_chapter_id text, p_scoped boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  learning_parent uuid;
  learning_report jsonb;
  caller uuid := (select auth.uid());
  reporter uuid;
  report_row public.member_intake_reports%rowtype;
  updated public.member_intake_reports%rowtype;
  target_id uuid;
  attachment_id uuid;
  ref text;
  attempts integer := 0;
  case_type text;
  outcome_owner uuid;
  outcome_roles text[];
  outcome_owner_name text;
  outcome_owner_is_steward boolean := false;
  outcome_owner_is_coordinator boolean := false;
  task_workstream text;
begin
  if p_scoped then perform private.member_pin_require_full_session(); end if;
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_target is null or p_target not in ('case', 'task', 'thread') then
    raise exception 'invalid intake conversion target' using errcode = '22023';
  end if;

  if p_scoped then
    select reporter_id into reporter from public.member_intake_reports where id=p_report_id;
    perform 1 from public.member_profiles p where p.id in (caller,reporter) order by p.id for update of p;
    if p_expected_chapter_id is null
      or private.current_member_chapter() is distinct from p_expected_chapter_id then
      raise exception 'intake report unavailable' using errcode='22023';
    end if;
  end if;
  select r.* into report_row
  from public.member_intake_reports r
  join (select access_row.* from public.member_profiles access_row where (private.chapter_member_readable(access_row.id))) caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
    -- #12830: a unit-limited steward reaches only reports filed by members of
    -- their own units; chapter-wide intake staff keep the chapter.
    and case when p_scoped then r.chapter_id=p_expected_chapter_id and r.reporter_id=reporter
      and private.steward_intake_report_covers(caller,r.reporter_id,r.chapter_id)
      else private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id) end
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;
  if p_scoped and p_target='case' and (
      not private.case_intake_active(reporter,p_expected_chapter_id)
      or not exists(select 1 from public.member_profiles where id=reporter and chapter_id=p_expected_chapter_id)
      or private.chapter_case_intake_role_allows(reporter,'steward') is not true) then
    raise exception 'intake report unavailable' using errcode='22023';
  end if;
  -- A retried request is safe. Repeating the same target returns the existing
  -- result; changing targets after conversion is refused.
  if pg_catalog.num_nonnulls(report_row.case_id, report_row.task_id, report_row.thread_id) > 0 then
    target_id := case p_target
      -- #16466: a case this person may not open is not named, and no second one
      -- is opened beside it. The answer is the one for any report that already
      -- became something else, so it does not say that there is a case.
      -- Whoever opened the case from this report was given its id then, so
      -- their repeated request keeps it until the case is restricted or hidden.
      when 'case' then case
        when private.intake_report_case_shown(report_row.id) is not null
          or (exists (select 1 from private.casework_record_versions v
              where v.case_id = report_row.case_id and v.record_table = 'member_cases' and v.op = 'INSERT' and v.actor = caller)
            and not exists (select 1 from public.member_cases c where c.id = report_row.case_id and c.is_restricted)
            and not exists (select 1 from private.case_identity_privacy hidden where hidden.case_id = report_row.case_id))
        then report_row.case_id end
      when 'task' then report_row.task_id
      when 'thread' then report_row.thread_id
    end;
    if target_id is null then
      raise exception 'intake report already converted to another target' using errcode = '22023';
    end if;
    if p_scoped then return pg_catalog.jsonb_build_object('target',p_target,'targetId',target_id); end if;
    return pg_catalog.jsonb_build_object(
      'report', pg_catalog.to_jsonb(report_row),
      'target', p_target,
      'targetId', target_id
    );
  end if;
  if report_row.status = 'closed' or (p_scoped and report_row.status not in ('new','triaged','in_progress')) then
    raise exception 'closed intake reports cannot be converted' using errcode = '22023';
  end if;

  -- A retained assignee may have lost their chapter authority. In that case
  -- conversion leaves the report unassigned rather than transferring it.
  outcome_owner := coalesce(report_row.assigned_to, caller);
  outcome_roles := private.intake_owner_roles(outcome_owner, report_row.chapter_id);
  -- #12830: so does a retained owner whose intake scope no longer covers the
  -- reporter.
  if pg_catalog.cardinality(outcome_roles) = 0
     or not private.intake_owner_in_actor_scope(outcome_owner, report_row.reporter_id, report_row.chapter_id) then
    outcome_owner := null;
  end if;

  if p_target = 'case' then
    case_type := case report_row.category when 'safety' then 'Safety' else 'Other' end;
    select p.full_name,
           'steward' = any(outcome_roles),
           'coordinator' = any(outcome_roles) and not (p_scoped and outcome_owner=caller)
      into outcome_owner_name, outcome_owner_is_steward, outcome_owner_is_coordinator
    from public.member_profiles p
    where p.id = outcome_owner;
    loop
      attempts := attempts + 1;
      ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
      begin
        insert into public.member_cases (
          user_id, chapter_id, organization_id, reference, title, case_type, articles, step, status,
          steward_user_id, steward_name, coordinator_user_id, coordinator_name, assigned_at
        ) values (
          report_row.reporter_id,
          case when p_scoped then p_expected_chapter_id end,
          case when p_scoped then private.current_member_organization() end,
          ref,
          pg_catalog.left('Intake follow-up: ' || report_row.title, 200),
          case_type,
          '',
          'Intake',
          'active',
          case when outcome_owner_is_steward then outcome_owner else null end,
          case when outcome_owner_is_steward then outcome_owner_name else null end,
          case when outcome_owner_is_coordinator then outcome_owner else null end,
          case when outcome_owner_is_coordinator then outcome_owner_name else null end,
          case when outcome_owner_is_steward or outcome_owner_is_coordinator then now() else null end
        ) returning id into target_id;
        exit;
      exception when unique_violation then
        if attempts >= 5 then
          raise exception 'could not allocate a case reference' using errcode = '23505';
        end if;
      end;
    end loop;
  elsif p_target = 'task' then
    -- Standard Task defaults are deliberate. Sensitive report text is not
    -- copied into the card; the attachment is an authorized in-app link whose
    -- destination remains protected by intake RLS.
    -- `General` is preferred while it exists, but workstream rename is a
    -- supported chapter operation. Lock the chosen row so a concurrent rename
    -- cannot invalidate it between selection and the task trigger's check.
    select w.name into task_workstream
    from public.chapter_workstreams w
    where w.chapter_id = report_row.chapter_id and w.archived_at is null
    order by (w.name = 'General') desc, w.name, w.id
    limit 1
    for key share of w;

    if task_workstream is null then
      raise exception 'chapter has no available task workstream' using errcode = '22023';
    end if;

    insert into public.chapter_tasks (
      title, description, status, priority, task_type, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index
    ) values (
      'Follow up on intake report', '', 'to_do', 'medium', 'general', task_workstream,
      null, null, null, 0, false, false, 0
    ) returning id into target_id;

    insert into public.chapter_task_attachments (
      task_id, chapter_id, label, record_url, created_by
    ) values (
      target_id,
      report_row.chapter_id,
      'Authorized intake report',
      '/m/organize?intake=' || report_row.id::text,
      caller
    ) returning id into attachment_id;

    insert into public.chapter_task_activity (
      task_id, chapter_id, actor_id, action, to_value
    ) values (
      target_id, report_row.chapter_id, caller, 'attachment_added', attachment_id::text
    );
  else
    if p_space_id is null or not exists (
      select 1
      from public.chapter_spaces s
      where s.id = p_space_id
        and s.chapter_id = report_row.chapter_id
        and s.archived_at is null
        and private.can_read_chapter_space(s)
    ) then
      raise exception 'choose an available same-chapter space' using errcode = '22023';
    end if;

    insert into public.chapter_threads (space_id, title, kind)
    values (p_space_id, 'Intake follow-up', 'intake')
    returning id into target_id;
  end if;

  update public.member_intake_reports r
     set status = 'in_progress',
         assigned_to = outcome_owner,
         case_id = case when p_target = 'case' then target_id else null end,
         task_id = case when p_target = 'task' then target_id else null end,
         thread_id = case when p_target = 'thread' then target_id else null end
   where r.id = report_row.id
  returning r.* into updated;

  -- The created case or task keeps the report as it stood and as conversion
  -- left it, so undoing the creation puts the report back.
  learning_report := pg_catalog.jsonb_build_object('intake_report', pg_catalog.jsonb_build_object('id', report_row.id,
    'before', private.learning_intake_report_fields(report_row), 'after', private.learning_intake_report_fields(updated)));
  if p_target = 'case' then
    perform private.notify_case_opened(target_id);
    perform private.learning_casework_journal('case_intake_convert', target_id, false, learning_report);
  elsif p_target = 'task' then
    learning_parent := private.learning_journal_append('task_create', 'public.chapter_tasks', target_id::text, null,
      private.learning_fingerprint(private.learning_task_state(target_id) - 'order_index'), null, learning_report);
    perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_id::text, learning_parent,
      private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_id::text)), null, '{}'::jsonb);
  end if;
  if p_scoped then return pg_catalog.jsonb_build_object('target',p_target,'targetId',target_id); end if;
  return pg_catalog.jsonb_build_object(
    'report', pg_catalog.to_jsonb(updated),
    'target', p_target,
    'targetId', target_id
  );
end;
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;
