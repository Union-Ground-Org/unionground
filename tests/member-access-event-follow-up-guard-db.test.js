// @vitest-environment node
// #14895 (BUG-UG-ACCESS-EVENT-FOLLOW-UP-GUARD-BEFORE-HAT-REFUSAL-20261219):
// public.record_member_access_event answers a released phone build's follow-up
// updated_case with the entry the staff case write already recorded, before
// its hat and role refusals, so a write the trigger recorded is never reported
// back as refused. Without such an entry, every refusal stands.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { stripComments } from "./helpers/migration.js";

const FILE = "20261218237000_access_event_follow_up_guard_before_hat_refusal.sql";
const flat = existsSync(`supabase/migrations/${FILE}`)
  ? stripComments(readFileSync(`supabase/migrations/${FILE}`, "utf8")).replace(/\s+/g, " ") : "";

describe("the access event follow-up guard runs before the refusals (#14895, offline)", () => {
  it("checks MFA first, then answers a well-formed updated_case with the caller's own entry, then refuses", () => {
    const mfa = flat.indexOf("if not private.mfa_satisfied()");
    const guard = flat.indexOf("if p_action = 'updated_case' and p_entity_type = 'case' and p_subject_user_id is not null and p_subject_user_id is distinct from caller and p_entity_id is not null and pg_catalog.char_length(p_entity_id) between 1 and 80 then");
    const refusal = flat.indexOf("raise exception 'not authorized'");
    expect(mfa).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(mfa);
    expect(refusal).toBeGreaterThan(guard);
    expect(flat).toContain("and e.actor_user_id = caller");
    // The guard is moved, not doubled.
    expect(flat.split("interval '10 minutes'").length).toBe(2);
  });

  it("keeps the shared demo persona answer (#14734) after the refusals and before the insert", () => {
    const shared = flat.indexOf("if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then");
    expect(shared).toBeGreaterThan(flat.lastIndexOf("raise exception 'not authorized'"));
    expect(shared).toBeLessThan(flat.indexOf("insert into public.member_access_events"));
  });

  it("sorts after #14734's restatement of the function", () => {
    expect(FILE > "20261218232000_shared_demo_case_writes_server_refusal.sql").toBe(true);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the access event follow-up guard on a disposable database (#14895)", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "access-event-follow-up-guard-proof" });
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
  async function person(role, name) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, w.org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, w.org.chapter, name]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org.id, user.id, role]);
    }
    return user;
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = { id: randomUUID(), chapter: `p14895-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,14895)", [org.chapter, org.id]);
    w = { org };
    w.admin = await person("admin", "Proof admin");
    w.member = await person("member", "Proof member");
    w.former = await person("member", "Former steward");
    await c.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa,updated_by) values (true,$1,false,$2)", [org.id, w.admin.id]);
    w.caseId = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type) values ($1,$2,$3,'Shift swap','grievance')`,
      [w.caseId, w.member.id, `P14895-${w.caseId.slice(0, 6)}`]);
  });
  afterEach(async () => { await c.query("rollback"); });

  const followUp = "select public.record_member_access_event($1,$2,'updated_case','case',$3) v";

  it("answers a caller the hat check refuses with the entry a write already recorded for them", async () => {
    // As the trigger would have written it for a write this person made while
    // they still held the hat.
    const recorded = (await c.query(`insert into public.member_access_events
      (organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id)
      values ($1,$2,$3,'steward','updated_case','case',$4) returning id`, [w.org.id, w.member.id, w.former.id, w.caseId])).rows[0].id;
    const answered = await call(w.former, followUp, [w.org.id, w.member.id, w.caseId]);
    expect(answered, JSON.stringify(answered)).toMatchObject({ ok: true, rows: [{ v: { ok: true, id: recorded, organizationId: w.org.id } }] });
    const entries = (await c.query("select count(*)::int n from public.member_access_events where subject_user_id = $1", [w.member.id])).rows[0].n;
    expect(entries).toBe(1);
  });

  it("still refuses that caller with no entry of their own, and still refuses a viewed_case", async () => {
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
    expect(await call(w.former, "select public.record_member_access_event($1,$2,'viewed_case','case',$3) v", [w.org.id, w.member.id, w.caseId]))
      .toMatchObject({ ok: false, code: "42501" });
  });

  it("never answers with another person's entry", async () => {
    await c.query(`insert into public.member_access_events
      (organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id)
      values ($1,$2,$3,'admin','updated_case','case',$4)`, [w.org.id, w.member.id, w.admin.id, w.caseId]);
    expect(await call(w.former, followUp, [w.org.id, w.member.id, w.caseId])).toMatchObject({ ok: false, code: "42501" });
  });

  it("records a staff member's follow-up as before when no entry exists yet", async () => {
    const recorded = await call(w.admin, followUp, [w.org.id, w.member.id, w.caseId]);
    expect(recorded, JSON.stringify(recorded)).toMatchObject({ ok: true, rows: [{ v: { ok: true, organizationId: w.org.id } }] });
    expect(recorded.rows[0].v.id).toEqual(expect.any(String));
  });
});
