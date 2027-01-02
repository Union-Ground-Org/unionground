// @vitest-environment node
//
// BUG-UG-SECOND-ADMIN-APPROVER-CANNOT-RUN-HIGHER-RANKED-MFA-RESET-20261221
//
// (follow-up list #15219, from the gate of #15224, record #15208)
//
// 1. A second Admin approves a reset of another Admin's two-step sign-in only
//    where they could run it: never when the target outranks them in the
//    organization (equal rank is unchanged), so a request only such an Admin
//    could approve is refused with "no-approver" instead of waiting forever.
// 2. authorize_mfa_reset and begin_mfa_reset refuse a target who is also an
//    active member of another organization, as sign-in recovery and password
//    reissue already do. Every refusal has a control that must still succeed,
//    so a check that refuses everything cannot pass. All rows are fictional
//    and every case rolls back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";

const MIGRATION = "mfa_reset_approver_rank_and_other_organization_guard";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

const REACH = "private.admin_approval_reach(p_user uuid, p_org uuid, p_kind text, p_chapter text, p_target uuid)";
const AUTHORIZE = "public.authorize_mfa_reset(p_user_id uuid)";
const BEGIN = "public.begin_mfa_reset(p_user_id uuid)";
const OTHER_ORG = "other.organization_id is distinct from private.current_mobile_staff_organization()";
const RANK_CHECK = "private.admin_recovery_reaches(caller, p_user_id, private.current_mobile_staff_organization())";
const REACH_RANK = "private.admin_recovery_reaches(p_user, p_target, p_org)";

function latestFunction(signature) {
  const migration = [...migrationFiles()].reverse().find(({ sql: text }) => (
    stripComments(text).toLowerCase().includes(`function ${signature.toLowerCase()}`)
  ));
  expect(migration, `missing migration for ${signature}`).toBeTruthy();
  return stripComments(fnBody(migration.sql, signature));
}

