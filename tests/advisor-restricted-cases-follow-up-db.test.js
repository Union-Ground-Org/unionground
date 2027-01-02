// @vitest-environment node
//
// An earlier access fix, the
// follow-up of #14655 (an Advisor gets restricted cases as
// counts only). Two paths #14779's gate deferred:
//   * a restricted case deleted with its owner's account keeps its audit rows
//     with case_id null; the Advisor and Coordinator branches of
//     casework_audit_events_staff_read must refuse them to anyone who could not
//     open the case, and keep unrestricted retained rows;
//   * public.list_casework_audit_events, a definer reader that filters rows
//     itself, applies the same rules;
//   * the Advisor desk's restrictedOpen counts only restricted cases the caller
//     cannot open and is released only past the floor and its own guard.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "advisor_restricted_cases_follow_up";
const sql = stripComments(loadMigrationSql(FRAGMENT));
const squash = (text) => text.replace(/\s+/g, " ").trim();
const flat = squash(sql);

describe("advisor restricted cases follow-up migration", () => {
  it("applies after #14779's migration and guards every predecessor", () => {
    expect(findMigrationName(FRAGMENT) > findMigrationName("advisor_restricted_cases_counts_only")).toBe(true);
    for (const sig of ["private.pulse_release_safe(uuid,jsonb,text)", "public.get_advisor_desk_trends(text,integer)",
      "public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)"]) {
      expect(flat).toContain(`raise exception 'unreviewed predecessor: ${sig}'`);
    }
    expect(flat).toContain("raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check'");
    expect(flat).toContain("raise exception 'unreviewed predecessor: policy casework_audit_events_staff_read'");
  });

  it("refuses a retained restricted null-case row on both role branches and guards the restricted count", () => {
    const hides = "((case_id IS NULL) AND (NOT private.retained_case_restriction_hides('casework_audit'::text, (id)::text)))";
    expect(flat).toContain(`(private.has_organization_role(organization_id, ARRAY['advisor'::text]) AND (${hides} OR`);
    expect(flat).toContain(`(private.has_organization_role(organization_id, ARRAY['coordinator'::text]) AND (${hides} OR (EXISTS`);
    const policy = flat.slice(flat.indexOf("alter policy casework_audit_events_staff_read"));
    expect(policy).not.toMatch(/AND \(\(case_id IS NULL\) OR/);
    const helper = squash(stripComments(fnBody(sql, "private.retained_case_restriction_hides")));
    expect(helper).toContain("c.is_restricted and not coalesce(");
    expect(helper).toContain("private.has_organization_role(c.organization_id, array['admin','vp'])");
    expect(helper).not.toContain("'advisor'");
    expect(flat).toContain("grant execute on function private.retained_case_restriction_hides(text, text) to authenticated;");
    // #14838: the definer audit reader filters rows itself.
    const reader = squash(stripComments(fnBody(sql, "public.list_casework_audit_events(")));
    expect(reader).not.toContain("array['advisor', 'admin', 'vp']");
    expect(reader).toContain("private.has_organization_role(a.organization_id, array['admin', 'vp']) or ( private.has_organization_role(a.organization_id, array['advisor']) and ( (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text)) or (a.case_id is not null and not private.member_case_restriction_hides(a.case_id)) ) )");
    expect(reader).toContain("private.has_organization_role(a.organization_id, array['coordinator']) and ( (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text)) or (");
    const trends = squash(stripComments(fnBody(sql, "public.get_advisor_desk_trends")));
    expect(trends).toContain("and private.member_case_restriction_hides(c.id)");
    expect(trends).toContain("if pg_catalog.jsonb_array_length(restricted_set) >= floor_size and private.pulse_release_safe(caller_org, pg_catalog.jsonb_build_array(restricted_set), pg_catalog.format(scope, 'restrictedOpen') || at_keys[pg_catalog.array_length(at_keys, 1)])");
    expect(flat.split("desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|")).toHaveLength(3);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("an Advisor gets no retained restricted audit rows, and a guarded restricted count", () => {
  let client;
  const TOKEN = `advfu${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const id = Object.fromEntries(["org", "owner"].map((key) => [key, randomUUID()]));
  const chapter = `adv-fu-${id.org.slice(0, 8)}`;
  const people = {};

  async function person(label) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}-${label}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic follow-up factor','totp','verified',now(),now())", [randomUUID(), user]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    return { id: user, session, label };
  }
  const orgGrant = (who, role) => client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [id.org, who.id, role]);
  async function become(who) {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
    await client.query("set local role authenticated");
  }
  // The table under its policy, and the definer reader that filters rows
  // itself (#14838): for an Advisor, Coordinator or Admin both must
  // give the same answer. (The reader has no retained-scope arm for other
  // staff, so a case's own steward reads a retained row on the table only.)
  const auditRows = async (who, auditId, { reader = true } = {}) => {
    await become(who);
    const { rows } = await client.query("select id from public.casework_audit_events where id = $1", [auditId]);
    const { rows: [{ v }] } = await client.query("select public.list_casework_audit_events(200) v");
    await client.query("reset role");
    const listed = v.filter((item) => String(item.id) === String(auditId)).length;
    if (reader) expect(listed, `${who.label} reader`).toBe(rows.length);
    else expect(listed, `${who.label} reader`).toBeLessThanOrEqual(rows.length);
    return rows.length;
  };
  const trends = async (who) => {
    await become(who);
    const { rows } = await client.query("select public.get_advisor_desk_trends('month', 3) v");
    await client.query("reset role");
    return rows[0].v;
  };
  // A case deleted with its owner's account: its audit row keeps case_id null
  // and the retained-case scope records the case as it was.
  async function retainedAudit(restricted) {
    const caseId = randomUUID();
    const { rows: [{ id: auditId }] } = await client.query(
      `insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id)
       values($1,$2,null,$3,'step_advanced','member_case',$4) returning id`, [id.org, chapter, people.steward.id, caseId]);
    await client.query(
      `insert into private.account_lifecycle_case_scope(case_id,organization_id,chapter_id,owner_id,owner_chapter_id,steward_user_id,coordinator_user_id,is_restricted,grants)
       values($1,$2,$3,$4,$3,$5,null,$6,'[]'::jsonb)`, [caseId, id.org, chapter, randomUUID(), people.steward.id, restricted]);
    await client.query("insert into private.account_lifecycle_history_scope(kind,record_id,case_id) values('casework_audit',$1,$2)", [String(auditId), caseId]);
    return auditId;
  }
  async function cases(count, restricted) {
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,is_restricted,restriction_reason,restricted_at,restricted_by)
       select gen_random_uuid(), $1::uuid, $2 || '-' || $6::boolean::text || n, $2, 'other', $3::uuid, $4, $5::uuid, $6::boolean,
         case when $6::boolean then 'sensitive' end, case when $6::boolean then now() end, case when $6::boolean then $1::uuid end
       from generate_series(1, $7) n`, [id.owner, TOKEN, id.org, chapter, people.steward.id, restricted, count]);
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "advisor-restricted-cases-follow-up-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [id.owner, `${id.owner}@example.invalid`]);
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [id.org, chapter, id.owner]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9951)", [chapter, id.org]);
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.owner]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.owner, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.owner, chapter]);
    people.steward = await person("steward");
    await orgGrant(people.steward, "steward");
    people.orgAdvisor = await person("org-advisor");
    await orgGrant(people.orgAdvisor, "advisor");
    people.advisorAdmin = await person("advisor-admin");
    await orgGrant(people.advisorAdmin, "advisor");
    await orgGrant(people.advisorAdmin, "admin");
    people.admin = await person("admin");
    await orgGrant(people.admin, "admin");
    people.coordinator = await person("coordinator");
    await orgGrant(people.coordinator, "coordinator");
    people.advisorCoordinator = await person("advisor-coordinator");
    await orgGrant(people.advisorCoordinator, "advisor");
    await orgGrant(people.advisorCoordinator, "coordinator");
    await migrateLegacyStewardFixtures(client);
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("refuses an Advisor the audit rows of a restricted case deleted with its owner, and keeps the rest", async () => {
    const restricted = await retainedAudit(true);
    const open = await retainedAudit(false);
    const { rows: [{ id: orgEvent }] } = await client.query(
      `insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id)
       values($1,$2,null,$3,'step_advanced','member_case',$4) returning id`, [id.org, chapter, people.admin.id, randomUUID()]);
    expect(await auditRows(people.orgAdvisor, restricted)).toBe(0);
    expect(await auditRows(people.orgAdvisor, open)).toBe(1);
    expect(await auditRows(people.orgAdvisor, orgEvent)).toBe(1);
    expect(await auditRows(people.admin, restricted)).toBe(1);
    expect(await auditRows(people.advisorAdmin, restricted)).toBe(1);
  });

  it("refuses an Advisor a live restricted case's audit rows on the reader too", async () => {
    await client.query("savepoint live_case");
    const caseId = randomUUID();
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,is_restricted,restriction_reason,restricted_at,restricted_by)
       values($1,$2,$3,$3,'other',$4,$5,$6,true,'sensitive',now(),$2)`, [caseId, id.owner, `${TOKEN}-live`, id.org, chapter, people.steward.id]);
    const { rows: [{ id: auditId }] } = await client.query(
      `insert into public.casework_audit_events(organization_id,chapter_id,case_id,actor_user_id,event_type,entity_type,entity_id)
       values($1,$2,$3,$4,'step_advanced','member_case',$3) returning id`, [id.org, chapter, caseId, people.steward.id]);
    expect(await auditRows(people.orgAdvisor, auditId)).toBe(0);
    expect(await auditRows(people.advisorCoordinator, auditId)).toBe(0);
    expect(await auditRows(people.admin, auditId)).toBe(1);
    await client.query("rollback to savepoint live_case");
  });

  // #14838: the Coordinator branch admitted every null-case row,
  // so a coordinator, or an Advisor who also coordinates, read them.
  it("refuses a Coordinator, and an Advisor who also coordinates, the same rows, and keeps the rest", async () => {
    const restricted = await retainedAudit(true);
    const open = await retainedAudit(false);
    for (const who of [people.coordinator, people.advisorCoordinator]) {
      expect(await auditRows(who, restricted), who.label).toBe(0);
      expect(await auditRows(who, open), who.label).toBe(1);
    }
    // The case's own steward could open it, so its retained rows stay readable.
    expect(await auditRows(people.steward, restricted, { reader: false })).toBe(1);
  });

  it("releases the restricted count only past the floor, counting only cases the caller cannot open", async () => {
    await client.query("savepoint counts");
    // Under the floor: one restricted case among plenty of open cases.
    await cases(30, false);
    await cases(1, true);
    const few = await trends(people.orgAdvisor);
    expect(few.figures.openGrievances.history.at(-1)).toBe(31);
    expect(few.restrictedOpen).toBeNull();
    await client.query("rollback to savepoint counts");
    // Past the floor (25): 26 restricted cases the Advisor cannot open.
    await cases(30, false);
    await cases(26, true);
    const many = await trends(people.orgAdvisor);
    expect(many.figures.openGrievances.history.at(-1)).toBe(56);
    expect(many.restrictedOpen).toBe(26);
    // Advisor and Admin together can open every one: nothing is counted only.
    expect((await trends(people.advisorAdmin)).restrictedOpen).toBeNull();
    await client.query("rollback to savepoint counts");
  });
});
