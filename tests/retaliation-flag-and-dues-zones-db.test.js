// @vitest-environment node
// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4d: on a
// disposable migrated database, a retaliation flag and a dues obligation keep
// the zone they were set in, every flag date and every dues date is counted on
// that stored zone, the timing detector dates an adverse event on the
// protected case's zone, and no part 4d function still reads New York's day.
//
// The zone reader is re-created inside the rolled-back transaction with now()
// fixed (from its original definition on every call): at 2026-12-01 12:00 UTC
// it is December 2 in Pacific/Kiritimati (the organization's zone, so the east
// chapter's), December 1 in Pacific/Pago_Pago (the west chapter's own zone)
// and in New York.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds, releaseLeftOutSwitches } from "./helpers/release-calendar-holds.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const EAST = "Pacific/Kiritimati";
const WEST = "Pacific/Pago_Pago";
const INSTANT = "2026-12-01T12:00:00Z";
const LOCAL_DAY = "private.local_day(text,timestamp with time zone)";
const PART_4D = [
  "private.casework_retaliation_flag_json(public.casework_retaliation_flags,boolean)",
  "private.casework_sweep_ulp_deadlines(integer)",
  "public.casework_flag_retaliation_incident(uuid,date,text,text)",
  "public.casework_list_ulp_deadlines(integer)",
  "public.get_my_case_ulp_summary()",
  "private.casework_retaliation_adverse_events(date)",
  "private.casework_detect_retaliation_timing(uuid,text,integer)",
  "public.get_dues_workspace(text,text,date,uuid,integer,text)",
  "public.get_my_dues_workspace(uuid,integer)",
  "public.apply_dues_credit_event(uuid,text,integer,text,text,text,text)",
  "public.queue_dues_reminder(uuid,text,text,text)",
  "private.dues_settle_stripe_checkout(uuid,text,text,text,integer,text,text,uuid,uuid)",
  "public.plan_dues_reminder_attempts(integer,date)",
  "private.set_stored_record_time_zone()",
  "private.dues_obligation_day(uuid,uuid)",
];

