-- REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210 (#13840),
-- after the final of #13908 (r3s2, r4s1): Member support shows the selected
-- organization's accommodation requests, and notices are listed across a
-- member's organizations. The status notice now names the request's
-- organization, so the website opens it only while that organization is
-- selected and leaves one from another organization as plain text.
-- transition_member_accommodation_request is unchanged apart from writing
-- the notice itself with the organization.

begin;

-- The body below is 20261211014500's with the notice written here. Refuse to
-- replace anything but that reviewed body (its md5 as installed).
do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.transition_member_accommodation_request(uuid,text,text,uuid)'::regprocedure)) is distinct from 'cea50d4786387460d6c01b8bd728329a' then
    raise exception 'unreviewed predecessor: public.transition_member_accommodation_request(uuid, text, text, uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function public.transition_member_accommodation_request(
  p_request_id uuid,
  p_status text,
  p_staff_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid; org uuid; staff boolean; row_out record; prior_event record;
  prior_status text; actor_role text; reason jsonb;
  recipient_lang text; copy_row private.notification_copy;
begin
  if p_status not in ('under_review', 'approved', 'denied', 'withdrawn')
    or pg_catalog.char_length(coalesce(p_staff_note, '')) > 2000 then
    raise exception 'invalid accommodation transition' using errcode = '22023';
  end if;
  -- #13840 (pick 6): a recorded denial carries a written reason the member
  -- reads. Through write_sensitive_content a written reason is the sealed
  -- "[encrypted]" marker; an empty or blank note is refused here.
  if p_status = 'denied' and pg_catalog.btrim(coalesce(p_staff_note, '')) = '' then
    raise exception 'accommodation denial needs a reason' using errcode = '22023';
  end if;
  -- The member notice below writes into the account case graph, so the graph
  -- gate comes before any table is read (only the table-free refusals above
  -- precede it).
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  org := private.member_support_selected_organization();
  staff := private.member_support_is_staff(org);
  if p_status <> 'withdrawn' and not staff then
    raise exception 'staff role and MFA required' using errcode = '42501';
  end if;
  -- A replayed idempotency key (a retry after a lost response) changes
  -- nothing: the request may have moved on since, and replaying the old
  -- status would leave the request and its history disagreeing. The key must
  -- be this caller's earlier change of this request in this organization;
  -- any other use of it is refused. A genuine replay answers the request as
  -- it stands now.
  select e.actor_user_id, e.organization_id, e.entity_type, e.entity_id, e.event_type into prior_event
  from public.member_support_events e where e.id = p_idempotency_key;
  if found then
    if prior_event.actor_user_id is distinct from caller
      or prior_event.organization_id is distinct from org
      or prior_event.entity_type is distinct from 'accommodation_request'
      or prior_event.entity_id is distinct from p_request_id
      or prior_event.event_type is distinct from (case when p_status = 'withdrawn' then 'withdrawn' else 'transitioned' end) then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    select r.id, r.status, r.resolved_at into row_out from public.member_accommodation_requests r
    where r.id = p_request_id and r.organization_id = org;
    if row_out.id is null then raise exception 'request not found or transition refused' using errcode = '22023'; end if;
    return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'resolvedAt', row_out.resolved_at);
  end if;
  -- The row lock keeps the recorded "from" status the one this change replaced.
  select r.status into prior_status from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org
  for update;
  if p_status = 'withdrawn' then
    update public.member_accommodation_requests set
      status = 'withdrawn', resolved_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = p_request_id and organization_id = org and member_user_id = caller
      and status in ('submitted', 'under_review')
    returning id, member_user_id, status, resolved_at into row_out;
    actor_role := 'member';
  elsif staff then
    update public.member_accommodation_requests set
      status = p_status, staff_note = coalesce(p_staff_note, ''),
      resolved_at = case when p_status in ('approved', 'denied') then pg_catalog.now() else null end,
      updated_at = pg_catalog.now()
    where id = p_request_id and organization_id = org
      and status not in ('withdrawn')
    returning id, member_user_id, status, resolved_at into row_out;
    actor_role := private.member_support_actor_role(org);
  else
    raise exception 'staff role and MFA required' using errcode = '42501';
  end if;
  if row_out.id is null then raise exception 'request not found or transition refused' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, row_out.member_user_id, 'accommodation_request', row_out.id, case when p_status = 'withdrawn' then 'withdrawn' else 'transitioned' end);
  -- #13840 (pick 8, P5): each set or change is kept, in the same statement
  -- sequence as the change itself, and staff changes tell the member.
  if p_status <> 'withdrawn' then
    select r.encrypted_content -> 'staff_note' into reason
    from public.member_accommodation_requests r where r.id = row_out.id;
  end if;
  insert into private.member_accommodation_status_history (
    organization_id, request_id, from_status, to_status, actor_role, reason_envelope
  ) values (
    org, row_out.id, prior_status, row_out.status, coalesce(actor_role, 'steward'), reason
  );
  if p_status <> 'withdrawn' then
    -- The notice names the request's organization, so it opens Member
    -- support only while that organization is selected (#13908 final, r3s2
    -- and r4s1). notify_member writes no organization, so the notice is
    -- written here with notify_member's copy lookup and columns, as the
    -- peer-message notice does (an update after notify_member is refused
    -- by the case-graph gate). The copy takes no arguments, and a 'general'
    -- notice is never held back by the stress ledger.
    select coalesce(p.language, 'en') into recipient_lang
    from public.member_profiles p where p.id = row_out.member_user_id;
    select * into copy_row from private.notification_copy c
    where c.key = 'support.accommodation.updated' and c.lang = coalesce(recipient_lang, 'en');
    if copy_row.key is null then
      select * into copy_row from private.notification_copy c
      where c.key = 'support.accommodation.updated' and c.lang = 'en';
    end if;
    if copy_row.key is null then
      raise exception 'unknown notification copy key: %', 'support.accommodation.updated';
    end if;
    insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
    values (row_out.member_user_id, copy_row.title, copy_row.body, 'general', 'support.accommodation.updated',
      private.current_member_chapter(), org);
  end if;
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'resolvedAt', row_out.resolved_at);
end
$function$;

-- Only signed-in members and staff call the transition (its contract lists
-- authenticated alone). Hosted default privileges keep service_role, so it is
-- revoked here explicitly; write_sensitive_content calls the transition as its
-- owner and is not affected.
revoke all on function public.transition_member_accommodation_request(uuid, text, text, uuid) from public, anon, service_role;
grant execute on function public.transition_member_accommodation_request(uuid, text, text, uuid) to authenticated;

-- The account lifecycle review records the transition's new body.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'public'
  and object_name ~ '^(transition_member_accommodation_request|write_sensitive_content)\('
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
