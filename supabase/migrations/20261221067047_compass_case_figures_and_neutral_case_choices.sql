-- Compass case figures and neutral case choices.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $pins$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('public.get_compass_staff_data_context(text[])', '0430eabb7ed2b13fbe8244c55d7349ff'),
      ('public.get_compass_nudges()', '3d364cbb798b04a26d85ef60425d88ca'),
      ('public.get_administrative_evidence_desk(integer, text)', 'b9e442f242e1c86f81b930c26732b9cb')
    ) as pins(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(pin.signature)) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$pins$;

create or replace function private.compass_case_figures_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select public.member_has_role(array['steward', 'coordinator'])
    and not public.member_has_role(array['advisor', 'admin', 'vp']);
$function$;
revoke all on function private.compass_case_figures_allowed() from public, anon, authenticated, service_role;
comment on function private.compass_case_figures_allowed() is '#15855: whether Compass may give this caller a case figure: a Steward or Grievance coordinator in the selected chapter who holds none of the Advisor, Admin and President roles. False when no role can be confirmed.';

-- public.get_compass_staff_data_context: from 20261211074500_coordinator_kpis_change_guard.sql.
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
  floor_size integer;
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
      if not private.compass_case_figures_allowed() then
        raise exception 'case figures are not for this role' using errcode = '42501';
      end if;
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
      if not private.compass_case_figures_allowed() then
        raise exception 'case figures are not for this role' using errcode = '42501';
      end if;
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
      -- vocabulary, never the summary. #13932: every outcome of that
      -- vocabulary is named, and a tally under the organization's small-group
      -- floor (never under 25; zero included) is null, never 1 or 0, as the
      -- counts passed through above are; the payload names the floor.
      floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');
      select pg_catalog.jsonb_object_agg(vocabulary.outcome,
          case when coalesce(counted.total, 0) < floor_size then null else coalesce(counted.total, 0) end)
        into tally
      from pg_catalog.unnest(array['upheld', 'settled', 'withdrawn', 'denied', 'other']) as vocabulary(outcome)
      left join (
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
      ) counted on counted.outcome = vocabulary.outcome;
      part := part || pg_catalog.jsonb_build_object('byOutcome', tally, 'floor', floor_size);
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
revoke all on function public.get_compass_staff_data_context(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_compass_staff_data_context(text[]) to authenticated;

-- public.get_compass_nudges: from 20261206104160_compass_reads_shared_case_graph_admission.sql.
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
  -- then private.casework_staff_can_access) and its overdue rule, for a Steward
  -- or Grievance coordinator only (#15855).
  if chapter is not null and private.actor_has_chapter_staff_role(caller, chapter)
     and private.compass_case_figures_allowed() then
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
revoke all on function public.get_compass_nudges() from public, anon, authenticated, service_role;
grant execute on function public.get_compass_nudges() to authenticated;

-- public.get_administrative_evidence_desk: from 20261206104170_evidence_history_current_target_names.sql.
CREATE OR REPLACE FUNCTION public.get_administrative_evidence_desk(p_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_org uuid := private.require_administrative_evidence_staff();
  page_offset integer;
  -- p_query is kept so clients cached before October 3, 2026 keep resolving
  -- this signature; it is still length-bounded but no longer searches anything.
  search_query text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if p_page < 0 or p_page > 10000 then raise exception 'invalid evidence page' using errcode='22023'; end if;
  if pg_catalog.char_length(search_query) > 200 then raise exception 'evidence search is too long' using errcode='22023'; end if;
  page_offset := p_page * 25;
  return pg_catalog.jsonb_build_object(
    'fieldNoteBlocks', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', b.id, 'sourceId', b.source_id, 'sourceTitle', s.title, 'sourceType', s.source_type,
      'provenance', s.provenance, 'issueKey', b.issue_key, 'body', b.body,
      'annotation', b.annotation, 'packetState', b.packet_state, 'updatedAt', b.updated_at
    ) order by b.updated_at desc, b.id desc) from (select * from public.organization_field_note_blocks where organization_id = caller_org order by updated_at desc, id desc limit 25 offset page_offset) b join public.organization_field_note_sources s on s.id = b.source_id and s.organization_id = caller_org), '[]'::jsonb),
    'packets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'issueKey', p.issue_key, 'title', p.title, 'body', p.body,
      'status', p.status, 'updatedAt', p.updated_at
    ) order by p.updated_at desc, p.id desc) from (select * from public.organization_field_note_packets where organization_id = caller_org order by updated_at desc, id desc limit 25 offset page_offset) p), '[]'::jsonb),
    'actions', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('targetKind','field_note_block','actionKey','include','label','Include evidence in packet'),
      pg_catalog.jsonb_build_object('targetKind','field_note_block','actionKey','exclude','label','Exclude evidence from packet'),
      pg_catalog.jsonb_build_object('targetKind','field_note_packet','actionKey','mark_review_ready','label','Mark packet review ready'),
      pg_catalog.jsonb_build_object('targetKind','member_case','actionKey','case_record_review','label','Record case review'),
      pg_catalog.jsonb_build_object('targetKind','chapter_task','actionKey','task_record_review','label','Record task review'),
      pg_catalog.jsonb_build_object('targetKind','member_profile','actionKey','member_record_review','label','Record member review')
    ),
    'actionTargets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'targetKind', t.target_kind, 'id', t.id, 'label', t.label
    ) || coalesce(t.case_row, '{}'::jsonb) order by t.target_kind, t.label, t.id) from (
      -- #15855: a case is chosen by its reference and the neutral row line
      -- (private.case_row_title), never by a topic the row rule holds back. The
      -- parts travel beside the label so the page can say the line in the
      -- reader's language. Only the 25 cases of the page are named.
      (select 'member_case'::text as target_kind, listed.id, listed.reference || ' · ' || listed.row_title as label,
         pg_catalog.jsonb_build_object('reference', listed.reference, 'caseType', listed.case_type, 'step', listed.step,
           'title', listed.row_title, 'topicShown', private.case_row_topic_shown(listed.id)) as case_row
       from (
         select recent.*, private.case_row_title(recent.id) as row_title
         from (
           select cs.id, cs.reference, cs.case_type, cs.step
           from public.member_cases cs
           where cs.organization_id=caller_org and cs.learning_undone_at is null
           order by cs.updated_at desc, cs.id desc limit 25 offset page_offset
         ) recent
       ) listed)
      union all
      (select 'chapter_task'::text, task.id, task.title, null::jsonb
       from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
       where chapter.organization_id=caller_org and task.deleted_at is null
         and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id)
       order by task.updated_at desc, task.id desc limit 25 offset page_offset)
      union all
      (select 'member_profile'::text, profile.id, profile.full_name, null::jsonb
       from public.organization_memberships membership join public.member_profiles profile on profile.id=membership.user_id
       where membership.organization_id=caller_org and membership.status='active' order by profile.full_name, profile.id limit 25 offset page_offset)
    ) t), '[]'::jsonb),
    'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'targetKind', r.target_kind, 'targetId', r.target_id,
      'targetLabel', r.target_label,
      -- #12777: the target's current name, under the same scope as actionTargets
      -- (an active member of this organization, a live task in the caller's chapter),
      -- so history names every authorized target, not only the first 25 listed.
      'targetName', case r.target_kind
        when 'member_profile' then (select nullif(pg_catalog.btrim(profile.full_name), '')
          from public.organization_memberships membership join public.member_profiles profile on profile.id=membership.user_id
          where membership.organization_id=caller_org and membership.status='active' and profile.id=r.target_id)
        when 'chapter_task' then (select nullif(pg_catalog.btrim(task.title), '')
          from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
          where task.id=r.target_id and chapter.organization_id=caller_org and task.deleted_at is null
            and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id))
      end,
      'actionKey', r.action_key, 'note', r.note, 'previousState', r.previous_state,
      'resultingState', r.resulting_state, 'createdAt', r.created_at,
      'actorLabel', coalesce(nullif(pg_catalog.btrim(actor.full_name),''), case when r.actor_user_id is null then 'Deleted user' else 'User ' || pg_catalog.substr(r.actor_user_id::text,1,8) end)
    ) order by r.created_at desc, r.id desc)
    from (select * from public.organization_object_action_runs where organization_id = caller_org order by created_at desc, id desc limit 25 offset page_offset) r
    left join public.member_profiles actor on actor.id=r.actor_user_id), '[]'::jsonb),
    'page', p_page,
    'pageSize', 25,
    'hasNext', pg_catalog.jsonb_build_object(
      'notes', greatest((select pg_catalog.count(*) from public.organization_field_note_blocks where organization_id=caller_org), (select pg_catalog.count(*) from public.organization_field_note_packets where organization_id=caller_org)) > page_offset + 25,
      'actions', greatest(
        (select pg_catalog.count(*) from public.organization_object_action_runs where organization_id=caller_org),
        (select pg_catalog.count(*) from public.organization_field_note_blocks where organization_id=caller_org),
        (select pg_catalog.count(*) from public.organization_field_note_packets where organization_id=caller_org),
        (select pg_catalog.count(*) from public.member_cases cs where cs.organization_id=caller_org and cs.learning_undone_at is null),
        (select pg_catalog.count(*) from public.chapter_tasks task join public.chapters chapter on chapter.id=task.chapter_id
          where chapter.organization_id=caller_org and task.deleted_at is null
            and exists (select 1 from public.member_profiles caller_profile where caller_profile.id=auth.uid() and caller_profile.chapter_id=task.chapter_id)),
        (select pg_catalog.count(*) from public.organization_memberships where organization_id=caller_org and status='active')
      ) > page_offset + 25
    )
  );
end;
$function$;
revoke all on function public.get_administrative_evidence_desk(integer, text) from public, anon, authenticated, service_role;
grant execute on function public.get_administrative_evidence_desk(integer, text) to authenticated;

-- Refresh only the reviewed hashes of the functions changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='public'
  and pg_catalog.split_part(object_name,'(',1) in ('get_compass_staff_data_context','get_compass_nudges','get_administrative_evidence_desk')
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
