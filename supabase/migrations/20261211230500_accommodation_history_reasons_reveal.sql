-- REQ-UNIONGROUND-ACCOMMODATION-EARLIER-STATUS-REASONS-IN-WORDS-20261211 (#14122),
-- successor to #13840 for its one website part not built: an earlier
-- accommodation status change's reason in words, through the protected reveal
-- path, for exactly the people who read the request card's own reason.
--
-- 20261211014500 (#13908) keeps each change's sealed reason in
-- private.member_accommodation_status_history.reason_envelope, the staff_note
-- envelope as it stood after the change (bound to the request, its
-- organization and the staff_note field), and its history read says only
-- whether a reason was given. This migration:
--   1. names each change in that read by its history row id (the read is
--      otherwise as installed by #13841), so a revealed reason finds its row;
--   2. adds list_member_accommodation_history_reasons(p_request_id): the id and
--      sealed envelope of each change that has a reason, for the member who
--      owns the request and stewards covering that member, under the
--      card's own rule (its row policy, member_accommodation_requests_authorized_read,
--      and the restrictive PIN step-up, member_pin_step_up). Anyone else is
--      refused as not found, as the history read refuses.
-- Only /api/sensitive-content calls it: the server reads the request with the
-- caller's token first, opens the envelopes with its key ring and returns the
-- words, never an envelope. A caller who can call it directly gets only what
-- the card's row already gives the same caller (its encrypted_content), the
-- same field's ciphertext, which the database cannot open.

begin;

-- 1. The history read, from its installed definition, plus each change's id.
create or replace function public.list_member_accommodation_history(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); owner uuid;
begin
  perform private.member_pin_require_full_session();
  select r.member_user_id into owner from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org;
  if caller is null or owner is null or (owner <> caller and not private.member_support_covers_member(org, owner)) then
    raise exception 'request not found' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', h.id,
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

-- 2. The sealed reasons, for the protected reveal path.
create function public.list_member_accommodation_history_reasons(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); owner uuid;
begin
  -- The card's row policy: the request is in the caller's member organization
  -- and is theirs, or a steward covers them; a
  -- restricted PIN session reads none of it.
  select r.member_user_id into owner from public.member_accommodation_requests r
  where r.id = p_request_id and r.organization_id = org
    and r.organization_id = private.current_member_organization();
  if caller is null or owner is null
    or (owner <> caller and not private.member_support_covers_member(org, owner))
    or private.member_pin_session_restricted() then
    raise exception 'request not found' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', h.id,
      'envelope', h.reason_envelope
    ) order by h.position)
    from private.member_accommodation_status_history h
    where h.request_id = p_request_id and h.organization_id = org
      and h.reason_envelope is not null
  ), '[]'::jsonb);
end
$function$;
revoke all on function public.list_member_accommodation_history_reasons(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_accommodation_history_reasons(uuid) to authenticated;

comment on function public.list_member_accommodation_history_reasons(uuid) is
  '#14122: the sealed reason of each status change of one accommodation request, for /api/sensitive-content to open. Read by the member who owns the request and stewards covering that member, under the request card''s row policy and the PIN step-up; anyone else is refused as not found.';
comment on table private.member_accommodation_status_history is
  'Each status set or change on a member accommodation request (#13840). reason_envelope is the sealed staff_note envelope as it stood after the change; only list_member_accommodation_history_reasons returns it, to the people who read the request card, for /api/sensitive-content to open (#14122).';

notify pgrst, 'reload schema';

commit;
