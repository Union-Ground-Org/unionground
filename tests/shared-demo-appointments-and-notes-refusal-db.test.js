// @vitest-environment node
//
//
// (#16388), second part. Every visitor of the public demo is the same few
// people, so an appointment's place, a reminder, a question, a handoff note, a
// mentoring note or a work hours note one of them typed stayed for the next.
// The database refuses it now with 42501 and hint shared-demo-practice-only.
// Every table the migration names is tried here with a full row: added, changed
// and removed as the shared demo person (refused, nothing changed), as an
// ordinary person, and in every way the seed, the jobs and the operator write
// (never refused by the guard). The calls people really use run after it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const forward = loadMigrationSql("shared_demo_appointments_and_notes_practice_refusal");
const inverse = readFileSync(new URL("../supabase/rollback/20261221067214_shared_demo_appointments_and_notes_practice_refusal.sql", import.meta.url), "utf8");
const flat = (sql) => stripComments(sql).replace(/\s+/g, " ").trim();
const body = (sql) => sql.replace(/^(?:begin|commit);$/gm, "");
const TRIGGER = "a01_guard_shared_demo_practice_write";
const HINT = "shared-demo-practice-only";
const REFUSED = { ok: false, code: "42501", hint: HINT };
const GUARDS = [...flat(forward).matchAll(new RegExp(`create trigger ${TRIGGER} before insert or (?:update or delete|delete or update of ([a-z_, ]+)) on ([a-z_.]+) for each row execute function private.guard_shared_demo_practice_write\\(\\);`, "g"))]
  .map(([, columns, table]) => ({ table, columns: columns?.split(", ") ?? null }));
const TABLES = GUARDS.map(({ table }) => table).sort();

