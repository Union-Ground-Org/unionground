-- #8927 ready-made Pulse: chapter collective-action sign-ups by month.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Store reporting boundaries only. A chapter changing its time zone keeps
-- the bounds of published months; overlapping transition months are omitted.
create table private.pulse_member_action_months (
  organization_id uuid not null,
  chapter_id text not null,
  month date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  primary key (organization_id, chapter_id, month),
  constraint pulse_member_action_months_organization_id_chapter_id_fkey
    foreign key (organization_id, chapter_id)
    references public.chapters(organization_id,id) on update cascade on delete cascade
);
alter table private.pulse_member_action_months enable row level security;
alter table private.pulse_member_action_months force row level security;
revoke all on private.pulse_member_action_months from public,anon,authenticated,service_role;
comment on table private.pulse_member_action_months is
  'RPC-only calendar boundaries for published chapter sign-up months; contains no counts or person records.';
create trigger a00_case_graph_lock before insert or update or delete on private.pulse_member_action_months
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pulse_member_action_months
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='pulse_member_action_months'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

create function private.pulse_member_actions_hat(p_hat text)
returns boolean language sql immutable set search_path = '' as $function$
  select coalesce(p_hat in ('vp','president','admin','advisor','coordinator'),false);
$function$;
revoke all on function private.pulse_member_actions_hat(text) from public,anon,authenticated,service_role;

create function public.get_pulse_member_actions(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  -- Take the shared case graph's write gate before any declaration initializers,
  -- scope lookups, source reads or writes to the month and privacy state.
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid;
  zone text;
  current_month date;
  month_start date;
  first_instant timestamptz;
  next_instant timestamptz;
  months jsonb := '[]'::jsonb;
  calendar_limited boolean := false;
  groups jsonb;
  figures jsonb;
  row_count bigint;
begin
  if auth.uid() is null or not private.mfa_satisfied() or not private.pulse_member_actions_hat(p_hat) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('state','locked');
  end if;
  zone := private.group_time_zone(org,p_chapter_id);
  current_month := pg_catalog.date_trunc('month',private.local_day(zone)::timestamp)::date;
  for month_start in select m::date from pg_catalog.generate_series(
    current_month::timestamp - interval '12 months',current_month::timestamp - interval '1 month',interval '1 month') m
  loop
    select p.starts_at,p.ends_at into first_instant,next_instant
    from private.pulse_member_action_months p
    where p.organization_id = org and p.chapter_id = p_chapter_id and p.month = month_start;
    if not found then
      first_instant := private.local_day_start(zone,month_start);
      next_instant := private.local_day_start(zone,(month_start + interval '1 month')::date);
      if first_instant is null or next_instant is null or exists (
        select 1 from private.pulse_member_action_months p
        where p.organization_id = org and p.chapter_id = p_chapter_id
          and p.starts_at < next_instant and p.ends_at > first_instant
      ) then
        calendar_limited := true;
        continue;
      end if;
    end if;
    -- The chart builder still releases these sign-ups on a fixed calendar
    -- without the shared partition. A differently bounded month could reveal
    -- a smaller group when compared with those already released figures.
    -- Preserve compatible published windows; leave incompatible months out
    -- until the legacy reader participates in the same release protection.
    if first_instant is distinct from private.local_day_start('America/New_York',month_start) -- fixed-zone: compare against the legacy chart's bounds, never choose this as the chapter clock
      or next_instant is distinct from private.local_day_start('America/New_York',(month_start + interval '1 month')::date) then -- fixed-zone: compare the second legacy bound too
      calendar_limited := true;
      continue;
    end if;
    if next_instant > pg_catalog.now() then continue; end if;
    months := months || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'month',month_start,'starts_at',first_instant,'ends_at',next_instant));
  end loop;
  if pg_catalog.jsonb_array_length(months) = 0 and calendar_limited then
    return pg_catalog.jsonb_build_object('state','calendar_unavailable');
  end if;
  with windows as materialized (
    select * from pg_catalog.jsonb_to_recordset(months) as m(month date,starts_at timestamptz,ends_at timestamptz)
  ), signup_rows as materialized (
    select w.month,p.user_id
    from public.digital_actions a
    join public.digital_action_participants p on p.organization_id = a.organization_id and p.action_id = a.id
    join windows w on p.joined_at >= w.starts_at and p.joined_at < w.ends_at
    where a.organization_id = org and a.chapter_id = p_chapter_id and a.status in ('published','closed')
    limit 60001
  ), per_person as (
    select month,user_id,pg_catalog.count(*) as signups from signup_rows group by month,user_id
  ), by_contribution as (
    select month,signups,pg_catalog.count(*) as people,
      pg_catalog.jsonb_agg(user_id order by user_id) as cohort
    from per_person group by month,signups
  ), by_month as (
    select month,pg_catalog.sum(signups * people) as signups from by_contribution group by month
  )
  select (select pg_catalog.count(*) from signup_rows),
    coalesce((select pg_catalog.jsonb_agg(cohort order by month,signups) from by_contribution),'[]'::jsonb),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'month',pg_catalog.to_char(w.month,'YYYY-MM'),'value',coalesce(m.signups,0)) order by w.month)
      from windows w left join by_month m using (month)), '[]'::jsonb)
  into row_count,groups,figures;
  if row_count = 0 then
    return pg_catalog.jsonb_build_object('state',case when calendar_limited then 'calendar_unavailable' else 'no_eligible_records' end);
  end if;
  if row_count > 60000 or not private.pulse_release_safe(org,groups) then
    return pg_catalog.jsonb_build_object('state','withheld');
  end if;
  insert into private.pulse_member_action_months(organization_id,chapter_id,month,starts_at,ends_at)
  select org,p_chapter_id,m.month,m.starts_at,m.ends_at
  from pg_catalog.jsonb_to_recordset(months) as m(month date,starts_at timestamptz,ends_at timestamptz)
  on conflict (organization_id,chapter_id,month) do nothing;
  return pg_catalog.jsonb_build_object('state','ready','chapterId',p_chapter_id,'rows',figures);
end;
end;
$function$;
revoke all on function public.get_pulse_member_actions(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_member_actions(text,text) to authenticated;
comment on function public.get_pulse_member_actions(text,text) is
  '#8927: counts sign-up rows for published or closed actions in the selected chapter over twelve completed reporting months. Drafts, cancelled actions, organization-wide actions, and product analytics are excluded. Leadership hat and chapter are checked on each call. Each monthly contribution group passes the shared privacy guard before any counts leave the database.';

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
