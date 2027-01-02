-- Compass reads shared case graph admission.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_compass_case_context(uuid)', '7df859ee684c5024edd1d98286fc40a2'),
    ('public.get_compass_field_notes_packet_context(uuid,uuid[])', '78c0b987d67ea7340d4f56708c818c78'),
    ('public.get_compass_nudges()', 'a905d4ead1632b526b08b133eb0da2be'),
    ('public.get_compass_staff_data_context(text[])', 'f8f0ab617dcb2a8fa66ddd70ed3bc816'),
    ('public.get_my_compass_training_export()', '2a1b14770c6666fbd9dcc5c54d580b3f'),
    ('public.list_compass_pinned_answers()', '96928e1bae466bd61101fcbfe3e46078'),
    ('public.get_knowledge_file_storage_target(uuid,uuid,text)', 'cdeb2de0ca7a7562b476825548b0cee5')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- public.get_compass_case_context(uuid): from 20261123104000_case_deadline_time_zones.sql; only the gate line changes.
create or replace function public.get_compass_case_context(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  include_narrative boolean;
  case_row public.member_cases%rowtype;
  facts jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if org is null
     or not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.case_help') then
    raise exception 'case help is turned off' using errcode = '55000';
  end if;
  include_narrative := private.organization_feature_enabled(org, 'features.ai_assistant.case_context_includes_narrative');

  select c.* into case_row
  from public.member_cases c
  where c.id = p_case_id
    and c.organization_id = org
    and private.casework_can_read(c.id);
  if case_row.id is null then
    raise exception 'case unavailable' using errcode = 'P0002';
  end if;

  facts := pg_catalog.jsonb_build_object(
    'status', case_row.status,
    'step', case_row.step,
    'openedDaysAgo', greatest(0, (private.local_day(case_row.time_zone, pg_catalog.now()) - private.local_day(case_row.time_zone, case_row.created_at))),
    'lastChangeDaysAgo', greatest(0, (private.local_day(case_row.time_zone, pg_catalog.now()) - private.local_day(case_row.time_zone, case_row.updated_at))),
    'caseDeadlineInDays', case when case_row.deadline is null then null else (case_row.deadline - private.local_day(case_row.time_zone, pg_catalog.now())) end,
    'deadlines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', deadline.kind, 'status', deadline.status,
        'dueInDays', pg_catalog.floor(extract(epoch from (deadline.due_at - pg_catalog.now())) / 86400.0)::integer
      ) order by deadline.due_at)
      from (
        select d.kind, d.status, d.due_at
        from public.casework_deadlines d
        where d.case_id = case_row.id and d.status = 'active'
        order by d.due_at, d.id
        limit 10
      ) deadline
    ), '[]'::jsonb),
    'timeline', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('type', event.kind, 'daysAgo', event.days_ago) order by event.at)
      from (
        select kind, at, greatest(0, (private.local_day(case_row.time_zone, pg_catalog.now()) - private.local_day(case_row.time_zone, at))) as days_ago
        from (
          select 'step_advanced'::text as kind, t.created_at as at
          from public.casework_step_transitions t where t.case_id = case_row.id
          union all
          select 'case_note'::text, u.created_at from public.member_case_updates u where u.case_id = case_row.id and u.learning_undone_at is null
          union all
          select 'outcome_recorded'::text, o.updated_at from public.member_case_outcomes o where o.case_id = case_row.id
        ) events
        order by at desc
        limit 12
      ) event
    ), '[]'::jsonb)
  );

  if include_narrative then
    facts := facts || pg_catalog.jsonb_build_object(
      'title', case_row.title,
      'notes', coalesce((
        select pg_catalog.jsonb_agg(note.body order by note.created_at)
        from (
          select u.body, u.created_at from public.member_case_updates u
          where u.case_id = case_row.id and u.learning_undone_at is null
          order by u.created_at desc
          limit 3
        ) note
      ), '[]'::jsonb));
  end if;

  return pg_catalog.jsonb_build_object(
    'organization_id', org,
    'includesNarrative', include_narrative,
    'data', facts
  );
