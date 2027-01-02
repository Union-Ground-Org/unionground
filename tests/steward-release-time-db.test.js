// @vitest-environment node
// #13177: the steward release-time log (database part). Fictional organizations only.
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures, scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const sql = loadMigrationSql("steward_release_time_log");
const randomUUID = () => globalThis.crypto.randomUUID();
const SWITCHES = ["features.release_time.tracker", "features.release_time.period_report"];

it("adds the release-time log through a hosted-safe transaction with both switches held", () => {
  expect(sourceTransactionProblem(sql)).toBeNull();
  expect(sql).not.toMatch(/create or replace function/i);
  for (const key of SWITCHES) expect(sql).toContain(`('${key}', 'boolean'`);
  expect(sql.match(/'casework', (true|false), true, 'infinity'\)/g)).toHaveLength(2);
});

it.skipIf(!process.env.SUPABASE_DB_URL)("closes the accommodation history service-role default grant from stamp 014500", async () => {
  const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
  const identity = "public.list_member_accommodation_history(uuid)";
  const grantees = async () => (await db.query(`
    select case when acl.grantee = 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(acl.grantee) end as role
    from pg_catalog.pg_proc p
    cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
    where p.oid = $1::regprocedure and acl.privilege_type = 'EXECUTE' and acl.grantee <> p.proowner
    order by role`, [identity])).rows.map(({ role }) => role);
  await db.connect();
  try {
    await db.query("begin");
    // Recreate the hosted default, which the disposable database does not grant.
    await db.query(`grant execute on function ${identity} to service_role`);
    expect(await grantees()).toEqual(["authenticated", "service_role"]);
    const repairs = sql.match(/revoke execute on function public\.list_member_accommodation_history\(uuid\) from service_role;/gi) ?? [];
    for (const statement of repairs) await db.query(statement);
    expect(await grantees()).toEqual(["authenticated"]);
    expect(repairs).toHaveLength(1);
    // Reapplying this closure changes neither the grant nor its contract.
    for (const statement of repairs) await db.query(statement);
    expect(await grantees()).toEqual(["authenticated"]);
  } finally {
    await db.query("rollback");
    await db.end();
  }
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("steward release-time log", () => {
  let db, org, otherOrg, chapter, otherChapter, unit, people, clocks;
  const query = (statement, args) => db.query(statement, args);

  async function owner() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  }

  async function as(person) {
    await owner();
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: person.id, session_id: person.session, role: "authenticated", aal: "aal2" }),
    ]);
    await query("set local role authenticated");
  }

  const call = async (person, statement, args = []) => {
    await as(person);
    const row = (await query(statement, args)).rows[0];
    await owner();
    return row;
  };

  async function refuse(person, statement, args, code, message = expect.any(String)) {
    await query("savepoint refused");
    try {
      await as(person);
      await expect(query(statement, args), statement).rejects.toMatchObject({ code, message });
    } finally {
      await query("rollback to savepoint refused");
      await query("release savepoint refused");
    }
  }

  async function person(tenant, home, { role = null, organizationRole = null } = {}) {
    const id = randomUUID(), session = randomUUID();
    await query("insert into auth.users(id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
    await query("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [id, home, `Fictional ${id.slice(0, 6)}`]);
    await query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [id, home]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [session, id]);
    await query("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())",
      [randomUUID(), id]);
    if (role) {
      await query("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, home]);
      await query("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, home]);
      if (role === "steward") await scopeFixtureSteward(db, id, home);
    }
    if (organizationRole) {
      await query("insert into public.organization_role_grants(organization_id, user_id, role) values ($1, $2, $3)", [tenant, id, organizationRole]);
    }
    return { id, session };
  }

  // A weekly pay period that began three local days ago, so no check depends on the time of day
  // or on a default period that began this hour (#15585).
  async function weeklyPolicy() {
    const anchor = daysBefore(await localToday(), 3);
    await query("insert into private.release_time_pay_periods(organization_id, effective_from, pay_period, period_anchor) values ($1, $2, 'weekly', $2)",
      [org, anchor]);
    return anchor;
  }
  const localToday = async () => (await query("select (now() at time zone 'America/New_York')::date::text d")).rows[0].d;
  const daysBefore = (day, days) => new Date(Date.parse(day + "T00:00:00Z") - days * 86400e3).toISOString().slice(0, 10);

  const release = (keys = SWITCHES) =>
    query("update public.platform_setting_definitions set release_at = null where key = any($1::text[])", [keys]);
  // Sessions in the past are written directly; the functions only ever start one now.
  const pastSession = (steward, from, to, chapterId = chapter) => query(`insert into private.release_time_sessions
    (organization_id, chapter_id, steward_id, started_at, ended_at) values ($1, $2, $3, $4, $5) returning id`,
  [chapterId === chapter ? org : otherOrg, chapterId, steward.id, from, to]);

  // Each transaction rolls back these clocks, just as the other group-zone DB proofs do.
  async function at(instant, signatures) {
    for (const signature of signatures) {
      if (!clocks.has(signature)) clocks.set(signature,
        (await query("select pg_get_functiondef($1::regprocedure) d", [signature])).rows[0].d);
      await query(clocks.get(signature).replace(/\b(?:pg_catalog\.)?(?:now|clock_timestamp)\(\)/giu,
        `('${instant}'::timestamptz)`));
    }
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    clocks = new Map();
    await db.connect();
    await query("begin");
    await query("set constraints all deferred");
    org = randomUUID();
    otherOrg = randomUUID();
    chapter = "release-proof-" + org;
    otherChapter = "release-proof-" + otherOrg;
    const neighbour = "release-proof-b-" + org;
    await query("insert into public.organizations(id, slug, name) values ($1::uuid, $1::text, $1::text), ($2::uuid, $2::text, $2::text)", [org, otherOrg]);
    await query(`insert into public.chapters(id, name, slug, organization_id, order_index)
      values ($1, $1, $1, $2, 9981), ($3, $3, $3, $4, 9982), ($5, $5, $5, $2, 9983)`, [chapter, org, otherChapter, otherOrg, neighbour]);
    unit = (await query("insert into private.chapter_units(organization_id, chapter_id, name, kind) values ($1, $2, 'Night garage', 'worksite') returning id",
      [org, chapter])).rows[0].id;
    people = {
      steward: await person(org, chapter, { role: "steward" }),
      secondSteward: await person(org, chapter, { role: "steward" }),
      member: await person(org, chapter),
      neighbour: await person(org, neighbour),
      foreign: await person(otherOrg, otherChapter, { role: "steward" }),
      admin: await person(org, chapter, { organizationRole: "admin" }),
    };
    await query("set constraints all immediate");
  });

  afterEach(async () => {
    if (db) {
      await query("rollback");
      await db.end();
    }
  });

  it("shows nothing and refuses every write while the tracker is held", async () => {
    expect((await call(people.steward, "select public.get_my_release_time() r")).r).toEqual({ enabled: false, running: null });
    expect((await call(people.member, "select public.get_chapter_release_time() r")).r).toEqual({ enabled: false });
    await refuse(people.steward, "select public.start_my_release_time()", [], "42501");
    await refuse(people.admin, "select public.set_release_time_policy('weekly', '2026-12-07', null)", [], "42501");
    expect((await query("select count(*)::int n from private.release_time_sessions where organization_id = $1", [org])).rows[0].n).toBe(0);
  });

  it("starts one timer at a time, stops it, and counts today and the pay period in the chapter's zone", async () => {
    await release();
    const anchor = await weeklyPolicy();
    await refuse(people.member, "select public.start_my_release_time()", [], "42501");
    await refuse(people.steward, "select public.start_my_release_time($1)", [randomUUID()], "22023");
    await refuse(people.steward, "select public.start_my_release_time(null, $1)", ["bad\u0007note"], "22023");
    const started = (await call(people.steward, "select public.start_my_release_time($1, $2) r", [unit, "  Step 2 meeting  "])).r;
    expect(started).toMatchObject({ enabled: true, timeZone: "America/New_York", running: { unitId: unit, note: "Step 2 meeting", revision: 1 } });
    // A second Start answers the running timer; it never opens another.
    const again = (await call(people.steward, "select public.start_my_release_time() r")).r;
    expect(again.running.id).toBe(started.running.id);
    // The timer keeps counting with the app closed: start it 50 minutes ago.
    await query("update private.release_time_sessions set started_at = now() - interval '50 minutes' where id = $1", [started.running.id]);
    const stopped = (await call(people.steward, "select public.stop_my_release_time($1) r", [started.running.id])).r;
    expect(stopped.running).toBeNull();
    expect(stopped).toMatchObject({ periodMinutes: 50, period: { kind: "weekly", start: anchor } });
    expect(stopped.todayMinutes).toBeLessThanOrEqual(50);
    expect(stopped.sessions).toHaveLength(1);
    expect(stopped.sessions[0]).toMatchObject({ unitName: "Night garage", revision: 2, edited: false });
    // Stopping again changes nothing; another steward cannot stop it.
    expect((await call(people.steward, "select public.stop_my_release_time($1) r", [started.running.id])).r.sessions[0].revision).toBe(2);
    await refuse(people.secondSteward, "select public.stop_my_release_time($1)", [started.running.id], "P0002");
  });

  it("fixes a forgotten Stop with the change kept, after the start, not in the future and not overlapping", async () => {
    await release();
    await weeklyPolicy();
    const earlier = (await pastSession(people.steward, new Date(Date.now() - 8 * 3600e3), new Date(Date.now() - 7 * 3600e3))).rows[0].id;
    const forgotten = (await call(people.steward, "select public.start_my_release_time() r")).r.running;
    await query("update private.release_time_sessions set started_at = now() - interval '5 hours' where id = $1", [forgotten.id]);
    const fixEnd = new Date(Date.now() - 4 * 3600e3);
    const fixed = (await call(people.steward, "select public.correct_my_release_time_end($1, $2, $3) r", [forgotten.id, fixEnd, 1])).r;
    expect(fixed.running).toBeNull();
    expect(fixed.sessions.find(row => row.id === forgotten.id)).toMatchObject({ revision: 2, edited: true });
    expect((await query("select previous_ended_at, new_ended_at from private.release_time_session_edits where session_id = $1", [forgotten.id])).rows)
      .toEqual([{ previous_ended_at: null, new_ended_at: fixEnd }]);
    await refuse(people.steward, "select public.correct_my_release_time_end($1, $2, $3)", [forgotten.id, fixEnd, 1], "PT409");
    await refuse(people.steward, "select public.correct_my_release_time_end($1, now() + interval '1 hour', 2)", [forgotten.id], "22023");
    await refuse(people.steward, "select public.correct_my_release_time_end($1, now() - interval '6 hours', 2)", [forgotten.id], "22023");
    // Ending the 8-hour-ago session after the 5-hour-ago start would count the same time twice.
    await refuse(people.steward, "select public.correct_my_release_time_end($1, now() - interval '3 hours', 1)", [earlier], "22023");
    await refuse(people.secondSteward, "select public.correct_my_release_time_end($1, now() - interval '7 hours', 1)", [earlier], "P0002");
  });

  it("shows a steward's release time to the members and stewards of their chapter and to no one outside it", async () => {
    await release(["features.release_time.tracker"]);
    await weeklyPolicy();
    await pastSession(people.steward, new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 3600e3));
    await pastSession(people.foreign, new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 3600e3), otherChapter);
    for (const viewer of [people.member, people.secondSteward, people.steward]) {
      const view = (await call(viewer, "select public.get_chapter_release_time() r")).r;
      expect(view.stewards).toEqual([{ stewardId: people.steward.id, name: expect.stringMatching(/^Fictional /), minutes: 60, running: false }]);
      expect(view.reportEnabled).toBe(false);
    }
    // A member of another chapter sees only their own chapter; another organization sees nothing of this one.
    expect((await call(people.neighbour, "select public.get_chapter_release_time() r")).r.stewards).toEqual([]);
    expect((await call(people.foreign, "select public.get_chapter_release_time() r")).r.stewards.map(row => row.stewardId)).toEqual([people.foreign.id]);
    // Someone whose chapter membership lapsed is refused.
    await query("delete from public.member_chapter_memberships where user_id = $1 and chapter_id = $2", [people.member.id, chapter]);
    expect((await call(people.member, "select public.get_chapter_release_time() r")).r).toEqual({ enabled: false });
  });

  it("counts pay periods from the administrator's policy, keeps earlier periods when it changes, warns at the cap, and reports earlier periods only with the report on", async () => {
    await release(["features.release_time.tracker"]);
    await refuse(people.steward, "select public.set_release_time_policy('weekly', '2026-12-07', 60)", [], "42501");
    await refuse(people.admin, "select public.set_release_time_policy('weekly', null, 60)", [], "22023");
    await refuse(people.admin, "select public.set_release_time_policy('monthly', '2026-12-07', 60)", [], "22023");
    await refuse(people.admin, "select public.set_release_time_policy('daily', null, null)", [], "22023");
    const today = await localToday();
    const anchor = daysBefore(today, 3);
    expect((await call(people.admin, "select public.set_release_time_policy('weekly', $1::date, 60) r", [anchor])).r)
      .toEqual({ enabled: true, payPeriod: "weekly", periodAnchor: anchor, effectiveFrom: today, capMinutes: 60 });
    expect((await query("select item_key, previous_value, new_value from public.organization_configuration_audit where organization_id = $1", [org])).rows)
      .toEqual([{ item_key: "release_time.policy", previous_value: { payPeriod: "semimonthly", periodAnchor: null, capMinutes: null },
        new_value: { payPeriod: "weekly", periodAnchor: anchor, capMinutes: 60, effectiveFrom: today } }]);
    // A new pay period takes effect today: the period it falls in starts today.
    expect((await call(people.steward, "select public.get_my_release_time() r")).r.period).toMatchObject({ kind: "weekly", start: today });
    // Say it took effect at the anchor three days ago, so nothing below depends on the time of day.
    await query("update private.release_time_pay_periods set effective_from = $2 where organization_id = $1", [org, anchor]);
    await pastSession(people.steward, new Date(Date.now() - 56 * 60e3), new Date(Date.now() - 2 * 60e3));
    const mine = (await call(people.steward, "select public.get_my_release_time() r")).r;
    expect(mine).toMatchObject({ periodMinutes: 54, capMinutes: 60, capNear: true, capReached: false, period: { kind: "weekly", start: anchor } });
    // The period before the change keeps its twice-a-month definition, cut at the change.
    const before = daysBefore(anchor, 1);
    const earlier = before.slice(0, 8) + (Number(before.slice(8)) <= 15 ? "01" : "16");
    await refuse(people.member, "select public.get_chapter_release_time($1::date)", [earlier], "42501");
    await refuse(people.member, "select public.get_chapter_release_time($1::date)", [daysBefore(anchor, -1)], "22023");
    await release(["features.release_time.period_report"]);
    // Released but off by default: the organization turns the report on in its Settings.
    await refuse(people.member, "select public.get_chapter_release_time($1::date)", [earlier], "42501");
    await query("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.release_time.period_report', 'true'::jsonb)", [org]);
    const report = (await call(people.member, "select public.get_chapter_release_time($1::date) r", [earlier])).r;
    expect(report).toMatchObject({ reportEnabled: true, period: { kind: "semimonthly", start: earlier, end: before }, stewards: [] });
    await refuse(people.member, "select public.get_chapter_release_time($1::date)", [daysBefore(anchor, -7)], "22023");
    // Changing again keeps every earlier period as it was.
    expect((await call(people.admin, "select public.set_release_time_policy('monthly', null, 60) r")).r).toMatchObject({ effectiveFrom: today });
    expect((await call(people.member, "select public.get_chapter_release_time($1::date) r", [earlier])).r.period)
      .toEqual({ kind: "semimonthly", start: earlier, end: before });
    expect((await call(people.member, "select public.get_chapter_release_time($1::date) r", [anchor])).r.period)
      .toEqual({ kind: "weekly", start: anchor, end: daysBefore(today, 1) });
    expect((await call(people.steward, "select public.get_my_release_time() r")).r.period).toMatchObject({ kind: "monthly", start: today });
  });

  it("lets a steward stop and fix their own timer after the switch goes off or their hat ends", async () => {
    await release(["features.release_time.tracker"]);
    await weeklyPolicy();
    let running = (await call(people.steward, "select public.start_my_release_time() r")).r.running;
    // The organization turns the tracker off: the running timer is still offered for Stop, and Stop works.
    await query("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.release_time.tracker', 'false'::jsonb)", [org]);
    expect((await call(people.steward, "select public.get_my_release_time() r")).r).toEqual({ enabled: false, running: expect.objectContaining({ id: running.id }) });
    await refuse(people.steward, "select public.start_my_release_time()", [], "42501");
    await query("update private.release_time_sessions set started_at = now() - interval '2 hours' where id = $1", [running.id]);
    expect((await call(people.steward, "select public.stop_my_release_time($1) r", [running.id])).r.running).toBeNull();
    expect((await call(people.steward, "select public.correct_my_release_time_end($1, now() - interval '1 hour', 2) r", [running.id])).r.sessions)
      .toEqual([expect.objectContaining({ id: running.id, revision: 3, edited: true })]);
    // Back on, a timer runs; the steward then works in a chapter where they hold no Steward hat.
    await query("delete from public.organization_setting_values where organization_id = $1 and setting_key = 'features.release_time.tracker'", [org]);
    running = (await call(people.steward, "select public.start_my_release_time() r")).r.running;
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [people.steward.id, "release-proof-b-" + org]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [people.steward.id, "release-proof-b-" + org]);
    expect((await call(people.steward, "select public.get_my_release_time() r")).r).toEqual({ enabled: false, running: expect.objectContaining({ id: running.id, chapterId: chapter }) });
    expect((await call(people.steward, "select public.stop_my_release_time($1) r", [running.id])).r.running).toBeNull();
    expect((await call(people.steward, "select public.get_my_release_time() r")).r).toEqual({ enabled: false, running: null });
  });

  it("lists every one of a steward's own sessions in any period, newest first, a page at a time", async () => {
    const ids = [];
    for (const daysAgo of [40, 20, 1]) {
      ids.push((await pastSession(people.steward, new Date(Date.now() - daysAgo * 86400e3), new Date(Date.now() - daysAgo * 86400e3 + 3600e3))).rows[0].id);
    }
    await pastSession(people.secondSteward, new Date(Date.now() - 2 * 86400e3), new Date(Date.now() - 2 * 86400e3 + 3600e3));
    // Their own record: readable while the tracker is held, with no Steward hat needed.
    const first = (await call(people.steward, "select public.list_my_release_time(null, 2) r")).r;
    expect(first.sessions.map(row => row.id)).toEqual([ids[2], ids[1]]);
    expect(first.hasMore).toBe(true);
    const rest = (await call(people.steward, "select public.list_my_release_time($1, 2) r", [first.sessions[1].startedAt])).r;
    expect(rest).toEqual({ sessions: [expect.objectContaining({ id: ids[0], chapterId: chapter })], hasMore: false });
  });


  it("keeps a former steward's clocks and notes in their own selected organization, even after moving", async () => {
    await release(["features.release_time.tracker", "features.governance.group_time_zones"]);
    await query("update public.chapters set time_zone='America/Chicago' where id=$1", [chapter]);
    const me = people.steward;
    const started = (await call(me, "select public.start_my_release_time(null, 'Private meeting') r")).r.running;
    await query("update public.chapters set time_zone='America/Denver' where id=$1", [chapter]);
    await pastSession(me, new Date(Date.now() - 2 * 86400e3), new Date(Date.now() - 86400e3), otherChapter);
    await query("delete from public.member_role_chapters where user_id=$1", [me.id]);
    await query("delete from public.member_roles where user_id=$1 and role='steward'", [me.id]);
    const home = (await call(me, "select public.list_my_release_time() r")).r;
    expect(home.sessions.map(row => row.id)).toEqual([started.id]);
    const read = "select public.get_my_release_time_recovery($1, $2) r";
    const options = (await call(me, read, [null, null])).r;
    expect(options.organizations).toHaveLength(2);
    expect(options.organizations).toContainEqual({ id: org, name: org, running: true });
    expect(options.sessions).toEqual([]);
    await refuse(people.member, read, [org, null], "P0002");
    const prior = (await call(me, read, [otherOrg, null])).r;
    expect(prior.sessions).toEqual([expect.objectContaining({ chapterId: otherChapter, chapterZone: null })]);
    expect(prior.running).toBeNull();
    const open = (await call(me, read, [org, null])).r;
    expect(open.running).toMatchObject({ id: started.id, chapterZone: "America/Chicago" });
    await refuse(me, "select public.correct_my_release_time_end($1, clock_timestamp(), 1)", [started.id], "42501");
    const receipt = (await call(me, "select public.stop_my_release_time($1) r", [started.id])).r;
    expect(receipt).toEqual({ enabled: false, running: null });
    const saved = (await call(me, read, [org, null])).r;
    expect(saved.sessions).toEqual([expect.objectContaining({ id: started.id, endedAt: expect.any(String),
      note: "Private meeting", chapterZone: "America/Chicago" })]);
    expect(saved.running).toBeNull();
  });

  // #14672: every SAMPLE visitor shares these accounts, so a personal work log never opens for one.
  it("refuses a shared demo person every personal timer call and leaves their sessions as they were", async () => {
    await release(["features.release_time.tracker"]);
    await weeklyPolicy();
    const me = people.steward;
    const start = "select public.start_my_release_time() r", stop = "select public.stop_my_release_time($1) r";
    const correct = "select public.correct_my_release_time_end($1, now() - interval '1 hour', $2) r";
    const reads = [["select public.get_my_release_time() r", []], ["select public.list_my_release_time() r", []],
      ["select public.get_my_release_time_recovery() r", []], ["select public.get_my_release_time_recovery($1) r", [org]]];
    // The same steward, under an ordinary address, may make every one of these calls.
    const ended = (await call(me, start)).r.running.id;
    await query("update private.release_time_sessions set started_at = now() - interval '2 hours' where id = $1", [ended]);
    expect((await call(me, stop, [ended])).r.running).toBeNull();
    expect((await call(me, correct, [ended, 2])).r.sessions).toEqual([expect.objectContaining({ id: ended, revision: 3, edited: true })]);
    const running = (await call(me, start)).r.running.id;
    for (const [statement, args] of reads) expect((await call(me, statement, args)).r, statement).toBeTruthy();
    // Only the address changes; the hat, the second factor, the switch and the sessions stay.
    await query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await query("update auth.users set email = 'maya.thompson@example.invalid' where id = $1", [me.id]);
    await query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    const saved = async () => (await query("select * from private.release_time_sessions where steward_id = $1 order by started_at", [me.id])).rows;
    const before = await saved();
    expect(before.map(row => row.id)).toEqual([ended, running]);
    for (const [statement, args] of [[start, []], [stop, [running]], [correct, [ended, 3]], ...reads]) {
      await refuse(me, statement, args, "42501", "full sign-in required");
    }
    expect(await saved()).toEqual(before);
  });

  it("keeps a session's chapter when its unit moves to another chapter", async () => {
    await release(["features.release_time.tracker"]);
    const started = (await call(people.steward, "select public.start_my_release_time($1) r", [unit])).r.running;
    await call(people.steward, "select public.stop_my_release_time($1) r", [started.id]);
    await query("update private.chapter_units set chapter_id = $2 where id = $1", [unit, "release-proof-b-" + org]);
    expect((await query("select chapter_id, unit_id from private.release_time_sessions where id = $1", [started.id])).rows)
      .toEqual([{ chapter_id: chapter, unit_id: unit }]);
  });

  it("accepts an organization-granted steward after leadership narrows the existing assignment to a unit", async () => {
    await release();
    // Reproduce an existing grant through its real migration-only backfill,
    // before the deferred grant/assignment consistency check fires.
    await query("set constraints all deferred");
    const steward = await person(org, chapter, { organizationRole: "steward" });
    await migrateLegacyStewardFixtures(db);
    await query("set constraints all immediate");
    await query("delete from private.organization_group_steward_roots where organization_id=$1 and user_id=$2", [org, steward.id]);
    await call(people.admin, "select public.set_member_access_role($1,$2,'steward',true,$3,null)", [steward.id, chapter, unit]);
    expect((await query("select legacy_chapter_coverage, unit_id from private.organization_steward_unit_assignments where user_id=$1 and chapter_id=$2", [steward.id, chapter])).rows)
      .toEqual([{ legacy_chapter_coverage: false, unit_id: unit }]);
    expect((await query("select count(*)::int n from public.member_role_chapters where user_id=$1", [steward.id])).rows[0].n).toBe(0);
    expect((await call(steward, "select public.get_my_release_time() r")).r.enabled).toBe(true);
    const started = (await call(steward, "select public.start_my_release_time() r")).r.running;
    await call(steward, "select public.stop_my_release_time($1)", [started.id]);
    await query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1 and organization_id=$2", [steward.id, org]);
    expect((await call(steward, "select public.get_my_release_time() r")).r.enabled).toBe(false);
    await refuse(steward, "select public.start_my_release_time()", [], "42501");
  });

  it("uses the person's lowest-level group in the selected chapter for today and the chapter for the pay period", async () => {
    await release([...SWITCHES, "features.governance.group_time_zones"]);
    await query("update public.chapters set time_zone='America/New_York' where id=$1", [chapter]);
    await query("update private.chapter_units set time_zone='America/Los_Angeles' where id=$1", [unit]);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, chapter, people.steward.id]);
    await at("2026-12-20T05:30:00Z", ["private.release_time_window(uuid,text,date)", "private.release_time_summary(uuid,uuid,text)", "private.release_time_minutes(uuid,text,timestamptz,timestamptz)"]);
    await pastSession(people.steward, "2026-12-20T04:00:00Z", "2026-12-20T04:30:00Z");
    // Membership in another chapter must not choose that chapter's unit clock.
    const neighbour = "release-proof-b-" + org;
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [people.steward.id, neighbour]);
    const awayUnit = (await query("insert into private.chapter_units(organization_id,chapter_id,name,kind,time_zone) values($1,$2,'Day garage','worksite','Asia/Tokyo') returning id", [org, neighbour])).rows[0].id;
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [awayUnit, neighbour, people.steward.id]);
    const mine = (await call(people.steward, "select public.get_my_release_time() r")).r;
    expect(mine).toMatchObject({ today: "2026-12-19", timeZone: "America/Los_Angeles", periodTimeZone: "America/New_York", todayMinutes: 30, periodMinutes: 30 });
    expect((await call(people.member, "select public.get_chapter_release_time() r")).r.timeZone).toBe("America/New_York");
    const secondUnit = (await query("insert into private.chapter_units(organization_id,chapter_id,name,kind,time_zone) values($1,$2,'Second garage','worksite','Asia/Kolkata') returning id", [org, chapter])).rows[0].id;
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [secondUnit, chapter, people.steward.id]);
    expect((await call(people.steward, "select public.get_my_release_time() r")).r)
      .toMatchObject({ timeZone: "America/New_York", today: "2026-12-20", todayMinutes: 0 });
  });

  it.each([
    ["America/Havana", "2027-11-07", "2027-11-07T04:10:00Z", "2027-11-07T04:40:00Z", "2027-11-07T06:00:00Z"],
    ["Atlantic/Azores", "2027-10-31", "2027-10-31T00:10:00Z", "2027-10-31T00:50:00Z", "2027-10-31T02:00:00Z"],
  ])("counts the first occurrence of a repeated midnight in %s", async (zone, day, start, end, now) => {
    await release([...SWITCHES, "features.governance.group_time_zones"]);
    await query("update public.chapters set time_zone=$2 where id=$1", [chapter, zone]);
    await query("insert into private.release_time_pay_periods(organization_id,effective_from,pay_period,period_anchor) values($1,$2,'weekly',$2)", [org, day]);
    await at(now, ["private.release_time_window(uuid,text,date)", "private.release_time_summary(uuid,uuid,text)", "private.release_time_minutes(uuid,text,timestamptz,timestamptz)"]);
    await pastSession(people.steward, start, end);
    const minutes = (Date.parse(end) - Date.parse(start)) / 60000;
    expect((await call(people.steward, "select public.get_my_release_time() r")).r).toMatchObject({ today: day, todayMinutes: minutes, periodMinutes: minutes });
    const w = (await query("select * from private.release_time_window($1,$2,$3)", [org, chapter, day])).rows[0];
    expect(w.day_from.toISOString()).toBe(start.replace(/10:00Z$/, "00:00.000Z"));
    expect(w.period_from).toEqual(w.day_from);
    expect((await call(people.member, "select public.get_chapter_release_time() r")).r.stewards[0].minutes).toBe(minutes);
  });

  it("stops at the real instant and permits a rapid restart and correction without an overlap", async () => {
    await release();
    await at("2026-12-09T10:00:00.000Z", ["public.start_my_release_time(uuid,text)"]);
    const a = (await call(people.steward, "select public.start_my_release_time() r")).r.running;
    await at("2026-12-09T10:00:00.200Z", ["public.stop_my_release_time(uuid)"]);
    await call(people.steward, "select public.stop_my_release_time($1)", [a.id]);
    expect((await query("select ended_at from private.release_time_sessions where id=$1", [a.id])).rows[0].ended_at.toISOString()).toBe("2026-12-09T10:00:00.200Z");
    await at("2026-12-09T10:00:00.400Z", ["public.start_my_release_time(uuid,text)"]);
    const b = (await call(people.steward, "select public.start_my_release_time() r")).r.running;
    await at("2026-12-09T10:05:00.000Z", ["public.correct_my_release_time_end(uuid,timestamptz,integer)"]);
    await call(people.steward, "select public.correct_my_release_time_end($1,$2,1)", [b.id, "2026-12-09T10:00:00.800Z"]);
    await refuse(people.steward, "select public.start_my_release_time()", [], "PT409");
  });

  it("works out each kind of pay period, including twice a month", async () => {
    const period = async (kind, anchor, day) => (await query("select period_start::text s, period_end::text e from private.release_time_period($1, $2::date, $3::date)",
      [kind, anchor, day])).rows[0];
    expect(await period("weekly", "2026-12-07", "2026-12-09")).toEqual({ s: "2026-12-07", e: "2026-12-14" });
    expect(await period("weekly", "2026-12-07", "2026-12-06")).toEqual({ s: "2026-11-30", e: "2026-12-07" });
    expect(await period("biweekly", "2026-12-07", "2026-12-20")).toEqual({ s: "2026-12-07", e: "2026-12-21" });
    expect(await period("biweekly", "2026-12-07", "2026-12-06")).toEqual({ s: "2026-11-23", e: "2026-12-07" });
    expect(await period("semimonthly", null, "2026-12-15")).toEqual({ s: "2026-12-01", e: "2026-12-16" });
    expect(await period("semimonthly", null, "2026-12-16")).toEqual({ s: "2026-12-16", e: "2027-01-01" });
    expect(await period("monthly", null, "2026-02-28")).toEqual({ s: "2026-02-01", e: "2026-03-01" });
  });
});
