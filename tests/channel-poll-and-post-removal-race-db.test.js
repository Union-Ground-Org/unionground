// @vitest-environment node
//
// #16428 (BUG-UNIONGROUND-POLL-SENT-WHILE-A-POST-IS-REMOVED-STAYS-BESIDE-IT-20261225):
// a poll and the removal of its post at the same moment, from two real sessions.
// The database-wide write gate (a00_case_graph_lock on chapter_channel_polls) makes
// the second one wait before private.enforce_channel_posting_rule reads the post, so
// it sees what the first one did. #14781 plans to narrow that gate: a poll that no
// longer waits there has to lock its post (for share) in that rule, or the first
// test here turns red.
//
// Two sessions see only what is committed, so this file commits a fictional union on
// the disposable database and takes everything of it away again.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const connect = async (name) => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: name });
  await client.connect();
  return client;
};
const claims = (user) => JSON.stringify({ role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" });

async function person(db, org, chapter, name, roles = []) {
  const user = { id: randomUUID(), session: randomUUID() };
  await db.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
  await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
  await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
  await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, user.id]);
  await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, chapter]);
  await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, chapter, `Fictional ${name}`]);
  for (const role of roles) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
    if (role !== "steward") continue;
    // A Steward's role is kept only with a unit of the chapter.
    const unit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$2,$3,$4)", [unit, org, chapter, `Fictional unit ${unit}`]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [user.id, chapter, unit]);
  }
  return user;
}
async function union(db, order) {
  const org = randomUUID(), chapter = `poll-race-${org}`;
  await db.query("insert into public.organizations(id,slug,name,kind) values ($1::uuid,$1::text,'Fictional Alder Union','union')", [org]);
  await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Alder',$1,$2,$3)", [chapter, org, order]);
  return { org, chapter };
}

live("a poll and the removal of its post at the same moment (#16428)", () => {
  let db, remover, poller, w;
  const QUESTION = "Who knows 14 Elm Street?";
  beforeAll(async () => {
    [db, remover, poller] = await Promise.all(["race-owner", "race-remover", "race-poller"].map(connect));
    await db.query("begin");
    w = await union(db, 98428);
    w.author = await person(db, w.org, w.chapter, "Author");
    w.steward = await person(db, w.org, w.chapter, "Steward", ["steward"]);
    w.advisor = await person(db, w.org, w.chapter, "Advisor", ["advisor"]);
    await db.query("commit");
    w.space = await committed(w.steward, "insert into public.chapter_spaces(name,visibility) values('Fictional general','chapter') returning id");
    w.thread = await committed(w.steward, "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional topic','topic') returning id", [w.space]);
  }, 60000);
  afterAll(async () => {
    if (!db) return;
    try {
      await Promise.all([remover, poller].map(async (client) => { await client?.query("rollback"); await client?.end(); }));
      // An insert that failed leaves its transaction open: nothing can be taken away in it.
      await db.query("rollback");
      if (w) {
        const people = [w.author, w.steward, w.advisor].filter(Boolean).map((user) => user.id);
        await db.query("begin"); await db.query("set local session_replication_role = replica");
        // Every row that names the union, its chapter or one of its three people.
        const { rows } = await db.query(`select format('%I.%I', n.nspname, c.relname) as name, a.attname as col, a.atttypid::regtype::text as type
          from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('public','private','auth') and a.attnum > 0 and not a.attisdropped
            and a.attgenerated = '' and a.atttypid in ('uuid'::regtype,'text'::regtype)
            and (a.attname in ('organization_id','chapter_id','user_id') or (n.nspname||'.'||c.relname, a.attname) in (('public.organizations','id'),('public.chapters','id'),('public.member_profiles','id'),('auth.users','id')))`);
        const gone = [w.org, w.chapter, ...people];
        for (const { name, col } of rows) await db.query(`delete from ${name} where ${col}::text = any($1)`, [gone]);
        await db.query("commit");
      }
    } finally { await db.end(); }
  }, 60000);

  const act = async (client, user) => {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
    await client.query("set local role authenticated");
  };
  async function committed(user, sql, args = []) {
    await act(db, user);
    const { rows } = await db.query(sql, args);
    await db.query("commit");
    return rows[0].id;
  }
  const post = () => committed(w.author, "insert into public.chapter_thread_posts(thread_id,body) values($1,'Jordan lives at 14 Elm Street') returning id", [w.thread]);
  const remove = (id) => remover.query("select public.remove_chapter_post($1,'staff_removed','Gives away a private address')", [id]);
  // The answer or the refusal, never an unhandled rejection while the other session acts.
  const poll = (id) => poller.query("insert into public.chapter_channel_polls(space_id,post_id,question) values($1,$2,$3) returning id", [w.space, id, QUESTION])
    .then(({ rows }) => ({ saved: rows.length }), ({ code, hint }) => ({ code, hint }));
  const beside = async (id) => (await db.query(`select post.removed_at is not null as removed, coalesce(array_agg(poll.question) filter (where poll.id is not null), '{}') as polls
    from public.chapter_thread_posts post left join public.chapter_channel_polls poll on poll.post_id = post.id where post.id=$1 group by post.id`, [id])).rows[0];
  // Until the second session waits for the first one: the two really overlap.
  async function waitsFor(waiting, holding) {
    const until = Date.now() + 10000;
    while (Date.now() < until) {
      const { rows: [row] } = await db.query("select $2::int = any(pg_blocking_pids($1::int)) as yes", [waiting.processID, holding.processID]);
      if (row.yes) return true;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    return false;
  }

  it("refuses the poll when the removal was first", async () => {
    const id = await post();
    await act(remover, w.steward); await remove(id);
    await act(poller, w.advisor);
    const answer = poll(id);
    expect(await waitsFor(poller, remover)).toBe(true);
    await remover.query("commit");
    const result = await answer;
    await poller.query(result.saved ? "commit" : "rollback");
    expect({ result, ...(await beside(id)) }).toEqual({ result: { code: "42501", hint: "channel-post-removed" }, removed: true, polls: [] });
  }, 30000);

  it("saves the poll when the removal that was first is taken back", async () => {
    const id = await post();
    await act(remover, w.steward); await remove(id);
    await act(poller, w.advisor);
    const answer = poll(id);
    expect(await waitsFor(poller, remover)).toBe(true);
    await remover.query("rollback");
    expect(await answer).toEqual({ saved: 1 });
    await poller.query("commit");
    expect(await beside(id)).toEqual({ removed: false, polls: [QUESTION] });
  }, 30000);

  it("takes the words of the poll away too when the poll was first", async () => {
    const id = await post();
    await act(poller, w.advisor);
    expect(await poll(id)).toEqual({ saved: 1 });
    await act(remover, w.steward);
    const removal = remove(id).then(() => "removed", ({ code }) => code);
    expect(await waitsFor(remover, poller)).toBe(true);
    await poller.query("commit");
    expect(await removal).toBe("removed");
    await remover.query("commit");
    expect(await beside(id)).toEqual({ removed: true, polls: ["Poll removed / Encuesta eliminada"] });
  }, 30000);
});
