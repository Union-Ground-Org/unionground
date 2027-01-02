-- REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210 (#13840),
-- the project decision 6 and 8 and P5 of function standards batch 1 (Dec 10, 2026).
-- The employer decides an accommodation; Member support records where a request
-- stands with the employer. This migration:
--   1. refuses a recorded denial with no written reason (the reason arrives
--      sealed, as the "[encrypted]" marker, through write_sensitive_content);
--   2. keeps every status set or change: the earlier status, the new one, the
--      role of the person who made it, when, and the sealed reason envelope as
--      it stood after the change (in a private table the browser and the
--      sensitive-content reader never select, so no ciphertext leaves);
--   3. tells the member each time staff set or change a status, with one
--      generic notice that names no request (standards 3.6);
--   4. adds a read of that history (no reasons) for the member who owns the
--      request and for the organization's member-support staff.
-- get_member_support_workspace is left as it is.

begin;

create table private.member_accommodation_status_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  -- Order of record: several changes in one transaction share now().
  position bigint generated always as identity,
  -- Scoping only; the request row carries the organization and the member.
  -- No foreign key: the table stays outside the account case graph, and the
  -- request's own delete trigger below removes its history, so a deleted
  -- request (and so a deleted member) leaves none behind.
  organization_id uuid not null,
  request_id uuid not null,
  from_status text not null check (from_status in ('submitted', 'under_review', 'approved', 'denied', 'withdrawn')),
  to_status text not null check (to_status in ('under_review', 'approved', 'denied', 'withdrawn')),
  actor_role text not null check (actor_role in ('member', 'steward', 'coordinator', 'advisor', 'admin', 'vp')),
  changed_at timestamptz not null default pg_catalog.now(),
  reason_envelope jsonb,
  constraint member_accommodation_status_history_reason_object check (
    reason_envelope is null or pg_catalog.jsonb_typeof(reason_envelope) = 'object'
  )
);
create index member_accommodation_status_history_request_idx
  on private.member_accommodation_status_history (request_id, position);
revoke all on table private.member_accommodation_status_history from public, anon, authenticated;

create function private.member_accommodation_history_forget()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  delete from private.member_accommodation_status_history h where h.request_id = old.id;
  return old;
end
$function$;
revoke all on function private.member_accommodation_history_forget() from public, anon, authenticated;
create trigger member_accommodation_history_forget
  after delete on public.member_accommodation_requests
  for each row execute function private.member_accommodation_history_forget();
comment on table private.member_accommodation_status_history is
  'Each status set or change on a member accommodation request (#13840). reason_envelope is the sealed staff_note envelope as it stood after the change; it is never returned to a browser.';

-- The role a staff member acted in, from the organization grants member
-- support already trusts (private.member_support_is_staff).
create function private.member_support_actor_role(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select r.role
  from pg_catalog.unnest(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) with ordinality as r(role, position)
  where private.has_organization_role(p_organization_id, array[r.role])
  order by r.position
  limit 1
$function$;
revoke all on function private.member_support_actor_role(uuid) from public, anon, authenticated;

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
    perform private.notify_member(row_out.member_user_id, 'support.accommodation.updated', '{}'::jsonb, 'general');
  end if;
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'resolvedAt', row_out.resolved_at);
end
$function$;

-- The history a member reads under a request (and staff read beside it): no
-- reason text and no envelope, only that a reason was recorded.
create function public.list_member_accommodation_history(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); owner uuid;
begin
  select r.member_user_id into owner from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org;
  if caller is null or owner is null or (owner <> caller and not private.member_support_is_staff(org)) then
    raise exception 'request not found' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fromStatus', h.from_status,
      'toStatus', h.to_status,
      'role', h.actor_role,
      'changedAt', h.changed_at,
      'hasReason', h.reason_envelope is not null
    ) order by h.position)
    from private.member_accommodation_status_history h
    where h.request_id = p_request_id and h.organization_id = org
  ), '[]'::jsonb);
end
$function$;
revoke all on function public.list_member_accommodation_history(uuid) from public, anon;
grant execute on function public.list_member_accommodation_history(uuid) to authenticated;

-- The one generic notice (standards 3.6: no request named, no content).
insert into private.notification_copy (key, lang, title, body) values
  ('support.accommodation.updated', 'en', 'Your request in Member support has an update',
   'Open Member support to see where it stands.'),
  ('support.accommodation.updated', 'es', 'Tu solicitud en Apoyo para miembros tiene novedades',
   'Abre Apoyo para miembros para ver en qué punto está.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

-- The account lifecycle reviews every trigger and function a member's account
-- deletion reaches. The request's new delete trigger removes only that
-- request's history rows (a private table with no foreign key and no trigger
-- of its own), so it never blocks the deletion; the transition and the
-- sealed write that calls it are re-recorded with their new bodies.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and table_name = 'member_accommodation_requests'
    and object_name = 'member_accommodation_history_forget')
  or (kind = 'function' and schema_name = 'private'
    and object_name ~ '^(member_accommodation_history_forget|member_support_actor_role)\(')
  or (kind = 'function' and schema_name = 'public'
    and object_name ~ '^(transition_member_accommodation_request|write_sensitive_content)\(')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
