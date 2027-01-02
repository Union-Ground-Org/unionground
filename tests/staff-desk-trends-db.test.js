// @vitest-environment node
// REQ-UG-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): on a
// disposable migrated database, the three staff desk period reads refuse the
// wrong role, a session without two-step sign-in and an unknown period unit;
// keep to the caller's organization and chapter; return every value under the
// small-group floor as null with "small_group" (never 0); work out week, month
// and year bounds in a group zone that is not New York's, across a daylight
// change; and rebuild the steward count from the audited grants and removals,
// leaving a period the records cannot prove "history_unavailable".
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back. Case history is written as backdated case versions with the
// capture trigger off, the way the capture would have written it then.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const ZONE = "Europe/Berlin";
const FLOOR_KEY = "limits.analytics.anonymity_floor";
// The reads are re-created inside each rolled-back transaction with now()
// fixed here, so the proof reads the same months whenever it runs.
const INSTANT = "2026-12-10T15:00:00Z";
const HU = "history_unavailable";
const READS = ["public.get_coordinator_desk_trends(text,integer)", "public.get_advisor_desk_trends(text,integer)", "public.get_admin_desk_trends(text,integer)"];

live("staff desk period reads (#13252)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;

  // Runs sql as the person and returns the payload or the refusal's code. A
  // read that answers keeps what it wrote (the guard's partitions), as a
  // committed read would; a refused one is rolled back to its savepoint.
  async function as(person, sql, params = [], { aal = "aal2", role = "authenticated" } = {}) {
    await q("savepoint reader_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role, session_id: w.sessions[person], aal })]);
      await q(`set local role ${role}`);
      const result = await q(sql, params);
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint reader_call");
      return { data: result.rows[0]?.data };
    } catch (error) {
      await q("rollback to savepoint reader_call");
      await q("release savepoint reader_call");
      return { code: error.code, message: error.message };
    }
  }
  const read = (desk, person, unit = "month", periods = 12, options) =>
    as(person, `select public.get_${desk}_desk_trends($1, $2) data`, [unit, periods], options);

  // A batch of fictional accounts in a chapter of an organization, active
  // there since `since`. Returns their ids.
  async function people(count, org, chapter, since = "2026-09-01T00:00:00Z") {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q(`insert into auth.users(id, email) select u, u::text || '@desk-trends.invalid' from unnest($1::uuid[]) u`, [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional desk member', language = 'en' where id = any($1::uuid[])", [ids, chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status, created_at) select $2, u, 'active', $3::timestamptz from unnest($1::uuid[]) u", [ids, org, since]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status, joined_at) select u, $2, 'active', $3::timestamptz from unnest($1::uuid[]) u", [ids, chapter, since]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'Desk trends proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }
  async function grantRole(ids, role, chapter, grantedAt = "2026-09-01T00:00:00Z") {
    await q("insert into public.member_roles(user_id, role, chapter_id, granted_at) select u, $2, $3, $4::timestamptz from unnest($1::uuid[]) u on conflict do nothing", [ids, role, chapter, grantedAt]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id, granted_at) select u, $2, $3, $4::timestamptz from unnest($1::uuid[]) u", [ids, role, chapter, grantedAt]);
  }
  async function audit(action, target, chapter, at, extra = {}) {
    await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, $2, $3, $4::jsonb, $5::timestamptz, $6)",
      [w.admin, action, target, JSON.stringify({ role: "steward", chapterId: chapter, ...extra }), at, w.org]);
  }
  const setting = (org, key, value) => q(
    "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, $3::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
    [org, key, JSON.stringify(value)],
  );

  // Cases owned by members of the chapter and handled by the coordinator.
  // Their capture history is replaced by `versions`: [{ op, at, from, to }].
  async function cases(count, owners, { org = w.org, chapter = w.chapter, created = "2026-10-05T10:00:00Z", status = "active", step = "Step 1", versions = [] } = {}) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await q(`insert into public.member_cases(id, user_id, organization_id, chapter_id, reference, title, case_type, articles, step, status, coordinator_user_id)
      select c, ($2::uuid[])[1 + ((n - 1) % array_length($2::uuid[], 1))::integer], $3, $4, 'DT-' || left(c::text, 8), 'Fictional schedule grievance', 'other', '', $5, $6, $7
      from unnest($1::uuid[]) with ordinality as x(c, n)`, [ids, owners, org, chapter, step, status, w.coordinator]);
    await q("set local session_replication_role = replica");
    await q("delete from private.casework_record_versions where case_id = any($1::uuid[])", [ids]);
    await q("update public.member_cases set created_at = $2::timestamptz where id = any($1::uuid[])", [ids, created]);
    for (const version of versions) {
      await q(`insert into private.casework_record_versions(case_id, organization_id, chapter_id, record_table, record_id, op, old_row, new_row, at)
        select c, $2, $3, 'member_cases', c::text, $4, $5::jsonb, $6::jsonb, $7::timestamptz from unnest($1::uuid[]) c`,
      [ids, org, chapter, version.op, version.from ? JSON.stringify(version.from) : null, version.to ? JSON.stringify(version.to) : null, version.at]);
    }
    await q("set local session_replication_role = origin");
    return ids;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "staff-desk-trends-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w = { org: randomUUID(), other: randomUUID(), sessions: {} };
    w.chapter = `dt-home-${w.org}`;
    w.sibling = `dt-sibling-${w.org}`;
    w.foreign = `dt-foreign-${w.other}`;
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Linden Local', $2, 'union'), ($3::uuid, $3::text, 'Fictional Alder Local', 'America/Chicago', 'union')", [w.org, ZONE, w.other]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Linden chapter', $1, $4, 913521), ($2, 'Linden north', $2, $4, 913522), ($3, 'Alder chapter', $3, $5, 913523)", [w.chapter, w.sibling, w.foreign, w.org, w.other]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    [w.coordinator, w.advisor, w.admin, w.member] = await people(4, w.org, w.chapter);
    await grantRole([w.coordinator], "coordinator", w.chapter);
    await grantRole([w.advisor], "advisor", w.chapter);
    await grantRole([w.admin], "admin", w.chapter);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    for (const signature of READS) {
      const definition = await one("select pg_get_functiondef($1::regprocedure) v", [signature]);
      expect(definition.match(/pg_catalog\.now\(\)/g)?.length, signature).toBeGreaterThan(0);
      await q(definition.replaceAll("pg_catalog.now()", `'${INSTANT}'::timestamptz`));
    }
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("works out week, month and year periods in the group's zone across a daylight change", async () => {
    const periods = async (unit, count, at) => (await q(
      "select json_agg(json_build_object('ordinal', ordinal, 'start', start_day, 'end', end_day, 'startAt', start_at, 'endAt', end_at, 'current', is_current) order by ordinal) v from private.staff_desk_trend_periods($1, $2, $3, $4::timestamptz)",
      [ZONE, unit, count, at])).rows[0].v.map((p) => ({ ...p, startAt: new Date(p.startAt).toISOString(), endAt: new Date(p.endAt).toISOString() }));
    // Berlin leaves summer time at 3 AM on Sunday October 25, 2026: the
    // week of October 19 is a week and an hour long. Weeks start on Monday.
    expect(await periods("week", 3, "2026-11-04T12:00:00Z")).toEqual([
      { ordinal: 1, start: "2026-10-19", end: "2026-10-25", startAt: "2026-10-18T22:00:00.000Z", endAt: "2026-10-25T23:00:00.000Z", current: false },
      { ordinal: 2, start: "2026-10-26", end: "2026-11-01", startAt: "2026-10-25T23:00:00.000Z", endAt: "2026-11-01T23:00:00.000Z", current: false },
      { ordinal: 3, start: "2026-11-02", end: "2026-11-04", startAt: "2026-11-01T23:00:00.000Z", endAt: "2026-11-04T12:00:00.000Z", current: true },
    ]);
    // 00:30 on November 1 in Berlin is still October 31 in New York and UTC.
    expect(await periods("month", 2, "2026-10-31T23:30:00Z")).toEqual([
      { ordinal: 1, start: "2026-10-01", end: "2026-10-31", startAt: "2026-09-30T22:00:00.000Z", endAt: "2026-10-31T23:00:00.000Z", current: false },
      { ordinal: 2, start: "2026-11-01", end: "2026-11-01", startAt: "2026-10-31T23:00:00.000Z", endAt: "2026-10-31T23:30:00.000Z", current: true },
    ]);
    // March 29, 2026 skips 2 AM: the month of March is an hour short.
    const year = await periods("year", 2, "2026-03-29T12:00:00Z");
    expect(year).toEqual([
      { ordinal: 1, start: "2025-01-01", end: "2025-12-31", startAt: "2024-12-31T23:00:00.000Z", endAt: "2025-12-31T23:00:00.000Z", current: false },
      { ordinal: 2, start: "2026-01-01", end: "2026-03-29", startAt: "2025-12-31T23:00:00.000Z", endAt: "2026-03-29T12:00:00.000Z", current: true },
    ]);
    const march = await periods("month", 2, "2026-04-02T12:00:00Z");
    expect(new Date(march[0].endAt) - new Date(march[0].startAt)).toBe((31 * 24 - 1) * 3600 * 1000);
    // One to twelve periods; nothing else is a unit.
    expect(await periods("month", 0, "2026-11-04T12:00:00Z")).toHaveLength(1);
    expect(await periods("month", 40, "2026-11-04T12:00:00Z")).toHaveLength(12);
    expect(await periods("month", null, "2026-11-04T12:00:00Z")).toHaveLength(12);
    for (const unit of ["day", "quarter", null]) {
      await q("savepoint bad_unit");
      await expect(q("select * from private.staff_desk_trend_periods($1, $2, 3, now())", [ZONE, unit])).rejects.toMatchObject({ code: "22023" });
      await q("rollback to savepoint bad_unit");
    }
  });

  it("refuses the wrong role, a session without two-step sign-in, anonymous callers and an unknown unit", async () => {
    const desks = { coordinator: w.coordinator, advisor: w.advisor, admin: w.admin };
    for (const [desk, person] of Object.entries(desks)) {
      expect((await read(desk, person)).code, desk).toBeUndefined();
      expect((await read(desk, w.member)).code, `${desk} as a member`).toBe("42501");
      expect((await read(desk, person, "month", 12, { aal: "aal1" })).code, `${desk} without MFA`).toBe("42501");
      expect((await read(desk, person, "month", 12, { role: "anon" })).code, `${desk} anonymous`).toBe("42501");
      expect((await read(desk, person, "day")).code, `${desk} by day`).toBe("22023");
      expect((await read(desk, person, null)).code, `${desk} with no unit`).toBe("22023");
    }
    expect((await read("admin", w.coordinator)).code).toBe("42501");
    expect((await read("coordinator", w.advisor)).code).toBe("42501");
    expect((await read("advisor", w.coordinator)).code).toBe("42501");
    for (const fn of ["get_coordinator_desk_trends", "get_advisor_desk_trends", "get_admin_desk_trends"]) {
      const grants = (await q(`select has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
        (select array_agg(case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end order by 1) from aclexplode(p.proacl) a
          where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner) grantees,
        p.prosecdef secdef, p.proconfig config
        from pg_proc p where p.oid = $1::regprocedure`, [`public.${fn}(text,integer)`])).rows[0];
      expect(grants, fn).toEqual({ anon: false, auth: true, grantees: ["authenticated"], secdef: true, config: ['search_path=""'] });
    }
  });

  it("answers in the group's zone with the payload shape both halves build to", async () => {
    const { data } = await read("coordinator", w.coordinator, "week", 5);
    expect(data).toMatchObject({ unit: "week", timeZone: ZONE, floor: 25, periods: [
      { start: "2026-11-09", end: "2026-11-15" }, { start: "2026-11-16", end: "2026-11-22" }, { start: "2026-11-23", end: "2026-11-29" },
      { start: "2026-11-30", end: "2026-12-06" }, { start: "2026-12-07", end: "2026-12-10" },
    ] });
    expect(Object.keys(data.figures).sort()).toEqual(["dueThisWeek", "inArbitration", "openCases", "resolutionRate", "resolved"]);
    expect(data.figures.dueThisWeek).toMatchObject({ unit: "count", goodWhen: "down" });
    for (const [key, figure] of Object.entries(data.figures)) {
      expect(figure.history, key).toHaveLength(5);
      expect(figure.reasons, key).toHaveLength(5);
    }
    expect(data.figures.resolutionRate).toMatchObject({ unit: "percent", goodWhen: "up" });
    expect(data.figures.openCases).toMatchObject({ unit: "count", goodWhen: "down" });
    const advisor = (await read("advisor", w.advisor, "year", 2)).data;
    expect(Object.keys(advisor.figures).sort()).toEqual(["membersCovered", "openGrievances", "resolutionRate", "resolvedGrievances", "stewardCount"]);
    const admin = (await read("admin", w.admin, "month", 3)).data;
    expect(Object.keys(admin.figures).sort()).toEqual(["adminActions", "eventsHeld", "roleGrants"]);
    expect(admin.figures.roleGrants.goodWhen).toBeNull();
    expect(admin.figures.adminActions.goodWhen).toBeNull();
  });

  it("rebuilds the Coordinator's case figures from the case history, floored and in scope", async () => {
    const owners = await people(6, w.org, w.chapter);
    // 60 cases open since October 5; 26 resolved on November 10; one more
    // written only by a December update that carries its October state.
    const resolvedIds = await cases(26, owners, { status: "resolved", versions: [
      { op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1" } },
      { op: "UPDATE", at: "2026-11-10T10:00:00Z", from: { status: "active", step: "Step 1" }, to: { status: "resolved", step: "Step 1" } },
    ] });
    await cases(33, owners, { versions: [{ op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1" } }] });
    await cases(1, owners, { created: "2026-10-03T10:00:00Z", step: "Step 2", versions: [
      { op: "UPDATE", at: "2026-12-02T10:00:00Z", from: { status: "active", step: "Step 1" }, to: { status: "active", step: "Step 2" } },
    ] });
    // Out of scope: the sibling chapter and another organization.
    const siblingOwners = await people(2, w.org, w.sibling);
    await cases(30, siblingOwners, { chapter: w.sibling, versions: [{ op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1" } }] });
    const foreignOwners = await people(2, w.other, w.foreign);
    await cases(30, foreignOwners, { org: w.other, chapter: w.foreign, versions: [{ op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1" } }] });

    const { data, code } = await read("coordinator", w.coordinator, "month", 3);
    expect(code).toBeUndefined();
    const kpis = (await as(w.coordinator, "select public.get_coordinator_kpis() data")).data;
    expect(kpis.openCases).toBe(34);
    const [october, november, december] = [0, 1, 2];
    expect(data.figures.openCases.history).toEqual([60, 34, kpis.openCases]);
    expect(data.figures.openCases.reasons).toEqual([null, null, null]);
    expect(data.figures.resolved.history[november]).toBe(26);
    // Zero is a small group too: never 0.
    expect(data.figures.resolved.history[october]).toBeNull();
    expect(data.figures.resolved.reasons[october]).toBe("small_group");
    expect(data.figures.resolved.history[december]).toBeNull();
    expect(data.figures.inArbitration.history).toEqual([null, null, null]);
    expect(data.figures.inArbitration.reasons).toEqual(["small_group", "small_group", "small_group"]);
    expect(data.figures.resolutionRate.history).toEqual([null, Math.round((100 * 26) / 60), null]);
    expect(data.figures.resolutionRate.reasons).toEqual(["small_group", null, "small_group"]);
    // January to September: every case here was inserted later, so the
    // counts taken at those ends are known zeros, hidden as small (#13918). Resolved within a period that began before the case history
    // (September 17) cannot be proved: unavailable, not hidden.
    const year = (await read("coordinator", w.coordinator, "month", 12)).data;
    expect(year.figures.openCases.reasons.slice(0, 9)).toEqual(Array(9).fill("small_group"));
    expect(year.figures.openCases.history.slice(0, 9)).toEqual(Array(9).fill(null));
    expect(year.figures.openCases.history.slice(9)).toEqual([60, 34, 34]);
    expect(year.figures.resolved.reasons.slice(0, 9)).toEqual(Array(9).fill("history_unavailable"));

    // A configured floor above 25 hides what 25 would show.
    await setting(w.org, FLOOR_KEY, 40);
    const raised = (await read("coordinator", w.coordinator, "month", 3)).data;
    expect(raised.floor).toBe(40);
    expect(raised.figures.openCases.history).toEqual([60, null, null]);
    expect(raised.figures.openCases.reasons).toEqual([null, "small_group", "small_group"]);
    expect(raised.figures.resolved.history[november]).toBeNull();
    expect(raised.figures.resolutionRate.reasons[november]).toBe("small_group");

    // A case resolved within the current month counts there, once.
    await setting(w.org, FLOOR_KEY, 25);
    await q("set local session_replication_role = replica");
    await q(`insert into private.casework_record_versions(case_id, organization_id, chapter_id, record_table, record_id, op, old_row, new_row, at)
      select id, organization_id, chapter_id, 'member_cases', id::text, 'UPDATE', '{"status":"resolved","step":"Step 1"}', '{"status":"active","step":"Step 1"}', '2026-12-01T09:00:00Z'
      from public.member_cases where id = any($1::uuid[])`, [resolvedIds]);
    await q(`insert into private.casework_record_versions(case_id, organization_id, chapter_id, record_table, record_id, op, old_row, new_row, at)
      select id, organization_id, chapter_id, 'member_cases', id::text, 'UPDATE', '{"status":"active","step":"Step 1"}', '{"status":"resolved","step":"Step 1"}', '2026-12-01T10:00:00Z'
      from public.member_cases where id = any($1::uuid[])`, [resolvedIds]);
    await q("set local session_replication_role = origin");
    const reopened = (await read("coordinator", w.coordinator, "month", 3)).data;
    expect(reopened.figures.resolved.history).toEqual([null, 26, 26]);
    expect(reopened.figures.openCases.history).toEqual([60, 34, 34]);
  });

  it("counts the cases due within seven days of each period's end, by the deadline the case had then", async () => {
    const owners = await people(4, w.org, w.chapter);
    // Due November 3 when opened on October 5; moved to December 12 on
    // November 20. October ends on November 1 in Berlin: due within its seven
    // days. November ends on December 1: not due. Today (December 10): due.
    const moved = await cases(26, owners, { versions: [
      { op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1", deadline: "2026-11-03", time_zone: ZONE } },
      { op: "UPDATE", at: "2026-11-20T10:00:00Z", from: { status: "active", step: "Step 1", deadline: "2026-11-03", time_zone: ZONE },
        to: { status: "active", step: "Step 1", deadline: "2026-12-12", time_zone: ZONE } },
    ] });
    // Three more due December 17, a day past this week's seven days.
    await cases(3, owners, { versions: [{ op: "INSERT", at: "2026-10-05T10:00:00Z", to: { status: "active", step: "Step 1", deadline: "2026-12-17", time_zone: ZONE } }] });
    await q("set local session_replication_role = replica");
    await q("update public.member_cases set deadline = '2026-12-12', time_zone = $2 where id = any($1::uuid[])", [moved, ZONE]);
    await q("update public.member_cases set deadline = '2026-12-17', time_zone = $1 where id <> all($2::uuid[]) and chapter_id = $3", [ZONE, moved, w.chapter]);
    await q("set local session_replication_role = origin");
    // Both read today's due cases through the shared next-deadline rule (#15888).
    for (const signature of ["public.get_coordinator_kpis()", "private.case_next_deadline(uuid,date,text)"]) {
      const definition = await one("select pg_get_functiondef($1::regprocedure) v", [signature]);
      await q(definition.replaceAll("pg_catalog.now()", `'${INSTANT}'::timestamptz`));
    }
    const kpis = (await as(w.coordinator, "select public.get_coordinator_kpis() data")).data;
    expect(kpis.dueThisWeek).toBe(26);
    const due = (await read("coordinator", w.coordinator, "month", 3)).data.figures.dueThisWeek;
    expect(due.history).toEqual([26, null, kpis.dueThisWeek]);
    expect(due.reasons).toEqual([null, "small_group", null]);
    // Every case here was inserted in October: January to September end with
    // none of them, known zeros hidden as small (#13918).
    const year = (await read("coordinator", w.coordinator, "month", 12)).data.figures.dueThisWeek;
    expect(year.reasons.slice(0, 9)).toEqual(Array(9).fill("small_group"));
  });

  it("gives the Advisor the same current figures as the overview and keeps other chapters out", async () => {
    const members = await people(30, w.org, w.chapter);
    await people(30, w.org, w.sibling);
    const stewards = members.slice(0, 26);
    await grantRole(stewards, "steward", w.chapter);
    const overview = (await as(w.advisor, "select public.get_advisor_overview() data")).data;
    const { data, code } = await read("advisor", w.advisor, "month", 3);
    expect(code).toBeUndefined();
    const current = (key) => data.figures[key].history.at(-1);
    expect(overview.membersCovered).toBeGreaterThanOrEqual(30);
    expect(current("membersCovered")).toBe(overview.membersCovered);
    expect(overview.stewardCount).toBe(26);
    expect(current("stewardCount")).toBe(26);
    expect(data.figures.openGrievances.reasons.at(-1)).toBe(overview.openGrievances < 25 ? "small_group" : null);
    // #13918, failing closed: no earlier members or stewards count
    // can be proved, so only today's is shown.
    expect(data.figures.membersCovered.history).toEqual([null, null, overview.membersCovered]);
    expect(data.figures.membersCovered.reasons).toEqual([HU, HU, null]);
  });

  // #13918: account deletion removes memberships and roles with no record by
  // organization, a re-joined membership keeps its first join, and a role
  // writer audits grants that changed nothing, so the Advisor's members
  // covered and steward count release today's figure only, whatever the
  // audit trail holds.
  it("shows the Advisor's stewards and members for today only, whatever the audit trail holds", async () => {
    const members = await people(30, w.org, w.chapter);
    await grantRole(members.slice(0, 24), "steward", w.chapter, "2026-09-01T00:00:00Z");
    const [left, repeated, doubled] = members.slice(24);
    await audit("grant_role", left, w.chapter, "2026-10-10T10:00:00Z");
    await audit("revoke_role", left, w.chapter, "2026-10-20T10:00:00Z");
    await audit("grant_role", left, w.chapter, "2026-11-15T10:00:00Z");
    await grantRole([left], "steward", w.chapter, "2026-11-15T10:00:00Z");
    await audit("grant_role", repeated, w.chapter, "2026-10-05T10:00:00Z");
    await audit("grant_role", repeated, w.chapter, "2026-11-05T10:00:00Z");
    await grantRole([repeated], "steward", w.chapter, "2026-10-05T10:00:00Z");
    await audit("grant_role", doubled, w.chapter, "2026-10-12T10:00:00Z", { learningUndo: true });
    await grantRole([doubled], "steward", w.chapter, "2026-10-12T10:00:00Z");
    const { data, code } = await read("advisor", w.advisor, "month", 12);
    expect(code).toBeUndefined();
    const overview = (await as(w.advisor, "select public.get_advisor_overview() data")).data;
    expect(overview.stewardCount).toBe(27);
    expect(data.figures.stewardCount.history).toEqual([...Array(11).fill(null), 27]);
    expect(data.figures.stewardCount.reasons).toEqual([...Array(11).fill(HU), null]);
    expect(data.figures.membersCovered.history).toEqual([...Array(11).fill(null), overview.membersCovered]);
    expect(data.figures.membersCovered.reasons).toEqual([...Array(11).fill(HU), null]);
  });

  // A member who left, came back and left again keeps one row with
  // the first join and the last revoke, so the gap between cannot be told.
  it("releases no earlier members covered for a member who left, re-joined and left again", async () => {
    const members = await people(30, w.org, w.chapter);
    const [gone] = members;
    // Left on October 10 (audited), back later (the same row, reactivated),
    // and left again on December 1 (the row's revoke is replaced).
    await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'revoke_chapter_membership', $2, $3::jsonb, '2026-10-10T10:00:00Z', $4)",
      [w.admin, gone, JSON.stringify({ chapterId: w.chapter }), w.org]);
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = '2026-12-01T10:00:00Z' where user_id = $1 and chapter_id = $2", [gone, w.chapter]);
    const overview = (await as(w.advisor, "select public.get_advisor_overview() data")).data;
    const covered = (await read("advisor", w.advisor, "month", 4)).data.figures.membersCovered;
    expect(overview.membersCovered).toBeGreaterThanOrEqual(25);
    expect(covered.history).toEqual([null, null, null, overview.membersCovered]);
    expect(covered.reasons).toEqual([HU, HU, HU, null]);
  });

  // A role writer audits a grant even when it changed nothing; a
  // no-op grant then a revoke must not move any earlier steward count.
  it("releases no earlier steward count after a grant audit that changed nothing and its revoke", async () => {
    const members = await people(30, w.org, w.chapter);
    await grantRole(members.slice(0, 26), "steward", w.chapter, "2026-09-01T00:00:00Z");
    await audit("grant_role", members[27], w.chapter, "2026-10-05T10:00:00Z");
    await audit("revoke_role", members[27], w.chapter, "2026-11-05T10:00:00Z");
    const overview = (await as(w.advisor, "select public.get_advisor_overview() data")).data;
    expect(overview.stewardCount).toBe(26);
    const steward = (await read("advisor", w.advisor, "month", 4)).data.figures.stewardCount;
    expect(steward.history).toEqual([null, null, null, 26]);
    expect(steward.reasons).toEqual([HU, HU, HU, null]);
  });

  it("withholds a one-person change between two releases of the same figure and period (partition D)", async () => {
    const members = await people(30, w.org, w.chapter);
    await grantRole(members.slice(0, 26), "steward", w.chapter, "2026-09-01T00:00:00Z");
    const first = (await read("advisor", w.advisor, "month", 3)).data.figures.stewardCount;
    expect(first.history).toEqual([null, null, 26]);
    expect(first.reasons).toEqual([HU, HU, null]);
    // A 27th steward, granted on December 9 with its audit row.
    await audit("grant_role", members[26], w.chapter, "2026-12-09T10:00:00Z");
    await grantRole([members[26]], "steward", w.chapter, "2026-12-09T10:00:00Z");
    const overview = (await as(w.advisor, "select public.get_advisor_overview() data")).data;
    expect(overview.stewardCount).toBe(27);
    // Today's set now differs from what today released by one person:
    // withheld as a small group, never 27.
    const second = (await read("advisor", w.advisor, "month", 3)).data.figures.stewardCount;
    expect(second.history).toEqual([null, null, null]);
    expect(second.reasons).toEqual([HU, HU, "small_group"]);
    // Today's count is partitioned by the Monday of this week; no earlier
    // period sends a set.
    const scopes = (await q("select array_agg(scope order by scope) v from private.pulse_release_partitions where organization_id = $1 and scope like 'desk-advisor-stewardCount-%'", [w.org])).rows[0].v;
    expect(scopes).toEqual(["desk-advisor-stewardCount-now:2026-12-07"]);
    // Taking the change back releases today's first set again.
    await q("delete from public.member_role_chapters where user_id = $1 and chapter_id = $2", [members[26], w.chapter]);
    await q("delete from public.member_roles where user_id = $1", [members[26]]);
    await audit("revoke_role", members[26], w.chapter, "2026-12-09T11:00:00Z");
    expect((await read("advisor", w.advisor, "month", 3)).data.figures.stewardCount.history).toEqual([null, null, 26]);
  });

  it("withholds the same one-person change when the unit is switched (today's count shares its partition)", async () => {
    const members = await people(30, w.org, w.chapter);
    await grantRole(members.slice(0, 26), "steward", w.chapter, "2026-09-01T00:00:00Z");
    expect((await read("advisor", w.advisor, "month", 3)).data.figures.stewardCount.history).toEqual([null, null, 26]);
    await audit("grant_role", members[26], w.chapter, "2026-12-09T10:00:00Z");
    await grantRole([members[26]], "steward", w.chapter, "2026-12-09T10:00:00Z");
    // The current week is the same "now" the month released: 27 is withheld.
    const week = (await read("advisor", w.advisor, "week", 3)).data.figures.stewardCount;
    expect(week.history).toEqual([null, null, null]);
    expect(week.reasons).toEqual([HU, HU, "small_group"]);
    const year = (await read("advisor", w.advisor, "year", 2)).data.figures.stewardCount;
    expect(year.history).toEqual([null, null]);
    expect(year.reasons).toEqual([HU, "small_group"]);
    const scopes = (await q("select array_agg(scope order by scope) v from private.pulse_release_partitions where organization_id = $1 and scope like 'desk-advisor-stewardCount-%'", [w.org])).rows[0].v;
    expect(scopes).toEqual(["desk-advisor-stewardCount-now:2026-12-07"]);
  });

  // #13918: Year in 2026 starts before the case history, yet the
  // counts taken at its end are known; only resolved within it (and so the
  // rate) needs the whole year.
  it("releases the counts taken at a period's end when the period began before the case history", async () => {
    const owners = await people(2, w.org, w.chapter);
    await cases(30, owners, { created: "2026-10-03T10:00:00Z", step: "Step 4", versions: [
      { op: "INSERT", at: "2026-10-03T10:00:00Z", to: { status: "active", step: "Step 4" } },
    ] });
    const { data, code } = await read("coordinator", w.coordinator, "year", 1);
    expect(code).toBeUndefined();
    expect(data.figures.openCases.history).toEqual([30]);
    expect(data.figures.inArbitration.history).toEqual([30]);
    expect(data.figures.resolved.reasons).toEqual(["history_unavailable"]);
    expect(data.figures.resolutionRate.reasons).toEqual(["history_unavailable"]);
    // The same open count Month gives.
    expect((await read("coordinator", w.coordinator, "month", 1)).data.figures.openCases.history).toEqual([30]);
  });

  it("counts the Admin desk's events, role grants and admin actions per period in its own organization", async () => {
    const targets = await people(28, w.org, w.chapter);
    const foreignTargets = await people(2, w.other, w.foreign);
    let order = 913600;
    const event = (chapter, startsAt, cancelled = false) => q(`insert into public.member_events(id, title, starts_at, location, summary, check_in_code, order_index, chapter_id, cancelled_at, cancelled_reason)
      values ($1, 'Fictional desk meeting', $2::timestamptz, 'Hall', 'Fictional', 'SG-' || upper(substr(md5($1), 1, 6)), $3, $4, $5::timestamptz, $6)`,
    [randomUUID(), startsAt, order++, chapter, cancelled ? startsAt : null, cancelled ? "Fictional weather" : null]);
    for (let n = 0; n < 26; n += 1) await event(w.chapter, `2026-11-${String(2 + (n % 20)).padStart(2, "0")}T17:00:00Z`);
    await event(w.chapter, "2026-11-10T17:00:00Z", true);
    for (let n = 0; n < 3; n += 1) await event(w.chapter, "2026-10-14T17:00:00Z");
    for (let n = 0; n < 30; n += 1) await event(w.sibling, "2026-11-12T17:00:00Z");
    // 26 chapter grants in November, one repeated; one organization-wide
    // grant; a learning undo's ledger twin (names a chapter); and grants in
    // another organization's chapter.
    for (const [n, target] of targets.slice(0, 26).entries()) {
      await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'grant_role', $2, $3::jsonb, $4::timestamptz, $5)",
        [w.admin, target, JSON.stringify({ role: n % 2 ? "coordinator" : "steward", chapterId: n % 3 ? w.chapter : w.sibling }), `2026-11-${String(3 + (n % 20)).padStart(2, "0")}T12:00:00Z`, w.org]);
    }
    await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'grant_role', $2, $3::jsonb, '2026-11-25T12:00:00Z', $4)",
      [w.admin, targets[0], JSON.stringify({ role: "steward", chapterId: w.sibling }), w.org]);
    await q(`insert into public.organization_audit_events(organization_id, event_type, actor_user_id, idempotency_key, metadata, created_at) values
      ($1, 'organization_role_granted', $2, gen_random_uuid(), $3::jsonb, '2026-11-26T12:00:00Z'),
      ($1, 'organization_role_granted', $2, gen_random_uuid(), $4::jsonb, '2026-11-27T12:00:00Z')`,
    [w.org, w.admin, JSON.stringify({ organizationId: w.org, userId: targets[26], role: "advisor" }),
      JSON.stringify({ organizationId: w.org, chapterId: w.chapter, userId: targets[27], role: "steward", action: "learning_undo" })]);
    for (const target of foreignTargets) {
      await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'grant_role', $2, $3::jsonb, '2026-11-12T12:00:00Z', null)",
        [w.admin, target, JSON.stringify({ role: "steward", chapterId: w.foreign })]);
    }

    const { data, code } = await read("admin", w.admin, "month", 12);
    expect(code).toBeUndefined();
    const [october, november] = [9, 10];
    expect(data.figures.eventsHeld.history[november]).toBe(26);
    // A figure counted within a period keeps one partition per unit and period.
    const scopes = (await q("select array_agg(scope order by scope) v from private.pulse_release_partitions where organization_id = $1", [w.org])).rows[0].v;
    // Role grants send no set: every period starts before the cutover.
    expect(scopes).toEqual(["desk-admin-adminActions-month:2026-11-01", "desk-admin-eventsHeld-month:2026-11-01"]);
    expect(data.figures.eventsHeld.history[october]).toBeNull();
    expect(data.figures.eventsHeld.reasons[october]).toBe("small_group");
    // Role grants are counted only from the cutover recorded
    // when grants began recording what they changed (apply time, after this
    // proof's fixed instant), so every period here starts before it.
    expect(data.figures.roleGrants.history).toEqual(Array(12).fill(null));
    expect(data.figures.roleGrants.reasons).toEqual(Array(12).fill(HU));
    // Every row Recent admin activity lists for this organization in
    // November: 27 chapter rows (the repeat is still an action), the two
    // grants this organization's admin made in another organization's chapter
    // (an audit row belongs to its actor's organization), and the
    // organization-wide grant.
    expect(data.figures.adminActions.history[november]).toBe(30);
    // Periods before the audit reached every source are unavailable; events
    // keep no such reason.
    expect(data.figures.adminActions.reasons.slice(0, 8)).toEqual(Array(8).fill("history_unavailable"));
    expect(data.figures.eventsHeld.reasons.slice(0, 8)).toEqual(Array(8).fill("small_group"));
    expect(data.figures.eventsHeld.history.slice(0, 8)).toEqual(Array(8).fill(null));
  });

  // Account deletion empties an audit row's target. LEDGER-1620
  // counts only rows that record a change, so audit rows without one (as
  // every row before the cutover) count nothing, deleted accounts' included.
  it("counts no role grant from audit rows that record no change, deleted accounts' included", async () => {
    const targets = await people(54, w.org, w.chapter);
    const grant = (target, day, month) => q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'grant_role', $2, $3::jsonb, $4::timestamptz, $5)",
      [w.admin, target, JSON.stringify({ role: "coordinator", chapterId: w.chapter }), `2026-${month}-${String(day).padStart(2, "0")}T12:00:00Z`, w.org]);
    for (const [n, target] of targets.slice(0, 26).entries()) await grant(target, 2 + (n % 20), "10");
    for (const [n, target] of targets.slice(26, 53).entries()) await grant(target, 2 + (n % 20), "11");
    await q("update public.member_admin_audit set target_user = null where target_user = any($1::uuid[]) and action = 'grant_role'", [targets.slice(26, 28)]);
    await q("update private.role_grant_provenance_epoch set recorded_from = '2026-10-01T00:00:00Z'");
    const { data, code } = await read("admin", w.admin, "month", 12);
    expect(code).toBeUndefined();
    // January to October begin before the cutover; November and December
    // hold no proven grant, so they read as a small group, never 27.
    expect(data.figures.roleGrants.history).toEqual(Array(12).fill(null));
    expect(data.figures.roleGrants.reasons).toEqual([...Array(10).fill(HU), "small_group", "small_group"]);
  });

  // An invitation assigns a role with no audit row, and the
  // role writers audit a grant even when it changed nothing. A first audited
  // grant to someone who already held the role is no grant made, and must not
  // be counted as one.
  it("does not count a first audited grant that changed nothing (the role was already held, unaudited)", async () => {
    const holders = await people(26, w.org, w.chapter);
    // Coordinators since September 1 through an assignment that wrote no audit row.
    await grantRole(holders, "coordinator", w.chapter, "2026-09-01T00:00:00Z");
    // In November each gets a grant_role audit row that changed nothing.
    for (const [n, holder] of holders.entries()) {
      await q("insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, 'grant_role', $2, $3::jsonb, $4::timestamptz, $5)",
        [w.admin, holder, JSON.stringify({ role: "coordinator", chapterId: w.chapter, changed: false }), `2026-11-${String(2 + (n % 20)).padStart(2, "0")}T12:00:00Z`, w.org]);
    }
    // From the cutover on, a grant row that records no change is
    // not counted (tests/role-grant-provenance-db.test.js drives the writers).
    await q("update private.role_grant_provenance_epoch set recorded_from = '2026-10-01T00:00:00Z'");
    const { data, code } = await read("admin", w.admin, "month", 12);
    expect(code).toBeUndefined();
    const november = 10;
    // Never 26 grants made.
    expect(data.figures.roleGrants.history[november]).toBeNull();
    expect(data.figures.roleGrants.reasons[november]).toBe("small_group");
    expect(data.figures.roleGrants.reasons).toEqual([...Array(10).fill(HU), "small_group", "small_group"]);
    // The same rows are still admin actions recorded.
    expect(data.figures.adminActions.history[november]).toBe(26);
  });
});
