-- Rollback for supabase/migrations/20261221067101_president_desk_deleted_account_months.sql
-- (#15611). Deleting an account stops adding to the monthly number, and "Members
-- who left" goes back to #14680's rule: History unavailable for every period
-- since a deleted account joined. Never a wrong total.
--
-- It DELETES the monthly numbers kept so far. Nothing else holds them, so they do
-- not come back when the migration is applied again: counting then starts anew,
-- off until private.start_deleted_account_counting is run for a later retention
-- schedule. "Members who left" stays Hidden for good in every period a President
-- opened while the count was on: its total was made of other ids than the earlier
-- read uses, so the release guard could no longer see a change of one person.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $gate$ begin perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]); end; $gate$;

do $guard$
declare
  pin record;
begin
  for pin in select * from (values
    ('public.get_vp_desk_trends(text,integer)', '08d3b8f0cf01c4497e5b3480593d300d'),
    ('private.chapter_membership_records(uuid,text,uuid)', 'eab213f018ad301bfe4ddb29946e77e1'),
    ('private.count_deleted_account_departure(uuid,jsonb)', '7457b5f7ef6820ecc162588de2b5a4fd'),
    ('private.coordinator_people_minimize_deleted_subject()', 'e10f21261c8082e3cbd31a6a590f8dff'),
    ('private.start_deleted_account_counting(text)', 'b2cee2738fc949aad924462048068ef5'),
    ('private.published_retention_version()', 'd947a46af68f4971ba2f8e1eddef42ce')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'not the definition this migration installed: %', pin.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private')
        and p.prosrc ~ '\m(chapter_membership_records|chapter_deleted_account_months|deleted_account_counting|published_retention_version|count_deleted_account_departure)\M'
        and p.oid not in (
          'public.get_vp_desk_trends(text,integer)'::pg_catalog.regprocedure,
          'private.count_deleted_account_departure(uuid,jsonb)'::pg_catalog.regprocedure,
          'private.coordinator_people_minimize_deleted_subject()'::pg_catalog.regprocedure,
          'private.start_deleted_account_counting(text)'::pg_catalog.regprocedure)) then
    raise exception 'still used by a later migration: the monthly count of deleted accounts' using errcode = '55000';
  end if;
end;
$guard$;

-- An atom under the floor makes the guard refuse that period from now on. The day
-- before the start is included, for zones east of UTC.
update private.pulse_release_partitions p
set atoms = p.atoms || '[["withheld since the undo of the deleted-account count"]]'::jsonb
from private.deleted_account_counting c
where case when p.scope like 'desk-vp-membersLeft-%' then
  pg_catalog.right(p.scope, 10)::date >= (c.started_at at time zone 'UTC')::date - 1 end;

create or replace function private.coordinator_people_minimize_deleted_subject()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[old.id],array[]::uuid[]);
  -- Auth deletion already enters the lifecycle-before-graph admission gate.
  -- Collapse non-identifying facts BEFORE the member's personal FK cascades.
  insert into private.coordinator_people_minimized_totals(organization_id,contact_events,next_step_changes)
    select l.organization_id,count(*) filter(where h.event_kind='contact'),count(*) filter(where h.event_kind='next_step')
    from private.coordinator_people_history h join private.coordinator_people_lists l on l.id=h.list_id
    where h.member_id=old.id group by l.organization_id
    on conflict(organization_id) do update set
      contact_events=private.coordinator_people_minimized_totals.contact_events+excluded.contact_events,
      next_step_changes=private.coordinator_people_minimized_totals.next_step_changes+excluded.next_step_changes;
  return old;
end;
$function$;
drop function private.count_deleted_account_departure(uuid, jsonb);
drop function private.start_deleted_account_counting(text);
drop function private.published_retention_version();
create or replace function public.get_vp_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  history_start constant timestamptz := timestamptz '2026-08-22 00:00:00+00';
  zone text;
  floor_size integer;
  caller_has_scopes boolean := false;
  case_ids uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  open_set jsonb; resolved_set jsonb; vote_set jsonb; joined_set jsonb; left_set jsonb;
