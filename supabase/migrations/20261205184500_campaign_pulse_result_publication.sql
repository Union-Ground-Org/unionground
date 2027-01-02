-- #12169: Closing a campaign poll does not publish its aggregate.
begin;

create table private.campaign_pulse_result_publications (
  survey_id text primary key references public.member_surveys(id) on delete cascade,
  published_at timestamptz not null default statement_timestamp(),
  response_count bigint not null check (response_count >= 25),
  options jsonb not null check (pg_catalog.jsonb_typeof(options) = 'array')
);

alter table private.campaign_pulse_result_publications enable row level security;
revoke all on private.campaign_pulse_result_publications from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.campaign_pulse_result_publications
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.campaign_pulse_result_publications
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'campaign_pulse_result_publications'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys');

create index campaign_pulse_result_publications_recent_idx
  on private.campaign_pulse_result_publications (published_at desc, survey_id desc);

comment on table private.campaign_pulse_result_publications is
  'An immutable aggregate per explicitly published campaign poll. No respondent rows or client table access.';

create or replace function public.get_campaign_pulse_tally(p_survey_id text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  pulse record;
  floor_size integer;
  -- Small cells and unanimous results can disclose individual choices even
  -- when the campaign as a whole has enough respondents.
  cell_floor constant integer := 5;
  counts jsonb;
  publication record;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select s.id, s.organization_id, s.campaign_state, s.published_at
    into pulse
  from public.member_surveys s
  where s.id = p_survey_id and s.organization_id is not null
    and private.can_manage_vote_campaign(s.organization_id, s.chapter_id);
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if private.organization_is_platform(pulse.organization_id) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if pulse.campaign_state <> 'closed' or pulse.published_at is null then
    return null;
  end if;

  floor_size := greatest(25, coalesce(private.organization_limit(
    pulse.organization_id, 'limits.analytics.anonymity_floor'), 25));

  select p.response_count, p.options into publication
  from private.campaign_pulse_result_publications p
  where p.survey_id = pulse.id;
  if found then
    return pg_catalog.jsonb_build_object('resultsPublished', true, 'options',
      case when publication.response_count >= floor_size then publication.options end);
  end if;

  -- A response is unique per (survey_id, user_id). Suppress the entire tally
  -- when any populated cell is small so a published total cannot expose it.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'optionId', bucket.id, 'label', bucket.label, 'labelEs', bucket.label_es,
    'votes', bucket.votes) order by bucket.order_index)
    into counts
  from (
    select o.id, o.label, o.label_es, o.order_index, pg_catalog.count(r.option_id) as votes
    from public.member_survey_options o
    left join public.member_survey_responses r on r.survey_id = o.survey_id and r.option_id = o.id
    where o.survey_id = pulse.id
    group by o.id
  ) bucket
  having sum(bucket.votes) >= floor_size
    and count(*) filter (where bucket.votes >= cell_floor) >= 2
    and count(*) filter (where bucket.votes > 0 and bucket.votes < cell_floor) = 0;

  if counts is null then return null; end if;
  return pg_catalog.jsonb_build_object('options', counts, 'resultsPublished', false);
end;
$function$;

