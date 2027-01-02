-- REQ-UNIONGROUND-ADMIN-DEMO-MODE-HIDDEN-FICTIONAL-ORGANIZATION-20261206 (#12624), part 1 of 2.
-- Project decision of December 6, 2026:
-- one hidden, fictional demo organization may live in Production, walled off
-- from every real organization, and no real account may ever join it.
--
-- Schema only. No organization is designated, no person is registered and no
-- row of any existing table changes here. The seed designates the demo
-- organization later, through its own reviewed run.
--
-- What this migration does:
--   1. private.demo_organization (one row at most) names the demo
--      organization; private.demo_personas lists its fictional people. Only
--      operator SQL writes either table; no API role can read them.
--   2. The demo organization never clears the signup boundary. The existing
--      b20_unverified_organization_boundary trigger then refuses every row
--      that would join it to another organization (handshakes, union
--      bindings, coordination records and participants, network grants,
--      published directory profiles, public site records, published
--      connection profiles and hides, dues), and discovery of other
--      organizations from inside it stops (organization_network_can_discover).
--      Inside its own walls it still works like any union organization.
--   3. Membership guard: a demo person may belong only to the demo
--      organization, and nobody else may belong to it. Role grants follow,
--      because they reference a membership. A demo person can never be a
--      platform operator.
--   4. The intake operators' organization search and the platform-wide PIN
--      sign-in offer leave the demo organization out. Public and foreign
--      discovery already leave it out through organizations.is_fictional
--      (#5844), which the seed sets.
--   5. Outbound suppression in the database: email and push deliveries to a
--      demo person are created as skipped, engagement deliveries for the demo
--      organization or a demo person as suppressed, and integration webhook
--      deliveries of the demo organization as blocked. The API senders get
--      their own guard in a later change.
--   6. Platform operators may hold a new capability, demo_mode, granted and
--      revoked only through the service-role RPC below.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Refuse stale re-emissions if another migration changed a reader first.
do $predecessors$
declare changed text;
begin
  select expected.signature into changed from (values
    ('private.organization_clears_signup_boundary(uuid)', '5e7a1e4324e39cb8ae3c413c3a6cad14'),
    ('public.search_intake_pass_organizations(uuid,uuid,text)', '826b7925104d5de421d0b6ed1d488831'),
    ('public.member_pin_signin_offered()', '9f9b0561e6cb1c0e0d138f5ecd9d5f9d'),
    ('public.set_platform_operator_intake_review(uuid,boolean,text,uuid)', 'ba600f0b18cea7438349fa97b1ba313f')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5 limit 1;
  if changed is not null then
    raise exception 'demo organization boundary predecessor changed: %', changed;
  end if;
  if (select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint c
       where c.conrelid = 'private.platform_operators'::pg_catalog.regclass
         and c.conname = 'platform_operators_capabilities_check')
     is distinct from 'CHECK (((cardinality(capabilities) >= 1) AND (capabilities <@ ARRAY[''claim_verification''::text, ''intake_review''::text])))' then
    raise exception 'demo organization boundary predecessor changed: platform_operators_capabilities_check';
  end if;
end;
$predecessors$;

-- ---------------------------------------------------------------- 1. tables

create table private.demo_organization (
  singleton boolean primary key default true,
  organization_id uuid not null unique
    references public.organizations (id) on update cascade on delete restrict,
  note text not null,
  designated_at timestamptz not null default pg_catalog.now(),
  constraint demo_organization_singleton check (singleton),
  constraint demo_organization_note check (
    pg_catalog.char_length(pg_catalog.btrim(note)) between 1 and 240 and note !~ '[[:cntrl:]]')
);
alter table private.demo_organization enable row level security;
alter table private.demo_organization force row level security;
revoke all on table private.demo_organization from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.demo_organization
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.demo_organization
for each row execute function private.lock_case_graph_row_keys('', '');
comment on table private.demo_organization is
  '#12624: the one hidden fictional demo organization in Production (project decision 2026-12-06). Written only by operator SQL; never readable by an API role. Not bot data: the bot marker ledger and the signup gate never see it.';

create table private.demo_personas (
  user_id uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid not null
    references private.demo_organization (organization_id) on update cascade on delete restrict,
  persona_key text not null unique,
  label text not null,
  pickable boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  constraint demo_personas_key check (persona_key ~ '^[a-z][a-z0-9-]{1,39}$'),
  constraint demo_personas_label check (
    pg_catalog.char_length(pg_catalog.btrim(label)) between 1 and 120 and label !~ '[[:cntrl:]]')
);
create index demo_personas_organization_idx on private.demo_personas (organization_id);
alter table private.demo_personas enable row level security;
alter table private.demo_personas force row level security;
revoke all on table private.demo_personas from public, anon, authenticated, service_role;
comment on table private.demo_personas is
  '#12624: the fictional people of the demo organization. pickable marks the personas the platform admin may act as. Written only by operator SQL (the demo seed).';

create trigger a00_case_graph_lock before insert or update or delete on private.demo_personas
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.demo_personas
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- ------------------------------------------------------------ predicates

create function private.organization_is_demo(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select p_organization_id is not null and exists (
    select 1 from private.demo_organization d where d.organization_id = p_organization_id);
$function$;
revoke all on function private.organization_is_demo(uuid) from public, anon, authenticated, service_role;
comment on function private.organization_is_demo(uuid) is
  '#12624: true only for the designated demo organization.';

create function private.user_is_demo_persona(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select p_user_id is not null and exists (
    select 1 from private.demo_personas p where p.user_id = p_user_id);
$function$;
revoke all on function private.user_is_demo_persona(uuid) from public, anon, authenticated, service_role;
comment on function private.user_is_demo_persona(uuid) is
  '#12624: true only for an account registered as a fictional person of the demo organization.';

-- ------------------------------------------------- designation and people

-- The demo organization must be fictional, an ordinary union organization,
-- never bot data, and empty of real people when it is designated. It cannot
-- be moved to another organization; a new designation is a delete (refused
-- while people remain) and an insert.
create function private.guard_demo_organization()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and new.organization_id is distinct from old.organization_id then
    raise exception 'demo organization cannot move' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.organizations o
        where o.id = new.organization_id and o.is_fictional and o.kind = 'union') then
      raise exception 'demo organization must be fictional' using errcode = '42501';
    end if;
    if exists (select 1 from private.bot_production_marks m
        where m.kind = 'organization' and m.record_id = new.organization_id::text) then
      raise exception 'demo organization cannot be bot data' using errcode = '42501';
    end if;
    if exists (select 1 from public.organization_memberships m
        where m.organization_id = new.organization_id and m.status = 'active')
       or exists (select 1 from public.member_chapter_memberships cm
        join public.chapters c on c.id = cm.chapter_id
        where c.organization_id = new.organization_id and cm.status = 'active') then
      raise exception 'demo organization must be empty when designated' using errcode = '42501';
    end if;
    -- The wall stops new links; a link made before designation would survive
    -- it, so none may exist (the platform designation's list, 20261028080000).
    if exists (select 1 from private.organization_claims c
        where new.organization_id in (c.organization_id, c.vouching_organization_id))
       or exists (select 1 from private.organization_catalog_placements p where p.organization_id = new.organization_id)
       or exists (select 1 from public.chapter_union_org_bindings b
        join public.chapters c on c.id = b.chapter_id where c.organization_id = new.organization_id)
       or exists (select 1 from public.chapter_handshakes h
        join public.chapters c on c.id in (h.chapter_id, h.receiving_chapter_id) where c.organization_id = new.organization_id)
       or exists (select 1 from public.organization_network_permission_grants g
        where new.organization_id in (g.grantor_organization_id, g.grantee_organization_id))
       or exists (select 1 from public.organization_coordination_records r
        where new.organization_id in (r.organization_id, r.partner_organization_id))
       or exists (select 1 from public.organization_coordination_organization_participants p
        where p.organization_id = new.organization_id) then
      raise exception 'demo organization must have no links to other organizations' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_demo_organization() from public, anon, authenticated, service_role;
create trigger b10_guard_demo_organization before insert or update on private.demo_organization
for each row execute function private.guard_demo_organization();

-- A demo person is a fictional account made for the demo: it carries the
-- demo marker in its Auth application metadata (only the service role can
-- write that), belongs to no other organization and is no platform operator.
create function private.guard_demo_persona()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id
      or new.organization_id is distinct from old.organization_id) then
    raise exception 'demo person cannot move' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from auth.users u
        where u.id = new.user_id
          and u.raw_app_meta_data ->> 'ug_demo_persona' = 'true') then
      raise exception 'demo person must carry the demo marker' using errcode = '42501';
    end if;
    if exists (select 1 from public.organization_memberships m
        where m.user_id = new.user_id and m.status = 'active'
          and m.organization_id is distinct from new.organization_id) then
      raise exception 'demo person belongs to another organization' using errcode = '42501';
    end if;
    if exists (select 1 from private.platform_operators o where o.user_id = new.user_id) then
      raise exception 'demo person cannot be a platform operator' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_demo_persona() from public, anon, authenticated, service_role;
create trigger b10_guard_demo_persona before insert or update on private.demo_personas
for each row execute function private.guard_demo_persona();

-- ------------------------------------------------------ membership guard

-- An active membership joins a demo person only to the demo organization,
-- and the demo organization only to demo people. Chapter memberships follow
-- the chapter's organization; a chapter with no organization is not demo.
create function private.guard_demo_organization_membership()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_organization uuid;
begin
  if new.status is distinct from 'active' then
    return new;
  end if;
  if tg_table_name = 'organization_memberships' then
    v_organization := new.organization_id;
  else
    select c.organization_id into v_organization from public.chapters c where c.id = new.chapter_id;
  end if;
  if private.user_is_demo_persona(new.user_id) is distinct from private.organization_is_demo(v_organization) then
    raise exception 'demo organization membership refused' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_demo_organization_membership() from public, anon, authenticated, service_role;
create trigger b05_demo_organization_membership before insert or update on public.organization_memberships
for each row execute function private.guard_demo_organization_membership();
create trigger b05_demo_organization_membership before insert or update on public.member_chapter_memberships
for each row execute function private.guard_demo_organization_membership();

create function private.guard_demo_persona_platform_operator()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if private.user_is_demo_persona(new.user_id) then
    raise exception 'demo person cannot be a platform operator' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_demo_persona_platform_operator() from public, anon, authenticated, service_role;
create trigger b05_demo_persona_platform_operator before insert or update on private.platform_operators
for each row execute function private.guard_demo_persona_platform_operator();

-- ------------------------------------------------------------ 2. the wall

-- Previous definition: 20261028080000_platform_organization_boundary.sql.
-- One added line: the demo organization never clears the boundary.
create or replace function private.organization_clears_signup_boundary(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_organization_id is not null and exists (
    select 1 from public.organizations o
    where o.id = p_organization_id and o.kind = 'union'
      and not exists (select 1 from private.demo_organization d where d.organization_id = o.id)
      and (o.self_serve_created_at is null
           or o.verified_at is not null
           or private.organization_is_verified(o.id)));
$function$;

-- --------------------------------------------------- 4. platform readers

-- Previous definition: 20261120055812_intake_review_pass_invite_request.sql.
-- One added line: the demo organization is never offered to intake operators.
create or replace function public.search_intake_pass_organizations(
  p_operator_user_id uuid,
  p_operator_session_id uuid,
  p_prefix text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  prefix text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_prefix, '')));
  found_rows jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.intake_review_require_operator(p_operator_user_id, p_operator_session_id);
  if pg_catalog.char_length(prefix) not between 2 and 120 or prefix ~ '[[:cntrl:]]' then
    raise exception 'invalid search' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', picked.id, 'name', picked.name)
           order by picked.sort_name, picked.id), '[]'::jsonb)
    into found_rows
  from (
    select o.id, o.name, pg_catalog.lower(o.name) as sort_name
    from public.organizations o
    where o.status = 'active'
      and pg_catalog.starts_with(pg_catalog.lower(o.name), prefix)
      and not private.organization_is_demo(o.id)
      and private.intake_pass_chapter(o.id) is not null
    order by pg_catalog.lower(o.name), o.id
    limit 20
  ) picked;

  return pg_catalog.jsonb_build_object('organizations', found_rows);
