-- REQ-UNIONGROUND-ADMIN-DEMO-MODE-HIDDEN-FICTIONAL-ORGANIZATION-20261206 (#12624), part 2 of 2.
-- Act-as for the Union Ground platform admin, bounded by the database, and
-- its audit log. Depends on 20261208113000_demo_organization_boundary.sql.
--
-- How act-as works. The admin never becomes a member of the demo
-- organization and nothing changes who auth.uid() is. A server route mints an
-- ordinary Auth session for one fictional demo person, and only after this
-- database says yes:
--   1. demo_act_as_authorize(persona_key) runs with the ADMIN's own token.
--      It refuses unless the caller holds the demo_mode platform capability
--      on an aal2 session (private.demo_mode_operator) and the person is a
--      pickable demo person who belongs to the demo organization and to no
--      other, carries the demo marker, is not banned or deleted and is not a
--      platform operator. It records a grant that lasts 60 seconds and returns
--      the person's id, which is the only id the server may mint for.
--   2. After minting, the server (service role) binds the new session to the
--      grant with demo_act_as_bind: once, before the grant expires, and only
--      for a session that belongs to that person. The act-as session lasts at
--      most 60 minutes.
--   3. demo_act_as_end (service role) ends it and deletes the person's Auth
--      session.
--
-- The audit hook. PostgREST calls public.demo_request_audit() before every
-- request (pgrst.db_pre_request). Its first statement returns at once unless
-- the token carries the demo marker, so ordinary requests pay one string
-- search. A demo person's request is refused unless its session is bound to
-- an act-as session that is still open (and whose admin still holds
-- demo_mode), and every request that can write (not GET or HEAD, and not in a
-- read-only transaction) is recorded as the admin acting as that person.
--
-- Rollback of the hook, one line (then reload PostgREST):
--   alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.to_regclass('private.demo_organization') is null
     or pg_catalog.to_regclass('private.demo_mode_audit') is null
     or pg_catalog.to_regprocedure('private.user_is_demo_persona(uuid)') is null then
    raise exception 'demo act-as requires 20261208113000_demo_organization_boundary';
  end if;
  if exists (select 1 from pg_catalog.pg_db_role_setting s
      join pg_catalog.pg_roles r on r.oid = s.setrole
      where r.rolname = 'authenticator' and s.setdatabase = 0
        and pg_catalog.array_to_string(s.setconfig, ',') ~ 'pgrst\.db_pre_request') then
    raise exception 'authenticator already has a pre-request function';
  end if;
end;
$predecessors$;

-- ------------------------------------------------------------- sessions

create table private.demo_act_as_sessions (
  id uuid primary key default extensions.gen_random_uuid(),
  admin_user_id uuid not null,
  admin_session_id uuid not null,
  persona_user_id uuid not null,
  persona_session_id uuid unique,
  state text not null default 'granted',
  granted_at timestamptz not null default pg_catalog.now(),
  started_at timestamptz,
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text,
  constraint demo_act_as_sessions_state check (state in ('granted', 'active', 'ended')),
  constraint demo_act_as_sessions_shape check (
    (state = 'granted' and persona_session_id is null and started_at is null and ended_at is null)
    or (state = 'active' and persona_session_id is not null and started_at is not null and ended_at is null)
    or (state = 'ended' and ended_at is not null and end_reason is not null)),
  constraint demo_act_as_sessions_reason check (
    end_reason is null or end_reason in ('exit', 'expired', 'signout', 'revoked', 'unbound'))
);
create index demo_act_as_sessions_admin_idx on private.demo_act_as_sessions (admin_user_id, granted_at desc);
create index demo_act_as_sessions_persona_idx on private.demo_act_as_sessions (persona_user_id, state);
alter table private.demo_act_as_sessions enable row level security;
alter table private.demo_act_as_sessions force row level security;
revoke all on table private.demo_act_as_sessions from public, anon, authenticated, service_role;
comment on table private.demo_act_as_sessions is
  '#12624: each act-as of the platform admin as one demo person: the 60-second grant, the bound Auth session (at most 60 minutes) and how it ended. Ids only; kept after the accounts are gone.';

-- --------------------------------------------------------- the operator

-- Shaped like private.compass_platform_operator (20261002135500): this
-- session, at aal2, of a live account with a second factor, no reset boundary
-- after the session started and no recovery lock, holding demo_mode.
create function private.demo_mode_operator()
returns boolean language sql stable security definer set search_path = ''
as $function$
  select coalesce(
    private.mfa_satisfied() and private.has_second_factor((select auth.uid()))
    and not private.user_is_demo_persona((select auth.uid()))
    and exists (
      select 1 from private.platform_operators o
      join auth.users u on u.id = o.user_id
      join auth.sessions s on s.user_id = u.id
      left join private.member_mfa_reset_boundaries b on b.user_id = u.id
      where o.user_id = (select auth.uid()) and o.revoked_at is null
        and 'demo_mode' = any (o.capabilities)
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now())
        and s.id::text = (select auth.jwt() ->> 'session_id')
        and (s.aal = 'aal2' or private.verified_key_session(u.id, s.id))
        and (s.not_after is null or s.not_after > pg_catalog.now())
        and s.created_at > coalesce(b.invalid_before, '-infinity'::timestamptz)
        and not exists (select 1 from private.member_mfa_recovery_locks l where l.user_id = u.id)
    ), false)
