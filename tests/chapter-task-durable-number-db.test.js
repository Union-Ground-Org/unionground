// @vitest-environment node
//
// BUG-UG-LOCAL-VERIFY-SCRIPTS-FAIL-BEFORE-TASK-EDITS-20261103 (#6982):
// verify:rpc probe 10 in the required DB lane. The whole verify:rpc suite
// stays quarantined behind ALLOW_ROLLBACK_SYNTHETIC_IDENTITIES (see
// TEST-UG-RPC-BEHAVIOUR-NO-FICTION-20260816), so this file carries its
// durable visible key check: hard-purging the highest-numbered task must not
// let create_chapter_task hand that number out again.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("chapter task numbers on a disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "chapter-task-durable-number-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  beforeEach(async () => {
    await c.query("begin");
    const org = { id: randomUUID(), chapter: `durable-number-${randomUUID().slice(0, 8)}` };
    const steward = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98317)", [org.chapter, org.id]);
    await c.query("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General') on conflict do nothing", [org.chapter]);
    await c.query("insert into auth.users(id,email) values ($1,$2)", [steward.id, `${steward.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, steward.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [steward.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [steward.id, org.chapter]);
    await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'steward',$2)", [org.id, steward.id]);
    await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2) on conflict do nothing", [steward.id, org.chapter]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), steward.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [steward.session, steward.id]);
    world = { org, steward };
  });
  afterEach(async () => { await c.query("rollback"); });

  async function create(title, workstream = "General") {
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
      { role: "authenticated", sub: world.steward.id, session_id: world.steward.session, aal: "aal2" })]);
    await c.query("set local role authenticated");
    const task = (await c.query(
      "select id, task_number, chapter_id from public.create_chapter_task(pg_catalog.jsonb_build_object('title', $1::text, 'workstream', $2::text))",
      [title, workstream],
    )).rows[0];
    await c.query("reset role");
    return task;
  }

  it("never reuses a hard-purged task's number", async () => {
    const first = await create("Durable key proof 1");
    expect(first.chapter_id).toBe(world.org.chapter);
    await c.query("delete from public.chapter_tasks where id = $1", [first.id]);
    const second = await create("Durable key proof 2");
    expect(Number(second.task_number)).toBeGreaterThan(Number(first.task_number));
  });

  it("archives a card out of ordinary reads and restores the same identity", async () => {
    const task = await create("Keep this archived card");
    await c.query("set local role authenticated");
    const archived = (await c.query("select public.soft_delete_chapter_task($1) as result", [task.id])).rows[0];
    expect(archived.result.id).toBe(task.id);
    expect((await c.query("select id from public.chapter_tasks where id = $1", [task.id])).rows).toEqual([]);
    const page = (await c.query("select * from public.list_archived_chapter_tasks()")).rows;
    expect(page).toMatchObject([{ id: task.id, title: "Keep this archived card", archived_at: expect.any(Date) }]);
    expect((await c.query("select public.restore_chapter_task($1) as result", [task.id])).rows[0].result).toMatchObject({
      id: task.id,
      restored: true,
      task: { id: task.id, deleted_at: null },
    });
    expect((await c.query("select * from public.list_archived_chapter_tasks()")).rows).toEqual([]);
    const current = (await c.query("select id,task_number from public.chapter_tasks where id=$1", [task.id])).rows[0];
    expect(current).toEqual({ id: task.id, task_number: task.task_number });
  });

  it("keeps an empty workstream's identity and archived tasks when an older client removes it", async () => {
    const sourceId = randomUUID();
    const targetId = (await c.query(
      "select id from public.chapter_workstreams where chapter_id = $1 and name = 'General'", [world.org.chapter],
    )).rows[0].id;
    const name = "Bargaining";
    await c.query("insert into public.chapter_workstreams(id, chapter_id, name) values ($1, $2, $3)", [sourceId, world.org.chapter, name]);
    const task = await create("Keep the original workstream", name);
    await c.query("set local role authenticated");
    await c.query("savepoint before_archive_attempt");
    await expect(c.query("select public.archive_empty_chapter_workstream($1)", [sourceId]))
      .rejects.toMatchObject({ code: "PT409", detail: "workstream_archive_not_empty" });
    await c.query("rollback to savepoint before_archive_attempt");
    await c.query("select public.soft_delete_chapter_task($1)", [task.id]);
    expect((await c.query("select public.merge_chapter_workstreams($1, $2, 0) result", [sourceId, targetId])).rows[0].result)
      .toMatchObject({ targetId, removedName: name, movedTasks: 0 });
    expect((await c.query("select id from public.chapter_workstreams where id = $1", [sourceId])).rows).toEqual([]);
    expect((await c.query("select public.ensure_chapter_default_workstream() result")).rows[0].result)
      .toEqual([{ id: targetId, name: "General" }]);
    expect((await c.query("select public.list_archived_chapter_workstreams() result")).rows[0].result)
      .toEqual({ rows: [{ id: sourceId, name }], hasMore: false });
    await c.query("reset role");
    expect((await c.query("select workstream, deleted_at from public.chapter_tasks where id = $1", [task.id])).rows[0])
      .toEqual({ workstream: name, deleted_at: expect.any(Date) });
    expect((await c.query("select archived_at, archived_by from public.chapter_workstreams where id = $1", [sourceId])).rows[0])
      .toEqual({ archived_at: expect.any(Date), archived_by: world.steward.id });
    const broadcast = (await c.query(`select payload from realtime.messages
      where topic = $1 and event = 'DELETE' and payload->'old_record'->>'id' = $2`,
    [`chapter-tasks:${world.org.chapter}`, sourceId])).rows[0];
    // realtime.send stamps its own message id into every payload.
    expect(broadcast?.payload).toEqual({
      id: expect.any(String),
      operation: "DELETE", table: "chapter_workstreams", record: null, old_record: { id: sourceId, name },
    });
    await c.query("set local role authenticated");
    expect((await c.query("select public.restore_chapter_task($1) result", [task.id])).rows[0].result)
      .toMatchObject({ restored: true, task: { id: task.id, workstream: name, deleted_at: null } });
    expect((await c.query("select name from public.chapter_workstreams where id = $1", [sourceId])).rows)
      .toEqual([{ name }]);
    expect((await c.query("select public.list_archived_chapter_workstreams() result")).rows[0].result)
      .toEqual({ rows: [], hasMore: false });
  });

  it("lets current chapter staff page and restore archives and refuses other chapters' IDs", async () => {
    const foreignChapter = `${world.org.chapter}-other`;
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98318)",
      [foreignChapter, world.org.id]);
    const [source, foreign] = [randomUUID(), randomUUID()];
    await c.query(`insert into public.chapter_workstreams(id, chapter_id, name, archived_at) values
      ($1, $2, 'First archived workstream', now()), ($3, $4, 'Other chapter archive', now())`,
    [source, world.org.chapter, foreign, foreignChapter]);
    await c.query(`insert into public.chapter_workstreams(chapter_id, name, archived_at)
      select $1, 'Workstream ' || lpad(n::text, 2, '0'), now() from generate_series(1, 50) n`, [world.org.chapter]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
      { role: "authenticated", sub: world.steward.id, session_id: world.steward.session, aal: "aal2" })]);
    await c.query("set local role authenticated");
    const first = (await c.query("select public.list_archived_chapter_workstreams() result")).rows[0].result;
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]).toEqual({ id: source, name: "First archived workstream" });
    expect(first.hasMore).toBe(true);
    const cursor = first.rows.at(-1);
    const second = (await c.query("select public.list_archived_chapter_workstreams($1, $2) result", [cursor.name, cursor.id]))
      .rows[0].result;
    expect(second.rows.map((row) => row.name)).toEqual(["Workstream 50"]);
    expect(second.hasMore).toBe(false);
    await c.query("savepoint before_cross_chapter_restore");
    await expect(c.query("select public.restore_chapter_workstream($1)", [foreign])).rejects.toMatchObject({ code: "22023" });
    await c.query("rollback to savepoint before_cross_chapter_restore");
    expect((await c.query("select public.restore_chapter_workstream($1) result", [source])).rows[0].result)
      .toEqual({ id: source, name: "First archived workstream", restored: true });
  });

  it("requires a full MFA session for the workstream archive read and writes", async () => {
    const id = randomUUID();
    await c.query("insert into public.chapter_workstreams(id, chapter_id, name) values ($1, $2, 'An empty workstream')",
      [id, world.org.chapter]);
    await c.query("update auth.sessions set aal = 'aal1' where id = $1", [world.steward.session]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
      { role: "authenticated", sub: world.steward.id, session_id: world.steward.session, aal: "aal1" })]);
    await c.query("set local role authenticated");
    for (const [sql, values] of [
      ["select public.list_archived_chapter_workstreams()", []],
      ["select public.archive_empty_chapter_workstream($1)", [id]],
      ["select public.restore_chapter_workstream($1)", [id]],
    ]) {
      await c.query("savepoint before_mfa_refusal");
      await expect(c.query(sql, values)).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback to savepoint before_mfa_refusal");
      await c.query("release savepoint before_mfa_refusal");
    }
  });

  it("refuses archived lists and changes without the task removal grant", async () => {
    const task = await create("Keep this private to archive operators");
    const select = async (command, values = []) => {
      await c.query("savepoint check_permission");
      try {
        await expect(c.query(command, values)).rejects.toMatchObject({ code: "42501" });
      } finally {
        await c.query("rollback to savepoint check_permission");
        await c.query("release savepoint check_permission");
      }
    };
    const member = randomUUID();
    await c.query("insert into auth.users(id,email) values ($1,$2)", [member, `${member}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [world.org.id, member]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [member, world.org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [member, world.org.chapter]);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: member, aal: "aal1" })]);
    await c.query("set local role authenticated");
    await select("select * from public.list_archived_chapter_tasks()");
    await select("select public.soft_delete_chapter_task($1)", [task.id]);
    await select("select public.restore_chapter_task($1)", [task.id]);
  });
});
