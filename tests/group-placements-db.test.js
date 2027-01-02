// @vitest-environment node
// #9491: an Admin, Coordinator or President places somebody in a department or another group below a unit or a
// chapter, moves them, or takes them out. The officer reaches the chapters of 034000 and none beside them. A
// placement opens nobody's file: only somebody in the unit can be placed below it, and leaving the unit ends it.
// The same migration carries the settings screen's read and two follow-ups of 034000.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const NAME = "group_placements_and_settings_screen";
const migration = loadMigrationSql(NAME);
const rollback = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");
const names = (sql, pattern) => [...sql.matchAll(pattern)].map(match => match[1]).sort();

it("replaces six functions behind their reviewed bodies, in one hosted-safe transaction, and can be undone", () => {
  expect(sourceTransactionProblem(migration)).toBeNull();
  const replaced = names(migration, /^create or replace function ([\w.]+)/gim);
  expect(replaced).toEqual([
    "private.account_lifecycle_export_additional_domains",
    "private.mirror_unit_organization_group",
    "private.place_chapter_unit_member",
    "private.remember_unit_organization_group",
    "public.get_organization_group_settings",
    "public.list_nested_organization_group_children",
  ]);
  for (const name of replaced) expect(migration).toContain(`('${name}(`);
  expect(names(rollback, /^create or replace function ([\w.]+)/gim)).toEqual(replaced);
  expect(names(rollback, /^drop function ([\w.]+)/gim)).toEqual(names(migration, /^create function ([\w.]+)/gim));
  expect(migration).not.toMatch(/release_at|platform_setting_definitions/);
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("people in departments and other groups", () => {
  let db, org, other, chapters, groups, units, people;
  const q = (sql, args) => db.query(sql, args);
  const one = async (sql, args) => (await q(sql, args)).rows[0]?.v;
  const owner = async () => { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); };

  // One statement as the signed-in person: its value, or its error code. A refusal leaves nothing behind.
  async function as(actor, sql, args = [], aal = "aal2") {
    await owner();
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
    await q("savepoint call");
    try {
      await q("set local role authenticated");
      const { rows } = await q(sql, args);
      await q("release savepoint call");
      return { code: "", value: rows[0]?.v };
    } catch (error) {
      await q("rollback to savepoint call");
      return { code: error.code, message: error.message };
    } finally {
      await owner();
    }
  }
  const read = (actor, hat, group, { find = null, offset = 0, limit = 25, tenant = org, aal } = {}) =>
    as(actor, "select public.get_group_placements($1,$2,$3,$4,$5,$6) v", [hat, tenant, group, find, offset, limit], aal);
  const set = (actor, hat, person, from, to, tenant = org, aal) =>
    as(actor, "select public.set_group_placement($1,$2,$3,$4,$5) v", [hat, tenant, person.id, from, to], aal);
  const place = async (person, group) => { await owner(); await q("insert into private.organization_group_members(organization_id,group_id,user_id,chapter_id) values($1,$2,$3,'')", [org, group, person.id]); };
  const placed = async person => (await q(`select g.name from private.organization_group_members m join private.organization_groups g
    on g.organization_id = m.organization_id and g.id = m.group_id where m.user_id = $1 order by g.name`, [person.id])).rows.map(row => row.name);
  const audits = async (type = "group_placement_changed") => (await q(
    "select actor_user_id, metadata from public.organization_audit_events where event_type = $1 and organization_id = $2 order by created_at, metadata::text", [type, org])).rows;

  async function person(tenant, chapter, name, more = []) {
    const id = randomUUID(), session = randomUUID();
    await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await q("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [tenant, id]);
    for (const at of [chapter, ...more]) await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id, at]);
    return { id, session };
  }
  async function holds(actor, role, chapter) {
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [actor.id, role, chapter]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [actor.id, role, chapter]);
    return actor;
  }
  const holdsAll = (actor, role, tenant = org) => q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [tenant, actor.id, role]);
  const assign = (actor, role, group, home) => q(`insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id)
    values($1,$2,$3,$4,$5)`, [org, actor.id, role, group, home]);
  async function group(parent, name, kind = "department") {
    const id = randomUUID();
    await q("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,$4,$5)", [org, id, parent, name, kind]);
    return id;
  }
  async function unit(chapter, name) {
    const id = await one("insert into private.chapter_units(organization_id,chapter_id,name,kind) values($1,$2,$3,'unit') returning id v", [org, chapter, name]);
    return { id, group: await one("select id v from private.organization_groups where unit_id=$1", [id]) };
  }
  const inUnit = (person_, unit_, chapter) => q("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit_.id, chapter, person_.id]);

  async function stewardOf(unit_, name) {
    const steward = await person(org, chapters.north, name);
    await q("set constraints all deferred");
    await holds(steward, "steward", chapters.north);
    await q("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [steward.id, chapters.north, unit_.id]);
    await q("set constraints all immediate");
    return steward;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await q("begin");
    [org, other] = [randomUUID(), randomUUID()];
    chapters = Object.fromEntries(["home", "north", "south", "beside"].map(name => [name, `placed-${name}-${org}`]));
    chapters.foreign = `placed-foreign-${other}`;
    await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, other]);
    let index = 9900;
    for (const [name, id] of Object.entries(chapters)) {
      index += 1;
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, `Fictional ${name}`, name === "foreign" ? other : org, index]);
    }
    // root > region > [north > [Depot > [Fleet > Night crew, Workshop], Yard > Gate, Volunteers], south], root > [home, beside].
    const tree = (await q("select id,parent_id,chapter_id from private.organization_groups where organization_id=$1", [org])).rows;
    const root = tree.find(row => !row.parent_id).id;
    const at = name => tree.find(row => row.chapter_id === chapters[name]).id;
    const region = await group(root, "Region", "region");
    for (const name of ["north", "south"]) await q("update private.organization_groups set parent_id=$2 where id=$1", [at(name), region]);
    units = { depot: await unit(chapters.north, "Depot"), yard: await unit(chapters.north, "Yard") };
    const fleet = await group(units.depot.group, "Fleet");
    groups = {
      root, region, north: at("north"), beside: at("beside"), depot: units.depot.group, fleet,
      night: await group(fleet, "Night crew", "shift"), workshop: await group(units.depot.group, "Workshop"),
      gate: await group(units.yard.group, "Gate"), volunteers: await group(at("north"), "Volunteers", "group"),
      besideTeam: await group(at("beside"), "Beside team", "group"),
    };
    people = {
      ana: await person(org, chapters.north, "Ana Fictional"),
      benito: await person(org, chapters.north, "Benito Fictional"),
      yardhand: await person(org, chapters.north, "Yolanda Fictional"),
      besider: await person(org, chapters.beside, "Beside Fictional"),
      admin: await person(org, chapters.home, "Fictional Admin"),
      regional: await holds(await person(org, chapters.home, "Fictional Regional"), "coordinator", chapters.home),
      regionalVp: await holds(await person(org, chapters.home, "Fictional Regional President"), "vp", chapters.home),
      north: await holds(await person(org, chapters.north, "Fictional North Coordinator"), "coordinator", chapters.north),
      northVp: await holds(await person(org, chapters.north, "Fictional North President"), "vp", chapters.north),
      northAdmin: await holds(await person(org, chapters.north, "Fictional North Admin"), "admin", chapters.north),
      sibling: await holds(await person(org, chapters.beside, "Fictional Beside Coordinator"), "coordinator", chapters.beside),
      foreign: await person(other, chapters.foreign, "Fictional Foreign Admin"),
    };
    await holdsAll(people.admin, "admin");
    await holdsAll(people.foreign, "admin", other);
    await q("set constraints all immediate");
    await assign(people.regional, "coordinator", region, chapters.home);
    await assign(people.regionalVp, "vp", region, chapters.home);
    for (const name of ["ana", "benito"]) await inUnit(people[name], units.depot, chapters.north);
    await inUnit(people.yardhand, units.yard, chapters.north);
  });
  afterEach(async () => { if (db) { await q("rollback"); await db.end(); } });

  it("refuses everybody who does not reach the chapter, with one answer, and writes nothing", async () => {
    await place(people.ana, groups.fleet);
    const steward = await stewardOf(units.depot, "Fictional Steward");
    const advisor = await person(org, chapters.home, "Fictional Advisor");
    await holdsAll(advisor, "advisor");
    // Another region, with a chapter of its own.
    const west = await group(groups.root, "West", "region");
    const westerner = await holds(await person(org, chapters.home, "Fictional West Coordinator"), "coordinator", chapters.home);
    await assign(westerner, "coordinator", west, chapters.home);
    // Officers who were: the assignment removed, the role taken away, the membership ended.
    const former = await holds(await person(org, chapters.home, "Fictional Former"), "coordinator", chapters.home);
    const stripped = await holds(await person(org, chapters.home, "Fictional Stripped"), "coordinator", chapters.home);
    await assign(stripped, "coordinator", groups.region, chapters.home);
    await q("delete from public.member_role_chapters where user_id=$1", [stripped.id]);
    const left = await holds(await person(org, chapters.north, "Fictional Left"), "vp", chapters.north);
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [left.id]);
    const attempts = [
      ["a member", people.benito, "coordinator"], ["a Steward", steward, "steward"], ["a Steward naming another role", steward, "coordinator"],
      ["an Advisor", advisor, "advisor"], ["an Advisor naming Admin", advisor, "admin"], ["an officer of another region", westerner, "coordinator"],
      ["an officer of a sibling chapter", people.sibling, "coordinator"], ["a former officer", former, "coordinator"],
      ["an officer without the role", stripped, "coordinator"], ["an officer who left", left, "vp"],
      ["a Coordinator naming President", people.regional, "vp"], ["a Coordinator naming Admin", people.north, "admin"],
      ["no role", people.regional, null], ["another organization's Admin", people.foreign, "admin"],
    ];
    for (const [who, actor, hat] of attempts) {
      for (const tenant of actor === people.foreign ? [org, other] : [org]) {
        const answers = [await read(actor, hat, groups.fleet, { tenant }), await set(actor, hat, people.benito, null, groups.fleet, tenant),
          await set(actor, hat, people.ana, groups.fleet, null, tenant), await set(actor, hat, people.ana, groups.fleet, groups.workshop, tenant)];
        for (const answer of answers) expect(answer, who).toEqual({ code: "42501", message: "group unavailable" });
      }
    }
    // The same refusal for a group that does not exist or lies above the chapters: it says nothing about which.
    for (const target of [randomUUID(), groups.region, groups.root, null]) {
      expect(await read(people.admin, "admin", target)).toEqual({ code: "42501", message: "group unavailable" });
      if (target) expect(await set(people.admin, "admin", people.ana, null, target)).toEqual({ code: "42501", message: "group unavailable" });
    }
    expect(await placed(people.ana)).toEqual(["Depot", "Fleet"]);
    expect(await placed(people.benito)).toEqual(["Depot"]);
    expect(await audits()).toEqual([]);
  });

  it("refuses a PIN session, a sign-in without the second step, and a signed-out caller", async () => {
    const calls = [aal => read(people.regional, "coordinator", groups.fleet, { aal }), aal => set(people.regional, "coordinator", people.ana, null, groups.fleet, org, aal)];
    expect((await calls[0]()).code).toBe("");
    await q("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [people.regional.session, people.regional.id]);
    await q("update public.platform_setting_definitions set release_at=null where key='features.security.member_pin_restricted_sessions'");
    expect(await one("select private.member_pin_restriction_applies($1) v", [people.regional.id])).toBe(true);
    for (const call of calls) expect((await call()).code).toBe("42501");
    await q("delete from private.member_pin_sessions where user_id=$1", [people.regional.id]);
    for (const call of calls) expect((await call("aal1")).code).toBe("42501");
    expect((await as({ id: null, session: null }, "select public.get_group_placements('admin',$1,$2) v", [org, groups.fleet])).code).toBe("42501");
    await q("savepoint anon");
    await q("set local role anon");
    await expect(q("select public.set_group_placement('admin',$1,$2,null,$3)", [org, people.ana.id, groups.fleet])).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint anon");
    expect(await placed(people.ana)).toEqual(["Depot"]);
  });

  it("answers for the organization the session is in when one account belongs to two", async () => {
    // Admin of both organizations, with the second one selected.
    const both = await person(other, chapters.foreign, "Fictional Both");
    await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [org, both.id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [both.id, chapters.north]);
    for (const tenant of [org, other]) await holdsAll(both, "admin", tenant);
    for (const tenant of [org, other]) {
      expect((await read(both, "admin", groups.fleet, { tenant })).code, tenant).toBe("42501");
      expect((await set(both, "admin", people.ana, null, groups.fleet, tenant)).code, tenant).toBe("42501");
    }
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [both.id, chapters.north]);
    expect((await read(both, "admin", groups.fleet, { tenant: other })).code).toBe("42501");
    expect((await set(both, "admin", people.ana, null, groups.fleet)).value).toMatchObject({ changed: true });
  });

  it("lets every officer who reaches the chapter place, move and take out, once, with one audit entry each", async () => {
    for (const [name, hat] of [["admin", "admin"], ["regional", "coordinator"], ["regionalVp", "vp"], ["north", "coordinator"], ["northVp", "vp"], ["northAdmin", "admin"]]) {
      const actor = people[name], mine = async () => (await audits()).filter(row => row.actor_user_id === actor.id);
      expect(await set(actor, hat, people.ana, null, groups.fleet), name).toMatchObject({ code: "", value: { changed: true, groupId: groups.fleet } });
      // The answer was lost and the press repeated.
      expect((await set(actor, hat, people.ana, null, groups.fleet)).value).toMatchObject({ changed: false });
      expect(await placed(people.ana)).toEqual(["Depot", "Fleet"]);
      expect((await set(actor, hat, people.ana, groups.fleet, groups.workshop)).value).toMatchObject({ changed: true });
      expect((await set(actor, hat, people.ana, groups.fleet, groups.workshop)).value).toMatchObject({ changed: false });
      expect(await placed(people.ana)).toEqual(["Depot", "Workshop"]);
      expect((await set(actor, hat, people.ana, groups.workshop, null)).value).toMatchObject({ changed: true });
      expect((await set(actor, hat, people.ana, groups.workshop, null)).value).toMatchObject({ changed: false });
      expect(await placed(people.ana)).toEqual(["Depot"]);
      const written = await mine();
      expect(written).toHaveLength(3);
      expect(written.map(row => row.metadata)).toEqual(expect.arrayContaining([
        { userId: people.ana.id, chapterId: chapters.north, entityType: "group", entityId: groups.fleet, action: "place" },
        { userId: people.ana.id, chapterId: chapters.north, entityType: "group", entityId: groups.workshop, sourceId: groups.fleet, action: "move" },
        { userId: people.ana.id, chapterId: chapters.north, entityType: "group", entityId: groups.workshop, action: "take_out" },
      ]));
    }
  });

  it("serves an organization Admin with no chapter, and reads a large chapter within a second whatever the row counts say", async () => {
    await q("update public.member_profiles set chapter_id=null where id=$1", [people.admin.id]);
    expect((await set(people.admin, "admin", people.ana, null, groups.fleet)).value).toMatchObject({ changed: true });
    expect((await read(people.admin, "admin", groups.fleet)).value.people.map(row => row.name)).toEqual(["Ana Fictional"]);
    // 5,000 more members, added without the per-row triggers of a real sign-up.
    await q("set local session_replication_role = replica");
    await q(`create temporary table crowd on commit drop as select gen_random_uuid() as id, n from generate_series(1, 5000) n`);
    await q("insert into auth.users(id,email) select id, id || '@example.invalid' from crowd");
    await q("insert into public.member_profiles(id,full_name,chapter_id) select id, 'Crowd Member ' || n, $1 from crowd on conflict(id) do update set full_name=excluded.full_name, chapter_id=excluded.chapter_id", [chapters.north]);
    await q("insert into public.organization_memberships(organization_id,user_id) select $1, id from crowd", [org]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id) select id, $1 from crowd", [chapters.north]);
    await q("set local session_replication_role = origin");
    // With the row counts as they happen to be, and with fresh ones: the first case took 3.6 s for these 5,000.
    const seconds = async work => { const start = performance.now(); await work(); return (performance.now() - start) / 1000; };
    for (const counts of ["as they are", "fresh"]) {
      if (counts === "fresh") { await owner(); await q("analyze public.organization_memberships, public.member_chapter_memberships, public.member_profiles"); }
      for (const [find, total] of [["crowd member 4999", 1], ["crowd", 5000], [null, 0]]) {
        const once = () => seconds(async () => expect((await read(people.north, "coordinator", groups.volunteers, { find })).value.total).toBe(total));
        expect(Math.min(await once(), await once()), `${find}, row counts ${counts}`).toBeLessThan(1);
      }
    }
  });

  it("places only people of the unit above, or of the chapter where there is none, and never in the chapter or unit itself", async () => {
    for (const [who, target] of [["yardhand", "fleet"], ["besider", "fleet"], ["besider", "volunteers"], ["foreign", "volunteers"]]) {
      expect((await set(people.admin, "admin", people[who], null, groups[target])).code, `${who} ${target}`).toBe("22023");
    }
    for (const target of ["north", "depot"]) {
      expect((await set(people.admin, "admin", people.ana, null, groups[target])).code, target).toBe("22023");
      expect((await read(people.admin, "admin", groups[target])).value).toEqual({ groupId: groups[target], places: false });
    }
    expect((await set(people.admin, "admin", people.ana, groups.depot, null)).code).toBe("22023");
    for (const [from, to] of [[null, null], [groups.fleet, groups.fleet]]) expect((await set(people.admin, "admin", people.ana, from, to)).code).toBe("22023");
    // Somebody whose membership has lapsed.
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.benito.id]);
    expect((await set(people.admin, "admin", people.benito, null, groups.fleet)).code).toBe("22023");
    // Anybody in the chapter can join a group that hangs straight below it, and a person can be in several.
    for (const who of ["ana", "yardhand"]) expect((await set(people.regional, "coordinator", people[who], null, groups.volunteers)).code).toBe("");
    expect((await set(people.regional, "coordinator", people.ana, null, groups.night)).code).toBe("");
    expect(await placed(people.ana)).toEqual(["Depot", "Night crew", "Volunteers"]);
    // From one unit's department to another's: only for somebody in both units.
    expect((await set(people.regional, "coordinator", people.ana, groups.night, groups.gate)).code).toBe("22023");
    await inUnit(people.ana, units.yard, chapters.north);
    expect((await set(people.regional, "coordinator", people.ana, groups.night, groups.gate)).value).toMatchObject({ changed: true });
  });

  it("leaves somebody where they are when another officer moved them first", async () => {
    await place(people.ana, groups.fleet);
    expect((await set(people.north, "coordinator", people.ana, groups.fleet, groups.night)).code).toBe("");
    expect(await set(people.regional, "coordinator", people.ana, groups.fleet, groups.workshop)).toMatchObject({ code: "PT409" });
    expect(await placed(people.ana)).toEqual(["Depot", "Night crew"]);
    // Moved into a group they are in already: one placement is left.
    await place(people.ana, groups.workshop);
    expect((await set(people.regional, "coordinator", people.ana, groups.night, groups.workshop)).value).toMatchObject({ changed: true });
    expect(await placed(people.ana)).toEqual(["Depot", "Workshop"]);
  });

  it("lists who is here, finds people of the same unit, and says where they can go", async () => {
    await place(people.ana, groups.fleet);
    await place(people.ana, groups.night);
    const here = (await read(people.regional, "coordinator", groups.fleet)).value;
    expect(here).toMatchObject({ groupId: groups.fleet, places: true, total: 1, hasMore: false, within: { name: "Depot", kind: "unit" } });
    expect(here.people).toEqual([{ userId: people.ana.id, name: "Ana Fictional", here: true, sameName: false, also: ["Night crew"] }]);
    expect(here.moveTo).toEqual([{ id: groups.night, path: "Fleet / Night crew" }, { id: groups.workshop, path: "Workshop" }]);
    const found = (await read(people.regional, "coordinator", groups.fleet, { find: " FICTIONAL " })).value;
    expect(found.people.map(row => [row.name, row.here])).toEqual([["Ana Fictional", true], ["Benito Fictional", false]]);
    // The unit's people only: nobody of the other unit, though the officer reaches the whole chapter.
    expect((await read(people.regional, "coordinator", groups.fleet, { find: "Yolanda" })).value).toMatchObject({ total: 0, people: [] });
    const volunteers = (await read(people.north, "coordinator", groups.volunteers, { find: "Yolanda" })).value;
    expect(volunteers).toMatchObject({ within: { name: "Fictional north", kind: "chapter" }, moveTo: [] });
    expect(volunteers.people.map(row => row.also)).toEqual([["Yard"]]);
    // Straight below the chapter, the departments somebody is in are named beside the unit.
    expect((await read(people.north, "coordinator", groups.volunteers, { find: "Ana" })).value.people.map(row => row.also)).toEqual([["Depot", "Fleet", "Night crew"]]);
    // Accents and invisible characters make no difference, in the name or in what is typed.
    await q("update public.member_profiles set full_name = $2 where id = $1", [people.benito.id, "Bénito  Ficti\u200bonal"]);
    for (const find of ["benito fictional", "BÉNITO", "Be\u0301nito"]) {
      expect((await read(people.north, "coordinator", groups.fleet, { find })).value.people.map(row => row.userId), find).toEqual([people.benito.id]);
    }
    // An accent typed by itself finds nobody, not the people who are here; an invisible character is still no search (#16383).
    for (const find of ["\u0301", " \u0301 "]) expect((await read(people.north, "coordinator", groups.fleet, { find })).value, JSON.stringify(find)).toMatchObject({ total: 0, people: [] });
    expect((await read(people.north, "coordinator", groups.fleet, { find: "\u200b" })).value.total).toBe(1);
    // A name written with its vowel points is found without them, and the other way round.
    await q("savepoint pointed");
    for (const [saved, plain] of [["\u05d3\u05bc\u05b8\u05d5\u05b4\u05d3", "\u05d3\u05d5\u05d3"], ["\u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f", "\u0645\u062d\u0645\u062f"]]) {
      for (const [name, find] of [[saved, plain], [plain, saved]]) {
        await q("update public.member_profiles set full_name = $2 where id = $1", [people.benito.id, name]);
        expect((await read(people.north, "coordinator", groups.fleet, { find })).value.people.map(row => [row.userId, row.name]), find).toEqual([[people.benito.id, name]]);
      }
    }
    await q("rollback to savepoint pointed");
    // Two people with one name are marked, and wildcards are plain text.
    const twin = await person(org, chapters.north, "ANA  Fictional");
    await inUnit(twin, units.depot, chapters.north);
    expect((await read(people.north, "coordinator", groups.fleet, { find: "ana" })).value.people.map(row => row.sameName)).toEqual([true, true]);
    for (const find of ["%", "_"]) expect((await read(people.north, "coordinator", groups.fleet, { find })).value.total).toBe(0);
    // Pages.
    const first = (await read(people.north, "coordinator", groups.fleet, { find: "fictional", limit: 2 })).value;
    const second = (await read(people.north, "coordinator", groups.fleet, { find: "fictional", limit: 2, offset: 2 })).value;
    expect([first.people.length, first.hasMore, first.total, second.people.length, second.hasMore]).toEqual([2, true, 3, 1, false]);
    expect((await read(people.north, "coordinator", groups.fleet, { find: "a".repeat(121) })).code).toBe("22023");
  });

  it("opens nobody's file: the unit's Steward reaches the same people before and after, and the notices follow the group", async () => {
    const steward = await stewardOf(units.depot, "Fictional Unit Steward");
    const reach = async () => {
      const seen = [];
      for (const actor of [steward, people.sibling, people.benito]) for (const target of [people.ana, people.yardhand]) {
        seen.push((await as(actor, "select public.staff_can_see_user($1,'steward') v", [target.id])).value);
      }
      return seen;
    };
    const before = await reach();
    expect(before).toEqual([true, false, false, false, false, false]);
    const notices = () => one("select private.notice_group_has_member($1,$2,$3) v", [org, groups.fleet, people.ana.id]);
    expect(await notices()).toBe(false);
    expect((await set(people.regional, "coordinator", people.ana, null, groups.night)).code).toBe("");
    expect(await reach()).toEqual(before);
    expect(await notices()).toBe(true);
    // Nobody gets a role, a unit or an office with a placement.
    expect(await one("select count(*)::int v from private.chapter_unit_members where user_id=$1", [people.ana.id])).toBe(1);
    expect(await one("select count(*)::int v from public.member_role_chapters where user_id=$1", [people.ana.id])).toBe(0);
  });

  it("takes people out of the departments below a unit when they leave it, and everybody when the unit goes", async () => {
    for (const target of ["night", "workshop", "volunteers"]) await place(people.ana, groups[target]);
    await place(people.benito, groups.night);
    await q("delete from private.chapter_unit_members where unit_id=$1 and user_id=$2", [units.depot.id, people.ana.id]);
    expect(await placed(people.ana)).toEqual(["Volunteers"]);
    expect(await placed(people.benito)).toEqual(["Depot", "Night crew"]);
    // Through the product's own writer too.
    const access = enabled => as(people.northVp, "select public.set_chapter_access_member($1,$2,$3,null,$4) v", [chapters.north, people.benito.id, units.depot.id, enabled]);
    expect((await access(false)).code).toBe("");
    expect(await placed(people.benito)).toEqual([]);
    expect((await access(true)).code).toBe("");
    await place(people.benito, groups.night);
    expect(await as(people.admin, "select public.delete_chapter_unit($1) v", [units.depot.id])).toMatchObject({ code: "" });
    expect(await placed(people.benito)).toEqual([]);
    // Placed while the unit is archived, then the unit comes back with nobody in it.
    for (const target of [groups.night, groups.depot]) expect((await set(people.regional, "coordinator", people.benito, null, target)).code).toBe("");
    expect(await placed(people.benito)).toEqual(["Depot", "Night crew"]);
    expect(await as(people.admin, "select public.restore_chapter_unit($1) v", [units.depot.id])).toMatchObject({ code: "" });
    expect(await placed(people.benito)).toEqual([]);
    expect(await one("select count(*)::int v from private.chapter_unit_members where unit_id=$1", [units.depot.id])).toBe(0);
    // Leaving the chapter for good ends every placement in it.
    await q("delete from public.member_chapter_memberships where user_id=$1", [people.ana.id]);
    expect(await placed(people.ana)).toEqual([]);
  });

  it("starts a chapter's own officers at their chapter, and an assigned officer at the group", async () => {
    const start = async actor => (await as(actor, "select public.list_nested_organization_group_children() v")).value.items.map(row => row.name).sort();
    for (const name of ["north", "northVp", "northAdmin"]) expect(await start(people[name]), name).toEqual(["Fictional north"]);
    expect(await start(people.regional)).toEqual(["Fictional home", "Region"]);
    expect(await start(people.benito)).toEqual([]);
    // Down to the department, and nothing of the chapter beside.
    const inside = async (actor, parent) => (await as(actor, "select public.list_nested_organization_group_children($1) v", [parent])).value.items.map(row => row.name).sort();
    expect(await inside(people.north, groups.north)).toEqual(["Depot", "Volunteers", "Yard"]);
    expect(await inside(people.north, groups.depot)).toEqual(["Fleet", "Workshop"]);
    expect(await inside(people.north, groups.beside)).toEqual([]);
    expect(await inside(people.north, groups.region)).toEqual([]);
    // Someone who holds the role for the whole organization starts at the chapter they have selected.
    const whole = await person(org, chapters.beside, "Fictional Whole President");
    await holdsAll(whole, "vp");
    expect(await start(whole)).toEqual(["Fictional beside"]);
    expect((await read(whole, "vp", groups.fleet)).code).toBe("");
    // Somebody whose role covers one unit only does not start at the chapter.
    await q("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [people.north.id, chapters.north, units.depot.id]);
    expect(await start(people.north)).toEqual([]);
    // An assignment that covers the chapter is the only start.
    const inRegion = await holds(await person(org, chapters.north, "Fictional Both Ways"), "coordinator", chapters.north);
    await assign(inRegion, "coordinator", groups.region, chapters.north);
    expect(await start(inRegion)).toEqual(["Region"]);
  });

  it("lists a person's groups in their own data export and in nobody else's", async () => {
    await place(people.ana, groups.fleet);
    const mine = await one("select private.account_lifecycle_export_additional_domains($1)->'organization_group_members' v", [people.ana.id]);
    expect(mine.map(({ created_at: at, ...row }) => { expect(at).toEqual(expect.any(String)); return row; })).toEqual([
      { organization_id: org, chapter_id: chapters.north, group_id: groups.depot, group_name: "Depot", group_kind: "unit" },
      { organization_id: org, chapter_id: chapters.north, group_id: groups.fleet, group_name: "Fleet", group_kind: "department" },
    ]);
    expect((await one("select private.account_lifecycle_export_additional_domains($1)->'organization_group_members' v", [people.besider.id]))).toEqual([]);
  });

  it("records an assignment that ends with its role, once, and nothing when an account goes", async () => {
    const changes = () => audits("group_role_anchor_changed");
    // Through the product, by a signed-in Admin: the entry names them.
    const done = await as(people.admin, "select public.set_member_chapter_role($1,$2,'coordinator',false) v", [people.regional.id, chapters.home]);
    expect(done.code, done.message).toBe("");
    expect(await changes()).toEqual([{ actor_user_id: people.admin.id, metadata: { userId: people.regional.id, role: "coordinator", chapterId: chapters.home,
      entityType: "group", entityId: groups.region, action: "end", reasonCode: "role_ended" } }]);
    // An Admin who removes the assignment writes one entry, not two.
    expect((await as(people.admin, "select public.set_organization_group_role_anchor($1,$2,'vp',$3,false) v", [org, people.regionalVp.id, groups.region])).value).toEqual({ changed: true });
    expect((await changes()).map(row => row.metadata.action).sort()).toEqual(["end", "remove"]);
    // The grant for the whole organization, for a role that rests on one.
    const rep = await person(org, chapters.home, "Fictional Rep");
    await holdsAll(rep, "regional_rep");
    await assign(rep, "regional_rep", groups.region, null);
    // Nobody signed in: a service or an operator.
    await q("delete from public.organization_role_grants where user_id=$1", [rep.id]);
    expect((await changes()).filter(row => row.metadata.userId === rep.id)).toEqual([{ actor_user_id: rep.id,
      metadata: { userId: rep.id, role: "regional_rep", entityType: "group", entityId: groups.region, action: "end", reasonCode: "role_ended_by_service" } }]);
    const leaving = await holds(await person(org, chapters.home, "Fictional Leaving"), "coordinator", chapters.home);
    await assign(leaving, "coordinator", groups.region, chapters.home);
    await q("delete from auth.users where id=$1", [leaving.id]);
    expect(await one("select count(*)::int v from private.organization_group_steward_roots where user_id=$1", [leaving.id])).toBe(0);
    expect(await changes()).toHaveLength(3);
  });

  // The rule itself is #15854's (034050); a group assignment is what brings an officer here.
  it("sends the reminder when the member has left the case's chapter and is active in a third one in the region", async () => {
    // Active in north, south and beside, with beside selected; then the north membership ends.
    const member = await person(org, chapters.north, "Fictional Traveller", [chapters.south, chapters.beside]);
    const id = randomUUID();
    await q(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status,organization_id,chapter_id)
      values($1,$2,$3,'Fictional overtime question','other','Intake','active',$4,$5)`, [id, member.id, `F-${id.slice(0, 8)}`, org, chapters.north]);
    await q("update public.member_profiles set chapter_id=$2 where id=$1", [member.id, chapters.beside]);
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [member.id, chapters.north]);
    const reminded = actor => one("select private.casework_reminder_owner_can_read($1,$2) v", [actor.id, id]);
    // A reminder and the case itself go together: nobody is reminded of a case they cannot open.
    const both = async actor => [await reminded(actor), (await as(actor, "select count(*)::int v from public.member_cases where id=$1", [id])).value === 1];
    expect((await as(people.regional, "select public.staff_can_see_user($1,'coordinator') v", [member.id])).value).toBe(true);
    expect(await both(people.regional)).toEqual([true, true]);
    expect(await both(people.sibling)).toEqual([false, false]);
    const made = await as(people.regional, "select (public.create_my_case_reminder($1,'Fictional follow-up',now() + interval '1 hour')).id v", [id]);
    expect(made.code, made.message).toBe("");
    await q("update public.casework_reminders set remind_at = now() - interval '1 minute' where id=$1", [made.value]);
    const notices = () => one("select count(*)::int v from public.member_notifications where user_id=$1", [people.regional.id]);
    const before = await notices();
    await q("select private.casework_fire_due_reminders(500)");
    expect(await notices()).toBe(before + 1);
    // The last chapter in the region is gone too. The case stays with its own chapter while the member is in the union (#15854).
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [member.id, chapters.south]);
    expect(await both(people.regional)).toEqual([true, true]);
    expect(await both(people.sibling)).toEqual([false, false]);
    // Nothing is left once the member has left the union.
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and status='active'", [member.id]);
    await q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [member.id, org]);
    expect(await both(people.regional)).toEqual([false, false]);
  });

  it("gives the settings screen its choices and what the group takes from above, while the switch stays held", async () => {
    const settings = (actor, hat, target) => as(actor, "select public.get_organization_group_settings($1,$2,$3) v", [hat, org, target]);
    await q("update public.platform_setting_definitions set release_at='infinity' where key='features.governance.per_unit_settings'");
    expect((await settings(people.admin, "admin", groups.region)).value).toEqual({ released: false });
    await q("update public.platform_setting_definitions set release_at=null where key='features.governance.per_unit_settings'");
    const district = await group(groups.region, "District", "district");
    const first = (await settings(people.admin, "admin", district)).value;
    expect(first).toMatchObject({ released: true, groupId: district, defaults: {}, inheritedFrom: {} });
    expect(Object.keys(first.organization).sort()).toEqual(["forms", "templates", "workload"]);
    expect(first.inherited).toEqual(first.organization);
    expect(first.formChoices.map(row => row.key)).toEqual(first.organization.forms);
    expect(first.templateChoices.map(row => row.key)).toEqual(first.organization.templates);
    expect(first.formChoices[0]).toEqual({ key: expect.any(String), labelEn: expect.any(String), labelEs: expect.any(String) });
    const forms = first.organization.forms.slice(0, 1);
    expect((await as(people.admin, "select public.set_organization_group_settings('admin',$1,$2,$3,'{}') v", [org, groups.region, { forms }])).value).toMatchObject({ defaults: { forms } });
    const second = (await settings(people.admin, "admin", district)).value;
    expect([second.defaults, second.inherited.forms, second.inheritedFrom]).toEqual([{}, forms, { forms: "Region" }]);
    // The region itself still takes the organization's.
    expect((await settings(people.admin, "admin", groups.region)).value).toMatchObject({ defaults: { forms }, inheritedFrom: {}, inherited: first.organization });
    for (const [actor, hat] of [[people.regional, "coordinator"], [people.regional, "admin"], [people.northAdmin, "admin"], [people.foreign, "admin"]]) {
      expect((await settings(actor, hat, groups.region)).code).toBe("42501");
    }
  });

  it("rolls back to the earlier functions and applies again, keeping the placements", async () => {
    const run = async (sql) => {
      await q("set local search_path = ''");
      await q(sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, ""));
      await q("set local search_path = \"$user\", public, extensions");
    };
    const state = async () => ({
      functions: (await q(`select p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as hash, p.proacl::text as acl
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') and p.prokind = 'f' order by 1`)).rows,
      triggers: (await q("select tgname, pg_get_triggerdef(oid) as def from pg_trigger where not tgisinternal order by 1, 2")).rows,
      check: await one("select pg_get_constraintdef(oid) v from pg_constraint where conname='organization_audit_events_event_type_check'"),
      manifest: (await q("select * from private.account_lifecycle_manifest where table_name='organization_group_members'")).rows,
    });
    // #16383 changes the search of this file, so it comes off first and stays off here.
    for (const later of ["name_searches_nothing_left_after_folding", "name_searches_in_a_very_large_chapter", "name_searches_accent_typed_alone"]) await run(readFileSync(new URL(`../supabase/rollback/${findMigrationName(later)}`, import.meta.url), "utf8"));
    const installed = await state();
    await place(people.ana, groups.fleet);
    await run(rollback);
    const earlier = await state();
    expect(earlier.functions.map(row => row.name)).not.toContain("get_group_placements(text,uuid,uuid,text,integer,integer)");
    expect(earlier.check).not.toContain("group_placement_changed");
    expect(earlier.manifest[0]).toMatchObject({ export_disposition: "excluded_with_reason", export_columns: null });
    expect(await placed(people.ana)).toEqual(["Depot", "Fleet"]);
    await run(migration);
    expect(await state()).toEqual(installed);
    // With an entry in the ledger the wider check stays, and the file still applies again.
    expect((await set(people.admin, "admin", people.ana, groups.fleet, null)).code).toBe("");
    await run(rollback);
    expect((await state()).check).toContain("group_placement_changed");
    await run(migration);
    expect(await state()).toEqual(installed);
  });
});
