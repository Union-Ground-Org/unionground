-- UX-UNIONGROUND-PULSE-READ-ONLY-REGIONAL-REP-CAN-STILL-SAVE-A-PERSONAL-LAYOUT-20261220
-- (#15090, gate findings r2o4 and r1o5 of #15031) and
-- BUG-UNIONGROUND-PULSE-REGIONAL-REP-WITHOUT-A-CHAPTER-OR-REGION-GETS-ERRORS-INSTEAD-OF-EMPTY-STATES-20261220
-- (#15091, gate findings r3o1, r4o1 and r4o2 of #15031), stamp 265000.
--
-- Pulse is read only for a Regional rep: no saving,
-- sharing, goals or notes, and no figures with no region.
--
-- 1. public.save_pulse_layout (#15090). 20261218258000 refuses every
--    saved-chart write for the hat, but the layout save still reached
--    private.pulse_layout_context, which delegates to pulse_chart_context and
--    so admits the hat. A Regional rep could write, or reset,
--    private.pulse_layouts: the row keyed by owner and chapter that the
--    person's other hats share. The save now refuses the hat with the same
--    plain message as the saved-chart writes, before anything is read or
--    written, for a save and a reset (p_entries null) alike. Every other hat
--    is unchanged, and so is get_pulse_layout.
-- 2. public.get_pulse_history(text, integer) (#15091). For a Regional rep with
--    no chapter it returned weeks, series and canLoadOlder only, without the
--    locked and privacyFloor fields both clients require, and with no region
--    the context's refusal reached the phones as a failed history with Retry.
--    Both now return the empty history in the full shape. (Finding r4o2, a
--    member chapter outside the staff organization, cannot arise; see below.)
--    No figure is returned in any of them, so "nothing with no region" holds.
--    Every other hat and every other refusal is unchanged.
--
-- The two functions share no table write and take no new lock; both are
-- replaced in place with their grants kept. Rollback is the predecessor
-- bodies (20261113148000, 20261218258000), and one disposable proof covers
-- both.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_pulse_layout(text,jsonb,text)'::regprocedure))
    is distinct from 'e3dd41d47bd6956d1872001cbb7c8a3f' then
    raise exception 'unreviewed predecessor: public.save_pulse_layout(text, jsonb, text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_pulse_history(text,integer)'::regprocedure))
    is distinct from '4ea86a0f93eaeb69b3d44fd3f1aa0b34' then
    raise exception 'unreviewed predecessor: public.get_pulse_history(text, integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.save_pulse_layout(p_chapter_id text, p_entries jsonb DEFAULT NULL::jsonb, p_hat text DEFAULT 'member'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; keys text[];
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- #15090: Pulse is read only for a Regional rep,
  -- its layout included; the layout row is shared with the person's other hats.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if p_entries is null then
    delete from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id;
    return;
  end if;
  if not private.pulse_layout_entries_valid(p_entries) then
    raise exception 'invalid layout' using errcode = '22023';
  end if;
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_entries) e
    where not ((e->>'key') = any(keys))) then
    -- Unknown, deleted, foreign-owned and currently unauthorized keys all
    -- receive the same refusal; stored chart existence is never disclosed.
    raise exception 'layout unavailable' using errcode = '42501';
  end if;
  insert into private.pulse_layouts(owner_id,organization_id,chapter_id,entries)
    values(auth.uid(),org,p_chapter_id,p_entries)
    on conflict(owner_id,chapter_id) do update set entries = excluded.entries,organization_id = excluded.organization_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_pulse_history(p_hat text, p_week_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  week_limit integer := greatest(12, least(coalesce(p_week_count, 12), 53));
  org uuid; chapter text; local_level boolean; meetings_visible boolean; weeks date[]; first_week date; series jsonb; current_floor integer; open_month date;
  no_region boolean := false;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #15091 (r4o1): a Regional rep with no region reads no figures (R7.5A), and
  -- its weekly history is the empty one, not the refusal. That message is the
  -- context's last check, raised only for a staff-verified Regional rep; every
  -- other refusal is raised again unchanged.
  begin
    org := private.pulse_chart_context(p_hat);
  exception when insufficient_privilege then
    if p_hat is distinct from 'regional_rep'
      or sqlerrm is distinct from 'Pulse for a Regional rep needs an assigned region. An Advisor or Admin assigns one.' then
      raise;
    end if;
    org := private.current_mobile_staff_organization();
    no_region := true;
  end;
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'weeks','[]'::jsonb,'series','[]'::jsonb,'canLoadOlder',false);
  end if;
  current_floor := greatest(10,coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: weekly snapshots and whole-month publication use the same stored Eastern reporting calendar.
  open_month := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;
  chapter := private.current_member_chapter();
  -- #14987 (R7.5A): the weekly history has no region row; a Regional rep keeps
  -- member-level reach here (its own chapter when it is a member of it).
  local_level := p_hat not in ('member','regional_rep') and private.has_organization_role(org,array[p_hat]);
  -- #14987 (r1o2), #15091 (r3o1, r4o1): a Regional rep with no region or no
  -- chapter of its own has no member-level history to show. It gets the empty
  -- history in the shape every client reads (locked, privacyFloor), not a
  -- refusal. (r4o2, a member chapter outside the staff organization, does not
  -- arise: with a profile chapter, current_mobile_staff_organization() is that
  -- chapter's own organization or null, which the context refuses first.)
  if p_hat = 'regional_rep' and (no_region or chapter is null) then
    return pg_catalog.jsonb_build_object('locked',false,'privacyFloor',current_floor,'canLoadOlder',false,
      'since',null,'complete',false,'weeks','[]'::jsonb,'series','[]'::jsonb);
  end if;
  if chapter is null or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
    or not (local_level or exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = chapter and m.status = 'active')) then
    raise exception 'history unavailable' using errcode = '42501';
  end if;
  meetings_visible := coalesce(private.member_can_access_event_scope(chapter, false, false), false);
  select pg_catalog.array_agg(w.week_start order by w.week_start) into weeks from (
    select distinct s.week_start from private.pulse_weekly_snapshots s where s.organization_id = org
    order by s.week_start desc limit week_limit) w;
  select pg_catalog.min(s.week_start) into first_week from private.pulse_weekly_snapshots s where s.organization_id = org;
  with levels as (
    select chapter as chapter_id, 'chapter'::text as level
    union all select null::text, 'local' where local_level
  ), shown as (
    -- The organization row stands for the cube: a withheld week is withheld
    -- for every chapter of that organization and measure.
    select m.measure, w.week, not exists (
      select 1 from pg_catalog.generate_series(
          pg_catalog.date_trunc('month', w.week::timestamp), pg_catalog.date_trunc('month', (w.week + 6)::timestamp), interval '1 month') month(start)
      where month.start::date >= open_month or exists (
        select 1 from pg_catalog.generate_series(pg_catalog.date_trunc('week', month.start),
            month.start + interval '1 month' - interval '1 day', interval '7 days') touching(start)
        where not exists (select 1 from private.pulse_weekly_snapshots t where t.organization_id = org and t.chapter_id is null
          and t.measure = m.measure and t.week_start = touching.start::date and not t.withheld and t.privacy_floor >= current_floor))) as ready
    from pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
  ), points as (
    select l.level, m.measure, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'week',pg_catalog.to_char(w.week,'YYYY-MM-DD'),
        'value',case when r.ready and s.privacy_floor >= current_floor then s.value end,
        'withheld',coalesce(s.withheld or s.privacy_floor < current_floor,false),
        'pending',s.week_start is not null and not s.withheld and s.privacy_floor >= current_floor and not r.ready,
        'recorded',s.week_start is not null) order by w.week) as points
    from levels l cross join pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
    join shown r on r.measure = m.measure and r.week = w.week
    left join private.pulse_weekly_snapshots s on s.organization_id = org and s.chapter_id is not distinct from l.chapter_id
      and s.week_start = w.week and s.measure = m.measure
    where m.measure <> 'meeting_checkins' or (l.level = 'chapter' and meetings_visible)
    group by l.level, m.measure
  )
  -- Direction compares the last two shown weeks only when they are adjacent.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('level',p.level,'measure',p.measure,'points',p.points,
      'direction',(select case when pg_catalog.count(*) < 2 or pg_catalog.max(x.week) - pg_catalog.min(x.week) <> 7 then null
          when pg_catalog.max(x.value) filter (where x.n = 1) > pg_catalog.max(x.value) filter (where x.n = 2) then 'up'
          when pg_catalog.max(x.value) filter (where x.n = 1) < pg_catalog.max(x.value) filter (where x.n = 2) then 'down' else 'flat' end
        from (select (e->>'week')::date as week, (e->>'value')::integer as value,
            pg_catalog.row_number() over (order by e->>'week' desc) as n
          from pg_catalog.jsonb_array_elements(p.points) e where pg_catalog.jsonb_typeof(e->'value') = 'number') x where x.n <= 2))
      order by p.level, p.measure),'[]'::jsonb)
  into series from points p;
  return pg_catalog.jsonb_build_object('locked',false,
    'privacyFloor',current_floor,
    'canLoadOlder',meetings_visible and week_limit < 53 and coalesce(first_week < weeks[1], false),
    'since',pg_catalog.to_char(first_week,'YYYY-MM-DD'),'complete',coalesce(pg_catalog.array_length(weeks,1),0) >= 12,
    'weeks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_char(w,'YYYY-MM-DD') order by w) from pg_catalog.unnest(weeks) w),'[]'::jsonb),
    'series',series);
end;
$function$;

notify pgrst, 'reload schema';
commit;
