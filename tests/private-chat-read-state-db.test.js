// @vitest-environment node
// #13650 REQ-UG-PRIVATE-CHATS-READ-STATE-20261209: a private
// two-person chat keeps each person's read state, so it counts as unread,
// joins Catch up and can be marked unread. A message from the other person
// with no read_at is unread; the viewer's own messages are never unread to
// them, and nothing tells the other person that a message was read (no read
// receipts; ruling on Q1, Thu Dec 10, 2026). Fictional people in one
// fictional organization; everything runs in one transaction that is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "_private_chats_read_state";

describe("private chat read state (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("is one atomic migration that guards the list's predecessor and adds no table or grant to the messages", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("unreviewed predecessor: public.list_reward_peer_contact()");
    expect(sql).not.toMatch(/create table/u);
    expect(sql).not.toMatch(/grant [a-z, ]+ on (table )?public\.member_peer_messages/u);
    expect(sql).not.toMatch(/alter table public\.member_peer_messages/u);
  });

  it("marks read and unread only for the chat's two people, behind the case-graph gate and two-step sign-in", () => {
    for (const name of ["public.mark_peer_conversation_read", "public.mark_peer_conversation_unread"]) {
      const body = stripComments(fnBody(sql, name));
      expect(body.indexOf("perform private.lock_case_graph(")).toBeLessThan(body.indexOf("update public.member_peer_messages"));
      expect(body).toContain("not private.mfa_satisfied()");
      expect(body).toContain("(c.user_low = caller or c.user_high = caller)");
      expect(body).toContain("raise exception 'message unavailable' using errcode = '22023'");
    }
  });

  it("never returns whether the other person read the viewer's own messages", () => {
    const list = stripComments(fnBody(sql, "public.list_reward_peer_contact"));
    expect(list).toContain("'unread', message.sender_id <> caller and message.read_at is null");
    expect(list).toContain("'unreadCount', conversation.unread_count");
    expect(list).not.toMatch(/'readAt'|'seen'|'readByOther'/u);
  });
});

