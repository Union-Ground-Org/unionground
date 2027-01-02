// @vitest-environment node
// DEBT-UG-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
// (#14781), stage 1, slice 1 (20261218254000): the Steward desk's workload read
// takes the shared case-graph gate, as #12895 moved the Pulse reads. It still
// freezes its chapter's period rows, serialized by the per-chapter
// workload-report key, and writers still wait for it.
//
// The offline half pins the migration. The live half commits a small fictional
// organization on the owned disposable stack, so independent connections can
// see it, and removes it afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { legacyStewardFixtureWrite } from "./helpers/steward-unit-fixtures.js";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "steward_workload_read_shared_case_graph_admission";
const squash = (text) => text.replace(/\s+/g, " ").trim();

describe("the steward workload read's shared gate migration (#14781)", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that checks every predecessor", () => {
    expect(findMigrationName(STEM)).toBe(`20261218254000_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    for (const signature of [
      "private.lock_case_graph_statement()",
      "private.lock_case_graph_row_keys()",
      "private.workload_calendar(text,text,integer)",
      "public.get_steward_workload_intelligence(integer)",
    ]) expect(sql).toContain(`('${signature}', '`);
  });

  it("moves only the steward read to the shared gate and exempts only its frozen period inserts", () => {
    const read = squash(fnBody(raw, "public.get_steward_workload_intelligence"));
    expect(read).toContain("perform private.lock_case_graph_read();");
    expect(read).not.toContain("private.lock_case_graph(");
    const calendar = squash(fnBody(raw, "private.workload_calendar"));
    expect(calendar).toContain("if not private.lifecycle_read_admitted() then perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]); end if;");
    expect(calendar).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('workload-report:' || p_chapter, 0));");
    for (const gate of ["private.lock_case_graph_statement", "private.lock_case_graph_row_keys"]) {
      const body = squash(fnBody(raw, gate));
      expect(body, gate).toMatch(/tg_op = 'INSERT' and tg_table_name in \([^)]*'workload_report_periods'\)\)\) and private\.lifecycle_read_admitted\(\)/);
    }
    // public.get_workload_stats is not in this file; slices 2 and 3 move it separately.
    expect(sql).not.toContain("get_workload_stats");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const GATE_LOCKS = `select l.mode from pg_catalog.pg_locks l
  where l.pid = pg_catalog.pg_backend_pid() and l.locktype = 'advisory' and l.granted
    and ((l.objsubid = 1 and l.classid = ((pg_catalog.hashtextextended('message-lifecycle-global', 0) >> 32) & 4294967295)::oid
          and l.objid = (pg_catalog.hashtextextended('message-lifecycle-global', 0) & 4294967295)::oid)
      or (l.objsubid = 2 and l.classid = 509 and l.objid = 700))
  order by l.mode`;

