// @vitest-environment node
// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4c: on a
// disposable migrated database, a committee's window is read on its own
// chapter's day and a mentorship pair's dates on its organization's day, and
// no part 4c function still reads New York's day. Dues dates move in the part
// that stores a zone on each obligation.
//
// The zone reader is re-created inside the rolled-back transaction with now()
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
const INSTANT = "2026-12-01T12:00:00Z";
const PART_4C = [
  "private.actor_role_covers_member(uuid,text,text,uuid,boolean)",
  "private.chapter_member_contact_container_allowed(text,uuid,uuid)",
  "private.chapter_notice_scope_allowed(text,uuid,uuid)",
  "private.chapter_officer_can_for_scope(text,text,uuid,uuid)",
  "private.chapter_office_role_present(text,text)",
  "private.chapter_record_manageable(text,uuid,uuid)",
  "private.chapter_records_member_permissions(text,uuid[])",
  "private.chapter_role_scope_expired(uuid,text,text)",
  "private.chapter_scoped_member_ids(text)",
  "private.chapter_scoped_role_allows(text,text,uuid,boolean)",
  "private.chapter_scope_member_allowed(text,uuid,uuid,uuid)",
  "private.chapter_scope_recipient_allowed(text,uuid,uuid,uuid)",
  "private.draft_steward_covers_member(uuid,uuid,text)",
  "private.member_scoped_notice_in_audience(uuid,public.member_broadcasts)",
  "private.unit_staff_member_capability_allows(text,uuid,text)",
  "private.task_checkoff_actor_can_see_member(uuid,text,uuid)",
  "public.get_broadcast_read_counts()",
  "public.get_broadcast_read_counts_for(text[])",
  "public.get_chapter_office_access()",
  "public.get_organization_analytics_workspace()",
  "public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)",
  "public.create_member_mentorship_pair(uuid,uuid,date,uuid)",
  "public.transition_member_mentorship_pair(uuid,text,text,uuid)",
  "private.steward_reader_covers_member(uuid,uuid)",
];

live("committee windows and mentorship dates, on each group's own zone", () => {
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
      return await one(sql, params);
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
  // A committee in the chapter that starts on December 2, with the member in
  // it and the coordinator scoped to it.
  async function committee(chapter, coordinator, member) {
    const id = randomUUID();
    await q(`insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on,ends_on)
      values ($1,$2,'Fictional zone committee','Starts on December 2','2026-12-02',null)`, [id, chapter]);
    await q("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values ($1,$2,$3)", [id, chapter, member]);
    await q("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,committee_id) values ($1,$2,'coordinator',null,$3)", [coordinator, chapter, id]);
    return id;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "committee-mentorship-zones-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    await releaseCalendarHolds(db);
    w = { org: randomUUID(), sessions: {} };
    w.east = `zc-east-${w.org}`;
    w.west = `zc-west-${w.org}`;
    await q("insert into public.organizations(id,slug,name,time_zone) values ($1::uuid,$1::text,'Fictional Zone Local',$2)", [w.org, EAST]);
    await q("insert into public.chapters(id,name,slug,organization_id,order_index,time_zone) values ($1,'East chapter',$1,$3,987491,null),($2,'West chapter',$2,$3,987492,$4)", [w.east, w.west, w.org, WEST]);
    await q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
    w.eastCoordinator = await account(w.east, ["coordinator"]);
    w.westCoordinator = await account(w.west, ["coordinator"]);
    w.eastMember = await account(w.east);
    w.westMember = await account(w.west);
    await migrateLegacyStewardFixtures(db);
    await at(INSTANT, ["private.local_day(text,timestamp with time zone)"]);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("reads each chapter's day on its own zone", async () => {
    expect(await one("select private.chapter_local_day($1)::text v", [w.east])).toBe("2026-12-02");
    expect(await one("select private.chapter_local_day($1)::text v", [w.west])).toBe("2026-12-01");
  });

  it("opens a committee that starts December 2 in the east chapter, not yet in the west", async () => {
    const east = await committee(w.east, w.eastCoordinator, w.eastMember);
    const west = await committee(w.west, w.westCoordinator, w.westMember);
    // Read once per call (the chapter is the argument).
    expect(await read(w.eastCoordinator, "select private.chapter_role_scope_expired($1::uuid,$2,'coordinator') v", [w.eastCoordinator, w.east])).toBe(false);
    expect(await read(w.westCoordinator, "select private.chapter_role_scope_expired($1::uuid,$2,'coordinator') v", [w.westCoordinator, w.west])).toBe(true);
    expect(await read(w.eastCoordinator, "select private.chapter_scope_member_allowed($1,null,$2::uuid,$3::uuid) v", [w.east, east, w.eastMember])).toBe(true);
    expect(await read(w.westCoordinator, "select private.chapter_scope_member_allowed($1,null,$2::uuid,$3::uuid) v", [w.west, west, w.westMember])).toBe(false);
    // Read per committee (the office access list joins each scope's committee).
    const scopes = async (user) => {
      const result = await as(user, "select public.get_chapter_office_access() as data");
      expect(result.code, result.message).toBeUndefined();
      return (result.data?.scopes ?? []).map((scope) => scope.committeeId);
    };
    expect(await scopes(w.eastCoordinator)).toContain(east);
    expect(await scopes(w.westCoordinator)).not.toContain(west);
  });

  it("starts and ends a mentorship pair on its organization's day", async () => {
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [w.org, w.westCoordinator]);
    // The coordinator stands in the west chapter; the pair is the organization's.
    await q("savepoint mentorship");
    await claims(w.westCoordinator);
    await q("set local role authenticated");
    const pair = (await q("select public.create_member_mentorship_pair($1,$2,null,$3) as data", [w.eastMember, w.westMember, randomUUID()])).rows[0].data;
    const ended = (await q("select public.transition_member_mentorship_pair($1,'completed','',$2) as data", [pair.id, randomUUID()])).rows[0].data;
    await q("reset role");
    // #13841: a coordinator who does not cover the mentee cannot read the pair
    // row itself, so the stored start day is read with the role reset.
    const started = await one("select started_on::text v from public.member_mentorship_pairs where id = $1", [pair.id]);
    await q("release savepoint mentorship");
    expect(started).toBe("2026-12-02");
    expect(ended.endedOn).toBe("2026-12-02");
  });

  it("leaves no part 4c function on New York's day", async () => {
    const { rows } = await q(`select p.oid::regprocedure::text as name, line
      from pg_catalog.pg_proc p, pg_catalog.regexp_split_to_table(p.prosrc, E'\\n') line
      where p.oid = any($1::regprocedure[])
        and (line ~ 'America/New_York' or line ~ 'eastern_day\\s*\\(')`, [PART_4C]);
    expect(rows).toEqual([]);
  });
});
