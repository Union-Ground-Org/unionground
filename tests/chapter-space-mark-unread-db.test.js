// @vitest-environment node
// #13572 area 1: public.mark_chapter_space_unread moves the caller's own
// channel read cursor to just before the newest undeleted post someone else
// wrote, never forward, writes nothing for a caller who never read the channel
// or a channel with no such post, and refuses a missing or unreadable channel
// with the same words as mark_chapter_space_read.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { isChannelPostUnread } from "../src/features/messaging/unread.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("mark a channel unread", () => {
  it("moves only the caller's own cursor back to the newest post by someone else, and refuses what the caller cannot read", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const sessions = new Map();
    const claimsOf = (user) => JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) });
    const as = async (user) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [claimsOf(user)]);
      await db.query("set local role authenticated");
    };
    const superuser = async (user = null) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [user ? claimsOf(user) : ""]);
    };
    const cursor = async (space, user) => {
      await superuser();
      const { rows } = await db.query(
        "select last_read_at from public.chapter_space_reads where space_id=$1 and user_id=$2", [space, user],
      );
      return rows[0]?.last_read_at ?? null;
    };
    // The same rule both clients use (src/features/messaging/unread.js): newer
    // than the cursor and written by someone else; a post whose author's
    // account was deleted (author_id null) is someone else's.
    const unreadFor = async (space, user) => {
      await superuser();
      const { rows } = await db.query(
        `select pg_catalog.count(*)::int as n
         from public.chapter_thread_posts post
         join public.chapter_threads thread on thread.id = post.thread_id
         left join public.chapter_space_reads reads on reads.space_id = thread.space_id and reads.user_id = $2
         where thread.space_id = $1 and post.author_id is distinct from $2
           and (reads.last_read_at is null or post.created_at > reads.last_read_at)`,
        [space, user],
      );
      return rows[0].n;
    };
    const markUnread = (space) => db.query("select public.mark_chapter_space_unread($1)", [space]);
    // The row version: a physical UPDATE gives the row a new one, even when no value changes.
    const rowVersion = async (space, user) => {
      await superuser();
      const { rows } = await db.query("select ctid::text as v from public.chapter_space_reads where space_id=$1 and user_id=$2", [space, user]);
      return rows[0]?.v ?? null;
    };
    // A timestamp as the clients receive it, with all six fractional digits.
    const asJson = async (sql, params) => {
      await superuser();
      return (await db.query(`select pg_catalog.to_json((${sql}))#>>'{}' as t`, params)).rows[0].t;
    };
    const refusal = async (fn) => {
      await db.query("savepoint refusal");
      try {
        await fn();
        return null;
      } catch (error) {
        return { code: error.code, message: error.message };
      } finally {
        await db.query("rollback to savepoint refusal");
      }
    };

    try {
      await db.query("begin");
      const org = randomUUID(), otherOrg = randomUUID();
      const chapter = `unread-${org}`, otherChapter = `unread-${otherOrg}`;
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Unread One'),($2::uuid,$2::text,'Unread Two')", [org, otherOrg]);
      await db.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9920),($3,$3,$3,'proof',$4,9921)", [chapter, org, otherChapter, otherOrg]);
      const person = async (home, homeOrg) => {
        const id = randomUUID();
        sessions.set(id, randomUUID());
        await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, home]);
        await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [homeOrg, id]);
        await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active') on conflict do nothing", [id, home]);
        await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions.get(id), id]);
        return id;
      };
      const alice = await person(chapter, org);
      const bob = await person(chapter, org);
      const carol = await person(chapter, org);
      const outsider = await person(otherChapter, otherOrg);

      // Channel rows take their chapter and author from the caller's claims.
      const space = randomUUID(), quiet = randomUUID(), elsewhere = randomUUID();
      const thread = randomUUID(), quietThread = randomUUID(), elsewhereThread = randomUUID();
      await superuser(alice);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Unread proof'),($2,'Quiet proof')", [space, quiet]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Unread proof'),($3,$4,'Quiet proof')", [thread, space, quietThread, quiet]);
      const post = async (author, threadId, hoursAgo) => {
        await superuser(author);
        await db.query(
          "insert into public.chapter_thread_posts(thread_id,body,created_at) values($1,'unread proof',now() - make_interval(hours => $2::int))",
          [threadId, hoursAgo],
        );
      };
      await post(bob, thread, 3);
      await post(bob, thread, 2);
      await post(alice, thread, 1); // the caller's own post never counts
      await post(alice, quietThread, 2); // a channel with only the caller's posts
      await superuser(outsider);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Elsewhere proof')", [elsewhere]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Elsewhere proof')", [elsewhereThread, elsewhere]);
      await post(outsider, elsewhereThread, 1);

      // Alice and Bob read the channel; Alice read the quiet one too.
      for (const [user, spaces] of [[alice, [space, quiet]], [bob, [space]]]) {
        await as(user);
        for (const id of spaces) await db.query("select public.mark_chapter_space_read($1)", [id]);
      }
      expect(await unreadFor(space, alice)).toBe(0);
      const bobBefore = await cursor(space, bob);

      // Mark unread: the cursor lands one millisecond before Bob's newest post (2 hours ago).
      await as(alice);
      await markUnread(space);
      await superuser();
      const expected = (await db.query("select now() - interval '2 hours' - interval '1 millisecond' as t")).rows[0].t;
      expect((await cursor(space, alice)).getTime()).toBe(expected.getTime());
      expect(await unreadFor(space, alice)).toBe(1);
      // Only the caller's own row moved.
      expect((await cursor(space, bob)).getTime()).toBe(bobBefore.getTime());
      // A second call finds the cursor already there and writes no row at all.
      const markedVersion = await rowVersion(space, alice);
      await as(alice);
      await markUnread(space);
      expect(await rowVersion(space, alice)).toBe(markedVersion);

      // Never forward: an older cursor stays where it is, and a second call changes nothing.
      await superuser();
      await db.query("update public.chapter_space_reads set last_read_at = now() - interval '5 hours' where space_id=$1 and user_id=$2", [space, alice]);
      const olderVersion = await rowVersion(space, alice);
      await as(alice);
      await markUnread(space);
      await superuser();
      const older = (await db.query("select now() - interval '5 hours' as t")).rows[0].t;
      expect((await cursor(space, alice)).getTime()).toBe(older.getTime());
      expect(await unreadFor(space, alice)).toBe(2);
      expect(await rowVersion(space, alice), "an older cursor is not rewritten").toBe(olderVersion);

      // A post kept after its author's account was deleted (author_id set to
      // null) is someone else's post, as the clients count it.
      const dave = await person(chapter, org);
      const orphan = randomUUID(), orphanThread = randomUUID();
      await superuser(alice);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Orphan proof')", [orphan]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Orphan proof')", [orphanThread, orphan]);
      await post(dave, orphanThread, 1);
      await superuser();
      await db.query("delete from auth.users where id = $1", [dave]);
      const { rows: detached } = await db.query(
        "select pg_catalog.count(*)::int as n from public.chapter_thread_posts where thread_id=$1 and author_id is null", [orphanThread],
      );
      expect(detached[0].n).toBe(1);
      await as(alice);
      await db.query("select public.mark_chapter_space_read($1)", [orphan]);
      expect(await unreadFor(orphan, alice)).toBe(0);
      await as(alice);
      await markUnread(orphan);
      expect(await unreadFor(orphan, alice)).toBe(1);

      // The clients' own rule (Date.parse keeps milliseconds only, and a post
      // is unread when strictly newer): a post stamped with six fractional
      // digits reads as unread once marked. One microsecond back would not be.
      const precise = randomUUID(), preciseThread = randomUUID();
      await superuser(alice);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Precise proof')", [precise]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Precise proof')", [preciseThread, precise]);
      await superuser(bob);
      await db.query(
        "insert into public.chapter_thread_posts(thread_id,body,created_at) values($1,'precise proof',pg_catalog.date_trunc('second', now() - interval '1 hour') + interval '0.123456 second')",
        [preciseThread],
      );
      await as(alice);
      await db.query("select public.mark_chapter_space_read($1)", [precise]);
      await markUnread(precise);
      const postedAt = await asJson("select created_at from public.chapter_thread_posts where thread_id=$1", [preciseThread]);
      const cursorAt = await asJson("select last_read_at from public.chapter_space_reads where space_id=$1 and user_id=$2", [precise, alice]);
      expect(postedAt).toMatch(/\.123456/u);
      expect(isChannelPostUnread({ created_at: postedAt, author_id: bob }, cursorAt, alice)).toBe(true);
      const microsecondBack = await asJson("select created_at - interval '1 microsecond' from public.chapter_thread_posts where thread_id=$1", [preciseThread]);
      expect(isChannelPostUnread({ created_at: postedAt, author_id: bob }, microsecondBack, alice)).toBe(false);

      // Never read: no cursor row, so everything is already unread and nothing is written.
      await as(carol);
      await markUnread(space);
      expect(await cursor(space, carol)).toBeNull();

      // Nothing by anyone else: the cursor does not move.
      const quietBefore = await cursor(quiet, alice);
      await as(alice);
      await markUnread(quiet);
      expect((await cursor(quiet, alice)).getTime()).toBe(quietBefore.getTime());

      // A channel the caller cannot read and one that does not exist get the same refusal.
      await as(alice);
      const unreadable = await refusal(() => markUnread(elsewhere));
      const missing = await refusal(() => markUnread(randomUUID()));
      expect(unreadable).toEqual({ code: "22023", message: "space unavailable" });
      expect(missing).toEqual(unreadable);

      // No signed-in caller: refused before anything is read.
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims','',true)");
      await db.query("set local role authenticated");
      expect(await refusal(() => markUnread(space))).toEqual({ code: "42501", message: "authentication required" });

      // Only authenticated may run it.
      await superuser();
      const { rows: privileges } = await db.query(
        `select r.rolname, pg_catalog.has_function_privilege(r.rolname, 'public.mark_chapter_space_unread(uuid)', 'execute') as can
         from pg_catalog.pg_roles r where r.rolname in ('anon','authenticated','service_role') order by r.rolname`,
      );
      expect(privileges).toEqual([
        { rolname: "anon", can: false },
        { rolname: "authenticated", can: true },
        { rolname: "service_role", can: false },
      ]);
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });
});