-- Coordinate an accepted response with the close and publication row locks.
CREATE OR REPLACE FUNCTION public.submit_survey_response(p_survey_id text, p_option_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  survey record;
  akey text;
  awarded integer;
  logged boolean;
begin
  if caller is null or not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  select s.id, s.active, s.closes_at into survey
  from public.member_surveys s
  where s.id = p_survey_id and s.campaign_state = 'open'
    and private.can_read_vote_campaign(s.organization_id, s.chapter_id)
  for share of s;
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if not survey.active or survey.closes_at <= now() then raise exception 'this pulse is closed' using errcode = '22023'; end if;
  if not exists (select 1 from public.member_survey_options o where o.id = p_option_id and o.survey_id = p_survey_id) then
    raise exception 'invalid option for this pulse' using errcode = '22023';
  end if;
  insert into public.member_survey_responses (survey_id, user_id, option_id)
  values (p_survey_id, caller, p_option_id)
  on conflict (survey_id, user_id) do update set option_id = excluded.option_id;
  akey := 'survey-' || p_survey_id;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'survey') on conflict (user_id, action_key) do nothing returning true into logged;
  if coalesce(logged, false) then select e.points into awarded from public.member_point_events e where e.user_id = caller and e.action_key = akey; end if;
  return pg_catalog.jsonb_build_object('awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

create function public.publish_campaign_pulse_results(p_survey_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  campaign record;
  counts jsonb;
  response_count bigint;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select s.id, s.organization_id, s.chapter_id, s.campaign_state, s.published_at
    into campaign
  from public.member_surveys s
  where s.id = p_survey_id and s.organization_id is not null
    and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
    and not private.organization_is_platform(s.organization_id)
  for update of s;
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if campaign.campaign_state <> 'closed' or campaign.published_at is null then
    raise exception 'close the poll before publishing results' using errcode = '22023';
  end if;

  if exists (select 1 from private.campaign_pulse_result_publications p where p.survey_id = campaign.id) then
    return pg_catalog.jsonb_build_object('resultsPublished', true);
  end if;

  -- Use the staff tally's exact suppression, with the survey row locked so a
  -- concurrent response or close cannot change this publication's snapshot.
  counts := public.get_campaign_pulse_tally(campaign.id) -> 'options';
  if counts is null then
    raise exception 'poll results are withheld' using errcode = '22023';
  end if;
  select sum((cell ->> 'votes')::bigint) into response_count
  from pg_catalog.jsonb_array_elements(counts) as cell;

  insert into private.campaign_pulse_result_publications (survey_id, response_count, options)
  values (campaign.id, response_count, counts);
  insert into public.member_admin_audit (actor, action, detail, organization_id)
  values (caller, 'publish_campaign', pg_catalog.jsonb_build_object(
    'campaignId', campaign.id, 'kind', 'pulse',
    'scope', case when campaign.chapter_id is null then 'union' else 'chapter' end,
    'state', 'results_published'), campaign.organization_id);
  return pg_catalog.jsonb_build_object('resultsPublished', true);
end;
$function$;

revoke all on function public.publish_campaign_pulse_results(text) from public, anon, authenticated, service_role;
grant execute on function public.publish_campaign_pulse_results(text) to authenticated;

create function private.get_member_campaign_pulse_results(
  p_before_published_at timestamptz,
  p_before_survey_id text
)
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  with viewer as materialized (
    select (select auth.uid()) as id, private.current_member_organization() as organization_id
    where (select auth.uid()) is not null and private.mfa_satisfied()
  ), visible_results as (
    select p.survey_id, s.title, s.title_es, p.published_at, p.options
    from viewer v
    join public.member_surveys s on s.organization_id = v.organization_id
    join private.campaign_pulse_result_publications p on p.survey_id = s.id
    join public.organization_memberships om
      on om.organization_id = s.organization_id and om.user_id = v.id and om.status = 'active'
    where s.campaign_state = 'closed' and s.published_at is not null
      and not private.organization_is_platform(s.organization_id)
      and private.can_read_vote_campaign(s.organization_id, s.chapter_id)
      and om.created_at < least(s.closed_at, s.closes_at)
      and (s.chapter_id is null or exists (
        select 1 from public.member_chapter_memberships cm
        where cm.user_id = v.id and cm.chapter_id = s.chapter_id and cm.status = 'active'
          and cm.joined_at < least(s.closed_at, s.closes_at)
      ))
      and p.response_count >= greatest(25, coalesce(private.organization_limit(
        s.organization_id, 'limits.analytics.anonymity_floor'), 25))
      and (p_before_published_at is null and p_before_survey_id is null
        or (p.published_at, p.survey_id) < (p_before_published_at, p_before_survey_id))
    order by p.published_at desc, p.survey_id desc
    limit 21
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'surveyId', survey_id, 'title', title, 'titleEs', title_es,
    'publishedAt', published_at, 'options', options
  ) order by published_at desc, survey_id desc), '[]'::jsonb)
  from visible_results;
$function$;

create function public.get_member_campaign_pulse_results(
  p_before_published_at timestamptz default null,
  p_before_survey_id text default null
)
returns jsonb
language sql
stable security invoker
set search_path = ''
as $function$
  select private.get_member_campaign_pulse_results(p_before_published_at, p_before_survey_id);
$function$;

revoke all on function private.get_member_campaign_pulse_results(timestamptz, text) from public, anon, authenticated, service_role;
revoke all on function public.get_member_campaign_pulse_results(timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function private.get_member_campaign_pulse_results(timestamptz, text) to authenticated;
grant execute on function public.get_member_campaign_pulse_results(timestamptz, text) to authenticated;

commit;
