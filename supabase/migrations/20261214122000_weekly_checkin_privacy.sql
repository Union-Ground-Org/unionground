-- #13762 Area 7. Private weekly check-in foundation only. No RPC, client
-- grant, setting activation, job registration or meeting/score integration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- project decision. Allow organizations to choose 10..24 for this
-- weekly summary only. The registry and storage constraint both previously
-- rejected those settings. Keep the default of 25, the separate health
-- limit and the 25 minimum in private.organization_limit for all other
-- analytics (including Pulse charts). Do not lower any saved setting.
update public.platform_setting_definitions
set minimum=10,
    description='Minimum number of people for a report. Reports with a higher privacy minimum still use it.'
where key='limits.analytics.anonymity_floor';

alter table public.organization_setting_values
  drop constraint organization_setting_values_privacy_floor_25,
  add constraint organization_setting_values_privacy_floors check (
    case
      when setting_key not in ('limits.analytics.anonymity_floor','limits.analytics.chapter_health_cohort_floor') then true
      when pg_catalog.jsonb_typeof(value) <> 'number' then false
      when setting_key='limits.analytics.anonymity_floor' then
        value::text ~ '^[0-9]+$' and (value #>> '{}')::numeric >= 10
      else (value #>> '{}')::numeric >= 25
    end
  );

-- project decision, 1A: loss of privacy clearance is terminal for this publication.
-- This predicate only concerns an already frozen result, never first release.
create function private.weekly_summary_visible(p_withheld boolean, p_closes timestamptz)
returns boolean language sql volatile set search_path = '' as $function$
  select p_withheld is false and p_closes <= pg_catalog.clock_timestamp()
    and pg_catalog.clock_timestamp() < p_closes + interval '2160 hours';
$function$;
revoke all on function private.weekly_summary_visible(boolean,timestamptz) from public,anon,authenticated,service_role;

-- A compromised chapter identifier must not expose old weeks to a
-- different group, even if its identifier is later reused.
create table private.weekly_guard (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chapter_id text not null,
  compromised boolean not null default false,
  primary key (organization_id,chapter_id)
);
create table private.weekly_period (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  monday date not null,
  zone text not null,
  opens timestamptz not null,
  closes timestamptz not null,
  minimum integer not null check (minimum >= 10),
  state text not null default 'collecting'
    check (state in ('collecting','fault','privacy','published')),
  -- Rounded lighter/same/heavier, yes/no/skip, unanswered, total answers.
  counts integer[] check (pg_catalog.array_dims(counts) = '[1:8]'),
  withheld boolean not null default false,
  next_attempt timestamptz not null default '-infinity',
  cleanup_after timestamptz not null default '-infinity',
  cleanup_error boolean not null default false,
  last_erasure xid8,
  check ((state = 'published') = (counts is not null)),
  check (closes > opens and extract(isodow from monday) = 1),
  unique (organization_id,chapter_id,monday),
  foreign key (organization_id,chapter_id) references private.weekly_guard on delete cascade
);
create index weekly_period_maintenance on private.weekly_period(closes,next_attempt,id);
-- A permit exists only while this period has uninterrupted catalog
-- authority. The period trigger below owns its creation and cleanup,
-- including cascades. No FK back into the account graph: changing the
-- release calendar can only revoke permits, never lock or edit accounts.
create table private.weekly_permit (period_id uuid primary key);
alter table private.weekly_permit enable row level security;
revoke all on private.weekly_permit from public,anon,authenticated,service_role;

create table private.weekly_response (
  period_id uuid not null references private.weekly_period on delete restrict,
  author_id uuid not null references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  workload text check (workload in ('lighter','same','heavier')),
  safety text check (safety in ('yes','no','skip')),
  check ((workload is null) = (safety is null)),
  primary key (period_id,author_id)
);
create index weekly_response_author on private.weekly_response(author_id);
-- Only this private BEFORE trigger accepts commands. The row is never
-- stored. The work queue is the periods themselves, not a second journal.
create table private.weekly_command (
  operation text not null, organization_id uuid, chapter_id text,
  monday date, expected uuid, workload text, safety text,
  hat text, check (false)
);
alter table private.weekly_period enable row level security;
alter table private.weekly_guard enable row level security;
alter table private.weekly_response enable row level security;
alter table private.weekly_command enable row level security;
revoke all on private.weekly_period,private.weekly_guard,private.weekly_response,private.weekly_command
  from public,anon,authenticated,service_role;

-- Direct DML (including replica apply) cannot manufacture a publication,
-- reset a fence or rewrite answers. The only nested operations are the
-- commands and source triggers below, plus a cascading account deletion.
create function private.weekly_protect() returns trigger
language plpgsql set search_path = '' as $function$
begin
  -- A clean database can truncate an empty FK closure (fixture reset).
  -- Never allow a truncate to remove any actual history or active week.
  if tg_op='TRUNCATE'
    and not exists(select from private.weekly_guard) then return null; end if;
  if tg_op = 'TRUNCATE' or pg_catalog.pg_trigger_depth() < 2 then
    raise exception 'protected weekly records' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;
revoke all on function private.weekly_protect() from public,anon,authenticated,service_role;
create trigger weekly_protect before insert or update or delete on private.weekly_permit
for each row execute function private.weekly_protect();
alter table private.weekly_permit enable always trigger weekly_protect;
create trigger weekly_no_truncate before truncate on private.weekly_permit
for each statement execute function private.weekly_protect();
alter table private.weekly_permit enable always trigger weekly_no_truncate;
create trigger weekly_protect before insert or update or delete on private.weekly_response
for each row execute function private.weekly_protect();
alter table private.weekly_response enable always trigger weekly_protect;
create trigger weekly_no_truncate before truncate on private.weekly_response
for each statement execute function private.weekly_protect();
alter table private.weekly_response enable always trigger weekly_no_truncate;
create trigger weekly_protect before insert or update or delete on private.weekly_period
for each row execute function private.weekly_protect();
alter table private.weekly_period enable always trigger weekly_protect;
create trigger weekly_no_truncate before truncate on private.weekly_period
for each statement execute function private.weekly_protect();
alter table private.weekly_period enable always trigger weekly_no_truncate;
create trigger weekly_protect before insert or update or delete on private.weekly_guard
for each row execute function private.weekly_protect();
alter table private.weekly_guard enable always trigger weekly_protect;
create trigger weekly_no_truncate before truncate on private.weekly_guard
for each statement execute function private.weekly_protect();
alter table private.weekly_guard enable always trigger weekly_no_truncate;

-- The setting is deliberately NOT registered here. Before activation the
-- catalog must supply a held, default-false boolean. No default-on fallback.
create function private.weekly_policy(p_org uuid) returns integer
language sql stable security definer set search_path = '' as $function$
  select greatest(10, (coalesce(v.value,d.default_value,'25'::jsonb) #>> '{}')::integer)
  from public.platform_setting_definitions d
  left join public.organization_setting_values v on v.organization_id=p_org and v.setting_key=d.key
  where d.key='limits.analytics.anonymity_floor' and d.value_kind='integer'
    and pg_catalog.jsonb_typeof(coalesce(v.value,d.default_value,'25'::jsonb))='number'
    and d.organization_editable
    and exists (select 1 from public.platform_setting_definitions f
      join public.organization_setting_values s on s.setting_key=f.key and s.organization_id=p_org
      where f.key='features.analytics.weekly_checkin' and f.organization_editable
        and f.value_kind='boolean' and f.default_value='false'::jsonb and s.value='true'::jsonb
        and (f.release_at is null or f.release_at<=pg_catalog.statement_timestamp()))
    and private.organization_is_union(p_org) and not private.organization_is_demo(p_org);
$function$;
revoke all on function private.weekly_policy(uuid) from public,anon,authenticated,service_role;

-- Capture changes at their source; a missing transition can never be filled
-- in from a caller-supplied timestamp, label, roster size or certificate.
create function private.weekly_source_change() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare
  org uuid; k text; threshold integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not exists(select from private.weekly_guard) then return null; end if;
  if tg_table_name='chapters' then
    if tg_op='UPDATE' and (old.id,old.organization_id) is not distinct from (new.id,new.organization_id) then return null; end if;
    update private.weekly_guard set compromised=true
      where organization_id=old.organization_id and chapter_id=old.id;
    update private.weekly_period set withheld=true
      where organization_id=old.organization_id and chapter_id=old.id;
    return null;
  end if;
  if tg_op='UPDATE' and (old.organization_id,old.setting_key) is distinct from (new.organization_id,new.setting_key) then
    update private.weekly_period set withheld=true where organization_id=new.organization_id
      and new.setting_key in ('features.analytics.weekly_checkin','limits.analytics.anonymity_floor');
  end if;
  if tg_op='INSERT' then org:=new.organization_id; k:=new.setting_key;
  else org:=old.organization_id; k:=old.setting_key; end if;
  if k not in ('limits.analytics.anonymity_floor','features.analytics.weekly_checkin') then return null; end if;
  threshold:=private.weekly_policy(org);
  update private.weekly_period p set
    withheld=p.withheld or threshold is null or (p.state='published' and threshold>p.minimum),
    minimum=case when p.state='published' then p.minimum else greatest(p.minimum,threshold) end
    where p.organization_id=org;
  return null;
end;
$function$;
revoke all on function private.weekly_source_change() from public,anon,authenticated,service_role;
-- A replica must not silently bypass the source history. Stop that
-- operation for reconciliation; never run application writes on replay.
create function private.weekly_replica_fence() returns trigger
language plpgsql security definer set search_path = '' as $function$
begin
  if exists(select from private.weekly_guard) then
    raise exception 'weekly history required' using errcode='55000';
  end if;
  return null;
end;
$function$;
revoke all on function private.weekly_replica_fence() from public,anon,authenticated,service_role;
create trigger weekly_source_change after delete or update of id,organization_id on public.chapters
for each row execute function private.weekly_source_change();
create trigger weekly_replica_fence after delete or update of id,organization_id on public.chapters
for each row execute function private.weekly_replica_fence();
alter table public.chapters enable replica trigger weekly_replica_fence;
create trigger weekly_source_truncate before truncate on public.chapters
for each statement execute function private.weekly_replica_fence();
alter table public.chapters enable always trigger weekly_source_truncate;
create trigger weekly_source_change after insert or delete or update of setting_key,organization_id,value on public.organization_setting_values
for each row execute function private.weekly_source_change();
create trigger weekly_replica_fence after insert or delete or update of setting_key,organization_id,value on public.organization_setting_values
for each row execute function private.weekly_replica_fence();
alter table public.organization_setting_values enable replica trigger weekly_replica_fence;
create trigger weekly_source_truncate before truncate on public.organization_setting_values
for each statement execute function private.weekly_replica_fence();
alter table public.organization_setting_values enable always trigger weekly_source_truncate;
create function private.weekly_catalog_change() returns trigger
language plpgsql security definer set search_path = '' as $function$
begin
  if tg_table_name='weekly_period' then
    if tg_op='INSERT' then
      insert into private.weekly_permit(period_id) values(new.id);
    else
      delete from private.weekly_permit where period_id=old.id;
    end if;
    return null;
  end if;
  if tg_op='UPDATE' and (old.key,old.release_at,old.default_value,old.organization_editable,old.value_kind)
      is not distinct from (new.key,new.release_at,new.default_value,new.organization_editable,new.value_kind) then
    return null;
  end if;
  -- Preparation holds both definitions FOR SHARE until commit. Reverting
  -- a change cannot mint another permit for a week that already exists.
  delete from private.weekly_permit;
  return null;
end;
$function$;
revoke all on function private.weekly_catalog_change() from public,anon,authenticated,service_role;
create trigger weekly_period_permit after insert or delete on private.weekly_period
for each row execute function private.weekly_catalog_change();
create trigger weekly_source_change after delete or update of key,release_at,default_value,organization_editable,value_kind on public.platform_setting_definitions
-- Only loss or change of an existing definition can interrupt an active week.
for each row when (old.key in ('limits.analytics.anonymity_floor','features.analytics.weekly_checkin'))
execute function private.weekly_catalog_change();
create trigger weekly_replica_fence after delete or update of key,release_at,default_value,organization_editable,value_kind on public.platform_setting_definitions
for each row execute function private.weekly_replica_fence();
alter table public.platform_setting_definitions enable replica trigger weekly_replica_fence;
create trigger weekly_source_truncate before truncate on public.platform_setting_definitions
for each statement execute function private.weekly_replica_fence();
alter table public.platform_setting_definitions enable always trigger weekly_source_truncate;

-- Only inspect current active identities. Never store a roster, its hash,
-- a shared identifier or who participated in a prior release.
create function private.weekly_roster(p_org uuid,p_chapter text)
returns table(person uuid) language sql stable security definer set search_path = '' as $function$
  select m.user_id from public.member_chapter_memberships m
    join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=p_org
    join public.chapters c on c.id=m.chapter_id and c.organization_id=o.organization_id
  where m.chapter_id=p_chapter and m.status='active' and o.status='active'
    and not private.user_is_demo_persona(m.user_id)
    and not private.is_shared_demo_persona_user(m.user_id);
$function$;
revoke all on function private.weekly_roster(uuid,text) from public,anon,authenticated,service_role;

create function private.weekly_dispatch() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare
  p private.weekly_period; g private.weekly_guard;
  org uuid; chapter text;
  caller uuid; t timestamptz; z text; starts timestamptz; ends timestamptz;
  n integer; cells bigint[]; rounded_counts integer[];
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  org:=new.organization_id; chapter:=new.chapter_id; caller:=auth.uid();
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'fresh snapshots required' using errcode='25000';
  end if;
  -- Separate queues and a single transaction per dispatch. A busy or
  -- failed chapter rotates behind other work; erasure needs no publication
  -- lock or permission. Cancellation of the whole connection can undo only
  -- the current command. The next call discovers the uncommitted work.
  if new.operation in ('next_publish','next_erase','next_retire') then
    t:=pg_catalog.clock_timestamp();
    select * into p from private.weekly_period w
    where case new.operation
      when 'next_publish' then w.state in ('collecting','fault') and w.next_attempt<=t
        and w.closes<=t and w.closes>t-interval '624 hours'
      when 'next_erase' then w.closes<=t-interval '624 hours' and w.cleanup_after<=t
        and exists(select from private.weekly_response x where x.period_id=w.id)
      when 'next_retire' then w.closes<=t-interval '2160 hours' and w.cleanup_after<=t
        and w.last_erasure is distinct from pg_catalog.pg_current_xact_id()
        and not exists(select from private.weekly_response x where x.period_id=w.id)
      end
    order by case when new.operation='next_publish' then w.next_attempt else w.cleanup_after end,
      w.closes,w.id limit 1 for update skip locked;
    if not found then return null; end if;
    begin
      insert into private.weekly_command(operation,organization_id,chapter_id,monday)
        values(pg_catalog.substr(new.operation,6),p.organization_id,p.chapter_id,p.monday);
    exception when query_canceled or others then
      if new.operation='next_publish' then
        update private.weekly_period set state='fault',next_attempt=t+interval '5 minutes' where id=p.id;
      else
        update private.weekly_period set cleanup_error=true,cleanup_after=t+interval '1 minute' where id=p.id;
      end if;
    end;
    return null;
  end if;
  if new.operation='prepare' then
    -- Observe the actual switch and effective floor BEFORE the week starts.
    -- The source triggers preserve any later interruption or stricter floor.
    -- The case graph already serializes organization settings. Do not
    -- lock unrelated release-calendar entries or the entire settings table.
    perform 1 from public.platform_setting_definitions where key in
      ('features.analytics.weekly_checkin','limits.analytics.anonymity_floor')
      for share nowait;
    n:=private.weekly_policy(org);
    if n is null or not private.group_time_zones_released(org) then return null; end if;
    z:=private.group_time_zone(org,chapter,null);
    starts:=private.local_day_start(z,new.monday);
    ends:=private.local_day_start(z,new.monday+7);
    t:=pg_catalog.clock_timestamp();
    if t>=starts or starts>t+interval '168 hours' then return null; end if;
    insert into private.weekly_guard(organization_id,chapter_id) values(org,chapter) on conflict do nothing;
    insert into private.weekly_period(organization_id,chapter_id,monday,zone,opens,closes,minimum)
      values(org,chapter,new.monday,z,starts,ends,n) on conflict do nothing;
    return null;
  end if;

  -- All in-flight publications in this organization serialize with late
  -- disclosure evidence, even when the original week has been retired.
  if new.operation in ('publish','link') then
    perform 1 from public.organizations where id=org for no key update nowait;
    if new.operation='link' then
      update private.weekly_guard set compromised=true where organization_id=org and chapter_id=chapter;
      update private.weekly_period set withheld=true where organization_id=org and chapter_id=chapter;
      return null;
    end if;
    select * into strict g from private.weekly_guard
      where organization_id=org and chapter_id=chapter for update nowait;
  end if;
  select * into p from private.weekly_period
    where organization_id=org and chapter_id=chapter and monday=new.monday for update nowait;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();

  -- The worker commits each command on its own connection/transaction.
  -- A retirement cannot consume the final erasure in the same transaction.
  if new.operation='erase' then
    if t>=p.closes+interval '624 hours' then
      with picked as materialized (
        select x.author_id from private.weekly_response x where x.period_id=p.id
        order by x.author_id limit 128 for update skip locked
      )
      delete from private.weekly_response r using picked
        where r.period_id=p.id and r.author_id=picked.author_id;
      if found then
        update private.weekly_period set last_erasure=pg_catalog.pg_current_xact_id(),
          cleanup_error=false,cleanup_after=t where id=p.id;
      else
        update private.weekly_period set cleanup_after=t+interval '1 minute' where id=p.id;
      end if;
    end if;
    return null;
  elsif new.operation='retire' then
    if t>=p.closes+interval '2160 hours'
      and p.last_erasure is distinct from pg_catalog.pg_current_xact_id()
      and not exists(select from private.weekly_response where period_id=p.id) then
      delete from private.weekly_period where id=p.id;
    end if;
    return null;
  end if;

  if new.operation='publish' then
    if t<p.closes or t>=p.closes+interval '624 hours' or t<p.next_attempt
      or p.state not in ('collecting','fault') then return null; end if;
    if p.withheld or g.compromised
      or not exists(select from private.weekly_permit where period_id=p.id) then
      update private.weekly_period set state='privacy' where id=p.id;
      return null;
    end if;
    n:=private.weekly_policy(org);
    if n is null or not exists(select from public.chapters where id=chapter and organization_id=org) then
      update private.weekly_period set state='fault',next_attempt=t+interval '5 minutes' where id=p.id;
      return null;
    end if;
    n:=greatest(n,p.minimum);
    -- project decision: the threshold is on this week's retained,
    -- eligible answers, before rounding. A withdrawn slot is unanswered.
    select array[
      count(*) filter(where r.workload='lighter'),count(*) filter(where r.workload='same'),
      count(*) filter(where r.workload='heavier'),count(*) filter(where r.safety='yes'),
      count(*) filter(where r.safety='no'),count(*) filter(where r.safety='skip'),
      count(*) - count(r.workload),count(r.workload)]
    into cells from private.weekly_roster(org,chapter) x
    left join private.weekly_response r on r.period_id=p.id and r.author_id=x.person;
    if cells[8]<n then
      update private.weekly_period set state='privacy' where id=p.id;
      return null;
    end if;
    -- Round each independently, never derive totals from rounded parts.
    -- Numeric round takes ties up for nonnegative values (integer counts
    -- cannot land halfway between two multiples of five).
    select pg_catalog.array_agg((5 * pg_catalog.round(v / 5::numeric))::integer order by pos)
      into rounded_counts from pg_catalog.unnest(cells) with ordinality as figures(v,pos);
    if pg_catalog.clock_timestamp()>=p.closes+interval '624 hours' then return null; end if;
    update private.weekly_period set state='published',counts=rounded_counts,minimum=n where id=p.id;
    return null;
  end if;

  -- Author actions are separate from the worker. No upsert or implicit
  -- replay. A withdrawn slot retains only a fresh, answer-free revision.
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or private.user_is_demo_persona(caller)
    or private.is_shared_demo_persona_user(caller) then
    raise exception 'unavailable' using errcode='42501';
  end if;
  if new.operation='delete' then
    -- Erase the content but keep the consumed create token until purge.
    update private.weekly_response set workload=null,safety=null,revision=gen_random_uuid()
      where period_id=p.id and author_id=caller and revision=new.expected;
    return null;
  end if;
  if new.hat is distinct from 'member' or private.pulse_chart_context(new.hat) is distinct from org
     or private.current_member_chapter() is distinct from chapter
     or private.quarterly_survey_gate_locks_caller() is not false
     or not exists(select from private.weekly_roster(org,chapter) where person=caller)
     or not exists(select from private.weekly_permit where period_id=p.id)
     or private.weekly_policy(org) is null or p.withheld or p.state<>'collecting'
     or t<p.opens or pg_catalog.clock_timestamp()>=p.closes then
    raise exception 'unavailable' using errcode='42501';
  end if;
  if new.operation='withdraw' then
    update private.weekly_response set workload=null,safety=null,revision=gen_random_uuid()
      where period_id=p.id and author_id=caller and revision=new.expected and workload is not null;
  elsif new.workload is not null and new.safety is not null then
    if new.operation='send' and new.expected=p.id then
      insert into private.weekly_response(period_id,author_id,workload,safety)
        values(p.id,caller,new.workload,new.safety) on conflict do nothing;
    elsif new.operation in ('edit','resend') then
      update private.weekly_response set workload=new.workload,safety=new.safety,revision=gen_random_uuid()
        where period_id=p.id and author_id=caller and revision=new.expected
          and (workload is null)=(new.operation='resend');
    end if;
  end if;
  return null;
end;
$function$;
revoke all on function private.weekly_dispatch() from public,anon,authenticated,service_role;
create trigger weekly_dispatch before insert on private.weekly_command
for each row execute function private.weekly_dispatch();

-- Only an authorized reader can see an immutable result. All withheld
-- results have one indistinguishable response, including missing weeks.
create function private.weekly_summary(p_hat text,p_monday date)
returns integer[] language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; chapter text; result integer[];
begin
  perform private.lock_case_graph_read();
  org:=private.pulse_chart_context(p_hat);
  chapter:=private.current_member_chapter();
  if private.quarterly_survey_gate_locks_caller() is not false
    or not exists(select from private.weekly_roster(org,chapter) where person=auth.uid()) then
    return null;
  end if;
  select p.counts into result from private.weekly_period p
    join private.weekly_guard g using(organization_id,chapter_id)
    join private.weekly_permit a on a.period_id=p.id
    where p.organization_id=org and p.chapter_id=chapter and p.monday=p_monday
      and p.state='published' and private.weekly_policy(org)<=p.minimum
      and private.weekly_summary_visible(p.withheld or g.compromised,p.closes);
  return result;
end;
$function$;
revoke all on function private.weekly_summary(text,date) from public,anon,authenticated,service_role;

-- Fleet-level indicators only. Neither a reader nor an organization
-- administrator receives these, even for their own chapter.
create function private.weekly_health()
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'privacy',coalesce(bool_or(state='privacy' or withheld or a.period_id is null),false),
    'evidence',coalesce(bool_or(state='fault' and not withheld and a.period_id is not null),false),
    'missed',coalesce(bool_or(state in ('collecting','fault') and not withheld and a.period_id is not null
      and closes<=pg_catalog.statement_timestamp()-interval '624 hours'),false),
    'purge_due',exists(select from private.weekly_response r
      join private.weekly_period w on w.id=r.period_id
      where w.closes<=pg_catalog.statement_timestamp()-interval '648 hours'),
    'cleanup_error',coalesce(bool_or(cleanup_error),false),
    'retirement_due',coalesce(bool_or(closes<=pg_catalog.statement_timestamp()-interval '2160 hours'),false))
  from private.weekly_period p left join private.weekly_permit a on a.period_id=p.id;
$function$;
revoke all on function private.weekly_health() from public,anon,authenticated,service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.weekly_command
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.weekly_command
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.weekly_response
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.weekly_response
for each row execute function private.lock_case_graph_row_keys('{author_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.weekly_guard
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.weekly_guard
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.weekly_period
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.weekly_period
for each row execute function private.lock_case_graph_row_keys('', '');

insert into private.account_lifecycle_manifest
(schema_name,table_name,user_column,delete_disposition,export_disposition,export_projection,export_inventory_basis,export_projection_version,export_domain,export_columns,note,reviewed_at)
values ('private','weekly_response','author_id','cascade','included','additional_domains','auth_user_fk',1,'additionalDomains.weekly_response',
 array['period_id','workload','safety']::text[],
 'Own retained check-in only. Never export a receipt, revision, roster or chapter result. Account removal cascades.',date '2026-12-14');

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_additional_domains(uuid)'::regprocedure))
    is distinct from '4b5589b6f86cfd7f08edaca6b7a55cc7' then
    raise exception 'review weekly export predecessor' using errcode='55000';
  end if;
end;
$predecessor$;
CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('weekly_response', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('period_id',r.period_id,'workload',r.workload,'safety',r.safety) order by r.period_id) from private.weekly_response r join private.weekly_period p on p.id=r.period_id where r.author_id=p_caller and r.workload is not null and p.closes + interval '720 hours' > pg_catalog.statement_timestamp()),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (schema_name='private' and table_name in ('weekly_permit','weekly_command','weekly_period','weekly_guard','weekly_response'))
  or (schema_name='public' and object_name in ('weekly_source_change','weekly_source_truncate','weekly_replica_fence'))
  -- The dispatcher's Member authorization reaches the existing Pulse,
  -- mobile scope and quarterly survey readers. All six are read-only.
  or (kind='function' and schema_name='public' and object_name='get_my_mobile_staff_scope()')
  or (kind='function' and schema_name='private' and object_name in (
    'weekly_catalog_change()', 'weekly_protect()', 'weekly_dispatch()', 'weekly_replica_fence()', 'weekly_source_change()',
    'weekly_roster(p_org uuid, p_chapter text)', 'weekly_policy(p_org uuid)',
    'account_lifecycle_export_additional_domains(p_caller uuid)',
    'quarterly_survey_gate_locks_caller()', 'pulse_chart_context(p_hat text)',
    'engagement_selected_organization()', 'quarterly_survey_gate_state(p_organization_id uuid)',
    'is_organization_member(p_organization_id uuid)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
commit;
