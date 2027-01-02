-- Survey report whole survey period.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- Pin the exact predecessor bodies from #13779. Refuse a concurrent rewrite.
do $assert_survey_period_predecessors$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'public.get_organization_survey_report(uuid)'::pg_catalog.regprocedure) <> 'a192c38eee2bfb0f00f956dc31a55bba' then
    raise exception 'Unreviewed survey report predecessor: integrate current Main before fixing reporting periods';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'public.get_organization_survey_report_window(uuid,timestamptz,timestamptz)'::pg_catalog.regprocedure) <> '5485ca3c89da1508d22fabb0ce660d6c' then
    raise exception 'Unreviewed survey report predecessor: integrate current Main before fixing reporting periods';
  end if;
end;
$assert_survey_period_predecessors$;

CREATE OR REPLACE FUNCTION public.get_organization_survey_report(p_survey_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  survey public.organization_surveys%rowtype;
  responses integer;
  floor_size integer;
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor.
  floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: a bargaining survey reports
  -- totals only, through get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  -- #13784: this is the canonical fixed period: every submitted response.
  select pg_catalog.count(*)::integer into responses
  from public.organization_survey_sessions session
  where session.organization_id = org and session.survey_id = survey.id and session.status = 'submitted';
  if responses < floor_size then
    return pg_catalog.jsonb_build_object(
      'surveyId', survey.id,
      'responseCount', responses,
      'privacyMinResponses', floor_size,
      'available', false,
      'questions', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'surveyId', survey.id,
    'title', survey.title,
    'responseCount', responses,
    'privacyMinResponses', floor_size,
    'available', true,
    'questions', coalesce((
      -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
      -- a question answered by fewer people than the held floor is withheld.
      select pg_catalog.jsonb_agg(case when counted.answered < floor_size then pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', true,
        'answered', null,
        'distribution', '[]'::jsonb
      ) else pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', false,
        'answered', counted.answered, 'options', question.options,
        'distribution', case
          when question.question_type in ('radio', 'dropdown', 'yes_no', 'scale', 'rating') then (
            select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
              'value', private.organization_survey_answer_display(question.options, bucket.value),
              'answerValue', case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then bucket.value end, 'count', bucket.count)) order by bucket.value), '[]'::jsonb)
            from (
              select answer.value, pg_catalog.count(*)::integer as count
              from public.organization_survey_answers answer
              join public.organization_survey_sessions session on session.id = answer.session_id
              where answer.question_id = question.id and session.status = 'submitted'
              group by answer.value
            ) bucket
          )
          -- #13433: each option of a "select all that apply" question counts the
          -- people who chose it. An option fewer than the floor chose is
          -- withheld (count null), never released as its count or as zero.
          when question.question_type = 'checkbox' then (
            select coalesce(pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'value', private.organization_survey_answer_display(question.options, bucket.value),
                'count', case when bucket.count >= floor_size then bucket.count end)
              || case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then pg_catalog.jsonb_build_object('answerValue', bucket.value) else '{}'::jsonb end
              || case when bucket.count < floor_size then pg_catalog.jsonb_build_object('withheld', true) else '{}'::jsonb end
              order by bucket.value), '[]'::jsonb)
            from (
              -- Gate r1: grouped by the option's text key, as submission validation
              -- compares it, so a numeric 1 and a string "1" are one option.
              select pg_catalog.to_jsonb(choice.value #>> '{}') as value, pg_catalog.count(distinct answer.session_id)::integer as count
              from public.organization_survey_answers answer
              join public.organization_survey_sessions session on session.id = answer.session_id
              cross join lateral pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(answer.value) = 'array' then answer.value else '[]'::jsonb end
              ) as choice(value)
              where answer.question_id = question.id and session.status = 'submitted'
              group by choice.value #>> '{}'
            ) bucket
          )
          else '[]'::jsonb
        end
      ) end order by question.sort_index)
      from public.organization_survey_questions question
      cross join lateral (
        select pg_catalog.count(*)::integer as answered
        from public.organization_survey_answers answer
        join public.organization_survey_sessions session on session.id = answer.session_id
        where answer.question_id = question.id and session.status = 'submitted'
          -- Gate r3: a blank optional answer is stored verbatim (an empty or
          -- whitespace-only string, null or an empty list) and is not an answer.
          and answer.value not in ('null'::jsonb, '[]'::jsonb, '""'::jsonb)
          and not (pg_catalog.jsonb_typeof(answer.value) = 'string' and (answer.value #>> '{}') ~ '^[[:space:]]*$')
      ) counted
      where question.survey_id = survey.id and question.organization_id = org
    ), '[]'::jsonb)
  );
end;
$function$;


