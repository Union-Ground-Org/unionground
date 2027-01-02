-- #15219. No switch or grant changes. Roll back by restoring the routines
-- from 20261220207000 and 20261220219000 and dropping the private limit reader
-- after outstanding downloads expire (15 minutes).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.preview_bulk_role_changes(jsonb)'::regprocedure))
     is distinct from '4734065e762958e56b8211780220fcc1' then
    raise exception 'unreviewed predecessor: public.preview_bulk_role_changes(jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.apply_bulk_role_changes(jsonb,text)'::regprocedure))
     is distinct from '043c281f7cb27349614a51f4e41a823f' then
    raise exception 'unreviewed predecessor: public.apply_bulk_role_changes(jsonb,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.expire_admin_approval_requests(uuid)'::regprocedure))
     is distinct from 'b4d670ac63f33e36624460897ab1d6eb' then
    raise exception 'unreviewed predecessor: private.expire_admin_approval_requests(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.execute_admin_approval_export(private.admin_approval_requests)'::regprocedure))
     is distinct from 'b9e14560e4101170c58ec549201df222' then
    raise exception 'unreviewed predecessor: private.execute_admin_approval_export(private.admin_approval_requests)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.download_admin_approval_export(uuid)'::regprocedure))
     is distinct from '768c10746646ee64ada3cceb88239811' then
    raise exception 'unreviewed predecessor: public.download_admin_approval_export(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.finalize_account_lifecycle_auth_scope()'::regprocedure))
     is distinct from '5f5387e68f90c0d6bcaa3e0f227e5ec9' then
    raise exception 'unreviewed predecessor: private.finalize_account_lifecycle_auth_scope()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_admin_approval_requests()'::regprocedure))
     is distinct from 'f8990271c1d9453ff0ca76c9bf44a7f7' then
    raise exception 'unreviewed predecessor: public.list_admin_approval_requests()' using errcode = '55000';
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
  if pg_catalog.jsonb_array_length(p_changes) > 500 then
    raise exception 'at most 500 changes per confirmation' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)
             group by x."userId" having pg_catalog.count(*) > 20) then
    raise exception 'at most 20 changes per person' using errcode = '22023';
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
      || case when reason is not null and reason <> 'second factor required'
              then '{"retry":false}'::jsonb else '{}'::jsonb end);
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
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_changes) > 500 then
    raise exception 'at most 500 changes per confirmation' using errcode = '22023';
  end if;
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
  if exists (select 1 from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)
             group by x."userId" having pg_catalog.count(*) > 20) then
    raise exception 'at most 20 changes per person' using errcode = '22023';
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
            -- The only deferred check bulk can trip must run inside this
            -- person's savepoint, before any success is recorded.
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

CREATE OR REPLACE FUNCTION private.expire_admin_approval_requests(p_org uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  expired_count integer := 0;
begin
  -- Only the scheduled retention backstop passes null.
  update private.admin_approval_requests r
  set download_payload = null
  where r.download_payload is not null and r.download_expires_at <= pg_catalog.statement_timestamp()
    and (p_org is null or r.organization_id = p_org);

  with due as (
    update private.admin_approval_requests r
    set status = 'expired', export_session = null, invite_email = null, invite_name = null
    where r.organization_id = p_org and r.status in ('pending', 'approved')
      and r.expires_at <= pg_catalog.clock_timestamp()
    returning r.id, r.organization_id, r.kind, r.expires_at
  ), logged as (
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, occurred_at, detail)
    select due.id, due.organization_id, 'expired', null, due.expires_at, pg_catalog.jsonb_build_object('kind', due.kind)
    from due
    returning 1
  )
  select pg_catalog.count(*)::integer into expired_count from logged;
  return expired_count;
end;
$function$;

create or replace function private.execute_admin_approval_export(p_request private.admin_approval_requests)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prior_claims text;
  prior_sub text;
  payload jsonb;