live("the steward workload read on the shared gate (#14781)", () => {
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const clients = [];
  const connect = async (label) => { const c = new pg.Client({ connectionString: url(), application_name: `l14781-${label}` }); await c.connect(); clients.push(c); return c; };
  const org = randomUUID();
  const chapter = `workload-gate-${org.slice(0, 8)}`;
  const stewards = [0, 1].map(() => ({ id: randomUUID(), session: randomUUID() }));
  let admin;
  let priorRelease;

  async function asSteward(c, steward) {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: steward.id, session_id: steward.session, aal: "aal2" })]);
    await c.query("set local role authenticated");
    await c.query("set local lock_timeout = '3s'");
  }
  const intelligence = (c) => c.query("select public.get_steward_workload_intelligence(12) as result");
  const periods = async () => (await admin.query("select count(*)::int n from private.workload_report_periods where chapter_id = $1", [chapter])).rows[0].n;

  beforeAll(async () => {
    admin = await connect("admin");
    await admin.query("insert into public.organizations(id,slug,name,time_zone) values ($1,$2,'Fictional Larkspur union','America/New_York')", [org, chapter]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98471)", [chapter, org]);
    for (const steward of stewards) {
      await admin.query("insert into auth.users(id,email) values ($1,$2)", [steward.id, `${steward.id}@example.invalid`]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, steward.id]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [steward.id, chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2 where id=$1", [steward.id, chapter]);
      // A committed steward grant with its unit assignment, the way the other
      // committed concurrency fixtures model it.
      await legacyStewardFixtureWrite(admin, "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'steward',$2)", [org, steward.id]);
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [steward.id, chapter]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), steward.id]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [steward.session, steward.id]);
    }
    // Group time zones released for this organization only, as other proofs
    // release them; the platform definition is put back afterwards.
    priorRelease = (await admin.query("select release_at from public.platform_setting_definitions where key = 'features.governance.group_time_zones'")).rows[0]?.release_at ?? null;
    await admin.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    await admin.query("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.governance.group_time_zones', 'true'::jsonb)", [org]);
  }, 60_000);

  afterAll(async () => {
    try {
      for (const c of clients.filter((c) => c !== admin)) await c.query("rollback").catch(() => {});
      await admin.query("update public.platform_setting_definitions set release_at = $1 where key = 'features.governance.group_time_zones'", [priorRelease]);
      await admin.query("delete from public.organization_setting_values where organization_id = $1", [org]);
      await admin.query("delete from public.chapter_contact_log where chapter_id = $1", [chapter]);
      await admin.query("delete from private.workload_report_periods where chapter_id = $1", [chapter]);
      await admin.query("update public.organizations set status = 'archived' where id = $1", [org]);
      await admin.query("delete from private.dues_financial_identity_selections where organization_id = $1", [org]);
      await admin.query("delete from public.dues_member_subjects where organization_id = $1", [org]);
      await admin.query("delete from auth.users where id = any($1::uuid[])", [stewards.map((s) => s.id)]);
      await admin.query("delete from public.chapters where id = $1", [chapter]);
      await admin.query("delete from public.organizations where id = $1", [org]);
    } finally {
      await Promise.all(clients.map((c) => c.end().catch(() => {})));
    }
  }, 60_000);

  it("reads beside another open reader on the shared gate, freezes its period row, and still holds writers back", async () => {
    const holder = await connect("holder");
    const reader = await connect("reader");
    const writer = await connect("writer");
    // Another read holds the shared gate open, as a Steward desk or Pulse read would.
    await holder.query("begin");
    await holder.query("select private.lock_case_graph_read()");
    expect(await periods()).toBe(0);

    await asSteward(reader, stewards[0]);
    const first = await intelligence(reader);
    expect(first.rows[0].result).toBeTruthy();
    await reader.query("reset role");
    // The read holds only the shared form of both gates: no hidden exclusive gate.
    expect((await reader.query(GATE_LOCKS)).rows.map((row) => row.mode)).toEqual(["ShareLock", "ShareLock"]);
    // Its frozen row is written inside the read.
    expect((await reader.query("select count(*)::int n from private.workload_report_periods where chapter_id = $1", [chapter])).rows[0].n).toBeGreaterThan(0);

    // A writer still waits for the open reads; nothing interleaves.
    await writer.query("begin");
    await writer.query("set local lock_timeout = '300ms'");
    await expect(writer.query("insert into public.chapter_contact_log(organization_id,chapter_id,contact_kind,channel,purpose,summary,occurred_at) values($1,$2,'other','other','Proof','Proof write',now())", [org, chapter]))
      .rejects.toMatchObject({ code: "55P03" });
    await writer.query("rollback");

    await reader.query("commit");
    await holder.query("rollback");
    const frozen = await periods();
    expect(frozen).toBeGreaterThan(0);
    // A later read finds the frozen row and adds none.
    await asSteward(reader, stewards[0]);
    await intelligence(reader);
    await reader.query("commit");
    expect(await periods()).toBe(frozen);
  }, 60_000);

  // The rollback restores the four previous definitions byte for byte, and
  // the migration then applies again; all of it inside a savepoint.
  it("rolls back to the previous four definitions and applies again", async () => {
    const strip = (sql) => sql.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
    const forward = strip(loadMigrationSql(STEM));
    const inverse = strip(readFileSync("supabase/rollback/20261218254000_steward_workload_read_shared_case_graph_admission.sql", "utf8"));
    const signatures = ["private.lock_case_graph_statement()", "private.lock_case_graph_row_keys()",
      "private.workload_calendar(text,text,integer)", "public.get_steward_workload_intelligence(integer)"];
    const digests = async () => (await admin.query("select array_agg(md5(pg_get_functiondef(s::regprocedure)) order by s) d from unnest($1::text[]) s", [signatures])).rows[0].d;
    const predecessors = [...forward.matchAll(/\('([^']+)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]).filter(([s]) => signatures.includes(s));
    expect(predecessors).toHaveLength(4);
    const expectedBefore = [...signatures].sort().map((s) => predecessors.find(([p]) => p === s)[1]);
    await admin.query("begin");
    try {
      // #13551 re-emitted the two gates later, so its rollback comes first.
      const later = readdirSync("supabase/rollback").find((name) => name.endsWith("_pulse_coverage_score_mix_glance.sql"));
      // #15809 replaced one of that migration's functions after it, so it comes off before it.
      const figure = readdirSync("supabase/rollback").find((name) => name.endsWith("_analytics_membership_figure_and_directory_regional_rep_name.sql"));
      await admin.query(strip(readFileSync(`supabase/rollback/${figure}`, "utf8")));
      await admin.query(strip(readFileSync(`supabase/rollback/${later}`, "utf8")));
      const installed = await digests();
      await admin.query(inverse);
      expect(await digests()).toEqual(expectedBefore);
      await admin.query(forward);
      expect(await digests()).toEqual(installed);
    } finally {
      await admin.query("rollback");
    }
  }, 60_000);

  it("serializes two stewards' first freeze of the same chapter on its own key, without 55P03, into one row", async () => {
    await admin.query("delete from private.workload_report_periods where chapter_id = $1", [chapter]);
    const a = await connect("steward-a");
    const b = await connect("steward-b");
    await asSteward(a, stewards[0]);
    await asSteward(b, stewards[1]);
    await intelligence(a);
    // B reaches the chapter's workload-report key while A still holds it, and waits.
    let bDone = false;
    const bRead = intelligence(b).then((result) => { bDone = true; return result; });
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    expect(bDone).toBe(false);
    await a.query("commit");
    const second = await bRead;
    expect(second.rows[0].result).toBeTruthy();
    await b.query("commit");
    const rows = (await admin.query("select cadence, end_on, phase from private.workload_report_periods where chapter_id = $1 order by cadence, end_on", [chapter])).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((row) => `${row.cadence}:${row.end_on}`)).size).toBe(rows.length);
  }, 60_000);

  // #15058: the reads above freeze only the first gap row. Here a
  // gap row three weeks back makes the read freeze each completed week after
  // it through the calendar loop (workload_period_figure and a 'regular'
  // insert), still beside an open reader on the shared gate.
  it("freezes completed weeks through the calendar loop beside an open reader", async () => {
    await admin.query("delete from private.workload_report_periods where chapter_id = $1", [chapter]);
    await admin.query(`insert into private.workload_report_periods
      select $1, $2, 'week', w, null, private.local_day_start('America/New_York', w), 'America/New_York', 'gap', w, 25, '{}'::jsonb
      from (select (pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York'))::date - 21 as w) seed`, [org, chapter]);
    const holder = await connect("loop-holder");
    const reader = await connect("loop-reader");
    await holder.query("begin");
    await holder.query("select private.lock_case_graph_read()");
    await asSteward(reader, stewards[0]);
    await intelligence(reader);
    await reader.query("reset role");
    expect((await reader.query(GATE_LOCKS)).rows.map((row) => row.mode)).toEqual(["ShareLock", "ShareLock"]);
    await reader.query("commit");
    await holder.query("rollback");
    const phases = (await admin.query("select phase from private.workload_report_periods where chapter_id = $1 and cadence = 'week' order by end_on", [chapter])).rows.map((row) => row.phase);
    expect(phases).toEqual(["gap", "regular", "regular", "regular"]);
  }, 60_000);
});
