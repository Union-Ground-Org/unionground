// @vitest-environment node
// #13649: archived tasks keep their message link without becoming an archive
// browser. Every fixture is fictional, disposable, and rolled back per case.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("message task cards on the owned disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(user, sql, params = [], claims = {}) {
    await c.query("savepoint card_call");
    try {
      await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({
        role: user ? "authenticated" : "anon", sub: user?.id, session_id: user?.session, aal: "aal2", ...claims,
      })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const { rows } = await c.query(sql, params);
      await c.query("reset role");
      await c.query("release savepoint card_call");
      return { rows };
    } catch (error) {
      await c.query("rollback to savepoint card_call");
      await c.query("release savepoint card_call");
      return { code: error.code, message: error.message, detail: error.detail };
    }
  }
  const read = (user, ids, after = null, limit = 100, claims) => call(user,
    "select * from public.list_member_message_task_cards($1::uuid[],$2::uuid,$3::integer)", [ids, after, limit], claims);

  async function person(org, chapter, role = null) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("update public.member_profiles set chapter_id=$2,full_name='Fictional card reader' where id=$1", [user.id, chapter]);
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

  async function message(owner) {
    const conversation = randomUUID();
    const id = randomUUID();
    await c.query("insert into public.member_conversations(id,user_id,title,initials) values($1,$2,'Fictional conversation','FC')", [conversation, owner.id]);
    await c.query("insert into public.member_messages(id,conversation_id,user_id,sender_kind,sender_name,body) values($1,$2,$3,'member','Fictional reader','Please follow up')", [id, conversation, owner.id]);
    return id;
  }

  async function taskLink(user, messageId, title) {
    const made = await call(user, "select public.create_connected_workflow_task('private_message',$1::text,null,null::uuid) as value", [messageId]);
    expect(made, JSON.stringify(made)).toHaveProperty("rows");
    const task = (await c.query("select task_id from public.chapter_task_attachments where source_kind='message' and source_id=$1", [messageId])).rows[0].task_id;
    // Fixture setup changes only the label; reads below exercise the real RPC.
    await c.query("update public.chapter_tasks set title=$2 where id=$1", [task, title]);
    return task;
  }

  beforeEach(async () => {
    await c.query("begin");
    const org = randomUUID();
    const chapter = `message-card-${randomUUID().slice(0, 8)}`;
    await c.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional task card organization')", [org, chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,976)", [chapter, org]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values($1,'General') on conflict do nothing", [chapter]);
    const admin = await person(org, chapter, "admin");
    const member = await person(org, chapter);
    const msg = await message(admin);
    const task = await taskLink(admin, msg, "Retained task title");
    world = { org, chapter, admin, member, msg, task };
  });
  afterEach(async () => { await c.query("rollback"); });

  it("keeps the link, title and close date after the task is archived, while table reads still hide it", async () => {
    const { admin, msg, task } = world;
    const before = await read(admin, [msg]);
    expect(before.rows).toEqual([expect.objectContaining({ message_id: msg, task_id: task, title: "Retained task title", deleted_at: null })]);
    const archived = await call(admin, "select public.soft_delete_chapter_task($1)", [task]);
    expect(archived).toHaveProperty("rows");
    const closed = (await c.query("select deleted_at from public.chapter_tasks where id=$1", [task])).rows[0].deleted_at;
    expect((await read(admin, [msg])).rows).toEqual([expect.objectContaining({ message_id: msg, task_id: task, title: "Retained task title", deleted_at: closed })]);
    expect(await call(admin, "select id from public.chapter_tasks where id=$1", [task])).toEqual({ rows: [] });
    expect(await call(admin, "select id from public.chapter_task_attachments where task_id=$1", [task])).toEqual({ rows: [] });
    expect(await call(admin, "select public.restore_chapter_task($1)", [task])).toHaveProperty("rows");
    expect((await read(admin, [msg])).rows[0].deleted_at).toBeNull();
  });

  it("reads only requested messages, treating foreign and missing message ids alike", async () => {
    const { admin, org, chapter, msg } = world;
    const other = await person(org, chapter, "admin");
    const hidden = await message(other);
    await taskLink(other, hidden, "Private neighbour task");
    const visible = await read(admin, [msg]);
    expect(await read(admin, [msg, hidden])).toEqual(visible);
    expect(await read(admin, [msg, randomUUID()])).toEqual(visible);
    expect(await read(admin, [hidden])).toEqual({ rows: [] });
    expect(await read(admin, [])).toEqual({ rows: [] });
  });

  it("does not turn member access to a conversation into staff task access", async () => {
    expect(await read(world.member, [world.msg])).toEqual({ rows: [] });
    expect(await read(null, [world.msg])).toMatchObject({ code: "42501" });
  });

  it("retains task access for each current staff role, including a unit-scoped steward", async () => {
    for (const role of ["steward", "coordinator", "advisor", "admin", "vp"]) {
      const user = await person(world.org, world.chapter, role);
      const msg = await message(user);
      const task = await taskLink(user, msg, `Fictional ${role} task`);
      await c.query("update public.chapter_tasks set deleted_at=now(),deleted_by=$2 where id=$1", [task, user.id]);
      expect((await read(user, [msg])).rows).toEqual([expect.objectContaining({ task_id: task })]);
    }
  });

  it("rechecks chapter, organization membership, active organization and role on each read", async () => {
    const { admin, msg } = world;
    for (const sql of [
      "update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1",
      "update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1",
      "delete from public.member_role_chapters where user_id=$1",
      "update public.member_profiles set chapter_id=null where id=$1",
    ]) {
      await c.query("savepoint revoked");
      await c.query(sql, [admin.id]);
      expect(await read(admin, [msg]), sql).toEqual({ rows: [] });
      await c.query("rollback to savepoint revoked");
    }
    await c.query("update public.organizations set status='suspended' where id=$1", [world.org]);
    expect(await read(admin, [msg])).toEqual({ rows: [] });
  });

  it("omits redacted or learning-held messages and explicitly removed links", async () => {
    const { admin, msg, task } = world;
    await c.query("savepoint hidden");
    await c.query("update public.member_messages set learning_removal_held_at=now() where id=$1", [msg]);
    expect(await read(admin, [msg])).toEqual({ rows: [] });
    await c.query("rollback to savepoint hidden");
    const link = (await c.query("select id from public.chapter_task_attachments where task_id=$1", [task])).rows[0].id;
    expect(await call(admin, "select public.remove_chapter_task_attachment($1)", [link])).toHaveProperty("rows");
    expect(await read(admin, [msg])).toEqual({ rows: [] });
  });

  it("uses a bounded keyset page with one probe row and ignores duplicate input ids", async () => {
    const second = await message(world.admin);
    await taskLink(world.admin, second, "Another task");
    const ids = [world.msg, second];
    const all = await read(world.admin, ids);
    expect(all.rows).toHaveLength(2);
    expect(await read(world.admin, [...ids, ...ids])).toEqual(all);
    const page = await read(world.admin, ids, null, 1);
    expect(page.rows).toEqual(all.rows);
    expect((await read(world.admin, ids, page.rows[0].id, 1)).rows).toEqual([all.rows[1]]);
    expect(await read(world.admin, ids, all.rows[1].id, 1)).toEqual({ rows: [] });
  });

  it("refuses oversized input, null entries and invalid page sizes", async () => {
    for (const ids of [null, [null], Array.from({ length: 101 }, () => world.msg)]) {
      expect(await read(world.admin, ids)).toMatchObject({ code: "22023" });
    }
    for (const limit of [null, 0, 101]) {
      expect(await read(world.admin, [world.msg], null, limit)).toMatchObject({ code: "22023" });
    }
  });

  it("refuses a revoked session or insufficient MFA", async () => {
    expect(await read(world.admin, [world.msg], null, 100, { aal: "aal1" })).toMatchObject({ code: "42501" });
    await c.query("delete from auth.sessions where id=$1", [world.admin.session]);
    expect(await read(world.admin, [world.msg])).toMatchObject({ code: "42501" });
  });
});
