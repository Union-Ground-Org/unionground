-- #14660, project decision 47.4A. A one-off approval produces a private download
-- immediately, not a permit to run a different export. The filtered receipt's
-- 15-minute lifetime applies to both payloads. The release switch stays held.
-- Rollback before release: restore the guarded predecessors (including the
-- trigger review hashes), remove this retention command, drop the three
-- new functions and added columns,
-- and restore the prior event check. After release preserve download audit
-- history; hold the switch and roll forward instead of dropping live data.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.admin_approval_request_json(private.admin_approval_requests)'::regprocedure))
    is distinct from '2a4067eb58b2245d908bfbc15afceaea' then
    raise exception 'unreviewed predecessor: private.admin_approval_request_json' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.request_admin_approval(text,uuid,text,jsonb,uuid)'::regprocedure))
    is distinct from '76d72b0f775d614136d3a5a0e6564609' then
    raise exception 'unreviewed predecessor: public.request_admin_approval' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.decide_admin_approval(uuid,boolean)'::regprocedure))
    is distinct from '64adefa3221e5b9735242b6f4090e3c8' then
    raise exception 'unreviewed predecessor: public.decide_admin_approval' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.use_full_export_approval(uuid,text,uuid,boolean)'::regprocedure))
    is distinct from 'c9ad0fc998b440bbefe42755fa02184e' then
    raise exception 'unreviewed predecessor: private.use_full_export_approval' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.enforce_admin_invitation_approval()'::regprocedure))
    is distinct from 'e7352f8f1e15a496b0d731b360fb7026' then
    raise exception 'unreviewed predecessor: private.enforce_admin_invitation_approval' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.create_member_invitation(text,text,text,text,text,text,uuid)'::regprocedure))
    is distinct from '575167dc6126c7a97e5a13b3de8ae832' then
    raise exception 'unreviewed predecessor: public.create_member_invitation' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.request_filtered_organization_export(text[],text,timestamp with time zone,timestamp with time zone,uuid)'::regprocedure))
    is distinct from '7fc6a9dcb3d565ac0ad0227176906ea6' then
    raise exception 'unreviewed predecessor: public.request_filtered_organization_export' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.expire_admin_approval_requests(uuid)'::regprocedure))
    is distinct from '67735494be4c1a84fe52eadb69eb03a1' then
    raise exception 'unreviewed predecessor: private.expire_admin_approval_requests' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.cancel_admin_approval(uuid)'::regprocedure))
    is distinct from 'cfd4e13f21dbee1017c3afde9973ccdb' then
    raise exception 'unreviewed predecessor: public.cancel_admin_approval' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_admin_approval_requests()'::regprocedure))
    is distinct from '6b350b6a1add877cf24641b1940ebffe' then
    raise exception 'unreviewed predecessor: public.list_admin_approval_requests' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.finalize_account_lifecycle_auth_scope()'::regprocedure))
    is distinct from '8e8c2de0eecc32a3692033564b44a690' then
    raise exception 'unreviewed predecessor: private.finalize_account_lifecycle_auth_scope' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table private.admin_approval_requests
  add column request_locale text,
  add column invite_unit_id uuid,
  add column export_domains text[],
  add column export_format text,
  add column export_from timestamptz,
  add column export_to timestamptz,
  add column export_session jsonb,
  add column download_payload jsonb,
  add column download_expires_at timestamptz;

create index admin_approval_download_expiry_idx
  on private.admin_approval_requests (download_expires_at) where download_payload is not null;

alter table private.admin_approval_request_events
  drop constraint admin_approval_request_events_event,
  add constraint admin_approval_request_events_event check (event in (
    'requested', 'approved', 'refused', 'cancelled', 'used', 'expired', 'granted_alone',
    'admin_removed', 'resent', 'restored', 'downloaded'));

