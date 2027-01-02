// @vitest-environment node
//
// Ledger 1621.
//
// Since ledger 1584 a direct read of organization_onboarding_steps gives
// staff every step only through an organization-wide role, so an admin whose
// admin role is for their chapter alone counted zero when every step was
// switched off, and the Admin desk's launch checklist said no welcome
// checklist was written. public.get_admin_onboarding_step_count() answers
// that count for an organization admin or an admin of the caller's own
// chapter, as a number only.
// Everything runs in one transaction that is rolled back.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { serviceUpdateSection } from "./helpers/service-update-section.js";

const STEM = "task_history_and_service_updates_part1";
const SIG = "public.get_admin_onboarding_step_count()";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("admin onboarding step count (static)", () => {
  let migration = "";
  let body = "";
  beforeAll(() => {
    migration = stripComments(serviceUpdateSection(loadMigrationSql(STEM), "admin_onboarding_and_job_alerts"));
    body = fnBody(migration, SIG);
  });

  it("sorts after 20261211073000, ledger 1584's migration, which it follows", () => {
    expect(findMigrationName(STEM) > "20261211073000").toBe(true);
    expect(findMigrationName("onboarding_steps_member_read_shown_only")).toBe("20261211073000_onboarding_steps_member_read_shown_only.sql");
  });

  it("adds one count read with the Admin desk's admin rule, returning a number only", () => {
    expect(migration).toContain("set local search_path = pg_catalog;");
    expect(body).toContain("CREATE FUNCTION public.get_admin_onboarding_step_count()\n RETURNS integer");
    expect(body).toContain("STABLE SECURITY DEFINER\n SET search_path TO ''");
    expect(body).not.toMatch(/create\s+or\s+replace\s+function/i);
    expect(migration).not.toMatch(/drop\s+function/i);
    expect(body).not.toMatch(/s\.(title|description)/);
    expect(migration).toContain("revoke all on function public.get_admin_onboarding_step_count() from public, anon, service_role;");
    expect(migration).toContain("grant execute on function public.get_admin_onboarding_step_count() to authenticated;");
  });

  it("pins the count read in the database contract", () => {
    const entry = contract.functions.find((row) => row.sig === SIG);
    expect(entry).toMatchObject({ secdef: true, exec: "authenticated" });
    for (const pinned of entry.bodyContains) expect(body, pinned).toContain(pinned);
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/admin-onboarding-step-count-db.test.js");
  });
});

