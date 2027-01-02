-- Survey report floor whole survey only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- Pin the exact predecessor bodies. Refuse a concurrent rewrite.
do $assert_survey_floor_predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_organization_survey_report(uuid)', '2cd8ed27db89d4a01a72ddb80def0ef2'),
    ('public.get_organization_survey_report_window(uuid,timestamptz,timestamptz)', 'a612537cb95ea197cd3a971340ef5f9c'),
    ('public.get_organization_survey_worksites(uuid)', '957302919f93603700417b8bcd0a07ad'),
    ('private.organization_survey_review_lane(uuid,uuid)', 'd395717963efbaf4139af045e89b2906'),
    ('private.survey_operations_state(uuid)', '67b7e9b852cba3c65ebd49d39cea3f2c'),
    ('private.mi1_w2_project_survey(uuid)', '62ae2d8c6f9500538d7c89df82aeead7'),
    ('private.staff_engagement_survey_page(uuid,text,jsonb,integer)', '96171961aeaaf76072e43ff551a660b7'),
    ('private.engagement_member_snapshot_scoped()', '20e8f3fb421978b088bf3bb289826083')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$assert_survey_floor_predecessors$;

-- 3. The creator's waiver: when it was turned on (null = not waived). Only the
-- creator can turn it on; the audit event records who did.
alter table public.organization_surveys
  add column floor_waived_at timestamptz;
comment on column public.organization_surveys.floor_waived_at is
  '#13672 (owner, December 11, 2026): set when the survey''s creator waived the 25 minimum before it opened; the survey''s own privacy_min_responses (3 to 50) is then its floor. Null: not waived.';

-- 2. The one floor every organization-survey reader uses.
create function private.organization_survey_floor(p_survey public.organization_surveys)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when p_survey.floor_waived_at is not null
      and not exists (
        select 1 from public.organization_survey_questions question
        where question.survey_id = p_survey.id
          and pg_catalog.starts_with(question.section_key, 'bargaining-v1:'))
      then p_survey.privacy_min_responses
    else greatest(25,
      coalesce(private.organization_limit(p_survey.organization_id, 'limits.analytics.anonymity_floor'), 25),
      p_survey.privacy_min_responses)
  end;
$function$;
revoke all on function private.organization_survey_floor(public.organization_surveys) from public, anon, authenticated, service_role;

-- 3. Only the creator turns the waiver on (before the survey opens) or off
-- (at any time); a waived survey's own floor is not lowered after it opened.
create function private.guard_organization_survey_floor_waiver()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  waiver_changed boolean;
  lowered_while_waived boolean;
begin
  if tg_op = 'INSERT' then
    waiver_changed := new.floor_waived_at is not null;
    lowered_while_waived := false;
  else
    waiver_changed := new.floor_waived_at is distinct from old.floor_waived_at;
    lowered_while_waived := new.floor_waived_at is not null and old.status <> 'draft'
      and new.privacy_min_responses < old.privacy_min_responses;
  end if;
  if lowered_while_waived then
    raise exception 'a waived survey''s privacy floor can be lowered only before it opens' using errcode = '22023';
  end if;
  -- A different staff editor must not lower the creator's chosen minimum
  -- through either the draft editor or the separate privacy-floor RPC.
  if not waiver_changed and not (tg_op = 'UPDATE' and new.floor_waived_at is not null
      and new.privacy_min_responses < old.privacy_min_responses) then
    return new;
  end if;
  if (select auth.uid()) is null or new.created_by is distinct from (select auth.uid()) then
    raise exception 'only the survey''s creator can waive its privacy floor' using errcode = '42501';
  end if;
  if new.floor_waived_at is not null then
    if tg_op = 'UPDATE' and old.floor_waived_at is null and old.status <> 'draft' then
      raise exception 'the privacy floor can be waived only before the survey opens' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.organization_survey_questions question
      where question.survey_id = new.id
        and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
    ) then
      raise exception 'a bargaining survey keeps a privacy floor of at least 25' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_organization_survey_floor_waiver() from public, anon, authenticated, service_role;
