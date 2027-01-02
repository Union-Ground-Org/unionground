-- #11223: Campaigns staff can read a closed pulse's aggregate, through the
-- same campaign scope as the registry and without access to response rows.
begin;

create function public.get_campaign_pulse_tally(p_survey_id text)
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
  return pg_catalog.jsonb_build_object('options', counts);
end;
$function$;

revoke all on function public.get_campaign_pulse_tally(text) from public, anon, authenticated, service_role;
grant execute on function public.get_campaign_pulse_tally(text) to authenticated;

comment on function public.get_campaign_pulse_tally(text) is
  '#11223. Scoped staff read of published, closed Campaigns pulse counts. Returns null when unavailable. No respondent rows, turnout for withheld results, or bypass of the campaign registry scope.';

commit;