end;
end;
$function$;

-- public.get_compass_field_notes_packet_context(uuid,uuid[]): from 20261202042836_case_deadline_zones_remaining_readers.sql; only the gate line changes.
create or replace function public.get_compass_field_notes_packet_context(p_task_id uuid, p_note_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  note_limit integer;
  task_row public.chapter_tasks%rowtype;
  notes jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if org is null
     or not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.field_notes_packet') then
    raise exception 'field notes packets are turned off' using errcode = '55000';
  end if;
  if p_note_ids is null or pg_catalog.array_length(p_note_ids, 1) is null then
    raise exception 'select at least one field note' using errcode = '22023';
  end if;
  note_limit := private.organization_limit(org, 'limits.ai_assistant.packet_notes');

  select t.* into task_row
  from public.chapter_tasks t
  join public.member_profiles p
    on p.id = caller
   and p.chapter_id = t.chapter_id
  where t.id = p_task_id
    and t.deleted_at is null;
  if task_row.id is null then
    raise exception 'task unavailable' using errcode = 'P0002';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'daysAgo', note.days_ago, 'body', note.body) order by note.created_at), '[]'::jsonb)
    into notes
  from (
    select c.body, c.created_at,
           greatest(0, (private.local_day(packet_zone.zone) - private.local_day(packet_zone.zone, c.created_at))) as days_ago
    from public.chapter_task_comments c
    cross join (select private.record_time_zone((select ch.organization_id from public.chapters ch where ch.id = task_row.chapter_id), task_row.chapter_id, null) as zone) packet_zone
    where c.task_id = task_row.id
      and c.chapter_id = task_row.chapter_id
      and c.id = any(p_note_ids)
    order by c.created_at, c.id
    limit note_limit
  ) note;

  return pg_catalog.jsonb_build_object(
    'organization_id', org,
    'noteLimit', note_limit,
    'data', pg_catalog.jsonb_build_object('title', task_row.title, 'notes', notes)
  );
end;
end;
$function$;

-- public.get_compass_nudges(): from 20261003057000_compass_action_offers_and_nudges.sql; only the gate line changes.
create or replace function public.get_compass_nudges()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  chapter text;
  overdue_cases integer;
  open_patterns integer;
  open_reports integer;
  staff_nudges jsonb;
  member_nudges jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if org is null
     or not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.contextual_nudges') then
    return pg_catalog.jsonb_build_object('enabled', false, 'staff', '[]'::jsonb, 'member', '[]'::jsonb);
  end if;
  chapter := private.current_member_chapter();
  staff_nudges := '[]'::jsonb;
  member_nudges := '[]'::jsonb;

  -- The casework dashboard's own open-case scope (organization and chapter,
  -- then private.casework_staff_can_access) and its overdue rule.
  if chapter is not null and private.actor_has_chapter_staff_role(caller, chapter) then
    select pg_catalog.count(distinct deadline.case_id)::integer into overdue_cases
    from public.casework_deadlines deadline
    join private.casework_dashboard_open_cases() visible on visible.case_id = deadline.case_id
    where deadline.status in ('active', 'extended')
      and deadline.due_at < pg_catalog.now();
    if overdue_cases > 0 then
      staff_nudges := staff_nudges || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', 'overdue-cases', 'count', overdue_cases, 'urgent', overdue_cases >= 2));
    end if;
  end if;

  -- The casework_retaliation_patterns_staff policy predicate, applied explicitly.
  select pg_catalog.count(*)::integer into open_patterns
  from public.casework_retaliation_patterns pattern
  where pattern.organization_id = org
    and pattern.status in ('flagged', 'investigating')
    and (
      (pattern.chapter_id is not null and private.member_has_chapter_role(pattern.chapter_id, array['coordinator', 'advisor', 'admin', 'vp']))
      or private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp'])
    );
  if open_patterns > 0 then
    staff_nudges := staff_nudges || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'retaliation-patterns', 'count', open_patterns, 'urgent', true));
  end if;

  -- The member's own open retaliation reports, the rows the
  -- casework_retaliation_reports_read policy already shows the reporter.
  select pg_catalog.count(*)::integer into open_reports
  from public.casework_retaliation_reports report
  where report.organization_id = org
    and report.reporter_user_id = caller
    and report.status in ('submitted', 'in_review');
  if open_reports > 0 then
    member_nudges := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'retaliation-flag', 'count', open_reports, 'urgent', true));
  end if;

  return pg_catalog.jsonb_build_object('enabled', true, 'staff', staff_nudges, 'member', member_nudges);
