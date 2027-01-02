// @vitest-environment node
// #15912: a workplace issue whose worksite was removed later reads "No
// worksite", and no choice of the worksite filter found it. The list takes one
// more question for it; the six names the website and the phones send today
// must get exactly the answer of before.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "workplace_issues_without_a_worksite_can_be_listed";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = () => inTransaction(loadMigrationSql(FRAGMENT));
const undo = () => inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
const SEVEN = "public.list_chapter_workplace_issues(text,text[],uuid,boolean,jsonb,integer,boolean)";
const SIX = "public.list_chapter_workplace_issues(text,text[],uuid,boolean,jsonb,integer)";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("workplace issues without a worksite, on an owned disposable database", () => {
  let db;
  const org = randomUUID(), chapter = `sites-${org}`, away = `sites-away-${org}`;
  const users = {}, issue = {};
  const dock = randomUUID(), night = randomUUID();

  async function person(name, home, role = null) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, home]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, home, `Fictional ${name}`]);
    if (role) await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, user.id, role]);
  }
  async function as(name, sql, args) {
    await db.query("savepoint asked");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: users[name].id, role: "authenticated", session_id: users[name].session, aal: "aal2" })]);
      await db.query("set local role authenticated");
      const { rows: [{ v }] } = await db.query(sql, args);
      await db.query("reset role"); await db.query("release savepoint asked");
      return v;
    } catch (error) { await db.query("rollback to savepoint asked"); await db.query("release savepoint asked"); return { code: error.code, hint: error.hint }; }
  }
  // As the website and the phones in use call it: six names, no more.
  const today = (name, { status = null, unit = null, other = false, before = null, limit = 50 } = {}) => as(name,
    "select public.list_chapter_workplace_issues(p_chapter_id=>$1,p_status=>$2::text[],p_worksite_unit_id=>$3,p_worksite_other=>$4,p_before=>$5::jsonb,p_limit=>$6) v",
    [chapter, status, unit, other, before && JSON.stringify(before), limit]);
  const none = (name, { status = null, before = null, limit = 50, unit = null, other = false } = {}) => as(name,
    "select public.list_chapter_workplace_issues(p_chapter_id=>$1,p_status=>$2::text[],p_worksite_unit_id=>$3,p_worksite_other=>$4,p_before=>$5::jsonb,p_limit=>$6,p_worksite_none=>true) v",
    [chapter, status, unit, other, before && JSON.stringify(before), limit]);
  const ids = (answer) => answer.issues.map((row) => row.id);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "workplace-issues-no-worksite-proof" });
    await db.connect(); await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Sites Local')", [org]);
    for (const home of [chapter, away]) await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9973)", [home, org]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,'Fictional Loading Dock','worksite'),($4::uuid,$2,$3,'Fictional Night Shift','unit')", [dock, org, chapter, night]);
    await person("member", chapter);
    await person("steward", chapter, "steward");
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [users.steward.id, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [users.steward.id, chapter]);
    await scopeFixtureSteward(db, users.steward.id, chapter, night);
    await db.query("update public.platform_setting_definitions set release_at=null where key='features.steward.workplace_issues'");
    const { rows: [{ d }] } = await db.query("select (now() at time zone 'America/New_York')::date::text d");
    const log = async (name, place, daysAgo = 0) => {
      const { rows: [{ on }] } = await db.query("select ($1::date - $2::int)::text as on", [d, daysAgo]);
      const answer = await as("steward", "select public.save_chapter_workplace_issue(null,$1::jsonb,null,null,$2) v", [JSON.stringify({ chapterId: chapter, title: `Fictional ${name}`, description: "Fictional details", raisedOn: on, ...place }), randomUUID()]);
      expect(answer.id, `${name}: ${JSON.stringify(answer)}`).toBeTruthy();
      issue[name] = answer.id;
    };
    await log("atNight", { worksiteUnitId: night });
    await log("elsewhere", { worksiteOther: "Fictional parking lot" });
    await log("dockOld", { worksiteUnitId: dock }, 3);
    await log("dockNew", { worksiteUnitId: dock }, 1);
    // The worksite is removed; its issues stay, without one.
    await db.query("set local session_replication_role = replica");
    await db.query("update private.chapter_workplace_issues set worksite_unit_id=null where worksite_unit_id=$1", [dock]);
    await db.query("set local session_replication_role = origin");
    const { rows: [{ revision }] } = await db.query("select revision from private.chapter_workplace_issues where id=$1", [issue.dockOld]);
    expect(await as("steward", "select public.set_chapter_workplace_issue_status($1,'closed','Fictional repair done',$2) v", [issue.dockOld, revision])).toMatchObject({ status: "closed" });
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("finds the issues without a worksite, and counts only them", async () => {
    const found = await none("steward");
    expect(ids(found)).toEqual([issue.dockNew, issue.dockOld]);
    expect(found.counts).toEqual({ open: 1, in_progress: 0, closed: 1 });
    expect(ids(await none("steward", { status: ["closed"] }))).toEqual([issue.dockOld]);
    // The three questions exclude each other; two at once find nothing.
    expect(ids(await none("steward", { unit: night }))).toEqual([]);
    expect(ids(await none("steward", { other: true }))).toEqual([]);
  });

  it("pages through them", async () => {
    const first = await none("steward", { limit: 1 });
    expect(ids(first)).toEqual([issue.dockNew]);
    const second = await none("steward", { limit: 1, before: first.nextBefore });
    expect(ids(second)).toEqual([issue.dockOld]);
    expect(second.nextBefore).toBeNull();
  });

  it("refuses the same people as before", async () => {
    expect(await none("member")).toEqual(await today("member"));
    expect((await none("member")).code).toMatch(/^(?:42501|P0002)$/u);
  });

  it("answers today's calls word for word as the former function does", async () => {
    const calls = [{}, { status: ["open"] }, { status: ["closed", "in_progress"] }, { unit: night }, { unit: dock }, { other: true }, { limit: 2 }, { limit: 0 }];
    const now = [];
    for (const asked of calls) now.push(await today("steward", asked));
    const page = await today("steward", { limit: 2 });
    now.push(await today("steward", { limit: 2, before: page.nextBefore }), await today("member"));
    expect(ids(now[0])).toHaveLength(4);
    await db.query(undo());
    const former = [];
    for (const asked of calls) former.push(await today("steward", asked));
    former.push(await today("steward", { limit: 2, before: page.nextBefore }), await today("member"));
    expect(now).toEqual(former);
    // As this one is asked by position, too.
    expect(await as("steward", "select public.list_chapter_workplace_issues($1,null,null,false,null,50) v", [chapter])).toEqual(now[0]);
  });

  it("is one function, closed to people who are not signed in and to the server's own key", async () => {
    const { rows } = await db.query("select oid::regprocedure::text as name from pg_proc where proname='list_chapter_workplace_issues'");
    expect(rows).toHaveLength(1);
    const { rows: [grants] } = await db.query("select has_function_privilege('anon',$1,'execute') anon, has_function_privilege('service_role',$1,'execute') service, has_function_privilege('authenticated',$1,'execute') signed_in", [SEVEN]);
    expect(grants).toEqual({ anon: false, service: false, signed_in: true });
  });

  it("goes on, comes off and goes on again with nothing else changed", async () => {
    if (laterMigrationsNaming(findMigrationName(FRAGMENT), ["public.list_chapter_workplace_issues"]).some((entry) => entry.hits.length)) return;
    const after = await schemaDigest(db);
    await db.query(undo());
    const before = await schemaDigest(db);
    expect(before.functions).not.toEqual(after.functions);
    expect({ ...before, functions: 0 }).toEqual({ ...after, functions: 0 });
    expect((await db.query("select to_regprocedure($1) as gone, to_regprocedure($2) is not null as back", [SEVEN, SIX])).rows).toEqual([{ gone: null, back: true }]);
    await db.query(forward());
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);

  it.each(["a changed text", "a second function of the name"])("stops, on and off, at %s", async (kind) => {
    for (const [first, text] of [[null, undo()], [undo(), forward()]]) {
      await db.query("savepoint drift");
      if (first) await db.query(first);
      if (kind === "a changed text") {
        const { rows: [{ t }] } = await db.query("select pg_get_functiondef(oid) t from pg_proc where proname='list_chapter_workplace_issues'");
        await db.query(t.replace("not between 1 and 100", "not between 1 and 101"));
      } else await db.query("create function public.list_chapter_workplace_issues(p_chapter_id text) returns jsonb language sql as $f$ select null::jsonb $f$");
      await db.query("savepoint changed");
      await expect(db.query(text)).rejects.toMatchObject({ code: "55000", message: "unreviewed function: public.list_chapter_workplace_issues" });
      await db.query("rollback to savepoint drift");
    }
  }, 60000);
});
