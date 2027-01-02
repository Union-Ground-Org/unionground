// @vitest-environment node
// #14816: a two-sided handshake request reaches the other local at once, so
// only the chapter's Admin may send one. Every other staff role (steward,
// coordinator, advisor, President) is refused by the direct routine and by
// the connection routine that calls it, is told so before any target is read,
// writes nothing and notifies no one, and is not offered the request.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const STAFF = ["steward", "coordinator", "advisor", "vp"];

live("only a chapter Admin sends a two-sided handshake request", () => {
  let db;
  const ids = Object.fromEntries(["org", "otherOrg", "admin", "receiver", ...STAFF].map((key) => [key, randomUUID()]));
  const sessions = Object.fromEntries(Object.keys(ids).map((key) => [key, randomUUID()]));
  const prefix = `hs14816-${ids.org.slice(0, 8)}`;
  const chapter = `${prefix}-source`, target = `${prefix}-target`, partner = `${prefix}-union`;

  async function call(who, sql, params = []) {
    await db.query("savepoint direct_request_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids[who], role: "authenticated", session_id: sessions[who], aal: "aal2" })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, params);
      await db.query("reset role");
      await db.query("release savepoint direct_request_call");
      return { code: "", data: result.rows[0]?.data };
    } catch (error) {
      await db.query("rollback to savepoint direct_request_call");
      await db.query("release savepoint direct_request_call");
      return { code: error.code, message: error.message };
    }
  }
  const direct = (who) => call(who, "select public.request_chapter_handshake($1,'Shared training','Share published training documents','docs_only',$2) data", [partner, randomUUID()]);
  const connect = (who, hat) => call(who, "select public.request_chapter_connection_handshake($1,$2,$3,'Shared training','Share published training documents','docs_only',$4) data", [hat, chapter, target, randomUUID()]);
  const workspace = (who, hat) => call(who, "select public.get_chapter_connection_workspace($1,$2) data", [hat, chapter]);
  const written = async () => (await db.query(
    `select (select count(*)::int from public.chapter_handshakes where chapter_id = $1) as handshakes,
            (select count(*)::int from public.chapter_handshake_events where actor_chapter_id = $1) as events,
            (select count(*)::int from public.member_notifications where user_id = $2 and title = 'Partnership request received') as notices`,
    [chapter, ids.receiver])).rows[0];

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "handshake-direct-request-admin-only" });
    await db.connect(); await db.query("begin");
    await db.query("set local statement_timeout='60s'");
    await db.query("set local lock_timeout='15s'");
    const people = Object.keys(ids).filter((key) => key !== "org" && key !== "otherOrg");
    for (const who of people) await db.query("insert into auth.users(id,email) values ($1,$2)", [ids[who], `${ids[who]}@example.invalid`]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values ($1,$3,$3,$5),($2,$4,$4,$6)", [ids.org, ids.otherOrg, `${prefix}-org`, `${prefix}-other`, ids.admin, ids.receiver]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$3,false,9921),($2,$2,$2,$4,false,9922)", [chapter, target, ids.org, ids.otherOrg]);
    for (const who of people) {
      const [org, home, role] = who === "receiver" ? [ids.otherOrg, target, "admin"] : [ids.org, chapter, who];
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, ids[who]]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [ids[who], home]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [ids[who], home]);
      await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [sessions[who], ids[who]]);
      await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Handshake proof','totp','verified',now(),now())", [randomUUID(), ids[who]]);
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$4)", [org, ids[who], role, ids[who === "receiver" ? "receiver" : "admin"]]);
    }
    await db.query(`insert into private.chapter_connection_profiles
      (chapter_id,organization_id,location_country,sector_keys,declared_issue_keys,publication_status,publication_version,published_at,expires_at,consent_version,consent_recorded_at,consent_hat)
      values ($1,$2,'US',array['healthcare'],array['staffing'],'published',1,now(),now()+interval '180 days',1,now(),'admin')`, [target, ids.otherOrg]);
    await db.query("insert into public.union_orgs(id,olms_file_number,name,affiliation,level,enrichment_status,atlas_manifest_sha) values ($1,$2,'Synthetic training partner','SYNTHETIC','local','no_web_presence','hs14816-proof')", [partner, 700000000 + Math.floor(Math.random() * 100000000)]);
    await db.query("insert into public.chapter_union_org_bindings(chapter_id,union_org_id,status,requested_by,verified_at) values ($1,$2,'verified',$3,now())", [target, partner, ids.receiver]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint direct_request_test"); });
  afterEach(async () => { await db.query("rollback to savepoint direct_request_test"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it.each(STAFF)("refuses the direct request from a %s and sends nothing to the other local", async (who) => {
    expect(await direct(who)).toMatchObject({ code: "42501", message: "admin role required" });
    expect(await written()).toEqual({ handshakes: 0, events: 0, notices: 0 });
  });

  it.each(STAFF)("refuses the connection request from a %s on their own hat before reading the target", async (who) => {
    expect(await connect(who, who)).toMatchObject({ code: "42501", message: "not authorized" });
    // The same answer for a target that does not exist: the refusal never
    // depends on what the other local has published.
    const missing = await call(who, "select public.request_chapter_connection_handshake($1,$2,$3,'Shared training','Share published training documents','docs_only',$4) data", [who, chapter, `${prefix}-missing`, randomUUID()]);
    expect(missing).toMatchObject({ code: "42501", message: "not authorized" });
    expect(await written()).toEqual({ handshakes: 0, events: 0, notices: 0 });
  });

  it.each(STAFF)("does not offer the request to a %s", async (who) => {
    const read = await workspace(who, who);
    expect(read.code, read.message).toBe("");
    expect(read.data.canRequestHandshake).toBe(false);
  });

  it("lets the chapter Admin send both requests, offers them, and notifies the other local", async () => {
    const read = await workspace("admin", "admin");
    expect(read.code, read.message).toBe("");
    expect(read.data.canRequestHandshake).toBe(true);
    const sent = await direct("admin");
    expect(sent, sent.message).toMatchObject({ code: "", data: { chapter_id: chapter, receiving_chapter_id: target, partner_org_id: partner, status: "requested", requested_by: ids.admin } });
    expect(await written()).toEqual({ handshakes: 1, events: 1, notices: 1 });
    await db.query("delete from public.chapter_handshake_events where actor_chapter_id = $1", [chapter]);
    await db.query("delete from public.chapter_handshakes where chapter_id = $1", [chapter]);
    const connected = await connect("admin", "admin");
    expect(connected, connected.message).toMatchObject({ code: "", data: { chapter_id: chapter, receiving_chapter_id: target, status: "requested" } });
  });

  it("still lets every staff role answer, countersign and close a request the Admin sent", async () => {
    const sent = await direct("admin");
    expect(sent.code, sent.message).toBe("");
    const accepted = await call("receiver", "select public.respond_chapter_handshake($1,'accept',$2) data", [sent.data.id, randomUUID()]);
    expect(accepted, accepted.message).toMatchObject({ code: "", data: { status: "accepted" } });
    const active = await call("vp", "select public.countersign_chapter_handshake($1,$2) data", [sent.data.id, randomUUID()]);
    expect(active, active.message).toMatchObject({ code: "", data: { status: "active" } });
    const closed = await call("steward", "select public.close_chapter_handshake($1,$2) data", [sent.data.id, randomUUID()]);
    expect(closed, closed.message).toMatchObject({ code: "", data: { status: "closed" } });
  });

  // #14888 (follow-up line 2): a send left uncertain before the Admin-only
  // change is replayed for the caller who sent it, even without the grant now;
  // nothing new goes out without it.
  it("replays a request the caller already sent after they lose the Admin grant, and refuses anything new", async () => {
    const key = randomUUID();
    const send = (who, title = "Shared training") => call(who, "select public.request_chapter_handshake($1,$2,'Share published training documents','docs_only',$3) data", [partner, title, key]);
    const first = await send("admin");
    expect(first.code, first.message).toBe("");
    await db.query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [ids.org, ids.admin]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'steward',$2)", [ids.org, ids.admin]);
    const replay = await send("admin");
    expect(replay, replay.message).toMatchObject({ code: "", data: { id: first.data.id, status: "requested" } });
    expect(await send("admin", "Changed title")).toMatchObject({ code: "22023", message: "idempotency key already used" });
    expect(await direct("admin")).toMatchObject({ code: "42501", message: "admin role required" });
    // Another person's key is not theirs to replay.
    expect(await send("steward")).toMatchObject({ code: "42501", message: "admin role required" });
    // The replay returns a staff-read row, so it needs a staff grant still.
    await db.query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2", [ids.org, ids.admin]);
    expect(await send("admin")).toMatchObject({ code: "42501", message: "admin role required" });
    expect(await written()).toEqual({ handshakes: 1, events: 1, notices: 1 });
  });

  it("keeps the routines callable by signed-in people and closed to anonymous callers", async () => {
    for (const signature of [
      "public.request_chapter_handshake(text,text,text,text,uuid)",
      "public.request_chapter_connection_handshake(text,text,text,text,text,text,uuid)",
    ]) {
      const grants = (await db.query("select has_function_privilege('authenticated',$1,'execute') signed_in, has_function_privilege('anon',$1,'execute') anonymous", [signature])).rows[0];
      expect(grants).toEqual({ signed_in: true, anonymous: false });
    }
    const workspaceGrant = (await db.query("select has_function_privilege('authenticated','private.chapter_connection_workspace(uuid,text,boolean)','execute') signed_in")).rows[0];
    expect(workspaceGrant.signed_in).toBe(false);
  });
});
