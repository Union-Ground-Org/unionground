// @vitest-environment node
//
// An earlier access fix
//
// public.casework_set_restriction and public.casework_grant_access (through
// private.casework_may_manage_case_access) admitted anyone who reached the case
// with a steward grant, so the assigned steward of a restricted case could lift
// a grievance coordinator's restriction or give a coordinator explicit access.
// Those are grievance coordinator
// actions. A caller who reaches the case but is not its grievance coordinator
// (or the organization's Admin or President) is refused with 42501 and the
// translated token casework_access_coordinator_only, before any write (revoking
// a grant too, since it also changes who sees the case); anyone
// who cannot reach it still reads 'case not found' (P0002).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { TRANSLATED_RPC_TOKENS } from "../src/lib/rpcErrorText.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";
import { findMigrationName, loadMigrationSql, stripComments } from "./helpers/migration.js";

const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const MIGRATION = "casework_access_changes_coordinator_only";
const TOKEN = "casework_access_coordinator_only";
const REFUSAL = `raise exception 'only the grievance coordinator can change who sees this case' using errcode = '42501', detail = '${TOKEN}'`;
const sql = stripComments(loadMigrationSql(MIGRATION));
const entry = (sig) => contract.functions.find((fn) => fn.sig === sig);

describe("casework access changes are coordinator actions (static)", () => {
  it("re-emits the caller rule for coordinators and the organization's Admin and President only", () => {
    expect(findMigrationName(MIGRATION) > findMigrationName("20261218185000_advisor_restricted_cases_counts_only")).toBe(true);
    expect(sql).toContain("private.casework_staff_can_access(c.id)");
    expect(sql).toContain("private.member_has_chapter_staff_grant(c.chapter_id, array['coordinator'])");
    expect(sql).toContain("private.has_organization_role(c.organization_id, array['coordinator','admin','vp'])");
    expect(sql).toContain("private.actor_role_covers_member((select auth.uid()), c.chapter_id, 'coordinator', c.user_id, true)");
    expect(sql).not.toContain("array['steward','coordinator','advisor','admin','vp']");
    // Every re-emitted body is guarded against an unreviewed predecessor.
    for (const sig of [
      "private.casework_may_manage_case_access(uuid)", "public.casework_set_restriction(uuid,boolean,text)",
      "public.casework_grant_access(uuid,uuid,text)", "private.learning_undo_case_restriction(text,jsonb)",
      "public.casework_revoke_access(uuid)",
    ]) expect(sql).toContain(`'unreviewed predecessor: ${sig}'`);
  });

  it("refuses a steward by name before any write in restrict, lift and grant", () => {
    const restrict = sql.slice(sql.indexOf("FUNCTION public.casework_set_restriction"), sql.indexOf("FUNCTION public.casework_grant_access"));
    expect(restrict.indexOf("perform private.lock_case_graph(")).toBeLessThan(restrict.indexOf(REFUSAL));
    expect(restrict.indexOf("'case not found' using errcode = 'P0002'")).toBeLessThan(restrict.indexOf(REFUSAL));
    expect(restrict.indexOf(REFUSAL)).toBeLessThan(restrict.indexOf("update public.member_cases set"));
    expect(restrict.indexOf(REFUSAL)).toBeLessThan(restrict.indexOf("'restriction_changed'"));
    const grant = sql.slice(sql.indexOf("FUNCTION public.casework_grant_access"), sql.indexOf("FUNCTION private.learning_undo_case_restriction"));
    expect(grant).toContain("if not private.casework_staff_can_access(v_case.id)\n  then raise exception 'case not found' using errcode = 'P0002'; end if;");
    expect(grant.indexOf(REFUSAL)).toBeGreaterThan(grant.indexOf("'case not found' using errcode = 'P0002'; end if;\n  if not private.casework_may_manage"));
    expect(grant.indexOf(REFUSAL)).toBeLessThan(grant.indexOf("insert into public.casework_access_grants"));
    const revoke = sql.slice(sql.indexOf("FUNCTION public.casework_revoke_access"));
    expect(revoke).toContain("if not private.casework_staff_can_access(v_row.case_id)\n  then raise exception 'grant not found' using errcode = 'P0002'; end if;");
    expect(revoke.indexOf(REFUSAL)).toBeGreaterThan(revoke.indexOf("'grant not found' using errcode = 'P0002'; end if;\n  if not private.casework_may_manage"));
    expect(revoke.indexOf(REFUSAL)).toBeLessThan(revoke.indexOf("update public.casework_access_grants set revoked_at"));
    expect(revoke).not.toContain("array['steward','coordinator','advisor','admin','vp']");
    expect(sql).toContain("or not private.mfa_satisfied() or not private.casework_may_manage_case_access(target) then");
    expect(TRANSLATED_RPC_TOKENS.has(TOKEN)).toBe(true);
  });

  it("pins the new rule in the database contract", () => {
    expect(entry("private.casework_may_manage_case_access(p_case_id uuid)").bodyContains)
      .toEqual(expect.arrayContaining(["private.member_has_chapter_staff_grant(c.chapter_id, array['coordinator'])", "private.has_organization_role(c.organization_id, array['coordinator','admin','vp'])"]));
    for (const sig of ["public.casework_set_restriction(p_case_id uuid, p_restricted boolean, p_reason text)", "public.casework_grant_access(p_case_id uuid, p_grantee_user_id uuid, p_reason text)", "public.casework_revoke_access(p_grant_id uuid)"]) {
      expect(entry(sig).bodyContains.some((needle) => needle.includes(`errcode = '42501', detail = '${TOKEN}'`)), sig).toBe(true);
      expect(entry(sig).bodyMd5, sig).toMatch(/^[0-9a-f]{32}$/);
    }
    expect(entry("private.learning_undo_case_restriction(p_mode text, p_entry jsonb)").bodyContains)
      .toContain("or not private.mfa_satisfied() or not private.casework_may_manage_case_access(target)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("only the grievance coordinator changes who sees a case (disposable database)", () => {
  let client;
  const id = Object.fromEntries([
    "member", "steward", "coordinator", "colleague", "admin", "advisor", "outsider", "wide", "unitCoordinator", "otherUnitCoordinator",
    "memberSession", "stewardSession", "coordinatorSession", "colleagueSession", "adminSession", "advisorSession", "outsiderSession", "wideSession",
    "unitCoordinatorSession", "otherUnitCoordinatorSession",
    "org", "otherOrg", "caseId",
  ].map((key) => [key, randomUUID()]));
  const chapter = `case-coord-only-${id.org}`;
  const otherChapter = `case-coord-only-other-${id.otherOrg}`;
  const sisterChapter = `case-coord-only-sister-${id.org}`;

  const act = async (actor, session) => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: "authenticated", sub: actor, session_id: session, aal: "aal2" }),
    ]);
    await client.query("set local role authenticated");
  };

  const attempt = async (text, params = []) => {
    await client.query("savepoint coordinator_only_attempt");
    try {
      const result = await client.query(text, params);
      await client.query("release savepoint coordinator_only_attempt");
      return { ok: true, rows: result.rows };
    } catch (error) {
      await client.query("rollback to savepoint coordinator_only_attempt");
      return { ok: false, code: error.code, detail: error.detail, message: error.message };
    }
  };

  const asOwner = async (text, params = []) => {
    await client.query("reset role");
    return (await client.query(text, params)).rows;
  };

  const restrict = (restricted, reason = "Sensitive witness statements") => attempt(
    "select (c).is_restricted from public.casework_set_restriction($1, $2, $3) c", [id.caseId, restricted, reason],
  );
  const revoke = (grantId) => attempt("select (g).revoked_at is not null as revoked from public.casework_revoke_access($1) g", [grantId]);
  const activeGrantId = async (grantee) => (await asOwner(
    "select id from public.casework_access_grants where case_id = $1 and grantee_user_id = $2 and revoked_at is null", [id.caseId, grantee],
  ))[0]?.id;
  const grant = (grantee, reason = "Covering the step 2 meeting") => attempt(
    "select (g).grantee_user_id from public.casework_grant_access($1, $2, $3) g", [id.caseId, grantee, reason],
  );
  const reaches = async (actor, session) => {
    await act(actor, session);
    return (await client.query("select private.casework_staff_can_access($1) as ok", [id.caseId])).rows[0].ok;
  };
  // Everything a refused change could have written: the case's restriction
  // columns, the active grants and every audit row and journal entry on the case.
  const snapshot = async () => {
    const [state] = await asOwner("select is_restricted, restriction_reason, restricted_by, updated_at from public.member_cases where id = $1", [id.caseId]);
    const grants = await asOwner("select grantee_user_id, granted_by from public.casework_access_grants where case_id = $1 and revoked_at is null order by grantee_user_id", [id.caseId]);
    const audits = await asOwner("select id, event_type, actor_user_id, metadata from public.casework_audit_events where case_id = $1 order by id", [id.caseId]);
    return { state, grants, audits };
  };
  const refusedByName = { ok: false, code: "42501", detail: TOKEN, message: "only the grievance coordinator can change who sees this case" };

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "casework-access-changes-coordinator-only-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("set local lock_timeout = '15s'");

    const people = [
      [id.member, id.memberSession, "Coordinator Only Member"],
      [id.steward, id.stewardSession, "Coordinator Only Assigned Steward"],
      [id.coordinator, id.coordinatorSession, "Coordinator Only Assigned Coordinator"],
      [id.colleague, id.colleagueSession, "Coordinator Only Colleague Coordinator"],
      [id.admin, id.adminSession, "Coordinator Only Organization Admin"],
      [id.advisor, id.advisorSession, "Coordinator Only Organization Advisor"],
      [id.outsider, id.outsiderSession, "Coordinator Only Other Organization Coordinator"],
      [id.wide, id.wideSession, "Coordinator Only Organization-wide Coordinator"],
      // Chapter coordinators limited to a unit, with no organization role
      // grant (their unit scopes are set by the last case below).
      [id.unitCoordinator, id.unitCoordinatorSession, "Coordinator Only Unit Coordinator"],
      [id.otherUnitCoordinator, id.otherUnitCoordinatorSession, "Coordinator Only Other Unit Coordinator"],
    ];
    for (const [user, session] of people) {
      await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}@example.invalid`]);
      await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
      await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic coordinator-only factor','totp','verified',now(),now())", [randomUUID(), user]);
    }
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, `case-coord-only-${id.org}`, id.coordinator]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.otherOrg, `case-coord-only-other-${id.otherOrg}`, id.outsider]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9906)", [chapter, id.org]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9907)", [otherChapter, id.otherOrg]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9908)", [sisterChapter, id.org]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    for (const [user, , name] of people) {
      const [org, home] = user === id.outsider ? [id.otherOrg, otherChapter] : user === id.wide ? [id.org, sisterChapter] : [id.org, chapter];
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, home]);
      await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user, home, name]);
    }
    const roles = [
      [id.org, id.steward, "steward", chapter], [id.org, id.coordinator, "coordinator", chapter], [id.org, id.colleague, "coordinator", chapter],
      [id.org, id.admin, "admin", chapter], [id.org, id.advisor, "advisor", chapter], [id.otherOrg, id.outsider, "coordinator", otherChapter],
      // An organization-wide coordinator whose only chapter membership is a
      // sister chapter of the same organization.
      [id.org, id.wide, "coordinator", sisterChapter],
    ];
    for (const [org, user, role, home] of roles) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [org, user, role]);
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user, role, home]);
    }
    // The case is assigned to one steward and one coordinator and starts
    // unrestricted.
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id)
       values($1,$2,'CASE-COORD-ONLY','CASE-COORD-ONLY','other',$3,$4,$5,$6)`,
      [id.caseId, id.member, id.org, chapter, id.steward, id.coordinator],
    );
    await migrateLegacyStewardFixtures(client);
  }, 120000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("refuses the assigned steward's restriction by name and writes nothing", async () => {
    expect(await reaches(id.steward, id.stewardSession)).toBe(true);
    const before = await snapshot();
    await act(id.steward, id.stewardSession);
    expect(await restrict(true)).toEqual(refusedByName);
    expect(await snapshot()).toEqual(before);
    expect(before.state.is_restricted).toBe(false);
  });

  it("refuses an organization Advisor too, and still answers 'case not found' to someone who cannot reach the case", async () => {
    const before = await snapshot();
    expect(await reaches(id.advisor, id.advisorSession)).toBe(true);
    await act(id.advisor, id.advisorSession);
    expect(await restrict(true)).toEqual(refusedByName);
    expect(await reaches(id.outsider, id.outsiderSession)).toBe(false);
    await act(id.outsider, id.outsiderSession);
    expect(await restrict(true)).toMatchObject({ ok: false, code: "P0002" });
    expect(await grant(id.colleague)).toMatchObject({ ok: false, code: "P0002" });
    expect(await snapshot()).toEqual(before);
  });

  it("lets the case's grievance coordinator restrict it", async () => {
    await act(id.coordinator, id.coordinatorSession);
    expect(await restrict(true)).toEqual({ ok: true, rows: [{ is_restricted: true }] });
    const after = await snapshot();
    expect(after.state).toMatchObject({ is_restricted: true, restriction_reason: "Sensitive witness statements", restricted_by: id.coordinator });
    expect(after.audits.filter((row) => row.event_type === "restriction_changed")).toHaveLength(1);
  });

  it("refuses the assigned steward, who still reaches the restricted case, both lifting the restriction and granting access", async () => {
    expect(await reaches(id.steward, id.stewardSession)).toBe(true);
    expect(await reaches(id.colleague, id.colleagueSession)).toBe(false);
    const before = await snapshot();
    await act(id.steward, id.stewardSession);
    expect(await restrict(false, "")).toEqual(refusedByName);
    expect(await grant(id.colleague)).toEqual(refusedByName);
    expect(await snapshot()).toEqual(before);
    expect(before.state.is_restricted).toBe(true);
    expect(before.grants).toEqual([]);
    expect(await reaches(id.colleague, id.colleagueSession)).toBe(false);
  });

  it("lets the coordinator grant and revoke access, refuses the steward's revoke, and lets the organization Admin lift the restriction", async () => {
    await act(id.coordinator, id.coordinatorSession);
    expect(await grant(id.colleague)).toEqual({ ok: true, rows: [{ grantee_user_id: id.colleague }] });
    expect(await reaches(id.colleague, id.colleagueSession)).toBe(true);
    const granted = await snapshot();
    expect(granted.grants).toEqual([{ grantee_user_id: id.colleague, granted_by: id.coordinator }]);
    expect(granted.audits.filter((row) => row.event_type === "access_granted")).toHaveLength(1);

    // Revoking is the same coordinator action: the steward is refused by name
    // and the grant, the colleague's access and the audit rows stay.
    const grantId = await activeGrantId(id.colleague);
    const beforeRevoke = await snapshot();
    await act(id.steward, id.stewardSession);
    expect(await revoke(grantId)).toEqual(refusedByName);
    expect(await snapshot()).toEqual(beforeRevoke);
    expect(await reaches(id.colleague, id.colleagueSession)).toBe(true);
    await act(id.outsider, id.outsiderSession);
    expect(await revoke(grantId)).toMatchObject({ ok: false, code: "P0002" });
    await act(id.coordinator, id.coordinatorSession);
    expect(await revoke(grantId)).toEqual({ ok: true, rows: [{ revoked: true }] });
    expect(await reaches(id.colleague, id.colleagueSession)).toBe(false);
    expect((await snapshot()).audits.filter((row) => row.event_type === "access_revoked")).toHaveLength(1);
    await act(id.coordinator, id.coordinatorSession);
    expect(await grant(id.colleague)).toEqual({ ok: true, rows: [{ grantee_user_id: id.colleague }] });

    await act(id.admin, id.adminSession);
    expect(await restrict(false, "")).toEqual({ ok: true, rows: [{ is_restricted: false }] });
    const lifted = await snapshot();
    expect(lifted.state).toMatchObject({ is_restricted: false, restriction_reason: null, restricted_by: null });
    expect(lifted.audits.filter((row) => row.event_type === "restriction_changed").map((row) => row.actor_user_id)).toEqual([id.coordinator, id.admin]);
  });

  it("still refuses the coordinator's own lock-out and an unsupported reason with their existing answers", async () => {
    await act(id.coordinator, id.coordinatorSession);
    expect(await restrict(true, "short")).toMatchObject({ ok: false, code: "22023" });
    await act(id.colleague, id.colleagueSession);
    await asOwner("update public.casework_access_grants set revoked_at = now(), revoked_by = $2 where case_id = $1 and revoked_at is null", [id.caseId, id.coordinator]);
    await act(id.colleague, id.colleagueSession);
    expect(await restrict(true)).toMatchObject({ ok: false, code: "22023", detail: "casework_restriction_self_lockout" });
  });

  it("lets an organization-wide coordinator with no membership in the case's chapter restrict and lift it", async () => {
    // The organization-wide coordinator is the case's
    // coordinator, so restricting does not lock them out.
    await asOwner("update public.member_cases set coordinator_user_id = $2 where id = $1", [id.caseId, id.wide]);
    expect(await reaches(id.wide, id.wideSession)).toBe(true);
    await act(id.wide, id.wideSession);
    expect(await restrict(true)).toEqual({ ok: true, rows: [{ is_restricted: true }] });
    expect(await reaches(id.wide, id.wideSession)).toBe(true);
    await act(id.wide, id.wideSession);
    expect(await restrict(false, "")).toEqual({ ok: true, rows: [{ is_restricted: false }] });
    await asOwner("update public.member_cases set coordinator_user_id = $2 where id = $1", [id.caseId, id.coordinator]);
  });

  // #15200 follow-up (#15222): a Grievance coordinator who covers
  // the member only through a chapter coordinator role limited to the member's
  // unit, with no organization role grant at all, restricts and lifts the case.
  // private.actor_role_covers_member is the coverage this coordinator has; a
  // coordinator whose unit does not hold the member still cannot reach it.
  it("lets a coordinator who covers the member only through a unit-scoped chapter role restrict and lift the case", async () => {
    const { unitCoordinator, otherUnitCoordinator, unitCoordinatorSession: unitSession, otherUnitCoordinatorSession: otherUnitSession } = id;
    const memberUnit = randomUUID(), otherUnit = randomUUID();
    await asOwner("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$3,$4,'Coordinator Only Unit A','unit'),($2,$3,$4,'Coordinator Only Unit B','unit')", [memberUnit, otherUnit, id.org, chapter]);
    await asOwner("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [memberUnit, chapter, id.member]);
    for (const [user, unit] of [[unitCoordinator, memberUnit], [otherUnitCoordinator, otherUnit]]) {
      await asOwner("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2) on conflict do nothing", [user, chapter]);
      await asOwner("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2) on conflict do nothing", [user, chapter]);
      await asOwner("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'coordinator',$3)", [user, chapter, unit]);
    }
    // No organization role grant of any kind: the coverage is the chapter role.
    expect(await asOwner("select role from public.organization_role_grants where user_id = any($1::uuid[])", [[unitCoordinator, otherUnitCoordinator]])).toEqual([]);
    const covers = async (actor) => (await asOwner(
      "select private.actor_role_covers_member($1, $2, 'coordinator', $3, true) as ok", [actor, chapter, id.member],
    ))[0].ok;
    expect(await covers(unitCoordinator)).toBe(true);
    expect(await covers(otherUnitCoordinator)).toBe(false);

    // The other unit's coordinator does not cover the member and reads
    // 'case not found', on the open case and once it is restricted.
    const before = await snapshot();
    expect(before.state.is_restricted).toBe(false);
    expect(await reaches(otherUnitCoordinator, otherUnitSession)).toBe(false);
    await act(otherUnitCoordinator, otherUnitSession);
    expect(await restrict(true)).toMatchObject({ ok: false, code: "P0002" });
    expect(await snapshot()).toEqual(before);

    // Made the case's coordinator, the unit coordinator keeps the restricted
    // case, so restricting it is no lock-out.
    await asOwner("update public.member_cases set coordinator_user_id = $2 where id = $1", [id.caseId, unitCoordinator]);
    expect(await reaches(unitCoordinator, unitSession)).toBe(true);
    await act(unitCoordinator, unitSession);
    expect(await restrict(true)).toEqual({ ok: true, rows: [{ is_restricted: true }] });
    expect((await snapshot()).state).toMatchObject({ is_restricted: true, restricted_by: unitCoordinator });
    expect(await reaches(otherUnitCoordinator, otherUnitSession)).toBe(false);
    await act(otherUnitCoordinator, otherUnitSession);
    expect(await restrict(false, "")).toMatchObject({ ok: false, code: "P0002" });
    expect(await reaches(unitCoordinator, unitSession)).toBe(true);
    await act(unitCoordinator, unitSession);
    expect(await restrict(false, "")).toEqual({ ok: true, rows: [{ is_restricted: false }] });
    const lifted = await snapshot();
    expect(lifted.state).toMatchObject({ is_restricted: false, restriction_reason: null, restricted_by: null });
    expect(lifted.audits.slice(before.audits.length).map((row) => [row.event_type, row.actor_user_id]))
      .toEqual([["restriction_changed", unitCoordinator], ["restriction_changed", unitCoordinator]]);
    await asOwner("update public.member_cases set coordinator_user_id = $2 where id = $1", [id.caseId, id.coordinator]);
  });
});
