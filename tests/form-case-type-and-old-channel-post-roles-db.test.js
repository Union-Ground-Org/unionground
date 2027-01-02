// @vitest-environment node
//
// Two repairs in one file (*_counted_chapter_form_case_type_and_regional_notice.sql), beside the
// Advisor reads of #16328 and the regional notices of #15889, which have their own tests:
//   #16426: a case opened from a form takes the organization's own type
//     'Grievance' before 'Other', so the procedure set for it applies.
//   #16428: the undo of a role in another chapter does not make an old channel
//     post a staff post. Its cases are with the other old posts, in
//     tests/channel-post-removal-and-reports-db.test.js.
//
// Offline: the undo carries the definitions of Main, and the file changes nothing
// but the two bodies. Live (disposable loopback only): the behavior, and undo and
// second apply.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, laterMigrationsNaming, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const STEM = "counted_chapter_form_case_type_and_regional_notice";
const MIGRATION = loadMigrationSql(STEM);
const ROLLBACK = readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8");
const FUNCTIONS = {
  "public.open_form_as_case": "case_assignment_notices",
  "private.channel_post_written_as_staff": "channel_posts_removed_reported_and_posting_rules",
};
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const body = (sql, name) => /as \$function\$([\s\S]*?)\$function\$/i.exec(fnBody(sql, name))[1];

describe("form case type and old channel post roles (offline)", () => {
  it.each(Object.entries(FUNCTIONS))("puts %s back exactly as Main has it", (name, stem) => {
    expect(body(ROLLBACK, name)).toBe(body(loadMigrationSql(stem), name));
    expect(body(MIGRATION, name)).not.toBe(body(ROLLBACK, name));
  });

  it("replaces seven bodies and nothing else, in both directions", () => {
    for (const sql of [MIGRATION, ROLLBACK].map(stripComments)) {
      expect(sql.match(/create or replace function/gi)).toHaveLength(7);
      expect(sql).not.toMatch(/\b(?:alter (?:table|function)|create (?:table|policy|trigger|constraint trigger|index|unique index)|drop |grant |revoke |comment on)/i);
      expect(sql).toContain("set local lock_timeout = '5s';");
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await client.connect();
  return client;
};
const claims = (user) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" });

async function person(db, org, chapter, name, roles = []) {
  const user = { id: randomUUID(), session: randomUUID() };
  await db.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
  await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
  await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
  await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user.id]);
  await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
  await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapter, `Fictional ${name}`]);
  for (const role of roles) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
  }
  return user;
}
async function union(db, order) {
  const org = randomUUID(), chapter = `form-type-${org}`;
  await db.query("insert into public.organizations(id,slug,name,kind) values ($1::uuid,$1::text,'Fictional Alder Union','union')", [org]);
  await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Alder',$1,$2,$3)", [chapter, org, order]);
  return { org, chapter };
}

