-- #13792: My reports counts days since the caller's last activity on their
-- lowest group's calendar, using the delivered #9446 helpers. This is the
-- self-only live card, not a published aggregate: no period is recomputed or
-- stored. D1/6a must retain this body when rebuilding report functions.
-- Scores, rolling 90/180-day event windows, tenant/MFA gates, labels and ACLs
-- stay unchanged. The existing group-zone release switch remains in control.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.get_my_analytics_report_card()'::regprocedure)
     is distinct from '1da7a185aac650312f65f29303f53aad' then
    raise exception 'unreviewed predecessor: public.get_my_analytics_report_card()' using errcode = '55000';
  end if;
end
$preflight$;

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
      pg_catalog.jsonb_build_object('label', 'Protected activities (180 days)', 'value', event_count),
      pg_catalog.jsonb_build_object('label', 'Days since last activity', 'value',
        greatest(0, (private.local_day(report_zone, pg_catalog.now()) - private.local_day(report_zone, last_activity))))
    )
  );
end;
$function$;

commit;
