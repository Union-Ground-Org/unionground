// @vitest-environment node
// #9491: a structure import brings regions, districts, divisions and departments in as groups. The check says what
// would be added, moved, left as it is or refused; Create writes exactly that or nothing. The same list twice adds
// no second copy, a chapter an Admin placed stays there, and nobody's place in a group is touched. Fictional rows only.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { buildSetupPayload, importPlan } from "../src/features/orgSetup/setupPayload.js";

describe.skipIf(!process.env.SUPABASE_DB_URL)("importing regions, districts, divisions and departments", () => {
  let db, f;
  const q = (sql, args) => db.query(sql, args);
  const owner = async () => { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); };
  // One call as the signed-in person: its value, or its error code; a refusal leaves nothing behind.
  async function as(name, sql, args = [], aal = "aal2") {
    const actor = f.people[name];
    await owner();
    await q("savepoint call");
    try {
      await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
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
  const IMPORT = "select public.import_organization_structure($1,$2,$3) v";
  const send = (body, dry, { by = "admin", hat = "admin", aal = "aal2" } = {}) => as(by, IMPORT, [hat, body, dry], aal);
  const row = (id, type, name, parentId = null) => ({ id, origin: "catalog", type, name, parentId, sourceHost: null, sourceAsOf: "2026-08-01" });
  const body = (rows, extra = {}) => buildSetupPayload({ organizationId: f.org, organizationName: "Fictional Workers", rows, groups: true,
    attestation: { suppliedBy: "Fictional Admin", suppliedOn: "2026-12-24", authority: "Fictional board" }, ...extra });
  // The page's own two steps: check, then create with the mark of what was read.
  async function check(rows, options) {
    const payload = await body(rows, options);
    const answer = await send(payload, true);
    expect(answer.code, answer.message).toBe("");
    const { value } = answer;
    const plan = importPlan(value, rows, payload);
    return { payload, value, plan, by: Object.fromEntries((plan?.lines ?? []).map(line => [line.id, line])), ready: { ...payload, groups: { ...payload.groups, seen: value.groups?.seen } } };
  }
  async function create(rows, options) {
    const checked = await check(rows, options);
    expect(checked.value.errors).toEqual([]);
    const { code, value, message } = await send(checked.ready, false);
    expect(code, message).toBe("");
    expect(value).toMatchObject({ committed: true, errors: [] });
    return { ...checked, value };
  }
  const actions = checked => Object.fromEntries(Object.entries(checked.by).map(([id, line]) => [id, line.action]));

  // The tree as paths, the chapters, the chart boxes and everybody's place.
  const tree = async () => (await q(`with recursive down as (
      select id, ''::text path from private.organization_groups where organization_id=$1 and parent_id is null
      union all select child.id, down.path||'/'||child.name||'('||child.kind||')' from down
        join private.organization_groups child on child.organization_id=$1 and child.parent_id=down.id)
    select path from down where path<>'' order by path collate "C"`, [f.org])).rows.map(({ path }) => path);
  const state = async () => (await q(`select
      (select jsonb_agg(to_jsonb(g) order by g.id) from private.organization_groups g where g.organization_id=$1) groups,
      (select jsonb_agg(to_jsonb(c) order by c.id) from public.chapters c where c.organization_id=$1) chapters,
      (select jsonb_agg(to_jsonb(n) order by n.id) from public.organization_chart_nodes n where n.organization_id=$1) boxes,
      (select count(*) from public.organization_structure_imports i where i.organization_id=$1)::int imports,
      (select count(*) from public.organization_configuration_audit a where a.organization_id=$1)::int audits`, [f.org])).rows[0];
  const people = async () => (await q(`select
      (select jsonb_agg(to_jsonb(m) order by m.group_id,m.user_id) from private.organization_group_members m where m.organization_id=$1) placed,
      (select jsonb_agg(to_jsonb(m) order by m.unit_id,m.user_id) from private.chapter_unit_members m join private.chapter_units u on u.id=m.unit_id where u.organization_id=$1) units,
      (select jsonb_agg(jsonb_build_array(m.user_id,m.chapter_id,m.status) order by m.user_id,m.chapter_id) from public.member_chapter_memberships m
        join public.chapters c on c.id=m.chapter_id where c.organization_id=$1) chapters,
      (select jsonb_agg(to_jsonb(r) order by r.user_id,r.role) from private.organization_group_steward_roots r where r.organization_id=$1) assigned`, [f.org])).rows[0];
  const groupId = async name => (await q("select id from private.organization_groups where organization_id=$1 and name=$2 and chapter_id is null", [f.org, name])).rows[0]?.id;
  const audits = async key => (await q("select previous_value, new_value, actor_user_id from public.organization_configuration_audit where organization_id=$1 and item_key=$2 order by created_at,id", [f.org, key])).rows;

  async function person(name, chapter, org = f.org) {
    const id = randomUUID(), session = randomUUID();
    f.people[name] = { id, session };
    await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await q("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
  }
  async function hold(name, role, chapter) {
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [f.people[name].id, role, f.chapters[chapter]]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [f.people[name].id, role, f.chapters[chapter]]);
  }
  const grant = (name, role, org = f.org) => q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, f.people[name].id, role]);
  const assign = (name, role, target, home) => q("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,$3,$4,$5)",
    [f.org, f.people[name].id, role, target, f.chapters[home]]);
  const reaches = async (name, role) => {
    const found = [];
    for (const [chapter, id] of Object.entries(f.chapters)) {
      if ((await q("select private.actor_role_covers_member($1,$2,$3,null,true) v", [f.people[name].id, id, role])).rows[0].v) found.push(chapter);
    }
    return found;
  };
  const move = async (chapter, target) => {
    const seen = await as("admin", "select public.preview_chapter_group_move('admin',$1,$2,$3) v", [f.org, f.chapters[chapter], target]);
    expect(seen.code, seen.message).toBe("");
    const done = await as("admin", "select public.move_chapter_to_group('admin',$1,$2,$3,$4) v", [f.org, f.chapters[chapter], target, seen.value.seen]);
    expect(done).toMatchObject({ code: "", value: { changed: true } });
  };

  // North region holds Harbor district with a council's chapter in it, and that chapter has a department.
  const LIST = () => [
    row("t-north", "region", "North region"),
    row("t-harbor", "district", "Harbor district", "t-north"),
    row("t-council", "council", "Joint council", "t-harbor"),
    row("t-river", "chapter", "Riverbend", "t-council"),
    row("t-fleet", "department", "Fleet", "t-river"),
    row("t-south", "division", "South division"),
    row("t-pier", "chapter", "Pier", "t-south"),
    row("t-home", "chapter", "Fictional north", "t-harbor"),
  ];

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await q("begin");
    f = { org: randomUUID(), other: randomUUID(), people: {} };
    f.chapters = Object.fromEntries(["home", "north", "beside"].map(name => [name, `import-${name}-${f.org}`]));
    f.foreign = `import-foreign-${f.other}`;
    await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [f.org, f.other]);
    let index = 9900;
    for (const [name, id] of Object.entries(f.chapters)) {
      index += 1;
      await q("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$2,$1,'Old label',$3,$4)", [id, `Fictional ${name}`, f.org, index]);
    }
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Fictional foreign',$1,$2,9990)", [f.foreign, f.other]);
    await person("admin", f.chapters.home);
    await grant("admin", "admin");
    f.root = (await q("select id from private.organization_groups where organization_id=$1 and parent_id is null", [f.org])).rows[0].id;
  });
  afterEach(async () => { if (db) { await q("rollback"); await db.end(); } });

  it("is refused to everyone but an organization Admin with a full session, working in that organization", async () => {
    for (const name of ["steward", "advisor", "president", "chapterAdmin", "member", "former"]) await person(name, f.chapters.home);
    await person("foreignAdmin", f.foreign, f.other);
    await grant("foreignAdmin", "admin", f.other);
    await grant("advisor", "advisor");
    await grant("president", "vp");
    await hold("chapterAdmin", "admin", "home");
    await grant("former", "admin");
    await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2", [f.org, f.people.former.id]);
    // Two organizations on one account: Admin of both, working in the other one.
    await person("both", f.foreign, f.other);
    await grant("both", "admin", f.other);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, f.people.both.id]);
    await grant("both", "admin");
    const before = await state();
    const { payload, ready } = await check(LIST());
    for (const dry of [true, false]) {
      const wire = dry ? payload : ready;
      for (const by of ["steward", "advisor", "president", "chapterAdmin", "member", "former", "foreignAdmin", "both"]) {
        for (const hat of ["admin", "advisor", "vp"]) expect((await send({ ...wire, selectedHat: hat }, dry, { by, hat })).code, `${by} as ${hat}`).toBe("42501");
      }
      expect((await send(wire, dry, { aal: "aal1" })).code).toBe("42501");
      for (const hat of ["vp", "advisor", "steward"]) expect((await send(wire, dry, { hat })).code).toBe("42501");
      expect((await send({ ...wire, groups: { ...wire.groups, organizationId: f.other } }, dry)).code).toBe("42501");
      expect((await send({ ...wire, groups: { items: wire.groups.items } }, dry)).code).toBe("42501");
    }
    await q("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [f.people.admin.session, f.people.admin.id]);
    expect((await send(payload, true)).code).toBe("42501");
    expect((await send(ready, false)).code).toBe("42501");
    await q("delete from private.member_pin_sessions where session_id=$1", [f.people.admin.session]);
    expect(await state()).toEqual(before);
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const name of ["organization_group_path(uuid,uuid)", "org_structure_validate_groups(jsonb,jsonb)", "org_structure_group_plan(uuid,jsonb)", "org_structure_write_groups(uuid,jsonb,uuid)"]) {
        expect((await q("select has_function_privilege($1,'private.'||$2,'execute') v", [role, name])).rows[0].v, `${role} ${name}`).toBe(false);
      }
    }
  });

  it("says what it would do before it writes anything, then writes exactly that", async () => {
    const before = await state(), placed = await people();
    const checked = await check(LIST());
    expect(checked.value).toMatchObject({ committed: false, dryRun: true, errors: [], groups: { unchanged: false }, counts: { group: 4, chapter: 2, chapter_moved: 1, chart_node: 9 } });
    expect(actions(checked)).toEqual({ "t-north": "create", "t-harbor": "create", "t-council": "create", "t-river": "create", "t-fleet": "create", "t-south": "create", "t-pier": "create", "t-home": "move" });
    expect(checked.by["t-river"]).toMatchObject({ place: "North region / Harbor district", reason: "new" });
    expect(checked.by["t-fleet"].place).toBe("North region / Harbor district / Riverbend");
    expect(checked.by["t-home"]).toMatchObject({ from: "", place: "North region / Harbor district", effects: { gainsCount: 0, losesCount: 0 } });
    expect(await state()).toEqual(before);

    const made = await create(LIST());
    expect(made.value.counts).toEqual(checked.value.counts);
    expect(await tree()).toEqual([
      "/Fictional beside(chapter)",
      "/Fictional home(chapter)",
      "/North region(region)",
      "/North region(region)/Harbor district(district)",
      "/North region(region)/Harbor district(district)/Fictional north(chapter)",
      "/North region(region)/Harbor district(district)/Riverbend(chapter)",
      "/North region(region)/Harbor district(district)/Riverbend(chapter)/Fleet(department)",
      "/South division(division)",
      "/South division(division)/Pier(chapter)",
    ]);
    // The chapter the organization had keeps its name, order and region label, and nobody moved.
    const after = await state();
    for (const chapter of before.chapters) expect(after.chapters.find(({ id }) => id === chapter.id)).toEqual(chapter);
    expect(await people()).toEqual(placed);
    // The council is a box in the chart and nothing else.
    expect(after.boxes.filter(({ label }) => label === "Joint council")).toHaveLength(1);
    expect(await groupId("Joint council")).toBeUndefined();
    const added = await audits("groups.added"), moved = await audits("groups.chapter_moved");
    expect(added.map(({ new_value: entry }) => [entry.name, entry.kind, entry.importId])).toEqual(["North region", "South division", "Harbor district", "Fleet"].map(name =>
      [name, { "North region": "region", "South division": "division", "Harbor district": "district", Fleet: "department" }[name], made.value.importId]));
    expect(moved.map(({ new_value: entry }) => entry.chapterId)).toHaveLength(3);
    expect(moved.find(({ new_value: entry }) => entry.chapterId === f.chapters.north)).toMatchObject({ actor_user_id: f.people.admin.id,
      previous_value: { groupId: f.root }, new_value: { groupId: await groupId("Harbor district"), importId: made.value.importId, gains: 0, loses: 0 } });
    expect(after.imports).toBe(before.imports + 1);
  });

  it("adds no second copy when it is repeated, renamed at the top, or sent again after a lost answer", async () => {
    const first = await create(LIST());
    const before = await state();
    // The same press again: the answer was lost, the work was not.
    const lost = await send(first.ready, false);
    expect(lost.value).toMatchObject({ committed: true, importId: null, errors: [], auditEvents: 0, groups: { unchanged: true } });
    const again = await check(LIST(), { organizationName: "Another chart title" });
    expect(new Set(Object.values(actions(again)))).toEqual(new Set(["keep"]));
    expect(again.value).toMatchObject({ groups: { unchanged: true }, counts: { group: 0, chapter: 0, chapter_moved: 0, chart_node: 0 } });
    expect(again.plan.lines.some(line => line.box)).toBe(false);
    expect((await send(again.ready, false)).value).toMatchObject({ committed: true, importId: null });
    expect(await state()).toEqual(before);
    // One new district in the list: only that is written.
    const more = await create([...LIST(), row("t-lake", "district", "Lake district", "t-north")]);
    expect(more.value.counts).toMatchObject({ group: 1, chapter: 0, chart_node: 1 });
    expect((await state()).groups).toHaveLength(before.groups.length + 1);
  });

  it("gives a moved chapter to the officers of its new group only, and says so first", async () => {
    await create(LIST());
    const harbor = await groupId("Harbor district"), south = await groupId("South division");
    for (const name of ["harborOfficer", "northPresident", "southOfficer", "formerOfficer"]) await person(name, f.chapters.home);
    await hold("harborOfficer", "coordinator", "home");
    await hold("northPresident", "vp", "home");
    await hold("southOfficer", "coordinator", "home");
    await hold("formerOfficer", "coordinator", "home");
    await assign("harborOfficer", "coordinator", harbor, "home");
    await assign("northPresident", "vp", await groupId("North region"), "home");
    await assign("southOfficer", "coordinator", south, "home");
    await assign("formerOfficer", "coordinator", harbor, "home");
    await q("delete from public.member_role_chapters where user_id=$1", [f.people.formerOfficer.id]);
    const assigned = await people();
    // The record adds a new area inside Harbor district and lists an existing chapter there.
    const list = [...LIST(), row("t-area", "department", "Dock area", "t-harbor"), row("t-beside", "chapter", "Fictional beside", "t-area")];
    const checked = await check(list);
    expect(checked.by["t-beside"]).toMatchObject({ action: "move", place: "North region / Harbor district / Dock area", effects: { gainsCount: 2, losesCount: 0 } });
    expect(checked.by["t-beside"].effects.gains.map(({ name, role }) => `${name}/${role}`).sort()).toEqual(["harborOfficer/coordinator", "northPresident/vp"]);
    expect(await reaches("harborOfficer", "coordinator")).toEqual(["home", "north"]);
    await create(list);
    expect(await reaches("harborOfficer", "coordinator")).toEqual(["home", "north", "beside"]);
    expect(await reaches("northPresident", "vp")).toEqual(["home", "north", "beside"]);
    expect(await reaches("southOfficer", "coordinator")).toEqual(["home"]);
    expect(await reaches("formerOfficer", "coordinator")).toEqual([]);
    expect(await people()).toEqual(assigned);
  });

  it("keeps the Admin's version where an Admin changed the structure by hand, and shows the difference", async () => {
    await create(LIST());
    const mine = (await as("admin", "select public.create_organization_group('admin',$1,$2,null,'My own region','Region') v", [f.org, randomUUID()])).value.id;
    await move("north", mine);
    await q("update public.chapters set name='Renamed by us' where organization_id=$1 and name='Riverbend'", [f.org]);
    await q("update private.organization_groups set name='The harbor' where organization_id=$1 and name='Harbor district'", [f.org]);
    const before = await tree();
    const checked = await check(LIST());
    expect(checked.value.groups.unchanged).toBe(true);
    expect(checked.by["t-home"]).toMatchObject({ action: "keep", reason: "placed_by_admin", place: "North region / The harbor", yours: { place: "My own region" } });
    expect(checked.by["t-river"]).toMatchObject({ action: "keep", reason: "already_here", yours: { name: "Renamed by us" } });
    expect(checked.by["t-harbor"]).toMatchObject({ action: "keep", yours: { name: "The harbor" } });
    // Another chart title gives the chapter another key and its name is gone: only the record's own key finds it.
    expect((await check(LIST(), { organizationName: "New title" })).by["t-river"]).toMatchObject({ action: "keep", yours: { name: "Renamed by us" } });
    await create([...LIST(), row("t-lake", "district", "Lake district", "t-north")]);
    expect((await tree()).filter(path => !path.includes("Lake"))).toEqual(before);
    // Placed by hand before any import knew the chapter, also when it ended back at the top.
    await move("beside", mine);
    await move("beside", null);
    const list = [row("t-north", "region", "North region"), row("t-beside", "chapter", "Fictional beside", "t-north")];
    expect((await check(list)).by["t-beside"]).toMatchObject({ action: "keep", reason: "placed_by_admin", yours: { place: "" } });
    // An imported chapter moved away and back again: the Admin's last word was that place, whatever the record says next.
    const harbor = await groupId("The harbor");
    await move("north", harbor);
    const elsewhere = LIST().map(entry => (entry.id === "t-home" ? { ...entry, parentId: "t-south" } : entry));
    expect((await check(elsewhere)).by["t-home"]).toMatchObject({ action: "keep", reason: "placed_by_admin", place: "South division", yours: { place: "North region / The harbor" } });
    // A chapter only imports have placed still follows the record.
    const pier = LIST().map(entry => (entry.id === "t-pier" ? { ...entry, parentId: "t-north" } : entry));
    expect((await check(pier)).by["t-pier"]).toMatchObject({ action: "move", from: "South division", place: "North region" });
    // A list that names no group for a chapter never takes it out of one.
    expect((await check([row("t-home", "chapter", "Fictional north")])).by["t-home"]).toMatchObject({ action: "keep", reason: "already_here", yours: { place: null } });
  });

  it("finds a group or box made by hand or by an earlier import, and asks before it adds a name twice", async () => {
    // An import from before groups: the page's old request, with keys that never repeat.
    const old = await buildSetupPayload({ organizationId: f.org, organizationName: "Fictional Workers", rows: LIST(), attestation: (await body([])).attestation });
    old.chapters = old.chapters.filter(({ name }) => name !== "Fictional north");
    old.charts.union.nodes = old.charts.union.nodes.filter(({ label }) => label !== "Fictional north");
    expect((await send(old, false)).value).toMatchObject({ committed: true });
    expect((await send(old, false)).value).not.toHaveProperty("groups");
    const boxes = (await state()).boxes.length;
    const region = (await as("admin", "select public.create_organization_group('admin',$1,$2,null,'north REGION','Region') v", [f.org, randomUUID()])).value.id;
    const elsewhere = (await as("admin", "select public.create_organization_group('admin',$1,$2,$3,'South division','Division') v", [f.org, randomUUID(), region])).value;
    const checked = await check(LIST());
    expect(actions(checked)).toEqual({ "t-north": "keep", "t-harbor": "create", "t-council": "keep", "t-river": "move", "t-fleet": "create", "t-south": "create", "t-pier": "move", "t-home": "move" });
    expect(checked.by["t-north"].yours.name).toBe("north REGION");
    expect(checked.by["t-south"].elsewhere).toBe("north REGION / South division");
    await create(LIST());
    const after = await state();
    expect(after.boxes).toHaveLength(boxes + 1);
    expect(after.groups.find(({ id }) => id === region)).toMatchObject({ name: "north REGION", import_keys: ["cat:t-north"] });
    expect(after.groups.find(({ id }) => id === elsewhere.id)).toMatchObject({ parent_id: region, import_keys: [] });
    expect((await check(LIST())).value.groups.unchanged).toBe(true);
  });

  it("finds what was typed on this page when the public record comes later, and keeps the record's key from then on", async () => {
    const typed = (id, type, name) => ({ id, origin: "own", type, name, parentId: null, sourceHost: null, sourceAsOf: null });
    await create([typed(randomUUID(), "region", "North region"), typed(randomUUID(), "chapter", "Riverbend"), typed(randomUUID(), "chapter", "Lakeside")]);
    const region = await groupId("North region");
    // Typed again in another session: the same name in the same place, so nothing is added.
    expect((await check([typed("again", "region", "north region")])).by.again).toMatchObject({ action: "keep" });
    const list = [row("t-north", "region", "North region"), row("t-river", "chapter", "Riverbend", "t-north"), row("t-lake", "chapter", "Lakeside")];
    const checked = await create(list);
    expect(actions(checked)).toEqual({ "t-north": "keep", "t-river": "move", "t-lake": "keep" });
    const keys = Object.fromEntries((await state()).groups.map(({ name, import_keys: keys }) => [name, keys]));
    expect(keys).toMatchObject({ "North region": ["cat:t-north"], Riverbend: ["cat:t-river"], Lakeside: ["cat:t-lake"] });
    expect(await groupId("North region")).toBe(region);
    await q("update public.chapters set name=name||' renamed' where organization_id=$1 and name in ('Riverbend','Lakeside')", [f.org]);
    expect((await check(list, { organizationName: "New title" })).value.groups.unchanged).toBe(true);
  });

  it("links what is already here to the public record, also when nothing else would change", async () => {
    const typed = (type, name) => ({ id: randomUUID(), origin: "own", type, name, parentId: null, sourceHost: null, sourceAsOf: null });
    await create([typed("region", "North region"), typed("chapter", "Lakeside")]);
    // Typed again: there is nothing the next import would need to know.
    expect((await check([typed("region", "North region"), typed("chapter", "Lakeside")])).value.groups.unchanged).toBe(true);
    const list = [row("t-north", "region", "North region"), row("t-lake", "chapter", "Lakeside")];
    const checked = await create(list);
    expect(actions(checked)).toEqual({ "t-north": "keep", "t-lake": "keep" });
    expect(checked.plan).toMatchObject({ unchanged: false, lines: [{ link: true, box: false }, { link: true, box: false }] });
    expect(checked.value.counts).toMatchObject({ group: 0, chapter: 0, chapter_moved: 0, chart_node: 0 });
    await q("update public.chapters set name='Lakeside Local' where organization_id=$1 and name='Lakeside'", [f.org]);
    await q("update private.organization_groups set name='The North' where organization_id=$1 and import_keys='{cat:t-north}'", [f.org]);
    const again = await check(list);
    expect(actions(again)).toEqual({ "t-north": "keep", "t-lake": "keep" });
    expect(again.plan).toMatchObject({ unchanged: true, lines: [{ link: false }, { link: false }] });
  });

  it("knows a chapter by the record read last when two public records name it, and a typed row never takes that away", async () => {
    await create([row("a-river", "chapter", "Riverbend"), row("a-north", "region", "North region")]);
    const second = [row("b-north", "region", "North region"), row("b-river", "chapter", "Riverbend", "b-north")];
    expect(actions(await create(second))).toEqual({ "b-north": "keep", "b-river": "move" });
    await create([{ id: randomUUID(), origin: "own", type: "chapter", name: "Riverbend", parentId: null, sourceHost: null, sourceAsOf: null }, row("t-new", "region", "New region")]);
    await q("update public.chapters set name='Riverbend Local' where organization_id=$1 and name='Riverbend'", [f.org]);
    const again = await check(second);
    expect(actions(again)).toEqual({ "b-north": "keep", "b-river": "keep" });
    expect(again.value.groups.unchanged).toBe(true);
  });

  it("finds a renamed group again by every public record that named it, and moves no chapter out of it", async () => {
    const first = [row("a-north", "region", "North region"), row("a-river", "chapter", "Riverbend", "a-north")];
    const second = [row("b-north", "region", "North region"), row("b-river", "chapter", "Riverbend", "b-north")];
    await create(first);
    const linked = await create(second);
    expect(linked.by["b-north"]).toMatchObject({ action: "keep", link: true, relinked: true });
    // A chapter keeps one record's key. The page says it for both.
    expect(linked.by["b-river"]).toMatchObject({ action: "keep", link: true, relinked: true });
    const typed = await create([{ id: "typed", origin: "own", type: "region", name: "North region", parentId: null, sourceHost: null, sourceAsOf: null }, row("t-new", "region", "New region")]);
    expect(typed.by.typed).toMatchObject({ action: "keep", link: false, relinked: false });
    await q("update private.organization_groups set name='The North' where organization_id=$1 and name='North region'", [f.org]);
    const before = await tree();
    for (const list of [first, second]) {
      const again = await check(list);
      expect(actions(again)).toEqual({ [list[0].id]: "keep", [list[1].id]: "keep" });
      expect(again.by[list[0].id].yours.name).toBe("The North");
      await create(list);
    }
    expect(await tree()).toEqual(before);
    const known = Object.fromEntries((await state()).groups.map(({ name, import_keys: keys }) => [name, keys]));
    expect(known["The North"].sort()).toEqual(["cat:a-north", "cat:b-north"]);
    expect(known.Riverbend).toEqual(["cat:b-river"]);
    // Another row of the list with the group's new name is another group and needs another name, in either order.
    const beside = [row("a-other", "region", "The North"), first[0]];
    for (const list of [beside, [...beside].reverse()]) {
      const checked = await check(list);
      expect(actions(checked)).toEqual({ "a-other": "refused", "a-north": "keep" });
      expect(checked.value.errors).toEqual([expect.objectContaining({ code: "group_place_taken" })]);
    }
    // One list with both of its rows, under two names: what stands below them shares one place.
    const both = [first[0], row("b-north", "region", "Northern region"), row("a-east", "district", "East", "a-north"), row("b-east", "district", "EAST", "b-north")];
    expect(actions(await check(both))).toEqual({ "a-north": "keep", "b-north": "keep", "a-east": "create", "b-east": "refused" });
    await create([first[0], both[2]]);
    for (const list of [both, [both[0], both[1], both[3], both[2]]]) {
      expect(actions(await check(list))).toEqual({ "a-north": "keep", "b-north": "keep", "a-east": "keep", "b-east": "refused" });
    }
    expect(actions(await check([...both.slice(0, 3), row("b-east", "district", "East two", "b-north")]))["b-east"]).toBe("create");
    // The newest forty records are remembered, and a full list never stops an import.
    await q("update private.organization_groups set import_keys=array(select 'cat:old-'||n from generate_series(1,40) n) where organization_id=$1 and name='The North'", [f.org]);
    await create([row("c-north", "region", "The North")]);
    const keys = (await state()).groups.find(({ name }) => name === "The North").import_keys;
    expect(keys).toHaveLength(40);
    expect(keys).toEqual(expect.arrayContaining(["cat:c-north", "cat:old-1", "cat:old-39"]));
    expect(keys).not.toContain("cat:old-40");
  });

  it("never takes a chapter by name that another row of the list knows by its key", async () => {
    await create([row("t-pier", "chapter", "Pier")]);
    await q("update public.chapters set name='Riverbend' where organization_id=$1 and name='Pier'", [f.org]);
    // Chapter names don't repeat in an organization, so the new row asks for another name and Pier stays itself.
    const both = name => [row("t-river", "chapter", name), row("t-pier", "chapter", "Pier")];
    const refused = async list => {
      const checked = await check(list);
      expect(checked.by["t-pier"]).toMatchObject({ action: "keep", yours: { name: "Riverbend" } });
      expect(checked.by["t-river"]).toMatchObject({ action: "refused", reason: "name_taken" });
      expect(checked.value.errors).toEqual([expect.objectContaining({ code: "group_name_taken" })]);
    };
    await refused(both("Riverbend"));
    await refused(both("riverbend").reverse());
    // The same where an import from before groups made it: only its own id says which row it is.
    await q("update private.organization_groups set import_keys='{}' where organization_id=$1 and import_keys='{cat:t-pier}'", [f.org]);
    await refused(both("Riverbend"));
    await refused(both("Riverbend").reverse());
    expect(actions(await create(both("Riverbend two")))).toEqual({ "t-pier": "keep", "t-river": "create" });
    // Each is known by its own key from then on, whatever the record calls it.
    const again = await check(both("Riverbend"));
    expect(actions(again)).toEqual({ "t-pier": "keep", "t-river": "keep" });
    expect(again.value.groups.unchanged).toBe(true);
    // A chapter that was there before any import is known by the stored key alone.
    await create([row("t-home", "chapter", "Fictional north")]);
    await q("update public.chapters set name='Lakeside' where id=$1", [f.chapters.north]);
    const known = await check([row("t-lake", "chapter", "Lakeside"), row("t-home", "chapter", "Fictional north")]);
    expect(known.by["t-home"]).toMatchObject({ action: "keep", yours: { name: "Lakeside" } });
    expect(known.by["t-lake"]).toMatchObject({ action: "refused", reason: "name_taken" });
  });

  it("puts events and agency boxes on the chapter the organization already has", async () => {
    const payload = await body([row("t-home", "chapter", "Fictional north")]);
    const key = payload.chapters[0].chapterKey;
    payload.charts.agency = { nodes: [{ nodeKey: "agency.north", nodeKind: "team", label: "Agency north", chapterKey: key }] };
    payload.timelineEvents = [{ eventKind: "leadership_term", importKey: "term.north", title: "Fictional term", effectiveOn: "2026-01-01", chapterKey: key }];
    payload.groups.seen = (await send(payload, true)).value.groups.seen;
    expect((await send(payload, false)).value).toMatchObject({ committed: true, errors: [] });
    const { rows: [saved] } = await q(`select (select chapter_id from public.organization_chart_nodes where organization_id=$1 and import_key='agency.north') box,
      (select chapter_id from public.organization_timeline_events where organization_id=$1 and import_key='term.north') event`, [f.org]);
    expect(saved).toEqual({ box: f.chapters.north, event: f.chapters.north });
  });

  it("refuses a row that would split a unit or name one chapter twice, with everything below it, and writes nothing", async () => {
    await create([row("t-river", "chapter", "Riverbend")]);
    const river = (await state()).chapters.find(({ name }) => name === "Riverbend").id;
    await q("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,'Fleet')", [f.org, river]);
    // eslint-disable-next-line no-useless-assignment -- the last assignment documents the step
    let before = await state();
    const unit = [row("t-river", "chapter", "Riverbend"), row("t-fleet", "department", "fleet", "t-river"), row("t-night", "department", "Night crew", "t-fleet")];
    const checked = await check(unit);
    expect(actions(checked)).toEqual({ "t-river": "keep", "t-fleet": "refused", "t-night": "refused" });
    expect(checked.value.errors.map(({ path, code }) => [path, code])).toEqual([["groups.items[1]", "group_same_as_unit"], ["groups.items[2]", "group_parent_refused"]]);
    expect((await send(checked.ready, false)).value).toMatchObject({ committed: false, importId: null });
    // Known to the last import as a chapter, now listed as a region.
    expect((await check([row("t-river", "region", "Riverbend region")])).value.errors).toEqual([expect.objectContaining({ code: "group_is_chapter" })]);
    await create([row("t-river", "chapter", "Riverbend"), row("t-area", "region", "North area")]);
    const retyped = await check([row("t-area", "chapter", "North area")]);
    expect(retyped.by["t-area"]).toMatchObject({ action: "refused", reason: "is_group" });
    expect(retyped.value.errors).toEqual([expect.objectContaining({ code: "group_is_group" })]);
    expect((await state()).groups.find(({ name }) => name === "North area").import_keys).toEqual(["cat:t-area"]);
    before = await state();
    expect((await check([row("t-river", "chapter", "Riverbend"), row("t-other", "chapter", "RIVERBEND")])).value.errors).toEqual([expect.objectContaining({ code: "group_name_taken", path: "groups.items[1]" })]);
    // Two rows that lead to one chapter: by its name, and by the id an older import gave it.
    await q("update private.organization_groups set import_keys='{}' where organization_id=$1 and import_keys='{cat:t-river}'", [f.org]);
    await q("update public.chapters set name='Fictional bend' where id=$1", [river]);
    await q("update private.organization_groups set import_keys='{cat:t-bend}' where organization_id=$1 and chapter_id=$2", [f.org, river]);
    expect((await check([row("t-bend", "chapter", "Fictional bend"), row("t-river", "chapter", "Riverbend")])).value.errors).toEqual([expect.objectContaining({ code: "group_listed_twice", path: "groups.items[1]" })]);
    await q("update private.organization_groups set import_keys='{cat:t-river}' where organization_id=$1 and chapter_id=$2", [f.org, river]);
    await q("update public.chapters set name='Riverbend' where id=$1", [river]);
    expect(await state()).toEqual(before);
  });

  it("writes nothing when what was read no longer holds, or when a late step fails", async () => {
    const checked = await check(LIST());
    expect((await send(checked.payload, false)).value).toMatchObject({ committed: false, errors: [{ path: "groups", code: "plan_changed" }] });
    const region = (await as("admin", "select public.create_organization_group('admin',$1,$2,null,'North region','Region') v", [f.org, randomUUID()])).value.id;
    const before = await state();
    const stale = (await send(checked.ready, false)).value;
    expect(stale).toMatchObject({ committed: false, importId: null, errors: [{ path: "groups", code: "plan_changed" }] });
    // The refusal carries the list as it stands now.
    expect(importPlan(stale, LIST(), checked.payload).lines[0]).toMatchObject({ action: "keep" });
    expect(await state()).toEqual(before);
    // The people the Admin was shown count too.
    await person("officer", f.chapters.home);
    await hold("officer", "coordinator", "home");
    const shown = await check(LIST());
    await assign("officer", "coordinator", region, "home");
    expect((await send(shown.ready, false)).value.errors).toEqual([expect.objectContaining({ code: "plan_changed" })]);
    // The last write of the run fails: chapters, boxes and groups go with it.
    const ready = (await check(LIST())).ready, held = await state();
    await q("create function pg_temp.refuse_move() returns trigger language plpgsql as $$ begin if new.item_key='groups.chapter_moved' then raise exception 'late refusal'; end if; return new; end $$");
    await q("create trigger proof_refuse_move before insert on public.organization_configuration_audit for each row execute function pg_temp.refuse_move()");
    expect((await send(ready, false)).value).toMatchObject({ committed: false, importId: null, auditEvents: 0, errors: [{ code: "write_refused" }] });
    await q("drop trigger proof_refuse_move on public.organization_configuration_audit");
    expect(await state()).toEqual(held);
    expect((await send(ready, false)).value).toMatchObject({ committed: true });
  });

  it("reports every fault in the groups part and writes nothing", async () => {
    const before = await state();
    const good = await body(LIST());
    const faults = async edit => {
      const wire = structuredClone(good);
      edit(wire.groups.items, wire);
      const { code, value } = await send(wire, true);
      expect(code).toBe("");
      expect(value).not.toHaveProperty("groups");
      return value.errors.map(({ path, code: fault }) => `${path} ${fault}`);
    };
    expect(await faults(items => { items[0].groupKey = "north"; })).toEqual(["groups.items[0].groupKey invalid_key", "groups.items[1].parentKey unknown_parent"]);
    expect(await faults(items => { items[1].groupKey = items[0].groupKey; })).toContain("groups.items[1].groupKey duplicate_key");
    expect(await faults(items => { items[0].parentKey = items[1].groupKey; })).toContain("groups.items[0].parentKey cycle");
    expect(await faults(items => { items[0].parentKey = items[0].groupKey; })).toContain("groups.items[0].parentKey cycle");
    expect(await faults(items => { items[0].kind = "council"; })).toEqual(["groups.items[0].kind invalid_enum"]);
    for (const name of ["", " ", "N".repeat(121), "⠀", "North‮region", 7]) expect(await faults(items => { items[0].name = name; }), String(name)).toEqual(["groups.items[0].name invalid_text"]);
    expect(await faults(items => { items[1].name = "FLEET "; items[1].parentKey = items[3].parentKey; })).toContain("groups.items[3].name duplicate_key");
    expect(await faults(items => { items[2].chapterKey = "no-such-chapter"; })).toContain("groups.items[2].chapterKey unknown_chapter");
    expect(await faults(items => { items[0].userId = f.people.admin.id; })).toEqual(["groups.items[0] unknown_property"]);
    // A chapter outside the list would be renamed by its key alone.
    expect(await faults((items, wire) => { wire.groups.items = items.filter(({ groupKey }) => groupKey !== "cat:t-pier"); })).toEqual(["chapters[1] unknown_property"]);
    expect(await faults((items, wire) => { wire.groups.items = {}; })).toEqual(["groups.items not_array"]);
    expect(await faults((items, wire) => { wire.groups.seen = "x"; })).toEqual(["groups.seen invalid_text"]);
    expect(await faults((items, wire) => { wire.groups.items = Array.from({ length: 501 }, (_, index) => ({ groupKey: `own:${index}`, kind: "region", name: `R ${index}` })); })).toEqual(["groups.items too_many"]);
    expect(await state()).toEqual(before);
  });

  it("puts a chapter under the nearest group that can hold one, never under another chapter", async () => {
    await create([
      row("t-north", "region", "North region"),
      row("t-local", "chapter", "Local One", "t-north"),
      row("t-desk", "department", "Desk", "t-local"),
      row("t-unit", "unit", "Clerks unit", "t-desk"),
    ]);
    expect((await tree()).filter(path => path.includes("North"))).toEqual([
      "/North region(region)",
      "/North region(region)/Clerks unit(chapter)",
      "/North region(region)/Local One(chapter)",
      "/North region(region)/Local One(chapter)/Desk(department)",
    ]);
  });

  it("answers a list of 500 rows, all of them chapters to move, inside the caller's time limit", async () => {
    const list = Array.from({ length: 480 }, (_, index) => row(`t-c${index}`, "chapter", `Chapter ${index}`));
    await create(list);
    const regions = Array.from({ length: 20 }, (_, index) => row(`t-r${index}`, "region", `Region ${index}`));
    const moved = [...regions, ...list.map((entry, index) => ({ ...entry, parentId: `t-r${index % 20}` }))];
    await q("set local statement_timeout = '8s'");
    const { value } = await create(moved);
    expect(value.counts).toMatchObject({ group: 20, chapter: 0, chapter_moved: 480 });
  }, 120_000);
});
