// @vitest-environment node
// #9491 S5: settings other than the time zone follow the group chain. A middle group carries the forms, task
// templates and workload categories its chapters start from; the nearest group that sets one wins, the chapter's
// own setting comes first, and a group beside gives nothing. Someone placed in a department works under the
// settings of the unit above it. All of it stays behind features.governance.per_unit_settings.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

it("leaves the held switch and every time zone function alone", () => {
  const sql = loadMigrationSql("officer_reach_and_settings_follow_group_chain");
  expect(sql).not.toMatch(/release_at|platform_setting_definitions/);
  expect(sql).not.toMatch(/function (?:private|public)\.\w*time_zone/i);
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("settings follow the group chain", () => {
  let db, f;
  const q = (sql, args) => db.query(sql, args);
  const owner = async () => { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); };
  // One call as the signed-in person: its value, or its error code; a refusal leaves nothing behind.
  async function as(name, sql, args = [], aal = "aal2") {
    await owner();
    const actor = f.people[name];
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
  const mine = async (name) => (await as(name, "select public.get_my_unit_settings() v")).value;
  const forms = async (name) => (await mine(name)).effective.forms;
  const read = (group, name = "admin", hat = "admin") =>
    as(name, "select public.get_organization_group_settings($1,$2,$3) v", [hat, f.org, group]);
  const set = (group, defaults, previous = {}, name = "admin", hat = "admin", aal = "aal2") =>
    as(name, "select public.set_organization_group_settings($1,$2,$3,$4,$5) v", [hat, f.org, group, defaults, previous], aal);

  async function person(name, chapter, org = f.org) {
    const id = randomUUID(), session = randomUUID();
    f.people[name] = { id, session };
    await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await q("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
  }
  async function group(parent, name) {
    const id = randomUUID();
    await q("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values($1,$2,$3,$4,$4)", [f.org, id, parent, name]);
    return id;
  }
  const move = (chapter, parent) => q("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [f.org, chapter, parent]);
  const chapterSettings = (chapter, defaults, allowed = {}) => q(`insert into private.chapter_unit_setting_defaults(chapter_id,defaults,allowed) values($1,$2,$3)
    on conflict(chapter_id) do update set defaults=excluded.defaults,allowed=excluded.allowed`, [chapter, defaults, allowed]);
  const hold = (held) => q("update public.platform_setting_definitions set release_at=$1 where key='features.governance.per_unit_settings'", [held ? "infinity" : null]);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await q("begin");
    await hold(false);
    f = { org: randomUUID(), other: randomUUID(), people: {} };
    f.chapters = Object.fromEntries(["north", "south", "beside"].map(name => [name, `chain-${name}-${f.org}`]));
    f.chapters.foreign = `chain-foreign-${f.other}`;
    await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [f.org, f.other]);
    let index = 9950;
    for (const [name, id] of Object.entries(f.chapters)) {
      index += 1;
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, `Fictional ${name}`, name === "foreign" ? f.other : f.org, index]);
      await person(name, id, name === "foreign" ? f.other : f.org);
    }
    await person("admin", f.chapters.north);
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org, f.people.admin.id]);
    const tree = (await q("select id,parent_id,chapter_id from private.organization_groups where organization_id=$1", [f.org])).rows;
    f.root = tree.find(row => !row.parent_id).id;
    f.northGroup = tree.find(row => row.chapter_id === f.chapters.north).id;
    // root > region > [north, district > south], root > beside.
    f.region = await group(f.root, "Region");
    f.district = await group(f.region, "District");
    await move(f.chapters.north, f.region);
    await move(f.chapters.south, f.district);
    f.base = (await mine("north")).effective;
    [f.a, f.b] = f.base.forms;
  });
  afterEach(async () => { if (db) { await q("rollback"); await db.end(); } });

  it("takes the nearest group's value for each setting, the chapter's own first, and nothing from beside", async () => {
    expect(f.base.forms.length).toBeGreaterThan(1);
    expect((await set(f.region, { forms: [f.a], templates: [] })).code).toBe("");
    for (const name of ["north", "south"]) expect((await mine(name)).effective).toMatchObject({ forms: [f.a], templates: [] });
    for (const name of ["beside", "foreign"]) expect((await mine(name)).effective).toMatchObject({ forms: f.base.forms, templates: f.base.templates });

    // The nearer group wins for the setting it has; the other still comes from the region.
    expect((await set(f.district, { forms: [f.b] })).code).toBe("");
    expect((await mine("south")).effective).toMatchObject({ forms: [f.b], templates: [] });
    expect(await forms("north")).toEqual([f.a]);

    // The chapter's own setting comes first, an empty list included; cleared, the group's is back.
    await chapterSettings(f.chapters.south, { forms: [] });
    expect((await mine("south")).effective).toMatchObject({ forms: [], templates: [] });
    await chapterSettings(f.chapters.south, {});
    expect(await forms("south")).toEqual([f.b]);

    // A chapter that moves takes the settings of where it now sits.
    await move(f.chapters.south, f.root);
    expect((await mine("south")).effective).toMatchObject({ forms: f.base.forms, templates: f.base.templates });
    await move(f.chapters.beside, f.district);
    expect((await mine("beside")).effective).toMatchObject({ forms: [f.b], templates: [] });

    // Cleared groups give nothing.
    expect((await set(f.district, {}, { forms: [f.b] })).code).toBe("");
    expect((await set(f.region, {}, { forms: [f.a], templates: [] })).code).toBe("");
    expect((await q("select count(*)::int n from private.organization_groups where setting_defaults is not null")).rows[0].n).toBe(0);
    expect(await forms("beside")).toEqual(f.base.forms);
  });

  it("carries workload labels into the member's form, and shows the editor what the chapter inherits", async () => {
    const workload = f.base.workload.map((field, index) => index ? field : { ...field, label: "Region cases" });
    expect((await set(f.region, { workload })).code).toBe("");
    const label = async name => (await mine(name)).effective.configuration.definition.fields.find(field => field.key === workload[0].key).label;
    expect(await label("south")).toBe("Region cases");
    expect(await label("beside")).toBe(f.base.workload[0].label);
    const editor = (await as("admin", "select public.get_unit_settings_workspace($1) v", [f.chapters.south])).value;
    expect(editor.organizationDefaults.workload[0].label).toBe("Region cases");
    expect(editor.chapterOverrides).toEqual({});
  });

  it("enforces an inherited setting on the write, not only on the screen", async () => {
    const draft = name => as(name, "select public.save_unit_form_draft('grievance','{}',0,null,$1,$2,$3) v", [f.people[name].id, f.chapters[name], f.org]);
    await set(f.region, { forms: f.base.forms.filter(key => key !== "grievance") });
    expect(await draft("south")).toMatchObject({ code: "42501", message: "form hidden for this unit" });
    expect((await draft("beside")).code).toBe("");
    await set(f.region, {}, { forms: f.base.forms.filter(key => key !== "grievance") });
    expect((await draft("south")).code).toBe("");
  });

  it("puts someone placed in a department under the unit above it", async () => {
    const unit = async (chapter, name) => (await q("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,$3) returning id", [f.org, chapter, name])).rows[0].id;
    const depot = await unit(f.chapters.north, "Depot"), yard = await unit(f.chapters.north, "Yard");
    const unitGroup = async id => (await q("select id from private.organization_groups where unit_id=$1", [id])).rows[0].id;
    const fleet = await group(await unitGroup(depot), "Fleet");
    const nights = await group(fleet, "Nights");
    await chapterSettings(f.chapters.north, {}, { forms: true });
    await q("insert into private.unit_setting_overrides(unit_id,chapter_id,overrides) values($1,$3,$4),($2,$3,$5)", [depot, yard, f.chapters.north, { forms: [f.a] }, { forms: [f.b] }]);
    const place = async target => {
      await q("delete from private.organization_group_members where user_id=$1", [f.people.north.id]);
      if (target) await q("insert into private.organization_group_members(organization_id,group_id,user_id,chapter_id) values($1,$2,$3,$4)", [f.org, target, f.people.north.id, f.chapters.north]);
    };
    for (const target of [fleet, nights, await unitGroup(depot)]) {
      await place(target);
      const settings = await mine("north");
      expect(settings.unitId).toBe(depot);
      expect(settings.units).toHaveLength(1);
      expect(settings.effective.forms).toEqual([f.a]);
      expect((await as("north", "select public.get_my_unit_settings($1) v", [yard])).code).toBe("42501");
    }
    await place(await unitGroup(yard));
    expect(await forms("north")).toEqual([f.b]);
    // Placed nowhere, or in a group of the chapter itself: the chapter's own unit, as before.
    for (const target of [null, await group(f.northGroup, "Volunteers")]) {
      await place(target);
      expect(await forms("north")).toEqual(f.base.forms);
    }
  });

  it("answers as today while the switch is held, and keeps what is stored", async () => {
    await set(f.region, { forms: [f.a] });
    await hold(true);
    expect(await mine("south")).toEqual({ released: false });
    expect((await q("select private.effective_unit_settings($1,null) v", [f.chapters.south])).rows[0].v.forms).toEqual(f.base.forms);
    expect((await read(f.region)).value).toEqual({ released: false });
    expect((await set(f.region, {}, { forms: [f.a] })).code).toBe("42501");
    await hold(false);
    expect(await forms("south")).toEqual([f.a]);
  });

  it("lets only a verified organization Admin set a middle group, with valid choices, once", async () => {
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'vp',$2)", [f.people.south.id, f.chapters.south]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'vp',$2)", [f.people.south.id, f.chapters.south]);
    const refused = async (attempt, code) => expect((await attempt).code).toBe(code);
    await refused(set(f.region, { forms: [f.a] }, {}, "south"), "42501");
    await refused(set(f.region, { forms: [f.a] }, {}, "foreign"), "42501");
    await refused(set(f.region, { forms: [f.a] }, {}, "admin", "vp"), "42501");
    await refused(read(f.region, "south"), "42501");
    const unit = (await q("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,'Depot') returning id", [f.org, f.chapters.north])).rows[0].id;
    const unitGroup = (await q("select id from private.organization_groups where unit_id=$1", [unit])).rows[0].id;
    for (const target of [f.root, f.northGroup, unitGroup, await group(unitGroup, "Fleet"), randomUUID()]) await refused(set(target, { forms: [f.a] }), "42501");
    await refused(set(f.region, { capabilities: {} }), "22023");
    await refused(set(f.region, { colours: [] }), "22023");
    await refused(set(f.region, null), "22023");
    await refused(set(f.region, { forms: ["no-such-form"] }), "42501");
    // Nothing was written by any of them.
    expect((await read(f.region)).value).toMatchObject({ released: true, groupId: f.region, defaults: {} });

    const audits = async () => (await q("select count(*)::int n from public.organization_configuration_audit where organization_id=$1 and item_key='unit_settings.group'", [f.org])).rows[0].n;
    expect((await set(f.region, { forms: [f.a] })).value.defaults).toEqual({ forms: [f.a] });
    // The same save again answers the same and adds no audit row; a save over a value the screen has not seen is refused.
    expect((await set(f.region, { forms: [f.a] })).value.defaults).toEqual({ forms: [f.a] });
    await refused(set(f.region, { forms: [f.b] }), "PT409");
    expect(await audits()).toBe(1);
    expect((await set(f.region, { forms: [f.b] }, { forms: [f.a] })).value.defaults).toEqual({ forms: [f.b] });
    expect(await audits()).toBe(2);
    // Chapters, units and the top group keep their settings where they are kept today.
    for (const target of [f.root, f.northGroup, unitGroup]) {
      await q("savepoint linked");
      await expect(q("update private.organization_groups set setting_defaults='{}' where id=$1", [target])).rejects.toMatchObject({ code: "23514" });
      await q("rollback to savepoint linked");
    }
  });
});
