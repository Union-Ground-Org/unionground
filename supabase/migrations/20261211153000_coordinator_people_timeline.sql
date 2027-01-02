-- #13238 database B: project decision, picks 1.2A and 1.3A.
-- The owner's notes replace expiry deletion with ARCHIVING. A member's own
-- personal-data deletion remains effective despite a member-in-list hold.
begin;
set local lock_timeout = '5s';

create table private.coordinator_people_archive_policies (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  years integer not null default 3 check (years between 1 and 7),
  confirmed_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table private.coordinator_people_archive_holds (
  list_id uuid not null references private.coordinator_people_lists(id) on delete restrict,
  member_id uuid not null references auth.users(id) on delete cascade,
  placed_at timestamptz not null default now(),
  placed_by uuid references auth.users(id) on delete set null,
  released_at timestamptz,
  released_by uuid references auth.users(id) on delete set null,
  primary key (list_id,member_id)
);
create index coordinator_people_archive_holds_member_idx on private.coordinator_people_archive_holds(member_id,list_id);
alter table private.coordinator_people_archive_policies enable row level security;
alter table private.coordinator_people_archive_policies force row level security;
alter table private.coordinator_people_archive_holds enable row level security;
alter table private.coordinator_people_archive_holds force row level security;
revoke all on private.coordinator_people_archive_policies,private.coordinator_people_archive_holds from public,anon,authenticated,service_role;

-- A stage/follow-up edit must not restart the next-step's organizing window.
alter table private.coordinator_people_current add column next_step_recorded_at timestamptz;
update private.coordinator_people_current set next_step_recorded_at=updated_at where next_step<>'';
create index coordinator_people_current_contact_window_idx
  on private.coordinator_people_current(last_contact_at,list_id,member_id)
  where contact_archived_at is null and last_contact_at is not null;
create index coordinator_people_current_step_window_idx
  on private.coordinator_people_current(next_step_recorded_at,list_id,member_id)
  where next_step_archived_at is null and next_step_recorded_at is not null;

create function public.get_coordinator_people_archive_policy()
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; result jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  org := private.current_member_organization();
  if not private.has_organization_role(org,array['admin']) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  select jsonb_build_object('years',p.years,'confirmed',p.confirmed_at is not null,'confirmedAt',p.confirmed_at)
    into result from private.coordinator_people_archive_policies p where p.organization_id=org;
  return coalesce(result,jsonb_build_object('years',3,'confirmed',false,'confirmedAt',null));
end;
$function$;
create function public.save_coordinator_people_archive_policy(p_years integer,p_confirm boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; result jsonb;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  org := private.current_member_organization();
  if not private.has_organization_role(org,array['admin']) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  if p_years is null or p_years not between 1 and 7 or p_confirm is null then
    raise exception 'organizing window must be 1 to 7 years' using errcode='22023'; end if;
  insert into private.coordinator_people_archive_policies(organization_id,years,confirmed_at,updated_by)
    values(org,p_years,case when p_confirm then statement_timestamp() end,(select auth.uid()))
    on conflict(organization_id) do update set years=excluded.years,confirmed_at=excluded.confirmed_at,
      updated_by=excluded.updated_by,updated_at=statement_timestamp();
  -- Only reviewed audit metadata keys: count carries the window in years.
  perform private.mi1_write_tenant_audit(org,'coordinator_people.archive_policy_changed',
    jsonb_build_object('count',p_years,'status',case when p_confirm then 'confirmed' else 'unconfirmed' end,
      'action','archive_policy'));
  result := public.get_coordinator_people_archive_policy();
  return result;
end;
$function$;
create function public.set_coordinator_people_archive_hold(p_list uuid,p_member uuid,p_held boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare l private.coordinator_people_lists; h private.coordinator_people_archive_holds;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  select * into l from private.coordinator_people_lists where id=p_list;
  if not found or not private.coordinator_people_admin_allowed(l.chapter_id) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  -- A hold on an archived list is permitted, but never grants its contents.
  if p_held is null or not exists(select 1 from private.coordinator_people_current c
      where c.list_id=p_list and c.member_id=p_member) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  select * into h from private.coordinator_people_archive_holds where list_id=p_list and member_id=p_member for update;
  if p_held and (not found or h.released_at is not null) then
    insert into private.coordinator_people_archive_holds(list_id,member_id,placed_by)
      values(p_list,p_member,(select auth.uid())) on conflict(list_id,member_id) do update set
        placed_at=statement_timestamp(),placed_by=excluded.placed_by,released_at=null,released_by=null returning * into h;
    perform private.mi1_write_tenant_audit(l.organization_id,'coordinator_people.archive_hold_placed',
      jsonb_build_object('action','archive_hold','entityType','organizing_list','entityId',p_list));
  elsif not p_held and h.released_at is null and h.list_id is not null then
    update private.coordinator_people_archive_holds set released_at=statement_timestamp(),released_by=(select auth.uid())
      where list_id=p_list and member_id=p_member returning * into h;
    perform private.mi1_write_tenant_audit(l.organization_id,'coordinator_people.archive_hold_released',
      jsonb_build_object('action','archive_hold_release','entityType','organizing_list','entityId',p_list));
  end if;
  return jsonb_build_object('listId',p_list,'memberId',p_member,'held',h.list_id is not null and h.released_at is null,
    'placedAt',h.placed_at,'releasedAt',h.released_at);
end;
$function$;
create function public.get_coordinator_people_archive_hold(p_list uuid,p_member uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare l private.coordinator_people_lists; h private.coordinator_people_archive_holds;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  select * into l from private.coordinator_people_lists where id=p_list;
  if not found or not private.coordinator_people_admin_allowed(l.chapter_id)
      or not exists(select 1 from private.coordinator_people_current c where c.list_id=p_list and c.member_id=p_member) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  select * into h from private.coordinator_people_archive_holds where list_id=p_list and member_id=p_member;
  return jsonb_build_object('listId',p_list,'memberId',p_member,'held',h.list_id is not null and h.released_at is null,
    'placedAt',h.placed_at,'releasedAt',h.released_at);
end;
$function$;

create function private.coordinator_people_capture_timeline()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  -- The form sees an archived next step as blank. Saving only stage/follow-up
  -- must preserve that archive instead of recording a synthetic clearing event.
  if old.next_step_archived_at is not null and new.next_step='' then
    new.next_step := old.next_step;
    new.next_step_archived_at := old.next_step_archived_at;
    new.next_step_recorded_at := old.next_step_recorded_at;
  end if;
  if new.last_contact_at is not null and new.last_contact_at is distinct from old.last_contact_at then
    insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at,actor_id)
      values(new.list_id,new.member_id,'contact',new.last_contact_at,new.contact_actor);
  end if;
  if new.next_step is distinct from old.next_step
      or (old.next_step_archived_at is not null and new.next_step_archived_at is null) then
    new.next_step_recorded_at := statement_timestamp();
    insert into private.coordinator_people_history(list_id,member_id,event_kind,recorded_at,next_step,actor_id)
      values(new.list_id,new.member_id,'next_step',new.next_step_recorded_at,new.next_step,new.updated_by);
  end if;
  return new;
end;
$function$;
create trigger m50_coordinator_people_timeline before update on private.coordinator_people_current
  for each row execute function private.coordinator_people_capture_timeline();

create function private.archive_coordinator_people_timeline(p_limit integer default 200)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare archived integer; projections integer;
begin
  -- This is also the lock order for hold placement, edits and Auth deletion.
  -- Neither this routine nor its cron callback is executable by an app role.
  perform private.lock_case_graph(array[]::uuid[],array[]::uuid[]);
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'archive batch must be 1 to 1000' using errcode='22023'; end if;
  with due as materialized (
    select h.id from private.coordinator_people_history h
      join private.coordinator_people_lists l on l.id=h.list_id
      join private.coordinator_people_archive_policies p on p.organization_id=l.organization_id and p.confirmed_at is not null
    where h.archived_at is null
      and h.recorded_at < ((statement_timestamp() at time zone private.group_time_zone(l.organization_id,l.chapter_id))
        - make_interval(years=>p.years)) at time zone private.group_time_zone(l.organization_id,l.chapter_id)
      and not exists(select 1 from private.coordinator_people_archive_holds a
        where a.list_id=h.list_id and a.member_id=h.member_id and a.released_at is null)
    order by h.recorded_at,h.id limit p_limit for update of h
  ), changed as (
    update private.coordinator_people_history h set archived_at=statement_timestamp()
      from due where h.id=due.id returning h.*
  ), projected as (
    update private.coordinator_people_current c set
      contact_archived_at=case when exists(select 1 from changed h where h.list_id=c.list_id and h.member_id=c.member_id
        and h.event_kind='contact' and h.recorded_at=c.last_contact_at) then statement_timestamp() else c.contact_archived_at end,
      next_step_archived_at=case when exists(select 1 from changed h where h.list_id=c.list_id and h.member_id=c.member_id
        and h.event_kind='next_step' and h.recorded_at=c.next_step_recorded_at) then statement_timestamp() else c.next_step_archived_at end,
      revision=c.revision+1
    where exists(select 1 from changed h where h.list_id=c.list_id and h.member_id=c.member_id
      and ((h.event_kind='contact' and h.recorded_at=c.last_contact_at and c.contact_archived_at is null)
        or (h.event_kind='next_step' and h.recorded_at=c.next_step_recorded_at and c.next_step_archived_at is null))) returning c.list_id
  ) select (select count(*)::integer from changed),(select count(*)::integer from projected) into archived,projections;
  -- A predates capture: expire its latest projections by their real timestamps,
  -- never reconstruct history or select an older contact to replace a newer one.
  with due as (
    select c.list_id,c.member_id,
      c.contact_archived_at is null and c.last_contact_at < ((statement_timestamp() at time zone private.group_time_zone(l.organization_id,l.chapter_id))
        - make_interval(years=>p.years)) at time zone private.group_time_zone(l.organization_id,l.chapter_id)
        and not exists(select 1 from private.coordinator_people_history h where h.list_id=c.list_id and h.member_id=c.member_id
          and h.event_kind='contact' and h.recorded_at=c.last_contact_at and h.archived_at is null) as contact_due,
      c.next_step_archived_at is null and c.next_step_recorded_at < ((statement_timestamp() at time zone private.group_time_zone(l.organization_id,l.chapter_id))
        - make_interval(years=>p.years)) at time zone private.group_time_zone(l.organization_id,l.chapter_id)
        and not exists(select 1 from private.coordinator_people_history h where h.list_id=c.list_id and h.member_id=c.member_id
          and h.event_kind='next_step' and h.recorded_at=c.next_step_recorded_at and h.archived_at is null) as step_due
    from private.coordinator_people_current c join private.coordinator_people_lists l on l.id=c.list_id
      join private.coordinator_people_archive_policies p on p.organization_id=l.organization_id and p.confirmed_at is not null
    where not exists(select 1 from private.coordinator_people_archive_holds a
      where a.list_id=c.list_id and a.member_id=c.member_id and a.released_at is null)
    order by c.list_id,c.member_id
  ), picked as materialized (select * from due where contact_due or step_due limit p_limit), changed as (
    update private.coordinator_people_current c set
      contact_archived_at=case when picked.contact_due then statement_timestamp() else c.contact_archived_at end,
      next_step_archived_at=case when picked.step_due then statement_timestamp() else c.next_step_archived_at end,revision=c.revision+1
      from picked where c.list_id=picked.list_id and c.member_id=picked.member_id returning c.list_id
  ) select projections+count(*)::integer into projections from changed;
  return jsonb_build_object('archivedEntries',archived,'archivedProjections',projections);
end;
$function$;

create or replace function private.account_lifecycle_export_coordinator_people_current(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('list_id',c.list_id,'stage_id',c.stage_id,
    'last_contact_at',c.last_contact_at,'next_step',c.next_step,'next_step_recorded_at',c.next_step_recorded_at,
    'needs_follow_up',c.needs_follow_up,'updated_at',c.updated_at)
    order by c.list_id),'[]'::jsonb) from private.coordinator_people_current c where c.member_id=p_caller;
$function$;
update private.account_lifecycle_manifest set export_projection_version=1,
  export_columns=array['list_id','stage_id','last_contact_at','next_step','next_step_recorded_at','needs_follow_up','updated_at']
  where schema_name='private' and table_name='coordinator_people_current' and user_column='member_id';
insert into private.account_lifecycle_manifest(schema_name,table_name,user_column,delete_disposition,export_disposition,
  export_inventory_basis,exclusion_reason,note)
values('private','coordinator_people_archive_holds','member_id','cascade','excluded_with_reason','auth_user_fk',
  'Administrative archive hold metadata, not a contact or next-step entry.',
  '#13238 1.3A: subject account deletion removes the hold and personal timeline; a hold prevents archiving only.'),
 ('private','coordinator_people_archive_holds','placed_by','pseudonymize','excluded_with_reason','auth_user_fk',
  'Archive-hold administration attribution, not the actor''s own organizing subject record.','Detach attribution on account deletion.'),
 ('private','coordinator_people_archive_holds','released_by','pseudonymize','excluded_with_reason','auth_user_fk',
  'Archive-hold administration attribution, not the actor''s own organizing subject record.','Detach attribution on account deletion.'),
 ('private','coordinator_people_archive_policies','updated_by','pseudonymize','excluded_with_reason','auth_user_fk',
  'Organization archive-policy administration attribution, not a member contact entry.','Detach attribution; organization configuration stays.');

revoke all on function public.get_coordinator_people_archive_policy() from public,anon,authenticated,service_role;
revoke all on function public.save_coordinator_people_archive_policy(integer,boolean) from public,anon,authenticated,service_role;
revoke all on function public.set_coordinator_people_archive_hold(uuid,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.get_coordinator_people_archive_hold(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_coordinator_people_archive_policy() to authenticated;
grant execute on function public.save_coordinator_people_archive_policy(integer,boolean) to authenticated;
grant execute on function public.set_coordinator_people_archive_hold(uuid,uuid,boolean) to authenticated;
grant execute on function public.get_coordinator_people_archive_hold(uuid,uuid) to authenticated;
revoke all on function private.coordinator_people_capture_timeline() from public,anon,authenticated,service_role;
revoke all on function private.archive_coordinator_people_timeline(integer) from public,anon,authenticated,service_role;
revoke all on function private.account_lifecycle_export_coordinator_people_current(uuid) from public,anon,authenticated,service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_archive_policies
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_archive_policies
for each row execute function private.lock_case_graph_row_keys('{updated_by}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_archive_holds
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_archive_holds
for each row execute function private.lock_case_graph_row_keys('{member_id},{placed_by},{released_by}', '');

-- #13238 archive-job monitoring: preserve all predecessor jobs, sources and
-- access rules while enrolling this job in the existing bounded health mirror.
do $health_predecessors$
begin
  if (select md5(prosrc) from pg_catalog.pg_proc where oid='private.sync_organization_job_runs_from_cron_history()'::regprocedure) is distinct from '8c4b88a6838d903db5a4d4d7a41e5bab' then
    raise exception 'unreviewed organizing job-health predecessor' using errcode='55000';
  end if;
  if (select md5(prosrc) from pg_catalog.pg_proc where oid='public.list_organization_job_health()'::regprocedure) is distinct from '1bd199b441ad13c133dd0bbd20c1993b' then
    raise exception 'unreviewed organizing job-health predecessor' using errcode='55000';
  end if;
end;
$health_predecessors$;

create or replace function private.sync_organization_job_runs_from_cron_history()
returns integer
language plpgsql
security definer
set search_path = ''
-- Generic plans overestimate the moving cron window; compiling that estimate
-- costs more than the indexed work. This setting is local to this routine.
set jit = off
as $function$
declare
  changed_count integer;
  window_start timestamptz;
  open_runs bigint[];
  pending_rows jsonb;
  runid_floor bigint;
  floor_started_at timestamptz;
  mirror_state private.cron_job_health_mirror_state%rowtype;
  full_read boolean;
  reconcile boolean;
  lower_runid bigint;
  next_checked bigint;
  next_free pg_catalog.int8multirange;
  deleted_now bigint;
  lowest_now bigint;
begin
  -- Everything up to the upsert only reads: the mirror's own watermark, the
  -- extension-owned cron history and the matching mirror rows. Those reads
  -- take no tuple lock, so they run before the lifecycle gate. The one write
  -- before it is the mirror's own accounting row, a private row outside the
  -- case graph that only this routine touches. The scan of
  -- cron.job_run_details costs seconds once the retained history is large;
  -- holding the global gate through it cancelled every gated writer that
  -- arrived meanwhile (other cron ticks, and GoTrue's auth.mfa_factors
  -- challenge and verify statements through a00_case_graph_lock, at the
  -- 3 s lock_timeout the gate forces).

  -- Incremental window: the newest cron start already mirrored, minus a
  -- fixed two-hour look-back, bounded below by the fourteen-day floor.
  select greatest(
      coalesce(pg_catalog.max(mirrored.started_at), pg_catalog.now() - interval '14 days')
        - interval '2 hours',
      pg_catalog.now() - interval '14 days')
    into window_start
  from public.organization_job_runs mirrored
  where mirrored.organization_id is null
    and mirrored.run_id like 'cron:%';

  -- Runs still mirrored as in progress are re-read whatever their start, so a
  -- completion later than the look-back still lands.
  select coalesce(pg_catalog.array_agg(pg_catalog.substr(open_run.run_id, 6)::bigint), array[]::bigint[])
    into open_runs
  from public.organization_job_runs open_run
  where open_run.organization_id is null
    and open_run.status = 'in_progress'
    and open_run.run_id like 'cron:%';

  -- The history is filtered on start_time, which cron.job_run_details does not
  -- index; its only index is the runid primary key, and the table belongs to
  -- the extension owner. pg_cron takes a run's id when it launches the run and
  -- records start_time once the run's connection is up, seconds later, so run
  -- ids follow start order to within seconds. The newest mirrored run that
  -- started more than six hours before the window therefore has a lower id
  -- than every run that started inside the window, and bounding the scan by it
  -- lets the primary key serve the window instead of reading every retained
  -- page. The bound counts only while the history still holds that exact run
  -- (same id, same start) and the run-id sequence has reached the highest run
  -- id in the history (one primary key lookup): if the history was emptied or
  -- purged past the anchor, or the sequence was restarted below any retained
  -- run (new runs then take ids among or under the retained ones, possibly
  -- under the anchor), there is no bound and the scan reads everything, as
  -- before. Open runs stay re-read whatever their id. The upper bound below is
  -- the bigint ceiling and removes nothing; with both ends a cached generic
  -- plan also estimates the run id range as narrow and keeps the index scan.
  select pg_catalog.substr(anchor.run_id, 6)::bigint, anchor.started_at
    into runid_floor, floor_started_at
  from public.organization_job_runs anchor
  where anchor.organization_id is null
    and anchor.run_id like 'cron:%'
    and anchor.started_at < window_start - interval '6 hours'
  order by anchor.started_at desc
  limit 1;

  select state.* into mirror_state
  from private.cron_job_health_mirror_state state
  where state.singleton;

  -- Two cheap signs of deleted history: the cumulative delete count of the
  -- table (null when statistics are off) and its oldest run id (one primary
  -- key lookup).
  deleted_now := case when pg_catalog.current_setting('track_counts') = 'on'
    then pg_catalog.pg_stat_get_tuples_deleted('cron.job_run_details'::pg_catalog.regclass) end;
  select pg_catalog.min(oldest.runid) into lowest_now from cron.job_run_details oldest;

  full_read := runid_floor is null or not exists (
    select 1 from cron.job_run_details floor_run
    where floor_run.runid = runid_floor and floor_run.start_time = floor_started_at
  ) or coalesce(private.cron_run_id_high_water(), 0) < (
    select coalesce(pg_catalog.max(newest.runid), 0) from cron.job_run_details newest
  ) or mirror_state.checked_through is null;

  -- The hourly reconciliation. A restart that climbed past every retained id
  -- before a tick can only have logged runs at ids no run held, so the state
  -- keeps every such id up to checked_through in free_runids; ids above it
  -- are read by the bound below. A run already in the history leaves the
  -- list only once it is mirrored or started before the window, which only
  -- moves forward (the old routine could never mirror it then). A run without
  -- a start yet
  -- (pg_cron logs a run first and sets its start later), or started inside
  -- the window but not mirrored, stays listed. The probe reads only rows that
  -- now sit in those free ranges, one primary key range probe per free range
  -- (lateral, so no plan can turn it into a scan), and flags only runs that
  -- started inside the window; there are none in normal running. Such runs,
  -- or any deleted history (which frees ids the state does not list), make
  -- this a full read, and the reconciliation stays due until a full read
  -- drains.
  reconcile := not full_read and (mirror_state.reconciled_at is null
    or mirror_state.reconciled_at < pg_catalog.now() - interval '60 minutes');
  if reconcile and (
    deleted_now is null
    or deleted_now is distinct from mirror_state.deleted_baseline
    or lowest_now is distinct from mirror_state.lowest_baseline
    or exists (
      select 1
      from pg_catalog.unnest(mirror_state.free_runids) as free(ids)
      cross join lateral (
        select 1 from cron.job_run_details refilled
        where refilled.runid >= pg_catalog.lower(free.ids) and refilled.runid < pg_catalog.upper(free.ids)
          and refilled.start_time >= window_start
        limit 1
      ) hit
    )
  ) then
    full_read := true;
  end if;

  if full_read then
    lower_runid := 0;
  else
    -- Ids between the watermark and the bound are read this tick; a clean
    -- reconciliation then records which of them no run holds, before the
    -- read, so a run logged there later is found by the next probe.
    lower_runid := least(runid_floor, mirror_state.checked_through);
    next_checked := mirror_state.checked_through;
    next_free := mirror_state.free_runids;
    -- Ids under the oldest retained run are left out: a run logged there
    -- moves the oldest id, which the reconciliation compares. Only runs that
    -- started before the window (no mirror lookup then) or are mirrored come
    -- off the list.
    if reconcile and runid_floor > mirror_state.checked_through then
      select next_free + (
          pg_catalog.int8multirange(pg_catalog.int8range(
            greatest(mirror_state.checked_through, lowest_now - 1), runid_floor, '(]'))
          - coalesce(pg_catalog.range_agg(pg_catalog.int8range(held.runid, held.runid, '[]'))
              filter (where held.start_time < window_start or exists (
                select 1 from public.organization_job_runs held_mirror
                where held_mirror.job_name = held_job.jobname
                  and held_mirror.run_id = 'cron:' || held.runid::text
                  and held_mirror.organization_id is null)),
              '{}'::pg_catalog.int8multirange))
        into next_free
      from cron.job_run_details held
      left join cron.job held_job on held_job.jobid = held.jobid
      where held.runid > greatest(mirror_state.checked_through, lowest_now - 1) and held.runid <= runid_floor;
      next_checked := runid_floor;
    end if;
  end if;

  -- Candidates are the eligible cron rows inside the window plus the still-open
  -- runs. Only a candidate whose mirrored outcome is missing or different
  -- reaches the insert, so the BEFORE INSERT row trigger fires for new or
  -- changed runs alone; the ON CONFLICT guard remains for a concurrent tick.
  --
  -- One tick mirrors at most 2,000 pending runs, oldest start first (ties by
  -- run id), so a cold or lagging mirror catches up across ticks instead of
  -- writing fourteen days of history in one transaction under the lifecycle
  -- gate. Taking the oldest first keeps the newest-start watermark honest:
  -- this tick's newest mirrored start is no later than any run it left
  -- pending, so every left-over run stays inside the next tick's window. Open
  -- runs are re-read whatever their start, so late completions still land.
  -- Each tick is one transaction and one batch; nothing loops here.
  -- A failed run whose error is the lock-timeout cancellation waited past
  -- its lock_timeout for a lock held elsewhere, most often by a planned
  -- migration apply or rehearsal (ledger 1141). It is mirrored as skipped,
  -- code lock_busy, with no summary: a deferral, not a failure. Only the
  -- message's fixed prefix is compared; no part of it is copied.
  with candidate as (
    select j.jobname as job_name,
      d.runid as cron_runid,
      'cron:' || d.runid::text as run_id,
      case when lock_wait.busy then 'skipped'
        else case d.status when 'succeeded' then 'completed' when 'failed' then 'failed' else 'in_progress' end end as status,
      coalesce(d.start_time, pg_catalog.now()) as started_at,
      d.end_time as finished_at,
      case when lock_wait.busy then 'lock_busy' when d.status = 'failed' then 'cron_failed' end as failure_code,
      case when d.status = 'failed' and not lock_wait.busy then 'Scheduled command failed.' end as redacted_summary
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
    cross join lateral (
      select d.status = 'failed' and coalesce(d.return_message like 'ERROR:  canceling statement due to lock timeout%', false) as busy
    ) lock_wait
    where j.jobname in ('coordinator-people-timeline-archive', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick') and ((d.runid > lower_runid and d.runid <= 9223372036854775807 and d.start_time >= window_start)
      or d.runid = any(open_runs))
  ), pending as (
    select c.*
    from candidate c
    left join lateral (
      -- The unique (job_name, run_id, organization_id) identity admits at
      -- most one row. Keep this a candidate lookup: a merge/hash join may read
      -- the entire retained mirror on every tick.
      select existing.*
      from public.organization_job_runs existing
      where existing.job_name = c.job_name
        and existing.run_id = c.run_id
        and existing.organization_id is null
      limit 1
    ) mirrored on true
    where mirrored.id is null
       or mirrored.status is distinct from c.status
       or mirrored.finished_at is distinct from c.finished_at
       or mirrored.failure_code is distinct from c.failure_code
       or mirrored.redacted_summary is distinct from c.redacted_summary
    order by c.started_at, c.cron_runid
    limit 2000
  )
  select coalesce(
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) order by p.started_at, p.cron_runid),
      '[]'::jsonb)
    into pending_rows
  from pending p;

  -- The state moves only when this tick drained: fewer than the 2,000-run
  -- batch left to mirror. A capped tick leaves everything as it was, so the
  -- next tick reads the same ids again (and a due reconciliation stays due)
  -- until the backlog is gone. A drained full read starts the accounting
  -- over with nothing listed: the next tick reconciles, reading everything
  -- once more while it lists the free ids up to the bound. These are the
  -- only writes before the gate, to a private row outside the case graph,
  -- and they commit only with the rest of the tick.
  if pg_catalog.jsonb_array_length(pending_rows) < 2000 then
    if full_read then
      insert into private.cron_job_health_mirror_state as state (
        singleton, last_full_read_at, checked_through, free_runids, reconciled_at, deleted_baseline, lowest_baseline)
      values (true, pg_catalog.now(), 0, '{}'::pg_catalog.int8multirange, null, deleted_now, lowest_now)
      on conflict (singleton) do update set
        last_full_read_at = excluded.last_full_read_at, checked_through = excluded.checked_through,
        free_runids = excluded.free_runids, reconciled_at = excluded.reconciled_at,
        deleted_baseline = excluded.deleted_baseline, lowest_baseline = excluded.lowest_baseline;
    elsif reconcile then
      update private.cron_job_health_mirror_state state
        set checked_through = next_checked, free_runids = next_free, reconciled_at = pg_catalog.now()
      where state.singleton;
    end if;
  end if;

  -- An idle tick never touches the gate.
  if pg_catalog.jsonb_array_length(pending_rows) = 0 then
    return 0;
  end if;

  -- The reviewed lock-order preamble still precedes the first statement that
  -- can lock a mirror tuple. The upsert re-checks every staged row against
  -- the row it would change, so a run mirrored by a concurrent tick between
  -- the read and the gate changes nothing.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

  insert into public.organization_job_runs (
    organization_id, job_name, run_id, status, started_at, finished_at,
    failure_code, redacted_summary
  )
  select null, p.job_name, p.run_id, p.status, p.started_at, p.finished_at,
    p.failure_code, p.redacted_summary
  from pg_catalog.jsonb_to_recordset(pending_rows) as p(
    job_name text, run_id text, status text, started_at timestamptz,
    finished_at timestamptz, failure_code text, redacted_summary text)
  on conflict (job_name, run_id, organization_id) do update
    set status = excluded.status, finished_at = excluded.finished_at,
        failure_code = excluded.failure_code,
        redacted_summary = excluded.redacted_summary
    where organization_job_runs.status is distinct from excluded.status
       or organization_job_runs.finished_at is distinct from excluded.finished_at
       or organization_job_runs.failure_code is distinct from excluded.failure_code
       or organization_job_runs.redacted_summary is distinct from excluded.redacted_summary;
  get diagnostics changed_count = row_count;
  return changed_count;
end;
$function$;

create or replace function public.list_organization_job_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare org uuid := private.mi1_require_selected_organization();
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'jobName', catalog.job_name, 'organizationId', org,
      'lastRunId', r.run_id, 'lastStatus', r.status,
      'lastStartedAt', r.started_at, 'lastFinishedAt', r.finished_at,
      'durationMs', case when r.finished_at is null then null else
        pg_catalog.floor(pg_catalog.date_part('epoch', r.finished_at - r.started_at) * 1000)::bigint end,
      'failureCode', r.failure_code, 'redactedSummary', r.redacted_summary,
      'acknowledged', a.run_id is not null, 'remediation', a.remediation
    ) order by catalog.job_name)
    from (select pg_catalog.unnest(array['coordinator-people-timeline-archive', 'account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick']) as job_name) catalog
    left join lateral (
      select * from public.organization_job_runs run
      where run.job_name = catalog.job_name
        and (run.organization_id is null or run.organization_id = org)
      order by run.started_at desc limit 1
    ) r on true
    left join public.organization_job_acknowledgements a
      on a.organization_id = org and a.job_name = catalog.job_name and a.run_id = r.run_id
  ), '[]'::jsonb);
