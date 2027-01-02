-- #8477: private.account_lifecycle_trigger_surface() regressed as the function
-- and trigger catalogs grew (~3,223 app functions, ~1,656 triggers). Three
-- structural bottlenecks pushed execution to 1.0–1.3 s locally (6 s+ on 2-vCPU
-- CI runners, hitting the 6 s analyzed-plan statement_timeout in merge groups
-- 160013704289 and 160016125717, and ~23 s on SAMPLE):
--   1. app_functions materialized prosrc, pg_get_functiondef(), and
--      regexp_matches() tokens for all ~3,223 functions (~13.4 MB temp disk
--      spill, ~53.7 MB temp reads across four scans) when only ~553 (17%) are
--      reachable from triggers or rules.
--   2. reachable's base case combined r.function_oid = f.oid OR (r.kind =
--      'rule' AND r.definition ~ ...) in one EXISTS, forcing a 5.1M-pair
--      O(F * R) Nested Loop Semi Join even with zero rules.
--   3. edges materialized all ~14,320 catalog-wide edges from all ~271k tokens
--      and carried a non-word regex anti-filter (object_name !~ ...) whose
--      0.995 planner selectivity inflated edge/reachable estimates and created
--      a Nested Loop flip hazard.
--
-- Fix: keep app_functions skinny in memory (oid, schema_name, object_name),
-- split trigger-root equality from rule-root regex matching, materialize the
-- distinct non-word function names separately, tokenize p.prosrc lazily only
-- for reachable functions during the recursive walk, and compute
-- pg_get_function_identity_arguments() / pg_get_functiondef() only for the
-- reachable rows in the final projection. Every returned row and hash is
-- unchanged. Hosted application requires its own reviewed, authorized rollout
-- window.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.account_lifecycle_trigger_surface()'::regprocedure)
      is distinct from '171422be4c447c8ccae70c9d3eb43803' then
    raise exception 'account lifecycle trigger inventory predecessor changed' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function private.account_lifecycle_trigger_surface()
returns table(kind text, schema_name text, table_name text, object_name text, definition_hash text)
language sql stable security definer set search_path = '' as $function$
  with recursive roots as materialized (
    select 'trigger'::text kind, n.nspname::text schema_name, c.relname::text table_name,
      t.tgname::text object_name, t.tgfoid function_oid,
      pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text as definition
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid=t.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where not t.tgisinternal and n.nspname in ('public','private','auth')
    union all
    select 'rule', n.nspname, c.relname, r.rulename, 0::oid,
      pg_catalog.pg_get_ruledef(r.oid) || ':' || r.ev_enabled::text
    from pg_catalog.pg_rewrite r
    join pg_catalog.pg_class c on c.oid=r.ev_class
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where r.rulename <> '_RETURN' and n.nspname in ('public','private','auth')
  ), rule_roots as materialized (
    select definition from roots where kind = 'rule'
  ), app_functions as materialized (
    select p.oid, n.nspname::text schema_name, p.proname::text object_name
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private','auth') and p.prokind='f'
      and not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e'
      )
  ), unusual_function_names as materialized (
    select distinct object_name
    from app_functions
    where object_name !~ '^[[:alnum:]_]+$'
  ), reachable(oid) as (
    (
      select f.oid
      from app_functions f
      join roots r on r.kind = 'trigger' and r.function_oid = f.oid
      union
      select f.oid
      from rule_roots r
      join app_functions f on r.definition ~ ('\m' || f.object_name || '\M')
    )
    union
    select child.oid
    from reachable parent
    join pg_catalog.pg_proc p on p.oid = parent.oid
    cross join lateral (
      select distinct token[1] as name
      from pg_catalog.regexp_matches(p.prosrc, '[[:alnum:]_]+', 'g') token
      union all
      select uf.object_name as name
      from unusual_function_names uf
      where p.prosrc ~ ('\m' || uf.object_name || '\M')
    ) ref
    join app_functions child on child.object_name = ref.name
  )
  select kind, schema_name, table_name, object_name, pg_catalog.md5(definition) from roots
  union all
  select 'function', f.schema_name, '',
    f.object_name || '(' || pg_catalog.pg_get_function_identity_arguments(f.oid) || ')',
    pg_catalog.md5(pg_catalog.pg_get_functiondef(f.oid))
  from reachable join app_functions f on f.oid=reachable.oid;
$function$;
revoke all on function private.account_lifecycle_trigger_surface() from public, anon, authenticated, service_role;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review' using errcode = '55000';
  end if;
end;
$inventory$;
commit;
