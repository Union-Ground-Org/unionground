-- Undo of 20261221067226: the request hook of 20261211231000 returns and
-- the list goes, and so does the guard on public.member_action_log. The profile
-- guard of 20261129161000 returns. The other guards are not touched.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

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
comment on function public.demo_request_audit() is
  '#12624: PostgREST pre-request hook. Returns at once unless the token carries the demo marker; refuses a demo person outside an open act-as session and records each non-read request as the admin acting as that person. Rollback: alter role authenticator reset pgrst.db_pre_request.';
drop function private.refuse_shared_demo_practice_call();
drop table private.shared_demo_practice_calls;
drop trigger a01_guard_shared_demo_action_key on public.member_action_log;
drop function private.guard_shared_demo_action_key();

create or replace function private.guard_shared_demo_personal_data_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_user uuid;
  shared_target boolean;
begin
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_profiles' then
    target_user := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    target_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  end if;
  shared_target := private.is_shared_demo_persona_user(target_user);

  if not shared_target then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Shared personas may still change ordinary notification settings. Only
  -- the name fields are personal data in this table's scope.
  if tg_table_name = 'member_profiles' then
    if tg_op = 'UPDATE'
       and (new.first_name is distinct from old.first_name
         or new.full_name is distinct from old.full_name
         or new.initials is distinct from old.initials) then
      raise exception 'shared demo profile names are practice only'
        using errcode = '42501', hint = 'shared-demo-practice-only';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_reward_grants' then
    -- Claiming a shippable reward first creates the grant, then fills its
    -- address. Let the address-less grant exist only long enough for that
    -- second statement to be refused and roll the whole transaction back.
    if tg_op = 'INSERT' and new.shipping_address is null then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.shipping_address is not distinct from old.shipping_address then
      return new;
    end if;
  end if;

  raise exception 'shared demo personal data writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;

create or replace function public.retain_compass_training_pair(
  p_request_id uuid, p_user_id uuid, p_kind text, p_prompt text, p_response text, p_notice_version text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request_row public.member_ai_requests%rowtype;
  org uuid;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_user_id is null or p_request_id is null or p_kind is null or p_kind not in ('question', 'civic-draft')
    or p_notice_version is distinct from 'compass-training-v1' or p_prompt is null or p_response is null
    or char_length(p_prompt) not between 1 and 1200 or char_length(p_response) not between 1 and 8000
    or p_prompt like '%[details withheld]%' or p_response like '%[details withheld]%' then return false; end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-ai-global', 509));
  select * into request_row from public.member_ai_requests
    where id = p_request_id and user_id = p_user_id for update;
  org := request_row.compass_organization_id;
  if org is null or request_row.dispatch_authorized_at is null
    or request_row.dispatch_authorized_at < pg_catalog.now() - interval '10 minutes' then return false; end if;
  perform 1 from public.organizations where id = org and status = 'active' for share;
  if not found then return false; end if;
  if not exists (select 1 from public.organization_memberships where organization_id = org and user_id = p_user_id and status = 'active') then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('compass-training', 509));
  if not exists (select 1 from private.compass_training_organization_consents where organization_id = org and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at)
    or not exists (select 1 from private.compass_training_member_consents where organization_id = org and user_id = p_user_id and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at) then return false; end if;
  if exists (select 1 from private.compass_training_samples where request_id = p_request_id) then return false; end if;
  -- Keep at most 100 current samples for this person across organizations.
  delete from private.compass_training_samples where user_id = p_user_id and
    (expires_at <= pg_catalog.now() or id in (select id from private.compass_training_samples where user_id = p_user_id order by created_at desc, id desc offset 99));
  insert into private.compass_training_samples(organization_id, user_id, request_id, kind, prompt, response, notice_version)
    values (org, p_user_id, p_request_id, p_kind, p_prompt, p_response, p_notice_version);
  return true;
end;
$$;

delete from private.account_lifecycle_trigger_review
where object_name in ('a01_guard_shared_demo_action_key', 'guard_shared_demo_action_key()');
update private.account_lifecycle_trigger_review
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure))
where kind = 'function' and schema_name = 'private' and object_name = 'guard_shared_demo_personal_data_write()';

commit;
