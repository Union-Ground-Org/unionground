-- Coordinator kpis change guard.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('public.get_coordinator_kpis()', '7be0eed76524b21b6f7a72304b4dad65'),
      ('public.get_compass_staff_data_context(text[])', 'f1f715494158a1ca252d7d4c2e0bf6b2'),
      ('private.pulse_release_safe(uuid,jsonb,text)', '451f64dda0e1260e72c246d226b30c81'),
      ('private.organization_limit(uuid,text)', '951edfe3a6dcbde5eb3755d715365e4d'),
      ('private.group_time_zone(uuid,text,uuid)', '6ff98afe7f975eb91bb4782dc8e52704'),
      ('private.local_day(text,timestamp with time zone)', 'afc71dbface7294d486c13426a178206'),
      ('private.current_member_organization()', '9a06766b8d950d021194ff4036486894'),
      ('private.current_member_chapter()', '595e2964be2b09a287b4a051789808bb'),
      ('private.lock_case_graph_read()', 'deb6a731eed8a9210ba16284f58cc057')
    ) as pins(signature, digest)
  loop
    if pg_catalog.to_regprocedure(pin.signature) is null
      or pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from 'b13b705d5ed85b7cffc4ccb2c0fafdcb' then
    raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check' using errcode = '55000';
  end if;
  -- None of the three re-emitted functions carries a setting beyond its
  -- search_path; keep it that way.
  if exists (select 1 from pg_catalog.pg_proc p
      where p.oid in ('public.get_coordinator_kpis()'::pg_catalog.regprocedure,
        'public.get_compass_staff_data_context(text[])'::pg_catalog.regprocedure,
        'private.pulse_release_safe(uuid,jsonb,text)'::pg_catalog.regprocedure)
        and p.proconfig is distinct from array['search_path=""']) then
    raise exception 'unreviewed predecessor settings' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Partition D: the partitions table and the guard accept one more scope,