end;
$function$;

-- Previous definition: 20261003040000_member_pin_signin.sql.
-- One added line: a switch in the demo organization never turns on the
-- platform-wide PIN sign-in offer.
create or replace function public.member_pin_signin_offered()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return exists (
    select 1 from public.organizations o
    where o.status = 'active'
      and not private.organization_is_demo(o.id)
      and private.organization_feature_enabled(o.id, 'features.security.member_pin_signin')
  );
end;
$function$;

-- ---------------------------------------------- 5. outbound suppression

-- Nothing the demo organization does is delivered outside the product. A
-- delivery is kept, so every in-product step still runs and can be read
-- back, but it is born in its terminal not-sent state, and a later retry
-- that would make it sendable again is turned back the same way.
create function private.suppress_demo_outbound()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_table_name = 'member_notification_deliveries' then
    if new.status in ('pending', 'sending') and private.user_is_demo_persona(new.user_id) then
      new.status := 'skipped';
      new.last_error := 'demo organization: not sent';
    end if;
  elsif tg_table_name = 'engagement_delivery_outbox' then
    if new.state in ('queued', 'leased')
       and (private.organization_is_demo(new.organization_id)
            or private.user_is_demo_persona(new.recipient_user_id)) then
      new.state := 'suppressed';
      new.last_error_code := 'demo.suppressed';
      new.lease_token := null;
      new.lease_expires_at := null;
    end if;
  elsif tg_table_name = 'integration_webhook_deliveries' then
    if new.status = 'queued' and private.organization_is_demo(new.organization_id) then
      new.status := 'blocked';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.suppress_demo_outbound() from public, anon, authenticated, service_role;
