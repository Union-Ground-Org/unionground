// @vitest-environment node
// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4b: on a
// disposable migrated database, a task's overdue count, a case's Pulse
// overdue row and an undated case note are each counted on their own
// record's zone, and no part 4b function still reads New York's day without
// a stated reason. The ULP and retaliation readers move in their own part.
//
// The functions under test are re-created inside the rolled-back transaction
// with now() fixed at 2026-12-01 12:00 UTC: December 2 in Pacific/Kiritimati
// (the organization's zone, so the east chapter's), December 1 in
// Pacific/Pago_Pago (the west chapter's own zone) and in New York.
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
const INSTANT = "2026-12-01T12:00:00Z";
const PART_4B = [
  "private.automation_v2_candidates(uuid,boolean)",
  "private.cr108_candidate_count(uuid,uuid,text,integer)",
  "private.cr108_candidate_sources(uuid,uuid,text,integer,integer)",
  "public.mi1_get_automation_opportunities()",
  "public.chapter_task_report(date,date)",
  "public.get_compass_field_notes_packet_context(uuid,uuid[])",
  "public.validate_member_operations_import(uuid,uuid)",
  "private.stamp_case_update_author()",
  "public.add_my_case_update(uuid,text,date)",
  "private.add_my_case_update_once(uuid,text,date)",
];
// These keep marked report-period lines for the reports part; only their case
// overdue test moves here, so the check below reads unmarked lines only.
PART_4B.push("private.pulse_casework_rows(uuid,text)");

live("the remaining casework deadlines and tasks, on each record's own zone", () => {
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
      await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org, id, role]);
    }
    return id;
  }
  async function memberCase(owner, steward) {
    const id = randomUUID();
    await q(`insert into public.member_cases(id,user_id,reference,title,case_type,articles,step,steward_user_id,status)
      values ($1,$2,$3,'Fictional schedule question','Other','','Intake',$4,'active')`, [id, owner, `ZB-${id.slice(0, 8)}`, steward]);
    return id;
  }
  async function flag(caseId, chapter, incidentOn, windowDays) {
    return one(`insert into public.casework_retaliation_flags(case_id,organization_id,chapter_id,source,incident_on,ulp_window_days)
      values ($1,$2,$3,'staff',$4::date,$5) returning id v`, [caseId, w.org, chapter, incidentOn, windowDays]);
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-deadline-zones-remaining-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID(), sessions: {} };
    w.east = `zb-east-${w.org}`;
    w.west = `zb-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987481,null),($2,'West chapter',$2,$3,987482,$4)", [w.east, w.west, w.org, WEST]);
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

  it("stores each case on its group's zone, so the two cases are a day apart", async () => {
    expect(await one("select time_zone v from public.member_cases where id=$1", [w.westCase])).toBe(WEST);
    expect(await one("select time_zone v from public.member_cases where id=$1", [w.eastCase])).toBe(EAST);
  });

  it("counts a chapter's overdue tasks on that chapter's own day", async () => {
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)", "public.chapter_task_report(date,date)"]);
    // Fixture rows only: written with triggers off, as a seed writes them.
    await q("set local session_replication_role = replica");
    for (const chapter of [w.west, w.east]) {
      // created_at inside the frozen report window, so the proof never expires.
      await q(`insert into public.chapter_tasks(chapter_id,title,due_date,status,task_number,created_at)
        values ($1,'Fictional sign-up sheet','2026-12-01','to_do',
          (select coalesce(max(task_number),0)+1 from public.chapter_tasks where chapter_id=$1),'2026-11-30T12:00:00Z')`, [chapter]);
    }
    await q("set local session_replication_role = origin");
    const overdue = async (steward) => {
      const result = await as(steward, "select public.chapter_task_report(null, null) data");
      expect(result.code).toBeUndefined();
      return result.data.totals.overdue;
    };
    // Due December 1: still today in Pago Pago, already yesterday in Kiritimati.
    expect(await overdue(w.westSteward)).toBe(0);
    expect(await overdue(w.eastSteward)).toBe(1);
  });

  it("counts a case with no step deadline overdue in the chapter Pulse on its own zone", async () => {
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)"]);
    // Due December 1: still today in Pago Pago, already past in Kiritimati.
    await q("insert into public.casework_procedures(organization_id,chapter_id,case_type,name,created_by) values ($1,null,null,'Fictional grievance procedure',$2)", [w.org, w.westSteward]);
    await q("update public.member_cases set deadline = '2026-12-01' where id = any($1::uuid[])", [[w.westCase, w.eastCase]]);
    const overdue = async (steward, chapter, caseId) => {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: steward, role: "authenticated", session_id: w.sessions[steward], aal: "aal2" })]);
      const value = await one("select r.overdue v from private.pulse_casework_rows($1, $2) r where r.case_id = $3", [w.org, chapter, caseId]);
      await q("select set_config('request.jwt.claims', '', true)");
      return value;
    };
    expect(await overdue(w.westSteward, w.west, w.westCase)).toBe(false);
    expect(await overdue(w.eastSteward, w.east, w.eastCase)).toBe(true);
  });

  it("dates an undated case note on its case's zone and keeps a date the member gives", async () => {
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)"]);
    const note = (member, caseId, on = null) => as(member,
      "select public.add_my_case_update($1, 'Fictional call with the supervisor', $2::date) as data", [caseId, on]);
    const east = await note(w.eastMember, w.eastCase);
    const west = await note(w.westMember, w.westCase);
    expect(east.code, east.message).toBeUndefined();
    expect(west.code, west.message).toBeUndefined();
    expect(east.data.occurredOn).toBe("2026-12-02");
    expect(west.data.occurredOn).toBe("2026-12-01");
    expect((await note(w.eastMember, w.eastCase, "2026-11-20")).data.occurredOn).toBe("2026-11-20");
    // The column default is only the marker the trigger replaces; an explicit
    // null (a note from before the column existed) stays null.
    expect(await one(`select column_default v from information_schema.columns
      where table_schema = 'public' and table_name = 'member_case_updates' and column_name = 'occurred_on'`)).toBe("'-infinity'::date");
    await q("savepoint legacy_note");
    const legacy = await one("insert into public.member_case_updates(case_id,user_id,body,occurred_on) values ($1,$2,'Older-style note',null) returning occurred_on v", [w.eastCase, w.eastMember]);
    await q("rollback to savepoint legacy_note");
    expect(legacy).toBeNull();
    // The marker is never stored: with foreign keys set aside (as a loader
    // writes) a note whose case cannot be read is refused, not kept undated.
    await q("savepoint orphan_note");
    await q("set local session_replication_role = replica");
    const orphan = await q("insert into public.member_case_updates(case_id,user_id,body) values ($1,$2,'Fictional orphan note')",
      [randomUUID(), w.eastMember]).then(() => null, (error) => error.code);
    await q("rollback to savepoint orphan_note");
    expect(orphan).toBe("23503");
  });

  it("leaves no part 4b function on New York's day without a stated reason", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(') and line !~ 'fixed-zone:'`, [PART_4B]);
    expect(rows).toEqual([]);
  });
});
