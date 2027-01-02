-- #8927: Meeting turnout on phone Chapter Pulse.
-- The layout options keep
-- every key on Main (Member actions, Weekly activity) and add this one.
-- Each selected-chapter meeting can contribute one going RSVP and one
-- check-in per person. The chart sums meeting counts by the month in which
-- the meeting began, on the chapter clock. An RSVP is not an attendance
-- denominator: a person can attend without responding.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.get_pulse_meeting_turnout(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid;
  zone text;
  this_month date;
  first_month date;
  from_instant timestamptz;
  to_instant timestamptz;
  records bigint;
  groups jsonb;
  figures jsonb;
begin
  if auth.uid() is null or not private.mfa_satisfied()
    or p_hat is null or p_hat not in ('president','vp','admin') then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if not coalesce(private.member_can_access_event_scope(p_chapter_id,false,false),false) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('state','locked');
  end if;
  zone := private.group_time_zone(org,p_chapter_id);
  this_month := pg_catalog.date_trunc('month',private.local_day(zone)::timestamp)::date;
  first_month := (this_month - interval '4 months')::date;
  from_instant := private.local_day_start(zone,first_month);
  to_instant := private.local_day_start(zone,this_month);
  if from_instant is null or to_instant is null then
    return pg_catalog.jsonb_build_object('state','unavailable');
  end if;

  with months as (
    select m::date as month from pg_catalog.generate_series(first_month::timestamp,
      this_month::timestamp - interval '1 month',interval '1 month') m
  ), meetings as materialized (
    select e.id,pg_catalog.date_trunc('month',e.starts_at at time zone zone)::date as month
    from public.member_events e join public.chapters c on c.id = e.chapter_id and c.organization_id = org
    where e.chapter_id = p_chapter_id and e.event_kind = 'meeting' and e.cancelled_at is null
      and e.starts_at >= from_instant and e.starts_at < to_instant
      and greatest(e.ends_at,e.starts_at + interval '4 hours') < pg_catalog.now()
  ), contributions as materialized (
    (select m.id,m.month,r.user_id,'rsvp'::text as metric from meetings m
      join public.member_event_rsvps r on r.event_id = m.id and r.status = 'going'
    union all
    select m.id,m.month,k.user_id,'attended'::text from meetings m
      join public.member_event_checkins k on k.event_id = m.id)
    limit 60001
  ), by_meeting as (
    -- Keep the groups finer than the monthly sums. The existing calendar
    -- surfaces can show counts by individual meeting or use different
    -- boundaries. Protect every meeting's RSVP and check-in sets together
    -- before combining those sets into any chart period.
    select id,month,metric,pg_catalog.count(*) as total,pg_catalog.jsonb_agg(user_id order by user_id) as people
    from contributions group by id,month,metric
  ), totals as (
    select month,pg_catalog.sum(total) filter (where metric = 'attended') as attended,
      pg_catalog.sum(total) filter (where metric = 'rsvp') as rsvps
    from by_meeting group by month
  )
  select (select pg_catalog.count(*) from contributions),
    (select pg_catalog.jsonb_agg(people order by month,id,metric) from by_meeting),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'month',pg_catalog.to_char(m.month,'YYYY-MM'),'attended',coalesce(t.attended,0),'rsvps',coalesce(t.rsvps,0)) order by m.month)
      from months m left join totals t using (month))
  into records,groups,figures;

  if records = 0 then return pg_catalog.jsonb_build_object('state','no_eligible_records'); end if;
  if records > 60000 or not private.pulse_release_safe(org,groups) then
    return pg_catalog.jsonb_build_object('state','withheld');
  end if;
  return pg_catalog.jsonb_build_object('state','ready','chapterId',p_chapter_id,'rows',figures);
end;
end;
$function$;
revoke all on function public.get_pulse_meeting_turnout(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_meeting_turnout(text,text) to authenticated;
comment on function public.get_pulse_meeting_turnout(text,text) is
  '#8927: for President, VP and Admin hats in the selected chapter, counts going RSVPs and check-ins from completed, uncancelled meetings in the last four complete chapter months. Excludes other chapters and RSVP statuses. The shared organization privacy guard protects meeting-level contribution groups before releasing monthly totals.';

create or replace function private.pulse_layout_options(p_chapter_id text,p_hat text)
returns text[] language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; chart record; ready_key text; keys text[] := array['fixed:actions','fixed:outcomes','fixed:poll'];
begin
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if p_hat = 'member' then
    keys := keys || array['fixed:week','fixed:meetings'];
  elsif p_hat in ('vp','president') then
    keys := keys || array['fixed:membership','fixed:meetings','fixed:turnout','fixed:reach'];
  elsif p_hat = 'advisor' then keys := keys || array['fixed:health'];
  elsif p_hat = 'coordinator' then keys := keys || array['fixed:workload','fixed:flow','fixed:unassigned'];
  elsif p_hat = 'admin' then keys := keys || array['fixed:access','fixed:attention','fixed:events','fixed:forms'];
  elsif p_hat = 'steward' then
    keys := keys || array['fixed:caseload','fixed:requests','fixed:forms','fixed:unassigned','fixed:workload','fixed:ulp','fixed:quorum'];
  end if;
  -- The existing history read exposes this chapter series only to an active
  -- chapter member or an organization-wide hat, and has no local series.
  if private.member_can_access_event_scope(p_chapter_id,false,false) then
    keys := keys || array['fixed:history-chapter-meeting_checkins'];
  end if;
  -- #8927 slice 3: the Casework ready charts follow the same server gate as
  -- their reads (chapter case staff, selected chapter, union organization).
  if p_hat <> 'member' and private.pulse_casework_allowed(org,p_chapter_id) then
    keys := keys || array['ready:open-overdue','ready:resolution-rate','ready:days-to-resolve','ready:casework'];
  end if;
  -- Reuse the existing caller-scoped registry. Layout context above has
  -- already validated the selected chapter and hat; the registry returns
  -- identifiers only and never runs either chart's figures read.
  for ready_key in
    select option.value->>'key'
    from pg_catalog.jsonb_array_elements(public.pulse_ready_chart_options()) as option(value)
    where option.value->>'key' in ('ready:notice-reach','ready:meeting-night-poll')
  loop
    keys := pg_catalog.array_append(keys,ready_key);
  end loop;
  if private.pulse_member_actions_hat(p_hat) then
    keys := pg_catalog.array_append(keys,'ready:member-actions');
  end if;
  if exists(select 1 from private.pulse_activity_channels(p_chapter_id)) then
    keys := pg_catalog.array_append(keys,'ready:weekly-activity');
  end if;
  -- Meeting turnout uses the same hat and chapter event-scope gate as its read.
  if p_hat in ('president','vp','admin') and private.member_can_access_event_scope(p_chapter_id,false,false) then
    keys := pg_catalog.array_append(keys,'ready:meeting-turnout');
  end if;
  for chart in select c.id,c.spec from private.pulse_saved_charts c
    where c.owner_id = auth.uid() and c.organization_id = org and c.chapter_id = p_chapter_id
      and c.deleted_at is null order by c.id limit 30 loop
    begin
      perform private.pulse_chart_spec(chart.spec,p_hat,p_chapter_id);
      keys := pg_catalog.array_append(keys,'saved:' || chart.id::text);
    exception when insufficient_privilege or invalid_parameter_value then
      -- Revoked roles, removed units and unavailable specs withdraw the key.
      null;
    end;
  end loop;
  return keys;
end;
$function$;

commit;
