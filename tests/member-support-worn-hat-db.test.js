// @vitest-environment node
//
// BUG-UG-MEMBER-SUPPORT-MEMBER-HAT-SHOWS-EVERYONES-RECORDS-20261210 (#13791)
//
// public.get_member_support_workspace() decides staff from a HELD staff role,
// so a steward working as Member received every member's accommodation
// requests, HR contacts, mentorship pairs, alerted checklists, the onboarding
// roster and the mentorship directory. get_member_support_workspace(p_selected_hat)
// sends them only to a worn member-support staff hat the caller holds.
// Everything runs in one transaction that is rolled back.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const STEM = "member_support_workspace_worn_hat";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const WORN = "public.get_member_support_workspace(p_selected_hat text)";
const LEGACY = "public.get_member_support_workspace()";

describe("member support read follows the worn hat (static)", () => {
  let migration = "";
  beforeAll(() => { migration = stripComments(loadMigrationSql(STEM)); });

  it("sorts after 20261210113600, the newest migration when it was written, and adds the worn-hat read without touching the zero-argument read", () => {
    expect(findMigrationName(STEM) > "20261210113600").toBe(true);
    expect(migration).toContain("set local search_path = pg_catalog;");
    expect(migration).toContain("CREATE FUNCTION public.get_member_support_workspace(p_selected_hat text)");
    expect(migration).not.toMatch(/create\s+or\s+replace\s+function\s+public\.get_member_support_workspace\s*\(\s*\)/i);
    expect(migration).not.toMatch(/drop\s+function/i);
    // The zero-argument read is not replaced, so no hash of it is checked;
    // the projection comparison below pins the copied body instead.
    expect(migration).toContain("'public.get_member_support_workspace() is missing'");
    expect(findMigrationName("selected_chapter_own_organization_only")).toBe("20261113112000_selected_chapter_own_organization_only.sql");
    expect(migration).toContain("revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;");
    expect(migration).toContain("grant execute on function public.get_member_support_workspace(text) to authenticated;");
  });

  it("keeps every field of the zero-argument read and changes only how staff is decided", () => {
    const body = (text, start) => {
      const from = text.indexOf(start);
      return text.slice(from, text.indexOf("$function$;", from));
    };
    const previous = body(stripComments(loadMigrationSql("selected_chapter_own_organization_only")), "CREATE OR REPLACE FUNCTION public.get_member_support_workspace()");
    const next = body(migration, "CREATE FUNCTION public.get_member_support_workspace(p_selected_hat text)");
    const projection = (text) => text.slice(text.indexOf("return pg_catalog.jsonb_build_object("));
    // #13808 adds one field after hrDirectory; everything else is the same text.
    // Its two comment lines strip to blank lines, so the comparison drops them.
    const hidden = "    'hrDirectoryHidden', staff and exists (\n      select 1 from public.organization_hr_directory d\n      where d.organization_id = org and not d.enabled\n    ),\n";
    const tidy = (text) => text.replace(/\n[ \t]*(?=\n)/g, "");
    expect(projection(next)).toContain(hidden);
    expect(tidy(projection(next).replace(hidden, ""))).toBe(tidy(projection(previous)));
    expect(next).toContain("staff boolean := p_selected_hat <> 'member'\n    and private.has_organization_role(org, array[p_selected_hat]);");
    expect(next).not.toContain("member_support_is_staff");
  });

  it("lets a member read the HR contact row only while it is shown (#13808)", () => {
    expect(migration).toMatch(/alter policy organization_hr_directory_member_read on public\.organization_hr_directory\s+using \(\s+private\.is_organization_member\(organization_id\)\s+and \(enabled or private\.has_organization_role\(organization_id, array\['steward', 'coordinator', 'advisor', 'admin', 'vp'\]\)\)\s+\);/);
    expect(migration).toContain("'unreviewed predecessor: policy organization_hr_directory_member_read'");
  });

  it("pins the worn-hat read in the database contract and keeps the zero-argument entry", () => {
    const entry = contract.functions.find((row) => row.sig === WORN);
    expect(entry).toMatchObject({ secdef: true, exec: "authenticated" });
    const latest = stripComments(loadMigrationSql("open_emergency_alert_stays_with_its_union_stewards"));
    for (const pinned of entry.bodyContains) expect(latest, pinned).toContain(pinned);
    expect(contract.functions.some((row) => row.sig === LEGACY)).toBe(true);
  });

  it("is registered in the required database proof lane", () => {
    expect(PROOF_FILES).toContain("tests/member-support-worn-hat-db.test.js");
  });
});