live("the file for the form case type and the old channel posts", () => {
  let db;
  beforeAll(async () => { db = await connect("form-case-type-undo-proof"); await db.query("begin"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("comes off and goes on again: the undo and a second apply leave the schema as it was", async () => {
    // By the names of all functions of the file: a schema-wide statement in a later file replaces none of them.
    const names = [...ROLLBACK.matchAll(/^create or replace function ([\w.]+)\(/gimu)].map(([, name]) => name);
    expect(names).toHaveLength(7);
    const later = laterMigrationsNaming(findMigrationName(STEM), names);
    if (later.some((entry) => entry.hits.some((hit) => names.includes(hit)))) {
      await expect(db.query(inTransaction(ROLLBACK))).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const receipts = async () => (await db.query("select count(*)::int n from private.account_lifecycle_referential_action_trigger_issues()")).rows[0].n;
    const after = await schemaDigest(db);
    expect(await receipts()).toBe(0);
    await db.query(inTransaction(ROLLBACK));
    const undone = await schemaDigest(db);
    expect(Object.keys(after).filter((kind) => undone[kind] !== after[kind])).toEqual(["functions"]);
    expect(await receipts()).toBe(0);
    await db.query(inTransaction(MIGRATION));
    expect(await schemaDigest(db)).toEqual(after);
    expect(await receipts()).toBe(0);
  }, 60000);
});

live("the type of a case opened from a form (#16426)", () => {
  let db, w;
  beforeAll(async () => { db = await connect("form-case-type-proof"); });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await db.query("begin");
    w = await union(db, 98426);
    await db.query(OPEN_STEWARD_READING_SQL, [[w.org]]);
    w.steward = await person(db, w.org, w.chapter, "Steward", ["steward"]);
    w.coordinator = await person(db, w.org, w.chapter, "Coordinator", ["coordinator"]);
    // Only an organization-wide role saves a procedure for every chapter.
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'coordinator')", [w.org, w.coordinator.id]);
    w.member = await person(db, w.org, w.chapter, "Member");
  });
  afterEach(async () => { await db.query("rollback"); });

  const as = async (user, text, values) => {
    await db.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
    await db.query("set local role authenticated");
    const { rows } = await db.query(text, values);
    await db.query("reset role");
    return Object.values(rows[0])[0];
  };
  const type = (key, active) => db.query(
    "insert into public.organization_case_types(organization_id,type_key,label_en,label_es,active) values ($1,$2,$2,$2,$3) on conflict (organization_id,type_key) do update set active=excluded.active", [w.org, key, active]);
  async function openedCase() {
    const form = randomUUID();
    await db.query("insert into public.member_forms(id,user_id,template_key,status,answers,organization_id) values ($1,$2,'grievance','approved',$3,$4)",
      [form, w.member.id, JSON.stringify({ summary: "Overtime denied", articles: "Art. 12" }), w.org]);
    const id = await as(w.steward, "select public.open_form_as_case($1)", [form]);
    return (await db.query(`select id, case_type, private.casework_resolve_procedure(organization_id, chapter_id, case_type) as procedure
      from public.member_cases where id=$1`, [id])).rows[0];
  }

  it("is the organization's active 'Grievance', and the procedure set for it applies with its deadline", async () => {
    await type("Grievance", true);
    const none = { kind: "none", count: 0, from: "step_entry" };
    const saved = await as(w.coordinator, "select public.casework_save_procedure(null, null, 'Grievance', 'Grievance procedure', $1::jsonb, null)", [JSON.stringify([
      { key: "Intake", label: "Intake", deadline_rule: none },
      { key: "Step 1", label: "Step 1", deadline_rule: { kind: "calendar_days", count: 10, from: "step_entry" } },
      { key: "Closed", label: "Closed", deadline_rule: none, terminal: true },
    ])]);
    const opened = await openedCase();
    expect(opened).toMatchObject({ case_type: "Grievance", procedure: saved.id });
    await as(w.coordinator, "select (public.casework_advance_step($1, 'Intake', 'Step 1', 'Filed step 1', $2)).to_step", [opened.id, randomUUID()]);
    expect((await db.query("select status, due_at is not null as due from public.casework_deadlines where case_id=$1", [opened.id])).rows).toEqual([{ status: "active", due: true }]);
  });

  it("is 'Other' when the organization has no 'Grievance' or retired it", async () => {
    expect((await openedCase()).case_type).toBe("Other");
    await type("Grievance", false);
    expect((await openedCase()).case_type).toBe("Other");
  });

  it("is the first active type by name when both are retired, and never one of the two that stay closed", async () => {
    await type("Grievance", false); await type("Other", false);
    await type("Account shut off", true); await type("Legal threat", true);
    const { rows: [first] } = await db.query("select type_key from public.organization_case_types where organization_id=$1 and active and type_key not in ('Account shut off','Legal threat') order by type_key limit 1", [w.org]);
    expect((await openedCase()).case_type).toBe(first.type_key);
  });
});