CREATE OR REPLACE FUNCTION public.get_organization_survey_report_window(p_survey_id uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.engagement_selected_organization();
  survey public.organization_surveys%rowtype;
  responses integer;
  floor_size integer;
begin
  perform private.engagement_require_staff(org);
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.engagement_voice.survey_report_exports') then
    raise exception 'survey report exports are turned off' using errcode = '55000';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'invalid report window' using errcode = '22023';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor.
  floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: a bargaining survey reports
  -- totals only, through get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  select pg_catalog.count(*)::integer into responses
  from private.survey_window_sessions(org, survey.id, p_from, p_to);
  -- #13784: accepting just a safe-sized complement is insufficient: two
  -- partial windows could still differ by two people. Only the whole survey
  -- is an allowed period, including an equivalent containing date range.
  -- Check before returning even an unavailable report's responseCount.
  if responses <> (
    select pg_catalog.count(*) from public.organization_survey_sessions session
    where session.organization_id = org and session.survey_id = survey.id
      and session.status = 'submitted'
  ) then
    raise exception 'survey report requires whole survey' using errcode = '22023';
  end if;
  if responses < floor_size then
    return pg_catalog.jsonb_build_object(
      'surveyId', survey.id, 'title', survey.title,
      'from', p_from, 'to', p_to,
      'responseCount', responses,
      'privacyMinResponses', floor_size,
      'available', false,
      'questions', '[]'::jsonb
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'surveyId', survey.id,
    'title', survey.title,
    'from', p_from, 'to', p_to,
    'responseCount', responses,
    'privacyMinResponses', floor_size,
    'available', true,
    'questions', coalesce((
      -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104 (gate r2):
      -- a question answered by fewer people than the held floor is withheld.
      select pg_catalog.jsonb_agg(case when counted.answered < floor_size then pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', true,
        'answered', null,
        'distribution', '[]'::jsonb
      ) else pg_catalog.jsonb_build_object(
        'id', question.id,
        'label', question.label, 'translations', question.translations,
        'type', question.question_type,
        'withheld', false,
        'answered', counted.answered, 'options', question.options,
        'distribution', case
          when question.question_type in ('radio', 'dropdown', 'yes_no', 'scale', 'rating') then (
            select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
              'value', private.organization_survey_answer_display(question.options, bucket.value),
              'answerValue', case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then bucket.value end, 'count', bucket.count)) order by bucket.value), '[]'::jsonb)
            from (
              select answer.value, pg_catalog.count(*)::integer as count
              from public.organization_survey_answers answer
              where answer.question_id = question.id
                and answer.session_id in (select private.survey_window_sessions(org, survey.id, p_from, p_to))
              group by answer.value
            ) bucket
          )
          -- #13433: each option of a "select all that apply" question counts the
          -- people who chose it. An option fewer than the floor chose is
          -- withheld (count null), never released as its count or as zero.
          when question.question_type = 'checkbox' then (
            select coalesce(pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'value', private.organization_survey_answer_display(question.options, bucket.value),
                'count', case when bucket.count >= floor_size then bucket.count end)
              || case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then pg_catalog.jsonb_build_object('answerValue', bucket.value) else '{}'::jsonb end
              || case when bucket.count < floor_size then pg_catalog.jsonb_build_object('withheld', true) else '{}'::jsonb end
              order by bucket.value), '[]'::jsonb)
            from (
              -- Gate r1: grouped by the option's text key, as submission validation
              -- compares it, so a numeric 1 and a string "1" are one option.
              select pg_catalog.to_jsonb(choice.value #>> '{}') as value, pg_catalog.count(distinct answer.session_id)::integer as count
              from public.organization_survey_answers answer
              cross join lateral pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(answer.value) = 'array' then answer.value else '[]'::jsonb end
              ) as choice(value)
              where answer.question_id = question.id
                and answer.session_id in (select private.survey_window_sessions(org, survey.id, p_from, p_to))
              group by choice.value #>> '{}'
            ) bucket
          )
          else '[]'::jsonb
        end
      ) end order by question.sort_index)
      from public.organization_survey_questions question
      cross join lateral (
        select pg_catalog.count(*)::integer as answered
        from public.organization_survey_answers answer
        where answer.question_id = question.id
          and answer.session_id in (select private.survey_window_sessions(org, survey.id, p_from, p_to))
          -- Gate r3: a blank optional answer is stored verbatim (an empty or
          -- whitespace-only string, null or an empty list) and is not an answer.
          and answer.value not in ('null'::jsonb, '[]'::jsonb, '""'::jsonb)
          and not (pg_catalog.jsonb_typeof(answer.value) = 'string' and (answer.value #>> '{}') ~ '^[[:space:]]*$')
      ) counted
      where question.survey_id = survey.id and question.organization_id = org
    ), '[]'::jsonb)
  );
end;
$function$;

commit;