const ids = Object.fromEntries(["a", "b", "c", "org", "sessionA", "sessionB", "sessionC", "request", "conversation"].map((key) => [key, randomUUID()]));
const prefix = `pr${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const session = { a: "sessionA", b: "sessionB", c: "sessionC" };

describe.skipIf(!process.env.SUPABASE_DB_URL)("private chat read state on the complete schema", () => {
  let db;
  const query = async (text, args = []) => (await db.query(text, args)).rows;
  async function actor(name) {
    await query("reset role");
    await query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: ids[name], role: "authenticated", aal: "aal2", session_id: ids[session[name]] })]);
    await query("set local role authenticated");
  }
  async function refused(text, args = []) {
    await query("savepoint refusal");
    try {
      await db.query(text, args);
      return null;
    } catch (error) {
      return { code: error.code, message: error.message };
    } finally {
      await query("rollback to savepoint refusal");
    }
  }
  const chat = async () => (await query("select public.list_reward_peer_contact() as value"))[0].value.conversations
    .find((conversation) => conversation.id === ids.conversation);
  const mark = async (kind) => (await query(`select public.mark_peer_conversation_${kind}($1) as value`, [ids.conversation]))[0].value;
  async function message(sender, body, minutesAgo) {
    await query("reset role");
    await query(`insert into public.member_peer_messages(conversation_id,sender_id,body,created_at)
      values ($1,$2,$3,now() - make_interval(mins => $4))`, [ids.conversation, ids[sender], body, minutesAgo]);
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "private-chat-read-state-proof" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout='30s'");
    const chapter = `${prefix}-chapter`;
    await query("insert into public.organizations(id,slug,name,kind) values($1,$2,'Juniper Rail Local 3','union')", [ids.org, `${prefix}-org`]);
    await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9983,$2)", [chapter, ids.org]);
    for (const name of ["a", "b", "c"]) {
      await query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)", [ids[name], `${prefix}-${name}@example.invalid`, { full_name: `Read state proof ${name}` }]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, ids[name]]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await query("update public.member_profiles set chapter_id=$2 where id=$1", [ids[name], chapter]);
      await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ids[session[name]], ids[name]]);
      await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Read state proof','totp','verified',now(),now())", [randomUUID(), ids[name]]);
    }
    await query("insert into public.member_peer_contact_requests(id,requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,$4,'accepted',now())",
      [ids.request, ids.a, ids.b, chapter]);
    const [low, high] = [ids.a, ids.b].sort();
    await query("insert into public.member_peer_conversations(id,chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4,$5)",
      [ids.conversation, chapter, low, high, ids.request]);
    await message("a", "First from A", 30);
    await message("b", "Reply from B", 20);
    await message("a", "Second from A", 10);
    await message("a", "Third from A", 5);
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });
  beforeEach(async () => { await query("savepoint test_case"); });
  afterEach(async () => { await query("reset role"); await query("rollback to savepoint test_case"); });

  it("counts only the other person's unread messages, for each of the two people", async () => {
    await actor("b");
    const forB = await chat();
    expect(forB.unreadCount).toBe(3);
    expect(forB.messages.map((row) => [row.body, row.unread])).toEqual([
      ["First from A", true], ["Reply from B", false], ["Second from A", true], ["Third from A", true],
    ]);
    await actor("a");
    const forA = await chat();
    expect(forA.unreadCount).toBe(1);
    expect(forA.messages.find((row) => row.body === "Reply from B").unread).toBe(true);
  });

  it("marks the chat read for the reader only, and the sender learns nothing of it", async () => {
    await actor("a");
    const before = await chat();
    await actor("b");
    expect(await mark("read")).toEqual({ unreadCount: 0 });
    expect((await chat()).unreadCount).toBe(0);
    await actor("a");
    const after = await chat();
    expect(after.unreadCount).toBe(1);
    expect(after).toEqual(before);
  });

  it("keeps recipient read receipts out of the sender's account export", async () => {
    await actor("a");
    const exported = async () => (await query("select public.get_member_data_export() as value"))[0].value.peerContact.conversations
      .find((conversation) => conversation.id === ids.conversation);
    const before = await exported();
    await actor("b");
    await mark("read");
    await actor("a");
    const after = await exported();
    expect(after.messages.filter((message) => message.sentByMe)).toEqual(before.messages.filter((message) => message.sentByMe));
    for (const message of after.messages.filter((message) => message.sentByMe)) expect(message).not.toHaveProperty("readAt");
    await mark("read");
    const ownRead = await exported();
    expect(ownRead.messages.find((message) => !message.sentByMe).readAt).toBeTruthy();
  });

  it("marks the chat unread at the other person's newest message, and keeps the earlier ones read", async () => {
    await actor("b");
    await mark("read");
    expect(await mark("unread")).toEqual({ unreadCount: 1 });
    const forB = await chat();
    expect(forB.unreadCount).toBe(1);
    expect(forB.messages.filter((row) => row.unread).map((row) => row.body)).toEqual(["Third from A"]);
    expect(await mark("read")).toEqual({ unreadCount: 0 });
  });

  it("does nothing when the other person has written nothing", async () => {
    await query("reset role");
    await query("delete from public.member_peer_messages where conversation_id=$1 and sender_id=$2", [ids.conversation, ids.b]);
    await actor("a");
    expect(await mark("unread")).toEqual({ unreadCount: 0 });
    expect((await chat()).unreadCount).toBe(0);
  });

  it("refuses a person outside the chat exactly as a chat that does not exist", async () => {
    await actor("c");
    const outsider = await refused("select public.mark_peer_conversation_read($1)", [ids.conversation]);
    const missing = await refused("select public.mark_peer_conversation_read($1)", [randomUUID()]);
    expect(outsider).toEqual({ code: "22023", message: "message unavailable" });
    expect(missing).toEqual(outsider);
    expect(await refused("select public.mark_peer_conversation_unread($1)", [ids.conversation])).toEqual(outsider);
    await actor("b");
    expect((await chat()).unreadCount).toBe(3);
  });

  it("keeps marking allowed after the chat is blocked, since both people still read it", async () => {
    await actor("b");
    await query("select public.set_peer_conversation_block($1, true)", [ids.conversation]);
    expect(await mark("read")).toEqual({ unreadCount: 0 });
  });

  it("counts beyond the bounded message window and marks the whole chat read", async () => {
    await query("reset role");
    await query(`insert into public.member_peer_messages(conversation_id,sender_id,body,created_at)
      select $1,$2,'Older message ' || n,now() - interval '2 hours' from generate_series(1,110) n`, [ids.conversation, ids.a]);
    await actor("b");
    const before = await chat();
    expect(before.messages).toHaveLength(100);
    expect(before.unreadCount).toBe(113);
    expect(await mark("read")).toEqual({ unreadCount: 0 });
    await message("a", "Arrived after reading", 0);
    await actor("b");
    expect((await chat()).unreadCount).toBe(1);
  });

  it("refuses both state writes without two-step assurance", async () => {
    await actor("b");
    await query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: ids.b, role: "authenticated", aal: "aal1", session_id: ids.sessionB })]);
    for (const kind of ["read", "unread"]) {
      expect(await refused(`select public.mark_peer_conversation_${kind}($1)`, [ids.conversation]))
        .toMatchObject({ code: "42501", message: "authentication required" });
    }
    await actor("b");
    expect((await chat()).unreadCount).toBe(3);
  });

  it("keeps the messages table closed to direct writes", async () => {
    await actor("b");
    expect(await refused("update public.member_peer_messages set read_at = now() where conversation_id = $1", [ids.conversation]))
      .toMatchObject({ code: "42501" });
    await query("reset role");
    await query("set local role anon");
    expect(await refused("select public.mark_peer_conversation_read($1)", [ids.conversation])).toMatchObject({ code: "42501" });
  });
});