end;
end;
$function$;

-- public.get_compass_staff_data_context(text[]): from 20261128024428_dashboard_deadline_tiles_count_next_deadline.sql; only the gate line changes.
create or replace function public.get_compass_staff_data_context(p_topics text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  chapter text;
  topics text[];
  data jsonb;
  part jsonb;
  tally jsonb;
  snapshot jsonb;
  snapshot_read boolean;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  -- The Compass organization: the quota organization the dispatch gate binds.
  org := private.member_organization_for(caller);
  chapter := private.current_member_chapter();
  if org is null
     or not (
       private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       or private.actor_has_chapter_staff_role(caller, chapter)
     ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.staff_data_answers') then
    raise exception 'staff data answers are turned off' using errcode = '55000';
  end if;
  data := '{}'::jsonb;
  snapshot_read := false;

  select coalesce(pg_catalog.array_agg(distinct topic order by topic), array[]::text[]) into topics
  from pg_catalog.unnest(coalesce(p_topics, array[]::text[])) topic;
  if pg_catalog.cardinality(topics) not between 1 and 5
     or not topics <@ array['caseload', 'outcomes', 'membership', 'health', 'bargaining'] then
    raise exception 'topics invalid' using errcode = '22023';
  end if;

  if 'caseload' = any(topics) then
    begin
      perform private.casework_dashboard_require_staff();
      select pg_catalog.jsonb_build_object(
        'openByStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', s.step, 'cases', s.case_count) order by s.case_count desc, s.step), '[]'::jsonb)
          from public.casework_dashboard_open_cases_by_step() s),
        'overdue', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'kind', o.kind, 'deadlines', o.deadline_count, 'cases', o.case_count,
            'oldestDaysOverdue', o.oldest_days_overdue
          ) order by o.kind), '[]'::jsonb)
          from private.casework_dashboard_next_overdue() o),
        'dueSoon', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'daysOut', d.days_out, 'deadlines', d.deadline_count, 'cases', d.case_count) order by d.days_out), '[]'::jsonb)
          from public.casework_dashboard_deadlines_due_soon() d),
        'medianDaysPerStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', m.step, 'medianDays', m.median_days, 'transitions', m.transition_count) order by m.step), '[]'::jsonb)
          from public.casework_dashboard_median_days_per_step() m)
      ) into part;
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('caseload', part);
  end if;

  if 'outcomes' = any(topics) then
    begin
      part := public.get_coordinator_kpis();
      part := pg_catalog.jsonb_build_object(
        'openCases', part -> 'openCases', 'resolved', part -> 'resolved',
        'resolutionRate', part -> 'resolutionRate', 'inArbitration', part -> 'inArbitration',
        'byStep', part -> 'byStep', 'byArticle', part -> 'byArticle');
      -- Recorded outcomes under get_coordinator_kpis' own two bounds (tenant:
      -- the caller's organization and chapter, or a case the caller holds an
      -- active grant for while staff_can_see_user admits them (20261022171901,
      -- #5748); visibility:
      -- private.casework_staff_can_access per case), reached only after that
      -- coordinator-only call succeeded. The bucket is the closed outcome
      -- vocabulary, never the summary.
      select coalesce(pg_catalog.jsonb_object_agg(counted.outcome, counted.total), '{}'::jsonb) into tally
      from (
        select outcome_row.outcome, pg_catalog.count(*) as total
        from public.member_case_outcomes outcome_row
        join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) case_row on case_row.id = outcome_row.case_id
        where (
            (case_row.organization_id = org and case_row.chapter_id = chapter)
            or (
              case_row.id in (
                select g.case_id
                from public.casework_access_grants g
                where g.grantee_user_id = (select auth.uid())
                  and g.revoked_at is null
              )
              and public.staff_can_see_user(case_row.user_id, 'coordinator')
            )
          )
          and private.casework_staff_can_read(case_row.id)
          and not private.organization_is_platform(case_row.organization_id)
        group by outcome_row.outcome
      ) counted;
      part := part || pg_catalog.jsonb_build_object('byOutcome', tally);
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('outcomes', part);
  end if;

  if 'membership' = any(topics) or 'health' = any(topics) then
    begin
      snapshot := public.get_organization_analytics_snapshot();
      snapshot_read := (snapshot ->> 'organizationId')::uuid is not distinct from org;
    exception when others then
      snapshot_read := false;
    end;
  end if;

  if 'membership' = any(topics) then
    data := data || pg_catalog.jsonb_build_object('membership', case when snapshot_read then
      pg_catalog.jsonb_build_object(
        'privacyThreshold', snapshot -> 'privacyThreshold',
        'chapters', snapshot -> 'chapters',
        'usageWindows', snapshot -> 'usageWindows')
      else pg_catalog.jsonb_build_object('unavailable', true) end);
  end if;

  if 'health' = any(topics) then
    begin
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', item ->> 'chapterId', 'label', item ->> 'chapterName',
          'memberCount', item -> 'memberCount', 'score', item -> 'score',
          'drivers', item -> 'drivers',
          'trend', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'measuredOn', point ->> 'measuredOn', 'score', point -> 'score')), '[]'::jsonb)
            from pg_catalog.jsonb_array_elements(coalesce(item -> 'trend', '[]'::jsonb)) point)
        )), '[]'::jsonb) into part
      from pg_catalog.jsonb_array_elements(coalesce(public.get_chapter_health_portfolio(), '[]'::jsonb)) item
      join public.chapters chapter on chapter.id = item ->> 'chapterId' and chapter.organization_id = org;
    exception when insufficient_privilege then
      part := null;
    end;
    data := data || pg_catalog.jsonb_build_object('health', pg_catalog.jsonb_build_object(
      'privacyThreshold', case when snapshot_read then snapshot -> 'privacyThreshold' else null end,
      'chapters', coalesce(part, '[]'::jsonb),
      'series', case when snapshot_read then snapshot -> 'series' else '[]'::jsonb end,
      'chapterLabels', case when snapshot_read then (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', chapter_row ->> 'id', 'label', chapter_row ->> 'label')), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(coalesce(snapshot -> 'chapters', '[]'::jsonb)) chapter_row
      ) else '[]'::jsonb end,
      'engagementCounts', case when snapshot_read then snapshot -> 'engagementCounts' else '[]'::jsonb end,
      'unavailable', part is null and not snapshot_read));
  end if;

  if 'bargaining' = any(topics) then
    -- Status counts over the workspaces the caller could read: the
    -- casework_bargaining_*_staff policy predicate (chapter staff of the
    -- workspace's chapter), applied explicitly. Titles and bodies are never read.
    select pg_catalog.jsonb_build_object(
      'workspacesByStatus', coalesce((
        select pg_catalog.jsonb_object_agg(counted.status, counted.total)
        from (
          select workspace.status, pg_catalog.count(*) as total
          from public.casework_bargaining_workspaces workspace
          where workspace.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by workspace.status
        ) counted), '{}'::jsonb),
      'proposalsBySideAndStatus', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'side', counted.side, 'status', counted.status, 'proposals', counted.total)
          order by counted.side, counted.status)
        from (
          select proposal.side, proposal.status, pg_catalog.count(*) as total
          from public.casework_bargaining_proposals proposal
          join public.casework_bargaining_workspaces workspace
            on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
          where proposal.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by proposal.side, proposal.status
        ) counted), '[]'::jsonb),
      'responsesDueWithin7Days', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at >= pg_catalog.now()
          and proposal.response_due_at < pg_catalog.now() + interval '7 days'),
      'responsesOverdue', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at < pg_catalog.now())
    ) into part;
    data := data || pg_catalog.jsonb_build_object('bargaining', part);
  end if;

  return pg_catalog.jsonb_build_object('organization_id', org, 'topics', pg_catalog.to_jsonb(topics), 'data', data);
