// @vitest-environment node
// #13794: a Know your rights steward request says how many people it really
// notified. The notice reaches only the chapter stewards who cover the member
// and have two-step sign-in (#9307), so a request can reach nobody.
// public.request_member_steward inserts under the table's own row security and
// returns {id, stewards_notified}; the count is stored on the request and can
// only come from the notice trigger. Fixture rows are written by the table
// owner inside one rolled-back transaction; every product call runs as
// `authenticated` with a real JWT claim set and a live auth session, as
// tests/emergency-alert-reach-db.test.js does for the urgent alert (#13805).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("rights steward request reach on an owned disposable database", () => {
  let db;
  const ids = Object.fromEntries(["org", "member", "memberSession", "steward", "stewardSession", "unverified", "unverifiedSession"]
    .map((key) => [key, randomUUID()]));
  const prefix = `rreach-${ids.org.slice(0, 8)}`;
  const chapter = `${prefix}-a`;
  let lesson;

  async function as(user, session, sql, params = []) {
    await db.query("savepoint rreach_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: session, aal: "aal2" })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, params);
      await db.query("reset role");
      await db.query("release savepoint rreach_call");
      return { code: "", data: result.rows[0]?.data };
    } catch (error) {
      await db.query("rollback to savepoint rreach_call");
      await db.query("release savepoint rreach_call");
      return { code: error.code, message: error.message };
    }
  }
  const request = (user = ids.member, session = ids.memberSession) =>
    as(user, session, "select public.request_member_steward($1) data", [lesson]);
  const notices = async (user) => Number((await db.query(
    "select count(*) n from public.member_notifications where user_id = $1 and copy_key = 'steward.request.new'", [user],
  )).rows[0].n);
  const stored = async (id) => (await db.query(
    "select stewards_notified from public.member_steward_requests where id = $1", [id],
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
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "rights-steward-request-reach-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout='120s'");
    await db.query("set local lock_timeout='15s'");
    const creator = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,$2)", [creator, `${prefix}-creator@example.invalid`]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3)", [ids.org, `${prefix}-org`, creator]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$2,false,9914)", [chapter, ids.org]);
    // A lesson the migrations seed; the request only names it.
    lesson = (await db.query("select id from public.member_rights_lessons order by order_index, id limit 1")).rows[0]?.id;
    expect(lesson, "the disposable stack must carry the seeded rights lessons").toBeTruthy();
    await signedIn(ids.member, ids.memberSession);
    // A steward of the chapter WITHOUT two-step sign-in: the notice skips them.
    await signedIn(ids.unverified, ids.unverifiedSession);
    await makeSteward(ids.unverified);
    await signedIn(ids.steward, ids.stewardSession, { secondFactor: true });
  }, 120000);
  beforeEach(async () => { await db.query("savepoint rreach_test"); });
  afterEach(async () => { await db.query("rollback to savepoint rreach_test"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("answers zero when nobody can be notified, then reports the steward a new request reached", async () => {
    const first = await request();
    expect(first, first.message).toMatchObject({ code: "" });
    expect(first.data).toMatchObject({ stewards_notified: 0 });
    expect(await stored(first.data.id)).toBe(0);
    expect(await notices(ids.unverified)).toBe(0);

    await makeSteward(ids.steward);
    const second = await request();
    expect(second, second.message).toMatchObject({ code: "" });
    expect(second.data.id).not.toBe(first.data.id);
    expect(second.data).toMatchObject({ stewards_notified: 1 });
    expect(await stored(second.data.id)).toBe(1);
    expect(await notices(ids.steward)).toBe(1);
    // The earlier request keeps its own answer.
    expect(await stored(first.data.id)).toBe(0);
  });

  it("lets the member and a covering steward read the count, as the apps' history reads do", async () => {
    await makeSteward(ids.steward);
    const made = await request();
    expect(made, made.message).toMatchObject({ code: "" });
    const own = await as(ids.member, ids.memberSession,
      "select jsonb_agg(jsonb_build_object('id', id, 'stewards_notified', stewards_notified)) data from public.member_steward_requests where user_id = $1", [ids.member]);
    expect(own, own.message).toMatchObject({ code: "" });
    expect(own.data).toEqual([{ id: made.data.id, stewards_notified: 1 }]);
    const steward = await as(ids.steward, ids.stewardSession,
      "select stewards_notified data from public.member_steward_requests where id = $1", [made.data.id]);
    expect(steward, steward.message).toMatchObject({ code: "", data: 1 });
  });

  it("never takes the count from the caller or rewrites an earlier request", async () => {
    const first = await request();
    expect(first, first.message).toMatchObject({ code: "" });
    // The member cannot write the column, and a count set beforehand in the
    // same transaction is never read: the request clears it first.
    const write = await as(ids.member, ids.memberSession,
      "update public.member_steward_requests set stewards_notified = 9 where id = $1 returning stewards_notified data", [first.data.id]);
    expect(write.code).toBe("42501");
    const forged = await as(ids.member, ids.memberSession,
      "select set_config('union_ground.steward_request_notified', '9', true), public.request_member_steward($1) data", [lesson]);
    expect(forged, forged.message).toMatchObject({ code: "", data: { stewards_notified: 0 } });
    expect(await stored(first.data.id)).toBe(0);
  });

  it("keeps the table's own row security: no session, no request", async () => {
    const anonymous = await db.query("savepoint rreach_anon").then(async () => {
      try {
        await db.query("set local role anon");
        await db.query("select public.request_member_steward($1)", [lesson]);
        return "";
      } catch (error) {
        return error.code;
      } finally {
        await db.query("rollback to savepoint rreach_anon");
        await db.query("release savepoint rreach_anon");
      }
    });
    expect(anonymous).toBe("42501");
    const noSession = await as(randomUUID(), randomUUID(), "select public.request_member_steward($1) data", [lesson]);
    expect(noSession.code).not.toBe("");
  });
});
