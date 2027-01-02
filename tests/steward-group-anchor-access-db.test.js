// @vitest-environment node
// #9491 S3 (REQ-UG-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122): a Steward anchored at a chapter
// group, or at a group above chapter groups, reaches every chapter below the anchor and none beside it, and the
// member lists and the per-person detail reads name the same people (ruling B scoped to C).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const sql = loadMigrationSql("steward_group_anchors_reach_chapters");

// The inventory of functions that decided Steward coverage from assignment rows themselves (PR body, part A).
const replaced = [
  "private.organization_steward_scope_allows",
  "private.organization_steward_unassigned",
  "private.chapter_scoped_role_allows",
  "private.chapter_scoped_member_ids",
  "private.steward_reader_covers_member",
  "public.staff_can_see_user",
  "private.case_note_mention_role_covers_member",
  "private.task_checkoff_actor_can_see_member",
  "public.create_task_checkoff_list",
  "private.intake_owner_roles",
  "private.intake_owner_in_actor_scope",
  "private.organization_coordination_document_allows",
  "private.unit_staff_capability_allows",
  "private.unit_staff_member_capability_allows",
  "public.get_organization_analytics_workspace",
];

it("replaces every inventoried coverage reader through a hosted-safe transaction behind its reviewed body", () => {
  expect(sourceTransactionProblem(sql)).toBeNull();
  const created = [...sql.matchAll(/create or replace function ([\w.]+)/gi)].map(match => match[1]);
  expect(created).toEqual(replaced);
  for (const name of replaced) expect(sql).toContain(`unreviewed predecessor: ${name}(`);
  expect([...sql.matchAll(/^create function ([\w.]+)/gim)].map(match => match[1]))
    .toEqual(["private.group_anchor_chapters", "private.group_anchor_covers"]);
  // Stewards only; assignment rows and the one-assignment rule stay as they are.
  expect(sql).toContain("p_role = 'steward'");
  expect(sql).not.toMatch(/function private\.steward_assignment_scopes/i);
  expect(sql).not.toMatch(/enforce_one_steward_assignment/i);
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("Steward group anchors reach the chapters below them", () => {
  let db, org, otherOrg, chapters, groups, people, steward, legacy;
  const query = (statement, args) => db.query(statement, args);

  async function owner() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  }

  // The caller's session claims; private helpers are not granted to signed-in users, so they run as the owner.
  async function claims(actor) {
    await owner();
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: actor.aal ?? "aal2" }),
    ]);
  }

  async function as(actor) {
    await claims(actor);
    await query("set local role authenticated");
  }

  async function person(tenant, profileChapter, memberships = [profileChapter]) {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, profileChapter]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    for (const chapter of memberships) {
      await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapter]);
    }
    return { id, session };
  }

  const grantSteward = actor =>
    query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'steward')", [org, actor.id]);

  async function anchor(groupId) {
    await owner();
    await query("delete from private.organization_group_steward_roots where user_id = $1", [steward.id]);
    if (groupId) {
      await query(`insert into private.organization_group_steward_roots(organization_id, user_id, group_id, role)
        values ($1, $2, $3, 'steward')`, [org, steward.id, groupId]);
    }
  }

  const ids = rows => rows.map(row => row.id).sort();
  const everyone = () => [...Object.values(people), steward, legacy].map(row => row.id);

  // What the actor reaches as a Steward, by every list and every detail read.
  async function reach(actor) {
    await as(actor);
    const list = ids((await query("select id from private.staff_visible_member_ids('steward') as id")).rows);
    const detail = [];
    for (const target of everyone()) {
      if ((await query("select public.staff_can_see_user($1, 'steward') as ok", [target])).rows[0].ok) detail.push(target);
    }
    await claims(actor);
    const scoped = ids((await query("select id from private.chapter_scoped_member_ids('steward') as id")).rows);
    await owner();
    const reader = [];
    for (const target of everyone()) {
      if ((await query("select private.steward_reader_covers_member($1, $2) as ok", [actor.id, target])).rows[0].ok) reader.push(target);
    }
    const inOrg = id => everyone().includes(id);
    return { list: list.filter(inOrg), scoped: scoped.filter(inOrg), detail: detail.sort(), reader: reader.sort() };
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await query("begin");
    org = randomUUID();
    otherOrg = randomUUID();
    chapters = { north: "anchor-north-" + org, south: "anchor-south-" + org, beside: "anchor-beside-" + org, foreign: "anchor-foreign-" + otherOrg };
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    await query(`insert into public.chapters(id,name,slug,organization_id,order_index)
      values ($1,$1,$1,$4,9961),($2,$2,$2,$4,9962),($3,$3,$3,$4,9963),($5,$5,$5,$6,9964)`,
    [chapters.north, chapters.south, chapters.beside, org, chapters.foreign, otherOrg]);
    people = {
      north: await person(org, chapters.north),
      south: await person(org, chapters.south),
      beside: await person(org, chapters.beside),
      // Selected chapter beside the anchor, active membership below it.
      crossing: await person(org, chapters.beside, [chapters.north]),
      lapsed: await person(org, chapters.south),
      foreign: await person(otherOrg, chapters.foreign),
    };
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [people.lapsed.id]);
    // A Steward from before the unit rule: the actual backfill gives carry-over coverage in every chapter.
    legacy = await person(org, chapters.north);
    await grantSteward(legacy);
    await migrateLegacyStewardFixtures(db);
    // A Steward granted after it holds the required unit in every chapter: here an empty one, so the
    // Steward reaches no one until an anchor.
    steward = await person(org, chapters.north, [chapters.north, chapters.south, chapters.beside]);
    await grantSteward(steward);
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapters.north]);
    for (const chapter of [chapters.north, chapters.south, chapters.beside]) {
      await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapter]);
      const quiet = (await query(`insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Quiet','unit') returning id`,
        [org, chapter])).rows[0].id;
      await scopeFixtureSteward(db, steward.id, chapter, quiet);
    }
    await query("set constraints all immediate");
    // The S1 mirror put the root and one group per chapter in place; put north and south under a region.
    const tree = (await query(`select id, parent_id, chapter_id from private.organization_groups where organization_id = $1`, [org])).rows;
    const root = tree.find(row => row.parent_id === null).id;
    const chapterGroup = id => tree.find(row => row.chapter_id === id).id;
    const region = randomUUID();
    await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'Region','Region')", [org, region, root]);
    await query("update private.organization_groups set parent_id = $3 where organization_id = $1 and id = any($2::uuid[])",
      [org, [chapterGroup(chapters.north), chapterGroup(chapters.south)], region]);
    const unit = (await query(`insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Depot','unit') returning id`,
      [org, chapters.north])).rows[0].id;
    const unitGroup = (await query("select id from private.organization_groups where unit_id = $1", [unit])).rows[0].id;
    const department = randomUUID();
    await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'Fleet','Department')", [org, department, unitGroup]);
    groups = { root, region, north: chapterGroup(chapters.north), beside: chapterGroup(chapters.beside), unit: unitGroup, department };
  });

  afterEach(async () => {
    if (db) {
      await query("rollback");
      await db.end();
    }
  });

  it("reaches the chapters below a middle group, none beside it, and lists and detail reads agree", async () => {
    await anchor(null);
    const none = await reach(steward);
    expect(none.list).toEqual([]);
    expect(none.detail).toEqual([]);
    expect(none.reader).toEqual([]);

    await anchor(groups.region);
    // As carry-over coverage does, a chapter's people include a selected-chapter profile whose chapter
    // membership has lapsed; the membership-based list (chapter_scoped_member_ids) names active members only.
    const active = [people.north, people.south, people.crossing, steward, legacy].map(row => row.id).sort();
    const below = [...active, people.lapsed.id].sort();
    const answer = await reach(steward);
    expect(answer).toEqual({ list: below, scoped: active, detail: below, reader: below });
    for (const outside of [people.beside, people.foreign]) {
      expect(answer.list).not.toContain(outside.id);
      expect(answer.detail).not.toContain(outside.id);
    }

    await anchor(groups.north);
    const north = [people.north, people.crossing, steward, legacy].map(row => row.id).sort();
    expect(await reach(steward)).toEqual({ list: north, scoped: north, detail: north, reader: north });
  });

  it("counts an anchor over every chapter exactly as carry-over coverage everywhere", async () => {
    await anchor(groups.root);
    const anchored = await reach(steward);
    const carried = await reach(legacy);
    expect(anchored).toEqual(carried);
    expect(anchored.list).toHaveLength(7);
    expect(anchored.list).not.toContain(people.foreign.id);
  });

  it("reaches nothing from a unit or department anchor, or once the Steward grant is gone", async () => {
    for (const below of [groups.unit, groups.department]) {
      await anchor(below);
      expect(await reach(steward)).toEqual({ list: [], scoped: [], detail: [], reader: [] });
    }
    // A department sits below a unit group: even a chapter group moved below it stays out of reach.
    await owner();
    await query("update private.organization_groups set parent_id = $3 where organization_id = $1 and id = $2", [org, groups.beside, groups.department]);
    await anchor(groups.department);
    expect(await reach(steward)).toEqual({ list: [], scoped: [], detail: [], reader: [] });
    expect((await query("select count(*)::int as n from private.group_anchor_chapters($1)", [steward.id])).rows[0].n).toBe(0);
    await anchor(groups.region);
    await query("delete from public.organization_role_grants where organization_id = $1 and user_id = $2 and role = 'steward'", [org, steward.id]);
    expect((await query("select count(*)::int as n from private.organization_group_steward_roots where user_id = $1", [steward.id])).rows[0].n).toBe(0);
    expect(await reach(steward)).toEqual({ list: [], scoped: [], detail: [], reader: [] });
  });

  it("carries the anchor into the case, mention, task, intake and capability readers, and only for Stewards", async () => {
    await anchor(groups.region);
    const scalar = async (statement, args) => (await query(statement, args)).rows[0].v;
    await owner();
    expect(await scalar("select private.group_anchor_covers($1,'steward',$2,$3) as v", [steward.id, chapters.north, people.north.id])).toBe(true);
    expect(await scalar("select private.group_anchor_covers($1,'steward',$2,$3) as v", [steward.id, chapters.south, people.lapsed.id])).toBe(false);
    expect(await scalar("select private.group_anchor_covers($1,'steward',$2,null) as v", [steward.id, chapters.south])).toBe(true);
    expect(await scalar("select private.group_anchor_covers($1,'steward',$2,null) as v", [steward.id, chapters.beside])).toBe(false);
    expect(await scalar("select private.group_anchor_covers($1,'coordinator',$2,null) as v", [steward.id, chapters.north])).toBe(false);
    // A chapter added after the grant has no assignment of the Steward's: an anchor above it covers it.
    const late = "anchor-late-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,9965)", [late, org]);
    await query("update private.organization_groups set parent_id = $2 where organization_id = $1 and chapter_id = $3", [org, groups.region, late]);
    expect(await scalar("select private.organization_steward_unassigned($1,$2) as v", [steward.id, late])).toBe(false);
    await anchor(groups.north);
    expect(await scalar("select private.organization_steward_unassigned($1,$2) as v", [steward.id, late])).toBe(true);
    await anchor(groups.region);
    expect(await scalar("select private.intake_owner_roles($1,$2) as v", [steward.id, chapters.north])).toEqual(["steward"]);
    expect(await scalar("select private.intake_owner_in_actor_scope($1,$2,$3) as v", [steward.id, people.north.id, chapters.north])).toBe(true);
    expect(await scalar("select private.intake_owner_in_actor_scope($1,$2,$3) as v", [steward.id, people.beside.id, chapters.beside])).toBe(false);
    for (const [chapter, target, expected] of [[chapters.north, people.north, true], [chapters.south, people.south, true], [chapters.beside, people.beside, false]]) {
      expect(await scalar("select private.organization_steward_scope_allows($1,$2,$3) as v", [steward.id, chapter, target.id])).toBe(expected);
      expect(await scalar("select private.actor_role_covers_member($1,$2,'steward',$3,true) as v", [steward.id, chapter, target.id])).toBe(expected);
      expect(await scalar("select private.case_note_mention_role_covers_member($1,$2,'steward',$3,true) as v", [steward.id, chapter, target.id])).toBe(expected);
      expect(await scalar("select private.task_checkoff_actor_can_see_member($1,$2,$3) as v", [steward.id, chapter, target.id])).toBe(expected);
    }
    await claims(steward);
    expect(await scalar("select private.chapter_scoped_role_allows($1,'steward',$2,true) as v", [chapters.south, people.south.id])).toBe(true);
    expect(await scalar("select private.chapter_scoped_role_allows($1,'steward',$2,true) as v", [chapters.beside, people.beside.id])).toBe(false);
    expect(await scalar("select private.chapter_scoped_role_allows($1,'coordinator',$2,true) as v", [chapters.south, people.south.id])).toBe(false);
    expect(await scalar("select private.unit_staff_member_capability_allows($1,$2,'records') as v", [chapters.north, people.north.id])).toBe(true);
    // The anchor adds the Steward role only: an officer grant held beside it is not an intake owner role.
    await owner();
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'vp')", [org, steward.id]);
    expect(await scalar("select private.intake_owner_roles($1,$2) as v", [steward.id, chapters.north])).toEqual(["steward"]);
  });

  it("gives no reach when staff MFA is required and the Steward has no second factor", async () => {
    await anchor(groups.region);
    expect((await reach(steward)).list.length).toBeGreaterThan(0);
    await query(`insert into public.org_security_policy (organization_id, require_member_mfa, require_staff_mfa)
      values ($1,false,true) on conflict (organization_id) where organization_id is not null
      do update set require_staff_mfa = true`, [org]);
    await query("delete from auth.mfa_factors where user_id = $1", [steward.id]);
    await query("update auth.sessions set aal = 'aal1' where id = $1", [steward.session]);
    expect(await reach({ ...steward, aal: "aal1" })).toEqual({ list: [], scoped: [], detail: [], reader: [] });
    expect(await reach(steward)).toEqual({ list: [], scoped: [], detail: [], reader: [] });
  });
});