live("retaliation flags and dues obligations, on the zone each was set in", () => {
  let db;
  let w;
  let originals;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;

  // Each function given is re-created from its original definition with
  // now() fixed at the instant, so a second call moves the clock again.
  async function at(instant, signatures) {
    for (const signature of signatures) {
      if (!originals.has(signature)) originals.set(signature, await one("select pg_get_functiondef($1::regprocedure) v", [signature]));
      await q(originals.get(signature).replace(/\b(?:pg_catalog\.)?now\(\)/giu, `('${instant}'::timestamptz)`));
    }
  }
  async function as(user, sql, params = []) {
    await q("savepoint reader_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: w.sessions[user], aal: "aal2" })]);
      await q("set local role authenticated");
      const result = await q(sql, params);
      return { data: result.rows[0]?.data };
    } catch (error) {
      return { code: error.code, message: error.message };
    } finally {
      await q("rollback to savepoint reader_call");
      await q("release savepoint reader_call");
    }
  }
  const setting = (key, value) => q(
    "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1,$2,$3::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
    [w.org, key, JSON.stringify(value)],
  );
  async function account(chapter, roles = []) {
    const id = randomUUID();
    w.sessions[id] = randomUUID();
    await q("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
    await q("update public.member_profiles set chapter_id=$2, full_name='Fictional Zone Member', language='en' where id=$1", [id, chapter]);
    await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [w.sessions[id], id]);
    await q("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Zone proof','totp','verified',now(),now())", [randomUUID(), id]);
    for (const role of roles) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }
  async function memberCase(owner, steward, { type = "Other", createdAt = null, incidentOn = null } = {}) {
    const id = randomUUID();
    await q(`insert into public.member_cases(id,user_id,reference,title,case_type,articles,step,steward_user_id,status,created_at,incident_date)
      values ($1,$2,$3,'Fictional zone case',$4,'','Intake',$5,'active',coalesce($6::timestamptz, now()),$7::date)`,
    [id, owner, `ZD-${id.slice(0, 8)}`, type, steward, createdAt, incidentOn]);
    return id;
  }
  async function flag(caseId, chapter, incidentOn, windowDays) {
    return one(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,incident_on,ulp_window_days)
      values ($1,$2,$3,'staff',$4::date,$5) returning id v`, [caseId, w.org, chapter, incidentOn, windowDays]);
  }
  async function obligation(member, chapter, dueOn) {
    const subject = await one(`insert into public.dues_member_subjects(organization_id,user_id) values ($1,$2)
      on conflict (organization_id,user_id) do update set user_id = excluded.user_id returning id v`, [w.org, member]);
    const batch = randomUUID();
    const id = randomUUID();
    await q(`insert into public.dues_assessment_batches(id,organization_id,title,scope_kind,amount_cents,due_on,eligibility_fingerprint,idempotency_key,created_by)
      values ($1,$2,'Fictional zone dues','organization',7500,$3::date,$4,$5,$6)`, [batch, w.org, dueOn, "e".repeat(64), `zone-dues-${batch}`, w.westSteward]);
    await q(`insert into public.dues_obligations(id,organization_id,batch_id,member_subject_id,chapter_id,issued_cents,due_on)
      values ($1,$2,$3,$4,$5,7500,$6::date)`, [id, w.org, batch, subject, chapter, dueOn]);
    return id;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "retaliation-flag-and-dues-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    await releaseLeftOutSwitches(db);
    originals = new Map();
    w = { org: randomUUID(), sessions: {} };
    w.east = `zd-east-${w.org}`;
    w.west = `zd-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987501,null),($2,'West chapter',$2,$3,987502,$4)", [w.east, w.west, w.org, WEST]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w.westSteward = await account(w.west, ["steward"]);
    w.eastSteward = await account(w.east, ["steward"]);
    w.westMember = await account(w.west);
    w.eastMember = await account(w.east);
    await migrateLegacyStewardFixtures(db);
    await setting("features.casework.ulp_deadline", true);
    w.westCase = await memberCase(w.westMember, w.westSteward);
    w.eastCase = await memberCase(w.eastMember, w.eastSteward);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("keeps a flag on its case's zone after the case's zone moves, and refuses a write to it", async () => {
    const id = await flag(w.westCase, w.west, "2026-11-02", 30);
    const zone = () => one("select time_zone v from public.casework_retaliation_flags where id=$1", [id]);
    expect(await zone()).toBe(WEST);
    // The chapter moves and the case's deadline is set again: the case takes
    // the new zone (part 4a); the flag keeps the one it was set in.
    await q("update public.chapters set time_zone='Asia/Tokyo' where id=$1", [w.west]);
    await q("update public.member_cases set deadline='2026-12-20' where id=$1", [w.westCase]);
    expect(await one("select time_zone v from public.member_cases where id=$1", [w.westCase])).toBe("Asia/Tokyo");
    expect(await zone()).toBe(WEST);
    await q("update public.casework_retaliation_flags set time_zone='UTC', status='confirmed' where id=$1", [id]);
    expect(await zone()).toBe(WEST);
  });

  it("counts a flag's days left on its own zone and says which zone that is", async () => {
    await at(INSTANT, [LOCAL_DAY]);
    // Both deadlines fall on December 2 (November 2 plus 30 days): tomorrow in
    // Pago Pago, today in Kiritimati.
    const west = await flag(w.westCase, w.west, "2026-11-02", 30);
    const east = await flag(w.eastCase, w.east, "2026-11-02", 30);
    const json = (id) => one("select private.casework_retaliation_flag_json(f, true) v from public.casework_retaliation_flags f where f.id = $1", [id]);
    expect(await json(west)).toMatchObject({ daysLeft: 1, timeZone: WEST });
    expect(await json(east)).toMatchObject({ daysLeft: 0, timeZone: EAST });
    // A flag's days stay on its zone when its organization's zone changes.
    await q("update public.organizations set time_zone=$2 where id=$1", [w.org, WEST]);
    expect(await json(east)).toMatchObject({ daysLeft: 0, timeZone: EAST });
    expect(await one("select pg_get_functiondef('public.casework_list_ulp_deadlines(integer)'::regprocedure) v")).toContain("'timeZone', f.time_zone");
  });

  it("dates a member's report on its case's zone and warns on the flag's own day in the hourly sweep", async () => {
    // The sweep's own outer bounds read now() too, so its clock is fixed as well.
    await at(INSTANT, [LOCAL_DAY, "private.casework_sweep_ulp_deadlines(integer)"]);
    // Fixture rows only: written with triggers off (a live report is encrypted by its writer).
    await q("set local session_replication_role = replica");
    for (const [caseId, chapter, reporter] of [[w.westCase, w.west, w.westMember], [w.eastCase, w.east, w.eastMember]]) {
      await q(`insert into public.casework_retaliation_reports(organization_id,chapter_id,reporter_user_id,case_id,incident_at,
          management_person,protected_activity,adverse_action,idempotency_key)
        values ($1,$2,$3,$4,$5::timestamptz,'Fictional manager','Filed a grievance','Moved to nights',$6)`,
      [w.org, chapter, reporter, caseId, INSTANT, randomUUID()]);
    }
    await q("set local session_replication_role = origin");
    // A staff flag due December 2 on each case, inside every warning window.
    const westFlag = await flag(w.westCase, w.west, "2026-11-02", 30);
    const eastFlag = await flag(w.eastCase, w.east, "2026-11-02", 30);
    await q("select private.casework_sweep_ulp_deadlines(50)");
    const report = (caseId) => one("select incident_on::text || ' ' || time_zone v from public.casework_retaliation_flags where case_id=$1 and source='member_report'", [caseId]);
    expect(await report(w.westCase)).toBe(`2026-12-01 ${WEST}`);
    expect(await report(w.eastCase)).toBe(`2026-12-02 ${EAST}`);
    const sent = (id) => one("select (urgent_sent_at is not null or warning_sent_at is not null) v from public.casework_retaliation_flags where id=$1", [id]);
    expect(await sent(westFlag)).toBe(true);
    expect(await sent(eastFlag)).toBe(true);
  });

  it("dates an adverse event and the protected activity on the protected case's zone", async () => {
    await setting("features.casework.retaliation_timing_detector", true);
    await at(INSTANT, [LOCAL_DAY, "private.casework_detect_retaliation_timing(uuid,text,integer)"]);
    // The grievance opens at 09:30 UTC on November 1 (11:30 PM November 1 in
    // Kiritimati, 5:30 AM November 1 in New York); the discipline is entered
    // an hour later (00:30 November 2 in Kiritimati, still November 1 in New
    // York). A Discipline case holds its own day (#16888), up to its opening on
    // its own zone: 00:30 November 6 in Kiritimati, still November 5 in UTC.
    const grievance = await memberCase(w.eastMember, w.eastSteward, { createdAt: "2026-11-01T09:30:00Z" });
    const suspension = await memberCase(w.eastMember, w.eastSteward, { type: "Discipline", createdAt: "2026-11-05T10:30:00Z", incidentOn: "2026-11-06" });
    const dayAfter = await memberCase(w.eastMember, w.eastSteward, { type: "Discipline", createdAt: "2026-11-05T10:30:00Z", incidentOn: "2026-11-07" });
    const person = await one("insert into public.casework_management_people(organization_id, chapter_id, display_name, created_by) values ($1,$2,'Fictional manager',$3) returning id v", [w.org, w.east, w.eastSteward]);
    const discipline = await one(`insert into public.casework_management_entries(management_person_id,case_id,organization_id,chapter_id,occurred_at,category,summary,created_by)
      values ($1,$2,$3,$4,'2026-11-01T10:30:00Z','discipline','Written warning',$5) returning id v`, [person, grievance, w.org, w.east, w.eastSteward]);
    const raw = (await q("select adverse_at, adverse_typed_on from private.casework_retaliation_adverse_events('2026-10-01') where adverse_id=$1", [discipline])).rows[0];
    expect(raw.adverse_at.toISOString()).toBe("2026-11-01T10:30:00.000Z");
    expect(raw.adverse_typed_on).toBeNull();
    await q("select private.casework_detect_retaliation_timing($1, $2, 200)", [w.org, w.east]);
    const stored = async (source) => (await q(`select incident_on::text, protected_activity_on::text, days_between, time_zone
      from public.casework_retaliation_flags where source='timing_detector' and case_id=$1 and source_id=$2`, [grievance, source])).rows[0];
    expect(await stored(discipline)).toEqual({ incident_on: "2026-11-02", protected_activity_on: "2026-11-01", days_between: 1, time_zone: EAST });
    expect(await stored(suspension)).toEqual({ incident_on: "2026-11-06", protected_activity_on: "2026-11-01", days_between: 5, time_zone: EAST });
    expect(await stored(dayAfter)).toBeUndefined();
  });

  it("counts a prior discipline case opened up to a year before the 400-day reach, as before", async () => {
    await setting("features.casework.retaliation_timing_detector", true);
    // On the real clock: the grievance 50 days ago, a discipline case 40 days
    // ago (the adverse event), and an earlier one 410 days ago, inside the
    // 12-month prior-discipline lookback from the grievance.
    const ago = async (days) => one("select (now() - make_interval(days => $1))::text v", [days]);
    // Each discipline case holds the day it was opened, on the grievance's calendar, as its incident date.
    const disciplined = async (days) => ({ type: "Discipline", createdAt: await ago(days), incidentOn: await one("select private.local_day($1, now() - make_interval(days => $2))::text v", [EAST, days]) });
    const grievance = await memberCase(w.eastMember, w.eastSteward, { createdAt: await ago(50) });
    const discipline = await memberCase(w.eastMember, w.eastSteward, await disciplined(40));
    await memberCase(w.eastMember, w.eastSteward, await disciplined(410));
    await q("select private.casework_detect_retaliation_timing($1, $2, 200)", [w.org, w.east]);
    const stored = (await q(`select days_between, prior_discipline_count from public.casework_retaliation_flags
      where source='timing_detector' and case_id=$1 and source_id=$2`, [grievance, discipline])).rows[0];
    expect(stored).toEqual({ days_between: 10, prior_discipline_count: 1 });
  });

  it("stores each obligation on its group's zone and counts it overdue on that day", async () => {
    await at(INSTANT, [LOCAL_DAY]);
    // Both are due December 1: overdue on the organization's December 2, not
    // yet on the west chapter's December 1.
    const org = await obligation(w.westMember, null, "2026-12-01");
    const west = await obligation(w.westMember, w.west, "2026-12-01");
    expect(await one("select time_zone v from public.dues_obligations where id=$1", [org])).toBe(EAST);
    expect(await one("select time_zone v from public.dues_obligations where id=$1", [west])).toBe(WEST);
    expect(await one("select private.dues_obligation_day($1,$2)::text v", [w.org, west])).toBe("2026-12-01");
    const standings = async () => {
      const result = await as(w.westMember, "select public.get_my_dues_workspace(null, 25) as data");
      expect(result.code, result.message).toBeUndefined();
      return Object.fromEntries(result.data.obligations.items.map((item) => [item.id, item.standing]));
    };
    expect(await standings()).toEqual({ [org]: "overdue", [west]: "open" });
    // The organization moves west: the obligation keeps the zone it was issued in.
    await q("update public.organizations set time_zone=$2 where id=$1", [w.org, WEST]);
    expect(await standings()).toEqual({ [org]: "overdue", [west]: "open" });
  });

  it("plans a dues reminder in each obligation's own month when no day is named", async () => {
    // 12:00 UTC on November 30: already December 1 in Kiritimati, still
    // November 30 in Pago Pago.
    await at("2026-11-30T12:00:00Z", [LOCAL_DAY]);
    await setting("features.notifications.dues_reminders", true);
    const org = await obligation(w.westMember, null, "2026-10-01");
    const west = await obligation(w.eastMember, w.west, "2026-10-01");
    await q("savepoint plan");
    await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
    await q("set local role service_role");
    await q("select public.plan_dues_reminder_attempts(500)");
    await q("reset role");
    const window = (id) => one("select policy_window::text v from public.dues_reminder_attempts where obligation_id = $1", [id]);
    const windows = [await window(org), await window(west)];
    await q("rollback to savepoint plan");
    expect(windows).toEqual(["2026-12-01", "2026-11-01"]);
  });

  it("leaves no part 4d function on New York's day without a stated reason", async () => {
    const offending = (await q(`select p.oid::regprocedure::text as fn, line
      from pg_proc p cross join lateral pg_catalog.regexp_split_to_table(pg_catalog.pg_get_functiondef(p.oid), E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(')
        and line !~ 'fixed-zone:'`, [PART_4D])).rows;
    expect(offending).toEqual([]);
  });
});
