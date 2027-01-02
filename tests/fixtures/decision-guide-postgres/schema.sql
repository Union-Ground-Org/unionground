do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $$;
create schema auth;
create schema private;
create schema extensions;
create function private.current_member_chapter() returns text language sql as $$select 'chapter-a'::text$$;
create function private.current_mobile_staff_organization() returns uuid language sql as $$select null::uuid$$;
create extension pgcrypto with schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.actor',true),'')::uuid $$;
create function private.current_member_organization() returns uuid language sql stable as $$ select nullif(current_setting('app.org',true),'')::uuid $$;
create function private.mfa_satisfied() returns boolean language sql stable as $$
select current_setting('app.mfa',true) is distinct from 'denied'
$$;
create function private.member_pin_session_restricted() returns boolean language sql stable as $$
select current_setting('app.pin_session',true) is not distinct from 'restricted'
$$;
create function private.lock_case_graph(uuid[],uuid[]) returns void language sql as $$
select pg_catalog.pg_advisory_xact_lock(509, 700)
$$;
create table public.member_broadcasts (
  id text primary key, organization_id uuid, created_by uuid, published_at timestamptz default now(), retracted_at timestamptz
);
alter table public.member_broadcasts enable row level security;
grant select on public.member_broadcasts to authenticated;
create policy test_notice_org on public.member_broadcasts for select to authenticated
  using (organization_id::text = current_setting('app.org',true));
create table public.organization_live_polls (id uuid primary key, state text);
create table public.organization_surveys (id uuid primary key, status text);
create table private.account_lifecycle_trigger_review (
  kind text, schema_name text, table_name text, object_name text, definition_hash text,
  primary key (kind, schema_name, table_name, object_name)
);
create table private.receipts (
  org uuid, op text, key uuid, fingerprint jsonb, result jsonb, primary key(org,op,key)
);
create function private.member_operations_replay(org uuid, op text, key uuid, fingerprint jsonb)
returns jsonb language plpgsql as $$
declare row private.receipts%rowtype;
begin
  select * into row from private.receipts r where r.org=$1 and r.op=$2 and r.key=$3;
  if found and row.fingerprint is distinct from $4 then
    raise exception 'idempotency key reused for a different request' using errcode='22023';
  end if;
  return row.result;
end;
$$;
create function private.member_operations_store_receipt(uuid,text,uuid,jsonb,jsonb)
returns void language sql as $$ insert into private.receipts values ($1,$2,$3,$4,$5) $$;
create function private.fixture_publish(expected_scope text) returns jsonb language plpgsql as $$
declare id text := extensions.gen_random_uuid()::text;
begin
  if current_setting('app.allowed_scope', true) is distinct from expected_scope then
    raise exception 'Audience not allowed' using errcode='42501';
  end if;
  insert into public.member_broadcasts (id,organization_id,created_by)
  values (id,private.current_member_organization(),auth.uid());
  return jsonb_build_object('broadcastId',id);
end;
$$;
create function public.publish_group_notice(uuid,text,text,text,uuid) returns jsonb language sql as $$select private.fixture_publish('group')$$;
create function public.publish_member_broadcast(text,text,text,text,uuid) returns jsonb language sql as $$select private.fixture_publish('organization')$$;
create function public.publish_chapter_office_notice(text,text,text,text,uuid,uuid,uuid) returns jsonb language sql as $$select private.fixture_publish(case when $5 is not null then 'unit' when $6 is not null then 'committee' else 'chapter' end)$$;
