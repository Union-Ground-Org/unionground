// @vitest-environment node
//
// REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218 (#14661), database
// part 4: the Chapter access panel opens to an Advisor in reach, offering only
// Steward, Grievance coordinator and Advisor.
// Chapter leadership keeps what it had.
// Fictional tenants (Harbor Workers Local 7, Ridge Transit Local 9); every row
// is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "20261220202500_advisor_chapter_access_workspace";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("Advisor Chapter access workspace (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));
  const body = fnBody(sql, "public.get_chapter_access_workspace");

  it("is one bounded transaction that checks its predecessor and the 279000 helper first", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql.indexOf("do $predecessor$")).toBeLessThan(sql.indexOf("CREATE OR REPLACE FUNCTION public.get_chapter_access_workspace"));
    expect(sql).toContain("to_regprocedure('public.get_chapter_access_workspace(text,integer,integer,integer,text)'))\n      is distinct from '");
    expect(sql).toContain("to_regprocedure('private.advisor_reaches_chapter(text)') is null");
  });

  it("admits an Advisor in reach for the three roles only, and lists the offices only for leadership", () => {
    expect(body).toContain("not (private.chapter_access_leadership(p_chapter) or private.advisor_reaches_chapter(p_chapter))");
    expect(body).toContain("where role not in ('steward','coordinator','advisor','admin','vp')\n        and private.chapter_access_leadership(p_chapter)");
    expect(body).toContain("case when private.advisor_reaches_chapter(p_chapter) then array['steward','coordinator','advisor'] else array[]::text[] end");
  });

  it("pins the new body in the database contract", () => {
    const pinned = contract.functions.find((row) => row.sig.startsWith("public.get_chapter_access_workspace("));
    expect(pinned.bodyContains).toContain("not (private.chapter_access_leadership(p_chapter) or private.advisor_reaches_chapter(p_chapter))");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Advisor Chapter access workspace on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "advisor-chapter-access-workspace-rollback-proof" });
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
       values ($1,'Harbor Local',$1,'proof',$4,9981), ($2,'HHS Chapter',$2,'proof',$4,9982), ($3,'Ridge Chapter',$3,'proof',$5,9983)`,
      [local, hhs, other, orgA, orgB]);
    return { orgA, orgB, local, hhs, other };
  }

  async function person(org, chapter, { chapterRole = null, orgRole = null } = {}) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name='Proof Person' where id=$1", [id, chapter]);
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

  async function workspace(chapter) {
    await client.query("savepoint cell");
    try {
      const result = await client.query("select public.get_chapter_access_workspace($1) as v", [chapter]);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0].v };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, code: error.code || "", message: error.message || "" };
    }
  }

  const offices = async () => (await client.query(
    "select coalesce(jsonb_agg(distinct role order by role), '[]'::jsonb) as v from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')")).rows[0].v;

  it("opens every chapter of the local to an organization-wide Advisor, with the three roles only", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { orgRole: "advisor" });
      const member = await person(t.orgA, t.hhs);
      await actAs(advisor);
      const hhs = await workspace(t.hhs);
      const own = await workspace(t.local);
      const otherLocal = await workspace(t.other);
      await asOwner();

      expect(hhs.ok, hhs.message).toBe(true);
      expect(hhs.value.grantableRoles).toEqual(["advisor", "coordinator", "steward"]);
      expect(hhs.value.members.map((m) => m.id)).toContain(member);
      expect(own.value.grantableRoles).toEqual(["advisor", "coordinator", "steward"]);
      expect(otherLocal).toMatchObject({ ok: false, code: "42501", message: "chapter leadership required" });
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps a chapter Advisor to their selected chapter and refuses a member with no role", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { chapterRole: "advisor" });
      const plain = await person(t.orgA, t.local);
      await actAs(advisor);
      const own = await workspace(t.local);
      const elsewhere = await workspace(t.hhs);
      await actAs(plain);
      const noRole = await workspace(t.local);
      await asOwner();

      expect(own.value.grantableRoles).toEqual(["advisor", "coordinator", "steward"]);
      expect(elsewhere).toMatchObject({ ok: false, code: "42501" });
      expect(noRole).toMatchObject({ ok: false, code: "42501", message: "chapter leadership required" });
    } finally {
      await client.query("rollback");
    }
  });

  // #15199: the read inherits private.advisor_reaches_chapter's
  // two-step requirement; a session without the second factor (aal1) is refused.
  it("refuses an organization-wide Advisor signed in without two-step (aal1)", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const advisor = await person(t.orgA, t.local, { orgRole: "advisor" });
      await client.query("reset role");
      const session = randomUUID();
      await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [session, advisor]);
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: advisor, role: "authenticated", aal: "aal1", session_id: session })]);
      await client.query("set local role authenticated");
      const aal1 = await workspace(t.hhs);
      await actAs(advisor);
      const aal2 = await workspace(t.hhs);
      await asOwner();

      expect(aal1).toMatchObject({ ok: false, code: "42501" });
      expect(aal2.ok, aal2.message).toBe(true);
    } finally {
      await client.query("rollback");
    }
  });

  it("keeps what chapter leadership had: an Admin's five roles and the offices, a President's offices", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const admin = await person(t.orgA, t.local, { chapterRole: "admin" });
      const president = await person(t.orgA, t.local, { chapterRole: "vp" });
      const officeRoles = await offices();
      await actAs(admin);
      const asAdmin = await workspace(t.local);
      await actAs(president);
      const asPresident = await workspace(t.local);
      await asOwner();

      expect(asAdmin.value.grantableRoles).toEqual([...new Set([...officeRoles, "steward", "coordinator", "advisor", "admin", "vp"])].sort());
      expect(asPresident.value.grantableRoles).toEqual([...officeRoles].sort());
    } finally {
      await client.query("rollback");
    }
  });

  it("gives a President who is also an organization-wide Advisor the offices and the three roles", async () => {
    await client.query("begin");
    try {
      const t = await tenants();
      const both = await person(t.orgA, t.local, { chapterRole: "vp", orgRole: "advisor" });
      const officeRoles = await offices();
      await actAs(both);
      const own = await workspace(t.local);
      const hhs = await workspace(t.hhs);
      await asOwner();

      expect(own.value.grantableRoles).toEqual([...new Set([...officeRoles, "steward", "coordinator", "advisor"])].sort());
      // In a chapter they do not preside over, only the Advisor's three roles.
      expect(hhs.value.grantableRoles).toEqual(["advisor", "coordinator", "steward"]);
    } finally {
      await client.query("rollback");
    }
  });
});
