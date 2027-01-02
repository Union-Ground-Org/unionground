-- Second admin approves admin powers.
begin;
set local lock_timeout = '5s';

do $preflight$
begin
  if exists (select 1 from public.platform_setting_definitions where key = 'features.admin_desk.two_person_rule') then
    raise exception 'features.admin_desk.two_person_rule already exists' using errcode = '55000';
  end if;
  if to_regclass('private.admin_approval_requests') is not null then
    raise exception 'private.admin_approval_requests already exists' using errcode = '55000';
  end if;
end;
$preflight$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.admin_desk.two_person_rule', 'boolean', 'Second Admin approval',
   'A second Admin approves granting Admin, an invitation that starts someone as Admin, resetting another Admin''s two-step sign-in and the three whole-organization exports of member personal data.',
   'true', null, null, null, 2688, 'security', true, false, 'infinity');

create table private.admin_approval_requests (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null,
  kind text not null constraint admin_approval_requests_kind check (kind in (
    'grant_organization_admin', 'grant_chapter_admin', 'invite_admin', 'reset_admin_mfa', 'full_export')),
  chapter_id text,
  target_user_id uuid,
  invite_email text constraint admin_approval_requests_invite_email check (
    invite_email is null or (invite_email = pg_catalog.lower(pg_catalog.btrim(invite_email))
      and pg_catalog.char_length(invite_email) between 3 and 320 and invite_email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  invite_name text constraint admin_approval_requests_invite_name check (
    invite_name is null or pg_catalog.char_length(pg_catalog.btrim(invite_name)) between 1 and 120),
  export_kind text constraint admin_approval_requests_export_kind check (
    export_kind is null or export_kind in ('filtered', 'member_directory_csv', 'coordination_schedule')),
  schedule_id uuid,
  requested_by uuid not null,
  request_key uuid not null,
  status text not null default 'pending' constraint admin_approval_requests_status check (
    status in ('pending', 'approved', 'used', 'refused', 'expired', 'cancelled')),
  requested_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  decided_by uuid,
  decided_at timestamptz,
  used_at timestamptz,
  execution_txid bigint,
  execution_statement timestamptz,
  constraint admin_approval_requests_key unique (requested_by, request_key),
  constraint admin_approval_requests_shape check (case kind
    when 'grant_organization_admin' then target_user_id is not null and chapter_id is null and export_kind is null
    when 'grant_chapter_admin' then target_user_id is not null and chapter_id is not null and export_kind is null
    when 'invite_admin' then target_user_id is null and chapter_id is not null and export_kind is null
      and (status not in ('pending', 'approved') or (invite_email is not null and invite_name is not null))
    when 'reset_admin_mfa' then target_user_id is not null and export_kind is null
    else target_user_id is null and export_kind is not null
      and ((export_kind = 'coordination_schedule') = (schedule_id is not null))
  end),
  constraint admin_approval_requests_decision check (
    (status in ('approved', 'used', 'refused')) = (decided_at is not null and decided_by is not null)),
  constraint admin_approval_requests_window check (expires_at > requested_at)
);
create index admin_approval_requests_open_idx on private.admin_approval_requests (organization_id, status, expires_at);
create index admin_approval_requests_recent_idx on private.admin_approval_requests (organization_id, requested_at desc);
revoke all on table private.admin_approval_requests from public, anon, authenticated, service_role;

create table private.admin_approval_request_events (
  id bigint generated always as identity primary key,
  request_id uuid,
  organization_id uuid not null,
  event text not null constraint admin_approval_request_events_event check (event in (
    'requested', 'approved', 'refused', 'cancelled', 'used', 'expired', 'granted_alone',
    'admin_removed', 'resent', 'restored')),
  actor uuid,
  occurred_at timestamptz not null default pg_catalog.clock_timestamp(),
  detail jsonb not null default '{}'::jsonb constraint admin_approval_request_events_detail check (
    pg_catalog.jsonb_typeof(detail) = 'object' and pg_catalog.octet_length(detail::text) <= 2048)
);
create index admin_approval_request_events_request_idx on private.admin_approval_request_events (request_id, id);
create index admin_approval_request_events_org_idx on private.admin_approval_request_events (organization_id, occurred_at desc);
revoke all on table private.admin_approval_request_events from public, anon, authenticated, service_role;

insert into private.notification_copy (key, lang, title, body) values
  ('admin.granted_alone', 'en', 'You are now an Admin of your local',
   '{name} made you an Admin. As the second Admin you approve requests on the Admin desk.'),
  ('admin.granted_alone', 'es', 'Ahora tienes el rol de Administrador/a de tu local',
   '{name} te dio el rol de Administrador/a. Como segunda persona con ese rol, apruebas solicitudes en el Escritorio de Administración.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

-- A scheduled members_directory run without its schedule's approval is
-- recorded as skipped with this note instead of stopping the sweep (gate
-- final r3o1 and r4o1 of #14990).
alter table public.organization_coordination_export_runs
  drop constraint organization_coordination_export_runs_delivery_note_check;
alter table public.organization_coordination_export_runs
  add constraint organization_coordination_export_runs_delivery_note_check check (
    delivery_note is null or delivery_note in (
      'email_transport_unset', 'sftp_transport_unavailable', 'no_recipient',
      'email_send_failed', 'dataset_disabled', 'approval_required'
    )
  );

-- Whether the rule is on for an organization (held means off).
create or replace function private.two_person_rule_on(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_org is not null and coalesce(private.organization_feature_enabled(p_org, 'features.admin_desk.two_person_rule'), false);
$function$;
revoke all on function private.two_person_rule_on(uuid) from public, anon, authenticated, service_role;

-- The organization's live Admins: an organization Admin grant, or a chapter
-- Admin role, held by someone whose memberships are active.
create or replace function private.organization_live_admins(p_org uuid)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select g.user_id
  from public.organization_role_grants g
  join public.organization_memberships m
    on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
  where g.organization_id = p_org and g.role = 'admin'
  union
  select r.user_id
  from public.member_role_chapters r
  join public.chapters c on c.id = r.chapter_id
  join public.member_chapter_memberships cm
    on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
  join public.organization_memberships om
    on om.organization_id = c.organization_id and om.user_id = r.user_id and om.status = 'active'
  where c.organization_id = p_org and r.role = 'admin';
$function$;
revoke all on function private.organization_live_admins(uuid) from public, anon, authenticated, service_role;

-- Whether a person's Admin reach covers a request of this kind (47.5A).
create or replace function private.admin_approval_reach(p_user uuid, p_org uuid, p_kind text, p_chapter text, p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with org_admin as (
    select exists (
      select 1 from public.organization_role_grants g
      join public.organization_memberships m
        on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.organization_id = p_org and g.user_id = p_user and g.role = 'admin') as yes
  ), chapter_admin as (
    select c.id
    from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id and c.organization_id = p_org
    join public.member_chapter_memberships cm
      on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = p_org and om.user_id = r.user_id and om.status = 'active'
    where r.user_id = p_user and r.role = 'admin'
  )
  select p_user is not null and p_org is not null and case p_kind
    when 'grant_organization_admin' then (select yes from org_admin)
    when 'full_export' then (select yes from org_admin)
    when 'grant_chapter_admin' then (select yes from org_admin) or exists (select 1 from chapter_admin where id = p_chapter)
    when 'invite_admin' then (select yes from org_admin) or exists (select 1 from chapter_admin where id = p_chapter)
    when 'reset_admin_mfa' then (select yes from org_admin) or exists (
      select 1 from chapter_admin a
      join public.member_chapter_memberships t
        on t.chapter_id = a.id and t.user_id = p_target and t.status = 'active')
    else false
  end;
$function$;
revoke all on function private.admin_approval_reach(uuid, uuid, text, text, uuid) from public, anon, authenticated, service_role;

-- Pick 47.2A lets a local with one Admin make "the first second Admin" alone.
-- Once the organization has granted alone, or an Admin was removed while the
-- rule was on, it has had a second Admin, so one Admin can never remove the
-- others and then grant alone (gate final r3o2 of #14990).
create or replace function private.admin_may_grant_alone(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  -- An Admin row whose holder is no longer a live Admin (a membership ended
  -- without its role row going) counts as a removal too (gate final r5o1).
  with live as (select a.user_id from private.organization_live_admins(p_org) a)
  select not exists (
      select 1 from private.admin_approval_request_events e
      where e.organization_id = p_org and e.event in ('granted_alone', 'admin_removed'))
    and not exists (
      select 1 from public.organization_role_grants g
      where g.organization_id = p_org and g.role = 'admin' and g.user_id not in (select user_id from live))
    and not exists (
      select 1 from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id
      where c.organization_id = p_org and r.role = 'admin' and r.user_id not in (select user_id from live));
$function$;
revoke all on function private.admin_may_grant_alone(uuid) from public, anon, authenticated, service_role;

-- Records the expiry of every pending or approved request of the
-- organization that has passed its time, dated at that time.
create or replace function private.expire_admin_approval_requests(p_org uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  expired_count integer := 0;
begin
  with due as (
    update private.admin_approval_requests r
    set status = 'expired', invite_email = null, invite_name = null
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
revoke all on function private.expire_admin_approval_requests(uuid) from public, anon, authenticated, service_role;

create or replace function private.admin_approval_request_json(p_request private.admin_approval_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', p_request.id, 'kind', p_request.kind, 'status', p_request.status,
    'chapterId', p_request.chapter_id, 'targetUserId', p_request.target_user_id,
    'inviteEmail', p_request.invite_email, 'inviteName', p_request.invite_name,
    'exportKind', p_request.export_kind, 'scheduleId', p_request.schedule_id,
    'requestedBy', p_request.requested_by, 'requestedAt', p_request.requested_at,
    'expiresAt', p_request.expires_at, 'decidedBy', p_request.decided_by,
    'decidedAt', p_request.decided_at, 'usedAt', p_request.used_at);
$function$;
revoke all on function private.admin_approval_request_json(private.admin_approval_requests) from public, anon, authenticated, service_role;

-- Ask for a second Admin's approval. Answers required=false when the caller
-- may act alone (a grant or an Admin invitation in a local with one Admin, or
-- the rule held), the request when it was made or already exists.
create or replace function public.request_admin_approval(
  p_kind text, p_target_user uuid default null, p_chapter_id text default null,
  p_details jsonb default '{}'::jsonb, p_request_key uuid default extensions.gen_random_uuid())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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

  select * into existing from private.admin_approval_requests r
  where r.organization_id = org and r.kind = p_kind and r.status = 'pending'
    and r.target_user_id is not distinct from p_target_user
    and r.chapter_id is not distinct from p_chapter_id
    and r.export_kind is not distinct from v_export_kind
    and r.schedule_id is not distinct from v_schedule
    and r.invite_email is not distinct from v_email
    and (p_kind <> 'full_export' or v_export_kind = 'coordination_schedule' or r.requested_by = caller)
  order by r.requested_at
  limit 1;
  if found then
    return pg_catalog.jsonb_build_object('required', true, 'request', private.admin_approval_request_json(existing));
  end if;

  insert into private.admin_approval_requests (
    organization_id, kind, chapter_id, target_user_id, invite_email, invite_name,
    export_kind, schedule_id, requested_by, request_key, expires_at)
  values (
    org, p_kind, p_chapter_id, p_target_user,
    case when p_kind = 'invite_admin' then v_email end,
    case when p_kind = 'invite_admin' then v_full_name end,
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
revoke all on function public.request_admin_approval(text, uuid, text, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.request_admin_approval(text, uuid, text, jsonb, uuid) to authenticated;

-- Approve or refuse a request. Approving a grant grants it now, in this
-- session, through the grant function and its own checks.
create or replace function public.decide_admin_approval(p_request_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
    set status = 'refused', decided_by = caller, decided_at = pg_catalog.clock_timestamp(),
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
        then pg_catalog.txid_current() end,
      execution_statement = case when request.kind in ('grant_organization_admin', 'grant_chapter_admin')
        then pg_catalog.statement_timestamp() end
  where id = request.id
  returning * into request;
  insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
  values (request.id, org, 'approved', caller, pg_catalog.jsonb_build_object('kind', request.kind));

  if request.kind = 'grant_organization_admin' then
    perform public.set_member_organization_role(request.target_user_id, 'admin', true);
  elsif request.kind = 'grant_chapter_admin' then
    perform public.set_member_chapter_role(request.target_user_id, request.chapter_id, 'admin', true);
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
revoke all on function public.decide_admin_approval(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.decide_admin_approval(uuid, boolean) to authenticated;

-- The requester withdraws a pending request.
create or replace function public.cancel_admin_approval(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
    set status = 'cancelled', invite_email = null, invite_name = null
    where id = request.id
    returning * into request;
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (request.id, org, 'cancelled', caller, pg_catalog.jsonb_build_object('kind', request.kind));
  end if;
  return pg_catalog.jsonb_build_object('request', private.admin_approval_request_json(request));
end;
end;
$function$;
revoke all on function public.cancel_admin_approval(uuid) from public, anon, authenticated, service_role;
grant execute on function public.cancel_admin_approval(uuid) to authenticated;

-- The Approvals card: the organization's requests of the last 30 days, who
-- may decide each, and whether the rule is on and how many Admins there are.
-- Records any expiry it finds first, so it is volatile.
create or replace function public.list_admin_approval_requests()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
      'canDecide', r.status = 'pending' and r.requested_by <> caller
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
revoke all on function public.list_admin_approval_requests() from public, anon, authenticated, service_role;
grant execute on function public.list_admin_approval_requests() to authenticated;

-- Admits one use of an approved request for the export the requester is
-- running (or, for a members_directory schedule, the schedule's approval) and
-- answers true; otherwise refuses, or, with p_refuse false, answers false.
-- True while the rule is held.
create or replace function private.use_full_export_approval(p_org uuid, p_export_kind text, p_schedule uuid default null, p_refuse boolean default true)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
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
      and ((r.status = 'approved' and r.expires_at > pg_catalog.clock_timestamp())
        or (r.status = 'used' and r.execution_txid = pg_catalog.txid_current()
          and r.execution_statement = pg_catalog.statement_timestamp()))
    order by r.decided_at
    limit 1
    for update;
    if found then
      if request.status = 'approved' then
        update private.admin_approval_requests
        set status = 'used', used_at = pg_catalog.clock_timestamp(), execution_txid = pg_catalog.txid_current(),
            execution_statement = pg_catalog.statement_timestamp()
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
revoke all on function private.use_full_export_approval(uuid, text, uuid, boolean) from public, anon, authenticated, service_role;

-- Role grants: an Admin row written by a signed-in person needs an approval
-- the same session is carrying out, unless the organization has no other
-- Admin, or this is its first second Admin, made by its one Admin (47.2A).
-- An Admin row removed (or moved) while the rule is on is recorded, which
-- ends the first-second-Admin allowance (gate final r3o2 of #14990).
create or replace function private.enforce_admin_grant_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  org uuid;
  old_org uuid;
  target_chapter text;
  grant_kind text;
  removed boolean := false;
  removed_chapter text;
  live uuid[];
  removal_id bigint;
  granter_name text;
begin
  caller := (select auth.uid());
  -- Only member_role_chapters carries a chapter; its fields are read only
  -- there, and OLD is read only when there is one.
  if tg_op <> 'INSERT' then
   if old.role = 'admin' then
    -- NEW is read only on an update: a delete has none.
    if tg_op = 'DELETE' then
      removed := true;
    elsif tg_table_name = 'member_role_chapters' then
      removed := new.role <> 'admin' or new.user_id <> old.user_id or new.chapter_id <> old.chapter_id;
    else
      removed := new.role <> 'admin' or new.user_id <> old.user_id or new.organization_id <> old.organization_id;
    end if;
    if tg_table_name = 'member_role_chapters' then
      removed_chapter := old.chapter_id;
      select c.organization_id into old_org from public.chapters c where c.id = removed_chapter;
    else
      old_org := old.organization_id;
    end if;
    if removed and old_org is not null and private.two_person_rule_on(old_org) then
      insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
      values (null, old_org, 'admin_removed', caller, pg_catalog.jsonb_build_object(
        'kind', case when tg_table_name = 'member_role_chapters' then 'grant_chapter_admin' else 'grant_organization_admin' end,
        'targetUserId', old.user_id, 'chapterId', removed_chapter));
    end if;
   end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.role <> 'admin' then
    return new;
  end if;
  if tg_table_name = 'member_role_chapters' then
    target_chapter := new.chapter_id;
    grant_kind := 'grant_chapter_admin';
    if tg_op = 'UPDATE' and not removed then
      if old.role = 'admin' then
        return new;
      end if;
    end if;
    select c.organization_id into org from public.chapters c where c.id = target_chapter;
  else
    grant_kind := 'grant_organization_admin';
    if tg_op = 'UPDATE' and not removed then
      if old.role = 'admin' then
        return new;
      end if;
    end if;
    org := new.organization_id;
  end if;
  if caller is null or coalesce((select auth.jwt() ->> 'role'), '') = 'service_role' then
    return new;
  end if;
  if grant_kind = 'grant_organization_admin' then
    if exists (select 1 from public.organization_role_grants g
      where g.organization_id = org and g.user_id = new.user_id and g.role = 'admin') then
      return new;
    end if;
  else
    if exists (select 1 from public.member_role_chapters r
      where r.user_id = new.user_id and r.chapter_id = target_chapter and r.role = 'admin') then
      return new;
    end if;
    -- An organization Admin who is also made a chapter's Admin gains nothing.
    if exists (select 1 from public.organization_role_grants g
      join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.organization_id = org and g.user_id = new.user_id and g.role = 'admin') then
      return new;
    end if;
  end if;
  if not private.two_person_rule_on(org) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  if exists (
    select 1 from private.admin_approval_requests r
    where r.organization_id = org and r.target_user_id = new.user_id and r.kind = grant_kind
      and r.chapter_id is not distinct from target_chapter
      and r.status = 'approved' and r.decided_by = caller and r.execution_txid = pg_catalog.txid_current()
      and r.execution_statement = pg_catalog.statement_timestamp()) then
    return new;
  end if;
  -- Putting back an Admin the same person removed in the last 24 hours, into
  -- the same place (the learning-period undo), restores it once; it does not
  -- grant (gate finals r5o2, r7o1, r8o1).
  select e.id into removal_id
  from private.admin_approval_request_events e
  where e.organization_id = org and e.event = 'admin_removed' and e.actor = caller
    and e.detail ->> 'targetUserId' = new.user_id::text and e.detail ->> 'kind' = grant_kind
    and (e.detail ->> 'chapterId') is not distinct from target_chapter
    and e.occurred_at > pg_catalog.clock_timestamp() - interval '24 hours'
    and not exists (
      select 1 from private.admin_approval_request_events r
      where r.organization_id = org and r.event = 'restored' and r.detail ->> 'removedEventId' = e.id::text)
  order by e.id desc
  limit 1;
  if removal_id is not null then
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (null, org, 'restored', caller, pg_catalog.jsonb_build_object(
      'kind', grant_kind, 'targetUserId', new.user_id, 'chapterId', target_chapter, 'removedEventId', removal_id));
    return new;
  end if;
  -- The one-Admin allowance looks at every live Admin, the target included:
  -- promoting a local's existing second Admin is not its first second Admin
  -- (gate final r7o2).
  select coalesce(pg_catalog.array_agg(a.user_id), array[]::uuid[]) into live
  from private.organization_live_admins(org) a;
  if pg_catalog.cardinality(live) = 0 or live = array[new.user_id] then
    return new;
  end if;
  if live = array[caller] and private.admin_may_grant_alone(org) then
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (null, org, 'granted_alone', caller, pg_catalog.jsonb_build_object(
      'kind', grant_kind, 'targetUserId', new.user_id, 'chapterId', target_chapter));
    select p.full_name into granter_name from public.member_profiles p where p.id = caller;
    perform private.notify_member(new.user_id, 'admin.granted_alone',
      pg_catalog.jsonb_build_object('name', coalesce(nullif(pg_catalog.btrim(granter_name), ''), 'An Admin')));
    return new;
  end if;
  raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
end;
end;
$function$;
revoke all on function private.enforce_admin_grant_approval() from public, anon, authenticated, service_role;

create trigger z96_admin_grant_needs_second_admin
before insert or update of role, user_id or delete on public.organization_role_grants
for each row execute function private.enforce_admin_grant_approval();
create trigger z96_admin_grant_needs_second_admin
before insert or update of role, user_id, chapter_id or delete on public.member_role_chapters
for each row execute function private.enforce_admin_grant_approval();

-- An invitation that starts someone as Admin (47.6A): sent by the Admin who
-- approved it, once, for the approved chapter and address. A resend keeps its
-- approval only along a chain this rule admitted (gate final r4o3 of #14990:
-- an Admin invitation sent while the rule was held is not revived alone).
-- The first second Admin of a one-Admin local is invited alone (47.2A).
create or replace function private.enforce_admin_invitation_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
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
    and ((r.status = 'approved' and r.invite_email = new.normalized_email and r.expires_at > pg_catalog.clock_timestamp())
      or (r.status = 'used' and r.execution_txid = pg_catalog.txid_current()
        and r.execution_statement = pg_catalog.statement_timestamp()))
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
revoke all on function private.enforce_admin_invitation_approval() from public, anon, authenticated, service_role;

create trigger z96_admin_invitation_needs_second_admin
before insert on public.member_invitations
for each row execute function private.enforce_admin_invitation_approval();

-- Resetting another Admin's two-step sign-in: begin_mfa_reset writes the
-- boundary in the approver's session after approval.
create or replace function private.enforce_admin_mfa_reset_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  org uuid;
  request private.admin_approval_requests%rowtype;
begin
  caller := (select auth.uid());
  if caller is null or new.user_id = caller or coalesce((select auth.jwt() ->> 'role'), '') = 'service_role' then
    return new;
  end if;
  -- The organization begin_mfa_reset authorized against; a chapterless
  -- organization Admin resolves through the staff organization, and failing
  -- both, any organization where both are live Admins (gate final r6o1).
  org := coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
  if org is null then
    select om.organization_id into org
    from public.organization_memberships om
    where om.user_id = new.user_id and om.status = 'active'
      and exists (select 1 from private.organization_live_admins(om.organization_id) x where x.user_id = new.user_id)
      and exists (select 1 from private.organization_live_admins(om.organization_id) x where x.user_id = caller)
    order by om.organization_id
    limit 1;
  end if;
  if org is null or not exists (select 1 from private.organization_live_admins(org) a where a.user_id = new.user_id) then
    return new;
  end if;
  if not private.two_person_rule_on(org) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-approval:' || org::text, 509));
  perform private.expire_admin_approval_requests(org);
  select * into request from private.admin_approval_requests r
  where r.organization_id = org and r.kind = 'reset_admin_mfa' and r.target_user_id = new.user_id
    and r.decided_by = caller
    and ((r.status = 'approved' and r.expires_at > pg_catalog.clock_timestamp())
      or (r.status = 'used' and r.execution_txid = pg_catalog.txid_current()
        and r.execution_statement = pg_catalog.statement_timestamp()))
  order by r.decided_at
  limit 1
  for update;
  if not found then
    raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
  end if;
  if request.status = 'approved' then
    update private.admin_approval_requests
    set status = 'used', used_at = pg_catalog.clock_timestamp(), execution_txid = pg_catalog.txid_current(),
        execution_statement = pg_catalog.statement_timestamp()
    where id = request.id;
    insert into private.admin_approval_request_events (request_id, organization_id, event, actor, detail)
    values (request.id, org, 'used', caller, pg_catalog.jsonb_build_object('kind', 'reset_admin_mfa'));
  end if;
  return new;
end;
end;
$function$;
revoke all on function private.enforce_admin_mfa_reset_approval() from public, anon, authenticated, service_role;

create trigger z96_admin_mfa_reset_needs_second_admin
before insert or update of invalid_before on private.member_mfa_reset_boundaries
for each row execute function private.enforce_admin_mfa_reset_approval();

-- Full exports that write a run row. A scheduled members_directory run (no
-- signed-in person) whose schedule is not approved is kept as a skipped run
-- with note approval_required, so one organization's schedule never stops
-- the sweep for the others (gate final r3o1, r4o1). A run that is not going
-- to deliver (skipped, not configured) needs no approval. A same-key replay
-- of the filtered export within its 15 minutes writes no run and is the same
-- approved export, so it is not asked again (r4o4).
create or replace function private.enforce_full_export_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if tg_table_name = 'organization_data_export_runs' then
    if (select auth.uid()) is not null then
      perform private.use_full_export_approval(new.organization_id, 'filtered');
    end if;
  elsif new.dataset = 'members_directory' and new.status in ('queued', 'running', 'ready') then
    if (select auth.uid()) is null then
      if not private.use_full_export_approval(new.organization_id, 'coordination_schedule', new.schedule_id, false) then
        new.status := 'skipped';
        new.row_count := 0;
        new.delivery_note := 'approval_required';
      end if;
    else
      perform private.use_full_export_approval(new.organization_id, 'coordination_schedule', new.schedule_id);
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_full_export_approval() from public, anon, authenticated, service_role;

create trigger z96_full_export_needs_second_admin
before insert on public.organization_data_export_runs
for each row execute function private.enforce_full_export_approval();
create trigger z96_full_export_needs_second_admin
before insert on public.organization_coordination_export_runs
for each row execute function private.enforce_full_export_approval();

-- The organization-wide member directory CSV writes no run row; it asks for
-- the approval itself. Otherwise unchanged from 20261218245000 (#15041).
CREATE OR REPLACE FUNCTION public.export_member_directory_csv(p_expected_org uuid, p_expected_chapter text, p_locale text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  export_payload jsonb;
  caller uuid;
  caller_org uuid;
  caller_chapter text;
  org_admin boolean;
  chapter_admin boolean;
  officer boolean;
  roster_office boolean;
  basis text;
  spanish boolean;
  total integer;
  lines text;
  header text;
  crlf text;
begin
  -- The audit write joins the case graph: take its lock before anything else.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  caller_org := private.current_member_organization();
  caller_chapter := private.current_member_chapter();
  org_admin := false;
  chapter_admin := false;
  officer := false;
  roster_office := false;
  spanish := p_locale = 'es';
  crlf := pg_catalog.chr(13) || pg_catalog.chr(10);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'locale out of range' using errcode = '22023';
  end if;
  if caller is null or caller_org is null or caller_chapter is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- The page exports the directory it displayed: a chapter or organization
  -- switched since then (another tab) refuses rather than exporting another
  -- list under the old one.
  if caller_org is distinct from p_expected_org or caller_chapter is distinct from p_expected_chapter then
    raise exception 'directory context changed' using errcode = 'PT409';
  end if;
  -- The internal platform organization stays outside union exports
  -- (AGENTS.md; private.organization_export_dataset, 20261028080000).
  if not private.organization_is_union(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  org_admin := private.has_organization_role(caller_org, array['admin']);
  if not org_admin then
    chapter_admin := private.member_has_chapter_role(caller_chapter, array['admin']);
    if not chapter_admin then
      -- #14657 (owner pick 25A): of the two offices member_directory_officer
      -- admits, only the chapter President exports; the Secretary-Treasurer
      -- budget office reads the directory but exports nothing.
      officer := private.member_directory_officer(caller_org, caller_chapter)
        and private.member_has_chapter_role(caller_chapter, array['vp']);
      if not officer then
        roster_office := private.chapter_roster_office_holder(caller_org, caller_chapter);
      end if;
    end if;
  end if;
  if not (org_admin or chapter_admin or officer or roster_office) then
    if private.member_directory_officer(caller_org, caller_chapter) then
      -- #14875 line 2: the roster officer is named only once its release
      -- switch is on for this organization; held means invisible.
      if private.organization_feature_enabled(caller_org, 'features.member_invitations.roster_office') then
        raise exception 'Only admins, the chapter President and the chapter roster officer can export the member directory.'
          using errcode = '42501', hint = 'directory-export-not-for-budget-office';
      end if;
      raise exception 'Only admins and the chapter President can export the member directory.'
        using errcode = '42501', hint = 'directory-export-not-for-budget-office';
    end if;
    raise exception 'admin role required' using errcode = '42501';
  end if;
  basis := case
    when org_admin then 'organization_admin'
    when chapter_admin then 'chapter_admin'
    when roster_office then 'roster_office'
    else 'president'
  end;
  -- #14660 (47.3A): the organization-wide directory is a full export; while
  -- the two-person rule is on it needs a second Admin's approval, used once.
  if org_admin then
    perform private.use_full_export_approval(caller_org, 'member_directory_csv');
  end if;

  -- The same rows and fields as get_admin_member_directory, without paging.
  with visible as materialized (
    select p.id, p.full_name,
      p.member_since::integer as member_since_year,
      located.chapter_name, located.display_title,
      private.organization_member_roles(
        p.id, caller_org, case when org_admin then null else caller_chapter end
      ) as roles,
      -- Only the fields the member shared with administrators leave this row.
      case when d.details_visibility = 'admins' then d.pronouns end as shared_pronouns,
      case when d.details_visibility = 'admins' then d.job_title end as shared_job_title,
      case when d.details_visibility = 'admins' then d.worksite end as shared_worksite,
      case when d.details_visibility = 'admins' then d.shift end as shared_shift,
      case when d.details_visibility = 'admins' then d.classification end as shared_classification,
      case when d.phone_visibility = 'admins' then d.phone end as shared_phone
    from public.member_profiles p
    join public.organization_memberships om
      on om.user_id = p.id
     and om.organization_id = caller_org
     and om.status = 'active'
    join lateral (
      select c.id as chapter_id, c.name as chapter_name, cm.display_title
      from public.member_chapter_memberships cm
      join public.chapters c
        on c.id = cm.chapter_id
       and c.organization_id = caller_org
      where cm.user_id = p.id
        and cm.status = 'active'
        and (org_admin or c.id = caller_chapter)
      order by (c.id = p.chapter_id) desc, c.order_index, c.id
      limit 1
    ) located on true
    left join public.member_profile_details d on d.user_id = p.id
  )
  select pg_catalog.count(*)::integer,
    pg_catalog.string_agg(pg_catalog.concat_ws(',',
      private.member_directory_csv_cell(v.full_name),
      private.member_directory_csv_cell(v.member_since_year::text),
      private.member_directory_csv_cell(v.chapter_name),
      private.member_directory_csv_cell(v.display_title),
      private.member_directory_csv_cell((
        select pg_catalog.string_agg(case r.role
          when 'steward' then case when spanish then 'Delegado' else 'Steward' end
          when 'coordinator' then case when spanish then 'Coordinador/a de quejas' else 'Grievance coordinator' end
          when 'advisor' then case when spanish then 'Asesor' else 'Advisor' end
          when 'admin' then 'Admin'
          when 'vp' then case when spanish then 'Presidente' else 'President' end
          when 'secretary' then case when spanish then 'Secretario/a' else 'Secretary' end
          when 'records' then case when spanish then 'Solo registros' else 'Records only' end
          when 'treasurer' then case when spanish then 'Tesorero/a' else 'Treasurer' end
          when 'roster' then case when spanish then 'Encargado/a de la lista' else 'Roster officer' end
          else r.role end, '; ' order by r.role)
        from pg_catalog.jsonb_array_elements_text(v.roles) as r(role)
      )),
      private.member_directory_csv_cell(v.shared_pronouns),
      private.member_directory_csv_cell(v.shared_job_title),
      private.member_directory_csv_cell(v.shared_worksite),
      private.member_directory_csv_cell(v.shared_shift),
      private.member_directory_csv_cell(v.shared_classification),
      private.member_directory_csv_cell(v.shared_phone)
    ), crlf order by v.full_name, v.id)
  into total, lines
  from visible v;

  -- At most 5,000 rows in one file.
  if total > 5000 then
    raise exception 'export too large' using errcode = '54000';
  end if;

  header := case when spanish
    then 'Nombre completo,Miembro desde,Capítulo,Título de cargo,Funciones del personal,Pronombres,Puesto,Lugar de trabajo,Turno,Clasificación del puesto,Teléfono'
    else 'Full name,Member since,Chapter,Officer title,Staff roles,Pronouns,Job title,Worksite,Shift,Job classification,Phone'
  end;

  insert into public.organization_audit_ledger
    (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
  values (caller_org, 'exports', 'member_directory_export', 'export', caller,
    case when org_admin then 'organization' else 'chapter' end,
    case when org_admin then caller_org::text else caller_chapter end,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'chapterId', case when org_admin then null else caller_chapter end,
      'count', total,
      'exportType', 'member_directory_csv',
      'role', basis)));

  export_payload := pg_catalog.jsonb_build_object(
    'csv', header || crlf || coalesce(lines || crlf, ''),
    'rowCount', total,
    'scope', case when org_admin then 'organization' else 'chapter' end,
    'chapterId', case when org_admin then null else caller_chapter end
  );
  -- Journal only after the complete, available response has been built.
  perform private.learning_journal_append('member_directory_export_request',
    'private.learning_export_calls', extensions.gen_random_uuid()::text);

  return export_payload;
end;
$function$;

-- Review the new triggers and their functions; an unreviewed dependency
-- blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name in (
        'z96_admin_grant_needs_second_admin', 'z96_admin_invitation_needs_second_admin',
        'z96_admin_mfa_reset_needs_second_admin', 'z96_full_export_needs_second_admin'))
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'enforce_admin_grant_approval()', 'enforce_admin_invitation_approval()',
        'enforce_admin_mfa_reset_approval()', 'enforce_full_export_approval()',
        'two_person_rule_on(p_org uuid)', 'organization_live_admins(p_org uuid)',
        'expire_admin_approval_requests(p_org uuid)',
        'use_full_export_approval(p_org uuid, p_export_kind text, p_schedule uuid, p_refuse boolean)',
        'admin_may_grant_alone(p_org uuid)',
        'admin_approval_reach(p_user uuid, p_org uuid, p_kind text, p_chapter text, p_target uuid)',
        'current_member_organization()', 'current_mobile_staff_organization()',
        'member_session_handle(p_session_id uuid)',
        -- This edition's admin rank rule (20261125120100).
        'admin_rank_permits(p_actor uuid, p_target uuid, p_organization_id uuid)',
        'admin_rank_in_organization(p_user_id uuid, p_organization_id uuid)'))
   or (kind = 'function' and schema_name = 'public' and object_name in (
        'begin_mfa_reset(p_user_id uuid)', 'authorize_mfa_reset(p_user_id uuid)'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_second_admin_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the second-Admin approval: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_second_admin_lifecycle$;

notify pgrst, 'reload schema';
commit;
