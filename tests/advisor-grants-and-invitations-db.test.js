// @vitest-environment node
//
// REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218 (#14661), database
// slice 1: role grants below Admin and invitations for the Advisor. An
// organization-wide Advisor reaches every chapter of the local, a chapter
// Advisor their own chapter. Each gives and removes Steward, Grievance
// coordinator and Advisor and invites with those starting roles; Admin,
// President and the offices stay refused, and an Advisor never changes their
// own roles. Fictional tenants (Harbor Workers Local 7, Ridge Transit Local 9);
// every refusal has an allowed control in the same transaction; every row is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "20261218279000_advisor_grants_and_invitations";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const HASH = (pair) => pair.repeat(32);
const ADVISOR_ROLES = "('steward','coordinator','advisor')";

describe("Advisor grants and invitations (static)", () => {
  const raw = loadMigrationSql(MIGRATION);
  const sql = stripComments(raw);
  const body = (sig) => stripComments(fnBody(sql, sig));

  it("is one bounded transaction that checks every predecessor before it changes anything", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    const predecessor = sql.indexOf("do $predecessor$");
    expect(predecessor).toBeGreaterThan(0);
    expect(predecessor).toBeLessThan(sql.indexOf("create function private.advisor_reaches_chapter"));
    for (const sig of [
      "public.set_member_chapter_role(uuid,text,text,boolean)",
      "public.set_member_access_role(uuid,text,text,boolean,uuid,uuid)",
      "public.create_member_invitation(text,text,text,text,text,text,uuid)",
      "public.resend_member_invitation(uuid,text)",
      "public.revoke_member_invitation(uuid)",
      "public.record_member_invitation_delivery(uuid,integer,text)",
      "public.get_member_invitations(integer)",
    ]) {
      expect(sql).toContain(`to_regprocedure('${sig}'))\n      is distinct from '`);
    }
    // Organization roles stay with the organization Admin, and the
    // shared invitation gates other functions use are not restated.
    for (const untouched of [
      "function public.set_member_organization_role",
      "function private.require_member_invitation_inviter_chapter",
      "function private.member_invitation_inviter_chapter_read",
      "function private.member_invitation_chapter_administrable",
      "function private.require_region_manager",
    ]) {
      expect(sql).not.toContain(untouched);
    }
  });

  it("keeps the three new helpers private", () => {
    for (const sig of ["private.advisor_reaches_chapter(text)", "private.require_member_invitation_manager_chapter()", "private.member_invitation_manager_chapter_read()"]) {
      expect(sql).toContain(`revoke all on function ${sig}\n  from public, anon, authenticated, service_role;`);
      expect(sql).not.toMatch(new RegExp(`grant [^;]*${sig.replace(/[().]/g, "\\$&")}`));
    }
  });

  it("limits the Advisor to Steward, Grievance coordinator and Advisor in every writer", () => {
    const chapterRole = body("public.set_member_chapter_role");
    expect(chapterRole.match(new RegExp(`and p_role in \\${ADVISOR_ROLES.replace(")", "\\)")}`, "g"))).toHaveLength(2);
    expect(chapterRole.match(/raise exception 'an Advisor cannot change their own roles'/g)).toHaveLength(2);
    expect(chapterRole).toContain("if p_role='regional_rep' and p_enabled is distinct from false then");
    const accessRole = body("public.set_member_access_role");
    expect(accessRole).toContain(`(p_role in ${ADVISOR_ROLES} and private.advisor_reaches_chapter(p_chapter))`);
    expect(accessRole).toContain("raise exception 'an Advisor cannot change their own roles'");
    const create = body("public.create_member_invitation");
    expect(create).toContain(`and (clean_role is null or clean_role in ${ADVISOR_ROLES})`);
    expect(create).toContain("if clean_role='regional_rep' then");
  });

  it("pins every restated body and new helper in the database contract", () => {
    const sigs = contract.functions.map((row) => row.sig);
    for (const sig of ["private.advisor_reaches_chapter(p_chapter text)", "private.require_member_invitation_manager_chapter()", "private.member_invitation_manager_chapter_read()"]) {
      expect(sigs).toContain(sig);
    }
    const access = contract.functions.find((row) => row.sig.startsWith("public.set_member_access_role("));
    expect(access.bodyContains).toContain("raise exception 'an Advisor cannot change their own roles' using errcode='42501';");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Advisor grants and invitations on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "advisor-grants-and-invitations-rollback-proof" });
    await client.connect();
    await client.query("set statement_timeout = '15s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function tenants() {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const local = `hwl7-local-${orgA}`;
    const hhs = `hwl7-hhs-${orgA}`;
    const other = `rtl9-a-${orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3), ($4,$5,$6)",
      [orgA, `hwl7-${orgA}`, `Harbor Workers Local 7 ${orgA}`, orgB, `rtl9-${orgB}`, `Ridge Transit Local 9 ${orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Harbor Local',$1,'proof',$4,9971), ($2,'HHS Chapter',$2,'proof',$4,9972), ($3,'Ridge Chapter',$3,'proof',$5,9973)`,
      [local, hhs, other, orgA, orgB]);
    const hhsUnit = randomUUID();
    const localUnit = randomUUID();
    const otherUnit = randomUUID();
    await client.query(
      `insert into private.chapter_units(id,organization_id,chapter_id,name)
       values ($1,$4,$5,'HHS unit'), ($2,$4,$6,'Local unit'), ($3,$7,$8,'Ridge unit')`,
      [hhsUnit, localUnit, otherUnit, orgA, hhs, local, orgB, other]);
    return { orgA, orgB, local, hhs, other, hhsUnit, localUnit, otherUnit };
  }

  // A member of one chapter, optionally holding a chapter role there and an
  // organization role; always with a verified second factor.
  async function person(org, chapter, { chapterRole = null, orgRole = null } = {}) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (chapterRole) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, chapterRole, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, chapterRole, chapter]);
    }
    if (orgRole) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org, id, orgRole]);
    }
    return id;
  }

  async function actAs(userId) {
    await client.query("reset role");
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "", message: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "" };
    }
  }

  const access = (user, chapter, role, enabled, unit = null) => capture(
    "select public.set_member_access_role($1,$2,$3,$4,$5,null::uuid) as v", [user, chapter, role, enabled, unit]);
  const roles = async (user) => (await client.query(
    "select role, chapter_id from public.member_role_chapters where user_id=$1 order by role", [user])).rows;
  const invitee = () => `invitee-${randomUUID()}@example.invalid`;
  const invite = (chapter, role, hash, unit = null) => capture(
    "select public.create_member_invitation($1,'Proof Invitee',$2,$3,'en',$4,$5) as v", [invitee(), chapter, role, hash, unit]);

  it("lets an organization-wide Advisor give and remove the three roles in any chapter of the local, and nothing above them", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { orgRole: "advisor" });
      const member = await person(t.orgA, t.hhs);
      const outsider = await person(t.orgB, t.other);
      await actAs(advisor);
      const coordinator = await access(member, t.hhs, "coordinator", true);
      const advisorRole = await access(member, t.hhs, "advisor", true);
      const steward = await access(member, t.hhs, "steward", true, t.hhsUnit);
      const adminRole = await access(member, t.hhs, "admin", true);
      const president = await access(member, t.hhs, "vp", true);
      const office = await access(member, t.hhs, "secretary", true);
      const regionalRep = await access(member, t.hhs, "regional_rep", true);
      const otherLocal = await access(outsider, t.other, "coordinator", true);
      const self = await access(advisor, t.local, "steward", true, t.localUnit);
      const removed = await access(member, t.hhs, "coordinator", false);
      // Regional rep is here too: it is an organization grant with a region
      // (#14659), which an organization-wide Advisor already gives; the other
      // organization-wide roles stay with the organization Admin.
      const regionalOrg = await capture("select public.set_member_organization_role($1,'regional_rep',true) as v", [member]);
      const coordinatorOrg = await capture("select public.set_member_organization_role($1,'coordinator',true) as v", [member]);
      await asOwner();

      expect(coordinator.ok, coordinator.message).toBe(true);
      expect(advisorRole.ok, advisorRole.message).toBe(true);
      expect(steward.ok, steward.message).toBe(true);
      expect(removed.ok, removed.message).toBe(true);
      for (const refused of [adminRole, president, office, regionalRep, otherLocal]) {
        expect(refused).toMatchObject({ ok: false, code: "42501" });
      }
      expect(self).toMatchObject({ ok: false, code: "42501", message: "an Advisor cannot change their own roles" });
      expect(regionalOrg.ok, regionalOrg.message).toBe(true);
      expect(coordinatorOrg).toMatchObject({ ok: false, code: "42501" });
      expect(await roles(member)).toEqual([
        { role: "advisor", chapter_id: t.hhs },
        { role: "steward", chapter_id: t.hhs },
      ]);
      expect(await roles(outsider)).toEqual([]);
      expect(await roles(advisor)).toEqual([]);
      const audit = (await client.query(
        "select action, detail->>'role' as role from public.member_admin_audit where actor=$1 and action in ('grant_role','revoke_role') order by action, detail->>'role'",
        [advisor])).rows;
      expect(audit).toEqual([
        { action: "grant_role", role: "advisor" },
        { action: "grant_role", role: "coordinator" },
        { action: "grant_role", role: "steward" },
        { action: "revoke_role", role: "coordinator" },
      ]);
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps a chapter Advisor to their own chapter, and refuses a member with no role", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { chapterRole: "advisor" });
      const localMember = await person(t.orgA, t.local);
      const hhsMember = await person(t.orgA, t.hhs);
      const plain = await person(t.orgA, t.local);
      await actAs(advisor);
      const own = await access(localMember, t.local, "coordinator", true);
      const elsewhere = await access(hhsMember, t.hhs, "coordinator", true);
      const adminRole = await access(localMember, t.local, "admin", true);
      // A region sits above the chapter, outside a chapter Advisor's reach.
      const regionalOrg = await capture("select public.set_member_organization_role($1,'regional_rep',true) as v", [localMember]);
      await actAs(plain);
      const noRole = await access(localMember, t.local, "advisor", true);
      await asOwner();

      expect(own.ok, own.message).toBe(true);
      expect(elsewhere).toMatchObject({ ok: false, code: "42501" });
      expect(adminRole).toMatchObject({ ok: false, code: "42501" });
      expect(regionalOrg).toMatchObject({ ok: false, code: "42501" });
      expect(noRole).toMatchObject({ ok: false, code: "42501", message: "chapter leadership required" });
      expect(await roles(localMember)).toEqual([{ role: "coordinator", chapter_id: t.local }]);
      expect(await roles(hhsMember)).toEqual([]);
    } finally {
      await client.query("rollback");
    }
  });

  // An organization-wide Advisor who is also Admin
  // of a chapter they have not selected keeps the Advisor path there, in both
  // writers alike.
  it("keeps the Advisor path in a chapter the Advisor administers but has not selected", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { orgRole: "advisor" });
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [advisor, t.hhs]);
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2)", [advisor, t.hhs]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [advisor, t.hhs]);
      const member = await person(t.orgA, t.hhs);
      await actAs(advisor);
      const viaAccess = await access(member, t.hhs, "coordinator", true);
      const viaChapter = await capture("select public.set_member_chapter_role($1,$2,'advisor',true) as v", [member, t.hhs]);
      const president = await access(member, t.hhs, "vp", true);
      await asOwner();

      expect(viaAccess.ok, viaAccess.message).toBe(true);
      expect(viaChapter.ok, viaChapter.message).toBe(true);
      expect(president).toMatchObject({ ok: false, code: "42501" });
      expect(await roles(member)).toEqual([
        { role: "advisor", chapter_id: t.hhs },
        { role: "coordinator", chapter_id: t.hhs },
      ]);
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps an Admin's grants as they were", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const admin = await person(t.orgA, t.local, { chapterRole: "admin" });
      const member = await person(t.orgA, t.local);
      await actAs(admin);
      const president = await access(member, t.local, "vp", true);
      const self = await access(admin, t.local, "coordinator", true);
      await asOwner();
      expect(president.ok, president.message).toBe(true);
      expect(self.ok, self.message).toBe(true);
    } finally {
      await client.query("rollback");
    }
  });

  it("lets an Advisor invite with the roles they may give, list and manage those invitations, and nothing else", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { orgRole: "advisor" });
      const hhsAdmin = await person(t.orgA, t.hhs, { chapterRole: "admin" });
      await actAs(hhsAdmin);
      const adminStart = await invite(t.hhs, "admin", HASH("a0"));
      await actAs(advisor);
      const plain = await invite(t.hhs, null, HASH("a1"));
      const coordinator = await invite(t.hhs, "coordinator", HASH("a2"));
      const steward = await invite(t.hhs, "steward", HASH("a3"), t.hhsUnit);
      const advisorStart = await invite(t.local, "advisor", HASH("a4"));
      const adminRole = await invite(t.hhs, "admin", HASH("a5"));
      const president = await invite(t.hhs, "vp", HASH("a6"));
      const office = await invite(t.hhs, "treasurer", HASH("a7"));
      const otherLocal = await invite(t.other, null, HASH("a8"));
      const recorded = await capture("select public.record_member_invitation_delivery($1,$2,'sent') as v",
        [steward.value?.invitationId, steward.value?.deliveryVersion]);
      const adminRecorded = await capture("select public.record_member_invitation_delivery($1,$2,'sent') as v",
        [adminStart.value?.invitationId, adminStart.value?.deliveryVersion]);
      const listed = await capture("select public.get_member_invitations(50) as v", []);
      const resent = await capture("select public.resend_member_invitation($1,$2) as v", [coordinator.value?.invitationId, HASH("b1")]);
      const revoked = await capture("select public.revoke_member_invitation($1) as v", [plain.value?.invitationId]);
      const adminRevoke = await capture("select public.revoke_member_invitation($1) as v", [adminStart.value?.invitationId]);
      await asOwner();

      expect(adminStart.ok, adminStart.message).toBe(true);
      for (const allowed of [plain, coordinator, steward, advisorStart]) {
        expect(allowed.ok, allowed.message).toBe(true);
        expect(allowed.value).toMatchObject({ accepted: true, send: true });
      }
      for (const refused of [adminRole, president, office, otherLocal]) {
        expect(refused).toMatchObject({ ok: false, code: "42501" });
      }
      // The website records each send with the inviter's own session.
      expect(recorded.value).toEqual({ recorded: true });
      expect(adminRecorded.value).toEqual({ recorded: false });
      expect(listed.ok, listed.message).toBe(true);
      const chapters = Object.fromEntries(listed.value.chapters.map((c) => [c.id, c]));
      expect(chapters[t.hhs]).toMatchObject({ grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] });
      expect(chapters[t.local]).toMatchObject({ grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] });
      expect(chapters[t.other]).toBeUndefined();
      const listedIds = listed.value.items.map((i) => i.id);
      expect(listedIds).toEqual(expect.arrayContaining([plain.value.invitationId, coordinator.value.invitationId, steward.value.invitationId]));
      expect(listedIds).not.toContain(adminStart.value.invitationId);
      expect(resent.ok, resent.message).toBe(true);
      expect(resent.value).toMatchObject({ accepted: true, send: true });
      expect(revoked.value).toEqual({ accepted: true, revoked: true });
      // An invitation starting someone as Admin is not the Advisor's to manage.
      expect(adminRevoke.value).toEqual({ accepted: true, revoked: false });
      expect((await client.query("select status from public.member_invitations where id=$1", [adminStart.value.invitationId])).rows[0].status).toBe("pending");
      expect((await client.query(
        "select initial_role, invited_by from public.member_invitations where id=$1", [steward.value.invitationId])).rows[0])
        .toEqual({ initial_role: "steward", invited_by: advisor });
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps the invitation desk closed to a chapter Advisor outside their chapter and to a member with no role", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { chapterRole: "advisor" });
      const plain = await person(t.orgA, t.local);
      await actAs(advisor);
      const own = await invite(t.local, "coordinator", HASH("c1"));
      const elsewhere = await invite(t.hhs, null, HASH("c2"));
      const listed = await capture("select public.get_member_invitations(50) as v", []);
      await actAs(plain);
      const noRole = await invite(t.local, null, HASH("c3"));
      const noRoleList = await capture("select public.get_member_invitations(50) as v", []);
      await asOwner();

      expect(own.ok, own.message).toBe(true);
      expect(elsewhere).toMatchObject({ ok: false, code: "42501", message: "invitation not permitted" });
      expect(listed.value.chapters.map((c) => c.id)).toEqual([t.local]);
      expect(noRole).toMatchObject({ ok: false, code: "42501", message: "admin role required" });
      expect(noRoleList).toMatchObject({ ok: false, code: "42501", message: "admin role required" });
    } finally {
      await client.query("rollback");
    }
  });
});
