-- BUG-UNIONGROUND-SAVED-MEETING-CHART-SKIPS-SHARED-RELEASE-CHECK-20261224 (#15725)
-- BUG-UNIONGROUND-PULSE-SAYS-ZERO-CASES-TO-A-ONE-CHAPTER-PRESIDENT-20261228 (#16622)
-- No row and no grant of an existing object changes.
--
-- #15725. A chart of meeting check-ins (saved, shared, previewed or in the
-- explorer) counted live and applied only the floor, so one attendance corrected
-- or one account deleted moved a number by one.
-- 1. private.pulse_release_safe(uuid,jsonb,text) and the check on
--    private.pulse_release_partitions accept one more record per organization:
--    meeting:<md5 of the meeting id>. Floor and comparison are unchanged.
-- 2. private.pulse_meetings_release_safe(uuid,jsonb), new: passes each meeting's
--    people through that check, compared only with what was shown for the same
--    meeting. All of a chart's meetings are remembered, or none. When every meeting
--    is exactly as remembered it answers at once, with no lock.
-- 3. private.pulse_chart_values, for meeting check-ins:
--    a. rows are returned only when 2 agrees; otherwise the chart is withheld,
--       with the answer a small group gets;
--    b. a meeting counts once the weekly history has stored its week, or can no
--       longer store it. Until then a later correction would be stored there and
--       stand one person from the chart. A month with a meeting not counted yet is
--       left out, never sent as 0 or short;
--    c. the chart is withheld when a chapter's week differs from the stored
--       number by one person up to the floor.
--    The answer also carries finishedWeeks, for the wording. Other measures and
--    every other key are unchanged.
-- 4. public.get_pulse_meeting_turnout: 2 as well, so either chart catches a change
--    since the other. Its organization-wide check stays as it was.
-- What a member's look records counts only against the same meeting in these two
-- charts. The organization-wide record, which Notice reach, Meeting night poll,
-- Member actions, Weekly activity and Steward coverage also use, is not touched.
--
-- What the record holds. No name, account number, count or title, and no app role
-- can read it. But its scope names the meeting and its key lies in the same row, so
-- the database owner, or whoever holds a backup, could test whether a known account
-- was at that meeting, even after the account is deleted. The account deletion job
-- must not clear a person's code: the chart would then show 29 beside the 30 people
-- saw before.
--
-- #16622. "Cases your role may read" counts through
-- private.casework_staff_can_access, which opens no case to a President, Admin or
-- Advisor of one chapter, nor to a Secretary or Treasurer. They read 0 for every
-- month, whatever the chapter had. The card is no longer offered to them. Counting
-- by the President desk's rule instead would have shown them monthly numbers they
-- cannot see today, restricted cases among them. No case and no number opens here.
-- 5. private.pulse_hat_reads_cases(uuid,text), new: the roles that can read a case.
-- 6. private.pulse_chart_spec refuses the measure to every other role, so a chart
--    saved earlier reads as unavailable and can still be archived.
-- 7. public.pulse_chart_options and private.pulse_board_options no longer offer it.
--
-- Bodies from 20261221067071, 20261206104030, 20261221067055, 20261218258000 and
-- 20261221021000 with these edits; any other predecessor is refused.
--
-- RUN ORDER. This file takes ACCESS EXCLUSIVE on private.pulse_release_partitions,
-- last, for one scan of a small table. The apply runner keeps it until its request
-- ends, its state check included: up to about 35 s once it is granted. Meanwhile
-- Pulse and the desk figures wait, and a page gives up after 8 s. So: a quiet hour;
-- first the dry run, and read its "held" line; then the live run with
-- rehearsal_run=<the dry run's id> within 30 minutes, which saves one of the three
-- times the lock is taken; last in a request it shares with other files.
-- #16622 needs no table lock and adds nothing to this one: its work comes before it.
-- Undo: supabase/rollback/20261221067265_pulse_charts_hide_one_person_and_never_say_zero_cases.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef prints a table type with or without its schema, by the
-- session's search_path. The live apply runs with an empty one, so both do.
set local search_path = '';

do $predecessors$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.pulse_chart_values(jsonb,text,text)', '0f4f963fe008d8c04995b02a7e53d4d7'),
    ('public.get_pulse_meeting_turnout(text,text)', 'a86f99ffec1e2090fb36afe3e7df1fc8'),
    ('private.pulse_chart_spec(jsonb,text,text)', '875c8ed07467ff4955dc46f9cdf1e6b6'),
    ('public.pulse_chart_options(text)', 'd19a7b581fc1e2b0117ce998350d387b'),
    ('private.pulse_board_options(text,text)', '72c4d5f7ca221131a17d95d81104f53a')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
       is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

do $absent$
begin
  if pg_catalog.to_regprocedure('private.pulse_meetings_release_safe(uuid,jsonb)') is not null then
    raise exception 'already present: private.pulse_meetings_release_safe(uuid,jsonb)' using errcode = '55000';
  end if;
end;
$absent$;

do $absent$
begin
  if pg_catalog.to_regprocedure('private.pulse_hat_reads_cases(uuid,text)') is not null then
    raise exception 'already present: private.pulse_hat_reads_cases(uuid,text)' using errcode = '55000';
  end if;
end;
$absent$;

-- #16622
CREATE FUNCTION private.pulse_hat_reads_cases(p_org uuid, p_hat text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- The roles private.casework_staff_can_access lets in: a Steward and a
  -- Coordinator to cases of their own reach, and an Advisor, Admin or President
  -- of the whole organization. The same office in one chapter only opens no case.
  return case
    when p_hat in ('steward','coordinator') then true
    when p_hat is null or p_hat in ('member','regional_rep') then false
    else private.has_organization_role(p_org, array['advisor','admin','vp'])
  end;
end;
$function$;

revoke all on function private.pulse_hat_reads_cases(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.pulse_chart_spec(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; measure text; unit_id uuid;
begin
  org := private.pulse_chart_context(p_hat);
  if pg_catalog.jsonb_typeof(p_spec) is distinct from 'object'
    or p_spec->'version' is distinct from '1'::jsonb
    or (p_spec - array['version','measure','breakdown','period','form','unitID','caseType','level']) <> '{}'::jsonb
    or not (p_spec ?& array['measure','breakdown','period','form']) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  measure := p_spec->>'measure';
  if measure is null or measure not in ('my_actions','published_actions','meeting_turnout','visible_cases')
    or p_spec->>'form' is null or p_spec->>'form' not in ('bars','line','stack','meter','table')
    or p_spec->>'period' is null or p_spec->>'period' not in ('3m','6m','12m')
    or p_spec->>'breakdown' is null or p_spec->>'breakdown' not in ('month','meeting','unit') then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  -- #16622: also refused to a role that can read no case, which would read 0.
  if measure = 'visible_cases' and not private.pulse_hat_reads_cases(org,p_hat) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if p_spec ? 'level' and (p_spec->>'level' is null or p_spec->>'level' not in ('chapter','local','region')) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  -- #14987 (R7.5A): the region level is the Regional rep's only staff level;
  -- no other role reads it, and the Regional rep reads no other staff level.
  if (coalesce(p_spec->>'level','chapter') = 'region') <> (p_hat = 'regional_rep' and measure <> 'my_actions') then
    raise exception 'A Regional rep reads Pulse for its region''s chapters only.' using errcode = '42501';
  end if;
  if p_spec->>'level' = 'local' and (p_hat in ('member','regional_rep') or not private.has_organization_role(org,array[p_hat])) then
    raise exception 'local chart unavailable' using errcode = '42501';
  end if;
  if (p_spec->>'breakdown' = 'unit' or p_spec ? 'unitID') and p_hat <> 'admin' then
    raise exception 'unit chart unavailable' using errcode = '42501';
  end if;
  if (p_spec->>'breakdown' = 'meeting' and measure <> 'meeting_turnout')
    or (measure = 'my_actions' and (p_spec->>'breakdown' <> 'month' or p_spec ? 'unitID' or p_spec ? 'caseType' or p_spec->>'level' in ('local','region')))
    or (p_spec ? 'caseType' and (measure <> 'visible_cases' or p_spec->>'caseType' is null
      or p_spec->>'caseType' not in ('Discipline','Scheduling','Telework','Safety','Pay','Other'))) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  -- #14987 (r2o3): region figures never read p_chapter, and pulse_chart_context
  -- has checked the Regional rep's role; it needs no current chapter.
  if p_hat is distinct from 'regional_rep' and (not exists (select 1 from public.chapters c where c.id = p_chapter and c.organization_id = org)
    or not (exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = p_chapter and m.status = 'active')
      or (p_hat <> 'member' and private.has_organization_role(org,array[p_hat])))) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if p_spec ? 'unitID' then
    begin unit_id := (p_spec->>'unitID')::uuid;
    exception when invalid_text_representation then raise exception 'invalid chart specification' using errcode = '22023'; end;
    if unit_id is null or not exists (select 1 from private.chapter_units u
      where u.id = unit_id and u.organization_id = org and (u.chapter_id = p_chapter or p_spec->>'level' = 'local')) then
      raise exception 'chart unavailable' using errcode = '42501';
    end if;
  end if;
  return case when unit_id is null then p_spec else p_spec || pg_catalog.jsonb_build_object('unitID',unit_id::text) end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.pulse_chart_options(p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  return pg_catalog.jsonb_build_object('levels',case when p_hat = 'regional_rep' then pg_catalog.jsonb_build_array('region')
      when p_hat <> 'member' and private.has_organization_role(org,array[p_hat])
      then pg_catalog.jsonb_build_array('chapter','local') else pg_catalog.jsonb_build_array('chapter') end,
    'measures',case when not private.pulse_hat_reads_cases(org,p_hat)
    then pg_catalog.jsonb_build_array('my_actions','published_actions','meeting_turnout')
    else pg_catalog.jsonb_build_array('my_actions','published_actions','meeting_turnout','visible_cases') end,
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name || ' · ' || chapter.name,
        'current',u.chapter_id = private.current_member_chapter()) order by chapter.name,u.name,u.id)
      from private.chapter_units u join public.chapters chapter on chapter.id = u.chapter_id and chapter.organization_id = org
      where p_hat = 'admin' and u.organization_id = org and (u.chapter_id = private.current_member_chapter()
        or private.has_organization_role(org,array['admin']))),'[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION private.pulse_board_options(p_chapter_id text, p_hat text)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare keys text[] := array['measure:my_actions','measure:published_actions','measure:meeting_turnout'];
begin
  if private.pulse_hat_reads_cases(private.current_member_organization(),p_hat) then
    keys := pg_catalog.array_append(keys,'measure:visible_cases');
  end if;
  return keys || array(select key from pg_catalog.unnest(private.pulse_layout_options(p_chapter_id,p_hat)) with ordinality o(key,n)
    where key like 'saved:%' order by n);
end;
$function$;

-- #15725
CREATE FUNCTION private.pulse_meetings_release_safe(p_org uuid, p_meetings jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare held record; floor_size integer;
begin
  perform private.lock_case_graph_read();
  -- Nearly every look finds each meeting's people exactly as remembered. That
  -- needs no lock and writes nothing: a record only ever splits or grows, so what
  -- was released once may be released again, whoever else is looking.
  floor_size := private.organization_limit(p_org,'limits.analytics.anonymity_floor');
  if p_org = private.current_member_organization() and private.mfa_satisfied()
    and private.is_organization_member(p_org) and private.organization_is_union(p_org) and floor_size >= 1
    and not exists (
      select 1 from pg_catalog.jsonb_each(p_meetings) m
      left join private.pulse_release_partitions p on p.organization_id = p_org and p.scope = 'meeting:' || pg_catalog.md5(m.key)
      where p.scope is null or pg_catalog.jsonb_array_length(m.value) <> 1
        or exists (select 1 from pg_catalog.jsonb_array_elements(p.atoms) a where pg_catalog.jsonb_array_length(a) < floor_size)
        or (select pg_catalog.array_agg(distinct pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(person::uuid::text,'UTF8'), p.secret, 'sha256'),'hex'))
              from pg_catalog.jsonb_array_elements_text(m.value->0) person)
          is distinct from (select pg_catalog.array_agg(distinct code)
              from pg_catalog.jsonb_array_elements(p.atoms) a cross join lateral pg_catalog.jsonb_array_elements_text(a) code)
    ) then
    return true;
  end if;
  -- {meeting: [people, ...]}, each meeting compared only with itself. One reader
  -- of an organization at a time, so two charts never wait for each other's meetings.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-meetings:' || p_org::text, 0));
  for held in select m.key, m.value from pg_catalog.jsonb_each(p_meetings) m order by m.key loop
    if not private.pulse_release_safe(p_org, held.value, 'meeting:' || pg_catalog.md5(held.key)) then
      raise exception 'withheld' using errcode = 'PWH01';
    end if;
  end loop;
  return true;