end;
end;
$function$;

-- public.get_my_compass_training_export(): from 20261027060200_compass_training_retention.sql; only the gate line changes.
create or replace function public.get_my_compass_training_export() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare caller uuid;
begin
  perform private.lock_case_graph_read();
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then raise exception 'not authorized' using errcode = '42501'; end if;
  return jsonb_build_object('consents', private.account_lifecycle_export_compass_training_member_consents(caller),
    'samples', private.account_lifecycle_export_compass_training_samples(caller));
end;
$$;

-- public.list_compass_pinned_answers(): from 20261003057000_compass_action_offers_and_nudges.sql; only the gate line changes.
create or replace function public.list_compass_pinned_answers()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  pins jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.action_offers') then
    return '[]'::jsonb;
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', answer.id, 'threadId', answer.thread_id, 'answer', answer.body,
      'sources', coalesce(answer.sources, '[]'::jsonb), 'pinnedAt', answer.pinned_at,
      'question', (
        select asked.body from public.member_guide_messages asked
        where asked.user_id = caller and asked.thread_id = answer.thread_id
          and asked.role = 'user' and asked.created_at <= answer.created_at
        order by asked.created_at desc limit 1)
    ) order by answer.pinned_at desc), '[]'::jsonb)
  into pins
  from (
    select m.id, m.thread_id, m.body, m.sources, m.pinned_at, m.created_at
    from public.member_guide_messages m
    where m.user_id = caller and m.role = 'assistant' and m.pinned_at is not null
    order by m.pinned_at desc
    limit 6
  ) answer;
  return pins;
