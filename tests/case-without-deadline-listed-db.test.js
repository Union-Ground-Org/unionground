// @vitest-environment node
//
// #16621 (BUG-UNIONGROUND-CASE-OPENED-FROM-A-FORM-HAS-NO-DEADLINE-AND-NOBODY-IS-TOLD-20261228):
// "What to do next" lists an open case without a running deadline for its Steward
// and its Grievance coordinator until a date is recorded or somebody says that
// none applies (*_closing_a_case_tells_both_and_a_missing_deadline_is_listed.sql, whose
// undo is proven in case-closing-notices-db). Disposable loopback only, one rolled-back
// transaction per test.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("an open case without a deadline in What to do next", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "case-without-deadline-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  afterEach(async () => { await c.query("rollback"); });

  const q = async (text, values = []) => (await c.query(text, values)).rows;
  async function call(user, text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" })]);
      await c.query("set local role authenticated");
      const [row] = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, value: row && Object.values(row)[0] };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const ok = async (answer) => { const said = await answer; expect(said, JSON.stringify(said)).toMatchObject({ ok: true }); return said.value; };
  async function person(name, role = null) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, w.home]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, w.home, `Fictional ${name}`]);
    if (role) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, w.home]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [user.id, role, w.home]);
    }
    if (role === "steward") await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, w.home, w.unit]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  async function openCase({ steward = w.steward, deadline = null, status = "active" } = {}) {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,step,status,deadline,steward_user_id,coordinator_user_id,created_at)
      values ($1,$2,$3,'Shift swap refused','other',$4,$5,'Step 1',$6,current_date+$7::int,$8,$9,now()-interval '3 days')`,
    [id, w.member.id, `CAN-${id.slice(0, 8)}`, w.org, w.home, status, deadline, steward?.id ?? null, w.coordinator.id]);
    return id;
  }
  const list = (user, hat) => ok(call(user, "select public.get_case_queue_next_actions($1,100) as r", [hat]));
  const undated = async (user = w.steward, hat = "steward") => (await list(user, hat)).items.filter((item) => item.kind === "no_deadline").map((item) => item.caseId).sort();
  const say = (none, id = w.caseId, by = w.steward) => call(by, "select public.casework_set_no_deadline($1,$2) as r", [id, none]);
  const said = async (id = w.caseId, by = w.steward) => (await ok(call(by, "select public.casework_get_no_deadline($1) as r", [id]))).noneApplies;
  const words = async () => (await q("select actor_user_id, metadata from public.casework_audit_events where case_id=$1 and event_type='deadline_decided' order by id", [w.caseId])).map((row) => [row.actor_user_id, row.metadata.decision, row.metadata.step]);
  // One transaction has one time: what was said before is older than what follows.
  const later = () => c.query("alter table public.casework_audit_events disable trigger user").then(() => c.query("update public.casework_audit_events set created_at = created_at - interval '1 minute' where case_id=$1", [w.caseId]))
    .then(() => c.query("alter table public.casework_audit_events enable trigger user"));

  beforeEach(async () => {
    await c.query("begin");
    await releaseCalendarHolds(c);
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), home: `undated-${suffix}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional union ' || $2)", [w.org, w.home]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98714)", [w.home, w.org]);
    w.unit = (await q("select id from private.chapter_units where chapter_id=$1 and is_default", [w.home]))[0].id;
    await c.query("insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'features.casework.next_action_queue','true'::jsonb) on conflict (organization_id,setting_key) do update set value=excluded.value", [w.org]);
    w.steward = await person("Steward", "steward");
    w.steward2 = await person("Second Steward", "steward");
    w.coordinator = await person("Coordinator", "coordinator");
    w.member = await person("Member");
    w.caseId = await openCase();
  });

  it("lists it for its Steward and its Grievance coordinator, with no date, and not for another Steward", async () => {
    await openCase({ deadline: 40 });
    await openCase({ status: "resolved" });
    expect(await undated()).toEqual([w.caseId]);
    expect(await undated(w.coordinator, "coordinator")).toEqual([w.caseId]);
    expect(await undated(w.steward2)).toEqual([]);
    const answer = await list(w.steward, "steward");
    const item = answer.items.find((row) => row.kind === "no_deadline");
    expect(item).toMatchObject({ id: `no_deadline:${w.caseId}`, severity: "high", dueDate: null, dueKind: null, days: null, chapterName: w.home, memberName: expect.any(String) });
    expect(answer.summary).toMatchObject({ noDeadline: 1 });
  });

  it("lists a case opened from a member's form until its Steward records a date", async () => {
    const form = randomUUID();
    await c.query("insert into public.member_forms(id,user_id,template_key,status,answers,organization_id) values ($1,$2,'grievance','approved','{}',$3)", [form, w.member.id, w.org]);
    const id = await ok(call(w.steward, "select public.open_form_as_case($1) as r", [form]));
    await c.query("update public.member_cases set steward_user_id=$2 where id=$1", [id, w.steward.id]);
    expect(await undated()).toContain(id);
    await ok(call(w.steward, "select to_jsonb(public.casework_create_deadline($1,'filing','Fictional date',now()+interval '20 days')) as r", [id]));
    expect(await undated()).toEqual([w.caseId]);
  });

  it("stops when a date is recorded, on the case or as a step, and starts again when the last one is finished", async () => {
    await ok(call(w.coordinator, "select public.coordinator_update_case(p_case_id=>$1,p_deadline=>current_date+30,p_reason=>'Some fictional words') as r", [w.caseId]));
    expect(await undated()).toEqual([]);
    const other = await openCase();
    const deadline = await ok(call(w.steward, "select to_jsonb(public.casework_create_deadline($1,'response','Fictional date',now()+interval '20 days')) as r", [other]));
    expect(await undated()).toEqual([]);
    await c.query("update public.casework_deadlines set status='met' where id=$1", [deadline.id]);
    expect(await undated()).toEqual([other]);
  });

  it("stops when somebody says that none applies, once, and goes on when that is taken back", async () => {
    expect(await said()).toBe(false);
    expect(await ok(say(true))).toEqual({ caseId: w.caseId, noneApplies: true, changed: true });
    expect(await ok(say(true))).toEqual({ caseId: w.caseId, noneApplies: true, changed: false });
    expect([await undated(), await undated(w.coordinator, "coordinator"), await said()]).toEqual([[], [], true]);
    await later();
    expect(await ok(say(false, w.caseId, w.coordinator))).toMatchObject({ noneApplies: false, changed: true });
    expect([await undated(), await said()]).toEqual([[w.caseId], false]);
    expect(await words()).toEqual([[w.steward.id, "none_applies", "Step 1"], [w.coordinator.id, "none_applies_withdrawn", "Step 1"]]);
  });

  it("asks again when the case moves to another step or a date was recorded since", async () => {
    await ok(say(true));
    await later();
    await ok(call(w.coordinator, "select to_jsonb(public.casework_advance_step($1,'Step 1','Step 2','Heard',$2)) as r", [w.caseId, randomUUID()]));
    expect([await undated(), await said()]).toEqual([[w.caseId], false]);
    await later();
    await ok(say(true));
    await later();
    const deadline = await ok(call(w.steward, "select to_jsonb(public.casework_create_deadline($1,'response','Fictional date',now()+interval '20 days')) as r", [w.caseId]));
    expect(await say(true)).toEqual({ ok: false, code: "PT409", message: "case has a deadline" });
    await c.query("update public.casework_deadlines set status='met' where id=$1", [deadline.id]);
    expect(await undated()).toEqual([w.caseId]);
  });

  it("asks again when a date is set on the case itself, also after that date is gone", async () => {
    const dated = (id) => call(w.coordinator, "select public.coordinator_update_case(p_case_id=>$1,p_deadline=>current_date+30,p_reason=>'Some fictional words') as r", [id]);
    await ok(say(true));
    await later();
    expect(await said()).toBe(true);
    await ok(dated(w.caseId));
    expect([await undated(), await said()]).toEqual([[], false]);
    // A member on their own case, or an undo, can take the date off again.
    await c.query("update public.member_cases set deadline=null where id=$1", [w.caseId]);
    expect([await undated(), await said()]).toEqual([[w.caseId], false]);
  });

  it("asks again on another step, however the case got there and in the same moment", async () => {
    await ok(say(true));
    await ok(call(w.coordinator, "select to_jsonb(public.casework_advance_step($1,'Step 1','Step 2','Heard',$2)) as r", [w.caseId, randomUUID()]));
    expect([await undated(), await said()]).toEqual([[w.caseId], false]);
    // Several cases at once move without an entry in the list of moves.
    const other = await openCase();
    await ok(say(true, other));
    expect(await said(other)).toBe(true);
    await ok(call(w.coordinator, "select public.casework_bulk_update_cases($1,'active',null,'Step 3',$2) as r", [[other], randomUUID()]));
    expect(await q("select 1 from public.casework_step_transitions where case_id=$1", [other])).toEqual([]);
    expect([await undated(), await said(other)]).toEqual([[w.caseId, other].sort(), false]);
  });

  it("refuses the word of somebody who does not work the case, and on a closed one", async () => {
    for (const by of [w.member, w.steward2]) {
      expect(await say(true, w.caseId, by)).toEqual({ ok: false, code: "P0002", message: "case not found" });
      expect(await call(by, "select public.casework_get_no_deadline($1) as r", [w.caseId])).toEqual({ ok: false, code: "P0002", message: "case not found" });
    }
    expect(await say(true, randomUUID())).toEqual({ ok: false, code: "P0002", message: "case not found" });
    expect(await say(null)).toMatchObject({ ok: false, code: "22023" });
    expect(await say(true, await openCase({ status: "resolved" }))).toEqual({ ok: false, code: "PT409", message: "case is closed" });
    expect(await words()).toEqual([]);
    expect(await call(w.steward, "select private.case_no_deadline_applies($1) as r", [w.caseId])).toMatchObject({ ok: false, code: "42501" });
    expect(await q("select has_function_privilege('anon', f::regprocedure, 'execute') as anon from unnest(array['public.casework_set_no_deadline(uuid,boolean)','public.casework_get_no_deadline(uuid)']) f")).toEqual([{ anon: false }, { anon: false }]);
  });
});