begin
  perform private.lock_case_graph(array[p_request.requested_by], array[]::uuid[]);
  if not private.admin_export_session_live(p_request) then
    raise exception 'requester session unavailable' using errcode = '42501', hint = 'requester-session-ended';
  end if;
  prior_claims := pg_catalog.current_setting('request.jwt.claims', true);
  prior_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
  perform pg_catalog.set_config('request.jwt.claims', p_request.export_session::text, true);
  perform pg_catalog.set_config('request.jwt.claim.sub', p_request.requested_by::text, true);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() or private.current_member_organization() is distinct from p_request.organization_id then
    raise exception 'requester session unavailable' using errcode = '42501', hint = 'requester-session-ended';
  end if;
  if p_request.export_kind = 'filtered' then
    payload := public.request_filtered_organization_export(p_request.export_domains,
      p_request.export_format, p_request.export_from, p_request.export_to);
  else
    if not private.has_organization_role(p_request.organization_id, array['admin']) then
      raise exception 'admin role required' using errcode = '42501';
    end if;
    payload := public.export_member_directory_csv(p_request.organization_id,
      private.current_member_chapter(), p_request.request_locale);
    -- CSV contains no account ids. Keep its subject set only in the private
    -- snapshot, under the same graph lock. Never infer identity from names.
    payload := payload || pg_catalog.jsonb_build_object('directorySubjects', (
      select coalesce(pg_catalog.jsonb_agg(m.user_id), '[]'::jsonb)
      from public.organization_memberships m
      join public.member_profiles p on p.id = m.user_id
      where m.organization_id = p_request.organization_id and m.status = 'active'
        and exists (select 1 from public.member_chapter_memberships cm
          join public.chapters c on c.id = cm.chapter_id and c.organization_id = m.organization_id
          where cm.user_id = m.user_id and cm.status = 'active')
    ));
  end if;
  perform pg_catalog.set_config('request.jwt.claims', coalesce(prior_claims, ''), true);
  perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(prior_sub, ''), true);
  return payload;
end;
$function$;

