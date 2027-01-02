// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const migration = readdirSync("supabase/migrations").find((name) => name.endsWith("_my_reply_threads.sql"));
const sql = migration ? readFileSync(`supabase/migrations/${migration}`, "utf8") : "";

describe("Threads database boundary", () => {
  it("installs the caller-only read state and the list, count and mark APIs", () => {
    expect(sql).toContain("create table private.chapter_thread_reply_reads");
    for (const fn of ["list_my_reply_threads", "count_my_unread_reply_threads", "mark_reply_thread_read"]) {
      expect(sql).toContain(`create function public.${fn}(`);
    }
    expect(sql).toContain("private.can_read_message_source");
    expect(sql).toContain("mentioned_user_ids");
    expect(sql).toContain("private.account_lifecycle_manifest");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Threads on an owned disposable database", () => {
  it("lists started, replied and mentioned threads only; paginates, counts and marks without clearing unseen replies or other people", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const sessions = new Map();
    const claims = (id, aal = "aal2") => JSON.stringify({ sub: id, role: "authenticated", aal, session_id: sessions.get(id) });
    const as = async (id, statement, params = [], aal) => {
      await db.query("savepoint caller");
      try {
        await db.query("select set_config('request.jwt.claims',$1,true)", [id ? claims(id, aal) : ""]);
        await db.query("set local role authenticated");
        const result = await db.query(statement, params);
        await db.query("reset role");
        await db.query("select set_config('request.jwt.claims','',true)");
        await db.query("release savepoint caller");
        return result.rows[0]?.result;
      } catch (error) {
        await db.query("rollback to savepoint caller");
        throw error;
      }
    };
    const list = (id, cursor = null, limit = 20) => as(id,
      "select public.list_my_reply_threads($1,$2,$3) result", [cursor?.lastActivityAt ?? null, cursor?.rootId ?? null, limit]);
    const count = (id) => as(id, "select public.count_my_unread_reply_threads()::integer result");
    const mark = (id, root, reply) => as(id, "select public.mark_reply_thread_read($1,$2,$3) result", [root, reply.created_at, reply.id]);
    const errorOf = async (action) => {
      try { await action(); return null; } catch (error) { return { code: error.code, message: error.message }; }
    };
    try {
      await db.query("begin");
      await db.query("set local statement_timeout = '60s'");
      const org = randomUUID(), otherOrg = randomUUID();
      const chapter = `threads-${org}`, otherChapter = `threads-${otherOrg}`;
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack Threads One'),($2::uuid,$2::text,'Tamarack Threads Two')", [org, otherOrg]);
      await db.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9950),($3,$3,$3,'proof',$4,9951)", [chapter, org, otherChapter, otherOrg]);
      const person = async (home, homeOrg) => {
        const id = randomUUID();
        sessions.set(id, randomUUID());
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, home]);
        await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [homeOrg, id]);
        await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [id, home]);
        await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions.get(id), id]);
        await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'threads-proof','totp','verified',now(),now())", [randomUUID(), id]);
        return id;
      };
      const alice = await person(chapter, org), bob = await person(chapter, org), carol = await person(chapter, org);
      const outsider = await person(otherChapter, otherOrg);
      await db.query("update public.member_profiles set full_name='Tamarack Alice' where id=$1", [alice]);
      const space = randomUUID(), thread = randomUUID();
      await db.query("select set_config('request.jwt.claims',$1,true)", [claims(alice)]);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Tamarack threads')", [space]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Tamarack discussion')", [thread, space]);
      const post = async (author, parent = null, minutesAgo = 10, mentions = []) => {
        await db.query("reset role");
        await db.query("select set_config('request.jwt.claims',$1,true)", [claims(author)]);
        const id = randomUUID();
        await db.query("insert into public.chapter_thread_posts(id,thread_id,body,parent_post_id,created_at) values($1,$2,'Tamarack reply proof',$3,now()-make_interval(mins=>$4))", [id, thread, parent, minutesAgo]);
        if (mentions.length) {
          // Structured mention sanitation is proved separately; fixture these
          // already-sanitized identities without depending on a tenant switch.
          await db.query("set local session_replication_role=replica");
          await db.query("update public.chapter_thread_posts set mentioned_user_ids=$2 where id=$1", [id, mentions]);
          await db.query("set local session_replication_role=origin");
        }
        return id;
      };
      const started = await post(alice), replied = await post(bob), mentioned = await post(bob, null, 10, [alice]);
      const absent = await post(bob), noReplies = await post(alice);
      await post(bob, started, 5);
      await post(alice, replied, 5);
      await post(bob, replied, 4);
      await post(bob, mentioned, 3);
      await post(bob, absent, 2);
      expect((await list(alice)).items.map((row) => row.rootId)).toEqual([mentioned, replied, started]);
      expect((await list(alice)).items.some((row) => row.rootId === noReplies)).toBe(false);
      expect(await count(alice)).toBe(3);
      expect((await list(alice)).items.find((item) => item.rootId === mentioned).people).toContain('Tamarack Alice');
      expect(await count(carol)).toBe(0);
      expect(await list(outsider)).toMatchObject({ items: [], unreadCount: 0 });
      const readerPage = (user, root, target) => as(user, 'select public.get_my_reply_thread_page($1,$2) result', [root, target]);
      expect(await readerPage(alice, mentioned, space)).toMatchObject({ parent: { id: mentioned }, count: 1, hasMore: false });
      expect(await errorOf(() => readerPage(outsider, mentioned, space))).toMatchObject({ code: '42501' });
      expect(await errorOf(() => readerPage(alice, mentioned, randomUUID()))).toMatchObject({ code: '42501' });
      await db.query('savepoint spanish_versions');
      await db.query('set local session_replication_role=replica');
      await db.query("update public.chapter_thread_posts set body_es='Respuesta de prueba' where id=$1 or parent_post_id=$1", [mentioned]);
      await db.query('set local session_replication_role=origin');
      const spanishPage = await readerPage(alice, mentioned, space);
      expect(spanishPage.parent.body_es).toBe('Respuesta de prueba');
      expect(spanishPage.replies[0].body_es).toBe('Respuesta de prueba');
      expect((await list(alice)).items.find((item) => item.rootId === mentioned).root.body_es).toBe('Respuesta de prueba');
      await db.query('rollback to savepoint spanish_versions');
      await db.query("savepoint edge_cases");
      const replyMention = await post(bob);
      await post(bob, replyMention, 1, [alice]);
      const ownOnly = await post(alice);
      await post(alice, ownOnly, 1);
      const extra = await list(alice);
      expect(extra.items.find((row) => row.rootId === replyMention).unreadReplies).toBe(1);
      expect(extra.items.find((row) => row.rootId === ownOnly).unreadReplies).toBe(0);
      expect(extra.unreadCount).toBe(4);
      // Equal-time activity pages and read markers use the UUID tie break.
      const tied = await post(alice);
      const tiedReplies = [await post(bob, tied, 1), await post(bob, tied, 1)].sort();
      const tiedRow = (await list(alice)).items.find((row) => row.rootId === tied);
      expect(tiedRow.newestReply.id).toBe(tiedReplies[1]);
      await mark(alice, tied, { ...tiedRow.newestReply, id: tiedReplies[0] });
      expect((await list(alice)).items.find((row) => row.rootId === tied).unreadReplies).toBe(1);
      await mark(alice, tied, tiedRow.newestReply);
      expect((await list(alice)).items.find((row) => row.rootId === tied).unreadReplies).toBe(0);
      let pageCursor = null;
      const paged = [];
      do {
        const page = await list(alice, pageCursor, 1);
        paged.push(...page.items.map((row) => row.rootId));
        pageCursor = page.nextCursor;
      } while (pageCursor);
      expect(paged).toEqual((await list(alice)).items.map((row) => row.rootId));
      expect(new Set(paged).size).toBe(paged.length);
      await db.query("rollback to savepoint edge_cases");
      const first = await list(alice, null, 1);
      expect(first).toMatchObject({ hasMore: true, unreadCount: 3 });
      expect(first.items[0]).toMatchObject({ rootId: mentioned, channelId: space, channelName: 'Tamarack threads', replyCount: 1 });
      expect(first.items[0].people.length).toBeGreaterThan(0);
      const second = await list(alice, first.nextCursor, 1);
      expect(second.items[0].rootId).toBe(replied);
      const third = await list(alice, second.nextCursor, 1);
      expect(third).toMatchObject({ hasMore: false, nextCursor: null });
      expect(third.items[0].rootId).toBe(started);
      const shown = first.items[0].newestReply;
      await as(alice, "select public.mark_chapter_space_read($1) result", [space]);
      const channelCursor = (await db.query("select last_read_at from public.chapter_space_reads where space_id=$1 and user_id=$2", [space, alice])).rows[0]?.last_read_at;
      expect(await count(alice)).toBe(3); // opening a channel leaves Threads alone
      await mark(alice, mentioned, shown);
      expect(await count(alice)).toBe(2);
      expect((await list(alice)).items).toHaveLength(3); // read threads remain
      expect((await db.query("select last_read_at from public.chapter_space_reads where space_id=$1 and user_id=$2", [space, alice])).rows[0]?.last_read_at).toEqual(channelCursor);
      // A reply arriving after the view's watermark is still unread. An older
      // tab marking the old watermark must not clear it or move backwards.
      await post(bob, mentioned, 1);
      await mark(alice, mentioned, shown);
      expect(await count(alice)).toBe(3);
      const current = (await list(alice)).items.find((row) => row.rootId === mentioned).newestReply;
      await mark(alice, mentioned, current);
      await mark(alice, mentioned, shown);
      expect(await count(alice)).toBe(2);
      expect(await count(bob)).toBe(1); // Alice's reply, independent marker
      const missing = await errorOf(() => mark(alice, randomUUID(), shown));
      expect(missing).toEqual({ code: '42501', message: 'message unavailable' });
      expect(await errorOf(() => mark(carol, mentioned, shown))).toEqual(missing);
      expect(await errorOf(() => mark(outsider, mentioned, shown))).toEqual(missing);
      expect(await errorOf(() => mark(alice, mentioned, { ...shown, id: randomUUID() }))).toEqual(missing);
      expect(await errorOf(() => mark(alice, mentioned, { ...shown, created_at: '2099-01-01T00:00:00Z' }))).toEqual(missing);
      // A prior author loses both the list row and mark permission when the
      // channel becomes private to somebody else. No participation grants access.
      await db.query("savepoint private_channel");
      await db.query("set local session_replication_role=replica");
      await db.query("update public.chapter_spaces set visibility='private',created_by=$2 where id=$1", [space, bob]);
      await db.query("delete from public.chapter_space_members where space_id=$1 and user_id=$2", [space, alice]);
      await db.query("set local session_replication_role=origin");
      expect(await list(alice)).toMatchObject({ items: [], unreadCount: 0 });
      expect(await errorOf(() => mark(alice, mentioned, shown))).toEqual(missing);
      await db.query("rollback to savepoint private_channel");
      await db.query("savepoint deleted_reply");
      await db.query("set local session_replication_role=replica");
      await db.query("update public.chapter_thread_posts set deleted_at=now() where parent_post_id=$1", [mentioned]);
      await db.query("set local session_replication_role=origin");
      expect((await list(alice)).items.some((row) => row.rootId === mentioned)).toBe(false);
      expect(await count(alice)).toBe(2);
      await db.query("rollback to savepoint deleted_reply");
      expect(await errorOf(() => list(alice, null, 101))).toMatchObject({ code: '22023' });
      expect(await errorOf(() => list(alice, { lastActivityAt: shown.created_at }, 20))).toMatchObject({ code: '22023' });
      expect(await errorOf(() => list(null))).toMatchObject({ code: '42501' });
      expect(await errorOf(() => as(alice, 'select public.count_my_unread_reply_threads() result', [], 'aal1'))).toMatchObject({ code: '42501' });
      expect(await errorOf(() => as(alice, 'select * from private.chapter_thread_reply_reads'))).toMatchObject({ code: '42501' });
      expect(await errorOf(() => as(alice, 'select * from private.my_reply_thread_rows($1)', [bob]))).toMatchObject({ code: '42501' });
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims','',true)");
      // Root removal and account deletion both remove read metadata.
      await db.query("savepoint removed");
      await db.query("delete from public.chapter_thread_posts where id=$1", [mentioned]);
      expect((await db.query("select count(*)::int n from private.chapter_thread_reply_reads where root_post_id=$1", [mentioned])).rows[0].n).toBe(0);
      await db.query("rollback to savepoint removed");
      await db.query("delete from auth.users where id=$1", [alice]);
      expect((await db.query("select count(*)::int n from private.chapter_thread_reply_reads where user_id=$1", [alice])).rows[0].n).toBe(0);
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  }, 90_000);
});