const n = (suffix) => `50913791-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const ID = { orgA: n(1), orgB: n(2), staffA: n(101), memberA: n(102), otherA: n(103), staffB: n(201) };
const SESSION = (id) => `50913791-0000-4000-8000-9${id.slice(-11)}`;
const CHAPTER_A = "worn-hat-proof-harbor";
const CHAPTER_B = "worn-hat-proof-inland";
const ROW = {
  memberRequest: n(1001), staffRequest: n(1002),
  memberContact: n(2001), staffContact: n(2002),
  memberChecklist: n(3001),
  staffPair: n(4001), othersPair: n(4002),
  activeStep: n(5001), retiredStep: n(5002),
  memberPlan: n(6001),
};
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member support read follows the worn hat on a disposable database", () => {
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
  const read = async (userId, hat) => (await as(userId, "select public.get_member_support_workspace($1::text) v", [hat]))[0].v;
  const legacy = async (userId) => (await as(userId, "select public.get_member_support_workspace() v"))[0].v;
  const ids = (rows) => rows.map((row) => row.id).sort();

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "member-support-worn-hat-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const id of [ID.staffA, ID.memberA, ID.otherA, ID.staffB]) {
      await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())", [id, `worn-hat-${id.slice(-3)}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [SESSION(id), id]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Worn hat proof', 'totp', 'verified', now(), now())", [id]);
    }
    await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, 'worn-hat-proof-harbor', 'Fictional Harbor Local', $3), ($2, 'worn-hat-proof-inland', 'Fictional Inland Local', $4)",
      [ID.orgA, ID.orgB, ID.staffA, ID.staffB]);
    await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, 'Harbor Main', $1, $3, false, 9991), ($2, 'Inland Main', $2, $4, false, 9992)",
      [CHAPTER_A, CHAPTER_B, ID.orgA, ID.orgB]);
    for (const [userId, org, chapter] of [[ID.staffA, ID.orgA, CHAPTER_A], [ID.memberA, ID.orgA, CHAPTER_A], [ID.otherA, ID.orgA, CHAPTER_A], [ID.staffB, ID.orgB, CHAPTER_B]]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org, userId]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [userId, chapter]);
      await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [userId, chapter]);
    }
    // staffA holds admin and steward in Harbor; staffB holds steward in Inland.
    await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2), ($1, $2, 'steward', $2), ($3, $4, 'steward', $4)",
      [ID.orgA, ID.staffA, ID.orgB, ID.staffB]);
    await migrateLegacyStewardFixtures(db);
    // The rows a staff desk sees: the member's and staffA's own.
    // The description is a sealed field: it is written only with an envelope,
    // through the audited maintenance channel, as non-interference-db.test.js
    // seeds its accommodation request. Both settings are cleared again after.
    for (const [id, owner, type] of [[ROW.memberRequest, ID.memberA, "schedule"], [ROW.staffRequest, ID.staffA, "equipment"]]) {
      const envelope = { organization: ID.orgA, record: id, field: "description", purpose: "member_accommodation_requests",
        schema: "1", payload: { ciphertext: "fixture" }, wrappedKey: { kid: "fixture" }, keyVersion: "fixture-1", dataVersion: id };
      await db.query("select set_config('app.sensitive_maintenance','on',true), set_config('app.sensitive_envelopes',$1,true)", [JSON.stringify({ description: envelope })]);
      try {
        await db.query(`insert into public.member_accommodation_requests(id, organization_id, member_user_id, request_type, description)
          values ($1, $2, $3, $4, '[encrypted]')`, [id, ID.orgA, owner, type]);
      } finally {
        await db.query("select set_config('app.sensitive_maintenance','',true), set_config('app.sensitive_envelopes','',true)");
      }
    }
    await db.query(`insert into public.member_hr_contacts(id, organization_id, member_user_id, channel, purpose, disposition, occurred_at)
      values ($1, $3, $4, 'phone', 'Member contact', 'planned', now()), ($2, $3, $5, 'email', 'Staff own contact', 'planned', now())`,
    [ROW.memberContact, ROW.staffContact, ID.orgA, ID.memberA, ID.staffA]);
    await db.query(`insert into public.member_emergency_checklists(id, organization_id, member_user_id, scenario, status, alerted_at)
      values ($1, $2, $3, 'unsafe_work', 'alerted', now())`, [ROW.memberChecklist, ID.orgA, ID.memberA]);
    await db.query(`insert into public.member_mentorship_pairs(id, organization_id, mentor_user_id, mentee_user_id)
      values ($1, $3, $4, $5), ($2, $3, $6, $5)`, [ROW.staffPair, ROW.othersPair, ID.orgA, ID.staffA, ID.memberA, ID.otherA]);
    await db.query(`insert into public.organization_onboarding_steps(id, organization_id, title, position, active)
      values ($1, $3, 'Welcome', 10, true), ($2, $3, 'Retired', 20, false)`, [ROW.activeStep, ROW.retiredStep, ID.orgA]);
    await db.query(`insert into public.member_onboarding_plans(id, organization_id, member_user_id)
      values ($1, $2, $3)`, [ROW.memberPlan, ID.orgA, ID.memberA]);
    await db.query(`insert into public.organization_hr_directory(organization_id, name, notes, enabled, updated_by)
      values ($1, 'Harbor People Office', 'Private routing note', true, $2)`, [ID.orgA, ID.staffA]);
  }, 60_000);
  beforeEach(async () => { await db.query("savepoint proof_case"); });
  afterEach(async () => { await db.query("rollback to savepoint proof_case"); });
  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("gives a staff holder wearing the member hat only their own rows", async () => {
    const workspace = await read(ID.staffA, "member");
    expect(workspace.staff).toBe(false);
    expect(ids(workspace.accommodations)).toEqual([ROW.staffRequest]);
    expect(workspace.accommodationSummary).toMatchObject({ total: 1, open: 1 });
    expect(ids(workspace.hrContacts)).toEqual([ROW.staffContact]);
    expect(workspace.emergencyChecklists).toEqual([]);
    expect(ids(workspace.mentorshipPairs)).toEqual([ROW.staffPair]);
    expect(ids(workspace.onboardingProgram)).toEqual([ROW.activeStep]);
    expect(workspace.onboardingRoster).toEqual([]);
    expect(workspace.mentorshipDirectory).toEqual([]);
    for (const text of [ROW.memberRequest, ROW.memberContact, "Member contact", ROW.memberChecklist, ROW.othersPair, ROW.memberPlan, ROW.retiredStep]) {
      expect(JSON.stringify(workspace)).not.toContain(text);
    }
  });

  it("keeps Member history but withholds copy eligibility for an unheld staff hat", async () => {
    const withoutCopy = (workspace) => {
      expect(workspace.memberCopyAvailable).toBe(true);
      const ordinary = { ...workspace };
      for (const field of ["memberCopyAvailable", "memberDisplayName", "memberUserId", "organizationName"]) {
        delete ordinary[field];
      }
      ordinary.hrContacts = ordinary.hrContacts.map((contact) => ({ ...contact, writtenByMe: false }));
      return ordinary;
    };
    const unheld = await read(ID.staffA, "coordinator");
    expect(unheld).toEqual(withoutCopy(await read(ID.staffA, "member")));
    const member = await read(ID.memberA, "steward");
    expect(member.staff).toBe(false);
    expect(ids(member.accommodations)).toEqual([ROW.memberRequest]);
    expect(ids(member.hrContacts)).toEqual([ROW.memberContact]);
    expect(ids(member.emergencyChecklists)).toEqual([ROW.memberChecklist]);
    expect(ids(member.mentorshipPairs)).toEqual([ROW.staffPair, ROW.othersPair].sort());
    expect(member.onboardingRoster).toEqual([]);
    expect(member.mentorshipDirectory).toEqual([]);
    expect(member).toEqual(withoutCopy(await read(ID.memberA, "member")));
  });

  it("gives a worn covering-steward hat detail and a higher staff hat totals (#13841)", async () => {
    for (const hat of ["steward", "admin"]) {
      const workspace = await read(ID.staffA, hat);
      expect(workspace.staff).toBe(true);
      expect(ids(workspace.accommodations)).toEqual(hat === "steward" ? [ROW.memberRequest, ROW.staffRequest].sort() : []);
      expect(ids(workspace.hrContacts)).toEqual(hat === "steward" ? [ROW.memberContact, ROW.staffContact].sort() : []);
      expect(ids(workspace.emergencyChecklists)).toEqual(hat === "steward" ? [ROW.memberChecklist] : []);
      expect(ids(workspace.mentorshipPairs)).toEqual(hat === "steward" ? [ROW.staffPair, ROW.othersPair].sort() : []);
      expect(ids(workspace.onboardingProgram)).toEqual([ROW.activeStep, ROW.retiredStep].sort());
      expect(ids(workspace.onboardingRoster)).toEqual([ROW.memberPlan]);
      expect(workspace.mentorshipDirectory.map((row) => row.userId).sort()).toEqual([ID.staffA, ID.memberA, ID.otherA].sort());
    }
  });

  it("keeps the zero-argument read owner-only for app builds that send no hat (#13841)", async () => {
    const workspace = await legacy(ID.staffA);
    expect(ids(workspace.accommodations)).toEqual([ROW.staffRequest]);
    expect(workspace.staff).toBe(false);
    expect((await legacy(ID.memberA)).staff).toBe(false);
  });

  it("never gives another organization's staff a row of this one", async () => {
    const foreign = await read(ID.staffB, "steward");
    expect(foreign.staff).toBe(true);
    for (const rows of [foreign.accommodations, foreign.hrContacts, foreign.emergencyChecklists, foreign.mentorshipPairs, foreign.onboardingRoster]) {
      expect(rows).toEqual([]);
    }
    expect(JSON.stringify(foreign)).not.toContain(ID.memberA);
  });

  // #13808: the table's own read rule follows "Show to members".
  it("lets a member read the HR contact directly only while it is shown, and staff always", async () => {
    const direct = async (userId) => as(userId, "select organization_id, notes from public.organization_hr_directory where organization_id = $1", [ID.orgA]);
    expect(await direct(ID.memberA)).toEqual([{ organization_id: ID.orgA, notes: "Private routing note" }]);
    expect((await read(ID.memberA, "member")).hrDirectory).toMatchObject({ name: "Harbor People Office" });
    await db.query("update public.organization_hr_directory set enabled = false where organization_id = $1", [ID.orgA]);
    expect(await direct(ID.memberA)).toEqual([]);
    expect(await direct(ID.otherA)).toEqual([]);
    expect(await direct(ID.staffA)).toHaveLength(1);
    expect(await direct(ID.staffB)).toEqual([]);
    const member = await read(ID.memberA, "member");
    expect(member.hrDirectory).toBeNull();
    expect(member.hrDirectoryHidden).toBe(false);
    expect((await read(ID.staffA, "member")).hrDirectoryHidden).toBe(false);
    const staff = await read(ID.staffA, "steward");
    expect(staff.hrDirectory).toBeNull();
    expect(staff.hrDirectoryHidden).toBe(true);
  });

  it("says nothing is hidden while the HR contact is shown or missing", async () => {
    expect((await read(ID.staffA, "steward")).hrDirectoryHidden).toBe(false);
    await db.query("delete from public.organization_hr_directory where organization_id = $1", [ID.orgA]);
    expect((await read(ID.staffA, "steward")).hrDirectoryHidden).toBe(false);
  });

  it("refuses a hat the read does not know, and refuses anonymous callers", async () => {
    for (const hat of ["president", "", null, "Member"]) {
      await expect(as(ID.staffA, "select public.get_member_support_workspace($1::text)", [hat])).rejects.toMatchObject({ code: "22023" });
    }
    // Hosted databases grant new public functions to service_role by default;
    // grant it here first so the migration's own revoke is what the check sees.
    const grants = async () => (await db.query(`select has_function_privilege('anon', 'public.get_member_support_workspace(text)', 'execute') anon,
      has_function_privilege('authenticated', 'public.get_member_support_workspace(text)', 'execute') authenticated,
      has_function_privilege('service_role', 'public.get_member_support_workspace(text)', 'execute') service_role`)).rows[0];
    expect(await grants()).toEqual({ anon: false, authenticated: true, service_role: false });
    const revoke = loadMigrationSql(STEM).match(/revoke all on function public\.get_member_support_workspace\(text\) from [^;]+;/)[0];
    await db.query("grant execute on function public.get_member_support_workspace(text) to service_role");
    expect((await grants()).service_role).toBe(true);
    await db.query(revoke);
    expect(await grants()).toEqual({ anon: false, authenticated: true, service_role: false });
  });
});