create trigger b01_suppress_demo_outbound before insert or update on public.member_notification_deliveries
for each row execute function private.suppress_demo_outbound();
create trigger b01_suppress_demo_outbound before insert or update on public.engagement_delivery_outbox
for each row execute function private.suppress_demo_outbound();
create trigger b01_suppress_demo_outbound before insert or update on public.integration_webhook_deliveries
for each row execute function private.suppress_demo_outbound();

-- ------------------------------------------------- 6. demo_mode capability

alter table private.platform_operators
  drop constraint platform_operators_capabilities_check,
  add constraint platform_operators_capabilities_check
    check (pg_catalog.cardinality(capabilities) >= 1
      and capabilities <@ array['claim_verification', 'intake_review', 'demo_mode']::text[]);

create table private.demo_mode_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default pg_catalog.now(),
  event text not null,
  admin_user_id uuid,
  persona_user_id uuid,
  act_session_id uuid,
  method text,
  path text,
  idempotency_key uuid unique,
  constraint demo_mode_audit_event check (event in (
    'operator_granted', 'operator_revoked', 'act_as_granted', 'act_as_started', 'act_as_ended', 'request')),
  constraint demo_mode_audit_method check (method is null or method ~ '^[A-Z]{3,7}$'),
  constraint demo_mode_audit_path check (path is null or (pg_catalog.char_length(path) <= 200 and path !~ '[[:cntrl:]]'))
);
create index demo_mode_audit_act_session_idx on private.demo_mode_audit (act_session_id, id);
create index demo_mode_audit_at_idx on private.demo_mode_audit (at);
alter table private.demo_mode_audit enable row level security;
alter table private.demo_mode_audit force row level security;
revoke all on table private.demo_mode_audit from public, anon, authenticated, service_role;
comment on table private.demo_mode_audit is
  '#12624: who was granted demo mode, and every act-as and request made in it, as the admin acting as that person. Ids only, no request bodies. Kept after the accounts are gone.';

