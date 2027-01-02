-- #13238 database A: picks 1.1A, 1.4A, 1.5A.
-- project decision: archive rather than expiry deletion;
-- personal-data deletion is the member's own account/data-deletion exception.
-- History storage/export/deletion are established here. Capture remains OFF
-- until database B installs the separately approved organizing window/holds.
begin;
set local lock_timeout = '5s';

create table private.coordinator_people_lists (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  name text not null check (length(btrim(name)) between 1 and 120),
  revision bigint not null default 1 check (revision > 0),
  goal_target integer check (goal_target > 0),
  goal_start_on date,
  goal_end_on date,
  goal_zone text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  last_setup_request_id uuid,
  last_setup_hash text,
  last_setup_actor uuid references auth.users(id) on delete set null,
  last_setup_at timestamptz,
  constraint coordinator_people_lists_chapter_fkey foreign key (organization_id,chapter_id)
    references public.chapters(organization_id,id) on update cascade on delete restrict,
  constraint coordinator_people_lists_goal check (
    (goal_target is null and goal_start_on is null and goal_end_on is null and goal_zone is null)
    or (goal_target is not null and goal_start_on is not null and goal_end_on is not null and goal_end_on >= goal_start_on and goal_zone is not null))
);
create table private.coordinator_people_stages (
  id uuid primary key default extensions.gen_random_uuid(),
  list_id uuid not null references private.coordinator_people_lists(id) on delete restrict,
  label_en text not null check (length(btrim(label_en)) between 1 and 80),
  label_es text not null check (length(btrim(label_es)) between 1 and 80),
  position integer not null check (position >= 0),
  unique(id,list_id)
);
create table private.coordinator_people_current (
  list_id uuid not null references private.coordinator_people_lists(id) on delete restrict,
  member_id uuid not null references auth.users(id) on delete cascade,
  stage_id uuid,
  last_contact_at timestamptz,
  contact_actor uuid references auth.users(id) on delete set null,
  next_step text not null default '' check (length(next_step) <= 1000),
  needs_follow_up boolean not null default false,
  revision bigint not null default 1 check (revision > 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  contact_archived_at timestamptz,
  next_step_archived_at timestamptz,
  last_request_id uuid,
  last_request_hash text,
  last_request_at timestamptz,
  primary key(list_id,member_id),
  constraint coordinator_people_current_stage_fkey foreign key(stage_id,list_id)
    references private.coordinator_people_stages(id,list_id) on delete restrict
);
create index coordinator_people_current_member_idx on private.coordinator_people_current(member_id,list_id);
create table private.coordinator_people_history (
  id uuid primary key default extensions.gen_random_uuid(),
  list_id uuid not null references private.coordinator_people_lists(id) on delete restrict,
  member_id uuid not null references auth.users(id) on delete cascade,
  event_kind text not null check (event_kind in ('contact','next_step')),
  recorded_at timestamptz not null default now(),
  next_step text check (length(next_step) <= 1000),
  actor_id uuid references auth.users(id) on delete set null,
  archived_at timestamptz
);
create index coordinator_people_history_member_idx on private.coordinator_people_history(member_id,list_id,recorded_at,id);
create index coordinator_people_history_archive_idx on private.coordinator_people_history(recorded_at,id) where archived_at is null;
-- No subject/list/date/actor keys or text survive in this organization total.
-- It has no staff/member RPC and cannot become a small-group side channel.
create table private.coordinator_people_minimized_totals (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  contact_events bigint not null default 0 check (contact_events >= 0),
  next_step_changes bigint not null default 0 check (next_step_changes >= 0)
);

alter table private.coordinator_people_lists enable row level security;
alter table private.coordinator_people_lists force row level security;
alter table private.coordinator_people_stages enable row level security;
alter table private.coordinator_people_stages force row level security;
alter table private.coordinator_people_current enable row level security;
alter table private.coordinator_people_current force row level security;
alter table private.coordinator_people_history enable row level security;
alter table private.coordinator_people_history force row level security;
alter table private.coordinator_people_minimized_totals enable row level security;
alter table private.coordinator_people_minimized_totals force row level security;
revoke all on private.coordinator_people_lists, private.coordinator_people_stages,
  private.coordinator_people_current, private.coordinator_people_history,
  private.coordinator_people_minimized_totals from public,anon,authenticated,service_role;

create function private.coordinator_people_admit(p_write boolean)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  if (select auth.uid()) is null or coalesce((select auth.jwt()->>'role'),'') <> 'authenticated' then
    raise exception 'people access refused' using errcode='42501';
  end if;
  if p_write then perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  else perform private.lock_case_graph_read(); end if;
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() or (select auth.jwt()->>'aal') is distinct from 'aal2' then
    raise exception 'people access refused' using errcode='42501';
  end if;
end;
$function$;
create function private.coordinator_people_target_allowed(p_list uuid,p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from private.coordinator_people_lists l
    where l.id=p_list and l.archived_at is null
      and l.organization_id=private.current_member_organization()
      and private.actor_role_covers_member((select auth.uid()),l.chapter_id,'coordinator',p_member,false));
$function$;
create function private.coordinator_people_list_allowed(p_list uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from private.coordinator_people_lists l
    join public.organizations o on o.id=l.organization_id and o.status='active'
    where l.id=p_list and l.archived_at is null and l.organization_id=private.current_member_organization()
      and (private.has_organization_role(l.organization_id,array['coordinator'])
        or private.member_has_chapter_role(l.chapter_id,array['coordinator'])));
$function$;
create function private.coordinator_people_admin_allowed(p_chapter text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from public.chapters c
    join public.organizations o on o.id=c.organization_id and o.status='active'
    where c.id=p_chapter and c.organization_id=private.current_member_organization()
      and private.has_organization_role(c.organization_id,array['admin']));
$function$;

create function private.coordinator_people_list_shape(p_list private.coordinator_people_lists,p_setup boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select jsonb_build_object('id',p_list.id,'name',p_list.name,'chapterId',p_list.chapter_id,'revision',p_list.revision,
    'timeZone',private.group_time_zone(p_list.organization_id,p_list.chapter_id),
    'chapters',jsonb_build_array(jsonb_build_object('value',p_list.chapter_id,'label',(select c.name from public.chapters c where c.id=p_list.chapter_id))),
    'stages',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'en',s.label_en,'es',s.label_es) order by s.position,s.id)
      from private.coordinator_people_stages s where s.list_id=p_list.id),'[]'::jsonb))
    || case when p_setup then jsonb_build_object('goal',case when p_list.goal_target is not null then
      jsonb_build_object('target',p_list.goal_target,'startOn',p_list.goal_start_on,'endOn',p_list.goal_end_on,'timeZone',p_list.goal_zone) end)
      else '{}'::jsonb end;
