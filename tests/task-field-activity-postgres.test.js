// @vitest-environment node
// Isolated PostgreSQL trigger/DDL proof. The case-graph and auth dependencies
// are fixture adapters; real task-writer/MFA coverage belongs to the separate
// task-field-activity-db.test.js on the full disposable application schema.
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { offlinePostgres } from "./tamarack-postgres-helper.mjs";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const candidate = serviceUpdateSection(read("supabase/migrations/20261216120100_task_history_and_service_updates_part1.sql"), "task_field_change_activity");
const rollback = serviceUpdateSection(read("supabase/rollback/20261216120100_task_history_and_service_updates_part1.sql"), "task_field_change_activity");
// The two trigger functions as they stood before the migration under test.
const { audit: original, watchers: originalWatcher } = JSON.parse(read("tests/task-field-activity-predecessors.json"));
const initial = read("supabase/migrations/20260802190831_standard_task_contract.sql");
const readPolicy = initial.match(/create policy chapter_task_activity_select_board[\s\S]*?;/)[0];
const oldConstraint = read("supabase/migrations/20261201084429_archive_chapter_task_cards.sql")
  .match(/alter table public\.chapter_task_activity drop constraint chapter_task_activity_action_check;[\s\S]*?\n {2}\)\);/)[0];
const ACTIONS = ["priority_changed", "due_date_changed", "title_changed", "description_changed"];