CREATE OR REPLACE FUNCTION private.expire_admin_approval_requests(p_org uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  expired_count integer := 0;
begin
  -- Unlike receipts, snapshots contain member data. Sweep all tenants,
  -- even quiet ones. Only the request-status transition below is org-scoped.
  update private.admin_approval_requests r
  set download_payload = null
  where r.download_payload is not null and r.download_expires_at <= pg_catalog.statement_timestamp();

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

CREATE OR REPLACE FUNCTION private.admin_approval_request_json(p_request private.admin_approval_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'id', p_request.id, 'kind', p_request.kind, 'status', p_request.status,
    'chapterId', p_request.chapter_id, 'targetUserId', p_request.target_user_id,
    'inviteEmail', p_request.invite_email, 'inviteName', p_request.invite_name,
    'locale', p_request.request_locale, 'unitId', p_request.invite_unit_id,
    'domains', p_request.export_domains, 'format', p_request.export_format,
    'from', p_request.export_from, 'to', p_request.export_to,
    'downloadExpiresAt', case when p_request.download_payload is not null then p_request.download_expires_at end,
    'exportKind', p_request.export_kind, 'scheduleId', p_request.schedule_id,
    'requestedBy', p_request.requested_by, 'requestedAt', p_request.requested_at,
    'expiresAt', p_request.expires_at, 'decidedBy', p_request.decided_by,
    'decidedAt', p_request.decided_at, 'usedAt', p_request.used_at);
$function$;

CREATE OR REPLACE FUNCTION public.request_admin_approval(p_kind text, p_target_user uuid DEFAULT NULL::uuid, p_chapter_id text DEFAULT NULL::text, p_details jsonb DEFAULT '{}'::jsonb, p_request_key uuid DEFAULT extensions.gen_random_uuid())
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
  existing private.admin_approval_requests%rowtype;
  created private.admin_approval_requests%rowtype;
  admins integer;
  approvers integer;
  v_export_kind text;
  v_schedule uuid;
  v_email text;
  v_full_name text;
  v_locale text;
  v_unit uuid;
  v_domains text[];
  v_format text;
  v_from timestamptz;
  v_to timestamptz;
  v_session jsonb;
begin
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  org := coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
  if org is null or not private.organization_is_union(org) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('grant_organization_admin', 'grant_chapter_admin', 'invite_admin', 'reset_admin_mfa', 'full_export') then
    raise exception 'unknown request kind' using errcode = '22023';
  end if;
  if p_request_key is null or p_details is null or pg_catalog.jsonb_typeof(p_details) <> 'object' then
    raise exception 'request key and details required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  perform private.expire_admin_approval_requests(org);

  select * into existing from private.admin_approval_requests r
  where r.requested_by = caller and r.request_key = p_request_key;
  if found then
    if existing.organization_id is distinct from org or existing.kind is distinct from p_kind then
      raise exception 'request key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('required', true, 'request', private.admin_approval_request_json(existing));
  end if;

  v_export_kind := nullif(p_details ->> 'exportKind', '');
  if p_details ? 'scheduleId' then
    begin
      v_schedule := (p_details ->> 'scheduleId')::uuid;
    exception when invalid_text_representation then
      raise exception 'schedule out of range' using errcode = '22023';
    end;
  end if;
  v_email := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_details ->> 'email', ''))), '');
  v_full_name := nullif(pg_catalog.btrim(coalesce(p_details ->> 'fullName', '')), '');

  if p_kind = 'full_export' then
    if v_export_kind is null or v_export_kind not in ('filtered', 'member_directory_csv', 'coordination_schedule')
       or p_target_user is not null or p_chapter_id is not null
       or ((v_export_kind = 'coordination_schedule') <> (v_schedule is not null)) then
      raise exception 'export out of range' using errcode = '22023';
    end if;
    if v_export_kind = 'member_directory_csv' then
      if not private.admin_approval_reach(caller, org, 'full_export', null, null) then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    elsif not private.has_organization_role(org, array['admin', 'vp']) then
      raise exception 'admin role required' using errcode = '42501';
    end if;
    if v_export_kind = 'coordination_schedule' and not exists (
      select 1 from public.organization_coordination_records s
      where s.id = v_schedule and s.organization_id = org and s.kind = 'network_export_schedule'
        and s.config ->> 'dataset' = 'members_directory') then
      raise exception 'schedule unavailable' using errcode = '22023';
    end if;
  else
    if v_export_kind is not null or v_schedule is not null then
      raise exception 'export out of range' using errcode = '22023';
    end if;
    if not private.admin_approval_reach(caller, org, p_kind, p_chapter_id, p_target_user) then
      raise exception 'admin role required' using errcode = '42501';
    end if;
  end if;

  if p_kind = 'grant_organization_admin' then
    if p_target_user is null or p_chapter_id is not null or not exists (
      select 1 from public.organization_memberships m
      where m.organization_id = org and m.user_id = p_target_user and m.status = 'active') then
      raise exception 'active organization membership required' using errcode = '22023';
    end if;
    if exists (select 1 from public.organization_role_grants g
      where g.organization_id = org and g.user_id = p_target_user and g.role = 'admin') then
      raise exception 'already an organization admin' using errcode = '22023';
    end if;
  elsif p_kind = 'grant_chapter_admin' then
    if p_target_user is null or p_chapter_id is null or not exists (
      select 1 from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
      where m.user_id = p_target_user and m.chapter_id = p_chapter_id and m.status = 'active') then
      raise exception 'active chapter membership required' using errcode = '22023';
    end if;
    if exists (select 1 from public.member_role_chapters r
      where r.user_id = p_target_user and r.chapter_id = p_chapter_id and r.role = 'admin') then
      raise exception 'already a chapter admin' using errcode = '22023';
    end if;
  elsif p_kind = 'invite_admin' then
    if p_target_user is not null or p_chapter_id is null
       or not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org) then
      raise exception 'chapter outside admin scope' using errcode = '42501';
    end if;
    if v_email is null or pg_catalog.char_length(v_email) not between 3 and 320 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$'
       or v_full_name is null or pg_catalog.char_length(v_full_name) > 120 then
      raise exception 'invitation details out of range' using errcode = '22023';
    end if;
  elsif p_kind = 'reset_admin_mfa' then
    if p_target_user is null or p_target_user = caller or p_chapter_id is not null
       or not exists (select 1 from private.organization_live_admins(org) a where a.user_id = p_target_user) then
      raise exception 'another admin of this organization required' using errcode = '22023';
    end if;
  end if;

  if not private.two_person_rule_on(org) then
    return pg_catalog.jsonb_build_object('required', false, 'reason', 'rule-held');
  end if;
  select pg_catalog.count(*)::integer into admins from private.organization_live_admins(org);
  -- Who could approve: another live Admin whose reach covers the request,
  -- never the Admin being reset (gate final r4o2 of #14990).
  select pg_catalog.count(*)::integer into approvers
  from private.organization_live_admins(org) a
  where a.user_id <> caller
    and not (p_kind = 'reset_admin_mfa' and a.user_id = p_target_user)
    and private.admin_approval_reach(a.user_id, org, p_kind, p_chapter_id, p_target_user);
  if approvers = 0 then
    if p_kind in ('grant_organization_admin', 'grant_chapter_admin', 'invite_admin')
       and admins <= 1 and private.admin_may_grant_alone(org) then
      return pg_catalog.jsonb_build_object('required', false, 'reason', 'only-admin');
    end if;
    if p_kind = 'full_export' then
      raise exception 'a second admin is required for full exports'
        using errcode = '42501', hint = 'second-admin-required';
    end if;
    raise exception 'no other admin can approve this request' using errcode = '42501', hint = 'no-approver';
  end if;

  -- Validate only after the held and sole-Admin exits. Never store arbitrary
  -- details or a bearer token. The session fields come from the verified caller.
  if p_kind = 'invite_admin' then
    v_locale := p_details ->> 'locale';
    if v_locale is null or v_locale not in ('en', 'es')
       or pg_catalog.char_length(v_full_name) < 2 or v_full_name ~ '[[:cntrl:]]'
       or pg_catalog.char_length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception 'invalid invitation request' using errcode = '22023';
    end if;
    begin
      v_unit := nullif(p_details ->> 'unitId', '')::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid invitation unit' using errcode = '22023';
    end;
    if v_unit is not null and not exists (
      select 1 from private.chapter_units cu
      where cu.id = v_unit and cu.chapter_id = p_chapter_id and cu.organization_id = org) then
      raise exception 'unit outside invitation chapter' using errcode = '42501';
    end if;
  elsif v_export_kind in ('filtered', 'member_directory_csv') then
    if private.current_member_organization() is distinct from org or private.current_member_chapter() is null then
      raise exception 'organization chapter context required' using errcode = '42501';
    end if;
    v_session := pg_catalog.jsonb_build_object(
      'sub', caller, 'role', 'authenticated', 'session_id', auth.jwt() ->> 'session_id',
      'aal', auth.jwt() ->> 'aal', 'ug_key_uv', auth.jwt() -> 'ug_key_uv');
    if v_export_kind = 'member_directory_csv' then
      v_locale := coalesce(p_details ->> 'locale', 'en');
      if not private.is_language(v_locale) then
        raise exception 'locale out of range' using errcode = '22023';
      end if;
    else
      perform private.institutional_context(true);
      if pg_catalog.jsonb_typeof(p_details -> 'domains') is distinct from 'array'
         or pg_catalog.jsonb_array_length(p_details -> 'domains') not between 1 and 6 then
        raise exception 'invalid export request' using errcode = '22023';
      end if;
      select pg_catalog.array_agg(distinct domain order by domain) into v_domains
      from pg_catalog.jsonb_array_elements_text(p_details -> 'domains') domain
      where domain in ('members','cases','tasks','minutes','timeline','contacts');
      v_format := coalesce(p_details ->> 'format', 'csv');
      if pg_catalog.cardinality(v_domains) is distinct from pg_catalog.jsonb_array_length(p_details -> 'domains')
         or v_format not in ('csv','json','xlsx')
         or (v_format = 'xlsx' and not private.organization_feature_enabled(org, 'features.analytics.filtered_export_xlsx')) then
        raise exception 'invalid export request' using errcode = '22023';
      end if;
      -- The form sends absolute instants (inclusive through end of day).
      if exists (select 1 from (values (p_details ->> 'from'), (p_details ->> 'to')) bounds(stamp)
                 where stamp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$') then
        raise exception 'invalid export range' using errcode = '22023';
      end if;
      begin
        v_from := (p_details ->> 'from')::timestamptz;
        v_to := (p_details ->> 'to')::timestamptz;
      exception when invalid_datetime_format or datetime_field_overflow or invalid_time_zone_displacement_value then
        raise exception 'invalid export range' using errcode = '22023';
      end;
      if v_from > v_to then
        raise exception 'invalid export range' using errcode = '22023';
      end if;
    end if;
  end if;

  select * into existing from private.admin_approval_requests r
  where r.organization_id = org and r.kind = p_kind and r.status = 'pending'
    and r.target_user_id is not distinct from p_target_user
    and r.chapter_id is not distinct from p_chapter_id
    and r.export_kind is not distinct from v_export_kind
    and r.schedule_id is not distinct from v_schedule
    and r.invite_email is not distinct from v_email
    and (p_kind <> 'invite_admin' or r.invite_name = v_full_name)
    and r.request_locale is not distinct from v_locale
    and r.invite_unit_id is not distinct from v_unit
    and r.export_domains is not distinct from v_domains
    and r.export_format is not distinct from v_format
    and r.export_from is not distinct from v_from and r.export_to is not distinct from v_to
    and r.export_session is not distinct from v_session
    and (p_kind <> 'full_export' or v_export_kind = 'coordination_schedule' or r.requested_by = caller)
  order by r.requested_at
  limit 1;
  if found then
    return pg_catalog.jsonb_build_object('required', true, 'request', private.admin_approval_request_json(existing));
  end if;

  insert into private.admin_approval_requests (
    organization_id, kind, chapter_id, target_user_id, invite_email, invite_name,
    request_locale, invite_unit_id, export_domains, export_format, export_from, export_to, export_session,
    export_kind, schedule_id, requested_by, request_key, expires_at)
  values (
    org, p_kind, p_chapter_id, p_target_user,
    case when p_kind = 'invite_admin' then v_email end,
    case when p_kind = 'invite_admin' then v_full_name end,
    v_locale, v_unit, v_domains, v_format, v_from, v_to, v_session,
    v_export_kind, v_schedule, caller, p_request_key,
    pg_catalog.clock_timestamp() + interval '24 hours')
  returning * into created;
  insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
  values (created.id, org, 'requested', caller, pg_catalog.jsonb_build_object(
    'kind', created.kind, 'chapterId', created.chapter_id, 'targetUserId', created.target_user_id,
    'exportKind', created.export_kind, 'scheduleId', created.schedule_id));
  return pg_catalog.jsonb_build_object('required', true, 'request', private.admin_approval_request_json(created));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.enforce_admin_invitation_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  org uuid;
  others uuid[];
  request private.admin_approval_requests%rowtype;
begin
  if new.initial_role is distinct from 'admin' then
    return new;
  end if;
  caller := (select auth.uid());
  if caller is null or coalesce((select auth.jwt() ->> 'role'), '') = 'service_role' then
    return new;
  end if;
  select c.organization_id into org from public.chapters c where c.id = new.chapter_id;
  if not private.two_person_rule_on(org) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  if new.replaces_id is not null and exists (
    select 1 from public.member_invitations i
    where i.id = new.replaces_id and i.initial_role = 'admin' and i.chapter_id = new.chapter_id
      and i.normalized_email = new.normalized_email)
    and exists (
    select 1 from private.admin_approval_request_events e
    where e.organization_id = org and e.event in ('used', 'granted_alone', 'resent')
      and e.detail ->> 'invitationId' = new.replaces_id::text) then
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (null, org, 'resent', caller, pg_catalog.jsonb_build_object(
      'kind', 'invite_admin', 'chapterId', new.chapter_id, 'invitationId', new.id, 'replacesId', new.replaces_id));
    return new;
  end if;
  perform private.expire_admin_approval_requests(org);
  select * into request from private.admin_approval_requests r
  where r.organization_id = org and r.kind = 'invite_admin' and r.chapter_id = new.chapter_id
    and r.decided_by = caller
    and r.status = 'approved' and r.invite_email = new.normalized_email
    and r.invite_name = new.full_name and r.request_locale = new.locale
    and r.invite_unit_id is not distinct from nullif(pg_catalog.current_setting('sg.admin_invite_unit', true), '')::uuid
    and r.expires_at > pg_catalog.clock_timestamp()
  order by r.decided_at
  limit 1
  for update;
  if found then
    if request.status = 'approved' then
      update private.admin_approval_requests
      set status = 'used', used_at = pg_catalog.clock_timestamp(), execution_txid = pg_catalog.txid_current(),
          execution_statement = pg_catalog.statement_timestamp(),
          invite_email = null, invite_name = null
      where id = request.id;
      insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
      values (request.id, org, 'used', caller, pg_catalog.jsonb_build_object(
        'kind', 'invite_admin', 'chapterId', new.chapter_id, 'invitationId', new.id));
    end if;
    return new;
  end if;
  select coalesce(pg_catalog.array_agg(a.user_id), array[]::uuid[]) into others from private.organization_live_admins(org) a;
  if pg_catalog.cardinality(others) = 0 then
    return new;
  end if;
  if others = array[caller] and private.admin_may_grant_alone(org) then
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (null, org, 'granted_alone', caller, pg_catalog.jsonb_build_object(
      'kind', 'invite_admin', 'chapterId', new.chapter_id, 'invitationId', new.id));
    return new;
  end if;
  raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_member_invitation(p_email text, p_full_name text, p_chapter_id text, p_initial_role text, p_locale text, p_token_hash text, p_unit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  target_chapter text := pg_catalog.btrim(coalesce(p_chapter_id, ''));
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_role text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_initial_role, ''))), '');
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
  as_admin boolean;
  as_advisor boolean;
  prior_unit text;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- An admin may invite into any chapter they administer in the selected
  -- organization. A chapter President may invite only into a chapter they
  -- preside over, and only as a plain member (owner decision, October 4,
  -- 2026). The desk gate above already holds the organization-role lock.
  -- #14661: an Advisor invites into
  -- every chapter they reach, as a plain member or starting as Steward,
  -- Grievance coordinator or Advisor.
  as_admin := private.member_invitation_chapter_administrable(target_chapter);
  as_advisor := not as_admin
    and (clean_role is null or clean_role in ('steward','coordinator','advisor'))
    and private.advisor_reaches_chapter(target_chapter);
  if not as_admin and not as_advisor and (clean_role is not null
     or not private.member_invitation_chapter_presided(target_chapter)) then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  if clean_role is not null and (coalesce(auth.jwt()->>'aal','')<>'aal2' or not private.has_second_factor(caller)) then raise exception 'two-step sign-in required for starting access' using errcode='42501'; end if;

  -- #14659: no Regional rep starting access.
  if clean_role='regional_rep' then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if clean_role='steward' and p_unit_id is null then
    raise exception 'steward invitation requires a chapter unit' using errcode='22023';
  end if;
  if p_unit_id is not null and not exists(select 1 from private.chapter_units
      where id=p_unit_id and chapter_id=target_chapter and organization_id=private.current_member_organization()) then
    raise exception 'unit outside invitation chapter' using errcode='42501';
  end if;
  -- Count before duplicate/existing-account branches. Those branches must not
  -- be a free unbounded address-probing endpoint.
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'create-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_admin_hourly'), interval '1 hour'
  ) or not private.consume_member_invitation_admin_limit(
    'chapter:' || target_chapter, 'chapter-day', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_chapter_daily'), interval '1 day'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_hash !~ '^[0-9a-f]{64}$'
     or clean_locale not in ('en', 'es')
     or (clean_role is not null and clean_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'vp', 'admin', 'secretary', 'records', 'treasurer')) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  name_parts := pg_catalog.regexp_split_to_array(clean_name, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  perform private.expire_member_invitation_email(clean_email);

  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email and i.status in ('pending', 'accepting')
  ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  -- The unit link is written after the BEFORE INSERT approval check.
  -- Pass only the validated input, scoped to this call (including errors).
  if clean_role = 'admin' then
    prior_unit := pg_catalog.current_setting('sg.admin_invite_unit', true);
    perform pg_catalog.set_config('sg.admin_invite_unit', coalesce(p_unit_id::text, ''), true);
  end if;
  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at)
  values
    (clean_email, clean_name, clean_first, clean_initials, target_chapter,
     clean_role, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '15 minutes')
  returning * into invitation_row;
  if clean_role = 'admin' then
    perform pg_catalog.set_config('sg.admin_invite_unit', coalesce(prior_unit, ''), true);
  end if;
  if p_unit_id is not null then
    insert into private.member_invitation_units(invitation_id,unit_id) values(invitation_row.id,p_unit_id);
  end if;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', invitation_row.id::text);

  perform private.audit_member_invitation(
    invitation_row.id, target_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', target_chapter,
      'initialRole', clean_role, 'locale', clean_locale,
      'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.use_full_export_approval(p_org uuid, p_export_kind text, p_schedule uuid DEFAULT NULL::uuid, p_refuse boolean DEFAULT true)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  request private.admin_approval_requests%rowtype;
begin
  if not private.two_person_rule_on(p_org) then
    return true;
  end if;
  caller := (select auth.uid());
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || p_org::text, 509));
  perform private.expire_admin_approval_requests(p_org);
  if p_export_kind = 'coordination_schedule' then
    select * into request from private.admin_approval_requests r
    where r.organization_id = p_org and r.kind = 'full_export' and r.export_kind = 'coordination_schedule'
      and r.schedule_id = p_schedule and r.status in ('approved', 'used')
    order by r.decided_at
    limit 1;
    if found then
      return true;
    end if;
  else
    select * into request from private.admin_approval_requests r
    where r.organization_id = p_org and r.kind = 'full_export' and r.export_kind = p_export_kind
      and caller is not null and r.requested_by = caller
      -- Only the deciding statement can spend this request. A later direct
      -- export (even in the same transaction) is never its execution.
      and r.status = 'approved' and r.expires_at > pg_catalog.clock_timestamp()
      and r.execution_txid = pg_catalog.txid_current()
      and r.execution_statement = pg_catalog.statement_timestamp()
    order by r.decided_at
    limit 1
    for update;
    if found then
      if request.status = 'approved' then
        update private.admin_approval_requests
        set status = 'used', used_at = pg_catalog.clock_timestamp(), export_session = null
        where id = request.id;
        insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
        values (request.id, p_org, 'used', caller, pg_catalog.jsonb_build_object('kind', 'full_export', 'exportKind', p_export_kind));
      end if;
      return true;
    end if;
  end if;
  if not p_refuse then
    return false;
  end if;
  if not exists (
    select 1 from private.organization_live_admins(p_org) a
    where a.user_id is distinct from caller
      and private.admin_approval_reach(a.user_id, p_org, 'full_export', null, null)) then
    raise exception 'a second admin is required for full exports'
      using errcode = '42501', hint = 'second-admin-required';
  end if;
  raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_filtered_organization_export(p_domains text[], p_format text DEFAULT 'csv'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  ctx record;
  clean_domains text[];
  rows jsonb;
  total integer;
  receipt uuid;
  expires timestamptz := pg_catalog.now() + interval '15 minutes';
  prior public.organization_data_export_runs%rowtype;
  recent_requests integer;
begin
  select * into ctx from private.institutional_context(true);
  if not private.organization_is_union(ctx.organization_id) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.has_organization_role(ctx.organization_id, array['admin','vp']) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  delete from public.organization_data_export_runs
  where organization_id = ctx.organization_id and expires_at <= pg_catalog.now();
  select pg_catalog.array_agg(domain order by domain) into clean_domains
  from (
    select distinct pg_catalog.btrim(value) as domain
    from pg_catalog.unnest(coalesce(p_domains, '{}'::text[])) value
  ) selected
  where domain = any(array['members','cases','tasks','minutes','timeline','contacts']::text[]);
  if p_format not in ('csv','json','xlsx')
     or (p_format = 'xlsx' and not private.organization_feature_enabled(ctx.organization_id, 'features.analytics.filtered_export_xlsx'))
     or pg_catalog.cardinality(clean_domains) not between 1 and 6
     or pg_catalog.cardinality(clean_domains) <> pg_catalog.cardinality(p_domains)
     or (p_from is not null and p_to is not null and p_from > p_to) then
    raise exception 'invalid export request' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('filtered-export:' || ctx.organization_id::text, 509)
  );
  if p_idempotency_key is not null then
    select * into prior from public.organization_data_export_runs r
    where r.organization_id = ctx.organization_id and r.requested_by = ctx.caller_id
      and r.idempotency_key = p_idempotency_key and r.expires_at > pg_catalog.now();
    -- A pre-release receipt must not bypass the INSERT trigger by
    -- recomputing today's rows with yesterday's idempotency key.
    if prior.id is not null and private.two_person_rule_on(ctx.organization_id) then
      raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
    end if;
    if prior.id is not null and (
      prior.format <> p_format or prior.domains <> clean_domains
      or prior.filters <> pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('from', p_from, 'to', p_to))
    ) then
      raise exception 'invalid export request' using errcode = '22023';
    end if;
  end if;
  if prior.id is null then
    select pg_catalog.count(*)::integer into recent_requests
    from public.organization_audit_events e
    where e.organization_id = ctx.organization_id
      and e.event_type = 'organization_export_completed'
      and e.metadata->>'exportType' = 'filtered'
      and e.created_at > pg_catalog.now() - interval '1 hour';
    -- 30 filtered export requests per organization per rolling hour.
    if recent_requests >= 30 then
      raise exception 'export request limit reached: 30 per hour' using errcode = '54000';
    end if;
  end if;

  with export_rows as (
    select 'members'::text as domain, p.created_at as occurred_at,
      pg_catalog.jsonb_build_object(
        'memberId', p.id, 'name', p.full_name, 'memberSince', p.member_since,
        'chapterId', membership.chapter_id
      ) as values
    from public.member_profiles p
    join lateral (
      select cm.chapter_id
      from public.member_chapter_memberships cm
      join public.chapters c on c.id = cm.chapter_id
      where cm.user_id = p.id and cm.status = 'active' and c.organization_id = ctx.organization_id
      order by cm.chapter_id
      limit 1
    ) membership on true
    where 'members' = any(clean_domains)
    union all
    -- A case belongs to its own organization and chapter, never to the
    -- member's current profile placement. Restricted cases are exported only
    -- when the exporter may read them under the casework access rule.
    select 'cases', c.updated_at,
      pg_catalog.jsonb_build_object(
        'caseId', c.id, 'reference', c.reference, 'title', c.title, 'type', c.case_type,
        'step', c.step, 'status', c.status, 'deadline', c.deadline, 'memberId', c.user_id,
        'chapterId', c.chapter_id
      )
    from public.member_cases c
    where 'cases' = any(clean_domains) and c.organization_id = ctx.organization_id
      and (not c.is_restricted or private.casework_staff_can_access(c.id))
    union all
    select 'tasks', t.updated_at,
      pg_catalog.jsonb_build_object(
        'taskId', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority,
        'workstream', t.workstream, 'dueDate', t.due_date, 'progress', t.progress,
        'blocked', t.blocked, 'chapterId', t.chapter_id
      )
    from public.chapter_tasks t join public.chapters ch on ch.id = t.chapter_id
    where 'tasks' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and t.deleted_at is null
    union all
    select 'minutes', r.occurred_at,
      pg_catalog.jsonb_build_object(
        'recordId', r.id, 'title', r.title, 'occurredAt', r.occurred_at,
        'status', r.lifecycle_status, 'visibility', r.visibility, 'version', r.version,
        'chapterId', r.chapter_id
      )
    from public.chapter_records r join public.chapters ch on ch.id = r.chapter_id
    where 'minutes' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and r.record_type = 'minutes' and r.archived_at is null
    union all
    select 'timeline', r.occurred_at,
      pg_catalog.jsonb_build_object(
        'recordId', r.id, 'type', r.record_type, 'title', r.title, 'body', r.body,
        'occurredAt', r.occurred_at, 'status', r.lifecycle_status,
        'visibility', r.visibility, 'version', r.version, 'pinned', r.pinned_at is not null,
        'gapNote', r.gap_note, 'chapterId', r.chapter_id
      )
    from public.chapter_records r join public.chapters ch on ch.id = r.chapter_id
    where 'timeline' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and r.record_type in ('decision','milestone') and r.archived_at is null
    union all
    select 'contacts', l.occurred_at,
      pg_catalog.jsonb_build_object(
        'contactId', l.id, 'kind', l.contact_kind, 'channel', l.channel,
        'purpose', l.purpose, 'summary', l.summary, 'outcome', l.outcome,
        'occurredAt', l.occurred_at, 'followUpAt', l.follow_up_at,
        'subjectMemberId', l.subject_user_id, 'caseId', l.case_id, 'taskId', l.task_id,
        'chapterId', l.chapter_id
      )
    from public.chapter_contact_log l
    where 'contacts' = any(clean_domains) and l.organization_id = ctx.organization_id and l.archived_at is null
  ), bounded as (
    select * from export_rows
    where (p_from is null or occurred_at >= p_from)
      and (p_to is null or occurred_at <= p_to)
    order by occurred_at desc, domain, values::text
    limit 10001
  )
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('domain', domain, 'occurredAt', occurred_at, 'values', values) order by occurred_at desc, domain), '[]'::jsonb)
  into total, rows from bounded;

  if total > 10000 then
    raise exception 'export exceeds 10000 rows; narrow the date range or domains' using errcode = '54000';
  end if;

  if prior.id is not null then
    receipt := prior.id;
    expires := prior.expires_at;
  else
  insert into public.organization_data_export_runs (
    organization_id, requested_by, format, domains, filters, row_count, expires_at, idempotency_key
  ) values (
    ctx.organization_id, ctx.caller_id, p_format, clean_domains,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('from', p_from, 'to', p_to)),
    total, expires, p_idempotency_key
  ) returning id into receipt;

  perform private.mi1_w2_write_audit(
    ctx.organization_id,
    'organization_export_completed',
    pg_catalog.jsonb_build_object(
      'exportType', 'filtered',
      'exportFormat', p_format,
      'rowCount', total,
      'status', 'completed'
    )
  );
  end if;

  return pg_catalog.jsonb_build_object(
    'receiptId', receipt, 'format', p_format, 'domains', clean_domains,
    'rowCount', total, 'expiresAt', expires, 'rows', rows
  );
