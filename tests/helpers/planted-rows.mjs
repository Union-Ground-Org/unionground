// One made-up row in every table for one person in one
// union, each with its parents, for the sweeps that ask about all tables or
// all functions at once. The rows are valid by type only: value checks,
// references and triggers step aside inside the caller's rolled-back
// transaction. Every text carries the name of its world, so an answer that
// shows it is known.
import { randomUUID } from "node:crypto";

// The tables that give a person an office.
export const OFFICES = ["member_roles", "member_role_chapters", "organization_role_grants"];

export function plantedRows(proof) {
  let tables;
  // All tables of the public schema, by their name alone, and the named ones of another: "private.name".
  const place = (name) => (name.includes(".") ? name : `public.${name}`);
  async function open({ also = [] } = {}) {
    tables = await proof.q(`select case n.nspname when 'public' then '' else n.nspname || '.' end || quote_ident(c.relname) as name, has_table_privilege('authenticated', c.oid, 'delete') as removes,
        (select json_agg(json_build_object('name', a.attname, 'type', format_type(coalesce(nullif(t.typbasetype, 0), a.atttypid), null), 'needed', a.attnotnull, 'given', a.atthasdef or a.attidentity <> '',
            'made', a.attgenerated <> '' or a.attidentity = 'a', 'write', has_column_privilege('authenticated', c.oid, a.attnum, 'insert'), 'change', has_column_privilege('authenticated', c.oid, a.attnum, 'update'),
            'single', exists (select 1 from pg_index i where i.indrelid = c.oid and (i.indisunique or i.indisexclusion) and a.attnum = any(i.indkey)),
            'label', (select e.enumlabel from pg_enum e where e.enumtypid = a.atttypid order by e.enumsortorder limit 1)) order by a.attnum)
          from pg_attribute a join pg_type t on t.oid = a.atttypid where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
        (select json_object_agg(a.attname, json_build_object('table', f.confrelid::regclass::text, 'column', b.attname)) from pg_constraint f
          join pg_attribute a on a.attrelid = f.conrelid and a.attnum = any(f.conkey) join pg_attribute b on b.attrelid = f.confrelid and b.attnum = f.confkey[array_position(f.conkey, a.attnum)]
          where f.conrelid = c.oid and f.contype = 'f') as parents,
        (select json_agg(pg_get_constraintdef(k.oid)) from pg_constraint k where k.conrelid = c.oid and k.contype = 'c') as checks,
        (select json_agg(quote_ident(k.conname)) from pg_constraint k where k.conrelid = c.oid and k.contype in ('c', 'f')) as limits
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where (n.nspname = 'public' or n.nspname || '.' || c.relname = any($1)) and c.relkind = 'r' order by n.nspname desc, c.relname`, [also]);
    // Where a column takes only certain words, the row gets one of them: a live one if there is one.
    for (const table of tables) for (const column of table.columns) {
      const rule = (table.checks ?? []).find((text) => new RegExp(`^CHECK \\(+"?${column.name}"?( = ANY|\\)?::text = ANY)`).test(text));
      const words = [...(rule ?? "").matchAll(/'([^']+)'/g)].map(([, word]) => word);
      column.word = ["active", "open", "published", "ready", "approved", "pending"].find((word) => words.includes(word)) ?? words[0];
    }
    // The rows are made up, so value checks, references and triggers step aside inside this rolled-back transaction.
    await proof.q("set constraints all immediate");
    for (const { name, limits, columns } of tables) {
      await proof.q(`alter table ${place(name)} disable trigger user`);
      // A zone's default may be an empty marker that a trigger fills. None runs here, neither for a planted row nor for one a function writes.
      for (const column of columns) if (column.needed && column.given && column.type === "text" && /time_?zone$/.test(column.name)) await proof.q(`alter table ${place(name)} alter column "${column.name}" set default 'America/New_York'`);
      for (const limit of limits ?? []) await proof.q(`alter table ${place(name)} drop constraint if exists ${limit} cascade`);
    }
    return tables;
  }

  // One row in every table for one person in one union; each parent is the same world's row of that table.
  let turn = 0;
  async function plant(world, person, organization, { chapterless = false, without = [] } = {}) {
    // Without: tables that would make the person somebody else, such as the offices.
    const rows = Object.fromEntries(without.map((name) => [name, null]));
    const failed = [];
    const chosen = { "auth.users": { id: person.id }, member_profiles: { id: person.id }, organizations: { id: organization.id }, chapters: { id: person.chapter, slug: person.chapter } };
    const by = new Map(tables.map((table) => [table.name, table]));
    const pick = async (name, where) => (await proof.q(`select *, ctid::text as at from ${place(name)} where ${where} limit 1`))[0] ?? null;
    const make = async (name, open) => {
      if (name in rows || chosen[name]) return rows[name] ?? chosen[name] ?? null;
      const table = by.get(name);
      if (!table || open.has(name)) return null;
      open.add(name);
      const row = {};
      for (const column of table.columns) {
        if (column.made || (chapterless && !column.needed && /chapter/.test(column.name))) continue;
        const parent = table.parents?.[column.name];
        const from = parent ? await make(parent.table.replace(/^public\./, ""), open) : null;
        const value = from?.[parent?.column] ?? guess(column, person, organization, world);
        if (value !== undefined) row[column.name] = value;
      }
      open.delete(name);
      const names = Object.keys(row);
      await proof.q("savepoint planted");
      try {
        rows[name] = (await proof.q(`insert into ${place(name)}(${names.map((one) => `"${one}"`).join(",")}) values(${names.map((_, index) => `$${index + 1}`).join(",")}) returning *, ctid::text as at`, names.map((one) => row[one])))[0];
        await proof.q("release savepoint planted");
      } catch (error) {
        await proof.q("rollback to savepoint planted");
        // The person or the union may already have its one row there: take that one.
        const mine = names.filter((column) => [person.id, organization.id, person.chapter].includes(row[column])).map((column) => `"${column}" = '${row[column]}'`);
        rows[name] = error.code === "23505" && mine.length ? await pick(name, mine.join(" and ")) : null;
        if (!rows[name]) failed.push(name);
      }
      return rows[name];
    };
    for (const { name } of tables) if (!chosen[name]) await make(name, new Set());
    for (const [name, { id }] of Object.entries(chosen)) if (name !== "auth.users") rows[name] = await pick(name, `id = '${id}'`);
    return { rows, failed };
  }

  function guess({ name, type, needed, given, label, word }, person, organization, world) {
    if (/organization_id$|^org_id$/.test(name) && type === "uuid") return organization.id;
    if (/chapter(_id|_code)?$/.test(name) && type === "text") return person.chapter;
    if (/(^|_)(user|user_id|by|member_id|owner_id|author_id|actor_id|reporter_id|requester_id|sender_id|recipient_id|assignee_id|steward_id|subject_id)$/.test(name) && type === "uuid") return person.id;
    // Whole milliseconds, so that a caller can name this state again.
    if (name === "updated_at") return new Date(Date.now() - 60_000).toISOString();
    if (!needed || (given && !/_id$/.test(name))) return undefined;
    turn += 1;
    if (word && /^(text|character)/.test(type)) return word;
    if (label) return label;
    if (type.endsWith("[]")) return [];
    if (type === "uuid") return randomUUID();
    if (/time_?zone$/.test(name)) return "America/New_York";
    if (/^(text|character|citext|name)/.test(type)) return `${world}-${turn}`;
    if (/^jsonb?$/.test(type)) return "{}";
    // What ends has not ended yet.
    if (/^(timestamp|date)/.test(type)) return new Date(Date.now() + (/expires|until|deadline|due|ends?_|closes/.test(name) ? 7 * 86_400_000 : -60_000)).toISOString();
    if (/^time/.test(type)) return "09:00";
    if (/^(smallint|integer|bigint|numeric|real|double)/.test(type)) return turn;
    if (type === "boolean") return false;
    if (type === "bytea") return Buffer.from(world);
    if (type === "inet") return "203.0.113.7";
    if (type === "interval") return "1 day";
    return null;
  }

  return { open, plant };
}