$function$;
revoke all on function private.demo_mode_operator() from public, anon, authenticated, service_role;
comment on function private.demo_mode_operator() is
  '#12624: true only on an aal2 session of a live platform operator holding demo_mode.';

-- A demo person the admin may act as: pickable, carrying the demo marker,
-- live, active in the demo organization and in no other, not an operator.
create function private.demo_persona_actable(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select p_user_id is not null and exists (
    select 1 from private.demo_personas p
    join private.demo_organization d on d.organization_id = p.organization_id
    join auth.users u on u.id = p.user_id
    join public.organizations o on o.id = d.organization_id
    where p.user_id = p_user_id and p.pickable
      and o.status = 'active' and o.is_fictional
      and u.raw_app_meta_data ->> 'ug_demo_persona' = 'true'
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now())
      and exists (select 1 from public.organization_memberships m
        where m.user_id = p.user_id and m.organization_id = d.organization_id and m.status = 'active')
      and not exists (select 1 from public.organization_memberships m
        where m.user_id = p.user_id and m.organization_id <> d.organization_id and m.status = 'active')
      and not exists (select 1 from private.platform_operators po where po.user_id = p.user_id));
$function$;
revoke all on function private.demo_persona_actable(uuid) from public, anon, authenticated, service_role;

-- ----------------------------------------------------------------- RPCs

create function public.list_demo_personas()
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
begin
  if not private.mfa_satisfied() or not private.demo_mode_operator() then
    raise exception 'demo mode unavailable' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', p.persona_key, 'label', p.label)
      order by p.label, p.persona_key)
    from private.demo_personas p
    where private.demo_persona_actable(p.user_id)), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_demo_personas() from public, anon, authenticated, service_role;
grant execute on function public.list_demo_personas() to authenticated;
comment on function public.list_demo_personas() is
  '#12624: the demo people the platform admin may act as (key and label only). demo_mode operators on an aal2 session only.';

create function public.demo_act_as_authorize(p_persona_key text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_admin uuid;
  v_admin_session uuid;
  v_persona uuid;
  v_grant uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_admin := (select auth.uid());
  if not private.mfa_satisfied() or not private.demo_mode_operator() then
    raise exception 'demo mode unavailable' using errcode = '42501';
  end if;
  v_admin_session := ((select auth.jwt()) ->> 'session_id')::uuid;
  select p.user_id into v_persona from private.demo_personas p
   where p.persona_key = p_persona_key;
  -- One answer for every refusal, so the caller cannot tell which accounts exist.
  if v_persona is null or not private.demo_persona_actable(v_persona) then
    raise exception 'demo mode unavailable' using errcode = '42501';
  end if;
  if (select pg_catalog.count(*) from private.demo_act_as_sessions s
       where s.admin_user_id = v_admin and s.granted_at > pg_catalog.now() - interval '1 hour') >= 30 then
    raise exception 'demo mode rate limited' using errcode = 'P0001';
  end if;
  insert into private.demo_act_as_sessions (admin_user_id, admin_session_id, persona_user_id, expires_at)
  values (v_admin, v_admin_session, v_persona, pg_catalog.now() + interval '60 seconds')
  returning id into v_grant;
  insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id)
  values ('act_as_granted', v_admin, v_persona, v_grant);
  return pg_catalog.jsonb_build_object('grantId', v_grant, 'personaUserId', v_persona);
