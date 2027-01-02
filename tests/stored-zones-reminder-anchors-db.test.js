// @vitest-environment node
// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446): a loader's case,
// step, flag and dues rows take their group's zone, and a personal reminder
// keeps the clock time it was set for across daylight changes, short months
// and a change of the person's group clock.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";

live("stored zones and reminder anchors", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;
  const release = (on) => q("update public.platform_setting_definitions set release_at = $2 where key = $1", [SWITCH, on ? null : "infinity"]);
  const groupZone = (name) => q("update public.organizations set time_zone = $2 where id = $1", [w.org, name]);
  // The functions that read the clock, with now() fixed at an instant.
  async function at(instant, signatures) {
    for (const signature of signatures) {
      const definition = await one("select pg_get_functiondef($1::regprocedure) v", [signature]);
      await q(definition.replace(/\b(?:pg_catalog\.)?now\(\)|\('[^']+'::timestamptz\)/giu, `('${instant}'::timestamptz)`));
    }
  }
  const clock = (instant) => at(instant, ["private.dispatch_due_workflow_reminders(integer)", "private.follow_personal_reminder_clocks()"]);
  const seed = (fields) => one(`insert into public.member_message_reminders
    (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone, local_anchor, occurrence)
    values ($1,'personal','Call the hall','', $2,'scheduled',$3,'me',$4,$5,$6) returning id v`,
  [w.member, fields.at, fields.rule ?? "daily", fields.zone, fields.anchor ?? null, fields.anchor ? fields.step ?? 0 : null]);
  const pending = async () => (await q(`select remind_at, time_zone, local_anchor::text, occurrence from public.member_message_reminders
    where owner_id = $1 and status = 'scheduled' order by remind_at`, [w.member])).rows.map((row) => [row.remind_at.toISOString(), row.time_zone, row.local_anchor, row.occurrence]);
  async function deliver(instant) {
    await clock(instant);
    expect(await one("select private.dispatch_due_workflow_reminders(100) v")).toMatchObject({ error: false });
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "stored-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID(), member: randomUUID() };
    w.chapter = `sz-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local','America/Los_Angeles')", [w.org]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Coast chapter',$1,$2,987611)", [w.chapter, w.org]);
    await q("insert into auth.users(id,email) values ($1,$2)", [w.member, `${w.member}@example.invalid`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, w.member]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member, w.chapter]);
    await q("update public.member_profiles set chapter_id = $2, language = 'en' where id = $1", [w.member, w.chapter]);
    await release(true);
  }, 120_000);
  afterEach(async () => {
    await q("rollback").catch(() => {});
    await db.end();
  });

  it("gives a loader's rows their group's zone and keeps a zone the loader names", async () => {
    await q("set local session_replication_role = replica");
    const add = async (columns = "", value = "") => one(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,articles,step,status${columns})
      values (gen_random_uuid(),$1,$2,$3,'SZ-' || gen_random_uuid(),'Fictional question','Other','','Intake','active'${value}) returning time_zone v`, [w.member, w.org, w.chapter]);
    expect(await add()).toBe("America/Los_Angeles");
    expect(await add(",time_zone", ",'Asia/Tokyo'")).toBe("Asia/Tokyo");
    await release(false);
    expect(await add()).toBe("America/New_York");
  });

  it("has no New York default left on a stored deadline zone, and no marker in a row", async () => {
    for (const table of ["member_cases", "casework_deadlines", "casework_retaliation_flags", "dues_obligations"]) {
      expect(await one("select column_default v from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'time_zone'", [table])).toBe("''::text");
      expect(await one(`select count(*)::int v from public.${table} where time_zone = ''`)).toBe(0);
    }
  });

  // 2:30 AM does not exist in Los Angeles on March 14, 2027.
  it("returns to the set clock time after a skipped hour", async () => {
    await seed({ at: "2027-03-13T10:30:00Z", zone: "America/Los_Angeles", anchor: "2027-03-13 02:30" });
    await deliver("2027-03-13T10:31:00Z");
    expect(await pending()).toEqual([["2027-03-14T10:30:00.000Z", "America/Los_Angeles", "2027-03-13 02:30:00", 1]]);
    await deliver("2027-03-14T10:31:00Z");
    expect((await pending())[0].slice(0, 1)).toEqual(["2027-03-15T09:30:00.000Z"]);
  });

  it("returns to the 31st after a short month", async () => {
    await seed({ at: "2027-01-31T17:00:00Z", rule: "monthly", zone: "America/Los_Angeles", anchor: "2027-01-31 09:00" });
    await deliver("2027-01-31T17:01:00Z");
    expect((await pending())[0][0]).toBe("2027-02-28T17:00:00.000Z");
    await deliver("2027-02-28T17:01:00Z");
    expect((await pending())[0][0]).toBe("2027-03-31T16:00:00.000Z");
  });

  it("moves a pending reminder to the new group clock", async () => {
    await seed({ at: "2027-05-11T16:00:00Z", zone: "America/Los_Angeles", anchor: "2027-05-10 09:00", step: 1 });
    await groupZone("Europe/Berlin");
    await clock("2027-05-10T18:00:00Z");
    expect(await one("select private.follow_personal_reminder_clocks() v")).toBe(1);
    expect(await pending()).toEqual([["2027-05-11T07:00:00.000Z", "Europe/Berlin", "2027-05-10 09:00:00", 1]]);
    expect(await one("select private.follow_personal_reminder_clocks() v")).toBe(0);
  });

  // 9 AM in Berlin has already passed when the clock changes at 10 AM UTC.
  it("keeps the pending instant once when the move would pass now, then uses the new clock", async () => {
    await seed({ at: "2027-05-11T16:00:00Z", zone: "America/Los_Angeles", anchor: "2027-05-10 09:00", step: 1 });
    // Isolate the reminder's notice from this edition's account welcome.
    await q("delete from public.member_notifications where user_id = $1", [w.member]);
    await groupZone("Europe/Berlin");
    await deliver("2027-05-11T10:00:00Z");
    expect((await pending())[0].slice(0, 2)).toEqual(["2027-05-11T16:00:00.000Z", "America/Los_Angeles"]);
    await deliver("2027-05-11T16:01:00Z");
    expect(await pending()).toEqual([["2027-05-12T07:00:00.000Z", "Europe/Berlin", "2027-05-10 09:00:00", 2]]);
    expect(await one("select count(*)::int v from public.member_notifications where user_id = $1", [w.member])).toBe(1);
  });

  // Pago Pago to Kiritimati is 25 hours: the next local 9 AM falls before the one just delivered.
  it("never schedules a repeat at or before the one it follows", async () => {
    await seed({ at: "2027-05-10T20:00:00Z", zone: "Pacific/Pago_Pago", anchor: "2027-05-10 09:00" });
    await groupZone("Pacific/Kiritimati");
    await deliver("2027-05-10T20:01:00Z");
    expect((await pending())[0].slice(0, 2)).toEqual(["2027-05-11T19:00:00.000Z", "Pacific/Kiritimati"]);
  });

  it("keeps an older reminder's instant and starts its repeats from it on the home clock", async () => {
    await seed({ at: "2027-05-11T00:00:00Z", zone: "Asia/Tokyo" });
    await clock("2027-05-10T12:00:00Z");
    expect(await one("select private.follow_personal_reminder_clocks() v")).toBe(0);
    await deliver("2027-05-11T00:01:00Z");
    expect(await pending()).toEqual([["2027-05-12T00:00:00.000Z", "America/Los_Angeles", "2027-05-10 17:00:00", 1]]);
  });

  it("keeps the instant and the clock of a reminder whose owner has left the group", async () => {
    await seed({ at: "2027-05-11T16:00:00Z", zone: "America/Los_Angeles", anchor: "2027-05-10 09:00", step: 1 });
    await q("update public.organization_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [w.member]);
    expect(await one("select private.person_time_zone($1) v", [w.member])).toBe("America/New_York");
    await clock("2027-05-10T18:00:00Z");
    expect(await one("select private.follow_personal_reminder_clocks() v")).toBe(0);
    expect((await pending())[0].slice(0, 2)).toEqual(["2027-05-11T16:00:00.000Z", "America/Los_Angeles"]);
    await deliver("2027-05-11T16:01:00Z");
    expect((await pending())[0].slice(0, 2)).toEqual(["2027-05-12T16:00:00.000Z", "America/Los_Angeles"]);
  });

  it("gives a person their reminder's clock time and repeat number in their own export", async () => {
    await seed({ at: "2027-03-20T16:00:00Z", zone: "America/Los_Angeles", anchor: "2027-03-01 09:00", step: 19 });
    const rows = await one("select private.account_lifecycle_export_member_message_reminders($1) v", [w.member]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ local_anchor: "2027-03-01T09:00:00", occurrence: 19 });
    // Every column the manifest lists for the export is in it.
    const listed = await one(`select export_columns v from private.account_lifecycle_manifest
      where schema_name = 'public' and table_name = 'member_message_reminders' and user_column = 'owner_id'`);
    expect(Object.keys(rows[0]).sort()).toEqual([...listed].sort());
  });

  it("steps from the last instant, with no anchor, while the switch is held", async () => {
    await release(false);
    await seed({ at: "2027-01-31T14:00:00Z", rule: "monthly", zone: "America/New_York" });
    await deliver("2027-01-31T14:01:00Z");
    expect(await pending()).toEqual([["2027-02-28T14:00:00.000Z", "America/New_York", null, null]]);
  });
});
