// @vitest-environment node
// DEBT-UNIONGROUND-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
// (#14781), stage 1, slices 2 and 3: the dues assessment preview and the
// quarterly workload read take the shared case-graph gate.
//
// The offline half pins the migration against the latest predecessor bodies.
// The live half commits a small fictional organization on the owned
// disposable stack, so independent connections can see it, and removes it
// afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "quarterly_workload_and_dues_preview_reads_shared_case_graph_admission";
const STAMP = "20261218269000";
const PREVIEW = "public.preview_dues_assessment_batch";
const STATS = "public.get_workload_stats";
const MONEY = "private.money_currency_require";
const squash = (text) => text.replace(/\s+/g, " ").trim();

describe("the dues preview and quarterly workload shared gate migration (#14781)", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that checks every predecessor", () => {
    expect(findMigrationName(STEM)).toBe(`${STAMP}_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    expect(sql).toContain("('public.preview_dues_assessment_batch(text,text,text,text,integer,date,text,text)', 'd45b3d66da79c476fcb68a87624055e5')");
    expect(sql).toContain("('public.get_workload_stats()', '3b357009fe398601bb6fcb381671890d')");
    expect(sql).toContain("('private.money_currency_require(uuid,text)', '8ef74951265940ad3d4000f154938012')");
    expect(sql).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });

  it("changes only the gate line of each body, from its latest predecessor", () => {
    const money = "  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);";
    const predecessors = [
      [PREVIEW, "20261202151000_money_writes_name_their_currency", money, "  perform private.lock_case_graph_read();"],
      [STATS, "20261216120400_task_history_and_service_updates_part4", "  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);", "  perform private.lock_case_graph_read();"],
      // Every money write still enters exclusive; only an admitted read keeps the shared gate.
      [MONEY, "20261202151000_money_writes_name_their_currency", money, `  if not private.lifecycle_read_admitted() then\n  ${money}\n  end if;`],
    ];
    for (const [name, file, gate, replacement] of predecessors) {
      // Compare the dollar-quoted bodies: the two files spell the header differently.
      const dollarBody = (text) => /\$([a-z_]*)\$([\s\S]*)\$\1\$/i.exec(text)[2];
      const before = dollarBody(fnBody(loadMigrationSql(file), name));
      const after = dollarBody(fnBody(raw, name));
      expect(before, name).toContain(gate);
      expect(squash(stripComments(after)), name).toBe(squash(stripComments(before.replace(gate, replacement))));
    }
    // The gate triggers and the calendar keep their slice-1 definitions.
    for (const untouched of ["lock_case_graph_statement", "lock_case_graph_row_keys", "workload_calendar"]) {
      expect(sql).not.toMatch(new RegExp(`create or replace function private\\.${untouched}\\(`, "i"));
    }
  });

  it("ships a rollback that restores the three predecessors only from this migration's definitions", () => {
    const rollback = readFileSync(`supabase/rollback/${STAMP}_${STEM}.sql`, "utf8");
    expect(rollback).toContain(`-- Rollback for supabase/migrations/${STAMP}_${STEM}.sql`);
    expect(squash(fnBody(rollback, PREVIEW))).toContain("perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);");
    expect(squash(fnBody(rollback, STATS))).toContain("perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);");
    expect(squash(fnBody(rollback, MONEY))).toContain("begin perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);");
    expect(rollback.match(/raise exception 'unexpected definition: /g)).toHaveLength(3);
  });

  it("ends both shared-gate rollbacks with the forward migrations' lifecycle review check (#15109)", () => {
    for (const file of [`supabase/rollback/${STAMP}_${STEM}.sql`, "supabase/rollback/20261218254000_steward_workload_read_shared_case_graph_admission.sql"]) {
      const text = squash(stripComments(readFileSync(file, "utf8")));
      const check = text.indexOf("if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then raise exception 'account lifecycle trigger review is incomplete: %'");
      expect(check, file).toBeGreaterThan(text.indexOf("update private.account_lifecycle_trigger_review"));
      expect(text.indexOf("notify pgrst, 'reload schema';"), file).toBeGreaterThan(check);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const GATE_LOCKS = `select l.mode from pg_catalog.pg_locks l
  where l.pid = pg_catalog.pg_backend_pid() and l.locktype = 'advisory' and l.granted
    and ((l.objsubid = 1 and l.classid = ((pg_catalog.hashtextextended('message-lifecycle-global', 0) >> 32) & 4294967295)::oid
          and l.objid = (pg_catalog.hashtextextended('message-lifecycle-global', 0) & 4294967295)::oid)
      or (l.objsubid = 2 and l.classid = 509 and l.objid = 700))
  order by l.mode`;

live("the dues preview and quarterly workload read on the shared gate (#14781)", () => {
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const clients = [];
  const connect = async (label) => { const c = new pg.Client({ connectionString: url(), application_name: `l14781s23-${label}` }); await c.connect(); clients.push(c); return c; };
  const org = randomUUID();
  const chapter = `shared-reads-${org.slice(0, 8)}`;
  const adminUser = { id: randomUUID(), session: randomUUID() };
  let setup;
  let priorRelease;

  async function asAdmin(c) {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: adminUser.id, session_id: adminUser.session, aal: "aal2" })]);
    await c.query("set local role authenticated");
    await c.query("set local lock_timeout = '3s'");
  }
  const quarters = async () => (await setup.query(
    "select phase from private.workload_report_periods where chapter_id = $1 and cadence = 'quarter' order by end_on", [chapter])).rows.map((row) => row.phase);

  // Every read below runs while another reader holds the shared gate open,
  // as a Steward desk or Pulse read would. A hidden exclusive gate in the
  // read's call graph would be an upgrade and fail with 40001 or 55P03.
  async function besideOpenReader(read) {
    const holder = await connect("holder");
    const reader = await connect("reader");
    const writer = await connect("writer");
    try {
      await holder.query("begin");
      await holder.query("select private.lock_case_graph_read()");
      await asAdmin(reader);
      const result = await read(reader);
      await reader.query("reset role");
      const modes = (await reader.query(GATE_LOCKS)).rows.map((row) => row.mode);
      // A writer still waits for the open reads; nothing interleaves.
      await writer.query("begin");
      await writer.query("set local lock_timeout = '300ms'");
      const blocked = await writer.query("insert into public.chapter_contact_log(organization_id,chapter_id,contact_kind,channel,purpose,summary,occurred_at) values($1,$2,'other','other','Proof','Proof write',now())", [org, chapter])
        .then(() => null, (error) => error.code);
      await writer.query("rollback");
      await reader.query("commit");
      return { result, modes, blocked };
    } finally {
      // A failed read must not leave its locks for the next test.
      for (const c of [writer, reader, holder]) await c.query("rollback").catch(() => {});
    }
  }

  beforeAll(async () => {
    setup = await connect("setup");
    await setup.query("insert into auth.users(id,email) values ($1,$2)", [adminUser.id, `${adminUser.id}@example.invalid`]);
    await setup.query("insert into public.organizations(id,slug,name,time_zone,created_by) values ($1,$2,'Fictional Juniper union','America/New_York',$3)", [org, chapter, adminUser.id]);
    await setup.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98473)", [chapter, org]);
    await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, adminUser.id]);
    await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [adminUser.id, chapter]);
    await setup.query("update public.member_profiles set chapter_id=$2 where id=$1", [adminUser.id, chapter]);
    await setup.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, adminUser.id]);
    await setup.query("insert into private.dues_financial_identity_selections(organization_id,user_id,selected_hat,selected_by) values ($1,$2,'admin',$2) on conflict (organization_id,user_id) do update set selected_hat='admin'", [org, adminUser.id]);
    await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), adminUser.id]);
    await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [adminUser.session, adminUser.id]);
    priorRelease = (await setup.query("select release_at from public.platform_setting_definitions where key = 'features.governance.group_time_zones'")).rows[0]?.release_at ?? null;
    await setup.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    await setup.query("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.governance.group_time_zones', 'true'::jsonb)", [org]);
  }, 60_000);

  afterAll(async () => {
    try {
      for (const c of clients.filter((c) => c !== setup)) await c.query("rollback").catch(() => {});
      await setup.query("update public.platform_setting_definitions set release_at = $1 where key = 'features.governance.group_time_zones'", [priorRelease]);
      await setup.query("delete from public.organization_setting_values where organization_id = $1", [org]);
      await setup.query("delete from private.workload_report_periods where chapter_id = $1", [chapter]);
      await setup.query("update public.organizations set status = 'archived' where id = $1", [org]);
      await setup.query("delete from private.dues_financial_identity_selections where organization_id = $1", [org]);
      await setup.query("delete from public.dues_member_subjects where organization_id = $1", [org]);
      await setup.query("delete from auth.users where id = $1", [adminUser.id]);
      await setup.query("delete from public.chapters where id = $1", [chapter]);
      await setup.query("delete from public.organizations where id = $1", [org]);
    } finally {
      await Promise.all(clients.map((c) => c.end().catch(() => {})));
    }
  }, 60_000);

  it("previews a dues assessment beside an open reader, on the shared gate only (slice 2)", async () => {
    const { result, modes, blocked } = await besideOpenReader((c) => c.query(
      "select public.preview_dues_assessment_batch('Proof dues', null, 'organization', null, 1200, current_date + 30, 'admin', null) as preview"));
    expect(result.rows[0].preview).toMatchObject({ eligibleCount: 1, excludedCount: 0, totalCents: 1200 });
    expect(result.rows[0].preview.fingerprint).toEqual(expect.any(String));
    expect(modes).toEqual(["ShareLock", "ShareLock"]);
    expect(blocked).toBe("55P03");
  }, 60_000);

  it("freezes completed quarters beside an open reader, through the calendar loop, on the shared gate only (slice 3)", async () => {
    // A gap row two quarters back, so the read freezes each completed quarter
    // after it with a real loop insert, not only the first gap row.
    await setup.query(`insert into private.workload_report_periods
      select $1, $2, 'quarter', q, null, private.local_day_start('America/New_York', q), 'America/New_York', 'gap', q, 25, '{}'::jsonb
      from (select (pg_catalog.date_trunc('quarter', pg_catalog.now() at time zone 'America/New_York') - interval '6 months')::date as q) seed`, [org, chapter]);
    const { result, modes, blocked } = await besideOpenReader((c) => c.query("select public.get_workload_stats() as stats"));
    expect(result.rows[0].stats).toBeTruthy();
    expect(modes).toEqual(["ShareLock", "ShareLock"]);
    expect(blocked).toBe("55P03");
    const frozen = await quarters();
    expect(frozen).toEqual(["gap", "regular", "regular"]);
    // A later read finds the frozen rows and adds none.
    const again = await connect("again");
    await asAdmin(again);
    await again.query("select public.get_workload_stats()");
    await again.query("commit");
    expect(await quarters()).toEqual(frozen);
  }, 60_000);

  // The rollback restores the three previous definitions byte for byte, and
  // the migration then applies again; all of it inside one rolled-back transaction.
  it("rolls back to the previous three definitions and applies again", async () => {
    const strip = (text) => text.replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
    const forward = strip(loadMigrationSql(STEM));
    const inverse = strip(readFileSync("supabase/rollback/20261218269000_quarterly_workload_and_dues_preview_reads_shared_case_graph_admission.sql", "utf8"));
    const signatures = ["private.money_currency_require(uuid,text)", "public.get_workload_stats()",
      "public.preview_dues_assessment_batch(text,text,text,text,integer,date,text,text)"];
    const digests = async () => (await setup.query("select array_agg(md5(pg_get_functiondef(s::regprocedure)) order by s) d from unnest($1::text[]) s", [signatures])).rows[0].d;
    const predecessors = [...forward.matchAll(/\('([^']+)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]).filter(([sig]) => signatures.includes(sig));
    expect(predecessors).toHaveLength(3);
    const expectedBefore = [...signatures].sort().map((sig) => predecessors.find(([p]) => p === sig)[1]);
    await setup.query("begin");
    try {
      const installed = await digests();
      await setup.query(inverse);
      expect(await digests()).toEqual(expectedBefore);
      await setup.query(forward);
      expect(await digests()).toEqual(installed);
    } finally {
      await setup.query("rollback");
    }
  }, 60_000);
});
