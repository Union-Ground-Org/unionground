// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("#10958 notice delivery on a disposable database", () => {
  let db;
  let user;
  const q = (sql, params = []) => db.query(sql, params);
  const addNotice = (kind, key) => q(
    "insert into public.member_notifications(user_id,title,body,kind,copy_key) values ($1,'Private fixture title','Private fixture body',$2,$3) returning id",
    [user, kind, key],
  ).then(({ rows: [row] }) => row.id);
  const queued = (id) => q(
    "select channel,status from public.member_notification_deliveries where notification_id = $1 order by channel",
    [id],
  ).then(({ rows }) => rows);
  const claim = async (channel) => {
    await q("set local role service_role");
    try {
      return (await q("select public.claim_notification_deliveries($1,20) as result", [channel])).rows[0].result;
    } finally {
      await q("reset role");
    }
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "workflow-notice-transport-proof" });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await q("begin");
    await q("set local statement_timeout = '25s'");
    user = randomUUID();
    await q("insert into auth.users(id,email) values($1,$2)", [user, `${user}@example.invalid`]);
    await q("update private.notification_controls set outbound_enabled = true where id");
    await q("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values ($1,$2,'test-key','test-auth')",
      [user, `https://fcm.googleapis.com/proof/${user}`]);
  });
  afterEach(async () => { await q("rollback"); });

  it.each([
    ["en", "This is a personal reminder you set."],
    ["es", "Este es un recordatorio personal que programaste."],
  ])("localizes only the system body in %s without changing the reminder's clock", async (language, body) => {
    await q("update public.member_profiles set language=$2 where id=$1", [user, language]);
    await q(`insert into public.member_message_reminders(owner_id,source_kind,title,note,remind_at,status,repeat_rule,audience,time_zone)
      values ($1,'personal','My authored title','',now()-interval '1 minute','scheduled','daily','me','America/Los_Angeles'),
      ($1,'personal','My authored note','Open your reminders to review it.',now()-interval '1 minute','scheduled',null,'me','America/Los_Angeles')`, [user]);
    expect((await q("select private.dispatch_due_workflow_reminders(20) as result")).rows[0].result).toEqual({ delivered: 2, failed: 0, error: false });
    const { rows } = await q("select id,title,body,copy_key from public.member_notifications where user_id=$1 and message_reminder_id is not null order by title", [user]);
    expect(rows).toMatchObject([
      { title: "My authored note", body: "Open your reminders to review it.", copy_key: "workflow.reminder.personal" },
      { title: "My authored title", body, copy_key: "workflow.reminder.personal" },
    ]);
    expect(await queued(rows[0].id)).toEqual([]);
    expect(await queued(rows[1].id)).toEqual([]);
    const upcoming = (await q("select time_zone, repeat_rule from public.member_message_reminders where owner_id=$1 and status='scheduled'", [user])).rows;
    expect(upcoming).toEqual([{ time_zone: "America/Los_Angeles", repeat_rule: "daily" }]);
    expect((await q("select private.dispatch_due_workflow_reminders(20) as result")).rows[0].result.delivered).toBe(0);
  });

  it("admits only matching workflow and governance notices, respects opt-out and deferment", async () => {
    await q("update public.member_profiles set notification_prefs='{\"tasks\":false}', dnd_enabled=true where id=$1", [user]);
    const task = await addNotice("general", "workflow.reminder.task");
    const event = await addNotice("general", "workflow.reminder.event");
    const governance = await addNotice("general", "governance.leadership_claim.submitted");
    for (const key of ["mfa.enrolled", "workflow.reminder.personal", "governance.leadership_claim.granted", "vote.results", null]) {
      expect(await queued(await addNotice("general", key))).toEqual([]);
    }
    expect(await queued(task)).toEqual([]);
    expect(await queued(event)).toEqual([{ channel: "email", status: "pending" }, { channel: "push", status: "pending" }]);
    expect(await queued(governance)).toHaveLength(2);
    const urgent = await claim("email");
    expect(urgent).toEqual([expect.objectContaining({ kind: "general", copyKey: "governance.leadership_claim.submitted", attempt: 1, leaseEpoch: 1 })]);
    expect(await queued(event)).toEqual([{ channel: "email", status: "pending" }, { channel: "push", status: "pending" }]);
    await q("update public.member_profiles set notification_prefs='{\"events\":false}', dnd_enabled=false where id=$1", [user]);
    expect(await claim("email")).toEqual([]);
    await q("select public.expire_notification_deliveries()");
    expect(await queued(event)).toEqual([{ channel: "email", status: "skipped" }, { channel: "push", status: "skipped" }]);
  });

  it("projects only matching fixed keys and no rendered content, without changing leases", async () => {
    await addNotice("votes", "vote.results");
    await addNotice("messages", "channel.post");
    await addNotice("votes", "channel.keyword");
    const email = await claim("email");
    expect(email).toHaveLength(3);
    expect(email).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "votes", copyKey: "vote.results", attempt: 1, leaseEpoch: 1 }),
      expect.objectContaining({ kind: "votes", copyKey: null, attempt: 1, leaseEpoch: 1 }),
      expect.objectContaining({ kind: "messages", copyKey: "channel.post", attempt: 1, leaseEpoch: 1 }),
    ]));
    const push = await claim("push");
    expect(push).toHaveLength(3);
    expect(push.every((row) => row.copyKey === null && row.attempt === 1 && row.leaseEpoch === 1)).toBe(true);
    expect(JSON.stringify([...email, ...push])).not.toMatch(/Private fixture|channel.keyword/);
    expect(await claim("email")).toEqual([]);
  });
});
