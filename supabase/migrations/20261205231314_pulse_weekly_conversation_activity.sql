-- #8927 decision F: privacy-checked counts of retained chapter conversation activity.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Preserve the clock of a published week. No people, message identifiers or
-- figures are stored in this calendar table.
create table private.pulse_activity_weeks (
  organization_id uuid not null,
  chapter_id text not null,
  week_start date not null,
  time_zone text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  primary key (organization_id,chapter_id,week_start),
  foreign key (organization_id,chapter_id)
    references public.chapters(organization_id,id) on update cascade on delete cascade
);
alter table private.pulse_activity_weeks enable row level security;
alter table private.pulse_activity_weeks force row level security;
revoke all on private.pulse_activity_weeks from public,anon,authenticated,service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.pulse_activity_weeks
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pulse_activity_weeks
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='pulse_activity_weeks'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

create function private.pulse_activity_channels(p_chapter_id text)
returns setof uuid language sql stable set search_path = '' as $function$
  select s.id from public.chapter_spaces s
  where s.chapter_id=p_chapter_id and s.archived_at is null
    and s.visibility in ('chapter','staff') and private.can_read_chapter_space(s);
$function$;
revoke all on function private.pulse_activity_channels(text) from public,anon,authenticated,service_role;

create function public.get_pulse_weekly_activity(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid;
  zone text;
  reporting_monday date;
  window_start timestamptz;
  window_end timestamptz;
  events bigint;
  buckets jsonb;
  grain text;
  groups jsonb;
  figures jsonb;
  result jsonb;
begin
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if not exists(select 1 from private.pulse_activity_channels(p_chapter_id)) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;

  zone := private.group_time_zone(org,p_chapter_id);
  reporting_monday := pg_catalog.date_trunc('week', private.local_day(zone)::timestamp)::date - 7;
  select w.time_zone,w.starts_at,w.ends_at into zone,window_start,window_end
    from private.pulse_activity_weeks w
    where w.organization_id=org and w.chapter_id=p_chapter_id
      and w.week_start=reporting_monday;
  if not found then
    zone := private.group_time_zone(org,p_chapter_id);
    window_start := private.local_day_start(zone,reporting_monday);
    window_end := private.local_day_start(zone,reporting_monday + 7);
    if exists (
      select 1 from private.pulse_activity_weeks w
      where w.organization_id=org and w.chapter_id=p_chapter_id
        and w.starts_at<window_end and w.ends_at>window_start
    ) then
      return pg_catalog.jsonb_build_object('state','withheld');
    end if;
  end if;
  if window_start is null or window_end is null or window_end > pg_catalog.now() then
    return pg_catalog.jsonb_build_object('state','withheld');
  end if;

  with threads as materialized (
    select t.id from private.pulse_activity_channels(p_chapter_id) as channel(id)
    join public.chapter_threads t on t.space_id=channel.id and t.chapter_id=p_chapter_id
    where t.case_id is null and t.kind not in ('case','intake')
  ), activity as materialized (
    select source.actor,source.happened_at at time zone zone as local_at
    from (
      -- A post or reply is one row. A reaction is a different event, with
      -- its own time, even when it refers to a post made before this week.
      select p.author_id as actor,p.created_at as happened_at
      from threads t join public.chapter_thread_posts p on p.thread_id=t.id
      where p.chapter_id=p_chapter_id and p.deleted_at is null and p.author_id is not null
        and p.created_at>=window_start and p.created_at<window_end
      union all
      select r.actor_id,r.created_at
      from public.member_message_reactions r
      join public.chapter_thread_posts p on p.id=r.channel_post_id
      join threads t on t.id=p.thread_id
      where r.source_kind='channel' and r.created_at>=window_start and r.created_at<window_end
        and p.chapter_id=p_chapter_id and p.deleted_at is null
        and private.current_actor_can_read_message_source('channel',null,p.id,null)
    ) source
    limit 60001
  ), local_activity as (
    select actor,local_at::date as day,pg_catalog.date_part('hour',local_at)::integer as hour
    from activity
    where local_at::date between reporting_monday and reporting_monday + 6
  ), person_counts as (
    -- Match the entire contribution vector, including the size of a
    -- person's contribution. A single prolific author cannot raise a bin
    -- above the floor or disappear into a previously published total.
    select actor,day,hour,pg_catalog.count(*) as contributions
    from local_activity
    group by grouping sets ((actor,day,hour),(actor,day),(actor))
  ), contribution_groups as (
    select day,hour,contributions,pg_catalog.count(*) * contributions as figure,
      pg_catalog.jsonb_agg(actor order by actor) as people
    from person_counts group by day,hour,contributions
  ), releases as (
    select case when day is null then 'week' when hour is null then 'day' else 'hour' end as grain,
      day,hour,pg_catalog.sum(figure) as figure,
      pg_catalog.jsonb_agg(people order by contributions) as groups
    from contribution_groups group by day,hour
  )
  select (select pg_catalog.count(*) from activity),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) order by r.day,r.hour) from releases r),'[]'::jsonb)
  into events,buckets;

  if events=0 then return pg_catalog.jsonb_build_object('state','no_eligible_records'); end if;
  if events>60000 then return pg_catalog.jsonb_build_object('state','withheld'); end if;

  foreach grain in array array['hour','day','week'] loop
    select pg_catalog.jsonb_agg(g.value order by b.ordinality,g.ordinality)
      into groups
      from pg_catalog.jsonb_array_elements(buckets) with ordinality b(value,ordinality)
      cross join lateral pg_catalog.jsonb_array_elements(b.value->'groups') with ordinality g(value,ordinality)
      where b.value->>'grain'=grain;
    if groups is null or not private.pulse_release_safe(org,groups) then continue; end if;

    if grain='hour' then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date',reporting_monday+d.i,'hours',h.figures) order by d.i)
      into figures from pg_catalog.generate_series(0,6) d(i)
      cross join lateral (
        select pg_catalog.jsonb_agg(coalesce(b.figure,0) order by s.i) as figures
        from pg_catalog.generate_series(0,23) s(i)
        left join pg_catalog.jsonb_to_recordset(buckets) as b(day date,hour integer,figure bigint)
          on b.day=reporting_monday+d.i and b.hour=s.i
      ) h;
      result := pg_catalog.jsonb_build_object('days',figures);
    elsif grain='day' then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date',reporting_monday+d.i,'count',coalesce(b.figure,0)) order by d.i)
      into figures from pg_catalog.generate_series(0,6) d(i)
      left join pg_catalog.jsonb_to_recordset(buckets) as b(day date,hour integer,figure bigint)
        on b.day=reporting_monday+d.i and b.hour is null;
      result := pg_catalog.jsonb_build_object('days',figures);
    else
      select pg_catalog.jsonb_build_object('total',b.value->'figure') into result
      from pg_catalog.jsonb_array_elements(buckets) b(value) where b.value->>'grain'='week';
    end if;

    insert into private.pulse_activity_weeks(organization_id,chapter_id,week_start,time_zone,starts_at,ends_at)
    values(org,p_chapter_id,reporting_monday,zone,window_start,window_end)
    on conflict on constraint pulse_activity_weeks_pkey do nothing;
    return result || pg_catalog.jsonb_build_object(
      'state','ready','chapterId',p_chapter_id,'weekStart',reporting_monday,'granularity',grain);
  end loop;
  return pg_catalog.jsonb_build_object('state','withheld');
end;
end;
$function$;
revoke all on function public.get_pulse_weekly_activity(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_weekly_activity(text,text) to authenticated;
comment on function public.get_pulse_weekly_activity(text,text) is
  '#8927 F: retained posts, replies and reactions in the viewer''s readable nonprivate chapter channels for the last completed chapter week. Excludes case-linked conversations, deleted posts and direct or task messages. Repeated local hours share one bucket. The shared release guard checks hourly, then daily, then weekly groups.';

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