begin
  if caller is null or not public.member_has_role(array['vp']) then
    raise exception 'president role required' using errcode = '42501';
  end if;
  if org is null or caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  -- get_vp_overview's leadership gate for a President. There a closed gate
  -- counts nothing; here it refuses, so a hidden desk never reads as a trend.
  if not (private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(org) or private.has_second_factor(caller))
    and (private.member_has_chapter_role(caller_chapter, array['vp'])
      or private.has_organization_role(org, array['vp']))) then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(org, caller_chapter);
  floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');

  -- The overview's open-case filter, unchanged but for its status.
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(c.id), array[]::uuid[]) into case_ids
  from public.member_cases c
  where c.learning_undone_at is null
    and case
      when c.user_id = caller then true
      when not caller_has_scopes
        and not exists (
          select 1 from private.case_identity_privacy privacy
          where privacy.case_id = c.id
        )
        then true
      else private.actor_case_scope_and_identity_allowed(caller, c)
    end
    and c.organization_id = org
    and c.chapter_id = caller_chapter;

  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  ),
  -- A ballot closed when an officer closed it or at its closing time,
  -- whichever came first. One closed with no recorded time was closed before
  -- closing was recorded (August 12, 2026), so in none of these periods.
  closed_ballots as materialized (
    select b.id, case when b.campaign_state = 'open' or b.closed_at is not null
      then least(b.closes_at, b.closed_at) end as closed_at
    from public.member_ballots b
    where b.campaign_state <> 'draft'
      and b.organization_id = org
      and (b.chapter_id is null or b.chapter_id = caller_chapter)
  ),
  -- Every record of a person entering or leaving this chapter. A null person
  -- is an account deleted since.
  records as materialized (
    select m.user_id as person, m.joined_at as at, true as inside
    from public.member_chapter_memberships m
    where m.chapter_id = caller_chapter
    union all
    select m.user_id, m.revoked_at, false
    from public.member_chapter_memberships m
    where m.chapter_id = caller_chapter and m.revoked_at is not null
    union all
    select i.auth_user_id, i.accepted_at, true
    from public.member_invitations i
    where i.chapter_id = caller_chapter and i.status = 'accepted'
    union all
    select a.target_user, a.created_at, a.action = 'grant_chapter_membership'
    from public.member_admin_audit a
    where a.action in ('grant_chapter_membership', 'revoke_chapter_membership')
      and a.detail ->> 'chapterId' = caller_chapter
    union all
    -- An organization's directory sync removes a person from every chapter
    -- they are in; one who was not in this chapter then is already out here.
    select l.entity_id::uuid, l.occurred_at, false
    from public.organization_audit_ledger l
    where l.organization_id = org and l.event_type = 'membership.scim_deprovisioned'
    union all
    -- Creating a chapter or an organization makes its creator a member with no
    -- invitation or grant.
    select a.actor, a.created_at, true
    from public.member_admin_audit a
    where a.action = 'create_chapter' and a.detail ->> 'chapterId' = caller_chapter and a.actor is null
    union all
    select l.actor_user_id, l.occurred_at, true
    from public.organization_audit_ledger l
    where l.organization_id = org and l.event_type = 'organization_self_created'
      and l.metadata ->> 'chapterId' = caller_chapter and l.actor_user_id is null
  ),
  moves as materialized (
    select r.person, r.at, r.inside,
      pg_catalog.lag(r.inside) over (partition by r.person order by r.at, r.inside desc) as was_inside
    from records r
    where r.person is not null
  ),
  sets as materialized (
    select p.ordinal, p.start_day, p.end_day, p.is_current,
      case when p.start_at >= history_start then
        (select coalesce(pg_catalog.jsonb_agg(choice.id), '[]'::jsonb)
         from closed_ballots b
         join public.member_ballot_choices choice on choice.ballot_id = b.id and choice.counts_for_turnout
         where b.closed_at >= p.start_at and b.closed_at < p.end_at) end as vote_ids,
      case when p.start_at >= history_start and not exists (
          select 1 from records lost
          where lost.person is null and lost.inside and lost.at >= p.start_at and (p.is_current or lost.at < p.end_at)) then
        (select coalesce(pg_catalog.jsonb_agg(distinct m.person), '[]'::jsonb)
         from moves m
         where m.inside and m.was_inside is not true
           and m.at >= p.start_at and (p.is_current or m.at < p.end_at)) end as joined_ids,
      case when p.start_at >= history_start and not exists (
          select 1 from records lost where lost.person is null and (p.is_current or lost.at < p.end_at)) then
        (select coalesce(pg_catalog.jsonb_agg(distinct m.person), '[]'::jsonb)
         from moves m
         where not m.inside and m.was_inside
           and m.at >= p.start_at and (p.is_current or m.at < p.end_at)) end as left_ids
    from periods p
  )
  select pg_catalog.array_agg(case when s.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || s.end_day::text end order by s.ordinal),
    pg_catalog.array_agg(p_unit || ':' || s.start_day::text order by s.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', s.start_day, 'end', s.end_day) order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(s.vote_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.joined_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.left_ids order by s.ordinal)
  into at_keys, unit_keys, periods, open_set, resolved_set, vote_set, joined_set, left_set
  from sets s
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = s.ordinal;

  scope := 'desk-vp-%s-';
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'openCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'openCases'), 'count', 'down', at_keys, open_set, floor_size),
      'resolvedCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'resolvedCases'), 'count', 'up', unit_keys, resolved_set, floor_size),
      'votesCast', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'votesCast'), 'count', 'up', unit_keys, vote_set, floor_size),
      'membersJoined', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersJoined'), 'count', 'up', unit_keys, joined_set, floor_size),
      'membersLeft', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersLeft'), 'count', 'down', unit_keys, left_set, floor_size)));
