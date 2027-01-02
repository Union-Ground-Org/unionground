-- #14987: the Regional rep's own Compass hourly limit (R7.1A) and Pulse and
-- Chapter health for the chapters its region covers, read only (R7.5A), owner
-- picks of December 20, 2026. R7.4A (mentions) is held for
-- the owner and is not in this file. Every function below is redefined from
-- its catalog definition at current Main.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessors$
begin
  if (select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'public.compass_ai_role_limits'::regclass and conname = 'compass_ai_role_limits_role_check')
     is distinct from 'CHECK ((role = ANY (ARRAY[''member''::text, ''steward''::text, ''coordinator''::text, ''advisor''::text, ''admin''::text, ''vp''::text])))' then
    raise exception 'unreviewed constraint: compass_ai_role_limits_role_check' using errcode = '55000';
  end if;
  if (select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'public.member_ai_requests'::regclass and conname = 'member_ai_requests_compass_role_check')
     is distinct from 'CHECK ((compass_role = ANY (ARRAY[''member''::text, ''steward''::text, ''coordinator''::text, ''advisor''::text, ''admin''::text, ''vp''::text])))' then
    raise exception 'unreviewed constraint: member_ai_requests_compass_role_check' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.get_compass_ai_governance()'::regprocedure)) is distinct from '7cef8a943bf8557cb6ffa74d24265cd8' then
    raise exception 'unreviewed predecessor: public.get_compass_ai_governance()' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.set_compass_ai_role_limit(text, integer)'::regprocedure)) is distinct from '28623fb5b409625266c03e2fa4329d4f' then
    raise exception 'unreviewed predecessor: public.set_compass_ai_role_limit(text, integer)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.reserve_compass_ai_request(uuid, text, text, boolean, boolean)'::regprocedure)) is distinct from '1bd5a7d1f86cb747ef2c2d54b4f32681' then
    raise exception 'unreviewed predecessor: public.reserve_compass_ai_request(uuid, text, text, boolean, boolean)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('private.compass_ai_dispatch_gate(uuid, uuid, text, text, boolean, boolean, text)'::regprocedure)) is distinct from '932c75e2061ec9cfc115a98410f03b5e' then
    raise exception 'unreviewed predecessor: private.compass_ai_dispatch_gate(uuid, uuid, text, text, boolean, boolean, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('private.pulse_chart_context(text)'::regprocedure)) is distinct from '2d7d9c3a7b30e9bba2aa3b3476410175' then
    raise exception 'unreviewed predecessor: private.pulse_chart_context(text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('private.pulse_chart_spec(jsonb, text, text)'::regprocedure)) is distinct from 'bced4820f89038dfae80f149fb7dfd47' then
    raise exception 'unreviewed predecessor: private.pulse_chart_spec(jsonb, text, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('private.pulse_chart_values(jsonb, text, text)'::regprocedure)) is distinct from '16fcbb758cf65e0e3f508fba4891128a' then
    raise exception 'unreviewed predecessor: private.pulse_chart_values(jsonb, text, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.pulse_chart_options(text)'::regprocedure)) is distinct from '697ed5e6300939aa3c1df27c22a77fdf' then
    raise exception 'unreviewed predecessor: public.pulse_chart_options(text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.list_pulse_charts(text)'::regprocedure)) is distinct from 'ed38a1ee2ef62a66e9007f0c4b28cf40' then
    raise exception 'unreviewed predecessor: public.list_pulse_charts(text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.save_pulse_chart(uuid, text, jsonb, text, boolean, boolean, text, uuid)'::regprocedure)) is distinct from '5958c5550ebeb3f5af531152c30a9731' then
    raise exception 'unreviewed predecessor: public.save_pulse_chart(uuid, text, jsonb, text, boolean, boolean, text, uuid)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.set_pulse_chart_goal(uuid, integer, text)'::regprocedure)) is distinct from 'f96961ce1d4b7e7d8cece908d72f0f38' then
    raise exception 'unreviewed predecessor: public.set_pulse_chart_goal(uuid, integer, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.save_pulse_chart_note(uuid, text, integer, text, text, text)'::regprocedure)) is distinct from 'eb4c1c4c1e268df840a3efe143d36bd5' then
    raise exception 'unreviewed predecessor: public.save_pulse_chart_note(uuid, text, integer, text, text, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.share_pulse_chart(uuid, text, text, uuid)'::regprocedure)) is distinct from 'f28893708923ee457a9eff173d9165a8' then
    raise exception 'unreviewed predecessor: public.share_pulse_chart(uuid, text, text, uuid)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.restore_pulse_chart(uuid, text)'::regprocedure)) is distinct from '39ac896e0513962a2f0640d404703610' then
    raise exception 'unreviewed predecessor: public.restore_pulse_chart(uuid, text)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.get_pulse_history(text, integer)'::regprocedure)) is distinct from '57e0b079b4fc25a4159de8e9654bc78c' then
    raise exception 'unreviewed predecessor: public.get_pulse_history(text, integer)' using errcode = '55000';
  end if;

  if md5(pg_get_functiondef('public.get_chapter_health_portfolio()'::regprocedure)) is distinct from 'c8da450b6c73556c1dbbfd63b6dcf547' then
    raise exception 'unreviewed predecessor: public.get_chapter_health_portfolio()' using errcode = '55000';
  end if;

end;
$predecessors$;

-- R7.1A: a Regional rep row, seeded with the Member row's current value so no
-- one's limit changes on the day this applies (a pure Regional rep was held to
-- the Member row until now).
alter table public.compass_ai_role_limits drop constraint compass_ai_role_limits_role_check,
  add constraint compass_ai_role_limits_role_check
  check (role = any (array['member'::text, 'steward'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text]));

-- A reservation records the role whose limit it used. Every existing row
-- already meets the wider rule, so it is added without a table scan (not
-- valid); new and updated rows are checked as before.
alter table public.member_ai_requests drop constraint member_ai_requests_compass_role_check,
  add constraint member_ai_requests_compass_role_check
  check (compass_role = any (array['member'::text, 'steward'::text, 'coordinator'::text, 'regional_rep'::text, 'advisor'::text, 'admin'::text, 'vp'::text])) not valid;

insert into public.compass_ai_role_limits (role, hourly_limit)
select 'regional_rep', l.hourly_limit from public.compass_ai_role_limits l where l.role = 'member'
on conflict (role) do nothing;

CREATE OR REPLACE FUNCTION public.get_compass_ai_governance()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  policy public.compass_ai_policy%rowtype;
  latest_attestation public.compass_ai_provider_attestations%rowtype;
  attestation_ready boolean := false;
