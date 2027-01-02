// @vitest-environment node
//
// REQ-UG-MEMBER-ADVOCACY-AUDIT-20261211 (#14158).
// 20261221067015 tells the Steward who holds a case how it ended, and lets a
// Steward send one of four messages to exactly the people the server names.
// The read is new access, so every limit on it has a refused read here. Two
// fictional tenants; everything is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = "20261221067015_steward_case_messages";
const UNION_THREAD_MIGRATION = "20261221067124_message_sends_keep_their_key";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("Steward case messages (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));
  const outcome = stripComments(fnBody(sql, "public.get_steward_case_outcome(p_case_id uuid)"));
  const source = stripComments(fnBody(sql, "private.steward_message_source(p_purpose text, p_case_id uuid)"));

  it("opens the outcome and its date through a function, and no table policy", () => {
    expect(sql).not.toMatch(/create policy|alter policy|drop policy|grant select/i);
    expect(outcome).toContain("pg_catalog.jsonb_build_object('outcome', o.outcome, 'recordedAt', o.updated_at)");
    expect(outcome).not.toMatch(/summary|recorded_by|select \*|to_jsonb/);
    expect(outcome).toContain("private.steward_message_source('member_share', p_case_id)");
    for (const read of [outcome, stripComments(fnBody(sql, "public.list_steward_message_recipients(p_purpose text, p_case_id uuid default null)"))]) {
      expect(read).toContain("perform private.member_pin_require_full_session();");
    }
    for (const limit of ["c.steward_user_id = (select auth.uid())", "c.user_id <> (select auth.uid())", "private.casework_staff_can_access(c.id)"]) {
      expect(source).toContain(limit);
    }
  });

  // Its one caller is src/lib/lostCaseRoutes.js, closed behind a switch until the
  // notice is in both stores; tests/steward-case-ended.test.jsx holds that.
  it("is not called by the app shells, the shared clients or the desk themselves", () => {
    for (const path of ["../src/App.jsx", "../src/lib/memberApi.js", "../src/lib/caseworkApi.js", "../src/views/StewardView.jsx", "../apps/mobile/app/issue/[id].tsx", "../apps/mobile/src/services/supabase.ts"]) {
      expect(readFileSync(new URL(path, import.meta.url), "utf8")).not.toContain("get_steward_case_outcome");
    }
  });

  it("pins every new function in the database contract", () => {
    const row = (sig) => contract.functions.find((entry) => entry.sig === sig);
    for (const sig of ["public.get_steward_case_outcome(p_case_id uuid)", "public.list_steward_message_recipients(p_purpose text, p_case_id uuid)", "public.send_steward_message(p_purpose text, p_case_id uuid, p_recipient_user_id uuid, p_body text, p_operation_id uuid)"]) {
      expect(row(sig), sig).toMatchObject({ secdef: true, exec: "authenticated" });
    }
    for (const sig of ["private.live_chapter_coordinators(p_org uuid, p_chapter text)", "private.steward_message_source(p_purpose text, p_case_id uuid)", "private.steward_message_recipient_ids(p_purpose text, p_case_id uuid)"]) {
      expect(row(sig), sig).toMatchObject({ secdef: true, exec: "" });
    }
    expect(row("public.send_steward_message(p_purpose text, p_case_id uuid, p_recipient_user_id uuid, p_body text, p_operation_id uuid)").bodyContains)
      .toContain("private.item_union(c.user_id, c.organization_id, c.created_at) = source.organization_id");
  });

  it("narrows member_share thread lookup in send_steward_message to the case's own union (#16306)", () => {
    const patchSql = stripComments(loadMigrationSql(UNION_THREAD_MIGRATION));
    const sendFn = stripComments(fnBody(patchSql, "public.send_steward_message"));
    expect(patchSql).not.toMatch(/create policy|alter policy|drop policy/i);
    expect(sendFn).toContain("private.item_union(c.user_id, c.organization_id, c.created_at) = source.organization_id");
    expect(sendFn).toContain("order by c.created_at, c.id limit 1");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Steward case messages on a disposable database", () => {
  let client;
  let t;

  async function person(organization, chapter, role = null) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}')", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function as(userId, statement, args = [], aal = "aal2") {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    await client.query("savepoint cell");
    let result;
    try {
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session })]);
      await client.query("set local role authenticated");
      const { rows } = await client.query(statement, args);
      result = { ok: true, value: rows[0]?.v ?? null, rows };
      await client.query("reset role");
      await client.query("release savepoint cell");
    } catch (error) {
      await client.query("rollback to savepoint cell");
      result = { ok: false, code: error.code || "", detail: error.detail || "", message: error.message || "" };
    }
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
    return result;
  }
  const owner = async (statement, args = []) => (await client.query(statement, args)).rows;
  const outcomeOf = (userId, caseId = t.case, aal) => as(userId, "select public.get_steward_case_outcome($1) as v", [caseId], aal);
  const recipients = (userId, purpose, caseId = t.case) => as(userId, "select public.list_steward_message_recipients($1,$2) as v", [purpose, caseId]);
  const send = (userId, purpose, to, body, { caseId = t.case, operation = randomUUID() } = {}) =>
    as(userId, "select public.send_steward_message($1,$2,$3,$4,$5) as v", [purpose, caseId, to, body, operation]);
  const ids = (result) => result.value.recipients.map((row) => row.userId);
  const unavailable = { ok: false, code: "42501", detail: "steward_case_unavailable" };
  const refusedMessage = { ok: false, code: "42501", detail: "steward_message_unavailable" };
  const refusedPerson = { ok: false, code: "42501", detail: "steward_message_recipient_unavailable" };

  async function openCase(member, steward, coordinator, chapter = t.main, organization = t.orgA) {
    const id = randomUUID();
    await client.query(
      "insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id) values($1,$2,$3,'Proof case','other',$4,$5,$6,$7)",
      [id, member, `GR-${id.slice(0, 8)}`, organization, chapter, steward, coordinator]);
    return id;
  }
  async function end(caseId, member, outcome = "denied") {
    await client.query("update public.member_cases set status='resolved' where id=$1", [caseId]);
    await client.query("insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by) values($1,$2,$3,'Private coordinator summary',$4)", [caseId, member, outcome, t.coordinator]);
  }

  // Only authorized staff may restrict a case. That rule has its own proof; here
  // the state is seeded with triggers held, then they are restored.
  async function restrict(on) {
    await client.query("set local session_replication_role = replica");
    await client.query("update public.member_cases set is_restricted=$2, restricted_by=$3, restriction_reason=case when $2 then 'Fictional restriction for this proof' end, restricted_at=case when $2 then now() end where id=$1", [t.case, on, on ? t.coordinator : null]);
    await client.query("set local session_replication_role = origin");
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "steward-case-messages-proof" });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); });

  beforeEach(async () => {
    await client.query("begin");
    await client.query("set local statement_timeout = '30s'");
    t = { orgA: randomUUID(), orgB: randomUUID() };
    t.main = `scm-main-${t.orgA}`; t.east = `scm-east-${t.orgA}`; t.other = `scm-other-${t.orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$2),($3,$4,$4)", [t.orgA, `scm-${t.orgA}`, t.orgB, `scm-${t.orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Main Floor',$1,'proof',$4,9981), ($2,'East Dock',$2,'proof',$4,9982), ($3,'Depot',$3,'proof',$5,9983)`,
      [t.main, t.east, t.other, t.orgA, t.orgB]);
    t.member = await person(t.orgA, t.main);
    t.steward = await person(t.orgA, t.main, "steward");
    t.covering = await person(t.orgA, t.main, "steward");
    t.east_steward = await person(t.orgA, t.east, "steward");
    t.foreign_steward = await person(t.orgB, t.other, "steward");
    t.coordinator = await person(t.orgA, t.main, "coordinator");
    t.second = await person(t.orgA, t.main, "coordinator");
    t.admin = await person(t.orgA, t.main, "admin");
    // Every Steward has a unit, as every grant since November 2026 does; the
    // member is in the unit of the Steward who holds the case.
    t.unitA = randomUUID(); t.unitB = randomUUID();
    await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Proof unit A'),($2,$3,$4,'Proof unit B')", [t.unitA, t.unitB, t.orgA, t.main]);
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [t.unitA, t.main, t.member]);
    await scopeFixtureSteward(client, t.steward, t.main, t.unitA);
    await scopeFixtureSteward(client, t.covering, t.main, t.unitA);
    await scopeFixtureSteward(client, t.east_steward, t.east);
    await scopeFixtureSteward(client, t.foreign_steward, t.other);
    t.case = await openCase(t.member, t.steward, t.coordinator);
  }, 60000);
  afterEach(async () => { await client.query("rollback"); });

  it("tells the Steward who holds the case the outcome and its date, and nothing a coordinator wrote", async () => {
    expect(await outcomeOf(t.steward)).toMatchObject({ ok: true, value: null });
    await end(t.case, t.member);
    const read = await outcomeOf(t.steward);
    expect(read.ok).toBe(true);
    expect(Object.keys(read.value).sort()).toEqual(["outcome", "recordedAt"]);
    expect(read.value.outcome).toBe("denied");
    expect(Number.isFinite(Date.parse(read.value.recordedAt))).toBe(true);
    // The table itself stays closed to them, summary and all.
    expect((await as(t.steward, "select summary from public.member_case_outcomes where case_id=$1", [t.case])).rows).toEqual([]);
    // A reopened case has not ended, though its earlier row stays.
    await client.query("update public.member_cases set status='active' where id=$1", [t.case]);
    expect(await outcomeOf(t.steward)).toMatchObject({ ok: true, value: null });
  });

  it("refuses everyone who does not hold the case, and an unknown case, with one answer", async () => {
    await end(t.case, t.member);
    for (const who of [t.covering, t.east_steward, t.foreign_steward, t.member, t.coordinator, t.admin]) {
      expect(await outcomeOf(who)).toMatchObject(unavailable);
    }
    expect(await outcomeOf(t.steward, randomUUID())).toMatchObject(unavailable);
    expect(await outcomeOf(t.steward, t.case, "aal1")).toMatchObject({ ok: false, code: "42501" });
  });

  it("refuses the Steward's own case, and the former Steward once the case is somebody else's", async () => {
    const own = await openCase(t.steward, t.steward, t.coordinator);
    await end(own, t.steward);
    expect(await outcomeOf(t.steward, own)).toMatchObject(unavailable);
    await end(t.case, t.member);
    expect((await outcomeOf(t.steward)).value.outcome).toBe("denied");
    await client.query("update public.member_cases set steward_user_id=$2 where id=$1", [t.case, t.covering]);
    expect(await outcomeOf(t.steward)).toMatchObject(unavailable);
    expect((await outcomeOf(t.covering)).value.outcome).toBe("denied");
    await client.query("update public.member_cases set steward_user_id=null where id=$1", [t.case]);
    expect(await outcomeOf(t.covering)).toMatchObject(unavailable);
  });

  it("refuses a Steward who lost the role while the case still names them", async () => {
    await end(t.case, t.member);
    await client.query("delete from public.member_role_chapters where user_id=$1", [t.steward]);
    await client.query("delete from public.member_roles where user_id=$1", [t.steward]);
    expect(await outcomeOf(t.steward)).toMatchObject(unavailable);
    expect(await recipients(t.steward, "case_help")).toMatchObject(refusedMessage);
  });

  it("names the case's coordinator for help, another when that one cannot receive it, and nobody rather than an officer", async () => {
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([t.coordinator]);
    await client.query("update auth.users set banned_until = now() + interval '1 day' where id=$1", [t.coordinator]);
    const fallback = await recipients(t.steward, "case_help");
    expect(fallback.value.recipients).toMatchObject([{ userId: t.second, named: false }]);
    // On a restricted case the fallback may not be able to open it.
    await restrict(true);
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([]);
    expect(await send(t.steward, "case_help", t.second, "Please help")).toMatchObject(refusedPerson);
    await restrict(false);
    await client.query("update auth.users set banned_until = now() + interval '1 day' where id=$1", [t.second]);
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([]);
    expect(await send(t.steward, "case_help", t.admin, "Please help")).toMatchObject(refusedPerson);
  });

  it("lets only someone who covers the member and can open the case stand in for the coordinator", async () => {
    // Adam comes first by name, but his grant is for the other unit.
    const adam = await person(t.orgA, t.main, "coordinator");
    await client.query("update public.member_profiles set full_name='Adam Proof' where id=$1", [adam]);
    await client.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'coordinator',$3)", [adam, t.main, t.unitB]);
    await client.query("update public.member_cases set coordinator_user_id=null where id=$1", [t.case]);
    await client.query("update auth.users set banned_until = now() + interval '1 day' where id=$1", [t.coordinator]);
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([t.second]);
    expect(await send(t.steward, "case_help", adam, "Please help")).toMatchObject(refusedPerson);
    // With the member's identity hidden, nobody stands in.
    await client.query("insert into private.case_identity_privacy(case_id) values ($1)", [t.case]);
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([]);
    expect(await send(t.steward, "case_help", t.second, "Please help")).toMatchObject(refusedPerson);
    // The case's own coordinator still can.
    await client.query("update public.member_cases set coordinator_user_id=$2 where id=$1", [t.case, t.second]);
    expect(ids(await recipients(t.steward, "case_help"))).toEqual([t.second]);
  });

  it("reaches a member who acts as coordinator while the coordinator is away", async () => {
    const acting = await person(t.orgA, t.main);
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [t.orgA, t.admin]);
    const desk = await as(t.admin, "select public.list_acting_officers($1,true) as v", [t.main]);
    const away = desk.value.officers.find((row) => row.id === t.coordinator && row.role === "coordinator");
    const named = await as(t.admin, "select public.name_acting_officer($1,$2,$3,$4,$5,$6::date,$6::date+3) as v", [t.main, t.coordinator, acting, away.role, away.version, away.today]);
    expect(named).toMatchObject({ ok: true });
    await client.query("update auth.users set banned_until = now() + interval '1 day' where id=any($1)", [[t.coordinator, t.second]]);
    expect(ids(await recipients(t.steward, "group_proposal", null))).toEqual([acting]);
    expect(await send(t.steward, "group_proposal", acting, "Group grievance: Scheduling", { caseId: null })).toMatchObject({ ok: true });
  });

  it("offers no message to the member while another chapter is selected, since the send would be refused", async () => {
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [t.steward, t.east]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [t.steward, t.east]);
    expect(ids(await recipients(t.steward, "member_share"))).toEqual([]);
    expect(await send(t.steward, "member_share", t.member, "Hello")).toMatchObject(refusedPerson);
  });

  it("shares one daily count of new conversations with the officer route", async () => {
    const third = await person(t.orgA, t.main, "coordinator");
    for (const to of [t.coordinator, t.second, third]) {
      expect(await send(t.steward, "group_proposal", to, "Group grievance: Scheduling", { caseId: null })).toMatchObject({ ok: true });
    }
    expect(await as(t.steward, "select public.start_officer_conversation($1,$2,$3) as v", [t.admin, "Hello", randomUUID()]))
      .toMatchObject({ ok: false, code: "22023", detail: "officer_contact_limit" });
    // A conversation that is already open is not a new one.
    expect(await send(t.steward, "case_help", t.coordinator, "Please help")).toMatchObject({ ok: true });
  });

  it("sends one help request to the named coordinator, and a retry returns the same message", async () => {
    const operation = randomUUID();
    const first = await send(t.steward, "case_help", t.coordinator, "Please help with this case.", { operation });
    expect(first).toMatchObject({ ok: true, value: { via: "peer" } });
    const again = await send(t.steward, "case_help", t.coordinator, "Please help with this case.", { operation });
    expect(again.value.messageId).toBe(first.value.messageId);
    const rows = await owner("select sender_id, body from public.member_peer_messages where conversation_id=$1", [first.value.conversationId]);
    expect(rows).toEqual([{ sender_id: t.steward, body: "Please help with this case." }]);
    const list = await as(t.coordinator, "select public.list_reward_peer_contact() as v");
    expect(JSON.stringify(list.value)).toContain(first.value.conversationId);
    // Another person, another case holder and a blocked pair are refused.
    expect(await send(t.steward, "case_help", t.second, "Please help")).toMatchObject(refusedPerson);
    expect(await send(t.covering, "case_help", t.coordinator, "Please help")).toMatchObject(refusedMessage);
    await client.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values ($1,$2)", [t.coordinator, t.steward]);
    expect(await send(t.steward, "case_help", t.coordinator, "Please help")).toMatchObject(refusedPerson);
  });

  it("proposes a group step to the chapter's coordinators only, from a Steward, without a case", async () => {
    expect(ids(await recipients(t.steward, "group_proposal", null)).sort()).toEqual([t.coordinator, t.second].sort());
    expect(await send(t.steward, "group_proposal", t.second, "Group grievance: Scheduling", { caseId: null })).toMatchObject({ ok: true, value: { via: "peer" } });
    expect(await recipients(t.steward, "group_proposal")).toMatchObject(refusedMessage);
    expect(await recipients(t.member, "group_proposal", null)).toMatchObject(refusedMessage);
    expect(ids(await recipients(t.east_steward, "group_proposal", null))).toEqual([]);
  });

  it("takes a bargaining note only from the holder of a case that ended in a denial", async () => {
    expect(await recipients(t.steward, "bargaining_note")).toMatchObject(refusedMessage);
    await end(t.case, t.member, "settled");
    expect(await recipients(t.steward, "bargaining_note")).toMatchObject(refusedMessage);
    await client.query("update public.member_case_outcomes set outcome='denied' where case_id=$1", [t.case]);
    expect(ids(await recipients(t.steward, "bargaining_note"))[0]).toBe(t.coordinator);
    expect(await send(t.steward, "bargaining_note", t.second, "Overtime order needs clearer words.")).toMatchObject({ ok: true });
    // A Steward who does not hold it learns nothing from the refusal.
    expect(await recipients(t.covering, "bargaining_note")).toMatchObject(refusedMessage);
  });

  it("shares with the member of the case and nobody else, in their conversation with this Steward, once per operation", async () => {
    expect(ids(await recipients(t.steward, "member_share"))).toEqual([t.member]);
    const operation = randomUUID();
    const first = await send(t.steward, "member_share", t.member, "What we will ask at the meeting.", { operation });
    expect(first).toMatchObject({ ok: true, value: { via: "steward" } });
    const again = await send(t.steward, "member_share", t.member, "What we will ask at the meeting.", { operation });
    expect(again.value).toEqual(first.value);
    expect(await send(t.steward, "member_share", t.member, "Other words", { operation })).toMatchObject({ ok: false, code: "22023" });
    const rows = await owner("select c.user_id, c.steward_user_id, m.sender_kind, m.sender_id, m.body from public.member_messages m join public.member_conversations c on c.id=m.conversation_id where c.id=$1", [first.value.conversationId]);
    expect(rows).toEqual([{ user_id: t.member, steward_user_id: t.steward, sender_kind: "steward", sender_id: t.steward, body: "What we will ask at the meeting." }]);
    const [receipt] = await owner("select metadata::text as text from public.organization_audit_ledger where entity_id=$1", [first.value.messageId]);
    expect(receipt.text).not.toContain("meeting");
    expect(await send(t.steward, "member_share", t.covering, "Hello")).toMatchObject(refusedPerson);
    expect(await send(t.covering, "member_share", t.member, "Hello")).toMatchObject(refusedMessage);
    expect(await send(t.foreign_steward, "member_share", t.member, "Hello")).toMatchObject(refusedMessage);
  });

  it("refuses a purpose, an operation or words it does not take, and writes nothing", async () => {
    for (const refused of [
      await send(t.steward, "case_note", t.coordinator, "Hello"),
      await send(t.steward, "case_help", t.coordinator, "  "),
      await send(t.steward, "case_help", t.coordinator, "x".repeat(4001)),
      await send(t.steward, "case_help", t.coordinator, "Hello", { operation: null }),
    ]) expect(refused).toMatchObject({ ok: false, code: "22023" });
    expect(await owner("select id from public.member_peer_messages where sender_id=$1", [t.steward])).toEqual([]);
  });

  it("reuses an existing thread in the same union for a single-union pair, including a pre-stamp null-organization thread (#16306)", async () => {
    const [{ id: legacyThread, organization_id: legacyOrg }] = await owner(
      "insert into public.member_conversations(user_id, title, initials, steward_user_id, organization_id) values ($1, 'Chapter steward', 'CS', $2, null) returning id, organization_id",
      [t.member, t.steward]);
    expect(legacyOrg).toBeNull();
    const sent = await send(t.steward, "member_share", t.member, "Single-union legacy thread check.");
    expect(sent).toMatchObject({ ok: true, value: { via: "steward", conversationId: legacyThread } });
    const rows = await owner("select body from public.member_messages where conversation_id=$1", [legacyThread]);
    expect(rows).toEqual([{ body: "Single-union legacy thread check." }]);
  });

  // #16306: a Steward and member who share two unions keep one direct thread
  // per union. A case message must go to the thread of the case's own union
  // (or start one there), never pick the other union's thread.
  async function joinSecondUnionForPair() {
    await client.query(
      "insert into public.organization_memberships(organization_id, user_id, status) values ($1,$2,'active'),($1,$3,'active') on conflict do nothing",
      [t.orgB, t.member, t.steward]);
    await client.query(
      "update public.organization_memberships set created_at = now() - interval '10 days' where user_id in ($1,$2) and organization_id in ($3,$4)",
      [t.member, t.steward, t.orgA, t.orgB]);
    await client.query(
      "insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1,$3,'active'),($2,$3,'active') on conflict do nothing",
      [t.member, t.steward, t.other]);
    await client.query(
      "insert into public.member_roles(user_id, role, chapter_id) values ($1,'steward',$2) on conflict do nothing",
      [t.steward, t.other]);
    await client.query(
      "insert into public.member_role_chapters(user_id, role, chapter_id) values ($1,'steward',$2) on conflict do nothing",
      [t.steward, t.other]);
    const unitOther = randomUUID();
    await client.query(
      "insert into private.chapter_units(id, organization_id, chapter_id, name) values ($1,$2,$3,'Proof unit other')",
      [unitOther, t.orgB, t.other]);
    await client.query(
      "insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1,$2,$3) on conflict do nothing",
      [unitOther, t.other, t.member]);
    await scopeFixtureSteward(client, t.steward, t.other, unitOther);
  }

  it("starts a new thread in the case's union when a two-union pair has a thread only in the other union (#16306)", async () => {
    await joinSecondUnionForPair();
    const [{ id: orgBThread }] = await owner(
      "insert into public.member_conversations(user_id, title, initials, steward_user_id, organization_id) values ($1, 'Chapter steward', 'CS', $2, $3) returning id",
      [t.member, t.steward, t.orgB]);
    const operation = randomUUID();
    const first = await send(t.steward, "member_share", t.member, "Update for Union A case.", { operation });
    expect(first).toMatchObject({ ok: true, value: { via: "steward" } });
    expect(first.value.conversationId).not.toBe(orgBThread);
    const [created] = await owner("select organization_id, user_id, steward_user_id from public.member_conversations where id=$1", [first.value.conversationId]);
    expect(created).toEqual({ organization_id: t.orgA, user_id: t.member, steward_user_id: t.steward });
    expect(await owner("select body from public.member_messages where conversation_id=$1", [first.value.conversationId]))
      .toEqual([{ body: "Update for Union A case." }]);
    expect(await owner("select body from public.member_messages where conversation_id=$1", [orgBThread])).toEqual([]);
    // Idempotent replay keeps the same conversation and message.
    const replay = await send(t.steward, "member_share", t.member, "Update for Union A case.", { operation });
    expect(replay.value).toEqual(first.value);
  });

  it("delivers each case message to the thread of its own union when a two-union pair has a thread in each (#16306)", async () => {
    await joinSecondUnionForPair();
    // Seed Union B's thread older than Union A's so an unordered lookup would pick Union B first.
    const [{ id: orgBThread }] = await owner(
      "insert into public.member_conversations(user_id, title, initials, steward_user_id, organization_id, created_at) values ($1, 'Chapter steward', 'CS', $2, $3, now() - interval '2 days') returning id",
      [t.member, t.steward, t.orgB]);
    const [{ id: orgAThread }] = await owner(
      "insert into public.member_conversations(user_id, title, initials, steward_user_id, organization_id, created_at) values ($1, 'Chapter steward', 'CS', $2, $3, now() - interval '1 day') returning id",
      [t.member, t.steward, t.orgA]);
    // A case takes its organization from the member's current chapter, so the member is in the second union only while it opens.
    await client.query("update public.member_profiles set chapter_id=$1 where id=$2", [t.other, t.member]);
    const caseB = await openCase(t.member, t.steward, null, t.other, t.orgB);
    await client.query("update public.member_profiles set chapter_id=$1 where id=$2", [t.main, t.member]);

    const sentA = await send(t.steward, "member_share", t.member, "Union A case message.");
    expect(sentA).toMatchObject({ ok: true, value: { via: "steward", conversationId: orgAThread } });
    expect(await owner("select body from public.member_messages where conversation_id=$1", [orgAThread]))
      .toEqual([{ body: "Union A case message." }]);
    expect(await owner("select body from public.member_messages where conversation_id=$1", [orgBThread])).toEqual([]);

    // Switch both to Union B and send on Union B's case -> lands in Union B's thread only.
    await client.query("update public.member_profiles set chapter_id=$1 where id in ($2,$3)", [t.other, t.member, t.steward]);
    await client.query("update public.member_chapter_memberships set last_selected_at=clock_timestamp() where user_id in ($1,$2) and chapter_id=$3", [t.member, t.steward, t.other]);
    const sentB = await send(t.steward, "member_share", t.member, "Union B case message.", { caseId: caseB });
    expect(sentB).toMatchObject({ ok: true, value: { via: "steward", conversationId: orgBThread } });
    expect(await owner("select body from public.member_messages where conversation_id=$1", [orgBThread]))
      .toEqual([{ body: "Union B case message." }]);
    expect(await owner("select body from public.member_messages where conversation_id=$1", [orgAThread]))
      .toEqual([{ body: "Union A case message." }]);
  });
});
