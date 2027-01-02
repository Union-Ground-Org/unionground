-- Ledger 1632: accept every cursor this self-only read can emit.
-- #13977: keep the personal score usable for allowed nonfinite activity.
-- Both latest definitions are predecessor-pinned; scores, scope and ACLs stay unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = 'public.get_my_analytics_counted_events(uuid,integer,timestamptz,text)'::pg_catalog.regprocedure))
      is distinct from '80e929af4add5d3690d436f90b1ecbb7' then
    raise exception 'unreviewed counted-event reader predecessor' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = 'public.get_my_analytics_report_card()'::pg_catalog.regprocedure))
      is distinct from '68971f09c21cdff4d4628ef04470c6da' then
    raise exception 'unreviewed personal score predecessor' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.get_my_analytics_counted_events(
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

  -- The score's ledger filter can include positive infinity. Every emitted
  -- continuation cursor must be accepted without changing eligibility.
  if (p_before_at is null) <> (p_before_id is null)
     or p_before_at = '-infinity'::timestamptz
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

-- Score definition read from pg_get_functiondef after #13899 in the owned rehearsal catalog.
CREATE OR REPLACE FUNCTION public.get_my_analytics_report_card()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  event_count integer := 0;
  participation integer := 0;
  profile_readiness integer := 0;
  follow_through integer := 0;
  last_activity timestamptz;
  report_zone text;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if org is null then
    return pg_catalog.jsonb_build_object(
      'overall', null, 'generatedAt', pg_catalog.now(), 'signals', '[]'::jsonb
    );
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Built on 20261002135600's definition, which it keeps unchanged apart from
  -- the page-view filter below. Quarterly "give to view": a locked member
  -- gets no report card.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'overall', null, 'locked', true, 'reason', 'quarterly_survey_gate',
      'generatedAt', pg_catalog.now(), 'signals', '[]'::jsonb
    );
  end if;

  -- Protected activities are real participation: page views are usage
  -- telemetry, not activity (REQ-UG-ENGAGEMENT-SCORE-EVENT-PRODUCERS-20261001).
  select pg_catalog.count(*)::integer, pg_catalog.max(e.occurred_at)
    into event_count, last_activity
  from public.organization_engagement_events e
  where e.organization_id = org
    and e.user_id = caller
    and e.event_type <> 'page_view'
    and e.occurred_at >= pg_catalog.now() - interval '180 days';

  if event_count = 0 then
    return pg_catalog.jsonb_build_object(
      'overall', null, 'generatedAt', pg_catalog.now(), 'signals', '[]'::jsonb
    );
  end if;

  select
    (case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end)
    + (case when exists (
        select 1
        from public.member_chapter_memberships m
        join public.chapters c on c.id = m.chapter_id and c.organization_id = org
        where m.user_id = caller and m.status = 'active' and m.chapter_id = p.chapter_id
      ) then 50 else 0 end)
    into profile_readiness
  from public.member_profiles p
  where p.id = caller;

  participation := least(100, event_count * 10);
  select least(100, pg_catalog.count(*)::integer * 20)
    into follow_through
  from public.organization_engagement_events e
  where e.organization_id = org
    and e.user_id = caller
    and e.occurred_at >= pg_catalog.now() - interval '90 days'
    and e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp');

  report_zone := private.person_time_zone(caller);

  return pg_catalog.jsonb_build_object(
    'overall', pg_catalog.round((participation + profile_readiness + follow_through)::numeric / 3),
    'participation', participation,
    'profileReadiness', profile_readiness,
    'followThrough', follow_through,
    'generatedAt', pg_catalog.now(),
    'signals', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('label', 'Protected activities (180 days)', 'value', event_count)
    ) || case when pg_catalog.isfinite(last_activity) then
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('label', 'Days since last activity', 'value',
          greatest(0, (private.local_day(report_zone, pg_catalog.now()) - private.local_day(report_zone, last_activity))))
      )
      -- No finite date means no known recency. Existing clients coerce a
      -- null-valued signal to zero, so omit only this optional signal.
      else '[]'::jsonb end
  );
end;
$function$;

-- Keep the existing authenticated grant and close any hosted service default.
revoke execute on function public.get_my_analytics_counted_events(uuid, integer, timestamptz, text)
  from service_role;
revoke execute on function public.get_my_analytics_report_card() from service_role;
commit;
