-- #12624, follow-up to #12643. No new minting route or grant.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- At bind the caller is the service role; at request time it is the
-- persona. Neither token can establish the admin's current standing.
-- Use the exact authorizing session, not another session of that account.
-- A verified key must be checked against that session, not the caller's JWT.
-- No qualifying row means NULL (refusal); infinity means no Auth deadline.
create function private.demo_admin_session_deadline(p_admin uuid, p_session uuid)
returns timestamptz language sql stable security definer set search_path = ''
as $function$
  select coalesce(s.not_after, 'infinity'::timestamptz)
    from private.platform_operators o
    join auth.users u on u.id = o.user_id
    join auth.sessions s on s.user_id = u.id and s.id = p_session
    left join private.member_mfa_reset_boundaries b on b.user_id = u.id
   where o.user_id = p_admin and o.revoked_at is null and 'demo_mode' = any (o.capabilities)
     and not private.user_is_demo_persona(u.id)
     and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now())
     and s.created_at > coalesce(b.invalid_before, '-infinity'::timestamptz)
     and not exists (select 1 from private.member_mfa_recovery_locks l where l.user_id = u.id)
     and ((s.aal = 'aal2' and private.has_second_factor(u.id))
          or private.verified_key_session(u.id, s.id))
$function$;
revoke all on function private.demo_admin_session_deadline(uuid, uuid) from public, anon, authenticated, service_role;

-- Serialize Auth changes in the same order as demo_act_as_end. The row
-- returned by UPDATE is the sole deadline for the ledger and the caller.
create or replace function public.demo_act_as_bind(p_grant_id uuid, p_persona_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  declare
    v_row private.demo_act_as_sessions%rowtype;
    v_admin_until timestamptz;
    v_started timestamptz;
    v_expires timestamptz;
  begin
    select * into v_row from private.demo_act_as_sessions s where s.id = p_grant_id for update;
    v_started := pg_catalog.clock_timestamp();
    v_admin_until := private.demo_admin_session_deadline(v_row.admin_user_id, v_row.admin_session_id);
    if v_row.id is null or v_row.state <> 'granted' or v_row.expires_at <= v_started
       or v_admin_until is null or v_admin_until <= v_started
       or exists (select 1 from private.demo_act_as_sessions s where s.persona_session_id = p_persona_session_id)
       or not private.demo_persona_actable(v_row.persona_user_id) then
      raise exception 'demo mode grant unavailable' using errcode = '42501';
    end if;
    update auth.sessions a
       set not_after = least(a.not_after, v_admin_until, v_started + interval '60 minutes',
                             a.created_at + interval '60 minutes')
     where a.id = p_persona_session_id and a.user_id = v_row.persona_user_id
       and a.created_at >= v_row.granted_at and a.created_at <= v_started
       and (a.not_after is null or a.not_after > v_started)
     returning a.not_after into v_expires;
    if not found then
      raise exception 'demo mode grant unavailable' using errcode = '42501';
    end if;
    update private.demo_act_as_sessions
       set state = 'active', persona_session_id = p_persona_session_id,
           started_at = v_started, expires_at = v_expires
     where id = p_grant_id;
    insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id)
    values ('act_as_started', v_row.admin_user_id, v_row.persona_user_id, p_grant_id);
    return pg_catalog.jsonb_build_object('actSessionId', p_grant_id, 'expiresAt', v_expires);
  end;
end;
$function$;

create or replace function public.demo_request_audit()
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
  -- A signed token alone proves neither Auth session is still usable.
  select s.* into v_act from private.demo_act_as_sessions s
    join auth.sessions a on a.id = s.persona_session_id and a.user_id = s.persona_user_id
   where s.persona_session_id = v_session and s.persona_user_id = v_persona
     and s.state = 'active' and s.expires_at > pg_catalog.statement_timestamp()
     and a.not_after > pg_catalog.statement_timestamp() and a.not_after <= s.expires_at
     and private.demo_admin_session_deadline(s.admin_user_id, s.admin_session_id) > pg_catalog.statement_timestamp()
     and private.demo_persona_actable(s.persona_user_id);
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

create or replace function public.set_platform_operator_demo_mode(
  p_user_id uuid,
  p_active boolean,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  replay record;
  v_act_id uuid;
  note text;
  current_row private.platform_operators%rowtype;
begin
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  select a.admin_user_id, a.event into replay
    from private.demo_mode_audit as a
   where a.idempotency_key = p_idempotency_key;
  if found then
    if replay.admin_user_id is distinct from p_user_id
       or replay.event is distinct from (
            case p_active when true then 'operator_granted' when false then 'operator_revoked' end) then
      raise exception 'idempotency key reused' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'active', replay.event = 'operator_granted', 'idempotent', true);
  end if;

  if p_user_id is null or p_active is null then
    raise exception 'operator invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users as u where u.id = p_user_id) then
    raise exception 'operator unavailable' using errcode = '22023';
  end if;
  select * into current_row from private.platform_operators as o where o.user_id = p_user_id for update;

  if p_active then
    note := pg_catalog.btrim(coalesce(p_note, ''));
    if pg_catalog.char_length(note) not between 1 and 240 or note ~ '[[:cntrl:]]' then
      raise exception 'note invalid' using errcode = '22023';
    end if;
    if current_row.user_id is null then
      insert into private.platform_operators (user_id, capabilities, granted_note)
      values (p_user_id, array['demo_mode'], note);
    elsif current_row.revoked_at is null then
      update private.platform_operators
         set capabilities = case
               when 'demo_mode' = any (current_row.capabilities) then current_row.capabilities
               else current_row.capabilities || 'demo_mode'::text
             end,
             granted_note = note,
             granted_at = pg_catalog.now()
       where user_id = p_user_id;
    else
      update private.platform_operators
         set capabilities = array['demo_mode'],
             granted_note = note,
             granted_at = pg_catalog.now(),
             revoked_at = null
       where user_id = p_user_id;
    end if;
  else
    if current_row.user_id is null or current_row.revoked_at is not null
       or not ('demo_mode' = any (current_row.capabilities)) then
      raise exception 'operator unavailable' using errcode = '22023';
    end if;
    if pg_catalog.array_remove(current_row.capabilities, 'demo_mode') <> array[]::text[] then
      update private.platform_operators
         set capabilities = pg_catalog.array_remove(current_row.capabilities, 'demo_mode')
       where user_id = p_user_id;
    else
      update private.platform_operators
         set revoked_at = pg_catalog.now()
       where user_id = p_user_id;
    end if;
    -- A later re-grant must not revive an old grant or bound session.
    -- Reuse the service-only end path for deletion and the audit trail.
    for v_act_id in
      select s.id from private.demo_act_as_sessions s
       where s.admin_user_id = p_user_id and s.state <> 'ended'
    loop
      perform public.demo_act_as_end(v_act_id, 'revoked');
    end loop;
  end if;

  insert into private.demo_mode_audit (event, admin_user_id, idempotency_key)
  values (case when p_active then 'operator_granted' else 'operator_revoked' end, p_user_id, p_idempotency_key);

  return pg_catalog.jsonb_build_object('userId', p_user_id, 'active', p_active, 'idempotent', false);
end;
$function$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name in ('public', 'private')
   and pg_catalog.split_part(s.object_name, '(', 1) in (
     'demo_admin_session_deadline', 'demo_act_as_bind', 'demo_request_audit', 'set_platform_operator_demo_mode')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