-- Shaped like set_platform_operator_intake_review (20261118160000).
create function public.set_platform_operator_demo_mode(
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
  end if;

  insert into private.demo_mode_audit (event, admin_user_id, idempotency_key)
  values (case when p_active then 'operator_granted' else 'operator_revoked' end, p_user_id, p_idempotency_key);

  return pg_catalog.jsonb_build_object('userId', p_user_id, 'active', p_active, 'idempotent', false);
end;
$function$;
revoke all on function public.set_platform_operator_demo_mode(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_platform_operator_demo_mode(uuid, boolean, text, uuid) to service_role;
comment on function public.set_platform_operator_demo_mode(uuid, boolean, text, uuid) is
  '#12624: grants or revokes the demo_mode capability. Service role only; idempotent by key; recorded in private.demo_mode_audit.';

-- A demo person is a fictional account, never a real person's data: the
-- registry row says only that the account is part of the demo.
insert into private.account_lifecycle_manifest
  (schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note)
values ('private','demo_personas','user_id','cascade','excluded_with_reason','auth_user_fk',
  'Operator-written registry marking a fictional demo account (#12624); it holds no content of the account and no real person is ever registered in it.',
  'Deleting the fictional account deletes its registry row.');

-- ------------------------------------------------ account lifecycle review

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where (s.kind = 'trigger' and (
          (s.schema_name = 'private' and s.table_name in ('demo_organization', 'demo_personas'))
          or s.object_name in ('b05_demo_organization_membership', 'b05_demo_persona_platform_operator',
                               'b01_suppress_demo_outbound')))
    or (s.kind = 'function' and s.schema_name = 'private'
        and pg_catalog.split_part(s.object_name, '(', 1) in (
          'organization_is_demo', 'user_is_demo_persona', 'guard_demo_organization', 'guard_demo_persona',
          'guard_demo_organization_membership', 'guard_demo_persona_platform_operator',
          'suppress_demo_outbound', 'organization_clears_signup_boundary'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
