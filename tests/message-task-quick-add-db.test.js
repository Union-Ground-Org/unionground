// @vitest-environment node
// #13581: real disposable-schema authorization and atomic source-linked create.
import { randomUUID } from "node:crypto";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("message quick-add on an owned disposable database", () => {
  let c, world;
  const fields = { title: "Arrange a meeting" };
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  async function person(org, chapter, role) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("update public.member_profiles set chapter_id=$2,full_name='Fictional quick-add reader' where id=$1", [user.id, chapter]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    if (role) {
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      await c.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [user.id, role, chapter]);
      if (role === "steward") await scopeFixtureSteward(c, user.id, chapter);
    }
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    return user;
  }
  async function message(user) {
    const id = randomUUID(), conversation = randomUUID();
    await c.query("insert into public.member_conversations(id,user_id,title,initials) values($1,$2,'Fictional quick-add conversation','FQ')", [conversation, user.id]);
    await c.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'member','Fictional member','PRIVATE SOURCE TEXT MUST NOT BE COPIED')", [id, conversation, user.id]);
    return id;
  }
  async function call(user, sql, args = [], claims = {}) {
    await c.query("savepoint quick_add_call");
    try {
      await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: user ? "authenticated" : "anon", sub: user?.id, session_id: user?.session, aal: "aal2", ...claims })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const { rows } = await c.query(sql, args);
      await c.query("reset role");
      await c.query("release savepoint quick_add_call");
      return { value: rows[0]?.value, rows };
    } catch (error) {
      await c.query("rollback to savepoint quick_add_call");
      await c.query("release savepoint quick_add_call");
      return { code: error.code, message: error.message };
    }
  }
  const create = (user, options = {}) => call(user,
    "select public.create_chapter_task_from_message($1::jsonb,$2,$3,$4,$5::uuid) value",
    [options.fields ?? fields, options.kind ?? "private_message", options.id ?? world.msg, options.chapter ?? world.chapter, options.org ?? world.org], options.claims);
  const count = async () => (await c.query("select count(*)::int n from public.chapter_tasks where chapter_id=$1", [world.chapter])).rows[0].n;
  beforeEach(async () => {
    await c.query("begin");
    const org = randomUUID(), otherOrg = randomUUID();
    const chapter = `quick-${randomUUID().slice(0, 8)}`, otherChapter = `other-${randomUUID().slice(0, 8)}`;
    for (const [o, ch] of [[org, chapter], [otherOrg, otherChapter]]) {
      await c.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional quick-add organization ' || $2)", [o, ch]);
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,976)", [ch, o]);
      // #14837: steward writes follow the steward read rule (#14648); this proof's subject is not that default, so its chapters open steward reading as before.
      await c.query(OPEN_STEWARD_READING_SQL, [[o]]);
      await c.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General')", [ch]);
    }
    const admin = await person(org, chapter, "admin"), member = await person(org, chapter);
    const foreign = await person(otherOrg, otherChapter, "admin");
    world = { org, chapter, otherOrg, otherChapter, admin, member, foreign, msg: await message(admin), foreignMsg: await message(foreign) };
  });
  afterEach(async () => { await c.query("rollback"); });

  it("creates final fields and one neutral source attachment together without copying the body", async () => {
    const result = await create(world.admin, { fields: { ...fields, status: "backlog", due_date: "2026-12-22", assignee_id: world.member.id, workstream: "General" } });
    expect(result.value).toMatchObject({ created: true, task: { title: fields.title, description: "", status: "backlog", due_date: "2026-12-22", assignee_id: world.member.id } });
    expect(result.value.attachment).toMatchObject({ task_id: result.value.task.id, chapter_id: world.chapter, source_kind: "message", source_id: world.msg, label: "Authorized member message" });
    expect(JSON.stringify(result.value)).not.toContain("PRIVATE SOURCE TEXT");
    expect((await c.query("select action from public.chapter_task_activity where task_id=$1 and action='attachment_added'", [result.value.task.id])).rowCount).toBe(1);
  });
  it.each(["steward", "coordinator", "advisor", "admin", "vp"])("preserves the existing %s chapter staff grant", async (role) => {
    const staff = await person(world.org, world.chapter, role);
    const msg = await message(staff);
    expect((await create(staff, { id: msg })).value).toMatchObject({ created: true });
  });
  it("refuses an ordinary member even for their own readable message", async () => {
    expect((await create(world.member, { id: await message(world.member) })).code).toBe("42501");
    expect(await count()).toBe(0);
  });
  it("refuses anonymous and AAL1 calls with no inserted task", async () => {
    expect((await create(null)).code).toBe("42501");
    expect((await create(world.admin, { claims: { aal: "aal1" } })).code).toBe("42501");
    expect(await count()).toBe(0);
  });
  it("does not accept an AAL2 claim for a missing server session", async () => {
    await c.query("delete from auth.sessions where user_id=$1", [world.admin.id]);
    expect((await create(world.admin)).code).toBe("42501");
  });
  it("refuses foreign sources, stale organization/chapter assertions and missing sources", async () => {
    for (const options of [{ id: world.foreignMsg }, { id: randomUUID() }, { chapter: world.otherChapter }, { org: world.otherOrg }]) {
      expect(await create(world.admin, options)).toHaveProperty("code");
    }
    expect(await count()).toBe(0);
  });
  it("revalidates source and role access before returning an existing link", async () => {
    expect((await create(world.admin)).value?.created).toBe(true);
    await c.query("delete from public.member_role_chapters where user_id=$1", [world.admin.id]);
    await c.query("delete from public.member_roles where user_id=$1", [world.admin.id]);
    expect((await create(world.admin)).code).toBe("42501");
    expect((await create(world.foreign)).code).toBeDefined();
  });
  it("returns one existing task on retries without overwriting its choices, interoperating with the old creator", async () => {
    const made = await create(world.admin);
    const repeated = await create(world.admin, { fields: { title: "Different retry title", status: "done" } });
    const old = await call(world.admin, "select public.create_connected_workflow_task('private_message',$1,$2,$3::uuid) value", [world.msg, world.chapter, world.org]);
    expect(repeated.value).toMatchObject({ created: false, task: { id: made.value.task.id, title: fields.title, status: "to_do" } });
    expect(old.value.task.id).toBe(made.value.task.id);
    expect(await count()).toBe(1);
  });
  it("opens a source already created by the older shortcut without editing it", async () => {
    const old = await call(world.admin, "select public.create_connected_workflow_task('private_message',$1,$2,$3::uuid) value", [world.msg, world.chapter, world.org]);
    const result = await create(world.admin);
    expect(result.value).toMatchObject({ created: false, task: { id: old.value.task.id, title: old.value.task.title } });
    expect(await count()).toBe(1);
  });
  it("refuses a deleted task instead of replacing or exposing it", async () => {
    const made = await create(world.admin);
    expect(await call(world.admin, "select public.soft_delete_chapter_task($1) value", [made.value.task.id])).toHaveProperty("value");
    expect((await create(world.admin)).code).toBe("22023");
    expect(await count()).toBe(1);
  });
  it("rolls back the task if provenance insertion fails", async () => {
    await c.query("create function pg_temp.refuse_quick_add_link() returns trigger language plpgsql as $$ begin raise exception 'proof attachment refusal'; end $$");
    await c.query("create trigger proof_refuse_quick_add_link before insert on public.chapter_task_attachments for each row execute function pg_temp.refuse_quick_add_link()");
    expect((await create(world.admin)).code).toBe("P0001");
    expect(await count()).toBe(0);
  });
  it.each([{ title: " " }, { title: "x".repeat(161) }, { title: "Title", description: "not accepted" }, { title: "Title", assignee_id: "FOREIGN" }, { title: "Title", workstream: "Archived" }])("refuses invalid fields atomically: %j", async (submitted) => {
    const input = submitted.assignee_id === "FOREIGN" ? { ...submitted, assignee_id: world.foreign.id } : submitted;
    expect(await create(world.admin, { fields: input })).toHaveProperty("code");
    expect(await count()).toBe(0);
  });
  it("keeps the existing unlinked title-only creator unchanged", async () => {
    const result = await call(world.admin, "select to_jsonb(t) value from public.create_chapter_task($1::jsonb) t", [fields]);
    expect(result.value).toMatchObject({ title: fields.title, status: "to_do", workstream: "General", assignee_id: null, description: "" });
    expect((await c.query("select count(*)::int n from public.chapter_task_attachments where task_id=$1", [result.value.id])).rows[0].n).toBe(0);
  });
  it("keeps title-only source creation usable when General is archived", async () => {
    await c.query("update public.chapter_workstreams set archived_at=now() where chapter_id=$1", [world.chapter]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'Organizing')", [world.chapter]);
    expect((await create(world.admin)).value).toMatchObject({ created: true, task: { title: fields.title, workstream: "Organizing" } });
  });
  it("links an authorized channel post without copying it or changing channel access", async () => {
    const space = randomUUID(), thread = randomUUID();
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: world.admin.id, role: "authenticated", aal: "aal2", session_id: world.admin.session })]);
    await c.query("insert into public.chapter_spaces(id,name) values($1,'Fictional channel')", [space]);
    await c.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Fictional thread')", [thread, space]);
    const post = (await c.query("insert into public.chapter_thread_posts(thread_id,body) values($1,'PRIVATE CHANNEL TEXT') returning id", [thread])).rows[0].id;
    const result = await create(world.admin, { kind: "channel_post", id: post });
    expect(result.value).toMatchObject({ created: true, attachment: { source_kind: "channel_post", source_id: post, label: "Authorized channel post" } });
    expect(JSON.stringify(result.value)).not.toContain("PRIVATE CHANNEL TEXT");
    expect((await create(world.foreign, { kind: "channel_post", id: post })).code).toBeDefined();
  });
  it("refuses a redacted unlinked source and a caller whose membership has gone", async () => {
    await c.query("select private.redact_member_message_row($1,'sender_removed',null)", [world.msg]);
    expect((await create(world.admin)).code).toBe("22023");
    const freshMessage = await message(world.admin);
    await c.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [world.admin.id]);
    expect((await create(world.admin, { id: freshMessage })).code).toBeDefined();
    expect(await count()).toBe(0);
  });
  it.each([false, true])("converges under two-session creation, including the old creator: %s", async (legacy) => {
    const staff = await person(world.org, world.chapter, "steward");
    // Admin is not a grant to read another person's private conversation.
    // Both racing callers must satisfy the actual source capability first.
    for (const user of [world.admin, staff]) {
      const capability = await call(user, "select public.get_connected_workflow_context('private_message',$1,$2,$3::uuid) value", [world.msg, world.chapter, world.org]);
      expect(capability.value).toMatchObject({ available: true, canCreateTask: true });
    }
    // These uniquely named fictional fixtures must be committed for both
    // sessions. The owned disposable stack is destroyed after the proof.
    await c.query("commit");
    const one = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "message-task-quick-add-one" });
    const two = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "message-task-quick-add-two" });
    let secondPromise = null;
    try {
      await one.connect(); await two.connect();
      const onePid = (await one.query("select pg_catalog.pg_backend_pid()::int pid")).rows[0].pid;
      const twoPid = (await two.query("select pg_catalog.pg_backend_pid()::int pid")).rows[0].pid;
      for (const [conn, user] of [[one, world.admin], [two, staff]]) {
        await conn.query("begin");
        await conn.query("set local statement_timeout='15s'");
        await conn.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user.id, role: "authenticated", aal: "aal2", session_id: user.session })]);
        await conn.query("set local role authenticated");
      }
      const sql = "select public.create_chapter_task_from_message($1::jsonb,'private_message',$2,$3,$4::uuid) value";
      const args = [fields, world.msg, world.chapter, world.org];
      const first = (await one.query(sql, args)).rows[0].value;
      secondPromise = legacy
        ? two.query("select public.create_connected_workflow_task('private_message',$1,$2,$3::uuid) value", [world.msg, world.chapter, world.org])
        : two.query(sql, args);
      // Prove via pg_stat_activity / pg_locks / pg_blocking_pids that `two` is
      // actively blocked on the exact advisory lock held by `one`, and that
      // `one` holds both the graph lock and canonical per-source lock before commit.
      const deadline = Date.now() + 5000;
      let blocked = null;
      while (Date.now() < deadline) {
        const { rows } = await c.query(
          `with expected as (
             select
               ((k >> 32) & 4294967295::bigint)::oid as classid,
               (k & 4294967295::bigint)::oid as objid
             from (select pg_catalog.hashtextextended('message-lifecycle-global', 0) as k) s
           )
           select
             a.wait_event_type,
             a.wait_event,
             pg_catalog.pg_blocking_pids(a.pid) as blocking_pids,
             l.mode as waiting_mode,
             l.granted as waiting_granted,
             l.objsubid as waiting_objsubid,
             (l.classid = e.classid and l.objid = e.objid) as key_matches,
             exists (
               select 1 from pg_catalog.pg_locks h
               where h.pid = $2 and h.locktype = 'advisory' and h.objsubid = 1
                 and h.classid = e.classid and h.objid = e.objid
                 and h.mode = 'ExclusiveLock' and h.granted = true
             ) as blocker_holds_key
           from pg_catalog.pg_stat_activity a
           cross join expected e
           left join pg_catalog.pg_locks l
             on l.pid = a.pid and l.locktype = 'advisory' and l.granted = false
           where a.pid = $1`,
          [twoPid, onePid],
        );
        blocked = rows[0] ?? null;
        if (
          blocked
          && blocked.wait_event_type === "Lock"
          && blocked.wait_event === "advisory"
          && Array.isArray(blocked.blocking_pids)
          && blocked.blocking_pids.includes(onePid)
          && blocked.waiting_granted === false
          && blocked.key_matches === true
          && blocked.blocker_holds_key === true
        ) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(blocked).toMatchObject({
        wait_event_type: "Lock",
        wait_event: "advisory",
        blocking_pids: [onePid],
        waiting_mode: "ExclusiveLock",
        waiting_granted: false,
        waiting_objsubid: 1,
        key_matches: true,
        blocker_holds_key: true,
      });
      const sourceKey = `${world.chapter}\u001fmessage\u001f${world.msg}`;
      const held = await c.query(
        `with expected as (
           select
             ((k >> 32) & 4294967295::bigint)::oid as classid,
             (k & 4294967295::bigint)::oid as objid
           from (select pg_catalog.hashtextextended($2, 0) as k) s
         )
         select
           exists (
             select 1 from pg_catalog.pg_locks h, expected e
             where h.pid = $1 and h.locktype = 'advisory' and h.objsubid = 1
               and h.classid = e.classid and h.objid = e.objid
               and h.mode = 'ExclusiveLock' and h.granted = true
           ) as holds_source_lock,
           exists (
             select 1 from pg_catalog.pg_locks h
             where h.pid = $1 and h.locktype = 'advisory' and h.objsubid = 2
               and h.classid = 509::oid and h.objid = 700::oid
               and h.mode = 'ExclusiveLock' and h.granted = true
           ) as holds_graph_lock`,
        [onePid, sourceKey],
      );
      expect(held.rows[0]).toEqual({ holds_source_lock: true, holds_graph_lock: true });
      await one.query("commit");
      const second = (await secondPromise).rows[0].value;
      await two.query("commit");
      expect(first.created).toBe(true);
      expect(second).toMatchObject({ created: false, task: { id: first.task.id, title: fields.title } });
      expect(await count()).toBe(1);
      expect((await c.query("select count(*)::int n from public.chapter_task_attachments where chapter_id=$1 and source_id=$2", [world.chapter, world.msg])).rows[0].n).toBe(1);
    } finally {
      await one.query("rollback").catch(() => {});
      if (secondPromise) await secondPromise.catch(() => {});
      for (const conn of [two, one]) { await conn.query("rollback").catch(() => {}); await conn.end().catch(() => {}); }
      await c.query("begin");
    }
  });
});