end;
$function$;

revoke all on function private.sync_organization_job_runs_from_cron_history() from public,anon,authenticated,service_role;
revoke all on function public.list_organization_job_health() from public,anon,authenticated,service_role;
grant execute on function public.list_organization_job_health() to authenticated;
do $claim_predecessor$
begin
  if (select md5(prosrc) from pg_catalog.pg_proc where oid='public.claim_scheduled_job_alerts(jsonb)'::regprocedure) is distinct from 'be10df2a5d9bf2dddf812d465a24d8af' then
    raise exception 'unreviewed organizing job-alert predecessor' using errcode='55000';
  end if;
end;
$claim_predecessor$;
create or replace function public.claim_scheduled_job_alerts(p_stale_after_seconds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_jobs text[];
  v_opt_in_jobs constant text[] := array[
    'intake-topic-send-dispatch-tick', 'constant-contact-sync-tick',
    'calendar-sync-tick', 'google-activations-tick',
    'engagement-delivery-tick', 'organization-exports-tick',
    'platform-announcements-dispatch-tick', 'private-upload-signature-observer-tick'
  ];
  v_overdue_since timestamptz;
  v_now timestamptz;
  v_job text;
  v_state private.scheduled_job_alert_state;
  v_latest public.organization_job_runs;
  v_stale integer;
  v_window_open boolean;
  v_claim uuid;
  v_kind text;
  v_failures integer;
  v_first timestamptz;
  v_last timestamptz;
  v_alerts jsonb;
  v_expired uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  v_jobs := array['coordinator-people-timeline-archive', 'account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick'];
  -- Separate checks and a CASE, because SQL does not promise to evaluate OR
  -- left to right: jsonb_each and the numeric cast see only what they accept.
  if p_stale_after_seconds is null or pg_catalog.jsonb_typeof(p_stale_after_seconds) <> 'object' then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_each(p_stale_after_seconds) e
    where not (e.key = any (v_jobs) or e.key = any (v_opt_in_jobs))
      or case when pg_catalog.jsonb_typeof(e.value) = 'number' then
           (e.value)::numeric <> pg_catalog.trunc((e.value)::numeric)
           or (e.value)::numeric < 60
           or (e.value)::numeric > 1209600
         else true end
  ) then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;

  -- Operator-only cron jobs begin monitoring only at explicit enrollment.
  foreach v_job in array v_opt_in_jobs loop
    if p_stale_after_seconds ? v_job then
      v_jobs := pg_catalog.array_append(v_jobs, v_job);
    end if;
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scheduled-job-alerts', 0));
  v_now := pg_catalog.now();
  v_alerts := '[]'::jsonb;

  insert into private.scheduled_job_alert_state (job_name, watched_since)
  select j.job_name,
         case when j.job_name = any (v_opt_in_jobs) then v_now else v_now - interval '30 minutes' end
  from pg_catalog.unnest(v_jobs) as j(job_name)
  on conflict (job_name) do nothing;

  delete from private.scheduled_job_alert_reported
  where started_at < v_now - interval '2 days';

  -- A claim still unconfirmed after 30 minutes was never known to arrive:
  -- undo it, so the same failure or stall is offered again below.
  for v_expired in
    select s.claim_id from private.scheduled_job_alert_state s
    where s.claim_pending and s.claimed_at <= v_now - interval '30 minutes'
  loop
    perform private.undo_scheduled_job_alert_claim(v_expired);
  end loop;

  foreach v_job in array v_jobs loop
    select * into v_state from private.scheduled_job_alert_state s
    where s.job_name = v_job for update;
    -- A pending claim younger than 30 minutes holds the job until it is
    -- confirmed, released or undone.
    continue when v_state.claim_pending;
    v_latest := null;
    -- A skipped run did not do the job's work (for a cron or minute task:
    -- a lock wait deferred it, ledger 1141), so it is not the job's latest
    -- run: a job that only skips becomes overdue at its stale threshold,
    -- counted from its newest non-skipped run or, with none, its first skip.
    select * into v_latest from public.organization_job_runs r
    where r.job_name = v_job
      and r.status <> 'skipped'
    order by r.started_at desc limit 1;
    v_stale := (p_stale_after_seconds ->> v_job)::integer;
    v_overdue_since := v_latest.started_at;
    if v_latest.id is null and v_job = any (v_opt_in_jobs) then
      v_overdue_since := v_state.watched_since;
    elsif v_latest.id is null then
      -- Only skipped runs: the job is overdue from its first deferral the
      -- monitor watched (#12631 r1g2). A job with no run at all stays quiet.
      select case when pg_catalog.min(r.started_at) is null then null
                  else greatest(pg_catalog.min(r.started_at), v_state.watched_since) end
        into v_overdue_since
      from public.organization_job_runs r
      where r.job_name = v_job
        and r.status = 'skipped';
    end if;
    v_window_open := v_state.alerted_at is null or v_now - v_state.alerted_at >= interval '30 minutes';
    v_claim := extensions.gen_random_uuid();
    v_kind := null;
    v_failures := 0;
    v_first := null;
    v_last := null;

    if v_window_open then
      with fresh as (
        insert into private.scheduled_job_alert_reported (run_row_id, job_name, started_at, claim_id)
        select r.id, r.job_name, r.started_at, v_claim
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'failed'
          and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
          and not exists (
            select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
          )
        returning started_at
      )
      select pg_catalog.count(*)::integer, pg_catalog.min(fresh.started_at), pg_catalog.max(fresh.started_at)
        into v_failures, v_first, v_last
      from fresh;
    end if;

    if v_failures > 0 then
      v_kind := 'failed';
    elsif v_window_open
        and v_stale is not null
        and v_overdue_since is not null
        and v_now - v_overdue_since > pg_catalog.make_interval(secs => v_stale)
        and v_state.overdue_for is distinct from v_overdue_since then
      v_kind := 'overdue';
    elsif v_state.open
        and v_latest.status = 'completed'
        and coalesce(v_latest.finished_at, v_latest.started_at) > v_state.alerted_at
        and not exists (
          select 1 from public.organization_job_runs r
          where r.job_name = v_job
            and r.status = 'failed'
            and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
            and not exists (
              select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
            )
        ) then
      v_kind := 'recovered';
    end if;

    if v_kind is not null then
      update private.scheduled_job_alert_state s set
        claim_id = v_claim,
        claim_previous = pg_catalog.to_jsonb(v_state) - 'claim_id' - 'claim_previous' - 'claimed_at' - 'claim_pending',
        claimed_at = v_now,
        claim_pending = true,
        alerted_at = case when v_kind = 'recovered' then s.alerted_at else v_now end,
        alert_kind = case when v_kind = 'recovered' then s.alert_kind else v_kind end,
        overdue_for = case when v_kind = 'overdue' then v_overdue_since else s.overdue_for end,
        open = v_kind <> 'recovered'
      where s.job_name = v_job;
      v_alerts := v_alerts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'claimId', v_claim,
        'jobName', v_job,
        'kind', v_kind,
        'failures', v_failures,
        'firstFailureAt', v_first,
        'lastFailureAt', v_last,
        'lastStartedAt', v_latest.started_at
      ) || case when v_kind = 'overdue' and v_latest.id is null then
        pg_catalog.jsonb_build_object('watchedSince', v_overdue_since)
      else '{}'::jsonb end);
    end if;
  end loop;

  return v_alerts;