begin
  if not private.compass_platform_operator() then
    raise exception 'MFA-verified platform AI operator required' using errcode = '42501';
  end if;

  select p.* into policy
  from public.compass_ai_policy p
  where p.id = true;

  if policy.id is null then
    raise exception 'Compass AI policy unavailable' using errcode = '55000';
  end if;

  select a.* into latest_attestation
  from public.compass_ai_provider_attestations a
  where a.gateway = policy.gateway
    and a.model = policy.model
    and a.zero_data_retention = policy.zero_data_retention
    and a.disallow_prompt_training = policy.disallow_prompt_training
  order by sequence_no desc
  limit 1;

  attestation_ready := latest_attestation.id is not null
    and latest_attestation.status = 'verified'
    and latest_attestation.expires_at > now();

  return pg_catalog.jsonb_build_object(
    'enabled', policy.enabled,
    'gateway', policy.gateway,
    'model', policy.model,
    'requiredZeroDataRetention', policy.zero_data_retention,
    'requiredDisallowPromptTraining', policy.disallow_prompt_training,
    'attestationReady', attestation_ready,
    'latestAttestation', case when latest_attestation.id is null then null else
      pg_catalog.jsonb_build_object(
        'id', latest_attestation.id,
        'status', latest_attestation.status,
        'evidenceRef', latest_attestation.evidence_ref,
        'expiresAt', latest_attestation.expires_at,
        'attestedBy', latest_attestation.attested_by,
        'createdAt', latest_attestation.created_at
      ) end,
    'roleLimits', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('role', l.role, 'hourlyLimit', l.hourly_limit)
        order by case l.role
          when 'member' then 1 when 'steward' then 2 when 'coordinator' then 3
          when 'regional_rep' then 4 when 'advisor' then 5 when 'admin' then 6 else 7 end
      )
      from public.compass_ai_role_limits l
    ), '[]'::jsonb),
    'attestations', coalesce((
      select pg_catalog.jsonb_agg(entry.item order by entry.sequence_no desc)
      from (
        select a.sequence_no, pg_catalog.jsonb_build_object(
          'id', a.id,
          'status', a.status,
          'gateway', a.gateway,
          'model', a.model,
          'evidenceRef', a.evidence_ref,
          'expiresAt', a.expires_at,
          'attestedBy', a.attested_by,
          'actorName', p.full_name,
          'createdAt', a.created_at
        ) as item
        from public.compass_ai_provider_attestations a
        left join public.member_profiles p on p.id = a.attested_by
        order by a.sequence_no desc
        limit 20
      ) entry
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_compass_ai_role_limit(p_role text, p_hourly_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  normalized_role text;
  previous_limit integer;
  changed boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  normalized_role := pg_catalog.lower(pg_catalog.btrim(coalesce(p_role, '')));
  changed := false;
  if not private.compass_platform_operator() then
    raise exception 'MFA-verified platform AI operator required' using errcode = '42501';
  end if;
  if normalized_role not in ('member', 'steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp') then
    raise exception 'unknown Compass role' using errcode = '22023';
  end if;
  if p_hourly_limit is null or p_hourly_limit < 0 or p_hourly_limit > 200 then
    raise exception 'hourly limit must be between 0 and 200' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-ai-global', 509)
  );

  select l.hourly_limit into previous_limit
  from public.compass_ai_role_limits l
  where l.role = normalized_role
  for update;
  if not found then
    raise exception 'Compass role configuration unavailable' using errcode = '55000';
  end if;

  update public.compass_ai_role_limits
  set hourly_limit = p_hourly_limit, updated_at = now(), updated_by = caller
  where role = normalized_role and hourly_limit is distinct from p_hourly_limit;
  changed := found;

  if changed then
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'set_compass_ai_role_limit',
            pg_catalog.jsonb_build_object('role', normalized_role,
                                          'previousLimit', previous_limit,
                                          'hourlyLimit', p_hourly_limit));
  end if;

  return pg_catalog.jsonb_build_object('role', normalized_role,
                                       'hourlyLimit', p_hourly_limit,
                                       'changed', changed);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_compass_ai_request(p_user_id uuid, p_gateway text, p_model text, p_zero_data_retention boolean, p_disallow_prompt_training boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  policy public.compass_ai_policy%rowtype;
  latest_attestation public.compass_ai_provider_attestations%rowtype;
  reservation_id uuid;

  quota_organization uuid;
  quota_resolution text;
  organization_cap integer;
  assigned_role_count integer := 0;
  configured_role_count integer := 0;
  effective_role text;
  effective_limit integer;
  recent_user_count integer;
  recent_global_count integer;
begin
  if p_user_id is null
     or not exists (select 1 from public.member_profiles p where p.id = p_user_id) then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'member_unavailable');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-ai-global', 509)
  );

  select p.* into policy
  from public.compass_ai_policy p
  where p.id = true;

  if policy.id is null
     or not (p_zero_data_retention is true
             and p_disallow_prompt_training is true)
     or not private.compass_ai_provider_permitted(p_user_id, p_gateway, p_model, policy.gateway, policy.model)
     or not (policy.zero_data_retention is true
             and policy.disallow_prompt_training is true) then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'config');
  end if;
  if policy.enabled is not true then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'disabled');
  end if;
  -- The quota organization uses the selected-organization rule, so chapterless
  -- staff stay under their organization's switch and caps. An ambiguous or
  -- unresolved organization context is refused; a user with no active
  -- organization membership stays under the platform policy alone.
  select q.organization_id, q.resolution into quota_organization, quota_resolution
  from private.compass_quota_organization(p_user_id) q;
  if quota_resolution in ('ambiguous', 'unresolved') then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'organization');
  end if;
  if quota_organization is not null
     and not private.organization_feature_enabled(quota_organization, 'features.ai_assistant.enabled') then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'disabled');
  end if;

  select a.* into latest_attestation
  from public.compass_ai_provider_attestations a
  where a.gateway = policy.gateway
    and a.model = policy.model
    and a.zero_data_retention = policy.zero_data_retention
    and a.disallow_prompt_training = policy.disallow_prompt_training
  order by sequence_no desc
  limit 1;
  if latest_attestation.id is null
     or not (latest_attestation.status = 'verified'
             and latest_attestation.expires_at > now()) then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'unattested');
  end if;

  select pg_catalog.count(*)::integer into assigned_role_count
  from public.organization_role_grants r
  where r.user_id = p_user_id
    and r.organization_id = quota_organization
    and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp') or (r.role = 'regional_rep' and not exists (select 1 from public.organization_role_grants other where other.user_id = r.user_id and other.organization_id = r.organization_id and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))));

  if assigned_role_count = 0 then
    select l.role, l.hourly_limit into effective_role, effective_limit
    from public.compass_ai_role_limits l
    where l.role = 'member';
    configured_role_count := case when found then 1 else 0 end;
    if configured_role_count <> 1 then
      return pg_catalog.jsonb_build_object('id', null, 'cause', 'role_unconfigured');
    end if;
  else
    select pg_catalog.count(*)::integer into configured_role_count
    from public.organization_role_grants r
    join public.compass_ai_role_limits l on l.role = r.role
    where r.user_id = p_user_id
    and r.organization_id = quota_organization
      and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp') or (r.role = 'regional_rep' and not exists (select 1 from public.organization_role_grants other where other.user_id = r.user_id and other.organization_id = r.organization_id and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))));
    if configured_role_count <> assigned_role_count then
      return pg_catalog.jsonb_build_object('id', null, 'cause', 'role_unconfigured');
    end if;

    select l.role, l.hourly_limit into effective_role, effective_limit
    from public.organization_role_grants r
    join public.compass_ai_role_limits l on l.role = r.role
    where r.user_id = p_user_id
    and r.organization_id = quota_organization
      and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp') or (r.role = 'regional_rep' and not exists (select 1 from public.organization_role_grants other where other.user_id = r.user_id and other.organization_id = r.organization_id and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))))
    order by l.hourly_limit asc,
      case l.role when 'steward' then 1 when 'coordinator' then 2 when 'regional_rep' then 3
        when 'advisor' then 4 when 'admin' then 5 else 6 end
    limit 1;
  end if;

  if effective_role is null or effective_limit is null then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'role_unconfigured');
  end if;

  -- The reward bonus raises the platform entitlement only. The organization
  -- cap and the 200 ceiling then bound the result; a cap of 0 stops Compass
  -- for that role exactly like the organization switch.
  organization_cap := private.compass_organization_cap(p_user_id, quota_organization);
  if organization_cap is null or organization_cap <= 0 then
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'disabled');
  end if;
  effective_limit := least(
    200,
    effective_limit + private.compass_ai_reward_quota_bonus(p_user_id),
    organization_cap
  );

  delete from public.member_ai_requests
  where created_at < now() - interval '2 hours';

  select pg_catalog.count(*)::integer into recent_user_count
  from public.member_ai_requests
  where user_id = p_user_id
    and created_at >= now() - interval '1 hour';
  if recent_user_count >= effective_limit then
    perform private.mesh_usage_bump(p_user_id, 'compass_rate_limited');
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'role',
                                         'role', effective_role, 'limit', effective_limit);
  end if;

  select pg_catalog.count(*)::integer into recent_global_count
  from public.member_ai_requests
  where created_at >= now() - interval '1 hour';
  if recent_global_count >= 200 then
    perform private.mesh_usage_bump(p_user_id, 'compass_rate_limited');
    return pg_catalog.jsonb_build_object('id', null, 'cause', 'shared');
  end if;

  insert into public.member_ai_requests (user_id, compass_role, compass_limit, compass_organization_id, compass_gateway, compass_model)
  values (p_user_id, effective_role, effective_limit, quota_organization, p_gateway, p_model)
  returning id into reservation_id;

  return pg_catalog.jsonb_build_object('id', reservation_id, 'cause', null,
                                       'role', effective_role, 'limit', effective_limit,
                                       'organization_id', quota_organization);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.compass_ai_dispatch_gate(p_request_id uuid, p_user_id uuid, p_gateway text, p_model text, p_zero_data_retention boolean, p_disallow_prompt_training boolean, p_phase text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_request_id is null or p_user_id is null then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'reservation');
  end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  request_row public.member_ai_requests%rowtype;
  policy public.compass_ai_policy%rowtype;
  latest_attestation public.compass_ai_provider_attestations%rowtype;

  quota_organization uuid;
  quota_resolution text;
  organization_cap integer;
  assigned_role_count integer := 0;
  configured_role_count integer := 0;
  effective_limit integer;
  recent_user_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-ai-global', 509)
  );

  select q.organization_id, q.resolution into quota_organization, quota_resolution
  from private.compass_quota_organization(p_user_id) q;

  select r.* into request_row
  from public.member_ai_requests r
  where r.id = p_request_id and r.user_id = p_user_id
  for update;
  if request_row.id is null
     or request_row.compass_role is null
     or request_row.compass_limit is null
     or p_phase not in ('embedding', 'primary')
     or request_row.created_at < pg_catalog.now() - interval '5 minutes'
     or request_row.compass_gateway is distinct from p_gateway
     or request_row.compass_model is distinct from p_model
     or quota_resolution in ('ambiguous', 'unresolved')
     or request_row.compass_organization_id is distinct from quota_organization
     or (p_phase in ('embedding', 'primary') and request_row.dispatch_authorized_at is not null)
     or (p_phase = 'embedding' and request_row.embedding_authorized_at is not null)
     or not exists (select 1 from auth.users u where u.id = p_user_id and u.deleted_at is null
       and (u.banned_until is null or u.banned_until <= pg_catalog.now())) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'reservation');
  end if;

  select p.* into policy
  from public.compass_ai_policy p
  where p.id = true;
  if policy.id is null
     or not (p_zero_data_retention is true
             and p_disallow_prompt_training is true)
     or not private.compass_ai_provider_permitted(p_user_id, p_gateway, p_model, policy.gateway, policy.model)
     or not (policy.zero_data_retention is true
             and policy.disallow_prompt_training is true) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'config');
  end if;
  if policy.enabled is not true then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;
  -- The organization switch is re-read in every phase (embedding and
  -- primary). A pause is a terminal refusal.
  if quota_organization is not null
     and not private.organization_feature_enabled(quota_organization, 'features.ai_assistant.enabled') then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;

  select a.* into latest_attestation
  from public.compass_ai_provider_attestations a
  where a.gateway = policy.gateway
    and a.model = policy.model
    and a.zero_data_retention = policy.zero_data_retention
    and a.disallow_prompt_training = policy.disallow_prompt_training
  order by sequence_no desc
  limit 1;
  if latest_attestation.id is null
     or not (latest_attestation.status = 'verified'
             and latest_attestation.expires_at > now()) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'unattested');
  end if;

  select pg_catalog.count(*)::integer into assigned_role_count
  from public.organization_role_grants r
  where r.user_id = p_user_id
    and r.organization_id = quota_organization
    and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp') or (r.role = 'regional_rep' and not exists (select 1 from public.organization_role_grants other where other.user_id = r.user_id and other.organization_id = r.organization_id and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))));
  if assigned_role_count = 0 then
    select l.hourly_limit into effective_limit
    from public.compass_ai_role_limits l where l.role = 'member';
    configured_role_count := case when found then 1 else 0 end;
    if configured_role_count <> 1 then
      return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role_unconfigured');
    end if;
  else
    select pg_catalog.count(*)::integer, pg_catalog.min(l.hourly_limit)
      into configured_role_count, effective_limit
    from public.organization_role_grants r
    join public.compass_ai_role_limits l on l.role = r.role
    where r.user_id = p_user_id
    and r.organization_id = quota_organization
      and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp') or (r.role = 'regional_rep' and not exists (select 1 from public.organization_role_grants other where other.user_id = r.user_id and other.organization_id = r.organization_id and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))));
    if configured_role_count <> assigned_role_count then
      return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role_unconfigured');
    end if;
  end if;

  -- Same final calculation as the reservation: the reward bonus on the
  -- platform entitlement, then the current organization cap and the ceiling.
  -- A cap lowered to 0 after the reservation stops the dispatch.
  organization_cap := private.compass_organization_cap(p_user_id, quota_organization);
  if organization_cap is null or organization_cap <= 0 then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;
  effective_limit := least(
    200,
    effective_limit + private.compass_ai_reward_quota_bonus(p_user_id),
    organization_cap
  );

  select pg_catalog.count(*)::integer into recent_user_count
  from public.member_ai_requests
  where user_id = p_user_id
    and created_at >= now() - interval '1 hour';
  if effective_limit is null or recent_user_count > effective_limit then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role');
  end if;

  if p_phase = 'primary' then
    update public.member_ai_requests set dispatch_authorized_at = now(), compass_limit = effective_limit
      where id = request_row.id;
    perform private.mesh_usage_bump(p_user_id, 'compass_requests');
  elsif p_phase = 'embedding' then
    update public.member_ai_requests set embedding_authorized_at = now() where id = request_row.id;
  end if;

  return pg_catalog.jsonb_build_object('authorized', true, 'cause', null,
                                       'evidence_ref', latest_attestation.evidence_ref, 'organization_id', quota_organization);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.pulse_chart_context(p_hat text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; staff jsonb;
begin
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  -- #14987 (r1o2): a Regional rep's organization is the one region reach uses,
  -- so a rep with no chapter membership still reads its region.
  org := case when p_hat = 'regional_rep' then private.current_mobile_staff_organization()
    else private.current_member_organization() end;
  if org is null or not private.is_organization_member(org) or not private.organization_is_union(org) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if p_hat = 'member' then return org; end if;
  staff := public.get_my_mobile_staff_scope();
  if p_hat is null or p_hat not in ('steward','coordinator','regional_rep','advisor','vp','president','secretary','admin','treasurer')
    or coalesce((staff->>'staffAuthorized')::boolean, false) is not true
    or staff->>'organizationId' is distinct from org::text
    or not (coalesce(staff->'roles','[]'::jsonb) ? p_hat or coalesce(staff->'chapterRoles','[]'::jsonb) ? p_hat) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  -- #14987: a Regional rep reads Pulse only for the
  -- chapters its assigned region covers, and nothing with no region. Nested so
  -- other hats never plan the region query.
  if p_hat = 'regional_rep' then
    if not exists (select 1 from public.chapters c
        where c.organization_id = org and private.regional_chapter_covers(org, c.id)) then
      raise exception 'Pulse for a Regional rep needs an assigned region. An Advisor or Admin assigns one.' using errcode = '42501';
    end if;
  end if;
  return org;
end;
$function$;

CREATE OR REPLACE FUNCTION private.pulse_chart_spec(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; measure text; unit_id uuid;
begin
  org := private.pulse_chart_context(p_hat);
  if pg_catalog.jsonb_typeof(p_spec) is distinct from 'object'
    or p_spec->'version' is distinct from '1'::jsonb
    or (p_spec - array['version','measure','breakdown','period','form','unitID','caseType','level']) <> '{}'::jsonb
    or not (p_spec ?& array['measure','breakdown','period','form']) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  measure := p_spec->>'measure';
  if measure is null or measure not in ('my_actions','published_actions','meeting_turnout','visible_cases')
    or p_spec->>'form' is null or p_spec->>'form' not in ('bars','line','stack','meter','table')
    or p_spec->>'period' is null or p_spec->>'period' not in ('3m','6m','12m')
    or p_spec->>'breakdown' is null or p_spec->>'breakdown' not in ('month','meeting','unit') then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  if measure = 'visible_cases' and p_hat in ('member','regional_rep') then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if p_spec ? 'level' and (p_spec->>'level' is null or p_spec->>'level' not in ('chapter','local','region')) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  -- #14987 (R7.5A): the region level is the Regional rep's only staff level;
  -- no other role reads it, and the Regional rep reads no other staff level.
  if (coalesce(p_spec->>'level','chapter') = 'region') <> (p_hat = 'regional_rep' and measure <> 'my_actions') then
    raise exception 'A Regional rep reads Pulse for its region''s chapters only.' using errcode = '42501';
  end if;
  if p_spec->>'level' = 'local' and (p_hat in ('member','regional_rep') or not private.has_organization_role(org,array[p_hat])) then
    raise exception 'local chart unavailable' using errcode = '42501';
  end if;
  if (p_spec->>'breakdown' = 'unit' or p_spec ? 'unitID') and p_hat <> 'admin' then
    raise exception 'unit chart unavailable' using errcode = '42501';
  end if;
  if (p_spec->>'breakdown' = 'meeting' and measure <> 'meeting_turnout')
    or (measure = 'my_actions' and (p_spec->>'breakdown' <> 'month' or p_spec ? 'unitID' or p_spec ? 'caseType' or p_spec->>'level' in ('local','region')))
    or (p_spec ? 'caseType' and (measure <> 'visible_cases' or p_spec->>'caseType' is null
      or p_spec->>'caseType' not in ('Discipline','Scheduling','Telework','Safety','Pay','Other'))) then
    raise exception 'invalid chart specification' using errcode = '22023';
  end if;
  -- #14987 (r2o3): region figures never read p_chapter, and pulse_chart_context
  -- has checked the Regional rep's role; it needs no current chapter.
  if p_hat is distinct from 'regional_rep' and (not exists (select 1 from public.chapters c where c.id = p_chapter and c.organization_id = org)
    or not (exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = p_chapter and m.status = 'active')
      or (p_hat <> 'member' and private.has_organization_role(org,array[p_hat])))) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if p_spec ? 'unitID' then
    begin unit_id := (p_spec->>'unitID')::uuid;
    exception when invalid_text_representation then raise exception 'invalid chart specification' using errcode = '22023'; end;
    if unit_id is null or not exists (select 1 from private.chapter_units u
      where u.id = unit_id and u.organization_id = org and (u.chapter_id = p_chapter or p_spec->>'level' = 'local')) then
      raise exception 'chart unavailable' using errcode = '42501';
    end if;
  end if;
  return case when unit_id is null then p_spec else p_spec || pg_catalog.jsonb_build_object('unitID',unit_id::text) end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.pulse_chart_values(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid; spec jsonb; measure text; privacy_floor integer; rows jsonb; safe boolean;
  first_month timestamptz; selected_month timestamptz; explanation text; local_level boolean;
  region_level boolean; region_chapters text[] := array[]::text[];
begin
  perform private.lock_case_graph_read();
  org := private.pulse_chart_context(p_hat);
  spec := private.pulse_chart_spec(p_spec, p_hat, p_chapter);
  measure := spec->>'measure';
  local_level := coalesce(spec->>'level','chapter') = 'local';
  -- #14987 (R7.5A): the Regional rep's region level counts the chapters its
  -- assigned region covers; every cell keeps the same privacy floor.
  region_level := coalesce(spec->>'level','chapter') = 'region';
  if region_level then
    region_chapters := coalesce(array(select c.id from public.chapters c
      where c.organization_id = org and private.regional_chapter_covers(org, c.id)), array[]::text[]);
  end if;
  if measure <> 'my_actions' and private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'rows','[]'::jsonb,'countedFrom','Complete the quarterly survey to see aggregate figures.','privacyFloor',10);
  end if;
  privacy_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
  first_month := (pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York') - interval '11 months') at time zone 'America/New_York';
  -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
  selected_month := (pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York')
    -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
    - case spec->>'period' when '3m' then interval '2 months' when '6m' then interval '5 months' else interval '11 months' end) at time zone 'America/New_York';
  explanation := case measure
    when 'my_actions' then 'Your recorded collective-action sign-ups, grouped by Eastern calendar month. Other people and product analytics are excluded.'
    when 'published_actions' then 'Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded.'
    when 'meeting_turnout' then 'Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded.'
    else 'Recorded cases in this chapter that your current staff role may read. Restricted or hidden cases outside that scope are excluded. Counts describe filings, not outcomes.' end;
  if local_level then explanation := pg_catalog.replace(explanation,'this chapter','your local');
    explanation := pg_catalog.replace(explanation,'chapter meetings','authorized meetings in your local'); end if;
  if region_level then explanation := pg_catalog.replace(explanation,'this chapter','the chapters your region covers');
    explanation := pg_catalog.replace(explanation,'chapter meetings','meetings you may see in the chapters your region covers'); end if;
  if spec ? 'unitID' then explanation := 'Unit: ' || (select u.name || ' · ' || c.name
    from private.chapter_units u join public.chapters c on c.id = u.chapter_id and c.organization_id = org
    where u.organization_id = org and u.id = (spec->>'unitID')::uuid) || '. ' || explanation; end if;
  if spec ? 'caseType' then explanation := 'Case type: ' || (spec->>'caseType') || '. ' || explanation; end if;
  if spec ? 'unitID' or spec->>'breakdown' = 'unit' then
    explanation := explanation || ' Units use current workplace details shared with administrators; private or unmatched details remain unassigned.';
  end if;
  with source as materialized (
    select p.user_id, p.joined_at as at, ''::text as meeting, ''::text as meeting_label, ''::text as kind, a.chapter_id as chapter
    from public.digital_action_participants p join public.digital_actions a on a.id = p.action_id and a.organization_id = p.organization_id
    where measure in ('my_actions','published_actions') and p.organization_id = org and p.joined_at >= first_month and p.joined_at <= pg_catalog.now()
      and (case when measure = 'my_actions' then p.user_id = auth.uid()
        else (case when region_level then a.chapter_id = any(region_chapters) else (a.chapter_id = p_chapter or local_level) end) and a.status in ('published','closed') end)
    union all
    select ch.user_id, e.starts_at, e.id,
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.to_char(e.starts_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') || ' · ' || e.title, ''::text, e.chapter_id
    from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
    join public.chapters event_chapter on event_chapter.id = e.chapter_id
    where measure = 'meeting_turnout' and event_chapter.organization_id = org and (case when region_level then e.chapter_id = any(region_chapters) else (e.chapter_id = p_chapter or local_level) end)
      and e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= first_month and e.starts_at <= pg_catalog.now()
      and private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies)
    union all
    select c.user_id, c.created_at, ''::text, ''::text, case when c.case_type in ('Discipline','Scheduling','Telework','Safety','Pay') then c.case_type else 'Other' end, c.chapter_id
    from public.member_cases c
    where measure = 'visible_cases' and c.organization_id = org and (case when region_level then c.chapter_id = any(region_chapters) else (c.chapter_id = p_chapter or local_level) end)
      and c.created_at >= first_month and c.created_at <= pg_catalog.now() and private.casework_staff_can_access(c.id)
      and (p_hat <> 'steward' or c.user_id in (select private.staff_visible_member_ids('steward')))
  ), attributed as materialized (
    -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
    select s.*, pg_catalog.date_trunc('month',s.at at time zone 'America/New_York') as month,
      coalesce(u.id::text,'unassigned') as unit,
      coalesce(u.name,'Unassigned unit') || case when local_level or region_level then ' · ' || coalesce(chapter.name,'Organization-wide') else '' end as unit_name
    from source s
    left join public.member_profile_details d on d.user_id = s.user_id and d.details_visibility = 'admins' and p_hat = 'admin'
    left join private.chapter_units u on u.organization_id = org and u.chapter_id = s.chapter and u.name = d.worksite
    left join public.chapters chapter on chapter.id = s.chapter and chapter.organization_id = org
  ), cells as (
    select month, meeting, kind, unit, chapter, pg_catalog.count(distinct user_id) as people
    from attributed group by month, meeting, kind, unit, chapter
  ), selected as (
    select case spec->>'breakdown' when 'unit' then a.unit_name when 'meeting' then a.meeting_label else pg_catalog.to_char(a.month,'YYYY-MM') end as label,
      pg_catalog.count(*)::integer as value
    from attributed a where a.at >= selected_month
      and (not (spec ? 'unitID') or a.unit = spec->>'unitID') and (not (spec ? 'caseType') or a.kind = spec->>'caseType')
    group by 1, case when spec->>'breakdown' = 'meeting' then a.meeting end
  ), plotted as (
    select label,value from selected where spec->>'breakdown' <> 'month'
    union all
    select pg_catalog.to_char(m.month,'YYYY-MM'),coalesce(s.value,0)
    from pg_catalog.generate_series(
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.date_trunc('month',selected_month at time zone 'America/New_York'),
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York'),interval '1 month') m(month)
    left join selected s on s.label = pg_catalog.to_char(m.month,'YYYY-MM')
    where spec->>'breakdown' = 'month'
  )
  select coalesce((select pg_catalog.bool_and(people >= privacy_floor) from cells),true),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'value',value) order by label) from plotted),'[]'::jsonb)
    into safe, rows;
  return pg_catalog.jsonb_build_object('rows',case when safe or measure = 'my_actions' then rows else '[]'::jsonb end,
    'withheld',not safe and measure <> 'my_actions','privacyFloor',privacy_floor,'person',measure = 'my_actions',
    'countedFrom',explanation,'period',spec->>'period','form',spec->>'form');
