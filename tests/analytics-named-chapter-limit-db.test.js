// @vitest-environment node
// #13809. Only an owned disposable database; all fixtures
// and the optional predecessor restore are inside this rollback transaction.
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";
import { parseFunctions, sharedReadEntry } from "../scripts/account-case-graph-inventory.mjs";
import { migrationFiles } from "./helpers/migration.js";

const candidate = readFileSync(new URL("../supabase/migrations/20261211144500_analytics_named_chapter_limit.sql", import.meta.url), "utf8");
const predecessor = readFileSync(new URL("../supabase/migrations/20261209112500_steward_group_anchors_reach_chapters.sql", import.meta.url), "utf8")
  .match(/CREATE OR REPLACE FUNCTION public.get_organization_analytics_workspace\(\)[\s\S]*?\$function\$;/)[0];
const functionBody = sql => sql.split("AS $function$")[1].split("$function$;")[0];

describe("chapter-size named analytics migration", () => {
  it("pins its predecessor and keeps the aggregate and case authorization branches verbatim", () => {
    expect(createHash("md5").update(functionBody(predecessor)).digest("hex")).toBe("b9d8ba8506bc4b7499c18fae7026dfc6");
    expect(candidate).toContain("is distinct from 'b9d8ba8506bc4b7499c18fae7026dfc6'");
    expect(candidate.split("'chapterHealth',")[1].split("$function$;")[0]).toBe(predecessor.split("'chapterHealth',")[1].split("$function$;")[0]);
    const cases = sql => sql.slice(sql.indexOf("      cross join lateral (\n        select\n          pg_catalog.count(*) filter"), sql.indexOf("      ) cases"));
    expect(cases(candidate)).toBe(cases(predecessor));
    expect(candidate).toContain("with chapter_populations as materialized");
    expect(candidate).toContain("population.active_members <= 25");
    expect(candidate).not.toMatch(/\b(create table|alter table|grant execute)\b/i);
    expect(candidate).toContain("revoke execute on function public.get_organization_analytics_workspace() from service_role;");
  });
  it("pins the new bounded read in the shared-admission inventory and keeps its opening gates", () => {
    const name = "public.get_organization_analytics_workspace";
    const reader = parseFunctions(candidate).find(row => row.name === name);
    // The shared-admission pin follows the installed (latest) definition; a
    // later migration (#14556) re-pins it, so check the one that survives.
    const installed = migrationFiles().flatMap(file => parseFunctions(file.sql, file.name)).filter(row => row.name === name).at(-1);
    expect(installed.file >= "20261211144500_analytics_named_chapter_limit.sql").toBe(true);
    expect(sharedReadEntry(installed)).toBe(true);
    expect(installed.source).toMatch(/^\nbegin\n {2}perform private\.lock_case_graph_read\(\);\n {2}perform private\.member_pin_require_full_session\(\);/);
    expect(reader.source).toMatch(/^\nbegin\n {2}perform private\.lock_case_graph_read\(\);\n {2}perform private\.member_pin_require_full_session\(\);/);
    expect(reader.source.match(/perform private\.mi1_write_tenant_audit\(/g)).toHaveLength(1);
    expect(reader.source).not.toMatch(/\b(?:insert into|update public\.|delete from)\b/i);
  });
});

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
live("named chapter boundary on an owned disposable database", () => {
  let db, org, small, large, foreign, unit, committee;
  const users = Array.from({ length: 54 }, () => randomUUID());
  const leaders = users.slice(0, 4);
  const [steward, mixed, target] = users.slice(25, 28);
  const sessions = new Map();
  async function fixture(sql, args = []) {
    await db.query("set local session_replication_role=replica");
    try { return await db.query(sql, args); }
    finally { await db.query("set local session_replication_role=origin"); }
  }
  async function as(user, sql = "select public.get_organization_analytics_workspace() v", args = []) {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) })]);
    await db.query("set local role authenticated");
    try { return (await db.query(sql, args)).rows[0]?.v; }
    finally { await db.query("reset role"); }
  }
  const rows = (workspace, chapter) => workspace.members.filter(row => row.chapterId === chapter);
  const find = (workspace, user, chapter) => rows(workspace, chapter).find(row => row.id === `${user}:${chapter}`);
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await db.connect(); await db.query("begin; set local statement_timeout='90s'");
    if (process.env.ANALYTICS_NAMED_PROOF_PREDECESSOR === "1") await db.query(predecessor);
    org = randomUUID(); small = `named25-${org.slice(0, 8)}`; large = `named26-${org.slice(0, 8)}`;
    unit = randomUUID(); committee = randomUUID();
    await fixture("insert into public.organizations(id,slug,name) values($1,$2,'Tamarack named analytics proof')", [org, small]);
    for (const [chapter, order] of [[small, 187125], [large, 187126]]) {
      await fixture("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,$3)", [chapter, org, order]);
    }
    for (let i = 0; i < users.length; ++i) {
      const user = users[i], chapter = i < 25 ? small : large, session = randomUUID();
      sessions.set(user, session);
      await fixture("insert into auth.users(id,email) values($1,$2)", [user, `${user}@example.invalid`]);
      await fixture("insert into public.member_profiles(id,full_name,chapter_id) values($1,'Named proof member',$2)", [user, chapter]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
      if (i < 51) await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
      await fixture("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
      await fixture("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
    }
    const otherOrg = randomUUID(); foreign = `named-foreign-${org.slice(0, 8)}`;
    await fixture("insert into public.organizations(id,slug,name) values($1,$2,'Tamarack other tenant proof')", [otherOrg, foreign]);
    await fixture("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,187127)", [foreign, otherOrg]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [otherOrg, users[52]]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[52], foreign]);
    await fixture("update public.member_profiles set chapter_id=$2 where id=$1", [users[52], foreign]);
    for (const [i, role] of ["coordinator", "advisor", "admin", "vp"].entries()) {
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$4)", [org, leaders[i], role, leaders[2]]);
    }
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$3),($1,$4,'admin',$3)", [org, steward, leaders[2], mixed]);
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values($1,$2,'steward')", [mixed, large]);
    await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'One-person unit')", [unit, org, large]);
    await fixture("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, large, target]);
    await scopeFixtureSteward(db, mixed, large, unit);
    await migrateLegacyStewardFixtures(db);
    await fixture("insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on) values($1,$2,'One-person committee','Proof',current_date-1)", [committee, large]);
    await fixture("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values($1,$2,$3)", [committee, large, target]);
    await fixture("update public.member_profiles set pulse_score_visible=false where id=$1", [target]);
    await fixture("insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,articles,status,deadline) values($1,$2,$3,'Overdue proof','other',$4,$5,'Step 2','Article 5','active',current_date-3)", [randomUUID(), target, `NAMED-${org}`, org, large]);
  }, 120000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("reset role; rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback").catch(() => {}); await db.end(); } });

  it.each([0, 1, 2, 3])("keeps 25 named rows and withholds all 26-member rows for leader role %s", async index => {
    const view = await as(leaders[index]);
    expect(rows(view, small)).toHaveLength(25);
    expect(rows(view, large)).toHaveLength(0);
    expect(view.chapterHealth.find(row => row.chapterId === large).memberCount).toBe(26);
    expect(rows(view, foreign)).toHaveLength(0);
    expect(view.members.every(row => row.organizationId === org)).toBe(true);
  });
  it("keeps authenticated execution and explicitly withholds it from service_role", async () => {
    const { rows: [grants] } = await db.query("select has_function_privilege('authenticated','public.get_organization_analytics_workspace()','execute') authenticated, has_function_privilege('service_role','public.get_organization_analytics_workspace()','execute') service");
    expect(grants).toEqual({ authenticated: true, service: false });
  });
  it("keeps covering stewardship in a large chapter, including opted-out case Urgent", async () => {
    expect(rows(await as(steward), large)).toHaveLength(26);
    expect(find(await as(steward), target, large)).toMatchObject({ scoreHidden: true, overallScore: null, participationScore: null, profileReadiness: null, followThrough: null, lastActivityAt: null, attention: "urgent", overdueCases: 1 });
  });
  it("does not let a higher role widen a steward's one-person unit in a large chapter", async () => {
    expect(rows(await as(mixed), large).map(row => row.id)).toEqual([`${target}:${large}`]);
  });
  it.each(["unit", "committee"])("a one-person %s for a leader never opens named rows in a large chapter", async scope => {
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [leaders[0], large]);
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values($1,$2,'coordinator')", [leaders[0], large]);
    await fixture(`insert into private.chapter_role_scopes(user_id,chapter_id,role,${scope === "unit" ? "unit_id" : "committee_id"}) values($1,$2,'coordinator',$3)`, [leaders[0], large, scope === "unit" ? unit : committee]);
    expect(rows(await as(leaders[0]), large)).toHaveLength(0);
  });
  it("uses active organization and chapter membership, then changes at the actual 25/26 boundary", async () => {
    await fixture("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [users[50], large]);
    expect(rows(await as(leaders[2]), large)).toHaveLength(25);
    expect(find(await as(leaders[2]), target, large)).toMatchObject({ scoreHidden: true, attention: "urgent" });
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users[51], large]);
    expect(rows(await as(leaders[2]), large)).toHaveLength(0);
    await fixture("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [users[51], org]);
    expect(rows(await as(leaders[2]), large)).toHaveLength(25);
  });
  it("does not change aggregate payloads when only the reader is replaced", async () => {
    const fixed = await as(leaders[2]);
    await db.query(predecessor);
    const old = await as(leaders[2]);
    for (const key of ["chapterHealth", "datasets", "layouts", "privacyThreshold", "chapterHealthFloor"]) expect(fixed[key]).toEqual(old[key]);
  });
});
