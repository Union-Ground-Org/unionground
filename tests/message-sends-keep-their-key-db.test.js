// @vitest-environment node
// BUG-UG-MESSAGE-SENT-AGAIN-AFTER-A-LOST-ANSWER-IS-STORED-TWICE-20261224
// (#15782): a message sent again under the key of its first send answers with
// the first message, on an owned disposable database. Nothing is stored,
// awarded or journalled again, other content under the same key is refused,
// and access is checked before the key. Every row below is fictional.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const KEYED = [
  "send_member_message(uuid, text, uuid)", "start_member_conversation(text, uuid)", "start_member_steward_conversation(uuid, text, uuid)",
  "send_member_resource(uuid, uuid, text, uuid)", "send_steward_reply(uuid, text, uuid)", "send_steward_resource(uuid, uuid, text, uuid)",
  "schedule_member_message(uuid, text, timestamp with time zone, uuid)",
];

describe("keyed message sends migration (#15782)", () => {
  const sql = stripComments(loadMigrationSql("message_sends_keep_their_key"));

  it("opens each keyed form to signed-in people only, and keeps the helpers private", () => {
    for (const signature of KEYED) {
      expect(sql).toContain(`revoke all on function public.${signature} from public, anon, authenticated, service_role;`);
      expect(sql).toContain(`grant execute on function public.${signature} to authenticated;`);
    }
    // #16306 grants the case message again in the same file, so the keyed forms are one more than that.
    expect(sql.match(/\bgrant execute\b/g)).toHaveLength(KEYED.length + 1);
  });

  it("replaces the body of the unkeyed steward reply, and the case message (#16306)", () => {
    expect(sql.match(/create or replace function [\w.]+/gi)).toEqual([
      "CREATE OR REPLACE FUNCTION private.send_steward_reply_once",
      "create or replace function public.send_steward_message",
    ]);
  });

  it("clears send_operation_digest on redaction while keeping private helpers non-executable (#16346)", () => {
    const clearSql = stripComments(loadMigrationSql("scheduled_send_digest_cleared_on_redaction"));
    expect(clearSql).toContain("revoke all on function private.redact_member_scheduled_message_row(uuid) from public, anon, authenticated, service_role;");
    expect(clearSql).toContain("revoke all on function private.redact_member_message_row(uuid, text, uuid) from public, anon, authenticated, service_role;");
    expect(clearSql).toContain("revoke all on function public.redact_member_message(uuid) from public, anon, authenticated, service_role;");
    expect(clearSql).toContain("grant execute on function public.redact_member_message(uuid) to authenticated;");
    expect(clearSql).toContain("revoke all on function public.schedule_member_message(uuid, text, timestamp with time zone, uuid) from public, anon, authenticated, service_role;");
    expect(clearSql).toContain("grant execute on function public.schedule_member_message(uuid, text, timestamp with time zone, uuid) to authenticated;");
    expect(clearSql.match(/\bgrant execute\b/g)).toHaveLength(2);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await client.connect();
  return client;
};
const claimsOf = (user, aal = "aal2") => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal });
const MISMATCH = { ok: false, code: "22023", message: "message retry does not match the original send" };
const MEMBER_SEND = "select public.send_member_message($1::uuid, $2::text, $3::uuid) as r";
const START = "select public.start_member_conversation($1::text, $2::uuid) as r";
const START_WITH = "select public.start_member_steward_conversation($1::uuid, $2::text, $3::uuid) as r";
const MEMBER_SHARE = "select public.send_member_resource($1::uuid, $2::uuid, $3::text, $4::uuid) as r";
const REPLY = "select public.send_steward_reply($1::uuid, $2::text, $3::uuid) as r";
const STEWARD_SHARE = "select public.send_steward_resource($1::uuid, $2::uuid, $3::text, $4::uuid) as r";
const SCHEDULE = "select public.schedule_member_message($1::uuid, $2::text, $3::timestamptz, $4::uuid) as r";

live("a message sent again under its key (#15782)", () => {
  let c;
  let w;
  beforeAll(async () => { c = await connect("message-key-proof"); });
  afterAll(async () => { await c?.end(); });

  async function call(text, values, user) {
    await c.query("savepoint key_call");
    try {
      // PostgREST names the function in the path, for both forms alike; the
      // 10-second rule of #15766 reads it.
      await c.query("select set_config('request.jwt.claims', $1, true), set_config('request.path', $2, true)", [claimsOf(user), text.replace(/^select public\.(\w+).*$/, "/rpc/$1")]);
      await c.query("set local role authenticated");
      const { rows } = await c.query(text, values);
      await c.query("reset role");
      await c.query("release savepoint key_call");
      return { ok: true, value: rows[0]?.r };
    } catch (error) {
      await c.query("rollback to savepoint key_call");
      await c.query("release savepoint key_call");
      return { ok: false, code: error.code, message: error.message, detail: error.detail };
    }
  }
  const sent = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.value;
  };
  const count = async (table, where, values) => (await c.query(`select count(*)::int as n from ${table} where ${where}`, values)).rows[0].n;
  // Everything one send leaves behind, for a send that must leave it once.
  const traces = async () => ({
    messages: await count("public.member_messages", "user_id = $1", [w.member.id]),
    scheduled: await count("public.member_scheduled_messages", "recipient_id = $1", [w.member.id]),
    conversations: await count("public.member_conversations", "user_id = $1", [w.member.id]),
    shared: await count("public.member_message_resources", "document_id = any($1::uuid[])", [[w.document, w.otherDocument]]),
    actions: await count("public.member_action_log", "user_id = $1", [w.member.id]),
    points: await count("public.member_point_events", "user_id = $1", [w.member.id]),
    notices: await count("public.member_notifications", "user_id = any($1::uuid[])", [[w.member.id, w.steward.id]]),
  });

  async function person(roles = []) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, w.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3, language='en' where id=$1", [user.id, w.chapter, `Fictional ${user.id.slice(0, 6)}`]);
    if (roles.includes("admin")) {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [w.org, user.id]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [user.id, w.chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [user.id, w.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }
  const document = async (title) => (await c.query(
    `insert into public.chapter_documents(id,chapter_id,title,document_type,body,summary,visibility,status,published_at,created_by)
     values (gen_random_uuid(),$1,$2,'training','Fictional contents','','chapter','published',now(),$3) returning id`, [w.chapter, title, w.admin.id])).rows[0].id;
  const conversation = async (steward = null) => (await c.query(
    "insert into public.member_conversations(user_id,title,steward_user_id) values ($1,'Fictional thread',$2) returning id", [w.member.id, steward])).rows[0].id;

  beforeEach(async () => {
    await c.query("begin");
    const suffix = randomUUID().slice(0, 8);
    w = { org: randomUUID(), chapter: `message-key-${suffix}`, unit: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional key union')", [w.org, `message-key-${suffix}`]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98451)", [w.chapter, w.org]);
    await c.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Fictional shop')", [w.unit, w.org, w.chapter]);
    w.admin = await person(["admin"]);
    w.member = await person();
    w.steward = await person();
    w.stranger = await person();
    for (const user of [w.member, w.steward]) await sent("select public.set_chapter_access_member($1,$2,$3,null,true) as r", [w.chapter, user.id, w.unit], w.admin);
    await sent("select public.set_member_access_role($1,$2,'steward',true,$3,null) as r", [w.steward.id, w.chapter, w.unit], w.admin);
    w.document = await document("Fictional guide");
    w.otherDocument = await document("Another fictional guide");
  });
  afterEach(async () => { await c.query("rollback"); });

  it("answers a member's second send with the first message, and refuses other words", async () => {
    const thread = await conversation();
    const key = randomUUID();
    const first = await sent(MEMBER_SEND, [thread, "  Is my shift covered?  ", key], w.member);
    const after = await traces();
    expect(await sent(MEMBER_SEND, [thread, "Is my shift covered?", key], w.member)).toEqual(first);
    expect(await call(MEMBER_SEND, [thread, "Another question", key], w.member)).toMatchObject(MISMATCH);
    expect(await traces()).toEqual(after);
    // The same words under a new key are a new message, and so is a send without one.
    expect((await sent(MEMBER_SEND, [thread, "Is my shift covered?", randomUUID()], w.member)).messageId).not.toBe(first.messageId);
    expect((await sent("select public.send_member_message($1::uuid, $2::text) as r", [thread, "Is my shift covered?"], w.member)).messageId).not.toBe(first.messageId);
    expect(await count("public.member_messages", "conversation_id = $1", [thread])).toBe(3);
  });

  it("still answers with the first message after its words were edited", async () => {
    const thread = await conversation();
    const key = randomUUID();
    const first = await sent(MEMBER_SEND, [thread, "First words", key], w.member);
    await c.query("set local session_replication_role = replica");
    await c.query("update public.member_messages set body = 'Edited words', edited_at = now() where id = $1", [first.messageId]);
    await c.query("set local session_replication_role = origin");
    expect(await sent(MEMBER_SEND, [thread, "First words", key], w.member)).toEqual(first);
    expect(await count("public.member_messages", "conversation_id = $1", [thread])).toBe(1);
  });

  it("answers a steward's second reply with the first one, and names the message", async () => {
    const thread = await conversation(w.steward.id);
    const key = randomUUID();
    const first = await sent(REPLY, [thread, "I am on it.", key], w.steward);
    expect(first).toEqual({ conversationId: thread, messageId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const after = await traces();
    expect(await sent(REPLY, [thread, " I am on it. ", key], w.steward)).toEqual(first);
    expect(await call(REPLY, [thread, "Something else", key], w.steward)).toMatchObject(MISMATCH);
    expect(await traces()).toEqual(after);
    // The member's own key is another key, even when it is the same value.
    expect((await sent(MEMBER_SEND, [thread, "Thank you", key], w.member)).messageId).not.toBe(first.messageId);
  });

  it("lets the key decide where there is one, and 10 seconds where there is none (#15766)", async () => {
    const thread = await conversation(w.steward.id);
    const later = () => c.query("update private.repeated_writes set saved_at = saved_at - interval '10 seconds'");
    for (const [name, target, user] of [["send_member_message", thread, w.member], ["send_steward_reply", thread, w.steward], ["start_member_steward_conversation", w.steward.id, w.member]]) {
      const keyed = async (key) => (await sent(`select public.${name}($1::uuid, $2::text, $3::uuid) as r`, [target, "Thank you", key], user)).messageId;
      const plain = async () => (await sent(`select public.${name}($1::uuid, $2::text) as r`, [target, "Thank you"], user)).messageId;
      const [one, two] = [randomUUID(), randomUUID()];
      // An installed app repeats its send by itself: one message, until 10 seconds have passed.
      const first = await plain();
      expect(await plain(), name).toBe(first);
      // The same words under two keys, at the same moment, are two more messages.
      const second = await keyed(one);
      const third = await keyed(two);
      expect(await keyed(one), name).toBe(second);
      expect(await keyed(two), name).toBe(third);
      // Without a key, the 10 seconds still answer with the send that had none.
      expect(await plain(), name).toBe(first);
      await later();
      // Sent again on purpose later: a new message without a key, the same one with it.
      const fourth = await plain();
      expect(await keyed(one), name).toBe(second);
      expect(new Set([first, second, third, fourth]).size, name).toBe(4);
      await later();
    }
  });

  it("starts one conversation with the chapter's stewards, and one with a named steward", async () => {
    for (const [text, values, extra] of [[START, [], {}], [START_WITH, [w.steward.id], { stewardUserId: w.steward.id, created: true }]]) {
      const key = randomUUID();
      const first = await sent(text, [...values, "Hello, I need help.", key], w.member);
      expect(first).toMatchObject(extra);
      const after = await traces();
      expect(await sent(text, [...values, "Hello, I need help.", key], w.member)).toEqual(first);
      expect(await call(text, [...values, "Other words", key], w.member)).toMatchObject(MISMATCH);
      // Once the page has read the new conversation, sending there again is the same message.
      expect((await sent(MEMBER_SEND, [first.conversationId, "Hello, I need help.", key], w.member)).messageId).toBe(first.messageId);
      expect(await traces()).toEqual(after);
    }
    // A second message to the named steward joins the conversation, and says so again.
    const key = randomUUID();
    const second = await sent(START_WITH, [w.steward.id, "One more thing", key], w.member);
    expect(second.created).toBe(false);
    expect(await sent(START_WITH, [w.steward.id, "One more thing", key], w.member)).toEqual(second);
  });

  it("shares a document once, from either side, and refuses another document under the key", async () => {
    const thread = await conversation(w.steward.id);
    for (const [text, user] of [[MEMBER_SHARE, w.member], [STEWARD_SHARE, w.steward]]) {
      for (const words of ["Please read this", null]) {
        const key = randomUUID();
        const first = await sent(text, [thread, w.document, words, key], user);
        expect(first.documentId).toBe(w.document);
        const after = await traces();
        expect(await sent(text, [thread, w.document, words, key], user)).toEqual(first);
        expect(await call(text, [thread, w.otherDocument, words, key], user)).toMatchObject(MISMATCH);
        expect(await call(text, [thread, w.document, "Other words", key], user)).toMatchObject(MISMATCH);
        expect(await traces()).toEqual(after);
      }
    }
  });

  it("schedules a message once, and refuses another time or other words under the key", async () => {
    const thread = await conversation(w.steward.id);
    const [{ at, later }] = (await c.query("select (now() + interval '1 day')::text as at, (now() + interval '2 days')::text as later")).rows;
    for (const user of [w.member, w.steward]) {
      const key = randomUUID();
      const first = await sent(SCHEDULE, [thread, "See you tomorrow", at, key], user);
      const after = await traces();
      expect(await sent(SCHEDULE, [thread, "See you tomorrow ", at, key], user)).toEqual(first);
      expect(await call(SCHEDULE, [thread, "See you tomorrow", later, key], user)).toMatchObject(MISMATCH);
      expect(await call(SCHEDULE, [thread, "Other words", at, key], user)).toMatchObject(MISMATCH);
      expect(await traces()).toEqual(after);
      // Cancelled since: the answer says so, and nothing is planned again.
      await c.query("update public.member_scheduled_messages set status = 'cancelled' where id = $1", [first.id]);
      expect(await sent(SCHEDULE, [thread, "See you tomorrow", at, key], user)).toEqual({ id: first.id, status: "cancelled" });
    }
  });

  // #15944 (20261221067050): a conversation belongs to one union. While its
  // member has another union open, that union's Steward covers the member, and
  // still gets the answer an unknown conversation gets, with a key as without.
  it("refuses a Steward of another union, whatever the member has open, and lets each union's own Steward answer", async () => {
    // The member starts each conversation themselves: the database stamps it with the union they have open.
    const startHere = async (words) => (await sent(START, [words, randomUUID()], w.member)).conversationId;
    const first = await startHere("Private words in the first union");
    const other = { org: randomUUID(), chapter: `${w.chapter}-other`, steward: { id: randomUUID(), session: randomUUID() } };
    await c.query("insert into public.organizations(id,slug,name,kind) values ($1,$2,'Fictional second union','union')", [other.org, other.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98452)", [other.chapter, other.org]);
    await c.query("insert into auth.users(id,email) values ($1,$2)", [other.steward.id, `${other.steward.id}@example.invalid`]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), other.steward.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [other.steward.session, other.steward.id]);
    for (const user of [other.steward.id, w.member.id]) {
      await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [other.org, user]);
      await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user, other.chapter]);
      // The member has the second union open from here on.
      await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, other.chapter]);
    }
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [other.steward.id, other.chapter]);
    await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2)", [other.steward.id, other.chapter]);
    const second = await startHere("Private words in the second union");
    expect((await c.query("select organization_id from public.member_conversations where id = any($1::uuid[]) order by id = $2", [[first, second], second])).rows.map((row) => row.organization_id)).toEqual([w.org, other.org]);
    const at = (await c.query("select (now() + interval '1 day')::text as at")).rows[0].at;
    const key = randomUUID();
    const answer = await sent(REPLY, [first, "Private answer", key], w.steward);
    const before = await traces();
    const unknown = randomUUID();
    for (const [text, rest] of [[REPLY, ["Private answer", key]], [REPLY, ["Private answer", randomUUID()]],
      [STEWARD_SHARE, [w.document, null, randomUUID()]], [SCHEDULE, ["Private answer", at, randomUUID()]]]) {
      const refused = await call(text, [first, ...rest], other.steward);
      expect(refused, text).toMatchObject({ ok: false, code: "22023" });
      expect(await call(text, [unknown, ...rest], other.steward), text).toEqual(refused);
    }
    expect(await traces()).toEqual(before);
    // The first union's Steward still answers there, and the same key still finds the first answer.
    expect(await sent(REPLY, [first, "Private answer", key], w.steward)).toEqual(answer);
    expect(await call(REPLY, [second, "Private answer", randomUUID()], w.steward)).toMatchObject({ ok: false, code: "22023" });
    // The refusals above are about the conversation: in their own union the other Steward answers.
    await sent(REPLY, [second, "Another answer", randomUUID()], other.steward);
  });

  it("returns the first scheduled message on retry even after it is moved or reworded", async () => {
    const thread = await conversation(w.steward.id);
    const firstAt = (await c.query("select (date_trunc('second', now()) + interval '1 day')::text as at")).rows[0].at;
    const movedAt = (await c.query("select (date_trunc('second', now()) + interval '2 days')::text as at")).rows[0].at;
    const key = randomUUID();
    const first = await sent(SCHEDULE, [thread, "Meet at noon", firstAt, key], w.member);
    // The member moves and rewords the pending scheduled message before the lost answer is retried.
    await sent("select public.update_scheduled_member_message($1,$2,$3::timestamptz) as r", [first.id, "Meet at two instead", movedAt], w.member);
    // Retrying the original keyed request matches what was first sent and returns the existing id and status.
    expect(await sent(SCHEDULE, [thread, "  Meet at noon  ", firstAt, key], w.member)).toEqual({ id: first.id, status: "pending" });
    expect((await c.query("select body, scheduled_for = $2::timestamptz as moved from public.member_scheduled_messages where conversation_id = $1", [thread, movedAt])).rows)
      .toEqual([{ body: "Meet at two instead", moved: true }]);
    // Reusing the key for different words or a different time (including the edited values) is still refused.
    expect(await call(SCHEDULE, [thread, "Meet at two instead", movedAt, key], w.member))
      .toMatchObject({ ok: false, code: "22023", message: "message retry does not match the original send" });
    expect(await call(SCHEDULE, [thread, "Another message", firstAt, key], w.member))
      .toMatchObject({ ok: false, code: "22023", message: "message retry does not match the original send" });
    // After dispatch and an edit to the delivered message, retrying the original keyed schedule still returns the first id and status.
    await c.query("update public.member_scheduled_messages set scheduled_for = now() - interval '1 minute' where id = $1", [first.id]);
    await c.query("select private.dispatch_due_member_messaging(500)");
    const [{ sent_message_id: deliveredId }] = (await c.query("select sent_message_id from public.member_scheduled_messages where id = $1", [first.id])).rows;
    await sent("select public.edit_member_message($1,$2) as r", [deliveredId, "Edited after delivery"], w.member);
    expect(await sent(SCHEDULE, [thread, "Meet at noon", firstAt, key], w.member)).toEqual({ id: first.id, status: "sent" });
  });

  it("clears send_operation_digest across every redaction path and still returns the existing row on retry (#16346)", async () => {
    const thread = await conversation(w.steward.id);
    const futureAt = (await c.query("select (date_trunc('second', now()) + interval '1 day')::text as at")).rows[0].at;
    const readRow = async (id) => (await c.query(
      "select body, redacted_at is not null as redacted, send_operation_digest, sent_message_id, status from public.member_scheduled_messages where id = $1",
      [id],
    )).rows[0];
    const dispatchOne = async (id) => {
      await c.query("update public.member_scheduled_messages set scheduled_for = now() - interval '1 minute' where id = $1", [id]);
      await c.query("select private.dispatch_due_member_messaging(500)");
      return (await readRow(id)).sent_message_id;
    };

    // 1. Undelivered scheduled draft redacted via private.redact_member_scheduled_message_row.
    const draftKey = randomUUID();
    const draft = await sent(SCHEDULE, [thread, "Draft before retention", futureAt, draftKey], w.member);
    expect((await readRow(draft.id)).send_operation_digest).toMatch(/^[0-9a-f]{64}$/);
    expect((await c.query("select private.redact_member_scheduled_message_row($1) as r", [draft.id])).rows[0].r).toBe(true);
    expect(await readRow(draft.id)).toMatchObject({ body: "", redacted: true, send_operation_digest: null });
    expect(await sent(SCHEDULE, [thread, "Draft before retention", futureAt, draftKey], w.member)).toEqual({ id: draft.id, status: "pending" });
    expect(await count("public.member_scheduled_messages", "conversation_id = $1", [thread])).toBe(1);

    // 2. Delivered scheduled message removed by its author outside a learning period.
    const authorKey = randomUUID();
    const authorPlanned = await sent(SCHEDULE, [thread, "Author removes this", futureAt, authorKey], w.member);
    const authorDelivered = await dispatchOne(authorPlanned.id);
    expect((await readRow(authorPlanned.id)).send_operation_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await sent("select public.redact_member_message($1::uuid) as r", [authorDelivered], w.member)).toMatchObject({ redacted: true });
    expect(await readRow(authorPlanned.id)).toMatchObject({ body: "", redacted: true, send_operation_digest: null });
    expect(await sent(SCHEDULE, [thread, "Author removes this", futureAt, authorKey], w.member)).toEqual({ id: authorPlanned.id, status: "sent" });
    expect(await count("public.member_scheduled_messages", "conversation_id = $1", [thread])).toBe(2);

    // 3. Delivered scheduled message redacted through private.redact_member_message_row (staff / retention / account closure).
    const staffKey = randomUUID();
    const staffPlanned = await sent(SCHEDULE, [thread, "Staff or retention removes this", futureAt, staffKey], w.member);
    const staffDelivered = await dispatchOne(staffPlanned.id);
    expect((await readRow(staffPlanned.id)).send_operation_digest).toMatch(/^[0-9a-f]{64}$/);
    expect((await c.query("select private.redact_member_message_row($1, 'staff_removed', null) as r", [staffDelivered])).rows[0].r).toBe(true);
    expect(await readRow(staffPlanned.id)).toMatchObject({ body: "", redacted: true, send_operation_digest: null });
    expect(await sent(SCHEDULE, [thread, "Staff or retention removes this", futureAt, staffKey], w.member)).toEqual({ id: staffPlanned.id, status: "sent" });
    expect(await count("public.member_scheduled_messages", "conversation_id = $1", [thread])).toBe(3);

    // 4. Delivered scheduled message removed by its author during a learning period (held removal).
    await releaseLearningPeriodHold(c);
    await sent("select public.start_organization_learning_period() as r", [], w.admin);
    const holdKey = randomUUID();
    const holdPlanned = await sent(SCHEDULE, [thread, "Held in learning period", futureAt, holdKey], w.member);
    const holdDelivered = await dispatchOne(holdPlanned.id);
    expect((await readRow(holdPlanned.id)).send_operation_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await sent("select public.redact_member_message($1::uuid) as r", [holdDelivered], w.member)).toMatchObject({ redacted: false, held: true });
    expect(await readRow(holdPlanned.id)).toMatchObject({ body: "", redacted: true, send_operation_digest: null });
    expect(await sent(SCHEDULE, [thread, "Held in learning period", futureAt, holdKey], w.member)).toEqual({ id: holdPlanned.id, status: "sent" });
    expect(await count("public.member_scheduled_messages", "conversation_id = $1", [thread])).toBe(4);

    // 5. A row already redacted before this migration (stale digest beside redacted_at) is also cleared when finalized.
    await c.query("update public.member_scheduled_messages set send_operation_digest = repeat('a', 64) where id = $1", [holdPlanned.id]);
    const originalRedactedAt = (await c.query("select redacted_at::text as at from public.member_scheduled_messages where id = $1", [holdPlanned.id])).rows[0].at;
    expect((await c.query("select private.redact_member_message_row($1, 'sender_removed', $2) as r", [holdDelivered, w.member.id])).rows[0].r).toBe(true);
    expect((await c.query("select send_operation_digest, redacted_at::text as at from public.member_scheduled_messages where id = $1", [holdPlanned.id])).rows[0])
      .toEqual({ send_operation_digest: null, at: originalRedactedAt });
  });

  it("checks access before the key, and needs a key", async () => {
    const thread = await conversation(w.steward.id);
    const key = randomUUID();
    await sent(MEMBER_SEND, [thread, "Private words", key], w.member);
    const replyKey = randomUUID();
    await sent(REPLY, [thread, "Private answer", replyKey], w.steward);
    const at = (await c.query("select (now() + interval '1 day')::text as at")).rows[0].at;
    const unknown = randomUUID();
    // A stranger holding the key gets the answer an unknown conversation gets.
    for (const [text, rest] of [[MEMBER_SEND, ["Private words", key]], [REPLY, ["Private answer", replyKey]], [MEMBER_SHARE, [w.document, null, key]],
      [STEWARD_SHARE, [w.document, null, replyKey]], [SCHEDULE, ["Private words", at, key]]]) {
      const refused = await call(text, [thread, ...rest], w.stranger);
      expect(refused.ok, text).toBe(false);
      expect(await call(text, [unknown, ...rest], w.stranger), text).toEqual(refused);
    }
    // A missing key is refused once the caller is in: the steward still holds the role here.
    for (const [text, values, who] of [[MEMBER_SEND, [thread, "x"], w.member], [START, ["x"], w.member], [START_WITH, [w.steward.id, "x"], w.member],
      [MEMBER_SHARE, [thread, w.document, "x"], w.member], [REPLY, [thread, "x"], w.steward], [STEWARD_SHARE, [thread, w.document, "x"], w.steward],
      [SCHEDULE, [thread, "x", at], w.member]]) {
      expect(await call(text, [...values, null], who), text).toMatchObject({ ok: false, code: "22023", message: "a message key is required" });
    }
    // A steward whose role ended is refused under the key of their own reply.
    await sent("select public.set_member_access_role($1,$2,'steward',false,null,null) as r", [w.steward.id, w.chapter], w.admin);
    expect(await call(REPLY, [thread, "Private answer", replyKey], w.steward)).toMatchObject({ ok: false, code: "42501" });
  });
});

