// @vitest-environment node
// #13855: exercise the existing authenticated RPC, on rollback-only fictional data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
const ROLES = Object.freeze(["member", "steward", "coordinator", "vp", "unitSteward"]);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("accepted handoff member notice (#13855)", () => {
  let db;
  const f = { org: randomUUID(), unitOne: randomUUID(), unitTwo: randomUUID(), people: {}, handoffs: {} };
  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  const as = async (name) => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: f.people[name].id, session_id: f.people[name].session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (sql, args) => {
    await db.query("savepoint handoff_refusal");
    try {
      await db.query(sql, args);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint handoff_refusal");
      await db.query("release savepoint handoff_refusal");
    }
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "handoff-notice-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    f.home = `handoff-home-${f.org}`;
    f.other = `handoff-other-${f.org}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9989),($2,$2,$2,$3,9990)", [f.home, f.other, f.org]);
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Fictional Unit One'),($2,$3,$4,'Fictional Unit Two')",
      [f.unitOne, f.unitTwo, f.org, f.home]);
    const chapterOf = { otherMember: f.other, otherSteward: f.other };
    for (const name of [...ROLES, "unitTwoMember", "unitTwoSteward", "otherMember", "otherSteward"]) {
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
      const role = { steward: "steward", coordinator: "coordinator", vp: "vp", unitSteward: "steward", unitTwoSteward: "steward", otherSteward: "steward" }[name];
      if (role) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
      }
    }
    for (const [name, unit] of [["unitSteward", f.unitOne], ["unitTwoSteward", f.unitTwo], ["unitTwoMember", f.unitTwo]]) {
      await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, f.home, f.people[name].id]);
    }
    for (const [name, unit] of [["unitSteward", f.unitOne], ["unitTwoSteward", f.unitTwo]]) {
      await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [f.people[name].id, f.home, unit]);
    }
    await db.query("update private.notification_controls set outbound_enabled=true where id");
    await db.query("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values($1,$2,'fixture-key','fixture-auth')", [f.people.otherMember.id, `https://fcm.googleapis.com/proof/${f.org}`]);
    // Handoffs with no previous steward, each to and by its own steward.
    // Resolve the extra foreign row before creating its pending counterpart,
    // preserving the one-pending-handoff constraint for that member.
    const handoff = async (chapter, member, steward) => (await db.query(`insert into public.member_handoffs(organization_id,chapter_id,member_user_id,
        to_steward_id,initiated_by,idempotency_key)
      values ($1,$2,$3,$4,$4,$5) returning id`, [f.org, chapter, f.people[member].id, f.people[steward].id, randomUUID()])).rows[0].id;
    f.handoffs.nonPendingOtherChapter = await handoff(f.other, "otherMember", "otherSteward");
    await db.query("update public.member_handoffs set status='declined', resolved_at=now() where id=$1", [f.handoffs.nonPendingOtherChapter]);
    f.handoffs.otherChapter = await handoff(f.other, "otherMember", "otherSteward");
    f.handoffs.otherUnit = await handoff(f.home, "unitTwoMember", "unitTwoSteward");
  });
  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  beforeEach(async () => { await owner(); await db.query("savepoint notice_case"); });
  afterEach(async () => { await owner(); await db.query("rollback to savepoint notice_case"); await db.query("release savepoint notice_case"); });
  const accept = async () => {
    await as("otherSteward");
    const result = await db.query("select public.acknowledge_member_handoff($1) as result", [f.handoffs.otherChapter]);
    await owner();
    return result.rows[0].result;
  };
  const notices = async () => (await db.query("select id,user_id,kind,title,body,copy_key from public.member_notifications where copy_key='member_support.steward_changed' and user_id=any($1::uuid[])", [Object.values(f.people).map(p => p.id)])).rows;
  const deliveries = async () => (await db.query("select d.channel,d.status from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where n.user_id=$1 and n.copy_key='member_support.steward_changed'", [f.people.otherMember.id])).rows;
  const claim = async () => {
    await db.query("set local role service_role");
    try { return (await db.query("select public.claim_notification_deliveries('push',200) as result")).rows[0].result; }
    finally { await owner(); }
  };
  it.each([["en", "Your committee member changed"], ["es", "Cambió tu miembro del comité"]])("acceptance creates one generic line for only the member in %s", async (language, title) => {
    await db.query("update public.member_profiles set language=$2 where id=$1", [f.people.otherMember.id, language]);
    expect(await accept()).toMatchObject({ status: "acknowledged" });
    expect(await notices()).toEqual([expect.objectContaining({ user_id: f.people.otherMember.id, kind: "general", copy_key: "member_support.steward_changed", title, body: "" })]);
    expect(await deliveries()).toEqual([{ channel: "push", status: "pending" }]);
    const claimed = (await claim()).filter(row => row.copyKey === "member_support.steward_changed");
    expect(claimed).toEqual([expect.objectContaining({ kind: "general", lang: language })]);
    expect(JSON.stringify(claimed)).not.toMatch(/Fictional|Harbor|handoff|stewardId|memberId/);
  });
  it("reuses a repeated acknowledgement without a duplicate notice or delivery", async () => {
    await accept();
    expect(await accept()).toMatchObject({ kind: "reuse" });
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toHaveLength(1);
  });
  it.each(["decline", "cancel"])("%s stays silent", async (action) => {
    await as("otherSteward");
    await db.query(`select public.${action}_member_handoff($1)`, [f.handoffs.otherChapter]);
    await owner();
    expect(await notices()).toEqual([]);
  });
  it("refuses another chapter's steward without creating a notice", async () => {
    await as("steward");
    expect(await attempt("select public.acknowledge_member_handoff($1)", [f.handoffs.otherChapter])).toEqual({ ok: false, code: "P0002", message: "not found" });
    await owner();
    expect(await notices()).toEqual([]);
  });
  it("keeps the in-app line but honors the case/support topic opt-out", async () => {
    await db.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [f.people.otherMember.id]);
    await accept();
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toEqual([]);
  });
  it("does not enqueue email or push without a subscribed target", async () => {
    await db.query("delete from public.member_push_subscriptions where user_id=$1", [f.people.otherMember.id]);
    await accept();
    expect(await notices()).toHaveLength(1);
    expect(await deliveries()).toEqual([]);
  });
  it("defers the nonurgent notice during focus even when urgent case notices are allowed", async () => {
    await db.query("update public.member_profiles set dnd_enabled=true,urgent_notifications_enabled=true where id=$1", [f.people.otherMember.id]);
    await accept();
    expect(await notices()).toHaveLength(1);
    expect(await claim()).toEqual([]);
    await db.query("update public.member_profiles set dnd_enabled=false where id=$1", [f.people.otherMember.id]);
    expect((await claim()).filter(row => row.copyKey === "member_support.steward_changed")).toHaveLength(1);
  });
  it("honors a topic opt-out made after enqueue", async () => {
    await accept();
    await db.query("update public.member_profiles set notification_prefs='{\"cases\":false}' where id=$1", [f.people.otherMember.id]);
    expect(await claim()).toEqual([]);
  });
  it("uses the person's zone and holds a nonurgent notice during quiet hours", async () => {
    await db.query(`update public.member_profiles set quiet_hours_timezone='Pacific/Honolulu', urgent_notifications_enabled=true,
      quiet_hours_start=((now() at time zone 'Pacific/Honolulu') - interval '1 hour')::time,
      quiet_hours_end=((now() at time zone 'Pacific/Honolulu') + interval '1 hour')::time where id=$1`, [f.people.otherMember.id]);
    await accept();
    expect(await notices()).toHaveLength(1);
    expect(await claim()).toEqual([]);
    await db.query("update public.member_profiles set quiet_hours_start=null,quiet_hours_end=null where id=$1", [f.people.otherMember.id]);
    expect((await claim()).filter(row => row.copyKey === "member_support.steward_changed")).toHaveLength(1);
  });
  it("rechecks focus and preferences at the native provider boundary", async () => {
    const member = f.people.otherMember;
    const installation = randomUUID();
    await db.query("delete from public.member_push_subscriptions where user_id=$1", [member.id]);
    await db.query("update auth.sessions set refreshed_at=now() where id=$1", [member.session]);
    await db.query(`insert into public.member_native_push_installations(user_id,installation_id,provider,environment,device_token,session_handle)
      values($1,$2,'fcm','production','handoff-notice-fixture-token',private.member_session_handle($3))`, [member.id, installation, member.session]);
    await accept();
    const row = (await claim()).find(row => row.copyKey === "member_support.steward_changed");
    expect(row).toBeDefined();
    const target = row.nativeInstallations[0];
    const authorized = async () => {
      await db.query("set local role service_role");
      try { return (await db.query("select public.authorize_native_push_dispatch($1,$2,$3,$4,$5,$6,$7,$8) allowed", [row.deliveryId,row.attempt,row.leaseEpoch,target.installationId,target.provider,target.environment,target.tokenHash,target.sessionHandle])).rows[0].allowed; }
      finally { await owner(); }
    };
    expect(await authorized()).toBe(true);
    await db.query("update public.member_profiles set dnd_enabled=true,urgent_notifications_enabled=true where id=$1", [member.id]);
    expect(await authorized()).toBe(false);
    await db.query("update public.member_profiles set dnd_enabled=false,notification_prefs='{\"cases\":false}' where id=$1", [member.id]);
    expect(await authorized()).toBe(false);
  });
  it("exposes the row only to its member through the existing notification RLS", async () => {
    await accept();
    const id = (await notices())[0].id;
    await as("otherMember");
    expect((await db.query("select title from public.member_notifications where id=$1", [id])).rows).toHaveLength(1);
    await as("otherSteward");
    expect((await db.query("select title from public.member_notifications where id=$1", [id])).rows).toEqual([]);
    await owner();
  });

});
