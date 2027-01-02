// @vitest-environment node
// #15799: the Advisor's list names the chapters each group covers, and a Regional rep is refused a
// group that sits inside a chapter. A region above chapters without a chapter yet may be assigned,
// and an assignment made before the rule can still be removed.
// #15983: a shared demo person can neither give nor take a region away; the demo refresh still can.
// #16464: the same rule applies to the Regional rep role itself, even for an ordinary target.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";

const NAME = "region_assignment_names_its_chapters";
const migration = loadMigrationSql(NAME);
const rollbackOf = name => readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8");
const FUNCTIONS = ["public.list_organization_group_role_anchors", "public.set_organization_group_role_anchor", "public.search_regional_rep_candidates", "public.get_chapter_access_workspace"];
const REFUSAL = "That group sits inside a chapter and covers no chapter. Choose a region above chapters. Nothing was changed.";

it("replaces the four functions behind their reviewed bodies, in one hosted-safe transaction", () => {
  expect(sourceTransactionProblem(migration)).toBeNull();
  for (const sql of [migration, rollbackOf(findMigrationName(NAME))]) {
    expect([...sql.matchAll(/^create (?:or replace )?function ([\w.]+)/gim)].map(match => match[1])).toEqual(FUNCTIONS);
    for (const name of FUNCTIONS) expect(sql).toContain(`('${name}(`);
    expect(sql).not.toMatch(/^\s*(?:grant|create table|alter table|create policy)\b/im);
  }
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("A region and the chapters it covers", () => {
  let db, org, chapters, groups, admin, advisor, rep;
  const query = (statement, args) => db.query(statement, args);
  async function as(actor, statement, args) {
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: "aal2" })]);
    await query("savepoint call");
    try {
      await query("set local role authenticated");
      const { rows } = await query(statement, args);
      await query("release savepoint call"); await query("reset role");
      return { code: "", value: rows[0]?.v };
    } catch (error) {
      await query("rollback to savepoint call"); await query("reset role");
      return { code: error.code, message: error.message, ...(error.hint ? { hint: error.hint } : {}) };
    }
  }
  const list = async (actor = advisor) => (await as(actor, "select public.list_organization_group_role_anchors($1) as v", [org])).value;
  const chaptersOf = async (actor) => Object.fromEntries((await list(actor)).groups.map(row => [row.name, row.chapters]));
  const set = (group, on = true, actor = advisor) => as(actor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) as v", [org, rep.id, group, on]);
  const workspace = async (chapter, search = "", page = 0) => as(advisor, "select public.get_chapter_access_workspace($1,$2,0,0,$3) as v", [chapter, page, search]);
  const held = async () => (await query("select group_id from private.organization_group_steward_roots where user_id=$1", [rep.id])).rows.map(row => row.group_id);
  const audited = async () => (await query("select count(*)::int as v from public.organization_audit_events where organization_id=$1 and event_type='group_role_anchor_changed'", [org])).rows[0].v;

  async function person(name) {
    const id = randomUUID(), session = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapters.north, name]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [org, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapters.north]);
    return { id, session };
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect(); await query("begin");
    org = randomUUID();
    const other = randomUUID();
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional Valley Union'),($2::uuid,$2::text,'Fictional Other Union')", [org, other]);
    chapters = Object.fromEntries(["north", "south", "beside"].map(name => [name, `region-${name}-${org}`]));
    let index = 9870;
    for (const [name, id] of Object.entries(chapters)) await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$2,$1,$3,$4)", [id, `Fictional ${name}`, org, index += 1]);
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Fictional foreign',$1,$2,9899)", [`region-foreign-${other}`, other]);
    admin = await person("Fictional Admin"); advisor = await person("Fictional Advisor"); rep = await person("Fictional Rep");
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin'),($1,$3,'advisor'),($1,$4,'regional_rep')", [org, admin.id, advisor.id, rep.id]);
    await query("set constraints all immediate");
    // root > region > [north > [inside, depot > fleet], district > south]; root > [empty, beside].
    const tree = (await query("select id, parent_id, chapter_id from private.organization_groups where organization_id = $1", [org])).rows;
    const root = tree.find(row => row.parent_id === null).id, north = tree.find(row => row.chapter_id === chapters.north).id;
    const add = async (parent, name) => {
      const id = randomUUID();
      await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,$4,'Region')", [org, id, parent, name]);
      return id;
    };
    const region = await add(root, "Region"), district = await add(region, "District");
    for (const [chapter, parent] of [[chapters.north, region], [chapters.south, district]]) await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, chapter, parent]);
    const unit = (await query("insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Depot','unit') returning id", [org, chapters.north])).rows[0].id;
    const depot = (await query("select id from private.organization_groups where unit_id=$1", [unit])).rows[0].id;
    groups = { root, north, region, district, empty: await add(root, "Empty"), inside: await add(north, "Inside"), fleet: await add(depot, "Fleet") };
    groups.deeper = await add(groups.inside, "Deeper");
  });
  afterEach(async () => { if (db) { await query("rollback"); await db.end(); } });

  it("names every chapter below a group at any depth, none beside it, and none for a group inside a chapter", async () => {
    const expected = { Region: ["Fictional north", "Fictional south"], District: ["Fictional south"], Empty: [], Inside: [], Deeper: [], Fleet: [] };
    expect(await chaptersOf(advisor)).toEqual(expected);
    expect(await chaptersOf(admin)).toEqual(expected);
    // The list and what the rep really covers agree.
    expect(await set(groups.region)).toMatchObject({ code: "", value: { changed: true } });
    const covered = await as(rep, "select public.regional_chapter_views($1) as v", [org]);
    expect(covered.value.chapters.map(row => row.name)).toEqual(expected.Region);
    expect((await as(rep, "select public.list_organization_group_role_anchors($1) as v", [org])).code).toBe("42501");
  });

  it("refuses a group inside a chapter or unit with the reason, for an Advisor and an Admin, and writes nothing", async () => {
    for (const actor of [advisor, admin]) for (const group of [groups.inside, groups.deeper, groups.fleet]) {
      expect(await set(group, true, actor)).toEqual({ code: "22023", message: REFUSAL });
    }
    for (const group of [groups.root, groups.north, randomUUID()]) expect((await set(group)).code).toBe("42501");
    expect(await held()).toEqual([]);
    expect(await audited()).toBe(0);
  });

  it("assigns a region above chapters that has none yet; the rep covers a chapter once it moves in", async () => {
    expect(await set(groups.empty)).toMatchObject({ code: "", value: { changed: true } });
    const views = () => as(rep, "select public.regional_chapter_views($1) as v", [org]);
    expect((await views()).value.count).toBe(0);
    await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, chapters.beside, groups.empty]);
    expect((await chaptersOf()).Empty).toEqual(["Fictional beside"]);
    expect((await views()).value.chapters.map(row => row.name)).toEqual(["Fictional beside"]);
  });

  it("names each found person's active chapters in this union, and nothing else about them", async () => {
    const search = async (name, actor = advisor) => as(actor, "select public.search_regional_rep_candidates($1,$2) as v", [org, name]);
    const twins = [await person("Fictional Twin"), await person("Fictional Twin")];
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [twins[1].id, chapters.south]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, status, revoked_at) values ($1, $2, 'revoked', now())", [twins[0].id, chapters.beside]);
    const found = (await search("fictional twin")).value;
    expect(Object.fromEntries(found.map(row => [row.userId, row]))).toEqual({
      [twins[0].id]: { userId: twins[0].id, name: "Fictional Twin", chapters: ["Fictional north"] },
      [twins[1].id]: { userId: twins[1].id, name: "Fictional Twin", chapters: ["Fictional north", "Fictional south"] },
    });
    expect((await search("Fictional Rep")).value).toEqual([]);
    expect((await search("Fi")).code).toBe("22023");
    expect((await search("Fictional", rep)).code).toBe("42501");
  });

  it("answers every role holder of the chapter, whatever page or search is open, and nobody of another", async () => {
    const people = { steward: await person("Fictional Zed"), coordinator: await person("fictional adams"), left: await person("Fictional Left"), beside: await person("Fictional Beside") };
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [people.beside.id, chapters.south]);
    const depot = (await query("select id from private.chapter_units where chapter_id=$1 and name='Depot'", [chapters.north])).rows[0].id;
    // The unit of a Steward is written after the role, in one transaction.
    await query("set constraints all deferred");
    for (const [name, role, chapter, unit] of [["steward", "steward", "north", depot], ["coordinator", "coordinator", "north", null], ["left", "coordinator", "north", null], ["beside", "coordinator", "south", null]]) {
      const given = await as(advisor, "select public.set_member_access_role($1,$2,$3,true,$4,null) as v", [people[name].id, chapters[chapter], role, unit]);
      expect([name, given.message, given.code]).toEqual([name, undefined, ""]);
    }
    await query("set constraints all immediate");
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [people.left.id, chapters.north]);
    const named = answer => answer.value.holders.rows.map(row => [row.role, row.name]);
    const all = [["coordinator", "fictional adams"], ["steward", "Fictional Zed"]];
    for (const [search, page] of [["", 0], ["Nobody of this name", 0], ["", 40]]) {
      const answer = await workspace(chapters.north, search, page);
      expect(answer.code).toBe("");
      expect(named(answer)).toEqual(all);
      expect(answer.value.holders.count).toBe(2);
    }
    expect(named(await workspace(chapters.south))).toEqual([["coordinator", "Fictional Beside"]]);
    // The same facts as the row on the member's own page.
    const page = (await workspace(chapters.north, "Fictional Zed")).value;
    expect(page.holders.rows[1]).toMatchObject({ ...page.grants[0], scopeName: "Depot", organizationGrantBacked: false });
    expect((await as(rep, "select public.get_chapter_access_workspace($1) as v", [chapters.north])).code).toBe("42501");
  });

  it("lists a Steward whose role rests on an organization grant, and says so", async () => {
    const steward = await person("Fictional Organization Steward");
    const depot = (await query("select id from private.chapter_units where chapter_id=$1 and name='Depot'", [chapters.north])).rows[0].id;
    await query("set constraints all deferred");
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'steward')", [org, steward.id]);
    // Such rows were carried over by a migration; a session writes no new ones.
    await query("set local session_replication_role=replica");
    await query("insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id,legacy_chapter_coverage) values ($1,$2,'steward',$3,$4,true)", [org, steward.id, chapters.north, depot]);
    await query("set local session_replication_role=origin");
    const { holders } = (await workspace(chapters.north)).value;
    expect(holders).toMatchObject({ count: 1, rows: [{ userId: steward.id, name: "Fictional Organization Steward", role: "steward", unitId: depot, scopeName: "Depot", legacyChapterCoverage: true, organizationGrantBacked: true }] });
    // Another chapter of the union does not list them.
    expect((await workspace(chapters.south)).value.holders).toEqual({ count: 0, rows: [] });
  });

  it("sends the first 200 of more role holders, by role and name, with the true count", async () => {
    await query("set constraints all deferred");
    const ids = Array.from({ length: 203 }, () => randomUUID());
    await query("insert into auth.users(id, email) select id, id || '@example.invalid' from unnest($1::uuid[]) id", [ids]);
    await query("update public.member_profiles p set chapter_id=$2, full_name='Fictional Holder ' || lpad(n::text, 3, '0') from unnest($1::uuid[]) with ordinality as given(id, n) where p.id=given.id", [ids, chapters.north]);
    await query("insert into public.organization_memberships(organization_id, user_id) select $2, unnest($1::uuid[])", [ids, org]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) select unnest($1::uuid[]), $2", [ids, chapters.north]);
    await query("set local session_replication_role=replica");
    await query("insert into public.member_roles(user_id, role) select unnest($1::uuid[]), 'coordinator'", [ids]);
    await query("insert into public.member_role_chapters(user_id, role, chapter_id) select unnest($1::uuid[]), 'coordinator', $2", [ids, chapters.north]);
    await query("set local session_replication_role=origin");
    const { holders } = (await workspace(chapters.north)).value;
    expect(holders.count).toBe(203);
    expect(holders.rows.map(row => row.name)).toEqual(Array.from({ length: 200 }, (_, index) => `Fictional Holder ${String(index + 1).padStart(3, "0")}`));
  });

  it("still removes an assignment made before the rule, once, with its audit entry", async () => {
    await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)", [org, rep.id, groups.inside]);
    expect((await list()).grants.find(row => row.userId === rep.id).groups).toEqual([groups.inside]);
    expect(await set(groups.inside, false)).toMatchObject({ code: "", value: { changed: true } });
    expect(await set(groups.inside, false)).toMatchObject({ code: "", value: { changed: false } });
    expect(await held()).toEqual([]);
    expect(await audited()).toBe(1);
    expect((await set(groups.inside)).code).toBe("22023");
  });

  async function demoPeople() {
    const given = await person("Fictional Demo Rep");
    const demo = { advisor: await person("Fictional Demo Advisor"), admin: await person("Fictional Demo Admin") };
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin'),($1,$3,'advisor'),($1,$4,'regional_rep')", [org, demo.admin.id, demo.advisor.id, given.id]);
    // The demo's own addresses; they belong to nobody else on a disposable database.
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    for (const [who, address] of [[demo.advisor, "priya.shah"], [demo.admin, "rosa.martinez"]]) {
      await query("update auth.users set email=$2 where id=$1", [who.id, `${address}@example.invalid`]);
    }
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    return { ...demo, given };
  }
  const refused = { code: "42501", message: "Shared demo regions are practice only.", hint: "shared-demo-practice-only" };

  it("refuses the demo's Advisor and Admin, for giving and for taking away, and nobody else", async () => {
    const demo = await demoPeople();
    const { given } = demo;
    const roots = async () => (await query("select user_id, group_id from private.organization_group_steward_roots where organization_id=$1 order by user_id", [org])).rows;
    const change = (actor, user, on) => as(actor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) as v", [org, user, groups.region, on]);

    for (const actor of [demo.advisor, demo.admin]) for (const user of [given.id, rep.id]) expect(await change(actor, user, true)).toEqual(refused);
    expect(await roots()).toEqual([]);

    // The demo refresh writes the table as an operator, without a person's session.
    await query("select set_config('request.jwt.claims', '{}', true)");
    await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)", [org, given.id, groups.region]);
    const seeded = [{ user_id: given.id, group_id: groups.region }];
    for (const actor of [demo.advisor, demo.admin]) expect(await change(actor, given.id, false)).toEqual(refused);
    expect(await roots()).toEqual(seeded);
    expect(await audited()).toBe(0);
    // Reading the list stays open to them.
    expect((await as(demo.advisor, "select public.list_organization_group_role_anchors($1) as v", [org])).code).toBe("");

    // Outside the demo nothing changes, for the demo's rep too.
    for (const actor of [advisor, admin]) {
      expect(await change(actor, given.id, false)).toEqual({ code: "", value: { changed: true } });
      expect(await change(actor, given.id, true)).toEqual({ code: "", value: { changed: true } });
      expect(await change(actor, rep.id, true)).toEqual({ code: "", value: { changed: true } });
      expect(await change(actor, rep.id, false)).toEqual({ code: "", value: { changed: true } });
    }
    expect(await roots()).toEqual(seeded);
  });

  it("keeps the Regional rep role itself practice-only for shared Advisors and Admins", async () => {
    const candidate = await person("Fictional Candidate");
    const demo = await demoPeople();
    const change = (actor, user, on) => as(actor, "select public.set_member_organization_role($1,'regional_rep',$2) as v", [user.id, on]);
    const notices = async () => (await query(
      "select copy_key from public.member_notifications where user_id = any($1::uuid[]) and copy_key in ('role.given.regional_rep','role.ended') order by copy_key",
      [[candidate.id, rep.id, demo.given.id]],
    )).rows.map(row => row.copy_key);
    expect(await set(groups.region)).toMatchObject({ value: { changed: true } });
    for (const actor of [demo.advisor, demo.admin]) {
      expect(await change(actor, candidate, true)).toEqual(refused);
      expect(await change(actor, rep, false)).toEqual(refused);
      expect(await change(actor, demo.given, false)).toEqual(refused);
    }
    expect(await held()).toEqual([groups.region]);
    expect((await list()).grants.map(row => row.userId).sort()).toEqual([rep.id, demo.given.id].sort());
    expect(await notices()).toEqual([]);
    const expected = [];
    for (const actor of [advisor, admin]) {
      expect(await change(actor, candidate, true)).toMatchObject({ code: "", value: { changed: true } });
      expect(await change(actor, candidate, true)).toMatchObject({ code: "", value: { changed: false } });
      expected.push("role.given.regional_rep");
      expect(await notices()).toEqual(expected);
      expect(await change(actor, candidate, false)).toMatchObject({ code: "", value: { changed: true } });
      expected.unshift("role.ended");
      expect(await notices()).toEqual(expected);
    }
  });

  it("lists a union of 400 groups and 300 chapters well inside the statement limit", async () => {
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) select 'bulk-'||n||'-'||$1::text,'Fictional bulk '||n,'bulk-'||n||'-'||$1::text,$1::uuid,20000+n from generate_series(1,300) n", [org]);
    await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) select $1,gen_random_uuid(),$2,'Bulk region '||n,'Region' from generate_series(1,400) n", [org, groups.region]);
    await query(`update private.organization_groups child set parent_id = home.id from (select id, row_number() over (order by id) as n from private.organization_groups where organization_id=$1 and name like 'Bulk region%') home,
      (select id, row_number() over (order by id) as n from private.organization_groups where organization_id=$1 and chapter_id like 'bulk-%') bulk where child.id = bulk.id and child.organization_id=$1 and home.n = bulk.n`, [org]);
    await query("set local statement_timeout = '3s'");
    const named = await chaptersOf();
    expect(named.Region).toHaveLength(302);
    expect(Object.values(named).filter(names => names.length === 1)).toHaveLength(301);
  }, 30000);

  it("rolls back to #15703's functions and applies again", async () => {
    const run = async (sql) => {
      await query("set local search_path = ''");
      await query(sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, ""));
      await query("set local search_path = \"$user\", public, extensions");
    };
    const bodies = async () => (await query("select p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as hash from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f' order by 1")).rows;
    const later = laterMigrationsNaming(findMigrationName(NAME), FUNCTIONS).map(({ name }) => name);
    // #16383: these stand on a file that names one of these functions.
    later.push(findMigrationName("name_searches_in_a_very_large_chapter"), findMigrationName("name_searches_nothing_left_after_folding"));
    // This edition's role names and notice sentences stand on that file too.
    later.push(findMigrationName("notice_sentences_in_this_editions_words"), ...filesStandingOn("notice_sentences_in_this_editions_words"));
    later.splice(0, later.length, ...[...new Set(later)].sort());
    const installed = await bodies();
    for (const name of [...later].reverse()) await run(rollbackOf(name));
    await run(rollbackOf(findMigrationName(NAME)));
    expect((await list()).groups[0]).not.toHaveProperty("chapters");
    expect((await as(advisor, "select public.get_chapter_access_workspace($1) as v", [chapters.north])).value).not.toHaveProperty("holders");
    expect(await set(groups.inside)).toMatchObject({ code: "", value: { changed: true } });
    expect(await set(groups.inside, false)).toMatchObject({ code: "" });
    await run(migration);
    for (const name of later) await run(loadMigrationSql(name));
    expect(await bodies()).toEqual(installed);
  });
});
