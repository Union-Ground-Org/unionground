-- Pulse reads shared case graph admission.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('private.pulse_release_safe(uuid,jsonb,text)', 'aebd29179481ad9054460acc6bd21aca'),
    ('private.pulse_release_safe(uuid,jsonb)', '15b5c63e0cab25dc5fe9a1c1bca33052'),
    ('public.get_pulse_open_overdue(text)', '93b9026543a40d2bb477bab3a2fb1879'),
    ('public.get_pulse_resolution_rate(text)', 'd3103136b38f371999702b49f9c94360'),
    ('public.get_pulse_days_to_resolve(text)', 'd537d42d02ccf7c2670f97d6e9f1ce76'),
    ('public.get_pulse_casework(text)', 'b62126e32c5b941870532ddd0025c795'),
    ('public.get_pulse_notice_reach()', 'aec11d02a7b8b565101784d196cff992'),
    ('public.get_pulse_meeting_poll(uuid)', 'aa8f5c09ce0b9a47e5f25f2d1177d5af'),
    ('public.get_pulse_meeting_turnout(text,text)', '8d93f220eeaf274a08d884d892d3c7a5'),
    ('public.get_pulse_member_actions(text,text)', 'cfdcfeffa35e09357237e8b3b1fc9ed3'),
    ('public.get_pulse_weekly_activity(text,text)', '84c645a23c676a61528d83732d7ae129'),
    ('private.lock_case_graph_statement()', 'a7bdfaba8f2c3ac39fe9ed372cb35aee'),
    ('private.lock_case_graph_row_keys()', 'f9bab038a32874ce60dd4e38c30289a5')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- private.pulse_release_safe(uuid,jsonb,text): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function private.pulse_release_safe(p_org uuid, p_groups jsonb, p_scope text)
returns boolean language plpgsql security definer set search_path = '' as $function$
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
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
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

-- private.pulse_release_safe(uuid,jsonb): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function private.pulse_release_safe(p_org uuid, p_groups jsonb)
returns boolean language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
  return private.pulse_release_safe(p_org, p_groups, '');
end;
$function$;

-- public.get_pulse_open_overdue(text): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_open_overdue(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  month_start date := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  open_people jsonb; overdue_people jsonb; resolved_people jsonb;
  safe boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One set of distinct owners per figure; each figure is its set's size.
  select coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open and r.overdue), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.trusted and r.resolved_on >= month_start), '[]'::jsonb)
  into open_people, overdue_people, resolved_people
  from private.pulse_casework_rows(org, chapter) r;
  safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_people, overdue_people, resolved_people),
    'open-overdue:' || pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date::text);  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  return pg_catalog.jsonb_build_object(
    'state', case when not safe then 'withheld'
      when pg_catalog.jsonb_array_length(open_people) = 0 and pg_catalog.jsonb_array_length(resolved_people) = 0 then 'no_eligible_records' else 'ready' end,
    'counts', 'members',
    'open', case when safe then pg_catalog.jsonb_array_length(open_people) end,
    'overdue', case when safe then pg_catalog.jsonb_array_length(overdue_people) end,
    'resolvedThisMonth', case when safe then pg_catalog.jsonb_array_length(resolved_people) end,
    'monthStart', month_start,
    'inReview', pg_catalog.jsonb_build_object('state','unavailable','reason','no_review_stage_mapping'));
end;
end;
$function$;