end;
$function$;

CREATE OR REPLACE FUNCTION public.pulse_chart_options(p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  return pg_catalog.jsonb_build_object('levels',case when p_hat = 'regional_rep' then pg_catalog.jsonb_build_array('region')
      when p_hat <> 'member' and private.has_organization_role(org,array[p_hat])
      then pg_catalog.jsonb_build_array('chapter','local') else pg_catalog.jsonb_build_array('chapter') end,
    'measures',case when p_hat in ('member','regional_rep')
    then pg_catalog.jsonb_build_array('my_actions','published_actions','meeting_turnout')
    else pg_catalog.jsonb_build_array('my_actions','published_actions','meeting_turnout','visible_cases') end,
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name || ' · ' || chapter.name,
        'current',u.chapter_id = private.current_member_chapter()) order by chapter.name,u.name,u.id)
      from private.chapter_units u join public.chapters chapter on chapter.id = u.chapter_id and chapter.organization_id = org
      where p_hat = 'admin' and u.organization_id = org and (u.chapter_id = private.current_member_chapter()
        or private.has_organization_role(org,array['admin']))),'[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_pulse_charts(p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; staff jsonb; chart record; result jsonb := '[]'::jsonb;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- The staff resolver safely supports a chapterless platform membership;
  -- ambiguous or inactive organization selections still fail the usual gate.
  org := private.current_mobile_staff_organization();
  if private.organization_is_platform(org) then
    perform private.member_pin_require_full_session();
    if not private.is_organization_member(org) then
      raise exception 'chart unavailable' using errcode = '42501';
    end if;
    if p_hat = 'member' then return result; end if;
    staff := public.get_my_mobile_staff_scope();
    if p_hat is null or p_hat not in ('steward','coordinator','regional_rep','advisor','vp','president','secretary','admin','treasurer')
      or coalesce((staff->>'staffAuthorized')::boolean, false) is not true
      or staff->>'organizationId' is distinct from org::text
      or not (coalesce(staff->'roles','[]'::jsonb) ? p_hat or coalesce(staff->'chapterRoles','[]'::jsonb) ? p_hat) then
      raise exception 'chart unavailable' using errcode = '42501';
    end if;
    return result;
  end if;
  org := private.pulse_chart_context(p_hat);
  -- #14987 (R7.5A): a Regional rep has no saved Pulse charts; Pulse is read only for it.
  if p_hat = 'regional_rep' then return result; end if;
  for chart in select c.id from private.pulse_saved_charts c where c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null
    order by c.pinned desc,c.created_at,c.id limit 30 loop
    begin result := result || pg_catalog.jsonb_build_array(public.read_pulse_chart(chart.id,p_hat));
    exception when insufficient_privilege or invalid_parameter_value then
      -- An old staff spec is unavailable after a role revocation, but remains
      -- removable by its owner; no previously fetched figures are returned.
      result := result || (select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',c.id,'title',c.title,'spec',c.spec,'scope',c.scope,'pinned',c.pinned,'home',c.home,'owned',true,'unavailable',true)) from private.pulse_saved_charts c where c.id = chart.id);
    end;
  end loop;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_pulse_chart(p_id uuid, p_title text, p_spec jsonb, p_scope text, p_pinned boolean, p_home boolean, p_hat text, p_create_key uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; chapter text; checked jsonb; result uuid;
  stamp_ms bigint;
  accept_floor uuid;
  retain_floor uuid;
  future_ceiling uuid;
  payload_hash bytea;
  prior private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_chart_context(p_hat);
  chapter := private.current_member_chapter();
  checked := private.pulse_chart_spec(p_spec,p_hat,chapter);
  if p_scope is null or p_scope not in ('personal','chapter','organization')
    or (checked->>'measure' = 'my_actions' and p_scope <> 'personal') or (p_scope = 'organization' and p_hat = 'member') then
    raise exception 'chart cannot be shared in that scope' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  -- A UUIDv7 orders by its 48-bit Unix millisecond prefix. Compare against
  -- server wall time after taking the lock, even for a delayed transaction.
  stamp_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  accept_floor := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms - 86400000),12,'0') || '00000000000000000000')::uuid;
  -- Keep receipts for an extra hour to cover ordinary server clock adjustments.
  retain_floor := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms - 90000000),12,'0') || '00000000000000000000')::uuid;
  -- Check before cleanup and the cap. The original create may have filled the
  -- last slot. A reused key must never write over a saved chart.
  if p_id is null and p_create_key is not null then
    if pg_catalog.substr(p_create_key::text,15,1) <> '7'
      or pg_catalog.substr(p_create_key::text,20,1) not in ('8','9','a','b') then
      raise exception 'invalid chart create key' using errcode = '22023';
    end if;
    if p_create_key < accept_floor then
      raise exception 'chart create key expired' using errcode = '22023';
    end if;
    future_ceiling := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms + 300001),12,'0') || '00000000000000000000')::uuid;
    if p_create_key >= future_ceiling then
      raise exception 'invalid chart create key time' using errcode = '22023';
    end if;
    -- Compare to the original create even if the owner has since edited it.
    payload_hash := pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.jsonb_build_array(pg_catalog.btrim(p_title),checked,p_scope,
        coalesce(p_pinned,false),coalesce(p_pinned,false) and coalesce(p_home,false))::text, 'UTF8'));
    select * into prior from private.pulse_saved_charts c
      where c.owner_id = auth.uid() and c.create_key = p_create_key;
    if found then
      if prior.organization_id is distinct from org or prior.chapter_id is distinct from chapter
        or prior.deleted_at is not null then
        raise exception 'chart unavailable' using errcode = '42501';
      end if;
      if prior.create_payload_hash is distinct from payload_hash then
        raise exception 'chart create key already used for another draft' using errcode = '22023';
      end if;
      return prior.id;
    end if;
  end if;

  -- Retire expired-undo chart content. Expired receipts can be reclaimed
  -- across the owner's workspaces because they contain no chart content.
  delete from private.pulse_saved_charts where owner_id = auth.uid() and archived_at is null and deleted_at is not null
    and ((create_key < retain_floor and create_payload_hash is null)
      or (organization_id = org and deleted_at <= pg_catalog.now() - interval '30 seconds'
        and (create_key is null or create_key < retain_floor)));
  update private.pulse_saved_charts set title = 'Deleted chart', spec = '{}'::jsonb, notes = '{}'::jsonb, goal = null,
    scope = 'personal', pinned = false, home = false, create_payload_hash = null
  where owner_id = auth.uid() and organization_id = org and archived_at is null and create_key >= retain_floor
    and create_payload_hash is not null and deleted_at <= pg_catalog.now() - interval '30 seconds';
  if p_id is null then
    -- Count live and deleted receipts together, globally for this owner.
    -- Refuse fresh keys at capacity instead of evicting a retryable key.
    if p_create_key is not null and (select pg_catalog.count(*) from private.pulse_saved_charts
      where owner_id = auth.uid() and create_key >= retain_floor) >= 256 then
      raise exception 'chart create retry limit reached' using errcode = '22023';
    end if;
    if (select pg_catalog.count(*) from private.pulse_saved_charts where owner_id = auth.uid()
      and organization_id = org and chapter_id = chapter and deleted_at is null) >= 30 then
      raise exception 'chart limit reached' using errcode = '22023';
    end if;
    insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec,scope,pinned,home,create_key,create_payload_hash)
      values(org,chapter,auth.uid(),pg_catalog.btrim(p_title),checked,p_scope,coalesce(p_pinned,false),coalesce(p_pinned,false) and coalesce(p_home,false),p_create_key,payload_hash) returning id into result;
  else
    update private.pulse_saved_charts set title = pg_catalog.btrim(p_title),spec = checked,scope = p_scope,
      pinned = coalesce(p_pinned,false), home = coalesce(p_pinned,false) and coalesce(p_home,false), updated_at = pg_catalog.now()
    where id = p_id and owner_id = auth.uid() and organization_id = org and chapter_id = chapter and deleted_at is null returning id into result;
    if result is null then raise exception 'chart unavailable' using errcode = '42501'; end if;
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_pulse_chart_goal(p_id uuid, p_goal integer, p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; chart private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_chart_context(p_hat);
  if p_goal is not null and p_goal not between 1 and 999 then
    raise exception 'invalid monthly goal' using errcode = '22023';
  end if;
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null for update;
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;
  if p_goal is not null and chart.spec->>'breakdown' is distinct from 'month' then
    raise exception 'goals need a monthly chart' using errcode = '22023';
  end if;
  update private.pulse_saved_charts set goal = case when p_goal is null then null
    else pg_catalog.jsonb_build_object('value',p_goal,'basis',private.pulse_chart_basis(chart.scope,chart.spec)) end
  where id = chart.id;
  return pg_catalog.jsonb_build_object('goal',p_goal);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_pulse_chart_note(p_id uuid, p_month text, p_revision integer, p_action text, p_text text, p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; chart private.pulse_saved_charts%rowtype; prior jsonb; basis jsonb; body text; next jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_chart_context(p_hat);
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid note month' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('save','publish','withdraw','remove') then
    raise exception 'unknown note action' using errcode = '22023';
  end if;
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null for update;
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;
  if chart.spec->>'breakdown' is distinct from 'month' then
    raise exception 'notes need a monthly chart' using errcode = '22023';
  end if;
  prior := coalesce(chart.notes->p_month,pg_catalog.jsonb_build_object('text','','shared',false,'revision',0));
  if p_revision is distinct from (prior->>'revision')::integer then
    raise exception 'someone else has changed this since' using errcode = 'PT409';
  end if;
  basis := private.pulse_chart_basis(chart.scope,chart.spec);
  if p_action = 'save' then
    body := pg_catalog.btrim(coalesce(p_text,''));
    if pg_catalog.char_length(body) not between 1 and 100 or body ~ '[[:cntrl:]<>]' then
      raise exception 'invalid note' using errcode = '22023';
    end if;
    if not (chart.notes ? p_month) and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(chart.notes)) >= 120 then
      raise exception 'note limit reached' using errcode = '22023';
    end if;
    next := pg_catalog.jsonb_build_object('text',body,'shared',false,'revision',(prior->>'revision')::integer + 1);
  elsif coalesce(prior->>'text','') = '' then
    raise exception 'note unavailable' using errcode = '22023';
  elsif p_action = 'publish' then
    if chart.scope = 'personal' or chart.spec->>'measure' = 'my_actions' then
      raise exception 'personal charts cannot be shared' using errcode = '42501';
    end if;
    if (coalesce((prior->>'shared')::boolean,false) and prior->'basis' = basis) or p_text is distinct from prior->>'text' then
      raise exception 'review the saved note' using errcode = 'PT409';
    end if;
    next := pg_catalog.jsonb_build_object('text',prior->>'text','shared',true,'revision',(prior->>'revision')::integer + 1,'basis',basis);
  elsif p_action = 'withdraw' then
    next := pg_catalog.jsonb_build_object('text',prior->>'text','shared',false,'revision',(prior->>'revision')::integer + 1);
  else
    next := pg_catalog.jsonb_build_object('text','','shared',false,'revision',(prior->>'revision')::integer + 1);
  end if;
  update private.pulse_saved_charts set notes = pg_catalog.jsonb_set(notes,array[p_month],next) where id = chart.id;
  return pg_catalog.jsonb_build_object('month',p_month,'text',next->>'text','shared',(next->>'shared')::boolean,
    'revision',(next->>'revision')::integer);
end;
$function$;

CREATE OR REPLACE FUNCTION public.share_pulse_chart(p_id uuid, p_hat text, p_kind text, p_target uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare chart jsonb; body text; source uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  chart := public.read_pulse_chart(p_id,p_hat,true);
  if chart->>'owned' <> 'true' or chart->'figures'->>'locked' = 'true' then
    raise exception 'chart cannot be shared' using errcode = '42501';
  end if;
  body := '[pulse-chart:' || p_id::text || ']';
  if p_kind = 'chapter' then
    if chart->>'scope' <> 'chapter' or not exists (
      select 1 from public.chapter_threads t join public.chapter_spaces s on s.id = t.space_id
      where t.id = p_target and t.status = 'open' and t.chapter_id = private.current_member_chapter()
        and t.chapter_id = (select c.chapter_id from private.pulse_saved_charts c where c.id = p_id)
        and private.can_read_chapter_space(s) is true) then
      raise exception 'chart destination unavailable' using errcode = '42501';
    end if;
    perform private.message_action_admit();
    insert into public.chapter_thread_posts(thread_id,body) values(p_target,body);
  elsif p_kind = 'message' then
    if private.can_actor_send_private_message(auth.uid(),p_target,'member') then
      perform public.send_member_message(p_target,body);
    else
      select m.id into source from public.member_messages m where m.conversation_id = p_target
        and m.redacted_at is null and private.current_actor_can_read_message_source('private',m.id,null,null)
        order by m.created_at desc,m.id desc limit 1;
      if source is null then raise exception 'chart destination unavailable' using errcode = '42501'; end if;
      perform public.reply_to_member_message('private',source,body);
    end if;
  else raise exception 'invalid destination' using errcode = '22023'; end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.restore_pulse_chart(p_id uuid, p_hat text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; chapter text; chart private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_chart_context(p_hat);
  chapter := private.current_member_chapter();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  select c.* into chart from private.pulse_saved_charts c
    where c.id = p_id and c.owner_id = auth.uid() and c.organization_id = org
      and c.chapter_id = chapter and c.archived_at is not null for update;
  if not found or (chart.scope = 'organization' and p_hat = 'member') then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  -- A role or unit can have changed since the chart was saved.
  begin
    perform private.pulse_chart_spec(chart.spec,p_hat,chapter);
  exception when insufficient_privilege or invalid_parameter_value then
    raise exception 'chart unavailable' using errcode = '42501';
  end;
  if (select pg_catalog.count(*) from private.pulse_saved_charts c
    where c.owner_id = auth.uid() and c.organization_id = org and c.chapter_id = chapter
      and c.deleted_at is null) >= 30 then
    raise exception 'chart limit reached' using errcode = '22023';
  end if;
  update private.pulse_saved_charts
  set archived_at = null, deleted_at = null, updated_at = pg_catalog.now()
  where id = chart.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_pulse_history(p_hat text, p_week_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  week_limit integer := greatest(12, least(coalesce(p_week_count, 12), 53));
  org uuid; chapter text; local_level boolean; meetings_visible boolean; weeks date[]; first_week date; series jsonb; current_floor integer; open_month date;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'weeks','[]'::jsonb,'series','[]'::jsonb,'canLoadOlder',false);
  end if;
  current_floor := greatest(10,coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: weekly snapshots and whole-month publication use the same stored Eastern reporting calendar.
  open_month := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;
  chapter := private.current_member_chapter();
  -- #14987 (R7.5A): the weekly history has no region row; a Regional rep keeps
  -- member-level reach here (its own chapter when it is a member of it).
  local_level := p_hat not in ('member','regional_rep') and private.has_organization_role(org,array[p_hat]);
  -- #14987 (r1o2): a Regional rep with no chapter of its own has no member-level
  -- history to show; it gets an empty history, not a refusal.
  if p_hat = 'regional_rep' and chapter is null then
    return pg_catalog.jsonb_build_object('weeks','[]'::jsonb,'series','[]'::jsonb,'canLoadOlder',false);
  end if;
  if chapter is null or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
    or not (local_level or exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = chapter and m.status = 'active')) then
    raise exception 'history unavailable' using errcode = '42501';
  end if;
  meetings_visible := coalesce(private.member_can_access_event_scope(chapter, false, false), false);
  select pg_catalog.array_agg(w.week_start order by w.week_start) into weeks from (
    select distinct s.week_start from private.pulse_weekly_snapshots s where s.organization_id = org
    order by s.week_start desc limit week_limit) w;
  select pg_catalog.min(s.week_start) into first_week from private.pulse_weekly_snapshots s where s.organization_id = org;
  with levels as (
    select chapter as chapter_id, 'chapter'::text as level
    union all select null::text, 'local' where local_level
  ), shown as (
    -- The organization row stands for the cube: a withheld week is withheld
    -- for every chapter of that organization and measure.
    select m.measure, w.week, not exists (
      select 1 from pg_catalog.generate_series(
          pg_catalog.date_trunc('month', w.week::timestamp), pg_catalog.date_trunc('month', (w.week + 6)::timestamp), interval '1 month') month(start)
      where month.start::date >= open_month or exists (
        select 1 from pg_catalog.generate_series(pg_catalog.date_trunc('week', month.start),
            month.start + interval '1 month' - interval '1 day', interval '7 days') touching(start)
        where not exists (select 1 from private.pulse_weekly_snapshots t where t.organization_id = org and t.chapter_id is null
          and t.measure = m.measure and t.week_start = touching.start::date and not t.withheld and t.privacy_floor >= current_floor))) as ready
    from pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
  ), points as (
    select l.level, m.measure, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'week',pg_catalog.to_char(w.week,'YYYY-MM-DD'),
        'value',case when r.ready and s.privacy_floor >= current_floor then s.value end,
        'withheld',coalesce(s.withheld or s.privacy_floor < current_floor,false),
        'pending',s.week_start is not null and not s.withheld and s.privacy_floor >= current_floor and not r.ready,
        'recorded',s.week_start is not null) order by w.week) as points
    from levels l cross join pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
    join shown r on r.measure = m.measure and r.week = w.week
    left join private.pulse_weekly_snapshots s on s.organization_id = org and s.chapter_id is not distinct from l.chapter_id
      and s.week_start = w.week and s.measure = m.measure
    where m.measure <> 'meeting_checkins' or (l.level = 'chapter' and meetings_visible)
    group by l.level, m.measure
  )
  -- Direction compares the last two shown weeks only when they are adjacent.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('level',p.level,'measure',p.measure,'points',p.points,
      'direction',(select case when pg_catalog.count(*) < 2 or pg_catalog.max(x.week) - pg_catalog.min(x.week) <> 7 then null
          when pg_catalog.max(x.value) filter (where x.n = 1) > pg_catalog.max(x.value) filter (where x.n = 2) then 'up'
          when pg_catalog.max(x.value) filter (where x.n = 1) < pg_catalog.max(x.value) filter (where x.n = 2) then 'down' else 'flat' end
        from (select (e->>'week')::date as week, (e->>'value')::integer as value,
            pg_catalog.row_number() over (order by e->>'week' desc) as n
          from pg_catalog.jsonb_array_elements(p.points) e where pg_catalog.jsonb_typeof(e->'value') = 'number') x where x.n <= 2))
      order by p.level, p.measure),'[]'::jsonb)
  into series from points p;
  return pg_catalog.jsonb_build_object('locked',false,
    'privacyFloor',current_floor,
    'canLoadOlder',meetings_visible and week_limit < 53 and coalesce(first_week < weeks[1], false),
    'since',pg_catalog.to_char(first_week,'YYYY-MM-DD'),'complete',coalesce(pg_catalog.array_length(weeks,1),0) >= 12,
    'weeks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_char(w,'YYYY-MM-DD') order by w) from pg_catalog.unnest(weeks) w),'[]'::jsonb),
    'series',series);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_health_portfolio()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  return (
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'chapterId', chapter.id,
    'chapterName', chapter.name,
    'databaseDate', private.chapter_local_day(chapter.id),
    'measuredOn', latest.measured_on,
    'cohortProtected', coalesce(latest.member_count, 0) < private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor'),
    'memberCount', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.member_count else null end,
    'score', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.score else null end,
    'recordedAt', latest.created_at,
    'recordedBy', case when latest.id is null then null else coalesce(
      nullif(pg_catalog.btrim(snapshot_creator.full_name), ''), 'Former staff member') end,
    'revisedAt', latest.updated_at,
    'revisedBy', case when latest.updated_at is null then null else coalesce(
      nullif(pg_catalog.btrim(snapshot_reviser.full_name), ''), 'Former staff member') end,
    'drivers', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then pg_catalog.jsonb_build_object(
      'participation', latest.participation,
      'caseTimeliness', latest.case_timeliness,
      'stewardCapacity', latest.steward_capacity,
      'trainingCoverage', latest.training_coverage,
      'communicationReach', latest.communication_reach,
      'governanceReadiness', latest.governance_readiness
    ) else null end,
    'trend', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'measuredOn', trend.measured_on, 'score', trend.score
      ) order by trend.measured_on)
      from (
        select snapshot.measured_on, snapshot.score
        from public.chapter_health_snapshots snapshot
        where snapshot.chapter_id = chapter.id and snapshot.member_count >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor')
        order by snapshot.measured_on desc limit 12
      ) trend
    ), '[]'::jsonb) else '[]'::jsonb end,
    -- #14987 (r1o4): whether this reader may record measurements and coaching
    -- for the chapter; a covered region chapter is read only.
    'canManage', private.can_manage_chapter_health(chapter.id),
    'coaching', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', coaching.id,
        'summary', coaching.summary,
        'nextAction', coaching.next_action,
        'attentionLevel', coaching.attention_level,
        'createdAt', coaching.created_at,
        'authorName', coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Former staff member')
      ) order by coaching.created_at desc)
      from (
        select * from public.chapter_health_coaching health_coaching
        where health_coaching.chapter_id = chapter.id
        order by health_coaching.created_at desc limit 20
      ) coaching
      left join public.member_profiles profile on profile.id = coaching.author_id
    ), '[]'::jsonb)
  ) order by
      case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.score else null end nulls last,
      chapter.name), '[]'::jsonb)
  from public.chapters chapter
  left join lateral (
    select * from public.chapter_health_snapshots snapshot
    where snapshot.chapter_id = chapter.id
    order by snapshot.measured_on desc limit 1
  ) latest on true
  left join public.member_profiles snapshot_creator on snapshot_creator.id = latest.created_by
  left join public.member_profiles snapshot_reviser on snapshot_reviser.id = latest.updated_by
  where private.mfa_satisfied()
    and (private.can_manage_chapter_health(chapter.id)
      -- #14987 (R7.5A; project decision, T2A): and, for a Regional rep, every
      -- chapter its region covers, coaching notes included as an Advisor reads
      -- them. The writers keep can_manage_chapter_health, so it cannot write.
      or private.regional_chapter_covers(chapter.organization_id, chapter.id))
  );
