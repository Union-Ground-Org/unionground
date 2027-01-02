// @vitest-environment node
// #9491 S4 (REQ-UG-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122): notices and broadcast audiences
// follow the group chain. A notice to a group reaches everyone in it and below it and nobody beside it; a unit
// notice reaches people placed in a department under the unit; the oracle, the row policy, the detail read, the
// audience count and the delivery queue name the same people. Who may choose a group is decided by one function
//
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const sql = loadMigrationSql("notice_audiences_follow_group_chain");

// Every reader that decided a notice audience from its unit and committee columns itself (PR body, part A).
const replaced = [
  "private.member_scoped_notice_in_audience",
  "private.queue_member_broadcast_delivery",
  "private.engagement_delivery_recipient_eligible",
  "public.get_engagement_delivery_payload",
  "public.list_steward_broadcasts",
  "public.get_broadcast_read_counts",
  "public.get_broadcast_read_counts_for",
  "public.list_my_member_notices",
  "public.get_member_notice_receipts",
  "public.get_pulse_notice_reach",
  "public.list_manageable_member_broadcasts",
  "private.forbid_ownerless_broadcast_write",
  "private.rehome_organization_group_members",
];

it("replaces every audience reader through a hosted-safe transaction behind its reviewed body", () => {
  expect(sourceTransactionProblem(sql)).toBeNull();
  expect([...sql.matchAll(/create or replace function ([\w.]+)/gi)].map(match => match[1])).toEqual(replaced);
  for (const name of replaced) expect(sql).toContain(`unreviewed predecessor: ${name}(`);
  expect(sql).toContain("unreviewed predecessor: policy chapter_notice_container_scope");
  expect([...sql.matchAll(/^create function ([\w.]+)/gim)].map(match => match[1])).toEqual([
    "private.organization_group_unit",
    "private.notice_group_has_member",
    "private.notice_unit_has_member",
    "private.notice_container_allows",
    "private.notice_group_publisher_allows",
    "public.list_notice_audience_groups",
    "public.publish_group_notice",
    "private.notice_row_readable",
  ]);
  // The publisher rule is written once; every manage reader asks it about a group notice.
  const rule = sql.slice(sql.indexOf("create function private.notice_group_publisher_allows"));
  expect(rule.slice(0, rule.indexOf("$function$;"))).toContain("array['admin','vp']");
  expect(sql.match(/private\.notice_group_publisher_allows\(/g).length).toBeGreaterThanOrEqual(9);
  // The record and committee helpers keep their reach.
  expect(sql).not.toMatch(/function private\.chapter_scope_member_allowed/i);
  expect(sql).not.toMatch(/function private\.chapter_unit_has_member/i);
});

it("keeps a group publication retry fingerprint independent of mutable ancestry through a guarded follow-up", () => {
  const batch = loadMigrationSql("task_history_and_service_updates_part1");
  const followUp = serviceUpdateSection(batch, "names_mentorship_and_group_notice_retry");
  expect(sourceTransactionProblem(batch)).toBeNull();
  expect(followUp).toContain("unreviewed predecessor: public.publish_group_notice(uuid,text,text,text,uuid)");
  const fingerprint = followUp.match(/request_payload :=[\s\S]*?;/)[0];
  expect(fingerprint).toContain("'locale', clean_locale, 'group', p_group)");
  expect(fingerprint).not.toMatch(/notice_chapter|clean_scope/);
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("notice audiences follow the group chain", () => {
  let db, org, otherOrg, chapters, groups, people, vp, steward, depot;
  const query = (statement, args) => db.query(statement, args);

  async function owner() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  }

  async function claims(actor) {
    await owner();
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: "aal2" }),
    ]);
  }

  async function as(actor) {
    await claims(actor);
    await query("set local role authenticated");
  }

  async function person(tenant, chapter) {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, chapter]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
      [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapter]);
    return { id, session };
  }

  const everyone = () => [...Object.values(people), vp, steward];
  const sorted = list => [...list].sort();

  // Insert a notice as the owner (the publishers are proven separately) and answer who it reaches, by every reader.
  async function reach(fields) {
    await owner();
    const id = "bc-" + randomUUID();
    const row = { audience_scope: "chapter", chapter_id: chapters.north, access_unit_id: null, access_group_id: null, ...fields };
    await query(`insert into public.member_broadcasts(id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope, access_unit_id, access_group_id)
      values ($1, 'Union officers', 'Notice', 'Body', now(),
        (select coalesce(min(order_index), 1) - 1 from public.member_broadcasts), $2, 'en', $3, $4, $5, $6, $7)`,
    [id, vp.id, org, row.chapter_id, row.audience_scope, row.access_unit_id, row.access_group_id]);
    await query("set constraints all immediate");
    return readReach(id);
  }

  async function readReach(id, checkQueue = true) {
    await owner();
    const oracle = [];
    const delivery = [];
    for (const target of everyone()) {
      const ok = (await query(`select private.member_scoped_notice_in_audience($1, b) as ok from public.member_broadcasts b where b.id = $2`,
        [target.id, id])).rows[0].ok;
      if (ok) oracle.push(target.id);
      if ((await query("select private.engagement_delivery_recipient_eligible($1,$2,'broadcast',$3) as ok",
        [org, target.id, id])).rows[0].ok) delivery.push(target.id);
    }
    const queued = (await query("select recipient_user_id as id from public.engagement_delivery_outbox where source_id = $1", [id]))
      .rows.map(r => r.id).filter(r => everyone().some(p => p.id === r));
    const count = Number((await query("select private.member_scoped_notice_audience_count($1) as n", [id])).rows[0].n);
    const listed = [];
    const detail = [];
    for (const target of everyone()) {
      await as(target);
      if ((await query("select 1 from public.member_broadcasts where id = $1", [id])).rowCount) listed.push(target.id);
      await claims(target);
      if ((await query("select private.can_read_member_broadcast($1) as ok", [id])).rows[0].ok) detail.push(target.id);
    }
    await owner();
    return { id, oracle: sorted(oracle), listed: sorted(listed), detail: sorted(detail), delivery: sorted(delivery), queued: checkQueue ? sorted(queued) : undefined, count };
  }

  const expectReach = (answer, who) => {
    const ids = sorted(who.map(p => p.id));
    expect({ oracle: answer.oracle, listed: answer.listed, detail: answer.detail, delivery: answer.delivery })
      .toEqual({ oracle: ids, listed: ids, detail: ids, delivery: ids });
    if (answer.queued) expect(answer.queued).toEqual(ids);
    expect(answer.count).toBe(ids.length);
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    await query("begin");
    org = randomUUID();
    otherOrg = randomUUID();
    chapters = { north: "notice-north-" + org, south: "notice-south-" + org, beside: "notice-beside-" + org, foreign: "notice-foreign-" + otherOrg };
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    await query(`insert into public.chapters(id,name,slug,organization_id,order_index)
      values ($1,$1,$1,$4,9971),($2,$2,$2,$4,9972),($3,$3,$3,$4,9973),($5,$5,$5,$6,9974)`,
    [chapters.north, chapters.south, chapters.beside, org, chapters.foreign, otherOrg]);
    people = {
      north: await person(org, chapters.north),
      depotWorker: await person(org, chapters.north),
      fleetWorker: await person(org, chapters.north),
      south: await person(org, chapters.south),
      beside: await person(org, chapters.beside),
      foreign: await person(otherOrg, chapters.foreign),
    };
    vp = await person(org, chapters.beside);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'vp')", [org, vp.id]);
    steward = await person(org, chapters.beside);
    // A chapter Steward holds a unit; that unit stays its notice choice, and no group is one.
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapters.beside]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [steward.id, chapters.beside]);
    const stewardUnit = (await query("insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Yard','unit') returning id",
      [org, chapters.beside])).rows[0].id;
    await scopeFixtureSteward(db, steward.id, chapters.beside, stewardUnit);
    // The S1 mirror made the root and the chapter groups; put north and south under a region, a Depot unit in
    // north with a Fleet department under it, and place one person in each.
    const tree = (await query("select id, parent_id, chapter_id from private.organization_groups where organization_id = $1", [org])).rows;
    const root = tree.find(row => row.parent_id === null).id;
    const chapterGroup = id => tree.find(row => row.chapter_id === id).id;
    const region = randomUUID();
    await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'North Region','Region')", [org, region, root]);
    await query("update private.organization_groups set parent_id = $3 where organization_id = $1 and id = any($2::uuid[])",
      [org, [chapterGroup(chapters.north), chapterGroup(chapters.south)], region]);
    depot = (await query("insert into private.chapter_units(organization_id,chapter_id,name,kind) values ($1,$2,'Depot','unit') returning id",
      [org, chapters.north])).rows[0].id;
    const unitGroup = (await query("select id from private.organization_groups where unit_id = $1", [depot])).rows[0].id;
    const fleet = randomUUID();
    await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,'Fleet','Department')", [org, fleet, unitGroup]);
    await query("insert into private.organization_group_members(organization_id, group_id, user_id) values ($1,$2,$3),($1,$4,$5)",
      [org, unitGroup, people.depotWorker.id, fleet, people.fleetWorker.id]);
    await query("set constraints all immediate");
    groups = { root, region, north: chapterGroup(chapters.north), south: chapterGroup(chapters.south), beside: chapterGroup(chapters.beside), unit: unitGroup, fleet };
  });

  afterEach(async () => {
    if (db) {
      await query("rollback");
      await db.end();
    }
  });

  it("a region reaches every chapter below it and nobody beside it, by every reader", async () => {
    const answer = await reach({ audience_scope: "organization", access_group_id: groups.region });
    expectReach(answer, [people.north, people.depotWorker, people.fleetWorker, people.south]);
  });

  it("a department reaches only the people placed in it", async () => {
    expectReach(await reach({ access_group_id: groups.fleet }), [people.fleetWorker]);
  });

  it("a unit reaches people placed in a department under it; the all-members unit does not", async () => {
    expectReach(await reach({ access_unit_id: depot }), [people.depotWorker, people.fleetWorker]);
    const allMembers = (await query("select id from private.chapter_units where chapter_id = $1 and is_default", [chapters.north])).rows[0].id;
    expectReach(await reach({ access_unit_id: allMembers }), [people.north]);
  });

  it("preserves explicit default-unit membership alongside physical-unit placement", async () => {
    const allMembers = (await query("select id from private.chapter_units where chapter_id = $1 and is_default", [chapters.north])).rows[0].id;
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)",
      [allMembers, chapters.north, people.depotWorker.id]);
    const answer = await reach({ access_unit_id: allMembers });
    expectReach(answer, [people.north, people.depotWorker]);
    await query("insert into public.member_broadcast_receipts(broadcast_id,user_id) values($1,$2)", [answer.id, people.depotWorker.id]);
    // This reader requires chapter publisher authority; organization admin has it across chapters.
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, vp.id]);
    await as(vp);
    const counts = (await query("select public.get_broadcast_read_counts_for($1) as r", [[answer.id]])).rows[0].r;
    expect(counts).toContainEqual({ broadcastId: answer.id, readCount: 1 });
    const allCounts = (await query("select public.get_broadcast_read_counts() as r")).rows[0].r;
    expect(allCounts).toContainEqual({ broadcastId: answer.id, readCount: 1 });
  });

  it("keeps direct audience retargeting forbidden while group rehomes synchronize metadata", async () => {
    const groupNotice = await reach({ access_group_id: groups.fleet });
    const ordinary = await reach({});
    for (const [id, column, value] of [
      [groupNotice.id, "chapter_id", chapters.south],
      [groupNotice.id, "audience_scope", "organization"],
      [groupNotice.id, "access_group_id", groups.region],
      [ordinary.id, "chapter_id", chapters.south],
      [ordinary.id, "audience_scope", "organization"],
      [ordinary.id, "access_group_id", groups.fleet],
    ]) {
      await query("savepoint immutable_audience");
      await expect(query(`update public.member_broadcasts set ${column}=$2 where id=$1`, [id, value]))
        .rejects.toMatchObject({ code: "42501" });
      await query("rollback to savepoint immutable_audience");
    }
  });

  it.each(["department", "ancestor unit through save_chapter_unit"])("a group notice follows a moved %s", async (move) => {
    const movers = move === "department" ? [people.fleetWorker] : [people.fleetWorker, people.depotWorker];
    for (const target of movers) {
      await query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [target.id, chapters.south]);
    }
    const ordinary = await reach({});
    await as(vp);
    const id = (await query("select public.publish_group_notice($1,'Fleet move','Meeting','en') as r", [groups.fleet])).rows[0].r.broadcastId;
    await owner();
    expectReach(await readReach(id), [people.fleetWorker]);
    if (move === "department") {
      await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, groups.fleet, groups.south]);
    } else {
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, vp.id]);
      await as(vp);
      await query("select public.save_chapter_unit($1,$2,'Depot','unit',null)", [depot, chapters.south]);
      await owner();
    }
    for (const target of movers) {
      await query("update public.member_profiles set chapter_id=$2 where id=$1", [target.id, chapters.south]);
      await query("delete from public.member_chapter_memberships where user_id=$1 and chapter_id=$2", [target.id, chapters.north]);
    }
    await query("set constraints all immediate");
    expect((await query("select chapter_id,audience_scope from public.member_broadcasts where id=$1", [id])).rows[0])
      .toEqual({ chapter_id: chapters.south, audience_scope: "chapter" });
    expectReach(await readReach(id, false), [people.fleetWorker]);
    expect((await query("select chapter_id,audience_scope from public.member_broadcasts where id=$1", [ordinary.id])).rows[0])
      .toEqual({ chapter_id: chapters.north, audience_scope: "chapter" });
    await query("insert into public.member_broadcast_receipts(broadcast_id,user_id) values($1,$2)", [id, people.fleetWorker.id]);
    await as(vp);
    expect((await query("select public.get_member_notice_receipts($1) as r", [id])).rows[0].r.audienceCount).toBe(1);
    expect((await query("select public.get_broadcast_read_counts_for($1) as r", [[id]])).rows[0].r)
      .toContainEqual({ broadcastId: id, readCount: 1 });
  });

  it("a group notice follows a move above chapters and back into a chapter", async () => {
    await as(vp);
    const id = (await query("select public.publish_group_notice($1,'Fleet move','Meeting','en') as r", [groups.fleet])).rows[0].r.broadcastId;
    await owner();
    await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, groups.fleet, groups.root]);
    expect((await query("select audience_scope from public.member_broadcasts where id=$1", [id])).rows[0].audience_scope).toBe("organization");
    expectReach(await readReach(id, false), []);
    await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, groups.fleet, groups.south]);
    await query("insert into private.organization_group_members(organization_id,group_id,user_id) values($1,$2,$3)", [org, groups.fleet, people.south.id]);
    await query("set constraints all immediate");
    expect((await query("select chapter_id,audience_scope from public.member_broadcasts where id=$1", [id])).rows[0])
      .toEqual({ chapter_id: chapters.south, audience_scope: "chapter" });
    expectReach(await readReach(id, false), [people.south]);
  });

  // Ledger 1643: the same caller inputs under the same key return the stored receipt whichever way the group's
  // ancestry moved (the group itself to another chapter or above chapters, or an ancestor unit to another chapter).
  it.each([
    ["the group to another chapter", "chapter"],
    ["the group above chapters", "organization"],
    ["an ancestor unit to another chapter through save_chapter_unit", "ancestor"],
  ])("replays identical normalized group inputs after moving %s", async (_move, scope) => {
    const key = randomUUID();
    const derivedChapter = async () => (await query("select private.organization_group_chapter($1,$2) as c", [org, groups.fleet])).rows[0].c;
    await as(vp);
    const first = (await query("select public.publish_group_notice($1,' Fleet meeting ',' Thursday ',' en ',$2) as r", [groups.fleet, key])).rows[0].r;
    await owner();
    expect(await derivedChapter()).toBe(chapters.north);
    const deliveries = Number((await query("select count(*) as n from public.engagement_delivery_outbox where source_id=$1", [first.broadcastId])).rows[0].n);
    if (scope !== "organization") {
      for (const target of scope === "ancestor" ? [people.fleetWorker, people.depotWorker] : [people.fleetWorker]) {
        await query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [target.id, chapters.south]);
      }
    }
    if (scope === "ancestor") {
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, vp.id]);
      await as(vp);
      await query("select public.save_chapter_unit($1,$2,'Depot','unit',null)", [depot, chapters.south]);
      await owner();
    } else {
      await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2",
        [org, groups.fleet, scope === "chapter" ? groups.south : groups.root]);
    }
    expect(await derivedChapter()).toBe(scope === "organization" ? null : chapters.south);
    await as(vp);
    const replayed = (await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r;
    expect(replayed).toEqual(first);
    for (const [group, title, body, locale] of [
      [groups.region, "Fleet meeting", "Thursday", "en"],
      [groups.fleet, "Changed", "Thursday", "en"],
      [groups.fleet, "Fleet meeting", "Changed", "en"],
      [groups.fleet, "Fleet meeting", "Thursday", "es"],
    ]) {
      await query("savepoint changed_request");
      await expect(query("select public.publish_group_notice($1,$2,$3,$4,$5)", [group, title, body, locale, key]))
        .rejects.toMatchObject({ code: "22023" });
      await query("rollback to savepoint changed_request");
    }
    await owner();
    expect(Number((await query("select count(*) as n from public.member_broadcasts where organization_id=$1", [org])).rows[0].n)).toBe(1);
    expect(Number((await query("select count(*) as n from public.engagement_delivery_outbox where source_id=$1", [first.broadcastId])).rows[0].n)).toBe(deliveries);
    expect((await query("select request_payload from private.mi1_w2_operation_receipt_rows where organization_id=$1 and operation='publish_notice' and idempotency_key=$2 and actor_user_id=$3", [org, key, vp.id])).rows[0].request_payload)
      .toEqual({ group: groups.fleet, title: "Fleet meeting", body: "Thursday", locale: "en" });
    // Access loss: once the caller may no longer choose groups, the same key is refused, not replayed.
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role in ('vp','admin')", [org, vp.id]);
    await as(vp);
    await query("savepoint revoked_publisher");
    await expect(query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2)", [groups.fleet, key]))
      .rejects.toMatchObject({ code: "42501" });
    await query("rollback to savepoint revoked_publisher");
  });

  // #15018 (20261218277000) rewrote publish_group_notice after part1, and the
  // part1 inverse guards the part1 body: put that body back before replaying it.
  // #16029 (20261221067121) also rewrote private.member_support_covers_member
  // after part1, and part1's forward preflight guards that earlier body.
  function partOneGroupNotice() {
    const sql = loadMigrationSql("task_history_and_service_updates_part1");
    const start = sql.indexOf("create or replace function public.publish_group_notice(");
    const end = sql.indexOf("$function$;", start) + "$function$;".length;
    expect(start).toBeGreaterThan(-1);
    const alertRollback = readFileSync(
      new URL(`../supabase/rollback/${findMigrationName("open_emergency_alert_stays_with_its_union_stewards")}`, import.meta.url),
      "utf8",
    );
    const covStart = alertRollback.indexOf("CREATE OR REPLACE FUNCTION private.member_support_covers_member(");
    const covMatch = alertRollback.slice(covStart).match(/\$function\$\s*;/);
    expect(covStart).toBeGreaterThan(-1);
    expect(covMatch).not.toBeNull();
    const covEnd = covStart + covMatch.index + covMatch[0].length;
    return `${sql.slice(start, end)}\n${alertRollback.slice(covStart, covEnd)}`;
  }

  function loadRollback() {
    const directory = new URL("../supabase/rollback/", import.meta.url);
    const matches = readdirSync(directory).filter(file => file.endsWith("_task_history_and_service_updates_part1.sql"));
    expect(matches).toHaveLength(1);
    const rollback = readFileSync(new URL(matches[0], directory), "utf8");
    expect(sourceTransactionProblem(rollback)).toBeNull();
    return serviceUpdateSection(rollback, "names_mentorship_and_group_notice_retry");
  }

  it("restores the legacy receipt after deletion clears the publisher on the broadcast", async () => {
    const key = randomUUID();
    await as(vp);
    const result = (await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r;
    await owner();
    const receipt = async () => (await query(`select actor_user_id, request_payload, result, created_at
      from private.mi1_w2_operation_receipt_rows
      where organization_id=$1 and operation='publish_notice' and idempotency_key=$2`, [org, key])).rows;
    const original = await receipt();
    expect(original).toEqual([expect.objectContaining({ actor_user_id: vp.id, result,
      request_payload: { group: groups.fleet, title: "Fleet meeting", body: "Thursday", locale: "en" } })]);
    await query("delete from auth.users where id=$1", [vp.id]);
    expect((await query("select created_by from public.member_broadcasts where id=$1", [result.broadcastId])).rows)
      .toEqual([{ created_by: null }]);
    expect(await receipt()).toEqual(original);
    await query(partOneGroupNotice());
    await query(loadRollback());
    expect(await receipt()).toEqual([{ ...original[0],
      request_payload: { ...original[0].request_payload, chapter: chapters.north, scope: "chapter" } }]);
    await query(serviceUpdateSection(loadMigrationSql("task_history_and_service_updates_part1"), "names_mentorship_and_group_notice_retry"));
    expect(await receipt()).toEqual(original);
  });

  it("normalizes existing group receipts during the follow-up without changing results or other notice receipts", async () => {
    // Exercise the entire inverse: every writer has an exact predecessor guard.
    const rollback = loadRollback();
    await query(partOneGroupNotice());
    await query(rollback);
    const key = randomUUID();
    const otherKey = randomUUID();
    await as(vp);
    const first = (await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r;
    await query("select public.publish_member_broadcast('Other notice','Body','en','organization',$1)", [otherKey]);
    await claims(vp);
    await query("select private.member_operations_store_receipt($1,'ledger1643_untouched',$2,to_jsonb('opaque'::text),'{}'::jsonb)", [org, randomUUID()]);
    await owner();
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'vp')", [org, people.beside.id]);
    await as(people.beside);
    const second = (await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r;
    expect(second.broadcastId).not.toBe(first.broadcastId);
    await owner();
    const before = (await query("select actor_user_id,idempotency_key,request_payload,result,created_at from private.mi1_w2_operation_receipt_rows where organization_id=$1 order by actor_user_id,idempotency_key", [org])).rows;
    const oldGroups = before.filter(r => r.idempotency_key === key);
    expect(oldGroups).toHaveLength(2);
    for (const row of oldGroups) expect(row.request_payload).toMatchObject({ chapter: chapters.north, scope: "chapter" });
    await query("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [people.fleetWorker.id, chapters.south]);
    await query("update private.organization_groups set parent_id=$3 where organization_id=$1 and id=$2", [org, groups.fleet, groups.south]);
    await query(serviceUpdateSection(loadMigrationSql("task_history_and_service_updates_part1"), "names_mentorship_and_group_notice_retry"));
    const after = (await query("select actor_user_id,idempotency_key,request_payload,result,created_at from private.mi1_w2_operation_receipt_rows where organization_id=$1 order by actor_user_id,idempotency_key", [org])).rows;
    for (const original of oldGroups) {
      expect(after.find(r => r.idempotency_key === key && r.actor_user_id === original.actor_user_id)).toEqual({ ...original,
        request_payload: { group: groups.fleet, title: "Fleet meeting", body: "Thursday", locale: "en" } });
    }
    expect(after.filter(r => r.idempotency_key !== key)).toEqual(before.filter(r => r.idempotency_key !== key));
    await as(vp);
    expect((await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r).toEqual(first);
    await as(people.beside);
    expect((await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r).toEqual(second);
    await owner();
    expect(Number((await query("select count(*) as n from public.member_broadcasts where organization_id=$1", [org])).rows[0].n)).toBe(3);
    // The inverse rebuilds the old shape from each matching publication, even after the move.
    await query(rollback);
    const restored = (await query("select actor_user_id,idempotency_key,request_payload,result,created_at from private.mi1_w2_operation_receipt_rows where organization_id=$1 order by actor_user_id,idempotency_key", [org])).rows;
    expect(restored).toEqual(before.map(row => row.idempotency_key === key
      ? { ...row, request_payload: { ...row.request_payload, chapter: chapters.south } } : row));
    await as(vp);
    expect((await query("select public.publish_group_notice($1,'Fleet meeting','Thursday','en',$2) as r", [groups.fleet, key])).rows[0].r).toEqual(first);
  });

  it("chapter and organization notices keep their audiences", async () => {
    expectReach(await reach({}), [people.north, people.depotWorker, people.fleetWorker]);
    expectReach(await reach({ audience_scope: "organization" }),
      [people.north, people.depotWorker, people.fleetWorker, people.south, people.beside, vp, steward]);
  });

  it("only those who may post organization-wide choose a group, and they see their group notices", async () => {
    await as(vp);
    const choices = (await query("select public.list_notice_audience_groups() as list")).rows[0].list;
    expect(choices.map(g => g.id).sort()).toEqual(sorted([groups.region, groups.fleet]));
    expect(choices.find(g => g.id === groups.fleet).chapterId).toBe(chapters.north);
    expect(choices.find(g => g.id === groups.region).chapterId).toBeNull();
    const region = (await query("select public.publish_group_notice($1, 'Region meeting', 'Thursday', 'en') as r", [groups.region])).rows[0].r.broadcastId;
    const fleet = (await query("select public.publish_group_notice($1, 'Fleet', 'Friday', 'es') as r", [groups.fleet])).rows[0].r.broadcastId;
    for (const refused of [groups.root, groups.north, groups.unit]) {
      await query("savepoint refused");
      await expect(query("select public.publish_group_notice($1, 'No', 'No', 'en')", [refused])).rejects.toMatchObject({ code: "42501" });
      await query("rollback to savepoint refused");
    }
    await owner();
    const rows = (await query("select id, audience_scope, chapter_id, access_group_id from public.member_broadcasts where id = any($1) order by id",
      [[region, fleet]])).rows;
    expect(rows.find(r => r.id === region)).toMatchObject({ audience_scope: "organization", chapter_id: chapters.beside, access_group_id: groups.region });
    expect(rows.find(r => r.id === fleet)).toMatchObject({ audience_scope: "chapter", chapter_id: chapters.north, access_group_id: groups.fleet });
    await as(vp);
    const mine = (await query("select public.list_my_member_notices(20, null, null) as r")).rows[0].r;
    const counts = Object.fromEntries(mine.notices.map(n => [n.id, n.audienceCount]));
    expect(counts[region]).toBe(4);
    expect(counts[fleet]).toBe(1);
    expect((await query("select public.get_member_notice_receipts($1) as r", [fleet])).rows[0].r.audienceCount).toBe(1);

    await as(steward);
    expect((await query("select public.list_notice_audience_groups() as list")).rows[0].list).toEqual([]);
    await query("savepoint steward");
    await expect(query("select public.publish_group_notice($1, 'No', 'No', 'en')", [groups.fleet])).rejects.toMatchObject({ code: "42501" });
    await query("rollback to savepoint steward");
  });
});
