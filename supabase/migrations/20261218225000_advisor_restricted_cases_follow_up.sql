-- Advisor restricted cases follow up.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.pulse_release_safe(uuid,jsonb,text)'::regprocedure)) is distinct from 'f8e3c689f4a53b676dc66ae262317460' then
    raise exception 'unreviewed predecessor: private.pulse_release_safe(uuid,jsonb,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_advisor_desk_trends(text,integer)'::regprocedure)) is distinct from '99c4765efc96400efffdf53444aca490' then
    raise exception 'unreviewed predecessor: public.get_advisor_desk_trends(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)'::regprocedure)) is distinct from 'dd460c3b5189465a459da7b4be5c5a26' then
    raise exception 'unreviewed predecessor: public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from 'a2ab24ad1b37470c332213029c9f45ab' then
    raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check' using errcode = '55000';
  end if;
  if (select p.qual from pg_catalog.pg_policies p
      where p.schemaname = 'public' and p.tablename = 'casework_audit_events'
        and p.policyname = 'casework_audit_events_staff_read') is distinct from
     '(private.has_organization_role(organization_id, ARRAY[''admin''::text, ''vp''::text]) OR (private.has_organization_role(organization_id, ARRAY[''advisor''::text]) AND ((case_id IS NULL) OR (NOT private.member_case_restriction_hides(case_id)))) OR (private.has_organization_role(organization_id, ARRAY[''coordinator''::text]) AND ((case_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = casework_audit_events.case_id))))) OR ((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id)) OR ((case_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows(''casework_audit''::text, (id)::text, chapter_id)))' then
    raise exception 'unreviewed predecessor: policy casework_audit_events_staff_read' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_trigger_review reviewed
      join pg_catalog.pg_proc p on reviewed.schema_name = p.pronamespace::regnamespace::text
       and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
     where reviewed.kind = 'function' and reviewed.table_name = '' and p.oid = any(array[
         'public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)'::regprocedure
       ]::regprocedure[])
       and reviewed.definition_hash is distinct from pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))) then
    raise exception 'stale trigger receipt on a #14811 helper' using errcode = '55000';
  end if;
end;
$predecessor$;

-- Partition D: the partitions table and the guard accept one more scope,
-- desk-advisor-restrictedOpen-now:<Monday>.
alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  CHECK (((scope = ''::text) OR (scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text)));
-- True when an audit or history row of a case deleted with its owner's
-- account (case_id set null) belongs to a restricted case the caller could
-- not open: not its steward or coordinator, not an Admin or VP of its
-- organization, holding no active grant. Definer, so the audit policy can ask
-- it about the retained-case scope the caller cannot read; it answers only
-- that one question and returns no case data. A row with no retained case
-- (an organization-level event) is never hidden by it.
create function private.retained_case_restriction_hides(p_kind text, p_record_id text)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $function$
begin
  return exists (
    select 1
    from private.account_lifecycle_history_scope h
    join private.account_lifecycle_case_scope c on c.case_id = h.case_id
    where h.kind = p_kind and h.record_id = p_record_id and c.is_restricted
      and not coalesce(
        c.steward_user_id = (select auth.uid())
        or c.coordinator_user_id = (select auth.uid())
        or private.has_organization_role(c.organization_id, array['admin','vp'])
        or exists (
          select 1 from pg_catalog.jsonb_to_recordset(c.grants) as g(grantee_user_id uuid, revoked_at timestamptz)
          where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null
        ), false)
  );
end;
$function$;
revoke all on function private.retained_case_restriction_hides(text, text) from public, anon, authenticated, service_role;
grant execute on function private.retained_case_restriction_hides(text, text) to authenticated;

