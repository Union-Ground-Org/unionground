// @vitest-environment node
// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446), part 5: on a
// disposable migrated database, a person's zone is their unit's, then their
// home chapter's, then their one organization's; a steward's blackout dates,
// a worked-on date and a workload reminder's default zone follow it; a
// repeating case reminder keeps its wall-clock time; an empty quiet-hours zone
// is the person's own; and no part 5 function still reads New York's day.
//
// The day reader is re-created inside the rolled-back transaction with now()
// fixed at 2026-12-01 12:00 UTC: December 2 in Pacific/Kiritimati (the
// organization's zone, so the east chapter's), December 1 in Pacific/Pago_Pago
// (the west chapter's own zone) and in New York.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const EAST = "Pacific/Kiritimati";
const WEST = "Pacific/Pago_Pago";
const UNIT_ZONE = "Asia/Tokyo";
const INSTANT = "2026-12-01T12:00:00Z";
const PART_5 = [
  "public.add_appointment_blackout(date,date)",
  "public.get_steward_appointments_without_place_legacy()",
  "public.get_appointment_slots(text,integer,date,date,uuid)",
  "public.set_appointment_schedule(text,integer,integer,integer,integer,boolean)",
  "public.set_appointment_windows(jsonb)",
  "public.submit_workload_log(integer,integer,integer,integer,integer,integer,integer,integer,integer,text,integer,boolean,boolean,integer,text,text,boolean,boolean,text,jsonb)",
  "private.validate_workload_values(jsonb,jsonb,text,boolean)",
  "public.get_workload_reminder_preferences()",
  "private.next_workload_reminder_at(text,integer,integer,text,timestamp with time zone)",
  "private.drive_meeting_folder_name(text,timestamp with time zone,text)",
  "private.member_focus_blocks(uuid,text)",
  "private.validate_member_focus_timezone()",
  "public.get_event_notification_email(uuid,integer,bigint,text)",
  "private.casework_fire_due_reminders(integer)",
];