end;
end;
$function$;

-- public.get_knowledge_file_storage_target(uuid,uuid,text): from 20261008045100_knowledge_external_url_files_refused.sql; only the gate line changes.
create or replace function public.get_knowledge_file_storage_target(p_file_id uuid, p_storage_handle uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
begin
  if not private.mfa_satisfied() or p_mode not in ('upload', 'steward_download', 'catalog_download') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into file from public.organization_knowledge_files source
  where source.id = p_file_id and source.organization_id = org;
  if not found or file.storage_handle is distinct from p_storage_handle then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_mode = 'upload' then
    if file.created_by is distinct from (select auth.uid())
       or file.review_status <> 'pending_scan' then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif p_mode = 'steward_download' then
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    perform private.mi1_w2_download_knowledge_file(file.id, false);
  else
    perform private.mi1_w2_download_knowledge_file(file.id, true);
  end if;
  if file.storage_kind is distinct from 'organization_storage' then
    raise exception 'file is not stored here' using errcode = '22023', detail = 'knowledge_file_external_unsupported';
  end if;
  return pg_catalog.jsonb_build_object(
    'fileId', file.id,
    'bucketId', 'organization-knowledge',
    'objectName', file.storage_path,
    'fileName', file.file_name,
    'mimeType', file.mime_type,
    'storageHandle', file.storage_handle
  );
end;
end;
$function$;

-- Refresh only the reviewed hashes of the functions changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
  ('get_compass_case_context','get_compass_field_notes_packet_context','get_compass_nudges',
   'get_compass_staff_data_context','get_my_compass_training_export','list_compass_pinned_answers',
   'get_knowledge_file_storage_target')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;
