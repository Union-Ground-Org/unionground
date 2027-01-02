// @vitest-environment node
//
// REQ-UNIONGROUND-COORDINATOR-CORRECTS-DEADLINE-AND-LAST-MOVE-20261224 (#15840):
// a Grievance coordinator moves a case deadline to an earlier day, and the last
// move of a case is taken back while nothing has happened on the new step.
// The refusals are half of the record: who may not, what may not, and what a
// second person at the same moment is told.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesAfterCaseWords, findMigrationName, stripComments } from "./helpers/migration.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const NAME = findMigrationName("case_deadline_and_last_move_corrections");
const code = stripComments(readFileSync(`supabase/migrations/${NAME}`, "utf8"));
const rollback = readFileSync(`supabase/rollback/${NAME}`, "utf8");
// With its comments: the files check the exact body of the function they replace.
const inTransaction = (sql) => sql.replace(/^(begin|commit);$/gm, "");

describe("case correction migration (offline)", () => {
  it("replaces only the desk's list, so an installed app keeps its refusal", () => {
    expect([...code.matchAll(/create or replace function ([a-z_.]+)/gi)].map((match) => match[1])).toEqual(["public.get_case_queue_next_actions"]);
    expect([...code.matchAll(/create function ([a-z_.]+)/g)].map((match) => match[1])).toEqual([
      "public.coordinator_move_case_deadline_earlier", "private.casework_last_move",
      "public.casework_get_last_move", "public.casework_take_back_step"]);
  });

  it("asks the rules in force who may, and repeats none of them", () => {
    expect(code).not.toMatch(/staff_can_see_user|current_member_chapter|actor_role_covers_member/);
    expect(code).toMatch(/to_regprocedure\('private\.coordinator_covers_case_id\(uuid\)'\) is null/);
  });

  it("keeps every step transition", () => {
    expect(code).not.toMatch(/(delete from|update) public\.casework_step_transitions/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await client.connect();
  return client;
};

async function person(c, org, roles = [], { chapter = org.chapter, coordinatorOf = [] } = {}) {
  const user = { id: randomUUID(), session: randomUUID() };
  await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
  await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
  await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
  await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapter, `Proof ${roles[0] ?? coordinatorOf[0] ?? "member"}`]);
  for (const role of roles) {
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
  }
  for (const [role, scope] of [...roles.map((role) => [role, chapter]), ...coordinatorOf.map((scope) => ["coordinator", scope])]) {
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, scope]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, scope]);
  }
  await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
  await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
  return user;
}

const STEPS = [
  { key: "intake", label: "Intake", deadline_rule: { kind: "none", count: 0, from: "step_entry" } },
  { key: "review", label: "Review", deadline_rule: { kind: "calendar_days", count: 5, from: "step_entry" } },
  { key: "hearing", label: "Hearing", deadline_rule: { kind: "calendar_days", count: 9, from: "step_entry" } },
  { key: "finish", label: "Finish", deadline_rule: { kind: "none", count: 0, from: "step_entry" }, terminal: true },
];

