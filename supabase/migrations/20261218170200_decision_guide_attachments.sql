begin;
do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.save_organization_survey_draft(jsonb)'))
    is distinct from 'add570169276f31c0575cb349f7fe0ea' then
    raise exception 'unreviewed predecessor: public.save_organization_survey_draft(jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('private.mi1_w2_project_survey(uuid)'))
    is distinct from 'b931625f27495b0f17460556ea22d08e' then
    raise exception 'unreviewed predecessor: private.mi1_w2_project_survey(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('private.engagement_member_snapshot_scoped()'))
    is distinct from 'f667d328ddf2605a45c76253e683633c' then
    raise exception 'unreviewed predecessor: private.engagement_member_snapshot_scoped()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.get_staff_engagement_snapshot()'))
    is distinct from '014a75cf39e4dcd1b588099df25bc4b1' then
    raise exception 'unreviewed predecessor: public.get_staff_engagement_snapshot()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.save_organization_live_poll(jsonb)'))
    is distinct from '59b1108855b17e370d031dca2da05366' then
    raise exception 'unreviewed predecessor: public.save_organization_live_poll(jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.publish_organization_survey_with_operations(jsonb,jsonb)'))
    is distinct from '63335bc90d52c79a0fb4d309a83f5b90' then
    raise exception 'unreviewed predecessor: public.publish_organization_survey_with_operations(jsonb,jsonb)' using errcode = '55000';
  end if;
end;
$guard$;

-- REQ-UNIONGROUND-DECISION-GUIDE-ATTACHMENT-FOUNDATION-20261217
-- A guide has no ACL, URL, or submissions. A snapshot is stored on its
-- existing parent, allowing the parent's read, retention, and tenancy rules
-- to govern the guide as well. A null guide keeps old clients compatible.

create function private.decision_guide_keys(value jsonb, expected text[])
returns boolean language sql immutable strict set search_path = '' as $$
  select case when pg_catalog.jsonb_typeof(value) = 'object'
    then value ?& expected
      and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(value)) = pg_catalog.cardinality(expected)
    else false end
$$;