end;
end;
$function$;

-- Daily backstop for quiet systems, on the existing retention job. Passing
-- null runs only the global payload purge, never a tenant's status changes.
do $retention$
declare
  job_id bigint;
  old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job
    where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing'; end if;
    if pg_catalog.strpos(old_command, 'private.expire_admin_approval_requests(null::uuid)') = 0 then
      perform cron.alter_job(job_id, command := old_command || ' select private.expire_admin_approval_requests(null::uuid);');
    end if;
  end if;
end;
$retention$;

-- Use the same live session test in the list and at approval. GoTrue allows
-- eight hours idle plus one hour for an issued token (20261003040000).
-- Evaluate MFA and PIN against the stored requester, never the approver.
create or replace function private.admin_export_session_live(p_request private.admin_approval_requests)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prior_claims text;
  prior_sub text;
  eligible boolean;
begin
  if p_request.export_session is null or not exists (
    select 1 from auth.sessions s
    where s.id = (p_request.export_session ->> 'session_id')::uuid and s.user_id = p_request.requested_by
      and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
      and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC')
        > pg_catalog.clock_timestamp() - interval '9 hours'
  ) then
    return false;
  end if;
  prior_claims := pg_catalog.current_setting('request.jwt.claims', true);
  prior_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
  perform pg_catalog.set_config('request.jwt.claims', p_request.export_session::text, true);
  perform pg_catalog.set_config('request.jwt.claim.sub', p_request.requested_by::text, true);
  eligible := private.mfa_satisfied() and not private.member_pin_session_restricted()
    and private.current_member_organization() is not distinct from p_request.organization_id;
  perform pg_catalog.set_config('request.jwt.claims', coalesce(prior_claims, ''), true);
  perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(prior_sub, ''), true);
  return eligible is true;