-- public.get_pulse_resolution_rate(text): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_resolution_rate(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  due_people jsonb; ontime_people jsonb; cohort bigint; resolved bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(m.person), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.person) filter (where m.on_time), '[]'::jsonb),
      pg_catalog.count(*), pg_catalog.count(*) filter (where m.on_time)
    into due_people, ontime_people, cohort, resolved
    from (
      select s.person::text as person,
        pg_catalog.bool_and(s.resolved_on is not null and s.resolved_on <= s.intake_on + 60) as on_time
      from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
      where s.trusted and s.intake_on + 60 >= week_start and s.intake_on + 60 < week_start + 7
      group by s.person
    ) m;
    if cohort = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_people, ontime_people), 'resolution-rate:' || week_start::text); end if;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cohort = 0 then 'no_eligible_records' else 'ready' end,
      'cohort', case when safe and cohort > 0 then cohort end,
      'resolved', case when safe and cohort > 0 then resolved end,
      'percentage', case when safe and cohort > 0 then pg_catalog.round(100.0 * resolved / cohort, 1) end));
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_days_to_resolve(text): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  quick jsonb; middle jsonb; slow jsonb; cases bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on < 30), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on between 30 and 60), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on > 60), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
    where s.trusted and not s.is_open and s.resolved_on >= week_start and s.resolved_on < week_start + 7;
    if cases = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text); end if;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cases = 0 then 'no_eligible_records' else 'ready' end,
      'under30', case when safe and cases > 0 then pg_catalog.jsonb_array_length(quick) end,
      'from30to60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(middle) end,
      'over60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(slow) end));
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_casework(text): from 20261206094000_pulse_casework_members_not_cases.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_casework(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  opened_people jsonb; resolved_people jsonb;
  cohort_people jsonb; finished_people jsonb; active_people jsonb; closed_people jsonb;
  safe boolean; every_week boolean := true; status_safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= week_start and s.intake_on < week_start + 7), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= week_start and s.resolved_on < week_start + 7), '[]'::jsonb)
    into opened_people, resolved_people
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date) where s.trusted;
    safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(opened_people, resolved_people), 'casework:' || week_start::text);
    every_week := every_week and safe;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when safe then 'ready' else 'withheld' end,
      'opened', case when safe then pg_catalog.jsonb_array_length(opened_people) end,
      'resolved', case when safe then pg_catalog.jsonb_array_length(resolved_people) end));
  end loop;
  select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= this_week - 56 and s.resolved_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and s.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and not s.is_open), '[]'::jsonb)
  into cohort_people, finished_people, active_people, closed_people
  from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
  where s.trusted;
  status_safe := false;
  if every_week then status_safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(cohort_people, finished_people, active_people, closed_people),
    'casework-status:' || this_week::text); end if;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks,
    'status', pg_catalog.jsonb_build_object(
      'state', case when not status_safe then 'withheld'
        when pg_catalog.jsonb_array_length(cohort_people) = 0 and pg_catalog.jsonb_array_length(finished_people) = 0 then 'no_eligible_records' else 'ready' end,
      'cohortStart', this_week - 56,
      'opened', case when status_safe then pg_catalog.jsonb_array_length(cohort_people) end,
      'resolvedInWeeks', case when status_safe then pg_catalog.jsonb_array_length(finished_people) end,
      'open', case when status_safe then pg_catalog.jsonb_array_length(active_people) end,
      'resolved', case when status_safe then pg_catalog.jsonb_array_length(closed_people) end),
    'tags', pg_catalog.jsonb_build_object('state','unavailable','reason','no_approved_taxonomy'));
end;
end;
$function$;

-- public.get_pulse_notice_reach(): from 20261121035100_pulse_notice_poll_reads.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_notice_reach()
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid:=(select auth.uid());
  org uuid:=private.current_member_organization();
  chapter text:=private.current_member_chapter();
  notice public.member_broadcasts;
  groups jsonb:='[]'::jsonb;
  rows jsonb:='[]'::jsonb;
  audience jsonb;
  readers jsonb;
  unread jsonb;
  safe boolean;
begin
  if caller is null or not private.mfa_satisfied() or not private.is_organization_member(org)
    or not private.organization_is_union(org)
    or not exists(select 1 from pg_catalog.jsonb_array_elements(public.pulse_ready_chart_options()) o where o->>'key'='ready:notice-reach') then
    return pg_catalog.jsonb_build_object('state','unavailable','notices','[]'::jsonb);
  end if;
  for notice in select b.* from public.member_broadcasts b
    where b.created_by=caller and b.organization_id=org and b.retracted_at is null
      and ((b.audience_scope='chapter' and b.chapter_id=chapter and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id))
        or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))
    order by b.published_at desc,b.id desc limit 3 loop
    select coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id),'[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id) filter(where r.user_id is not null),'[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.user_id::text order by m.user_id) filter(where r.user_id is null),'[]'::jsonb)
    into audience,readers,unread
    from public.organization_memberships m
    left join public.member_broadcast_receipts r on r.broadcast_id=notice.id and r.user_id=m.user_id
    where m.organization_id=org and m.status='active' and private.member_scoped_notice_in_audience(m.user_id,notice);
    groups:=groups||pg_catalog.jsonb_build_array(audience,readers,unread);
    rows:=rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',notice.id,'title',notice.title,'publishedAt',notice.published_at,
      'audience',pg_catalog.jsonb_array_length(audience),'read',pg_catalog.jsonb_array_length(readers),'unread',pg_catalog.jsonb_array_length(unread)));
  end loop;
  if pg_catalog.jsonb_array_length(rows)=0 then return pg_catalog.jsonb_build_object('state','missing','notices',rows); end if;
  safe:=private.pulse_release_safe(org,groups);
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r->'id','title',r->'title','publishedAt',r->'publishedAt',
    'state',case when not safe then 'withheld' when (r->>'audience')::integer=0 then 'no_eligible_records' else 'ready' end,
    'audience',case when safe then r->'audience' end,'read',case when safe then r->'read' end,'unread',case when safe then r->'unread' end,
    'percentage',case when safe and (r->>'audience')::integer>0 then pg_catalog.round(100.0*(r->>'read')::numeric/(r->>'audience')::numeric,2) end) order by n)
    into rows from pg_catalog.jsonb_array_elements(rows) with ordinality as x(r,n);
  return pg_catalog.jsonb_build_object('state',case when safe then 'ready' else 'withheld' end,'notices',rows);