create function private.decision_guide_text(value jsonb)
returns boolean language sql immutable strict set search_path = '' as $$
  -- Match the shared reader's trim and Unicode control-character checks.
  select pg_catalog.jsonb_typeof(value) = 'string'
    and pg_catalog.char_length(value #>> '{}') between 1 and 120
    and not exists (
      select 1 from (values
        (pg_catalog.ascii(pg_catalog.left(value #>> '{}', 1))),
        (pg_catalog.ascii(pg_catalog.right(value #>> '{}', 1)))
      ) as boundary(codepoint)
      where codepoint in (32, 160, 5760, 8232, 8233, 8239, 8287, 12288, 65279)
        or codepoint between 8192 and 8202
    )
    and (value #>> '{}') collate pg_catalog."C" !~
      ('[' || pg_catalog.chr(1) || '-' || pg_catalog.chr(31) || pg_catalog.chr(127) || '-' || pg_catalog.chr(159) || ']')
$$;

-- The byte cap is checked before opening arrays. Stop expanding at the depth
-- limit as well; a decision at that depth is refused, not truncated.
create function private.valid_decision_guide(guide jsonb)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  valid boolean;
begin
  if pg_catalog.octet_length(guide::text) > 64000
    or not private.decision_guide_keys(guide, array['version','title','start','finish','steps'])
    or guide -> 'version' is distinct from '1'::jsonb
    or not private.decision_guide_text(guide -> 'title')
    or not private.decision_guide_text(guide -> 'start')
    or not private.decision_guide_text(guide -> 'finish')
    or pg_catalog.jsonb_typeof(guide -> 'steps') is distinct from 'array' then
    return false;
  end if;
  with recursive steps(step, depth) as (
    select item, 0
    from pg_catalog.jsonb_array_elements(guide -> 'steps') as item
    union all
    select child, parent.depth + 1
    from steps parent
    cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(parent.step -> 'branches') = 'array'
           then parent.step -> 'branches' else '[]'::jsonb end
    ) as branch
    cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(branch -> 'steps') = 'array'
           then branch -> 'steps' else '[]'::jsonb end
    ) as child
    where parent.depth < 4 and parent.step ->> 'type' = 'decision'
  )
  select pg_catalog.count(*) <= 32 and coalesce(pg_catalog.bool_and(
    case step ->> 'type'
      when 'action' then private.decision_guide_keys(step,array['type','label'])
        and private.decision_guide_text(step -> 'label')
      when 'decision' then private.decision_guide_keys(step,array['type','label','branches'])
        and private.decision_guide_text(step -> 'label') and depth < 4
        and case when pg_catalog.jsonb_typeof(step -> 'branches') = 'array'
          then pg_catalog.jsonb_array_length(step -> 'branches') = 2
            and pg_catalog.lower(step #>> '{branches,0,label}') <> pg_catalog.lower(step #>> '{branches,1,label}')
            and not exists (
              select 1 from pg_catalog.jsonb_array_elements(step -> 'branches') as b
              where not coalesce(
                private.decision_guide_keys(b,array['label','steps']) and private.decision_guide_text(b -> 'label')
                and case when pg_catalog.jsonb_typeof(b -> 'steps') = 'array'
                    then pg_catalog.jsonb_array_length(b -> 'steps') > 0 else false end, false
              )
            )
          else false end
      else false
    end is true
  ),true)
  into valid
  from steps;
  return valid;
end;
$$;

revoke all on function private.decision_guide_keys(jsonb,text[]) from public, anon, authenticated, service_role;
revoke all on function private.decision_guide_text(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.valid_decision_guide(jsonb) from public, anon, authenticated, service_role;

alter table public.member_broadcasts add column decision_guide jsonb
  check (decision_guide is null or private.valid_decision_guide(decision_guide));
alter table public.organization_live_polls add column decision_guide jsonb
  check (decision_guide is null or private.valid_decision_guide(decision_guide));
alter table public.organization_surveys add column decision_guide jsonb
  check (decision_guide is null or private.valid_decision_guide(decision_guide));

create function private.freeze_published_notice_decision_guide()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Only the publishing transaction may fill the new notice's snapshot.
  if new.decision_guide is not distinct from old.decision_guide
    or (old.decision_guide is null and old.published_at = pg_catalog.now()) then
    return new;
  end if;
  raise exception 'A published decision guide cannot be changed.' using errcode = '55000';
end;
$$;

create function private.freeze_published_poll_decision_guide()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.decision_guide is not distinct from old.decision_guide or old.state = 'draft' then
    return new;
  end if;
  raise exception 'A published decision guide cannot be changed.' using errcode = '55000';
end;
$$;

create function private.freeze_published_survey_decision_guide()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.decision_guide is not distinct from old.decision_guide or old.status = 'draft' then
    return new;
  end if;
  raise exception 'A published decision guide cannot be changed.' using errcode = '55000';
end;
$$;

revoke all on function private.freeze_published_notice_decision_guide(), private.freeze_published_poll_decision_guide(),
  private.freeze_published_survey_decision_guide() from public, anon, authenticated, service_role;
create trigger freeze_notice_decision_guide before update of decision_guide on public.member_broadcasts
  for each row execute function private.freeze_published_notice_decision_guide();
create trigger freeze_poll_decision_guide before update of decision_guide on public.organization_live_polls
  for each row execute function private.freeze_published_poll_decision_guide();
create trigger freeze_survey_decision_guide before update of decision_guide on public.organization_surveys
  for each row execute function private.freeze_published_survey_decision_guide();

-- No SELECT grants are added to the parent. This invoker uses exactly the
-- notice RLS applied to its normal member read, including immediate revocation.
create function public.get_member_notice_decision_guides(p_notice_ids text[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_object_agg(n.id, n.decision_guide), '{}'::jsonb)
  from public.member_broadcasts n
  where pg_catalog.cardinality(p_notice_ids) between 1 and 32
    and n.id = any(p_notice_ids)
    and n.retracted_at is null
    and n.decision_guide is not null
$$;
revoke all on function public.get_member_notice_decision_guides(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_member_notice_decision_guides(text[]) to authenticated;

-- The existing writer still decides whether the caller may post to the
-- explicitly selected audience and whether the daily limit is exhausted. Its
-- insert, attachment, and receipt all commit together or roll back together.
create function public.publish_notice_with_decision_guide(
  p_title text, p_body text, p_locale text, p_audience_scope text,
  p_chapter text, p_unit uuid, p_committee uuid, p_group uuid,
  p_decision_guide jsonb, p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize retries and take the same first lock as each parent writer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  operation text := 'publish_notice_with_guide';
  fingerprint jsonb;
  result jsonb;
begin
  if actor is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'notice access required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or not coalesce(private.valid_decision_guide(p_decision_guide), false) then
    raise exception 'A valid decision guide and operation key are required.' using errcode = '22023';
  end if;

  -- Keep only the request hash in the retry receipt. Guide text lives on the
  -- notice and follows its retention; the receipt cannot recover that text.
  fingerprint := pg_catalog.to_jsonb(pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_array(actor, p_title, p_body, p_locale, p_audience_scope,
      p_chapter, p_unit, p_committee, p_group, p_decision_guide)::text, 'UTF8'), 'sha256'), 'hex'));
  result := private.member_operations_replay(org, operation, p_idempotency_key, fingerprint);
  if result is not null then
    return result;
  end if;

  case
    when p_audience_scope = 'group' and p_group is not null and p_unit is null and p_committee is null then
      result := public.publish_group_notice(p_group, p_title, p_body, p_locale, null);
    when p_audience_scope = 'organization' and p_group is null and p_unit is null and p_committee is null then
      result := public.publish_member_broadcast(p_title, p_body, p_locale, 'organization', null);
    when p_audience_scope = 'chapter' and p_chapter is not null and p_group is null and not (p_unit is not null and p_committee is not null) then
      result := public.publish_chapter_office_notice(p_chapter, p_title, p_body, p_locale, p_unit, p_committee, null);
    else raise exception 'A valid notice audience is required.' using errcode = '22023';
  end case;

  update public.member_broadcasts n
    set decision_guide = p_decision_guide
    where n.id = result ->> 'broadcastId' and n.created_by = actor and n.organization_id = org and n.decision_guide is null;
  if not found then
    raise exception 'The decision guide was not attached.' using errcode = '55000';
  end if;
  perform private.member_operations_store_receipt(org, operation, p_idempotency_key, fingerprint, result);
  return result;
end;
end;
$$;
revoke all on function public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)
  to authenticated;

-- Preserve the existing authorization and projections from 20261205183816_bilingual_organization_surveys.sql.
create or replace function public.save_organization_survey_draft(p_draft jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  existing public.organization_surveys%rowtype;
  saved_survey_id uuid;
  next_title text := pg_catalog.btrim(coalesce(p_draft ->> 'title', ''));
  next_description text := pg_catalog.btrim(coalesce(p_draft ->> 'description', ''));
  next_authored_language text := nullif(p_draft ->> 'authoredLanguage', '');
  next_translations jsonb := private.organization_survey_translations(
    p_draft -> 'translations', '{"title":200,"description":4000}'::jsonb
  );
  chapter text := nullif(pg_catalog.btrim(coalesce(p_draft ->> 'chapterId', '')), '');
  privacy integer := coalesce(nullif(p_draft ->> 'privacyMinResponses', '')::integer, 3);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(next_title) not between 3 and 200
     or pg_catalog.char_length(next_description) > 4000 then
    raise exception 'A draft needs valid title and description copy.' using errcode = '22023';
  end if;
  if privacy not between 3 and 50 then
    raise exception 'privacy floor must be between 3 and 50' using errcode = '22023';
  end if;
  if chapter is not null and not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'chapter is not in the selected organization' using errcode = '42501';
  end if;
  if coalesce(p_draft ? 'organizationId', false)
     and nullif(p_draft ->> 'organizationId', '') is distinct from org::text then
    raise exception 'organization is derived from the session' using errcode = '42501';
  end if;

  if nullif(p_draft ->> 'id', '') is not null then
    select * into existing
    from public.organization_surveys
    where id = (p_draft ->> 'id')::uuid
    for update;
    if not found or existing.organization_id is distinct from org then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if existing.status <> 'draft' then
      raise exception 'Published surveys cannot return to free-form draft editing.' using errcode = 'P0001';
    end if;
    saved_survey_id := existing.id;
    update public.organization_surveys
    set title = next_title,
        description = next_description,
        decision_guide = case when p_draft ? 'decisionGuide' then nullif(p_draft -> 'decisionGuide', 'null'::jsonb) else existing.decision_guide end,
        translations = case when p_draft ? 'translations' then next_translations else existing.translations end,
        authored_language = coalesce(next_authored_language, existing.authored_language),
        chapter_id = chapter,
        privacy_min_responses = privacy,
        updated_at = pg_catalog.now()
    where id = saved_survey_id and organization_id = org;
  else
    insert into public.organization_surveys (
      organization_id, chapter_id, title, description, translations, authored_language, privacy_min_responses, created_by, decision_guide
    ) values (
      org, chapter, next_title, next_description, next_translations, next_authored_language, privacy, (select auth.uid()), nullif(p_draft -> 'decisionGuide', 'null'::jsonb)
    ) returning id into saved_survey_id;
  end if;

  perform private.mi1_w2_replace_survey_questions(org, saved_survey_id, p_draft -> 'questions');
  perform private.mi1_w2_write_audit(org, 'survey_draft_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'surveyId', saved_survey_id,
    'status', 'draft', 'privacyMinResponses', privacy
  ));
  return private.mi1_w2_project_survey(saved_survey_id);
end;
end;
$function$;

-- Preserve the existing authorization and projections from 20261211232500_survey_report_floor_whole_survey_only.sql.
CREATE OR REPLACE FUNCTION private.mi1_w2_project_survey(p_survey_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', s.id,
    'organizationId', s.organization_id,
    'chapterId', s.chapter_id,
    'title', s.title, 'translations', s.translations, 'authoredLanguage', s.authored_language,
    'description', s.description,
    'decisionGuide', s.decision_guide,
    'status', s.status,
    'privacyMinResponses', s.privacy_min_responses,
    -- #13672: the creator's waiver, and whether this caller may set it now.
    'floorWaived', s.floor_waived_at is not null,
    'floorWaivable', s.created_by = (select auth.uid()) and (s.status = 'draft' or s.floor_waived_at is not null)
      and not exists (select 1 from public.organization_survey_questions b
        where b.survey_id = s.id and pg_catalog.starts_with(b.section_key, 'bargaining-v1:')),
    'createdAt', s.created_at,
    'updatedAt', s.updated_at,
    'questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', q.id,
        'clientKey', q.client_key,
        'type', q.question_type,
        'label', q.label, 'translations', q.translations,
        'required', q.required,
        'options', q.options,
        'sectionKey', q.section_key,
        'sectionTitle', q.section_title,
        'branchParentId', q.branch_parent_id,
        'branchParentKey', parent.client_key,
        'branchValue', q.branch_value,
        'scaleMinLabel', q.scale_min_label,
        'scaleMaxLabel', q.scale_max_label,
        'maxSelections', q.max_selections,
        'sortIndex', q.sort_index
      ) order by q.sort_index, q.id)
      from public.organization_survey_questions q
      left join public.organization_survey_questions parent on parent.id = q.branch_parent_id
      where q.survey_id = s.id
    ), '[]'::jsonb)
  )
  from public.organization_surveys s
  where s.id = p_survey_id
$function$;

-- Preserve the existing authorization and projections from 20261211232500_survey_report_floor_whole_survey_only.sql.
CREATE OR REPLACE FUNCTION private.engagement_member_snapshot_scoped()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  actor uuid := (select auth.uid());
  actor_chapter text := private.current_member_chapter();
begin
  if not private.mfa_satisfied() or not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object(
    'quarterlyGate', public.get_quarterly_survey_gate(),
    'surveys', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', survey.id,
        'title', survey.title, 'translations', survey.translations,
        'description', survey.description,
        'decisionGuide', survey.decision_guide,
        'cadence', survey.cadence,
        'periodKey', survey.period_key,
        'opensAt', survey.opens_at,
        'closesAt', survey.closes_at,
        -- #13672: the people answering are told when the creator waived the floor.
        'floorWaived', survey.floor_waived_at is not null,
        'session', case when session.id is null then null else pg_catalog.jsonb_build_object(
          'id', session.id, 'status', session.status,
          'updatedAt', session.updated_at, 'submittedAt', session.submitted_at,
          'answers', coalesce((
            select pg_catalog.jsonb_object_agg(answer.question_id::text, answer.value)
            from public.organization_survey_answers answer
            where answer.session_id = session.id and answer.organization_id = org
          ), '{}'::jsonb)
        ) end,
        'questions', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', question.id, 'sortIndex', question.sort_index,
            'type', question.question_type, 'label', question.label, 'translations', question.translations,
            'required', question.required, 'options', question.options,
            'sectionKey', question.section_key, 'sectionTitle', question.section_title,
            'branchParentId', question.branch_parent_id, 'branchValue', question.branch_value,
            'scaleMinLabel', question.scale_min_label, 'scaleMaxLabel', question.scale_max_label,
            'maxSelections', question.max_selections
          ) order by question.sort_index)
          from public.organization_survey_questions question
          where question.survey_id = survey.id and question.organization_id = org
        ), '[]'::jsonb)
      ) order by survey.closes_at nulls last, survey.updated_at desc)
      from public.organization_surveys survey
      left join public.organization_survey_sessions session
        on session.survey_id = survey.id and session.respondent_user_id = actor
      where survey.organization_id = org
        and survey.status = 'open'
        and (survey.chapter_id is null or survey.chapter_id = actor_chapter)
        and (survey.opens_at is null or survey.opens_at <= pg_catalog.now())
        and (survey.closes_at is null or survey.closes_at > pg_catalog.now())
    ), '[]'::jsonb),
    'pulsePrompts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'eventId', event.id, 'promptId', prompt.id,
        'eventKey', prompt.event_key, 'question', prompt.question,
        'options', prompt.options, 'contextKey', event.context_key,
        'shownAt', event.shown_at
      ) order by event.shown_at desc)
      from public.organization_pulse_events event
      join public.organization_pulse_prompts prompt on prompt.id = event.prompt_id
      where event.organization_id = org and event.user_id = actor and event.state = 'shown'
    ), '[]'::jsonb),
    'livePolls', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', poll.id, 'title', poll.title, 'description', poll.description,
        'decisionGuide', poll.decision_guide,
        'state', poll.state, 'eligibility', poll.eligibility,
        'resultsVisibility', poll.results_visibility,
        'scheduledAt', poll.scheduled_at, 'opensAt', poll.opens_at,
        'closesAt', poll.closes_at, 'closedAt', poll.closed_at,
        'quorumTarget', poll.quorum_target, 'voteCount', case when private.organization_is_union(poll.organization_id) then poll.vote_count else null end,
        'results', case
          when private.organization_is_union(poll.organization_id) and (poll.results_visibility = 'live'
            or (poll.results_visibility = 'after_close' and poll.state = 'closed'))
            then poll.result_cache else '[]'::jsonb end,
        'options', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', option.id, 'label', option.label, 'sortIndex', option.sort_index
          ) order by option.sort_index)
          from public.organization_live_poll_options option where option.poll_id = poll.id
        ), '[]'::jsonb),
        'attendance', case when attendance.user_id is null then null else pg_catalog.jsonb_build_object(
          'eligible', attendance.eligible, 'rsvp', attendance.rsvp,
          'checkedInAt', attendance.checked_in_at
        ) end,
        'canCheckIn', poll.eligibility = 'roster'
          and poll.state = 'open'
          and coalesce(attendance.eligible, false)
          and attendance.checked_in_at is null,
        'selectedOptionId', vote.option_id
      ) order by coalesce(poll.opens_at, poll.scheduled_at, poll.created_at) desc)
      from public.organization_live_polls poll
      left join public.organization_live_poll_attendance attendance
        on attendance.poll_id = poll.id and attendance.user_id = actor
      left join public.organization_live_poll_votes vote
        on vote.poll_id = poll.id and vote.voter_user_id = actor
      where poll.organization_id = org
        and poll.state in ('scheduled', 'open', 'closed')
        and (poll.chapter_id is null or poll.chapter_id = actor_chapter)
        and (poll.closed_at is null or poll.closed_at >= pg_catalog.now() - interval '90 days')
    ), '[]'::jsonb),
    'workspace', coalesce((
      select pg_catalog.jsonb_build_object(
        'moduleOrder', preference.module_order,
        'hiddenModules', preference.hidden_modules,
        'updatedAt', preference.updated_at
      )
      from public.compass_workspace_preferences preference
      where preference.organization_id = org and preference.user_id = actor
    ), pg_catalog.jsonb_build_object(
      'moduleOrder', '["inbox","surveys","tasks","cases"]'::jsonb,
      'hiddenModules', '[]'::jsonb
    )),
    'actions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', action.id, 'actionKind', action.action_kind,
        'sourceKind', action.source_kind, 'sourceId', action.source_id,
        'title', action.title, 'state', action.state,
        'resultTaskId', action.result_task_id, 'createdAt', action.created_at
      ) order by action.created_at desc)
      from public.compass_workspace_actions action
      where action.organization_id = org and action.actor_user_id = actor
        and action.state in ('proposed', 'failed')
    ), '[]'::jsonb),
    'briefings', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', briefing.id, 'sourceKind', briefing.source_kind,
        'targetId', briefing.target_id, 'summary', briefing.summary,
        'actionItems', briefing.action_items, 'createdAt', briefing.created_at
      ) order by briefing.created_at desc)
      from (
        select * from public.compass_message_briefings saved
        where saved.organization_id = org and saved.requested_by = actor
        order by saved.created_at desc limit 10
      ) briefing
    ), '[]'::jsonb)
  );