$function$;

create function public.list_coordinator_people_lists()
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare result jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  select coalesce(jsonb_agg(private.coordinator_people_list_shape(l)),'[]'::jsonb) into result
    from (select r.* from private.coordinator_people_lists r where private.coordinator_people_list_allowed(r.id)
      order by r.created_at,r.id limit 200) l;
  return result;
end;
$function$;

create function public.get_coordinator_people_setup()
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare chapters jsonb; lists jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.has_organization_role(private.current_member_organization(),array['admin']) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,
    'timeZone',private.group_time_zone(c.organization_id,c.id)) order by c.id),'[]'::jsonb) into chapters
    from public.chapters c where private.coordinator_people_admin_allowed(c.id);
  select coalesce(jsonb_agg(private.coordinator_people_list_shape(l,true)),'[]'::jsonb) into lists
    from (select r.* from private.coordinator_people_lists r where r.archived_at is null
      and private.coordinator_people_admin_allowed(r.chapter_id) order by r.created_at,r.id limit 200) l;
  return jsonb_build_object('chapters',chapters,'lists',lists);
end;
$function$;
create function private.coordinator_people_person(p_row private.coordinator_people_current)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('id',p_row.member_id,'stageId',p_row.stage_id,
    'lastContactAt',case when p_row.contact_archived_at is null then p_row.last_contact_at end,
    'nextStep',case when p_row.next_step_archived_at is null then p_row.next_step else '' end,
    'needsFollowUp',p_row.needs_follow_up,'revision',p_row.revision);