end;
end;
$function$;

revoke all on function public.get_vp_desk_trends(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_vp_desk_trends(text, integer) to authenticated;
comment on function public.get_vp_desk_trends(text, integer) is
  'REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218 (#14680): the President desk''s openCases, resolvedCases, votesCast (votes counted in ballots that closed in the period), membersJoined and membersLeft per week, month or year in the chapter''s zone, for the selected chapter. A value under the organization''s small-group floor, or one the partition guard refuses, is null with reason small_group; a period the records cannot prove, a deleted account''s join or departure included, is null with reason history_unavailable. President role, full two-step session, an organization and its chapter required (42501); other units 22023.';

drop function private.chapter_membership_records(uuid, text, uuid);
drop table private.chapter_deleted_account_months;
drop table private.deleted_account_counting;

delete from private.account_lifecycle_trigger_review r
where (r.kind = 'trigger' and r.schema_name = 'private' and r.table_name = 'chapter_deleted_account_months')
  or (r.kind = 'function' and r.schema_name = 'private' and r.object_name in (
    'count_deleted_account_departure(p_account uuid, p_app_meta jsonb)', 'chapter_membership_records(p_org uuid, p_chapter text, p_person uuid)'));

update private.account_lifecycle_trigger_review r set definition_hash =
  pg_catalog.md5(pg_catalog.pg_get_functiondef('private.coordinator_people_minimize_deleted_subject()'::pg_catalog.regprocedure))
where r.kind = 'function' and r.schema_name = 'private' and r.object_name = 'coordinator_people_minimize_deleted_subject()';

do $restored$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.coordinator_people_minimize_deleted_subject()'::pg_catalog.regprocedure)) is distinct from 'e24d4ed8c436ba10ce51f6b09a5d9d50' then
    raise exception 'the account deletion hook did not return to its earlier definition' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_vp_desk_trends(text,integer)'::pg_catalog.regprocedure)) is distinct from '4f224eed53c519feefa7a34d3a458490' then
    raise exception 'the read did not return to its earlier definition' using errcode = '55000';
  end if;
end;
$restored$;

commit;
