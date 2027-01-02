// @vitest-environment node
//
// #16428 (UX-UNIONGROUND-PHONE-CHANNEL-POST-REMOVAL-FOLLOW-UPS-20261225),
// *_channel_replies_carry_their_author.sql: public.get_member_message_replies
// gives the account that wrote a channel post and each reply, so the phones can
// say why a person cannot remove their own staff reply. Private conversations
// answer as before.
//
// Offline: the undo carries Main's definition, and the file adds two keys to one
// body and nothing else. Live (disposable loopback only): who gets which author,
// who is refused, and undo and second apply.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, laterMigrationsNaming, loadMigrationSql, stripComments } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const STEM = "channel_replies_carry_their_author";
const BEFORE = "channel_posts_removed_reported_and_posting_rules";
const NAME = "public.get_member_message_replies";
const MIGRATION = loadMigrationSql(STEM);
const ROLLBACK = readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8");
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");

describe("channel replies carry their author (offline)", () => {
  it("adds the author to a channel post and to its replies, and changes nothing else in the body", () => {
    expect(fnBody(ROLLBACK, NAME)).toBe(fnBody(loadMigrationSql(BEFORE), NAME));
    expect(fnBody(MIGRATION, NAME).match(/, 'author_id', p\.author_id\)/g)).toHaveLength(2);
    expect(fnBody(MIGRATION, NAME).replaceAll(", 'author_id', p.author_id)", ")")).toBe(fnBody(ROLLBACK, NAME));
  });

  it("replaces one body and nothing else, in both directions", () => {
    for (const sql of [MIGRATION, ROLLBACK].map(stripComments)) {
      expect(sql.match(/create or replace function/gi)).toHaveLength(1);
      expect(sql).not.toMatch(/\b(?:alter (?:table|function)|create (?:table|policy|trigger|constraint trigger|index|unique index)|drop |grant |revoke |comment on)/i);
      expect(sql).toContain("set local lock_timeout = '5s';");
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await client.connect();
  return client;
};

live("the file for the author of a channel reply", () => {
  let db;
  beforeAll(async () => { db = await connect("channel-reply-author-undo-proof"); await db.query("begin"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("comes off and goes on again: the undo and a second apply leave the schema as it was", async () => {
    if (laterMigrationsNaming(findMigrationName(STEM), [NAME]).some((entry) => entry.hits.length)) {
      await expect(db.query(inTransaction(ROLLBACK))).rejects.toMatchObject({ code: "55000" });
      return;
    }
    const after = await schemaDigest(db);
    await db.query(inTransaction(ROLLBACK));
    const undone = await schemaDigest(db);
    expect(Object.keys(after).filter((kind) => undone[kind] !== after[kind])).toEqual(["functions"]);
    await db.query(inTransaction(MIGRATION));
    expect(await schemaDigest(db)).toEqual(after);
  }, 60000);
});

live("who wrote a channel reply", () => {
  let db;
  const org = randomUUID(), other = randomUUID();
  const cedar = `reply-cedar-${org}`, maple = `reply-maple-${org}`;
  const users = {}, spaces = {}, threads = {};
  const PAGE = `${NAME}($1,$2,$3)`;
  // What an installed phone app and the live website read today.
  const CHANNEL_KEYS = ["author_name", "body", "created_at", "id", "parent_id", "removed_at"];
  const PRIVATE_KEYS = ["author_name", "body", "created_at", "edited_at", "id", "parent_id", "redacted_at", "redaction_reason"];

  async function person(name, home, chapter, role) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home, user.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, chapter, `Fictional ${name}`]);
    if (role) {
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user.id, role, chapter]);
    }
  }
  // Runs one statement as a signed-in person; the error, if any, is the answer.
  async function as(name, sql, args = []) {
    const claims = (user) => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal: "aal2" }) : "{}"]);
    await db.query("savepoint acting");
    try {
      await claims(users[name]);
      await db.query("set local role authenticated");
      const { rows } = await db.query(sql, args);
      await db.query("reset role"); await claims(null);
      await db.query("release savepoint acting");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint acting"); await db.query("release savepoint acting");
      return { code: error.code, message: error.message };
    }
  }
  const value = async (...args) => { const rows = await as(...args); return Array.isArray(rows) ? Object.values(rows[0])[0] : rows; };
  const post = async (name, thread, parent = null) => {
    const id = await value(name, "insert into public.chapter_thread_posts(thread_id,body,parent_post_id) values($1,$2,$3) returning id", [thread, `Fictional words of ${name}`, parent]);
    expect(id, JSON.stringify(id)).toEqual(expect.any(String));
    return id;
  };
  const replies = (name, root, space = spaces.general) => value(name, `select ${PAGE}`, ["channel", root, space]);

  beforeAll(async () => {
    db = await connect("channel-reply-author-proof"); await db.query("begin");
    for (const [id, name] of [[org, "Fictional Cedar Union"], [other, "Fictional Maple Union"]]) await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, name]);
    for (const [chapter, home, index] of [[cedar, org, 9941], [maple, other, 9942]]) await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,$3)", [chapter, home, index]);
    await db.query(OPEN_STEWARD_READING_SQL, [[org]]);
    await person("steward", org, cedar, "steward");
    for (const name of ["author", "reader"]) await person(name, org, cedar);
    await person("outsider", other, maple);
    for (const [name, visibility] of [["general", "chapter"], ["quiet", "private"], ["staffroom", "staff"]]) {
      spaces[name] = await value("steward", "insert into public.chapter_spaces(name,visibility) values($1,$2) returning id", [`Fictional ${name}`, visibility]);
      threads[name] = await value("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,$2,'topic') returning id", [spaces[name], `Fictional topic in ${name}`]);
    }
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("is given with the post and each reply, the same account the reader may read on the row itself", async () => {
    const root = await post("author", threads.general), staff = await post("steward", threads.general, root), own = await post("reader", threads.general, root);
    const page = await replies("reader", root);
    expect(page).toMatchObject({ count: 2, hasMore: false, parent: { id: root, author_id: users.author.id } });
    expect(Object.fromEntries(page.replies.map((row) => [row.id, row.author_id]))).toEqual({ [staff]: users.steward.id, [own]: users.reader.id });
    const direct = await as("reader", "select id,author_id,author_name from public.chapter_thread_posts where id=any($1)", [[root, staff, own]]);
    for (const row of [page.parent, ...page.replies]) expect(direct).toContainEqual({ id: row.id, author_id: row.author_id, author_name: row.author_name });
    // Older clients: every key they know is there, under its name.
    for (const row of [page.parent, ...page.replies]) expect(Object.keys(row).sort()).toEqual(["author_id", ...CHANNEL_KEYS]);
    // The website's Threads page reads the same answer.
    const threadsPage = await value("reader", "select public.get_my_reply_thread_page($1,$2)", [root, spaces.general]);
    expect(threadsPage.parent).toEqual({ ...page.parent, body_es: null });
    expect(threadsPage.replies).toEqual(page.replies.map((row) => ({ ...row, body_es: null })));
  });

  it("tells a Steward that a staff reply is their own, the one they cannot remove", async () => {
    const root = await post("author", threads.general), staff = await post("steward", threads.general, root);
    const [reply] = (await replies("steward", root)).replies;
    expect(reply).toMatchObject({ id: staff, author_id: users.steward.id });
    expect((await value("steward", "select public.get_chapter_post_rights($1::uuid[])", [[staff]]))[staff]).toMatchObject({ removeOwn: false });
  });

  it("stays on a removed reply, as on the row, without its words", async () => {
    const root = await post("author", threads.general), gone = await post("author", threads.general, root);
    expect(await value("author", "select public.remove_chapter_post($1)", [gone])).toMatchObject({ removed: true });
    const [reply] = (await replies("reader", root)).replies;
    expect(reply).toMatchObject({ id: gone, author_id: users.author.id, body: "This post was removed.", removed_at: expect.any(String) });
    expect(await as("reader", "select author_id from public.chapter_thread_posts where id=$1", [gone])).toEqual([{ author_id: users.author.id }]);
  });

  it("is empty once the account is deleted", async () => {
    const root = await post("author", threads.general), left = await post("author", threads.general, root);
    await db.query("delete from auth.users where id=$1", [users.author.id]);
    const page = await replies("reader", root);
    expect(page.parent).toMatchObject({ id: root, author_id: null });
    expect(page.replies).toMatchObject([{ id: left, author_id: null }]);
  });

  it("goes to nobody who cannot read the channel", async () => {
    const root = await post("steward", threads.general);
    const refused = { code: "42501", message: "message unavailable" };
    expect(await replies("outsider", root)).toMatchObject(refused);
    // A private channel and the staff channel, for a member of the same chapter.
    for (const name of ["quiet", "staffroom"]) {
      const hidden = await post("steward", threads[name]);
      expect(await replies("reader", hidden, spaces[name]), name).toMatchObject(refused);
      expect(await as("reader", "select author_id from public.chapter_thread_posts where id=$1", [hidden]), name).toEqual([]);
      expect(await replies("steward", hidden, spaces[name]), name).toMatchObject({ parent: { author_id: users.steward.id } });
    }
  });

  it("is not added to a private conversation, whose Steward answers under the desk's name", async () => {
    const conversation = randomUUID(), root = randomUUID(), answer = randomUUID();
    await db.query("insert into public.member_conversations(id,user_id,title) values($1,$2,'Fictional conversation')", [conversation, users.reader.id]);
    await db.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'member','Fictional reader','A question')", [root, conversation, users.reader.id]);
    await db.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body,parent_message_id) values($1,$2,$3,'member','Fictional reader','And another',$4)", [answer, conversation, users.reader.id, root]);
    const page = await value("reader", `select ${PAGE}`, ["private", root, conversation]);
    expect(page.replies.map((row) => row.id)).toEqual([answer]);
    for (const row of [page.parent, ...page.replies]) expect(Object.keys(row).sort()).toEqual(PRIVATE_KEYS);
  });
});