$function$;

create function public.save_coordinator_people_setup(p_setup jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare l private.coordinator_people_lists; stage jsonb; stage_id uuid; pos integer; zone text;
  request_id uuid; signature text;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  if not private.coordinator_people_admin_allowed(p_setup->>'chapterId') then
    raise exception 'people setup refused' using errcode='42501'; end if;
  pos := 0; request_id := (p_setup->>'requestId')::uuid;
  if request_id is null then raise exception 'request id required' using errcode='22023'; end if;
  signature := encode(extensions.digest((p_setup-'requestId')::text,'sha256'),'hex');
  select * into l from private.coordinator_people_lists where last_setup_actor=(select auth.uid())
    and last_setup_request_id=request_id and last_setup_at>statement_timestamp()-interval '24 hours'
    and organization_id=private.current_member_organization() for update;
  if found then
    if l.archived_at is not null or l.last_setup_hash is distinct from signature then
      raise exception 'request reused' using errcode='22023'; end if;
    return private.coordinator_people_list_shape(l,true);
  end if;
  if jsonb_typeof(p_setup->'stages') is distinct from 'array' or jsonb_array_length(p_setup->'stages') > 50 then
    raise exception 'invalid stages' using errcode='22023'; end if;
  -- A goal's zone is resolved by the existing group-zone source, not the client.
  select private.group_time_zone(private.current_member_organization(),p_setup->>'chapterId') into zone;
  if nullif(p_setup->>'id','') is null then
    insert into private.coordinator_people_lists(organization_id,chapter_id,name)
      values(private.current_member_organization(),p_setup->>'chapterId',btrim(p_setup->>'name')) returning * into l;
  else
    select * into l from private.coordinator_people_lists where id=(p_setup->>'id')::uuid for update;
    if not found or l.chapter_id is distinct from p_setup->>'chapterId' or l.archived_at is not null then
      raise exception 'people setup refused' using errcode='42501'; end if;
    if l.revision is distinct from (p_setup->>'expectedRevision')::bigint then
      raise exception 'setup changed; reload' using errcode='PT409',detail='people_setup_changed'; end if;
    update private.coordinator_people_lists set name=btrim(p_setup->>'name'),revision=revision+1 where id=l.id returning * into l;
  end if;
  for stage in select value from jsonb_array_elements(p_setup->'stages') loop
    stage_id := nullif(stage->>'id','')::uuid;
    if stage_id is null then
      insert into private.coordinator_people_stages(list_id,label_en,label_es,position)
        values(l.id,btrim(stage->>'en'),btrim(stage->>'es'),pos);
    else
      update private.coordinator_people_stages set label_en=btrim(stage->>'en'),label_es=btrim(stage->>'es'),position=pos
        where id=stage_id and list_id=l.id;
      if not found then raise exception 'invalid stage' using errcode='22023'; end if;
    end if;
    pos := pos+1;
  end loop;
  if p_setup->'goal' is not null and p_setup->'goal' <> 'null'::jsonb then
    if l.goal_start_on=(p_setup->'goal'->>'startOn')::date and l.goal_end_on=(p_setup->'goal'->>'endOn')::date then zone := l.goal_zone; end if;
    update private.coordinator_people_lists set goal_target=(p_setup->'goal'->>'target')::integer,
      goal_start_on=(p_setup->'goal'->>'startOn')::date,goal_end_on=(p_setup->'goal'->>'endOn')::date,
      goal_zone=zone where id=l.id returning * into l;
  else
    update private.coordinator_people_lists set goal_target=null,goal_start_on=null,goal_end_on=null,goal_zone=null
      where id=l.id returning * into l;
  end if;
  update private.coordinator_people_lists set last_setup_request_id=request_id,last_setup_hash=signature,
    last_setup_actor=(select auth.uid()),last_setup_at=statement_timestamp() where id=l.id returning * into l;
  perform private.mi1_write_tenant_audit(l.organization_id,'coordinator_people.setup_changed',
    jsonb_build_object('entityType','organizing_list','entityId',l.id,'action','setup'));
  return private.coordinator_people_list_shape(l,true);
end;
$function$;

create function public.add_coordinator_people_member(p_list uuid,p_member uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare r private.coordinator_people_current;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  if not private.coordinator_people_target_allowed(p_list,p_member) then
    raise exception 'people access refused' using errcode='42501'; end if;
  insert into private.coordinator_people_current(list_id,member_id,updated_by)
    values(p_list,p_member,(select auth.uid())) on conflict(list_id,member_id) do nothing;
  select * into r from private.coordinator_people_current where list_id=p_list and member_id=p_member;
  return private.coordinator_people_person(r);
end;
$function$;

create function public.get_coordinator_people_person(p_list uuid,p_member uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare r private.coordinator_people_current;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.coordinator_people_target_allowed(p_list,p_member) then
    raise exception 'people access refused' using errcode='42501'; end if;
  select * into r from private.coordinator_people_current where list_id=p_list and member_id=p_member;
  if not found then raise exception 'people access refused' using errcode='42501'; end if;
  return private.coordinator_people_person(r);
end;
$function$;

create function public.update_coordinator_people_current(p_update jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare r private.coordinator_people_current; v_list_id uuid;
  v_member_id uuid; request_id uuid;
  changes jsonb; stamp timestamptz; signature text;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  v_list_id := (p_update->>'listId')::uuid; v_member_id := (p_update->>'memberId')::uuid;
  request_id := (p_update->>'requestId')::uuid; changes := p_update->'changes'; stamp := statement_timestamp();
  if not private.coordinator_people_target_allowed(v_list_id,v_member_id) then
    raise exception 'people access refused' using errcode='42501'; end if;
  if request_id is null or p_update-array['listId','memberId','expectedRevision','requestId','changes','recordContact'] <> '{}'::jsonb
    or jsonb_typeof(changes) is distinct from 'object'
    or changes - array['stageId','nextStep','needsFollowUp'] <> '{}'::jsonb
    or jsonb_typeof(changes->'nextStep') is distinct from 'string'
    or length(changes->>'nextStep') > 1000
    or jsonb_typeof(changes->'needsFollowUp') is distinct from 'boolean'
    or jsonb_typeof(p_update->'recordContact') is distinct from 'boolean' then
    raise exception 'invalid people update' using errcode='22023'; end if;
  if nullif(changes->>'stageId','') is not null and not exists(select 1 from private.coordinator_people_stages s
      where s.id=(changes->>'stageId')::uuid and s.list_id=v_list_id) then
    raise exception 'invalid stage' using errcode='22023'; end if;
  select * into r from private.coordinator_people_current c where c.list_id=v_list_id and c.member_id=v_member_id for update;
  if not found then raise exception 'people access refused' using errcode='42501'; end if;
  signature := encode(extensions.digest((p_update-'requestId')::text,'sha256'),'hex');
  if r.updated_by=(select auth.uid()) and r.last_request_id=request_id and r.last_request_at > stamp-interval '24 hours' then
    if r.last_request_hash is distinct from signature then raise exception 'request reused' using errcode='22023'; end if;
    return private.coordinator_people_person(r);
  end if;
  if r.revision is distinct from (p_update->>'expectedRevision')::bigint then
    raise exception 'record changed; reload' using errcode='PT409',detail='people_changed'; end if;
  update private.coordinator_people_current c set stage_id=nullif(changes->>'stageId','')::uuid,
    next_step=changes->>'nextStep',next_step_archived_at=null,needs_follow_up=(changes->>'needsFollowUp')::boolean,
    last_contact_at=case when (p_update->>'recordContact')::boolean then stamp else c.last_contact_at end,
    contact_actor=case when (p_update->>'recordContact')::boolean then (select auth.uid()) else c.contact_actor end,
    contact_archived_at=case when (p_update->>'recordContact')::boolean then null else c.contact_archived_at end,
    updated_by=(select auth.uid()),updated_at=stamp,revision=c.revision+1,
    last_request_id=request_id,last_request_hash=signature,last_request_at=stamp
    where c.list_id=v_list_id and c.member_id=v_member_id returning * into r;
  -- Audit the operation, not the subject, draft text, old values or payload.
  perform private.mi1_write_tenant_audit((select l.organization_id from private.coordinator_people_lists l where l.id=v_list_id),
    'coordinator_people.current_changed',jsonb_build_object('action',case when (p_update->>'recordContact')::boolean then 'contact' else 'update' end,
      'fieldsChanged',jsonb_build_array('stage','next_step','follow_up')));
  -- No history INSERT here: database B installs capture behind this contract.
  return private.coordinator_people_person(r);
end;
$function$;

create function public.get_coordinator_people_page(p_list uuid,p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare l private.coordinator_people_lists; people jsonb; counts jsonb; small boolean; total integer;
  floor_size integer; goal jsonb; latest integer; follow_up integer; page_size integer := 50; after_id uuid;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  select * into l from private.coordinator_people_lists where id=p_list;
  if not found or not private.coordinator_people_list_allowed(p_list) then
    raise exception 'people access refused' using errcode='42501'; end if;
  if p_filters ? 'cursor' and p_filters->>'cursor' is not null then after_id := (p_filters->>'cursor')::uuid; end if;
  floor_size := greatest(25,coalesce(private.organization_limit(l.organization_id,'limits.analytics.anonymity_floor'),25));
  with authorized as materialized(select c.* from private.coordinator_people_current c
    where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id)),
  cohorts as (select s.id,count(a.member_id)::integer n from private.coordinator_people_stages s
    left join authorized a on a.stage_id=s.id where s.list_id=p_list group by s.id
    union all select null::uuid,count(*)::integer from authorized where stage_id is null)
  select coalesce(bool_or(n<floor_size),true),coalesce(jsonb_object_agg(coalesce(id::text,'unassigned'),n),'{}'::jsonb)
    into small,counts from cohorts;
  select count(*)::integer,count(*) filter(where case when l.goal_target is null then false else
    c.contact_archived_at is null and c.last_contact_at >= private.local_day_start(l.goal_zone,l.goal_start_on)
    and c.last_contact_at < private.local_day_start(l.goal_zone,l.goal_end_on+1) end)::integer,
    count(*) filter(where c.needs_follow_up)::integer into total,latest,follow_up
    from private.coordinator_people_current c where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id);
  if not small and l.goal_target is not null and latest >= floor_size and total-latest >= floor_size then
    goal := jsonb_build_object('completed',latest,'target',l.goal_target);
  elsif l.goal_target is not null then
    goal := jsonb_build_object('hidden',true,'reason','small-group');
  end if;
  select coalesce(jsonb_agg(row.item order by row.member_id),'[]'::jsonb) into people from (
    select c.member_id,private.coordinator_people_person(c)||jsonb_build_object('name',p.full_name,'role',p.role_line,'chapterId',l.chapter_id,
      'chapter',(select ch.name from public.chapters ch where ch.id=l.chapter_id),'timeZone',private.group_time_zone(l.organization_id,l.chapter_id)) item
    from private.coordinator_people_current c join public.member_profiles p on p.id=c.member_id
    where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id)
      and (after_id is null or c.member_id>after_id)
      and (nullif(p_filters->>'stage','') is null or c.stage_id=(p_filters->>'stage')::uuid)
      and (not coalesce((p_filters->>'followUp')::boolean,false) or c.needs_follow_up)
      and (nullif(p_filters->>'chapter','') is null or l.chapter_id=p_filters->>'chapter')
    order by c.member_id limit page_size+1) row;
  return jsonb_build_object('people',case when jsonb_array_length(people)>page_size then people-50 else people end,
    'nextCursor',case when jsonb_array_length(people)>page_size then people->49->>'id' end,
    'filterCounts',jsonb_build_object('total',case when not small then total end,
      'stages',case when not small then counts end,'chapters',case when not small then jsonb_build_object(l.chapter_id,total) end,
      'followUp',case when not small and follow_up>=floor_size and total-follow_up>=floor_size then follow_up end),
    'goal',goal,'privacyReason',case when small then 'small-group' end);
end;
$function$;

create function public.get_coordinator_people_history(p_list uuid,p_member uuid,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare result jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.coordinator_people_target_allowed(p_list,p_member) then
    raise exception 'people access refused' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'kind',h.event_kind,'recordedAt',h.recorded_at,'nextStep',h.next_step)
      order by h.recorded_at desc,h.id desc),'[]'::jsonb) into result
    from (select r.* from private.coordinator_people_history r where r.list_id=p_list and r.member_id=p_member and r.archived_at is null
      and (p_before is null or (r.recorded_at,r.id)<(p_before,p_before_id))
      order by r.recorded_at desc,r.id desc limit 51) h;
  return jsonb_build_object('entries',case when jsonb_array_length(result)>50 then result-50 else result end,
    'nextCursor',case when jsonb_array_length(result)>50 then jsonb_build_object('before',result->49->>'recordedAt','id',result->49->>'id') end);
