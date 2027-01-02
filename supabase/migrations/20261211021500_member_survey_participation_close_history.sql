-- REQ-UNIONGROUND-VITALS-SURVEYS-QUARTER-COUNT-READ-20261209 (#13406), slice 2.
--
-- Follow-up to 20261209111141_member_survey_participation_read.sql, from the
-- gate's third and fourth rounds on #13507 (tooling ledger 1384 and 1437). The
-- function keeps its signature, grants and every rule of that migration
-- except these:
--
-- 1. When a closed survey closed. Staff can close a survey that is already
--    closed (close_organization_survey has no status check), which writes
--    another survey_closed event; the read took any event after the range
--    start, so a second close moved the survey into a later quarter. Now the
--    close time is the FIRST survey_closed event after the latest
--    survey_reopened event (or after creation when it was never reopened),
--    and the closing date when that is earlier.
-- 2. Cost. Every audit lookup is bounded below by the survey's creation time,
--    so it reads the organization's audit events on the (organization_id,
--    created_at) index from that time only, never the whole history.
-- 3. Publication audit events are not required. Seeds and imports can offer
--    a survey without writing one, and staff closing it must retain its counts.
--    Legacy closed rows do not record their prior status, so this preserves
--    the predecessor's treatment of them instead of guessing draft provenance.
-- 4. The join time is the member's FIRST join (organization_memberships
--    .created_at), as intended. Re-admitting a member reactivates that row
--    in place, and no grant path records when; a member who left and came
--    back is counted from their first join, so surveys that closed while
--    they were out still count as offered. This is stated in the function
--    comment and pinned by a test of a rejoining member.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.current_member_organization()'::regprocedure) is distinct from '5c41850435c98124d05efcd3e8562368' then
    raise exception 'unreviewed member organization selector' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('public.get_member_survey_participation(timestamptz,timestamptz)') is null then
    raise exception 'apply 20261209111141_member_survey_participation_read.sql first' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.get_member_survey_participation(timestamptz,timestamptz)'::regprocedure) is distinct from 'f929e70c1488a3cc7cd7aa5ae6ef2200' then
    raise exception 'unreviewed member survey participation predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function public.get_member_survey_participation(p_from timestamptz, p_to timestamptz)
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
  -- The first join: re-admission reactivates this row and keeps created_at.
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
  -- A closed survey's staff history, read from its creation onward only.
  left join lateral (
    select pg_catalog.max(event.created_at) as reopened_at
    from public.organization_audit_events event
    where survey.status = 'closed'
      and event.organization_id = caller_org
      and event.created_at >= survey.created_at
      and event.event_type = 'survey_reopened'
      and event.metadata ->> 'surveyId' = survey.id::text
  ) history on true
  -- Its first staff close since it was last reopened.
  left join lateral (
    select pg_catalog.min(event.created_at) as closed_at
    from public.organization_audit_events event
    where survey.status = 'closed'
      and event.organization_id = caller_org
      and event.created_at >= greatest(survey.created_at, coalesce(history.reopened_at, survey.created_at))
      and event.event_type = 'survey_closed'
      and event.metadata ->> 'surveyId' = survey.id::text
  ) closing on true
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
      -- Seeded/imported offerings need no publication audit event.
      or closing.closed_at > since
      -- Closed with a closing date and no staff close since it was last
      -- reopened (seeded or imported): it closed at its closing date, checked above.
      or (closing.closed_at is null and survey.closes_at is not null)
    );

  return pg_catalog.jsonb_build_object('from', p_from, 'to', p_to, 'offered', offered, 'answered', answered);
end;
$function$;

revoke all on function public.get_member_survey_participation(timestamptz, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function public.get_member_survey_participation(timestamptz, timestamptz) to authenticated;

comment on function public.get_member_survey_participation(timestamptz, timestamptz) is
  '#13406: the caller''s own survey participation over a range of at most 400 days: surveys offered to them since their first join to the organization and how many they submitted. A closed survey closes at its closing date or its first staff close since it was last reopened. Counts only; no organization or member argument.';

notify pgrst, 'reload schema';

commit;