end;
$function$;

-- Refresh the lifecycle trigger receipts of any redefined function the
-- account-lifecycle trigger surface reaches; add none.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
     'public.get_compass_ai_governance()'::regprocedure,
     'public.set_compass_ai_role_limit(text, integer)'::regprocedure,
     'public.reserve_compass_ai_request(uuid, text, text, boolean, boolean)'::regprocedure,
     'private.compass_ai_dispatch_gate(uuid, uuid, text, text, boolean, boolean, text)'::regprocedure,
     'private.pulse_chart_context(text)'::regprocedure,
     'private.pulse_chart_spec(jsonb, text, text)'::regprocedure,
     'private.pulse_chart_values(jsonb, text, text)'::regprocedure,
     'public.pulse_chart_options(text)'::regprocedure,
     'public.list_pulse_charts(text)'::regprocedure,
     'public.save_pulse_chart(uuid, text, jsonb, text, boolean, boolean, text, uuid)'::regprocedure,
     'public.set_pulse_chart_goal(uuid, integer, text)'::regprocedure,
     'public.save_pulse_chart_note(uuid, text, integer, text, text, text)'::regprocedure,
     'public.share_pulse_chart(uuid, text, text, uuid)'::regprocedure,
     'public.restore_pulse_chart(uuid, text)'::regprocedure,
     'public.get_pulse_history(text, integer)'::regprocedure,
     'public.get_chapter_health_portfolio()'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