exception when sqlstate 'PWH01' then
  -- Refused for one meeting: none of them is remembered as shown.
  return false;
end;
$function$;

revoke all on function private.pulse_meetings_release_safe(uuid,jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.pulse_chart_values(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid; spec jsonb; measure text; privacy_floor integer; rows jsonb; safe boolean;
  first_month timestamptz; selected_month timestamptz; explanation text; local_level boolean;
  scope text; this_month timestamp; from_month timestamp;
  region_level boolean; region_chapters text[] := array[]::text[];
  report_week date; counted_until timestamptz; meetings jsonb;
begin
  perform private.lock_case_graph_read();
  org := private.pulse_chart_context(p_hat);
  spec := private.pulse_chart_spec(p_spec, p_hat, p_chapter);
  measure := spec->>'measure';
  local_level := coalesce(spec->>'level','chapter') = 'local';
  -- #14987 (R7.5A): the Regional rep's region level counts the chapters its
  -- assigned region covers; every cell keeps the same privacy floor.
  region_level := coalesce(spec->>'level','chapter') = 'region';
  if region_level then
    region_chapters := coalesce(array(select c.id from public.chapters c
      where c.organization_id = org and private.regional_chapter_covers(org, c.id)), array[]::text[]);
  end if;
  if measure <> 'my_actions' and private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'rows','[]'::jsonb,'countedFrom','Complete the quarterly survey to see aggregate figures.','privacyFloor',10);
  end if;
  privacy_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- Months on the group's report clock (#9446): the chapter's, or the local's for a chart over several chapters.
  scope := case when local_level or region_level then null else p_chapter end;
  this_month := pg_catalog.date_trunc('month', private.report_day(org, scope, pg_catalog.now())::timestamp);
  first_month := private.report_day_start(org, scope, (this_month - interval '11 months')::date);
  from_month := this_month - case spec->>'period' when '3m' then interval '2 months' when '6m' then interval '5 months' else interval '11 months' end;
  selected_month := private.report_day_start(org, scope, from_month::date);
  -- #15725: the weekly history (private.take_pulse_weekly_snapshots) stores each
  -- week's check-ins once, after the week ends. A meeting counts here once that
  -- number is stored, or can no longer be, so there is always one to compare with.
  if measure = 'meeting_turnout' then
    report_week := pg_catalog.date_trunc('week', private.report_day(org, null, pg_catalog.now())::timestamp)::date;
    if not exists (select 1 from private.pulse_weekly_snapshots s where s.organization_id = org and s.week_start = report_week - 7) then
      report_week := report_week - 7;
    end if;
    counted_until := private.report_day_start(org, null, report_week);
  end if;
  explanation := case measure
    when 'my_actions' then 'Your recorded collective-action sign-ups, grouped by ' ||
      case when coalesce((select change.time_zone from private.report_clock_changes change
          where change.organization_id = org and change.starts_at <= pg_catalog.now() and (change.chapter_id is null or change.chapter_id = scope)
          order by change.chapter_id nulls last, change.starts_at desc limit 1), 'America/New_York') = 'America/New_York' then 'Eastern calendar month' else 'calendar month on your group''s clock' end -- fixed-zone: names New York's clock only while the group's figures are on it
      || '. Other people and product analytics are excluded.'
    when 'published_actions' then 'Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded.'
    when 'meeting_turnout' then 'Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded.'
    else 'Recorded cases in this chapter that your current staff role may read. Restricted or hidden cases outside that scope are excluded. Counts describe filings, not outcomes.' end;
  if local_level then explanation := pg_catalog.replace(explanation,'this chapter','your local');
    explanation := pg_catalog.replace(explanation,'chapter meetings','authorized meetings in your local'); end if;
  if region_level then explanation := pg_catalog.replace(explanation,'this chapter','the chapters your region covers');
    explanation := pg_catalog.replace(explanation,'chapter meetings','meetings you may see in the chapters your region covers'); end if;
  if spec ? 'unitID' then explanation := 'Unit: ' || (select u.name || ' · ' || c.name
    from private.chapter_units u join public.chapters c on c.id = u.chapter_id and c.organization_id = org
    where u.organization_id = org and u.id = (spec->>'unitID')::uuid) || '. ' || explanation; end if;
  if spec ? 'caseType' then explanation := 'Case type: ' || (spec->>'caseType') || '. ' || explanation; end if;
  if spec ? 'unitID' or spec->>'breakdown' = 'unit' then
    explanation := explanation || ' Units use current workplace details shared with administrators; private or unmatched details remain unassigned.';
  end if;
  with source as materialized (
    select p.user_id, p.joined_at as at, ''::text as meeting, ''::text as meeting_label, ''::text as kind, a.chapter_id as chapter
    from public.digital_action_participants p join public.digital_actions a on a.id = p.action_id and a.organization_id = p.organization_id
    where measure in ('my_actions','published_actions') and p.organization_id = org and p.joined_at >= first_month and p.joined_at <= pg_catalog.now()
      and (case when measure = 'my_actions' then p.user_id = auth.uid()
        else (case when region_level then a.chapter_id = any(region_chapters) else (a.chapter_id = p_chapter or local_level) end) and a.status in ('published','closed') end)
    union all
    select ch.user_id, e.starts_at, e.id,
      pg_catalog.to_char(e.starts_at at time zone private.record_time_zone(org, e.chapter_id, null),'YYYY-MM-DD HH24:MI') || ' · ' || e.title, ''::text, e.chapter_id
    from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
    join public.chapters event_chapter on event_chapter.id = e.chapter_id
    where measure = 'meeting_turnout' and event_chapter.organization_id = org and (case when region_level then e.chapter_id = any(region_chapters) else (e.chapter_id = p_chapter or local_level) end)
      and e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= first_month and e.starts_at < counted_until
      and private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies)
    union all
    select c.user_id, c.created_at, ''::text, ''::text, case when c.case_type in ('Discipline','Scheduling','Telework','Safety','Pay') then c.case_type else 'Other' end, c.chapter_id
    from public.member_cases c
    where measure = 'visible_cases' and c.organization_id = org and (case when region_level then c.chapter_id = any(region_chapters) else (c.chapter_id = p_chapter or local_level) end)
      and c.created_at >= first_month and c.created_at <= pg_catalog.now() and private.casework_staff_can_access(c.id)
      and (p_hat <> 'steward' or c.user_id in (select private.staff_visible_member_ids('steward')))
  ), attributed as materialized (
    select s.*, pg_catalog.date_trunc('month',private.report_day(org, scope, s.at)::timestamp) as month,
      coalesce(u.id::text,'unassigned') as unit,
      coalesce(u.name,'Unassigned unit') || case when local_level or region_level then ' · ' || coalesce(chapter.name,'Organization-wide') else '' end as unit_name
    from source s
    left join public.member_profile_details d on d.user_id = s.user_id and d.details_visibility = 'admins' and p_hat = 'admin'
    left join private.chapter_units u on u.organization_id = org and u.chapter_id = s.chapter and u.name = d.worksite
    left join public.chapters chapter on chapter.id = s.chapter and chapter.organization_id = org
  ), cells as (
    select month, meeting, kind, unit, chapter, pg_catalog.count(distinct user_id) as people,
      case when measure = 'meeting_turnout' then pg_catalog.jsonb_agg(distinct user_id) end as attendees
    from attributed group by month, meeting, kind, unit, chapter
  ), selected as (
    select case spec->>'breakdown' when 'unit' then a.unit_name when 'meeting' then a.meeting_label else pg_catalog.to_char(a.month,'YYYY-MM') end as label,
      pg_catalog.count(*)::integer as value
    from attributed a where a.at >= selected_month
      and (not (spec ? 'unitID') or a.unit = spec->>'unitID') and (not (spec ? 'caseType') or a.kind = spec->>'caseType')
    group by 1, case when spec->>'breakdown' = 'meeting' then a.meeting end
  ), plotted as (
    select label,value from selected where spec->>'breakdown' <> 'month'
    union all
    select pg_catalog.to_char(m.month,'YYYY-MM'),coalesce(s.value,0)
    from pg_catalog.generate_series(
      from_month, this_month, interval '1 month') m(month)
    left join selected s on s.label = pg_catalog.to_char(m.month,'YYYY-MM')
    where spec->>'breakdown' = 'month'
      -- #15725: a month with a meeting not counted yet is left out, never sent as 0 or short.
      and not (measure = 'meeting_turnout' and exists (
        select 1 from public.member_events e join public.chapters event_chapter on event_chapter.id = e.chapter_id and event_chapter.organization_id = org
        where (case when region_level then e.chapter_id = any(region_chapters) else (e.chapter_id = p_chapter or local_level) end)
          and e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= counted_until and e.starts_at <= pg_catalog.now()
          and pg_catalog.date_trunc('month', private.report_day(org, scope, e.starts_at)::timestamp) = m.month
          and private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies)))
  )
  select coalesce((select pg_catalog.bool_and(people >= privacy_floor) from cells),true),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'value',value) order by label) from plotted),'[]'::jsonb),
    (select pg_catalog.jsonb_object_agg(held.meeting, held.people) from (
      select meeting, pg_catalog.jsonb_agg(attendees order by month, unit) as people from cells where measure = 'meeting_turnout' group by meeting) held)
    into safe, rows, meetings;
  -- #15725: a week's live check-ins and its stored number are the same, or at
  -- least the floor apart, wherever this reader's chart counts a meeting.
  if measure = 'meeting_turnout' and safe then
    safe := not exists (
      select 1 from (
        select w.chapter_id, w.week_start, w.value from private.pulse_weekly_snapshots w
        where w.organization_id = org and w.measure = 'meeting_checkins' and w.value is not null
      ) s
      cross join lateral (
        select pg_catalog.sum(m.people)::integer as counted, pg_catalog.bool_or(m.readable) as readable
        from (
          select pg_catalog.count(*) as people, private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies) as readable
          from public.member_events e join public.member_event_checkins ch on ch.event_id = e.id
          where e.chapter_id = s.chapter_id and e.event_kind = 'meeting' and e.cancelled_at is null
            and e.starts_at >= private.report_day_start(org, null, s.week_start)
            and e.starts_at < private.report_day_start(org, null, s.week_start + 7)
          group by e.id
        ) m
      ) live
      where (case when region_level then s.chapter_id = any(region_chapters) else s.chapter_id = p_chapter or (local_level and s.chapter_id is not null) end)
        and s.week_start >= pg_catalog.date_trunc('week', private.report_day(org, null, first_month)::timestamp)::date and s.week_start < report_week
        and live.readable and live.counted <> s.value and pg_catalog.abs(live.counted - s.value) < privacy_floor);
  end if;
  -- #15725: each meeting's people (each unit's, for an administrator) are compared
  -- with those any chart showed for that meeting; last, so only what is shown is kept.
  if measure = 'meeting_turnout' and safe and meetings is not null then
    safe := private.pulse_meetings_release_safe(org, meetings);
  end if;
  return pg_catalog.jsonb_build_object('rows',case when safe or measure = 'my_actions' then rows else '[]'::jsonb end,
    'withheld',not safe and measure <> 'my_actions','privacyFloor',privacy_floor,'person',measure = 'my_actions',
    'countedFrom',explanation,'period',spec->>'period','form',spec->>'form')
    || case when measure = 'meeting_turnout' then pg_catalog.jsonb_build_object('finishedWeeks',true) else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_pulse_meeting_turnout(p_chapter_id text, p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid;
  zone text;
  this_month date;
  first_month date;
  from_instant timestamptz;
  to_instant timestamptz;
  records bigint;
  groups jsonb;
  meetings jsonb;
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
    (select pg_catalog.jsonb_object_agg(id,pg_catalog.jsonb_build_array(people)) from by_meeting where metric = 'attended'),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'month',pg_catalog.to_char(m.month,'YYYY-MM'),'attended',coalesce(t.attended,0),'rsvps',coalesce(t.rsvps,0)) order by m.month)
      from months m left join totals t using (month))
  into records,groups,meetings,figures;

  if records = 0 then return pg_catalog.jsonb_build_object('state','no_eligible_records'); end if;
  if records > 60000 then
    return pg_catalog.jsonb_build_object('state','withheld');
  end if;
  -- #15725: also compared, meeting by meeting, with what a saved chart showed.
  -- Both checks remember this chart, or neither does.
  begin
    if not private.pulse_meetings_release_safe(org,coalesce(meetings,'{}'::jsonb)) or not private.pulse_release_safe(org,groups) then
      raise exception 'withheld' using errcode = 'PWH01';
    end if;
  exception when sqlstate 'PWH01' then
    return pg_catalog.jsonb_build_object('state','withheld');
  end;
  return pg_catalog.jsonb_build_object('state','ready','chapterId',p_chapter_id,'rows',figures);
