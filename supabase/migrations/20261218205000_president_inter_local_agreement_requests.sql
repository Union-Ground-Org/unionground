-- REQ-UNIONGROUND-PRESIDENT-STARTS-INTER-LOCAL-AGREEMENT-REQUEST-20261218
-- (#14681; project decision 16A, project decision).
-- A President starts an inter-local agreement request (a two-sided chapter
-- handshake with another local's chapter) that the local's Admin approves.
-- The request waits in this private table: nothing is written to
-- public.chapter_handshakes, and nothing is sent to the other local, until an
-- Admin approves it. Approval then makes the request through the existing
-- public.request_chapter_handshake as that Admin, so every partner check,
-- the partner's notice and the handshake's own events stay as they are.
-- Submitting, approving and declining each leave an audit row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.chapter_handshake_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chapter_id text not null references public.chapters(id) on update cascade on delete cascade,
  partner_org_id text not null references public.union_orgs(id) on update cascade on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  purpose text not null check (char_length(btrim(purpose)) between 1 and 4000),
  data_scope text not null check (data_scope in ('docs_only', 'no_member_data', 'aggregate_only')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  request_key uuid not null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 2000),
  handshake_id uuid references public.chapter_handshakes(id) on delete set null,
  unique (requested_by, request_key),
  check ((status = 'pending') = (decided_at is null)),
  check (status <> 'declined' or char_length(btrim(coalesce(decision_note, ''))) > 0)
);
create index chapter_handshake_requests_chapter on private.chapter_handshake_requests(chapter_id, requested_at desc);
create table private.chapter_handshake_request_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references private.chapter_handshake_requests(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  transition text not null check (transition in ('submitted', 'approved', 'declined')),
  note text check (note is null or char_length(note) <= 2000),
  -- The step's own time, so steps taken in one transaction keep their order.
  created_at timestamptz not null default clock_timestamp()
);
create index chapter_handshake_request_events_request on private.chapter_handshake_request_events(request_id, created_at);
alter table private.chapter_handshake_requests enable row level security;
alter table private.chapter_handshake_request_events enable row level security;
revoke all on private.chapter_handshake_requests, private.chapter_handshake_request_events from public, anon, authenticated, service_role;

-- What a reader of the chapter's requests sees of one request.
create function private.chapter_handshake_request_json(p_request private.chapter_handshake_requests, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', p_request.id, 'chapterId', p_request.chapter_id, 'partnerOrgId', p_request.partner_org_id,
    'partnerName', (select u.name from public.union_orgs u where u.id = p_request.partner_org_id),
    'title', p_request.title, 'purpose', p_request.purpose, 'dataScope', p_request.data_scope,
    'status', p_request.status, 'requestedAt', p_request.requested_at,
    'requestedByName', (select m.full_name from public.member_profiles m where m.id = p_request.requested_by),
    'byYou', p_request.requested_by = p_viewer,
    'decidedAt', p_request.decided_at,
    'decidedByName', (select m.full_name from public.member_profiles m where m.id = p_request.decided_by),
    'decisionNote', p_request.decision_note, 'handshakeId', p_request.handshake_id);
$function$;

-- The President of the caller's current chapter submits a request. It is
-- checked as request_chapter_handshake checks a request (fields, a verified
-- organization, an onboarded partner chapter) and then only waits.
create function public.submit_chapter_handshake_request(
  p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  chapter text;
  receiving text;
  existing private.chapter_handshake_requests%rowtype;
  created private.chapter_handshake_requests%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := auth.uid();
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  perform private.member_pin_require_full_session();
  if caller is not null and private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
     or not coalesce(private.member_has_chapter_staff_grant(chapter, array['vp'])
       or private.has_organization_role(org, array['vp']), false) then
    raise exception 'president role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 4000
     or p_data_scope is null or p_data_scope not in ('docs_only', 'no_member_data', 'aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select b.chapter_id into receiving
  from public.chapter_union_org_bindings b
  where b.union_org_id = p_partner_org_id and b.status = 'verified'
    and private.catalog_registry_identity_visible(p_partner_org_id)
    and exists (select 1 from public.chapters c where c.id = b.chapter_id
      and (c.organization_id = org or private.organization_visible_in_directory(c.organization_id)));
  if receiving is null or receiving = chapter then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select * into existing from private.chapter_handshake_requests r
    where r.requested_by = caller and r.request_key = p_idempotency_key;
  if found then
    if existing.chapter_id <> chapter or existing.partner_org_id <> p_partner_org_id
       or existing.title <> pg_catalog.btrim(p_title) or existing.purpose <> pg_catalog.btrim(p_purpose)
       or existing.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return private.chapter_handshake_request_json(existing, caller);
  end if;
  insert into private.chapter_handshake_requests(organization_id, chapter_id, partner_org_id, title, purpose, data_scope, requested_by, request_key)
    values (org, chapter, p_partner_org_id, pg_catalog.btrim(p_title), pg_catalog.btrim(p_purpose), p_data_scope, caller, p_idempotency_key)
    returning * into created;
  insert into private.chapter_handshake_request_events(request_id, actor_id, transition) values (created.id, caller, 'submitted');
  return private.chapter_handshake_request_json(created, caller);
end;
$function$;

-- An Admin of the request's chapter approves or declines it with a note
-- (required to decline). Approval sends it as the Admin's own request.
create function public.decide_chapter_handshake_request(p_request_id uuid, p_decision text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  chapter text;
  target private.chapter_handshake_requests%rowtype;
  sent jsonb;
  note text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := auth.uid();
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  perform private.member_pin_require_full_session();
  if caller is not null and private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not coalesce(private.has_organization_role(org, array['admin'])
       or private.member_has_chapter_staff_grant(chapter, array['admin']), false) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'decline')
     or (p_decision = 'decline' and note is null)
     or pg_catalog.char_length(coalesce(note, '')) > 2000 then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select * into target from private.chapter_handshake_requests r
    where r.id = p_request_id and r.organization_id = org and r.chapter_id = chapter for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if target.status <> 'pending' then
    raise exception 'request already decided' using errcode = 'PT409';
  end if;
  if p_decision = 'approve' then
    sent := public.request_chapter_handshake(target.partner_org_id, target.title, target.purpose, target.data_scope, target.id);
    update private.chapter_handshake_requests set status = 'approved', decided_by = caller, decided_at = pg_catalog.now(),
      decision_note = note, handshake_id = (sent ->> 'id')::uuid
      where id = target.id returning * into target;
  else
    update private.chapter_handshake_requests set status = 'declined', decided_by = caller, decided_at = pg_catalog.now(),
      decision_note = note
      where id = target.id returning * into target;
  end if;
  insert into private.chapter_handshake_request_events(request_id, actor_id, transition, note)
    values (target.id, caller, case when p_decision = 'approve' then 'approved' else 'declined' end, note);
  return private.chapter_handshake_request_json(target, caller);
end;
$function$;

-- The current chapter's requests, newest first, for its President and Admin;
-- any other caller reads none. Never read by the partner's side.
create function public.list_chapter_handshake_requests()
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  may_request boolean := false;
  may_decide boolean := false;
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or chapter is null or not coalesce(private.mfa_satisfied(), false)
     or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org) then
    return pg_catalog.jsonb_build_object('canRequest', false, 'canDecide', false, 'requests', '[]'::jsonb);
  end if;
  may_request := coalesce(private.member_has_chapter_staff_grant(chapter, array['vp'])
    or private.has_organization_role(org, array['vp']), false);
  may_decide := coalesce(private.has_organization_role(org, array['admin'])
    or private.member_has_chapter_staff_grant(chapter, array['admin']), false);
  return pg_catalog.jsonb_build_object('canRequest', may_request, 'canDecide', may_decide,
    'requests', case when may_request or may_decide then coalesce((
      select pg_catalog.jsonb_agg(private.chapter_handshake_request_json(r, caller) order by r.requested_at desc, r.id)
      from private.chapter_handshake_requests r
      where r.organization_id = org and r.chapter_id = chapter), '[]'::jsonb) else '[]'::jsonb end);
end;
$function$;


revoke all on function public.submit_chapter_handshake_request(text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.decide_chapter_handshake_request(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.list_chapter_handshake_requests() from public, anon, authenticated, service_role;
revoke all on function private.chapter_handshake_request_json(private.chapter_handshake_requests, uuid) from public, anon, authenticated, service_role;
grant execute on function public.submit_chapter_handshake_request(text, text, text, text, uuid) to authenticated;
grant execute on function public.decide_chapter_handshake_request(uuid, text, text) to authenticated;
grant execute on function public.list_chapter_handshake_requests() to authenticated;

create trigger a00_case_graph_lock before insert or update or delete on private.chapter_handshake_requests
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_handshake_requests
for each row execute function private.lock_case_graph_row_keys('{decided_by},{requested_by}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_handshake_request_events
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_handshake_request_events
for each row execute function private.lock_case_graph_row_keys('{actor_id}', '');

-- A request is the chapter's business: a person's account deletion keeps it
-- and drops their name. It is not personal data, so it is not exported.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('private', 'chapter_handshake_requests', 'requested_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'A chapter''s inter-local agreement request, read only by its President and Admin; chapter business, not the requester''s personal data.',
   'The requester becomes null on account deletion; the request is kept.'),
  ('private', 'chapter_handshake_requests', 'decided_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'The Admin who decided a chapter''s inter-local agreement request; chapter business.',
   'The decider becomes null on account deletion; the decision is kept.'),
  ('private', 'chapter_handshake_request_events', 'actor_id', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'The audit trail of a chapter''s inter-local agreement request; chapter business.',
   'The actor becomes null on account deletion; the audit row is kept.');

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name in ('chapter_handshake_requests','chapter_handshake_request_events')
    and s.object_name in ('a00_case_graph_lock','z99_case_graph_keys'))
  or (s.schema_name = 'public' and s.kind = 'function' and s.object_name in (
    'submit_chapter_handshake_request(p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid)',
    'decide_chapter_handshake_request(p_request_id uuid, p_decision text, p_note text)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
commit;
