// @vitest-environment node
// #14989 (BUG-UG-ACCESS-EVENT-WRITER-PREDECESSOR-GUARD-AND-DEMO-ORDER-20261220):
// gate notes on #14983 (20261218237000, record #14895). The next restatement of
// public.record_member_access_event checks that it replaces exactly the body
// 20261218237000 wrote, and the ten-minute updated_case follow-up guard skips a
// shared demo persona, which goes on to #14734's practice answer as it did
// under 20261218232000. The live proof covers a real trigger-recorded entry for
// a chapter-hat steward who then changes selected chapter, and the guard's four
// untested boundaries: viewed_case with an own entry, an entry older than ten
// minutes, another case id and another organization.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const FILE = "20261218247000_access_event_follow_up_guard_predecessor_and_demo_order.sql";
const PREDECESSOR = "20261218237000_access_event_follow_up_guard_before_hat_refusal.sql";
const flat = existsSync(`supabase/migrations/${FILE}`)
  ? stripComments(readFileSync(`supabase/migrations/${FILE}`, "utf8")).replace(/\s+/g, " ") : "";
const contract = JSON.parse(readFileSync("scripts/db-contract.json", "utf8"));
const SIG = "public.record_member_access_event(p_expected_organization_id uuid, p_subject_user_id uuid, p_action text, p_entity_type text, p_entity_id text)";

