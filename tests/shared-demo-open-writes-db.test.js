// @vitest-environment node
//
//
// (#16388). Can a visitor of the shared demo leave words behind by writing a
// table directly? This does not ask a list or a guard's name: it tries. Every
// column that a signed-in person may write, on every table of the exposed
// schemas, gets a marked sentence as one of the seven, in a new row, in a row
// with nothing in it and in a filled one. Whatever is taken is looked for in
// the whole database. An attempt that fails for a reason that has nothing to do
// with the words counts as not tried, and fails the test.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { FOR_THE_OPERATORS, ONLY_FOR_PUBLISHERS, ON_OPEN, READ_NOT_TRIED, REFUSES_BY_ITSELF, TRIED, VISITOR_WRITES } from "./helpers/shared-demo-open-calls.js";

const MARK = "Zqx call me at 555-0100";
// The same as a key, for a value that must look like one.
const KEY = "zqx-call-me-at-555-0100";
const DEMO = samplePersonas()[0].email;
const MEMBER = "ordinary.member@example.org";
const PRACTICE = "shared-demo-practice-only";
const ID = "00000000-0000-4000-8000-00000000a16d", SESSION = "00000000-0000-4000-8000-00000000b16d";
// The hosted databases give signed-in people whole tables where the migrations
// give single columns or nothing: the platform's default for a new table. The
// row policies decide there, so these are tried as well.
const HOSTED_WIDER = {
  insert: ["demo_broadcasts", "demo_cases", "demo_conversations", "demo_members", "demo_metrics", "demo_plan_items", "demo_rights_lessons", "demo_week_days", "demo_weekly_summaries",
    "member_broadcasts", "member_profiles", "member_rights_lessons"],
  update: ["demo_broadcasts", "demo_cases", "demo_conversations", "demo_members", "demo_metrics", "demo_plan_items", "demo_rights_lessons", "demo_week_days", "demo_weekly_summaries",
    "member_action_log", "member_broadcast_receipts", "member_broadcasts", "member_guide_messages", "member_rights_lessons", "member_steward_requests"],
};
const quote = (name) => `"${name.replaceAll('"', '""')}"`;

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("a marked sentence in every column a signed-in person can write", () => {
  let db;
  let tables;
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-open-writes" });
    await db.connect();
    await db.query("set statement_timeout = '60s'");
    tables = (await db.query(`
      select c.oid::int as oid, n.nspname as schema, c.relname as name, jsonb_agg(jsonb_build_object(
        'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'element', e.typname, 'base', t.typname, 'category', coalesce(e.typcategory, t.typcategory),
        'required', a.attnotnull and not a.atthasdef and a.attidentity = '', 'nullable', not a.attnotnull, 'generated', a.attgenerated <> '',
        'insert', (has_column_privilege('authenticated', c.oid, a.attnum, 'insert') or c.relname = any ($1)) and (not c.relrowsecurity or 'a' = any (rules.commands)),
        'update', (has_column_privilege('authenticated', c.oid, a.attnum, 'update') or c.relname = any ($2)) and (not c.relrowsecurity or 'w' = any (rules.commands)),
        'points', (select jsonb_build_object('table', o.confrelid::regclass::text, 'column', (select f.attname from pg_attribute f where f.attrelid = o.confrelid and f.attnum = o.confkey[1]))
          from pg_constraint o where o.conrelid = c.oid and o.contype = 'f' and o.conkey = array[a.attnum] limit 1),
        'rules', (select jsonb_agg(pg_get_expr(o.conbin, o.conrelid)) from pg_constraint o where o.conrelid = c.oid and o.contype = 'c' and o.conkey = array[a.attnum]),
        'choices', (select array_agg(found[1]) from pg_constraint o, regexp_matches(pg_get_constraintdef(o.oid), '''([^'']+)''::text', 'g') found
          where o.conrelid = c.oid and o.contype = 'c' and o.conkey = array[a.attnum] and pg_get_constraintdef(o.oid) ~ '(= ANY|<@) [(]+ARRAY')
      ) order by a.attnum) as columns
      from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname in ('public', 'graphql_public')
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped join pg_type t on t.oid = a.atttypid
      left join pg_type e on e.oid = t.typelem and t.typcategory = 'A'
      cross join lateral (select array_agg(command) as commands from (select unnest(case p.polcmd when '*' then array['a', 'w'] else array[p.polcmd::text] end) as command from pg_policy p
        where p.polrelid = c.oid and p.polpermissive and (p.polroles = '{0}' or 'authenticated'::regrole = any (p.polroles))) each) rules
      where c.relkind in ('r', 'p', 'v', 'f') and (c.relname = any ($1) or c.relname = any ($2) or has_any_column_privilege('authenticated', c.oid, 'insert') or has_any_column_privilege('authenticated', c.oid, 'update'))
      group by c.oid, n.nspname, c.relname order by 2, 3`, [HOSTED_WIDER.insert, HOSTED_WIDER.update])).rows;
  });
  afterAll(async () => { await db?.end(); });

  const wordy = (column) => column.category === "S" || ["json", "jsonb", "xml", "bytea", "hstore"].includes(column.element ?? column.base);
  // The sentence in every shape the column can hold: alone, in a list, and in a
  // document as the name of a field, as its value, below a known field and deep.
  function shapes(column, stored) {
    const base = column.element ?? column.base;
    if (["json", "jsonb"].includes(base)) {
      const known = Object.keys(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : { deadlines: true });
      const documents = [MARK, [MARK], { [MARK]: true }, { [MARK]: MARK }, { note: MARK }, ...known.map((key) => ({ ...stored, [key]: MARK })), { ...stored, [MARK]: true }, { ...stored, [known[0] ?? "a"]: { [MARK]: [MARK] } }];
      return documents.map((document) => (column.element ? [JSON.stringify(document)] : JSON.stringify(document)));
    }
    if (base === "bytea") return [Buffer.from(MARK)];
    return column.element ? [[MARK], ["a", MARK]] : [MARK];
  }
  // A plain value for everything beside the column that is tried.
  function plain(column) {
    const base = column.element ?? column.base;
    if (column.choices?.length) return column.element ? [column.choices[0]] : column.choices[0];
    if (column.element) return [];
    if (base === "uuid") return ID;
    if (base === "bool") return true;
    if (/^(?:int|float|numeric)/.test(base)) return 1;
    if (["json", "jsonb"].includes(base)) return "{}";
    if (base === "date") return "2026-12-25";
    if (/^time(?:tz)?$/.test(base)) return "12:00";
    if (/^timestamp/.test(base)) return "2026-12-25T12:00:00Z";
    if (base === "bytea") return Buffer.from("a");
    return "a";
  }

  // The plain value, or a longer or stricter one where the column has a rule of its own.
  async function fitting(column) {
    const first = plain(column);
    if (!column.rules) return first;
    const letters = "abcdefghijklmnopqrstuvwxyz abcdefghijklmnopqrstuvwxyz";
    const others = column.element ? [["a"], [letters]] : column.category === "S" ? [letters, "a".repeat(64), "a@example.org", "https://example.org/a", "02108", "MA", "en", "2026-12", "+16175550100", "America/New_York", "#aabbcc"]
      : column.category === "N" ? [0, 2, 10, 100, 2026] : ["json", "jsonb"].includes(column.base) ? ["[]", '["a"]', '{"a":true}'] : [];
    for (const value of [first, ...others, ...(column.nullable ? [null] : [])]) {
      const { rows: [{ fits }] } = await db.query(`select ${column.rules.map((rule) => `coalesce((${rule}), true)`).join(" and ")} as fits from (select $1::${column.type} as ${quote(column.name)}) t`, [value]);
      if (fits) return value;
    }
    throw new Error(`no plain value for ${column.name}: ${column.rules.join(" and ")}`);
  }

  const relation = (table) => `${quote(table.schema)}.${quote(table.name)}`;
  async function tried(work) {
    await db.query("savepoint attempt");
    try { const value = await work(); return { value }; } catch (error) { return { error }; } finally { await db.query("rollback to savepoint attempt"); await db.query("set local role none"); }
  }
  // Takes the checks away that tie several columns together (from two columns on)
  // or all of them, for this transaction: they refuse a made-up row, not words.
  async function unchecked(table, from) {
    const { rows } = await db.query("select conname from pg_constraint where conrelid = $1::regclass and contype = 'c' and cardinality(conkey) >= $2", [table, from]);
    for (const { conname } of rows) await db.query(`alter table ${table} drop constraint ${quote(conname)}`);
  }
  // Rows other rows point at, made without triggers and foreign keys.
  async function parent(points) {
    const found = (await db.query(`select ${quote(points.column)} as value from ${points.table} limit 1`)).rows[0];
    if (found) return found.value;
    const columns = (await db.query(`select a.attname as name, not a.attnotnull as nullable, t.typname as base, e.typname as element, coalesce(e.typcategory, t.typcategory) as category,
        (select array_agg(f[1]) from pg_constraint o, regexp_matches(pg_get_constraintdef(o.oid), '''([^'']+)''::text', 'g') f where o.conrelid = a.attrelid and o.contype = 'c' and o.conkey = array[a.attnum] and pg_get_constraintdef(o.oid) ~ '(= ANY|<@) [(]+ARRAY') as choices
      from pg_attribute a join pg_type t on t.oid = a.atttypid left join pg_type e on e.oid = t.typelem and t.typcategory = 'A'
      where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and (a.attname = $2 or (a.attnotnull and not a.atthasdef and a.attidentity = ''))`, [points.table, points.column])).rows;
    await unchecked(points.table, 1);
    await insert(points.table, columns.map((column) => [column.name, plain(column)]));
    return (await db.query(`select ${quote(points.column)} as value from ${points.table} limit 1`)).rows[0].value;
  }
  const insert = (table, pairs, more = "") => db.query(
    `insert into ${table} (${pairs.map(([name]) => quote(name)).join(", ")}) values (${pairs.map((_, at) => `$${at + 1}`).join(", ")}) ${more}`, pairs.map(([, value]) => value));

  // One visitor, their request, and every row they may write as far as grants,
  // checks, keys and triggers go. Row policies are switched off for the try, so
  // that a policy about this fictional person never passes for a closed column.
  async function visit(email, table, work) {
    await db.query("begin");
    try {
      await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values($1, $2, '{}', '{}')", [ID, email]);
      await db.query("insert into public.member_profiles(id, full_name) values($1, 'Fictional Person') on conflict (id) do nothing", [ID]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values($1, $2, now(), now(), 'aal2')", [SESSION, ID]);
      await db.query(`alter table ${relation(table)} disable row level security`);
      await unchecked(relation(table), 2);
      for (const [right, names] of Object.entries(HOSTED_WIDER)) if (names.includes(table.name)) await db.query(`grant select, ${right} on ${relation(table)} to authenticated`);
      await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true), set_config('request.method', 'POST', true)",
        [JSON.stringify({ sub: ID, session_id: SESSION, aal: "aal2", role: "authenticated", email }), `/${table.name}`]);
      await work();
    } finally { await db.query("rollback"); }
  }
  // As PostgREST does it: the role, the hook, then the statement.
  async function send(sql, values) {
    await db.query("set local role authenticated");
    await db.query("select public.demo_request_audit()");
    return db.query(sql, values);
  }
  async function whole(mark, other = mark) {
    const places = [];
    const { rows } = await db.query("select c.oid::regclass::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public', 'private', 'auth', 'storage')");
    for (const { name } of rows) {
      const { rows: [{ found }] } = await db.query(`select exists (select 1 from ${name} r where strpos(r::text, $1) > 0 or strpos(r::text, $2) > 0 or strpos(r::text, encode(convert_to($1, 'utf8'), 'hex')) > 0) as found`, [mark, other]);
      if (found) places.push(name);
    }
    return places;
  }

  // Why a column did not take the sentence, or null when the attempt says nothing about the words.
  async function reason(error, table, column) {
    if (error.hint === PRACTICE) return "practice";
    // The column's own check or key: the value has to be one of a fixed set, or stand in another table.
    if (["23514", "23503"].includes(error.code) && error.constraint) {
      const { rows } = await db.query("select 1 from pg_constraint o join pg_attribute a on a.attrelid = o.conrelid and a.attnum = any (o.conkey) where o.conrelid = $1 and o.conname = $2 and a.attname = $3", [table.oid, error.constraint, column.name]);
      return rows.length ? `${error.code} ${error.constraint}` : null;
    }
    // A time zone that does not exist (validate_member_focus_timezone).
    if (error.code === "22023" && column.name === "quiet_hours_timezone") return "not a time zone";
    return null;
  }

  async function sweep(email) {
    const kept = []; const closed = []; const untried = [];
    for (const table of tables) {
      const usable = table.columns.filter((column) => !column.generated);
      await visit(email, table, async () => {
        await db.query("set local session_replication_role = replica");
        const values = new Map();
        for (const column of usable) values.set(column.name, column.name === "user_id" || (table.name === "member_profiles" && column.name === "id") ? ID : column.points ? await parent(column.points) : await fitting(column));
        // A new row: everything the person may send, the sentence in one column.
        const sendable = usable.filter((column) => column.insert);
        const note = async (way, column, outcome) => {
          const place = `${table.name}.${column.name}`;
          if (outcome.error) {
            const why = await reason(outcome.error, table, column);
            if (why) closed.push(`${place} ${why}`); else untried.push(`${way} ${place}: ${outcome.error.code} ${outcome.error.message}`);
          } else if (outcome.value.length) kept.push(`${way} ${place} in ${outcome.value.join(", ")}`);
        };
        await db.query("set local session_replication_role = origin");
        for (const column of sendable.filter(wordy)) {
          for (const shape of shapes(column, null)) {
            await note("new", column, await tried(async () => {
              await send(`insert into ${relation(table)} (${sendable.map(({ name }) => quote(name)).join(", ")}) values (${sendable.map((_, at) => `$${at + 1}`).join(", ")})`,
                sendable.map((each) => (each === column ? shape : values.get(each.name))));
              await db.query("reset role");
              return whole(MARK);
            }));
          }
        }
        // A row that is there: once with nothing beyond what it needs, once filled.
        for (const filled of [false, true]) {
          await db.query("savepoint row");
          await db.query("set local session_replication_role = replica");
          await db.query(`delete from ${relation(table)}`);
          await insert(relation(table), usable.filter((column) => filled || column.required || column.name === "user_id").map((column) => [column.name, values.get(column.name)]));
          if (!filled) for (const column of usable.filter((each) => each.nullable && each.update)) await db.query(`update ${relation(table)} set ${quote(column.name)} = null`);
          await db.query("set local session_replication_role = origin");
          for (const column of usable.filter((each) => each.update && wordy(each))) {
            const { rows: [{ stored }] } = await db.query(`select to_jsonb(${quote(column.name)}) as stored from ${relation(table)} limit 1`);
            for (const shape of shapes(column, stored)) {
              await note(filled ? "filled" : "empty", column, await tried(async () => {
                const { rowCount } = await send(`update ${relation(table)} set ${quote(column.name)} = $1`, [shape]);
                await db.query("reset role");
                expect([table.name, rowCount]).toEqual([table.name, 1]);
                return whole(MARK);
              }));
            }
          }
          await db.query("rollback to savepoint row");
        }
      });
    }
    return { kept: [...new Set(kept)], closed, untried: [...new Set(untried)] };
  }

  it("finds none of it again when one of the seven wrote it, and says of every attempt why", async () => {
    const { kept, closed, untried } = await sweep(DEMO);
    expect(untried).toEqual([]);
    expect(kept).toEqual([]);
    expect(closed.length).toBeGreaterThan(100);
  }, 900000);

  // The same attempts by an ordinary member do find places, so the search can see them.
  it("finds it again when an ordinary member wrote it", async () => {
    const { kept } = await sweep(MEMBER);
    for (const place of ["chapter_threads.title", "civic_member_messages.body", "civic_member_addresses.line1", "member_profiles.role_line", "member_profiles.notification_prefs"]) {
      expect([place, kept.some((entry) => entry.includes(` ${place} `))]).toEqual([place, true]);
    }
    // This edition closes the action log to members, so nobody can write a key there.
    expect(kept.filter((entry) => entry.includes(" member_action_log."))).toEqual([]);
  }, 900000);

  // Every call of the exposed schemas that takes text or a document and may write.
  const openCalls = async (includeListed = []) => (await db.query(`
    select p.oid::int as oid, p.oid::regprocedure::text as signature, p.proname as name, p.prosrc as source, p.pronargdefaults as defaults,
      (select jsonb_agg(jsonb_build_object('name', coalesce(p.proargnames[i], ''), 'type', format_type(a.type, null), 'base', coalesce(e.typname, t.typname), 'list', e.oid is not null,
        'wordy', coalesce(e.typcategory, t.typcategory) = 'S' or coalesce(e.typname, t.typname) in ('json', 'jsonb', 'xml', 'bytea')) order by i)
        from unnest(p.proargtypes::oid[]) with ordinality a(type, i) join pg_type t on t.oid = a.type left join pg_type e on e.oid = t.typelem and t.typcategory = 'A') as args
    from pg_proc p where p.pronamespace in (select oid from pg_namespace where nspname in ('public', 'graphql_public')) and p.prokind = 'f' and p.provolatile = 'v'
      and has_function_privilege('authenticated', p.oid, 'execute')
      and (p.proname = any($1::text[]) or not exists (select 1 from private.shared_demo_practice_calls l where l.path = '/rpc/' || p.proname))
      order by 3, 2`, [includeListed])).rows.filter(({ args }) => args?.some(({ wordy: yes }) => yes));

  it("knows of every open call that takes text why it is open", async () => {
    const known = [...ON_OPEN, ...FOR_THE_OPERATORS, ...ONLY_FOR_PUBLISHERS, ...REFUSES_BY_ITSELF, ...TRIED, ...READ_NOT_TRIED];
    expect(new Set(known).size).toBe(known.length);
    expect([...new Set((await openCalls()).map(({ name }) => name))].sort()).toEqual(known.sort());
  });

  // The visitor holds every role in one organization, so that the value is judged
  // as often as it can be; a call may still end sooner, at a row that is not there. One argument at a time takes the sentence,
  // or the same as a key; the others get the first value the function itself names.
  async function answers(email, calls) {
    const kept = []; const taken = new Set(); const refusals = [];
    await db.query("begin");
    try {
      const org = "00000000-0000-4000-8000-00000000c16d", chapter = "fictional-chapter";
      await db.query("set local session_replication_role = replica");
      await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values($1, $2, '{}', '{}')", [ID, email]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values($1, $2, now(), now(), 'aal2')", [SESSION, ID]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values($1, $1, 'Fictional factor', 'totp', 'verified', now(), now())", [ID]);
      await db.query("insert into public.organizations(id, slug, name, created_by) values($1, 'fictional-union', 'Fictional Union', $2)", [org, ID]);
      await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values($1, 'Fictional Chapter', $1, $2, false, 9977)", [chapter, org]);
      await db.query("insert into public.member_profiles(id, full_name, chapter_id) values($1, 'Fictional Person', $2) on conflict (id) do update set chapter_id = excluded.chapter_id", [ID, chapter]);
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values($1, $2, 'active')", [org, ID]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values($1, $2, 'active')", [ID, chapter]);
      for (const role of ["steward", "coordinator", "advisor", "vp", "admin", "regional_rep"]) {
        await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values($1, $2, $3, $2)", [org, ID, role]);
        await tried(() => db.query("insert into public.member_roles(user_id, role) values($1, $2)", [ID, role]));
        await db.query("savepoint role");
        try { await db.query("insert into public.member_role_chapters(user_id, role, chapter_id) values($1, $2, $3)", [ID, role, chapter]); await db.query("release savepoint role"); } catch { await db.query("rollback to savepoint role"); }
      }
      await db.query("set local session_replication_role = origin");
      for (const call of calls) {
        await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true), set_config('request.method', 'POST', true)",
          [JSON.stringify({ sub: ID, session_id: SESSION, aal: "aal2", role: "authenticated", email }), `/rpc/${call.name}`]);
        const ordinary = (arg) => {
          if (!arg.wordy) {
            if (arg.list) return [];
            if (arg.base === "uuid") return /org/.test(arg.name) ? org : ID;
            if (arg.base === "bool") return true;
            if (arg.base === "date") return "2027-01-04";
            return /^time/.test(arg.base) ? (/^timestamp/.test(arg.base) ? "2027-01-04T12:00:00Z" : "12:00") : 1;
          }
          if (["json", "jsonb"].includes(arg.base)) return arg.list ? [] : "{}";
          const named = call.source.match(new RegExp(`\\b${arg.name}\\b[^;\\n]{0,60}?(?:in\\s*\\(|=|array\\[)\\s*'([^']*)'`, "i"))?.[1];
          const value = /chapter/.test(arg.name) ? chapter : /hat|role/.test(arg.name) ? "admin" : /locale/.test(arg.name) ? "en" : named ?? "a";
          return arg.list ? [value] : value;
        };
        for (const arg of call.args.filter(({ wordy: yes }) => yes)) {
          const base = ["json", "jsonb"].includes(arg.base) ? [MARK, KEY].flatMap((mark) => [mark, [mark], { [mark]: true }, { note: mark }, ...[...new Set([...call.source.matchAll(new RegExp(`${arg.name}\\s*(?:->>?|\\?)\\s*'([^']+)'`, "g"))].map((each) => each[1]))].map((key) => ({ [key]: mark }))].map((each) => JSON.stringify(each))) : [MARK, KEY];
          for (const shape of arg.list ? base.map((each) => [each]) : base) {
            const outcome = await tried(async () => {
              await send(`select ${quote("public")}.${quote(call.name)}(${call.args.map((each, at) => `$${at + 1}::${each.type}`).join(", ")})`, call.args.map((each) => (each === arg ? shape : ordinary(each))));
              await db.query("reset role");
              return whole(MARK, KEY);
            });
            if (outcome.error) refusals.push(`${call.name} ${outcome.error.code} ${outcome.error.hint ?? outcome.error.message}`);
            else { taken.add(call.name); if (outcome.value.length) kept.push(`${call.name}.${arg.name} in ${outcome.value.join(", ")}`); }
          }
        }
      }
    } finally { await db.query("rollback"); }
    return { kept: [...new Set(kept)], taken, refusals: [...new Set(refusals)] };
  }

  // An attempt that ends in an error proves little: it may have stopped at a row
  // that is not there. So a call no attempt gets through stands in READ_NOT_TRIED.
  it("tries the sentence in every text argument of those calls, finds none of it again, and names the calls it never got through", async () => {
    const calls = (await openCalls()).filter(({ name }) => TRIED.includes(name) || READ_NOT_TRIED.includes(name));
    const { kept, taken } = await answers(DEMO, calls);
    expect(kept).toEqual([]);
    expect(TRIED.filter((name) => !taken.has(name))).toEqual([]);
  }, 900000);

  it("gets the practice answer from every call that refuses these people itself", async () => {
    const { taken, refusals } = await answers(DEMO, (await openCalls()).filter(({ name }) => REFUSES_BY_ITSELF.includes(name)));
    expect([...taken]).toEqual([]);
    expect(refusals.sort()).toEqual(REFUSES_BY_ITSELF.map((name) => `${name} 42501 ${PRACTICE}`).sort());
  }, 900000);

  // The same attempts do see a call that keeps words.
  it("finds it again behind a call that keeps words", async () => {
    const calls = (await openCalls(VISITOR_WRITES)).filter(({ name }) => VISITOR_WRITES.includes(name));
    const { kept } = await answers(MEMBER, calls);
    expect(kept.length).toBeGreaterThan(3);
  }, 900000);

  it("names its own source of the seven", () => {
    expect(readFileSync("supabase/migrations/20261221033300_regional_rep_shared_demo_person.sql", "utf8")).toContain(`'${DEMO}'`);
  });
});