comment on table private.pulse_release_partitions is '#8927, #12669, #13252, #13932: RPC-only privacy comparison state. Scope '''' is the organization-wide partition every Pulse chart but Casework uses; a Casework read keeps one partition per chart and week (scope chart:YYYY-MM-DD); a staff desk trend keeps one per desk and figure and, for a figure counted at an instant, per end day (desk-<desk>-<figure>-at:YYYY-MM-DD) or current week (desk-<desk>-<figure>-now:<Monday>), else per unit and period (desk-<desk>-<figure>-<unit>:YYYY-MM-DD); get_coordinator_kpis keeps the Coordinator figures counted now in the same current-week partitions, and its count of every resolved case in desk-coordinator-resolved-now:<Monday>. Salted per row, unlinkable outside this table; no account UUIDs, raw votes, source identifiers or figures. All nonempty Boolean atoms must meet the current floor. Never prune or reset a partition: doing so would forget previously disclosed intersections. #14811: the Advisor desk''s restricted count keeps desk-advisor-restrictedOpen-now:<Monday>.';

-- private.pulse_release_safe(uuid,jsonb,text): accepts one more partition, desk-advisor-restrictedOpen-now:<Monday>.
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
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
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

-- public.get_advisor_desk_trends(text,integer): restrictedOpen counts only restricted cases the caller cannot open, released past the floor and the guard.
CREATE OR REPLACE FUNCTION public.get_advisor_desk_trends(p_unit text DEFAULT 'month'::text, p_periods integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid := private.current_member_organization();
  zone text;
  floor_size integer;
  mfa_ok boolean := false;
  mobile_org uuid;
  elevated_org uuid;
  chapter_coverage_open boolean := false;
  caller_has_scopes boolean := false;
  staff_chapters text[] := '{}'::text[];
  coordinator_ids uuid[] := '{}'::uuid[];
  case_ids uuid[];
  stewards uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  member_set jsonb; steward_set jsonb; open_set jsonb; resolved_set jsonb;
  restricted_open integer;
  restricted_set jsonb;
  resolved_figure jsonb;
  open_figure jsonb;
begin
  if caller is null or not public.member_has_role(array['advisor', 'admin']) then
    raise exception 'advisor role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter
      and chapter.organization_id is not distinct from caller_org
  ) then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;
  if caller_org is null then
    raise exception 'organization required for desk trends' using errcode = '42501';
  end if;
  mfa_ok := private.mfa_satisfied();
  if not mfa_ok then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(caller_org, caller_chapter);
  floor_size := private.organization_limit(caller_org, 'limits.analytics.anonymity_floor');

  -- Caller-constant half of the staff case read, as the overview computes it.
  mobile_org := private.current_mobile_staff_organization();
  if mobile_org is not null
    and private.has_organization_role(mobile_org, array['advisor', 'admin', 'vp']) then
    elevated_org := mobile_org;
  end if;
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(chapter.id), '{}'::text[])
    into staff_chapters
  from public.chapters chapter
  where private.actor_has_chapter_staff_role(caller, chapter.id);
  select coalesce(pg_catalog.array_agg(visible.id), '{}'::uuid[])
    into coordinator_ids
  from private.staff_visible_member_ids('coordinator') visible(id);
  chapter_coverage_open := coalesce(elevated_org = caller_org, false)
    or private.member_has_chapter_role(caller_chapter, array['advisor','admin']);

  -- The overview's case set, unchanged but for the columns it returns.
  with base as materialized (
    select c.id
    from public.member_cases c
    join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
    where c.organization_id is not distinct from caller_org
      and c.chapter_id = caller_chapter
      and not private.organization_is_platform(c.organization_id)
      and (
        (c.organization_id is null and caller_org is null)
        or (
          c.learning_undone_at is null
          and mfa_ok
          and case
            when c.user_id = caller then true
            when c.organization_id is not null
              and c.chapter_id is not null
              and case
                when c.user_id = caller then true
                when not caller_has_scopes
                  and not exists (
                    select 1 from private.case_identity_privacy privacy
                    where privacy.case_id = c.id
                  )
                  then true
                else private.actor_case_scope_and_identity_allowed(caller, c)
              end
              and case
                when c.chapter_id = any (staff_chapters)
                  and (
                    c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or c.user_id = any (coordinator_ids)
                  )
                  and (
                    not c.is_restricted
                    or c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                when c.organization_id = caller_org
                  and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
                  and (
                    not c.is_restricted
                    or c.coordinator_user_id = caller
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                else false
              end
              then true
            when c.user_id <> caller
              and not c.is_restricted
              and c.organization_id = caller_org
              and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
              and private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
              and private.member_case_row_visible(c)
              then true
            else false
          end
        )
      )
  )
  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;

  -- Today's stewards, exactly as the overview counts them.
  select coalesce(pg_catalog.array_agg(membership.user_id), '{}'::uuid[]) into stewards
  from public.organization_memberships membership
  where membership.organization_id = caller_org and membership.status = 'active'
    and exists (
      select 1 from public.member_chapter_memberships chapter_membership
      where chapter_membership.user_id = membership.user_id
        and chapter_membership.chapter_id = caller_chapter
        and chapter_membership.status = 'active'
    )
    and private.organization_member_roles(membership.user_id, caller_org, caller_chapter) @> '["steward"]'::jsonb;

  with periods as materialized (
    select p.*,
      case when p.is_current then pg_catalog.to_jsonb(stewards) end as steward_ids,
      not p.is_current as steward_unavailable,
      not p.is_current as members_unavailable,
      case when p.is_current then (select coalesce(pg_catalog.jsonb_agg(distinct membership.user_id), '[]'::jsonb)
       from public.member_chapter_memberships membership
       join public.organization_memberships organization_membership
         on organization_membership.user_id = membership.user_id
        and organization_membership.organization_id = caller_org
        and organization_membership.revoked_at is null
       where membership.chapter_id = caller_chapter
         and membership.revoked_at is null
         and (
           membership.user_id = caller
           or chapter_coverage_open
           or membership.user_id in (
             select private.staff_visible_member_ids(readable_role)
             from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
           )
         )) end as member_ids
    from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  )
  select pg_catalog.array_agg(case when p.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || p.end_day::text end order by p.ordinal),
    pg_catalog.array_agg(p_unit || ':' || p.start_day::text order by p.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', p.start_day, 'end', p.end_day) order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.members_unavailable then null else p.member_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.steward_unavailable then null else p.steward_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by p.ordinal)
  into at_keys, unit_keys, periods, member_set, steward_set, open_set, resolved_set
  from periods p
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = p.ordinal;

  scope := 'desk-advisor-%s-';
  open_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'openGrievances'), 'count', 'down', at_keys, open_set, floor_size);
  resolved_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'resolvedGrievances'), 'count', 'up', unit_keys, resolved_set, floor_size);
  -- #14655: restricted cases are counted, never opened, on this desk. #14811:
  -- of the current period's open cases, the restricted ones this caller cannot
  -- open, released only when that set clears the small-group floor and the
  -- partition-D guard in its own partition (desk-advisor-restrictedOpen-now),
  -- and only beside a released open figure; otherwise null.
  if pg_catalog.jsonb_typeof(open_figure -> 'history' -> -1) = 'number' then
    select coalesce(pg_catalog.jsonb_agg(c.id order by c.id), '[]'::jsonb) into restricted_set
    from public.member_cases c
    where c.is_restricted
      and c.id in (select open_id::uuid from pg_catalog.jsonb_array_elements_text(open_set -> -1) open_id)
      and private.member_case_restriction_hides(c.id);
    if pg_catalog.jsonb_array_length(restricted_set) >= floor_size
      and private.pulse_release_safe(caller_org, pg_catalog.jsonb_build_array(restricted_set),
        pg_catalog.format(scope, 'restrictedOpen') || at_keys[pg_catalog.array_length(at_keys, 1)]) then
      restricted_open := pg_catalog.jsonb_array_length(restricted_set);
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'restrictedOpen', restricted_open,
    'figures', pg_catalog.jsonb_build_object(
      'membersCovered', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'membersCovered'), 'count', 'up', at_keys, member_set, floor_size),
      'openGrievances', open_figure,
      'resolvedGrievances', resolved_figure,
      'stewardCount', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'stewardCount'), 'count', 'up', at_keys, steward_set, floor_size),
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;

-- public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid): an Advisor and a Coordinator get no audit rows of a restricted case they may not open, including one deleted with its owner's account.
CREATE OR REPLACE FUNCTION public.list_casework_audit_events(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  if p_kind is not null
     and p_kind <> all (private.casework_audit_event_kinds()) then
    raise exception 'unknown casework audit event kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'casework_audit_events',
          'organizationId', a.organization_id,
          'chapterId', a.chapter_id,
          'kind', a.event_type,
          'caseId', a.case_id,
          'entityId', a.entity_id,
          'actorUserId', a.actor_user_id,
          'createdAt', a.created_at
        ) as item
      from public.casework_audit_events a
      where a.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or a.event_type = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        and (
          private.has_organization_role(a.organization_id, array['admin', 'vp'])
          -- #14655/#14811: an Advisor, and a Coordinator, read audit rows except a
          -- restricted case's they may not open, including one deleted with its
          -- owner's account (case_id null), as casework_audit_events_staff_read does.
          or (
            private.has_organization_role(a.organization_id, array['advisor'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (a.case_id is not null and not private.member_case_restriction_hides(a.case_id))
            )
          )
          or (
            private.has_organization_role(a.organization_id, array['coordinator'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (
                exists (
                  select 1
                  from public.member_cases c
                  where c.id = a.case_id
                    and public.staff_can_see_user(c.user_id, 'coordinator')
                )
                and private.member_case_visible_to_caller(a.case_id)
              )
            )
          )
          or (a.case_id is not null and private.casework_staff_can_read(a.case_id))
        )
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

alter policy casework_audit_events_staff_read on public.casework_audit_events using (private.has_organization_role(organization_id, ARRAY['admin'::text, 'vp'::text]) OR (private.has_organization_role(organization_id, ARRAY['advisor'::text]) AND (((case_id IS NULL) AND (NOT private.retained_case_restriction_hides('casework_audit'::text, (id)::text))) OR ((case_id IS NOT NULL) AND (NOT private.member_case_restriction_hides(case_id))))) OR (private.has_organization_role(organization_id, ARRAY['coordinator'::text]) AND (((case_id IS NULL) AND (NOT private.retained_case_restriction_hides('casework_audit'::text, (id)::text))) OR (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = casework_audit_events.case_id))))) OR ((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id)) OR ((case_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows('casework_audit'::text, (id)::text, chapter_id)));
comment on policy casework_audit_events_staff_read on public.casework_audit_events is 'Limit every existing read and write path to active chapter and container authority; private grievance identities require an assigned or oversight role. #14655: Admin and VP read every audit row of their organization; an Advisor reads them except a restricted case''s rows it may not see (restricted cases are counts only for an Advisor). #14811: an Advisor or a Coordinator never reads the rows of a restricted case deleted with its owner''s account (case_id null) that it could not open (private.retained_case_restriction_hides).';

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
     'public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
