// @vitest-environment node
//
// Tooling ledger 1584 (found in #13808's pattern search).
//
// organization_onboarding_steps_member_read let any member select every
// onboarding step straight from the table, switched-off steps included, while
// the member support read and the onboarding guide show a member only the
// steps that are on. A member now reads a step only while it is on; staff who
// hold a member-support role still read every step.
// Everything runs in one transaction that is rolled back.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "onboarding_steps_member_read_shown_only";
const POLICY = "organization_onboarding_steps_member_read";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("onboarding steps: members read only steps that are on (static)", () => {
  let migration = "";
  beforeAll(() => { migration = stripComments(loadMigrationSql(STEM)); });

  it("sorts after 20261210120300, the newest migration when it was written", () => {
    expect(findMigrationName(STEM) > "20261210120300").toBe(true);
  });

  it("narrows the member read to steps that are on, with staff reading every step", () => {
    expect(migration).toContain("set local search_path = pg_catalog;");
    expect(migration).toMatch(/alter policy organization_onboarding_steps_member_read on public\.organization_onboarding_steps\s+using \(\s+private\.is_organization_member\(organization_id\)\s+and \(active or private\.has_organization_role\(organization_id, array\['steward', 'coordinator', 'advisor', 'admin', 'vp'\]\)\)\s+\);/);
    expect(migration).toContain("'unreviewed predecessor: policy organization_onboarding_steps_member_read'");
    expect(migration).not.toMatch(/create\s+(or\s+replace\s+)?function/i);
    expect(migration).not.toMatch(/drop\s+policy/i);
  });

  it("pins the narrowed policy in the database contract", () => {
    const entry = contract.policies.find((row) => row.table === "organization_onboarding_steps" && row.name === POLICY);
    expect(entry).toMatchObject({ cmd: "r", roles: "authenticated" });
    expect(entry.qualContains).toContain("private.is_organization_member(organization_id)");
    expect(entry.qualContains).toContain("(active OR private.has_organization_role(organization_id");
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/onboarding-steps-member-read-db.test.js");
  });
});

const n = (suffix) => `50901584-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const ID = { orgA: n(1), orgB: n(2), staffA: n(101), memberA: n(102), otherA: n(103), staffB: n(201) };
const SESSION = (id) => `50901584-0000-4000-8000-9${id.slice(-11)}`;
const CHAPTER_A = "onboarding-read-proof-harbor";
const CHAPTER_B = "onboarding-read-proof-inland";
const STEP = { shown: n(5001), off: n(5002), inland: n(5003) };
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("onboarding steps: members read only steps that are on, on a disposable database", () => {
  let db;

  async function as(userId, sql, values = []) {
    await db.query("savepoint as_user");
    try {
      const claims = { sub: userId, role: "authenticated", session_id: SESSION(userId), aal: "aal2" };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
      const rows = (await db.query(sql, values)).rows;
      await db.query("reset role");
      await db.query("release savepoint as_user");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint as_user");
      await db.query("reset role");
      throw error;
    }
  }
  const steps = async (userId) => (await as(userId, "select id from public.organization_onboarding_steps where id = any($1::uuid[]) order by id", [Object.values(STEP)])).map((row) => row.id);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "onboarding-steps-member-read-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const id of [ID.staffA, ID.memberA, ID.otherA, ID.staffB]) {
      await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())", [id, `onboarding-read-${id.slice(-3)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [SESSION(id), id]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Onboarding read proof', 'totp', 'verified', now(), now())", [id]);
    }
    await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, 'onboarding-read-proof-harbor', 'Fictional Harbor Local', $3), ($2, 'onboarding-read-proof-inland', 'Fictional Inland Local', $4)",
      [ID.orgA, ID.orgB, ID.staffA, ID.staffB]);
    await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, 'Harbor Main', $1, $3, false, 9993), ($2, 'Inland Main', $2, $4, false, 9994)",
      [CHAPTER_A, CHAPTER_B, ID.orgA, ID.orgB]);
    for (const [userId, org, chapter] of [[ID.staffA, ID.orgA, CHAPTER_A], [ID.memberA, ID.orgA, CHAPTER_A], [ID.otherA, ID.orgA, CHAPTER_A], [ID.staffB, ID.orgB, CHAPTER_B]]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org, userId]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [userId, chapter]);
      await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [userId, chapter]);
    }
    // staffA holds steward in Harbor; staffB holds admin in Inland only.
    await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'steward', $2), ($3, $4, 'admin', $4)",
      [ID.orgA, ID.staffA, ID.orgB, ID.staffB]);
    await db.query(`insert into public.organization_onboarding_steps(id, organization_id, title, description, position, active)
      values ($1, $4, 'Welcome', 'Shown step', 10, true), ($2, $4, 'Retired', 'Switched-off step text', 20, false),
             ($3, $5, 'Inland welcome', 'Other organization', 10, true)`,
      [STEP.shown, STEP.off, STEP.inland, ID.orgA, ID.orgB]);
  }, 60_000);
  beforeEach(async () => { await db.query("savepoint proof_case"); });
  afterEach(async () => { await db.query("rollback to savepoint proof_case"); });
  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("gives a member only the steps that are on, never a switched-off step's text", async () => {
    expect(await steps(ID.memberA)).toEqual([STEP.shown]);
    expect(await steps(ID.otherA)).toEqual([STEP.shown]);
    const text = await as(ID.memberA, "select title, description from public.organization_onboarding_steps where id = $1", [STEP.off]);
    expect(text).toEqual([]);
  });

  it("gives staff holding a member-support role every step of their organization", async () => {
    expect(await steps(ID.staffA)).toEqual([STEP.shown, STEP.off].sort());
  });

  it("follows the switch both ways for a member", async () => {
    await db.query("update public.organization_onboarding_steps set active = false where id = $1", [STEP.shown]);
    expect(await steps(ID.memberA)).toEqual([]);
    await db.query("update public.organization_onboarding_steps set active = true where id = $1", [STEP.off]);
    expect(await steps(ID.memberA)).toEqual([STEP.off]);
    expect(await steps(ID.staffA)).toEqual([STEP.shown, STEP.off].sort());
  });

  it("never gives another organization's staff or members a step of this one", async () => {
    expect(await steps(ID.staffB)).toEqual([STEP.inland]);
    expect(await steps(ID.memberA)).not.toContain(STEP.inland);
  });

  it("counts for a member only the steps that are on, as the admin desk's head count reads", async () => {
    const count = async (userId) => (await as(userId, "select count(*)::int n from public.organization_onboarding_steps where organization_id = $1", [ID.orgA]))[0].n;
    expect(await count(ID.memberA)).toBe(1);
    expect(await count(ID.staffA)).toBe(2);
  });

  it("leaves the policy as the migration wrote it", async () => {
    const policy = (await db.query("select qual from pg_policies where schemaname = 'public' and tablename = 'organization_onboarding_steps' and policyname = $1", [POLICY])).rows[0];
    expect(policy.qual).toContain("private.is_organization_member(organization_id)");
    expect(policy.qual).toContain("(active OR private.has_organization_role(organization_id");
  });
});