end;
$function$;
revoke all on function public.demo_act_as_authorize(text) from public, anon, authenticated, service_role;
grant execute on function public.demo_act_as_authorize(text) to authenticated;
comment on function public.demo_act_as_authorize(text) is
  '#12624: the database decision for act-as. Admin token only (demo_mode on aal2); returns a 60-second grant and the one person id the server may mint a session for.';

create function public.demo_act_as_bind(p_grant_id uuid, p_persona_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_row private.demo_act_as_sessions%rowtype;
  v_expires timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  v_expires := pg_catalog.now() + interval '60 minutes';
  select * into v_row from private.demo_act_as_sessions s where s.id = p_grant_id for update;
  if v_row.id is null or v_row.state <> 'granted' or v_row.expires_at <= pg_catalog.now()
     or p_persona_session_id is null
     or not exists (select 1 from auth.sessions a
       where a.id = p_persona_session_id and a.user_id = v_row.persona_user_id)
     or exists (select 1 from private.demo_act_as_sessions s where s.persona_session_id = p_persona_session_id)
     or not private.demo_persona_actable(v_row.persona_user_id) then
    raise exception 'demo mode grant unavailable' using errcode = '42501';
  end if;
  update private.demo_act_as_sessions
     set state = 'active', persona_session_id = p_persona_session_id,
         started_at = pg_catalog.now(), expires_at = v_expires
   where id = p_grant_id;
  insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id)
  values ('act_as_started', v_row.admin_user_id, v_row.persona_user_id, p_grant_id);
  return pg_catalog.jsonb_build_object('actSessionId', p_grant_id, 'expiresAt', v_expires);