const n = (suffix) => `50901621-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const ID = { orgA: n(1), orgB: n(2), orgAdmin: n(101), chapterAdmin: n(102), steward: n(103), member: n(104), otherAdmin: n(201) };
const SESSION = (id) => `50901621-0000-4000-8000-9${id.slice(-11)}`;
const CHAPTER_A = "admin-step-count-proof-harbor";
const CHAPTER_B = "admin-step-count-proof-inland";
const STEP = { shown: n(5001), off: n(5002), offToo: n(5003), inland: n(5004) };
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("admin onboarding step count on a disposable database", () => {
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
  const count = async (userId) => (await as(userId, "select public.get_admin_onboarding_step_count() n"))[0].n;
  const direct = async (userId) => (await as(userId, "select count(*)::int n from public.organization_onboarding_steps where organization_id = $1", [ID.orgA]))[0].n;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "admin-onboarding-step-count-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const id of [ID.orgAdmin, ID.chapterAdmin, ID.steward, ID.member, ID.otherAdmin]) {
      await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())", [id, `admin-step-count-${id.slice(-3)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [SESSION(id), id]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Admin step count proof', 'totp', 'verified', now(), now())", [id]);
    }
    await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, 'admin-step-count-proof-harbor', 'Fictional Harbor Local', $3), ($2, 'admin-step-count-proof-inland', 'Fictional Inland Local', $4)",
      [ID.orgA, ID.orgB, ID.orgAdmin, ID.otherAdmin]);
    await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, 'Harbor Main', $1, $3, false, 9995), ($2, 'Inland Main', $2, $4, false, 9996)",
      [CHAPTER_A, CHAPTER_B, ID.orgA, ID.orgB]);
    for (const [userId, org, chapter] of [[ID.orgAdmin, ID.orgA, CHAPTER_A], [ID.chapterAdmin, ID.orgA, CHAPTER_A], [ID.steward, ID.orgA, CHAPTER_A], [ID.member, ID.orgA, CHAPTER_A], [ID.otherAdmin, ID.orgB, CHAPTER_B]]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org, userId]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [userId, chapter]);
      await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [userId, chapter]);
    }
    // orgAdmin and otherAdmin hold admin for their whole organization; steward
    // holds steward in Harbor; chapterAdmin holds admin for the Harbor chapter
    // only, with no organization-wide grant.
    await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2), ($1, $3, 'steward', $2), ($4, $5, 'admin', $5)",
      [ID.orgA, ID.orgAdmin, ID.steward, ID.orgB, ID.otherAdmin]);
    await db.query("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'admin', $2)", [ID.chapterAdmin, CHAPTER_A]);
    await db.query("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'admin', $2)", [ID.chapterAdmin, CHAPTER_A]);
    await db.query(`insert into public.organization_onboarding_steps(id, organization_id, title, description, position, active)
      values ($1, $5, 'Welcome', 'Shown step', 10, true), ($2, $5, 'Retired', 'Switched-off step', 20, false),
             ($3, $5, 'Retired too', 'Switched-off step', 30, false), ($4, $6, 'Inland welcome', 'Other organization', 10, true)`,
      [STEP.shown, STEP.off, STEP.offToo, STEP.inland, ID.orgA, ID.orgB]);
  }, 60_000);
  beforeEach(async () => { await db.query("savepoint proof_case"); });
  afterEach(async () => { await db.query("rollback to savepoint proof_case"); });
  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("counts every step of the organization, switched on or off, for an organization admin", async () => {
    expect(await count(ID.orgAdmin)).toBe(3);
  });

  it("gives a chapter-scoped admin the same count the direct read hides from them", async () => {
    expect(await direct(ID.chapterAdmin)).toBe(1);
    expect(await count(ID.chapterAdmin)).toBe(3);
    await db.query("update public.organization_onboarding_steps set active = false where id = $1", [STEP.shown]);
    expect(await direct(ID.chapterAdmin)).toBe(0);
    expect(await count(ID.chapterAdmin)).toBe(3);
  });

  it("refuses a steward and a member with 42501", async () => {
    await expect(count(ID.steward)).rejects.toMatchObject({ code: "42501" });
    await expect(count(ID.member)).rejects.toMatchObject({ code: "42501" });
  });

  it("refuses a chapter-scoped admin whose chapter role is withdrawn", async () => {
    await db.query("delete from public.member_role_chapters where user_id = $1", [ID.chapterAdmin]);
    await db.query("delete from public.member_roles where user_id = $1", [ID.chapterAdmin]);
    await expect(count(ID.chapterAdmin)).rejects.toMatchObject({ code: "42501" });
  });

  it("counts only the caller's own organization", async () => {
    expect(await count(ID.otherAdmin)).toBe(1);
  });

  it("answers zero for an organization with no steps", async () => {
    await db.query("delete from public.organization_onboarding_steps where organization_id = $1", [ID.orgA]);
    expect(await count(ID.orgAdmin)).toBe(0);
  });

  it("can be run by signed-in callers only, with the hosted service_role default revoked", async () => {
    const grants = async () => (await db.query(`select has_function_privilege('anon', $1, 'execute') anon,
      has_function_privilege('authenticated', $1, 'execute') authenticated,
      has_function_privilege('service_role', $1, 'execute') service_role`, [SIG])).rows[0];
    expect(await grants()).toEqual({ anon: false, authenticated: true, service_role: false });
    // Hosted databases grant new public functions to service_role by default;
    // grant it here first so the migration's own revoke is what the check sees.
    await db.query(`grant execute on function ${SIG} to service_role`);
    expect((await grants()).service_role).toBe(true);
    await db.query(`revoke all on function ${SIG} from public, anon, service_role`);
    expect(await grants()).toEqual({ anon: false, authenticated: true, service_role: false });
  });
});