describe("MFA reset approver rank and other-organization guard (static)", () => {
  it("re-emits the three routines with the new checks in place", () => {
    expect(findMigrationName(MIGRATION)).toMatch(/^\d{14}_mfa_reset_approver_rank_and_other_organization_guard\.sql$/);
    const sql = stripComments(loadMigrationSql(MIGRATION));
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    for (const name of ["private.admin_approval_reach", "public.authorize_mfa_reset", "public.begin_mfa_reset"]) {
      expect(sql).toContain(`raise exception 'unreviewed predecessor: ${name}'`);
    }

    const reach = latestFunction(REACH);
    const arm = reach.slice(reach.indexOf("when 'reset_admin_mfa'"), reach.indexOf("else false"));
    expect(arm).toContain(REACH_RANK);
    expect(arm).toContain("other.organization_id is distinct from p_org");
    // The other arms keep their reach.
    expect(reach).toContain("when 'grant_chapter_admin' then (select yes from org_admin) or exists (select 1 from chapter_admin where id = p_chapter)");

    const authorize = latestFunction(AUTHORIZE);
    expect(authorize.indexOf("'unknown member'")).toBeLessThan(authorize.indexOf(OTHER_ORG));
    expect(authorize.indexOf(OTHER_ORG)).toBeLessThan(authorize.indexOf(RANK_CHECK));

    const begin = latestFunction(BEGIN);
    expect(begin.indexOf("for key share of p")).toBeLessThan(begin.indexOf(OTHER_ORG));
    expect(begin.indexOf(OTHER_ORG)).toBeLessThan(begin.indexOf(RANK_CHECK));
    expect(begin.indexOf(OTHER_ORG)).toBeLessThan(begin.indexOf("insert into private.member_mfa_reset_boundaries"));
  });

  it("pins the new checks in the database contract", () => {
    const pins = { [REACH]: REACH_RANK, [AUTHORIZE]: OTHER_ORG, [BEGIN]: OTHER_ORG };
    for (const [sig, needle] of Object.entries(pins)) {
      const entry = contract.functions.find((row) => row.sig === sig);
      expect(entry, sig).toBeDefined();
      expect(entry.bodyContains, sig).toContain(needle);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.admin_desk.two_person_rule";

live("MFA reset approver rank and other-organization guard on a disposable database", () => {
  let db;
  let sessions;
  const q = (text, values = []) => db.query(text, values);

  // Runs sql as the person and answers the first row's v, or the error,
  // rolled back to a savepoint.
  async function as(person, sql, params = []) {
    await q("savepoint step");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", aal: "aal2", session_id: sessions[person] })]);
      await q("set local role authenticated");
      const result = await q(sql, params);
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint step");
      return { ok: true, v: result.rows[0]?.v };
    } catch (error) {
      await q("rollback to savepoint step");
      await q("release savepoint step");
      return { code: error.code, message: error.message, hint: error.hint };
    }
  }

  async function organization(name) {
    const org = randomUUID();
    const chapter = `mfa-rank-${org}`;
    await q("insert into public.organizations (id, slug, name, created_by) values ($1, $2, $3, null)", [org, chapter, `${name} ${org}`]);
    await q("insert into public.chapters (id, name, slug, is_default, order_index, organization_id) values ($1, $1, $1, true, 1, $2)", [chapter, org]);
    await q("insert into public.org_security_policy (id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [org]);
    return { org, chapter };
  }

  async function person(w, { orgAdmin = false, chapterAdmin = false } = {}) {
    const id = randomUUID();
    sessions[id] = randomUUID();
    await q("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@mfa-rank.invalid`]);
    await q("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [w.org, id]);
    await q("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [id, w.chapter]);
    await q("update public.member_profiles set chapter_id = $1, full_name = $3 where id = $2", [w.chapter, id, `Fictional ${id.slice(0, 4)}`]);
    if (orgAdmin) await q("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [w.org, id]);
    if (chapterAdmin || orgAdmin) {
      await q("insert into public.member_roles (user_id, role, chapter_id, granted_by) values ($1, 'admin', $2, $1)", [id, w.chapter]);
      await q("insert into public.member_role_chapters (user_id, role, chapter_id, granted_by) values ($1, 'admin', $2, $1)", [id, w.chapter]);
    }
    await q("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [sessions[id], id]);
    await q("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), id]);
    return id;
  }

  // Makes the person an active member of another organization too, optionally
  // as its organization-wide Admin.
  async function joinElsewhere(user, { orgAdmin = false } = {}) {
    const other = await organization("Fictional Cedar Local");
    await q("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [other.org, user]);
    if (orgAdmin) await q("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [other.org, user]);
    return other;
  }

  const release = () => q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
  const request = (actor, target) =>
    as(actor, "select public.request_admin_approval('reset_admin_mfa', $1, null, '{}'::jsonb) v", [target]);
  const decide = (actor, id) => as(actor, "select public.decide_admin_approval($1, true) v", [id]);
  const listed = async (actor, id) => (await as(actor, "select public.list_admin_approval_requests() v")).v.requests.find((row) => row.id === id);
  const reach = async (user, org, target) =>
    (await q("select private.admin_approval_reach($1, $2, 'reset_admin_mfa', null, $3) v", [user, org, target])).rows[0].v;
  const writes = async (target) => (await q(
    `select (select count(*)::int from private.member_mfa_reset_boundaries where user_id = $1) as boundaries,
            (select count(*)::int from private.member_session_closing_barriers where user_id = $1) as barriers`,
    [target],
  )).rows[0];

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "mfa-reset-approver-rank-proof" });
    await db.connect();
    sessions = {};
    await q("begin");
    await q("set local statement_timeout = '120s'");
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("never counts a chapter Admin as an approver for resetting an organization-wide Admin (#15224)", async () => {
    await release();
    const w = await organization("Fictional Birch Local");
    const a = await person(w, { orgAdmin: true });
    const b = await person(w, { orgAdmin: true });
    const c = await person(w, { chapterAdmin: true });
    // This edition's rank rule is strict: an Admin reaches a lower rank only, so
    // another organization-wide Admin does not reach this one either.
    const d = await person(w, { orgAdmin: true });
    for (const actor of [a, c, d]) {
      expect(await reach(actor, w.org, b)).toBe(false);
      expect(await request(actor, b)).toEqual({ code: "42501", message: "admin role required", hint: undefined });
      expect(await as(actor, "select public.begin_mfa_reset($1) v", [b])).toMatchObject({ code: "42501" });
    }
    expect((await q("select count(*)::int v from private.admin_approval_requests where target_user_id = $1", [b])).rows[0].v).toBe(0);
    expect(await writes(b)).toEqual({ boundaries: 0, barriers: 0 });
  });

  it("lets only organization Admins ask for and approve a chapter Admin's reset, never a chapter Admin of the same rank", async () => {
    await release();
    const w = await organization("Fictional Rowan Local");
    const lead = await person(w, { orgAdmin: true });
    const c1 = await person(w, { chapterAdmin: true });
    const c2 = await person(w, { chapterAdmin: true });
    expect(await reach(c1, w.org, c2)).toBe(false);
    expect(await reach(lead, w.org, c2)).toBe(true);
    expect(await request(c1, c2)).toEqual({ code: "42501", message: "admin role required", hint: undefined });
    // One organization Admin alone: the chapter Admins left cannot approve, so it is refused, not left waiting.
    expect(await request(lead, c2)).toMatchObject({ code: "42501", hint: "no-approver" });
    const second = await person(w, { orgAdmin: true });
    const asked = await request(lead, c2);
    expect(asked).toMatchObject({ ok: true, v: { request: { status: "pending" } } });
    const id = asked.v.request.id;
    expect((await listed(lead, id)).approvers.map((x) => x.userId)).toEqual([second]);
    const row = await listed(c1, id);
    expect(row?.canDecide ?? false).toBe(false);
    expect(await decide(c1, id)).toMatchObject({ code: "42501" });
    expect((await decide(second, id)).v.request.status).toBe("approved");
    expect(await as(second, "select public.begin_mfa_reset($1) v", [c2])).toMatchObject({ ok: true });
  });

  it("refuses a target who is also an active member of another organization, before any write (#15224)", async () => {
    const w = await organization("Fictional Hazel Local");
    const lead = await person(w, { orgAdmin: true });
    const chapterLead = await person(w, { chapterAdmin: true });
    const member = await person(w);
    const elsewhereAdmin = await person(w);
    await joinElsewhere(member);
    await joinElsewhere(elsewhereAdmin, { orgAdmin: true });
    for (const caller of [lead, chapterLead]) {
      for (const target of [member, elsewhereAdmin]) {
        const before = await writes(target);
        for (const routine of ["authorize_mfa_reset", "begin_mfa_reset"]) {
          const result = await as(caller, `select public.${routine}($1) v`, [target]);
          expect(result, `${routine}`).toMatchObject({ code: "42501", message: "mfa reset unavailable" });
        }
        expect(await writes(target)).toEqual(before);
      }
    }
  });

  it("still resets a member of this organization alone, and one whose other membership was revoked", async () => {
    const w = await organization("Fictional Aspen Local");
    const chapterLead = await person(w, { chapterAdmin: true });
    const member = await person(w);
    const former = await person(w);
    const other = await joinElsewhere(former);
    await q("update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2", [other.org, former]);
    for (const target of [member, former]) {
      expect(await as(chapterLead, "select public.authorize_mfa_reset($1) v", [target])).toMatchObject({ ok: true, v: { authorized: true } });
      expect(await as(chapterLead, "select public.begin_mfa_reset($1) v", [target])).toMatchObject({ ok: true, v: { authorized: true } });
    }
  });

  it("never counts an approver for an Admin who also belongs to another organization", async () => {
    await release();
    const w = await organization("Fictional Larch Local");
    const a = await person(w, { orgAdmin: true });
    const b = await person(w, { orgAdmin: true });
    const d = await person(w, { orgAdmin: true });
    await joinElsewhere(b);
    expect(await reach(a, w.org, b)).toBe(false);
    expect(await reach(d, w.org, b)).toBe(false);
    expect(await request(a, b)).toEqual({ code: "42501", message: "admin role required", hint: undefined });
    expect((await q("select count(*)::int v from private.admin_approval_requests where target_user_id = $1", [b])).rows[0].v).toBe(0);
  });
});
