// @vitest-environment node
//
// REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218 (#14661), database
// slice 2: an Advisor undoes their own change during a learning period (#15128). 20261218279000 let an Advisor in reach
// give and remove Steward, Grievance coordinator and Advisor and manage
// invitations with those starting roles; only the actor may undo a journalled
// change, and the Undo checks admitted only an Admin or President. Also names
// two behaviours of 279000 as intended (#15128): a
// President who is also an organization-wide Advisor lists the chapters the
// Advisor reaches, and an Advisor of the selected chapter who is Admin of
// another chapter invites there with that chapter's Admin rights. Fictional
// tenant; every row is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";

const MIGRATION = "20261218286000_advisor_learning_undo";
const ROLES = "('steward','coordinator','advisor')";
const HASH = (pair) => pair.repeat(32);

describe("Advisor Undo during a learning period (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("is one bounded transaction that checks both predecessors and the 279000 helper first", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const predecessor = sql.indexOf("do $predecessor$");
    expect(predecessor).toBeGreaterThan(0);
    expect(predecessor).toBeLessThan(sql.indexOf("CREATE OR REPLACE FUNCTION private.learning_undo_chapter_role"));
    for (const sig of ["private.learning_undo_chapter_role(text,jsonb)", "private.learning_undo_invitation_revoke(text,jsonb)"]) {
      expect(sql).toContain(`to_regprocedure('${sig}'))\n      is distinct from '`);
    }
    expect(sql).toContain("to_regprocedure('private.advisor_reaches_chapter(text)') is null");
  });

  it("admits an Advisor only for the three roles on another member, and only for the invitations they manage", () => {
    const role = fnBody(sql, "private.learning_undo_chapter_role");
    expect(role).toContain(`and role_name in ${ROLES}\n      and member is distinct from caller\n      and private.advisor_reaches_chapter(chapter);`);
    expect(role).toContain("or (not org_admin and not as_advisor and (chapter is distinct from private.current_member_chapter()");
    expect(role).toContain("or private.chapter_access_leadership(chapter) or as_advisor) then");
    const invitation = fnBody(sql, "private.learning_undo_invitation_revoke");
    expect(invitation).toContain(`and (invitation_row.initial_role is null or invitation_row.initial_role in ${ROLES})\n                   and private.advisor_reaches_chapter(invitation_row.chapter_id))) then`);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Advisor Undo during a learning period on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "advisor-learning-undo-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values = [], user = null) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.rows[0] ? Object.values(result.rows[0])[0] : undefined;
  };
  const q = async (text, values = []) => (await c.query(text, values)).rows;

  async function person(chapters, { orgRoles = [], chapterRoles = [] } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    for (const chapter of chapters) {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    }
    await c.query("update public.member_profiles set chapter_id=$2, full_name='Proof Person', language='en' where id=$1", [user.id, chapters[0] ?? null]);
    for (const role of orgRoles) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, user.id, role]);
    }
    for (const [role, chapter] of chapterRoles) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  beforeEach(async () => {
    await c.query("begin");
    await releaseLearningPeriodHold(c);
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), a: `advisor-undo-a-${suffix}`, b: `advisor-undo-b-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [w.org, `advisor-undo-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$3,98417), ($2,$2,$2,$3,98418)", [w.a, w.b, w.org]);
    w.admin = await person([w.a], { orgRoles: ["admin"], chapterRoles: [["admin", w.a]] });
    w.advisor = await person([w.a], { orgRoles: ["advisor"] });
    w.member = await person([w.b]);
    w.unit = (await q("insert into private.chapter_units(organization_id,chapter_id,name) values ($1,$2,'Night shift') returning id", [w.org, w.b]))[0].id;
  });
  afterEach(async () => { await c.query("rollback"); });

  const start = () => one("select public.start_organization_learning_period() as r", [], w.admin);
  const entries = async (table, target) => q("select id, action_kind, state, actor_user_id from private.learning_action_journal where target_table = $1 and target_id = $2 order by created_at, id", [table, target]);
  const undo = (user, entry, version = 1) => call("select public.undo_my_learning_action($1, $2) as r", [entry, version], user);
  const chapterRole = async (user, role, chapter) => (await q("select rc.role, s.unit_id from public.member_role_chapters rc left join private.chapter_role_scopes s using (user_id, chapter_id, role) where rc.user_id = $1 and rc.role = $2 and rc.chapter_id = $3", [user.id, role, chapter]))[0] ?? null;

  it("lets an organization-wide Advisor undo their own grant and their own removal in a chapter they reach", async () => {
    await start();
    await one("select public.set_member_access_role($1, $2, 'coordinator', true) as r", [w.member.id, w.b], w.advisor);
    const coordinator = `${w.member.id}:coordinator:${w.b}`;
    const [grant] = await entries("public.member_role_chapters", coordinator);
    expect(grant).toMatchObject({ action_kind: "chapter_role_grant", actor_user_id: w.advisor.id });
    expect(await undo(w.advisor, grant.id)).toMatchObject({ ok: true });
    expect(await chapterRole(w.member, "coordinator", w.b)).toBeNull();

    await one("select public.set_member_access_role($1, $2, 'steward', true, $3) as r", [w.member.id, w.b, w.unit], w.advisor);
    await one("select public.set_member_access_role($1, $2, 'steward', false) as r", [w.member.id, w.b], w.advisor);
    const steward = `${w.member.id}:steward:${w.b}`;
    const revoke = (await entries("public.member_role_chapters", steward)).find((e) => e.action_kind === "chapter_role_revoke");
    expect(await undo(w.advisor, revoke.id)).toMatchObject({ ok: true });
    // Put back exactly as it was: scoped to the unit.
    expect(await chapterRole(w.member, "steward", w.b)).toEqual({ role: "steward", unit_id: w.unit });
  });

  // #15154: the chapter Advisor's own Undo, live.
  it("lets a chapter Advisor undo their own change in their selected chapter, and refuses it after they switch chapter", async () => {
    const chapterAdvisor = await person([w.b, w.a], { chapterRoles: [["advisor", w.b]] });
    await start();
    await one("select public.set_member_access_role($1, $2, 'coordinator', true) as r", [w.member.id, w.b], chapterAdvisor);
    const [first] = await entries("public.member_role_chapters", `${w.member.id}:coordinator:${w.b}`);
    expect(first).toMatchObject({ action_kind: "chapter_role_grant", actor_user_id: chapterAdvisor.id });
    expect(await undo(chapterAdvisor, first.id)).toMatchObject({ ok: true });
    expect(await chapterRole(w.member, "coordinator", w.b)).toBeNull();

    await one("select public.set_member_access_role($1, $2, 'advisor', true) as r", [w.member.id, w.b], chapterAdvisor);
    const [second] = await entries("public.member_role_chapters", `${w.member.id}:advisor:${w.b}`);
    // With chapter A selected, chapter B is outside a chapter Advisor's reach.
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [chapterAdvisor.id, w.a]);
    expect(await undo(chapterAdvisor, second.id)).toMatchObject({ ok: false, code: "42501", message: "you can no longer change this role" });
    expect(await chapterRole(w.member, "advisor", w.b)).toEqual({ role: "advisor", unit_id: null });
  });

  // #15154: the Undo check itself refuses an Advisor for
  // Admin, President, an office and their own roles, whatever the entry says.
  it("refuses an Advisor the Undo check for Admin, President, an office and their own roles", async () => {
    const check = async (target) => {
      await c.query("savepoint chk");
      try {
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: w.advisor.id, session_id: w.advisor.session, aal: "aal2" })]);
        await c.query("select private.learning_undo_chapter_role('check', $1::jsonb)", [JSON.stringify({ target_id: target, before_image: { granted: false } })]);
        await c.query("release savepoint chk");
        return { ok: true };
      } catch (error) {
        await c.query("rollback to savepoint chk");
        await c.query("release savepoint chk");
        return { ok: false, code: error.code, message: error.message };
      } finally {
        await c.query("select set_config('request.jwt.claims', '', true)");
      }
    };
    for (const role of ["admin", "vp", "secretary", "records", "treasurer"]) {
      expect(await check(`${w.member.id}:${role}:${w.b}`), role).toMatchObject({ ok: false, code: "42501", message: "you can no longer change this role" });
    }
    expect(await check(`${w.advisor.id}:coordinator:${w.a}`)).toMatchObject({ ok: false, code: "42501", message: "you can no longer change this role" });
    // Control: the same check passes for a role the Advisor may change.
    expect(await check(`${w.member.id}:coordinator:${w.b}`)).toEqual({ ok: true });
  });

  it("refuses the Advisor's Undo once their Advisor grant is gone", async () => {
    await start();
    await one("select public.set_member_access_role($1, $2, 'advisor', true) as r", [w.member.id, w.b], w.advisor);
    const [grant] = await entries("public.member_role_chapters", `${w.member.id}:advisor:${w.b}`);
    await one("select public.set_member_organization_role($1, 'advisor', false) as r", [w.advisor.id], w.admin);
    expect(await undo(w.advisor, grant.id)).toMatchObject({ ok: false, code: "42501" });
    expect(await chapterRole(w.member, "advisor", w.b)).toEqual({ role: "advisor", unit_id: null });
  });

  it("lets the Advisor undo a held revoke of an invitation they manage, reopening the same link", async () => {
    await start();
    const hash = HASH("c4");
    const created = await one("select public.create_member_invitation($1, 'Practice Invitee', $2, 'coordinator', 'en', $3, null) as r",
      [`invitee-${randomUUID().slice(0, 8)}@example.invalid`, w.b, hash], w.advisor);
    const invitationId = created.invitationId;
    expect(await one("select public.revoke_member_invitation($1) as r", [invitationId], w.advisor)).toMatchObject({ revoked: true });
    const revoke = (await entries("public.member_invitations", invitationId)).find((e) => e.action_kind === "invitation_revoke");
    expect(revoke).toMatchObject({ actor_user_id: w.advisor.id });
    expect(await undo(w.advisor, revoke.id)).toMatchObject({ ok: true });
    expect((await q("select status, token_hash, learning_revoke_held_at from public.member_invitations where id = $1", [invitationId]))[0])
      .toEqual({ status: "pending", token_hash: hash, learning_revoke_held_at: null });
  });

  it("lists the reached chapters for a President who is also an organization-wide Advisor (intended)", async () => {
    const president = await person([w.a], { orgRoles: ["advisor"], chapterRoles: [["vp", w.a]] });
    const listed = await one("select public.get_member_invitations(50) as r", [], president);
    const chapters = Object.fromEntries(listed.chapters.map((row) => [row.id, row]));
    // Their own chapter: the Advisor path gives more than presiding does.
    expect(chapters[w.a]).toMatchObject({ grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] });
    expect(chapters[w.b]).toMatchObject({ grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] });
  });

  it("lets an Advisor of the selected chapter who is Admin of another chapter invite there with that chapter's Admin rights (intended)", async () => {
    const both = await person([w.a, w.b], { chapterRoles: [["advisor", w.a], ["admin", w.b]] });
    const asAdmin = await call("select public.create_member_invitation($1, 'Practice Invitee', $2, 'vp', 'en', $3, null) as r",
      [`invitee-${randomUUID().slice(0, 8)}@example.invalid`, w.b, HASH("d5")], both);
    expect(asAdmin, JSON.stringify(asAdmin)).toMatchObject({ ok: true });
    // The same Admin rights they have with chapter B selected; nothing new.
    expect(asAdmin.rows[0].r).toMatchObject({ accepted: true, send: true });
  });
});
