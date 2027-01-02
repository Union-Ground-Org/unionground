// @vitest-environment node
// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 6c: on a
// disposable migrated database, the usage digest and the weekly issue digest
// run for each organization from 9 AM on its own clock (Monday, for the issue
// digest); the weeks and four-week blocks of both are on the report clock, so
// a new zone overlaps no stored week; each organization still gets
// one digest per window; the visit clean-ups delete no more than before; the
// jobs run so every zone's morning is reached; while the switch is held every
// organization reads New York's zone as before; and no part 6c function reads
// New York's day without a stated reason.
//
// The generators are re-created inside the rolled-back transaction with now()
// fixed at each instant, and run as their jobs run them:
// - 2026-11-29 19:30 UTC is 9:30 AM on Monday November 30 in
//   Pacific/Kiritimati (the east organization), 8:30 AM on Sunday November 29
//   in Pacific/Pago_Pago (the west organization) and 2:30 PM on Sunday in New
//   York.
// - 2026-11-30 20:30 UTC is 9:30 AM on Monday November 30 in Pago Pago and
//   10:30 AM on Tuesday December 1 in Kiritimati.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const USAGE_DIGEST = "features.analytics.ai_usage_digest";
const ISSUE_DIGEST = "features.intelligence.weekly_digest";
const EAST = "Pacific/Kiritimati";
const WEST = "Pacific/Pago_Pago";
const EAST_MORNING = "2026-11-29T19:30:00Z";
const WEST_MORNING = "2026-11-30T20:30:00Z";
const USAGE_JOB = "analytics-usage-digest";
const ISSUE_JOB = "issue-intelligence-weekly-digest";
const GENERATORS = [
  "private.generate_analytics_usage_digests(timestamp with time zone,integer,boolean)",
  "private.generate_issue_intelligence_weekly_digests(timestamp with time zone,integer,boolean)",
];
const PART_6C = [
  ...GENERATORS,
  "private.usage_digest_windows(text,date)",
  "private.usage_digest_bucket(uuid,date,date,integer)",
  "private.usage_digest_window_publishable(uuid,date,date,integer,text)",
  "private.issue_digest_completed_week(uuid,timestamp with time zone)",
  "private.issue_intelligence_family_signal(uuid,text,timestamp with time zone,integer,timestamp with time zone,timestamp with time zone)",
];
// The newest four completed weeks and two completed four-week blocks on a
// Monday November 30, and on New York's Sunday November 29.
const MONDAY_WINDOWS = [
  { period: "monthly", window_start: "2026-10-05", window_end: "2026-11-29" },
  { period: "weekly", window_start: "2026-11-02", window_end: "2026-11-29" },
];
const NEW_YORK_SUNDAY_WINDOWS = [
  { period: "monthly", window_start: "2026-09-07", window_end: "2026-11-01" },
  { period: "weekly", window_start: "2026-10-26", window_end: "2026-11-22" },
];

