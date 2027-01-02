// @vitest-environment node
//
// An earlier access fix
// (#15855), database part. An organization-wide Advisor, Admin or President
// passes private.casework_staff_can_read for a case whose window is closed to
// them. With planted cases, this proves for each of them: Compass's staff
// figures and its overdue notice give no case figure, while the case's history
// and Compass's help on it answer as members are told they do.
// It also proves that the Admin evidence desk names every case by
// reference, type and step, never by a topic the row rule holds back.
// Every person is fictional and every write rolls back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "compass_case_figures_and_neutral_case_choices";
const NAME = findMigrationName(FRAGMENT);
const rollbackSql = readFileSync(new URL(`../supabase/rollback/${NAME}`, import.meta.url), "utf8");
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const FUNCTIONS = [
  "public.get_compass_staff_data_context", "public.get_compass_nudges",
  "public.get_administrative_evidence_desk", "private.compass_case_figures_allowed",
];

describe("the migration file", () => {
  it("passes the hosted transaction parser, both ways, and keeps the helper from every client", () => {
    const sql = loadMigrationSql(FRAGMENT);
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sourceTransactionProblem(rollbackSql)).toBeNull();
    expect(sql).toContain("revoke all on function private.compass_case_figures_allowed() from public, anon, authenticated, service_role;");
    expect(sql).not.toMatch(/grant execute on function private\.compass_case_figures_allowed/);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Compass case figures by role, and the evidence desk's case choices", () => {
  let client;
  const id = Object.fromEntries(["org", "case", "restricted", "hidden", "resting"].map((key) => [key, randomUUID()]));
  const chapter = `case-figures-${id.org.slice(0, 8)}`;
  const STEP = "Planted hearing";
  const people = {};
  const REFUSED = ["advisor", "admin", "vp"];

  async function person(label, ...roles) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
    if (!people.owner) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, chapter, user]);
      await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9943)", [chapter, id.org]);
    }
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    for (const role of roles) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [id.org, user, role]);
    }
    people[label] = { id: user, session };
  }

  // One call as a person, under its own savepoint: rows, or the refusal's code.
  async function as(label, sql, params = []) {
    const who = people[label];
    await client.query("savepoint probe");
    try {
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
      await client.query("set local role authenticated");
      const { rows } = await client.query(sql, params);
      await client.query("reset role");
      await client.query("release savepoint probe");
      return rows;
    } catch (error) {
      await client.query("rollback to savepoint probe");
      return { refused: error.code };
    }
  }
  const figures = async (label) => (await as(label, "select public.get_compass_staff_data_context(array['caseload','outcomes','membership']) v"))[0].v.data;
  const notices = async (label) => (await as(label, "select public.get_compass_nudges() v"))[0].v.staff;
  const history = async (label) => (await as(label, "select * from public.casework_case_history($1,100,null)", [id.case])).length;
  const help = (label) => as(label, "select public.get_compass_case_context($1) v", [id.case]);
  const choices = async (label) => (await as(label, "select public.get_administrative_evidence_desk(0,'') v"))[0].v.actionTargets.filter((row) => row.targetKind === "member_case");
  const opens = async (label) => (await as(label, "select id from public.member_cases where id=$1", [id.case])).length === 1;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "case-figures-follow-the-case-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await person("owner");
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await person("steward", "steward");
    await person("coordinator", "coordinator");
    for (const role of REFUSED) await person(role, role);
    await person("adminCoordinator", "admin", "coordinator");
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,articles,status)
       values($1,$2,'PLANTED-1','Planted case','grievance',$3,$4,$5,$6,$7,'Article 12','active')`,
      [id.case, people.owner.id, id.org, chapter, people.steward.id, people.coordinator.id, STEP],
    );
    // Three resolved cases that count in no figure: one restricted, one whose
    // member's identity the Steward hid, one ordinary.
    for (const [key, number, restricted] of [["restricted", 2, true], ["hidden", 3, false], ["resting", 4, false]]) {
      await client.query(
        `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id,step,status,is_restricted,restriction_reason,restricted_at,restricted_by)
         values($1,$2,$3,$4,'Discipline',$5,$6,$7,$8,'Step 2','resolved',$9,case when $9 then 'Proof restriction' end,case when $9 then now() end,case when $9 then $8::uuid end)`,
        [id[key], people.owner.id, `PLANTED-${number}`, `Secret topic ${key}`, id.org, chapter, people.steward.id, people.coordinator.id, restricted],
      );
    }
    await client.query("insert into private.case_identity_privacy(case_id) values($1)", [id.hidden]);
    await client.query(
      "insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,created_by) values($1,$2,$3,'response','Planted deadline',now() - interval '3 days',$4)",
      [id.case, id.org, chapter, people.coordinator.id],
    );
    await client.query("insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id) values($1,$2,$3,$4,'step_advanced','member_case',$3)", [id.org, chapter, id.case, people.coordinator.id]);
    for (const key of ["enabled", "staff_data_answers", "contextual_nudges", "case_help"]) {
      await client.query(
        `insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,$2,'true'::jsonb,$3)
         on conflict (organization_id, setting_key) do update set value = excluded.value`,
        [id.org, `features.ai_assistant.${key}`, people.admin.id],
      );
    }
    await migrateLegacyStewardFixtures(client);
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it.each(REFUSED)("%s: no case figure from Compass, while the history and the help on one case answer as members are told", async (role) => {
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: people[role].id, session_id: people[role].session, aal: "aal2" })]);
    expect((await client.query("select private.casework_staff_can_read($1) ok", [id.case])).rows[0].ok).toBe(true);
    expect(await opens(role)).toBe(false);

    const data = await figures(role);
    expect(data.caseload).toEqual({ unavailable: true });
    expect(data.outcomes).toEqual({ unavailable: true });
    expect(data).toHaveProperty("membership");
    expect(JSON.stringify(data)).not.toMatch(/Planted|Article 12/);
    expect((await notices(role)).map((row) => row.id)).not.toContain("overdue-cases");
    expect(await history(role)).toBeGreaterThan(0);
    expect((await help(role))[0].v.data.step).toBe(STEP);
  });

  it.each(["steward", "coordinator"])("%s: keeps the figures, the notice, the history and the help", async (role) => {
    expect(await opens(role)).toBe(true);
    const data = await figures(role);
    expect(data.caseload.openByStep).toEqual([{ step: STEP, cases: 1 }]);
    expect(await notices(role)).toEqual([{ id: "overdue-cases", count: 1, urgent: false }]);
    expect(await history(role)).toBeGreaterThan(0);
    expect((await help(role))[0].v.data.step).toBe(STEP);
  });

  it("the case's own member keeps its history and the help", async () => {
    expect(await history("owner")).toBeGreaterThan(0);
    expect((await help("owner"))[0].v.data.step).toBe(STEP);
  });

  it("an Admin who is also a Grievance coordinator opens the case and its history, and gets no figure from Compass", async () => {
    expect(await opens("adminCoordinator")).toBe(true);
    expect(await history("adminCoordinator")).toBeGreaterThan(0);
    expect((await figures("adminCoordinator")).caseload).toEqual({ unavailable: true });
    expect((await notices("adminCoordinator")).map((row) => row.id)).not.toContain("overdue-cases");
  });

  it("a restricted case answers an Admin and a President, never an Advisor", async () => {
    await client.query("insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id) values($1,$2,$3,$4,'step_advanced','member_case',$3)", [id.org, chapter, id.restricted, people.coordinator.id]);
    const seen = async (role) => (await as(role, "select * from public.casework_case_history($1,100,null)", [id.restricted])).length;
    expect(await seen("admin")).toBeGreaterThan(0);
    expect(await seen("vp")).toBeGreaterThan(0);
    expect(await seen("advisor")).toBe(0);
    expect(await as("advisor", "select public.get_compass_case_context($1) v", [id.restricted])).toEqual({ refused: "P0002" });
  });

  it("the evidence desk offers every case by reference, type and step, and no title", async () => {
    const rows = await choices("admin");
    expect(rows.map((row) => row.id).sort()).toEqual([id.case, id.restricted, id.hidden, id.resting].sort());
    // In the order of the references, which no title can change.
    expect(rows.map((row) => row.reference)).toEqual(["PLANTED-1", "PLANTED-2", "PLANTED-3", "PLANTED-4"]);
    expect(rows[1]).toEqual({ targetKind: "member_case", id: id.restricted, label: "PLANTED-2 · Discipline · Step 2",
      reference: "PLANTED-2", caseType: "Discipline", step: "Step 2", title: "Discipline · Step 2", topicShown: false });
    expect(JSON.stringify(rows)).not.toMatch(/Secret topic|Planted case/);
  });

  it("where the chapter shows topics in rows, a restricted and a hidden case still show none", async () => {
    await client.query("savepoint topics");
    await client.query("insert into private.chapter_access_policies(chapter_id,case_row_topic) values($1,true) on conflict(chapter_id) do update set case_row_topic=true", [chapter]);
    const label = Object.fromEntries((await choices("admin")).map((row) => [row.id, row.label]));
    expect(label[id.resting]).toBe("PLANTED-4 · Secret topic resting");
    expect(label[id.restricted]).toBe("PLANTED-2 · Discipline · Step 2");
    expect(label[id.hidden]).toBe("PLANTED-3 · Discipline · Step 2");
    await client.query("rollback to savepoint topics");
  });

  it("a recorded review keeps the reference only", async () => {
    await client.query("savepoint review");
    await as("admin", "select public.execute_administrative_object_action('member_case',$1,'case_record_review','')", [id.restricted]);
    const desk = (await as("admin", "select public.get_administrative_evidence_desk(0,'') v"))[0].v;
    expect(desk.history.map((row) => row.targetLabel)).toEqual(["PLANTED-2"]);
    expect(JSON.stringify(desk)).not.toContain("Secret topic");
    await client.query("rollback to savepoint review");
  });

  it("the rollback gives the former answers back, and the migration applies again on top of it", async () => {
    const later = laterMigrationsNaming(NAME, FUNCTIONS);
    await client.query("savepoint undo");
    if (later.length) {
      // A newer migration stands on these functions: the undo must refuse.
      await expect(client.query(inTransaction(rollbackSql))).rejects.toMatchObject({ code: "55000" });
      await client.query("rollback to savepoint undo");
      return;
    }
    await client.query(inTransaction(rollbackSql));
    for (const role of REFUSED) {
      expect((await figures(role)).caseload.openByStep, role).toEqual([{ step: STEP, cases: 1 }]);
      expect(await notices(role), role).toEqual([{ id: "overdue-cases", count: 1, urgent: false }]);
    }
    expect(JSON.stringify(await choices("admin"))).toContain("Secret topic restricted");
    await client.query(inTransaction(loadMigrationSql(FRAGMENT)));
    expect((await figures("admin")).caseload).toEqual({ unavailable: true });
    expect(JSON.stringify(await choices("admin"))).not.toContain("Secret topic");
    await client.query("rollback to savepoint undo");
  });
});