create trigger organization_surveys_floor_waiver_guard
  before insert or update of floor_waived_at, privacy_min_responses on public.organization_surveys
  for each row execute function private.guard_organization_survey_floor_waiver();
-- Account deletion sets organization_surveys.created_by to null, an UPDATE
-- that reaches this trigger table; the guard changes nothing on that path
-- (neither column it watches moves), so it is reviewed as it stands.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'public' and s.table_name = 'organization_surveys'
    and s.object_name = 'organization_surveys_floor_waiver_guard')
  or (s.kind = 'function' and s.schema_name = 'private' and s.table_name = ''
    and s.object_name = 'guard_organization_survey_floor_waiver()')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

create function public.set_organization_survey_floor_waiver(p_survey_id uuid, p_waived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  survey public.organization_surveys%rowtype;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_waived is null then
    raise exception 'say whether the floor is waived' using errcode = '22023';
  end if;
  select * into survey from public.organization_surveys
  where id = p_survey_id and organization_id = org
  for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if survey.created_by is distinct from (select auth.uid()) then
    raise exception 'only the survey''s creator can waive its privacy floor' using errcode = '42501';
  end if;
  if p_waived and survey.floor_waived_at is null and survey.status <> 'draft' then
    raise exception 'the privacy floor can be waived only before the survey opens' using errcode = '22023';
  end if;
  if (survey.floor_waived_at is not null) is distinct from p_waived then
    update public.organization_surveys
    set floor_waived_at = case when p_waived then pg_catalog.now() end,
        updated_at = pg_catalog.now()
    where id = survey.id and organization_id = org;
    perform private.mi1_w2_write_audit(org, 'survey_privacy_floor_changed', pg_catalog.jsonb_build_object(
      'organizationId', org, 'surveyId', survey.id, 'userId', (select auth.uid()), 'status', survey.status,
      'privacyMinResponses', survey.privacy_min_responses,
      'action', case when p_waived then 'floor_waived' else 'floor_restored' end
    ));
  end if;
  return private.mi1_w2_project_survey(survey.id);
end;
end;
$function$;
revoke all on function public.set_organization_survey_floor_waiver(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_organization_survey_floor_waiver(uuid, boolean) to authenticated;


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
  -- below 25 or the organization floor, whatever the survey's own floor,
  -- unless the survey's creator waived it before it opened (#13672).
  floor_size := private.organization_survey_floor(survey);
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
      -- #13672 (owner, December 11, 2026): the floor counts the respondents of
      -- the whole survey, checked above; it is not a per-answer rule, so no
      -- question is withheld on its own count. 'withheld' stays false for
      -- clients already installed.
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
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
          -- people who chose it. #13672: every option keeps its exact count.
          when question.question_type = 'checkbox' then (
            select coalesce(pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'value', private.organization_survey_answer_display(question.options, bucket.value),
                'count', bucket.count)
              || case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then pg_catalog.jsonb_build_object('answerValue', bucket.value) else '{}'::jsonb end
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
      ) order by question.sort_index)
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
  -- below 25 or the organization floor, whatever the survey's own floor,
  -- unless the survey's creator waived it before it opened (#13672).
  floor_size := private.organization_survey_floor(survey);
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
      -- #13672 (owner, December 11, 2026): the floor counts the respondents of
      -- the whole survey, checked above; it is not a per-answer rule, so no
      -- question is withheld on its own count. 'withheld' stays false for
      -- clients already installed.
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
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
          -- people who chose it. #13672: every option keeps its exact count.
          when question.question_type = 'checkbox' then (
            select coalesce(pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'value', private.organization_survey_answer_display(question.options, bucket.value),
                'count', bucket.count)
              || case when private.organization_survey_answer_display(question.options, bucket.value) is distinct from bucket.value
                then pg_catalog.jsonb_build_object('answerValue', bucket.value) else '{}'::jsonb end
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
      ) order by question.sort_index)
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

