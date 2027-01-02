// @vitest-environment node
//
// BUG-UNIONGROUND-STEWARD-DASHBOARD-DEADLINE-TILES-SKIP-CASE-DATE-20261126 (#10235)
//
// The Case dashboards tiles "Deadlines due in the next 7 days" and "Overdue
// deadlines" counted casework_deadlines rows and left out the case date, so a
// chapter whose active case is due on its case date six days out read 0 on
// both (demo Walk 69). The #10235 migration makes each tile count the one deadline
// private.case_next_deadline selects for each active case, and the overdue
// tile keeps its rows by deadline kind ('case' for the case date). This file
// proves:
// 1. Offline: the migration replaces the four reviewed definitions, keeps
//    the helper's case-date rule and stored-zone step ordering, restates its grants, and the
//    contract pins the new sources.
// 2. On a disposable database (fails on Main): a case date counts; one
//    deadline per case (the earlier of step and case date; the first of two
//    steps); an overdue case date counts under 'case' with its day; a missed
//    step deadline before a future case date counts as overdue under its own
//    kind and not as due soon; resolved cases stay out; a coordinator and a
//    steward of the chapter read the same; the helper and the tiles keep their
//    settings and grants; nothing depends on the helper; and its two callers
//    (get_case_queue_next_actions, get_steward_attention_queue) return the
//    same result as with Main's helper.
// Every live case runs in a transaction that is rolled back.

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { caseNextDeadline } from "../src/lib/caseNextDeadline.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const MIGRATION = readFileSync(new URL("../supabase/migrations/20261128024428_dashboard_deadline_tiles_count_next_deadline.sql", import.meta.url), "utf8");
const COMPASS_PREDECESSOR = readFileSync(new URL("../supabase/migrations/20261109060229_unit_stewards_join_chapter_collaboration.sql", import.meta.url), "utf8");
const HELPER_PREDECESSOR = readFileSync(new URL("../supabase/migrations/20261123104000_case_deadline_time_zones.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const PREDECESSOR_DEFINITIONS = {
  "private.case_next_deadline(uuid,date,text)": "25616a42230869f76f344b15013b6abe",
  "public.casework_dashboard_deadlines_due_soon()": "73003484ed403094faf4e55128f91445",
  "public.casework_dashboard_overdue_deadlines()": "f77ab2515d66f0ad18ff41aa29e42a06",
  "public.get_compass_staff_data_context(text[])": "aaeb431276563d3271e6ef624b19e20b"
};

function functionSource(sql, name) {
  const index = sql.toLowerCase().indexOf(`function ${name}(`);
  if (index < 0) throw new Error(`Missing function ${name}`);
  const [before, body] = sql.slice(index).split("$function$");
  if (!before || !body) throw new Error(`Missing body for ${name}`);
  return body;
}

describe("the deadline tiles count each case's next deadline (#10235)", () => {
  const sql = stripComments(MIGRATION);

  it("replaces the four reviewed definitions in one bounded transaction", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    for (const [signature, md5] of Object.entries(PREDECESSOR_DEFINITIONS)) {
      expect(sql).toContain(`'${md5}'`);
      expect(sql).toContain(`'unreviewed predecessor: ${signature}'`);
    }
    expect(sql.match(/\bdrop function\b/gi)).toEqual(["drop function", "drop function"]);
    expect(sql).toContain("drop function private.case_next_deadline(uuid, date, text);");
    expect(sql).toContain("revoke all on function private.case_next_deadline(uuid, date, text) from public, anon, authenticated, service_role;");
    // The drop is guarded: nothing may depend on the helper, and the recreated
    // helper must keep exactly its owner, security, settings and grants.
    const guard = sql.indexOf("raise exception 'objects depend on private.case_next_deadline(uuid,date,text)'");
    const stash = sql.indexOf("create temporary table c10235_helper_before on commit drop as");
    const drop = sql.indexOf("drop function private.case_next_deadline(uuid, date, text);");
    const restated = sql.indexOf("raise exception 'private.case_next_deadline(uuid,date,text) changed owner, settings or grants: % to %'");
    expect(guard).toBeGreaterThan(-1);
    expect(guard < stash && stash < drop && drop < restated).toBe(true);
    expect(sql).toContain("d.refobjid = 'private.case_next_deadline(uuid,date,text)'::pg_catalog.regprocedure");
    expect(sql).toContain("alter function private.case_next_deadline(uuid, date, text) owner to postgres;");
    const overdueGuard = sql.indexOf("raise exception 'objects depend on public.casework_dashboard_overdue_deadlines()'");
    const overdueStash = sql.indexOf("create temporary table c10235_overdue_before on commit drop as");
    const overdueDrop = sql.indexOf("drop function public.casework_dashboard_overdue_deadlines();");
    const overdueRestated = sql.indexOf("raise exception 'public.casework_dashboard_overdue_deadlines() changed owner, settings or grants'");
    expect(overdueGuard).toBeGreaterThan(-1);
    expect(overdueGuard < overdueStash && overdueStash < overdueDrop && overdueDrop < overdueRestated).toBe(true);
    expect(sql).toContain("revoke all on function public.casework_dashboard_overdue_deadlines() from public, anon, authenticated, service_role;");
    expect(sql.match(/\bgrant [^;]+;/gi)).toEqual([
      "grant execute on function public.casework_dashboard_overdue_deadlines() to authenticated;",
      "grant execute on function public.casework_dashboard_deadline_cases(text, text, uuid) to authenticated;",
    ]);
    expect(sql).not.toMatch(/create policy|alter table|create index|security invoker/i);
  });

  it("orders steps by stored-zone day offset and keeps the case-date tie rule", () => {
    const before = functionSource(HELPER_PREDECESSOR, "private.case_next_deadline");
    const after = functionSource(MIGRATION, "private.case_next_deadline");
    expect(after).toContain("order by days, d.due_at, d.id");
    const added = after
      .replace("order by days, d.due_at, d.id", "order by d.due_at, d.id")
      .replace("           d.label,\n           d.kind as deadline_kind\n", "           d.label\n")
      .replace("'step'::text, s.label, s.deadline_kind from step s", "'step'::text, s.label from step s")
      .replace("'case'::text, null::text, null::text from own o", "'case'::text, null::text from own o");
    expect(added).toBe(before);
    expect(MIGRATION).toContain("RETURNS TABLE(due_on date, days integer, kind text, label text, deadline_kind text)");
  });

  it("reads one next deadline per visible active case and shares the guarded overdue aggregate", () => {
    for (const name of ["public.casework_dashboard_deadlines_due_soon", "private.casework_dashboard_next_overdue", "public.casework_dashboard_deadline_cases"]) {
      const body = functionSource(MIGRATION, name);
      expect(body, name).toContain("from private.casework_dashboard_open_cases() visible");
      expect(body, name).toContain("cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline");
      expect(body, name).toContain("private.chapter_case_readable(c)");
    }
    const guard = "perform private.casework_dashboard_require_staff();";
    expect(functionSource(MIGRATION, "public.casework_dashboard_deadlines_due_soon"))
      .toContain(guard + "\n  lookahead :=");
    expect(functionSource(MIGRATION, "public.casework_dashboard_overdue_deadlines"))
      .toContain(guard + "\n  return query\n  select o.kind, o.deadline_count, o.case_count,\n    (o.oldest_due_on + time '12:00') at time zone 'UTC', o.oldest_due_on\n  from private.casework_dashboard_next_overdue() o");
    expect(functionSource(MIGRATION, "private.casework_dashboard_next_overdue"))
      .toContain("pg_catalog.max(-next_deadline.days)");
  });

  it("seeds the dashboard verifier's deadlines on calendar days, so a daylight-saving change keeps its buckets", () => {
    const verifier = readFileSync(new URL("../scripts/verify-case-dashboard-aggregates-local.mjs", import.meta.url), "utf8");
    const seed = verifier.slice(verifier.indexOf("const seedDeadline = async"), verifier.indexOf("const seedTransition = async"));
    expect(seed).toContain("((private.local_day(c.time_zone, now()) + $5::integer) + time '12:00') at time zone c.time_zone");
    expect(seed).not.toMatch(/now\(\) \+ \$5::interval/);
    expect(seed).toContain('await seedDeadline(ids.caseOpenB, organizationId, CHAPTER, "response", 6);');
  });

  it("uses the shared overdue source and keeps the caseload staff guard in Compass", () => {
    const name = "public.get_compass_staff_data_context";
    const before = functionSource(COMPASS_PREDECESSOR, name);
    const after = functionSource(MIGRATION, name);
    const oldAge = "'oldestDaysOverdue', pg_catalog.floor(extract(epoch from (pg_catalog.now() - o.oldest_due_at)) / 86400.0)::integer";
    const newAge = "'oldestDaysOverdue', o.oldest_days_overdue";
    const oldFrom = "from public.casework_dashboard_overdue_deadlines() o";
    const newFrom = "from private.casework_dashboard_next_overdue() o";
    expect(after).toContain(newAge);
    expect(after).toContain(newFrom);
    const caseloadBlock = "  if 'caseload' = any(topics) then\n    begin\n";
    const guard = "      perform private.casework_dashboard_require_staff();\n";
    expect(after).toContain(caseloadBlock + guard);
    expect(after.replace(caseloadBlock + guard, caseloadBlock).replace(newAge, oldAge).replace(newFrom, oldFrom)).toBe(before);
  });

  it("pins the shared aggregate and both public tiles in the database contract", () => {
    // Three of the four are restated by #15743, which asks the read rule once for the whole list.
    const newest = loadMigrationSql("large_chapters_read_and_notify_in_time");
    for (const name of [
      "public.casework_dashboard_deadlines_due_soon",
      "public.casework_dashboard_overdue_deadlines",
      "private.casework_dashboard_next_overdue",
      "public.casework_dashboard_deadline_cases",
    ]) {
      const entry = contract.functions.find((row) => row.sig.startsWith(`${name}(`));
      const source = name === "public.casework_dashboard_overdue_deadlines" ? MIGRATION : newest;
      expect(entry.sourceMd5).toBe(createHash("md5").update(functionSource(source, name)).digest("hex"));
      expect(entry.exec).toBe(name.startsWith("public.") ? "authenticated" : "");
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the Case dashboards deadline tiles on a disposable database (#10235)", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "dashboard-deadline-tiles-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function as(user, text, values = [], role = "authenticated") {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
        { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query(role === "postgres" ? "set local role postgres" : "set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return rows;
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      throw error;
    }
  }
  const row = async (text, values = []) => (await c.query(text, values)).rows[0];

  async function person(org, role, { chapterOnly = false } = {}) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, org.chapter, `Proof ${role}`]);
    if (role !== "member") {
      if (!chapterOnly) await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  // A case with its case date `dateIn` local days from today (null for none),
  // and step deadlines [kind, local days from today, status] due at local noon.
  async function kase(label, { status = "active", step = "Step 1", dateIn = null, steps = [], steward = null, org = world.org } = {}) {
    const member = await person(org, "member");
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status)
      values ($1,$2,$3,$4,$5,$6,'Grievance',$7,$8)`, [id, member.id, org.id, org.chapter, `C10235-${label}`, `Proof ${label}`, step, status]);
    const { zone, today } = await row("select time_zone as zone, private.local_day(time_zone, now())::text as today from public.member_cases where id = $1", [id]);
    if (dateIn !== null) await c.query("update public.member_cases set deadline = $2::date + $3::integer where id = $1", [id, today, dateIn]);
    if (steward) await c.query("update public.member_cases set steward_user_id = $2, steward_name = 'Proof steward', assigned_at = now() where id = $1", [id, steward.id]);
    for (const [kind, daysIn, stepStatus = "active"] of steps) {
      await c.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by)
        values ($1,$2,$3,$4,$5,(($6::date + $7::integer) + time '12:00') at time zone $8,$9,$10)`,
      [id, world.org.id, world.org.chapter, kind, `Proof ${label} ${kind}`, today, daysIn, zone, stepStatus, world.coordinator.id]);
    }
    return { id, today, member };
  }

  const dueSoon = (user) => as(user, "select days_out, deadline_count::int as deadlines, case_count::int as cases from public.casework_dashboard_deadlines_due_soon() order by days_out");
  const overdue = (user) => as(user, `select kind, deadline_count::int as deadlines, case_count::int as cases,
      pg_catalog.to_char(oldest_due_at at time zone 'UTC', 'YYYY-MM-DD') as oldest from public.casework_dashboard_overdue_deadlines()`);

  const drilldown = (user, bucket, kind = null, after = null) => as(user,
    "select case_id, reference, due_on::text as due_on, deadline_kind from public.casework_dashboard_deadline_cases($1,$2,$3)",
    [bucket, kind, after]);
  beforeEach(async () => {
    await c.query("begin");
    const org = { id: randomUUID(), chapter: `c10235-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98321)", [org.chapter, org.id]);
    await c.query(OPEN_STEWARD_READING_SQL, [[org.id]]);
    world = { org, coordinator: await person(org, "coordinator"), steward: await person(org, "steward") };
  });
  afterEach(async () => { await c.query("rollback"); });

  it("returns the case counted under the persisted procedure kind", async () => {
    const { id } = await kase("procedure", { dateIn: 4, steps: [["procedure", -2]] });
    expect(await overdue(world.coordinator)).toEqual([expect.objectContaining({ kind: "procedure", cases: 1 })]);
    expect(await drilldown(world.coordinator, "overdue", "procedure")).toEqual([
      expect.objectContaining({ case_id: id, deadline_kind: "procedure" }),
    ]);
  });

  it("walks every counted id exactly once over three pages with dates out of id order", async () => {
    const member = await person(world.org, "member");
    const { rows } = await c.query(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,status)
      select ('12350000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, $1, $2, $3, 'C10235-page-' || n, 'Paged case', 'Grievance', 'active'
      from generate_series(1,105) n returning id`, [member.id, world.org.id, world.org.chapter]);
    await c.query(`update public.member_cases set deadline = private.local_day(time_zone, now()) + 1 + (substring(reference from '[0-9]+$')::int % 5)
      where user_id = $1`, [member.id]);
    const first = await drilldown(world.coordinator, "due");
    const second = await drilldown(world.coordinator, "due", null, first[49].case_id);
    const last = await drilldown(world.coordinator, "due", null, second[49].case_id);
    expect([first.length, second.length, last.length]).toEqual([51, 51, 5]);
    expect(first[50]).toEqual(second[0]);
    expect(second[50]).toEqual(last[0]);
    expect(first[4].due_on < first[3].due_on).toBe(true);
    const ids = [...first.slice(0, 50), ...second.slice(0, 50), ...last].map((item) => item.case_id);
    expect(ids).toEqual(rows.map(({ id }) => id).sort());
    expect((await dueSoon(world.coordinator)).reduce((count, bucket) => count + bucket.cases, 0)).toBe(ids.length);
  });

  it("keeps another chapter's eligible case out of a chapter Steward's tile and list", async () => {
    const other = { ...world.org, chapter: `${world.org.chapter}-other` };
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98322)", [other.chapter, other.id]);
    await c.query(OPEN_STEWARD_READING_SQL, [[other.id]]);
    const hereSteward = await person(world.org, "steward", { chapterOnly: true });
    const thereSteward = await person(other, "steward", { chapterOnly: true });
    const here = await kase("own-chapter", { dateIn: 2 });
    const there = await kase("other-chapter", { dateIn: 2, org: other });
    for (const [steward, own] of [[hereSteward, here], [thereSteward, there]]) {
      // Inspect the installed private candidate scope under the same JWT,
      // separately from the added case-detail predicate.
      expect(await as(steward, "select case_id from private.casework_dashboard_open_cases()", [], "postgres")).toEqual([{ case_id: own.id }]);
      expect(await dueSoon(steward)).toEqual([{ days_out: 2, deadlines: 1, cases: 1 }]);
      expect((await drilldown(steward, "due")).map(({ case_id }) => case_id)).toEqual([own.id]);
      expect(await as(steward, "select id from public.member_cases where id = $1", [own.id])).toEqual([{ id: own.id }]);
      expect(await as(steward, "select public.record_member_access_event($1,$2,'viewed_case','case',$3) as event",
        [world.org.id, own.member.id, own.id])).toEqual([{ event: expect.objectContaining({ ok: true }) }]);
    }
  });

  it("does not count or disclose references an advisor-only caller cannot open", async () => {
    const advisor = await person(world.org, "advisor");
    const due = await kase("advisor-due", { dateIn: 2 });
    const past = await kase("advisor-overdue", { dateIn: -2 });
    expect((await drilldown(world.coordinator, "due")).map(({ case_id }) => case_id)).toEqual([due.id]);
    expect((await drilldown(world.coordinator, "overdue")).map(({ case_id }) => case_id)).toEqual([past.id]);
    const scope = await as(advisor, "select case_id from private.casework_dashboard_open_cases()", [], "postgres");
    expect(scope.map(({ case_id }) => case_id).sort()).toEqual([due.id, past.id].sort());
    expect(await as(advisor, "select id from public.member_cases where id = any($1::uuid[])", [[due.id, past.id]])).toEqual([]);
    expect(await dueSoon(advisor)).toEqual([]);
    expect(await overdue(advisor)).toEqual([]);
    expect(await drilldown(advisor, "due")).toEqual([]);
    expect(await drilldown(advisor, "overdue")).toEqual([]);
    const [advisorTiles] = await as(advisor, "select public.casework_dashboard_open_case_tiles() as tiles");
    expect(advisorTiles.tiles).toMatchObject({
      // Ordinary aggregates retain the staff summary scope.
      by_step: [expect.objectContaining({ case_count: 2 })],
      due_soon: [],
      overdue: [],
    });
    const [coordinatorTiles] = await as(world.coordinator, "select public.casework_dashboard_open_case_tiles() as tiles");
    expect(coordinatorTiles.tiles).toMatchObject({
      due_soon: [{ days_out: 2, deadline_count: 1, case_count: 1 }],
      overdue: [expect.objectContaining({ kind: "case", deadline_count: 1, case_count: 1, oldest_due_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })],
    });
  });

  it("counts the active Step 3 case due in six days with no step deadlines (Walk 84, row 94)", async () => {
    const { id } = await kase("date-only", { step: "Step 3", dateIn: 6, steward: world.steward });
    await kase("outside-default-window", { dateIn: 7 });
    await kase("resolved-inside-window", { status: "resolved", dateIn: 2 });
    for (const user of [world.steward, world.coordinator]) {
      expect(await dueSoon(user)).toEqual([{ days_out: 6, deadlines: 1, cases: 1 }]);
      expect(await overdue(user)).toEqual([]);
      expect((await drilldown(user, "due")).map((row) => row.case_id)).toEqual([id]);
    }
  });

  it("counts one deadline per case, the one case_next_deadline selects", async () => {
    await kase("step-first", { dateIn: 10, steps: [["response", 2]] });
    await kase("two-steps", { steps: [["filing", 3], ["hearing", 5]] });
    await kase("date-first", { dateIn: 4, steps: [["appeal", 6]] });
    expect(await dueSoon(world.coordinator)).toEqual([
      { days_out: 2, deadlines: 1, cases: 1 },
      { days_out: 3, deadlines: 1, cases: 1 },
      { days_out: 4, deadlines: 1, cases: 1 },
    ]);
  });

  it("keeps the more overdue civil day even when its stored-zone instant is later", async () => {
    const { id } = await kase("mixed-zone-steps", { steward: world.steward });
    await c.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    await c.query(`insert into public.organization_setting_values(organization_id, setting_key, value)
      values ($1, 'features.governance.group_time_zones', 'true'::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [world.org.id]);
    // Pick two instants between the zones' most recent local day starts.
    // Both are earlier than now, but one is today and the other yesterday.
    const { rows: candidates } = await c.query(`with zones as (
      select zone, private.local_day_start(zone, private.local_day(zone, now())) as day_start
      from unnest(array['Pacific/Honolulu', 'America/New_York']) zone
    ), ranked as (
      select *, row_number() over (order by day_start) as n,
        min(day_start) over () as first_start, max(day_start) over () as last_start
      from zones
    )
    select zone, (first_start + (last_start - first_start) * n / 3)::text as due_at
    from ranked order by n`);
    for (const [n, { zone, due_at }] of candidates.entries()) {
      await c.query("update public.chapters set time_zone = $2 where id = $1", [world.org.chapter, zone]);
      await c.query(`insert into public.casework_deadlines(case_id, organization_id, chapter_id, kind, label, due_at, status, created_by)
        values ($1,$2,$3,$4,$5,$6,'active',$7)`,
      [id, world.org.id, world.org.chapter, n === 0 ? "response" : "hearing", `Step ${n + 1}`, due_at, world.coordinator.id]);
    }
    const { rows: deadlines } = await c.query(`select kind, id, label, status, due_at, time_zone,
      private.local_day(time_zone, due_at)::text as day,
      private.local_day(time_zone, due_at) - private.local_day(time_zone, now()) as days
      from public.casework_deadlines where case_id = $1 order by due_at`, [id]);
    expect(deadlines.map(({ kind, days }) => ({ kind, days }))).toEqual([
      { kind: "response", days: 0 }, { kind: "hearing", days: -1 },
    ]);
    expect(await overdue(world.coordinator)).toEqual([
      { kind: "hearing", deadlines: 1, cases: 1, oldest: deadlines[1].day },
    ]);
    expect(await dueSoon(world.coordinator)).toEqual([]);
    expect(await drilldown(world.steward, "overdue", "hearing")).toEqual([
      { case_id: id, reference: "C10235-mixed-zone-steps", due_on: deadlines[1].day, deadline_kind: "hearing" },
    ]);
    expect(await drilldown(world.steward, "overdue", "response")).toEqual([]);
    expect(await drilldown(world.steward, "overdue", "hearing", id)).toEqual([]);
    const { at } = await row("select now() as at");
    const next = caseNextDeadline(null, deadlines.map((deadline) => ({ ...deadline, due_at: deadline.due_at.toISOString() })), { now: at });
    expect(next).toMatchObject({ kind: "step", label: "Step 2", dueOn: deadlines[1].day, timeZone: deadlines[1].time_zone });
    await c.query(`insert into public.organization_setting_values(organization_id, setting_key, value)
      values ($1, 'features.casework.next_action_queue', 'true'::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [world.org.id]);
    const [{ queue }] = await as(world.steward, "select public.get_case_queue_next_actions('steward', 50) as queue");
    expect(queue.items.find((item) => item.caseId === id && item.kind === "deadline_risk"))
      .toMatchObject({ dueKind: next.kind, dueLabel: next.label, dueDate: next.dueOn, days: -1 });
    const member = await person(world.org, "member");
    await expect(drilldown(member, "overdue", "hearing")).rejects.toMatchObject({ code: "42501" });
  });

  it("counts an overdue case date under 'case' and a missed step before a future date under its own kind", async () => {
    const { today } = await kase("date-past", { dateIn: -3 });
    await kase("missed-step", { dateIn: 4, steps: [["appeal", -2, "missed"]] });
    const oldest = (await row("select ($1::date - 3)::text as d", [today])).d;
    const appealDay = (await row("select ($1::date - 2)::text as d", [today])).d;
    expect(await overdue(world.coordinator)).toEqual([
      { kind: "appeal", deadlines: 1, cases: 1, oldest: appealDay },
      { kind: "case", deadlines: 1, cases: 1, oldest },
    ]);
    expect(await as(world.coordinator, `select oldest_due_on::text as day,
      (oldest_due_at at time zone 'UTC')::time::text as legacy_time
      from public.casework_dashboard_overdue_deadlines() where kind = 'case'`))
      .toEqual([{ day: oldest, legacy_time: "12:00:00" }]);
    // The missed step is that case's next deadline, so its future case date is not due soon.
    expect(await dueSoon(world.coordinator)).toEqual([]);
  });

  it("keeps resolved cases out and shows a chapter steward the same tiles", async () => {
    await kase("resolved", { status: "resolved", dateIn: 1, steps: [["filing", -1]] });
    await kase("active", { dateIn: 6, steps: [["filing", -1]] });
    for (const user of [world.coordinator, world.steward]) {
      expect(await dueSoon(user)).toEqual([]);
      expect((await overdue(user)).map(({ kind, deadlines, cases }) => ({ kind, deadlines, cases })))
        .toEqual([{ kind: "filing", deadlines: 1, cases: 1 }]);
    }
  });

  it("returns the selected step deadline's kind from the helper, and none for the case date", async () => {
    const step = await kase("helper-step", { dateIn: 9, steps: [["hearing", 1]] });
    const own = await kase("helper-own", { dateIn: 1, steps: [["hearing", 9]] });
    const next = async (id) => row(`select n.kind, n.deadline_kind, n.days from public.member_cases m
      cross join lateral private.case_next_deadline(m.id, m.deadline, m.time_zone) n where m.id = $1`, [id]);
    expect(await next(step.id)).toEqual({ kind: "step", deadline_kind: "hearing", days: 1 });
    expect(await next(own.id)).toEqual({ kind: "case", deadline_kind: null, days: 1 });
  });

  it("leaves nothing depending on the helper and keeps its exact ACL (drop and create)", async () => {
    expect((await row(`select pg_catalog.count(*)::int as n from pg_catalog.pg_depend
      where refclassid = 'pg_catalog.pg_proc'::regclass and refobjid = 'private.case_next_deadline(uuid,date,text)'::regprocedure`)).n).toBe(0);
    expect((await row("select proacl::text as acl from pg_catalog.pg_proc where oid = 'private.case_next_deadline(uuid,date,text)'::regprocedure")).acl)
      .toBe("{postgres=X/postgres}");
  });

  it("gives both callers the same result as Main's helper for deadlines in one zone", async () => {
    // Both readers are behind organization switches, and the attention ones are
    // held until a release day; release and turn them on inside this rolled-back
    // transaction.
    await c.query("update public.platform_setting_definitions set release_at = null where key in ('features.attention.guided_portal', 'features.attention.dashboard')");
    for (const key of ["features.casework.next_action_queue", "features.attention.guided_portal", "features.attention.dashboard"]) {
      await c.query(`insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, 'true'::jsonb)
        on conflict (organization_id, setting_key) do update set value = excluded.value`, [world.org.id, key]);
    }
    const ids = [
      (await kase("caller-date", { dateIn: 6, steward: world.steward })).id,
      (await kase("caller-step", { dateIn: 10, steps: [["response", 2]], steward: world.steward })).id,
      (await kase("caller-overdue", { dateIn: -3, steward: world.steward })).id,
      (await kase("caller-missed", { dateIn: 4, steps: [["appeal", -2, "missed"]], steward: world.steward })).id,
    ];
    const reads = async () => ({
      coordinatorNext: (await as(world.coordinator, "select public.get_case_queue_next_actions('coordinator', 50) as v"))[0].v,
      stewardNext: (await as(world.steward, "select public.get_case_queue_next_actions('steward', 50) as v"))[0].v,
      stewardAttention: (await as(world.steward, "select public.get_steward_attention_queue('steward') as v"))[0].v,
    });
    const withThisHelper = await reads();
    // The steward reads carry these cases (assigned to the steward); the
    // coordinator's read is compared whole whatever it holds.
    for (const value of [withThisHelper.stewardNext, withThisHelper.stewardAttention]) {
      expect(ids.some((id) => JSON.stringify(value).includes(id)), JSON.stringify(value).slice(0, 300)).toBe(true);
    }
    // Main's helper, from its own migration text, in a savepoint that is rolled back.
    const start = HELPER_PREDECESSOR.indexOf("create function private.case_next_deadline(");
    const mainHelper = HELPER_PREDECESSOR.slice(start, HELPER_PREDECESSOR.indexOf("$function$;", start) + "$function$;".length);
    await c.query("savepoint main_helper");
    try {
      await c.query("drop function private.case_next_deadline(uuid, date, text)");
      await c.query(mainHelper);
      await c.query("revoke all on function private.case_next_deadline(uuid, date, text) from public, anon, authenticated, service_role");
      expect((await row("select pg_catalog.pg_get_function_result('private.case_next_deadline(uuid,date,text)'::regprocedure) as r")).r)
        .toBe("TABLE(due_on date, days integer, kind text, label text)");
      expect(await reads()).toEqual(withThisHelper);
    } finally {
      await c.query("rollback to savepoint main_helper");
    }
  });

  it("keeps the stored-zone overdue age in Compass when the chapter changes zones", async () => {
    // These two zones are a calendar day apart at every instant.
    await c.query("update public.organizations set time_zone = 'Pacific/Kiritimati' where id = $1", [world.org.id]);
    await c.query("update public.chapters set time_zone = 'Pacific/Kiritimati' where id = $1", [world.org.chapter]);
    await c.query(`update public.platform_setting_definitions set release_at = null
      where key in ('features.ai_assistant.enabled', 'features.ai_assistant.staff_data_answers', 'features.governance.group_time_zones')`);
    for (const key of ["features.ai_assistant.enabled", "features.ai_assistant.staff_data_answers", "features.governance.group_time_zones"]) {
      await c.query(`insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, 'true'::jsonb)
        on conflict (organization_id, setting_key) do update set value = excluded.value`, [world.org.id, key]);
    }
    const { id } = await kase("compass-date", { dateIn: -1 });
    expect((await row("select time_zone from public.member_cases where id = $1", [id])).time_zone).toBe("Pacific/Kiritimati");
    await c.query("update public.chapters set time_zone = 'Pacific/Honolulu' where id = $1", [world.org.chapter]);
    expect(await row(`select deadline = private.local_day(private.record_time_zone($2, $3), now()) as chapter_today
      from public.member_cases where id = $1`, [id, world.org.id, world.org.chapter])).toEqual({ chapter_today: true });
    const [{ v }] = await as(world.coordinator, "select public.get_compass_staff_data_context(array['caseload']) as v");
    expect(v.data.caseload.overdue).toEqual([{ kind: "case", deadlines: 1, cases: 1, oldestDaysOverdue: 1 }]);
  });

  it("keeps the helper private and the tiles' settings and grants", async () => {
    const fn = async (signature) => row(`select p.prosecdef, p.provolatile, p.proconfig, pg_catalog.pg_get_userbyid(p.proowner) as owner,
        pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
        pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
        pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role
      from pg_catalog.pg_proc p where p.oid = $1::regprocedure`, [signature]);
    expect(await fn("private.case_next_deadline(uuid,date,text)")).toEqual({
      prosecdef: true, provolatile: "s", proconfig: ["search_path=\"\""], owner: "postgres", authenticated: false, anon: false, service_role: false,
    });
    expect(await fn("private.casework_dashboard_next_overdue()")).toEqual({
      prosecdef: false, provolatile: "s", proconfig: ["search_path=\"\""], owner: "postgres", authenticated: false, anon: false, service_role: false,
    });
    for (const signature of ["public.casework_dashboard_deadlines_due_soon()", "public.casework_dashboard_overdue_deadlines()", "public.casework_dashboard_deadline_cases(text,text,uuid)"]) {
      expect(await fn(signature), signature).toEqual({
        prosecdef: true, provolatile: "s", proconfig: ["search_path=\"\""], owner: "postgres", authenticated: true, anon: false, service_role: false,
      });
    }
  });
});
