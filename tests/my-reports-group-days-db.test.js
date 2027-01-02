// @vitest-environment node
// #13792: exercise the installed self-only report, not a copy of its day math.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { zoneDay } from "../src/lib/zoneTime.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const GRID = [
  "America/Los_Angeles", "America/Phoenix", "America/New_York", "Europe/Berlin",
  "Asia/Kolkata", "Asia/Kathmandu", "Asia/Tokyo", "Australia/Sydney",
  "Australia/Lord_Howe", "Pacific/Chatham",
];
const civil = (at, zone) => Date.parse(`${zoneDay(at, zone)}T00:00:00Z`) / 86_400_000;
const days = (now, at, zone) => Math.max(0, civil(now, zone) - civil(at, zone));

live("My reports days on the reader's lowest group calendar", () => {
  let db, now;
  const f = { org: randomUUID(), otherOrg: randomUUID(), member: randomUUID(), other: randomUUID(), session: randomUUID(), unit: randomUUID() };
  f.chapter = `report-zone-${f.org}`;
  f.secondChapter = `report-zone-second-${f.org}`;
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.v;
  const event = (at, user = f.member, org = f.org, type = "survey_response") => db.query(
    "insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at) values($1,$2,$3,$4,$5,$6)",
    [org, user, org === f.org ? f.chapter : null, type, `report-proof:${randomUUID()}`, at],
  );
  const card = async (user = f.member, role = "authenticated") => {
    await db.query("savepoint report_actor");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role, aal: "aal2", session_id: f.session })]);
      await db.query(`set local role ${role}`);
      return await one("select public.get_my_analytics_report_card() v");
    } finally {
      await db.query("rollback to savepoint report_actor");
      await db.query("release savepoint report_actor");
    }
  };
  const setZones = async (org, chapter = null, unit = null) => {
    await db.query("update public.organizations set time_zone=$2 where id=$1", [f.org, org]);
    await db.query("update public.chapters set time_zone=$2 where id=$1", [f.chapter, chapter]);
    await db.query("update private.chapter_units set time_zone=$2 where id=$1", [f.unit, unit]);
  };
  // Choose a real past instant that distinguishes this region's day from the
  // predecessor's fixed calendar, whatever time this proof happens to run.
  const activityFor = (zone) => {
    for (let h = 1; h <= 72; h++) {
      const at = new Date(now.getTime() - h * 3_600_000);
      if (days(now, at, zone) !== days(now, at, "America/New_York")) return at;
    }
    return new Date(now.getTime() - 36 * 3_600_000);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "my-reports-group-days-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout='30s'");
    now = await one("select pg_catalog.now() v");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Report Group'),($2::uuid,$2::text,'Fictional Other Group')", [f.org, f.otherOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9915),($2,$2,$2,$3,9916)", [f.chapter, f.secondChapter, f.org]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Report worksite')", [f.unit, f.org, f.chapter]);
    for (const id of [f.member, f.other]) {
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name='Fictional Report Reader' where id=$1", [id, f.chapter]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active'),($1,$3,'active')", [id, f.chapter, f.secondChapter]);
    }
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [f.session, f.member]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), f.member]);
    await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [f.unit, f.chapter, f.member]);
    await db.query("update public.platform_setting_definitions set release_at=null where key='features.governance.group_time_zones'");
  }, 120_000);
  beforeEach(() => db.query("savepoint report_case"));
  afterEach(async () => {
    await db.query("rollback to savepoint report_case");
    await db.query("release savepoint report_case");
  });
  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  for (const level of ["organization", "chapter", "unit"]) {
    it.each(GRID)(`counts %s calendar days inherited from ${level}, independent of the database session`, async (zone) => {
      await setZones(level === "organization" ? zone : "Europe/Berlin", level === "chapter" ? zone : null, level === "unit" ? zone : null);
      const at = activityFor(zone);
      await event(at);
      for (const sessionZone of ["Pacific/Honolulu", "Asia/Tokyo"]) {
        await db.query("select set_config('TimeZone',$1,true)", [sessionZone]);
        const result = await card();
        expect(result.signals).toEqual([
          { label: "Protected activities (180 days)", value: 1 },
          { label: "Days since last activity", value: days(now, at, zone) },
        ]);
        expect(result).toMatchObject({ participation: 10, profileReadiness: 100, followThrough: 20 });
      }
    });
  }

  it("uses the chapter currently selected rather than another active chapter's unit", async () => {
    const zone = "Pacific/Chatham";
    await setZones("Europe/Berlin", "America/Los_Angeles", "Asia/Kathmandu");
    await db.query("update public.chapters set time_zone=$2 where id=$1", [f.secondChapter, zone]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.member, f.secondChapter]);
    const at = activityFor(zone);
    await event(at);
    expect((await card()).signals[1].value).toBe(days(now, at, zone));
  });

  it("keeps the existing calendar while the group-zone switch is held", async () => {
    await setZones("Asia/Tokyo", "Europe/Berlin", "Pacific/Chatham");
    await db.query("update public.platform_setting_definitions set release_at='infinity' where key='features.governance.group_time_zones'");
    const at = activityFor("Pacific/Chatham");
    await event(at);
    expect((await card()).signals[1].value).toBe(days(now, at, "America/New_York"));
  });

  it("keeps rolling windows, self/tenant scope and page-view exclusion", async () => {
    const at = activityFor("Asia/Kathmandu");
    await setZones("Asia/Kathmandu");
    await event(at);
    await event(new Date(now.getTime() - 181 * 86_400_000));
    await event(now, f.member, f.org, "page_view");
    await event(now, f.other);
    await event(now, f.member, f.otherOrg);
    const result = await card();
    expect(result.signals[0].value).toBe(1);
    expect(result.signals[1].value).toBe(days(now, at, "Asia/Kathmandu"));
    expect(result.participation).toBe(10);
  });

  it("keeps a successful empty report distinct and refuses anonymous execution", async () => {
    expect(await card()).toMatchObject({ overall: null, signals: [] });
    await expect(card(f.member, "anon")).rejects.toMatchObject({ code: "42501" });
    await event(now);
    await db.query("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [f.org, f.member]);
    expect(await card()).toMatchObject({ overall: null, signals: [] });
  });
});
