with inlined_surface(kind,schema_name,table_name,object_name,definition_hash) as materialized (
with recursive roots as (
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
  ), app_functions as materialized (
    select p.oid, n.nspname::text schema_name, p.proname::text object_name, p.prosrc,
      array(select distinct token[1] from pg_catalog.regexp_matches(p.prosrc, '[[:alnum:]_]+', 'g') token) referenced_identifiers,
      pg_catalog.pg_get_function_identity_arguments(p.oid) arguments,
      pg_catalog.pg_get_functiondef(p.oid) definition
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private','auth') and p.prokind='f'
      and not exists (select 1 from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
  ), names as materialized (
    select f.oid, f.object_name, f.object_name ~ '^[[:alnum:]_]+$' word_name from app_functions f
  ), odd_names as materialized (
    select oid, object_name from names where not word_name
  ), rule_roots as materialized (
    select definition from roots where kind='rule'
  ), mentions as materialized (
    -- One row per identifier: the functions whose text holds it and the
    -- functions that bear it. Grouped, never joined function by function, so
    -- no table statistics can bring that comparison back (#15779).
    select array_agg(m.parent_oid) filter (where m.parent_oid is not null) parents,
      array_agg(m.child_oid) filter (where m.child_oid is not null) children
    from (
      select ident.token collate "C" token, f.oid parent_oid, null::oid child_oid
      from app_functions f cross join lateral pg_catalog.unnest(f.referenced_identifiers) ident(token)
      union all
      select n.object_name collate "C", null::oid, n.oid from names n where n.word_name
    ) m
    group by m.token
    having pg_catalog.bool_or(m.parent_oid is not null) and pg_catalog.bool_or(m.child_oid is not null)
  ), calls as materialized (
    -- One row per calling function with everything its text names. The few
    -- names that are not one word keep the original regular expression.
    select e.parent_oid, array_agg(e.child_oid) children
    from (
      select parent.oid parent_oid, child.oid child_oid
      from mentions m cross join lateral pg_catalog.unnest(m.parents) parent(oid)
        cross join lateral pg_catalog.unnest(m.children) child(oid)
      union all
      select f.oid, o.oid from app_functions f join odd_names o on f.prosrc ~ ('\m' || o.object_name || '\M')
    ) e
    group by e.parent_oid
  ), reachable(oid) as (
    select n.oid from names n
    where n.oid = any (array(select r.function_oid from roots r))
      or exists (select 1 from rule_roots r where r.definition ~ ('\m' || n.object_name || '\M'))
    union
    select child.oid from reachable parent
    join calls c on c.parent_oid=parent.oid
    cross join lateral pg_catalog.unnest(c.children) child(oid)
  )
  select kind, schema_name, table_name, object_name, pg_catalog.md5(definition) from roots
  union all
  select 'function', f.schema_name, '', f.object_name || '(' || f.arguments || ')', pg_catalog.md5(f.definition)
  from app_functions f where f.oid = any (array(select reachable.oid from reachable))
),
inlined_issues(schema_name,table_name,trigger_name,inventory_issue) as materialized (
select coalesce(c.schema_name,r.schema_name), coalesce(c.table_name,r.table_name),
    coalesce(c.object_name,r.object_name), 'unreviewed-referential-action-trigger'::text
  from inlined_surface c
  full join private.account_lifecycle_trigger_review r
    on r.kind=c.kind and r.schema_name=c.schema_name and r.table_name=c.table_name and r.object_name=c.object_name
  where c.definition_hash is distinct from r.definition_hash
)
