// @vitest-environment node
//
// An earlier access fix.
//
// An Advisor, chapter or organization-wide, gets restricted
// case counts only, never details. The written check on #14655 found two
// open paths on Main: casework_staff_can_access (so casework_staff_can_read,
// the case history and the audit-event read) and member_case_row_visible (so,
// with a Coordinator hat, the case row and every child row, search and share
// lists). This proof evaluates every one of those paths for each kind of
// Advisor, proves the counts stay, and proves the controls (a plain
// Coordinator, an Admin, unrestricted cases) did not move.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "advisor_restricted_cases_counts_only";
const sql = stripComments(loadMigrationSql(FRAGMENT));
const squash = (text) => text.replace(/\s+/g, " ").trim();
const flat = squash(sql);
const body = (name) => squash(stripComments(fnBody(sql, name)));

describe("advisor restricted cases counts-only migration", () => {
  it("sorts after the newest definitions it replaces and guards every predecessor", () => {
    expect(findMigrationName(FRAGMENT) > "20261218173000_cron_mirror_cursor_history.sql").toBe(true);
    expect(sql).toContain("set local lock_timeout = '5s';");
    for (const sig of [
      "private.member_case_row_visible(public.member_cases)",
      "private.casework_staff_can_access(uuid)",
      "private.can_read_restricted_case(uuid,uuid)",
      "private.casework_reminder_owner_can_read(uuid,uuid)",
      "private.account_lifecycle_retained_case_scope_allows(text,text,text)",
      "private.search_member_cases(text,integer)",
      "public.get_advisor_desk_trends(text,integer)",
      "public.get_coordinator_kpis()",
      "public.get_coordinator_desk_trends(text,integer)",
      "private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)",
      "public.get_organization_analytics_workspace()",
      "public.list_contract_clause_grievance_counts()",
    ]) expect(flat).toContain(`raise exception 'unreviewed predecessor: ${sig}'`);
    expect(flat).toContain("raise exception 'unreviewed predecessor: policy casework_audit_events_staff_read'");
  });

  it("takes the Advisor out of every restriction clause and keeps it in every scope clause", () => {
    expect(body("private.member_case_row_visible")).toContain("private.has_organization_role(p_case.organization_id, array['admin','vp'])");
    expect(body("private.member_case_row_visible")).not.toContain("'advisor'");
    const access = body("private.casework_staff_can_access");
    expect(access.split("array['advisor','admin','vp']")).toHaveLength(2);
    expect(access).toContain("and (not c.is_restricted or c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid()) or private.has_organization_role(c.organization_id,array['admin','vp'])");
    expect(body("private.can_read_restricted_case")).not.toContain("'advisor'");
    expect(body("private.casework_reminder_owner_can_read")).toContain("or s.restriction_elevated");
    expect(body("private.account_lifecycle_retained_case_scope_allows").split("array['advisor','admin','vp']")).toHaveLength(2);
    expect(body("private.search_member_cases")).toContain("array['admin','vp'])), false) as organization_officer");
    expect(flat).toContain("(private.has_organization_role(organization_id, ARRAY['advisor'::text]) AND ((case_id IS NULL) OR (NOT private.member_case_restriction_hides(case_id))))");
    expect(flat).toContain("grant execute on function private.member_case_restriction_hides(uuid) to authenticated;");
    expect(body("public.get_advisor_desk_trends")).toContain("'restrictedOpen', restricted_open");
    // Count readers other than the Advisor desk mirror the per-case read.
    for (const name of ["public.get_coordinator_kpis", "public.get_coordinator_desk_trends"]) {
      expect(body(name)).toContain("or organization_scope.restricted_oversight or t.id in (select case_id from active_grants)");
    }
    expect(body("private.organization_analytics_readable_cases")).toContain("or org_restricted_reader or private.casework_actor_has_active_grant(c.id))");
    expect(body("public.get_organization_analytics_workspace")).toContain("and (not cs.is_restricted or org_restricted_reader)");
    expect(body("public.list_contract_clause_grievance_counts")).toContain("private.has_organization_role(staff_organization, array['admin', 'vp'])");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("an Advisor gets restricted case counts only", () => {
  let client;
  const TOKEN = `advrestr${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const id = Object.fromEntries(["org", "owner", "restrictedCase", "openCase"].map((key) => [key, randomUUID()]));
  const chapter = `adv-restr-${id.org.slice(0, 8)}`;
  const people = {};

  async function person(label) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}-${label}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic counts-only factor','totp','verified',now(),now())", [randomUUID(), user]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    return { id: user, session, label };
  }
  const orgGrant = (who, role) => client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [id.org, who.id, role]);
  async function claims(who) {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
  }
  async function become(who) {
    await claims(who);
    await client.query("set local role authenticated");
  }
  // A refused read raises; each probe runs under its own savepoint.
  async function attempt(fn) {
    await client.query("savepoint probe");
    try {
      const value = await fn();
      await client.query("release savepoint probe");
      return value;
    } catch (error) {
      await client.query("rollback to savepoint probe");
      return { refused: error.message };
    }
  }
  const helpers = async (who, caseId) => {
    await claims(who);
    return (await client.query(`select private.member_case_row_visible(c) is true as row_visible,
        private.chapter_case_readable(c) is true as chapter_readable,
        private.casework_staff_can_access(c.id) as staff_access, private.casework_staff_can_read(c.id) as staff_read,
        private.member_case_visible_to_caller(c.id) as visible_to_caller,
        private.can_read_restricted_case(c.organization_id, c.id) as restricted_reader,
        private.can_read_member_case_object('case-files', c.id::text || '/evidence.txt') as bytes,
        private.member_case_restriction_hides(c.id) as hidden
      from public.member_cases c where c.id=$1`, [caseId])).rows[0];
  };
  const reminder = async (who, caseId) => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
    return (await client.query("select private.casework_reminder_owner_can_read($1,$2) as ok", [who.id, caseId])).rows[0].ok;
  };
  const TABLES = {
    member_cases: "select title from public.member_cases where id=$1",
    member_case_updates: "select body from public.member_case_updates where case_id=$1",
    member_case_files: "select filename from public.member_case_files where case_id=$1",
    member_case_contacts: "select summary from public.member_case_contacts where case_id=$1",
    member_case_outcomes: "select summary from public.member_case_outcomes where case_id=$1",
    coordinator_case_audit: "select action from public.coordinator_case_audit where case_id=$1",
    casework_audit_events: "select event_type from public.casework_audit_events where case_id=$1",
  };
  const rows = async (who, caseId) => {
    const answer = {};
    for (const [name, query] of Object.entries(TABLES)) {
      await become(who);
      answer[name] = (await client.query(query, [caseId])).rows.length;
    }
    await client.query("reset role");
    return answer;
  };
  const history = async (who, caseId) => {
    await become(who);
    const value = await attempt(async () => (await client.query("select * from public.casework_case_history($1,100,null)", [caseId])).rows);
    await client.query("reset role");
    return Array.isArray(value) ? value.length : 0;
  };
  const listed = async (who, query) => {
    await become(who);
    const value = await attempt(async () => (await client.query(query)).rows);
    await client.query("reset role");
    return JSON.stringify(value);
  };
  const desk = async (who) => {
    await become(who);
    const overview = (await client.query("select public.get_advisor_overview() v")).rows[0].v;
    const trends = (await client.query("select public.get_advisor_desk_trends('month', 3) v")).rows[0].v;
    await client.query("reset role");
    return { overview, trends };
  };
  const NONE = Object.fromEntries(Object.keys(TABLES).map((name) => [name, 0]));
  const ALL = Object.fromEntries(Object.keys(TABLES).map((name) => [name, 1]));

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "advisor-restricted-cases-counts-only-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [id.owner, `${id.owner}@example.invalid`]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, chapter, id.owner]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9941)", [chapter, id.org]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.owner]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.owner, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.owner, chapter]);

    people.steward = await person("steward");
    await orgGrant(people.steward, "steward");
    // An organization-wide Advisor with no other hat, the record's subject.
    people.orgAdvisor = await person("org-advisor");
    await orgGrant(people.orgAdvisor, "advisor");
    // The same Advisor also holding the Coordinator hat: the Coordinator hat
    // never reached an unassigned restricted case, so the Advisor hat must not.
    people.advisorCoordinator = await person("advisor-coordinator");
    await orgGrant(people.advisorCoordinator, "advisor");
    await orgGrant(people.advisorCoordinator, "coordinator");
    // A chapter Advisor (chapter role, no organization grant).
    people.chapterAdvisor = await person("chapter-advisor");
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'advisor',$2)", [people.chapterAdvisor.id, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'advisor',$2)", [people.chapterAdvisor.id, chapter]);
    // Controls: a plain Coordinator and an Admin, unchanged by this record.
    people.coordinator = await person("coordinator");
    await orgGrant(people.coordinator, "coordinator");
    people.admin = await person("admin");
    await orgGrant(people.admin, "admin");

    for (const [caseId, restricted] of [[id.openCase, false], [id.restrictedCase, true]]) {
      const ref = `${TOKEN}-${restricted ? "R" : "O"}`;
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,is_restricted,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,$3,'other',$4,$5,$6,$7,$8,$9,$10)`,
        [caseId, id.owner, ref, id.org, chapter, people.steward.id, restricted, restricted ? "sensitive investigation" : null, restricted ? new Date() : null, restricted ? id.owner : null],
      );
      await client.query("insert into public.member_case_updates(case_id,user_id,body) values($1,$2,$3)", [caseId, id.owner, `${ref} note`]);
      await client.query(
        `insert into public.member_case_files(id,case_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at)
         values($1,$2,$3,'case-files',$4,$5,'text/plain',9,$3,now())`,
        [randomUUID(), caseId, id.owner, `${caseId}/evidence.txt`, `${ref}.txt`],
      );
      await client.query("insert into public.member_case_contacts(case_id,user_id,coordinator_id,contact_type,direction,summary,contacted_at) values($1,$2,$3,'meeting','internal',$4,now())", [caseId, id.owner, people.coordinator.id, `${ref} contact`]);
      await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,'settled',$3,$4)", [caseId, id.owner, `${ref} outcome`, people.coordinator.id]);
      await client.query("insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value) values($1,$2,$3,'note_added',$4::jsonb)", [caseId, id.owner, people.coordinator.id, JSON.stringify({ body: `${ref} note` })]);
      await client.query("insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id) values($1,$2,$3,$4,'step_advanced','member_case',$3)", [id.org, chapter, caseId, people.coordinator.id]);
    }
    // Enough open cases that the desk's open figure clears the small-group
    // floor, so the restricted count beside it is released.
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id)
       select gen_random_uuid(), $1, $2 || '-F' || n, $2 || ' filler ' || n, 'other', $3, $4, $5 from generate_series(1, 30) n`,
      [id.owner, TOKEN, id.org, chapter, people.steward.id],
    );
    await migrateLegacyStewardFixtures(client);
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  const ADVISORS = ["orgAdvisor", "advisorCoordinator", "chapterAdvisor"];

  it("refuses every Advisor the restricted case on every helper the check named", async () => {
    for (const label of ADVISORS) {
      expect(await helpers(people[label], id.restrictedCase), label).toEqual({
        row_visible: false, chapter_readable: false, staff_access: false, staff_read: false,
        visible_to_caller: false, restricted_reader: false, bytes: false, hidden: true,
      });
      expect(await reminder(people[label], id.restrictedCase), `${label} reminder`).toBe(false);
    }
  });

  it("refuses every Advisor the restricted case's row, notes, files, contacts, outcome, audit and history", async () => {
    for (const label of ADVISORS) {
      expect(await rows(people[label], id.restrictedCase), label).toEqual(NONE);
      expect(await history(people[label], id.restrictedCase), `${label} history`).toBe(0);
    }
  });

  it("keeps the restricted case out of every Advisor's search and share lists", async () => {
    for (const label of ADVISORS) {
      expect(await listed(people[label], `select * from public.search_member_cases('${TOKEN}', 50)`), `${label} search`).not.toContain(`${TOKEN}-R`);
      expect(await listed(people[label], "select * from public.list_share_case_destinations(100)"), `${label} share`).not.toContain(id.restrictedCase);
    }
  });

  it("still counts the restricted case on the Advisor desk and says how many are restricted", async () => {
    const { overview, trends } = await desk(people.orgAdvisor);
    // 30 filler cases, the open case and the restricted case, all active.
    expect(overview.openGrievances).toBe(32);
    expect(trends.figures.openGrievances.history.at(-1)).toBe(32);
    // #14811: one restricted case is under the small-group floor, so the
    // restricted count is withheld (tests/advisor-restricted-cases-follow-up-db.test.js
    // proves its release past the floor).
    expect(trends.restrictedOpen).toBeNull();
    const both = await desk(people.advisorCoordinator);
    expect(both.overview.openGrievances).toBe(32);
    expect(both.trends.restrictedOpen).toBeNull();
  });

  it("leaves unrestricted reach unchanged", async () => {
    // The organization Advisor's staff reach to an unrestricted case, its
    // history and its audit events are as before.
    const open = await helpers(people.orgAdvisor, id.openCase);
    expect(open).toMatchObject({ staff_access: true, staff_read: true, hidden: false });
    expect((await rows(people.orgAdvisor, id.openCase)).casework_audit_events).toBe(1);
    expect(await history(people.orgAdvisor, id.openCase)).toBeGreaterThan(0);
    // The Advisor who is also a Coordinator still reads unrestricted cases.
    expect(await rows(people.advisorCoordinator, id.openCase)).toEqual(ALL);
  });

  it("leaves the Coordinator and Admin controls where they were", async () => {
    expect(await rows(people.coordinator, id.restrictedCase)).toEqual(NONE);
    expect(await rows(people.coordinator, id.openCase)).toEqual(ALL);
    const admin = await helpers(people.admin, id.restrictedCase);
    expect(admin).toMatchObject({ row_visible: true, staff_access: true, staff_read: true, hidden: false });
    expect((await rows(people.admin, id.restrictedCase)).casework_audit_events).toBe(1);
    // The assigned steward keeps the restricted case.
    expect(await rows(people.steward, id.restrictedCase)).toMatchObject({ member_cases: 1, member_case_updates: 1, member_case_files: 1 });
  });
});
