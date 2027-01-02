// One digest per kind of object in public and private, so a test can show that
// an undo and a second apply leave the schema as it was. Runs inside the test's
// own transaction; names are written out in full because a migration may have
// changed the search path before.
const KINDS = {
  functions: `select n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' as name,
      pg_catalog.pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') || p.proowner::text || coalesce(pg_catalog.obj_description(p.oid, 'pg_proc'), '') as text
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where OURS and p.prokind in ('f', 'p')`,
  relations: `select n.nspname || '.' || c.relname as name,
      c.relkind::text || coalesce(c.relacl::text, '') || c.relowner::text || c.relrowsecurity::text || c.relforcerowsecurity::text
        || coalesce(pg_catalog.obj_description(c.oid, 'pg_class'), '') || case when c.relkind in ('v', 'm') then pg_catalog.pg_get_viewdef(c.oid) else '' end as text
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where OURS and c.relkind in ('r', 'p', 'v', 'm', 'S')`,
  columns: `select n.nspname || '.' || c.relname || '.' || a.attname as name,
      pg_catalog.format_type(a.atttypid, a.atttypmod) || a.attnotnull::text || coalesce(a.attacl::text, '') || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '')
        || coalesce(pg_catalog.col_description(c.oid, a.attnum), '') as text
    from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where OURS and a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm')`,
  constraints: `select n.nspname || '.' || o.conrelid::pg_catalog.regclass::text || '.' || o.conname as name, pg_catalog.pg_get_constraintdef(o.oid) || o.convalidated::text as text
    from pg_catalog.pg_constraint o join pg_catalog.pg_namespace n on n.oid = o.connamespace where OURS`,
  indexes: `select n.nspname || '.' || c.relname as name, pg_catalog.pg_get_indexdef(i.indexrelid) || i.indisvalid::text as text
    from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indexrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where OURS`,
  triggers: `select n.nspname || '.' || c.relname || '.' || t.tgname as name, pg_catalog.pg_get_triggerdef(t.oid) || t.tgenabled::text as text
    from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where OURS and not t.tgisinternal`,
  policies: `select n.nspname || '.' || c.relname || '.' || p.polname as name,
      p.polcmd::text || p.polpermissive::text || p.polroles::text || coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), '')
        || coalesce(pg_catalog.obj_description(p.oid, 'pg_policy'), '') as text
    from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where OURS`,
};

/**
 * @param {{ query: (sql: string, values?: unknown[]) => Promise<{ rows: object[] }> }} db a client inside a transaction
 * @param {string} [without] a pattern: objects whose name matches it are left out, so that everything else can be compared
 */
export async function schemaDigest(db, without = "^$") {
  await db.query("select pg_catalog.set_config('search_path', 'pg_catalog', true)");
  const digest = {};
  for (const [kind, source] of Object.entries(KINDS)) {
    const { rows: [row] } = await db.query(`select pg_catalog.count(*)::int as n,
        pg_catalog.md5(pg_catalog.string_agg(found.name || pg_catalog.md5(found.text), ',' order by found.name, found.text)) as md5
      from (${source.replace("OURS", "n.nspname in ('public', 'private')")}) found where found.name !~ $1`, [without]);
    if (!row.n) throw new Error(`no ${kind} found: the digest would prove nothing`);
    digest[kind] = `${row.n}:${row.md5}`;
  }
  return digest;
}
