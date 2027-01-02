-- #15268 and #15219: bulk previews omit Steward units (including permanent
-- loss of legacy chapter coverage) and organization Regional rep assignments.
-- Rollback: restore both function definitions from 20261220210000 with
-- CREATE OR REPLACE. No data, constraint or privilege changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.preview_bulk_role_changes(jsonb)'::regprocedure))
     is distinct from '79d9cb8c95b1333102b52dcd86c41251' then
    raise exception 'unreviewed predecessor: public.preview_bulk_role_changes(jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.apply_bulk_role_changes(jsonb,text)'::regprocedure))
     is distinct from 'c19c697f282e49e67d247bbc056221e9' then
    raise exception 'unreviewed predecessor: public.apply_bulk_role_changes(jsonb,text)' using errcode = '55000';
  end if;
end;
$predecessors$;

create or replace function public.preview_bulk_role_changes(p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  approval boolean;
  item record;
  held boolean;
  reason text;
  managed_removal boolean;
  decisions jsonb := '[]'::jsonb;
  prior jsonb;
  state jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct x."userId")
      from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  approval := private.two_person_rule_on(org);

  for item in
    select x.*, pg_catalog.count(*) over (partition by x."userId", x.scope, x."chapterId", x.role) as copies
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid, scope text, "chapterId" text, role text, action text)
    order by x."userId", x.scope, x."chapterId", x.role, x.action
  loop
    if item."userId" is null then
      raise exception 'person required' using errcode = '22023';
    end if;
    reason := null;
    managed_removal := item.action = 'remove' and (item.role = 'steward'
      or (item.scope = 'organization' and item.role = 'regional_rep'));
    if item.scope is null or item.scope not in ('organization', 'chapter')
       or (item.scope = 'chapter') <> (item."chapterId" is not null)
       or item.action is null or item.action not in ('add', 'remove') then
      reason := 'invalid scope or action';
    elsif managed_removal then
      reason := case when item.role = 'steward' then 'steward removal is managed in roles, units and committees'
                     else 'organization regional rep removal is managed in region delegation' end;
    elsif item.copies > 1 then
      reason := 'one change per role and scope';
    elsif item.role is null or not (
      item.role in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
      or (item.scope = 'chapter' and item.role in ('secretary', 'records', 'treasurer', 'roster'))
    ) then
      reason := 'unknown role';
    elsif not exists (select 1 from public.organization_memberships m
      where m.organization_id = org and m.user_id = item."userId" and m.status = 'active') then
      reason := 'active organization membership required';
    elsif item.scope = 'chapter' and not private.member_offboarding_live_member(org, item."chapterId", item."userId") then
      reason := 'active chapter membership required';
    elsif item.role = 'roster' and not private.roster_office_session() then
      reason := 'second factor required';
    elsif item.role = 'roster' and item.action = 'add'
       and not private.organization_feature_enabled(org, 'features.member_invitations.roster_office') then
      reason := 'unknown role';
    elsif item.role = 'steward' and item.action = 'add' then
      reason := 'steward access requires a chapter and unit';
    elsif item.role = 'regional_rep' and item.scope = 'chapter' and item.action = 'add' then
      reason := 'a regional rep requires a region, not a chapter';
    elsif item.role = 'regional_rep' and item."userId" = caller then
      reason := 'another active member required';
    elsif item.role = 'regional_rep' then
      begin
        perform private.require_region_manager(org, item.role);
      exception when insufficient_privilege then
        reason := 'organization role management required';
      end;
    elsif item.role = 'admin' and item.action = 'remove' and item."userId" = caller
          and item."chapterId" = private.current_member_chapter() then
      reason := 'an admin cannot remove the active admin role from this session';
    end if;

    if reason is null then
      if item.scope = 'organization' then
        held := exists (select 1 from public.organization_role_grants g
          where g.organization_id = org and g.user_id = item."userId" and g.role = item.role);
      else
        held := exists (select 1 from public.member_role_chapters r
          where r.chapter_id = item."chapterId" and r.user_id = item."userId" and r.role = item.role);
      end if;
      if approval and item.role = 'admin' and item.action = 'add' and not held then
        reason := 'needs a second Admin''s approval';
      end if;
    end if;
    decisions := decisions || (pg_catalog.jsonb_build_object(
      'userId', item."userId", 'role', item.role, 'scope', item.scope,
      'chapterId', item."chapterId", 'action', item.action,
      'status', case when reason is not null then 'refused'
                     when held = (item.action = 'add') then 'unchanged' else 'change' end,
      'reason', case when reason is not null then reason
                     when held = (item.action = 'add') then 'already so' end)
      || case when managed_removal then '{"retry":false}'::jsonb else '{}'::jsonb end);
  end loop;

  -- A refused person cannot supply a successor in another chapter. Propagate
  -- refusals until stable (each round drops at least one proposed change).
  loop
    prior := decisions;
    with rows_in as (
      select value as row_data, ordinality as pos, value ->> 'userId' as person,
             value ->> 'chapterId' as chapter, value ->> 'status' as status
      from pg_catalog.jsonb_array_elements(prior) with ordinality
    ), admins as (
      select chapter, pg_catalog.sum(case when row_data ->> 'action' = 'add' then 1 else -1 end) as delta
      from rows_in where status = 'change' and row_data ->> 'role' = 'admin' group by chapter
    ), blocked as (
      select a.chapter from admins a where a.delta + case when a.chapter is null then
        (select pg_catalog.count(*) from public.organization_role_grants g
         join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
         where g.organization_id = org and g.role = 'admin' and m.status = 'active')
      else
        (select pg_catalog.count(*) from public.member_role_chapters r
         where r.chapter_id = a.chapter and r.role = 'admin'
           and private.member_offboarding_live_member(org, a.chapter, r.user_id))
      end <= 0
    )
    select pg_catalog.jsonb_agg(case
      when x.status <> 'change' then x.row_data
      when x.row_data ->> 'role' = 'admin' and x.row_data ->> 'action' = 'remove'
        and exists (select 1 from blocked b where b.chapter is not distinct from x.chapter)
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason',
          case when x.chapter is null then 'cannot remove the last organization admin'
               else 'cannot remove the last chapter admin' end)
      when exists (select 1 from rows_in y where y.person = x.person and y.status = 'refused')
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason', 'another change for this person was refused')
      else x.row_data end order by x.pos)
    into decisions from rows_in x;
    exit when decisions = prior;
  end loop;
  state := pg_catalog.jsonb_build_object('organizationId', org, 'actorId', caller, 'rows', decisions);
  return state || pg_catalog.jsonb_build_object('fingerprint', pg_catalog.md5(state::text));
