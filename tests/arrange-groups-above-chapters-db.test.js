// @vitest-environment node
// #9491: an organization Admin adds a group above the chapters and moves a chapter into or out of one. One read
// before the move says who gains or loses the chapter and which settings change; the move is refused when any of
// that has changed since. Moves run one after the other, and nothing but the moved chapter's reach changes.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

describe.skipIf(!process.env.SUPABASE_DB_URL)("arranging groups above chapters", () => {
  let db, f;
  const q = (sql, args) => db.query(sql, args);
  const connect = async () => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await client.connect();
    return client;
  };
  const owner = async (client = db) => { await client.query("reset role"); await client.query("select set_config('request.jwt.claims','',true)"); };
  async function become(client, name, aal = "aal2") {
    const actor = f.people[name];
    await owner(client);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal })]);
    await client.query("set local role authenticated");
  }
  // One call as the signed-in person: its value, or its error code; a refusal leaves nothing behind.
  async function as(name, sql, args = [], aal = "aal2") {
    await owner();
    await q("savepoint call");
    try {
      await become(db, name, aal);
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
  const ADD = "select public.create_organization_group($1,$2,$3,$4,$5,$6) v";
  const PREVIEW = "select public.preview_chapter_group_move($1,$2,$3,$4) v";
  const MOVE = "select public.move_chapter_to_group($1,$2,$3,$4,$5) v";
  const LIST = "select public.list_admin_organization_group_children($1,$2,$3,null,50) v";
  const add = async (name, parent = null, by = "admin", id = randomUUID()) => as(by, ADD, ["admin", f.org, id, parent, name, "Region"]);
  const group = async (name, parent) => { const made = await add(name, parent); expect(made.code, made.message).toBe(""); return made.value.id; };
  const preview = (chapter, target, by = "admin", hat = "admin", org = f.org, aal = "aal2") => as(by, PREVIEW, [hat, org, f.chapters[chapter] ?? chapter, target], aal);
  const move = (chapter, target, seen, by = "admin", hat = "admin", org = f.org, aal = "aal2") => as(by, MOVE, [hat, org, f.chapters[chapter] ?? chapter, target, seen], aal);
  async function moved(chapter, target) {
    const seen = await preview(chapter, target);
    expect(seen.code, seen.message).toBe("");
    const done = await move(chapter, target, seen.value.seen);
    expect(done).toMatchObject({ code: "", value: { changed: true } });
    return seen.value;
  }
  const parentOf = async chapter => (await q("select parent_id from private.organization_groups where chapter_id=$1", [f.chapters[chapter]])).rows[0].parent_id;
  const audits = async key => (await q("select previous_value, new_value, actor_user_id from public.organization_configuration_audit where organization_id=$1 and item_key=$2 order by created_at", [f.org, key])).rows;
  const names = list => list.map(row => `${row.name}/${row.role}`).sort();

  async function person(client, name, chapter, org = f.org) {
    const id = randomUUID(), session = randomUUID();
    f.people[name] = { id, session };
    await client.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, name]);
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
  }
  async function hold(name, role, chapter) {
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [f.people[name].id, role, f.chapters[chapter]]);
    await q("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [f.people[name].id, role, f.chapters[chapter]]);
  }
  const assign = (name, role, target, home) => q("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,$3,$4,$5)",
    [f.org, f.people[name].id, role, target, home ? f.chapters[home] : null]);
  const orgRole = async (name, role) => {
    // Set aside only the Steward unit rule's trigger: this fixture's Steward reaches people through the group alone.
    await q("set local session_replication_role=replica");
    await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [f.org, f.people[name].id, role]);
    await q("set local session_replication_role=origin");
  };
  // Who the officer reaches, by chapter, through the one check every case and member read uses.
  const reaches = async (name, role) => {
    const found = [];
    for (const chapter of ["home", "north", "south", "beside"]) {
      if ((await q("select private.actor_role_covers_member($1,$2,$3,null,true) v", [f.people[name].id, f.chapters[chapter], role])).rows[0].v) found.push(chapter);
    }
    return found;
  };

  async function fixture(client) {
    f = { org: randomUUID(), other: randomUUID(), people: {} };
    f.chapters = Object.fromEntries(["home", "north", "south", "beside"].map(name => [name, `arrange-${name}-${f.org}`]));
    f.chapters.foreign = `arrange-foreign-${f.other}`;
    await client.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [f.org, f.other]);
    let index = 9900;
    for (const [name, id] of Object.entries(f.chapters)) {
      index += 1;
      await client.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, `Fictional ${name}`, name === "foreign" ? f.other : f.org, index]);
      await person(client, name, id, name === "foreign" ? f.other : f.org);
    }
    await person(client, "admin", f.chapters.home);
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org, f.people.admin.id]);
    f.root = (await client.query("select id from private.organization_groups where organization_id=$1 and parent_id is null", [f.org])).rows[0].id;
  }
  beforeEach(async () => {
    db = await connect();
    await q("begin");
    await fixture(db);
  });
  afterEach(async () => { if (db) { await q("rollback"); await db.end(); } });

  it("adds groups above the chapters at any depth, once, with an audit entry", async () => {
    const id = randomUUID();
    const region = await add("Region", null, "admin", id);
    expect(region.value).toEqual({ id, parentId: f.root, name: "Region", kind: "Region" });
    expect((await add("Region", null, "admin", id)).value).toEqual(region.value);
    expect((await add("Another name", null, "admin", id)).code).toBe("23505");
    const district = await group("District", id);
    const area = await group("Area", district);
    expect(await audits("groups.added")).toEqual([
      { actor_user_id: f.people.admin.id, previous_value: null, new_value: { groupId: id, parentId: f.root, name: "Region", kind: "Region" } },
      expect.objectContaining({ new_value: expect.objectContaining({ groupId: district, parentId: id }) }),
      expect.objectContaining({ new_value: expect.objectContaining({ groupId: area, parentId: district }) }),
    ]);
    // The list says where each row sits, so a screen knows what can take a chapter.
    const top = (await as("admin", LIST, ["admin", f.org, null])).value;
    expect(top).toMatchObject({ canAdd: false, canArrange: false, items: [{ id: f.root, level: "top", chapterId: null }] });
    const below = (await as("admin", LIST, ["admin", f.org, f.root])).value;
    expect(below).toMatchObject({ canAdd: false, canArrange: true });
    expect(below.items.find(row => row.id === id)).toMatchObject({ level: "above", chapterId: null });
    expect(below.items.find(row => row.chapterId === f.chapters.north)).toMatchObject({ level: "chapter" });
    const inside = (await as("admin", LIST, ["admin", f.org, below.items.find(row => row.chapterId === f.chapters.north).id])).value;
    expect(inside).toMatchObject({ canAdd: true, canArrange: false });
  });

  it("moves reach with the chapter, and leaves everyone and everything beside it as it was", async () => {
    const region = await group("Region"), other = await group("Other region");
    for (const name of ["coordinator", "president", "steward", "rep", "besideOfficer", "wide"]) await person(db, name, f.chapters.home);
    await hold("coordinator", "coordinator", "home");
    await hold("president", "vp", "home");
    await hold("besideOfficer", "coordinator", "home");
    await orgRole("steward", "steward");
    await orgRole("rep", "regional_rep");
    await orgRole("wide", "coordinator");
    await assign("coordinator", "coordinator", region, "home");
    await assign("president", "vp", region, "home");
    await assign("steward", "steward", region);
    await assign("rep", "regional_rep", region);
    // Holds the role for the whole organization: a group above adds nothing, so a move changes nothing for them.
    await assign("wide", "coordinator", region);
    await assign("besideOfficer", "coordinator", other, "home");
    expect(await reaches("coordinator", "coordinator")).toEqual(["home"]);

    const all = ["coordinator/coordinator", "president/vp", "rep/regional_rep", "steward/steward"];
    const into = await moved("north", region);
    expect(names(into.gains)).toEqual(all);
    expect(into).toMatchObject({ loses: [], gainsCount: 4, losesCount: 0, from: f.root, to: region, moves: true });
    expect(await reaches("coordinator", "coordinator")).toEqual(["home", "north"]);
    expect(await reaches("president", "vp")).toEqual(["home", "north"]);
    expect(await reaches("besideOfficer", "coordinator")).toEqual(["home"]);
    expect(await reaches("wide", "coordinator")).toEqual(["home", "north", "south", "beside"]);

    // From one region to the other: the first group's people lose it, the other's gain it.
    const across = await moved("north", other);
    expect(names(across.loses)).toEqual(all);
    expect(names(across.gains)).toEqual(["besideOfficer/coordinator"]);
    expect(await reaches("coordinator", "coordinator")).toEqual(["home"]);
    expect(await reaches("besideOfficer", "coordinator")).toEqual(["home", "north"]);

    // Out of every group, back under the top one.
    const out = await moved("north", null);
    expect(names(out.loses)).toEqual(["besideOfficer/coordinator"]);
    expect(await parentOf("north")).toBe(f.root);
    expect(await reaches("besideOfficer", "coordinator")).toEqual(["home"]);

    // Someone who already holds the role for the whole chapter neither gains nor loses it.
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.people.coordinator.id, f.chapters.south]);
    await hold("coordinator", "coordinator", "south");
    expect(names((await preview("south", region)).value.gains)).toEqual(all.filter(name => !name.startsWith("coordinator")));

    // Nor does someone whose assignment names a chapter and who was given the role for the whole organization since.
    await moved("north", other);
    await orgRole("besideOfficer", "coordinator");
    expect(names((await preview("north", null)).value.loses)).toEqual([]);
    await moved("north", null);

    // The chapters that were never moved sit where they were.
    for (const chapter of ["home", "south", "beside"]) expect(await parentOf(chapter)).toBe(f.root);
    expect(await audits("groups.chapter_moved")).toHaveLength(5);
    expect((await audits("groups.chapter_moved"))[0]).toMatchObject({ actor_user_id: f.people.admin.id,
      previous_value: { chapterId: f.chapters.north, groupId: f.root }, new_value: { chapterId: f.chapters.north, groupId: region, gains: 4, loses: 0 } });
  });

  it("says which settings and which clock change, and lets the chapter's own come first", async () => {
    await q("update public.platform_setting_definitions set release_at=null where key in ('features.governance.per_unit_settings','features.governance.group_time_zones')");
    const region = await group("Region");
    await q("update private.organization_groups set setting_defaults=$2, time_zone='America/Chicago' where id=$1", [region, { forms: [], templates: [] }]);
    await q("update public.organizations set time_zone='America/New_York' where id=$1", [f.org]);
    const zone = async () => (await q("select private.group_time_zone($1,$2) v", [f.org, f.chapters.north])).rows[0].v;
    const before = await zone();
    const inherited = (await preview("north", region)).value;
    expect(inherited).toMatchObject({ settings: ["forms", "templates"], settingsReleased: true, timeZone: before, timeZoneAfter: "America/Chicago" });
    await q("insert into private.chapter_unit_setting_defaults(chapter_id,defaults) values($1,$2)", [f.chapters.north, { forms: [] }]);
    expect((await preview("north", region)).value.settings).toEqual(["templates"]);
    // What the Admin saw no longer holds, so the move waits for a new look.
    expect((await move("north", region, inherited.seen)).code).toBe("PT409");
    expect(await parentOf("north")).toBe(f.root);
    await moved("north", region);
    expect(await zone()).toBe("America/Chicago");
    // A chapter with a clock of its own keeps it.
    await q("update public.chapters set time_zone='America/Denver' where id=$1", [f.chapters.south]);
    expect((await preview("south", region)).value).toMatchObject({ timeZone: "America/Denver", timeZoneAfter: "America/Denver" });
    // Held, every group reads one clock, so no clock is named.
    await q("update public.platform_setting_definitions set release_at='infinity' where key='features.governance.group_time_zones'");
    const held = (await preview("beside", region)).value;
    expect([held.timeZone, held.timeZoneAfter]).toEqual([null, null]);
  });

  it("is refused to everyone but an organization Admin of that organization, and anywhere but above chapters", async () => {
    const region = await group("Region");
    await hold("north", "vp", "north");
    await hold("south", "admin", "south");
    const seen = (await preview("north", region)).value.seen;
    for (const by of ["north", "south", "beside", "foreign"]) {
      expect((await preview("north", region, by)).code, by).toBe("42501");
      expect((await move("north", region, seen, by)).code, by).toBe("42501");
      expect((await add("Region", null, by)).code, by).toBe("42501");
    }
    for (const [hat, org, aal] of [["vp", f.org, "aal2"], ["admin", f.other, "aal2"], ["admin", f.org, "aal1"]]) {
      expect((await preview("north", region, "admin", hat, org, aal)).code).toBe("42501");
      expect((await move("north", region, seen, "admin", hat, org, aal)).code).toBe("42501");
    }
    const foreignRoot = (await q("select id from private.organization_groups where organization_id=$1 and parent_id is null", [f.other])).rows[0].id;
    for (const [chapter, target] of [["north", foreignRoot], ["foreign", region], ["north", randomUUID()], ["no-such-chapter", region]]) {
      expect((await move(chapter, target, seen)).code).toBe("42501");
    }
    // Never under a chapter, a unit or a department, its own included: that is the only way a loop could start.
    const node = async chapter => (await q("select id from private.organization_groups where chapter_id=$1", [f.chapters[chapter]])).rows[0].id;
    const unit = (await q("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,'Depot') returning id", [f.org, f.chapters.north])).rows[0].id;
    const unitGroup = (await q("select id from private.organization_groups where unit_id=$1", [unit])).rows[0].id;
    for (const target of [await node("north"), await node("south"), unitGroup, await group("Fleet", unitGroup)]) {
      expect((await preview("north", target)).code).toBe("22023");
      expect((await move("north", target, seen)).code).toBe("22023");
    }
    expect((await move("north", region, "not what was seen")).code).toBe("PT409");
    expect((await move("north", region, null)).code).toBe("PT409");
    expect(await parentOf("north")).toBe(f.root);
    expect((await q("select count(*)::int n from private.organization_groups where organization_id=$1 and parent_id is null", [f.org])).rows[0].n).toBe(1);
    for (const role of ["anon", "service_role"]) for (const name of ["preview_chapter_group_move(text,uuid,text,uuid)", "move_chapter_to_group(text,uuid,text,uuid,text)"]) {
      expect((await q("select has_function_privilege($1,'public.'||$2,'execute') v", [role, name])).rows[0].v).toBe(false);
    }
  });

  it("repeats a move after a lost answer without a second change or entry", async () => {
    const region = await group("Region");
    const { seen } = (await preview("north", region)).value;
    expect((await move("north", region, seen)).value).toEqual({ chapterId: f.chapters.north, groupId: region, changed: true });
    expect((await move("north", region, seen)).value).toEqual({ chapterId: f.chapters.north, groupId: region, changed: false });
    expect(await audits("groups.chapter_moved")).toHaveLength(1);
  });

  it("runs two moves at once one after the other, and refuses the one whose view went stale", async () => {
    // Committed fixture rows, because two sessions must see them; removed in the finally below.
    await q("rollback");
    const first = await connect(), second = await connect();
    try {
      await q("begin");
      await fixture(db);
      const region = await group("Region"), other = await group("Other region");
      await q("commit");
      await q("begin");
      const seenRegion = (await preview("north", region)).value.seen, seenOther = (await preview("north", other)).value.seen;
      await q("commit");
      for (const client of [first, second]) { await client.query("begin"); await become(client, "admin"); }
      await first.query(MOVE, ["admin", f.org, f.chapters.north, region, seenRegion]);
      const late = second.query(MOVE, ["admin", f.org, f.chapters.north, other, seenOther]).then(() => ({ code: "" }), error => ({ code: error.code }));
      // The second session must really be waiting, or the order proves nothing.
      let waiting = false;
      for (let attempt = 0; attempt < 200 && !waiting; attempt += 1) {
        waiting = (await q("select wait_event_type='Lock' w from pg_stat_activity where pid=$1", [second.processID])).rows[0]?.w === true;
        if (!waiting) await new Promise(resolve => { setTimeout(resolve, 25); });
      }
      expect(waiting).toBe(true);
      await first.query("commit");
      expect(await late).toEqual({ code: "PT409" });
      await second.query("rollback");
      await q("begin");
      expect(await parentOf("north")).toBe(region);
      // Every group still leads up to the one top group.
      const { rows: [tree] } = await q(`with recursive down as (
          select id, 1 depth from private.organization_groups where organization_id=$1 and parent_id is null
          union all select child.id, down.depth+1 from down join private.organization_groups child on child.organization_id=$1 and child.parent_id=down.id where down.depth<50)
        select (select count(*) from down)::int reached, (select count(*) from private.organization_groups where organization_id=$1)::int total`, [f.org]);
      expect(tree.reached).toBe(tree.total);
      await q("rollback");
    } finally {
      for (const client of [first, second]) { await client.query("rollback").catch(() => {}); await client.end(); }
      await q("rollback").catch(() => {});
      await q("begin");
      await q("set local session_replication_role = replica");
      const users = Object.values(f.people).map(({ id }) => id), orgs = [f.org, f.other], chapters = Object.values(f.chapters);
      const values = { organization_id: [orgs, "uuid"], user_id: [users, "uuid"], chapter_id: [chapters, "text"] };
      const { rows } = await q(`select format('%I.%I', n.nspname, c.relname) as name, a.attname as key
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public','private') and c.relkind in ('r','p') and not c.relispartition and a.attnum > 0 and not a.attisdropped
          and ((a.attname in ('organization_id','user_id') and a.atttypid = 'uuid'::regtype) or (a.attname = 'chapter_id' and a.atttypid = 'text'::regtype))`);
      for (const { name, key } of rows) await q(`delete from ${name} where ${key} = any($1::${values[key][1]}[])`, [values[key][0]]);
      await q("delete from public.member_profiles where id = any($1::uuid[])", [users]);
      await q("delete from public.chapters where id = any($1::text[])", [chapters]);
      await q("delete from public.organizations where id = any($1::uuid[])", [orgs]);
      await q("delete from auth.mfa_factors where user_id = any($1::uuid[])", [users]);
      await q("delete from auth.sessions where user_id = any($1::uuid[])", [users]);
      await q("delete from auth.users where id = any($1::uuid[])", [users]);
      await q("commit");
      await q("begin");
    }
  }, 60_000);
});