describe("the access event writer restatement for #14989 (offline)", () => {
  it("refuses to replace any body but the one 20261218237000 wrote", () => {
    const check = flat.indexOf("do $predecessor$");
    expect(check).toBeGreaterThan(0);
    expect(flat).toContain("pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure)) is distinct from '3eae379e28b027c4f9d167b6ef2cf24b'");
    expect(flat).toContain("raise exception 'unreviewed predecessor: public.record_member_access_event(uuid,uuid,text,text,text)' using errcode = '55000'");
    expect(check).toBeLessThan(flat.indexOf("CREATE OR REPLACE FUNCTION public.record_member_access_event"));
  });

  it("skips a shared demo persona in the follow-up guard and keeps the practice answer after the refusals", () => {
    const guard = flat.indexOf("if p_action = 'updated_case' and p_entity_type = 'case' and p_subject_user_id is not null and p_subject_user_id is distinct from caller and p_entity_id is not null and pg_catalog.char_length(p_entity_id) between 1 and 80 and not private.is_shared_demo_persona_user(caller) then");
    expect(guard).toBeGreaterThan(flat.indexOf("if not private.mfa_satisfied()"));
    expect(guard).toBeLessThan(flat.indexOf("raise exception 'not authorized'"));
    const practice = flat.indexOf("if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then");
    expect(practice).toBeGreaterThan(flat.lastIndexOf("raise exception 'not authorized'"));
    expect(practice).toBeLessThan(flat.indexOf("insert into public.member_access_events"));
    expect(flat.split("interval '10 minutes'").length).toBe(2);
  });

  it("sorts after the restatement it replaces, and the contract names a new body", () => {
    expect(FILE > PREDECESSOR).toBe(true);
    const entry = contract.functions.find((fn) => fn.sig === SIG);
    expect(entry?.bodyMd5).toMatch(/^[0-9a-f]{32}$/);
    expect(entry.bodyMd5).not.toBe("3eae379e28b027c4f9d167b6ef2cf24b");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the access event follow-up guard boundaries and demo order on a disposable database (#14989)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "access-event-follow-up-demo-order-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const claims = (user) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" });
  async function call(user, text, values = []) {
    await c.query("savepoint w");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
      await c.query("set local role authenticated");
      return { ok: true, rows: (await c.query(text, values)).rows };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await c.query("rollback to savepoint w");
      await c.query("release savepoint w");
      await c.query("reset role");
    }
  }
  async function person(org, chapter, role, name) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapter, name]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org, user.id, role]);
    }
    return user;
  }
  async function organization(tag) {
    const org = { id: randomUUID(), chapter: `${tag}-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,14989)", [org.chapter, org.id]);
    return org;
  }
  async function entry(org, subject, actor, values = {}) {
    const { action = "updated_case", entity = w.caseId, minutesAgo = 0 } = values;
    return (await c.query(`insert into public.member_access_events
      (organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id, occurred_at)
      values ($1,$2,$3,'steward',$4,'case',$5, now() - make_interval(mins => $6)) returning id`,
      [org, subject, actor, action, entity, minutesAgo])).rows[0].id;
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = await organization("p14989");
    const other = { id: randomUUID(), chapter: `p14989b-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,14990)", [other.chapter, org.id]);
    w = { org, otherChapter: other.chapter };
    w.admin = await person(org.id, org.chapter, "admin", "Proof admin");
    w.member = await person(org.id, org.chapter, "member", "Proof member");
    w.former = await person(org.id, org.chapter, "member", "Former steward");
    await c.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa,updated_by) values (true,$1,false,$2)", [org.id, w.admin.id]);
    w.caseId = randomUUID();
    await c.query("insert into public.member_cases(id,user_id,reference,title,case_type) values ($1,$2,$3,'Shift swap','grievance')",
      [w.caseId, w.member.id, `P14989-${w.caseId.slice(0, 6)}`]);
    w.otherCase = randomUUID();
    await c.query("insert into public.member_cases(id,user_id,reference,title,case_type) values ($1,$2,$3,'Overtime','grievance')",
      [w.otherCase, w.member.id, `P14989-${w.otherCase.slice(0, 6)}`]);
  });
  afterEach(async () => { await c.query("rollback"); });

  const followUp = "select public.record_member_access_event($1,$2,'updated_case','case',$3) v";
  const entries = async () => (await c.query("select count(*)::int n from public.member_access_events where subject_user_id = $1", [w.member.id])).rows[0].n;

  it("answers a chapter-hat steward's follow-up with the entry their case write recorded, after they change selected chapter", async () => {
    const steward = await person(w.org.id, w.org.chapter, "member", "Chapter steward");
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [steward.id, w.otherChapter]);
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2)", [steward.id, w.org.chapter]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2)", [steward.id, w.org.chapter]);
    await scopeFixtureSteward(c, steward.id, w.org.chapter);
    // The case write, as the steward: its trigger records the updated_case entry.
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims(steward)]);
    await c.query("insert into public.member_case_updates(case_id,user_id,body) values ($1,$2,'Called the member back')", [w.caseId, steward.id]);
    await c.query("select set_config('request.jwt.claims', '', true)");
    const recorded = (await c.query(`select id, actor_role from public.member_access_events
      where subject_user_id = $1 and actor_user_id = $2 and action = 'updated_case' and entity_id = $3`, [w.member.id, steward.id, w.caseId])).rows;
    expect(recorded).toHaveLength(1);
    expect(recorded[0].actor_role).toBe("steward");
    // The steward then selects a chapter where they hold no hat; the follow-up
    // is answered with the recorded entry instead of a refusal.
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [steward.id, w.otherChapter]);
    expect(await call(steward, "select public.record_member_access_event($1,$2,'viewed_profile','member',null) v", [w.org.id, w.member.id]))
      .toMatchObject({ ok: false, code: "42501" });
    const answered = await call(steward, followUp, [w.org.id, w.member.id, w.caseId]);
    expect(answered, JSON.stringify(answered)).toMatchObject({ ok: true, rows: [{ v: { ok: true, id: recorded[0].id, organizationId: w.org.id } }] });
    expect(await entries()).toBe(1);
  });

  it("refuses a viewed_case from a caller who has an own updated_case entry", async () => {
    await entry(w.org.id, w.member.id, w.former.id);
    expect(await call(w.former, "select public.record_member_access_event($1,$2,'viewed_case','case',$3) v", [w.org.id, w.member.id, w.caseId]))
      .toMatchObject({ ok: false, code: "42501" });
  });

  it("refuses when the caller's own entry is older than ten minutes", async () => {
    await entry(w.org.id, w.member.id, w.former.id, { minutesAgo: 11 });
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
  });

  it("refuses when the caller's own entry is for another case", async () => {
    await entry(w.org.id, w.member.id, w.former.id, { entity: w.otherCase });
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
  });

  it("refuses when the caller's own entry is in another organization", async () => {
    const elsewhere = await organization("p14989x");
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [elsewhere.id, w.member.id]);
    await entry(elsewhere.id, w.member.id, w.former.id);
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
  });

  async function persona(user) {
    await c.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await c.query("update auth.users set email=$2 where id=$1", [user.id, "rosa.martinez@example.invalid"]);
    await c.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    expect((await c.query("select private.is_shared_demo_persona_user($1) v", [user.id])).rows[0].v).toBe(true);
  }

  it("gives a shared demo staff persona with an own recent entry the practice answer, not that entry", async () => {
    await persona(w.admin);
    await entry(w.org.id, w.member.id, w.admin.id);
    const answered = await call(w.admin, followUp, [w.org.id, w.member.id, w.caseId]);
    expect(answered, JSON.stringify(answered)).toMatchObject({ ok: true, rows: [{ v: { ok: true, id: null, organizationId: w.org.id, practice: true } }] });
    expect(await entries()).toBe(1);
  });

  it("still refuses a shared demo persona the hat check refuses, own entry or not", async () => {
    await persona(w.former);
    await entry(w.org.id, w.member.id, w.former.id);
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
  });

  it("matches the contract's body hash once applied", async () => {
    const live = (await c.query("select md5(pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure)) h")).rows[0].h;
    expect(live).toBe(contract.functions.find((fn) => fn.sig === SIG).bodyMd5);
  });
});