end;
$function$;
revoke all on function public.claim_scheduled_job_alerts(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.claim_scheduled_job_alerts(jsonb) to service_role;
do $job_names$
declare previous_check text; previous_names text[];
begin
  select pg_catalog.pg_get_expr(c.conbin, c.conrelid) into previous_check from pg_catalog.pg_constraint c
    where c.conrelid='public.organization_job_runs'::regclass and c.conname='organization_job_runs_job_name_check' and c.convalidated;
  if previous_check is null then raise exception 'Missing previously registered organization job name' using errcode='55000'; end if;
  select array_agg(found.parts[1]) into previous_names from regexp_matches(previous_check, '''([^'']+)''', 'g') as found(parts);
  if not coalesce(previous_names <@ array['account-deletion-reconcile-tick','analytics-usage-digest','appointment-reminders-tick','ballot-choices-mix','ballot-choices-mix-recent','ballot-notices-tick','calendar-sync-tick','casework-alert-escalation-tick','casework-deadline-reminder-tick','casework-reminder-delivery-tick','casework-retaliation-timing-tick','casework-ulp-deadline-tick','chapter-leadership-claims-tick','constant-contact-sync-tick','coordinator-people-timeline-archive','deadline-notices-tick','dues-reminders-dispatch-tick','dues-stripe-reconcile-tick','engagement-delivery-tick','event-checkin-token-retention','event-notices-tick','google-activations-tick','intake-topic-send-dispatch-tick','integration-webhooks-dispatch-tick','issue-intelligence-weekly-digest','knowledge-source-health-tick','learning-period-end-tick','live-poll-schedule-tick','member-messaging-dispatch','mesh-agency-usage-aggregate-tick','mi1-analytics-receipt-retention','mi1-job-health-sync','mi1-public-rsvp-retention','minutes-pre-event-notices-tick','notifications-dispatch-tick','notifications-expiry-sweep','organization-automation-tick','organization-claim-retention','organization-exports-tick','platform-announcements-dispatch-tick','private-upload-signature-observer-tick','pulse-weekly-snapshots','scheduled-job-alerts-tick','sso-identity-link-sweep','survey-operations-sweep','task-files-reconcile-tick','task-maintenance-daily','union-ground-organization-retention','weekly-question-selection-tick','workload-reminders-tick'],false) then
    raise exception 'Missing previously registered organization job name' using errcode='55000';
  end if;
end;
$job_names$;
alter table public.organization_job_runs drop constraint organization_job_runs_job_name_check;
alter table public.organization_job_runs add constraint organization_job_runs_job_name_check
  check (job_name in ('account-deletion-reconcile-tick','analytics-usage-digest','appointment-reminders-tick','ballot-choices-mix','ballot-choices-mix-recent','ballot-notices-tick','calendar-sync-tick','casework-alert-escalation-tick','casework-deadline-reminder-tick','casework-reminder-delivery-tick','casework-retaliation-timing-tick','casework-ulp-deadline-tick','chapter-leadership-claims-tick','constant-contact-sync-tick','coordinator-people-timeline-archive','deadline-notices-tick','dues-reminders-dispatch-tick','dues-stripe-reconcile-tick','engagement-delivery-tick','event-checkin-token-retention','event-notices-tick','google-activations-tick','intake-topic-send-dispatch-tick','integration-webhooks-dispatch-tick','issue-intelligence-weekly-digest','knowledge-source-health-tick','learning-period-end-tick','live-poll-schedule-tick','member-messaging-dispatch','mesh-agency-usage-aggregate-tick','mi1-analytics-receipt-retention','mi1-job-health-sync','mi1-public-rsvp-retention','minutes-pre-event-notices-tick','notifications-dispatch-tick','notifications-expiry-sweep','organization-automation-tick','organization-claim-retention','organization-exports-tick','platform-announcements-dispatch-tick','private-upload-signature-observer-tick','pulse-weekly-snapshots','scheduled-job-alerts-tick','sso-identity-link-sweep','survey-operations-sweep','task-files-reconcile-tick','task-maintenance-daily','union-ground-organization-retention','weekly-question-selection-tick','workload-reminders-tick'));

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash from private.account_lifecycle_trigger_surface() s
where (s.schema_name='private' and s.table_name like 'coordinator_people_%')
  or (s.kind='function' and s.schema_name='private' and (s.object_name like 'coordinator_people_%'
    or s.object_name like 'archive_coordinator_people_timeline(%' or s.object_name like 'account_lifecycle_export_coordinator_people_current(%'))
  or (s.kind='function' and ((s.schema_name='private' and s.object_name like 'sync_organization_job_runs_from_cron_history(%')
    or (s.schema_name='public' and (s.object_name like 'list_organization_job_health(%' or s.object_name like 'claim_scheduled_job_alerts(%'))))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

do $scheduler$
begin
  if not exists(select 1 from pg_catalog.pg_extension where extname='pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name',true),'postgres')<>pg_catalog.current_database() then return; end if;
  perform cron.schedule('coordinator-people-timeline-archive','30 3 * * *','select private.archive_coordinator_people_timeline(200)');
