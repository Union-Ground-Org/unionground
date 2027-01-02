// @vitest-environment node
//
// REQ-UNIONGROUND-GRIEVANCE-SETTLEMENT-RECORDS-20261218 (#14671), the
// database half.
// 1A a settlement is read by the case's existing readers; 2A leadership and
// Grievance coordinators see quarterly counts by outcome type and the money
// total, a restricted case's amount only for a reader who can open the case,
// and the money total withheld under the named floor of 3.
//
// The offline half pins the migration's guards, grants and rules; the live
// half proves the writers, every validation, the readers and the summary on
// an owned disposable database, in one transaction that is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FRAGMENT = "grievance_settlement_records";
const sql = stripComments(loadMigrationSql(FRAGMENT));
const squash = (text) => text.replace(/\s+/g, " ").trim();
const flat = squash(sql);
const body = (name) => squash(stripComments(fnBody(sql, name)));
const currentBody = (name) => squash(stripComments(latestFnBody(name)));
// The first form. The second (#16618) compares what the page showed and then calls it.
const saveBody = currentBody("public.save_case_settlement(\n  p_case_id uuid,\n  p_settled_on date");
const SAVE_SIG = "public.save_case_settlement(uuid, date, text[], bigint, bigint, text, uuid)";

describe("grievance settlement records migration", () => {
  it("sorts after the definitions it restates and guards every predecessor", () => {
    expect(findMigrationName(FRAGMENT) > "20261218273000_steward_workplace_issue_tracker.sql").toBe(true);
    expect(flat).toContain("begin; set local lock_timeout = '5s';");
    expect(flat).toContain("raise exception 'unreviewed predecessor: private.demo_seed_case_graph_digest(uuid)'");
    expect(flat).toContain("raise exception 'unreviewed predecessor: private.demo_seed_case_activity(uuid)'");
    expect(flat).toContain("raise exception 'unreviewed constraint: coordinator_case_audit_action_check'");
    expect(flat).toContain("raise exception 'missing settlement record dependency'");
    expect(flat).toContain("notify pgrst, 'reload schema'; commit;");
  });

  it("keeps the table private: RLS forced, no client grants, no permissive policy, the case-graph locks", () => {
    expect(flat).toContain("alter table private.case_settlements enable row level security;");
    expect(flat).toContain("alter table private.case_settlements force row level security;");
    expect(flat).toContain("revoke all on table private.case_settlements from public, anon, authenticated, service_role;");
    expect(flat).toContain("create policy mfa_assurance on private.case_settlements as restrictive for all to authenticated");
    expect(flat).not.toMatch(/create policy (?!mfa_assurance)\w+ on private\.case_settlements/);
    expect(flat).not.toMatch(/grant [a-z, ]+ on (table )?private\.case_settlements/);
    expect(flat).toContain("create trigger a00_case_graph_lock before insert or update or delete on private.case_settlements for each statement execute function private.lock_case_graph_statement();");
    expect(flat).toContain("for each row execute function private.lock_case_graph_row_keys('{recorded_by},{user_id}', '{case_id}');");
    expect(flat).toContain("case_id uuid primary key references public.member_cases (id) on delete cascade");
    expect(flat).toContain("document_id uuid references public.member_case_files (id) on delete set null");
  });

  it("grants each new function to authenticated only", () => {
    for (const sig of [SAVE_SIG, "public.get_case_settlement(uuid)", "public.get_case_settlement_summary(text)"]) {
      expect(flat).toContain(`revoke all on function ${sig} from public, anon, authenticated, service_role;`);
      expect(flat).toContain(`grant execute on function ${sig} to authenticated;`);
    }
    expect(flat.match(/grant execute on function/g)).toHaveLength(3);
  });

  it("writes through the coordinator gate or the assigned Steward, audited and never notified", () => {
    const save = saveBody;
    expect(save).toContain("as $function$ begin perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]); declare");
    expect(save).toContain("c := private.coordinator_case_for_update(p_case_id);");
    expect(save).toContain("and x.steward_user_id = caller and x.organization_id = private.current_member_organization() and public.member_has_role(array['steward']) and private.member_case_visible_to_caller(x.id) and coalesce(private.casework_staff_can_access(x.id), false) for update of x;");
    // Blank terms are any run of whitespace, in the
    // function and in the table.
    expect(save).toContain("if clean_terms !~ '\\S' or pg_catalog.char_length(clean_terms) > 4000 then");
    expect(flat).toContain("constraint case_settlements_terms_check check (terms ~ '\\S' and pg_catalog.char_length(terms) between 1 and 4000)");
    expect(save).toContain("where o.case_id = c.id and o.outcome = 'settled'");
    expect(save).toContain("'settlement_recorded'");
    expect(save).toContain("perform private.record_staff_case_update(c.id);");
    expect(save).not.toContain("notify_member");
    expect(flat).toContain("'outcome_recorded', 'settlement_recorded']::text[]");
  });

  it("reads through the case's reader rule and floors the summary at 3", () => {
    const reader = "(c.user_id = (select auth.uid()) or coalesce(private.casework_staff_can_access(c.id), false))";
    expect(body("public.get_case_settlement")).toContain(`or not private.member_case_visible_to_caller(c.id) or not ${reader} then raise exception 'case unavailable'`);
    // Hidden while the case's outcome is not settled.
    expect(body("public.get_case_settlement")).toContain("if s.case_id is null or not exists ( select 1 from public.member_case_outcomes o where o.case_id = c.id and o.outcome = 'settled' ) then return null;");
    const summary = currentBody("public.get_case_settlement_summary");
    expect(summary).toContain("where c.organization_id = org and c.chapter_id = p_chapter_id");
    expect(summary).not.toMatch(/\bs\.(?:chapter_id|organization_id)\b/);
    expect(summary).toContain(`(not c.is_restricted or (private.member_case_visible_to_caller(c.id) and ${reader})) as amount_included`);
    expect(summary).toContain("'floor', 3,");
    expect(summary).toContain("'moneyWithheld', p.money_settlements < 3");
  });
});

