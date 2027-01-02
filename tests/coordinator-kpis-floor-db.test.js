// @vitest-environment node
// BUG-UNIONGROUND-COORDINATOR-DESK-HEADER-SHOWS-COUNTS-UNDER-THE-FLOOR-20261210
// (#13913): on a disposable migrated database, get_coordinator_kpis releases
// open, due-this-week, in-arbitration and resolved counts only at or above the
// organization's small-group floor (null under it, zero included, never 0),
// releases the resolution rate only when both of its counts are released,
// names the floor it used, and leaves byStep and byArticle as they were.
//
// Every fixture is fictional and lives in one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const FLOOR_KEY = "limits.analytics.anonymity_floor";

live("coordinator KPI counts under the small-group floor (#13913)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);

  async function kpis(person = w.coordinator, { aal = "aal2" } = {}) {
    await q("savepoint kpi_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", session_id: w.sessions[person], aal })]);
      await q("set local role authenticated");
      return { data: (await q("select public.get_coordinator_kpis() data")).rows[0].data };
    } catch (error) {
      return { code: error.code };
    } finally {
      await q("rollback to savepoint kpi_call");
      await q("release savepoint kpi_call");
    }
  }

  async function people(count) {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q("insert into auth.users(id, email) select u, u::text || '@kpi-floor.invalid' from unnest($1::uuid[]) u", [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional floor member', language = 'en' where id = any($1::uuid[])", [ids, w.chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status) select $2, u, 'active' from unnest($1::uuid[]) u", [ids, w.org]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) select u, $2, 'active' from unnest($1::uuid[]) u", [ids, w.chapter]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'KPI floor proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }

  // count cases owned by the members, handled by the coordinator; a due case
  // falls tomorrow in its own zone, an arbitration case is at arbitration.
  async function cases(count, { status = "active", step = "Step 1", due = false, articles = "" } = {}) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await q(`insert into public.member_cases(id, user_id, organization_id, chapter_id, reference, title, case_type, articles, step, status, coordinator_user_id)
      select c, ($2::uuid[])[1 + ((n - 1) % array_length($2::uuid[], 1))::integer], $3, $4, 'KF-' || left(c::text, 8), 'Fictional overtime grievance', 'other', $5, $6, $7, $8
      from unnest($1::uuid[]) with ordinality as x(c, n)`, [ids, w.owners, w.org, w.chapter, articles, step, status, w.coordinator]);
    if (due) await q("update public.member_cases set deadline = private.local_day(time_zone, now()) + 1 where id = any($1::uuid[])", [ids]);
    return ids;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "coordinator-kpis-floor-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w = { org: randomUUID(), sessions: {} };
    w.chapter = `kf-${w.org}`;
    await q("insert into public.organizations(id, slug, name, kind) values ($1::uuid, $1::text, 'Fictional Birch Local', 'union')", [w.org]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Birch chapter', $1, $2, 913901)", [w.chapter, w.org]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    [w.coordinator, ...w.owners] = await people(6);
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, 'coordinator', $2)", [w.coordinator, w.chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, 'coordinator', $2)", [w.coordinator, w.chapter]);
    // 7 open (3 due this week, 2 at arbitration) and 30 resolved.
    await cases(2, { due: true, articles: "Article 7" });
    await cases(1, { due: true, step: "Step 2" });
    await cases(2, { step: "Arbitration" });
    await cases(2, { step: "Step 2" });
    await cases(30, { status: "resolved" });
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("hides the small counts and the rate, shows the large one and names the floor", async () => {
    const { data, code } = await kpis();
    expect(code).toBeUndefined();
    expect(data).toMatchObject({ openCases: null, dueThisWeek: null, inArbitration: null, resolved: 30, resolutionRate: null, floor: 25 });
    // byStep and byArticle are untouched: they still list every group.
    expect(data.byStep).toEqual([
      { step: "Arbitration", count: 2 }, { step: "Step 1", count: 2 }, { step: "Step 2", count: 3 },
    ].sort((a, b) => b.count - a.count || a.step.localeCompare(b.step)));
    expect(data.byArticle).toEqual([{ articles: "Article 7", count: 2 }]);
  });

  it("hides 30 under a configured floor of 40, and zero is hidden too", async () => {
    await q("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, '40'::jsonb)", [w.org, FLOOR_KEY]);
    const { data } = await kpis();
    expect(data).toMatchObject({ openCases: null, dueThisWeek: null, inArbitration: null, resolved: null, resolutionRate: null, floor: 40 });
    await q("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, '25'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [w.org, FLOOR_KEY]);
    await q("update public.member_cases set step = 'Step 1' where organization_id = $1 and step = 'Arbitration'", [w.org]);
    expect((await kpis()).data.inArbitration).toBeNull();
  });

  it("releases counts at the floor and the rate once both of its counts are released", async () => {
    await cases(19, { step: "Step 3" });
    const { data } = await kpis();
    // 26 open, 30 resolved: both released, so the rate is too.
    expect(data).toMatchObject({ openCases: 26, resolved: 30, resolutionRate: Math.round((100 * 30) / 56), dueThisWeek: null, inArbitration: null, floor: 25 });
  });

  it("keeps the role and two-step refusals", async () => {
    expect((await kpis(w.owners[0])).code).toBe("42501");
    expect((await kpis(w.coordinator, { aal: "aal1" })).code).toBe("42501");
  });
});
