-- Ledger 923: owner December 11, page 6 item 2 C. A closed survey needs no
-- staff publication. Ledger 1670: bound an optional survey-id selection.
begin;

-- One aggregate seam for #13672's later creator-waiver work. No waiver is
-- introduced here. The floor is on the WHOLE survey, never on an answer.
-- Internal only: callers must establish campaign scope before using it.
create function private.campaign_pulse_result_options(p_survey_id text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $function$
declare
  -- Owner pick 2A: 25 respondents for members
  -- and staff alike. An organization's stricter analytics anonymity floor
  -- still applies, as it did before this migration (#14317 gate r1o2).
  respondent_floor constant integer := 25;
  floor_size integer;
begin
  select greatest(respondent_floor, coalesce(private.organization_limit(
    s.organization_id, 'limits.analytics.anonymity_floor'), respondent_floor))
  into floor_size
  from public.member_surveys s where s.id = p_survey_id;
  return (
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'optionId', bucket.id, 'label', bucket.label, 'labelEs', bucket.label_es,
    'votes', bucket.votes) order by bucket.order_index, bucket.id)
  from (
    select o.id, o.label, o.label_es, o.order_index, pg_catalog.count(r.user_id) as votes
    from public.member_survey_options o
    left join public.member_survey_responses r
      on r.survey_id = o.survey_id and r.option_id = o.id
    where o.survey_id = p_survey_id
    group by o.id
  ) bucket
  having sum(bucket.votes) >= coalesce(floor_size, respondent_floor)
  );
end;
$function$;
revoke all on function private.campaign_pulse_result_options(text) from public, anon, authenticated, service_role;

create or replace function public.get_campaign_pulse_tally(p_survey_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  pulse record;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select s.id, s.organization_id, s.campaign_state, s.published_at, s.closes_at
  into pulse from public.member_surveys s
  where s.id = p_survey_id and s.organization_id is not null
    and private.can_manage_vote_campaign(s.organization_id, s.chapter_id);
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if private.organization_is_platform(pulse.organization_id) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if pulse.published_at is null or not (pulse.campaign_state = 'closed'
      or (pulse.campaign_state = 'open' and pulse.closes_at <= pg_catalog.now())) then
    return null;
  end if;
  return pg_catalog.jsonb_build_object('resultsPublished', true,
    'options', private.campaign_pulse_result_options(pulse.id));
end;
$function$;

-- Replace, rather than overload, so existing zero/two-argument clients keep
-- resolving one RPC through the defaults; the third filter is optional.
drop function public.get_member_campaign_pulse_results(timestamptz, text);
drop function private.get_member_campaign_pulse_results(timestamptz, text);
create function private.get_member_campaign_pulse_results(
  p_before_published_at timestamptz, p_before_survey_id text, p_survey_ids text[]
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
begin
  if (p_before_published_at is null) <> (p_before_survey_id is null) then
    raise exception 'both result cursor fields are required' using errcode = '22023';
  end if;
  if p_survey_ids is not null and (pg_catalog.cardinality(p_survey_ids) > 100
      or pg_catalog.array_ndims(p_survey_ids) > 1 or exists (
        select 1 from pg_catalog.unnest(p_survey_ids) id
        where id is null or pg_catalog.length(id) = 0 or pg_catalog.length(id) > 128)) then
    raise exception 'survey filter must contain at most 100 nonempty survey ids' using errcode = '22023';
  end if;
  return (
    with viewer as materialized (
      select (select auth.uid()) as id, private.current_member_organization() as organization_id
      where (select auth.uid()) is not null and private.mfa_satisfied()
    ), visible_results as (
      select s.id as survey_id, s.title, s.title_es,
        least(s.closed_at, s.closes_at) as published_at, counts.options
      from viewer v
      join public.member_surveys s on s.organization_id = v.organization_id
      join public.organization_memberships om
        on om.organization_id = s.organization_id and om.user_id = v.id and om.status = 'active'
      cross join lateral (select private.campaign_pulse_result_options(s.id) as options) counts
      where s.published_at is not null
        and (s.campaign_state = 'closed'
          or (s.campaign_state = 'open' and s.closes_at <= pg_catalog.now()))
        and not private.organization_is_platform(s.organization_id)
        and private.can_read_vote_campaign(s.organization_id, s.chapter_id)
        and om.created_at < least(s.closed_at, s.closes_at)
        and (s.chapter_id is null or exists (
          select 1 from public.member_chapter_memberships cm
          where cm.user_id = v.id and cm.chapter_id = s.chapter_id and cm.status = 'active'
            and cm.joined_at < least(s.closed_at, s.closes_at)
        ))
        and (p_survey_ids is null or s.id = any(p_survey_ids))
        and counts.options is not null
        and (p_before_published_at is null
          or (least(s.closed_at, s.closes_at), s.id) < (p_before_published_at, p_before_survey_id))
      order by least(s.closed_at, s.closes_at) desc, s.id desc
      limit 21
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'surveyId', survey_id, 'title', title, 'titleEs', title_es,
      'publishedAt', published_at, 'options', options
    ) order by published_at desc, survey_id desc), '[]'::jsonb)
    from visible_results
  );
end;
$function$;
create function public.get_member_campaign_pulse_results(
  p_before_published_at timestamptz default null,
  p_before_survey_id text default null,
  p_survey_ids text[] default null
)
returns jsonb language sql stable security invoker set search_path = ''
as $function$
  select private.get_member_campaign_pulse_results(p_before_published_at, p_before_survey_id, p_survey_ids);
$function$;
revoke all on function private.get_member_campaign_pulse_results(timestamptz, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.get_member_campaign_pulse_results(timestamptz, text, text[]) from public, anon, authenticated, service_role;
grant execute on function private.get_member_campaign_pulse_results(timestamptz, text, text[]) to authenticated;
grant execute on function public.get_member_campaign_pulse_results(timestamptz, text, text[]) to authenticated;

-- Prior publication snapshots and their writer remain retained for historical
-- audit compatibility. Neither is a gate or source for member results now.
commit;
