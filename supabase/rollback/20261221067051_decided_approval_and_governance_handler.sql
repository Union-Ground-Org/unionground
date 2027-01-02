-- Rollback for supabase/migrations/20261221067051_decided_approval_and_governance_handler.sql (#16080).
-- It puts back the former body of public.decide_admin_approval, which shows a
-- decided request to every member of the union who has its number, and the
-- direct update right on chapter_governance_requests. No row is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.decide_admin_approval(uuid,boolean)'))
    is distinct from 'abd2287dbfaf37ebca634ba405d22276' then
    raise exception 'unreviewed predecessor: public.decide_admin_approval' using errcode = '55000';
  end if;
  if exists (
    select 1 from (values ('status'), ('handled_by'), ('response')) expected(name)
    where pg_catalog.has_column_privilege('authenticated', 'public.chapter_governance_requests', expected.name, 'UPDATE')
      is distinct from false) then
    raise exception 'unreviewed predecessor: update rights on public.chapter_governance_requests' using errcode = '55000';
  end if;
end;
$check$;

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

grant update (status, handled_by, response) on public.chapter_governance_requests to authenticated;

notify pgrst, 'reload schema';
commit;
