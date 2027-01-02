// @vitest-environment node
//
// #16467: a channel post and a new topic sent again after a lost answer are
// stored once: the app names the row, and the helper both the website and the
// phones use answers a repeat with the first row. An insert that names no row,
// which installed apps send, is stored as before. A topic may not take a
// channel's id, and nobody names a channel's: the phones list both by id.
//
// Disposable database only: two sessions need committed rows, so the fictional
// organization is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { insertOnce } from "../src/lib/keyedInsert.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("a channel send names its row on a disposable database", () => {
  const ids = Object.fromEntries(["org", "farOrg", "staff", "other", "far", "space", "farSpace", "thread", "farThread"].map((key) => [key, randomUUID()]));
  const session = { staff: randomUUID(), other: randomUUID(), far: randomUUID() };
  const chapter = `channel-send-${ids.org}`;
  const farChapter = `channel-send-${ids.farOrg}`;
  const home = (who) => (who === "far" ? { org: ids.farOrg, chapter: farChapter } : { org: ids.org, chapter });
  const people = [ids.staff, ids.other, ids.far];
  let admin, first, second;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
    await client.connect();
    return client;
  };
  const start = async (client, who, table) => {
    await client.query("begin");
    await client.query("set local statement_timeout = '20s'");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: session[who] })]);
    await client.query("select set_config('request.path',$1,true)", [`/${table}`]);
    await client.query("set local role authenticated");
  };
  // One request, answered as PostgREST answers the apps' .single() and .maybeSingle().
  const request = async (client, who, table, sql, params) => {
    await start(client, who, table);
    const answer = await client.query(sql, params).then(({ rows }) => ({ data: rows[0] ?? null, error: null }), ({ code, message }) => ({ data: null, error: { code, message } }));
    await client.query(answer.error ? "rollback" : "commit");
    return answer;
  };
  const insertSql = (table, row) => {
    const columns = Object.keys(row);
    return [`insert into public.${table}(${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning *`, Object.values(row)];
  };
  const insert = (table, row, who = "staff", client = first) => (id) => request(client, who, table, ...insertSql(table, id ? { id, ...row } : row));
  const read = (table, who = "staff", client = first) => (id) => request(client, who, table, `select * from public.${table} where id = $1`, [id]);
  const author = { chapter_threads: "created_by", chapter_thread_posts: "author_id" };
  // As the website and the phones send it, with what the row must hold to be theirs.
  const send = (table, row, id, who = "staff", client = first) => insertOnce(id, insert(table, row, who, client), read(table, who, client),
    { ...Object.fromEntries(Object.entries(row).filter(([column]) => ["space_id", "title", "thread_id", "body"].includes(column))), [author[table]]: ids[who] });
  const later = () => admin.query("update private.repeated_writes set saved_at = saved_at - interval '10 seconds'");
  const left = async () => (await admin.query(`select jsonb_build_object(
    'channels', (select count(*) from public.chapter_spaces where chapter_id = $2),
    'topics', (select count(*) from public.chapter_threads where chapter_id = $2),
    'posts', (select count(*) from public.chapter_thread_posts where chapter_id = $2),
    'translations', (select count(*) from private.record_translations where source_table = 'public.chapter_thread_posts'),
    'notices', (select count(*) from public.member_notifications where user_id = any($1)),
    'practice', (select count(*) from private.learning_action_journal where actor_user_id = any($1))) v`, [people, chapter])).rows[0].v;

  const sends = () => [
    ["chapter_threads", { space_id: ids.space, title: "Same topic", kind: "topic" }],
    ["chapter_thread_posts", { thread_id: ids.thread, body: `Same words ${randomUUID()}`, body_es: "Las mismas palabras", mentioned_user_ids: [ids.other] }],
  ];

  beforeAll(async () => {
    admin = await connect("channel-send-admin");
    first = await connect("channel-send-first");
    second = await connect("channel-send-second");
    await admin.query("begin");
    for (const { org, chapter: name } of [home("staff"), home("far")]) {
      await admin.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [org, name]);
      await admin.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9794)", [name, org]);
    }
    for (const who of Object.keys(session)) {
      await admin.query("insert into auth.users(id,email) values($1,$2)", [ids[who], `${ids[who]}@channel-send.invalid`]);
      await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [home(who).org, ids[who]]);
      await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[who], home(who).chapter]);
      await admin.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [ids[who], home(who).chapter, `Fictional ${who}`]);
      await admin.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session[who], ids[who]]);
      await admin.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), ids[who]]);
    }
    for (const [who, space, thread] of [["staff", ids.space, ids.thread], ["far", ids.farSpace, ids.farThread]]) {
      const { org, chapter: name } = home(who);
      await admin.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'coordinator',$2)", [org, ids[who]]);
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids[who], name]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids[who], name]);
      // The channel and its topic take their chapter from the person signed in.
      await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids[who], role: "authenticated", aal: "aal2", session_id: session[who] })]);
      await admin.query("insert into public.chapter_spaces(id,name,visibility) values ($1,'Fictional channel','chapter')", [space]);
      await admin.query("insert into public.chapter_threads(id,space_id,title,kind) values ($1,$2,'One','topic')", [thread, space]);
    }
    await admin.query("commit");
  }, 60_000);

  afterAll(async () => {
    for (const client of [first, second]) { await client?.query("rollback").catch(() => {}); await client?.end(); }
    if (!admin) return;
    await admin.query("rollback").catch(() => {});
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const { rows } = await admin.query(`select c.table_schema s, c.table_name t, c.column_name k from information_schema.columns c
      join information_schema.tables b using (table_schema, table_name) where b.table_type = 'BASE TABLE'
        and c.table_schema in ('public','private') and c.column_name in ('organization_id','chapter_id','user_id') and c.data_type in ('uuid','text')`);
    // No trigger runs here, and a translation names its post only by table and id.
    await admin.query("delete from private.record_translations where source_table = 'public.chapter_thread_posts' and source_id in (select id::text from public.chapter_thread_posts where chapter_id = any($1))", [[chapter, farChapter]]);
    const values = { organization_id: [ids.org, ids.farOrg], chapter_id: [chapter, farChapter], user_id: people };
    for (const { s, t, k } of rows) await admin.query(`delete from "${s}"."${t}" where "${k}"::text = any($1)`, [values[k]]);
    await admin.query("delete from public.member_profiles where id = any($1)", [people]);
    await admin.query("delete from public.chapters where id = any($1)", [[chapter, farChapter]]);
    await admin.query("delete from public.organizations where id = any($1)", [[ids.org, ids.farOrg]]);
    await admin.query("commit");
    await admin.query("delete from auth.users where id = any($1)", [people]);
    await admin.end();
  }, 60_000);

  beforeEach(async () => {
    for (const client of [first, second, admin]) await client.query("rollback");
  });

  it.each([0, 1])("send %i is stored once, at once and after the 10 seconds", async (index) => {
    const [table, row] = sends()[index];
    const id = randomUUID();
    const stored = await send(table, row, id);
    expect(stored.error).toBeNull();
    expect(stored.data).toMatchObject({ id, ...row });
    const before = await left();
    expect(await send(table, row, id)).toEqual({ data: stored.data, error: null });
    await later();
    expect(await send(table, row, id)).toEqual({ data: stored.data, error: null });
    // No second row, notice, translation or practice entry.
    expect(await left()).toEqual(before);
  });

  it.each([[0, "title"], [1, "body"]])("send %i refuses the same id with other words", async (index, words) => {
    const [table, row] = sends()[index];
    const id = randomUUID();
    const stored = await send(table, row, id);
    const before = await left();
    const other = await send(table, { ...row, [words]: "Other words" }, id);
    expect(other.data).toBeNull();
    expect(other.error).toMatchObject({ code: "23505" });
    expect(await left()).toEqual(before);
    expect((await read(table)(id)).data).toEqual(stored.data);
  });

  it("never gives one person's post to another who sends the same id and words", async () => {
    const [table, row] = sends()[1];
    const id = randomUUID();
    const mine = await send(table, row, id);
    const before = await left();
    const theirs = await send(table, row, id, "other");
    expect(theirs.data).toBeNull();
    expect(theirs.error).toMatchObject({ code: "23505" });
    expect(await left()).toEqual(before);
    expect((await read(table)(id)).data).toEqual(mine.data);
  });

  // Somebody of another union: the id is taken, and nothing of the first row is told.
  it("never shares an id between two unions", async () => {
    const [table, row] = sends()[1];
    const id = randomUUID();
    const mine = await send(table, row, id);
    const abroad = await send(table, { thread_id: ids.farThread, body: row.body }, id, "far");
    expect(abroad.data).toBeNull();
    expect(abroad.error).toMatchObject({ code: "23505" });
    expect((await read(table, "far")(id)).data).toBeNull();
    expect((await read(table)(id)).data).toEqual(mine.data);
    const own = await send(table, { thread_id: ids.farThread, body: row.body }, randomUUID(), "far");
    expect(own.data).toMatchObject({ author_id: ids.far, chapter_id: farChapter });
  });

  it("answers a repeat with the first post after it was removed", async () => {
    const [table, row] = sends()[1];
    const id = randomUUID();
    await send(table, row, id);
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update public.chapter_thread_posts set body = private.removed_channel_post_words('en'), removed_at = now() where id = $1", [id]);
    await admin.query("commit");
    expect(await send(table, row, id)).toMatchObject({ data: { id }, error: null });
  });

  // The posting rule refuses before the id is compared; the first row is still the answer.
  it("answers a repeat with the first post when the topic closed in between, and stores nothing new", async () => {
    const [table, row] = sends()[1];
    const id = randomUUID();
    const mine = await send(table, row, id);
    expect(mine.error).toBeNull();
    await later();
    const status = (value) => admin.query("update public.chapter_threads set status = $2 where id = $1", [ids.thread, value]);
    await status("closed");
    try {
      const before = await left();
      expect((await insert(table, row)(id)).error).toMatchObject({ code: "42501" });
      expect(await send(table, row, id)).toEqual({ data: mine.data, error: null });
      expect((await send(table, row, randomUUID())).error).toMatchObject({ code: "42501" });
      expect(await left()).toEqual(before);
    } finally { await status("open"); }
  });

  // The second session waits for the first one's row, and is refused once it is stored.
  it.each([["topic", 0], ["post", 1], ["channel", 2]])("stores two sends of one %s at one moment once", async (kind, index) => {
    const [table, row] = [...sends(), ["chapter_spaces", { name: `Channel ${randomUUID()}`, description: "Fictional", visibility: "chapter" }]][index];
    // Nobody names a channel: its name, taken once in the chapter, is its key.
    const id = kind === "channel" ? null : randomUUID();
    const before = await left();
    await start(first, "staff", table);
    await start(second, "staff", table);
    const [sql, params] = insertSql(table, id ? { id, ...row } : row);
    const saved = (await first.query(sql, params)).rows[0];
    const repeat = second.query(sql, params).then(() => null, (error) => error);
    let waited = false;
    for (let attempt = 0; attempt < 100 && !waited; attempt += 1) {
      const { rows } = await admin.query("select wait_event_type = 'Lock' as w from pg_stat_activity where pid=$1", [second.processID]);
      waited = rows[0]?.w === true;
      if (!waited) await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    expect(waited).toBe(true);
    await first.query("commit");
    expect(await repeat).toMatchObject({ code: "23505" });
    await second.query("rollback");
    expect((await read(table, "staff", second)(saved.id)).data).toEqual(saved);
    expect((await left())[`${kind}s`]).toBe(before[`${kind}s`] + 1);
  });

  it("keeps an insert without an id as before, and the same words under another id a new post", async () => {
    const [table, row] = sends()[1];
    const before = await left();
    const old = await send(table, row, null);
    expect(old.data).toMatchObject(row);
    await later();
    const again = await send(table, row, randomUUID());
    expect(again.error).toBeNull();
    expect(again.data.id).not.toBe(old.data.id);
    expect((await left()).posts).toBe(before.posts + 2);
  });

  it("refuses a topic with a channel's id, also of a channel the writer cannot read", async () => {
    const hidden = randomUUID();
    await admin.query("begin");
    await admin.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.staff, role: "authenticated", aal: "aal2", session_id: session.staff })]);
    await admin.query("insert into public.chapter_spaces(id,name,visibility) values ($1,'Fictional private channel','private')", [hidden]);
    await admin.query("commit");
    // Somebody else who may start a topic, and cannot read that channel.
    await admin.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.other, chapter]);
    await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2) on conflict do nothing", [ids.other, chapter]);
    try {
      const before = await left();
      expect((await read("chapter_spaces", "other")(hidden)).data).toBeNull();
      const [table, row] = sends()[0];
      for (const id of [hidden, ids.space]) {
        const answer = await send(table, row, id, "other");
        expect(answer.data).toBeNull();
        expect(answer.error).toMatchObject({ code: "42501", message: expect.stringContaining("chapter_threads_not_a_channel_id") });
      }
      expect((await left()).topics).toBe(before.topics);
      // An ordinary id is taken.
      expect((await send(table, row, randomUUID(), "other")).error).toBeNull();
    } finally {
      await admin.query("delete from public.member_role_chapters where user_id = $1", [ids.other]);
      await admin.query("delete from public.member_roles where user_id = $1", [ids.other]);
    }
  });

  it("lets nobody name a channel, and refuses a name that is taken", async () => {
    const row = { name: `Channel ${randomUUID()}`, description: "Fictional", visibility: "chapter" };
    expect((await insert("chapter_spaces", row)(randomUUID())).error).toMatchObject({ code: "42501" });
    expect((await insert("chapter_spaces", row)(null)).error).toBeNull();
    expect((await insert("chapter_spaces", row)(null)).error).toMatchObject({ code: "23505" });
  });

  it("names a row for the person who sends it only", async () => {
    const [table, row] = sends()[1];
    const id = randomUUID();
    const forged = await request(first, "other", table, ...insertSql(table, { id, author_id: ids.staff, ...row }));
    expect(forged.error).toMatchObject({ code: "42501" });
    expect((await send(table, row, id, "other")).data).toMatchObject({ id, author_id: ids.other });
  });

  it("stores the send once where the id may not be named yet", async () => {
    const before = await left();
    const [table, row] = sends()[1];
    await admin.query("revoke insert (id) on public.chapter_thread_posts from authenticated");
    try {
      const answer = await send(table, row, randomUUID());
      expect(answer.error).toBeNull();
      expect(answer.data).toMatchObject(row);
    } finally {
      await admin.query("grant insert (id) on public.chapter_thread_posts to authenticated");
    }
    expect((await left()).posts).toBe(before.posts + 1);
  });
});
