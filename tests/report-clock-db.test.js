// @vitest-environment node
// REQ-UG-TIME-ZONES-PER-GROUP-20261122 (#9446), published figures: a
// group's reports move to its own clock at the end of a running week, every
// instant falls on exactly one report day, and no past period moves.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { filesAfterCaseWords, findMigrationName } from "./helpers/migration.js";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const ZONES = ["America/Los_Angeles", "America/Phoenix", "Europe/Berlin", "Asia/Kolkata", "Asia/Kathmandu",
  "Asia/Tokyo", "Australia/Sydney", "Australia/Lord_Howe", "Pacific/Chatham", "Pacific/Kiritimati", "Pacific/Pago_Pago"];
// Wednesday, 11 AM in New York; the running report week ends Monday March 8, 2027, 5:00 AM UTC.
const WEDNESDAY = "2027-03-03T16:00:00Z";

live("the report clock", () => {
  let db;
  let org;
  const q = (text, values = []) => db.query(text, values);
  const one = async (text, values = []) => (await q(text, values)).rows[0]?.v;
  const setRelease = (released) => q("update public.platform_setting_definitions set release_at = $2 where key = $1", [SWITCH, released ? null : "infinity"]);
  const zone = (table, id, name) => q(`update public.${table} set time_zone = $2 where id = $1`, [id, name]);
  const record = (now) => one("select private.record_report_clocks($1::timestamptz) v", [now]);
  const changes = async () => (await q("select chapter_id, starts_on::text, starts_at, time_zone from private.report_clock_changes where organization_id = $1 order by chapter_id nulls first, starts_on", [org])).rows
    .map((row) => [row.chapter_id, row.starts_on, row.starts_at.toISOString(), row.time_zone]);
  const inSavepoint = async (sql) => {
    await q("savepoint attempt");
    try { await q(sql); } finally { await q("rollback to savepoint attempt"); }
  };
  const day = (chapter, at) => one("select private.report_day($1,$2,$3::timestamptz)::text v", [org, chapter, at]);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "report-clock-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    org = randomUUID();
    await q("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional Report Local')", [org]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1 || '-a','A',$1 || '-a',$1::uuid,987601),($1 || '-b','B',$1 || '-b',$1::uuid,987602)", [org]);
    await setRelease(true);
  }, 120_000);
  afterEach(async () => {
    await q("rollback").catch(() => {});
    await db.end();
  });

  it("records nothing and keeps New York's calendar while the switch is held", async () => {
    await zone("organizations", org, "Asia/Tokyo");
    await setRelease(false);
    await record(WEDNESDAY);
    expect(await changes()).toEqual([]);
    expect(await day(`${org}-a`, "2027-03-04T04:59:59Z")).toBe("2027-03-03");
    expect(await day(`${org}-a`, "2027-03-04T05:00:00Z")).toBe("2027-03-04");
  });

  it("takes a new clock when the running week ends on the old one", async () => {
    await zone("organizations", org, "America/Los_Angeles");
    await record(WEDNESDAY);
    expect(await changes()).toEqual([[null, "2027-03-08", "2027-03-08T05:00:00.000Z", "America/Los_Angeles"]]);
    // The three hours between the two midnights belong to the first new day.
    expect(await day(null, "2027-03-08T04:59:59Z")).toBe("2027-03-07");
    expect(await day(null, "2027-03-08T05:00:00Z")).toBe("2027-03-08");
    expect(await day(null, "2027-03-09T07:59:59Z")).toBe("2027-03-08");
    expect(await day(null, "2027-03-09T08:00:00Z")).toBe("2027-03-09");
    // A second run in the same state adds nothing.
    expect(await record("2027-03-05T10:23:00Z")).toBe(0);
  });

  it.each(ZONES)("puts every instant on one report day through a change to %s", async (name) => {
    const past = (await q("select d::date::text d, private.report_day_start($1,null,d::date) at from generate_series('2027-02-01'::date,'2027-03-07','1 day') d", [org])).rows;
    await zone("organizations", org, name);
    await record(WEDNESDAY);
    // No period before the change moves, for a reader who asks again after it.
    expect((await q("select d::date::text d, private.report_day_start($1,null,d::date) at from generate_series('2027-02-01'::date,'2027-03-07','1 day') d", [org])).rows).toEqual(past);
    const { rows } = await q(`
      with t as (select at, private.report_day($1,null,at) d from generate_series('2027-03-01T00:00Z'::timestamptz,'2027-04-12T00:00Z','15 minutes') at)
      select count(*) filter (where not (private.report_day_start($1,null,d) <= at and at < private.report_day_start($1,null,d + 1)))::int as outside,
        count(*) filter (where next_day - d not in (0,1))::int as jumps
      from (select at, d, lead(d,1,d) over (order by at) next_day from t) s`, [org]);
    expect(rows[0]).toEqual({ outside: 0, jumps: 0 });
  });

  it("lets a chapter follow the organization until it has a clock of its own", async () => {
    await zone("organizations", org, "America/Los_Angeles");
    await zone("chapters", `${org}-b`, "Asia/Tokyo");
    await record(WEDNESDAY);
    expect((await changes()).map((row) => [row[0], row[3]])).toEqual([[null, "America/Los_Angeles"], [`${org}-b`, "Asia/Tokyo"]]);
    expect(await day(`${org}-a`, "2027-03-10T07:00:00Z")).toBe("2027-03-09");
    expect(await day(`${org}-b`, "2027-03-10T07:00:00Z")).toBe("2027-03-10");
    // Clearing it later returns the chapter to the organization's clock, again at a week's end.
    await zone("chapters", `${org}-b`, null);
    await record("2027-03-17T16:00:00Z");
    expect((await changes()).at(-1)).toEqual([`${org}-b`, "2027-03-22", "2027-03-21T15:00:00.000Z", "America/Los_Angeles"]);
  });

  it("replaces a change that has not begun, and leaves one that has", async () => {
    await zone("organizations", org, "America/Los_Angeles");
    await record(WEDNESDAY);
    await zone("organizations", org, "Europe/Berlin");
    await record("2027-03-05T16:00:00Z");
    expect(await changes()).toEqual([[null, "2027-03-08", "2027-03-08T05:00:00.000Z", "Europe/Berlin"]]);
    await zone("organizations", org, "Asia/Tokyo");
    await record("2027-03-09T16:00:00Z");
    expect((await changes()).map((row) => [row[1], row[3]])).toEqual([["2027-03-08", "Europe/Berlin"], ["2027-03-15", "Asia/Tokyo"]]);
  });

  it("counts a connections quarter and a weekly snapshot on the report clock", async () => {
    await zone("organizations", org, "Pacific/Kiritimati");
    await record("2027-03-03T16:00:00Z");
    const quarter = (await q("select * from private.chapter_connection_previous_quarter($1,$2)", [org, `${org}-a`])).rows[0];
    expect(quarter.ends_at.getTime()).toBeGreaterThan(quarter.starts_at.getTime());
    // Monday March 15 begins in Kiritimati at 10:00 UTC on Sunday March 14.
    await one("select private.take_pulse_weekly_snapshots($1::timestamptz)", ["2027-03-14T10:23:00Z"]);
    expect((await q("select distinct week_start::text w from private.pulse_weekly_snapshots where organization_id = $1", [org])).rows).toEqual([{ w: "2027-03-08" }]);
  });

  // A later migration may restate private.pulse_chart_values, which calls the report clock.
  it("cannot be undone underneath a later change to one of its functions", async () => {
    const rollbackOf = (name) => readFileSync(`supabase/rollback/${findMigrationName(name)}`, "utf8")
      .replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
    const undo = rollbackOf("group_clocks_for_notices_reports_and_reminders");
    // #16132 gives both deadline sweeps and the queue a later version, and #15743 the queue one more; #15981 changes two searches of #15743. The later files come out first.
    await expect(inSavepoint(undo)).rejects.toThrow(/is not the version 20261221067071 installed/);
    // #16097 with #16077 changes both sweeps and the queue after all of them, and sends through a function of #15743.
    // What stands on it (#16791 and later) comes out before it.
    for (const name of filesStandingOn("event_poll_and_minutes_notices_in_portions")) await db.query(rollbackOf(name));
    await db.query(rollbackOf("event_poll_and_minutes_notices_in_portions"));
    // #16459 replaces the case reader of #15743.
    await db.query(rollbackOf("coordinator_queue_lists_every_covered_chapter"));
    // #16125 and #16131 replace the case history of #15743.
    // What stands on them goes off first, newest first.
    for (const name of [...filesAfterCaseWords()].reverse()) await db.query(rollbackOf(name));
    await db.query(rollbackOf("case_words_and_changes_ask_who_can_open_the_case"));
    // #16383 changes one of those searches again.
    await db.query(rollbackOf("name_searches_nothing_left_after_folding"));
    await db.query(rollbackOf("name_searches_in_a_very_large_chapter"));
    await db.query(rollbackOf("name_searches_accent_typed_alone"));
    await db.query(rollbackOf("name_searches_find_accents"));
    await db.query(rollbackOf("large_chapters_read_and_notify_in_time"));
    await db.query(rollbackOf("deadline_alerts_have_their_own_limit"));
    // #16532 changes the undo of a reminder that this file restated.
    await db.query(rollbackOf("channel_reminders_conversation_unions_and_topic_rule"));
    // #15725 replaces the saved chart figures.
    await db.query(rollbackOf("pulse_charts_hide_one_person_and_never_say_zero_cases"));
    await db.query("savepoint installed");
    const body = (await db.query("select pg_get_functiondef('private.pulse_chart_values(jsonb,text,text)'::regprocedure) v")).rows[0].v;
    const later = body.replace(/\nbegin\n/iu, "\nbegin\n  -- a later migration\n");
    expect(later).not.toBe(body);
    await db.query(later);
    await expect(db.query(undo)).rejects.toThrow(/private\.pulse_chart_values\(jsonb,text,text\) is not the version 20261221067071 installed/);
    await db.query("rollback to savepoint installed");
    await db.query(undo);
    expect((await db.query("select to_regprocedure('private.report_day(uuid,text,timestamptz)') v")).rows[0].v).toBeNull();
  }, 120_000);

  it("leaves no published reader on New York's calendar", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name from pg_catalog.pg_proc p
      where p.oid = any($1::regprocedure[]) and pg_catalog.regexp_replace(p.prosrc, '[^\\n]*-- fixed-zone: names[^\\n]*', '', 'g') ~ 'America/New_York|eastern_day\\s*\\('`, [[
      "public.get_pulse_casework(text)", "public.get_pulse_days_to_resolve(text)", "public.get_pulse_resolution_rate(text)", "public.get_pulse_open_overdue(text)",
      "public.get_pulse_history(text,integer)", "private.pulse_casework_rows(uuid,text)", "private.pulse_days_to_resolve_owners(uuid,text,date[])",
      "private.pulse_chart_values(jsonb,text,text)", "private.take_pulse_weekly_snapshots(timestamptz)", "public.get_chapter_standing()",
      "private.chapter_connection_previous_quarter(uuid,text)", "public.set_chapter_connection_source_tags(text,text,text,uuid,text[])",
      "public.get_member_union_statistics()", "public.get_member_engagement_snapshot()", "private.quarterly_survey_gate_state(uuid)"]]);
    expect(rows).toEqual([]);
  });
});
