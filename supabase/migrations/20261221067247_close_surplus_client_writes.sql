-- #16458: remove hosted default writes; do not change reads, policies or service_role.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep the exact predecessor on this database. A clean replay lacks the
-- hosted defaults; even a partial rollout must not acquire writes on undo.
-- Include grantor and redundant column grants, not just effective rights.
create view private.client_write_undo_inventory with (security_invoker = true) as
with targets as (
  select oid, relname, relacl from pg_catalog.pg_class
  where relnamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public') and relkind = 'r' and relname in (
    'member_broadcasts', 'member_rights_lessons',
    'member_action_log', 'member_broadcast_receipts', 'member_guide_messages',
    'member_steward_requests', 'member_profiles', 'member_ballot_votes', 'member_cases',
    'member_conversations', 'member_guide_threads', 'member_messages',
    'member_rights_progress', 'member_survey_responses'
  )
), objects as (
  select oid as target, relname as tbl, null::name as col, relacl as acl from targets
  union all
  select t.oid, t.relname, a.attname, a.attacl
  from targets t join pg_catalog.pg_attribute a on a.attrelid = t.oid
  where a.attnum > 0 and not a.attisdropped
  union all
  select 0::oid, null, null, defaclacl from pg_catalog.pg_default_acl
  where defaclrole = (select oid from pg_catalog.pg_roles where rolname = 'postgres')
    and defaclnamespace = (select oid from pg_catalog.pg_namespace where nspname = 'public')
    and defaclobjtype = 'r'
), entries as (
  select target, tbl, col, p.grantor, p.grantee, p.privilege_type, p.is_grantable
  from objects cross join lateral pg_catalog.aclexplode(acl) p
  -- CI restores unrelated service and SELECT defaults after the migration.
  -- Only the two client roles' DML defaults are part of this reversal.
  where target <> 0 or (
    p.grantee in (select oid from pg_catalog.pg_roles where rolname in ('anon','authenticated'))
    and p.privilege_type in ('INSERT','UPDATE','DELETE')
  )
)
select jsonb_agg(to_jsonb(e) order by target, col collate "C", grantor, grantee, privilege_type collate "C") as acl
from entries e;

create table private.client_write_undo_receipt (
  singleton boolean primary key default true check (singleton),
  predecessor jsonb not null,
  applied jsonb,
  fingerprint text
);
revoke all on private.client_write_undo_receipt, private.client_write_undo_inventory
  from public, anon, authenticated, service_role;

insert into private.client_write_undo_receipt (predecessor)
select acl from private.client_write_undo_inventory;

revoke insert, update, delete on
  public.member_broadcasts, public.member_rights_lessons
  from authenticated;

revoke update, delete on
  public.member_action_log, public.member_broadcast_receipts,
  public.member_guide_messages, public.member_steward_requests
  from authenticated;

revoke insert, delete on
  public.member_profiles
  from authenticated;

revoke delete on
  public.member_ballot_votes, public.member_cases, public.member_conversations,
  public.member_guide_threads, public.member_messages, public.member_rights_progress,
  public.member_survey_responses
  from authenticated;

-- PostgreSQL also strips matching column grants on a table-wide REVOKE.
-- Restore exactly the updates from 20260720191847. Web and native insert
-- these keys with ON CONFLICT DO NOTHING, never DO UPDATE. This edition keeps
-- public.member_action_log closed to client writes (20261014003000), and it
-- dropped the public.demo_* tables upstream also lists here (20261014010000).
grant update (read_at) on public.member_broadcast_receipts to authenticated;

alter default privileges for role postgres in schema public
  revoke insert, update, delete on tables from anon, authenticated;

-- Bind the receipt to this installation. Refuse accidental replacement of
-- either snapshot instead of using it to generate an unverified grant.
update private.client_write_undo_receipt r
set applied = v.acl,
    fingerprint = md5(jsonb_build_array(r.tableoid, r.predecessor, v.acl)::text)
from private.client_write_undo_inventory v;

notify pgrst, 'reload schema';
commit;