CREATE OR REPLACE FUNCTION public.get_organization_survey_worksites(p_survey_id uuid)
 RETURNS jsonb
 language plpgsql volatile security definer
 SET search_path TO ''
AS $function$
declare
  org uuid;
  survey public.organization_surveys%rowtype;
  result jsonb;
  current_signature text;
  released private.organization_survey_worksite_releases%rowtype;
  floor_size integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  org := private.engagement_selected_organization();
  if auth.uid() is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select * into survey from public.organization_surveys where id=p_survey_id and organization_id=org;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor,
  -- unless the survey's creator waived it before it opened (#13672).
  floor_size := private.organization_survey_floor(survey);
  -- REQ-UNIONGROUND-BARGAINING-SURVEY-20261012: no worksite split of a
  -- bargaining survey; its totals come only from get_bargaining_survey_results.
  if exists (
    select 1 from public.organization_survey_questions question
    where question.survey_id = survey.id
      and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
  ) then
    raise exception 'a bargaining survey reports totals only' using errcode = '42501';
  end if;
  -- Serialize the first publication and comparisons for this survey. The
  -- digest and aggregates below share one statement snapshot, even if another
  -- transaction changes a profile, membership or answer during this request.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('worksite-release:' || survey.id::text, 0));
  select * into released from private.organization_survey_worksite_releases where survey_id=survey.id;
  if released.invalidated then
    return pg_catalog.jsonb_build_object('privacyMinResponses',floor_size,
      'withheld',true,'releaseChanged',true,'groups','[]'::jsonb);
  end if;
  with sessions as materialized (
    select s.id,
      case when d.details_visibility='admins' then nullif(pg_catalog.btrim(d.worksite), '') end as site
    from public.organization_survey_sessions s
    left join public.member_profile_details d on d.user_id=s.respondent_user_id
      and exists (select 1 from public.organization_memberships m
        where m.user_id=s.respondent_user_id and m.organization_id=org and m.status='active')
      and exists (select 1 from public.member_chapter_memberships m
        join public.chapters c on c.id=m.chapter_id and c.organization_id=org
        where m.user_id=s.respondent_user_id and m.status='active')
    where s.organization_id=org and s.survey_id=survey.id and s.status='submitted'
  ), groups as materialized (
    select site, pg_catalog.count(*)::integer as n from sessions group by site
  ), hidden as (
    select * from groups where site is null or n < floor_size
  ), visible as materialized (
    select * from groups g where g.site is not null and g.n >= floor_size
      and (not exists (select 1 from hidden)
        or g.site <> (select g2.site from groups g2 where g2.site is not null
          and g2.n >= floor_size order by g2.n, g2.site limit 1))
  ), cells as materialized (
    select q.id as question_id, s.site, a.value, pg_catalog.count(*)::integer as n
    from sessions s
    join public.organization_survey_answers a on a.session_id=s.id and a.organization_id=org
    join public.organization_survey_questions q on q.id=a.question_id
      and q.survey_id=survey.id and q.organization_id=org
    where q.question_type in ('radio','dropdown','yes_no','scale','rating')
    group by q.id, s.site, a.value
  ), unsafe as (
    select distinct c.question_id from cells c join groups g on g.site is not distinct from c.site
      where c.n < floor_size
        or (g.n-c.n > 0 and g.n-c.n < floor_size)
    union
    select q.id from public.organization_survey_questions q cross join groups g
      where q.survey_id=survey.id and q.organization_id=org
        and g.n - coalesce((select sum(c.n) from cells c where c.question_id=q.id
          and c.site is not distinct from g.site),0) between 1 and floor_size-1
    union
    -- The largest cell has the smallest complement. If it is nonzero and
    -- small, hide the question everywhere, including sites with zero cells.
    select c.question_id from cells c group by c.question_id, c.value
      having sum(c.n)-max(c.n) between 1 and floor_size-1
  )
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'minimum',floor_size,
      'sessions',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(s.id,s.site) order by s.id) from sessions s),
      'answers',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(a.session_id,a.question_id,a.value) order by a.session_id,a.question_id)
        from public.organization_survey_answers a join sessions s on s.id=a.session_id
        where a.organization_id=org),
      'questions',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(q.id,q.question_type,q.label,q.sort_index) order by q.id)
        from public.organization_survey_questions q where q.survey_id=survey.id and q.organization_id=org)
    )::text, 'UTF8')), 'hex'), pg_catalog.jsonb_build_object(
    'privacyMinResponses',floor_size,
    'withheld',exists(select 1 from groups g where not exists(select 1 from visible v where v.site=g.site)),
    'groups',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'worksite',v.site,'responseCount',v.n,
      'questions',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',q.id,'label',q.label,
        'available',not exists(select 1 from unsafe u where u.question_id=q.id),
        'distribution',case when exists(select 1 from unsafe u where u.question_id=q.id) then '[]'::jsonb
          else coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('value',private.organization_survey_answer_display(q.options, c.value),'count',c.n) order by c.value)
            from cells c where c.question_id=q.id and c.site=v.site),'[]'::jsonb) end
      ) order by q.sort_index) from public.organization_survey_questions q
        where q.survey_id=survey.id and q.organization_id=org
          and q.question_type in ('radio','dropdown','yes_no','scale','rating')),'[]'::jsonb)
    ) order by v.site) from visible v),'[]'::jsonb)
  ) into current_signature, result;
  if released.signature is not null and released.signature <> current_signature then
    update private.organization_survey_worksite_releases set invalidated=true where survey_id=survey.id;
    return pg_catalog.jsonb_build_object('privacyMinResponses',floor_size,
      'withheld',true,'releaseChanged',true,'groups','[]'::jsonb);
  end if;
  -- An entirely suppressed response publishes no cohort counts. It must not
  -- prevent the first useful report after enough responses arrive.
  if released.signature is null and pg_catalog.jsonb_array_length(result->'groups') > 0 then
    insert into private.organization_survey_worksite_releases(survey_id,signature)
      values(survey.id,current_signature);
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION private.organization_survey_review_lane(p_organization_id uuid, p_survey_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'state', case
      when exists (
        select 1 from public.organization_survey_questions question
        where question.survey_id = survey.id
          and pg_catalog.starts_with(question.section_key, 'bargaining-v1:')
      ) then 'totals_only'
      when counted.responses >= floored.floor_size then 'ready'
      else 'collecting'
    end,
    'responseCount', counted.responses,
    'privacyMinResponses', floored.floor_size
  )
  from public.organization_surveys survey
  cross join lateral (
    select pg_catalog.count(*)::integer as responses
    from public.organization_survey_sessions session
    where session.organization_id = p_organization_id
      and session.survey_id = survey.id
      and session.status = 'submitted'
  ) counted
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: never
  -- below 25 or the organization floor, whatever the survey's own floor,
  -- unless the survey's creator waived it before it opened (#13672).
  cross join lateral (
    select private.organization_survey_floor(survey) as floor_size
  ) floored
  where survey.id = p_survey_id and survey.organization_id = p_organization_id