describe("settlement record eligibility migration", () => {
  const eligibility = squash(stripComments(loadMigrationSql("case_settlement_record_eligibility")));
  const fn = currentBody("public.can_record_case_settlement");
  const save = saveBody;
  const coordinator = currentBody("private.coordinator_case_for_update");

  it("is a read-only definer granted to authenticated only", () => {
    expect(eligibility).toContain("create function public.can_record_case_settlement(p_case_id uuid) returns boolean language plpgsql stable security definer set search_path = ''");
    expect(eligibility).toContain("revoke all on function public.can_record_case_settlement(uuid) from public, anon, authenticated, service_role;");
    expect(eligibility).toContain("grant execute on function public.can_record_case_settlement(uuid) to authenticated;");
    expect(eligibility.match(/grant execute on function/g)).toHaveLength(1);
    expect(fn).not.toMatch(/\b(insert|update|delete|for update|lock_case_graph)\b/i);
  });

  it("asks the save routine's writer and outcome questions", () => {
    // The contract pins all three installed definitions together, including
    // extra conditions that a list of required fragments would miss.
    expect(save).toContain("c := private.coordinator_case_for_update(p_case_id);");
    expect(save).toContain("where o.case_id = c.id and o.outcome = 'settled'");
    expect(save).toContain("if c.organization_id is null or c.chapter_id is null then");
    // #15854: by the case's own chapter.
    expect(coordinator).toContain("private.coordinator_covers_case(c)");
    expect(coordinator).toContain("private.member_case_visible_to_caller(c.id)");
    for (const clause of [
      "x.steward_user_id = caller",
      "and x.organization_id = private.current_member_organization()",
      "and public.member_has_role(array['steward'])",
      "and private.member_case_visible_to_caller(x.id)",
      "and coalesce(private.casework_staff_can_access(x.id), false)",
      "public.member_has_role(array['coordinator'])",
      "perform private.member_pin_require_full_session();",
    ]) {
      expect(save).toContain(clause);
      expect(fn).toContain(clause);
    }
    for (const clause of [
      "public.member_has_role(array['coordinator']) and private.coordinator_covers_case(x)",
      "where o.case_id = p_case_id and o.outcome = 'settled'",
      "and x.organization_id is not null and x.chapter_id is not null",
    ]) expect(fn).toContain(clause);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("grievance settlement records on an owned disposable database", () => {
  let client;
  const id = Object.fromEntries([
    "org", "foreignOrg", "owner", "mainCase", "restrictedCase", "otherCase", "mainFile", "otherFile", "removedFile", "outsideCase",
  ].map((key) => [key, randomUUID()]));
  const chapter = `settle-${id.org.slice(0, 8)}`;
  const otherChapter = `settle-b-${id.org.slice(0, 8)}`;
  const foreignChapter = `settle-f-${id.foreignOrg.slice(0, 8)}`;
  const people = {};
  const dates = {};

  async function person(label, org = id.org, chapterId = chapter) {
    const user = randomUUID();
    const session = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [user, `${user}-${label}@example.invalid`]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic settlement factor','totp','verified',now(),now())", [randomUUID(), user]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapterId]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapterId]);
    return { id: user, session, label };
  }
  const orgGrant = (who, role, org = id.org) => client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [org, who.id, role]);
  async function become(who) {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: who.id, session_id: who.session, aal: "aal2" })]);
    await client.query("set local role authenticated");
  }
  // Each call runs under its own savepoint, so a refusal leaves the fixture.
  async function call(who, text, values = []) {
    await become(who);
    await client.query("savepoint probe");
    try {
      const { rows } = await client.query(text, values);
      await client.query("release savepoint probe");
      return rows[0]?.v;
    } catch (error) {
      await client.query("rollback to savepoint probe");
      return { code: error.code, message: error.message };
    } finally {
      await client.query("reset role");
    }
  }
  const save = (who, caseId, fields = {}) => {
    const f = {
      settledOn: dates.today, types: ["back_pay", "reinstatement"], backPay: 125000, otherMoney: null,
      terms: "Reinstated with back pay for the six missed shifts.", documentId: null, ...fields,
    };
    return call(who, `select public.save_case_settlement($1, $2::date, $3::text[], $4::bigint, $5::bigint, $6, $7::uuid) v`,
      [caseId, f.settledOn, f.types, f.backPay, f.otherMoney, f.terms, f.documentId]);
  };
  const read = (who, caseId) => call(who, "select public.get_case_settlement($1) v", [caseId]);
  const summary = (who, chapterId = chapter) => call(who, "select public.get_case_settlement_summary($1) v", [chapterId]);
  const refusedCase = { code: "42501", message: "case unavailable" };
  const refusedSummary = { code: "42501", message: "settlement summary unavailable" };
  const invalid = (message) => ({ code: "22023", message });

  async function openCase(caseId, ref, restricted = false, chapterId = chapter, ownerId = id.owner, stewardId = people.steward.id) {
    await client.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,is_restricted,restriction_reason,restricted_at,restricted_by)
       values($1,$2,$3,$3,'other',$4,$5,$6,$7,$8,$9,$10)`,
      [caseId, ownerId, ref, id.org, chapterId, stewardId, restricted, restricted ? "sensitive investigation" : null, restricted ? new Date() : null, restricted ? id.owner : null],
    );
  }
  async function file(fileId, caseId, name, removed = false) {
    await client.query(
      `insert into public.member_case_files(id,case_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,removal_requested_at)
       values($1,$2,$3,'case-files',$4,$5,'application/pdf',9,$3,now(),$6)`,
      [fileId, caseId, id.owner, `${caseId}/${fileId}.pdf`, name, removed ? new Date() : null],
    );
  }
  // A summary fixture: a settled case of this chapter with its settlement
  // written as the table owner.
  async function settled(day, types, backPay, otherMoney, { restricted = false, outcome = "settled" } = {}) {
    const caseId = randomUUID();
    await openCase(caseId, `SETTLE-${caseId.slice(0, 8)}`, restricted);
    await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,$3,'Summary fixture',$4)", [caseId, id.owner, outcome, people.coordinator.id]);
    await client.query(
      `insert into private.case_settlements(case_id,user_id,organization_id,chapter_id,settled_on,outcome_types,back_pay_cents,other_money_cents,terms,recorded_by)
       values($1,$2,$3,$4,$5::date,$6::text[],$7,$8,'Summary fixture terms',$9)`,
      [caseId, id.owner, id.org, chapter, day, types, backPay, otherMoney, people.coordinator.id],
    );
    return caseId;
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "grievance-settlement-records-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [id.owner, `${id.owner}@example.invalid`]);
    for (const [org, slug] of [[id.org, chapter], [id.foreignOrg, foreignChapter]]) {
      await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [org, slug, id.owner]);
    }
    for (const [chapterId, org, order] of [[chapter, id.org, 9951], [otherChapter, id.org, 9952], [foreignChapter, id.foreignOrg, 9953]]) {
      await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,$3)", [chapterId, org, order]);
    }
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true)", [id.org]);
    await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [id.owner, id.owner]);
    await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic settlement factor','totp','verified',now(),now())", [randomUUID(), id.owner]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [id.org, id.owner]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id.owner, chapter]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id.owner, chapter]);
    people.owner = { id: id.owner, session: id.owner, label: "owner" };

    people.steward = await person("steward");
    await orgGrant(people.steward, "steward");
    people.unassignedSteward = await person("unassigned-steward");
    await orgGrant(people.unassignedSteward, "steward");
    people.otherSteward = await person("other-chapter-steward", id.org, otherChapter);
    await orgGrant(people.otherSteward, "steward");
    people.coordinator = await person("coordinator");
    await orgGrant(people.coordinator, "coordinator");
    people.admin = await person("admin");
    await orgGrant(people.admin, "admin");
    people.president = await person("president");
    await orgGrant(people.president, "vp");
    people.advisor = await person("advisor");
    await orgGrant(people.advisor, "advisor");
    // A chapter President (chapter role, no organization grant).
    people.chapterPresident = await person("chapter-president");
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'vp',$2)", [people.chapterPresident.id, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'vp',$2)", [people.chapterPresident.id, chapter]);
    // A Steward of this chapter only (chapter role, no organization grant).
    people.chapterSteward = await person("chapter-steward");
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [people.chapterSteward.id, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [people.chapterSteward.id, chapter]);
    people.member = await person("member");
    people.foreignAdmin = await person("foreign-admin", id.foreignOrg, foreignChapter);
    await orgGrant(people.foreignAdmin, "admin", id.foreignOrg);

    await openCase(id.mainCase, "SETTLE-MAIN");
    await openCase(id.restrictedCase, "SETTLE-RESTRICTED", true);
    await openCase(id.otherCase, "SETTLE-OTHER");
    await file(id.mainFile, id.mainCase, "signed-settlement.pdf");
    await file(id.otherFile, id.otherCase, "other-case.pdf");
    await file(id.removedFile, id.mainCase, "removed.pdf", true);
    await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,'settled','Settled at step 2.',$3)", [id.restrictedCase, id.owner, people.coordinator.id]);

    const { rows: [day] } = await client.query(`select private.chapter_local_day($1)::text as today,
        date_trunc('quarter', private.chapter_local_day($1)::timestamp)::date::text as q0`, [chapter]);
    const shift = (months, days) => {
      const d = new Date(`${day.q0}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + months);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    dates.today = day.today;
    dates.q0 = shift(0, 0);
    dates.tomorrow = new Date(Date.parse(`${dates.today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    dates.quarters = [shift(-9, 0), shift(-6, 0), shift(-3, 0), shift(0, 0)];
    await migrateLegacyStewardFixtures(client);
  }, 180000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback").catch(() => {});
    await client.end();
  });

  it("refuses a settlement before the outcome is recorded as settled", async () => {
    expect(await save(people.coordinator, id.mainCase)).toEqual(invalid("Record the case outcome as settled before its settlement."));
    await become(people.coordinator);
    await client.query("select public.coordinator_record_case_outcome($1, 'denied', 'Denied at step 1.')", [id.mainCase]);
    await client.query("reset role");
    expect(await save(people.coordinator, id.mainCase)).toEqual(invalid("Record the case outcome as settled before its settlement."));
    await become(people.coordinator);
    await client.query("select public.coordinator_record_case_outcome($1, 'settled', 'Settled at step 2.')", [id.mainCase]);
    await client.query("reset role");
  });

  it("lets the case's Grievance coordinator record it, audited, without a notice", async () => {
    const notices = async () => (await client.query("select count(*)::int n from public.member_notifications where user_id=$1", [id.owner])).rows[0].n;
    const before = await notices();
    const saved = await save(people.coordinator, id.mainCase, { types: ["reinstatement", "back_pay", "back_pay"], documentId: id.mainFile });
    expect(saved).toMatchObject({
      caseId: id.mainCase, settledOn: dates.today, outcomeTypes: ["back_pay", "reinstatement"], backPayCents: 125000,
      otherMoneyCents: null, terms: "Reinstated with back pay for the six missed shifts.", documentId: id.mainFile,
    });
    expect(Object.keys(saved).sort()).toEqual(["backPayCents", "caseId", "documentId", "otherMoneyCents", "outcomeTypes", "settledOn", "terms", "updatedAt"]);
    expect(await notices()).toBe(before);
    const { rows: [row] } = await client.query("select recorded_by, organization_id, chapter_id, user_id from private.case_settlements where case_id=$1", [id.mainCase]);
    expect(row).toEqual({ recorded_by: people.coordinator.id, organization_id: id.org, chapter_id: chapter, user_id: id.owner });
    const { rows: audit } = await client.query("select actor_id, before_value, after_value from public.coordinator_case_audit where case_id=$1 and action='settlement_recorded'", [id.mainCase]);
    expect(audit).toEqual([{ actor_id: people.coordinator.id, before_value: null, after_value: {
      settled_on: dates.today, outcome_types: ["back_pay", "reinstatement"], back_pay_cents: 125000,
      other_money_cents: null, terms: "Reinstated with back pay for the six missed shifts.", document_id: id.mainFile,
    } }]);
  });

  it("lets the assigned Steward correct it, with the prior values audited and the member's access entry", async () => {
    const saved = await save(people.steward, id.mainCase, { types: ["policy_change"], backPay: null, otherMoney: 5000, terms: "  Schedule policy rewritten.  ", documentId: id.mainFile });
    expect(saved).toMatchObject({ outcomeTypes: ["policy_change"], backPayCents: null, otherMoneyCents: 5000, terms: "Schedule policy rewritten." });
    const { rows: audit } = await client.query("select actor_id, before_value->>'terms' as before_terms, after_value->>'terms' as after_terms from public.coordinator_case_audit where case_id=$1 and action='settlement_recorded' order by id", [id.mainCase]);
    expect(audit.at(-1)).toEqual({ actor_id: people.steward.id, before_terms: "Reinstated with back pay for the six missed shifts.", after_terms: "Schedule policy rewritten." });
    const { rows: access } = await client.query("select action, entity_id from public.member_access_events where subject_user_id=$1 and actor_user_id=$2", [id.owner, people.steward.id]);
    expect(access).toEqual([{ action: "updated_case", entity_id: id.mainCase }]);
    // The assigned Steward reaches the restricted case too; a plain
    // Grievance coordinator does not.
    expect(await save(people.steward, id.restrictedCase, { backPay: 70000 })).toMatchObject({ caseId: id.restrictedCase });
    expect(await save(people.coordinator, id.restrictedCase)).toEqual(refusedCase);
  });

  it("refuses the member, an unassigned Steward, a Steward of another chapter and a missing case alike", async () => {
    for (const label of ["owner", "member", "unassignedSteward", "otherSteward", "advisor", "foreignAdmin"]) {
      expect(await save(people[label], id.mainCase), label).toEqual(refusedCase);
    }
    expect(await save(people.coordinator, randomUUID())).toEqual(refusedCase);
    expect(await save(people.steward, randomUUID())).toEqual(refusedCase);
  });

  it("checks every field and names it", async () => {
    const cases = [
      [{ types: [] }, "Outcome types: choose at least one."],
      [{ types: null }, "Outcome types: choose at least one."],
      [{ types: ["back_pay", "bonus"] }, "Outcome types: each must be back_pay, reinstatement, policy_change or other."],
      [{ types: ["back_pay"], backPay: null }, "Back pay: enter an amount above zero."],
      [{ types: ["back_pay"], backPay: 0 }, "Back pay: enter an amount above zero."],
      [{ types: ["back_pay"], backPay: 1000000000001 }, "Back pay: the amount is too large."],
      [{ types: ["reinstatement"], backPay: 100 }, "Back pay: leave the amount empty unless back pay is an outcome type."],
      [{ otherMoney: -1 }, "Other money: the amount cannot be below zero."],
      [{ otherMoney: 1000000000001 }, "Other money: the amount is too large."],
      [{ settledOn: null }, "Settlement date: enter the date the settlement was reached."],
      [{ settledOn: dates.tomorrow }, "Settlement date: it cannot be after today."],
      [{ settledOn: "1999-12-31" }, "Settlement date: it cannot be before January 1, 2000."],
      [{ terms: "   " }, "Terms: enter 1 to 4000 characters."],
      [{ terms: null }, "Terms: enter 1 to 4000 characters."],
      [{ terms: "x".repeat(4001) }, "Terms: enter 1 to 4000 characters."],
      [{ terms: "\n\t" }, "Terms: enter 1 to 4000 characters."],
      [{ terms: " \t\r\n \n" }, "Terms: enter 1 to 4000 characters."],
      [{ documentId: id.otherFile }, "That document is not on this case."],
      [{ documentId: id.removedFile }, "That document is not on this case."],
      [{ documentId: randomUUID() }, "That document is not on this case."],
    ];
    for (const [fields, message] of cases) {
      expect(await save(people.coordinator, id.mainCase, fields), message).toEqual(invalid(message));
    }
    // The edges pass: zero other money, the first allowed day, 4000 characters.
    expect(await save(people.coordinator, id.mainCase, { otherMoney: 0, settledOn: "2000-01-01", terms: "y".repeat(4000) })).toMatchObject({ otherMoneyCents: 0, settledOn: "2000-01-01" });
    // The table refuses what the function refuses, for any other writer.
    await client.query("savepoint direct");
    await expect(client.query("update private.case_settlements set outcome_types = array['back_pay','back_pay'] where case_id=$1", [id.mainCase])).rejects.toThrow(/case_settlements_outcome_types_check/);
    await client.query("rollback to savepoint direct");
    await expect(client.query("update private.case_settlements set back_pay_cents = null where case_id=$1", [id.mainCase])).rejects.toThrow(/case_settlements_back_pay_pair/);
    await client.query("rollback to savepoint direct");
    await expect(client.query("update private.case_settlements set terms = E'\\n\\t' where case_id=$1", [id.mainCase])).rejects.toThrow(/case_settlements_terms_check/);
    await client.query("rollback to savepoint direct");
    await client.query("release savepoint direct");
    // Restore the readable settlement for the reader proofs.
    expect(await save(people.coordinator, id.mainCase, { documentId: id.mainFile })).toMatchObject({ documentId: id.mainFile });
  });

  it("is read by the case's existing readers, the Advisor only while the case is unrestricted", async () => {
    for (const label of ["owner", "steward", "coordinator", "admin", "president", "advisor"]) {
      expect(await read(people[label], id.mainCase), label).toMatchObject({
        caseId: id.mainCase, outcomeTypes: ["back_pay", "reinstatement"], backPayCents: 125000,
        documentId: id.mainFile, documentName: "signed-settlement.pdf",
      });
    }
    for (const label of ["owner", "steward", "admin", "president"]) {
      expect(await read(people[label], id.restrictedCase), label).toMatchObject({ caseId: id.restrictedCase, backPayCents: 70000 });
    }
    for (const label of ["advisor", "coordinator", "member", "unassignedSteward", "otherSteward", "foreignAdmin"]) {
      expect(await read(people[label], id.restrictedCase), label).toEqual(refusedCase);
    }
    for (const label of ["member", "otherSteward", "foreignAdmin"]) {
      expect(await read(people[label], id.mainCase), label).toEqual(refusedCase);
    }
    expect(await read(people.coordinator, randomUUID())).toEqual(refusedCase);
    // Why visibility is not the whole reader rule: alone (the restriction,
    // scope and identity narrowing) it admits a plain member of the chapter to
    // an unrestricted case, which the case row itself refuses them.
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: people.member.id, session_id: people.member.session, aal: "aal2" })]);
    expect((await client.query("select private.member_case_visible_to_caller($1) v", [id.mainCase])).rows[0].v).toBe(true);
    expect(await call(people.member, "select count(*)::int v from public.member_cases where id=$1", [id.mainCase])).toBe(0);
    // A case with no settlement answers null; a removed document drops out.
    expect(await read(people.coordinator, id.otherCase)).toBeNull();
    await client.query("update public.member_case_files set removal_requested_at = now() where id=$1", [id.mainFile]);
    expect(await read(people.owner, id.mainCase)).toMatchObject({ documentId: null, documentName: null });
    await client.query("update public.member_case_files set removal_requested_at = null where id=$1", [id.mainFile]);
  });

  it("summarizes four quarters in order with counts by type and the money floor of 3", async () => {
    const [q3, q2, q1, q0] = dates.quarters;
    const day = (start, offset) => new Date(Date.parse(`${start}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
    // Oldest quarter in the window: three money settlements, shown.
    await settled(day(q3, 1), ["back_pay"], 10000, null);
    await settled(day(q3, 2), ["back_pay", "reinstatement"], 20000, 500);
    await settled(day(q3, 3), ["other"], null, 3000);
    // Next: two money settlements and one with none, withheld.
    await settled(day(q2, 1), ["back_pay"], 40000, null);
    await settled(day(q2, 2), ["other"], null, 1000);
    await settled(day(q2, 3), ["policy_change"], null, null);
    // Outside the window, and a case whose outcome is no longer settled.
    await settled(day(q3, -1), ["back_pay"], 99900, null);
    await settled(day(q1, 1), ["back_pay"], 88800, null, { outcome: "denied" });
    // Current quarter: the main case (125000 back pay) and the restricted one
    // (70000), plus two more unrestricted money settlements.
    await settled(q0, ["back_pay"], 30000, null);
    await settled(q0, ["reinstatement", "other"], null, 2500);

    const admin = await summary(people.admin);
    expect(admin.floor).toBe(3);
    expect(admin.quarters.map((q) => q.startsOn)).toEqual([q3, q2, q1, q0]);
    expect(admin.quarters.map((q) => q.quarter)).toEqual(dates.quarters.map((start) => `${start.slice(0, 4)}-Q${Math.floor(Number(start.slice(5, 7)) / 3) + 1}`));
    expect(admin.quarters[0]).toEqual({
      quarter: admin.quarters[0].quarter, startsOn: q3, settlements: 3,
      byType: { back_pay: 2, reinstatement: 1, policy_change: 0, other: 1 },
      moneyCents: 33500, moneySettlements: 3, moneyWithheld: false,
    });
    expect(admin.quarters[1]).toMatchObject({
      settlements: 3, byType: { back_pay: 1, reinstatement: 0, policy_change: 1, other: 1 },
      moneyCents: null, moneySettlements: null, moneyWithheld: true,
    });
    expect(admin.quarters[2]).toMatchObject({ settlements: 0, byType: { back_pay: 0, reinstatement: 0, policy_change: 0, other: 0 }, moneyWithheld: true, moneyCents: null });
    // The Admin opens the restricted case, so its amount is in the total.
    expect(admin.quarters[3]).toMatchObject({
      settlements: 4, byType: { back_pay: 3, reinstatement: 3, policy_change: 0, other: 1 },
      moneyCents: 125000 + 70000 + 30000 + 2500, moneySettlements: 4, moneyWithheld: false,
    });
    // The Advisor cannot open it: counted, but its amount is left out.
    const advisor = await summary(people.advisor);
    expect(advisor.quarters[3]).toMatchObject({ settlements: 4, moneyCents: 125000 + 30000 + 2500, moneySettlements: 3, moneyWithheld: false });
    expect(advisor.quarters.slice(0, 3)).toEqual(admin.quarters.slice(0, 3));
    // Without one unrestricted money settlement the Advisor drops under the
    // floor while the Admin, who still counts the restricted case, does not.
    await client.query("update private.case_settlements set other_money_cents = 0 where case_id in (select case_id from private.case_settlements where chapter_id=$1 and settled_on=$2::date and other_money_cents = 2500)", [chapter, q0]);
    expect((await summary(people.advisor)).quarters[3]).toMatchObject({ settlements: 4, moneyCents: null, moneySettlements: null, moneyWithheld: true });
    expect((await summary(people.admin)).quarters[3]).toMatchObject({ moneyCents: 125000 + 70000 + 30000, moneySettlements: 3, moneyWithheld: false });
  });

  it("counts a moved settlement only in the case's current chapter and organization without a resave", async () => {
    await client.query("savepoint settlement_move");
    try {
      const quarter = async (who, where) => (await summary(who, where)).quarters[2];
      const before = await quarter(people.admin, chapter);
      const moved = await settled(dates.quarters[2], ["back_pay"], 15000, null);
      const one = { settlements: 1, byType: { back_pay: 1 }, moneyWithheld: true, moneyCents: null, moneySettlements: null };
      expect(await quarter(people.admin, chapter)).toMatchObject(one);
      // Normal edits cannot change case ownership. Model an explicit backfill
      // only inside this disposable transaction; restore the guard before reads.
      const move = async (org, destination) => {
        await client.query("alter table public.member_cases disable trigger member_cases_bind_organization");
        await client.query("update public.member_cases set organization_id=$2, chapter_id=$3 where id=$1", [moved, org, destination]);
        await client.query("alter table public.member_cases enable trigger member_cases_bind_organization");
      };
      await move(id.org, otherChapter);
      expect(await quarter(people.admin, chapter)).toEqual(before);
      expect(await quarter(people.admin, otherChapter)).toMatchObject(one);
      expect(await summary(people.chapterPresident, otherChapter)).toEqual(refusedSummary);

      await move(id.foreignOrg, foreignChapter);
      expect(await quarter(people.admin, otherChapter)).toMatchObject({ settlements: 0 });
      expect(await quarter(people.foreignAdmin, foreignChapter)).toMatchObject(one);
      expect(await summary(people.admin, foreignChapter)).toEqual(refusedSummary);
    } finally {
      await client.query("rollback to savepoint settlement_move");
    }
  });

  it("answers the summary to chapter and organization leadership and Grievance coordinators only", async () => {
    for (const label of ["admin", "president", "advisor", "coordinator", "chapterPresident"]) {
      expect((await summary(people[label]))?.quarters, label).toHaveLength(4);
    }
    for (const label of ["owner", "member", "steward", "unassignedSteward", "otherSteward", "foreignAdmin"]) {
      expect(await summary(people[label]), label).toEqual(refusedSummary);
    }
    // Another organization's chapter, and a chapter that does not exist.
    expect(await summary(people.admin, foreignChapter)).toEqual(refusedSummary);
    expect(await summary(people.foreignAdmin, foreignChapter)).toMatchObject({ floor: 3 });
    expect(await summary(people.admin, `missing-${id.org}`)).toEqual(refusedSummary);
  });

  it("refuses an assigned Steward and a coordinator outside their chapter staff scope", async () => {
    // A Steward of this chapter only is assigned on a case of another
    // chapter of the same organization, where they hold no staff role: not a
    // reader of the case, so not a writer either.
    await client.query("reset role");
    // A case's chapter is its owner's, so the owner is a member there.
    const outsideOwner = await person("outside-owner", id.org, otherChapter);
    await openCase(id.outsideCase, "SETTLE-OUTSIDE", false, otherChapter, outsideOwner.id, people.chapterSteward.id);
    await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,'settled','Settled outside.',$3)", [id.outsideCase, outsideOwner.id, people.coordinator.id]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: people.chapterSteward.id, session_id: people.chapterSteward.session, aal: "aal2" })]);
    const probe = (await client.query(`select public.member_has_role(array['steward']) as steward,
        private.member_case_visible_to_caller($1) as visible,
        coalesce(private.casework_staff_can_access($1), false) as staff_access`, [id.outsideCase])).rows[0];
    // Every other check of the Steward path passes: only the reader clause
    // (private.casework_staff_can_access) refuses.
    expect(probe).toEqual({ steward: true, visible: true, staff_access: false });
    expect(await save(people.chapterSteward, id.outsideCase)).toEqual(refusedCase);
    expect(await read(people.chapterSteward, id.outsideCase)).toEqual(refusedCase);
    // A chapter coordinator can pass visibility on this unrestricted case
    // without covering its owner. Save refuses just as for a missing case.
    const coordinator = await person("chapter-coordinator");
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)", [coordinator.id, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [coordinator.id, chapter]);
    await become(coordinator);
    await client.query("reset role");
    const scope = await client.query(`select public.member_has_role(array['coordinator']) as coordinator,
      private.member_case_visible_to_caller($1) as visible,
      public.staff_can_see_user($2, 'coordinator') as covers`, [id.outsideCase, outsideOwner.id]);
    expect(scope.rows[0]).toEqual({ coordinator: true, visible: true, covers: false });
    expect(await call(coordinator, "select public.can_record_case_settlement($1) v", [id.outsideCase])).toBe(false);
    expect(await save(coordinator, id.outsideCase)).toEqual(refusedCase);
    expect(await save(coordinator, randomUUID())).toEqual(refusedCase);
    expect((await client.query("select count(*)::int n from private.case_settlements where case_id=$1", [id.outsideCase])).rows[0].n).toBe(0);
  });

  it("hides a settlement while its case outcome is not settled and shows it again once it is", async () => {
    const q0 = dates.quarters[3];
    const current = async () => (await summary(people.admin)).quarters[3];
    const before = await current();
    expect(await read(people.coordinator, id.mainCase)).toMatchObject({ caseId: id.mainCase, backPayCents: 125000 });
    const outcome = async (value) => {
      await become(people.coordinator);
      await client.query("select public.coordinator_record_case_outcome($1, $2, 'Outcome changed for the proof.')", [id.mainCase, value]);
      await client.query("reset role");
    };
    await outcome("upheld");
    for (const label of ["owner", "steward", "coordinator", "admin"]) {
      expect(await read(people[label], id.mainCase), label).toBeNull();
    }
    const hidden = await current();
    expect(hidden.startsOn).toBe(q0);
    expect(hidden.settlements).toBe(before.settlements - 1);
    expect(hidden.byType.back_pay).toBe(before.byType.back_pay - 1);
    expect(hidden.byType.reinstatement).toBe(before.byType.reinstatement - 1);
    // A correction waits for the outcome too; the row itself is kept.
    expect(await save(people.coordinator, id.mainCase)).toEqual(invalid("Record the case outcome as settled before its settlement."));
    expect((await client.query("select count(*)::int n from private.case_settlements where case_id=$1", [id.mainCase])).rows[0].n).toBe(1);
    await outcome("settled");
    expect(await read(people.owner, id.mainCase)).toMatchObject({ caseId: id.mainCase, backPayCents: 125000, outcomeTypes: ["back_pay", "reinstatement"] });
    expect(await current()).toEqual(before);
    expect(await save(people.coordinator, id.mainCase, { backPay: 130000 })).toMatchObject({ backPayCents: 130000 });
  });

  it("answers whether the caller may record the settlement exactly as the save decides", async () => {
    const can = (who, caseId) => call(who, "select public.can_record_case_settlement($1) v", [caseId]);
    // Before any settlement row: a settled case, a settled restricted case
    // and an unsettled case, each assigned to the Steward.
    await client.query("reset role");
    const fresh = { settled: randomUUID(), restricted: randomUUID(), open: randomUUID() };
    await openCase(fresh.settled, "SETTLE-FIRST");
    await openCase(fresh.restricted, "SETTLE-FIRST-R", true);
    await openCase(fresh.open, "SETTLE-FIRST-OPEN");
    for (const caseId of [fresh.settled, fresh.restricted]) {
      await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,'settled','Settled at step 2.',$3)", [caseId, id.owner, people.coordinator.id]);
    }
    expect((await client.query("select count(*)::int n from private.case_settlements where case_id = any($1::uuid[])", [Object.values(fresh)])).rows[0].n).toBe(0);
    expect(await read(people.steward, fresh.settled)).toBeNull();
    expect(await can(people.steward, fresh.settled)).toBe(true);
    expect(await can(people.coordinator, fresh.settled)).toBe(true);
    expect(await can(people.steward, fresh.restricted)).toBe(true);
    expect(await can(people.coordinator, fresh.restricted)).toBe(false);
    for (const label of ["owner", "member", "unassignedSteward", "otherSteward", "advisor", "chapterSteward", "foreignAdmin"]) {
      expect(await can(people[label], fresh.settled), label).toBe(false);
      expect(await can(people[label], fresh.restricted), label).toBe(false);
    }
    for (const [label, who] of Object.entries(people)) {
      expect(await can(who, fresh.open), label).toBe(false);
    }
    // The yes is the save's yes: the Steward records the first settlement.
    expect(await save(people.steward, fresh.settled)).toMatchObject({ caseId: fresh.settled, backPayCents: 125000 });
    expect(await can(people.steward, id.mainCase)).toBe(true);
    expect(await can(people.coordinator, id.mainCase)).toBe(true);
    expect(await can(people.owner, id.mainCase)).toBe(false);
    expect(await can(people.steward, randomUUID())).toBe(false);
    for (const caseId of [id.mainCase, id.restrictedCase, id.outsideCase, fresh.settled, fresh.restricted, fresh.open, randomUUID()]) {
      for (const [label, who] of Object.entries(people)) {
        const answer = await can(who, caseId);
        const saved = await save(who, caseId);
        expect(answer === true, `${label} on ${caseId}`).toBe(Boolean(saved && !saved.code));
      }
    }
    // While the outcome is not settled, nobody may, and nothing else changes.
    const outcome = async (value) => {
      await become(people.coordinator);
      await client.query("select public.coordinator_record_case_outcome($1, $2, 'Outcome changed for the proof.')", [id.mainCase, value]);
      await client.query("reset role");
    };
    await outcome("withdrawn");
    for (const [label, who] of Object.entries(people)) {
      expect(await can(who, id.mainCase), label).toBe(false);
    }
    await outcome("settled");
    expect(await can(people.steward, id.mainCase)).toBe(true);
  });
});
