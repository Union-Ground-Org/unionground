-- #13863: the member can inspect the events behind their own report card.
-- Held placeholder stamp: the maintainers assigns the final migration-line stamp.
-- Scoring and event producers stay unchanged. No source records are exposed.
begin;

create function public.get_my_analytics_counted_events(
  p_expected_organization_id uuid,
  p_page_size integer default 25,
  p_before_at timestamptz default null,
  p_before_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  page_size integer := least(100, greatest(1, coalesce(p_page_size, 25)));
  read_at timestamptz := pg_catalog.now();
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Keep membership/session checks and the event read on one stable account
  -- graph while allowing other readers to proceed concurrently.
  perform private.lock_case_graph_read();
  -- The shared guard binds this request to the selected active organization
  -- and a live MFA session. Do not accept a member id from the client.
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  perform private.member_pin_require_full_session();
  if caller is null or not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Same give-to-view boundary as get_my_analytics_report_card(). A locked
  -- caller receives neither events nor totals through this explanation read.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'locked', true, 'reason', 'quarterly_survey_gate', 'readAt', read_at,
      'events', '[]'::jsonb, 'participationCount', null,
      'followThroughCount', null, 'nextCursor', null
    );
  end if;

  if (p_before_at is null) <> (p_before_id is null)
     or (p_before_at is not null and not pg_catalog.isfinite(p_before_at))
     or (p_before_id is not null and p_before_id !~ '^[a-f0-9]{64}$') then
    raise exception 'invalid counted-event cursor' using errcode = '22023';
  end if;

  -- This table has no surrogate id. Hash the unique tenant/member/type/source
  -- tuple for a stable opaque tie-breaker; never return source_id (which can
  -- name a ballot, survey or private contact). Hashing does not confer access.
  -- Match the score's filters exactly, including its inclusive boundaries.
  with eligible as materialized (
    select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        pg_catalog.jsonb_build_array(org, caller, e.event_type, e.source_id)::text,
        'UTF8')), 'hex') as id,
      e.event_type, e.occurred_at,
      e.occurred_at >= read_at - interval '90 days'
        and e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp') as follow_through
    from public.organization_engagement_events e
    where e.organization_id = org
      and e.user_id = caller
      and e.event_type <> 'page_view'
      and e.occurred_at >= read_at - interval '180 days'
  ), next_page as materialized (
    select * from eligible e
    where p_before_at is null or (e.occurred_at, e.id) < (p_before_at, p_before_id)
    order by e.occurred_at desc, e.id desc
    limit page_size + 1
  ), visible as materialized (
    select * from next_page
    order by occurred_at desc, id desc
    limit page_size
  )
  select pg_catalog.jsonb_build_object(
    'locked', false, 'readAt', read_at,
    -- Totals are independent of the page, so a capped score or a full first
    -- page cannot be mistaken for the number of counted events.
    'participationCount', (select pg_catalog.count(*) from eligible),
    'followThroughCount', (select pg_catalog.count(*) from eligible where follow_through),
    'events', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', id, 'eventType', event_type, 'occurredAt', occurred_at,
        'participation', true, 'followThrough', follow_through
      ) order by occurred_at desc, id desc) from visible), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from next_page) > page_size
      then (select pg_catalog.jsonb_build_object('occurredAt', occurred_at, 'id', id)
        from visible order by occurred_at, id limit 1)
      else null end
  ) into result;
  return result;
end;
$function$;

revoke all on function public.get_my_analytics_counted_events(uuid, integer, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_analytics_counted_events(uuid, integer, timestamptz, text)
  to authenticated;

comment on function public.get_my_analytics_counted_events(uuid, integer, timestamptz, text) is
  '#13863: bounded self-only report-card events, exact existing score windows, no contact notes, survey answers, vote choices or source ids. Counts are current at readAt; pages are live reads.';

commit;