create or replace function public.download_admin_approval_export(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  request private.admin_approval_requests%rowtype;
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.organization_is_union(org) or not private.two_person_rule_on(org) then
    raise exception 'download unavailable' using errcode = '42501';
  end if;
  select * into request from private.admin_approval_requests r
  where r.id = p_request_id and r.organization_id = org and r.requested_by = caller
    and r.kind = 'full_export' and r.export_kind in ('filtered', 'member_directory_csv')
    and r.status = 'used' and r.download_payload is not null
    and r.download_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not found then
    raise exception 'download unavailable' using errcode = '42501';
  end if;
  if request.export_kind = 'filtered' then
    perform private.institutional_context(true);
    if not private.has_organization_role(org, array['admin','vp']) or exists (
      select 1 from pg_catalog.jsonb_array_elements(request.download_payload -> 'rows') item
      left join public.member_cases c on c.id = (item -> 'values' ->> 'caseId')::uuid and c.organization_id = org
      where item ->> 'domain' = 'cases'
        and (c.id is null or (c.is_restricted and not private.casework_staff_can_access(c.id)))) then
      raise exception 'download unavailable' using errcode = '42501';
    end if;
  elsif not private.has_organization_role(org, array['admin']) then
    raise exception 'download unavailable' using errcode = '42501';
  end if;
  if request.download_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'download unavailable' using errcode = '42501';
  end if;
  -- The row lock serializes competing reads. The snapshot and its audit
  -- event change together; a refusal or failed audit consumes nothing.
  update private.admin_approval_requests set download_payload = null where id = request.id;
  insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
  values (request.id, org, 'downloaded', caller, pg_catalog.jsonb_build_object('exportKind', request.export_kind));
  return request.download_payload - 'directorySubjects';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.finalize_account_lifecycle_auth_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  update private.account_lifecycle_case_scope retained
  set owner_id = case when retained.owner_id in (select id from deleted_identities) then null else retained.owner_id end,
      steward_user_id = case when retained.steward_user_id in (select id from deleted_identities) then null else retained.steward_user_id end,
      coordinator_user_id = case when retained.coordinator_user_id in (select id from deleted_identities) then null else retained.coordinator_user_id end,
      grants = coalesce((select jsonb_agg(g) from pg_catalog.jsonb_array_elements(retained.grants) g
        where not exists (select 1 from deleted_identities d where d.id = (g->>'grantee_user_id')::uuid)), '[]'::jsonb)
  where retained.owner_id in (select id from deleted_identities)
     or retained.steward_user_id in (select id from deleted_identities)
     or retained.coordinator_user_id in (select id from deleted_identities)
     or exists (select 1 from pg_catalog.jsonb_array_elements(retained.grants) g
       join deleted_identities d on d.id = (g->>'grantee_user_id')::uuid);
  -- Never leave a download or its execution context for a deleted identity.
  update private.admin_approval_requests
  set download_payload = null, export_session = null
  where requested_by in (select id from deleted_identities)
    and (download_payload is not null or export_session is not null);
  -- Invalidate just the affected snapshots. A CSV made before subject
  -- tracking has no reliable identifiers, so fail closed for those copies.
  update private.admin_approval_requests r
  set download_payload = null
  where r.download_payload is not null and exists (
    select 1 from deleted_identities d
    where (r.export_kind = 'member_directory_csv' and (
      not (r.download_payload ? 'directorySubjects')
      or (r.download_payload -> 'directorySubjects') ? d.id::text))
    or (r.export_kind = 'filtered' and exists (
      select 1 from pg_catalog.jsonb_array_elements(r.download_payload -> 'rows') item
      where d.id::text in (item -> 'values' ->> 'memberId', item -> 'values' ->> 'subjectMemberId')
    ))
  );
  return null;
end;
$function$;

-- Count only rows the requester could export, without projecting content,
-- writing a receipt or consuming approval. Execution still checks live limits.
create function private.admin_export_limit_hint(p_request private.admin_approval_requests)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid := p_request.organization_id;
  domains text[] := p_request.export_domains;
  prior_claims text;
  prior_sub text;
  too_many boolean;
begin
  if p_request.export_kind = 'member_directory_csv' then
    if exists (
      select 1 from public.organization_memberships m join public.member_profiles p on p.id = m.user_id
      where m.organization_id = org and m.status = 'active'
        and exists (select 1 from public.member_chapter_memberships cm
          join public.chapters c on c.id = cm.chapter_id and c.organization_id = org
          where cm.user_id = m.user_id and cm.status = 'active')
      offset 5000
    ) then return 'export-row-limit'; end if;
    return null;
  end if;
  if exists (
    select 1 from public.organization_audit_events e
    where e.organization_id = org and e.event_type = 'organization_export_completed'
      and e.metadata ->> 'exportType' = 'filtered' and e.created_at > pg_catalog.now() - interval '1 hour'
    offset 29
  ) then return 'export-hourly-limit'; end if;

  -- Called only after admin_export_session_live. Restricted case access
  -- depends on the requester, never on the person reading the list.
  prior_claims := pg_catalog.current_setting('request.jwt.claims', true);
  prior_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
  perform pg_catalog.set_config('request.jwt.claims', p_request.export_session::text, true);
  perform pg_catalog.set_config('request.jwt.claim.sub', p_request.requested_by::text, true);
  select exists (
    select 1 from (
      select p.created_at as occurred_at from public.member_profiles p
      where 'members' = any(domains) and exists (
        select 1 from public.member_chapter_memberships cm
        join public.chapters c on c.id = cm.chapter_id
        where cm.user_id = p.id and cm.status = 'active' and c.organization_id = org)
      union all
      select c.updated_at from public.member_cases c
      where 'cases' = any(domains) and c.organization_id = org
        and (not c.is_restricted or private.casework_staff_can_access(c.id))
      union all
      select t.updated_at from public.chapter_tasks t join public.chapters ch on ch.id = t.chapter_id
      where 'tasks' = any(domains) and ch.organization_id = org and t.deleted_at is null
      union all
      select r.occurred_at from public.chapter_records r join public.chapters ch on ch.id = r.chapter_id
      where ch.organization_id = org and r.archived_at is null
        and (('minutes' = any(domains) and r.record_type = 'minutes')
          or ('timeline' = any(domains) and r.record_type in ('decision','milestone')))
      union all
      select l.occurred_at from public.chapter_contact_log l
      where 'contacts' = any(domains) and l.organization_id = org and l.archived_at is null
    ) eligible
    where (p_request.export_from is null or occurred_at >= p_request.export_from)
      and (p_request.export_to is null or occurred_at <= p_request.export_to)
    offset 10000
  ) into too_many;
  perform pg_catalog.set_config('request.jwt.claims', coalesce(prior_claims, ''), true);
  perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(prior_sub, ''), true);
  if too_many then return 'export-row-limit'; end if;
  return null;