// Two sessions need committed rows, so this fictional member and the
// conversation are committed and removed afterwards.
live("one key sent from two sessions at once (#15782)", () => {
  const member = { id: randomUUID(), session: randomUUID() };
  const steward = randomUUID();
  const thread = randomUUID();
  let admin, first, second;

  beforeAll(async () => {
    admin = await connect("message-key-race-admin");
    first = await connect("message-key-race-first");
    second = await connect("message-key-race-second");
    await admin.query("begin");
    for (const id of [member.id, steward]) await admin.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@race.invalid`]);
    await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [member.session, member.id]);
    await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), member.id]);
    await admin.query("insert into public.member_conversations(id,user_id,title,steward_user_id) values ($1,$2,'Fictional race',$3)", [thread, member.id, steward]);
    await admin.query("commit");
  }, 60_000);

  afterAll(async () => {
    for (const client of [first, second]) {
      await client?.query("rollback").catch(() => {});
      await client?.end();
    }
    await admin?.query("rollback").catch(() => {});
    if (admin) await admin.query("delete from auth.users where id = any($1::uuid[])", [[member.id, steward]]);
    await admin?.end();
  }, 60_000);

  it("stores it once, and gives both the same answer", async () => {
    const key = randomUUID();
    for (const client of [first, second]) {
      await client.query("begin");
      await client.query("set local statement_timeout = '20s'");
      await client.query("select set_config('request.jwt.claims', $1, true)", [claimsOf(member)]);
      await client.query("set local role authenticated");
    }
    const send = (client) => client.query(MEMBER_SEND, [thread, "Sent twice", key]).then(({ rows }) => rows[0].r);
    const answer = await send(first);
    const waiting = send(second);
    let held = false;
    for (let attempt = 0; attempt < 100 && !held; attempt += 1) {
      held = (await admin.query("select wait_event_type = 'Lock' as held from pg_stat_activity where pid = $1", [second.processID])).rows[0]?.held === true;
      if (!held) await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    expect(held, "the second send waits for the first").toBe(true);
    await first.query("commit");
    expect(await waiting).toEqual(answer);
    await second.query("commit");
    const { rows } = await admin.query("select id from public.member_messages where conversation_id = $1", [thread]);
    expect(rows).toEqual([{ id: answer.messageId }]);
  }, 60_000);
});