-- desk-coordinator-resolved-now:<Monday>. Every other byte of the check and
-- of the guard is the latest definition (20261211041500).
alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  check (scope = '' or scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-coordinator-resolved-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$');
comment on table private.pulse_release_partitions is '#8927, #12669, #13252, #13932: RPC-only privacy comparison state. Scope '''' is the organization-wide partition every Pulse chart but Casework uses; a Casework read keeps one partition per chart and week (scope chart:YYYY-MM-DD); a staff desk trend keeps one per desk and figure and, for a figure counted at an instant, per end day (desk-<desk>-<figure>-at:YYYY-MM-DD) or current week (desk-<desk>-<figure>-now:<Monday>), else per unit and period (desk-<desk>-<figure>-<unit>:YYYY-MM-DD); get_coordinator_kpis keeps the Coordinator figures counted now in the same current-week partitions, and its count of every resolved case in desk-coordinator-resolved-now:<Monday>. Salted per row, unlinkable outside this table; no account UUIDs, raw votes, source identifiers or figures. All nonempty Boolean atoms must meet the current floor. Never prune or reset a partition: doing so would forget previously disclosed intersections.';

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
  -- A staff desk trend names its desk and figure, then at:<end day> or
  -- now:<Monday> for a figure counted at an instant, or <unit>:<first day>
  -- for one counted within a period, in the group's zone (#13252).
  -- get_coordinator_kpis' resolved, every resolved case counted now, is
  -- desk-coordinator-resolved-now:<Monday> (#13932).
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-coordinator-resolved-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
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
revoke all on function private.pulse_release_safe(uuid,jsonb,text) from public,anon,authenticated,service_role;

-- public.get_coordinator_kpis(): from 20261211050000_coordinator_kpis_floor.sql.
CREATE OR REPLACE FUNCTION public.get_coordinator_kpis()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  open_cases integer;
  due_week integer;
  in_arb integer;
  resolved_cases integer;
  open_ids jsonb;
  due_ids jsonb;
  arb_ids jsonb;
  resolved_ids jsonb;
  org uuid;
  group_chapter text;
  week_key text;
  by_step jsonb;
  by_article jsonb;
  floor_size integer;
begin
  if caller is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(private.current_member_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Caller-only and chapter/organization authority is projected once.
  with coordinator_members as materialized (
    select private.staff_visible_member_ids('coordinator') as id
  ),
  active_grants as materialized (
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null
  ),
  union_organizations as materialized (
    select o.id from public.organizations o
    where private.organization_is_union(o.id)
  ),
  tenant as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.organization_id in (select id from union_organizations)
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
      )
  ),
  -- The canonical exceptional path only depends on this caller-wide fact,
  -- the chapter-wide unassigned status, and the row's own identity mark.
  actor_scope as materialized (
    select exists (
      select 1
      from private.steward_assignment_scopes(caller, null) scope
      where scope.user_id = caller and not scope.legacy_chapter_coverage
    ) as has_scoped_assignment
  ),
  chapter_scope as materialized (
    select chapters.chapter_id,
      private.actor_has_chapter_staff_role(caller, chapters.chapter_id) as staff,
      private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward,
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller
          or t.user_id in (select id from coordinator_members) or organization_scope.oversight)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.oversight or t.id in (select case_id from active_grants))) as direct_access
    from tenant t
    join chapter_scope on chapter_scope.chapter_id = t.chapter_id
    join organization_scope on organization_scope.organization_id = t.organization_id
  ),
  base as materialized (
    select t.id, t.status, t.step, t.articles, t.deadline, t.time_zone
    from access t
    where case
      when t.unassigned_steward is false
        and not (select has_scoped_assignment from actor_scope)
        -- Look up this case's primary key instead of scanning marks from other chapters.
        and (select privacy.case_id from private.case_identity_privacy privacy where privacy.case_id = t.id) is null
        then (t.case_row).learning_undone_at is null
      else private.case_scope_and_identity_allowed(t.case_row)
    end
      and case when t.direct_access then true else (
        t.organization_id = (select private.current_member_organization())
        and (
          (private.actor_role_covers_member(caller, t.chapter_id, 'coordinator', t.user_id, true)
            and (not t.is_restricted or t.coordinator_user_id = caller
              or t.id in (select case_id from active_grants)))
          or (t.user_id <> caller and not t.is_restricted and t.steward_grievances
            and private.chapter_grievance_steward_scope(t.chapter_id, t.user_id))
        )
      ) end
  )
  select
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and b.deadline is not null
      and b.deadline between private.local_day(b.time_zone, pg_catalog.now()) and private.local_day(b.time_zone, pg_catalog.now()) + 6), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and (b.step ~* 'arb' or b.step = 'Step 4')), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'resolved'), '[]'::jsonb),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('step', s.step, 'count', s.n) order by s.n desc, s.step), '[]'::jsonb)
     from (
       select step, pg_catalog.count(*) as n
       from base
       where status = 'active'
       group by step
     ) s),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('articles', a.articles, 'count', a.n) order by a.n desc, a.articles), '[]'::jsonb)
     from (
       select articles, pg_catalog.count(*) as n
       from base
       where status = 'active' and articles <> ''
       group by articles
     ) a)
  into open_ids, due_ids, arb_ids, resolved_ids, by_step, by_article
  from base b;

  -- #13913: a count under the organization's small-group floor is not
  -- released (null, never 0); the rate only when both of its counts are.
  floor_size := private.organization_limit(private.current_member_organization(), 'limits.analytics.anonymity_floor');
  -- #13932: a count at or over the floor is released only when the
  -- partition-D guard (private.pulse_release_safe) accepts its set of case ids
  -- in the partition the Coordinator desk trends key the same figure counted
  -- now by (desk-coordinator-<figure>-now:<Monday of this week in the group's
  -- zone>), so the header, tiles, Dashboards tab and the trends release or
  -- withhold one figure together and a one-person change (26, then 27) is
  -- withheld in both. Resolved here counts every resolved case, not those
  -- resolved in a period, so it keeps its own partition in that family
  -- (desk-coordinator-resolved-now). Without a known organization the key is
  -- null and the guard refuses.
  org := private.current_member_organization();
  group_chapter := private.current_member_chapter();
  if org is not null and exists (select 1 from public.organizations o where o.id = org) then
    if group_chapter is not null and not exists (
      select 1 from public.chapters chapter where chapter.id = group_chapter and chapter.organization_id = org
    ) then
      group_chapter := null;
    end if;
    week_key := 'now:' || pg_catalog.date_trunc('week',
      private.local_day(private.group_time_zone(org, group_chapter), pg_catalog.now())::timestamp)::date::text;
  end if;
  open_cases := pg_catalog.jsonb_array_length(open_ids);
  if open_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_ids), 'desk-coordinator-openCases-' || week_key) then
    open_cases := null;
  end if;
  due_week := pg_catalog.jsonb_array_length(due_ids);
  if due_week < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_ids), 'desk-coordinator-dueThisWeek-' || week_key) then
    due_week := null;
  end if;
  in_arb := pg_catalog.jsonb_array_length(arb_ids);
  if in_arb < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(arb_ids), 'desk-coordinator-inArbitration-' || week_key) then
    in_arb := null;
  end if;
  resolved_cases := pg_catalog.jsonb_array_length(resolved_ids);
  if resolved_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(resolved_ids), 'desk-coordinator-resolved-' || week_key) then
    resolved_cases := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'openCases', open_cases,
    'dueThisWeek', due_week,
    'inArbitration', in_arb,
    'resolved', resolved_cases,
    'resolutionRate', case when open_cases is null or resolved_cases is null
        or open_cases + resolved_cases = 0 then null
      else pg_catalog.round(100.0 * resolved_cases / (open_cases + resolved_cases)) end,
    'floor', floor_size,
    'byStep', by_step,
    'byArticle', by_article);
end;
end;
$function$;

-- The predecessor's grants, exactly: signed-in callers only.
revoke all on function public.get_coordinator_kpis() from public, anon, authenticated, service_role;
grant execute on function public.get_coordinator_kpis() to authenticated;

-- public.get_compass_staff_data_context(text[]): from 20261206104160_compass_reads_shared_case_graph_admission.sql.
create or replace function public.get_compass_staff_data_context(p_topics text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  chapter text;
  topics text[];
  data jsonb;
  part jsonb;
  tally jsonb;
  snapshot jsonb;
  snapshot_read boolean;
  floor_size integer;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  -- The Compass organization: the quota organization the dispatch gate binds.
  org := private.member_organization_for(caller);
  chapter := private.current_member_chapter();
  if org is null
     or not (
       private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       or private.actor_has_chapter_staff_role(caller, chapter)
     ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.staff_data_answers') then
    raise exception 'staff data answers are turned off' using errcode = '55000';
  end if;
  data := '{}'::jsonb;
  snapshot_read := false;

  select coalesce(pg_catalog.array_agg(distinct topic order by topic), array[]::text[]) into topics
  from pg_catalog.unnest(coalesce(p_topics, array[]::text[])) topic;
  if pg_catalog.cardinality(topics) not between 1 and 5
     or not topics <@ array['caseload', 'outcomes', 'membership', 'health', 'bargaining'] then
    raise exception 'topics invalid' using errcode = '22023';
  end if;

  if 'caseload' = any(topics) then
    begin
      perform private.casework_dashboard_require_staff();
      select pg_catalog.jsonb_build_object(
        'openByStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', s.step, 'cases', s.case_count) order by s.case_count desc, s.step), '[]'::jsonb)
          from public.casework_dashboard_open_cases_by_step() s),
        'overdue', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'kind', o.kind, 'deadlines', o.deadline_count, 'cases', o.case_count,
            'oldestDaysOverdue', o.oldest_days_overdue
          ) order by o.kind), '[]'::jsonb)
          from private.casework_dashboard_next_overdue() o),
        'dueSoon', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'daysOut', d.days_out, 'deadlines', d.deadline_count, 'cases', d.case_count) order by d.days_out), '[]'::jsonb)
          from public.casework_dashboard_deadlines_due_soon() d),
        'medianDaysPerStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', m.step, 'medianDays', m.median_days, 'transitions', m.transition_count) order by m.step), '[]'::jsonb)
          from public.casework_dashboard_median_days_per_step() m)
      ) into part;
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('caseload', part);
  end if;

  if 'outcomes' = any(topics) then
    begin
      part := public.get_coordinator_kpis();
      part := pg_catalog.jsonb_build_object(
        'openCases', part -> 'openCases', 'resolved', part -> 'resolved',
        'resolutionRate', part -> 'resolutionRate', 'inArbitration', part -> 'inArbitration',
        'byStep', part -> 'byStep', 'byArticle', part -> 'byArticle');
      -- Recorded outcomes under get_coordinator_kpis' own two bounds (tenant:
      -- the caller's organization and chapter, or a case the caller holds an
      -- active grant for while staff_can_see_user admits them (20261022171901,
      -- #5748); visibility:
      -- private.casework_staff_can_access per case), reached only after that
      -- coordinator-only call succeeded. The bucket is the closed outcome
      -- vocabulary, never the summary. #13932: every outcome of that
      -- vocabulary is named, and a tally under the organization's small-group
      -- floor (never under 25; zero included) is null, never 1 or 0, as the
      -- counts passed through above are; the payload names the floor.
      floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');
      select pg_catalog.jsonb_object_agg(vocabulary.outcome,
          case when coalesce(counted.total, 0) < floor_size then null else coalesce(counted.total, 0) end)
        into tally
      from pg_catalog.unnest(array['upheld', 'settled', 'withdrawn', 'denied', 'other']) as vocabulary(outcome)
      left join (
        select outcome_row.outcome, pg_catalog.count(*) as total
        from public.member_case_outcomes outcome_row
        join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) case_row on case_row.id = outcome_row.case_id
        where (
            (case_row.organization_id = org and case_row.chapter_id = chapter)
            or (
              case_row.id in (
                select g.case_id
                from public.casework_access_grants g
                where g.grantee_user_id = (select auth.uid())
                  and g.revoked_at is null
              )
              and public.staff_can_see_user(case_row.user_id, 'coordinator')
            )
          )
          and private.casework_staff_can_read(case_row.id)
          and not private.organization_is_platform(case_row.organization_id)
        group by outcome_row.outcome
      ) counted on counted.outcome = vocabulary.outcome;
      part := part || pg_catalog.jsonb_build_object('byOutcome', tally, 'floor', floor_size);
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('outcomes', part);
  end if;

  if 'membership' = any(topics) or 'health' = any(topics) then
    begin
      snapshot := public.get_organization_analytics_snapshot();
      snapshot_read := (snapshot ->> 'organizationId')::uuid is not distinct from org;
    exception when others then
      snapshot_read := false;
    end;
  end if;

  if 'membership' = any(topics) then
    data := data || pg_catalog.jsonb_build_object('membership', case when snapshot_read then
      pg_catalog.jsonb_build_object(
        'privacyThreshold', snapshot -> 'privacyThreshold',
        'chapters', snapshot -> 'chapters',
        'usageWindows', snapshot -> 'usageWindows')
      else pg_catalog.jsonb_build_object('unavailable', true) end);
  end if;

  if 'health' = any(topics) then
    begin
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', item ->> 'chapterId', 'label', item ->> 'chapterName',
          'memberCount', item -> 'memberCount', 'score', item -> 'score',
          'drivers', item -> 'drivers',
          'trend', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'measuredOn', point ->> 'measuredOn', 'score', point -> 'score')), '[]'::jsonb)
            from pg_catalog.jsonb_array_elements(coalesce(item -> 'trend', '[]'::jsonb)) point)
        )), '[]'::jsonb) into part
      from pg_catalog.jsonb_array_elements(coalesce(public.get_chapter_health_portfolio(), '[]'::jsonb)) item
      join public.chapters chapter on chapter.id = item ->> 'chapterId' and chapter.organization_id = org;
    exception when insufficient_privilege then
      part := null;
    end;
    data := data || pg_catalog.jsonb_build_object('health', pg_catalog.jsonb_build_object(
      'privacyThreshold', case when snapshot_read then snapshot -> 'privacyThreshold' else null end,
      'chapters', coalesce(part, '[]'::jsonb),
      'series', case when snapshot_read then snapshot -> 'series' else '[]'::jsonb end,
      'chapterLabels', case when snapshot_read then (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', chapter_row ->> 'id', 'label', chapter_row ->> 'label')), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(coalesce(snapshot -> 'chapters', '[]'::jsonb)) chapter_row
      ) else '[]'::jsonb end,
      'engagementCounts', case when snapshot_read then snapshot -> 'engagementCounts' else '[]'::jsonb end,
      'unavailable', part is null and not snapshot_read));
  end if;

  if 'bargaining' = any(topics) then
    -- Status counts over the workspaces the caller could read: the
    -- casework_bargaining_*_staff policy predicate (chapter staff of the
    -- workspace's chapter), applied explicitly. Titles and bodies are never read.
    select pg_catalog.jsonb_build_object(
      'workspacesByStatus', coalesce((
        select pg_catalog.jsonb_object_agg(counted.status, counted.total)
        from (
          select workspace.status, pg_catalog.count(*) as total
          from public.casework_bargaining_workspaces workspace
          where workspace.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by workspace.status
        ) counted), '{}'::jsonb),
      'proposalsBySideAndStatus', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'side', counted.side, 'status', counted.status, 'proposals', counted.total)
          order by counted.side, counted.status)
        from (
          select proposal.side, proposal.status, pg_catalog.count(*) as total
          from public.casework_bargaining_proposals proposal
          join public.casework_bargaining_workspaces workspace
            on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
          where proposal.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by proposal.side, proposal.status
        ) counted), '[]'::jsonb),
      'responsesDueWithin7Days', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at >= pg_catalog.now()
          and proposal.response_due_at < pg_catalog.now() + interval '7 days'),
      'responsesOverdue', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at < pg_catalog.now())
    ) into part;
    data := data || pg_catalog.jsonb_build_object('bargaining', part);
  end if;

  return pg_catalog.jsonb_build_object('organization_id', org, 'topics', pg_catalog.to_jsonb(topics), 'data', data);
end;
end;
$function$;

revoke all on function public.get_compass_staff_data_context(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_compass_staff_data_context(text[]) to authenticated;

-- Refresh only the reviewed hashes of the functions changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in ('get_coordinator_kpis','get_compass_staff_data_context'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) = 'pulse_release_safe'))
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