end;
end;
$function$;

-- Last, so the table is held for as little as this file can.
lock table private.pulse_release_partitions in access exclusive mode;

-- As an undo that found meeting records left them, or as Main has them.
do $record$
begin
  if not coalesce(pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.pulse_release_safe(uuid,jsonb,text)'))) = any (array['ef83d83f2fa728c2176760bdcb3e9972','bceed15b654bed30f0ac7e087344b26a']), false) then
    raise exception 'unreviewed predecessor: private.pulse_release_safe(uuid,jsonb,text)' using errcode = '55000';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass and c.conname = 'pulse_release_partitions_scope_check'
        and pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) = any (array['cf125d07c307726d40a7573810b409e7','a3f05e5d2fdb773243644d693cb833c6'])) then
    raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check' using errcode = '55000';
  end if;
end;
$record$;

alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  CHECK (((scope = ''::text) OR (scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount)|vp-openCases)-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions)|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text) OR (scope ~ '^meeting:[0-9a-f]{32}$'::text)));
comment on table private.pulse_release_partitions is '#8927, #12669, #13252, #13932: RPC-only privacy comparison state. Scope '''' is the organization-wide partition every Pulse chart but Casework uses; a Casework read keeps one partition per chart and week (scope chart:YYYY-MM-DD); a staff desk trend keeps one per desk and figure and, for a figure counted at an instant, per end day (desk-<desk>-<figure>-at:YYYY-MM-DD) or current week (desk-<desk>-<figure>-now:<Monday>), else per unit and period (desk-<desk>-<figure>-<unit>:YYYY-MM-DD); get_coordinator_kpis keeps the Coordinator figures counted now in the same current-week partitions, and its count of every resolved case in desk-coordinator-resolved-now:<Monday>. Salted per row, unlinkable outside this table; no account UUIDs, raw votes, source identifiers or figures. All nonempty Boolean atoms must meet the current floor. Never prune or reset a partition: doing so would forget previously disclosed intersections. #14811: the Advisor desk''s restricted count keeps desk-advisor-restrictedOpen-now:<Monday>. #15725: one meeting''s check-ins keep meeting:<md5 of the meeting id>, read and written by a chart of meeting check-ins and by Meeting turnout only. No name, account number or count is kept and no app role can read it, but the digest names the meeting and the key lies in the same row: the database owner, or whoever holds a backup, could test whether a known account was at that meeting, even after the account is deleted. Clearing one person''s code would let the change of one person be shown.';

CREATE OR REPLACE FUNCTION private.pulse_release_safe(p_org uuid, p_groups jsonb, p_scope text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  floor_value integer;
  salt bytea;
  prior jsonb;
  working jsonb;
  refined jsonb;
  source_group jsonb;
  atom jsonb;
  tokens jsonb;
  token_set jsonb;
  known_set jsonb;
  inside_group jsonb;
  outside_group jsonb;
  newcomers jsonb;
begin
  -- Only authenticated server reads call this helper, after their source gate.
  if (select auth.uid()) is null or not private.mfa_satisfied()
    or p_org is distinct from private.current_member_organization()
    or not private.is_organization_member(p_org)
    or not private.organization_is_union(p_org) then return false; end if;
  -- '' is the organization-wide partition every other Pulse chart keeps;
  -- a Casework read names its chart and the Monday of its week (#12669).
  -- A staff desk trend names its desk and figure, then at:<end day> or
  -- now:<Monday> for a figure counted at an instant, or <unit>:<first day>
  -- for one counted within a period, in the group's zone (#13252).
  -- get_coordinator_kpis' resolved, every resolved case counted now, is
  -- desk-coordinator-resolved-now:<Monday> (#13932). The Advisor desk's
  -- restricted count is desk-advisor-restrictedOpen-now:<Monday> (#14811).
  -- The President desk's trends are desk-vp-<figure>, keyed the same way (#14680).
  -- One meeting's check-ins are meeting:<digest of its id> (#15725).
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount)|vp-openCases)-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions)|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_scope ~ '^meeting:[0-9a-f]{32}$') then return false; end if;
  floor_value := private.organization_limit(p_org,'limits.analytics.anonymity_floor');
  if floor_value is null or floor_value<1 or pg_catalog.jsonb_typeof(p_groups) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_groups)>32 then return false; end if;
  if exists(select 1 from pg_catalog.jsonb_array_elements(p_groups) g where pg_catalog.jsonb_typeof(g) is distinct from 'array') then return false; end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(p_groups) g cross join lateral pg_catalog.jsonb_array_elements(g) person)>60000 then return false; end if;
  insert into private.pulse_release_partitions(organization_id,scope) values(p_org,p_scope) on conflict do nothing;
  select s.secret,s.atoms into salt,prior from private.pulse_release_partitions s where s.organization_id=p_org and s.scope=p_scope for update;
  working:=prior;
  if exists(select 1 from pg_catalog.jsonb_array_elements(working) a where pg_catalog.jsonb_array_length(a)<floor_value) then return false; end if;
  for source_group in select value from pg_catalog.jsonb_array_elements(p_groups) loop
    select coalesce(pg_catalog.jsonb_agg(t order by t),'[]'::jsonb) into tokens from (
      select distinct pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(person::uuid::text,'UTF8'),salt,'sha256'),'hex') t
      from pg_catalog.jsonb_array_elements_text(source_group) person
    ) hashed;
    if pg_catalog.jsonb_array_length(tokens)=0 then continue; end if;
    if pg_catalog.jsonb_array_length(tokens)<floor_value then return false; end if;
    select pg_catalog.jsonb_object_agg(t,true) into token_set from pg_catalog.jsonb_array_elements_text(tokens) t;
    select coalesce(pg_catalog.jsonb_object_agg(t,true),'{}'::jsonb) into known_set
      from pg_catalog.jsonb_array_elements(working) a cross join lateral pg_catalog.jsonb_array_elements_text(a) t;
    refined:='[]'::jsonb;
    for atom in select value from pg_catalog.jsonb_array_elements(working) loop
      select coalesce(pg_catalog.jsonb_agg(t order by t) filter(where token_set ? t),'[]'::jsonb),
        coalesce(pg_catalog.jsonb_agg(t order by t) filter(where not (token_set ? t)),'[]'::jsonb)
      into inside_group,outside_group from pg_catalog.jsonb_array_elements_text(atom) t;
      if (pg_catalog.jsonb_array_length(inside_group)>0 and pg_catalog.jsonb_array_length(inside_group)<floor_value)
        or (pg_catalog.jsonb_array_length(outside_group)>0 and pg_catalog.jsonb_array_length(outside_group)<floor_value) then return false; end if;
      if pg_catalog.jsonb_array_length(inside_group)>0 then refined:=refined||pg_catalog.jsonb_build_array(inside_group); end if;
      if pg_catalog.jsonb_array_length(outside_group)>0 then refined:=refined||pg_catalog.jsonb_build_array(outside_group); end if;
    end loop;
    select coalesce(pg_catalog.jsonb_agg(t order by t),'[]'::jsonb) into newcomers
    from pg_catalog.jsonb_array_elements_text(tokens) t
    where not (known_set ? t);
    if pg_catalog.jsonb_array_length(newcomers)>0 then
      if pg_catalog.jsonb_array_length(newcomers)<floor_value then return false; end if;
      refined:=refined||pg_catalog.jsonb_build_array(newcomers);
    end if;
    working:=refined;
    if pg_catalog.jsonb_array_length(working)>2048 or pg_catalog.pg_column_size(working)>4194304 then return false; end if;
  end loop;
  if working is distinct from prior then update private.pulse_release_partitions set atoms=working where organization_id=p_org and scope=p_scope; end if;
  return true;
end;
end;
$function$;

-- Project decision, grants and comments stay with create or replace. A function the
-- account-lifecycle trigger surface reaches keeps a current receipt; an absent
-- receipt stays absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('private.pulse_chart_values(jsonb,text,text)'::regprocedure,
                 'private.pulse_release_safe(uuid,jsonb,text)'::regprocedure,
                 'public.get_pulse_meeting_turnout(text,text)'::regprocedure,
                 'private.pulse_chart_spec(jsonb,text,text)'::regprocedure,
                 'public.pulse_chart_options(text)'::regprocedure,
                 'private.pulse_board_options(text,text)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

notify pgrst, 'reload schema';
commit;