describe("shared demo appointments and notes refusal migration", () => {
  it("puts the existing guard on twelve tables, taken together, in one transaction", () => {
    const sql = flat(forward);
    expect(sourceTransactionProblem(forward)).toBeNull();
    expect(TABLES).toHaveLength(12);
    expect(new Set(TABLES).size).toBe(TABLES.length);
    expect(sql.match(/create trigger/g)).toHaveLength(TABLES.length);
    expect(sql).not.toMatch(/create (?:or replace )?function/);
    // Only a vote's count may change past the guard, and only on Questions.
    expect(GUARDS.filter(({ columns }) => columns).map(({ table }) => table)).toEqual(["public.member_qa_questions", "public.member_qa_replies"]);
    for (const [file, mode, first] of [[sql, "share row exclusive", "create trigger "], [flat(inverse), "access exclusive", "drop trigger "]]) {
      const taken = [...file.matchAll(new RegExp(`lock table ([a-z_., ]+) in ${mode} mode;`, "g"))];
      expect(taken).toHaveLength(1);
      expect(taken[0][1].split(", ").sort()).toEqual(TABLES);
      expect(taken[0].index).toBeLessThan(file.indexOf(first));
      expect(file.indexOf("account_lifecycle_referential_action_trigger_issues()")).toBeLessThan(taken[0].index);
    }
  });

  it("rolls back exactly the triggers and review rows it added, and leaves the guard", () => {
    const sql = flat(inverse);
    expect(sourceTransactionProblem(inverse)).toBeNull();
    expect([...sql.matchAll(new RegExp(`drop trigger ${TRIGGER} on ([a-z_.]+) restrict;`, "g"))].map((match) => match[1]).sort()).toEqual(TABLES);
    expect(sql.match(/\('trigger', '(?:public|private)', '[a-z_]+', '[^']+'\)/g)).toHaveLength(TABLES.length);
    expect(sql).not.toMatch(/\b(?:cascade|truncate|update|drop function)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("shared demo appointments and notes on a disposable database", () => {
  let client;
  const org = randomUUID();
  const chapter = `sd-notes-${org.slice(0, 8)}`;
  const people = {};
  const made = {};
  const sql = async (text, values = []) => (await client.query(text, values)).rows;
  const setting = (name, value) => client.query("select set_config($1,$2,true)", [name, value]);
  const operator = async (text, values) => {
    await setting("union_ground.shared_demo_persona_maintenance", "on");
    try { return await sql(text, values); } finally { await setting("union_ground.shared_demo_persona_maintenance", "off"); }
  };
  async function person(email, role) {
    const who = { id: randomUUID(), session: randomUUID() };
    await operator("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [who.id, email ?? `${who.id}@example.invalid`]);
    await sql("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [who.session, who.id]);
    await operator("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), who.id]);
    await operator("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, who.id]);
    await operator("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned) values($1,$2,'active',true)", [who.id, chapter]);
    await operator("update public.member_profiles set chapter_id=$2 where id=$1", [who.id, chapter]);
    if (role === "steward") {
      await operator("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [who.id, chapter]);
      await operator("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [who.id, chapter]);
      await setting("union_ground.shared_demo_persona_maintenance", "on");
      made.unit = await scopeFixtureSteward(client, who.id, chapter, made.unit);
      await setting("union_ground.shared_demo_persona_maintenance", "off");
    }
    return who;
  }
  const claims = (who) => setting("request.jwt.claims", who ? JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" }) : "{}");
  // One write while `who` is signed in, undone alone when it fails.
  async function as(who, text, values = [], role = "authenticated") {
    await client.query("savepoint api");
    try {
      await claims(who);
      if (role) await client.query(`set local role ${role}`);
      const { rowCount } = await client.query(text, values);
      await client.query("reset role");
      await claims(null);
      await client.query("release savepoint api");
      return { ok: true, rowCount };
    } catch (error) {
      await client.query("rollback to savepoint api");
      await client.query("release savepoint api");
      return { ok: false, code: error.code, hint: error.hint, message: error.message };
    }
  }
  async function undone(run) {
    await client.query("savepoint one_case");
    try { return await run(); } finally {
      await client.query("rollback to savepoint one_case");
      await client.query("release savepoint one_case");
    }
  }
  const state = async (table) => (await sql(`select count(*)::text || ' ' || coalesce(md5(string_agg(md5(t::text), '' order by md5(t::text))), '') as rows from ${table} t`))[0].rows;

  // A full made-up row for any table: every column that must have a value gets one of its type.
  const SAMPLE = { uuid: () => randomUUID(), text: () => `x${randomUUID().slice(0, 8)}`, date: () => "2036-01-02", "timestamp with time zone": () => "2036-01-02T15:00:00Z", boolean: () => "false", jsonb: () => "{}" };
  async function rowFor(table) {
    const columns = await sql(`select a.attname as name, format_type(a.atttypid, -1) as type from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped and a.attnotnull and d.oid is null and a.attidentity='' order by a.attnum`, [table]);
    return { text: `insert into ${table}(${columns.map(({ name }) => `"${name}"`).join(",")}) values(${columns.map(({ type }, index) => `$${index + 1}::text::${type}`).join(",")})`,
      values: columns.map(({ type }) => (type.endsWith("[]") ? "{}" : SAMPLE[type]?.() ?? "1")) };
  }
  // The guard is what is asked here, so the shapes and the links of a made-up row do not matter.
  const withoutChecks = (table) => client.query(`do $$ declare k record; begin
    for k in select conname from pg_constraint where conrelid='${table}'::regclass and contype in ('c','x') loop execute format('alter table ${table} drop constraint %I', k.conname); end loop; end $$`);

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "shared-demo-notes-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    const owner = randomUUID();
    await sql("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [owner, `${owner}@example.invalid`]);
    await sql("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, chapter, owner]);
    await sql("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,true,9972)", [chapter, org]);
    for (const [key, name] of Object.entries({ member: "darnell.foster", steward: "maya.thompson" })) {
      people[key] = { shared: await person(`${name}@example.invalid`, key), ordinary: await person(null, key) };
    }
  }, 180_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("installs its enabled triggers with the review complete", async () => {
    const named = "n.nspname || '.' || c.relname";
    expect((await sql(`select ${named} as name from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where t.tgname=$1 and t.tgenabled='O' and t.tgtype=31 and t.tgfoid='private.guard_shared_demo_practice_write()'::regprocedure and ${named} = any($2) order by 1`, [TRIGGER, TABLES])).map((row) => row.name)).toEqual(TABLES);
    const reviewed = "where object_name = $1 and schema_name || '.' || table_name = any($2) order by 1,2,3,4";
    const own = await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review ${reviewed}`, [TRIGGER, TABLES]);
    expect(own).toHaveLength(TABLES.length);
    expect(own).toEqual(await sql(`select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface() ${reviewed}`, [TRIGGER, TABLES]));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
  }, 90_000);

  it.each(GUARDS)("$table: nothing of a demo person is added, changed or removed; nobody else meets the guard", ({ table, columns }) => undone(async () => {
    await withoutChecks(table);
    const [first] = columns ?? (await sql("select a.attname as name from pg_attribute a where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped and a.attgenerated='' order by a.attnum limit 1", [table])).map((row) => row.name);
    const seeded = await rowFor(table);
    await client.query("set local session_replication_role = replica");
    expect((await client.query(seeded.text, seeded.values)).rowCount).toBe(1);
    await client.query("set local session_replication_role = origin");
    const [{ at }] = await sql(`select ctid::text as at from ${table} order by ctid desc limit 1`);
    const added = await rowFor(table);
    const WRITES = [[added.text, added.values], [`update ${table} set "${first}" = "${first}" where ctid = $1::tid`, [at]], [`delete from ${table} where ctid = $1::tid`, [at]]];
    const before = await state(table);
    for (const who of Object.values(people)) for (const [text, values] of WRITES) {
      const refused = await as(who.shared, text, values, null);
      expect(refused, `${text.slice(0, 40)} ${refused.message}`).toMatchObject(REFUSED);
    }
    expect(await state(table)).toBe(before);
    for (const caller of ["ordinary", "nobody", "service", "maintenance", "replica"]) for (const [text, values] of WRITES) await undone(async () => {
      if (caller === "maintenance") await setting("union_ground.shared_demo_persona_maintenance", "on");
      if (caller === "replica") await client.query("set local session_replication_role = replica");
      const who = { ordinary: people.member.ordinary, nobody: null, service: null, maintenance: people.member.shared, replica: people.member.shared }[caller];
      const done = await as(who, text, values, caller === "service" ? "service_role" : null);
      expect(done.hint, `${caller} ${text.slice(0, 40)}`).not.toBe(HINT);
      if (caller === "replica") expect(done, done.message).toMatchObject({ ok: true, rowCount: 1 });
    });
  }), 120_000);

  const CALLS = [
    ["a member saves a personal reminder", "member", "select public.save_personal_reminder(null,'Visitor title','Visitor words',now()+interval '2 days','none','America/New_York')", () => []],
    ["a member asks a question", "member", "select public.ask_member_qa_question('Visitor title for all','Visitor words for everybody',$1)", () => [randomUUID()]],
    ["a member suggests a poll question", "member", "select public.submit_weekly_poll_question('Visitor words, is it so?','[\"Yes\",\"No\"]'::jsonb)", () => []],
    ["a Steward opens an appointment schedule", "steward", "select public.set_appointment_schedule('America/New_York',60,0,0,5,true)", () => []],
    ["a Steward saves a private reminder", "steward", "select public.steward_save_private_reminder('Visitor words',current_date+3,null)", () => []],
  ];
  it.each(CALLS)("%s: saved for ordinary people, refused for the demo's own", async (_label, key, text, values) => {
    await undone(async () => {
      const saved = await as(people[key].ordinary, text, values());
      expect(saved, saved.message).toMatchObject({ ok: true });
    });
    const refused = await as(people[key].shared, text, values());
    expect(refused, refused.message).toMatchObject(REFUSED);
    await undone(async () => {
      await client.query(body(inverse));
      const again = await as(people[key].shared, text, values());
      expect(again, again.message).toMatchObject({ ok: true });
    });
  }, 60_000);

  it("a demo person's vote on a question still counts", () => undone(async () => {
    const [{ id }] = await sql("insert into public.member_qa_questions(organization_id,chapter_id,author_user_id,title,body) values($1,$2,$3,'Seeded title for all','Seeded words for everybody') returning id", [org, chapter, people.member.ordinary.id]);
    const voted = await as(people.member.shared, "select public.toggle_member_qa_vote('question',$1,true)", [id]);
    expect(voted, voted.message).toMatchObject({ ok: true });
    expect((await sql("select upvote_count from public.member_qa_questions where id=$1", [id]))[0].upvote_count).toBe(1);
  }), 60_000);

  // The migration's own lock is tried alone: undoing it first would hold the
  // same tables for this whole transaction.
  it.each([["the migration's lock", forward.match(/do \$lock\$[\s\S]*?\$lock\$;/)[0], "row exclusive"], ["the undo", body(inverse), "access share"]])(
    "%s gives up with a code of its own while a table stays busy, and changes nothing", (_name, text, held) => undone(async () => {
      const count = async () => (await sql("select (select count(*) from pg_trigger where tgname=$1 and tgrelid = any($2::text[]::regclass[]))::int as triggers, (select count(*) from private.account_lifecycle_trigger_review where object_name=$1 and schema_name || '.' || table_name = any($2::text[]))::int as reviewed", [TRIGGER, TABLES]))[0];
      const busy = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
      await busy.connect();
      try {
        await busy.query("begin");
        await busy.query(`lock table public.member_appointment_notes in ${held} mode`);
        await client.query("savepoint busy");
        await expect(client.query(text)).rejects.toMatchObject({ code: "UGLK1" });
        await client.query("rollback to savepoint busy");
        expect(await count()).toEqual({ triggers: TABLES.length, reviewed: TABLES.length });
      } finally { await busy.end(); }
    }), 60_000);

  it("restores the predecessor on rollback and refuses again once reapplied", () => undone(async () => {
    const review = () => sql("select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_review order by 1,2,3,4");
    const installed = await review();
    const added = installed.filter((row) => row.object_name === TRIGGER && TABLES.includes(`${row.schema_name}.${row.table_name}`));
    expect(added).toHaveLength(TABLES.length);
    await client.query(body(inverse));
    expect(await review()).toEqual(installed.filter((row) => !added.includes(row)));
    expect(await sql("select * from private.account_lifecycle_referential_action_trigger_issues()")).toEqual([]);
    await client.query(body(forward));
    expect(await review()).toEqual(installed);
    expect(await as(people.member.shared, CALLS[0][2])).toMatchObject(REFUSED);
  }), 180_000);
});