end;
$function$;
revoke all on function public.demo_act_as_bind(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.demo_act_as_bind(uuid, uuid) to service_role;
comment on function public.demo_act_as_bind(uuid, uuid) is
  '#12624: binds a freshly minted demo person session to its grant, once, within 60 seconds. Service role only.';

-- Ends one act-as session and deletes the person's Auth session, as
-- public.revoke_verified_key_session does for a key session. Called by the
-- server on Exit, on the admin's sign-out and when a session is found expired.
-- The graph gate and then the exclusive Auth bookkeeping lock come first,
-- before any Auth tuple is touched; the variables live in an inner block so
-- the body opens with them.
create function public.demo_act_as_end(p_act_session_id uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('exit', 'expired', 'signout', 'revoked', 'unbound') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  declare
    v_row private.demo_act_as_sessions%rowtype;
  begin
    select * into v_row from private.demo_act_as_sessions s where s.id = p_act_session_id for update;
    if v_row.id is null then
      raise exception 'demo mode session unavailable' using errcode = '22023';
    end if;
    if v_row.state = 'ended' then
      return pg_catalog.jsonb_build_object('actSessionId', v_row.id, 'ended', true, 'idempotent', true);
    end if;
    if v_row.persona_session_id is not null then
      delete from auth.sessions where id = v_row.persona_session_id and user_id = v_row.persona_user_id;
    end if;
    update private.demo_act_as_sessions
       set state = 'ended', ended_at = pg_catalog.now(), end_reason = p_reason
     where id = v_row.id;
    insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id, path)
    values ('act_as_ended', v_row.admin_user_id, v_row.persona_user_id, v_row.id, p_reason);
    return pg_catalog.jsonb_build_object('actSessionId', v_row.id, 'ended', true, 'idempotent', false);
  end;
end;
$function$;
revoke all on function public.demo_act_as_end(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.demo_act_as_end(uuid, text) to service_role;
comment on function public.demo_act_as_end(uuid, text) is
  '#12624: ends an act-as session and deletes the demo person''s Auth session. Service role only; idempotent.';

create function public.list_demo_audit(p_before bigint default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
begin
  if not private.mfa_satisfied() or not private.demo_mode_operator() then
    raise exception 'demo mode unavailable' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid limit' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', a.id, 'at', a.at, 'event', a.event, 'personaKey', p.persona_key, 'personaLabel', p.label,
      'actSessionId', a.act_session_id, 'method', a.method, 'path', a.path) order by a.id desc)
    from (select * from private.demo_mode_audit x
           where x.admin_user_id = (select auth.uid())
             and (p_before is null or x.id < p_before)
           order by x.id desc limit p_limit) a
    left join private.demo_personas p on p.user_id = a.persona_user_id), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_demo_audit(bigint, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_demo_audit(bigint, integer) to authenticated;
comment on function public.list_demo_audit(bigint, integer) is
  '#12624: the caller''s own demo-mode record, newest first: grants, act-as sessions and the requests made in them.';

-- ------------------------------------------------------- the audit hook

create function public.demo_request_audit()
returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claims jsonb;
  v_persona uuid;
  v_session uuid;
  v_act private.demo_act_as_sessions%rowtype;
  v_method text;
begin
  -- Ordinary requests: one string search, then out. Only a token whose
  -- claims mention the demo marker goes further.
  if pg_catalog.strpos(coalesce(pg_catalog.current_setting('request.jwt.claims', true), ''), 'ug_demo_persona') = 0 then
    return;
  end if;
  v_claims := pg_catalog.current_setting('request.jwt.claims', true)::jsonb;
  -- The marker counts only in application metadata, which only the service
  -- role can write; the same word in user metadata is ignored.
  if (v_claims -> 'app_metadata' ->> 'ug_demo_persona') is distinct from 'true' then
    return;
  end if;
  v_persona := nullif(v_claims ->> 'sub', '')::uuid;
  v_session := nullif(v_claims ->> 'session_id', '')::uuid;
  -- The admin must still hold demo_mode and be free of a recovery lock: a
  -- revoked or locked admin's open act-as session stops at once.
  select s.* into v_act from private.demo_act_as_sessions s
    join private.platform_operators o on o.user_id = s.admin_user_id
   where s.persona_session_id = v_session and s.persona_user_id = v_persona
     and s.state = 'active' and s.expires_at > pg_catalog.now()
     and o.revoked_at is null and 'demo_mode' = any (o.capabilities)
     and not exists (select 1 from private.member_mfa_recovery_locks l where l.user_id = s.admin_user_id);
  if v_act.id is null then
    raise exception 'demo mode session ended' using errcode = '42501';
  end if;
  -- Reads are not recorded. PostgREST runs GET and HEAD, and a POST to a
  -- STABLE or IMMUTABLE function, in a read-only transaction, where an insert
  -- would fail the request; such a request cannot write anything to record.
  v_method := pg_catalog.upper(coalesce(pg_catalog.current_setting('request.method', true), ''));
  if v_method in ('GET', 'HEAD') or pg_catalog.current_setting('transaction_read_only') = 'on' then
    return;
  end if;
  insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id, method, path)
  values ('request', v_act.admin_user_id, v_persona, v_act.id,
    case when v_method ~ '^[A-Z]{3,7}$' then v_method end,
    pg_catalog.left(pg_catalog.regexp_replace(
      coalesce(pg_catalog.current_setting('request.path', true), ''), '[[:cntrl:]]', '', 'g'), 200));
end;
$function$;
revoke all on function public.demo_request_audit() from public, anon, authenticated, service_role;
-- PostgREST calls the hook as the request's role, for every role it serves.
grant execute on function public.demo_request_audit() to anon, authenticated, service_role;
comment on function public.demo_request_audit() is
  '#12624: PostgREST pre-request hook. Returns at once unless the token carries the demo marker; refuses a demo person outside an open act-as session and records each non-read request as the admin acting as that person. Rollback: alter role authenticator reset pgrst.db_pre_request.';

alter role authenticator set pgrst.db_pre_request = 'public.demo_request_audit';
notify pgrst, 'reload config';

-- ------------------------------------------------ account lifecycle review

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name in ('public', 'private')
   and pg_catalog.split_part(s.object_name, '(', 1) in (
     'demo_mode_operator', 'demo_persona_actable', 'list_demo_personas', 'demo_act_as_authorize',
     'demo_act_as_bind', 'demo_act_as_end', 'list_demo_audit', 'demo_request_audit')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
