// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem, stripOuterTransaction } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const sql = loadMigrationSql("nested_organization_groups");
const officerSql = loadMigrationSql("officer_organization_group_scope");
const bridgeSql = loadMigrationSql("bridge_chapters_and_units_into_group_tree");
const placementSql = loadMigrationSql("one_placement_source_for_group_members");
const followUpSql = loadMigrationSql("group_placement_follow_up");
const empty = { items: [], hasMore: false };
it("adds the directory through a hosted-safe transaction without replacing legacy readers", () => {
  expect(sourceTransactionProblem(sql)).toBeNull();
  expect(sql).not.toMatch(/create or replace function/i);
  expect(sql).toContain("references private.organization_groups(organization_id, id)");
});

it("bridges chapters and units into the tree through a hosted-safe transaction over the reviewed parent guard", () => {
  expect(sourceTransactionProblem(bridgeSql)).toBeNull();
  expect(bridgeSql).toContain("unreviewed predecessor: private.enforce_organization_group_parent()");
  expect(bridgeSql).toContain("on delete set null (chapter_id)");
  expect(bridgeSql).toContain("on delete set null (unit_id)");
  // Only the parent guard is replaced; no reader changes in this slice.
  expect(bridgeSql.match(/create or replace function [\w.]+/gi)).toEqual(["create or replace function private.enforce_organization_group_parent"]);
});

it("stores placement once through a hosted-safe transaction over the reviewed unit mirror", () => {
  expect(sourceTransactionProblem(placementSql)).toBeNull();
  expect(placementSql).toContain("unreviewed predecessor: private.mirror_unit_organization_group()");
  expect(placementSql).toContain("references public.member_chapter_memberships(user_id, chapter_id) on update cascade on delete cascade");
  // Only the unit mirror is replaced (adopt on restore); no reader changes in this slice.
  expect(placementSql.match(/create or replace function [\w.]+/gi)).toEqual(["create or replace function private.mirror_unit_organization_group"]);
  expect(placementSql).toContain("perform private.sync_unit_organization_group(new.id, true);");
});

it("ships the S2 gate's follow-up through a hosted-safe transaction over the three reviewed functions it replaces", () => {
  expect(sourceTransactionProblem(followUpSql)).toBeNull();
  for (const fn of ["mirror_unit_organization_group()", "place_chapter_unit_member()", "rehome_organization_group_members()",
    "organization_group_legacy_unit(uuid,uuid)"]) {
    expect(followUpSql).toContain(`"private.${fn}": "`);
  }
  expect(followUpSql.match(/create or replace function [\w.]+/gi)).toEqual(["create or replace function private.mirror_unit_organization_group",
    "create or replace function private.organization_group_legacy_unit",
    "create or replace function private.place_chapter_unit_member", "create or replace function private.rehome_organization_group_members"]);
  expect(followUpSql).toContain("perform private.sync_unit_organization_group(new.id, false);");
  expect(followUpSql).not.toContain("sync_unit_organization_group(new.id, true)");
  expect(followUpSql).toContain("deferrable initially deferred");
});

