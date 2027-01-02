// @vitest-environment node
//
// BUG-UG-NOBODY-IS-TOLD-OF-A-MESSAGE-BETWEEN-A-MEMBER-AND-A-STEWARD-20261224
// (#16000). A message between a member and a Steward sends one notice with
// fixed words: to the member, or to the one group on the Steward side that may
// open that conversation now. Two fictional tenants; everything is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = "20261221067094_member_steward_message_notices";
const TO_MEMBER = { kind: "messages", copy_key: "steward.message", title: "New message from your committee member", body: "Open Messages to read it." };
const TO_STEWARD = { kind: "messages", copy_key: "member.message", title: "New message from a worker", body: "Open Messages to read it." };

describe("notices of messages between a member and a Steward (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));
  const trigger = stripComments(fnBody(sql, "private.member_message_notify_after_insert()"));

  it("reads no words and no name, and cannot stop a message", () => {
    expect(trigger).not.toMatch(/new\.body|full_name|member_peer_profile_label|lesson_id/);
    expect(trigger).toMatch(/exception\s+when query_canceled then[\s\S]*when others then/);
  });

  it("leaves the dispatcher the words it has for private messages", () => {
    expect(sql).toContain("'source', case when n.peer_conversation_id is not null or n.member_conversation_id is not null then 'peer' end,");
    expect(sql).not.toMatch(/grant (update|insert|all)[^;]*member_notifications/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("notices of messages between a member and a Steward on a disposable database", () => {
  let client;
  let t;

  async function person(organization, chapter, role = null) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}')", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function as(userId, statement, args = [], aal = "aal2") {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,$3,now(),now())", [session, userId, aal]);
    await client.query("savepoint cell");
    let result;
    try {
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal, session_id: session })]);
      await client.query("set local role authenticated");
      const { rows } = await client.query(statement, args);
      result = { ok: true, value: rows[0]?.v ?? null, rows };
      await client.query("reset role");
      await client.query("release savepoint cell");
    } catch (error) {
      await client.query("rollback to savepoint cell");
      result = { ok: false, code: error.code || "", detail: error.detail || "", message: error.message || "" };
    }
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
    return result;
  }
  const owner = async (statement, args = []) => (await client.query(statement, args)).rows;
  const does = async (userId, sql, args) => {
    const result = await as(userId, sql, args);
    expect(result.ok, result.message).toBe(true);
    return result.value;
  };
  const general = (member, body) => does(member, "select public.start_member_conversation($1) as v", [body]);
  const addressed = (member, steward, body) => does(member, "select public.start_member_steward_conversation($1,$2) as v", [steward, body]);
  const memberSays = (member, conversation, body) => does(member, "select public.send_member_message($1,$2) as v", [conversation, body]);
  const stewardSays = (steward, conversation, body) => does(steward, "select public.send_steward_reply($1,$2) as v", [conversation, body]);
  // Every notice about a conversation, by who has it.
  const notices = (user) => owner("select kind, copy_key, title, body, member_conversation_id, organization_id from public.member_notifications where user_id=$1 and member_conversation_id is not null order by created_at, id", [user]);
  const heard = async (conversation) => (await owner("select distinct user_id from public.member_notifications where member_conversation_id=$1 and copy_key='member.message'", [conversation])).map((row) => row.user_id).sort();
  // Everything of one test happens at one moment, so time is moved by hand.
  async function later(conversationId, interval) {
    await client.query("update public.member_notifications set created_at=created_at-$2::interval where member_conversation_id=$1", [conversationId, interval]);
    await client.query("update public.member_messages set created_at=created_at-$2::interval where conversation_id=$1", [conversationId, interval]);
  }
  async function openCase(member, steward) {
    const id = randomUUID();
    await client.query(
      "insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,steward_user_id,coordinator_user_id) values($1,$2,$3,'Proof case','other',$4,$5,$6,$7)",
      [id, member, `GR-${id.slice(0, 8)}`, t.orgA, t.main, steward, t.coordinator]);
    return id;
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "steward-message-notice-proof" });
    await client.connect();
  });
  afterAll(async () => { await client?.end(); });

  beforeEach(async () => {
    await client.query("begin");
    await client.query("set local statement_timeout = '30s'");
    t = { orgA: randomUUID(), orgB: randomUUID() };
    t.main = `smn-main-${t.orgA}`; t.east = `smn-east-${t.orgA}`; t.other = `smn-other-${t.orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$2),($3,$4,$4)", [t.orgA, `smn-${t.orgA}`, t.orgB, `smn-${t.orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Main Floor',$1,'proof',$4,9981), ($2,'East Dock',$2,'proof',$4,9982), ($3,'Depot',$3,'proof',$5,9983)`,
      [t.main, t.east, t.other, t.orgA, t.orgB]);
    t.member = await person(t.orgA, t.main);
    t.quiet = await person(t.orgA, t.main);
    t.steward = await person(t.orgA, t.main, "steward");
    t.covering = await person(t.orgA, t.main, "steward");
    t.east_steward = await person(t.orgA, t.east, "steward");
    t.foreign_steward = await person(t.orgB, t.other, "steward");
    t.coordinator = await person(t.orgA, t.main, "coordinator");
    t.admin = await person(t.orgA, t.main, "admin");
    t.unitA = randomUUID();
    await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Proof unit A')", [t.unitA, t.orgA, t.main]);
    for (const id of [t.member, t.quiet]) await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [t.unitA, t.main, id]);
    for (const id of [t.steward, t.covering]) await scopeFixtureSteward(client, id, t.main, t.unitA);
    await scopeFixtureSteward(client, t.east_steward, t.east);
    await scopeFixtureSteward(client, t.foreign_steward, t.other);
    t.unitB = randomUUID();
    await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,'Proof unit B')", [t.unitB, t.orgA, t.main]);
    t.elsewhere = await person(t.orgA, t.main, "steward");
    await scopeFixtureSteward(client, t.elsewhere, t.main, t.unitB);
    await client.query("update private.notification_controls set outbound_enabled = true where id");
  }, 60000);
  afterEach(async () => { await client.query("rollback"); });

  it("tells the member once that their Steward wrote, until they open the conversation", async () => {
    const { conversationId } = await general(t.member, "Private question 41");
    await later(conversationId, "1 hour");
    await stewardSays(t.steward, conversationId, "Private answer 42");
    expect(await notices(t.member)).toEqual([{ ...TO_MEMBER, member_conversation_id: conversationId, organization_id: t.orgA }]);
    await later(conversationId, "1 hour");
    await stewardSays(t.steward, conversationId, "Private answer 43");
    expect(await notices(t.member)).toHaveLength(1);
    await as(t.member, "update public.member_messages set read_at=now() where conversation_id=$1 and sender_kind='steward' and read_at is null", [conversationId]);
    await later(conversationId, "1 hour");
    await stewardSays(t.steward, conversationId, "Private answer 44");
    expect(await notices(t.member)).toHaveLength(2);
    expect(await notices(t.steward)).toHaveLength(1);
    const all = JSON.stringify(await owner("select * from public.member_notifications where member_conversation_id=$1", [conversationId]));
    expect(all).not.toMatch(/Private|Proof [0-9a-f]/);
  });

  it("tells it in Spanish to somebody who reads Spanish", async () => {
    await client.query("update public.member_profiles set language='es' where id=any($1)", [[t.member, t.steward]]);
    const { conversationId } = await addressed(t.member, t.steward, "Hola");
    await stewardSays(t.steward, conversationId, "Hola");
    expect(await notices(t.member)).toMatchObject([{ title: "Nuevo mensaje de tu miembro del comité", body: "Abre Mensajes para leerlo." }]);
    expect(await notices(t.steward)).toMatchObject([{ title: "Nuevo mensaje de un trabajador", body: "Abre Mensajes para leerlo." }]);
  });

  it("tells only the Steward a conversation is addressed to", async () => {
    await openCase(t.member, t.covering);
    const { conversationId } = await addressed(t.member, t.steward, "For you");
    expect(await heard(conversationId)).toEqual([t.steward]);
    expect(await notices(t.steward)).toEqual([{ ...TO_STEWARD, member_conversation_id: conversationId, organization_id: t.orgA }]);
    expect(await notices(t.member)).toEqual([]);
  });

  it("tells the Steward of the member's open case when it is addressed to nobody", async () => {
    const closed = await openCase(t.member, t.steward);
    await client.query("update public.member_cases set status='resolved' where id=$1", [closed]);
    await openCase(t.member, t.covering);
    expect(await heard((await general(t.member, "For whoever")).conversationId)).toEqual([t.covering]);
  });

  it("tells the Stewards of the member's unit when there is no case, and nobody of another unit, chapter or union", async () => {
    expect(await heard((await general(t.member, "For whoever")).conversationId)).toEqual([t.steward, t.covering].sort());
  });

  it("goes on to the next group when the person of the first one can no longer open it", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "For you");
    await client.query("delete from public.member_notifications where member_conversation_id=$1", [conversationId]);
    await client.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [t.steward]);
    // Another Steward reads an addressed conversation only with the member's case.
    await openCase(t.member, t.covering);
    await memberSays(t.member, conversationId, "Still for you");
    expect(await heard(conversationId)).toEqual([t.covering]);
  });

  it("tells whoever covers for a Steward who is away too", async () => {
    await openCase(t.member, t.steward);
    await client.query("insert into private.steward_away_periods(organization_id,chapter_id,steward_id,cover_id,starts_at,ends_at,status) values ($1,$2,$3,$4,now()-interval '1 hour',now()+interval '1 day','accepted')", [t.orgA, t.main, t.steward, t.covering]);
    expect(await heard((await general(t.member, "For whoever")).conversationId)).toEqual([t.steward, t.covering].sort());
  });

  it("gives a Steward one unread notice, and the next once it is read, answered or four hours old", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "One");
    const count = async () => (await notices(t.steward)).length;
    await later(conversationId, "1 hour");
    await memberSays(t.member, conversationId, "Two");
    expect(await count()).toBe(1);
    await client.query("update public.member_notifications set read_at=now() where user_id=$1", [t.steward]);
    await memberSays(t.member, conversationId, "Three");
    expect(await count()).toBe(2);
    await later(conversationId, "1 hour");
    await stewardSays(t.steward, conversationId, "An answer");
    await memberSays(t.member, conversationId, "Four");
    expect(await count()).toBe(3);
    await later(conversationId, "4 hours");
    await memberSays(t.member, conversationId, "Five");
    expect(await count()).toBe(4);
    // Another conversation of the same Steward has its own.
    await addressed(t.quiet, t.steward, "Me too");
    expect(await count()).toBe(5);
  });

  it("tells a Steward who only reads in Messages again after four hours, and only when the member has written", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "One");
    const count = async () => (await notices(t.steward)).length;
    // Reading there leaves no mark: the thread opens and nothing changes.
    expect((await as(t.steward, "select id from public.list_steward_thread_messages($1)", [conversationId])).rows).toHaveLength(1);
    expect(await owner("select id from public.member_notifications where user_id=$1 and read_at is not null", [t.steward])).toEqual([]);
    await later(conversationId, "3 hours 59 minutes");
    await memberSays(t.member, conversationId, "Two, one minute early");
    expect(await count()).toBe(1);
    await later(conversationId, "1 minute");
    await memberSays(t.member, conversationId, "Three, on the hour");
    expect(await count()).toBe(2);
    // Four hours start again with the last notice.
    await later(conversationId, "3 hours 59 minutes");
    await memberSays(t.member, conversationId, "Four");
    expect(await count()).toBe(2);
    // Time alone sends nothing.
    await later(conversationId, "3 days");
    expect(await count()).toBe(2);
  });

  it("gives one notice for ten messages within an hour", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "Message 1");
    for (let n = 2; n <= 10; n += 1) {
      await later(conversationId, "6 minutes");
      await memberSays(t.member, conversationId, `Message ${n}`);
    }
    expect(await notices(t.steward)).toHaveLength(1);
  });

  it.each(["the role ended", "the Steward moved to another union"])("sends nothing more to a Steward who lost the conversation: %s", async (how) => {
    const { conversationId } = await general(t.member, "One");
    expect(await heard(conversationId)).toEqual([t.steward, t.covering].sort());
    if (how === "the role ended") {
      await client.query("delete from public.member_role_chapters where user_id=$1", [t.steward]);
      await client.query("delete from public.member_roles where user_id=$1", [t.steward]);
    } else {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [t.orgB, t.steward]);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [t.steward, t.other]);
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [t.steward, t.other]);
    }
    await later(conversationId, "5 hours");
    await memberSays(t.member, conversationId, "Two");
    expect(await notices(t.steward)).toHaveLength(1);
    expect(await notices(t.covering)).toHaveLength(2);
  });

  it("counts for each of two Stewards who may both read it", async () => {
    const { conversationId } = await general(t.member, "One");
    const counts = async () => [(await notices(t.steward)).length, (await notices(t.covering)).length];
    expect(await counts()).toEqual([1, 1]);
    await later(conversationId, "1 hour");
    await stewardSays(t.steward, conversationId, "I have it");
    await memberSays(t.member, conversationId, "Two");
    // Only the one who answered hears of the next message at once.
    expect(await counts()).toEqual([2, 1]);
    await later(conversationId, "3 hours");
    await memberSays(t.member, conversationId, "Three");
    expect(await counts()).toEqual([2, 2]);
    await later(conversationId, "1 hour");
    await memberSays(t.member, conversationId, "Four");
    expect(await counts()).toEqual([3, 2]);
  });

  it("stays inside the conversation's union for somebody who belongs to two", async () => {
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [t.orgB, t.member]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [t.member, t.other]);
    const here = await general(t.member, "Here");
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [t.member, t.other]);
    const there = await general(t.member, "There");
    expect(await heard(here.conversationId)).toEqual([t.steward, t.covering].sort());
    expect(await heard(there.conversationId)).toEqual([t.foreign_steward]);
    // The first union's conversation goes on while the second one is open.
    await client.query("delete from public.member_notifications where member_conversation_id=$1", [here.conversationId]);
    await client.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values ($1,$2,'member','Proof','Again')", [here.conversationId, t.member]);
    expect(await heard(here.conversationId)).not.toContain(t.foreign_steward);
    expect((await notices(t.member)).map((row) => row.organization_id)).not.toContain(t.orgB);
  });

  it("goes out by push and email without words or names, and not at all outside the app when messages are switched off", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "Private 51");
    await stewardSays(t.steward, conversationId, "Private 52");
    await client.query("set local role service_role");
    const claimed = (await client.query("select public.claim_notification_deliveries('email', 500) as v")).rows[0].v;
    await client.query("reset role");
    const own = (await owner("select d.id::text from public.member_notification_deliveries d join public.member_notifications n on n.id=d.notification_id where n.member_conversation_id=$1 and d.channel='email'", [conversationId])).map((row) => row.id);
    expect(own).toHaveLength(2);
    const mine = claimed.filter((row) => own.includes(row.deliveryId));
    expect(mine).toHaveLength(2);
    for (const row of mine) expect(row).toMatchObject({ kind: "messages", source: "peer", copyKey: null });
    expect(JSON.stringify(mine)).not.toMatch(/Private 5|New message from/);
    await client.query("update public.member_profiles set notification_prefs=coalesce(notification_prefs,'{}'::jsonb)||'{\"messages\":false}'::jsonb where id=$1", [t.quiet]);
    const quiet = (await addressed(t.quiet, t.steward, "Hello")).conversationId;
    await stewardSays(t.steward, quiet, "Hello");
    expect(await notices(t.quiet)).toHaveLength(1);
    expect(await owner("select d.id from public.member_notification_deliveries d where d.user_id=$1", [t.quiet])).toEqual([]);
  });

  it("stores the message when the notice cannot be written", async () => {
    await client.query("alter table public.member_notifications add constraint proof_refuses check (copy_key is distinct from 'member.message') not valid");
    const { conversationId } = await addressed(t.member, t.steward, "Stored all the same");
    expect(await notices(t.steward)).toEqual([]);
    expect(await owner("select body from public.member_messages where conversation_id=$1", [conversationId])).toEqual([{ body: "Stored all the same" }]);
  });

  it("writes it down for the organization when nobody can open the conversation", async () => {
    const { conversationId } = await addressed(t.member, t.steward, "Is anybody there");
    await client.query("delete from public.member_notifications where member_conversation_id=$1", [conversationId]);
    await client.query("update auth.users set banned_until=now()+interval '1 day' where id=any($1)", [[t.steward, t.covering, t.elsewhere, t.east_steward]]);
    const { messageId: id } = await memberSays(t.member, conversationId, "Hello?");
    expect(await heard(conversationId)).toEqual([]);
    expect(await owner("select organization_id, event_type, metadata->>'outcome' as outcome from public.organization_audit_ledger where entity_id=$1 and domain='messages'", [id]))
      .toEqual([{ organization_id: t.orgA, event_type: "message.no_steward_reader", outcome: "no_reader" }]);
  });
});