// A committed organization Steward needs a unit of their own, so the committed
// world of the races has none.
async function makeWorld(c, { steward = true } = {}) {
  const slug = `case-fix-${randomUUID().slice(0, 8)}`;
  const org = { id: randomUUID(), chapter: slug, other: `${slug}-b` };
  await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, slug]);
  for (const [index, chapter] of [org.chapter, org.other].entries()) {
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,$3)", [chapter, org.id, 98400 + index]);
  }
  await c.query(OPEN_STEWARD_READING_SQL, [[org.id]]);
  const world = { org, admin: await person(c, org, ["admin"]), coordinator: await person(c, org, ["coordinator"]),
    second: await person(c, org, ["coordinator"]), steward: steward ? await person(c, org, ["steward"]) : null,
    elsewhere: await person(c, org, [], { chapter: org.other, coordinatorOf: [org.other] }), member: await person(c, org) };
  world.case = randomUUID();
  await c.query(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status,articles,
      steward_user_id,coordinator_user_id,deadline,created_at)
    values ($1,$2,$3,$4,'FIX-1','Correction proof','Grievance','intake','active','Article 2',$5,$6,current_date + 380,now() - interval '9 days')`,
  [world.case, world.member.id, org.id, org.chapter, world.steward?.id ?? null, world.coordinator.id]);
  return world;
}

const claims = (user, aal) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal });

live("case corrections on a disposable database (#15840)", () => {
  let c;
  let w;
  beforeAll(async () => { c = await connect("case-corrections-proof"); });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => { await c.query("begin"); w = await makeWorld(c); });
  afterEach(async () => { await c.query("rollback"); });

  async function call(text, values, user, { aal = "aal2" } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(user, aal)]);
      await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("select set_config('request.jwt.claims', '', true)");
      await c.query("release savepoint call");
      return { ok: true, value: rows[0] ? Object.values(rows[0])[0] : undefined, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message, ...(error.constraint ? { constraint: error.constraint } : {}) };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
  };
  const row = async (text, values = [w.case]) => (await c.query(text, values)).rows[0];
  const rows = async (text, values = [w.case]) => (await c.query(text, values)).rows;
  const day = async (offset) => (await row("select (current_date + $1::int)::text as d", [offset])).d;
  const refused = (code, message) => ({ ok: false, code, message });

  describe("an earlier deadline", () => {
    const earlier = (user, to, from, { reason = "Typed 2027 for 2026", status = null, articles = null, options } = {}) => call(
      "select public.coordinator_move_case_deadline_earlier($1,$2::date,$3::date,$4,$5,$6) as r", [w.case, from, to, reason, status, articles], user, options);

    it("moves it, keeps both dates, who and why, and starts its notices afresh", async () => {
      const [from, to] = [await day(380), await day(5)];
      await c.query("update public.member_cases set deadline_notice_7_sent_at = now() where id = $1", [w.case]);
      await c.query("insert into private.staff_deadline_notice_marks(source,deadline_id,due_on,stage,eastern_day) values ('member_case',$1,$2,1,true)", [w.case, from]);
      const moved = await earlier(w.coordinator, to, from, { reason: "  Typed 2027 for 2026 " });
      expect(moved, JSON.stringify(moved)).toMatchObject({ ok: true, value: { id: w.case, deadline: to, status: "active", step: "intake" } });
      expect(await row("select deadline::text, deadline_notice_7_sent_at as notice from public.member_cases where id = $1")).toEqual({ deadline: to, notice: null });
      expect(await rows("select 1 from private.staff_deadline_notice_marks where deadline_id = $1")).toEqual([]);
      expect(await row("select actor_id, action, before_value->>'deadline' as before, after_value->>'deadline' as after, reason from public.coordinator_case_audit where case_id = $1"))
        .toEqual({ actor_id: w.coordinator.id, action: "case_updated", before: from, after: to, reason: "Typed 2027 for 2026" });
      // The staff history says who and why; the member's says both dates.
      const staff = (await call("select kind, details from public.casework_case_history($1, 50)", [w.case], w.coordinator)).rows;
      expect(staff.find((event) => event.kind === "coordinator").details).toMatchObject({ before: { deadline: from }, after: { deadline: to }, reason: "Typed 2027 for 2026" });
      const member = (await call("select kind, details from public.casework_case_history($1, 50)", [w.case], w.member)).rows;
      expect(member.find((event) => event.kind === "fields" && event.details.changes.deadline).details.changes.deadline).toEqual({ old: from, new: to });
      expect(JSON.stringify(member)).not.toContain("Typed 2027");
      // The member is reminded of the corrected day.
      const notices = async () => (await row("select count(*)::int as n from public.member_notifications where user_id = $1", [w.member.id])).n;
      const before = await notices();
      await c.query("select private.case_deadline_notice_sweep()");
      expect(await notices()).toBe(before + 1);
      expect((await row("select deadline_notice_7_sent_at is not null as sent from public.member_cases where id = $1")).sent).toBe(true);
    });

    it("saves the status and the contract articles of the same form in the same history line", async () => {
      const [from, to] = [await day(380), await day(20)];
      const moved = await earlier(w.coordinator, to, from, { status: "resolved", articles: " Article 9 " });
      expect(moved, JSON.stringify(moved)).toMatchObject({ ok: true, value: { status: "resolved", articles: "Article 9", deadline: to } });
      expect(await rows("select before_value->>'articles' as before, after_value->>'articles' as after, after_value->>'status' as status from public.coordinator_case_audit where case_id = $1"))
        .toEqual([{ before: "Article 2", after: "Article 9", status: "resolved" }]);
    });

    it("refuses what is no earlier date, and a date the person has not seen", async () => {
      const from = await day(380);
      const to = await day(10);
      expect(await earlier(w.coordinator, null, from)).toEqual(refused("22023", "deadline may not be cleared"));
      expect(await earlier(w.coordinator, "-infinity", from)).toEqual(refused("22023", "invalid deadline"));
      expect(await earlier(w.coordinator, from, from)).toEqual(refused("22023", "deadline is not earlier"));
      expect(await earlier(w.coordinator, await day(381), from)).toEqual(refused("22023", "deadline is not earlier"));
      expect(await earlier(w.coordinator, to, from, { reason: "  " })).toEqual(refused("22023", "reason must be 1-1000 characters"));
      expect(await earlier(w.coordinator, to, from, { reason: "x".repeat(1001) })).toEqual(refused("22023", "reason must be 1-1000 characters"));
      expect(await earlier(w.coordinator, to, from, { status: "closed" })).toEqual(refused("22023", "invalid status"));
      expect(await earlier(w.coordinator, to, from, { articles: "x".repeat(501) })).toMatchObject({ ok: false, code: "22023" });
      expect(await earlier(w.coordinator, to, await day(379))).toEqual(refused("PT409", "case deadline changed"));
      expect(await earlier(w.coordinator, to, null)).toEqual(refused("PT409", "case deadline changed"));
      await c.query("update public.member_cases set deadline = null where id = $1", [w.case]);
      expect(await earlier(w.coordinator, to, null)).toEqual(refused("22023", "deadline is not earlier"));
      expect(await rows("select 1 from public.coordinator_case_audit where case_id = $1")).toEqual([]);
    });

    it("leaves the function installed apps call as it was", async () => {
      const update = (value) => call("select public.coordinator_update_case($1,null,null,$2::date,'Reason') as r", [w.case, value], w.coordinator);
      expect(await update(await day(10))).toEqual(refused("22023", "deadline may only be extended"));
      expect(await update(null)).toEqual(refused("22023", "deadline may only be extended"));
      expect(await update(await day(400))).toMatchObject({ ok: true });
    });

    // #15869: the form that is told which date the person saw.
    describe("any other deadline, with the date the person saw", () => {
      const save = (user, { saw, to = "-infinity", seen = null, status = null, articles = null }) => call(
        "select public.coordinator_update_case($1,$2::timestamptz,$3::date,$4,null,$5::date,'Reason',$6) as r", [w.case, seen, saw, status, to, articles], user);

      it("refuses a date somebody else set meanwhile and writes nothing", async () => {
        const [saw, corrected, later] = [await day(380), await day(40), await day(400)];
        await c.query("update public.member_cases set deadline = $2 where id = $1", [w.case, corrected]);
        for (const wrong of [saw, null]) expect(await save(w.second, { saw: wrong, to: later })).toEqual(refused("PT409", "case deadline changed"));
        expect(await rows("select 1 from public.coordinator_case_audit where case_id = $1")).toEqual([]);
        expect(await save(w.second, { saw: corrected, to: later })).toMatchObject({ ok: true, value: { deadline: later } });
      });

      it("takes a first date where the person saw none, and not over one that was set since", async () => {
        await c.query("update public.member_cases set deadline = null where id = $1", [w.case]);
        const to = await day(60);
        expect(await save(w.coordinator, { saw: null, to })).toMatchObject({ ok: true, value: { deadline: to } });
        expect(await save(w.second, { saw: null, to: await day(90) })).toEqual(refused("PT409", "case deadline changed"));
      });

      it("refuses nothing that replaces nobody's date", async () => {
        const corrected = await day(40);
        await c.query("update public.member_cases set deadline = $2 where id = $1", [w.case, corrected]);
        // The date that stands already, a save without a date, and one that does not say what it saw.
        expect(await save(w.second, { saw: await day(380), to: corrected })).toMatchObject({ ok: true });
        expect(await save(w.second, { saw: await day(380), articles: "Article 9" })).toMatchObject({ ok: true, value: { articles: "Article 9", deadline: corrected } });
        expect(await save(w.second, { saw: "-infinity", to: await day(400) })).toMatchObject({ ok: true });
      });

      it("asks for the version too when it is sent, and keeps every rule of the save", async () => {
        const saw = await day(380);
        expect(await save(w.coordinator, { saw, to: await day(400), seen: "2026-01-01T00:00:00Z" })).toEqual(refused("PT409", "case changed"));
        expect(await save(w.coordinator, { saw, to: await day(10) })).toEqual(refused("22023", "deadline may only be extended"));
        // Whoever may not work the case is refused as by the save itself, whatever date they name.
        for (const [user, message] of [[w.steward, "coordinator role required"], [w.member, "coordinator role required"], [w.elsewhere, "case unavailable"]]) {
          expect(await save(user, { saw, to: await day(400) }), message).toEqual(refused("42501", message));
        }
        expect(await save(w.member, { saw: null, to: await day(400) })).toEqual(refused("42501", "coordinator role required"));
      });
    });

    it("refuses everyone who may not edit the case's deadline today", async () => {
      const args = [await day(10), await day(380)];
      for (const [user, message] of [[w.steward, "coordinator role required"], [w.admin, "coordinator role required"], [w.member, "coordinator role required"], [w.elsewhere, "case unavailable"]]) {
        expect(await earlier(user, ...args), message).toEqual(refused("42501", message));
      }
      expect(await earlier(w.coordinator, ...args, { options: { aal: "aal1" } })).toMatchObject({ ok: false, code: "42501" });
      // A restricted case: the assigned coordinator may, a colleague without a grant may not.
      await one("select (public.casework_set_restriction($1,true,'Fictional reason')).id as r", [w.case], w.coordinator);
      expect(await earlier(w.second, ...args)).toEqual(refused("42501", "case unavailable"));
      expect(await earlier(w.coordinator, ...args)).toMatchObject({ ok: true });
      await c.query("set local role anon");
      await c.query("savepoint anon");
      await expect(c.query("select public.coordinator_move_case_deadline_earlier($1,current_date,current_date,'x')", [w.case])).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback to savepoint anon");
      await c.query("reset role");
    });
  });

  describe("taking back the last move", () => {
    const advance = (user, from, to, outcome = "Moved on") => one(
      "select (public.casework_advance_step($1,$2,$3,$4,$5)).id::text as r", [w.case, from, to, outcome, randomUUID()], user);
    const offered = (user = w.coordinator, options) => call("select public.casework_get_last_move($1) as r", [w.case], user, options);
    const takeBack = (user, move, reason = "Wrong case", options) => call(
      "select pg_catalog.to_jsonb(public.casework_take_back_step($1,$2,$3)) as r", [w.case, move, reason], user, options);
    const step = async () => (await row("select step from public.member_cases where id = $1")).step;
    const deadlines = () => rows("select id::text, label, status from public.casework_deadlines where case_id = $1 order by due_at, id");
    beforeEach(async () => {
      await one("select public.casework_save_procedure(null,null,null,'Proof procedure',$1,null) as r", [JSON.stringify(STEPS)], w.admin);
      for (const key of ["review", "hearing"]) {
        await one("select (public.casework_create_checklist_template($1,'Grievance',$2,$3,'[{\"label\":\"Collect evidence\",\"required\":false}]')).id as r",
          [w.org.chapter, key, `Checklist ${key}`], w.admin);
      }
    });

    it("puts the case back, keeps both moves, and withdraws what the move had added", async () => {
      await advance(w.coordinator, "intake", "review");
      const kept = await deadlines();
      const move = await advance(w.coordinator, "review", "hearing");
      expect((await offered()).value).toMatchObject({ state: "ready", transitionId: move, fromStep: "review", toStep: "hearing",
        deadline: { label: "Hearing", timeZone: "America/New_York" }, checklist: "Checklist hearing" });
      const back = await takeBack(w.second, move, "  Wrong case ");
      expect(back, JSON.stringify(back)).toMatchObject({ ok: true, value: { from_step: "hearing", to_step: "review", outcome: "Taken back: Wrong case", transitioned_by: w.second.id } });
      expect(await step()).toBe("review");
      expect(await deadlines()).toEqual(kept);
      expect(await rows("select title, step from public.casework_checklists where case_id = $1")).toEqual([{ title: "Checklist review", step: "review" }]);
      expect(await rows(`select t.from_step, t.to_step, t.outcome from public.casework_step_transitions t where t.case_id = $1
        order by (select max(v.id) from private.casework_record_versions v where v.record_id = t.id::text)`)).toEqual([
        { from_step: "intake", to_step: "review", outcome: "Moved on" }, { from_step: "review", to_step: "hearing", outcome: "Moved on" },
        { from_step: "hearing", to_step: "review", outcome: "Taken back: Wrong case" }]);
      expect(await row("select actor_user_id, entity_id::text, metadata->>'takenBackTransitionId' as move, metadata->>'withdrawnDeadlineId' is not null as deadline from public.casework_audit_events where case_id = $1 and event_type = 'step_taken_back'"))
        .toEqual({ actor_user_id: w.second.id, entity_id: back.value.id, move, deadline: true });
      // The withdrawn deadline keeps its versions in the history.
      const staff = (await call("select kind, details from public.casework_case_history($1, 100)", [w.case], w.coordinator)).rows;
      expect(staff.some((event) => event.kind === "fields" && event.details.table === "casework_deadlines" && event.details.op === "DELETE")).toBe(true);
      // The member reads the step as it now is, and both moves.
      expect((await call("select step from public.member_cases where id = $1", [w.case], w.member)).value).toBe("review");
      expect((await call("select outcome from public.casework_step_transitions where case_id = $1", [w.case], w.member)).rows).toHaveLength(3);
      expect((await call("select label from public.casework_deadlines where case_id = $1", [w.case], w.member)).rows).toEqual([{ label: "Review" }]);
      // Nothing is offered now, and the case can move on again.
      expect(await offered()).toMatchObject({ ok: true, value: null });
      await advance(w.coordinator, "review", "hearing");
      expect((await deadlines()).map((deadline) => deadline.label)).toEqual(["Review", "Hearing"]);
    });

    it("answers a repeated request with the same move, and refuses a second one", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      const first = await takeBack(w.coordinator, move);
      expect(await takeBack(w.coordinator, move)).toEqual(first);
      expect(await takeBack(w.second, move)).toEqual(refused("PT409", "case step changed"));
      expect(await takeBack(w.coordinator, first.value.id)).toEqual(refused("PT409", "case step changed"));
      expect(await rows("select 1 from public.casework_step_transitions where case_id = $1")).toHaveLength(2);
    });

    it("takes back only the last move", async () => {
      const first = await advance(w.coordinator, "intake", "review");
      const second = await advance(w.coordinator, "review", "hearing");
      expect(await takeBack(w.coordinator, first)).toEqual(refused("PT409", "case step changed"));
      expect(await takeBack(w.coordinator, randomUUID())).toEqual(refused("PT409", "case step changed"));
      expect(await takeBack(w.coordinator, second)).toMatchObject({ ok: true });
      // The move before it was not the last one when it was made; it stays.
      expect(await takeBack(w.coordinator, first)).toEqual(refused("PT409", "case step changed"));
      expect(await step()).toBe("review");
    });

    it("puts the earlier step's deadline back to open when it was settled after the move", async () => {
      await advance(w.coordinator, "intake", "review");
      const [review] = await deadlines();
      const move = await advance(w.coordinator, "review", "hearing");
      await one("select (public.casework_set_deadline_status($1,'met')).id as r", [review.id], w.steward);
      await one("select (public.casework_set_deadline_status($1,'waived')).id as r", [review.id], w.steward);
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await deadlines()).toEqual([review]);
      expect((await row("select metadata->'restoredDeadlineIds' as ids from public.casework_audit_events where case_id = $1 and event_type = 'step_taken_back'")).ids).toEqual([review.id]);
    });

    it("leaves a deadline settled before the move as it was", async () => {
      await advance(w.coordinator, "intake", "review");
      const [review] = await deadlines();
      await one("select (public.casework_set_deadline_status($1,'met')).id as r", [review.id], w.steward);
      const move = await advance(w.coordinator, "review", "hearing");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await deadlines()).toEqual([{ ...review, status: "met" }]);
    });

    const work = {
      "a checklist item was ticked": async () => {
        const { id } = await row("select i.id from public.casework_checklist_items i join public.casework_checklists k on k.id = i.checklist_id where k.case_id = $1");
        await one("select (public.casework_set_checklist_item($1,true)).id as r", [id], w.steward);
      },
      "its deadline was decided": async () => {
        await one("select (public.casework_set_deadline_status($1,'waived')).id as r", [(await deadlines())[0].id], w.steward);
      },
      "more time was asked for": async () => {
        await one("select (public.casework_request_deadline_extension($1, now() + interval '20 days', 'Fictional records request', $2)).id as r", [(await deadlines())[0].id, randomUUID()], w.member);
      },
      "a deadline was added": async () => {
        await one("select (public.casework_create_deadline($1,'hearing','Hearing day',now() + interval '3 days')).id as r", [w.case], w.steward);
      },
    };
    it.each(Object.keys(work))("refuses once something has happened on the new step: %s", async (name) => {
      const move = await advance(w.coordinator, "intake", "review");
      await work[name]();
      const before = await deadlines();
      expect((await offered()).value).toMatchObject({ state: "worked", transitionId: move });
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "work has been done on this step"));
      expect(await step()).toBe("review");
      expect(await deadlines()).toEqual(before);
    });

    it("counts a deadline added on a step that has no clock of its own", async () => {
      // Without a procedure a move creates no deadline: nothing of the move's
      // own is there to tell the added one from.
      await c.query("update public.casework_procedures set active = false where organization_id = $1", [w.org.id]);
      const move = await advance(w.coordinator, "intake", "Step 1");
      expect((await offered()).value).toMatchObject({ state: "ready", deadline: null });
      await one("select (public.casework_create_deadline($1,'hearing','Hearing day',now() + interval '3 days')).id as r", [w.case], w.steward);
      expect((await offered()).value.state).toBe("worked");
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "work has been done on this step"));
    });

    it("still counts a decision whose author's account is gone", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      await one("select (public.casework_set_deadline_status($1,'waived')).id as r", [(await deadlines())[0].id], w.steward);
      await c.query("update private.casework_record_versions set actor = null where case_id = $1", [w.case]);
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "work has been done on this step"));
    });

    // #15869: deleting an account clears its name on the extensions it asked for or decided.
    const hearing = async () => (await one("select (public.casework_create_deadline($1,'hearing','Hearing day',now() + interval '3 days')).id as r", [w.case], w.steward));
    const askForMore = (deadline) => one("select (public.casework_request_deadline_extension($1, now() + interval '20 days', 'Fictional records request', $2)).id as r", [deadline, randomUUID()], w.steward);
    const decideMore = (extension) => one("select (public.casework_decide_deadline_extension($1, 'approved', null)).id as r", [extension], w.steward);
    const deleteSteward = async () => {
      await c.query("reset role");
      await c.query("delete from auth.users where id = $1", [w.steward.id]);
    };
    const names = () => row(`select e.requested_by, e.decided_by, e.status from public.casework_deadline_extensions e
      join public.casework_deadlines d on d.id = e.deadline_id where d.case_id = $1`);

    it("allows taking back a move after the account behind an older extension was deleted (#15869)", async () => {
      await decideMore(await askForMore(await hearing()));
      const move = await advance(w.coordinator, "intake", "review");
      expect((await offered()).value.state).toBe("ready");
      await deleteSteward();
      expect(await names()).toEqual({ requested_by: null, decided_by: null, status: "approved" });
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
    });

    it("still counts an extension decided after the move once its author's account is deleted (#15869)", async () => {
      const extension = await askForMore(await hearing());
      const move = await advance(w.coordinator, "intake", "review");
      expect((await offered()).value.state).toBe("ready");
      await decideMore(extension);
      expect((await offered()).value.state).toBe("worked");
      await deleteSteward();
      expect((await offered()).value.state).toBe("worked");
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "work has been done on this step"));
    });

    it("still counts a deadline added by somebody whose account is gone", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      await one("select (public.casework_create_deadline($1,'hearing','Hearing day',now() + interval '3 days')).id as r", [w.case], w.steward);
      await c.query("update private.casework_record_versions set actor = null where case_id = $1", [w.case]);
      expect((await offered()).value.state).toBe("worked");
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "work has been done on this step"));
    });

    it("puts an earlier step's deadline back to open when the account of whoever settled it is gone", async () => {
      await advance(w.coordinator, "intake", "review");
      const [review] = await deadlines();
      const move = await advance(w.coordinator, "review", "hearing");
      await one("select (public.casework_set_deadline_status($1,'met')).id as r", [review.id], w.steward);
      await c.query("update private.casework_record_versions set actor = null where case_id = $1", [w.case]);
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await deadlines()).toEqual([review]);
    });

    it("does not count the filing windows the sweep keeps for the case's state, nor a reminder it stamps", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      const window = await row(`insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, created_by)
        select id, organization_id, chapter_id, 'filing', 'MA filing window: Unpaid wages', now() + interval '90 days', user_id from public.member_cases where id = $1 returning id`, [w.case]);
      await c.query("update public.casework_deadlines set due_at = due_at + interval '1 day' where id = $1", [window.id]);
      await c.query("update public.casework_deadlines set reminder_disposition = 'no_recipient' where case_id = $1 and kind = 'procedure'", [w.case]);
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect((await deadlines()).some((row) => row.id === window.id)).toBe(true);
    });

    it("allows taking back a move after the sweep restores an extended filing window (#15633)", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      const window = await row(`insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, created_by)
        select id, organization_id, chapter_id, 'filing', 'MA filing window: Unpaid wages', now() + interval '90 days', user_id from public.member_cases where id = $1 returning id`, [w.case]);
      await c.query("update public.casework_deadlines set status = 'extended', due_at = due_at + interval '10 days' where id = $1", [window.id]);
      await c.query(`insert into public.casework_audit_events (organization_id, chapter_id, case_id, event_type, entity_type, entity_id, metadata)
        select organization_id, chapter_id, case_id, 'deadline_decided', 'deadline', id,
          '{"decision":"extended","reason":"filing_window_restored"}' from public.casework_deadlines where id = $1`, [window.id]);
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await deadlines()).toContainEqual(expect.objectContaining({ id: window.id, status: "extended" }));
    });

    it("still counts a person's filing decision when their account is gone (#15633)", async () => {
      const window = await row(`insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, created_by)
        select id, organization_id, chapter_id, 'filing', 'MA filing window: Unpaid wages', now() + interval '90 days', user_id from public.member_cases where id = $1 returning id`, [w.case]);
      const move = await advance(w.coordinator, "intake", "review");
      await one("select (public.casework_set_deadline_status($1,'waived')).id as r", [window.id], w.steward);
      await c.query("update private.casework_record_versions set actor = null where case_id = $1", [w.case]);
      await c.query("update public.casework_audit_events set actor_user_id = null where entity_id = $1", [window.id]);
      expect((await offered()).value.state).toBe("worked");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: false });
    });

    it("allows taking back a move after the real sweep marked a filing deadline missed (#15633)", async () => {
      const filing = await row(`insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, created_by)
        select id, organization_id, chapter_id, 'filing', 'File the grievance', now() - interval '9 days', $2 from public.member_cases where id = $1 returning id`, [w.case, w.steward.id]);
      const move = await advance(w.coordinator, "intake", "review");
      expect((await offered()).value.state).toBe("ready");
      await c.query("select private.casework_sweep_deadline_reminders(1000)");
      expect((await deadlines()).find((item) => item.id === filing.id).status).toBe("missed");
      expect(await row("select metadata ->> 'automatic' as automatic from public.casework_audit_events where entity_id = $1 and event_type = 'deadline_decided'", [filing.id])).toEqual({ automatic: "true" });
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
    });

    it("does not count a deadline the nightly sweep marked missed as work", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      await c.query("update public.casework_deadlines set status = 'missed' where case_id = $1", [w.case]);
      expect((await offered()).value.state).toBe("ready");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await deadlines()).toEqual([]);
    });

    it("refuses on a closed case and when the earlier step has left the procedure", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      await c.query("update public.member_cases set status = 'resolved' where id = $1", [w.case]);
      expect((await offered()).value.state).toBe("closed");
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "case is closed"));
      await c.query("update public.member_cases set status = 'active' where id = $1", [w.case]);
      const procedure = await row("select id, version from public.casework_procedures where organization_id = $1", [w.org.id]);
      await one("select public.casework_save_procedure($1,null,null,'Proof procedure',$2,$3) as r", [procedure.id, JSON.stringify(STEPS.slice(1)), procedure.version], w.admin);
      expect((await offered()).value.state).toBe("step_gone");
      expect(await takeBack(w.coordinator, move)).toEqual(refused("22023", "earlier step is no longer in the procedure"));
    });

    it("never offers a change of step that was no move forward", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      const procedure = await row("select id, version from public.casework_procedures where organization_id = $1", [w.org.id]);
      const renamed = STEPS.map((entry) => (entry.key === "review" ? { ...entry, key: "second_review", migrate_from: ["review"] } : entry));
      await one("select public.casework_save_procedure($1,null,null,'Proof procedure',$2,$3) as r", [procedure.id, JSON.stringify(renamed), procedure.version], w.admin);
      expect(await step()).toBe("second_review");
      const carried = await row("select id from public.casework_step_transitions where case_id = $1 and outcome = 'procedure_migration'");
      expect(await offered()).toMatchObject({ ok: true, value: null });
      expect(await takeBack(w.coordinator, carried.id)).toEqual(refused("PT409", "case step changed"));
      expect(await takeBack(w.coordinator, move)).toEqual(refused("PT409", "case step changed"));
    });

    it("works without a procedure, where a step is free text", async () => {
      await c.query("update public.casework_procedures set active = false where organization_id = $1", [w.org.id]);
      const move = await advance(w.coordinator, "intake", "Step 1");
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      expect(await step()).toBe("intake");
    });

    it("lets the case's Steward take back their own move only, and nobody else", async () => {
      const own = await advance(w.steward, "intake", "review");
      expect((await offered(w.steward)).value).toMatchObject({ state: "ready", transitionId: own });
      for (const user of [w.member, w.elsewhere]) {
        expect(await offered(user)).toEqual(refused("P0002", "case not found"));
        expect(await takeBack(user, own)).toEqual(refused("P0002", "case not found"));
      }
      // An Admin may work on the case and still not take a move back.
      expect(await offered(w.admin)).toMatchObject({ ok: true, value: null });
      expect(await takeBack(w.admin, own)).toMatchObject({ ok: false, code: "42501" });
      expect(await takeBack(w.steward, own, "Wrong case", { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      expect(await offered(w.steward, { aal: "aal1" })).toMatchObject({ ok: false, code: "42501" });
      expect(await takeBack(w.steward, own)).toMatchObject({ ok: true });
      const theirs = await advance(w.coordinator, "intake", "review");
      expect(await offered(w.steward)).toMatchObject({ ok: true, value: null });
      expect(await takeBack(w.steward, theirs)).toMatchObject({ ok: false, code: "42501" });
      expect(await takeBack(w.coordinator, theirs)).toMatchObject({ ok: true });
      // A move they made does not stay theirs once the case has another Steward.
      const former = await advance(w.steward, "intake", "review");
      const next = await person(c, w.org, ["steward"]);
      await c.query("update public.member_cases set steward_user_id = $2 where id = $1", [w.case, next.id]);
      expect(await takeBack(w.steward, former)).toMatchObject({ ok: false });
      expect(await takeBack(next, former)).toMatchObject({ ok: false, code: "42501" });
    });

    it("gives nobody the Steward's part on a case without a Steward, or of a move whose author is gone", async () => {
      await c.query("update public.member_cases set steward_user_id = null where id = $1", [w.case]);
      // An Admin no longer moves a case they do not work (#16125); such a move from before stays theirs.
      const byAdmin = await advance(w.coordinator, "intake", "review");
      await c.query("set local session_replication_role = replica");
      await c.query("update public.casework_step_transitions set transitioned_by = $2 where id = $1", [byAdmin, w.admin.id]);
      await c.query("set local session_replication_role = origin");
      expect(await offered(w.admin)).toMatchObject({ ok: true, value: null });
      expect(await takeBack(w.admin, byAdmin)).toMatchObject({ ok: false, code: "42501" });
      await c.query("savepoint author");
      await c.query("set local session_replication_role = replica");
      await c.query("update public.member_cases set steward_user_id = $2 where id = $1", [w.case, w.steward.id]);
      await c.query("update public.casework_step_transitions set transitioned_by = null where id = $1", [byAdmin]);
      await c.query("set local session_replication_role = origin");
      expect(await offered(w.steward)).toMatchObject({ ok: true, value: null });
      expect(await takeBack(w.steward, byAdmin)).toMatchObject({ ok: false, code: "42501" });
      expect(await takeBack(w.admin, byAdmin)).toMatchObject({ ok: false, code: "42501" });
      expect(await takeBack(w.coordinator, byAdmin)).toMatchObject({ ok: true });
    });

    it("holds the restriction of a case", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      await one("select (public.casework_set_restriction($1,true,'Fictional reason')).id as r", [w.case], w.coordinator);
      expect(await offered(w.second)).toEqual(refused("P0002", "case not found"));
      expect(await takeBack(w.second, move)).toEqual(refused("P0002", "case not found"));
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
    });

    it("needs a reason of its own length", async () => {
      const move = await advance(w.coordinator, "intake", "review");
      for (const reason of [null, "  ab ", "x".repeat(901)]) {
        expect(await takeBack(w.coordinator, move, reason)).toEqual(refused("22023", "reason must be 3-900 characters"));
      }
      expect(await takeBack(w.coordinator, move, "x".repeat(900))).toMatchObject({ ok: true });
    });

    it("leaves the learning period's undo as it is, and can itself be undone there", async () => {
      await releaseLearningPeriodHold(c);
      await one("select public.start_organization_learning_period() as r", [], w.admin);
      const entry = async (kind) => (await row("select id from private.learning_action_journal where action_kind = $1 order by created_at desc, id desc limit 1", [kind])).id;
      const undo = (id) => call("select public.undo_my_learning_action($1,1) as r", [id], w.coordinator);
      const move = await advance(w.coordinator, "intake", "review");
      const deadline = (await deadlines())[0];
      expect(await takeBack(w.coordinator, move)).toMatchObject({ ok: true });
      // Undoing the taking back puts the move, its deadline and its checklist there again.
      expect(await undo(await entry("casework_step_take_back"))).toMatchObject({ ok: true, value: { status: "undone" } });
      expect(await step()).toBe("review");
      expect(await deadlines()).toEqual([deadline]);
      expect(await rows("select title from public.casework_checklists where case_id = $1")).toEqual([{ title: "Checklist review" }]);
      // The period's own undo of the move works as before, and is no move to take back.
      expect(await undo(await entry("casework_step_advance"))).toMatchObject({ ok: true, value: { status: "undone" } });
      expect(await step()).toBe("intake");
      expect(await offered()).toMatchObject({ ok: true, value: null });
    });
  });

  it("holds a coordinator to the unit they were given", async () => {
    const [mine, theirs] = [randomUUID(), randomUUID()];
    for (const [unit, name] of [[mine, "Fictional unit"], [theirs, "Fictional second unit"]]) {
      await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,$4)", [unit, w.org.id, w.org.chapter, name]);
    }
    await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [mine, w.org.chapter, w.member.id]);
    const limited = async (unit) => {
      const user = await person(c, w.org, [], { coordinatorOf: [w.org.chapter] });
      await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'coordinator',$3)", [user.id, w.org.chapter, unit]);
      return user;
    };
    const [inside, outside] = [await limited(mine), await limited(theirs)];
    const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.coordinator);
    const earlier = (user) => call("select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + 12,'Wrong year') as r", [w.case], user);
    const takeBack = (user) => call("select (public.casework_take_back_step($1,$2,'Wrong case')).to_step as r", [w.case, move], user);
    expect(await earlier(outside)).toEqual(refused("42501", "case unavailable"));
    expect(await takeBack(outside)).toEqual(refused("P0002", "case not found"));
    expect(await earlier(inside)).toMatchObject({ ok: true });
    expect(await takeBack(inside)).toMatchObject({ ok: true, value: "intake" });
  });

  it("holds the protected identity of a member", async () => {
    // Only the people on the case, and the offices above, may know whose it is.
    await c.query("insert into private.case_identity_privacy(case_id) values ($1)", [w.case]);
    const earlier = (user) => call("select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + 12,'Wrong year') as r", [w.case], user);
    const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.coordinator);
    expect(await earlier(w.second)).toEqual(refused("42501", "case unavailable"));
    expect(await call("select (public.casework_take_back_step($1,$2,'Wrong case')).to_step as r", [w.case, move], w.second)).toEqual(refused("P0002", "case not found"));
    expect(await earlier(w.coordinator)).toMatchObject({ ok: true });
  });

  // #15854: a member of two chapters. Which one they have open is theirs to
  // choose, and must not decide who may correct their case.
  describe.each(["the case's own chapter", "the other chapter"])("a member of two chapters who has %s open", (opened) => {
    let own;
    beforeEach(async () => {
      own = await person(c, w.org, [], { coordinatorOf: [w.org.chapter] });
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.org.other]);
      // The other chapter's coordinator has a case of the same member at home,
      // and is still no coordinator of this one. A new case takes the chapter
      // its member has open.
      const open = (chapter) => c.query("update public.member_profiles set chapter_id = $2 where id = $1", [w.member.id, chapter]);
      await open(w.org.other);
      await c.query(`insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status)
        values ($1,$2,$3,$4,'FIX-2','Other chapter proof','Grievance','intake','active')`, [randomUUID(), w.member.id, w.org.id, w.org.other]);
      await open(opened === "the other chapter" ? w.org.other : w.org.chapter);
      expect(await rows("select chapter_id from public.member_cases where user_id = $1 order by reference", [w.member.id]))
        .toEqual([{ chapter_id: w.org.chapter }, { chapter_id: w.org.other }]);
      await c.query("update public.member_cases set coordinator_user_id = null where id = $1", [w.case]);
    });

    it("lets the case's own coordinator correct the deadline, and refuses the other chapter's", async () => {
      const earlier = (user) => call("select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + 12,'Wrong year') as r", [w.case], user);
      expect(await earlier(w.elsewhere)).toEqual(refused("42501", "case unavailable"));
      expect(await earlier(own)).toMatchObject({ ok: true, value: { deadline: await day(12) } });
    });

    it("lets the case's own coordinator take back the last step, and refuses the other chapter's", async () => {
      const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.steward);
      const read = (user) => call("select public.casework_get_last_move($1) as r", [w.case], user);
      const takeBack = (user) => call("select (public.casework_take_back_step($1,$2,'Wrong case')).to_step as r", [w.case, move], user);
      expect(await read(w.elsewhere)).toEqual(refused("P0002", "case not found"));
      expect(await takeBack(w.elsewhere)).toEqual(refused("P0002", "case not found"));
      expect(await read(own)).toMatchObject({ ok: true, value: { state: "ready", transitionId: move } });
      expect(await takeBack(own)).toMatchObject({ ok: true, value: "intake" });
    });

    it("lets the case's Steward take back their own move", async () => {
      const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.steward);
      expect(await call("select (public.casework_take_back_step($1,$2,'Wrong case')).to_step as r", [w.case, move], w.steward)).toMatchObject({ ok: true, value: "intake" });
    });

    it("refuses a Steward of the case's chapter who is a coordinator only in the other one", async () => {
      const both = await person(c, w.org, [], { chapter: w.org.other, coordinatorOf: [w.org.other] });
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [both.id, w.org.chapter]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [both.id, w.org.chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [both.id, w.org.chapter]);
      const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.steward);
      expect(await call("select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + 12,'Wrong year') as r", [w.case], both)).toEqual(refused("42501", "case unavailable"));
      expect(await call("select (public.casework_take_back_step($1,$2,'Wrong case')).to_step as r", [w.case, move], both)).toMatchObject({ ok: false });
    });
  });

  // Whoever may change a case's deadline may correct it, and nobody else; the
  // same coordinators may take back its last move when they may work on it.
  it("lets exactly the coordinators correct a case who may change it today", async () => {
    const second = async (user, role, chapter) => {
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [user.id, chapter]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      return user;
    };
    const grant = (user) => c.query(`insert into public.casework_access_grants(case_id,grantee_user_id,organization_id,chapter_id,reason,granted_by)
      values ($1,$2,$3,$4,'Fictional reason',$5)`, [w.case, user.id, w.org.id, w.org.chapter, w.coordinator.id]);
    const unit = randomUUID();
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Fictional unit')", [unit, w.org.id, w.org.chapter]);
    await c.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, w.org.chapter, w.member.id]);
    const people = {
      union: w.second,
      own: await person(c, w.org, [], { coordinatorOf: [w.org.chapter] }),
      unit: await person(c, w.org, [], { coordinatorOf: [w.org.chapter] }),
      other: w.elsewhere,
      granted: await person(c, w.org, [], { chapter: w.org.other, coordinatorOf: [w.org.other] }),
      grantedSteward: await second(await person(c, w.org, [], { chapter: w.org.other, coordinatorOf: [w.org.other] }), "steward", w.org.chapter),
      admin: w.admin,
    };
    await c.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'coordinator',$3)", [people.unit.id, w.org.chapter, unit]);
    for (const user of [people.granted, people.grantedSteward]) await grant(user);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [w.member.id, w.org.other]);
    await c.query("update public.member_cases set coordinator_user_id = null where id = $1", [w.case]);
    const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id::text as r", [w.case, randomUUID()], w.steward);
    const attempt = async (text, values, user) => {
      await c.query("savepoint attempt");
      const result = await call(text, values, user);
      await c.query("rollback to savepoint attempt");
      return result.ok;
    };
    const answers = async () => {
      const found = {};
      for (const [name, user] of Object.entries(people)) {
        const today = await attempt("select public.coordinator_update_case($1,null,null,current_date + 390,'Later') as r", [w.case], user);
        const earlier = await attempt("select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + 12,'Wrong year') as r", [w.case], user);
        const works = await attempt("select public.casework_advance_step($1,'Step 1','Step 2','Moved on',$2) as r", [w.case, randomUUID()], user);
        const back = await attempt("select public.casework_take_back_step($1,$2,'Wrong case') as r", [w.case, move], user);
        expect({ name, earlier, back }).toEqual({ name, earlier: today, back: today && works });
        found[name] = today;
      }
      return found;
    };
    const open = (chapter) => c.query("update public.member_profiles set chapter_id = $2 where id = $1", [w.member.id, chapter]);
    await open(w.org.chapter);
    const atHome = await answers();
    expect(atHome).toMatchObject({ union: true, own: true, unit: true, other: false, admin: false });
    await open(w.org.other);
    expect(await answers()).toMatchObject({ union: true, own: true, unit: true, other: false, admin: false });
    // A former member of the chapter: the whole chapter's coordinators keep the case, one limited to a unit does not.
    await c.query("delete from public.member_chapter_memberships where user_id = $1 and chapter_id = $2", [w.member.id, w.org.chapter]);
    expect(await answers()).toMatchObject({ unit: false, other: false, admin: false });
  });

  it("rolls back and applies again while no move has been taken back, and refuses afterwards", async () => {
    // #16125 and #16131 stand on this file's list of what to do next: they go off before it and come back after it.
    // What stands on #16131 goes off before that file, newest first.
    for (const name of [...filesAfterCaseWords()].reverse()) await c.query(inTransaction(readFileSync(`supabase/rollback/${name}`, "utf8")));
    const later = findMigrationName("case_words_and_changes_ask_who_can_open_the_case");
    await c.query(inTransaction(readFileSync(`supabase/rollback/${later}`, "utf8")));
    await c.query("savepoint used");
    const move = await one("select (public.casework_advance_step($1,'intake','Step 1','Moved on',$2)).id as r", [w.case, randomUUID()], w.coordinator);
    await one("select (public.casework_take_back_step($1,$2,'Wrong case')).id as r", [w.case, move], w.coordinator);
    await expect(c.query(inTransaction(rollback))).rejects.toMatchObject({ code: "55000" });
    await c.query("rollback to savepoint used");
    await c.query(inTransaction(rollback));
    expect((await row("select to_regprocedure('public.casework_take_back_step(uuid,uuid,text)') as f, to_regprocedure('public.coordinator_move_case_deadline_earlier(uuid,date,date,text,text,text)') as g", []))).toEqual({ f: null, g: null });
    await c.query(inTransaction(readFileSync(`supabase/migrations/${NAME}`, "utf8")));
    expect((await row("select to_regprocedure('public.casework_take_back_step(uuid,uuid,text)') is not null as f", [])).f).toBe(true);
    await c.query(inTransaction(readFileSync(`supabase/migrations/${later}`, "utf8")));
    for (const name of filesAfterCaseWords()) await c.query(inTransaction(readFileSync(`supabase/migrations/${name}`, "utf8")));
  });
});

// Two people press at the same moment. The case graph lock serializes them, so
// both orders are committed for real; the fictional organization stays in the
// disposable database.
live("two people correcting one case at the same moment (#15840)", () => {
  let first;
  let second;
  let w;
  beforeAll(async () => {
    first = await connect("case-corrections-first");
    second = await connect("case-corrections-second");
    await first.query("begin");
    w = await makeWorld(first, { steward: false });
    await first.query("commit");
  });
  // A move taken back keeps the rollback from running, so none is left behind.
  afterAll(async () => {
    if (w) {
      await first.query("begin");
      await first.query("set local session_replication_role = replica");
      await first.query("delete from public.casework_audit_events where organization_id = $1", [w.org.id]);
      await first.query("commit");
    }
    await first?.end();
    await second?.end();
  });
  afterEach(async () => { for (const client of [first, second]) await client.query("rollback"); });

  async function act(client, user) {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims', $1, true)", [claims(user, "aal2")]);
    await client.query("set local role authenticated");
  }
  // `one` acts and holds its transaction; `two` must wait for it, then answer.
  async function race(one, two) {
    const pid = (await second.query("select pg_backend_pid() as pid")).rows[0].pid;
    await act(first, one.user);
    const done = await first.query(one.text, one.values);
    await act(second, two.user);
    const pending = second.query(two.text, two.values).then(() => ({ ok: true }), (error) => ({ code: error.code, message: error.message }));
    let waiting = false;
    for (let attempt = 0; attempt < 200 && !waiting; attempt += 1) {
      waiting = (await first.query("select cardinality(pg_catalog.pg_blocking_pids($1)) > 0 as blocked", [pid])).rows[0].blocked;
      if (!waiting) await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    expect(waiting, "the second person waits for the first").toBe(true);
    await first.query("commit");
    const late = await pending;
    await second.query("rollback");
    return { done: done.rows[0], late };
  }
  const advance = (user, from, to) => ({ user, text: "select (public.casework_advance_step($1,$2,$3,'Moved on',$4)).id::text as id", values: [w.case, from, to, randomUUID()] });
  const takeBack = (user, move) => ({ user, text: "select (public.casework_take_back_step($1,$2,$3)).id::text as id", values: [w.case, move, `Wrong case, ${user.id.slice(0, 4)}`] });
  const commit = async (action) => {
    await act(first, action.user);
    const { rows } = await first.query(action.text, action.values);
    await first.query("commit");
    return rows[0].id;
  };
  const step = async () => (await first.query("select step from public.member_cases where id = $1", [w.case])).rows[0].step;
  const changed = { code: "PT409", message: "case step changed" };

  it("lets one of two take a move back", async () => {
    const move = await commit(advance(w.coordinator, "intake", "Step 1"));
    const { late } = await race(takeBack(w.coordinator, move), takeBack(w.second, move));
    expect(late).toEqual(changed);
    expect(await step()).toBe("intake");
  });

  it("never takes back under a move made meanwhile, nor moves on from a step taken back meanwhile", async () => {
    const move = await commit(advance(w.coordinator, "intake", "Step 1"));
    const onward = await race(advance(w.second, "Step 1", "Step 2"), takeBack(w.coordinator, move));
    expect(onward.late).toEqual(changed);
    expect(await step()).toBe("Step 2");
    const { late } = await race(takeBack(w.coordinator, onward.done.id), advance(w.second, "Step 2", "Step 3"));
    expect(late).toEqual(changed);
    expect(await step()).toBe("Step 1");
  });

  it("never moves a deadline earlier from a date saved meanwhile", async () => {
    const move = (user, days) => ({ user, text: "select public.coordinator_move_case_deadline_earlier($1,current_date + 380,current_date + $2::int,'Wrong year') as r", values: [w.case, days] });
    const { late } = await race(move(w.coordinator, 30), move(w.second, 12));
    expect(late).toEqual({ code: "PT409", message: "case deadline changed" });
    const { rows } = await first.query("select deadline = current_date + 30 as kept from public.member_cases where id = $1", [w.case]);
    expect(rows[0].kept).toBe(true);
  });

  it("never replaces a date saved meanwhile by a later one (#15869)", async () => {
    const saw = (await first.query("select deadline::text as d from public.member_cases where id = $1", [w.case])).rows[0].d;
    const save = (user, days) => ({ user, text: "select public.coordinator_update_case($1,null,$2::date,null,null,current_date + $3::int,'Extension',null) as r", values: [w.case, saw, days] });
    const { late } = await race(save(w.coordinator, 410), save(w.second, 420));
    expect(late).toEqual({ code: "PT409", message: "case deadline changed" });
    const { rows } = await first.query("select deadline = current_date + 410 as kept from public.member_cases where id = $1", [w.case]);
    expect(rows[0].kept).toBe(true);
  });
});
