// @vitest-environment node
// An earlier access fix
// (#13932): on a disposable migrated database,
//  (1) get_coordinator_kpis hands each count's case ids to the partition-D
//      guard in the partition the Coordinator desk trends key the same figure
//      counted now by, so once 26 open cases were shown, 27 is withheld by the
//      KPI read and by the trend read alike, in either order; a change of the
//      floor or more is released; resolved, every resolved case, keeps its own
//      partition (desk-coordinator-resolved-now);
//  (2) get_compass_staff_data_context names every recorded outcome and
//      withholds one under the floor (null, never 1 or 0), naming the floor.
//
// Reads here keep their privacy state (no rollback between reads), as two
// page loads would. Every fixture is fictional and lives in one transaction
// per test that is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, latestFnBody } from "./helpers/migration.js";

const SLUG = "coordinator_kpis_change_guard";

describe("the coordinator KPI change guard migration (#13932)", () => {
  it("applies after the desk trends and the KPI floor it builds on", () => {
    const name = findMigrationName(SLUG);
    expect(name > "20261211041500_staff_desk_trends.sql").toBe(true);
    expect(name > "20261211050000_coordinator_kpis_floor.sql").toBe(true);
  });

  it("guards every count in the trends' partition family and floors the outcome tally", () => {
    const kpis = latestFnBody("public.get_coordinator_kpis");
    for (const figure of ["openCases", "dueThisWeek", "inArbitration", "resolved"]) {
      expect(kpis).toContain(`'desk-coordinator-${figure}-' || week_key`);
    }
    expect(kpis).toContain("perform private.lock_case_graph_read();");
    expect(kpis).not.toMatch(/\bSTABLE\b/);
    expect(latestFnBody("private.pulse_release_safe")).toContain("|desk-coordinator-resolved-now|");
    const compass = latestFnBody("public.get_compass_staff_data_context");
    expect(compass).toContain("case when coalesce(counted.total, 0) < floor_size then null else coalesce(counted.total, 0) end");
    expect(compass).toContain("array['upheld', 'settled', 'withdrawn', 'denied', 'other']");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("coordinator counts released through the partition-D guard (#13932)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);

  // One read as `person`, keeping whatever privacy state it wrote.
  async function read(sql, person = w.coordinator) {
    await q("savepoint guard_read");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", session_id: w.sessions[person], aal: "aal2" })]);
      await q("set local role authenticated");
      const data = (await q(sql)).rows[0].data;
      await q("reset role");
      await q("release savepoint guard_read");
      return data;
    } catch (error) {
      await q("rollback to savepoint guard_read");
      await q("release savepoint guard_read");
      throw error;
    }
  }
  const kpis = () => read("select public.get_coordinator_kpis() data");
  const trends = async () => {
    const data = await read("select public.get_coordinator_desk_trends('week') data");
    const now = (figure) => ({
      value: data.figures[figure].history.at(-1),
      reason: data.figures[figure].reasons.at(-1),
    });
    return { openCases: now("openCases"), resolved: now("resolved") };
  };
  const outcomes = () => read("select public.get_compass_staff_data_context(array['outcomes']) data").then((data) => data.data.outcomes);

  async function people(count) {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q("insert into auth.users(id, email) select u, u::text || '@kpi-guard.invalid' from unnest($1::uuid[]) u", [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional guard member', language = 'en' where id = any($1::uuid[])", [ids, w.chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status) select $2, u, 'active' from unnest($1::uuid[]) u", [ids, w.org]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) select u, $2, 'active' from unnest($1::uuid[]) u", [ids, w.chapter]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'KPI guard proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }

  async function cases(count, { status = "active" } = {}) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await q(`insert into public.member_cases(id, user_id, organization_id, chapter_id, reference, title, case_type, articles, step, status, coordinator_user_id)
      select c, ($2::uuid[])[1 + ((n - 1) % array_length($2::uuid[], 1))::integer], $3, $4, 'KG-' || left(c::text, 8), 'Fictional overtime grievance', 'other', '', 'Step 1', $5, $6
      from unnest($1::uuid[]) with ordinality as x(c, n)`, [ids, w.owners, w.org, w.chapter, status, w.coordinator]);
    return ids;
  }

  async function recordOutcomes(caseIds, outcome) {
    await q(`insert into public.member_case_outcomes(case_id, user_id, outcome, summary, recorded_by)
      select c.id, c.user_id, $2, 'Fictional outcome', $3 from public.member_cases c where c.id = any($1::uuid[])`, [caseIds, outcome, w.coordinator]);
  }

  async function partitions() {
    return (await q("select scope from private.pulse_release_partitions where organization_id = $1 order by scope", [w.org])).rows.map((row) => row.scope);
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "coordinator-kpis-change-guard-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w = { org: randomUUID(), sessions: {} };
    w.chapter = `kg-${w.org}`;
    await q("insert into public.organizations(id, slug, name, kind) values ($1::uuid, $1::text, 'Fictional Alder Local', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Alder chapter', $1, $2, 913932)", [w.chapter, w.org]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    for (const key of ["features.ai_assistant.enabled", "features.ai_assistant.staff_data_answers"]) {
      await q("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [w.org, key]);
    }
    [w.coordinator, ...w.owners] = await people(6);
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'coordinator', $2)", [w.coordinator, w.chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'coordinator', $2)", [w.coordinator, w.chapter]);
    w.open = await cases(26);
    w.resolved = await cases(30, { status: "resolved" });
    w.monday = (await q("select pg_catalog.date_trunc('week', private.local_day(private.group_time_zone($1, $2), now())::timestamp)::date::text d", [w.org, w.chapter])).rows[0].d;
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("withholds 27 open cases in the KPI read and the trend read once 26 were shown", async () => {
    expect(await kpis()).toMatchObject({ openCases: 26, resolved: 30, resolutionRate: Math.round((100 * 30) / 56), floor: 25 });
    expect((await trends()).openCases).toEqual({ value: 26, reason: null });
    await cases(1);
    const after = await kpis();
    expect(after).toMatchObject({ openCases: null, resolved: 30, resolutionRate: null });
    expect((await trends()).openCases).toEqual({ value: null, reason: "small_group" });
    // The two reads share one partition per figure for this week.
    expect(await partitions()).toEqual(expect.arrayContaining([
      `desk-coordinator-openCases-now:${w.monday}`, `desk-coordinator-resolved-now:${w.monday}`,
    ]));
    expect((await partitions()).filter((scope) => scope.startsWith("desk-coordinator-openCases-"))).toEqual([`desk-coordinator-openCases-now:${w.monday}`]);
  });

  it("withholds the change in the KPI read when the trend read showed 26 first", async () => {
    expect((await trends()).openCases).toEqual({ value: 26, reason: null });
    await cases(1);
    expect((await kpis()).openCases).toBeNull();
  });

  it("releases a change of the floor or more", async () => {
    expect((await kpis()).openCases).toBe(26);
    await cases(25);
    expect((await kpis()).openCases).toBe(51);
    expect((await trends()).openCases).toEqual({ value: 51, reason: null });
  });

  it("withholds both counts one resolution moves, and resolved keeps its own partition", async () => {
    expect(await kpis()).toMatchObject({ openCases: 26, resolved: 30 });
    await q("update public.member_cases set status = 'resolved' where id = $1", [w.open[0]]);
    expect(await kpis()).toMatchObject({ openCases: null, resolved: null, resolutionRate: null });
    // The trends' resolved counts cases resolved in a period, a different set:
    // the KPI read never writes its partitions.
    const scopes = await partitions();
    expect(scopes).toContain(`desk-coordinator-resolved-now:${w.monday}`);
    expect(scopes.some((scope) => /^desk-coordinator-resolved-(week|month|year):/.test(scope))).toBe(false);
  });

  it("names every recorded outcome and withholds one under the floor in Compass", async () => {
    await recordOutcomes([w.resolved[0]], "settled");
    const few = await outcomes();
    expect(few.byOutcome).toEqual({ upheld: null, settled: null, withdrawn: null, denied: null, other: null });
    expect(few.floor).toBe(25);
    await recordOutcomes(w.resolved.slice(1, 26), "upheld");
    const more = await outcomes();
    expect(more.byOutcome).toEqual({ upheld: 25, settled: null, withdrawn: null, denied: null, other: null });
    // The counts passed through from the KPI read keep its guard.
    expect(more).toMatchObject({ openCases: 26, resolved: 30 });
  });
});
