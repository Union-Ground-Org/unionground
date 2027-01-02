// @vitest-environment node
// #16888: the hourly retaliation detector counted an unfair labor practice
// deadline from the day a Discipline case was opened, although the case held
// the day it happened. Expected dates come from the record, not from the code:
// disciplined November 30, 2026, opened December 21, deadline May 29, 2027.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

// Part B of the file; part A (#15633) has its own tests.
const FRAGMENT = "started_case_once_and_sent_reminders_stay_sent";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = () => inTransaction(loadMigrationSql(FRAGMENT));
const undo = () => inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), "utf8"));
const correction = () => loadMigrationSql(FRAGMENT).match(/do \$flags\$[\s\S]*?\$flags\$;/u)[0];

it("runs in the required database proofs", () => {
  expect(PROOF_FILES).toContain("tests/retaliation-detector-incident-day-db.test.js");
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("the day a detector deadline counts from, on an owned disposable database", () => {
  let db;
  const org = randomUUID(), chapter = `detector-day-${org}`, member = randomUUID(), steward = randomUUID();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;

  // Each case works on its own rows and leaves none.
  const alone = (work) => async () => {
    await db.query("savepoint alone");
    try { await work(); } finally { await db.query("rollback to savepoint alone"); await db.query("release savepoint alone"); }
  };
  async function openCase(type, openedOn, incidentOn = null, clock = "12:00") {
    const id = randomUUID();
    await rows(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,status,steward_user_id,incident_date,created_at)
      values($1,$2,$3,'Suspended three days',$4,$5,$6,'Intake','active',$7,$8::date,($9||' '||$10)::timestamp at time zone 'America/New_York')`,
    [id, member, `DAY-${id.slice(0, 8)}`, type, org, chapter, steward, incidentOn, openedOn, clock]);
    return id;
  }
  const form = (onCase, day) => rows(`insert into public.member_forms(user_id,template_key,status,answers,organization_id,case_id)
    values($1,'grievance','submitted',jsonb_build_object('incident_date',$2::text),$3,$4)`, [member, day, org, onCase]);
  const detect = async () => (await rows("select private.casework_detect_retaliation_timing($1,null,1000) n", [org]))[0].n;
  // A flag as the detector wrote it before: dated by the opening day.
  async function oldFlag(onCase, from, day, more = {}) {
    const [{ id }] = await rows(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,source_id,incident_on,ulp_window_days,
        adverse_kind,protected_activity_on,days_between,confidence,prior_discipline_count,status,reviewed_at,reviewed_by,warning_sent_at)
      values($1,$2,$3,'timing_detector',$4,$5::date,180,'discipline_case','2026-11-02',$5::date-date '2026-11-02','medium',0,$6,$7::timestamptz,$8,'2026-12-24T12:00:00Z') returning id`,
    [onCase, org, chapter, from, day, more.status ?? "open", more.reviewedAt ?? null, more.reviewedAt ? steward : null]);
    return id;
  }
  const found = async (onCase, from) => (await rows(`select status, incident_on::text, ulp_deadline::text, days_between, ulp_window_days
    from public.casework_retaliation_flags where case_id=$1 and source_id=$2`, [onCase, from]))[0];
  const whole = async (id) => (await rows("select to_jsonb(f) v from public.casework_retaliation_flags f where id=$1", [id]))[0].v;
  const history = async (id) => (await rows(`select metadata from public.casework_audit_events
    where entity_type='retaliation_flag' and entity_id=$1 and event_type='bulk_updated'`, [id])).map((row) => row.metadata);
  const notices = async () => (await rows("select count(*)::int n from public.member_notifications where user_id=any($1::uuid[])", [[member, steward]]))[0].n;
  async function correct() {
    const said = [];
    const listen = (notice) => said.push(notice.message);
    db.on("notice", listen);
    try { await db.query(correction()); } finally { db.off("notice", listen); }
    return said.filter((line) => line.startsWith("#16888"));
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "retaliation-detector-day-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    for (const id of [member, steward]) await rows("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await rows("insert into public.organizations(id,slug,name,created_by) values($1::uuid,$1::text,'Fictional detector day',$2)", [org, steward]);
    await rows("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9931)", [chapter, org]);
    for (const id of [member, steward]) {
      await rows("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
      await rows("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
      await rows("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    }
    await rows("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$2)", [org, steward]);
    // A flag another proof left behind must not change the counts below.
    await db.query(correction());
  }, 60_000);
  afterAll(async () => { if (db) { await db.query("rollback").catch(() => {}); await db.end(); } });

  it("counts from the case's own day, not from the day the case was opened", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21", "2026-11-30");
    await detect();
    // June 19, 2027 before the repair.
    expect(await found(earlier, discipline)).toMatchObject({ incident_on: "2026-11-30", ulp_deadline: "2027-05-29", days_between: 28 });
  }));

  it("takes the member's form first", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21", "2026-11-30");
    await form(discipline, "2026-11-27");
    await detect();
    expect(await found(earlier, discipline)).toMatchObject({ incident_on: "2026-11-27", ulp_deadline: "2027-05-26" });
  }));

  it("does not take a form's day that is no date or lies after the opening, and the hourly run does not fail on it", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21", "2026-11-30");
    await form(discipline, "2026-02-30");
    await form(discipline, "2026-12-22");
    await detect();
    expect(await found(earlier, discipline)).toMatchObject({ incident_on: "2026-11-30" });
  }));

  // 9:30 PM in New York on December 21 is already December 22 in UTC: the case's own calendar decides.
  it.each([["noon", "12:00"], ["an evening that is the next day in UTC", "21:30"]])("takes the opening day when the case names it and never the day after, opened at %s", (_, clock) => alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const sameDay = await openCase("Discipline", "2026-12-21", "2026-12-21", clock);
    const dayAfter = await openCase("Discipline", "2026-12-21", "2026-12-22", clock);
    const formSameDay = await openCase("Discipline", "2026-12-21", null, clock);
    await form(formSameDay, "2026-12-21");
    const formDayAfter = await openCase("Discipline", "2026-12-21", null, clock);
    await form(formDayAfter, "2026-12-22");
    await detect();
    for (const named of [sameDay, formSameDay]) expect(await found(earlier, named)).toMatchObject({ incident_on: "2026-12-21", ulp_deadline: "2027-06-19" });
    for (const named of [dayAfter, formDayAfter]) expect(await found(earlier, named)).toBeUndefined();
  })());

  it("does not take tomorrow for a case opened now, and takes today", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const [{ today, tomorrow, clock }] = await rows(`select l::date::text today, (l::date + 1)::text tomorrow, to_char(l, 'HH24:MI:SS') clock
      from (select now() at time zone 'America/New_York' l) t`);
    // Within the detection window of the earlier case on any day this runs.
    await rows("update public.member_cases set created_at = ((now() at time zone 'America/New_York') - interval '20 days') at time zone 'America/New_York' where id = $1", [earlier]);
    const next = await openCase("Discipline", today, tomorrow, clock);
    const now = await openCase("Discipline", today, today, clock);
    await detect();
    expect(await found(earlier, next)).toBeUndefined();
    expect(await found(earlier, now)).toMatchObject({ incident_on: today, days_between: 20 });
  }));

  it("writes nothing while no day is known, twice, and one flag once the case has its day", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21");
    expect([await detect(), await detect()]).toEqual([0, 0]);
    expect(await found(earlier, discipline)).toBeUndefined();
    await rows("update public.member_cases set incident_date='2026-11-30' where id=$1", [discipline]);
    expect([await detect(), await detect()]).toEqual([1, 0]);
    expect(await found(earlier, discipline)).toMatchObject({ ulp_deadline: "2027-05-29" });
  }));

  it("corrects and withdraws what was written before, with history and without a notice, and leaves everything else", alone(async () => {
    const earlier = await openCase("Scheduling", "2026-11-02");
    const source = {
      dated: await openCase("Discipline", "2026-12-21", "2026-11-30"),
      undated: await openCase("Discipline", "2026-12-22"),
      before: await openCase("Discipline", "2026-12-23", "2026-10-15"),
      later: await openCase("Discipline", "2026-12-13", "2026-12-14"),
      sameDay: await openCase("Discipline", "2026-12-10", "2026-12-10"),
      retyped: await openCase("Pay", "2026-12-17", "2026-12-01"),
      otherDay: await openCase("Discipline", "2026-12-16", "2026-12-02"),
      confirmed: await openCase("Discipline", "2026-12-15"),
      dismissed: await openCase("Discipline", "2026-12-14", "2026-12-03"),
      reopened: await openCase("Discipline", "2026-12-11", "2026-12-04"),
    };
    const reviewedAt = "2026-12-28T12:00:00Z";
    const flag = {
      dated: await oldFlag(earlier, source.dated, "2026-12-21"),
      undated: await oldFlag(earlier, source.undated, "2026-12-22"),
      before: await oldFlag(earlier, source.before, "2026-12-23"),
      later: await oldFlag(earlier, source.later, "2026-12-13"),
      sameDay: await oldFlag(earlier, source.sameDay, "2026-12-10"),
      retyped: await oldFlag(earlier, source.retyped, "2026-12-17"),
      // Its day came from a form, not from the opening day.
      otherDay: await oldFlag(earlier, source.otherDay, "2026-12-09"),
      confirmed: await oldFlag(earlier, source.confirmed, "2026-12-15", { status: "confirmed", reviewedAt }),
      dismissed: await oldFlag(earlier, source.dismissed, "2026-12-14", { status: "dismissed", reviewedAt }),
      reopened: await oldFlag(earlier, source.reopened, "2026-12-11", { reviewedAt }),
    };
    [{ id: flag.staff }] = await rows(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,incident_on,ulp_window_days)
      values($1,$2,$3,'staff','2026-12-21',180) returning id`, [earlier, org, chapter]);
    [{ id: flag.report }] = await rows(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,source_id,incident_on,ulp_window_days)
      values($1,$2,$3,'member_report',$4,'2026-12-21',180) returning id`, [earlier, org, chapter, source.dated]);
    const kept = ["sameDay", "otherDay", "confirmed", "dismissed", "reopened", "staff", "report"];
    const before = Object.fromEntries(await Promise.all(kept.map(async (name) => [name, await whole(flag[name])])));
    const told = await notices();

    expect(await correct()).toEqual(["#16888 detector flags: corrected 2, withdrawn 3, left as a person reviewed them 3 (still shown 2)"]);
    expect(await whole(flag.dated)).toMatchObject({
      status: "open", incident_on: "2026-11-30", ulp_deadline: "2027-05-29", days_between: 28, confidence: "high", warning_sent_at: "2026-12-24T12:00:00+00:00",
    });
    expect(await whole(flag.retyped)).toMatchObject({ status: "open", incident_on: "2026-12-01", days_between: 29 });
    expect(await whole(flag.undated)).toMatchObject({ status: "withdrawn", incident_on: "2026-12-22" });
    expect(await whole(flag.before)).toMatchObject({ status: "withdrawn", incident_on: "2026-12-23" });
    expect(await whole(flag.later)).toMatchObject({ status: "withdrawn", incident_on: "2026-12-13" });
    for (const name of kept) expect(await whole(flag[name]), name).toEqual(before[name]);

    expect(await history(flag.dated)).toEqual([expect.objectContaining({
      reason: null, previousIncidentOn: "2026-12-21", incidentOn: "2026-11-30", previousUlpDeadline: "2027-06-19", ulpDeadline: "2027-05-29",
    })]);
    expect(await history(flag.undated)).toEqual([expect.objectContaining({ previousStatus: "open", status: "withdrawn", reason: "no day of the discipline up to the opening of its case is known" })]);
    expect(await history(flag.before)).toEqual([expect.objectContaining({ reason: "the discipline came before this case was opened" })]);
    for (const name of kept) expect(await history(flag[name]), name).toEqual([]);

    // A second pass and the next hourly run change nothing here.
    expect(await correct()).toEqual(["#16888 detector flags: corrected 0, withdrawn 0, left as a person reviewed them 3 (still shown 2)"]);
    expect(await detect()).toBe(0);
    expect(await found(earlier, source.undated)).toMatchObject({ status: "withdrawn" });
    expect(await notices()).toBe(told);
  }));

  it("keeps a state's six months as calendar months when it moves the day", alone(async () => {
    await rows("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.casework.ulp_jurisdiction','\"MA\"'::jsonb)", [org]);
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21", "2026-11-30");
    const id = await oldFlag(earlier, discipline, "2026-12-21");
    expect(await whole(id)).toMatchObject({ ulp_deadline: "2027-06-21", ulp_window_basis: "jurisdiction:MA" });
    await correct();
    // Six months after November 30 is May 30; 180 days would be May 29.
    expect(await whole(id)).toMatchObject({ incident_on: "2026-11-30", ulp_deadline: "2027-05-30", ulp_window_basis: "jurisdiction:MA" });
  }));

  // The words of the screens (src/lib/filingDateNoticeCopy.js).
  const copy = () => rows("select key, lang, title, body from private.notification_copy where key like 'casework.ulp.%' order by key, lang");
  it("tells the member the date is an estimate, in both languages and both notices, and leaves the staff notices", async () => {
    const en = { lang: "en", title: "Check your filing date now", body: "The date in the case is an estimate and the actual deadline may be earlier." };
    const es = { lang: "es", title: "Revisa ahora tu fecha de presentación", body: "La fecha en el caso es una estimación y el plazo real puede vencer antes." };
    const now = await copy();
    expect(now.filter((row) => row.key.startsWith("casework.ulp.member_"))).toEqual(
      ["casework.ulp.member_urgent", "casework.ulp.member_warning"].flatMap((key) => [{ key, ...en }, { key, ...es }]));
    expect(now.filter((row) => row.key.startsWith("casework.ulp.staff_")).map((row) => `${row.lang} ${row.title}`)).toEqual([
      "en An unfair labor practice filing deadline is days away", "es Faltan pocos días para presentar un cargo por práctica laboral injusta",
      "en An unfair labor practice filing window is closing", "es Se está cerrando un plazo para presentar un cargo por práctica laboral injusta",
    ]);
  });

  it("goes back to the text before and forward again, and refuses a text nobody reviewed", alone(async () => {
    const after = await schemaDigest(db), words = await copy();
    await db.query(undo());
    expect((await copy()).filter((row) => row.lang === "en" && row.key.startsWith("casework.ulp.member_")).map((row) => row.title)).toEqual([
      "A legal filing deadline on your case is days away", "A legal filing deadline on your case is approaching"]);
    const earlier = await openCase("Scheduling", "2026-11-02");
    const discipline = await openCase("Discipline", "2026-12-21", "2026-11-30");
    await detect();
    // The reported fault, on the earlier text.
    expect(await found(earlier, discipline)).toMatchObject({ incident_on: "2026-12-21", ulp_deadline: "2027-06-19" });
    await db.query("savepoint again");
    await expect(db.query(undo())).rejects.toMatchObject({ code: "55000" });
    await db.query("rollback to savepoint again");
    await db.query(forward());
    expect(await schemaDigest(db)).toEqual(after);
    expect(await copy()).toEqual(words);
    expect(await found(earlier, discipline)).toMatchObject({ status: "open", incident_on: "2026-11-30", ulp_deadline: "2027-05-29" });
    await db.query("savepoint again");
    await expect(db.query(forward())).rejects.toMatchObject({ code: "55000" });
    await db.query("rollback to savepoint again");
    // Words nobody reviewed stop the undo too.
    await rows("update private.notification_copy set body = body || ' ' where key = 'casework.ulp.member_urgent' and lang = 'es'");
    await db.query("savepoint again");
    await expect(db.query(undo())).rejects.toMatchObject({ code: "55000" });
    await db.query("rollback to savepoint again");
  }));
});