live("digests on each organization's own zone", () => {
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
  // A job's own command, at the instant.
  async function run(job, instant) {
    await at(instant, GENERATORS);
    const command = await one("select command v from cron.job where jobname = $1", [job]);
    expect(command, job).toBeTruthy();
    await q(command.replace(/\bpg_catalog\.now\(\)/gu, `'${instant}'::timestamptz`));
  }
  const usageDigests = async (org) => (await q(
    "select period, window_start::text, window_end::text from private.analytics_usage_digests where organization_id = $1 order by period",
    [org],
  )).rows;
  const usageVisits = async (org) => (await q(
    "select period || ' ' || window_start::text as v from private.analytics_usage_digest_visits where organization_id = $1 order by 1",
    [org],
  )).rows.map((row) => row.v);
  const issueVisits = async (org) => (await q(
    "select window_start::text as v from private.issue_intelligence_digest_visits where organization_id = $1 order by 1",
    [org],
  )).rows.map((row) => row.v);
  // The clocks the usage digest's published weeks are counted on, from October 5.
  const recordReportClocks = (now = "2026-10-01T16:00:00Z") => q("select private.record_report_clocks($1::timestamptz)", [now]);
  const hold = () => q("update public.platform_setting_definitions set release_at = 'infinity' where key = $1", [SWITCH]);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "digest-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w = { east: randomUUID(), west: randomUUID() };
    w.chapter = `dz-east-${w.east}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional East Local',$2),($3::uuid,$3::text,'Fictional West Local',$4)",
      [w.east, EAST, w.west, WEST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$2,987531,null)", [w.chapter, w.east]);
    for (const org of [w.east, w.west]) {
      for (const key of [USAGE_DIGEST, ISSUE_DIGEST]) {
        await q(`insert into public.organization_setting_values(organization_id, setting_key, value) values ($1,$2,'true'::jsonb)
          on conflict (organization_id, setting_key) do update set value = excluded.value`, [org, key]);
      }
    }
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("makes the usage digest from each organization's own 9 AM, on its own weeks, once per window", async () => {
    await recordReportClocks();
    await run(USAGE_JOB, EAST_MORNING);
    expect(await usageDigests(w.east)).toEqual(MONDAY_WINDOWS);
    expect(await usageDigests(w.west)).toEqual([]);
    expect(await usageVisits(w.east)).toEqual(["monthly 2026-10-05", "weekly 2026-11-02"]);

    // The west organization's morning, a day later: it gets its own windows,
    // and the east organization, already visited for them, is not visited again.
    await run(USAGE_JOB, WEST_MORNING);
    expect(await usageDigests(w.west)).toEqual(MONDAY_WINDOWS);
    expect(await usageVisits(w.west)).toEqual(["monthly 2026-10-05", "weekly 2026-11-02"]);
    expect(await usageDigests(w.east)).toEqual(MONDAY_WINDOWS);
    expect(await usageVisits(w.east)).toEqual(["monthly 2026-10-05", "weekly 2026-11-02"]);
  });

  it("makes the issue digest from each organization's own Monday 9 AM, for its own completed week, once", async () => {
    await recordReportClocks();
    await run(ISSUE_JOB, EAST_MORNING);
    expect(await issueVisits(w.east)).toEqual(["2026-11-23"]);
    expect(await issueVisits(w.west)).toEqual([]);

    await run(ISSUE_JOB, WEST_MORNING);
    expect(await issueVisits(w.west)).toEqual(["2026-11-23"]);
    expect(await issueVisits(w.east)).toEqual(["2026-11-23"]);
  });

  it("reads each organization's weeks, blocks and counts on its zone", async () => {
    await recordReportClocks();
    const windows = async (period, instant, org) => (await q(
      "select bucket_start::text, bucket_end::text from private.usage_digest_windows($1, private.report_day($3, null, $2::timestamptz)) order by bucket_start",
      [period, instant, org],
    )).rows.map((row) => `${row.bucket_start}..${row.bucket_end}`);
    expect(await windows("weekly", EAST_MORNING, w.east)).toEqual(["2026-11-02..2026-11-08", "2026-11-09..2026-11-15", "2026-11-16..2026-11-22", "2026-11-23..2026-11-29"]);
    expect(await windows("weekly", EAST_MORNING, w.west)).toEqual(["2026-10-26..2026-11-01", "2026-11-02..2026-11-08", "2026-11-09..2026-11-15", "2026-11-16..2026-11-22"]);
    expect(await windows("monthly", EAST_MORNING, w.east)).toEqual(["2026-10-05..2026-11-01", "2026-11-02..2026-11-29"]);
    expect(await windows("monthly", EAST_MORNING, w.west)).toEqual(["2026-09-07..2026-10-04", "2026-10-05..2026-11-01"]);

    const week = async (instant, org) => (await q(
      "select window_start::text, window_end::text, ends_at from private.issue_digest_completed_week($2, $1::timestamptz)",
      [instant, org],
    )).rows[0];
    const east = await week(EAST_MORNING, w.east);
    expect([east.window_start, east.window_end, east.ends_at.toISOString()]).toEqual(["2026-11-23", "2026-11-29", "2026-11-29T10:00:00.000Z"]);
    const west = await week(WEST_MORNING, w.west);
    expect([west.window_start, west.window_end, west.ends_at.toISOString()]).toEqual(["2026-11-23", "2026-11-29", "2026-11-30T11:00:00.000Z"]);

    // Twenty-five people look at the east organization's pages at 12:30 AM on
    // Monday November 30 there (5:30 AM Sunday in New York): after its week of
    // November 23 to 29, though inside New York's.
    await q("set local session_replication_role = replica");
    await q(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1, u.id, $2, 'page_view', 'dz|' || u.id::text, '2026-11-29T10:30:00Z'
        from (select gen_random_uuid() as id from generate_series(1, 25)) u`, [w.east, w.chapter]);
    await q("set local session_replication_role = origin");
    const bucket = () => one("select private.usage_digest_bucket($1, '2026-11-23', '2026-11-29', 25) v", [w.east]);
    const publishable = () => one("select private.usage_digest_window_publishable($1, '2026-11-23', '2026-11-29', 25, 'page_view') v", [w.east]);
    expect(await bucket()).toMatchObject({ suppressed: true });
    expect(await publishable()).toBe(false);
    // With no clock on record its weeks are New York's, and the week holds them.
    await q("delete from private.report_clock_changes");
    expect(await bucket()).toMatchObject({ suppressed: false, actors: 25 });
    expect(await publishable()).toBe(true);
  });

  it.each([["east", EAST], ["west", WEST]])("counts every person in exactly one week when an organization's clock moves far %s", async (side, name) => {
    // Every hour of the week before the change, the week after it and the
    // hours between the two midnights.
    await recordReportClocks("2026-11-18T16:00:00Z");
    const org = w[side];
    expect(await one("select time_zone v from private.report_clock_changes where organization_id = $1", [org])).toBe(name);
    const bounds = (await q(`select private.report_day_start($1, null, '2026-11-16') as a, private.report_day_start($1, null, '2026-11-23') as b,
      private.report_day_start($1, null, '2026-11-24') as c, private.report_day_start($1, null, '2026-11-30') as d`, [org])).rows[0];
    // The change begins when New York's week ends; the week after it ends on the new clock.
    expect(bounds.b.toISOString()).toBe("2026-11-23T05:00:00.000Z");
    expect(bounds.d.toISOString()).toBe(side === "east" ? "2026-11-29T10:00:00.000Z" : "2026-11-30T11:00:00.000Z");
    await q("set local session_replication_role = replica");
    await q(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1, gen_random_uuid(), $2, 'page_view', 'dz|' || n || '|' || h, $3::timestamptz + make_interval(hours => h)
        from generate_series(1, 25) n, generate_series(0, (extract(epoch from $4::timestamptz - $3::timestamptz) / 3600)::integer - 1) h`, [org, w.chapter, bounds.a, bounds.d]);
    await q("set local session_replication_role = origin");
    const hours = (await one("select count(*)::int v from public.organization_engagement_events where organization_id = $1", [org])) / 25;
    const people = async (from, to) => (await one("select count(distinct user_id)::int v from public.organization_engagement_events where organization_id = $1 and occurred_at >= private.report_day_start($1, null, $2::date) and occurred_at < private.report_day_start($1, null, $3::date)", [org, from, to]));
    expect((await people("2026-11-16", "2026-11-23")) + (await people("2026-11-23", "2026-11-30"))).toBe(hours * 25);
    // The digest's own buckets read those same bounds.
    for (const [from, to, next] of [["2026-11-16", "2026-11-22", "2026-11-23"], ["2026-11-23", "2026-11-29", "2026-11-30"]]) {
      const bucket = await one("select private.usage_digest_bucket($1, $2::date, $3::date, 25) v", [org, from, to]);
      expect(bucket.actors).toBe(await one("select private.usage_digest_floored($1::bigint) v", [await people(from, next)]));
    }
  });

  it.each([["east", EAST], ["west", WEST]])("counts every question in exactly one issue digest week when an organization's clock moves far %s", async (side, name) => {
    await recordReportClocks("2026-11-18T16:00:00Z");
    const org = w[side];
    const week = async (instant) => (await q("select * from private.issue_digest_completed_week($1, $2::timestamptz)", [org, instant])).rows[0];
    const last = await week("2026-11-23T06:00:00Z");
    const first = await week("2026-11-30T12:00:00Z");
    expect(last.ends_at.toISOString()).toBe("2026-11-23T05:00:00.000Z");
    expect(first.ends_at.toISOString()).toBe(side === "east" ? "2026-11-29T10:00:00.000Z" : "2026-11-30T11:00:00.000Z");
    expect([first.prior_starts_at, first.starts_at]).toEqual([last.starts_at, last.ends_at]);
    // One question in every hour from the start of the last week on the old
    // clock to the end of the first week on the new one.
    await q("set local session_replication_role = replica");
    await q(`insert into public.member_qa_questions(organization_id,chapter_id,author_user_id,title,body,created_at,updated_at)
      select $1, $2, gen_random_uuid(), 'What are my contract rights?', 'A fictional overtime question.', h, h
        from generate_series($3::timestamptz + interval '30 minutes', $4::timestamptz, interval '1 hour') h`, [org, w.chapter, last.starts_at, first.ends_at]);
    await q("set local session_replication_role = origin");
    const counted = async (bounds) => one(`select (private.issue_intelligence_family_signal($1, 'contract_rights_confusion', $2, 7, $3, $4) #>> '{evidence,qa}')::int v`,
      [org, bounds.ends_at, bounds.starts_at, bounds.prior_starts_at]);
    const hours = (from, to) => (to - from) / 3_600_000;
    expect(await counted(last)).toBe(hours(last.starts_at, last.ends_at));
    expect(await counted(first)).toBe(hours(first.starts_at, first.ends_at));
    expect((await counted(last)) + (await counted(first))).toBe(await one("select count(*)::int v from public.member_qa_questions where organization_id = $1", [org]));
  });

  // Pago Pago's week ends at 1 AM on Tuesday in Kiritimati.
  it("still makes the last week's issue digest when the old clock's week ends after the new clock's Monday", async () => {
    await recordReportClocks();
    await q("update public.organizations set time_zone = $2 where id = $1", [w.west, EAST]);
    await recordReportClocks("2026-11-18T16:00:00Z");
    await run(ISSUE_JOB, "2026-11-22T19:38:00Z");
    expect(await issueVisits(w.west)).toEqual([]);
    await run(ISSUE_JOB, "2026-11-23T11:08:00Z");
    expect(await issueVisits(w.west)).toEqual(["2026-11-16"]);
  });

  it("while the switch is held, runs every organization on New York's morning and weeks, as before", async () => {
    await hold();
    await run(USAGE_JOB, EAST_MORNING);
    expect(await usageDigests(w.east)).toEqual(NEW_YORK_SUNDAY_WINDOWS);
    expect(await usageDigests(w.west)).toEqual(NEW_YORK_SUNDAY_WINDOWS);
    // Sunday in New York: no organization's issue digest.
    await run(ISSUE_JOB, EAST_MORNING);
    expect(await issueVisits(w.east)).toEqual([]);
    expect(await issueVisits(w.west)).toEqual([]);
  });

  it("deletes no visit mark the New York floors kept", async () => {
    // On November 29 (UTC and New York) the old floors were 2026-08-09 (112
    // days) and 2026-09-21 (56 days before New York's completed week).
    await q(`insert into private.analytics_usage_digest_visits(organization_id, period, window_start)
      values ($1, 'weekly', '2026-08-09'), ($1, 'weekly', '2026-08-07')`, [w.west]);
    await q(`insert into private.issue_intelligence_digest_visits(organization_id, window_start)
      values ($1, '2026-09-21'), ($1, '2026-09-14')`, [w.west]);
    await run(USAGE_JOB, EAST_MORNING);
    await run(ISSUE_JOB, EAST_MORNING);
    expect(await usageVisits(w.west)).toEqual(["weekly 2026-08-09"]);
    expect(await issueVisits(w.west)).toEqual(["2026-09-21"]);
  });

  it("runs the jobs so every zone's morning is reached", async () => {
    const job = async (name) => (await q("select schedule, command from cron.job where jobname = $1", [name])).rows[0];
    expect(await job(USAGE_JOB)).toEqual({ schedule: "7-47/20 * * * *", command: "select private.generate_analytics_usage_digests(pg_catalog.now(), 200, false)" });
    expect(await job(ISSUE_JOB)).toEqual({ schedule: "8-58/10 * * * 0,1,2", command: "select private.generate_issue_intelligence_weekly_digests(pg_catalog.now(), 200, false)" });
  });

  it("drops the window helpers' New York forms", async () => {
    for (const gone of ["private.usage_digest_windows(text,timestamp with time zone)", "private.issue_digest_completed_week(timestamp with time zone)",
      "private.issue_intelligence_family_signal(uuid,text,timestamp with time zone,integer)"]) {
      expect(await one("select pg_catalog.to_regprocedure($1) is null v", [gone]), gone).toBe(true);
    }
  });

  it("leaves no part 6c function on New York's day without a stated reason", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(') and line !~ 'fixed-zone:'`, [PART_6C]);
    expect(rows).toEqual([]);
  });
});