live("appointments, workload, reminders and quiet hours on each person's own zone", () => {
  let db;
  let w;
  let clocks;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;

  // Every function given is re-created with now() fixed at the instant.
  async function at(instant, signatures) {
    for (const signature of signatures) {
      if (!clocks.has(signature)) clocks.set(signature, await one("select pg_get_functiondef($1::regprocedure) v", [signature]));
      const definition = clocks.get(signature);
      await q(definition.replace(/\b(?:pg_catalog\.)?now\(\)/giu, `('${instant}'::timestamptz)`));
    }
  }
  const claims = (user) => q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: w.sessions[user], aal: "aal2" })]);
  // A signed-in call through the public grant, rolled back.
  async function as(user, sql, params = []) {
    await q("savepoint reader_call");
    try {
      await claims(user);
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
  // A private reader with the caller's claims set, rolled back.
  async function read(user, sql, params = []) {
    await q("savepoint private_read");
    try {
      await claims(user);
      return { value: await one(sql, params) };
    } catch (error) {
      return { code: error.code, message: error.message };
    } finally {
      await q("rollback to savepoint private_read");
      await q("release savepoint private_read");
    }
  }
  async function account(chapter, roles = []) {
    const id = randomUUID();
    w.sessions[id] = randomUUID();
    await q("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    if (chapter) {
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
      await q("update public.member_profiles set chapter_id=$2, full_name='Fictional Zone Member', language='en' where id=$1", [id, chapter]);
    }
    await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [w.sessions[id], id]);
    await q("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Zone proof','totp','verified',now(),now())", [randomUUID(), id]);
    for (const role of roles) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  beforeEach(async () => {
    clocks = new Map();
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "person-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID(), sessions: {} };
    w.east = `zp-east-${w.org}`;
    w.west = `zp-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987501,null),($2,'West chapter',$2,$3,987502,$4)", [w.east, w.west, w.org, WEST]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w.eastSteward = await account(w.east, ["steward"]);
    w.westSteward = await account(w.west, ["steward"]);
    w.eastMember = await account(w.east);
    w.westMember = await account(w.west);
    w.unitMember = await account(w.west);
    w.chapterless = await account(null);
    await migrateLegacyStewardFixtures(db);
    w.unit = await one(`insert into private.chapter_units(organization_id,chapter_id,name,time_zone)
      values ($1,$2,'Fictional far worksite',$3) returning id v`, [w.org, w.west, UNIT_ZONE]);
    await q("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [w.unit, w.west, w.unitMember]);
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)"]);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("takes a person's zone from their unit, then their chapter, then their organization", async () => {
    const zone = (user) => one("select private.person_time_zone($1) v", [user]);
    expect(await zone(w.eastMember)).toBe(EAST);
    expect(await zone(w.westMember)).toBe(WEST);
    expect(await zone(w.unitMember)).toBe(UNIT_ZONE);
    expect(await zone(w.chapterless)).toBe(EAST);
    expect(await zone(randomUUID())).toBe("America/New_York");
    const payload = await as(w.unitMember, "select public.get_group_time_zones() data");
    expect(payload.data?.personTimeZone, payload.message).toBe(UNIT_ZONE);
    await q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [w.unitMember, w.west]);
    expect(await zone(w.unitMember)).toBe(EAST);
  });

  // An active member with no unit row in their home chapter belongs to
  // its default unit (private.chapter_unit_has_member), and takes its zone.
  it("takes the default unit's zone for a member with no unit of their own", async () => {
    const existing = await one("select id v from private.chapter_units where chapter_id=$1 and is_default", [w.east]);
    if (existing) await q("update private.chapter_units set time_zone=$2 where id=$1", [existing, UNIT_ZONE]);
    else await q(`insert into private.chapter_units(organization_id,chapter_id,name,time_zone,is_default)
      values ($1,$2,'Fictional whole chapter',$3,true)`, [w.org, w.east, UNIT_ZONE]);
    expect(await one("select count(*)::int v from private.chapter_unit_members where user_id=$1", [w.eastMember])).toBe(0);
    expect(await one("select private.person_time_zone($1) v", [w.eastMember])).toBe(UNIT_ZONE);
    expect((await as(w.eastMember, "select public.get_workload_reminder_preferences() as data")).data.timezone).toBe(UNIT_ZONE);
  });

  // An undo fingerprint stored before the recurrence columns existed
  // still matches an unchanged reminder; a set anchor is part of its state. The
  // key of the save that made it (20261221067266) came later still and is not.
  it("keeps an unanchored reminder's undo fingerprint as it was before the recurrence columns", async () => {
    const caseId = await one(`insert into public.member_cases(user_id,reference,title,case_type,step,status,steward_user_id)
      values($1,$2,'Fictional reminder case','other','Intake','active',$3) returning id v`, [w.westMember, `fp-${w.org}`, w.westSteward]);
    await claims(w.westMember);
    const id = await one("select (public.create_my_case_reminder($1, 'Call back', '2027-03-13T07:30Z')).id v", [caseId]);
    const same = () => one(`select private.learning_fingerprint(private.learning_casework_row_state('casework_reminders', $1::text))
      = private.learning_fingerprint(pg_catalog.to_jsonb(r) - array['updated_at', 'last_fired_at', 'recurrence_anchor_at', 'recurrence_time_zone', 'save_operation_id']::text[]) v
      from public.casework_reminders r where r.id = $1::uuid`, [id]);
    expect(await same()).toBe(true);
    await q("update public.casework_reminders set recurrence_anchor_at = remind_at, recurrence_time_zone = $2 where id = $1", [id, WEST]);
    expect(await same()).toBe(false);
  });

  it("refuses a blackout that ended yesterday on the steward's own day", async () => {
    // December 1 is yesterday in the east chapter, today in the west.
    const east = await as(w.eastSteward, "select public.add_appointment_blackout('2026-11-30','2026-12-01') as data");
    const west = await as(w.westSteward, "select public.add_appointment_blackout('2026-11-30','2026-12-01') as data");
    expect(east.code).toBe("22023");
    expect(west.code, west.message).toBeUndefined();
  });

  it.each([true, false])("starts appointment windows on the correct clock when released=%s", async (released) => {
    if (!released) await q("update public.platform_setting_definitions set release_at='infinity' where key=$1", [SWITCH]);
    await q("update public.member_profiles set quiet_hours_timezone='America/New_York' where id=$1", [w.westSteward]);
    await claims(w.westSteward);
    await q("select public.set_appointment_windows($1::jsonb)", [JSON.stringify([{ weekday: 1, startMinute: 540, endMinute: 600 }])]);
    expect(await one("select timezone v from public.member_appointment_schedules where steward_id=$1", [w.westSteward]))
      .toBe(released ? WEST : "America/New_York");
  });

  it("refuses a worked-on date that is still tomorrow on the person's own day", async () => {
    const definition = JSON.stringify({ statuses: ["submitted"], fields: [{ key: "workedOn", type: "date", visible: true, retired: false }] });
    const check = (user) => read(user, "select private.validate_workload_values($1::jsonb, $2::jsonb, 'submitted') v", [definition, JSON.stringify({ workedOn: "2026-12-02" })]);
    expect((await check(w.eastMember)).code).toBeUndefined();
    expect((await check(w.westMember)).code).toBe("22023");
  });

  it("offers a new workload reminder on the person's own zone and accepts any known zone", async () => {
    expect((await as(w.westMember, "select public.get_workload_reminder_preferences() as data")).data.timezone).toBe(WEST);
    expect((await as(w.unitMember, "select public.get_workload_reminder_preferences() as data")).data.timezone).toBe(UNIT_ZONE);
    const saved = await as(w.westMember, "select public.set_workload_reminder_preferences(true,'weekly',1,9,'Asia/Kolkata') as data");
    expect(saved.code, saved.message).toBeUndefined();
    const unknown = await as(w.westMember, "select public.set_workload_reminder_preferences(true,'weekly',1,9,'Mars/Olympus_Mons') as data");
    expect(unknown.code).toBe("22023");
  });

  it("keeps a repeating reminder's wall-clock time across a daylight change, on the zone it is given", async () => {
    const next = (remindAt, recurrence, now, zone) => one(
      "select private.casework_reminder_next_group_occurrence($1::timestamptz, $2, $3::timestamptz, $4)::text v", [remindAt, recurrence, now, zone]);
    // 9 AM in New York on Saturday March 7, 2026 (EST); daylight time starts March 8.
    expect(await next("2026-03-07T14:00:00Z", "daily", "2026-03-09T00:00:00Z", "America/New_York")).toBe("2026-03-09 13:00:00+00");
    expect(await next("2026-03-07T14:00:00Z", "weekly", "2026-03-09T00:00:00Z", "America/New_York")).toBe("2026-03-14 13:00:00+00");
    // An evening reminder in Kiritimati on January 31 repeats on the last day of each month there.
    expect(await next("2026-01-31T06:00:00Z", "monthly", "2026-02-10T00:00:00Z", EAST)).toBe("2026-02-28 06:00:00+00");
    expect(await next("2026-01-31T06:00:00Z", "monthly", "2026-03-10T00:00:00Z", EAST)).toBe("2026-03-31 06:00:00+00");
  });

  it.each([true, false])("keeps the saved anchor across a daylight gap only when released (%s)", async (released) => {
    await q("update public.casework_reminders set status='dismissed' where status in ('scheduled','snoozed')");
    await q("update public.chapters set time_zone='America/New_York' where id=$1", [w.west]);
    if (!released) await q("update public.platform_setting_definitions set release_at='infinity' where key=$1", [SWITCH]);
    const caseId = await one(`insert into public.member_cases(user_id,reference,title,case_type,step,status,steward_user_id)
      values($1,$2,'Fictional reminder case','other','Intake','active',$3) returning id v`, [w.westMember, `zone-${w.org}`, w.westSteward]);
    await claims(w.westMember);
    const id = await one("select (public.create_my_case_reminder($1, 'Call back', '2027-03-13T07:30Z', 'daily')).id v", [caseId]);
    const row = async () => (await q("select remind_at, recurrence_anchor_at, recurrence_time_zone from public.casework_reminders where id=$1", [id])).rows[0];
    const fire = async (instant) => {
      await at(instant, ["private.casework_fire_due_reminders(integer)"]);
      await q("select private.casework_fire_due_reminders(10)");
    };
    await fire("2027-03-13T08:00Z");
    expect((await row()).remind_at.toISOString()).toBe("2027-03-14T07:30:00.000Z");
    await q("update public.chapters set time_zone='Pacific/Pago_Pago' where id=$1", [w.west]);
    await fire("2027-03-14T08:00Z");
    const saved = await row();
    expect(saved.remind_at.toISOString()).toBe(released ? "2027-03-15T06:30:00.000Z" : "2027-03-15T07:30:00.000Z");
    expect(saved.recurrence_anchor_at?.toISOString() ?? null).toBe(released ? "2027-03-13T07:30:00.000Z" : null);
    expect(saved.recurrence_time_zone).toBe(released ? "America/New_York" : null);
  });

  it("leaves a new profile's quiet-hours zone empty, which reads as the person's own", async () => {
    expect(await one("select quiet_hours_timezone v from public.member_profiles where id = $1", [w.westMember])).toBeNull();
    await q("update public.member_profiles set quiet_hours_timezone = 'Asia/Kolkata' where id = $1", [w.westMember]);
    await q("update public.member_profiles set quiet_hours_timezone = null where id = $1", [w.westMember]);
    await expect(q("update public.member_profiles set quiet_hours_timezone = 'Mars/Olympus_Mons' where id = $1", [w.westMember]))
      .rejects.toMatchObject({ code: "22023" });
  });

  it("fires both due reminders when a stored recurrence zone is invalid", async () => {
    await q("update public.casework_reminders set status='dismissed' where status in ('scheduled','snoozed')");
    const caseId = await one(`insert into public.member_cases(user_id,reference,title,case_type,step,status,steward_user_id)
      values($1,$2,'Fictional reminder case','other','Intake','active',$3) returning id v`, [w.westMember, `zone-${w.org}`, w.westSteward]);
    await claims(w.westMember);
    const add = (title) => one("select (public.create_my_case_reminder($1, $2, '2027-03-13T07:30Z', 'daily')).id v", [caseId, title]);
    const bad = await add("Repair the saved zone");
    const good = await add("Call back");
    await q("update public.casework_reminders set recurrence_time_zone='Mars/Olympus_Mons' where id=$1", [bad]);
    await at("2027-03-13T08:00Z", ["private.casework_fire_due_reminders(integer)"]);
    await q("select private.casework_fire_due_reminders(10)");
    const { rows } = await q("select recurrence_time_zone, last_fired_at from public.casework_reminders where id in ($1,$2)", [bad, good]);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.last_fired_at?.toISOString()).toBe("2027-03-13T08:00:00.000Z");
      expect(row.recurrence_time_zone).toBe(WEST);
    }
  });

  it("leaves no part 5 function on New York's day without a stated reason", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where (p.oid = any($1::regprocedure[]) or p.proname = 'casework_reminder_next_group_occurrence' and p.pronamespace = 'private'::regnamespace)
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(') and line !~ 'fixed-zone:'`, [PART_5]);
    expect(rows).toEqual([]);
  });
});