end;
$function$;

create function public.archive_coordinator_people_list(p_list uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare l private.coordinator_people_lists;
begin
  perform private.lock_case_graph(array[(select auth.uid())],array[]::uuid[]);
  perform private.coordinator_people_admit(true);
  select * into l from private.coordinator_people_lists where id=p_list for update;
  if not found or not private.coordinator_people_admin_allowed(l.chapter_id) then
    raise exception 'people setup refused' using errcode='42501'; end if;
  update private.coordinator_people_lists set archived_at=coalesce(archived_at,statement_timestamp()),revision=revision+1 where id=p_list;
  perform private.mi1_write_tenant_audit(l.organization_id,'coordinator_people.list_archived',
    jsonb_build_object('entityType','organizing_list','entityId',l.id,'action','archive'));
end;
$function$;

create function private.coordinator_people_minimize_deleted_subject()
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
create trigger coordinator_people_before_account_delete before delete on auth.users
  for each row execute function private.coordinator_people_minimize_deleted_subject();

create function private.account_lifecycle_export_coordinator_people_current(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('list_id',c.list_id,'stage_id',c.stage_id,
    'last_contact_at',c.last_contact_at,'next_step',c.next_step,'needs_follow_up',c.needs_follow_up,'updated_at',c.updated_at)
    order by c.list_id),'[]'::jsonb) from private.coordinator_people_current c where c.member_id=p_caller;
