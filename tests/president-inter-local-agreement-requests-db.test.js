// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

// REQ-UG-PRESIDENT-STARTS-INTER-LOCAL-AGREEMENT-REQUEST-20261218
// (#14681): a chapter's President submits an inter-local
// agreement request that waits for the local's Admin. Nothing reaches the
// other local (no chapter_handshakes row, no notice) until an Admin approves.
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("President inter-local agreement requests on an owned disposable database", () => {
  let db;
  const f = { org: randomUUID(), otherOrg: randomUUID(), users: {}, sessions: new Map() };
  const prefix = `agreement-${f.org.slice(0, 8)}`;
  f.chapter = `${prefix}-source`; f.sibling = `${prefix}-sibling`; f.target = `${prefix}-target`; f.partner = `${prefix}-union`;
  async function person(name, org, chapter, { orgRole = null, chapterRole = null, email = null } = {}) {
    const id = randomUUID(), session = randomUUID();
    f.users[name] = id; f.sessions.set(id, session);
    await db.query("insert into auth.users(id,email) values($1,$2)", [id, email ?? `${id}@example.invalid`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    // A shared demo persona's profile name is practice only; set only its chapter.
    if (email) await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    else await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
    await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, id]);
    // The shared demo account guard refuses a persona's factor and role rows; the
    // persona is refused as practice before any MFA or role check, so it needs neither.
    if (!email) await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Agreement proof','totp','verified',now(),now())", [randomUUID(), id]);
    if (orgRole) await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [org, id, orgRole]);
    if (chapterRole) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, chapterRole, chapter]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, chapterRole, chapter]);
    }
  }
  async function as(name, sql, args = []) {
    const actor = f.users[name];
    await db.query("savepoint agreement_call");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: f.sessions.get(actor), aal: "aal2" })]);
      await db.query("set local role authenticated");
      const value = (await db.query(sql, args)).rows[0]?.v;
      await db.query("reset role"); await db.query("release savepoint agreement_call");
      return { ok: true, value };
    } catch (error) {
      await db.query("rollback to savepoint agreement_call"); await db.query("release savepoint agreement_call");
      return { ok: false, code: error.code, message: error.message, hint: error.hint };
    }
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "president-agreement-proof" });
    await db.connect(); await db.query("begin");
    await db.query("set local statement_timeout='60s'");
    await db.query("insert into public.organizations(id,slug,name) values($1,$3,$3),($2,$4,$4)", [f.org, f.otherOrg, `${prefix}-org`, `${prefix}-other`]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$4,false,9921),($2,$2,$2,$4,false,9922),($3,$3,$3,$5,false,9923)", [f.chapter, f.sibling, f.target, f.org, f.otherOrg]);
    await person("president", f.org, f.chapter, { chapterRole: "vp" });
    await person("admin", f.org, f.chapter, { orgRole: "admin" });
    await person("steward", f.org, f.chapter, { chapterRole: "steward" });
    await person("member", f.org, f.chapter);
    await person("siblingPresident", f.org, f.sibling, { chapterRole: "vp" });
    await person("receiver", f.otherOrg, f.target, { orgRole: "admin" });
    await person("persona", f.org, f.chapter, { email: "andre.lewis@example.invalid" });
    await db.query("insert into public.union_orgs(id,olms_file_number,name,affiliation,level,enrichment_status,atlas_manifest_sha) values($1,$2,'Synthetic partner local','SYNTHETIC','local','no_web_presence','agreement-proof')", [f.partner, 710000000 + Math.floor(Math.random() * 90000000)]);
    await db.query("insert into public.chapter_union_org_bindings(chapter_id,union_org_id,status,requested_by,verified_at) values($1,$2,'verified',$3,now())", [f.target, f.partner, f.users.receiver]);
    await db.query("select set_config('request.jwt.claims','',true)");
  }, 60_000);
  beforeEach(async () => { await db.query("savepoint agreement_case"); });
  afterEach(async () => { await db.query("rollback to savepoint agreement_case"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  const submit = (name, fields = {}) => as(name, "select public.submit_chapter_handshake_request($1,$2,$3,$4,$5) v", [
    fields.partner ?? f.partner, fields.title ?? "Shared staffing campaign", fields.purpose ?? "Coordinate a joint staffing petition",
    fields.scope ?? "docs_only", fields.key ?? randomUUID(),
  ]);
  const decide = (name, id, decision, note = null) => as(name, "select public.decide_chapter_handshake_request($1,$2,$3) v", [id, decision, note]);
  const list = (name) => as(name, "select public.list_chapter_handshake_requests() v");
  const handshakesTo = async () => (await db.query("select count(*)::int n from public.chapter_handshakes where receiving_chapter_id=$1", [f.target])).rows[0].n;
  const receiverNotices = async () => (await db.query("select count(*)::int n from public.member_notifications where user_id=$1 and title='Partnership request received'", [f.users.receiver])).rows[0].n;
  const audit = async (id) => (await db.query("select transition, actor_id, note from private.chapter_handshake_request_events where request_id=$1 order by created_at, transition", [id])).rows;

  it("lets the chapter's President submit a request that waits for Admin and reaches nobody in the other local", async () => {
    const key = randomUUID();
    const sent = await submit("president", { key, title: "  Shared staffing campaign  " });
    expect(sent, JSON.stringify(sent)).toMatchObject({ ok: true, value: { status: "pending", title: "Shared staffing campaign", partnerName: "Synthetic partner local", byYou: true, decisionNote: null, handshakeId: null } });
    expect(await submit("president", { key })).toEqual(sent);
    expect(await submit("president", { key, title: "Another" })).toMatchObject({ ok: false, code: "22023" });
    expect(await handshakesTo()).toBe(0);
    expect(await receiverNotices()).toBe(0);
    expect(await audit(sent.value.id)).toEqual([{ transition: "submitted", actor_id: f.users.president, note: null }]);
    expect((await list("president")).value).toMatchObject({ canRequest: true, canDecide: false, requests: [{ id: sent.value.id, status: "pending" }] });
    expect((await list("admin")).value).toMatchObject({ canRequest: false, canDecide: true, requests: [{ id: sent.value.id, requestedByName: "Fictional president", byYou: false }] });
    // The other local (an Admin of its own chapter), another chapter's President,
    // a steward and a member read none.
    expect((await list("receiver")).value).toMatchObject({ canRequest: false, requests: [] });
    for (const name of ["siblingPresident", "steward", "member"]) {
      expect((await list(name)).value, name).toMatchObject({ canDecide: false, requests: [] });
    }
  });

  it("refuses a submit by anyone but the chapter's President, and bad fields", async () => {
    for (const name of ["admin", "steward", "member", "receiver"]) expect(await submit(name), name).toMatchObject({ ok: false, code: "42501" });
    expect(await submit("president", { scope: "everything" })).toMatchObject({ ok: false, code: "22023" });
    expect(await submit("president", { title: " " })).toMatchObject({ ok: false, code: "22023" });
    expect(await submit("president", { partner: "no-such-union" })).toMatchObject({ ok: false, code: "22023", message: "partner is not onboarded for two-sided requests" });
    expect((await db.query("select count(*)::int n from private.chapter_handshake_requests where chapter_id=$1", [f.chapter])).rows[0].n).toBe(0);
  });

  it("sends the request to the other local only when an Admin approves, once", async () => {
    const sent = (await submit("president")).value;
    for (const name of ["president", "steward", "siblingPresident"]) {
      expect(await decide(name, sent.id, "approve"), name).toMatchObject({ ok: false, code: "42501" });
    }
    // The other local's Admin cannot find another chapter's request.
    expect(await decide("receiver", sent.id, "approve")).toMatchObject({ ok: false, code: "P0002" });
    expect(await handshakesTo()).toBe(0);
    const approved = await decide("admin", sent.id, "approve", "Go ahead");
    expect(approved, JSON.stringify(approved)).toMatchObject({ ok: true, value: { status: "approved", decisionNote: "Go ahead", decidedByName: "Fictional admin", handshakeId: expect.any(String) } });
    const handshake = (await db.query("select chapter_id, receiving_chapter_id, partner_org_id, title, status, requested_by from public.chapter_handshakes where id=$1", [approved.value.handshakeId])).rows[0];
    expect(handshake).toEqual({ chapter_id: f.chapter, receiving_chapter_id: f.target, partner_org_id: f.partner, title: "Shared staffing campaign", status: "requested", requested_by: f.users.admin });
    expect(await receiverNotices()).toBe(1);
    expect(await decide("admin", sent.id, "decline", "Changed my mind")).toMatchObject({ ok: false, code: "PT409" });
    expect(await handshakesTo()).toBe(1);
    expect((await audit(sent.id)).map((row) => row.transition)).toEqual(["submitted", "approved"]);
    expect((await list("president")).value.requests[0]).toMatchObject({ status: "approved", decisionNote: "Go ahead" });
  });

  it("declines only with a note, which the President reads, and sends nothing", async () => {
    const sent = (await submit("president")).value;
    expect(await decide("admin", sent.id, "decline")).toMatchObject({ ok: false, code: "22023" });
    expect(await decide("admin", sent.id, "decline", "   ")).toMatchObject({ ok: false, code: "22023" });
    expect(await decide("admin", sent.id, "maybe", "x")).toMatchObject({ ok: false, code: "22023" });
    const declined = await decide("admin", sent.id, "decline", "Not this quarter");
    expect(declined.value).toMatchObject({ status: "declined", decisionNote: "Not this quarter", handshakeId: null });
    expect((await list("president")).value.requests[0]).toMatchObject({ status: "declined", decisionNote: "Not this quarter", decidedByName: "Fictional admin" });
    expect(await audit(sent.id)).toEqual([
      { transition: "submitted", actor_id: f.users.president, note: null },
      { transition: "declined", actor_id: f.users.admin, note: "Not this quarter" },
    ]);
    expect(await handshakesTo()).toBe(0);
    expect(await receiverNotices()).toBe(0);
  });

  it("names the chapter and the newest-100 bound on the list (#14814 follow-up)", async () => {
    const sent = (await submit("president")).value;
    for (const name of ["president", "admin"]) {
      expect((await list(name)).value, name).toMatchObject({ chapterId: f.chapter, limit: 100, requests: [{ id: sent.id }] });
    }
    const body = (await db.query("select prosrc from pg_proc where oid='public.list_chapter_handshake_requests()'::regprocedure")).rows[0].prosrc;
    expect(body).toContain("order by q.requested_at desc, q.id limit 100");
    const decideBody = (await db.query("select prosrc from pg_proc where oid='public.decide_chapter_handshake_request(uuid,text,text)'::regprocedure")).rows[0].prosrc;
    expect(decideBody).not.toContain("has_organization_role");
  });

  it("finds a verified partner whose chapter has no organization yet, as the Admin's send does (#14814 follow-up)", async () => {
    const legacy = `${prefix}-legacy`, union = `${prefix}-legacy-union`;
    // New ownerless chapters are refused; a legacy one is planted the way
    // older data holds it, with the write triggers skipped.
    await db.query("set local session_replication_role=replica");
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,null,false,9924)", [legacy]);
    await db.query("insert into public.union_orgs(id,olms_file_number,name,affiliation,level,enrichment_status,atlas_manifest_sha) values($1,$2,'Synthetic legacy local','SYNTHETIC','local','no_web_presence','agreement-proof')", [union, 720000000 + Math.floor(Math.random() * 90000000)]);
    await db.query("insert into public.chapter_union_org_bindings(chapter_id,union_org_id,status,requested_by,verified_at) values($1,$2,'verified',$3,now())", [legacy, union, f.users.receiver]);
    await db.query("set local session_replication_role=origin");
    const sent = await submit("president", { partner: union });
    expect(sent, JSON.stringify(sent)).toMatchObject({ ok: true, value: { status: "pending", partnerName: "Synthetic legacy local" } });
    const approved = await decide("admin", sent.value.id, "approve");
    expect(approved, JSON.stringify(approved)).toMatchObject({ ok: true, value: { status: "approved", handshakeId: expect.any(String) } });
    expect((await db.query("select receiving_chapter_id from public.chapter_handshakes where id=$1", [approved.value.handshakeId])).rows[0].receiving_chapter_id).toBe(legacy);
  });

  it("refuses an unknown request and gives a shared demo persona the practice refusal", async () => {
    expect(await decide("admin", randomUUID(), "approve")).toMatchObject({ ok: false, code: "P0002" });
    expect(await submit("persona")).toMatchObject({ ok: false, code: "42501", hint: "shared-demo-practice-only" });
  });

  it("keeps a request when its people's accounts go, with their names dropped, and is reached only through its routines", async () => {
    const sent = (await submit("president")).value;
    await decide("admin", sent.id, "decline", "Not now");
    await db.query("delete from auth.users where id=$1", [f.users.president]);
    const row = (await db.query("select requested_by, decided_by, status from private.chapter_handshake_requests where id=$1", [sent.id])).rows[0];
    expect(row).toEqual({ requested_by: null, decided_by: f.users.admin, status: "declined" });
    expect((await audit(sent.id))[0].actor_id).toBeNull();
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const table of ["private.chapter_handshake_requests", "private.chapter_handshake_request_events"]) {
        expect((await db.query("select has_table_privilege($1,$2,'select') v", [role, table])).rows[0].v, `${role} ${table}`).toBe(false);
      }
    }
  });
});
