// @vitest-environment node
// #13574: two channel Mark as unread calls, one per client rule.
// public.mark_chapter_space_unread keeps Main's meaning for installed phones and
// older clients (the newest post by someone else, replies included).
// public.mark_chapter_space_unread_top_level is the website's: the newest
// top-level post by someone else, because the website counts top-level posts
// only and reads replies in Threads. Both share the caller checks, privileges,
// lock and space scope, write only the caller's own channel cursor, and leave
// the Threads reply watermarks alone.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { isChannelPostUnread } from "../src/features/messaging/unread.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("mark a channel unread for each client's rule", () => {
  it("moves the phone cursor to the newest post and the website cursor to the newest top-level post, with the same refusals", async () => {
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
    const refusal = async (fn) => {
      await db.query("savepoint refusal");
      try { await fn(); return null; } catch (error) { return { code: error.code, message: error.message }; } finally { await db.query("rollback to savepoint refusal"); }
    };
    const cursorJson = async (space, user) => {
      await superuser();
      return (await db.query("select pg_catalog.to_json(last_read_at)#>>'{}' as t from public.chapter_space_reads where space_id=$1 and user_id=$2", [space, user])).rows[0]?.t ?? null;
    };
    // The posts as the clients receive them.
    const postsOf = async (space) => {
      await superuser();
      return (await db.query(
        `select post.id, post.author_id, post.parent_post_id, pg_catalog.to_json(post.created_at)#>>'{}' as created_at
         from public.chapter_thread_posts post join public.chapter_threads thread on thread.id = post.thread_id
         where thread.space_id = $1 and post.deleted_at is null`, [space])).rows;
    };
    // Phone rule: every post. Website rule: top-level posts only (src/features/messaging/unread.js).
    const phoneUnread = async (space, user) => { const c = await cursorJson(space, user); return (await postsOf(space)).filter(p => isChannelPostUnread(p, c, user)).map(p => p.id).sort(); };
    const webUnread = async (space, user) => { const c = await cursorJson(space, user); return (await postsOf(space)).filter(p => !p.parent_post_id && isChannelPostUnread(p, c, user)).map(p => p.id).sort(); };
    const phoneMark = (space) => db.query("select public.mark_chapter_space_unread($1)", [space]);
    const webMark = (space) => db.query("select public.mark_chapter_space_unread_top_level($1)", [space]);
    const watermarks = async () => {
      await superuser();
      return (await db.query("select user_id, root_post_id, pg_catalog.to_json(last_read_at)#>>'{}' as at, last_read_id from private.chapter_thread_reply_reads order by 1,2")).rows;
    };

    try {
      await db.query("begin");
      const org = randomUUID(), otherOrg = randomUUID();
      const chapter = `toplevel-${org}`, otherChapter = `toplevel-${otherOrg}`;
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Top level One'),($2::uuid,$2::text,'Top level Two')", [org, otherOrg]);
      await db.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9930),($3,$3,$3,'proof',$4,9931)", [chapter, org, otherChapter, otherOrg]);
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
      const outsider = await person(otherChapter, otherOrg);

      // ownRoot: Alice's own root with only Bob's reply in it.
      // mixed: Bob's older root, then Bob's newer reply to it.
      // quiet: Alice's posts only.
      const ownRoot = randomUUID(), mixed = randomUUID(), quiet = randomUUID();
      const t1 = randomUUID(), t2 = randomUUID(), t3 = randomUUID();
      await superuser(alice);
      await db.query("insert into public.chapter_spaces(id,name) values($1,'Own root proof'),($2,'Mixed proof'),($3,'Quiet top level proof')", [ownRoot, mixed, quiet]);
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Own root'),($3,$4,'Mixed'),($5,$6,'Quiet')", [t1, ownRoot, t2, mixed, t3, quiet]);
      const post = async (author, thread, minutesAgo, parent = null) => {
        const id = randomUUID();
        await superuser(author);
        await db.query("insert into public.chapter_thread_posts(id,thread_id,body,parent_post_id,created_at) values($1,$2,'top level proof',$3,now()-make_interval(mins=>$4))", [id, thread, parent, minutesAgo]);
        return id;
      };
      const aliceRoot = await post(alice, t1, 60);
      const bobReplyToAlice = await post(bob, t1, 30, aliceRoot);
      const bobRoot = await post(bob, t2, 90);
      const bobReply = await post(bob, t2, 20, bobRoot);
      await post(alice, t3, 40);

      // Alice reads all three channels and the reply thread in Threads.
      await as(alice);
      for (const space of [ownRoot, mixed, quiet]) await db.query("select public.mark_chapter_space_read($1)", [space]);
      await db.query("select public.mark_reply_thread_read($1,(select created_at from public.chapter_thread_posts where id=$2),$2)", [aliceRoot, bobReplyToAlice]);
      const marksBefore = await watermarks();
      expect(marksBefore.some(row => row.user_id === alice && row.root_post_id === aliceRoot)).toBe(true);
      for (const space of [ownRoot, mixed, quiet]) {
        expect(await phoneUnread(space, alice)).toEqual([]);
        expect(await webUnread(space, alice)).toEqual([]);
      }

      // Phone (Main's call, unchanged): the newest post by someone else, a reply included.
      const bobBefore = await cursorJson(mixed, bob);
      await as(alice);
      await phoneMark(ownRoot);
      expect(await phoneUnread(ownRoot, alice), "phone marks own root + other reply unread").toEqual([bobReplyToAlice]);
      await as(alice);
      await phoneMark(mixed);
      expect(await phoneUnread(mixed, alice), "phone cursor lands before the newer external reply").toEqual([bobReply]);

      // Website: re-read, then mark with the top-level call.
      await as(alice);
      for (const space of [ownRoot, mixed]) await db.query("select public.mark_chapter_space_read($1)", [space]);
      const ownRootRead = await cursorJson(ownRoot, alice);
      await as(alice);
      await webMark(ownRoot);
      expect(await cursorJson(ownRoot, alice), "no top-level post by someone else: nothing written").toBe(ownRootRead);
      expect(await webUnread(ownRoot, alice)).toEqual([]);
      await as(alice);
      await webMark(mixed);
      expect(await webUnread(mixed, alice), "website cursor lands before the older external root").toEqual([bobRoot]);
      expect(await phoneUnread(mixed, alice)).toEqual([bobReply, bobRoot].sort());

      // Quiet channel: neither call moves the cursor.
      const quietRead = await cursorJson(quiet, alice);
      await as(alice);
      await phoneMark(quiet);
      await webMark(quiet);
      expect(await cursorJson(quiet, alice)).toBe(quietRead);

      // Only the caller's own row; Threads watermarks never change.
      expect(await cursorJson(mixed, bob)).toBe(bobBefore);
      expect(await watermarks()).toEqual(marksBefore);

      // Same refusals: a channel the caller cannot read and a missing one alike; no signed-in caller.
      await as(outsider);
      const unreadable = await refusal(() => webMark(mixed));
      const missing = await refusal(() => webMark(randomUUID()));
      expect(unreadable).toEqual({ code: "22023", message: "space unavailable" });
      expect(missing).toEqual(unreadable);
      expect(await refusal(() => phoneMark(mixed))).toEqual(unreadable);
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims','',true)");
      await db.query("set local role authenticated");
      expect(await refusal(() => webMark(mixed))).toEqual({ code: "42501", message: "authentication required" });
      // The same second-factor rule (private.mfa_satisfied) as the phones' call, whatever it decides for this session.
      const aal1 = async () => {
        await db.query("reset role");
        await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: alice, role: "authenticated", aal: "aal1", session_id: sessions.get(alice) })]);
        await db.query("set local role authenticated");
      };
      await aal1();
      const phoneAal1 = await refusal(() => phoneMark(mixed));
      await aal1();
      expect(await refusal(() => webMark(mixed))).toEqual(phoneAal1);

      // The same privileges: only authenticated may run either call.
      await superuser();
      for (const fn of ["public.mark_chapter_space_unread(uuid)", "public.mark_chapter_space_unread_top_level(uuid)"]) {
        const { rows } = await db.query(
          `select r.rolname, pg_catalog.has_function_privilege(r.rolname, $1, 'execute') as can
           from pg_catalog.pg_roles r where r.rolname in ('anon','authenticated','service_role') order by r.rolname`, [fn]);
        expect(rows, fn).toEqual([{ rolname: "anon", can: false }, { rolname: "authenticated", can: true }, { rolname: "service_role", can: false }]);
        const { rows: def } = await db.query("select p.prosecdef, p.proconfig from pg_catalog.pg_proc p where p.oid = $1::regprocedure", [fn]);
        expect(def[0]).toEqual({ prosecdef: true, proconfig: ['search_path=""'] });
      }
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  }, 120_000);
});