end;
$function$;
revoke all on function private.admin_export_session_live(private.admin_approval_requests) from public, anon, authenticated, service_role;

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
  return null;
end;
$function$;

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
      'decisionHint', case when not availability.session_live then 'requester-session-ended' end,
      'canDecide', r.status = 'pending' and r.requested_by <> caller and availability.session_live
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
        then private.admin_export_session_live(r) else true end as session_live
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

-- The requester, never the approver, is the export actor. Re-enter the
-- original RPCs so staff reach, restricted cases, rate/row limits, receipts,
-- audit and learning stay in one place. Restore both identity settings before
-- returning; errors roll back the entire decision. No client has EXECUTE here.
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
  end if;
  perform pg_catalog.set_config('request.jwt.claims', coalesce(prior_claims, ''), true);
  perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(prior_sub, ''), true);
  return payload;
end;
$function$;
revoke all on function private.execute_admin_approval_export(private.admin_approval_requests) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.decide_admin_approval(p_request_id uuid, p_approve boolean)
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
  request private.admin_approval_requests%rowtype;
  payload jsonb;
  deadline timestamptz;
begin
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  org := coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
  if org is null or p_request_id is null or p_approve is null then
    raise exception 'request not found' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  perform private.expire_admin_approval_requests(org);
  select * into request from private.admin_approval_requests r
  where r.id = p_request_id and r.organization_id = org
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if request.status <> 'pending' then
    return pg_catalog.jsonb_build_object('request', private.admin_approval_request_json(request));
  end if;
  if request.requested_by = caller then
    raise exception 'you cannot approve your own request' using errcode = '42501', hint = 'own-request';
  end if;
  if not private.admin_approval_reach(caller, org, request.kind, request.chapter_id, request.target_user_id) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- The reset runs as the approver, and nobody resets their own sign-in here.
  if request.kind = 'reset_admin_mfa' and request.target_user_id = caller then
    raise exception 'the admin being reset cannot approve the reset' using errcode = '42501', hint = 'own-reset';
  end if;

  if not p_approve then
    update private.admin_approval_requests
    set status = 'refused', export_session = null, decided_by = caller, decided_at = pg_catalog.clock_timestamp(),
        invite_email = null, invite_name = null
    where id = request.id
    returning * into request;
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (request.id, org, 'refused', caller, pg_catalog.jsonb_build_object('kind', request.kind));
    return pg_catalog.jsonb_build_object('request', private.admin_approval_request_json(request));
  end if;

  update private.admin_approval_requests
  set status = 'approved', decided_by = caller, decided_at = pg_catalog.clock_timestamp(),
      execution_txid = case when request.kind in ('grant_organization_admin', 'grant_chapter_admin')
        or request.export_kind in ('filtered', 'member_directory_csv')
        then pg_catalog.txid_current() end,
      execution_statement = case when request.kind in ('grant_organization_admin', 'grant_chapter_admin')
        or request.export_kind in ('filtered', 'member_directory_csv')
        then pg_catalog.statement_timestamp() end
  where id = request.id
  returning * into request;
  insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
  values (request.id, org, 'approved', caller, pg_catalog.jsonb_build_object('kind', request.kind));

  if request.kind = 'grant_organization_admin' then
    perform public.set_member_organization_role(request.target_user_id, 'admin', true);
  elsif request.kind = 'grant_chapter_admin' then
    perform public.set_member_chapter_role(request.target_user_id, request.chapter_id, 'admin', true);
  elsif request.export_kind in ('filtered', 'member_directory_csv') then
    if not private.two_person_rule_on(org) then
      raise exception 'approval unavailable' using errcode = '42501';
    end if;
    payload := private.execute_admin_approval_export(request);
    deadline := coalesce((payload ->> 'expiresAt')::timestamptz, pg_catalog.clock_timestamp() + interval '15 minutes');
    -- Both pipelines must have consumed this exact request in this statement.
    update private.admin_approval_requests
    set download_payload = payload, download_expires_at = deadline
    where id = request.id and status = 'used' and deadline > pg_catalog.clock_timestamp()
    returning * into request;
    if not found then
      raise exception 'export not completed' using errcode = '42501';
    end if;
  end if;
  -- A grant is done now; a members_directory schedule's approval is its use,
  -- so it never expires while its runs come later (gate final r3o3).
  if request.kind in ('grant_organization_admin', 'grant_chapter_admin')
     or request.export_kind = 'coordination_schedule' then
    update private.admin_approval_requests
    set status = 'used', used_at = pg_catalog.clock_timestamp()
    where id = request.id
    returning * into request;
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (request.id, org, 'used', caller, pg_catalog.jsonb_build_object('kind', request.kind));
  end if;
  return pg_catalog.jsonb_build_object('request', private.admin_approval_request_json(request));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_admin_approval(p_request_id uuid)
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
  request private.admin_approval_requests%rowtype;
