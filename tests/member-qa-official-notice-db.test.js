// @vitest-environment node
// #13855: exercise the existing authenticated RPC, on rollback-only fictional data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
const ROLES = ["member", "steward", "coordinator"];
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("official reply notice (#13855)", () => {
  let db;
  const f = { org: randomUUID(), people: {}, rows: {} };
  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  const as = async (name, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: f.people[name].id, session_id: f.people[name].session, role: "authenticated", aal })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (sql, args) => {
    await db.query("savepoint qa_refusal");
    try {
      await db.query(sql, args);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint qa_refusal");
      await db.query("release savepoint qa_refusal");
    }
  };
  // Runs the RPC as a person and keeps its effect (fixture setup only).
  const call = async (name, sql, args) => {
    await as(name);
    const result = (await db.query(sql, args)).rows[0];
    await owner();
    return result;
  };
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "qa-notice-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    f.home = `qa-home-${f.org}`;
    f.other = `qa-other-${f.org}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9987),($2,$2,$2,$3,9988)", [f.home, f.other, f.org]);
    const chapterOf = { otherMember: f.other, otherSteward: f.other };
    for (const name of [...ROLES, "otherMember", "otherSteward"]) {
      const id = randomUUID();
      const session = randomUUID();
      const chapter = chapterOf[name] ?? f.home;
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
      const role = { steward: "steward", coordinator: "coordinator", vp: "vp", otherSteward: "steward" }[name];
      if (role) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
      }
    }
    const ask = (name, title) => call(name, "select (public.ask_member_qa_question($1,$2,$3))->>'id' as id", [title, "Fictional question body for the notice proof.", randomUUID()]);
    f.rows.question = (await ask("otherMember", "Fictional question title")).id;
    await db.query("update private.notification_controls set outbound_enabled=true where id");
    await db.query("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values($1,$2,'fixture-key','fixture-auth')", [f.people.otherMember.id, `https://fcm.googleapis.com/proof/${f.org}`]);
  });
  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  beforeEach(async () => { await owner(); await db.query("savepoint notice_case"); });
  afterEach(async () => { await owner(); await db.query("rollback to savepoint notice_case"); await db.query("release savepoint notice_case"); });
  const reply = (key = randomUUID()) => call("otherSteward",
    "select public.reply_member_qa_official($1,$2,$3)", [f.rows.question, "Fictional official answer", key]);
  const notices = async () => (await db.query("select id,user_id,kind,title,body,copy_key,organization_id,source_chapter_id from public.member_notifications where copy_key='member_qa.official_reply' and user_id=any($1::uuid[])", [Object.values(f.people).map(p => p.id)])).rows;
  const deliveries = async () => (await db.query("select d.channel,d.status from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where n.user_id=$1 and n.copy_key='member_qa.official_reply'", [f.people.otherMember.id])).rows;
  const claim = async () => {
    await db.query("set local role service_role");
    try { return (await db.query("select public.claim_notification_deliveries('push',200) as result")).rows[0].result; }
    finally { await owner(); }
  };
  it.each([["en", "Your question has an official reply"], ["es", "Tu pregunta tiene una respuesta oficial"]])("an official reply creates one generic line for only the member in %s", async (language, title) => {
    await db.query("update public.member_profiles set language=$2 where id=$1", [f.people.otherMember.id, language]);
    await reply();
    expect(await notices()).toEqual([expect.objectContaining({ user_id: f.people.otherMember.id, organization_id: f.org, source_chapter_id: f.other, kind: "general", copy_key: "member_qa.official_reply", title, body: "" })]);
    expect(await deliveries()).toEqual([{ channel: "push", status: "pending" }]);
    const claimed = (await claim()).filter(row => row.copyKey === "member_qa.official_reply");
    expect(claimed).toEqual([expect.objectContaining({ kind: "general", lang: language })]);
    expect(JSON.stringify(claimed)).not.toMatch(/Fictional|Harbor|questionId|replyId|stewardId|memberId/);
  });
  it("sends once per insert, never again on retry, edit, archive, restore or removal", async () => {
    const key = randomUUID();
    await reply(key);
    await reply(key);
    const id = (await db.query("select id from public.member_qa_replies where question_id=$1", [f.rows.question])).rows[0].id;
    await call("otherSteward", "select public.edit_member_qa_reply($1,$2)", [id, "Fictional replacement answer"]);
    await call("otherSteward", "select public.set_member_qa_reply_archived($1,true)", [id]);
    await call("otherSteward", "select public.set_member_qa_reply_archived($1,false)", [id]);
    await call("otherSteward", "select public.remove_member_qa_reply($1,$2)", [id, "Fictional removal reason"]);
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toHaveLength(1);
  });
  it("keeps a self-answer on the question without notifying the answering officer", async () => {
    const { id } = await call("otherSteward",
      "select public.ask_member_qa_question('Fictional self-answer', 'Fictional question body.', $1)->>'id' id", [randomUUID()]);
    await call("otherSteward", "select public.reply_member_qa_official($1, 'Fictional official answer', $2)", [id, randomUUID()]);
    expect((await db.query("select id from public.member_qa_replies where question_id=$1 and kind='official'", [id])).rowCount).toBe(1);
    expect(await notices()).toEqual([]);
  });
  it.each(["suspended", "archived"])("does not claim queued push for a %s organization", async status => {
    await reply();
    expect(await deliveries()).toEqual([{ channel: "push", status: "pending" }]);
    await db.query("update public.organizations set status=$2 where id=$1", [f.org, status]);
    expect(await claim()).toEqual([]);
    await db.query("update public.organizations set status='active' where id=$1", [f.org]);
    expect(await claim()).toHaveLength(1);
  });
  it("stays silent on a follow-up or refused official reply", async () => {
    const args = [f.rows.question, "Fictional follow-up answer", randomUUID()];
    await call("otherMember", "select public.reply_member_qa_follow_up($1,$2,$3)", args);
    for (const name of ["otherMember", "steward"]) {
      await as(name);
      expect(await attempt("select public.reply_member_qa_official($1,$2,$3)", args)).toMatchObject({ ok: false });
    }
    await owner();
    expect(await notices()).toEqual([]);
  });
  it.each(["before reply", "before claim"])("does not push after chapter access ends %s", async (when) => {
    if (when === "before claim") await reply();
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [f.people.otherMember.id, f.other]);
    if (when === "before reply") await reply();
    expect(await notices()).toHaveLength(when === "before claim" ? 1 : 0);
    expect(await claim()).toEqual([]);
  });
  it("keeps the in-app line but honors the messages topic opt-out", async () => {
    await db.query("update public.member_profiles set notification_prefs='{\"messages\":false}' where id=$1", [f.people.otherMember.id]);
    await reply();
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toEqual([]);
  });
  it("does not enqueue email or push without a subscribed target", async () => {
    await db.query("delete from public.member_push_subscriptions where user_id=$1", [f.people.otherMember.id]);
    await reply();
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toEqual([]);
  });
  it("defers the nonurgent notice during focus even when urgent case notices are allowed", async () => {
    await db.query("update public.member_profiles set dnd_enabled=true,urgent_notifications_enabled=true where id=$1", [f.people.otherMember.id]);
    await reply();
    expect(await notices()).toHaveLength(1);
    expect(await claim()).toEqual([]);
    await db.query("update public.member_profiles set dnd_enabled=false where id=$1", [f.people.otherMember.id]);
    expect((await claim()).filter(row => row.copyKey === "member_qa.official_reply")).toHaveLength(1);
  });
  it("honors a topic opt-out made after enqueue", async () => {
    await reply();
    await db.query("update public.member_profiles set notification_prefs='{\"messages\":false}' where id=$1", [f.people.otherMember.id]);
    expect(await claim()).toEqual([]);
  });
  it("uses the person's zone and holds a nonurgent notice during quiet hours", async () => {
    await db.query(`update public.member_profiles set quiet_hours_timezone='Pacific/Honolulu', urgent_notifications_enabled=true,
      quiet_hours_start=((now() at time zone 'Pacific/Honolulu') - interval '1 hour')::time,
      quiet_hours_end=((now() at time zone 'Pacific/Honolulu') + interval '1 hour')::time where id=$1`, [f.people.otherMember.id]);
    await reply();
    expect(await notices()).toHaveLength(1);
    expect(await claim()).toEqual([]);
    await db.query("update public.member_profiles set quiet_hours_start=null,quiet_hours_end=null where id=$1", [f.people.otherMember.id]);
    expect((await claim()).filter(row => row.copyKey === "member_qa.official_reply")).toHaveLength(1);
  });
  it("rechecks focus and preferences at the native provider boundary", async () => {
    const member = f.people.otherMember;
    const installation = randomUUID();
    await db.query("delete from public.member_push_subscriptions where user_id=$1", [member.id]);
    await db.query("update auth.sessions set refreshed_at=now() where id=$1", [member.session]);
    await db.query(`insert into public.member_native_push_installations(user_id,installation_id,provider,environment,device_token,session_handle)
      values($1,$2,'fcm','production','qa-notice-fixture-token',private.member_session_handle($3))`, [member.id, installation, member.session]);
    await reply();
    const row = (await claim()).find(row => row.copyKey === "member_qa.official_reply");
    expect(row).toBeDefined();
    const target = row.nativeInstallations[0];
    const authorized = async () => {
      await db.query("set local role service_role");
      try { return (await db.query("select public.authorize_native_push_dispatch($1,$2,$3,$4,$5,$6,$7,$8) allowed", [row.deliveryId,row.attempt,row.leaseEpoch,target.installationId,target.provider,target.environment,target.tokenHash,target.sessionHandle])).rows[0].allowed; }
      finally { await owner(); }
    };
    expect(await authorized()).toBe(true);
    for (const status of ["suspended", "archived"]) {
      await db.query("update public.organizations set status=$2 where id=$1", [f.org, status]);
      expect(await authorized()).toBe(false);
    }
    await db.query("update public.organizations set status='active' where id=$1", [f.org]);
    expect(await authorized()).toBe(true);
    await db.query("update public.member_profiles set dnd_enabled=true,urgent_notifications_enabled=true where id=$1", [member.id]);
    expect(await authorized()).toBe(false);
    await db.query("update public.member_profiles set dnd_enabled=false,notification_prefs='{\"messages\":false}' where id=$1", [member.id]);
    expect(await authorized()).toBe(false);
    await db.query("update public.member_profiles set notification_prefs='{}' where id=$1", [member.id]);
    expect(await authorized()).toBe(true);
    await db.query("delete from auth.sessions where id=$1", [member.session]);
    expect(await authorized()).toBe(false);
  });
  it("exposes the row only to its member through the existing notification RLS", async () => {
    await reply();
    const id = (await notices())[0].id;
    await as("otherMember");
    expect((await db.query("select title from public.member_notifications where id=$1", [id])).rows).toHaveLength(1);
    await as("otherSteward");
    expect((await db.query("select title from public.member_notifications where id=$1", [id])).rows).toEqual([]);
    await owner();
  });

});
