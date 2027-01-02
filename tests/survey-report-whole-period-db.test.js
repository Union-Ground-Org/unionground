// @vitest-environment node
// #13784: allowed date ranges must never expose different response cohorts.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const migration = readFileSync(new URL("../supabase/migrations/20261210150000_survey_report_whole_survey_period.sql", import.meta.url), "utf8");
const predecessor = readFileSync(new URL("../supabase/migrations/20261210113600_survey_report_counts_checkbox_reasons.sql", import.meta.url), "utf8");
const refusal = { code: "22023", message: "survey report requires whole survey" };

describe("fixed survey reporting period migration", () => {
  it("replaces only the two readers, pins their predecessors and changes no data or grants", () => {
    expect(migration).toMatch(/\nbegin;\n/);
    expect(migration.trimEnd()).toMatch(/\ncommit;$/);
    expect(migration).not.toMatch(/^\s*(update|insert into|delete from|alter table|create policy|grant|revoke)\b/im);
    expect([...migration.matchAll(/CREATE OR REPLACE FUNCTION ([^(]+)/g)].map((item) => item[1]))
      .toEqual(["public.get_organization_survey_report", "public.get_organization_survey_report_window"]);
    expect(migration.match(/pg_catalog.md5\(prosrc\)/g)).toHaveLength(2);
  });
});

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
live("whole-survey reporting period on an owned disposable database", () => {
  let db, org, chapter, admin, survey, reasons, single;
  const sessions = new Map();
  const respondents = [];
  const sessionIds = [];
  const OPTIONS = ["Pay & Benefits", "Workload / Caseload", "Return-to-Office Policy", "Other"];

  async function as(user, sql, values = []) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role");
      await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint request");
      if (error.code === "42703" || error.code === "42883") throw error;
      return { code: error.code, message: error.message };
    }
  }
  const answer = (session, question, value) => db.query(
    "insert into public.organization_survey_answers(organization_id,session_id,question_id,value) values ($1,$2,$3,$4::jsonb)",
    [org, session, question, JSON.stringify(value)],
  );
  const report = (user) => as(user, "select public.get_organization_survey_report($1) v", [survey]);
  const windowed = (user = admin, from = null, to = null) => as(user, "select public.get_organization_survey_report_window($1,$2,$3) v", [survey, from, to]);
  const reasonsOf = (payload) => payload.questions.find((item) => item.id === reasons);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "survey-period-rollback-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    org = randomUUID(); chapter = `survey-period-${org.slice(0, 8)}`; survey = randomUUID(); reasons = randomUUID(); single = randomUUID();
    const users = Array.from({ length: 83 }, () => randomUUID());
    [admin] = users;
    respondents.push(...users.slice(1));
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await db.query("insert into public.organizations(id,slug,name) values ($1,$2,'Survey reasons proof')", [org, chapter]);
    await db.query("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Survey reasons chapter',$1,180712,$2)", [chapter, org]);
    await db.query("update public.member_profiles set chapter_id=$2 where id = any($1::uuid[])", [users, chapter]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, chapter]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, admin]);
    const session = randomUUID(); sessions.set(admin, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, admin]);
    await db.query("insert into public.organization_surveys(id,organization_id,chapter_id,title,status,privacy_min_responses,created_by) values ($1,$2,$3,'Survey reasons proof','closed',3,$4)", [survey, org, chapter, admin]);
    await db.query(`insert into public.organization_survey_questions(id,organization_id,survey_id,sort_index,question_type,label,options,max_selections)
      values ($1,$3,$4,0,'checkbox','Why leave?',$5::jsonb,3), ($2,$3,$4,1,'radio','Stay a year?','["yes","no"]'::jsonb,null)`,
    [reasons, single, org, survey, JSON.stringify(OPTIONS)]);
    // Disjoint days have 26, 26, 2, 26 and 2 submitted responses.
    // Partial nested ranges [day 2, day 3] and [day 2] differ by two,
    // while both contain >=25 AND leave >=25 outside. Whole vs days 1-4
    // also differs by two. Every answer uses the same option for clarity.
    for (const [index, user] of respondents.entries()) {
      const day = index < 26 ? 1 : index < 52 ? 2 : index < 54 ? 3 : index < 80 ? 4 : 5;
      const { rows: [{ id }] } = await db.query(
        `insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status,submitted_at)
         values ($1,$2,$3,'submitted',$4) returning id`,
        [org, survey, user, `2026-01-0${day}T12:00:00Z`],
      );
      sessionIds.push(id);
      await answer(id, reasons, [OPTIONS[0]]);
      await answer(id, single, "yes");
    }
    // A draft session's picks never count.
    const { rows: [{ id: draft }] } = await db.query(
      "insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status) values ($1,$2,$3,'in_progress') returning id",
      [org, survey, admin],
    );
    await answer(draft, reasons, [OPTIONS[2]]);
    if (process.env.SURVEY_WINDOW_PROOF_PREDECESSOR === "1") {
      await db.query(predecessor.slice(predecessor.indexOf("CREATE OR REPLACE FUNCTION"), predecessor.lastIndexOf("commit;")));
    }
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("reset role"); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback").catch(() => {}); await db.end(); } });


  const day2 = "2026-01-02T00:00:00Z";
  const end2 = "2026-01-02T23:59:59.999999Z";
  const end3 = "2026-01-03T23:59:59.999999Z";
  const end4 = "2026-01-04T23:59:59.999999Z";
  const counts = (value) => [value.responseCount, value.questions.find((q) => q.id === single).distribution[0].count, reasonsOf(value).distribution[0].count];

  it("reproduces both subtraction attacks and a legitimate control on the exact predecessor", async () => {
    // Installing only function definitions inside this scenario is reversible;
    // this proves the trigger at the public RPC, on the same fixture and role.
    const definitions = predecessor.slice(predecessor.indexOf("CREATE OR REPLACE FUNCTION"), predecessor.lastIndexOf("commit;"));
    await db.query(definitions);
    const large = await windowed(admin, day2, end3);
    const small = await windowed(admin, day2, end2);
    const whole = await report(admin);
    const nearWhole = await windowed(admin, null, end4);
    expect(large.code).toBe(""); expect(small.code).toBe("");
    expect(counts(large.value)).toEqual([28, 28, 28]);
    expect(counts(small.value)).toEqual([26, 26, 26]);
    expect(counts(large.value).map((n, i) => n - counts(small.value)[i])).toEqual([2, 2, 2]);
    expect(counts(whole.value)).toEqual([82, 82, 82]);
    expect(counts(whole.value).map((n, i) => n - counts(nearWhole.value)[i])).toEqual([2, 2, 2]);
  });

  it("refuses both partial nested ranges even though each has a large complement", async () => {
    expect(await windowed(admin, day2, end3)).toEqual(refusal);
    expect(await windowed(admin, day2, end2)).toEqual(refusal);
  });

  it("refuses a near-whole range before returning any count; the whole period still works", async () => {
    expect(await windowed(admin, null, end4)).toEqual(refusal);
    const whole = await report(admin);
    expect(whole.code).toBe("");
    expect(counts(whole.value)).toEqual([82, 82, 82]);
    expect(whole.value).toMatchObject({ available: true, privacyMinResponses: 25 });
  });

  it("allows null, containing, exact-inclusive and alternate-timezone bounds only for the same whole cohort", async () => {
    const full = (await report(admin)).value;
    for (const [from, to] of [[null, null], ["2025-12-31T00:00:00Z", null], [null, "2026-02-01T00:00:00Z"],
      ["2026-01-01T12:00:00Z", "2026-01-05T12:00:00Z"], ["2026-01-01T07:00:00-05:00", "2026-01-05T07:00:00-05:00"]]) {
      const result = await windowed(admin, from, to);
      expect(result.code).toBe("");
      expect(result.value).toMatchObject(full);
    }
    expect(await windowed(admin, "2026-01-01T12:00:00.000001Z", null)).toEqual(refusal);
    expect(await windowed(admin, null, "2026-01-05T11:59:59.999999Z")).toEqual(refusal);
  });

  it("refuses empty, invalid and nonfinite subset bounds without any count", async () => {
    for (const [from, to] of [["2027-01-01T00:00:00Z", null], ["infinity", null], [null, "-infinity"]]) {
      expect(await windowed(admin, from, to)).toEqual(refusal);
    }
    expect(await windowed(admin, end4, day2)).toMatchObject({ code: "22023", message: "invalid report window" });
  });

  it("cannot bypass the refusal through any window export format", async () => {
    for (const format of ["csv", "xlsx", "json"]) {
      expect(await as(admin, "select public.export_organization_survey_window($1,$2,$3,$4) v", [survey, day2, end3, format])).toEqual(refusal);
    }
    const full = await as(admin, "select public.export_organization_survey_window($1,null,null,'csv') v", [survey]);
    expect(full.code).toBe("");
    expect(full.value.responses).toHaveLength(82);
  });

  it("keeps staff authorization, exports switch and bargaining boundaries", async () => {
    expect(await windowed(respondents[0], day2, end3)).toMatchObject({ code: "42501" });
    await db.query("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values ($1,'features.engagement_voice.survey_report_exports','false'::jsonb,$2) on conflict (organization_id,setting_key) do update set value=excluded.value", [org, admin]);
    expect(await windowed(admin)).toMatchObject({ code: "55000" });
    expect((await report(admin)).code).toBe("");
    await db.query("update public.organization_setting_values set value='true'::jsonb where organization_id=$1 and setting_key='features.engagement_voice.survey_report_exports'", [org]);
    await db.query("update public.organization_survey_questions set section_key='bargaining-v1:priorities' where id=$1", [reasons]);
    expect(await windowed(admin)).toMatchObject({ code: "42501" });
    expect(await report(admin)).toMatchObject({ code: "42501" });
  });
});