begin
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  org := coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
  if org is null or p_request_id is null then
    raise exception 'request not found' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  perform private.expire_admin_approval_requests(org);
  select * into request from private.admin_approval_requests r
  where r.id = p_request_id and r.organization_id = org and r.requested_by = caller
  for update;
  if not found then
    raise exception 'request not found' using errcode = '22023';
  end if;
  if request.status = 'pending' then
    update private.admin_approval_requests
    set status = 'cancelled', export_session = null, invite_email = null, invite_name = null
    where id = request.id
    returning * into request;
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (request.id, org, 'cancelled', caller, pg_catalog.jsonb_build_object('kind', request.kind));
  end if;
  return pg_catalog.jsonb_build_object('request', private.admin_approval_request_json(request));
end;
end;
$function$;

-- Read the stored snapshot, never regenerate it. An active staff session
-- in the same tenant with the original export access is still required.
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
  return request.download_payload;
end;
end;
$function$;
revoke all on function public.download_admin_approval_export(uuid) from public, anon, authenticated, service_role;
grant execute on function public.download_admin_approval_export(uuid) to authenticated;

-- Review the changed lifecycle functions; no new trigger or referential action.
do $review$
begin
  insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
  select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
  where kind = 'function' and schema_name = 'private' and object_name in (
    'finalize_account_lifecycle_auth_scope()',
    'enforce_admin_invitation_approval()', 'expire_admin_approval_requests(p_org uuid)',
    'use_full_export_approval(p_org uuid, p_export_kind text, p_schedule uuid, p_refuse boolean)')
  on conflict (kind, schema_name, table_name, object_name)
  do update set definition_hash = excluded.definition_hash;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after approval execution';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