$function$;
create function private.account_lifecycle_export_coordinator_people_history(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'list_id',h.list_id,'event_kind',h.event_kind,
    'recorded_at',h.recorded_at,'next_step',h.next_step,'archived_at',h.archived_at) order by h.recorded_at,h.id),'[]'::jsonb)
    from private.coordinator_people_history h where h.member_id=p_caller;
$function$;

insert into private.account_lifecycle_manifest(schema_name,table_name,user_column,delete_disposition,export_disposition,
  export_projection,export_inventory_basis,export_projection_version,export_domain,export_columns,note)
values('private','coordinator_people_current','member_id','cascade','included','additional_domains','auth_user_fk',1,
  'additionalDomains.coordinator_people_current',array['list_id','stage_id','last_contact_at','next_step','needs_follow_up','updated_at'],
  'Owner 1.1A: own current contact/next step; personal data removed on account deletion, unlinked organization facts retained.'),
 ('private','coordinator_people_history','member_id','cascade','included','additional_domains','auth_user_fk',1,
  'additionalDomains.coordinator_people_history',array['id','list_id','event_kind','recorded_at','next_step','archived_at'],
  'Owner 1.4A: own timeline and next-step revisions, including archived entries; subject personal-data deletion overrides archive holds.');
insert into private.account_lifecycle_manifest(schema_name,table_name,user_column,delete_disposition,export_disposition,
  export_inventory_basis,exclusion_reason,note)
