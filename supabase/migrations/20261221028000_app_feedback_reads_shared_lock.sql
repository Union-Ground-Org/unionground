-- PERF-UNIONGROUND-APP-FEEDBACK-READS-TAKE-WRITER-LOCK-20261223 (#15572):
-- three repairs to the App feedback boundary (20261221023000) before it is
-- switched on. The release switch stays OFF and no stored row is touched.
--
-- * public.dispatch_app_feedback took the exclusive message and case gate for
--   all five operations. The context, the person's own list and the operator's
--   list only read, so they now take the shared read admission,
--   private.lock_case_graph_read(): reads run side by side, and a writer still
--   waits for them and they for it. Sending and marking read keep the exclusive
--   gate. Either gate is still the first thing the function does.
-- * public.get_app_feedback_destination gives a restricted PIN session no
--   destination, because every sending operation refuses that session.
-- * public.issue_feedback_dispatch compared expires_at with a clock that moves
--   during the statement, which no index can serve. It now reads the clock once
--   and removes expired tickets through feedback_dispatch_expiry.
--
-- Signatures, grants and every other byte of the three bodies are unchanged;
-- the check below refuses any other predecessor.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.dispatch_app_feedback(uuid,text,jsonb)', '44d7fbede92e854190d007a62ea9b65d'),
    ('public.get_app_feedback_destination()', '76f5d6cfaad7b7d87429d731bfa7f54a'),
    ('public.issue_feedback_dispatch(text,jsonb,text)', 'b8f3d3729f58600f662c40b53c342060')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'app feedback predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.dispatch_app_feedback(p_ticket uuid, p_operation text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare permit private.feedback_dispatch%rowtype;
begin
  -- The gate comes before authentication reads, ticket consumption and the
  -- release-row lock. The three reads share it with other readers. Sending,
  -- marking read and anything unknown take it alone.
  if p_operation in ('get_my_app_feedback_context', 'get_my_app_feedback', 'get_operator_app_feedback') then
    perform private.lock_case_graph_read();
  else
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end if;
  if auth.uid() is null or private.mfa_satisfied() is not true then
    if p_operation in ('get_operator_app_feedback', 'mark_operator_app_feedback_read') then
      raise exception 'platform operator required' using errcode = '42501';
    end if;
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  delete from private.feedback_dispatch where id=p_ticket and operation=p_operation returning * into permit;
  if not found then
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  perform private.check_feedback_pack(permit.pack, permit.generation);
  if permit.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  case p_operation
    when 'get_my_app_feedback_context' then
      return public.get_my_app_feedback_context((p_args->>'p_organization_id')::uuid,p_args->>'p_chapter_id',p_args->>'p_role');
    when 'send_app_feedback' then
      return public.send_app_feedback(p_args->>'p_body',p_args->>'p_screen',p_args->>'p_platform',p_args->>'p_app_version',
        p_args->>'p_device',p_args->>'p_system',p_args->>'p_browser',p_args->>'p_language',
        (p_args->>'p_organization_id')::uuid,p_args->>'p_chapter_id',p_args->>'p_role',
        (p_args->>'p_reply_allowed')::boolean,(p_args->>'p_client_key')::uuid);
    when 'get_my_app_feedback' then
      return public.get_my_app_feedback((p_args->>'p_before_created_at')::timestamptz,
        (p_args->>'p_before_id')::uuid,(p_args->>'p_client_key')::uuid);
    when 'get_operator_app_feedback' then
      return public.get_operator_app_feedback((p_args->>'p_before_created_at')::timestamptz,(p_args->>'p_before_id')::uuid);
    when 'mark_operator_app_feedback_read' then
      return public.mark_operator_app_feedback_read((p_args->>'p_id')::uuid);
    else raise exception 'unknown operation' using errcode = '22023';
  end case;
end;
$fn$;

create or replace function public.get_app_feedback_destination() returns text
language sql stable security definer set search_path = ''
as $fn$
  select case when chapter_retired then 'developers' else 'chapter' end
  from private.app_feedback_release where singleton and auth.uid() is not null
    and private.mfa_satisfied() is true
    and private.member_pin_session_restricted() is false;
$fn$;

create or replace function public.issue_feedback_dispatch(p_operation text, p_pack jsonb, p_generation text) returns uuid
language plpgsql security definer set search_path = ''
as $fn$
declare ticket uuid; cutoff timestamptz;
begin
  perform private.check_feedback_pack(p_pack, p_generation);
  -- One cutoff read once, so the delete can use feedback_dispatch_expiry.
  cutoff := pg_catalog.clock_timestamp();
  delete from private.feedback_dispatch where expires_at <= cutoff;
  insert into private.feedback_dispatch(operation,pack,generation,expires_at)
    values (p_operation,p_pack,p_generation,pg_catalog.clock_timestamp()+interval '10 seconds') returning id into ticket;
  return ticket;
end;
$fn$;
commit;