end;
end;
$function$;

-- public.get_pulse_meeting_poll(uuid): from 20261121035100_pulse_notice_poll_reads.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_meeting_poll(p_poll_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid:=(select auth.uid());
  org uuid:=private.current_member_organization();
  chapter text:=private.current_member_chapter();
  poll public.chapter_channel_polls;
  groups jsonb;
  options jsonb;
  mine uuid;
  safe boolean;
  total integer;
begin
  if caller is null or not private.mfa_satisfied() or not private.is_organization_member(org) then
    return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  select p.* into poll from public.chapter_channel_polls p join public.chapter_spaces s on s.id=p.space_id
    join public.chapters c on c.id=p.chapter_id and c.organization_id=org
    where p.chapter_id=chapter and s.archived_at is null and private.can_read_chapter_space(s)
      and ((p_poll_id is not null and p.id=p_poll_id) or (p_poll_id is null and (p.closes_at is null or p.closes_at>pg_catalog.now())))
    order by p.created_at desc,p.id desc limit 1;
  if poll.id is null then
    -- Explicit foreign, inaccessible and missing IDs have identical responses.
    return pg_catalog.jsonb_build_object('state',case when p_poll_id is null then 'missing' else 'unavailable' end); end if;
  select v.option_id into mine from public.chapter_channel_poll_votes v where v.poll_id=poll.id and v.user_id=caller;
  select coalesce(pg_catalog.jsonb_agg(cell.people order by cell.position,cell.id),'[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',cell.id,'label',cell.label,'position',cell.position,'votes',pg_catalog.jsonb_array_length(cell.people)) order by cell.position,cell.id),'[]'::jsonb)
  into groups,options from (
    select o.id,o.label,o.position,coalesce(pg_catalog.jsonb_agg(v.user_id::text order by v.user_id) filter(where v.user_id is not null),'[]'::jsonb) people
    from public.chapter_channel_poll_options o left join public.chapter_channel_poll_votes v on v.poll_id=o.poll_id and v.option_id=o.id
    where o.poll_id=poll.id group by o.id,o.label,o.position
  ) cell;
  select coalesce(pg_catalog.sum(pg_catalog.jsonb_array_length(g)),0)::integer into total from pg_catalog.jsonb_array_elements(groups) g;
  -- Never relay the existing un-floored tally, including its platform branch.
  safe:=not private.chapter_belongs_to_platform(poll.chapter_id) and pg_catalog.jsonb_array_length(options)>=2;
  if safe then safe:=private.pulse_release_safe(org,groups); end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o->'id','label',o->'label','position',o->'position',
    'votes',case when safe then o->'votes' end,'percentage',case when safe and total>0 then pg_catalog.round(100.0*(o->>'votes')::numeric/total,2) end) order by n),'[]'::jsonb)
    into options from pg_catalog.jsonb_array_elements(options) with ordinality as x(o,n);
  return pg_catalog.jsonb_build_object('state',case when not safe then 'withheld' when total=0 then 'no_eligible_records' else 'ready' end,
    'label',case when p_poll_id is null then 'Live chapter poll' else 'Meeting night poll' end,
    'pollId',poll.id,'question',poll.question,'closesAt',poll.closes_at,'mine',mine,'options',options,'total',case when safe then total end);
end;
end;
$function$;