end;
$scheduler$;
-- Admit the exact organizing events while preserving the reviewed predecessor taxonomy.
do $coordinator_audit_events$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_expr(c.conbin,c.conrelid))
      from pg_catalog.pg_constraint c where c.conrelid='public.organization_audit_events'::regclass
        and c.conname='organization_audit_events_event_type_check' and c.contype='c')
      is distinct from '6f28d5ae83d0ae6d3de4b3820527a284' then
    raise exception 'unreviewed organizing audit taxonomy predecessor' using errcode='55000';
  end if;
  alter table public.organization_audit_events drop constraint organization_audit_events_event_type_check;
  alter table public.organization_audit_events add constraint organization_audit_events_event_type_check
    check (event_type in (
      'first_organization_bootstrap',
      'organization_membership_granted',
      'organization_membership_revoked',
      'organization_role_granted',
      'organization_role_revoked',
      'staff_mfa_policy_changed',
      'qa_question_asked',
      'qa_official_replied',
      'qa_follow_up_replied',
      'qa_answer_accepted',
      'qa_answer_unaccepted',
      'qa_vote_toggled',
      'qa_edited',
      'qa_deleted',
      'analytics_snapshot_read',
      'analytics_export_requested',
      'pay_scale_grade_upserted',
      'pay_scale_step_upserted',
      'integration_provider_changed',
      'integration_webhook_changed',
      'integration_api_key_changed',
      'organization_job_acknowledged',
      'organization_job_retry_requested',
      'survey_draft_saved',
      'survey_published',
      'survey_closed',
      'survey_reopened',
      'survey_session_saved',
      'survey_session_submitted',
      'case_deadline_extension_requested',
      'case_deadline_change_reviewed',
      'case_deadline_applied',
      'case_checklist_patched',
      'case_step_advanced',
      'case_restriction_toggled',
      'case_restriction_access_changed',
      'case_alert_acknowledged',
      'case_alert_escalated',
      'case_reminder_created',
      'case_reminder_disposed',
      'knowledge_file_uploaded',
      'knowledge_file_reviewed',
      'knowledge_file_published_to_catalog',
      'knowledge_file_downloaded',
      'knowledge_source_retried',
      'knowledge_source_chunks_cleared',
      'contract_clause_created',
      'contract_clause_updated',
      'contract_clause_retired',
      'contract_clause_restored',
      'member_access_recorded',
      'knowledge_collection_changed',
      'knowledge_collection_item_changed',
      'knowledge_revision_restored',
      'knowledge_ingest_authorized',
      'google_drive_operation_authorized',
      'member_handoff_initiated',
      'member_handoff_acknowledged',
      'member_handoff_declined',
      'member_handoff_cancelled',
      'member_profile_updated',
      'member_profiles_bulk_updated',
      'welcome_campaign_saved',
      'welcome_messages_queued',
      'member_operations_import_committed',
      'dues_assessment_issued',
      'dues_manual_payment_recorded',
      'dues_credit_event_applied',
      'dues_reminder_queued',
      'dues_financial_identity_selected',
      'dues_financial_identity_provisioned',
      'dues_stripe_connected',
      'dues_stripe_oauth_deferred',
      'dues_stripe_oauth_failed',
      'dues_checkout_attention_resolved',
      'dues_stripe_oauth_recovery_required',
      'organization_export_completed',
      'public_interest_leads_read',
      'dues_stripe_disconnect_requested',
      'dues_stripe_disconnected',
      'dues_stripe_disconnect_attention',
      'chapter_space_controls_updated',
      'survey_reminders_queued',
      'survey_privacy_floor_changed',
      'survey_operations_configured',
      'survey_task_updated',
      'survey_response_review_updated',
      'pulse_prompt_saved',
      'weekly_question_reviewed',
      'weekly_question_policy_saved',
      'weekly_question_selection_run',
      'live_poll_saved',
      'live_poll_transitioned',
      'member_operations_import_discarded',
      'welcome_campaign_step_saved',
      'welcome_member_enrolled',
      'welcome_enrollment_transitioned',
      'member_economics_items_imported',
      'member_economics_item_status_changed',
      'coordinator_people.setup_changed',
      'coordinator_people.current_changed',
      'coordinator_people.list_archived',
      'coordinator_people.archive_policy_changed',
      'coordinator_people.archive_hold_placed',
      'coordinator_people.archive_hold_released'
    ));
end;
$coordinator_audit_events$;

notify pgrst,'reload schema';
commit;