end;
$function$;

create or replace function public.apply_bulk_role_changes(p_changes jsonb, p_expected text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  people uuid[];
  chapter text;
  plan jsonb;
  operation uuid := extensions.gen_random_uuid();
  failed jsonb := '{}'::jsonb;
  phase text;
  person uuid;
  item record;
  role_key text;
  before_state jsonb;
  failure text;
  results jsonb;
  counts jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  select pg_catalog.array_agg(distinct x."userId") into people
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid);
  if pg_catalog.cardinality(people) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  perform private.lock_case_graph(people, array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || org::text, 509));
  for chapter in
    select distinct c.id from pg_catalog.jsonb_to_recordset(p_changes) x("chapterId" text)
    join public.chapters c on c.id = x."chapterId" and c.organization_id = org order by c.id
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-last-admin:' || chapter, 509));
  end loop;

  -- Reauthorize under the locks. Only execute the canonical preview rows.
  plan := public.preview_bulk_role_changes(p_changes);
  if (plan ->> 'organizationId')::uuid is distinct from org
     or plan ->> 'fingerprint' is distinct from p_expected then
    raise exception 'roles changed; preview again' using detail = 'bulk_role_change:preview_again';
  end if;

  -- A savepoint per person per phase. If a mixed person's *removal* fails,
  -- roll back the attempt including their earlier grants, and replay without
  -- them under the same locks. Each restart permanently excludes a person.
  loop
    begin
      foreach phase in array array['add', 'remove'] loop
        for person in
          select distinct x."userId" from pg_catalog.jsonb_to_recordset(plan -> 'rows')
            x("userId" uuid, status text, action text)
          where x.status = 'change' and x.action = phase and not (failed ? x."userId"::text)
          order by x."userId"
        loop
          begin
            for item in
              select x.* from pg_catalog.jsonb_to_recordset(plan -> 'rows')
                x("userId" uuid, status text, action text, scope text, "chapterId" text, role text)
              where x."userId" = person and x.status = 'change' and x.action = phase
            loop
              -- Fail closed even if a future preview admits an unlisted cascade.
              if phase = 'remove' and (item.role = 'steward'
                 or (item.scope = 'organization' and item.role = 'regional_rep')) then
                raise exception 'assignment removal outside bulk changes' using errcode = '22023';
              end if;
              if item.scope = 'organization' then
                role_key := org::text || ':' || person::text || ':' || item.role;
                before_state := private.learning_membership_state('public.organization_role_grants', role_key);
                if phase = 'add' then
                  insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
                  values (org, person, item.role, caller);
                else
                  -- A proposed replacement may have failed its savepoint.
                  if item.role = 'admin' and not exists (
                    select 1 from public.organization_role_grants g
                    join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
                    where g.organization_id = org and g.role = 'admin' and g.user_id <> person and m.status = 'active'
                  ) then
                    raise exception 'cannot remove the last organization admin' using errcode = '22023';
                  end if;
                  delete from public.organization_role_grants g
                  where g.organization_id = org and g.user_id = person and g.role = item.role;
                end if;
                insert into public.organization_audit_events
                  (organization_id, event_type, actor_user_id, idempotency_key, metadata)
                values (org, case when phase = 'add' then 'organization_role_granted' else 'organization_role_revoked' end,
                  caller, extensions.gen_random_uuid(), pg_catalog.jsonb_build_object(
                    'organizationId', org, 'userId', person, 'role', item.role, 'operationId', operation));
                if phase = 'add' then
                  perform private.learning_membership_journal('organization_role_grant',
                    'public.organization_role_grants', role_key, before_state);
                else
                  perform private.learning_membership_journal('organization_role_revoke',
                    'public.organization_role_grants', role_key, before_state);
                end if;
              else
                role_key := person::text || ':' || item.role || ':' || item."chapterId";
                before_state := private.learning_membership_state('public.member_role_chapters', role_key);
                if phase = 'add' then
                  insert into public.member_roles (user_id, role, granted_by, chapter_id)
                  values (person, item.role, caller, item."chapterId") on conflict (user_id, role) do nothing;
                  insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
                  values (person, item.role, item."chapterId", caller);
                else
                  delete from public.member_role_chapters r
                  where r.user_id = person and r.role = item.role and r.chapter_id = item."chapterId";
                  perform private.reconcile_legacy_member_roles(person, item.role);
                end if;
                insert into public.member_admin_audit (actor, action, target_user, detail)
                values (caller, case when phase = 'add' then 'grant_role' else 'revoke_role' end, person,
                  pg_catalog.jsonb_build_object('role', item.role, 'chapterId', item."chapterId",
                    'changed', true, 'operationId', operation));
                if phase = 'add' then
                  perform private.learning_membership_journal('chapter_role_grant',
                    'public.member_role_chapters', role_key, before_state);
                else
                  perform private.learning_membership_journal('chapter_role_revoke',
                    'public.member_role_chapters', role_key, before_state);
                end if;
              end if;
            end loop;
            set constraints public.z97_chapter_keeps_an_admin immediate;
            set constraints public.z97_chapter_keeps_an_admin deferred;
          exception when integrity_constraint_violation or insufficient_privilege or invalid_parameter_value or raise_exception then
            failure := case when sqlerrm in ('cannot remove the last organization admin', 'cannot remove the last chapter admin')
              then sqlerrm else 'role change blocked; review this person and retry' end;
            failed := failed || pg_catalog.jsonb_build_object(person::text, failure);
            if phase = 'remove' and exists (
              select 1 from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, action text)
              where x."userId" = person and x.status = 'change' and x.action = 'add'
            ) then
              raise exception 'retry without mixed person' using errcode = 'UB001';
            end if;
          end;
        end loop;
      end loop;
      exit;
    exception when sqlstate 'UB001' then
      continue;
    end;
  end loop;

  with outcomes as (
    select x."userId" as id,
      pg_catalog.count(*) filter (where x.status = 'change' and not (failed ? x."userId"::text)) as changed,
      pg_catalog.bool_or(x.retry is false) as nonretryable,
      coalesce(pg_catalog.min(x.reason) filter (where x.retry is false), failed ->> x."userId"::text,
        pg_catalog.min(x.reason) filter (where x.status = 'refused' and x.reason <> 'another change for this person was refused')) as refusal
    from pg_catalog.jsonb_to_recordset(plan -> 'rows') x("userId" uuid, status text, reason text, retry boolean)
    group by x."userId"
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', id, 'changed', changed > 0, 'retry', refusal is not null and not nonretryable,
      'reason', case when changed = 0 then coalesce(refusal, 'already so') end) order by id),
    pg_catalog.jsonb_build_object('people', pg_catalog.count(*), 'changed', pg_catalog.count(*) filter (where changed > 0),
      'refused', pg_catalog.count(*) filter (where refusal is not null), 'rolesChanged', pg_catalog.sum(changed))
  into results, counts from outcomes;

  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (org, 'bulk_role_change', caller, operation,
    pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts));
  return pg_catalog.jsonb_build_object('organizationId', org, 'operationId', operation, 'counts', counts, 'results', results);
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;
