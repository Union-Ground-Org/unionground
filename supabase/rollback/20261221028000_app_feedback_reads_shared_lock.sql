-- Rollback for supabase/migrations/20261221028000_app_feedback_reads_shared_lock.sql (#15572).
-- It returns the three functions to their 20261221023000 bodies. The App feedback
-- reads then take the exclusive gate again and a restricted PIN session is
-- answered again, so it runs only while the release switch is off.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $off$
begin
  if not exists (select from private.app_feedback_release where singleton and not enabled for share) then
    raise exception 'app feedback release must be off' using errcode = '55000';
  end if;
end;
$off$;
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.dispatch_app_feedback(uuid,text,jsonb)', '3ead453be4a49ca13b150dcd7256889c'),
    ('public.get_app_feedback_destination()', '0d8185e352d01abbd32517759d271045'),
    ('public.issue_feedback_dispatch(text,jsonb,text)', 'b5b540720e176f13536756f49460460d')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'app feedback function changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.dispatch_app_feedback(p_ticket uuid, p_operation text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare permit private.feedback_dispatch%rowtype;
begin
  -- This entry reaches send and mark-read. Take the writer gate before
  -- authentication reads, ticket consumption or the release-row lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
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
    and private.mfa_satisfied() is true;
$fn$;

create or replace function public.issue_feedback_dispatch(p_operation text, p_pack jsonb, p_generation text) returns uuid
language plpgsql security definer set search_path = ''
as $fn$
declare ticket uuid;
begin
  perform private.check_feedback_pack(p_pack, p_generation);
  delete from private.feedback_dispatch where expires_at <= pg_catalog.clock_timestamp();
  insert into private.feedback_dispatch(operation,pack,generation,expires_at)
    values (p_operation,p_pack,p_generation,pg_catalog.clock_timestamp()+interval '10 seconds') returning id into ticket;
  return ticket;
end;
$fn$;
commit;
