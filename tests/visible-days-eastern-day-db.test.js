// @vitest-environment node
//
// BUG-UG-FUNCTIONS-AND-DATE-DEFAULTS-READ-THE-UTC-DAY-20261112 (#8568), part D:
// while group zones are held, visible dates read the Eastern day regardless of session time
// zone, and the retention cut-off keeps the UTC day its page-view rows are
// bucketed on. The hosted projects run in UTC, so from 7 PM Eastern the UTC
// day is already tomorrow. A test cannot move now(), so it pins the session
// time zone instead, as the #8563 proof does: the zone it picks always sits on
// a different date from the day under test at the moment the test runs (UTC+14
// when its date is already later, otherwise UTC-12, which is still earlier).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { zoneDay } from "../src/lib/zoneTime.js";

const ID = {
  org: "50908568-0000-4000-8000-000000000d01",
  admin: "50908568-0000-4000-8000-000000000d11",
  mentor: "50908568-0000-4000-8000-000000000d12",
  mentee: "50908568-0000-4000-8000-000000000d13",
  adminSession: "50908568-0000-4000-8000-000000000d21",
};
const CHAPTER = "visible-days-eastern-day";
const snapshot = "select public.record_chapter_health_snapshot($1, $2::date + $3::integer, 50, 50, 50, 50, 50, 50) as value";
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("visible days and retention cutoffs on a disposable database", () => {
  let db;
  let easternToday;
  let offZone;
  let utcToday;
  let offUtcZone;

  // Runs one statement in a session pinned to timeZone, as the user when one
  // is given, and rolls it back.
  async function inZone(statement, values = [], timeZone = "UTC", user = null) {
    await db.query("savepoint visible_days_eastern_day");
    try {
      await db.query("select set_config('TimeZone', $1, true)", [timeZone]);
      if (user) {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
          sub: user, role: "authenticated", session_id: ID.adminSession, aal: "aal2",
        })]);
        await db.query("set local role authenticated");
      }
      const result = await db.query(statement, values);
      return { code: "", rows: result.rows, message: "" };
    } catch (error) {
      return { code: error.code || "?", rows: [], message: error.message || "" };
    } finally {
      await db.query("rollback to savepoint visible_days_eastern_day");
      await db.query("release savepoint visible_days_eastern_day");
      await db.query("reset role");
    }
  }

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "visible-days-eastern-day-proof",
    });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '30s'");
    await db.query("set local lock_timeout = '15s'");
    const { rows: [clock] } = await db.query(
      `select (now() at time zone 'America/New_York')::date::text as today,
              case when (now() at time zone 'Etc/GMT-14')::date <> (now() at time zone 'America/New_York')::date
                   then 'Etc/GMT-14' else 'Etc/GMT+12' end as off_zone,
              (now() at time zone 'UTC')::date::text as utc_today,
              case when (now() at time zone 'Etc/GMT-14')::date <> (now() at time zone 'UTC')::date
                   then 'Etc/GMT-14' else 'Etc/GMT+12' end as off_utc_zone`,
    );
    easternToday = clock.today;
    offZone = clock.off_zone;
    utcToday = clock.utc_today;
    offUtcZone = clock.off_utc_zone;
    for (const [user, email] of [
      [ID.admin, "visible-days-admin@example.invalid"],
      [ID.mentor, "visible-days-mentor@example.invalid"],
      [ID.mentee, "visible-days-mentee@example.invalid"],
    ]) {
      await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, email]);
    }
    await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ID.adminSession, ID.admin]);
    await db.query(
      "insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Visible days factor','totp','verified',now(),now())",
      [randomUUID(), ID.admin],
    );
    await db.query(
      "insert into public.organizations(id,slug,name,created_by) values($1,'visible-days-eastern-org','Visible days Eastern day',$2)",
      [ID.org, ID.admin],
    );
    await db.query(
      "insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9926)",
      [CHAPTER, ID.org],
    );
    for (const user of [ID.admin, ID.mentor, ID.mentee]) {
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ID.org, user]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, CHAPTER]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, CHAPTER]);
    }
    await db.query(
      "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)",
      [ID.org, ID.admin],
    );
    for (const table of ["member_roles", "member_role_chapters"]) {
      await db.query(`insert into public.${table}(user_id,role,chapter_id,granted_by) values ($1,'admin',$2,$1)`, [ID.admin, CHAPTER]);
    }
    // Page views on the UTC day 31 and 30 days back: with a 30-day retention
    // only the first is past the cut-off.
    for (const days of [31, 30]) {
      await db.query(
        "insert into public.organization_page_views(organization_id,path,hat,day,view_count) values($1,$2,'member',$3::date - $4::integer,1)",
        [ID.org, `/visible-days-${days}`, utcToday, days],
      );
    }
  }, 30_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("picks session time zones that sit on another date from Eastern and from UTC right now", async () => {
    const { rows: [zone] } = await db.query(
      "select (now() at time zone $1)::date::text as eastern_off, (now() at time zone $2)::date::text as utc_off",
      [offZone, offUtcZone],
    );
    expect(zone.eastern_off).not.toBe(easternToday);
    expect(zone.utc_off).not.toBe(utcToday);
  });

  it("starts a new mentorship on today's Eastern date by default, in every session time zone", async () => {
    for (const timeZone of ["UTC", offZone, "America/New_York"]) {
      const result = await inZone(
        `insert into public.member_mentorship_pairs(id,organization_id,mentor_user_id,mentee_user_id)
         values($1,$2,$3,$4) returning started_on::text as started_on`,
        [randomUUID(), ID.org, ID.mentor, ID.mentee], timeZone,
      );
      expect(result.code, `${timeZone}: ${result.message}`).toBe("");
      expect(result.rows[0].started_on, timeZone).toBe(easternToday);
    }
  });

  it("keeps the Eastern snapshot cutoff while group zones are held, even with a stored override", async () => {
    const override = offZone === "Etc/GMT-14" ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
    await db.query("update public.chapters set time_zone = $2 where id = $1", [CHAPTER, override]);
    const held = await inZone("select public.get_chapter_health_portfolio() as value", [], offZone, ID.admin);
    expect(held.rows[0].value.find(row => row.chapterId === CHAPTER).databaseDate).toBe(easternToday);
    for (const timeZone of ["UTC", offZone, "America/New_York"]) {
      const today = await inZone(snapshot, [CHAPTER, easternToday, 0], timeZone, ID.admin);
      expect(today.code, `${timeZone}: ${today.message}`).toBe("");
      const tomorrow = await inZone(snapshot, [CHAPTER, easternToday, 1], timeZone, ID.admin);
      expect({ code: tomorrow.code, message: tomorrow.message }, timeZone)
        .toEqual({ code: "22023", message: "invalid health drivers" });
    }
  });

  // #9446 D1: use the real portfolio and write RPCs. Only the clock defaults
  // are pinned, and only inside this proof's rolled-back transaction.
  async function withChapterClocks(check) {
    await db.query("savepoint health_clocks");
    try {
      await db.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
      await db.query("update public.organizations set time_zone = 'Asia/Tokyo' where id = $1", [ID.org]);
      await db.query("update public.chapters set time_zone = null where id = $1", [CHAPTER]);
      const { rows } = await db.query(`select pg_get_functiondef(oid) as definition from pg_proc
        where oid in ('private.local_day(text,timestamptz)'::regprocedure, 'private.eastern_day(timestamptz)'::regprocedure)`);
      await check(async instant => {
        for (const { definition } of rows) {
          await db.query(definition.replace(/\b(?:pg_catalog\.)?now\(\)/giu, `('${instant}'::timestamptz)`));
        }
      });
    } finally {
      await db.query("rollback to savepoint health_clocks");
      await db.query("release savepoint health_clocks");
    }
  }

  it("reports each chapter's own date across daylight changes and preserves small-cohort suppression", async () => {
    await withChapterClocks(async at => {
      const zones = ["America/Los_Angeles", "America/Phoenix", "America/New_York", "Europe/Berlin", "Asia/Kolkata",
        "Asia/Kathmandu", "Australia/Sydney", "Australia/Lord_Howe", "Pacific/Chatham"];
      await db.query(`insert into public.chapters(id,name,slug,organization_id,order_index,time_zone)
        select 'health-' || n, 'Fictional chapter ' || n, 'health-' || n, $1, 99100 + n, zone
        from unnest($2::text[]) with ordinality as z(zone,n)`, [ID.org, zones]);
      await db.query(`insert into public.chapter_health_snapshots
        (chapter_id, measured_on, member_count, participation, case_timeliness, steward_capacity,
         training_coverage, communication_reach, governance_readiness, score, created_by)
        values ($1,'2026-01-01',3,50,50,50,50,50,50,50,$2)`, [CHAPTER, ID.admin]);
      for (const instant of ["2026-03-08T07:30Z", "2026-03-29T22:15Z", "2026-04-04T14:45Z",
        "2026-09-26T14:15Z", "2026-10-03T15:45Z", "2026-10-25T22:15Z", "2026-11-01T06:30Z"]) {
        await at(instant);
        const result = await inZone("select public.get_chapter_health_portfolio() as value", [], "Pacific/Honolulu", ID.admin);
        expect(result.code, result.message).toBe("");
        const portfolio = result.rows[0].value;
        expect(portfolio.find(row => row.chapterId === CHAPTER)).toMatchObject({
          databaseDate: zoneDay(instant, "Asia/Tokyo"), measuredOn: "2026-01-01",
          cohortProtected: true, memberCount: null, score: null, drivers: null, trend: [],
        });
        for (const [i, zone] of zones.entries()) {
          expect(portfolio.find(row => row.chapterId === `health-${i + 1}`)?.databaseDate, zone).toBe(zoneDay(instant, zone));
        }
      }
    });
  });

  it("allows today's snapshot in Tokyo and rejects the same date while it is tomorrow in Los Angeles", async () => {
    await withChapterClocks(async at => {
      const save = () => inZone(snapshot, [CHAPTER, "2026-03-08", 0], "UTC", ID.admin);
      await at("2026-03-07T15:00Z");
      const east = await save();
      expect(east.code, east.message).toBe("");
      await at("2026-03-08T07:30Z");
      await db.query("update public.chapters set time_zone = 'America/Los_Angeles' where id = $1", [CHAPTER]);
      expect((await save()).code).toBe("22023");
      await at("2026-03-08T08:00Z");
      expect((await save()).code).toBe("");
    });
  });

  it("counts page views past the retention cut-off on the UTC day they are bucketed on, in every session time zone", async () => {
    for (const timeZone of ["UTC", offUtcZone, "America/New_York"]) {
      const result = await inZone(
        "select private.retention_eligible_count($1, 'organization_page_views', 30) as eligible",
        [ID.org], timeZone,
      );
      expect(result.code, `${timeZone}: ${result.message}`).toBe("");
      expect(result.rows[0].eligible, timeZone).toBe(1);
    }
  });
});
