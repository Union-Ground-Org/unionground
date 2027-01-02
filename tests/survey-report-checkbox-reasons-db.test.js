// @vitest-environment node
// REQ-UG-PARETO-SURVEY-REASONS-AND-PHONE-INTAKE-20261209 (#13433):
// the survey report readers count each chosen option of a "select all that
// apply" question, per person, behind the report's floor. An option fewer than
// the floor chose comes back withheld (count null), never as its count or as
// zero; the one-choice branch, the question floor and the bargaining refusal
// are unchanged. #13672: the floor
// counts the whole survey's respondents, not one answer, so every option and
// every question now shows its exact count once the survey reaches it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const MIGRATION = "supabase/migrations/20261210113600_survey_report_counts_checkbox_reasons.sql";
const migration = readFileSync(new URL(`../${MIGRATION}`, import.meta.url), "utf8");

describe("survey reasons migration (static)", () => {
  it("is one transaction that replaces only the two survey report readers", () => {
    expect(migration).toMatch(/\nbegin;\n/);
    expect(migration.trimEnd()).toMatch(/\ncommit;$/);
    expect(migration).not.toMatch(/^\s*(update|insert into|delete from|alter table|create policy|alter policy|grant|revoke)\b/im);
    const bodies = migration.split(/\nCREATE OR REPLACE FUNCTION /).slice(1);
    expect(bodies.map((body) => body.slice(0, body.indexOf("("))))
      .toEqual(["public.get_organization_survey_report", "public.get_organization_survey_report_window"]);
    for (const body of bodies) {
      expect(body).toContain("floor_size := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), survey.privacy_min_responses);");
      expect(body).toContain("when question.question_type in ('radio', 'dropdown', 'yes_no', 'scale', 'rating') then (");
      expect(body).toContain("when question.question_type = 'checkbox' then (");
      expect(body).toContain("'count', case when bucket.count >= floor_size then bucket.count end)");
      expect(body).toContain("pg_catalog.count(distinct answer.session_id)::integer as count");
    }
  });
});

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;

live("survey reasons on an owned disposable database", () => {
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
  const windowed = (user, from = null) => as(user, "select public.get_organization_survey_report_window($1,$2,null) v", [survey, from]);
  const reasonsOf = (payload) => payload.questions.find((item) => item.id === reasons);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "survey-reasons-rollback-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    org = randomUUID(); chapter = `survey-reasons-${org.slice(0, 8)}`; survey = randomUUID(); reasons = randomUUID(); single = randomUUID();
    const users = Array.from({ length: 41 }, () => randomUUID());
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
    // Forty people: thirty pick Pay, twenty-six pick Workload, three pick
    // Return-to-Office; the last leaves the reasons blank. The first twenty
    // submitted ten days ago, the rest today.
    for (const [index, user] of respondents.entries()) {
      const { rows: [{ id }] } = await db.query(
        `insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status,submitted_at)
         values ($1,$2,$3,'submitted',now() - ($4::integer * interval '1 day')) returning id`,
        [org, survey, user, index < 20 ? 10 : 0],
      );
      sessionIds.push(id);
      const picked = [index < 30 && OPTIONS[0], index >= 13 && index < 39 && OPTIONS[1], index < 3 && OPTIONS[2]].filter(Boolean);
      await answer(id, reasons, index === 39 ? [] : picked);
      await answer(id, single, index < 2 ? "no" : "yes");
    }
    // A draft session's picks never count.
    const { rows: [{ id: draft }] } = await db.query(
      "insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status) values ($1,$2,$3,'in_progress') returning id",
      [org, survey, admin],
    );
    await answer(draft, reasons, [OPTIONS[2]]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("reset role"); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback").catch(() => {}); await db.end(); } });

  it("counts each chosen reason per person, one chosen by fewer than the floor included (#13672)", async () => {
    const read = (await report(admin)).value;
    expect(read).toMatchObject({ available: true, responseCount: 40, privacyMinResponses: 25 });
    expect(reasonsOf(read)).toMatchObject({ withheld: false, answered: 39, type: "checkbox" });
    // Sorted by the stored value: Pay, Return-to-Office, Workload.
    expect(reasonsOf(read).distribution).toEqual([
      { value: OPTIONS[0], count: 30 },
      { value: OPTIONS[2], count: 3 },
      { value: OPTIONS[1], count: 26 },
    ]);
    expect(JSON.stringify(reasonsOf(read))).not.toContain("withheld\":true");
  });

  // Submission validation compares a selection with the option
  // as text, so a numeric 1 and a string "1" are the same option. They are
  // counted together, before the floor, in both readers.
  it("counts a numeric and a string selection of one option as one option", async () => {
    const mixed = randomUUID();
    await db.query(`insert into public.organization_survey_questions(id,organization_id,survey_id,sort_index,question_type,label,options)
      values ($1,$2,$3,2,'checkbox','Which shift?','["1","2"]'::jsonb)`, [mixed, org, survey]);
    for (const [index, session] of sessionIds.entries()) {
      if (index < 30) await answer(session, mixed, index < 15 ? [1] : ["1"]);
    }
    for (const read of [(await report(admin)).value, (await windowed(admin)).value]) {
      expect(read.questions.find((item) => item.id === mixed)).toMatchObject({ withheld: false, answered: 30, distribution: [{ value: "1", count: 30 }] });
    }
  });

  it.each(["radio", "dropdown", "yes_no", "scale", "rating"])("keeps both small and large %s counts in both whole-survey readers", async (type) => {
    const numeric = type === "scale" || type === "rating";
    await db.query(`update public.organization_survey_questions
      set question_type=$2, options=$3::jsonb where id=$1`,
    [single, type, JSON.stringify(numeric || type === "yes_no" ? [] : ["yes", "no"])]);
    if (numeric) await db.query(`update public.organization_survey_answers
      set value=case when value='"no"'::jsonb then '1'::jsonb else '5'::jsonb end where question_id=$1`, [single]);
    for (const read of [(await report(admin)).value, (await windowed(admin)).value]) {
      expect(read.questions.find((item) => item.id === single).distribution).toEqual([
        { value: numeric ? 1 : "no", count: 2 }, { value: numeric ? 5 : "yes", count: 38 },
      ]);
    }
  });

  it("counts the reasons inside a report window, behind the window's own floor", async () => {
    const all = (await windowed(admin)).value;
    expect(reasonsOf(all).distribution).toEqual(reasonsOf((await report(admin)).value).distribution);
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    expect(await windowed(admin, recent)).toMatchObject({ code: "22023", message: "survey report requires whole survey" });
  });

  it("shows a question fewer than the floor answered with its own total, since the whole survey reached it (#13672)", async () => {
    // Sixteen fewer answers leave 23 people who answered this question; the survey still has 40.
    await db.query("delete from public.organization_survey_answers where question_id=$1 and session_id = any($2::uuid[])", [reasons, sessionIds.slice(0, 16)]);
    const read = (await report(admin)).value;
    expect(read).toMatchObject({ available: true, responseCount: 40 });
    expect(reasonsOf(read)).toMatchObject({ withheld: false, answered: 23 });
    expect(reasonsOf(read).distribution.every((bucket) => Number.isSafeInteger(bucket.count))).toBe(true);
  });

  it("still refuses a bargaining survey", async () => {
    await db.query("update public.organization_survey_questions set section_key='bargaining-v1:priorities' where id=$1", [reasons]);
    expect(await report(admin)).toMatchObject({ code: "42501" });
  });
});