-- public.get_pulse_meeting_turnout(text,text): from 20261206001000_pulse_meeting_turnout.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_meeting_turnout(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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

-- public.get_pulse_member_actions(text,text): from 20261203110735_pulse_monthly_member_actions.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_member_actions(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  -- Take the case graph's shared read admission before any declaration initializers,
  -- scope lookups, source reads or writes to the month and privacy state.
  perform private.lock_case_graph_read();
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

-- public.get_pulse_weekly_activity(text,text): from 20261205231314_pulse_weekly_conversation_activity.sql; only the gate line (and its comment) changes.
create or replace function public.get_pulse_weekly_activity(p_chapter_id text,p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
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

-- private.lock_case_graph_statement(): from 20261021020656_concurrent_telemetry_lifecycle_admission.sql; one exemption block is added after the audit one.
CREATE OR REPLACE FUNCTION private.lock_case_graph_statement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks')))
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  if tg_table_schema='public' and (
      (tg_op='INSERT' and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts'))
      or (tg_op='UPDATE' and tg_table_name='organization_page_views'))
      and private.lifecycle_telemetry_admitted() then
    return null;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  return null;
end;
$function$;

-- private.lock_case_graph_row_keys(): from 20261028201252_row_key_gate_brace_argument_locks.sql; one exemption block is added after the audit one.
CREATE OR REPLACE FUNCTION private.lock_case_graph_row_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare auth_ids uuid[]; case_ids uuid[]; row_data jsonb; column_name text; key_count integer; locks_taken text;
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks')))
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE')
      and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts')
      and private.lifecycle_telemetry_admitted() then
    row_data := pg_catalog.to_jsonb(new);
    if tg_op='INSERT' and tg_table_name='organization_engagement_events'
        and row_data->>'event_type'='page_view' and row_data->>'user_id'=auth.uid()::text
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_op='INSERT' and tg_table_name='organization_failed_login_attempts'
        and (select auth.role())='service_role' and row_data->>'member_user_id' is not null
        and row_data->>'status'='open' and row_data->>'reviewed_by' is null
        and row_data->>'reviewed_at' is null and row_data->>'disposition_note' is null
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_table_name='organization_page_views' and auth.uid() is not null then
      if tg_op='INSERT' and (row_data->>'view_count')::bigint=1 then return new; end if;
      if tg_op='UPDATE' and (row_data-'view_count') is not distinct from (pg_catalog.to_jsonb(old)-'view_count')
          and (row_data->>'view_count')::bigint=(pg_catalog.to_jsonb(old)->>'view_count')::bigint+1 then return new; end if;
    end if;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  auth_ids := array[]::uuid[];
  case_ids := array[]::uuid[];
  for row_data in select value from pg_catalog.jsonb_array_elements(
    pg_catalog.jsonb_build_array(case when tg_op <> 'INSERT' then pg_catalog.to_jsonb(old) end,
      case when tg_op <> 'DELETE' then pg_catalog.to_jsonb(new) end)) loop
    -- An argument lists bare columns ('user_id') or catalogue foreign-key
    -- column lists ('{created_by},{case_id,organization_id,chapter_id}'). A
    -- braced list names the column that references the parent's id first.
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[0], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      auth_ids := pg_catalog.array_append(auth_ids, (row_data ->> column_name)::uuid);
    end loop;
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[1], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      case_ids := pg_catalog.array_append(case_ids, (row_data ->> column_name)::uuid);
    end loop;
  end loop;
  auth_ids := array(select distinct id from pg_catalog.unnest(auth_ids) id where id is not null);
  case_ids := array(select distinct id from pg_catalog.unnest(case_ids) id where id is not null);
  key_count := pg_catalog.cardinality(auth_ids) + pg_catalog.cardinality(case_ids);
  -- At most 256 row-key acquisitions per transaction. Every key is taken under
  -- the exclusive (509, 700) graph lock held above until commit, so past the
  -- budget a bulk statement stays serialized and only stops adding lock-table
  -- entries. A malformed or negative counter spends the budget.
  locks_taken := coalesce(pg_catalog.current_setting('private.case_graph_row_key_locks', true), '');
  if locks_taken = '' then locks_taken := '0'; end if;
  if key_count > 0 and locks_taken ~ '^[0-9]{1,6}$' and locks_taken::integer + key_count <= 256 then
    perform private.lock_case_graph(auth_ids, case_ids);
    perform pg_catalog.set_config('private.case_graph_row_key_locks', (locks_taken::integer + key_count)::text, true);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

-- Refresh only the reviewed hashes of the functions changed here; trigger
-- definitions and every other reviewed body are unchanged.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='private' and pg_catalog.split_part(object_name,'(',1) in
    ('lock_case_graph_statement','lock_case_graph_row_keys','pulse_release_safe'))
  or (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('get_pulse_open_overdue','get_pulse_resolution_rate','get_pulse_days_to_resolve','get_pulse_casework',
     'get_pulse_notice_reach','get_pulse_meeting_poll','get_pulse_meeting_turnout',
     'get_pulse_member_actions','get_pulse_weekly_activity')))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;
