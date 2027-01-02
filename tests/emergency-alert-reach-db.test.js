// @vitest-environment node
// #13805: an urgent steward alert says how many people it really notified.
// The steward-request notice reaches only the chapter stewards who cover the
// member and have two-step sign-in (#9307), so an alert can reach nobody. The
// alert's answer and the stored checklist carry the count; an alert that
// reached nobody is sent again on the next press instead of being coalesced.
// Fixture rows are written by the table owner inside one rolled-back
// transaction; every product call runs as `authenticated` with a real JWT
// claim set and a live auth session.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("emergency steward alert reach on an owned disposable database", () => {
  let db;
  const ids = Object.fromEntries(["org", "member", "memberSession", "steward", "stewardSession", "unverified", "unverifiedSession"]
    .map((key) => [key, randomUUID()]));
  const prefix = `reach-${ids.org.slice(0, 8)}`;
  const chapter = `${prefix}-a`;

  async function as(user, session, sql, params = []) {
    await db.query("savepoint reach_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: session, aal: "aal2" })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, params);
      await db.query("reset role");
      await db.query("release savepoint reach_call");
      return { code: "", data: result.rows[0]?.data };
    } catch (error) {
      await db.query("rollback to savepoint reach_call");
      await db.query("release savepoint reach_call");
      return { code: error.code, message: error.message };
    }
  }
  const alert = (scenario = "disciplinary_meeting") => as(ids.member, ids.memberSession,
    "select public.alert_member_emergency_steward($1, array[0,1], 'Meeting starts now.', $2) data", [scenario, randomUUID()]);
  const notices = async (user) => Number((await db.query(
    "select count(*) n from public.member_notifications where user_id = $1 and copy_key = 'steward.request.new'", [user],
  )).rows[0].n);
  const requests = async () => Number((await db.query(
    "select count(*) n from public.member_steward_requests where user_id = $1", [ids.member],
  )).rows[0].n);
  // The member's own reads carry the same count, so a reloaded page agrees
  // with the alert's answer.
  const readCount = async (sql, params = []) => {
    const read = await as(ids.member, ids.memberSession, sql, params);
    expect(read, read.message).toMatchObject({ code: "" });
    return read.data.emergencyChecklists.map((row) => [row.scenario, row.stewardsNotified]);
  };
  const reads = () => [
    ["select public.get_member_support_workspace() data"],
    // The worn-hat read (#13791) the website and the apps' adapter call.
    ["select public.get_member_support_workspace($1) data", ["member"]],
  ];
  const stored = async (id) => (await db.query(
    "select stewards_notified from public.member_emergency_checklists where id = $1", [id],
  )).rows[0].stewards_notified;

  async function signedIn(user, session, { secondFactor = false } = {}) {
    await db.query("insert into auth.users(id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [ids.org, user]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [session, user]);
    if (secondFactor) {
      await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Reach proof','totp','verified',now(),now())", [randomUUID(), user]);
    }
  }
  async function makeSteward(user) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [user, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [user, chapter]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'steward',$2)", [ids.org, user]);
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "emergency-alert-reach-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout='120s'");
    await db.query("set local lock_timeout='15s'");
    const creator = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,$2)", [creator, `${prefix}-creator@example.invalid`]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3)", [ids.org, `${prefix}-org`, creator]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$2,false,9913)", [chapter, ids.org]);
    await signedIn(ids.member, ids.memberSession);
    // A steward of the chapter WITHOUT two-step sign-in: the notice skips them,
    // which is the record's case of an alert that reaches nobody.
    await signedIn(ids.unverified, ids.unverifiedSession);
    await makeSteward(ids.unverified);
    await signedIn(ids.steward, ids.stewardSession, { secondFactor: true });
  }, 120000);
  beforeEach(async () => { await db.query("savepoint reach_test"); });
  afterEach(async () => { await db.query("rollback to savepoint reach_test"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("answers zero when no steward can be notified, sends again, then reports the steward it reached", async () => {
    const first = await alert();
    expect(first, first.message).toMatchObject({ code: "" });
    expect(first.data).toMatchObject({ status: "alerted", stewardsNotified: 0 });
    expect(await notices(ids.unverified)).toBe(0);
    expect(await stored(first.data.id)).toBe(0);
    expect(await requests()).toBe(1);
    for (const [sql, params] of reads()) expect(await readCount(sql, params)).toEqual([["disciplinary_meeting", 0]]);

    // Nobody was told, so the next press is a new attempt with its own request.
    const second = await alert();
    expect(second, second.message).toMatchObject({ code: "" });
    expect(second.data).toMatchObject({ id: first.data.id, stewardsNotified: 0 });
    expect(await requests()).toBe(2);

    // Once a covering steward with two-step sign-in exists, the next press
    // reaches exactly that steward and says so.
    await makeSteward(ids.steward);
    const reached = await alert();
    expect(reached, reached.message).toMatchObject({ code: "" });
    expect(reached.data).toMatchObject({ id: first.data.id, status: "alerted", stewardsNotified: 1 });
    expect(await notices(ids.steward)).toBe(1);
    expect(await notices(ids.unverified)).toBe(0);
    expect(await stored(first.data.id)).toBe(1);
    expect(await requests()).toBe(3);
    for (const [sql, params] of reads()) expect(await readCount(sql, params)).toEqual([["disciplinary_meeting", 1]]);

    // An open alert that reached someone is coalesced: no new request or
    // notice, and the stored answer comes back.
    const repeat = await alert();
    expect(repeat, repeat.message).toMatchObject({ code: "" });
    expect(repeat.data).toMatchObject({ id: first.data.id, stewardsNotified: 1 });
    expect(await notices(ids.steward)).toBe(1);
    expect(await requests()).toBe(3);
  });

  it("sends again an open alert stored before the count existed", async () => {
    await makeSteward(ids.steward);
    const first = await alert("unsafe_work");
    expect(first, first.message).toMatchObject({ code: "" });
    expect(first.data).toMatchObject({ stewardsNotified: 1 });
    // An alert from before this change has no count (null): it is not read
    // as sent, so the next press sends again and gives a definite answer.
    await db.query("update public.member_emergency_checklists set stewards_notified = null where id = $1", [first.data.id]);
    const again = await alert("unsafe_work");
    expect(again, again.message).toMatchObject({ code: "" });
    expect(again.data).toMatchObject({ id: first.data.id, stewardsNotified: 1 });
    expect(await notices(ids.steward)).toBe(2);
    expect(await stored(first.data.id)).toBe(1);
  });

  // #13988: each new attempt answers with its own time, so the page
  // can tell the answer is newer than the resolved state it replaces; only a
  // coalesced repeat keeps the first alert's time. The proof runs in one
  // transaction (now() is fixed), so the earlier states are dated back.
  it("gives each new attempt its own alert time and keeps it only for a coalesced repeat", async () => {
    const at = async (id) => (await db.query(
      "select alerted_at, resolved_at from public.member_emergency_checklists where id = $1", [id])).rows[0];
    const now = (await db.query("select now() t")).rows[0].t;
    const first = await alert("unsafe_work");
    expect(first, first.message).toMatchObject({ code: "" });

    // Resolved an hour after an alert two hours ago, then sent again.
    await db.query(`update public.member_emergency_checklists set status = 'resolved',
      alerted_at = now() - interval '2 hours', resolved_at = now() - interval '1 hour' where id = $1`, [first.data.id]);
    const again = await alert("unsafe_work");
    expect(again, again.message).toMatchObject({ code: "" });
    expect(again.data).toMatchObject({ id: first.data.id, stewardsNotified: 0 });
    expect(new Date(again.data.alertedAt).getTime()).toBe(now.getTime());
    expect(await at(first.data.id)).toMatchObject({ alerted_at: now, resolved_at: null });

    // An open alert that reached nobody is a new attempt too.
    await db.query("update public.member_emergency_checklists set alerted_at = now() - interval '30 minutes' where id = $1", [first.data.id]);
    const unreached = await alert("unsafe_work");
    expect(new Date(unreached.data.alertedAt).getTime()).toBe(now.getTime());

    // A coalesced repeat (open, reached someone) keeps its alert's time.
    const earlier = (await db.query(`update public.member_emergency_checklists set stewards_notified = 1,
      alerted_at = now() - interval '30 minutes' where id = $1 returning alerted_at`, [first.data.id])).rows[0].alerted_at;
    const repeat = await alert("unsafe_work");
    expect(repeat, repeat.message).toMatchObject({ code: "" });
    expect(repeat.data).toMatchObject({ id: first.data.id, stewardsNotified: 1 });
    expect(new Date(repeat.data.alertedAt).getTime()).toBe(earlier.getTime());
    expect((await at(first.data.id)).alerted_at).toEqual(earlier);
  });

  it("keeps the count transaction-local and refuses a negative stored count", async () => {
    expect((await db.query("select coalesce(current_setting('union_ground.steward_request_notified', true), '') v")).rows[0].v).toBe("");
    const first = await alert("pre_discipline_response");
    expect(first, first.message).toMatchObject({ code: "" });
    expect((await db.query("select coalesce(current_setting('union_ground.steward_request_notified', true), '') v")).rows[0].v).toBe("");
    await db.query("savepoint reach_negative");
    await expect(db.query("update public.member_emergency_checklists set stewards_notified = -1 where id = $1", [first.data.id]))
      .rejects.toMatchObject({ code: "23514" });
    await db.query("rollback to savepoint reach_negative");
  });
});