end;
$function$;

-- Preserve the existing authorization and projections from 20261106130000_staff_roster_engagement_snapshot_setwise_member_access.sql.
CREATE OR REPLACE FUNCTION public.get_staff_engagement_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  survey_page jsonb;
begin
  perform private.engagement_require_staff(org);
  survey_page := private.staff_engagement_survey_page(org, null, null, 20);
  return pg_catalog.jsonb_build_object(
    'surveys', survey_page -> 'surveys',
    'surveyCounts', survey_page -> 'counts',
    'surveyCursor', survey_page -> 'nextCursor',
    'pulsePrompts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', prompt.id, 'chapterId', prompt.chapter_id,
        'eventKey', prompt.event_key, 'question', prompt.question,
        'options', prompt.options, 'active', prompt.active,
        'cooldownHours', prompt.cooldown_hours,
        'shown', case when private.organization_is_union(prompt.organization_id) then (select pg_catalog.count(*) from public.organization_pulse_events event where event.prompt_id = prompt.id) else null end,
        'responded', case when private.organization_is_union(prompt.organization_id) then (select pg_catalog.count(*) from public.organization_pulse_events event where event.prompt_id = prompt.id and event.state = 'responded') else null end
      ) order by prompt.updated_at desc)
      from public.organization_pulse_prompts prompt where prompt.organization_id = org
    ), '[]'::jsonb),
    'livePolls', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', poll.id, 'title', poll.title, 'description', poll.description,
        'decisionGuide', poll.decision_guide,
        'state', poll.state, 'eligibility', poll.eligibility,
        'resultsVisibility', poll.results_visibility,
        'scheduledAt', poll.scheduled_at, 'opensAt', poll.opens_at,
        'closesAt', poll.closes_at, 'closedAt', poll.closed_at,
        'quorumTarget', poll.quorum_target, 'voteCount', case when private.organization_is_union(poll.organization_id) then poll.vote_count else null end,
        'results', case when private.organization_is_union(poll.organization_id) then poll.result_cache else '[]'::jsonb end,
        'options', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', option.id, 'label', option.label, 'sortIndex', option.sort_index
          ) order by option.sort_index)
          from public.organization_live_poll_options option where option.poll_id = poll.id
        ), '[]'::jsonb),
        'attendance', case when private.organization_is_union(poll.organization_id) then pg_catalog.jsonb_build_object(
          'roster', (select pg_catalog.count(*) from public.organization_live_poll_attendance attendance where attendance.poll_id = poll.id and attendance.eligible),
          'rsvpYes', (select pg_catalog.count(*) from public.organization_live_poll_attendance attendance where attendance.poll_id = poll.id and attendance.rsvp = 'yes'),
          'checkedIn', (select pg_catalog.count(*) from public.organization_live_poll_attendance attendance where attendance.poll_id = poll.id and attendance.checked_in_at is not null)
        ) else null end
      ) order by coalesce(poll.opens_at, poll.scheduled_at, poll.created_at) desc)
      from public.organization_live_polls poll where poll.organization_id = org
    ), '[]'::jsonb),
    'delivery', coalesce((
      select pg_catalog.jsonb_object_agg(summary.state, summary.count)
      from (
        select outbox.state, pg_catalog.count(*)::integer as count
        from public.engagement_delivery_outbox outbox
        where outbox.organization_id = org group by outbox.state
      ) summary
    ), '{}'::jsonb),
    'presence', pg_catalog.jsonb_build_object(
      'online', (select pg_catalog.count(*) from public.member_presence presence where presence.organization_id = org and presence.status = 'online' and presence.last_seen_at >= pg_catalog.now() - interval '2 minutes'),
      'away', (select pg_catalog.count(*) from public.member_presence presence where presence.organization_id = org and presence.last_seen_at >= pg_catalog.now() - interval '15 minutes')
    ),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', chapter.id, 'name', chapter.name
      ) order by chapter.order_index, chapter.name, chapter.id)
      from public.chapters chapter
      where chapter.organization_id = org
    ), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', membership.user_id,
        'name', coalesce(profile.full_name, 'Member'),
        'chapterId', profile.chapter_id
      ) order by coalesce(profile.full_name, ''), membership.user_id)
      from public.organization_memberships membership
      left join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) profile on profile.id = membership.user_id
      where membership.organization_id = org
        and membership.status = 'active' and membership.revoked_at is null
    ), '[]'::jsonb),
    'channels', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'spaceId', space.id, 'name', space.name,
        'chapterId', chapter.id, 'chapterName', chapter.name,
        'postingMode', coalesce(control.posting_mode, 'members'),
        'slowModeSeconds', coalesce(control.slow_mode_seconds, 0),
        'approvalsRequired', coalesce(control.approvals_required, false)
      ) order by chapter.order_index, chapter.name, chapter.id, space.name, space.id)
      from public.chapter_spaces space
      join public.chapters chapter on chapter.id = space.chapter_id and chapter.organization_id = org
      left join public.chapter_space_controls control on control.space_id = space.id
      where space.archived_at is null
    ), '[]'::jsonb)
  );
