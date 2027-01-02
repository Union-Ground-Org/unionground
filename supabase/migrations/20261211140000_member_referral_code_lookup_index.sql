-- Tooling ledger 13 (#8176 follow-up): public.record_member_referral found the
-- referring member by computing the HMAC code of every active member of the
-- invitation's organization, while it held the global case-graph lock (about a
-- second for a very large organization, on every code-carrying acceptance,
-- including one with a made-up code).
--
-- Each member's code is now stored once in private.member_referral_codes and
-- found through an index on the code. The table is filled here for every
-- account with an organization membership, and topped up inside the lookup
-- for the organization's active members who have no row yet (members who join
-- later, or rows loaded with triggers off, as the demo seed does), so no
-- trigger is added to organization_memberships. The code itself, its key and
-- who may see it do not change; the stored code is a copy of
-- private.member_referral_code(user_id) and is checked again before use.
-- The key (private.member_referral_code_key) has no rotation path; a change
-- that ever replaces it must also empty this table.
--
-- Starts from the installed definition (pg_get_functiondef on SAMPLE and
-- Production, md5 d349cd63cf7b1b1930f69bc24b04245f, from
-- 20261206104020_member_staff_rpcs_and_private_helpers_refuse_before_case_graph_gate.sql)
-- and changes only the referrer lookup.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_member_referral(uuid,text)'::pg_catalog.regprocedure))
    <> 'd349cd63cf7b1b1930f69bc24b04245f' then
    raise exception 'unreviewed record_member_referral predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

create table private.member_referral_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code text not null check (code ~ '^[0-9A-F]{12}$')
);
create index member_referral_codes_code_idx on private.member_referral_codes(code);
alter table private.member_referral_codes enable row level security;
alter table private.member_referral_codes force row level security;
revoke all on private.member_referral_codes from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.member_referral_codes
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_referral_codes
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

insert into private.member_referral_codes (user_id, code)
select m.user_id, private.member_referral_code(m.user_id)
  from (select distinct om.user_id from public.organization_memberships om) m
on conflict (user_id) do nothing;

CREATE OR REPLACE FUNCTION public.record_member_referral(p_invitation_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_referred uuid;
  v_organization uuid;
  v_code pg_catalog.text;
  v_referrer uuid;
begin
  if (pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')))) !~ '^[0-9A-F]{12}$' then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid-code');
  end if;
  perform private.lock_case_graph(array[(select i.auth_user_id from public.member_invitations i where i.id = p_invitation_id)], array[]::uuid[]);
  v_code := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  if v_code !~ '^[0-9A-F]{12}$' then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid-code');
  end if;
  select i.auth_user_id, c.organization_id into v_referred, v_organization
    from public.member_invitations i
    join public.chapters c on c.id = i.chapter_id
   where i.id = p_invitation_id and i.status = 'accepted' and i.auth_user_id is not null;
  if v_referred is null then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invitation-not-accepted');
  end if;
  -- Ledger 13: the referrer is found through the stored codes, never by
  -- computing every member's code. Only when that finds no one are the
  -- organization's active members without a stored code (joined since the
  -- last fill, or loaded with triggers off) given one, and the lookup runs
  -- once more; after that an unknown code costs one index probe. The code
  -- is computed again for the one member found, so a stale stored code can
  -- never name a referrer.
  select m.user_id into v_referrer
    from private.member_referral_codes k
    join public.organization_memberships m on m.user_id = k.user_id
   where k.code = v_code
     and m.organization_id = v_organization and m.status = 'active'
     and m.user_id <> v_referred
     and private.member_referral_code(m.user_id) = v_code
   limit 1;
  if v_referrer is null then
    insert into private.member_referral_codes (user_id, code)
    select m.user_id, private.member_referral_code(m.user_id)
      from public.organization_memberships m
     where m.organization_id = v_organization and m.status = 'active'
       and not exists (select 1 from private.member_referral_codes k where k.user_id = m.user_id)
    on conflict (user_id) do nothing;
    if found then
      select m.user_id into v_referrer
        from private.member_referral_codes k
        join public.organization_memberships m on m.user_id = k.user_id
       where k.code = v_code
         and m.organization_id = v_organization and m.status = 'active'
         and m.user_id <> v_referred
         and private.member_referral_code(m.user_id) = v_code
       limit 1;
    end if;
  end if;
  -- Confirm an existing credit even if its referrer is no longer active.
  -- Current membership is required only when recording a new referral.
  if exists (
    select 1 from private.member_referrals r
     where r.referred_user_id = v_referred
       and r.organization_id = v_organization
       and r.code = v_code
       and private.member_referral_code(r.referrer_user_id) = v_code
       and (v_referrer is null or r.referrer_user_id = v_referrer)
  ) then
    return pg_catalog.jsonb_build_object('recorded', true);
  end if;
  if v_referrer is null then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'no-member');
  end if;
  insert into private.member_referrals (referrer_user_id, referred_user_id, organization_id, code)
  values (v_referrer, v_referred, v_organization, v_code)
  on conflict on constraint member_referrals_referred_once do nothing;
  if not found then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'different-referral');
  end if;
  if exists (
    select 1 from public.member_point_events e
     where e.user_id = v_referred and e.action_kind = 'checkin') then
    perform private.award_member_referral(v_referred);
  end if;
  return pg_catalog.jsonb_build_object('recorded', true);
end
$function$;

insert into private.account_lifecycle_manifest (schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note) values
 ('private','member_referral_codes','user_id','cascade','excluded_with_reason','auth_user_fk','A stored copy of the member''s own referral code, kept only to find the referring member; the member already sees their code in their referral summary.','Removed with the account.');
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'member_referral_codes')
   or (s.kind = 'function' and s.schema_name = 'public' and s.object_name = 'record_member_referral(p_invitation_id uuid, p_code text)')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $assert_member_referral_codes_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after member referral codes';
  end if;
end;
$assert_member_referral_codes_review$;

commit;
