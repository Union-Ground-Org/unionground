// @vitest-environment node
// #9491: a Coordinator or President (vp) assigned to a middle group
// reaches every chapter below it and none beside it, through the same boundary as a Steward's assignment.
// In each chapter it reaches, the assignment counts as the same role held for that whole chapter.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const NAME = "officer_reach_and_settings_follow_group_chain";
const migration = loadMigrationSql(NAME);
const rollback = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");

// Every function whose answer changes for an officer; the pull request says why any other reader of a
// Steward's assignment is left out.
const replaced = [
  "private.group_anchor_covers",
  "private.chapter_organization_role_allowed",
  "private.member_has_chapter_role",
  "private.actor_role_covers_member",
  "private.case_note_mention_role_covers_member",
  "private.actor_has_chapter_staff_role",
  "private.chapter_staff_roles",
  "public.list_case_note_mention_candidates",
  "private.staff_visible_member_ids",
  "private.staff_visible_chapter_scope",
  "private.chapter_scoped_member_ids",
  "private.chapter_scoped_role_allows",
  "public.staff_can_see_user",
  "private.task_checkoff_actor_can_see_member",
  "public.create_task_checkoff_list",
  "private.intake_owner_roles",
  "private.intake_owner_in_actor_scope",
  "private.organization_coordination_document_allows",
  "private.organization_steward_unassigned",
  "private.unit_staff_capability_allows",
  "private.unit_staff_member_capability_allows",
  "private.organization_analytics_readable_cases",
  "public.get_organization_analytics_workspace",
  "private.casework_require_case_access_grantee",
  "private.casework_reminder_owner_can_read",
  "private.automation_v2_case_visible",
  "private.assign_member_case_implementation",
  "private.learning_undo_case_assignment",
  "public.list_member_case_assignment_candidates",
  "public.preview_bulk_role_changes",
  "public.list_nested_organization_group_children",
  "public.list_organization_group_role_anchors",
  "public.set_organization_group_role_anchor",
  // S5: settings follow the same chain (tests/group-chain-settings-db.test.js).
  "private.effective_unit_settings",
  "public.get_unit_settings_workspace",
  "private.unit_setting_member",
  "private.resolve_settings_unit",
  // Groups above chapters (tests/arrange-groups-above-chapters-db.test.js).
  "public.create_organization_group",
  "public.list_admin_organization_group_children",
];