end;
$function$
;

-- Preserve the existing authorization and projections from 20261104110000_learning_period_events.sql.
create or replace function public.save_organization_live_poll(p_poll jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.engagement_selected_organization();
  poll_id uuid := nullif(p_poll ->> 'id', '')::uuid;
  payload_has_chapter boolean := pg_catalog.jsonb_exists(p_poll, 'chapterId');
  payload_chapter text := nullif(pg_catalog.btrim(coalesce(p_poll ->> 'chapterId', '')), '');
  options jsonb := coalesce(p_poll -> 'options', '[]'::jsonb);
  saved public.organization_live_polls%rowtype;
  resolved_eligibility text;
  chapter text;
begin
  perform private.engagement_require_staff(org);
  if payload_chapter is not null and not private.mi1_w2_same_org_chapter(org, payload_chapter) then
    raise exception 'chapter is not in the selected organization' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(options) <> 'array' or pg_catalog.jsonb_array_length(options) not between 2 and 10 then
    raise exception 'live polls require between 2 and 10 options' using errcode = '22023';
  end if;
  if poll_id is null then
    resolved_eligibility := coalesce(nullif(p_poll ->> 'eligibility', ''), 'organization');
    if resolved_eligibility = 'chapter' then
      chapter := coalesce(payload_chapter, private.current_member_chapter());
      if chapter is null then
        raise exception using
          errcode = '22023',
          message = 'chapter scope requires a specific chapter';
      end if;
      if not private.mi1_w2_same_org_chapter(org, chapter) then
        raise exception 'chapter is not in the selected organization' using errcode = '42501';
      end if;
    else
      chapter := null;
    end if;
    insert into public.organization_live_polls (
      organization_id, chapter_id, title, description, eligibility,
      results_visibility, scheduled_at, opens_at, closes_at, quorum_target, created_by, decision_guide
    ) values (
      org, chapter, pg_catalog.btrim(coalesce(p_poll ->> 'title', '')),
      pg_catalog.btrim(coalesce(p_poll ->> 'description', '')),
      resolved_eligibility,
      coalesce(nullif(p_poll ->> 'resultsVisibility', ''), 'after_close'),
      nullif(p_poll ->> 'scheduledAt', '')::timestamptz,
      nullif(p_poll ->> 'opensAt', '')::timestamptz,
      nullif(p_poll ->> 'closesAt', '')::timestamptz,
      nullif(p_poll ->> 'quorumTarget', '')::integer,
      (select auth.uid()), nullif(p_poll -> 'decisionGuide', 'null'::jsonb)
    ) returning * into saved;
    perform private.learning_poll_journal('live_poll_create', saved.id);
  else
    select * into saved from public.organization_live_polls
    where id = poll_id and organization_id = org for update;
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    if saved.state not in ('draft', 'scheduled') then
      raise exception 'an active or closed poll cannot be edited' using errcode = '55000';
    end if;
    resolved_eligibility := coalesce(nullif(p_poll ->> 'eligibility', ''), saved.eligibility);
    if resolved_eligibility in ('organization', 'roster') then
      chapter := null;
    elsif payload_has_chapter or resolved_eligibility is distinct from saved.eligibility then
      chapter := coalesce(payload_chapter, saved.chapter_id, private.current_member_chapter());
      if resolved_eligibility = 'chapter' and chapter is null then
        raise exception using
          errcode = '22023',
          message = 'chapter scope requires a specific chapter';
      end if;
      if chapter is not null and not private.mi1_w2_same_org_chapter(org, chapter) then
        raise exception 'chapter is not in the selected organization' using errcode = '42501';
      end if;
    else
      chapter := saved.chapter_id;
    end if;
    update public.organization_live_polls
    set chapter_id = case
          when resolved_eligibility in ('organization', 'roster') then null
          when payload_has_chapter or resolved_eligibility is distinct from saved.eligibility then chapter
          else saved.chapter_id
        end,
        title = pg_catalog.btrim(coalesce(p_poll ->> 'title', '')),
        description = pg_catalog.btrim(coalesce(p_poll ->> 'description', '')),
        eligibility = resolved_eligibility,
        results_visibility = coalesce(nullif(p_poll ->> 'resultsVisibility', ''), results_visibility),
        scheduled_at = nullif(p_poll ->> 'scheduledAt', '')::timestamptz,
        opens_at = nullif(p_poll ->> 'opensAt', '')::timestamptz,
        closes_at = nullif(p_poll ->> 'closesAt', '')::timestamptz,
        quorum_target = nullif(p_poll ->> 'quorumTarget', '')::integer,
        decision_guide = case when p_poll ? 'decisionGuide' then nullif(p_poll -> 'decisionGuide', 'null'::jsonb) else saved.decision_guide end,
        updated_at = pg_catalog.now()
    where id = saved.id returning * into saved;
    delete from public.organization_live_poll_options option where option.poll_id = saved.id;
    perform private.learning_poll_journal('live_poll_edit', saved.id);
  end if;
  insert into public.organization_live_poll_options (
    organization_id, poll_id, label, sort_index
  )
  select org, saved.id,
    pg_catalog.btrim(case when pg_catalog.jsonb_typeof(item.value) = 'string' then item.value #>> '{}' else item.value ->> 'label' end),
    item.ordinality::integer - 1
  from pg_catalog.jsonb_array_elements(options) with ordinality item(value, ordinality);
  perform private.mi1_w2_write_audit(org, 'live_poll_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'pollId', saved.id, 'userId', (select auth.uid()), 'status', saved.state,
    'count', pg_catalog.jsonb_array_length(options)
  ));
  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'title', saved.title, 'state', saved.state,
    'scheduledAt', saved.scheduled_at, 'opensAt', saved.opens_at,
    'closesAt', saved.closes_at, 'eligibility', saved.eligibility,
    'resultsVisibility', saved.results_visibility,
    'chapterId', saved.chapter_id
  );
