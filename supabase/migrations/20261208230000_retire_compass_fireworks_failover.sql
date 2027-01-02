-- FEAT-UNIONGROUND-COMPASS-RUNS-OUR-OWN-MODEL-20261208 (#13203)
--
-- Retire the platform's Fireworks failover for Compass and civic drafts. No
-- third-party platform model answers when the mesh is down. Organization-chosen AI connectors are
-- outside this change.
--
-- - authorize_compass_ai_failover, the only way a request reached Fireworks,
--   is dropped, with the platform Fireworks key form (configure, adopt,
--   disable, renew and the private installer). Grants go with them.
-- - private.compass_ai_dispatch_gate no longer accepts the failover phase.
--   Its body is otherwise unchanged from 20261206104020.
-- - public.get_compass_platform_ai keeps the one field its callers read,
--   canManage (the MFA platform operator check used by the admin desk, the
--   phone apps' held jobs and chapter verification), and names the mesh as
--   the only provider. It no longer reports a fallback.
-- - private.compass_platform_fireworks (the key reference and switch) is
--   dropped. The Vault secret it referenced is not touched here; removing it
--   is the owner's step.
-- - Kept as history: the Fireworks rows in compass_ai_provider_attestations
--   and the failover columns of member_ai_requests. Nothing reads them to
--   authorize a dispatch any more. No revoked attestation row is written: the
--   table requires the acting operator, and a migration has none.
-- - private.compass_platform_operators and compass_platform_operator() stay:
--   they are the MFA operator role for Compass governance, including the
--   owner's attest-and-flip.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop function public.authorize_compass_ai_failover(uuid, uuid, text);
drop function public.renew_compass_platform_fireworks_attestation(integer, boolean, boolean);
drop function public.configure_compass_platform_fireworks(text, text, boolean);
drop function public.adopt_compass_platform_fireworks(uuid, boolean);
drop function public.disable_compass_platform_fireworks();
drop function private.install_compass_fireworks(text, uuid);

create or replace function public.get_compass_platform_ai()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then raise exception 'sign in required' using errcode = '42501'; end if;
  return pg_catalog.jsonb_build_object('primary', 'union-ground-mesh', 'canManage', private.compass_platform_operator());
end;
$$;

create or replace function private.compass_ai_dispatch_gate(
  p_request_id uuid,
  p_user_id uuid,
  p_gateway text,
  p_model text,
  p_zero_data_retention boolean,
  p_disallow_prompt_training boolean,
  p_phase text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
    and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp');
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
      and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp');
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
$$;

drop table private.compass_platform_fireworks;

notify pgrst, 'reload schema';
commit;