end;
$function$;
revoke all on function private.admin_export_limit_hint(private.admin_approval_requests) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_admin_approval_requests()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  org uuid;
  admins integer;
  listed_rows jsonb;
begin
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  org := coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
  if org is null or not (
    exists (select 1 from private.organization_live_admins(org) a where a.user_id = caller)
    or private.has_organization_role(org, array['vp'])) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  perform private.expire_admin_approval_requests(org);
  select pg_catalog.count(*)::integer into admins from private.organization_live_admins(org);
  select coalesce(pg_catalog.jsonb_agg(entry order by requested_at desc), '[]'::jsonb) into listed_rows
  from (
    select r.requested_at, private.admin_approval_request_json(r) || pg_catalog.jsonb_build_object(
      'requestedByName', (select p.full_name from public.member_profiles p where p.id = r.requested_by),
      'targetName', (select p.full_name from public.member_profiles p where p.id = r.target_user_id),
      'decidedByName', (select p.full_name from public.member_profiles p where p.id = r.decided_by),
      'decisionHint', availability.hint,
      'canDecide', r.status = 'pending' and r.requested_by <> caller and availability.hint is null
        and not (r.kind = 'reset_admin_mfa' and r.target_user_id = caller)
        and private.admin_approval_reach(caller, org, r.kind, r.chapter_id, r.target_user_id),
      'canCancel', r.status = 'pending' and r.requested_by = caller,
      'approvers', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', a.user_id, 'name', p.full_name) order by p.full_name, a.user_id)
        from private.organization_live_admins(org) a
        left join public.member_profiles p on p.id = a.user_id
        where a.user_id <> r.requested_by
          and not (r.kind = 'reset_admin_mfa' and a.user_id = r.target_user_id)
          and private.admin_approval_reach(a.user_id, org, r.kind, r.chapter_id, r.target_user_id)), '[]'::jsonb)
    ) as entry
    from private.admin_approval_requests r
    cross join lateral (
      select case when r.status = 'pending' and r.export_kind in ('filtered', 'member_directory_csv')
          and (r.requested_by = caller or private.admin_approval_reach(caller, org, r.kind, r.chapter_id, r.target_user_id))
        then case when not private.admin_export_session_live(r) then 'requester-session-ended'
                  else private.admin_export_limit_hint(r) end
        end as hint
    ) availability
    where r.organization_id = org
      and r.requested_at > pg_catalog.clock_timestamp() - interval '30 days'
      and (r.requested_by = caller or exists (select 1 from private.organization_live_admins(org) a where a.user_id = caller))
    order by r.requested_at desc
    limit 200
  ) listed;
  return pg_catalog.jsonb_build_object(
    'enabled', private.two_person_rule_on(org), 'admins', admins, 'requests', listed_rows);
end;
end;
$function$;

-- The deletion finalizer and the expiry routine are both on the reviewed
-- trigger surface. Leave every unrelated definition pinned.
do $review$
begin
  insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
  select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
  where kind = 'function' and schema_name = 'private'
    and object_name in ('finalize_account_lifecycle_auth_scope()', 'expire_admin_approval_requests(p_org uuid)')
  on conflict (kind, schema_name, table_name, object_name)
  do update set definition_hash = excluded.definition_hash;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after approval cleanup';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