describe("task field audit in isolated PostgreSQL", () => {
  let db;
  let c;
  let actor;
  let outsider;
  let task;
  beforeAll(async () => {
    db = await offlinePostgres();
    c = db.client;
    await c.query(`
      create role authenticated; create role anon; create role service_role;
      create schema auth; create schema private;
      grant usage on schema auth, public to authenticated, anon, service_role;
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
      create function private.lock_case_graph(uuid[], uuid[]) returns void language sql as
        $$select pg_advisory_xact_lock(13580)$$;
      create table public.member_profiles(id uuid primary key, chapter_id text);
      create table public.chapter_tasks(
        id uuid primary key, chapter_id text, title text, description text,
        priority text, due_date date, status text, assignee_id uuid,
        task_type text, blocked boolean, workstream text, deleted_at timestamptz,
        updated_by uuid, deleted_by uuid, created_by uuid,
        checklist_done integer default 0, checklist_total integer default 0
      );
      create table public.chapter_task_activity(
        id bigint generated always as identity primary key,
        task_id uuid references public.chapter_tasks(id), chapter_id text,
        actor_id uuid, action text, from_value text, to_value text,
        created_at timestamptz default now(),
        constraint chapter_task_activity_action_check check(action in ('created'))
      );
      create table private.account_lifecycle_trigger_review(
        kind text, schema_name text, table_name text, object_name text, definition_hash text,
        primary key(kind,schema_name,table_name,object_name)
      );
      alter table public.chapter_task_activity enable row level security;
      revoke all on public.chapter_task_activity from public, anon, authenticated, service_role;
      grant select on public.chapter_task_activity to authenticated;
      grant select on public.member_profiles, public.chapter_tasks to authenticated;
      ${oldConstraint}
      ${readPolicy}
      ${original};
      ${originalWatcher};
      revoke all on function private.audit_chapter_task_change() from public, anon, authenticated, service_role;
      create trigger chapter_tasks_audit after insert or update on public.chapter_tasks
        for each row execute function private.audit_chapter_task_change();
    `);
  }, 120_000);
  afterAll(async () => { await db?.close(); });
  beforeEach(async () => {
    await c.query("begin; set local search_path = ''; set local statement_timeout = '10s'");
    actor = randomUUID(); outsider = randomUUID(); task = randomUUID();
    await c.query("insert into public.member_profiles values ($1,'fictional-a'),($2,'fictional-b')", [actor, outsider]);
    await c.query("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
    await c.query(`insert into private.account_lifecycle_trigger_review values
      ('function','private','','unrelated_fixture_review()','unchanged-review-fixture')`);
    await c.query(candidate);
    await c.query(`insert into public.chapter_tasks(id,chapter_id,title,description,priority,status,task_type,blocked,workstream,created_by,updated_by)
      values ($1,'fictional-a','Original title','- [ ] Fictional checklist','medium','to_do','general',false,'General',$2,$2)`, [task, actor]);
  });
  afterEach(async () => { await c.query("rollback"); });
  const rows = async () => (await c.query("select action,actor_id,chapter_id,from_value,to_value from public.chapter_task_activity where task_id=$1 order by id", [task])).rows;
  const changes = async () => (await rows()).filter(row => ACTIONS.includes(row.action));

  it("does not backfill field events on creation or a no-op write", async () => {
    await c.query("update public.chapter_tasks set title=title,description=description,priority=priority,due_date=due_date where id=$1", [task]);
    expect((await rows()).map(row => row.action)).toEqual(["created"]);
  });

  it.each([
    ["priority", "'high'", "priority_changed"],
    ["due_date", "'2030-12-31'::date", "due_date_changed"],
    ["title", "'Fictional changed title'", "title_changed"],
    ["description", "'Fictional changed description'", "description_changed"],
  ])("emits one metadata-only %s event and none on retry", async (field, value, action) => {
    // The identifiers and expressions above are fixed fixture literals.
    const update = `update public.chapter_tasks set ${field}=${value} where id=$1`;
    await c.query(update, [task]);
    await c.query(update, [task]);
    expect(await changes()).toEqual([{ action, actor_id: actor, chapter_id: "fictional-a", from_value: null, to_value: null }]);
  });

  it("records clearing a due date once and nothing for a repeated null", async () => {
    await c.query("update public.chapter_tasks set due_date='2030-12-31' where id=$1", [task]);
    await c.query("update public.chapter_tasks set due_date=null where id=$1", [task]);
    await c.query("update public.chapter_tasks set due_date=null where id=$1", [task]);
    expect((await changes()).map(row => row.action)).toEqual(["due_date_changed", "due_date_changed"]);
    expect((await changes()).every(row => row.from_value === null && row.to_value === null)).toBe(true);
  });

  it("records one description event when a checklist write also changes its counters", async () => {
    await c.query("update public.chapter_tasks set description='- [x] Fictional checklist',checklist_done=1,checklist_total=1 where id=$1", [task]);
    await c.query("update public.chapter_tasks set checklist_done=1,checklist_total=1 where id=$1", [task]);
    expect((await changes()).map(row => row.action)).toEqual(["description_changed"]);
  });

  it("records all four changes once in a single row write while keeping prior status semantics", async () => {
    await c.query(`update public.chapter_tasks set priority='high',due_date='2030-12-31',title='New title',
      description='New description',status='in_progress' where id=$1`, [task]);
    expect((await changes()).map(row => row.action)).toEqual(ACTIONS);
    expect((await rows()).filter(row => row.action === "status_changed"))
      .toEqual([{ action: "status_changed", actor_id: actor, chapter_id: "fictional-a", from_value: "to_do", to_value: "in_progress" }]);
    expect((await changes()).every(row => row.from_value === null && row.to_value === null)).toBe(true);
  });

  it("keeps the existing activity read policy chapter-scoped and denies direct client writes", async () => {
    await c.query("update public.chapter_tasks set title='Changed' where id=$1", [task]);
    await c.query("set local role authenticated");
    expect((await c.query("select action from public.chapter_task_activity where task_id=$1 order by id", [task])).rows)
      .toEqual([{ action: "created" }, { action: "title_changed" }]);
    await c.query("select set_config('request.jwt.claim.sub',$1,true)", [outsider]);
    expect((await c.query("select action from public.chapter_task_activity where task_id=$1", [task])).rows).toEqual([]);
    await c.query("savepoint no_direct_write");
    await expect(c.query("insert into public.chapter_task_activity(task_id,chapter_id,action) values ($1,'fictional-a','title_changed')", [task]))
      .rejects.toMatchObject({ code: "42501" });
    await c.query("rollback to savepoint no_direct_write; reset role");
  });

  it("retains one exact trigger and pins the new function in its lifecycle review", async () => {
    const bindings = (await c.query(`select tgname,tgtype::int,tgenabled from pg_catalog.pg_trigger
      where tgrelid='public.chapter_tasks'::regclass and tgfoid='private.audit_chapter_task_change()'::regprocedure`)).rows;
    expect(bindings).toEqual([{ tgname: "chapter_tasks_audit", tgtype: 21, tgenabled: "O" }]);
    const installed = (await c.query(`select p.prosrc,pg_catalog.pg_get_functiondef(p.oid) as definition,r.definition_hash from pg_catalog.pg_proc p
      join private.account_lifecycle_trigger_review r on r.object_name='audit_chapter_task_change()'
      where p.oid='private.audit_chapter_task_change()'::regprocedure`)).rows[0];
    expect(installed.definition_hash).toBe(createHash("md5").update(installed.definition).digest("hex"));
    expect(installed.definition_hash).toBe("d7e646165235a878a20276acfca7367f");
    const expected = JSON.parse(read("scripts/db-contract.json")).functions.find(row => row.sig === "private.audit_chapter_task_change()");
    expect(expected.sourceMd5).toBe(createHash("md5").update(installed.prosrc).digest("hex"));
    expect(expected.sourceMd5).not.toBe(installed.definition_hash);
    expect((await c.query(`select definition_hash from private.account_lifecycle_trigger_review
      where kind='function' and schema_name='private' and table_name='' and object_name='unrelated_fixture_review()'`)).rows)
      .toEqual([{ definition_hash: "unchanged-review-fixture" }]);
    for (const role of ["authenticated", "anon", "service_role"]) {
      expect((await c.query("select has_function_privilege($1,'private.audit_chapter_task_change()','EXECUTE') as allowed", [role])).rows)
        .toEqual([{ allowed: false }]);
    }
  });

  it("restores the prior trigger functions after a write, retaining history through reapplication", async () => {
    await c.query("update public.chapter_tasks set priority='high' where id=$1", [task]);
    const history = await rows();
    expect(history.map(row => row.action)).toEqual(["created", "priority_changed"]);
    await c.query(rollback);
    for (const prior of [original, originalWatcher]) {
      const name = prior.match(/FUNCTION private\.(\w+\(\))/)[1];
      const restored = (await c.query(`select pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.' || $1)) as source,
        definition_hash from private.account_lifecycle_trigger_review
        where kind='function' and schema_name='private' and table_name='' and object_name=$1`, [name])).rows;
      expect(restored).toEqual([{ source: prior, definition_hash: createHash("md5").update(prior).digest("hex") }]);
    }
    await c.query("update public.chapter_tasks set priority='low' where id=$1", [task]);
    expect(await rows()).toEqual(history);
    await c.query(candidate);
    await c.query("update public.chapter_tasks set priority='high' where id=$1", [task]);
    expect((await rows()).map(row => row.action)).toEqual(["created", "priority_changed", "priority_changed"]);
  });

  it("refuses a changed predecessor instead of silently replacing it", async () => {
    await c.query("savepoint drift");
    await expect(c.query(candidate)).rejects.toMatchObject({ message: "task field audit predecessor changed" });
    await c.query("rollback to savepoint drift");
  });
});
