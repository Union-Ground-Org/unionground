// @vitest-environment node
// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 6a's current
// weeks: a weekly question belongs to its chapter's week. The rewards summary
// counts no weeks here, so it is not among the week readers. The day reader is re-created
// inside the rolled-back transaction with now() fixed where the two chapters
// sit on different dates: Pacific/Kiritimati (the organization's zone, so the
// east chapter's) is UTC+14 and Pacific/Pago_Pago (the west chapter's) UTC-11.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.governance.group_time_zones";
const EAST = "Pacific/Kiritimati";
const WEST = "Pacific/Pago_Pago";
const WEEK_READERS = [
  "public.get_member_referral_summary()", "private.award_steward_interaction()", "private.pay_waiting_member_referrals(uuid)",
  "public.list_weekly_questions()", "public.submit_weekly_question(text)", "public.submit_weekly_poll_question(text,jsonb)",
  "public.promote_weekly_question(uuid)", "public.boost_weekly_question(uuid)",
  "public.evaluate_contextual_pulse_in_context(text,uuid,integer,integer)",
];

live("weeks on each group's own clock", () => {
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
  async function as(user, sql, params = []) {
    await q("savepoint reader_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: w.sessions[user], aal: "aal2" })]);
      await q("set local role authenticated");
      const result = await q(sql, params);
      await q("reset role");
      await q("release savepoint reader_call");
      return { data: result.rows[0]?.data };
    } catch (error) {
      await q("rollback to savepoint reader_call");
      await q("release savepoint reader_call");
      return { code: error.code, message: error.message };
    }
  }
  async function account(chapter) {
    const id = randomUUID();
    w.sessions[id] = randomUUID();
    await q("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, id]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
    await q("update public.member_profiles set chapter_id=$2, full_name='Fictional Zone Member', language='en' where id=$1", [id, chapter]);
    await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [w.sessions[id], id]);
    await q("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Zone proof','totp','verified',now(),now())", [randomUUID(), id]);
    return id;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "reports-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID(), sessions: {} };
    w.east = `zr-east-${w.org}`;
    w.west = `zr-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987511,null),($2,'West chapter',$2,$3,987512,$4)", [w.east, w.west, w.org, WEST]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w.eastMember = await account(w.east);
    w.westMember = await account(w.west);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("starts a chapter's question week on the chapter's own Monday", async () => {
    // Sunday December 6, 2026 at noon UTC: already Monday December 7 in the
    // east chapter, still Sunday December 6 in the west.
    await at("2026-12-06T12:00:00Z", ["private.local_day(text,timestamp with time zone)"]);
    const body = "Fictional question about the overtime sign-up sheet?";
    for (const [user, chapter, week] of [[w.eastMember, w.east, "2026-12-07"], [w.westMember, w.west, "2026-11-30"]]) {
      const result = await as(user, "select public.submit_weekly_poll_question($1, $2::jsonb) as data", [body, JSON.stringify(["Yes", "No"])]);
      expect(result.code, result.message).toBeUndefined();
      expect(await one("select week_start::text v from public.member_weekly_questions where user_id = $1 and chapter_id = $2", [user, chapter])).toBe(week);
    }
  });

  // The points economy is retired here: actions in two weeks start no streak.
  it("counts no reward streak for anybody", async () => {
    for (const user of [w.eastMember, w.westMember]) {
      for (const at of ["2026-12-06T09:30:00Z", "2026-12-06T10:30:00Z"]) {
        await q("insert into public.member_action_log(user_id, action_key, action_kind, occurred_at) values ($1,'zone:' || $2,'checkin',$2::timestamptz)", [user, at]);
      }
      expect((await as(user, "select public.get_member_rewards_summary() as data")).data).toMatchObject({ weekStreak: 0, totalPoints: 0, retired: true });
    }
    expect(await one("select pg_catalog.to_regprocedure('private.award_member_points()') v")).toBeNull();
  });


  it("leaves none of these functions on New York's or the session's week", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York|eastern_day\\s*\\(' or line ~* 'date_trunc\\([^,]+, *(pg_catalog\\.)?now\\(\\)\\)')`, [WEEK_READERS]);
    expect(rows).toEqual([]);
  });
});
