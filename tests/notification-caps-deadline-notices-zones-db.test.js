// @vitest-environment node
// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446), part 6b: on a
// disposable migrated database, a deadline notice from the scheduled run waits
// for its recipient's own morning while a direct call sends every due notice,
// the job runs every 15 minutes with the morning hour, and no part 6b function
// still reads New York's day without a stated reason.
//
// The sweep is re-created inside the rolled-back transaction with now() fixed
// at 2026-12-01 18:00 UTC: 8 AM on December 2 in Pacific/Kiritimati (the
// organization's zone, so the east chapter's) and 7 AM on December 1 in
// Pacific/Pago_Pago (the west chapter's).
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
const INSTANT = "2026-12-01T18:00:00Z";

live("deadline notices on each recipient's own morning", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;

  // Every function given is re-created with now() fixed at the instant.
  async function at(instant, signatures) {
    for (const signature of signatures) {
      const definition = await one("select pg_get_functiondef($1::regprocedure) v", [signature]);
      await q(definition.replace(/\b(?:pg_catalog\.)?now\(\)/giu, `('${instant}'::timestamptz)`));
    }
  }
  async function account(chapter, roles = []) {
    const id = randomUUID();
    await q("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
    await q("update public.member_profiles set chapter_id=$2, full_name='Fictional Zone Member', language='en' where id=$1", [id, chapter]);
    for (const role of roles) {
      await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await q("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }
  // A case due tomorrow on its own chapter's day.
  async function caseDueTomorrow(owner, steward, deadline) {
    const id = randomUUID();
    await q(`insert into public.member_cases(id,user_id,reference,title,case_type,articles,step,steward_user_id,status,deadline)
      values ($1,$2,$3,'Fictional schedule question','Other','','Intake',$4,'active',$5::date)`, [id, owner, `ZN-${id.slice(0, 8)}`, steward, deadline]);
    return id;
  }
  const sent = (id) => one("select deadline_notice_1_sent_at is not null v from public.member_cases where id = $1", [id]);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "deadline-notice-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID() };
    w.east = `zn-east-${w.org}`;
    w.west = `zn-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987521,null),($2,'West chapter',$2,$3,987522,$4)", [w.east, w.west, w.org, WEST]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w.eastSteward = await account(w.east, ["steward"]);
    w.westSteward = await account(w.west, ["steward"]);
    w.eastMember = await account(w.east);
    w.westMember = await account(w.west);
    await migrateLegacyStewardFixtures(db);
    // Tomorrow on each case's own day: December 3 in the east, December 2 in the west.
    w.eastCase = await caseDueTomorrow(w.eastMember, w.eastSteward, "2026-12-03");
    w.westCase = await caseDueTomorrow(w.westMember, w.westSteward, "2026-12-02");
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)", "private.case_deadline_notice_sweep(integer)", "private.staff_deadline_notice_sweep(integer)"]);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("sends from the scheduled run only where the recipient's morning has come", async () => {
    await q("select private.case_deadline_notice_sweep(8)");
    expect(await sent(w.eastCase)).toBe(true);
    expect(await sent(w.westCase)).toBe(false);
  });

  // A deadline set or changed after the morning hour waits for the next one,
  // as it did when the job ran once a day.
  it("sends nothing from the scheduled run once the recipient's morning hour has passed", async () => {
    // It is 8 AM in the east and 7 AM in the west: for a run that means 7 AM,
    // the east's hour is over.
    await q("select private.case_deadline_notice_sweep(7)");
    expect(await sent(w.eastCase)).toBe(false);
    expect(await sent(w.westCase)).toBe(true);
    await q("select private.case_deadline_notice_sweep(8)");
    expect(await sent(w.eastCase)).toBe(true);
    // The deadline moves later the same morning: once the hour is over the new date is not announced today.
    await q("update public.member_cases set deadline = '2026-12-04' where id = $1", [w.eastCase]);
    await q("select private.case_deadline_notice_sweep(7)");
    expect(await one("select deadline_notice_3_sent_at is null v from public.member_cases where id = $1", [w.eastCase])).toBe(true);
  });

  // One run each morning: a date changed at 8:10 AM is not announced again at 8:20.
  it("sends nothing from the later runs of the same morning hour", async () => {
    await q(`insert into public.organization_setting_values(organization_id, setting_key, value)
      values ($1,'features.notifications.steward_deadline_reminders','true'::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [w.org]);
    for (const signature of ["private.case_deadline_notice_sweep(integer)", "private.staff_deadline_notice_sweep(integer)"]) {
      const definition = await one("select pg_get_functiondef($1::regprocedure) v", [signature]);
      expect(definition).toContain(INSTANT);
      await q(definition.replaceAll(INSTANT, "2026-12-01T18:20:00Z"));
    }
    await q("select private.case_deadline_notice_sweep(8)");
    expect(await sent(w.eastCase)).toBe(false);
    expect(await one("select count(*)::int v from private.staff_deadline_notice_marks where deadline_id = $1", [w.eastCase])).toBe(0);
  });

  it("sends every due notice from a direct call, whatever the hour", async () => {
    await q("select private.case_deadline_notice_sweep()");
    expect(await sent(w.eastCase)).toBe(true);
    expect(await sent(w.westCase)).toBe(true);
  });

  // One mark serves the steward and the coordinator, so staff wait for the
  // morning on the deadline's own clock: 8 AM in the east, 7 AM in the west.
  it("holds a staff notice until morning on the deadline's clock, and sends it once", async () => {
    await q(`insert into public.organization_setting_values(organization_id, setting_key, value)
      values ($1,'features.notifications.steward_deadline_reminders','true'::jsonb)
      on conflict (organization_id, setting_key) do update set value = excluded.value`, [w.org]);
    const marks = async () => (await q("select deadline_id, stage, marked_at from private.staff_deadline_notice_marks where deadline_id = any($1::uuid[])", [[w.eastCase, w.westCase]])).rows;
    await q("select private.case_deadline_notice_sweep(8)");
    const morning = await marks();
    expect(morning).toMatchObject([{ deadline_id: w.eastCase, stage: 2 }]);
    await q("select private.case_deadline_notice_sweep(8)");
    expect(await marks()).toEqual(morning);
    await q("select private.case_deadline_notice_sweep()");
    expect((await marks()).map((row) => row.deadline_id).sort()).toEqual([w.eastCase, w.westCase].sort());
  });

  it("runs the deadline notice job every 15 minutes with the morning hour", async () => {
    const job = (await q("select schedule, command from cron.job where jobname = 'deadline-notices-tick'")).rows[0];
    expect(job).toEqual({ schedule: "5-50/15 * * * *", command: "select private.case_deadline_notice_sweep(8)" });
  });

  it("leaves no part 6b function on New York's day without a stated reason", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(') and line !~ 'fixed-zone:'`,
      [["private.enqueue_notification_deliveries()", "private.case_deadline_notice_sweep(integer)", "private.case_deadline_notice_sweep()", "private.staff_deadline_notice_sweep(integer)", "private.staff_deadline_notice_sweep()"]]);
    expect(rows).toEqual([]);
  });
});