end;
end;
$function$
;

-- Preserve the existing authorization and projections from 20261205183816_bilingual_organization_surveys.sql.
create or replace function public.publish_organization_survey_with_operations(
  p_draft jsonb,
  p_operations jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Acquire the case-graph gate before any declaration initializer runs, as
  -- the survey save, publish, and configuration writers already do, so this
  -- writer orders with concurrent Auth/account-deletion work.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  existing public.organization_surveys%rowtype;
  saved_survey_id uuid;
  next_title text := pg_catalog.btrim(coalesce(p_draft ->> 'title', ''));
  next_description text := pg_catalog.btrim(coalesce(p_draft ->> 'description', ''));
  next_authored_language text := nullif(p_draft ->> 'authoredLanguage', '');
  next_translations jsonb := private.organization_survey_translations(
    p_draft -> 'translations', '{"title":200,"description":4000}'::jsonb
  );
  chapter text := nullif(pg_catalog.btrim(coalesce(p_draft ->> 'chapterId', '')), '');
  privacy integer := coalesce(nullif(p_draft ->> 'privacyMinResponses', '')::integer, 3);
  next_owner uuid := nullif(p_operations ->> 'ownerUserId', '')::uuid;
  next_cadence text := coalesce(nullif(p_operations ->> 'cadence', ''), 'one_off');
  next_period text := nullif(pg_catalog.btrim(coalesce(p_operations ->> 'periodKey', '')), '');
  next_state text := coalesce(nullif(p_operations ->> 'operationsState', ''), 'ready');
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(next_title) not between 3 and 200
     or pg_catalog.char_length(next_description) > 4000 then
    raise exception 'A draft needs valid title and description copy.' using errcode = '22023';
  end if;
  if privacy not between 3 and 50 then
    raise exception 'privacy floor must be between 3 and 50' using errcode = '22023';
  end if;
  if chapter is not null and not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'chapter is not in the selected organization' using errcode = '42501';
  end if;
  if coalesce(p_draft ? 'organizationId', false)
     and nullif(p_draft ->> 'organizationId', '') is distinct from org::text then
    raise exception 'organization is derived from the session' using errcode = '42501';
  end if;
  if next_cadence not in ('one_off', 'quarterly', 'contextual') then
    raise exception 'invalid cadence' using errcode = '22023';
  end if;
  -- Publish never accepts operations_state = 'draft'. Member snapshots filter
  -- on status = 'open' and the time window only, so a draft operations payload
  -- would go live immediately. Omitted state defaults to 'ready' (the UI
  -- publish path); an explicit 'draft' is invalid here.
  if next_state not in ('ready', 'distributing', 'reviewing', 'complete') then
    raise exception 'invalid operations state' using errcode = '22023';
  end if;
  if next_cadence = 'quarterly' and next_period is null then
    raise exception 'quarterly surveys require a period key' using errcode = '22023';
  end if;
  if next_owner is not null and not private.engagement_user_in_organization(org, next_owner) then
    raise exception 'owner is not an active organization member' using errcode = '42501';
  end if;

  -- Refuse the quarterly period collision BEFORE any row changes state. The
  -- unique index remains as the concurrent-write backstop and raises the same
  -- 23505, so the client maps one code to the translated conflict copy.
  if next_cadence = 'quarterly' and next_period is not null then
    if exists (
      select 1 from public.organization_surveys s
      where s.organization_id = org
        and s.cadence = 'quarterly'
        and s.period_key = next_period
        and s.id is distinct from nullif(p_draft ->> 'id', '')::uuid
    ) then
      raise exception 'quarterly survey period conflict' using errcode = '23505';
    end if;
  end if;

  if nullif(p_draft ->> 'id', '') is not null then
    select * into existing
    from public.organization_surveys
    where id = (p_draft ->> 'id')::uuid
    for update;
    if not found or existing.organization_id is distinct from org then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if existing.status <> 'draft' then
      raise exception 'Published surveys cannot return to free-form draft editing.' using errcode = 'P0001';
    end if;
    saved_survey_id := existing.id;
    update public.organization_surveys
    set title = next_title,
        description = next_description,
        decision_guide = case when p_draft ? 'decisionGuide' then nullif(p_draft -> 'decisionGuide', 'null'::jsonb) else existing.decision_guide end,
        translations = case when p_draft ? 'translations' then next_translations else existing.translations end,
        authored_language = coalesce(next_authored_language, existing.authored_language),
        chapter_id = chapter,
        privacy_min_responses = privacy,
        updated_at = pg_catalog.now()
    where id = saved_survey_id and organization_id = org;
  else
    insert into public.organization_surveys (
      organization_id, chapter_id, title, description, translations, authored_language, privacy_min_responses, created_by, decision_guide
    ) values (
      org, chapter, next_title, next_description, next_translations, next_authored_language, privacy, (select auth.uid()), nullif(p_draft -> 'decisionGuide', 'null'::jsonb)
    ) returning id into saved_survey_id;
  end if;

  perform private.mi1_w2_replace_survey_questions(org, saved_survey_id, p_draft -> 'questions');
  if not exists (
    select 1 from public.organization_survey_questions q
    where q.survey_id = saved_survey_id and q.organization_id = org
  ) then
    raise exception 'Survey is not ready to publish.' using errcode = '22023';
  end if;

  -- Status and operating configuration commit together: any failure above or
  -- below rolls the whole publish back, so no survey can be observed at
  -- status 'open' without the cadence, period, window, and readiness task the
  -- operator submitted.
  update public.organization_surveys
  set status = 'open',
      cadence = next_cadence,
      period_key = next_period,
      opens_at = nullif(p_operations ->> 'opensAt', '')::timestamptz,
      closes_at = nullif(p_operations ->> 'closesAt', '')::timestamptz,
      owner_user_id = next_owner,
      operations_state = next_state,
      review_due_at = nullif(p_operations ->> 'reviewDueAt', '')::timestamptz,
      updated_at = pg_catalog.now()
  where id = saved_survey_id and organization_id = org;

  insert into public.organization_survey_tasks (
    organization_id, survey_id, reason, status, assigned_to, due_at, created_by
  )
  values (
    org, saved_survey_id, 'readiness',
    case when next_state in ('ready', 'distributing', 'reviewing', 'complete') then 'done' else 'open' end,
    next_owner, nullif(p_operations ->> 'readinessDueAt', '')::timestamptz, (select auth.uid())
  )
  on conflict (survey_id, reason) do update
    set status = excluded.status,
        assigned_to = excluded.assigned_to,
        due_at = excluded.due_at,
        updated_at = pg_catalog.now();

  perform private.mi1_w2_write_audit(org, 'survey_draft_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'surveyId', saved_survey_id,
    'status', 'draft', 'privacyMinResponses', privacy
  ));
  perform private.mi1_w2_write_audit(org, 'survey_published', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surveyId', saved_survey_id, 'status', 'open',
    'privacyMinResponses', privacy
  ));
  perform private.mi1_w2_write_audit(org, 'survey_operations_configured', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surveyId', saved_survey_id,
    'userId', (select auth.uid()),
    'status', next_state,
    'fieldsChanged', pg_catalog.jsonb_build_array('cadence', 'periodKey', 'owner', 'window', 'reviewDueAt')
  ));

  return private.mi1_w2_project_survey(saved_survey_id) || pg_catalog.jsonb_build_object(
    'cadence', next_cadence,
    'periodKey', next_period,
    'operationsState', next_state,
    'ownerUserId', next_owner
  );
end;
end;
$function$;

-- Account deletion and its referential updates do not set decision_guide.
-- Review only the new guards and changed definitions reachable from triggers.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'public' and (s.table_name, s.object_name) in (
    ('member_broadcasts', 'freeze_notice_decision_guide'),
    ('organization_live_polls', 'freeze_poll_decision_guide'),
    ('organization_surveys', 'freeze_survey_decision_guide')
  )) or (s.kind = 'function' and s.table_name = '' and (s.schema_name, s.object_name) in (
    ('private', 'freeze_published_notice_decision_guide()'),
    ('private', 'freeze_published_poll_decision_guide()'),
    ('private', 'freeze_published_survey_decision_guide()'),
    ('private', 'mi1_w2_project_survey(p_survey_id uuid)'),
    ('private', 'engagement_member_snapshot_scoped()'),
    ('public', 'get_staff_engagement_snapshot()'),
    ('public', 'save_organization_survey_draft(p_draft jsonb)'),
    ('public', 'save_organization_live_poll(p_poll jsonb)'),
    ('public', 'publish_organization_survey_with_operations(p_draft jsonb, p_operations jsonb)')
  ))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
commit;