it("replaces the inventoried functions behind their reviewed bodies, in one hosted-safe transaction", () => {
  expect(sourceTransactionProblem(migration)).toBeNull();
  expect([...migration.matchAll(/^create or replace function ([\w.]+)/gim)].map(match => match[1])).toEqual(replaced);
  for (const name of replaced) expect(migration).toContain(`('${name}(`);
  expect([...migration.matchAll(/^create function ([\w.]+)/gim)].map(match => match[1]))
    .toEqual(["private.live_group_assignments", "private.group_above_chapters", "private.group_anchor_chapters",
      "private.group_settings_at", "private.group_chain_settings", "public.get_organization_group_settings", "public.set_organization_group_settings",
      "private.chapter_move_effects", "public.preview_chapter_group_move", "public.move_chapter_to_group"]);
  // One boundary: the walk is the Steward's, and a caller that names no role still asks for the Steward's.
  expect(migration).toContain("p_role text DEFAULT 'steward'::text");
  expect([...rollback.matchAll(/^create or replace function ([\w.]+)/gim)].map(match => match[1]).sort()).toEqual([...replaced].sort());
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("Officer group assignments reach the chapters below them", () => {
  let db, org, otherOrg, chapters, groups, people, admin;
  const query = (statement, args) => db.query(statement, args);
  const scalar = async (statement, args) => (await query(statement, args)).rows[0].v;

  async function owner() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  }

  // The caller's session claims; private helpers are not granted to signed-in people, so they run as the owner.
  async function claims(actor) {
    await owner();
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: actor.aal ?? "aal2" }),
    ]);
  }

  // One statement as the signed-in person: its value, or its error code. A refusal leaves nothing behind.
  async function as(actor, statement, args) {
    await claims(actor);
    await query("savepoint call");
    try {
      await query("set local role authenticated");
      const { rows } = await query(statement, args);
      await query("release savepoint call");
      await owner();
      return { code: "", value: rows.length === 1 && "v" in rows[0] ? rows[0].v : rows };
    } catch (error) {
      await query("rollback to savepoint call");
      await owner();
      return { code: error.code, message: error.message };
    }
  }

  async function person(tenant, profileChapter, memberships = [profileChapter], name = "Fictional Person") {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [id, profileChapter, name]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    for (const chapter of memberships) {
      await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapter]);
    }
    return { id, session };
  }

  async function holdRole(actor, role, chapter) {
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [actor.id, role, chapter]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [actor.id, role, chapter]);
  }

  // A fixture assignment, resting on the role held in `home`; null removes them all.
  async function assign(actor, role, group, home = chapters.home) {
    await owner();
    await query("delete from private.organization_group_steward_roots where user_id = $1", [actor.id]);
    if (group) {
      await query(`insert into private.organization_group_steward_roots(organization_id, user_id, role, group_id, chapter_id)
        values ($1, $2, $3, $4, $5)`, [org, actor.id, role, group, home]);
    }
  }

  const everyone = () => Object.values(people).map(row => row.id);
  const named = ids => Object.entries(people).filter(([, row]) => ids.includes(row.id)).map(([name]) => name).sort();

  // Who the actor reaches in the role, by every list and every detail read.
  async function reach(actor, role) {
    const list = await as(actor, "select id from private.staff_visible_member_ids($1) as id", [role])
      .then(async (answer) => answer.code === "42501" ? null : answer);
    await claims(actor);
    const rows = list?.value ?? (await query("select id from private.staff_visible_member_ids($1) as id", [role])).rows;
    const scoped = (await query("select id from private.chapter_scoped_member_ids($1) as id", [role])).rows;
    await owner();
    const detail = [];
    for (const target of everyone()) {
      if ((await as(actor, "select public.staff_can_see_user($1, $2) as v", [target, role])).value) detail.push(target);
    }
    return { list: named(rows.map(row => row.id)), scoped: named(scoped.map(row => row.id)), detail: named(detail) };
  }

  // The scalar readers a Steward's assignment opened, asked for one chapter and one of its members.
  async function readers(actor, role, chapter, target) {
    await owner();
    const answer = {
      covers: await scalar("select private.actor_role_covers_member($1,$2,$3,$4,true) as v", [actor.id, chapter, role, target.id]),
      coversChapter: await scalar("select private.actor_role_covers_member($1,$2,$3,null,true) as v", [actor.id, chapter, role]),
      mention: await scalar("select private.case_note_mention_role_covers_member($1,$2,$3,$4,true) as v", [actor.id, chapter, role, target.id]),
      staff: await scalar("select private.actor_has_chapter_staff_role($1,$2) as v", [actor.id, chapter]),
      roles: await scalar("select private.chapter_staff_roles($1,$2) as v", [actor.id, chapter]),
      checkoff: await scalar("select private.task_checkoff_actor_can_see_member($1,$2,$3) as v", [actor.id, chapter, target.id]),
    };
    await claims(actor);
    answer.staffReach = await scalar("select private.workplace_issue_staff_reach($1) as v", [chapter]);
    answer.memberAllowed = await scalar("select private.chapter_staff_member_allowed($1,$2,$3) as v", [chapter, target.id, [role]]);
    answer.unitSwitch = await scalar("select private.unit_staff_member_capability_allows($1,$2,'records') as v", [chapter, target.id]);
    answer.scope = (await query("select id from private.staff_visible_chapter_scope($1) as id where id = $2", [role, chapter])).rows.length === 1;
    await owner();
    return answer;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await query("begin");
    org = randomUUID();
    otherOrg = randomUUID();
    chapters = Object.fromEntries(["home", "north", "south", "beside"].map(name => [name, `officer-${name}-${org}`]));
    chapters.foreign = `officer-foreign-${otherOrg}`;
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    let index = 9970;
    for (const [name, id] of Object.entries(chapters)) {
      index += 1;
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$2,$1,$3,$4)",
        [id, `Fictional ${name}`, name === "foreign" ? otherOrg : org, index]);
    }
    people = {
      home: await person(org, chapters.home),
      north: await person(org, chapters.north),
      south: await person(org, chapters.south),
      beside: await person(org, chapters.beside),
      // Selected chapter beside the group, active membership below it.
      crossing: await person(org, chapters.beside, [chapters.north]),
      foreign: await person(otherOrg, chapters.foreign),
    };
    for (const role of ["coordinator", "vp"]) {
      people[role] = await person(org, chapters.home, [chapters.home], `Fictional ${role}`);
      await holdRole(people[role], role, chapters.home);
      // The measure: someone who holds the same role in the chapter itself.
      people[`${role}North`] = await person(org, chapters.north, [chapters.north], `Fictional north ${role}`);
      await holdRole(people[`${role}North`], role, chapters.north);
    }
    admin = people.admin = await person(org, chapters.home, [chapters.home], "Fictional Admin");
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [org, admin.id]);
    await query("set constraints all immediate");
    // The mirror put the root and one group per chapter in place. Build
    //   root > region > [north, district > south], root > [home, beside].
    const tree = (await query("select id, parent_id, chapter_id from private.organization_groups where organization_id = $1", [org])).rows;
    const root = tree.find(row => row.parent_id === null).id;
    const chapterGroup = id => tree.find(row => row.chapter_id === id).id;
    const add = async (parent, name) => {
      const id = randomUUID();
      await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,$4,$4)", [org, id, parent, name]);
      return id;
    };
    const region = await add(root, "Region");
    const district = await add(region, "District");
    await move(chapters.north, region);
    await move(chapters.south, district);
    const unit = (await query(`insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Depot','unit') returning id`,
      [org, chapters.north])).rows[0].id;
    const unitGroup = (await query("select id from private.organization_groups where unit_id = $1", [unit])).rows[0].id;
    const department = await add(unitGroup, "Fleet");
    groups = { root, region, district, home: chapterGroup(chapters.home), north: chapterGroup(chapters.north), unit: unitGroup, department };
  });

  async function move(chapter, parent) {
    await owner();
    await query("update private.organization_groups set parent_id = $3 where organization_id = $1 and chapter_id = $2", [org, chapter, parent]);
  }

  afterEach(async () => {
    if (db) {
      await query("rollback");
      await db.end();
    }
  });

  async function casework() {
    const addCase = async (member, chapter, restricted = false) => {
      const id = randomUUID();
      await query(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status,organization_id,chapter_id,is_restricted,restriction_reason,restricted_at,restricted_by)
        values ($1,$2,$3,'Fictional overtime question','other','Intake','active',$4,$5,$6::boolean,case when $6::boolean then 'Fictional reason' end,case when $6::boolean then now() end,case when $6::boolean then $7::uuid end)`,
      [id, member.id, `F-${id.slice(0, 8)}`, org, chapter, restricted, admin.id]);
      return id;
    };
    const cases = {
      north: await addCase(people.north, chapters.north),
      south: await addCase(people.south, chapters.south),
      beside: await addCase(people.beside, chapters.beside),
      restricted: await addCase(people.north, chapters.north, true),
    };
    return { cases, addCase };
  }

  const atHome = ["admin", "coordinator", "home", "vp"];
  const inNorth = ["coordinatorNorth", "north", "vpNorth"];

  it.each(["coordinator", "vp"])("%s: reaches the chapters below the group, none beside or above it, and lists and detail reads agree", async (role) => {
    const officer = people[role];
    await assign(officer, role, null);
    expect(await reach(officer, role)).toEqual({ list: atHome, scoped: [], detail: atHome });

    await assign(officer, role, groups.region);
    const below = [...atHome, ...inNorth, "crossing", "south"].sort();
    const answer = await reach(officer, role);
    expect(answer.list).toEqual(below);
    expect(answer.detail).toEqual(below);
    expect(answer.scoped).toEqual([...inNorth, "crossing", "south"].sort());

    // A lower group: only its own chapter, not the one that hangs above it on the region.
    await assign(officer, role, groups.district);
    expect((await reach(officer, role)).list).toEqual([...atHome, "south"].sort());
    expect((await reach(officer, role)).detail).toEqual([...atHome, "south"].sort());

    // Another role's reads stay closed: the assignment is for this role only.
    await assign(officer, role, groups.region);
    for (const other of ["steward", "coordinator", "advisor", "admin", "vp"].filter(name => name !== role)) {
      expect((await reach(officer, other)).list, other).toEqual([]);
    }
  });

  it.each(["coordinator", "vp"])("%s: counts in a reached chapter as the same role held there", async (role) => {
    const officer = people[role];
    const measure = await readers(people[`${role}North`], role, chapters.north, people.north);
    expect(Object.values(measure)).not.toContain(false);
    const closed = { ...await readers(officer, role, chapters.north, people.north), unitSwitch: null };
    expect(closed).toEqual({ covers: false, coversChapter: false, mention: false, staff: false, roles: [], checkoff: false,
      staffReach: false, memberAllowed: false, scope: false, unitSwitch: null });
    await assign(officer, role, groups.region);
    expect(await readers(officer, role, chapters.north, people.north)).toEqual(measure);
    expect(await readers(officer, role, chapters.south, people.south)).toEqual(measure);
    expect({ ...await readers(officer, role, chapters.beside, people.beside), unitSwitch: null }).toEqual(closed);
    // A member whose place in the chapter has lapsed is not covered through it.
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.south.id]);
    expect(await scalar("select private.actor_role_covers_member($1,$2,$3,$4,true) as v", [officer.id, chapters.south, role, people.south.id])).toBe(false);
  });

  it.each(["coordinator", "vp"])("%s: loses the reach with the assignment, the role, the membership, or a chapter that moves away", async (role) => {
    const officer = people[role];
    const chaptersOf = async () => (await query("select chapter_id from private.group_anchor_chapters($1,$2) order by 1", [officer.id, role])).rows
      .map(row => Object.keys(chapters).find(name => chapters[name] === row.chapter_id)).sort();
    await assign(officer, role, groups.region);
    expect(await chaptersOf()).toEqual(["north", "south"]);

    // Moved chapters: out of the group, then another one into it.
    await move(chapters.south, groups.root);
    expect(await chaptersOf()).toEqual(["north"]);
    expect((await reach(officer, role)).detail).not.toContain("south");
    await move(chapters.beside, groups.district);
    expect(await chaptersOf()).toEqual(["beside", "north"]);
    expect((await reach(officer, role)).detail).toContain("beside");
    await move(chapters.beside, groups.root);

    // Removed assignment.
    await assign(officer, role, null);
    expect((await reach(officer, role)).list).toEqual(atHome);

    // A lapsed home membership, then a lapsed organization membership, close it while they last.
    for (const table of ["member_chapter_memberships", "organization_memberships"]) {
      await assign(officer, role, groups.region);
      await query("savepoint lapse");
      await query(`update public.${table} set status='revoked', revoked_at=now() where user_id=$1`, [officer.id]);
      expect(await chaptersOf(), table).toEqual([]);
      await query("rollback to savepoint lapse");
      expect(await chaptersOf(), table).toEqual(["north"]);
    }

    // Losing the role in the chapter it rests on ends the assignment for good: granting it again brings nothing back.
    await query("delete from public.member_role_chapters where user_id=$1 and role=$2", [officer.id, role]);
    expect(await scalar("select count(*)::int as v from private.organization_group_steward_roots where user_id=$1", [officer.id])).toBe(0);
    await holdRole(officer, role, chapters.home);
    expect(await chaptersOf()).toEqual([]);
    expect((await reach(officer, role)).list).toEqual(atHome);
  });

  it("reaches nothing from a unit or a department, in another organization, or without a second factor", async () => {
    const officer = people.coordinator;
    for (const below of [groups.unit, groups.department]) {
      await assign(officer, "coordinator", below);
      expect(await scalar("select count(*)::int as v from private.group_anchor_chapters($1,'coordinator')", [officer.id])).toBe(0);
      expect((await reach(officer, "coordinator")).list).toEqual(atHome);
    }
    // The root covers every chapter of this organization and no other's.
    await assign(officer, "coordinator", groups.root);
    const all = Object.keys(people).filter(name => name !== "foreign").sort();
    expect((await reach(officer, "coordinator")).detail).toEqual(all);

    await query(`insert into public.org_security_policy (organization_id, require_member_mfa, require_staff_mfa)
      values ($1,false,true) on conflict (organization_id) where organization_id is not null do update set require_staff_mfa = true`, [org]);
    await query("delete from auth.mfa_factors where user_id = $1", [officer.id]);
    await query("update auth.sessions set aal = 'aal1' where id = $1", [officer.session]);
    expect(await reach({ ...officer, aal: "aal1" }, "coordinator")).toEqual({ list: [], scoped: [], detail: [] });
    expect((await readers({ ...officer, aal: "aal1" }, "coordinator", chapters.north, people.north)).covers).toBe(false);
  });

  it("opens the case work of the chapters below: rows, search, notes, access and intake, but no restricted case", async () => {
    const officer = people.coordinator;
    const { cases } = await casework();
    const nameOf = id => Object.keys(cases).find(name => cases[name] === id);
    const rows = async actor => (await as(actor, "select id from public.member_cases where id = any($1::uuid[])", [Object.values(cases)])).value
      .map(row => nameOf(row.id)).sort();
    const found = async actor => (await as(actor, "select case_id as id from public.search_member_cases('overtime', 50)")).value
      .map(row => nameOf(row.id)).filter(Boolean).sort();
    const open = async (actor, id) => { await claims(actor); const v = await scalar("select private.casework_staff_can_read($1) as v", [id]); await owner(); return v; };

    await assign(officer, "coordinator", null);
    expect(await rows(officer)).toEqual([]);
    await assign(officer, "coordinator", groups.region);
    expect(await rows(officer)).toEqual(["north", "south"]);
    expect(await found(officer)).toEqual(["north", "south"]);
    expect(await rows(people.coordinatorNorth)).toEqual(["north"]);
    for (const [name, id] of Object.entries(cases)) expect(await open(officer, id), name).toBe(["north", "south"].includes(name));

    // Named in a note, and able to write one, below the group only.
    const candidates = await as(officer, "select public.list_case_note_mention_candidates($1) as v", [cases.south]);
    expect(candidates.code, candidates.message).toBe("");
    expect(candidates.value.map(row => row.userId)).toContain(officer.id);
    expect((await as(officer, "select public.casework_add_case_note($1,'Fictional note',array[]::uuid[]) as v", [cases.north])).code).toBe("");
    expect((await as(officer, "select public.casework_add_case_note($1,'Fictional note',array[]::uuid[]) as v", [cases.beside])).code).not.toBe("");

    // A restricted case opens with an explicit grant, which the officer can now be given; beside the group they cannot.
    await query("select private.casework_require_case_access_grantee($1,$2)", [cases.restricted, officer.id]);
    await query("savepoint refused");
    await expect(query("select private.casework_require_case_access_grantee($1,$2)", [cases.beside, officer.id])).rejects.toMatchObject({ code: "22023" });
    await query("rollback to savepoint refused");
    await query("insert into public.casework_access_grants(organization_id,chapter_id,case_id,grantee_user_id,granted_by,reason) values ($1,$2,$3,$4,$5,'Fictional reason')",
      [org, chapters.north, cases.restricted, officer.id, admin.id]);
    expect(await open(officer, cases.restricted)).toBe(true);

    // Intake: a Coordinator owns reports in a reached chapter they belong to; there is no President intake role.
    await query("insert into public.member_chapter_memberships(user_id,chapter_id) values ($1,$2),($3,$2)", [officer.id, chapters.north, people.vp.id]);
    await assign(people.vp, "vp", groups.region);
    expect(await scalar("select private.intake_owner_roles($1,$2) as v", [officer.id, chapters.north])).toEqual(["coordinator"]);
    expect(await scalar("select private.intake_owner_in_actor_scope($1,$2,$3) as v", [officer.id, people.north.id, chapters.north])).toBe(true);
    expect(await scalar("select private.intake_owner_roles($1,$2) as v", [people.vp.id, chapters.north])).toEqual([]);
  });

  it.each(["coordinator", "vp"])("%s: gives no office power in a reached chapter, not even as a member of it", async (role) => {
    const officer = people[role];
    await query("insert into public.member_chapter_memberships(user_id,chapter_id) values ($1,$2)", [officer.id, chapters.north]);
    await assign(officer, role, groups.region);
    const holds = async (actor, chapter, roles) => {
      await claims(actor);
      const v = await scalar("select private.member_has_chapter_role($1,$2) as v", [chapter, roles]);
      await owner();
      return v;
    };
    expect(await holds(officer, chapters.home, [role])).toBe(true);
    expect(await holds(officer, chapters.north, [role])).toBe(false);
    // Working in the reached chapter, they cannot name its Secretary; that chapter's own President can.
    const secretary = actor => as(actor, "select public.set_member_chapter_role($1,$2,'secretary',true) as v", [people.north.id, chapters.north]);
    await query("savepoint selected");
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [officer.id, chapters.north]);
    expect(await holds(officer, chapters.north, [role])).toBe(false);
    expect((await secretary(officer)).code).toBe("42501");
    expect((await secretary(people.vpNorth)).code).toBe("");
    await query("rollback to savepoint selected");
    // The organization-wide role and an Admin's keep answering as before.
    expect(await holds(admin, chapters.home, ["admin"])).toBe(true);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, officer.id, role]);
    expect(await holds(officer, chapters.north, [role])).toBe(true);
    // The people of the chapter stay in reach either way.
    expect((await reach(officer, role)).detail).toContain("north");
  });

  it("agrees with the shared case check in organization analytics, and does not admit an officer to that page", async () => {
    const officer = people.coordinator;
    const id = randomUUID();
    await query(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status,organization_id,chapter_id)
      values ($1,$2,'F-ANALYTICS','Fictional question','other','Intake','active',$3,$4)`, [id, people.south.id, org, chapters.south]);
    const readable = async () => {
      await claims(officer);
      const rows = (await query("select id from private.organization_analytics_readable_cases($1, now()-interval '1 day', now()+interval '1 day') as c", [org])).rows;
      const single = await scalar("select private.casework_staff_can_read($1) as v", [id]);
      await owner();
      return { list: rows.length === 1, single };
    };
    expect(await readable()).toEqual({ list: false, single: false });
    await assign(officer, "coordinator", groups.region);
    expect(await readable()).toEqual({ list: true, single: true });
    expect((await as(officer, "select public.get_organization_analytics_workspace() as v")).code).toBe("42501");
  });

  it("keeps an officer's own case reminders and automations below the group, and only there", async () => {
    const officer = people.coordinator;
    const { cases } = await casework();
    const reminded = id => scalar("select private.casework_reminder_owner_can_read($1,$2) as v", [officer.id, id]);
    const automated = id => scalar("select private.automation_v2_case_visible($1,$2,$3) as v", [officer.id, org, id]);
    await assign(officer, "coordinator", null);
    for (const id of Object.values(cases)) expect([await reminded(id), await automated(id)]).toEqual([false, false]);
    await assign(officer, "coordinator", groups.region);
    for (const [name, id] of Object.entries(cases)) {
      expect(await reminded(id), name).toBe(["north", "south"].includes(name));
      if (name !== "restricted") expect(await automated(id), name).toBe(["north", "south"].includes(name));
    }
  });

  it("sends the reminder an assigned Coordinator set, and none once the assignment has ended", async () => {
    const officer = people.coordinator;
    const { cases, addCase } = await casework();
    await assign(officer, "coordinator", groups.region);
    const notices = () => scalar("select count(*)::int as v from public.member_notifications where user_id = $1", [officer.id]);
    const remind = async (id) => {
      const made = await as(officer, "select (public.create_my_case_reminder($1,'Fictional follow-up',now() + interval '1 hour')).id as v", [id]);
      expect(made.code, made.message).toBe("");
      await query("update public.casework_reminders set remind_at = now() - interval '1 minute' where id = $1", [made.value]);
    };
    await remind(cases.north);
    const before = await notices();
    await query("select private.casework_fire_due_reminders(500)");
    expect(await notices()).toBe(before + 1);
    // A case stays in the chapter it began in after its member moved to another one in the region.
    const kept = await addCase(people.north, chapters.north);
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1 and chapter_id = $2", [people.north.id, chapters.north]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [people.north.id, chapters.south]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [people.north.id, chapters.south]);
    await remind(kept);
    await query("select private.casework_fire_due_reminders(500)");
    expect(await notices()).toBe(before + 2);
    const later = await addCase(people.south, chapters.south);
    await remind(later);
    await assign(officer, "coordinator", null);
    await query("select private.casework_fire_due_reminders(500)");
    expect(await notices()).toBe(before + 2);
  });

  it("can be named the coordinator of a case below the group, and of none beside it", async () => {
    const officer = people.coordinator;
    const { cases } = await casework();
    const unchanged = "00000000-0000-0000-0000-000000000000";
    // Whoever names a case's coordinator acts as a Coordinator who reaches the case.
    const lead = await person(org, chapters.home);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'coordinator')", [org, lead.id]);
    const name = (id, who = officer, by = lead) => as(by, "select public.assign_member_case($1,$2,$3) as v", [id, unchanged, who.id]);
    const offered = async id => (await as(lead, "select public.list_member_case_assignment_candidates($1) as v", [id])).value.map(row => row.userId);
    await assign(officer, "coordinator", null);
    expect((await name(cases.north)).code).toBe("23514");
    expect(await offered(cases.north)).not.toContain(officer.id);
    await assign(officer, "coordinator", groups.region);
    expect(await offered(cases.north)).toContain(officer.id);
    expect(await offered(cases.beside)).not.toContain(officer.id);
    expect((await name(cases.beside)).code).toBe("23514");
    // A President of the region has no Coordinator role to be named by.
    await assign(people.vp, "vp", groups.region);
    expect((await name(cases.north, people.vp)).code).toBe("23514");
    // The assigned Coordinator reaches the case, so they can also take it on themselves.
    const done = await name(cases.north, officer, officer);
    expect(done.code, done.message).toBe("");
    expect((await query("select coordinator_user_id, coordinator_name from public.member_cases where id = $1", [cases.north])).rows)
      .toEqual([{ coordinator_user_id: officer.id, coordinator_name: "Fictional coordinator" }]);
  });

  it.each(["coordinator", "vp"])("%s: a bulk role change does not end the assignment unsaid", async (role) => {
    const officer = people[role];
    const change = JSON.stringify([{ userId: officer.id, scope: "chapter", chapterId: chapters.home, role, action: "remove" }]);
    const preview = async () => (await as(admin, "select public.preview_bulk_role_changes($1::jsonb) as v", [change])).value;
    await assign(officer, role, null);
    expect((await preview()).rows).toEqual([expect.objectContaining({ status: "change" })]);
    await assign(officer, role, groups.region);
    const { rows, fingerprint } = await preview();
    expect(rows).toEqual([expect.objectContaining({ status: "refused", retry: false, reason: "a group assignment rests on this role; remove it in organization groups first" })]);
    const applied = await as(admin, "select public.apply_bulk_role_changes($1::jsonb,$2) as v", [change, fingerprint]);
    expect(applied.value.counts).toMatchObject({ changed: 0, refused: 1 });
    expect(await scalar("select count(*)::int as v from private.organization_group_steward_roots where user_id = $1", [officer.id])).toBe(1);
  });

  it("can be given a member's check-off below the group, and none beside it", async () => {
    const officer = people.coordinator;
    const leader = people.coordinatorNorth;
    await releaseCalendarHolds(db);
    await query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'features.tasks.coop_checkoff_lists','true'::jsonb)", [org]);
    const list = async (chapter, caller, member) => {
      const task = randomUUID();
      await query("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General') on conflict do nothing", [chapter]);
      await claims(caller);
      await query("insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by,workstream) values ($1,$2,'Fictional sign-up drive',$3,$3,'General')", [task, chapter, caller.id]);
      return as(caller, "select public.create_task_checkoff_list($1,'split_even',$2::uuid[],$3::uuid[],null) as v", [task, [member.id], [officer.id]]);
    };
    await assign(officer, "coordinator", groups.district);
    expect(await list(chapters.north, leader, people.north)).toMatchObject({ code: "22023", message: expect.stringContaining("do not hold a staff role") });
    await assign(officer, "coordinator", groups.region);
    const made = await list(chapters.north, leader, people.north);
    expect(made.code, made.message).toBe("");
    expect(JSON.stringify(made.value)).toContain(officer.id);
  });

  it("does not count an organization Steward grant with no assignment against a covered officer", async () => {
    const officer = people.coordinator;
    // A grant from before the unit rule, as an earlier migration can have left it: no unit in any chapter.
    await query("set local session_replication_role = replica");
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'steward')", [org, officer.id]);
    await query("set local session_replication_role = origin");
    for (const chapter of [chapters.north, chapters.beside]) {
      expect(await scalar("select private.organization_steward_unassigned($1,$2) as v", [officer.id, chapter])).toBe(true);
    }
    await assign(officer, "coordinator", groups.region);
    expect(await scalar("select private.organization_steward_unassigned($1,$2) as v", [officer.id, chapters.north])).toBe(false);
    expect(await scalar("select private.organization_steward_unassigned($1,$2) as v", [officer.id, chapters.beside])).toBe(true);
    // The Steward's own walk ignores an officer assignment.
    expect(await scalar("select count(*)::int as v from private.group_anchor_chapters($1)", [officer.id])).toBe(0);
  });

  it("lets an organization Admin assign and remove a group above chapters, and refuses every other case", async () => {
    const set = (actor, user, role, group, on = true) =>
      as(actor, "select public.set_organization_group_role_anchor($1,$2,$3,$4,$5) as v", [org, user.id, role, group, on]);
    for (const role of ["coordinator", "vp"]) {
      const officer = people[role];
      expect(await set(admin, officer, role, groups.region)).toMatchObject({ code: "", value: { changed: true } });
      expect(await set(admin, officer, role, groups.region)).toMatchObject({ code: "", value: { changed: false } });
      expect((await reach(officer, role)).detail).toContain("south");
      const list = (await as(admin, "select public.list_organization_group_role_anchors($1) as v", [org])).value;
      expect(list.officers.find(row => row.userId === officer.id)).toMatchObject({ role, chapters: ["Fictional home"], groups: [groups.region] });
      // The region is a middle group; the department below a unit takes no officer.
      expect(Object.fromEntries(list.groups.map(row => [row.name, row.officers]))).toEqual({ Region: true, District: true, Fleet: false });
      expect(list.groups.find(row => row.name === "District")).toMatchObject({ parent: "Region", parentId: groups.region });
      const browse = await as(officer, "select public.list_nested_organization_group_children() as v");
      // Their own chapter, where they hold the role, and the group assigned to them.
      expect(browse.value.items.map(row => row.id).sort()).toEqual([groups.home, groups.region].sort());
      expect((await as(officer, "select public.list_nested_organization_group_children($1) as v", [groups.root])).value.items).toEqual([]);
      for (const group of [groups.root, groups.north, groups.unit, groups.department]) {
        expect((await set(admin, officer, role, group)).code).toBe("42501");
      }
      // Someone without the role, and the officers themselves.
      expect((await set(admin, people.north, role, groups.region)).code).toBe("42501");
      expect((await set(officer, people[`${role}North`], role, groups.region)).code).toBe("42501");
      expect((await as(officer, "select public.list_organization_group_role_anchors($1) as v", [org])).code).toBe("42501");
      expect(await set(admin, officer, role, groups.region, false)).toMatchObject({ code: "", value: { changed: true } });
      expect((await reach(officer, role)).list).toEqual(atHome);
      expect((await as(officer, "select public.list_nested_organization_group_children() as v")).value.items.map(row => row.id)).toEqual([groups.home]);
      // The organization-wide role already reaches every chapter, so a group would add nothing.
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, officer.id, role]);
      expect(await set(admin, officer, role, groups.region)).toMatchObject({ code: "22023", message: expect.stringContaining("already reaches every chapter") });
    }
    for (const role of ["steward", "advisor", "admin", null]) expect((await set(admin, people.north, role, groups.region)).code).toBe("22023");
    // An Admin cannot assign themselves, and an Advisor assigns only Regional reps.
    await holdRole(admin, "vp", chapters.home);
    expect((await set(admin, admin, "vp", groups.region)).code).toBe("42501");
    const advisor = people.beside;
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'advisor')", [org, advisor.id]);
    expect((await set(advisor, people.vpNorth, "vp", groups.region)).code).toBe("42501");
    expect((await as(advisor, "select public.list_organization_group_role_anchors($1) as v", [org])).value.officers).toEqual([]);
    expect(await scalar(`select count(*)::int as v from public.organization_audit_events
      where organization_id=$1 and event_type='group_role_anchor_changed'`, [org])).toBe(4);
  });

  it("keeps an assignment's role and what it rests on in step", async () => {
    const officer = people.coordinator;
    const insert = (role, chapter) => query(`insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id)
      values ($1,$2,$3,$4,$5)`, [org, officer.id, role, groups.region, chapter]);
    for (const [role, chapter, code] of [["steward", chapters.home, "23514"], ["regional_rep", chapters.home, "23514"],
      ["vp", chapters.home, "23503"], ["coordinator", chapters.north, "23503"], ["coordinator", null, "23503"], ["steward", null, "23503"]]) {
      await query("savepoint refused");
      await expect(insert(role, chapter), `${role} ${chapter}`).rejects.toMatchObject({ code });
      await query("rollback to savepoint refused");
    }
  });

  it("rolls back to the earlier functions and applies again, and refuses to roll back over an officer's assignment", async () => {
    // As the hosted runner sends a file: without its own begin and commit, and with nothing on the search path.
    const run = async (sql) => {
      await query("set local search_path = ''");
      await query(sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, ""));
      await query("set local search_path = \"$user\", public, extensions");
    };
    const bodies = async () => (await query(`select p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as hash
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') and p.prokind = 'f' order by 1`)).rows;
    const columns = async () => (await query(`select column_name from information_schema.columns
      where table_schema='private' and table_name='organization_group_steward_roots' order by 1`)).rows.map(row => row.column_name);
    const installed = await bodies();
    // Once a later migration builds on these functions, this one is undone only after it, by hand and newest first.
    // What has to hold then is that the rollback says so and changes nothing. A later file that only names one of
    // them does not stop it, and the whole path below runs.
    const functions = [...migration.matchAll(/^create (?:or replace )?function ([\w.]+)/gim)].map(match => match[1]);
    const later = laterMigrationsNaming(findMigrationName(NAME), functions).map(({ name }) => name);
    if (later.length > 0) {
      await query("savepoint later");
      const refusal = await run(rollback).then(() => null, error => error);
      await query("rollback to savepoint later");
      expect(await bodies()).toEqual(installed);
      if (refusal) {
        expect(refusal, later.join(", ")).toMatchObject({ code: "55000",
          message: expect.stringMatching(/^(not the definition this migration installed|still used by a later migration): /u) });
        return;
      }
    }
    await assign(people.coordinator, "coordinator", groups.region);
    await query("savepoint refused");
    await expect(run(rollback)).rejects.toMatchObject({ code: "55000", message: expect.stringContaining("officers hold group assignments") });
    await query("rollback to savepoint refused");
    await assign(people.coordinator, "coordinator", null);
    await run(rollback);
    expect(await columns()).toEqual(["group_id", "organization_id", "role", "user_id"]);
    const earlier = await bodies();
    expect(earlier.map(row => row.name)).not.toContain("private.group_anchor_chapters(uuid,text)");
    expect((await reach(people.coordinator, "coordinator")).list).toEqual(atHome);
    await run(migration);
    expect(await bodies()).toEqual(installed);
    await assign(people.coordinator, "coordinator", groups.region);
    expect((await reach(people.coordinator, "coordinator")).detail).toContain("south");
  });
});