values('private','coordinator_people_current','contact_actor','pseudonymize','excluded_with_reason','auth_user_fk',
  'Writer attribution is not the writer''s own organizing subject record.','Detach writer identity on account deletion; do not delete another member''s personal record.'),
 ('private','coordinator_people_current','updated_by','pseudonymize','excluded_with_reason','auth_user_fk',
  'Writer attribution is not the writer''s own organizing subject record.','Detach writer identity on account deletion.'),
 ('private','coordinator_people_history','actor_id','pseudonymize','excluded_with_reason','auth_user_fk',
  'Writer attribution is not the writer''s own organizing subject record.','Detach writer identity on account deletion.'),
 ('private','coordinator_people_lists','last_setup_actor','pseudonymize','excluded_with_reason','auth_user_fk',
  'Bounded setup-retry attribution, not a member subject record.','Detach setup actor on account deletion; organization configuration stays.');

-- Re-emit the reviewed installed projection, preserving every predecessor domain.
do $export_predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid='private.account_lifecycle_export_additional_domains(uuid)'::regprocedure)
    is distinct from 'e25ca322fcbcfa4350688e735d127148' then
    raise exception 'unreviewed organizing export predecessor' using errcode='55000';
  end if;
end;
$export_predecessor$;
create or replace function private.account_lifecycle_export_additional_domains(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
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
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;

-- Every entry point and private helper is RPC-only; PUBLIC execute is never an
-- implicit grant. The history table has no writer in database A.
revoke all on function private.coordinator_people_admit(boolean) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_target_allowed(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_list_allowed(uuid) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_admin_allowed(text) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_list_shape(private.coordinator_people_lists,boolean) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_person(private.coordinator_people_current) from public,anon,authenticated,service_role;
revoke all on function private.coordinator_people_minimize_deleted_subject() from public,anon,authenticated,service_role;
revoke all on function private.account_lifecycle_export_coordinator_people_current(uuid) from public,anon,authenticated,service_role;
revoke all on function private.account_lifecycle_export_coordinator_people_history(uuid) from public,anon,authenticated,service_role;
revoke all on function public.save_coordinator_people_setup(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_coordinator_people_setup(jsonb) to authenticated;
revoke all on function public.add_coordinator_people_member(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.add_coordinator_people_member(uuid,uuid) to authenticated;
revoke all on function public.get_coordinator_people_person(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_coordinator_people_person(uuid,uuid) to authenticated;
revoke all on function public.get_coordinator_people_page(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_coordinator_people_page(uuid,jsonb) to authenticated;
revoke all on function public.update_coordinator_people_current(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.update_coordinator_people_current(jsonb) to authenticated;
revoke all on function public.archive_coordinator_people_list(uuid) from public,anon,authenticated,service_role;
grant execute on function public.archive_coordinator_people_list(uuid) to authenticated;
revoke all on function public.list_coordinator_people_lists() from public,anon,authenticated,service_role;
grant execute on function public.list_coordinator_people_lists() to authenticated;
revoke all on function public.get_coordinator_people_setup() from public,anon,authenticated,service_role;
grant execute on function public.get_coordinator_people_setup() to authenticated;
revoke all on function public.get_coordinator_people_history(uuid,uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_coordinator_people_history(uuid,uuid,timestamptz,uuid) to authenticated;

revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_lists
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_lists
for each row execute function private.lock_case_graph_row_keys('{last_setup_actor}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_stages
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_stages
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_current
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_current
for each row execute function private.lock_case_graph_row_keys('{contact_actor},{member_id},{updated_by}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_history
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_history
for each row execute function private.lock_case_graph_row_keys('{actor_id},{member_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.coordinator_people_minimized_totals
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.coordinator_people_minimized_totals
for each row execute function private.lock_case_graph_row_keys('', '');

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash from private.account_lifecycle_trigger_surface() s
where (s.schema_name='private' and s.table_name like 'coordinator_people_%')
  or (s.schema_name='auth' and s.table_name='users' and s.object_name='coordinator_people_before_account_delete')
  or (s.kind='function' and s.schema_name='private' and (s.object_name like 'coordinator_people_%'
    or s.object_name like 'account_lifecycle_export_coordinator_people_%' or s.object_name like 'account_lifecycle_export_additional_domains(%'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

-- Admit the exact organizing events while preserving the reviewed predecessor taxonomy.
do $coordinator_audit_events$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_expr(c.conbin,c.conrelid))
      from pg_catalog.pg_constraint c where c.conrelid='public.organization_audit_events'::regclass
        and c.conname='organization_audit_events_event_type_check' and c.contype='c')
      is distinct from '48801592a1aab0dd8db350d7c541e8ae' then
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
      'coordinator_people.list_archived'
    ));
end;
$coordinator_audit_events$;

notify pgrst,'reload schema';
commit;