it("widens the directory to officer hats through a hosted-safe transaction over the reviewed reader", () => {
  expect(sourceTransactionProblem(officerSql)).toBeNull();
  expect(officerSql).toContain("unreviewed predecessor: public.list_nested_organization_group_children(uuid, uuid, integer)");
  expect(officerSql).toContain("check (role in ('steward', 'coordinator', 'advisor', 'vp'))");
  expect(officerSql).toContain("primary key (organization_id, user_id, role, group_id)");
  expect(officerSql).toContain("private.has_organization_role(org, array[scope.role])");
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("nested group storage and scoped reads", () => {
  let db, org, otherOrg, chapter, stewards;
  const query = (statement, args) => db.query(statement, args);
  const read = async (parent = null, cursor = null, limit = 50) =>
    (await query("select public.list_nested_organization_group_children($1, $2, $3) as page", [parent, cursor, limit])).rows[0].page;

  async function owner() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  }

  async function as(actor, aal = actor.aal) {
    await owner();
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal }),
    ]);
    await query("set local role authenticated");
  }

  async function refuse(statement, args, code) {
    await query("savepoint refused");
    try {
      await expect(query(statement, args)).rejects.toMatchObject({ code });
    } finally {
      await query("rollback to savepoint refused");
      await query("release savepoint refused");
    }
  }

  async function group(tenant, parent, name, kind, id = randomUUID()) {
    await query(`insert into private.organization_groups(organization_id, id, parent_id, name, kind)
      values ($1, $2, $3, $4, $5)`, [tenant, id, parent, name, kind]);
    return { id, parentId: parent, name, kind };
  }

  function assign(tenant, actor, anchor, role = "steward") {
    return query(`insert into private.organization_group_steward_roots(organization_id, user_id, group_id, role)
      values ($1, $2, $3, $4)`, [tenant, actor.id, anchor, role]);
  }

  async function createSteward(tenant, selectedChapter, { id = randomUUID(), email = id + "@example.invalid", runId = null, aal = "aal2", role = "steward" } = {}) {
    const session = randomUUID();
    await query("insert into auth.users(id, email, raw_app_meta_data) values($1, $2, $3)", [
      id, email, runId ? { tamarack_run_id: runId } : {},
    ]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, selectedChapter]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,$3,now(),now())", [session, id, aal]);
    if (aal === "aal2") {
      await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
        [randomUUID(), id]);
    }
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, selectedChapter]);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [tenant, id, role]);
    return { id, session, aal };
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await query("begin");
    org = randomUUID();
    otherOrg = randomUUID();
    chapter = "group-proof-" + org;
    const otherChapter = "group-proof-" + otherOrg;
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,9973),($3,$3,$3,$4,9974)", [chapter, org, otherChapter, otherOrg]);
    stewards = {
      local: await createSteward(org, chapter),
      sibling: await createSteward(org, chapter),
      other: await createSteward(otherOrg, otherChapter),
    };
    await migrateLegacyStewardFixtures(db);
    await query("set constraints all immediate");
    // #9491 S1 mirrors each new chapter into the group tree. These cases build
    // their own trees, so start them from an empty one; the bridge cases below
    // rebuild the mirror themselves.
    await clearTrees(org, otherOrg);
  });

  async function clearTrees(...tenants) {
    // The parent key is checked at the end of the statement, so one delete clears a whole tree.
    await query("delete from private.organization_groups where organization_id = any($1::uuid[])", [tenants]);
  }

  afterEach(async () => {
    if (db) {
      await query("rollback");
      await db.end();
    }
  });

  it("pages four levels and deeper from the assigned root with no ancestor, sibling or foreign data", async () => {
    const national = await group(org, null, "National union", "National");
    const local = await group(org, national.id, "Local", "Affiliate");
    const agency = await group(org, local.id, "Agency group", "Agency", "00000000-0000-4000-8000-000000000001");
    const second = await group(org, local.id, "Second agency", "Agency", "00000000-0000-4000-8000-000000000002");
    const department = await group(org, agency.id, "Department", "Department");
    const crew = await group(org, department.id, "Crew", "Facility team");
    const sibling = await group(org, national.id, "Sibling Local", "Affiliate");
    const foreign = await group(otherOrg, null, "Foreign hierarchy", "National");
    await group(otherOrg, foreign.id, "Foreign affiliate", "Affiliate");
    // Reuse a UUID across tenants to pin the composite key at every hop.
    const otherAgency = await group(otherOrg, foreign.id, "Foreign UUID collision", "Affiliate", agency.id);
    const otherDepartment = await group(otherOrg, otherAgency.id, "Foreign department", "Department");
    await assign(org, stewards.local, local.id);
    await assign(org, stewards.sibling, sibling.id);
    await assign(otherOrg, stewards.other, foreign.id);

    await as(stewards.local);
    expect(await read()).toEqual({ items: [{ ...local, parentId: null }], hasMore: false });
    expect(await read(local.id, null, 1)).toEqual({ items: [agency], hasMore: true });
    expect(await read(local.id, agency.id, 1)).toEqual({ items: [second], hasMore: false });
    expect(await read(agency.id)).toEqual({ items: [department], hasMore: false });
    expect(await read(department.id)).toEqual({ items: [crew], hasMore: false });
    for (const hidden of [national.id, sibling.id, foreign.id, randomUUID()]) {
      expect(await read(hidden, agency.id)).toEqual(empty);
    }
    await as(stewards.sibling);
    expect(await read()).toEqual({ items: [{ ...sibling, parentId: null }], hasMore: false });
    expect(await read(local.id)).toEqual(empty);
    await as(stewards.other);
    expect(await read(local.id)).toEqual(empty);
    expect(await read(agency.id)).toEqual({ items: [otherDepartment], hasMore: false });
  });

  it("requires an explicit current grant and an unrestricted verified session", async () => {
    const anchor = await group(org, null, "National", "National");
    await as(stewards.local);
    expect(await read()).toEqual(empty);
    await owner();
    await assign(org, stewards.local, anchor.id);
    await as(stewards.local);
    expect((await read()).items).toEqual([anchor]);
    await refuse("insert into private.organization_groups(organization_id,name,kind) values ($1,'Other','Local')", [org], "42501");
    await refuse("select * from private.organization_group_steward_roots", [], "42501");
    await as(stewards.local, "aal1");
    await refuse("select public.list_nested_organization_group_children()", [], "42501");
    await owner();
    await query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [stewards.local.session, stewards.local.id]);
    await as(stewards.local);
    await refuse("select public.list_nested_organization_group_children()", [], "42501");
    await owner();
    await query("delete from private.member_pin_sessions where session_id=$1", [stewards.local.session]);
    await query("set local role anon");
    await refuse("select public.list_nested_organization_group_children()", [], "42501");

    await owner();
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='steward'", [org, stewards.local.id]);
    await as(stewards.local);
    expect(await read()).toEqual(empty);
    await owner();
    await query("set constraints all deferred");
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'steward')", [org, stewards.local.id]);
    await migrateLegacyStewardFixtures(db);
    await as(stewards.local);
    expect(await read()).toEqual(empty);
    await owner();
    await assign(org, stewards.local, anchor.id);
    await query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org, stewards.local.id]);
    const surviving = await query("select 1 from private.organization_group_steward_roots where organization_id=$1 and user_id=$2", [org, stewards.local.id]);
    expect(surviving.rows).toEqual([]);
    await as(stewards.local);
    await refuse("select public.list_nested_organization_group_children()", [], "42501");
    await owner();
    await query("update public.organization_memberships set status='active', revoked_at=null where organization_id=$1 and user_id=$2", [org, stewards.local.id]);
    await as(stewards.local);
    expect(await read()).toEqual(empty);
  });

  it("keeps the SAMPLE-shaped legacy directory identical across the actual migration replay", async () => {
    // Undo only this additive schema inside the fixture's rollback. Replay
    // the same body the hosted runner will use against the populated fixture.
    await undoPlacements();
    await query("drop function public.list_nested_organization_group_children(uuid, uuid, integer)");
    await query("drop table private.organization_group_steward_roots, private.organization_groups");
    await query("drop function private.enforce_organization_group_parent()");
    await query("delete from private.account_lifecycle_manifest where schema_name='private' and table_name='organization_group_steward_roots'");
    const legacy = async () => (await query("select public.list_chapter_units() units, public.get_organization_local_profile() profile")).rows[0];
    await as(stewards.local);
    const before = await legacy();
    expect(before.units.length).toBeGreaterThan(0);
    await owner();
    await query(stripOuterTransaction(sql));
    const anchor = await group(org, null, "National", "National");
    await assign(org, stewards.local, anchor.id);
    await as(stewards.local);
    expect(await legacy()).toEqual(before);
    expect((await read()).items).toEqual([anchor]);
  });

  it("requires staff MFA enrollment even when member MFA is optional", async () => {
    const anchor = await group(org, null, "National", "National");
    const steward = stewards.local;
    await assign(org, steward, anchor.id);
    await query("delete from auth.mfa_factors where user_id=$1", [steward.id]);
    await query("update auth.sessions set aal='aal1' where id=$1", [steward.session]);
    await query(`insert into public.org_security_policy(organization_id, require_member_mfa, require_staff_mfa)
      values ($1, false, true) on conflict (organization_id) where organization_id is not null
      do update set require_member_mfa=false, require_staff_mfa=true`, [org]);

    await as(steward, "aal1");
    expect(await read()).toEqual(empty);

    await owner();
    await query("update public.org_security_policy set require_staff_mfa=false where organization_id=$1", [org]);
    await as(steward, "aal1");
    expect((await read()).items).toEqual([anchor]);
  });

  async function officerTree() {
    const national = await group(org, null, "National union", "National");
    const local = await group(org, national.id, "Local", "Affiliate");
    const agency = await group(org, local.id, "Agency group", "Agency", "00000000-0000-4000-8000-000000000001");
    const second = await group(org, local.id, "Second agency", "Agency", "00000000-0000-4000-8000-000000000002");
    const department = await group(org, agency.id, "Department", "Department");
    const crew = await group(org, department.id, "Crew", "Facility team");
    const desk = await group(org, second.id, "Second agency desk", "Department");
    return { national, local, agency, second, department, crew, desk };
  }

  it("scopes an officer to a middle group: every group below it and none beside or above it", async () => {
    const tree = await officerTree();
    const officer = await createSteward(org, chapter, { role: "coordinator" });
    await assign(org, officer, tree.agency.id, "coordinator");
    await as(officer);
    expect(await read()).toEqual({ items: [{ ...tree.agency, parentId: null }], hasMore: false });
    expect(await read(tree.agency.id)).toEqual({ items: [tree.department], hasMore: false });
    expect(await read(tree.department.id)).toEqual({ items: [tree.crew], hasMore: false });
    for (const hidden of [tree.national.id, tree.local.id, tree.second.id, tree.desk.id, randomUUID()]) {
      expect(await read(hidden)).toEqual(empty);
    }

    // A second hat adds its own branch; both are listed at the top and page.
    await owner();
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'vp')", [org, officer.id]);
    await assign(org, officer, tree.second.id, "vp");
    await as(officer);
    expect(await read()).toEqual({ items: [{ ...tree.agency, parentId: null }, { ...tree.second, parentId: null }], hasMore: false });
    expect(await read(null, null, 1)).toEqual({ items: [{ ...tree.agency, parentId: null }], hasMore: true });
    expect(await read(null, tree.agency.id, 1)).toEqual({ items: [{ ...tree.second, parentId: null }], hasMore: false });
    expect(await read(tree.second.id)).toEqual({ items: [tree.desk], hasMore: false });
    expect(await read(tree.local.id)).toEqual(empty);

    // Revoking a hat removes the groups assigned under it, and with them its reach.
    await owner();
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='coordinator'", [org, officer.id]);
    expect((await query(`select role, group_id from private.organization_group_steward_roots
      where organization_id=$1 and user_id=$2`, [org, officer.id])).rows).toEqual([{ role: "vp", group_id: tree.second.id }]);
    await as(officer);
    expect(await read()).toEqual({ items: [{ ...tree.second, parentId: null }], hasMore: false });
    expect(await read(tree.agency.id)).toEqual(empty);
    expect(await read(tree.department.id)).toEqual(empty);
  });

  it("serves an organization-wide officer who has no chapter, in one organization only", async () => {
    const tree = await officerTree();
    const officer = await createSteward(org, chapter, { role: "vp" });
    await query("delete from public.member_chapter_memberships where user_id=$1", [officer.id]);
    await query("update public.member_profiles set chapter_id=null where id=$1", [officer.id]);
    await assign(org, officer, tree.local.id, "vp");
    await as(officer);
    expect(await read()).toEqual({ items: [{ ...tree.local, parentId: null }], hasMore: false });
    expect(await read(tree.agency.id)).toEqual({ items: [tree.department], hasMore: false });
    expect(await read(tree.national.id)).toEqual(empty);
    // A second active organization and no chapter leave no single organization to read.
    await owner();
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [otherOrg, officer.id]);
    await as(officer);
    await refuse("select public.list_nested_organization_group_children()", [], "42501");
  });

  it("assigns officer groups only for a held officer or Steward hat, once per hat and group", async () => {
    const tree = await officerTree();
    const advisor = await createSteward(org, chapter, { role: "advisor" });
    const admin = await createSteward(org, chapter, { role: "admin" });
    const insert = "insert into private.organization_group_steward_roots(organization_id,user_id,group_id,role) values ($1,$2,$3,$4)";
    await refuse(insert, [org, admin.id, tree.local.id, "admin"], "23514");
    await refuse(insert, [org, advisor.id, tree.local.id, "vp"], "23503");
    await refuse(insert, [org, stewards.other.id, tree.local.id, "steward"], "23503");
    await assign(org, advisor, tree.local.id, "advisor");
    await refuse(insert, [org, advisor.id, tree.local.id, "advisor"], "23505");
    await assign(org, advisor, tree.second.id, "advisor");
    await as(advisor);
    const assigned = [tree.local, tree.second].map(row => ({ ...row, parentId: null })).sort((a, b) => a.id.localeCompare(b.id));
    expect(await read()).toEqual({ items: assigned, hasMore: false });
    expect(await read(tree.department.id)).toEqual({ items: [tree.crew], hasMore: false });
    expect(await read(tree.national.id)).toEqual(empty);
    await as(admin);
    expect(await read()).toEqual(empty);

    // An officer hat follows the same staff MFA rule as a Steward's.
    await owner();
    await query(`insert into public.org_security_policy(organization_id, require_member_mfa, require_staff_mfa)
      values ($1, false, true) on conflict (organization_id) where organization_id is not null
      do update set require_member_mfa=false, require_staff_mfa=true`, [org]);
    await query("delete from auth.mfa_factors where user_id=$1", [advisor.id]);
    await query("update auth.sessions set aal='aal1' where id=$1", [advisor.session]);
    await as(advisor, "aal1");
    expect(await read()).toEqual(empty);
  });

  it("applies over the merged Steward directory and leaves every Steward read identical", async () => {
    // Restore the reviewed predecessor inside the rollback, then replay the
    // exact hosted body of this migration over a populated directory.
    await undoPlacements();
    await query("drop function public.list_nested_organization_group_children(uuid, uuid, integer)");
    await query("drop table private.organization_group_steward_roots, private.organization_groups");
    await query("drop function private.enforce_organization_group_parent()");
    await query("delete from private.account_lifecycle_manifest where schema_name='private' and table_name='organization_group_steward_roots'");
    await query(stripOuterTransaction(sql));
    const tree = await officerTree();
    await assign(org, stewards.local, tree.local.id);
    await assign(org, stewards.sibling, tree.second.id);
    const reads = async () => {
      const answers = [];
      for (const actor of [stewards.local, stewards.sibling, stewards.other]) {
        await as(actor);
        for (const [parent, cursor, limit] of [[null, null, 50], [tree.local.id, null, 1], [tree.local.id, tree.agency.id, 1],
          [tree.agency.id, null, 50], [tree.department.id, null, 50], [tree.second.id, null, 50], [tree.national.id, null, 50]]) {
          answers.push(await read(parent, cursor, limit));
        }
      }
      await owner();
      return answers;
    };
    const before = await reads();
    expect(before.filter(answer => answer.items.length > 0)).toHaveLength(8);
    await owner();
    await query(stripOuterTransaction(officerSql));
    expect(await reads()).toEqual(before);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'coordinator')", [org, stewards.sibling.id]);
    await assign(org, stewards.sibling, tree.agency.id, "coordinator");
    await as(stewards.sibling);
    expect((await read()).items.map(row => row.id)).toEqual([tree.agency.id, tree.second.id]);
    await owner();
    await query("savepoint replay_again");
    await expect(query(stripOuterTransaction(officerSql))).rejects.toMatchObject({ code: "55000" });
    await query("rollback to savepoint replay_again");
  });

  it("refuses invalid parent edges and removes groups with their tenant", async () => {
    const root = await group(org, null, "National", "National");
    const child = await group(org, root.id, "Local", "Local");
    const isolated = randomUUID();
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text)", [isolated]);
    const isolatedRoot = await group(isolated, null, "Isolated national", "National");
    await group(isolated, isolatedRoot.id, "Isolated Local", "Local");
    await assign(org, stewards.local, child.id);
    const insert = "insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'Invalid','Test')";
    const missing = randomUUID();
    await refuse(insert, [org, randomUUID(), isolatedRoot.id], "23503");
    await refuse(insert, [org, randomUUID(), missing], "23503");
    await refuse(insert, [org, missing, missing], "23503");
    await refuse(insert + ", ($1,$3,$2,'Cycle','Test')", [org, randomUUID(), missing], "23503");
    await refuse("update private.organization_groups set parent_id=$1 where organization_id=$2 and id=$3", [child.id, org, root.id], "23514");
    await refuse("delete from private.organization_groups where organization_id=$1 and id=$2", [org, root.id], "23503");
    await refuse("insert into private.organization_group_steward_roots(organization_id,user_id,group_id) values ($1,$2,$3)", [otherOrg, stewards.other.id, child.id], "23503");
    await query("delete from public.organizations where id=$1", [isolated]);
    expect((await query("select id from private.organization_groups where organization_id=$1", [isolated])).rows).toEqual([]);
  });

  it("refuses a cycle through a temporarily deleted ancestor under deferred constraints", async () => {
    const root = await group(org, null, "National", "National");
    const child = await group(org, root.id, "Local", "Local");
    const grandchild = await group(org, child.id, "Department", "Department");
    await query("set constraints all deferred");
    await query("delete from private.organization_groups where organization_id=$1 and id=$2", [org, child.id]);
    await refuse(`insert into private.organization_groups(organization_id,id,parent_id,name,kind)
      values ($1,$2,$3,'Local','Local')`, [org, child.id, grandchild.id], "23514");
    await group(org, root.id, child.name, child.kind, child.id);
    await query("set constraints all immediate");
  });

  // #9491 S1: today's chapters and units become groups at the same places.
  const groupRows = async (tenant) => (await query(`select id, parent_id, name, kind, chapter_id, unit_id
    from private.organization_groups where organization_id=$1 order by name, id`, [tenant])).rows;
  const linked = async (column, key) => (await query(`select id, parent_id, name, kind, chapter_id, unit_id
    from private.organization_groups where ${column}=$1`, [key])).rows[0];

  async function unit(tenant, chapterId, name, kind = "unit") {
    return (await query(`insert into private.chapter_units(organization_id, chapter_id, name, kind)
      values ($1, $2, $3, $4) returning id`, [tenant, chapterId, name, kind])).rows[0].id;
  }

  async function undoBridge() {
    await undoPlacements();
    for (const [table, name] of [["public.chapters", "organization_group_mirror"], ["private.chapter_units", "organization_group_mirror"],
      ["public.chapters", "organization_group_prune"], ["private.chapter_units", "organization_group_prune"]]) {
      await query(`drop trigger ${name} on ${table}`);
    }
    for (const fn of ["mirror_chapter_organization_group()", "mirror_unit_organization_group()", "prune_chapter_organization_group()",
      "prune_unit_organization_group()", "bridge_organization_groups(uuid)", "sync_unit_organization_group(uuid, boolean)",
      "sync_chapter_organization_group(text, boolean)", "ensure_organization_group_root(uuid)", "organization_group_clean_name(text, text)"]) {
      await query(`drop function private.${fn}`);
    }
    await query("alter table private.organization_groups drop column chapter_id, drop column unit_id");
    await query("drop index private.chapter_units_organization_id_key");
    // The reader of today names the chapter link; this replay runs before there was one.
    await query(loadMigrationSql("officer_reach_and_settings_follow_group_chain")
      .match(/CREATE OR REPLACE FUNCTION public\.list_nested_organization_group_children[\s\S]*?\$function\$[\s\S]*?\$function\$;/)[0]);
    const guard = sql.match(/create function private\.enforce_organization_group_parent\(\)[\s\S]*?\$function\$;/)[0];
    await query(guard.replace("create function", "create or replace function"));
  }

  it("mirrors today's chapters and units at the same places, links the seeded tree and keeps every read identical", async () => {
    await undoBridge();
    const chapterName = (await query("select name from public.chapters where id=$1", [chapter])).rows[0].name;
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    const shop = await unit(org, chapter, "Shop floor");
    const garage = await unit(org, second, "North garage");
    const depot = await unit(org, second, "Depot", "worksite");
    // The SAMPLE fixture's shape: a root, a chapter group by name, a worksite by name and a department below it.
    const seededRoot = await group(org, null, "Seeded union", "Union / Sindicato");
    const seededChapter = await group(org, seededRoot.id, chapterName, "Chapter / Capítulo");
    const seededShop = await group(org, seededChapter.id, "Shop floor", "Worksite / Centro de trabajo");
    const department = await group(org, seededShop.id, "Fleet", "Department / Departamento");
    const retirees = await group(org, seededRoot.id, "Retirees", "Council");
    await assign(org, stewards.local, seededChapter.id);
    const reads = async () => {
      await as(stewards.local);
      const answer = (await query("select public.list_chapter_units() units")).rows[0].units;
      const pages = [await read(), await read(seededChapter.id), await read(seededShop.id)];
      await owner();
      return { answer, pages };
    };
    const before = await reads();
    expect(before.pages[1].items.map(row => row.id)).toEqual([seededShop.id]);

    await query(stripOuterTransaction(bridgeSql));
    const rows = await groupRows(org);
    const root = rows.find(row => row.parent_id === null);
    expect(root).toMatchObject({ id: seededRoot.id, name: "Seeded union", chapter_id: null, unit_id: null });
    expect(await linked("chapter_id", chapter)).toMatchObject({ id: seededChapter.id, parent_id: root.id, kind: "Chapter / Capítulo" });
    const secondGroup = await linked("chapter_id", second);
    expect(secondGroup).toMatchObject({ parent_id: root.id, name: "Second chapter", kind: "chapter" });
    expect(await linked("unit_id", shop)).toMatchObject({ id: seededShop.id, parent_id: seededChapter.id, kind: "Worksite / Centro de trabajo" });
    expect(await linked("unit_id", garage)).toMatchObject({ parent_id: secondGroup.id, name: "North garage", kind: "unit" });
    expect(await linked("unit_id", depot)).toMatchObject({ parent_id: secondGroup.id, name: "Depot", kind: "worksite" });
    expect(rows.find(row => row.id === department.id)).toMatchObject({ parent_id: seededShop.id, unit_id: null });
    expect(rows.find(row => row.id === retirees.id)).toMatchObject({ parent_id: root.id, chapter_id: null, unit_id: null });
    // A chapter's "all members" default unit is the chapter group itself.
    expect((await query(`select g.id from private.organization_groups g join private.chapter_units u on u.id = g.unit_id
      where u.organization_id = $1 and u.is_default`, [org])).rows).toEqual([]);
    expect(rows).toHaveLength(8);
    // A tenant with no tree gets a root named for it and a group per chapter.
    const foreign = await groupRows(otherOrg);
    const foreignRoot = foreign.find(row => row.parent_id === null);
    expect(foreignRoot).toMatchObject({ name: otherOrg, kind: "union", chapter_id: null });
    expect(foreign.filter(row => row !== foreignRoot)).toEqual([
      expect.objectContaining({ parent_id: foreignRoot.id, kind: "chapter", chapter_id: "group-proof-" + otherOrg }),
    ]);
    expect(await reads()).toEqual(before);
    // Running the bridge again changes nothing.
    await query("select private.bridge_organization_groups($1)", [org]);
    expect(await groupRows(org)).toEqual(rows);
  });

  it("follows new, renamed and moved chapters and units and removes only groups nothing hangs off", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const root = (await groupRows(org)).find(row => row.parent_id === null);
    const home = await linked("chapter_id", chapter);
    expect(home).toMatchObject({ parent_id: root.id, kind: "chapter" });
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    let secondGroup = await linked("chapter_id", second);
    expect(secondGroup).toMatchObject({ parent_id: root.id, name: "Second chapter", kind: "chapter" });
    await query("update public.chapters set name='District four' where id=$1", [second]);
    secondGroup = await linked("chapter_id", second);
    expect(secondGroup.name).toBe("District four");

    const shop = await unit(org, chapter, "Shop floor");
    const shopGroup = await linked("unit_id", shop);
    expect(shopGroup).toMatchObject({ parent_id: home.id, name: "Shop floor", kind: "unit" });
    const department = await group(org, shopGroup.id, "Department", "department");
    // Moving the unit to another chapter moves its group and everything below it.
    await query("update private.chapter_units set chapter_id=$2, name='Main shop', kind='worksite' where id=$1", [shop, second]);
    expect(await linked("unit_id", shop)).toMatchObject({ id: shopGroup.id, parent_id: secondGroup.id, name: "Main shop", kind: "worksite" });
    expect((await groupRows(org)).find(row => row.id === department.id).parent_id).toBe(shopGroup.id);

    const officer = await createSteward(org, chapter, { role: "coordinator" });
    await assign(org, officer, secondGroup.id, "coordinator");
    await as(officer);
    expect(await read()).toEqual({ items: [{ id: secondGroup.id, parentId: null, name: "District four", kind: "chapter" }], hasMore: false });
    expect((await read(secondGroup.id)).items.map(row => row.id)).toEqual([shopGroup.id]);
    expect((await read(shopGroup.id)).items.map(row => row.id)).toEqual([department.id]);
    await owner();

    // A leaf unit takes its group with it; one with a group below it leaves the group, unlinked.
    const leaf = await unit(org, second, "Night crew");
    const leafGroup = await linked("unit_id", leaf);
    await query("delete from private.chapter_units where id=$1", [leaf]);
    expect((await groupRows(org)).some(row => row.id === leafGroup.id)).toBe(false);
    await query("delete from private.chapter_units where id=$1", [shop]);
    expect((await groupRows(org)).find(row => row.id === shopGroup.id)).toMatchObject({ parent_id: secondGroup.id, unit_id: null });

    // A chapter with nothing below its units goes with its groups.
    const third = "group-proof-c-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Third chapter',$1,$2,9976)", [third, org]);
    const thirdUnit = await unit(org, third, "Yard");
    const thirdGroups = [(await linked("chapter_id", third)).id, (await linked("unit_id", thirdUnit)).id];
    await query("delete from public.chapters where id=$1", [third]);
    expect((await groupRows(org)).filter(row => thirdGroups.includes(row.id))).toEqual([]);

    // Moving a chapter to another organization is refused by the ownership
    // guard; under operator maintenance it leaves the old group behind (here
    // kept, since a unit group hangs below it) and is mirrored in the new one.
    await refuse("update public.chapters set organization_id=$2 where id=$1", [second, otherOrg], "42501");
    await query("alter table public.chapters disable trigger chapters_forbid_ownerless_write");
    await query("update public.chapters set organization_id=$2 where id=$1", [second, otherOrg]);
    await query("alter table public.chapters enable trigger chapters_forbid_ownerless_write");
    expect((await groupRows(org)).find(row => row.id === secondGroup.id)).toMatchObject({ parent_id: root.id, chapter_id: null });
    const moved = await linked("chapter_id", second);
    const otherRoot = (await groupRows(otherOrg)).find(row => row.parent_id === null);
    expect(moved).toMatchObject({ parent_id: otherRoot.id, name: "District four", kind: "chapter" });
  });

  it("links a group to one chapter or unit of its own organization only, and moves a group but never below itself", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    await query("select private.bridge_organization_groups($1)", [otherOrg]);
    const home = await linked("chapter_id", chapter);
    const foreignRoot = (await groupRows(otherOrg)).find(row => row.parent_id === null);
    const shop = await unit(org, chapter, "Shop floor");
    const insert = "insert into private.organization_groups(organization_id,parent_id,name,kind,chapter_id,unit_id) values ($1,$2,'Link','Test',$3,$4)";
    await refuse(insert, [org, home.id, chapter, null], "23505");
    await refuse(insert, [org, home.id, null, shop], "23505");
    await refuse(insert, [org, home.id, "group-proof-" + otherOrg, shop], "23514");
    // Unlinked, the chapter and unit still cannot be claimed from another organization.
    await query("update private.organization_groups set chapter_id=null, unit_id=null where organization_id=$1", [org]);
    await refuse(insert, [otherOrg, foreignRoot.id, chapter, null], "23503");
    await refuse(insert, [otherOrg, foreignRoot.id, null, shop], "23503");
    const team = await group(org, home.id, "Team", "Team");
    const crew = await group(org, team.id, "Crew", "Team");
    const sibling = await group(org, home.parent_id, "Council", "Council");
    await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, team.id, sibling.id]);
    expect((await groupRows(org)).find(row => row.id === crew.id).parent_id).toBe(team.id);
    await refuse("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, team.id, crew.id], "23514");
    await refuse("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, team.id, foreignRoot.id], "23503");
    await refuse("update private.organization_groups set id=$3 where organization_id=$1 and id=$2", [org, team.id, randomUUID()], "23514");
  });

  // #9491 S2: where a person sits is stored once, as a placement in a group.
  const placements = async (tenant) => (await query(`select group_id, user_id, chapter_id
    from private.organization_group_members where organization_id=$1 order by group_id, user_id`, [tenant])).rows;
  const unitMembers = async (units) => (await query(`select unit_id, chapter_id, user_id
    from private.chapter_unit_members where unit_id = any($1::uuid[]) order by unit_id, user_id`, [units])).rows;
  const defaultUnit = async (chapterId) => (await query(
    "select id from private.chapter_units where chapter_id=$1 and is_default", [chapterId])).rows[0].id;

  async function member(tenant, chapterIds) {
    const id = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, chapterIds[0]]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    for (const chapterId of chapterIds) {
      await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapterId]);
    }
    return id;
  }

  // Both stores say the same thing: every unit membership of a bridged unit is
  // a placement, and every placement in a unit or chapter group is a unit membership.
  async function outOfStep(tenant) {
    return (await query(`select
      (select count(*) from private.chapter_unit_members m
        join private.chapter_units u on u.id = m.unit_id and u.organization_id = $1
        join private.organization_groups g on g.organization_id = u.organization_id
          and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
        where not exists (select 1 from private.organization_group_members p
          where p.organization_id = g.organization_id and p.group_id = g.id and p.user_id = m.user_id))::int as without_placement,
      (select count(*) from private.organization_group_members p
        where p.organization_id = $1 and private.organization_group_legacy_unit(p.organization_id, p.group_id) is not null
          and not exists (select 1 from private.chapter_unit_members m
            where m.unit_id = private.organization_group_legacy_unit(p.organization_id, p.group_id) and m.user_id = p.user_id))::int
        as without_unit_membership`, [tenant])).rows[0];
  }

  async function undoPlacements() {
    // #9491 S4: drop the later notice link before rolling the group tables back.
    await query("alter table public.member_broadcasts drop constraint if exists member_broadcasts_access_group_fk");
    for (const [table, name] of [["private.organization_group_members", "a01_organization_group_member_place"],
      ["private.organization_group_members", "organization_group_member_project"],
      ["private.chapter_unit_members", "organization_group_member_place"],
      ["private.organization_groups", "organization_group_member_rehome"]]) {
      await query(`drop trigger ${name} on ${table}`);
    }
    await query("drop table private.organization_group_members");
    // The S2 follow-up (ledger 1367) adds a delete guard on the group table and an archive link on units.
    await query("drop trigger if exists a02_organization_group_member_release on private.organization_groups");
    await query("drop trigger if exists organization_group_archive_link on private.chapter_units");
    await query("drop table if exists private.organization_group_archived_units");
    for (const fn of ["place_organization_group_member()", "project_organization_group_member()", "place_chapter_unit_member()",
      "rehome_organization_group_members()", "chapter_unit_organization_group(uuid)", "organization_group_legacy_unit(uuid, uuid)",
      "organization_group_chapter(uuid, uuid)", "release_organization_group_members()", "check_organization_group_member_chapter()",
      "remember_unit_organization_group()"]) {
      await query(`drop function if exists private.${fn}`);
    }
    await query("delete from private.account_lifecycle_manifest where schema_name='private' and table_name='organization_group_members'");
    const mirror = bridgeSql.match(/create function private\.mirror_unit_organization_group\(\)[\s\S]*?\$function\$;/)[0];
    await query(mirror.replace("create function", "create or replace function"));
  }

  it("places today's unit members in their groups and keeps every legacy read identical across the actual migration replay", async () => {
    await undoPlacements();
    await query("select private.bridge_organization_groups($1)", [org]);
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    const shop = await unit(org, chapter, "Shop floor");
    const garage = await unit(org, second, "North garage");
    const depot = await unit(org, second, "Depot", "worksite");
    const home = await defaultUnit(chapter);
    const secondHome = await defaultUnit(second);
    const units = [shop, garage, depot, home, secondHome];
    const [ana, ben, cruz, dee] = [await member(org, [chapter]), await member(org, [chapter]),
      await member(org, [second, chapter]), await member(org, [chapter])];
    // Ana sits in the shop; Ben in the shop and, explicitly, the chapter's
    // default unit; Cruz in two units of the second chapter; Dee in no unit.
    for (const [unitId, chapterId, user] of [[shop, chapter, ana], [shop, chapter, ben], [home, chapter, ben],
      [garage, second, cruz], [depot, second, cruz]]) {
      await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1,$2,$3)", [unitId, chapterId, user]);
    }
    // A chapter Steward hat scoped to the shop unit (the unit rule is checked at the end of the setup).
    const unitSteward = { id: await member(org, [chapter]), session: randomUUID() };
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [unitSteward.session, unitSteward.id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), unitSteward.id]);
    await query("set constraints all deferred");
    await query("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'steward', $2)", [unitSteward.id, chapter]);
    await query("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'steward', $2)", [unitSteward.id, chapter]);
    await scopeFixtureSteward(db, unitSteward.id, chapter, shop);
    await query("set constraints all immediate");
    const people = [ana, ben, cruz, dee];
    const reads = async () => {
      const membership = (await query(`select u.id unit_id, p.user_id, private.chapter_unit_has_member(u.id, u.chapter_id, p.user_id) has
        from private.chapter_units u cross join unnest($2::uuid[]) p(user_id)
        where u.id = any($1::uuid[]) order by u.id, p.user_id`, [units, people])).rows;
      const rosters = (await query(`select u.id unit_id, array(select private.chapter_unit_member_ids(u.id, u.chapter_id) x order by x) ids
        from private.chapter_units u where u.id = any($1::uuid[]) order by u.id`, [units])).rows;
      await owner();
      await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: unitSteward.id, session_id: unitSteward.session, role: "authenticated", aal: "aal2" })]);
      const scoped = (await query(`select array(select x from private.chapter_scoped_member_ids('steward') x order by x) ids,
        array(select private.chapter_scoped_role_allows($1, 'steward', p) from unnest($2::uuid[]) p) allows`, [chapter, people])).rows[0];
      await as(unitSteward, "aal2");
      const listed = (await query("select public.list_chapter_units() units")).rows[0].units;
      await owner();
      return { membership, rosters, scoped, listed, legacy: await unitMembers(units) };
    };
    const before = await reads();
    expect(before.scoped.ids).toEqual([ana, ben].sort());

    await query(stripOuterTransaction(placementSql));
    const groupOf = async (column, key) => (await linked(column, key)).id;
    const expected = [[await groupOf("unit_id", shop), ana, chapter], [await groupOf("unit_id", shop), ben, chapter],
      [await groupOf("chapter_id", chapter), ben, chapter], [await groupOf("unit_id", garage), cruz, second],
      [await groupOf("unit_id", depot), cruz, second]].map(([group_id, user_id, chapter_id]) => ({ group_id, user_id, chapter_id }));
    const byKey = (a, b) => (a.group_id + a.user_id).localeCompare(b.group_id + b.user_id);
    expect([...(await placements(org))].sort(byKey)).toEqual(expected.sort(byKey));
    expect(await outOfStep(org)).toEqual({ without_placement: 0, without_unit_membership: 0 });
    expect(await reads()).toEqual(before);
  });

  it("keeps placements and unit memberships equal through every write path, inside a chapter the person belongs to", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    const shop = await unit(org, chapter, "Shop floor");
    const shopGroup = await linked("unit_id", shop);
    const home = await linked("chapter_id", chapter);
    const secondGroup = await linked("chapter_id", second);
    const department = await group(org, shopGroup.id, "Fleet", "Department");
    const [ana, ben] = [await member(org, [chapter, second]), await member(org, [chapter])];
    const place = (groupId, user) => query(`insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
      values ($1, $2, $3, 'ignored')`, [org, groupId, user]);

    // A unit write (the access workspace, invitation acceptance, the seed) is a placement.
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1,$2,$3)", [shop, chapter, ana]);
    expect(await placements(org)).toEqual([{ group_id: shopGroup.id, user_id: ana, chapter_id: chapter }]);
    // A placement in a unit or chapter group is a unit membership; one in a department is not (yet).
    await place(home.id, ben);
    await place(department.id, ben);
    expect(await unitMembers([shop, await defaultUnit(chapter)])).toEqual([
      { unit_id: await defaultUnit(chapter), chapter_id: chapter, user_id: ben },
      { unit_id: shop, chapter_id: chapter, user_id: ana },
    ].sort((a, b) => a.unit_id.localeCompare(b.unit_id)));
    expect((await placements(org)).find(row => row.group_id === department.id)).toEqual({ group_id: department.id, user_id: ben, chapter_id: chapter });
    // Nobody sits above the chapters or outside their own chapter memberships.
    await refuse("insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id) values ($1,$2,$3,$4)",
      [org, home.parent_id, ben, chapter], "23514");
    await refuse("insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id) values ($1,$2,$3,$4)",
      [org, secondGroup.id, ben, chapter], "23503");
    expect(await outOfStep(org)).toEqual({ without_placement: 0, without_unit_membership: 0 });

    // Moving a person moves the unit membership; removing either side removes both.
    await query("update private.organization_group_members set group_id=$3 where organization_id=$1 and group_id=$2 and user_id=$4",
      [org, shopGroup.id, home.id, ana]);
    expect(await unitMembers([shop])).toEqual([]);
    expect((await unitMembers([await defaultUnit(chapter)])).map(row => row.user_id).sort()).toEqual([ana, ben].sort());
    await query("delete from private.chapter_unit_members where unit_id=$1 and user_id=$2", [await defaultUnit(chapter), ana]);
    expect((await placements(org)).some(row => row.user_id === ana)).toBe(false);
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1,$2,$3)", [shop, chapter, ana]);
    await query("delete from private.organization_group_members where organization_id=$1 and group_id=$2 and user_id=$3", [org, home.id, ben]);
    expect(await unitMembers([await defaultUnit(chapter)])).toEqual([]);

    // A unit moved to another chapter takes its placements and the department's with it. Ben does
    // not belong to the second chapter, so while he sits in the department the move is refused.
    await place(department.id, ana);
    await refuse("update private.chapter_units set chapter_id=$2 where id=$1", [shop, second], "23503");
    await query("delete from private.organization_group_members where organization_id=$1 and group_id=$2 and user_id=$3", [org, department.id, ben]);
    await query("update private.chapter_units set chapter_id=$2 where id=$1", [shop, second]);
    expect((await placements(org)).filter(row => row.user_id === ana)).toEqual(
      [{ group_id: shopGroup.id, user_id: ana, chapter_id: second }, { group_id: department.id, user_id: ana, chapter_id: second }]
        .sort((a, b) => a.group_id.localeCompare(b.group_id)));
    expect(await unitMembers([shop])).toEqual([{ unit_id: shop, chapter_id: second, user_id: ana }]);
    expect(await outOfStep(org)).toEqual({ without_placement: 0, without_unit_membership: 0 });

    // Removing the unit (as its archive does) keeps the group with a department below it and releases
    // the unit's own placements; restoring it under the same id adopts that group again, with nobody placed.
    await query(`insert into private.chapter_unit_archives(unit_id, organization_id, chapter_id, name, kind, unit_created_at)
      select id, organization_id, chapter_id, name, kind, created_at from private.chapter_units where id = $1`, [shop]);
    await query("delete from private.chapter_units where id=$1", [shop]);
    expect((await groupRows(org)).find(row => row.id === shopGroup.id)).toMatchObject({ unit_id: null, parent_id: secondGroup.id });
    // #9491: whoever leaves the unit leaves the department below it too.
    expect(await placements(org)).toEqual([]);
    await query(`insert into private.chapter_units(id, organization_id, chapter_id, name, kind) values ($1,$2,$3,'Shop floor','unit')`,
      [shop, org, second]);
    expect((await groupRows(org)).filter(row => row.name === "Shop floor")).toEqual([
      expect.objectContaining({ id: shopGroup.id, unit_id: shop, parent_id: secondGroup.id }),
    ]);
    expect(await unitMembers([shop])).toEqual([]);
    expect(await outOfStep(org)).toEqual({ without_placement: 0, without_unit_membership: 0 });

    // Leaving the chapter removes every placement in it.
    await query("delete from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [ana, second]);
    expect((await placements(org)).some(row => row.user_id === ana)).toBe(false);
  });

  it("keeps a same-name department and its people out of a newly created unit", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const home = await linked("chapter_id", chapter);
    const department = await group(org, home.id, "Fleet", "Department");
    const people = [await member(org, [chapter]), await member(org, [chapter])];
    for (const person of people) {
      await query(`insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
        values ($1, $2, $3, $4)`, [org, department.id, person, chapter]);
    }
    const before = await placements(org);

    const fleet = await unit(org, chapter, "Fleet");
    const fleetGroup = await linked("unit_id", fleet);
    expect(fleetGroup.id).not.toBe(department.id);
    expect(fleetGroup).toMatchObject({ parent_id: home.id, name: "Fleet" });
    expect((await groupRows(org)).find(row => row.id === department.id)).toMatchObject({
      parent_id: home.id, unit_id: null, chapter_id: null,
    });
    expect(await placements(org)).toEqual(before);
    expect(await unitMembers([fleet])).toEqual([]);

    // Renaming another unit to match a department must not adopt it either.
    await query("update private.chapter_units set name = 'Fleet renamed' where id = $1", [fleet]);
    await query("update private.chapter_units set name = 'Fleet' where id = $1", [fleet]);
    expect((await linked("unit_id", fleet)).id).toBe(fleetGroup.id);
    expect(await placements(org)).toEqual(before);
    expect(await unitMembers([fleet])).toEqual([]);
  });

  // #9491 S2 gate follow-up (ledger 1367): the five findings of #13485.
  it("adopts an archived unit's group only on restore and keeps both stores in step when groups go, unlink or change organization", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const home = await linked("chapter_id", chapter);
    const shop = await unit(org, chapter, "Shop floor");
    const shopGroup = await linked("unit_id", shop);
    const fleet = await group(org, shopGroup.id, "Fleet", "Department");
    const [ana, ben] = [await member(org, [chapter]), await member(org, [chapter])];

    // 1. Archive the shop as delete_chapter_unit does (its group stays, unlinked, because Fleet hangs below it).
    await query(`insert into private.chapter_unit_archives(unit_id, organization_id, chapter_id, name, kind, unit_created_at)
      select id, organization_id, chapter_id, name, kind, created_at from private.chapter_units where id = $1`, [shop]);
    await query("delete from private.chapter_units where id = $1", [shop]);
    expect((await groupRows(org)).find(row => row.id === shopGroup.id)).toMatchObject({ unit_id: null });
    // A brand-new unit with the same name gets a fresh group, not the archived unit's.
    const newcomer = await unit(org, chapter, "Shop floor");
    const newcomerGroup = await linked("unit_id", newcomer);
    expect(newcomerGroup.id).not.toBe(shopGroup.id);
    expect((await groupRows(org)).find(row => row.id === fleet.id).parent_id).toBe(shopGroup.id);
    await query("delete from private.chapter_units where id = $1", [newcomer]);
    // Restoring the archived unit under its own id adopts its group again.
    await query(`insert into private.chapter_units(id, organization_id, chapter_id, name, kind) values ($1, $2, $3, 'Shop floor', 'unit')`,
      [shop, org, chapter]);
    expect((await linked("unit_id", shop)).id).toBe(shopGroup.id);

    // 2. Removing a group directly removes its members' unit memberships with its placements.
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [shop, chapter, ana]);
    await query("update private.organization_groups set parent_id = $2 where organization_id = $1 and id = $3", [org, home.id, fleet.id]);
    await query("delete from private.organization_groups where organization_id = $1 and id = $2", [org, shopGroup.id]);
    expect(await unitMembers([shop])).toEqual([]);
    expect((await placements(org)).some(row => row.user_id === ana)).toBe(false);
    expect(await outOfStep(org)).toEqual({ without_placement: 0, without_unit_membership: 0 });

    // 3. A placement's chapter is always its group's chapter: changing the column alone is refused at commit.
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [ben, second]);
    await query("insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id) values ($1, $2, $3, $4)",
      [org, fleet.id, ben, chapter]);
    await refuse("update private.organization_group_members set chapter_id = $3 where organization_id = $1 and user_id = $2",
      [org, ben, second], "23514");

    // 4. A chapter group that loses its chapter link removes the default-unit rows of the people placed in it.
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [await defaultUnit(chapter), chapter, ana]);
    expect((await placements(org)).filter(row => row.user_id === ana).map(row => row.group_id)).toEqual([home.id]);
    await query("update private.organization_groups set chapter_id = null where organization_id = $1 and id = $2", [org, home.id]);
    expect(await unitMembers([await defaultUnit(chapter)])).toEqual([]);
    expect((await placements(org)).some(row => row.user_id === ana)).toBe(false);
  });

  it("places a default-unit membership in the group of the chapter's current organization after an operator move", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const second = "group-proof-b-" + org;
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Second chapter',$1,$2,9975)", [second, org]);
    const ana = await member(org, [second]);
    // 5. Under operator maintenance the chapter moves; its default unit keeps the old organization.
    await query("alter table public.chapters disable trigger chapters_forbid_ownerless_write");
    await query("update public.chapters set organization_id = $2 where id = $1", [second, otherOrg]);
    await query("alter table public.chapters enable trigger chapters_forbid_ownerless_write");
    const moved = await linked("chapter_id", second);
    const homeUnit = await defaultUnit(second);
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [homeUnit, second, ana]);
    expect(await placements(otherOrg)).toEqual([{ group_id: moved.id, user_id: ana, chapter_id: second }]);
    await query("delete from private.chapter_unit_members where unit_id = $1 and user_id = $2", [homeUnit, ana]);
    expect(await placements(otherOrg)).toEqual([]);
    // Back again, both ways: removing the placement, then the whole group, removes the unit membership (#13718).
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [homeUnit, second, ana]);
    await query("delete from private.organization_group_members where organization_id = $1 and group_id = $2 and user_id = $3", [otherOrg, moved.id, ana]);
    expect(await unitMembers([homeUnit])).toEqual([]);
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [homeUnit, second, ana]);
    expect(await placements(otherOrg)).toEqual([{ group_id: moved.id, user_id: ana, chapter_id: second }]);
    await query("delete from private.organization_groups where organization_id = $1 and id = $2", [otherOrg, moved.id]);
    expect(await unitMembers([homeUnit])).toEqual([]);
  });

  it("places a unit membership only in its own unit's group when another organization reuses that group's id", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    await query("select private.bridge_organization_groups($1)", [otherOrg]);
    const shop = await unit(org, chapter, "Shop floor");
    const shopGroup = await linked("unit_id", shop);
    const foreignRoot = (await groupRows(otherOrg)).find(row => row.parent_id === null);
    // The directory allows a group id to repeat across organizations (#13718).
    await group(otherOrg, foreignRoot.id, "Same id elsewhere", "Team", shopGroup.id);
    const ana = await member(org, [chapter]);
    await query("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [shop, chapter, ana]);
    expect(await placements(org)).toEqual([{ group_id: shopGroup.id, user_id: ana, chapter_id: chapter }]);
    expect(await placements(otherOrg)).toEqual([]);
    await query("delete from private.chapter_unit_members where unit_id = $1 and user_id = $2", [shop, ana]);
    expect(await placements(org)).toEqual([]);
  });

  it("gives each of two archived units with one name its own group back on restore", async () => {
    await query("select private.bridge_organization_groups($1)", [org]);
    const archive = async (unitId) => {
      await query(`insert into private.chapter_unit_archives(unit_id, organization_id, chapter_id, name, kind, unit_created_at)
        select id, organization_id, chapter_id, name, kind, created_at from private.chapter_units where id = $1`, [unitId]);
      await query("delete from private.chapter_units where id = $1", [unitId]);
    };
    const first = await unit(org, chapter, "Night shift");
    const firstGroup = await linked("unit_id", first);
    const firstDesk = await group(org, firstGroup.id, "First desk", "Department");
    await archive(first);
    const second = await unit(org, chapter, "Night shift");
    const secondGroup = await linked("unit_id", second);
    expect(secondGroup.id).not.toBe(firstGroup.id);
    const secondDesk = await group(org, secondGroup.id, "Second desk", "Department");
    await archive(second);
    // Restore the second first: it takes its own group, not the first one's (#13718).
    await query("insert into private.chapter_units(id, organization_id, chapter_id, name, kind) values ($1, $2, $3, 'Night shift', 'unit')", [second, org, chapter]);
    expect((await linked("unit_id", second)).id).toBe(secondGroup.id);
    expect((await groupRows(org)).find(row => row.id === secondDesk.id).parent_id).toBe(secondGroup.id);
    expect((await groupRows(org)).find(row => row.id === firstGroup.id)).toMatchObject({ unit_id: null });
    expect((await groupRows(org)).find(row => row.id === firstDesk.id).parent_id).toBe(firstGroup.id);
    // A unit removed without a group left behind leaves nothing to remember.
    const leaf = await unit(org, chapter, "Yard");
    await archive(leaf);
    expect((await query("select count(*)::int n from private.organization_group_archived_units where unit_id = $1", [leaf])).rows[0].n).toBe(0);
  });
});
