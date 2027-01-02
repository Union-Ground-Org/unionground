-- REQ-UNIONGROUND-VITALS-SURVEYS-QUARTER-COUNT-READ-20261209 (#13406).
--
-- Member Home's Vitals card shows survey participation for this quarter
-- (Eastern; ruling on #13173). The member's only survey read,
-- public.get_member_engagement_snapshot(), returns the surveys open now, so a
-- survey that closed earlier in the quarter could not be counted. This adds a
-- read of the caller's own participation over a time range: how many surveys
-- were offered to them in it and how many of those they submitted.
--
-- Offered means the same rules the member's survey list uses
-- (private.engagement_member_snapshot_scoped): the caller's organization, a
-- survey for the whole organization or for the caller's current chapter,
-- published (open or closed, never draft) and opened by now, whose open
-- window touches the part of the range since the caller joined the
-- organization: opened before the range ends, and not closed before the
-- later of the range start and the join. A survey that closed before the
-- member joined was never theirs to answer, so it is not counted.
--
-- When a survey closed: its closing date, or the time staff closed it
-- (close_organization_survey records a survey_closed audit event), whichever
-- came first. Never updated_at: staff can still change a closed survey (its
-- operations form, its privacy floor), and that must not move it into a later
-- quarter. A survey marked closed with neither a closing date nor a
-- survey_closed event has no known close time and is not counted.
--
-- Answered means the caller's own session for that survey is submitted.
--
-- It returns two counts and the range read. It returns no survey, answer,
-- other member or response total; it takes no organization or member
-- argument. A caller with no organization through a chapter gets zeros:
-- public.get_member_engagement_snapshot() returns that caller an empty survey
-- list, from the same private.current_member_organization() check, so the
-- ring and the list agree. Only authenticated can run it.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.current_member_organization()'::regprocedure) is distinct from '5c41850435c98124d05efcd3e8562368' then
    raise exception 'unreviewed member organization selector' using errcode = '55000';
  end if;
end;
$preflight$;

create function public.get_member_survey_participation(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor uuid := (select auth.uid());
  caller_org uuid;
  actor_chapter text;
  joined_at timestamptz;
  since timestamptz;
  offered integer;
  answered integer;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'choose a range of at most 400 days' using errcode = '22023';
  end if;

  caller_org := private.current_member_organization();
  if caller_org is null then
    return pg_catalog.jsonb_build_object('from', p_from, 'to', p_to, 'offered', 0, 'answered', 0);
  end if;
  if not private.is_organization_member(caller_org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  actor_chapter := private.current_member_chapter();
  select membership.created_at into joined_at
  from public.organization_memberships membership
  where membership.organization_id = caller_org
    and membership.user_id = actor
    and membership.status = 'active';
  since := greatest(p_from, coalesce(joined_at, p_from));
  if since >= p_to then
    return pg_catalog.jsonb_build_object('from', p_from, 'to', p_to, 'offered', 0, 'answered', 0);
  end if;

  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where session.status = 'submitted'))::integer
  into offered, answered
  from public.organization_surveys survey
  left join public.organization_survey_sessions session
    on session.survey_id = survey.id
   and session.organization_id = caller_org
   and session.respondent_user_id = actor
  where survey.organization_id = caller_org
    and survey.status in ('open', 'closed')
    and (survey.chapter_id is null or survey.chapter_id = actor_chapter)
    and coalesce(survey.opens_at, survey.created_at) <= pg_catalog.now()
    and coalesce(survey.opens_at, survey.created_at) < p_to
    and (survey.closes_at is null or survey.closes_at > since)
    and (
      survey.status = 'open'
      -- Closed by staff after the range start: the scan reads only this
      -- organization's audit events since then (its organization and time index).
      or exists (
        select 1 from public.organization_audit_events closing
        where closing.organization_id = caller_org
          and closing.created_at > since
          and closing.event_type = 'survey_closed'
          and closing.metadata ->> 'surveyId' = survey.id::text
      )
      -- Closed with a closing date and no staff close at all (seeded or
      -- imported): it closed at its closing date, checked above.
      or (survey.closes_at is not null and not exists (
        select 1 from public.organization_audit_events closing
        where closing.organization_id = caller_org
          and closing.event_type = 'survey_closed'
          and closing.metadata ->> 'surveyId' = survey.id::text
      ))
    );

  return pg_catalog.jsonb_build_object('from', p_from, 'to', p_to, 'offered', offered, 'answered', answered);
end;
$function$;

revoke all on function public.get_member_survey_participation(timestamptz, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function public.get_member_survey_participation(timestamptz, timestamptz) to authenticated;

comment on function public.get_member_survey_participation(timestamptz, timestamptz) is
  '#13406: the caller''s own survey participation over a range of at most 400 days: surveys offered to them and how many they submitted. Counts only; no organization or member argument.';

notify pgrst, 'reload schema';

commit;