$function$;

CREATE OR REPLACE FUNCTION private.survey_operations_state(p_survey_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  survey public.organization_surveys%rowtype;
  responses integer;
  started_at timestamptz;
  age_days double precision;
  review_ready boolean;
  low_threshold integer;
  grace_days integer;
  open_stale integer;
  progress_stale integer;
  first_days integer;
  interval_days integer;
  owner_task public.organization_survey_tasks%rowtype;
  owner_status text;
  owner_idle_days double precision;
  escalation_reason text;
  escalation_level text;
  escalation_action text;
  low_state text;
  reminder_days integer;
  reminder_due_at timestamptz;
begin
  select * into survey from public.organization_surveys where id = p_survey_id;
  if not found then return null; end if;
  low_threshold := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_low_response_threshold');
  grace_days := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_coverage_uncovered_grace_days');
  open_stale := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_coverage_open_stale_days');
  progress_stale := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_coverage_progress_stale_days');
  first_days := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_first_reminder_days');
  interval_days := private.organization_limit(survey.organization_id, 'limits.engagement_voice.survey_reminder_interval_days');

  select pg_catalog.count(*)::integer into responses
  from public.organization_survey_sessions session
  where session.survey_id = survey.id and session.organization_id = survey.organization_id
    and session.status = 'submitted';
  select coalesce(survey.opens_at, pg_catalog.min(delivery.created_at), survey.created_at) into started_at
  from public.organization_survey_deliveries delivery
  where delivery.survey_id = survey.id;
  age_days := greatest(0, extract(epoch from pg_catalog.now() - started_at) / 86400.0);
  -- REQ-UNIONGROUND-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: ready only
  -- when the review lane and the reports open, never below 25 or the
  -- organization floor, whatever the survey's own floor.
  review_ready := responses >= private.organization_survey_floor(survey);

  -- The coverage owner task is the distribution task, else the readiness task.
  select * into owner_task from public.organization_survey_tasks task
  where task.survey_id = survey.id and task.reason in ('distribution', 'readiness')
  order by case task.reason when 'distribution' then 0 else 1 end
  limit 1;
  owner_status := case
    when survey.owner_user_id is null or owner_task.id is null then 'missing'
    when owner_task.status in ('done', 'dismissed') then 'done'
    else owner_task.status
  end;
  owner_idle_days := case when owner_task.id is null then null
    else greatest(0, extract(epoch from pg_catalog.now() - owner_task.updated_at) / 86400.0) end;

  if survey.status = 'open' and owner_status <> 'done' then
    if owner_status = 'missing' then
      if review_ready or age_days >= grace_days then
        escalation_reason := 'coverage_unassigned';
        escalation_level := case when review_ready then 'urgent' else 'elevated' end;
        escalation_action := 'claim_coverage';
      end if;
    elsif owner_status = 'open' then
      if owner_idle_days >= open_stale then
        escalation_reason := 'coverage_open_stale';
        escalation_level := case when review_ready then 'urgent' else 'elevated' end;
        escalation_action := 'open_task';
      elsif review_ready then
        escalation_reason := 'review_handoff_overdue';
        escalation_level := 'elevated';
        escalation_action := 'review_results';
      end if;
    else
      if owner_idle_days >= progress_stale then
        escalation_reason := 'coverage_stalled';
        escalation_level := case when review_ready then 'elevated' else 'monitor' end;
        escalation_action := 'open_task';
      elsif review_ready then
        escalation_reason := 'review_handoff_overdue';
        escalation_level := 'monitor';
        escalation_action := 'review_results';
      end if;
    end if;
  end if;

  if survey.status = 'open' and low_threshold > 0 and responses <= low_threshold then
    low_state := case when responses = 0 then 'no_responses' else 'below_threshold' end;
  end if;
  reminder_days := case when responses = 0 then first_days else interval_days end;
  reminder_due_at := started_at + pg_catalog.make_interval(days => reminder_days);

  return pg_catalog.jsonb_build_object(
    'surveyId', survey.id,
    'organizationId', survey.organization_id,
    'status', survey.status,
    'ownerUserId', survey.owner_user_id,
    'reviewReady', review_ready,
    'ageDays', pg_catalog.floor(age_days)::integer,
    'closeoutDue', survey.status = 'closed'
      or (survey.status = 'open' and survey.closes_at is not null and survey.closes_at <= pg_catalog.now()),
    'escalation', case when escalation_reason is null then null else pg_catalog.jsonb_build_object(
      'level', escalation_level, 'reason', escalation_reason, 'recommendedAction', escalation_action,
      'ownerStatus', owner_status,
      'thresholdDays', case escalation_reason
        when 'coverage_unassigned' then grace_days
        when 'coverage_open_stale' then open_stale
        when 'coverage_stalled' then progress_stale
        else null end
    ) end,
    'lowResponse', case when low_state is null then null else pg_catalog.jsonb_build_object(
      'state', low_state, 'threshold', low_threshold,
      'due', age_days >= first_days
    ) end,
    'reminder', case when survey.status <> 'open' then null else pg_catalog.jsonb_build_object(
      'dueAt', reminder_due_at,
      'due', reminder_due_at <= pg_catalog.now(),
      'cadenceDays', reminder_days,
      'scheduledSending', private.organization_feature_enabled(survey.organization_id, 'features.engagement_voice.survey_scheduled_reminders')
    ) end,
    'progressStaleDays', progress_stale
  );
end;
$function$;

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

CREATE OR REPLACE FUNCTION private.staff_engagement_survey_page(p_organization_id uuid, p_status text, p_after jsonb, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  after_rank integer;
  after_updated_at timestamptz;
  after_id uuid;
  page_ids uuid[];
  has_more boolean;
  next_cursor jsonb;
  surveys jsonb;
  counts jsonb;
begin
  if p_status is not null and p_status not in ('draft', 'open', 'closed') then
    raise exception 'unknown survey status' using errcode = '22023';
  end if;
  if p_after is not null then
    begin
      after_rank := (p_after ->> 'rank')::integer;
      after_updated_at := (p_after ->> 'updatedAt')::timestamptz;
      after_id := (p_after ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid survey cursor' using errcode = '22023';
    end;
    if after_rank is null or after_updated_at is null or after_id is null then
      raise exception 'invalid survey cursor' using errcode = '22023';
    end if;
  end if;

  with ranked as (
    select survey.id, survey.updated_at,
      case survey.status when 'open' then 0 when 'draft' then 1 else 2 end as status_rank
    from public.organization_surveys survey
    where survey.organization_id = p_organization_id
      and (p_status is null or survey.status = p_status)
  ), window_rows as (
    select ranked.id, ranked.updated_at, ranked.status_rank,
      pg_catalog.row_number() over (order by ranked.status_rank, ranked.updated_at desc, ranked.id desc) as position
    from ranked
    where after_rank is null
       or ranked.status_rank > after_rank
       or (ranked.status_rank = after_rank and (ranked.updated_at, ranked.id) < (after_updated_at, after_id))
    order by ranked.status_rank, ranked.updated_at desc, ranked.id desc
    limit page_limit + 1
  )
  select
    coalesce(pg_catalog.array_agg(window_rows.id order by window_rows.position) filter (where window_rows.position <= page_limit), '{}'::uuid[]),
    pg_catalog.count(*) > page_limit,
    (pg_catalog.array_agg(pg_catalog.jsonb_build_object(
      'rank', window_rows.status_rank, 'updatedAt', window_rows.updated_at, 'id', window_rows.id
    )) filter (where window_rows.position = page_limit))[1]
  into page_ids, has_more, next_cursor
  from window_rows;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', survey.id, 'title', survey.title, 'translations', survey.translations, 'status', survey.status,
    'cadence', survey.cadence, 'periodKey', survey.period_key,
    'privacyMinResponses', survey.privacy_min_responses,
    -- #13672: the creator's waiver, and whether this caller may change it.
    'floorWaived', survey.floor_waived_at is not null,
    'floorWaivable', survey.created_by = (select auth.uid())
      and (survey.status = 'draft' or survey.floor_waived_at is not null)
      and not exists (select 1 from public.organization_survey_questions b
        where b.survey_id = survey.id and pg_catalog.starts_with(b.section_key, 'bargaining-v1:')),
    'operationsState', survey.operations_state, 'ownerUserId', survey.owner_user_id,
    'opensAt', survey.opens_at, 'closesAt', survey.closes_at,
    'reviewDueAt', survey.review_due_at,
    'coverage', case when private.organization_is_union(survey.organization_id) then pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id),
      'sent', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state in ('sent', 'engaged')),
      'engaged', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state = 'engaged'),
      'failed', (select pg_catalog.count(*) from public.organization_survey_deliveries delivery where delivery.survey_id = survey.id and delivery.state = 'failed')
    ) else null end,
    'tasks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', task.id, 'reason', task.reason, 'status', task.status,
        'assignedTo', task.assigned_to, 'dueAt', task.due_at
      ) order by task.created_at)
      from public.organization_survey_tasks task where task.survey_id = survey.id
    ), '[]'::jsonb),
    'reviewLane', lane.value,
    'reviewCounts', case when lane.value ->> 'state' = 'ready' then coalesce((
      select pg_catalog.jsonb_object_agg(counts.state, counts.count)
      from (
        select review.state, pg_catalog.count(*)::integer as count
        from public.organization_survey_reviews review
        where review.survey_id = survey.id group by review.state
      ) counts
    ), '{}'::jsonb) else '{}'::jsonb end,
    'reviews', case when lane.value ->> 'state' = 'ready' then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', review.id, 'sessionId', review.session_id,
        'state', review.state, 'assignedTo', review.assigned_to,
        'disposition', review.disposition,
        'followUpDueAt', review.follow_up_due_at,
        'createdAt', review.created_at
      ) order by review.created_at desc)
      from public.organization_survey_reviews review
      where review.survey_id = survey.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', question.id, 'sortIndex', question.sort_index,
        'type', question.question_type, 'label', question.label, 'translations', question.translations,
        'required', question.required, 'options', question.options,
        'sectionKey', question.section_key, 'sectionTitle', question.section_title,
        'branchParentId', question.branch_parent_id,
        'branchValue', question.branch_value
      ) order by question.sort_index)
      from public.organization_survey_questions question
      where question.survey_id = survey.id
    ), '[]'::jsonb)
  ) order by page.position), '[]'::jsonb)
  into surveys
  from pg_catalog.unnest(page_ids) with ordinality as page(id, position)
  join public.organization_surveys survey
    on survey.id = page.id and survey.organization_id = p_organization_id
  cross join lateral (
    select case when private.organization_is_union(survey.organization_id) then private.organization_survey_review_lane(p_organization_id, survey.id)
      else pg_catalog.jsonb_build_object('state','withheld','responseCount',null,'privacyMinResponses',survey.privacy_min_responses) end as value
  ) lane;

  select pg_catalog.jsonb_build_object(
    'all', pg_catalog.count(*),
    'open', pg_catalog.count(*) filter (where survey.status = 'open'),
    'draft', pg_catalog.count(*) filter (where survey.status = 'draft'),
    'closed', pg_catalog.count(*) filter (where survey.status = 'closed')
  )
  into counts
  from public.organization_surveys survey
  where survey.organization_id = p_organization_id;

  return pg_catalog.jsonb_build_object(
    'surveys', surveys,
    'nextCursor', case when has_more then next_cursor else null end,
    'counts', counts,
    'status', p_status,
    'limit', page_limit
  );
end;
$function$;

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

revoke execute on function public.get_organization_survey_report(uuid) from service_role;
revoke execute on function public.get_organization_survey_report_window(uuid,timestamptz,timestamptz) from service_role;
revoke execute on function public.get_organization_survey_worksites(uuid) from service_role;
revoke execute on function private.organization_survey_review_lane(uuid,uuid) from service_role;
revoke execute on function private.survey_operations_state(uuid) from service_role;
revoke execute on function private.mi1_w2_project_survey(uuid) from service_role;
revoke execute on function private.staff_engagement_survey_page(uuid,text,jsonb,integer) from service_role;
revoke execute on function private.engagement_member_snapshot_scoped() from service_role;

commit;
