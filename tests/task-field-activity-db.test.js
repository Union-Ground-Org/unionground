// @vitest-environment node
import { serviceUpdateSection } from "./helpers/service-update-section.js";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseFunctions, helperFirst } from "../scripts/account-case-graph-inventory.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const FILE = "20261216120100_task_history_and_service_updates_part1.sql";
const batch = readFileSync(new URL(`../supabase/migrations/${FILE}`, import.meta.url), "utf8");
const sql = serviceUpdateSection(batch, "task_field_change_activity");
const fn = parseFunctions(sql).find(row => row.name === "private.audit_chapter_task_change");
const ACTIONS = ["priority_changed", "due_date_changed", "title_changed", "description_changed"];
const previousSql = readFileSync(new URL("../supabase/migrations/20261201084429_archive_chapter_task_cards.sql", import.meta.url), "utf8");
const actionsIn = value => [...value.match(/chapter_task_activity_action_check\s+check\s*\(action in\s*\(([\s\S]*?)\)\)/i)[1].matchAll(/'([a-z_]+)'/g)].map(row => row[1]);
const EXPECTED = [...actionsIn(previousSql), ...ACTIONS].sort();
const REVIEWED_DEFINITION_MD5 = "d7e646165235a878a20276acfca7367f";

describe("task field activity migration", () => {
  it("preserves the case-graph admission and a single existing audit trigger", () => {
    expect(batch.trim().startsWith("begin;")).toBe(true);
    expect(batch.trim().endsWith("commit;")).toBe(true);
    expect(helperFirst(fn.source)).toBe(true);
    expect(helperFirst(parseFunctions(sql).find(row => row.name === "private.notify_chapter_task_watchers").source)).toBe(true);
    expect(sql).not.toMatch(/(?:create|drop)\s+trigger/i);
    expect(actionsIn(sql).sort()).toEqual(EXPECTED);
    expect(sql).toContain("pg_catalog.to_regprocedure('private.audit_chapter_task_change()')");
    expect(sql).toContain("is distinct from 'b88c158e5fe85228a670c90498959535'");
  });

  it("records only a field name for each distinct change, with no value or text projection", () => {
    for (const [field, action] of [["priority", ACTIONS[0]], ["due_date", ACTIONS[1]], ["title", ACTIONS[2]], ["description", ACTIONS[3]]]) {
      const branch = fn.source.match(new RegExp(`if new\\.${field} is distinct from old\\.${field} then([\\s\\S]*?)end if;`))[1];
      expect(branch).toContain("(task_id, chapter_id, actor_id, action)");
      expect(branch).toContain(`'${action}'`);
      expect(branch).not.toMatch(/from_value|to_value|jsonb|digest|raise|notify|old\.|new\.(?:priority|due_date|title|description)/);
    }
    expect(sql).not.toMatch(/(?:grant|create\s+policy|alter\s+policy)/i);
    expect(sql).toContain("from public, anon, authenticated, service_role");
  });

  it("keeps the contract body pin distinct from the scoped full-definition lifecycle pin", () => {
    const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
    const body = fn.source;
    expect(contract.functions.find(row => row.sig === "private.audit_chapter_task_change()").sourceMd5)
      .toBe(createHash("md5").update(body).digest("hex"));
    expect(sql).toContain("('function', 'private', '', 'audit_chapter_task_change()'");
    expect(sql).toContain("pg_catalog.pg_get_functiondef(p.oid)");
    expect(sql).toContain(`'${REVIEWED_DEFINITION_MD5}'`);
    expect(sql.match(/insert into private\.account_lifecycle_trigger_review/g)).toHaveLength(1);
    expect(sql).not.toContain("'audit_chapter_task_change()', pg_catalog.md5(p.prosrc)");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("task field activity through the real task writers on an owned disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "task-field-activity-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });
  beforeEach(async () => {
    await c.query("begin; set local statement_timeout = '15s'");
    const org = { id: randomUUID(), chapter: `field-audit-${randomUUID().slice(0, 8)}` };
    const foreign = { id: randomUUID(), chapter: `field-audit-other-${randomUUID().slice(0, 8)}` };
    for (const entry of [org, foreign]) {
      await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [entry.id, entry.chapter]);
      await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98319)", [entry.chapter, entry.id]);
      await c.query("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General') on conflict do nothing", [entry.chapter]);
    }
    world = { org, foreign };
    for (const role of ["admin", "steward", "coordinator", "advisor", "vp", "member"]) world[role] = await person(org, role);
    world.outsider = await person(foreign, "admin");
    await migrateLegacyStewardFixtures(c);
  });
  afterEach(async () => { await c.query("rollback"); });

  async function person(org, role) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [user.id, org.chapter]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  async function call(user, text, values = [], aal = "aal2") {
    await c.query("savepoint actor_call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role; release savepoint actor_call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint actor_call; release savepoint actor_call");
      return { ok: false, code: error.code };
    }
  }
  async function success(...args) {
    const result = await call(...args);
    expect(result).toMatchObject({ ok: true });
    return result.rows;
  }
  async function create(fields = {}) {
    return (await success(world.admin, "select * from public.create_chapter_task($1::jsonb)", [JSON.stringify({ title: "Fictional meeting task", ...fields })]))[0];
  }
  const activity = async id => (await c.query("select action, actor_id, chapter_id, from_value, to_value from public.chapter_task_activity where task_id=$1 order by id", [id])).rows;
  const fields = (user, id, patch) => success(user, "select * from public.update_chapter_task_fields($1, $2::jsonb, null)", [id, JSON.stringify(patch)]);
  const content = async (user, id, title, description) => {
    // Keep PostgreSQL's full timestamp precision instead of decoding a JavaScript Date.
    const { updated_at } = (await c.query("select updated_at::text from public.chapter_tasks where id=$1", [id])).rows[0];
    return success(user, "select * from public.update_chapter_task_content($1, $2::timestamptz, $3::text, $4::text)", [id, updated_at, title, description]);
  };
  const changes = async id => (await activity(id)).filter(row => ACTIONS.includes(row.action));

  it("keeps creation as one created event, without inventing historical field changes", async () => {
    const task = await create({ description: "- [ ] Fictional checklist", priority: "high", due_date: "2030-12-31" });
    expect((await activity(task.id)).map(row => row.action)).toEqual(["created"]);
  });

  it.each(["admin", "steward", "coordinator", "advisor", "vp"])("records one metadata-only priority event for an authorized %s, and none for a no-op", async role => {
    const task = await create();
    await fields(world[role], task.id, { priority: "high" });
    await fields(world[role], task.id, { priority: "high" });
    expect(await changes(task.id)).toEqual([{ action: "priority_changed", actor_id: world[role].id, chapter_id: world.org.chapter, from_value: null, to_value: null }]);
  });

  it("records due date assignment and clearing once each, but not an unchanged null", async () => {
    const task = await create();
    await fields(world.admin, task.id, { due_date: "2030-12-31" });
    await fields(world.admin, task.id, { due_date: null });
    await fields(world.admin, task.id, { due_date: null });
    expect((await changes(task.id)).map(row => row.action)).toEqual(["due_date_changed", "due_date_changed"]);
    expect((await changes(task.id)).every(row => row.from_value === null && row.to_value === null)).toBe(true);
  });

  it("records title and description edits separately without retaining their text", async () => {
    const task = await create();
    await content(world.admin, task.id, "Fictional changed title", "Fictional protected description");
    await content(world.admin, task.id, "Fictional changed title", "Fictional protected description");
    expect((await changes(task.id)).map(row => row.action)).toEqual(["title_changed", "description_changed"]);
    expect((await changes(task.id)).every(row => row.from_value === null && row.to_value === null)).toBe(true);
  });

  it("persists a checklist tick as exactly one metadata-only description edit after retry", async () => {
    const task = await create({ description: "- [ ] Print the fictional agenda" });
    await content(world.admin, task.id, null, "- [x] Print the fictional agenda");
    await content(world.admin, task.id, null, "- [x] Print the fictional agenda");
    const current = (await c.query("select description from public.chapter_tasks where id=$1", [task.id])).rows[0];
    expect(current).toEqual({ description: "- [x] Print the fictional agenda" });
    expect(await changes(task.id)).toEqual([{ action: "description_changed", actor_id: world.admin.id, chapter_id: world.org.chapter, from_value: null, to_value: null }]);
  });

  it("keeps a four-field save and a checklist tick out of watcher notices and the weekly budget", async () => {
    const task = await create();
    const editor = world.coordinator;
    const watcher = world.member;
    await success(watcher, "select public.watch_chapter_task($1)", [task.id]);
    // Transport is enabled only inside this rolled-back disposable transaction.
    await c.query("update private.notification_controls set outbound_enabled=true");
    const counts = async () => (await c.query(`select count(distinct n.id)::int as notices,
      count(d.notification_id)::int as deliveries
      from public.member_notifications n
      left join public.member_notification_deliveries d on d.notification_id = n.id
      where n.user_id = $1 and n.copy_key = 'task.watched'`, [watcher.id])).rows[0];

    await fields(editor, task.id, { priority: "high", due_date: "2030-12-31",
      title: "Fictional meeting notes", description: "- [ ] Print the fictional agenda" });
    expect((await changes(task.id)).map(row => row.action)).toEqual(ACTIONS);
    expect(await counts()).toEqual({ notices: 0, deliveries: 0 });

    await content(editor, task.id, null, "- [x] Print the fictional agenda");
    const events = await changes(task.id);
    expect(events.map(row => row.action)).toEqual([...ACTIONS, "description_changed"]);
    expect(events.every(row => row.actor_id === editor.id)).toBe(true);
    expect(await counts()).toEqual({ notices: 0, deliveries: 0 });

    // Positive control: status still notifies once, even with a field edit.
    await fields(editor, task.id, { status: "in_progress", priority: "low" });
    expect(await counts()).toEqual({ notices: 1, deliveries: 1 });
    expect((await c.query(`select d.channel, d.status from public.member_notification_deliveries d
      join public.member_notifications n on n.id = d.notification_id
      where n.user_id = $1 and n.copy_key = 'task.watched'`, [watcher.id])).rows)
      .toEqual([{ channel: "email", status: "pending" }]);
  });

  it("keeps existing status activity while one multi-field write emits each changed field once", async () => {
    const task = await create();
    await fields(world.admin, task.id, { priority: "high", due_date: "2030-12-31", status: "in_progress" });
    await content(world.admin, task.id, "Another fictional title", "Another fictional description");
    expect((await changes(task.id)).map(row => row.action)).toEqual(ACTIONS);
    expect((await activity(task.id)).filter(row => row.action === "status_changed"))
      .toMatchObject([{ from_value: "to_do", to_value: "in_progress" }]);
  });

  it("leaves member and anonymous writes refused and adds no activity for refused writes", async () => {
    const task = await create();
    const before = await activity(task.id);
    for (const user of [world.member, null]) {
      expect(await call(user, "select * from public.update_chapter_task_fields($1, '{\"priority\":\"high\"}'::jsonb, null)", [task.id]))
        .toMatchObject({ ok: false, code: "42501" });
      expect(await call(user, "select * from public.update_chapter_task_content($1, null, 'Refused title', 'Refused description')", [task.id]))
        .toMatchObject({ ok: false, code: "42501" });
    }
    expect(await activity(task.id)).toEqual(before);
  });

  it("keeps cross-organization activity invisible and task writes refused", async () => {
    const task = await create();
    await fields(world.admin, task.id, { priority: "high" });
    expect(await success(world.outsider, "select action from public.chapter_task_activity where task_id=$1", [task.id])).toEqual([]);
    const before = await activity(task.id);
    expect(await call(world.outsider, "select * from public.update_chapter_task_fields($1, '{\"priority\":\"low\"}'::jsonb, null)", [task.id]))
      .toMatchObject({ ok: false });
    expect(await activity(task.id)).toEqual(before);
  });

  it("keeps MFA required and activity writes and the trigger function private", async () => {
    const task = await create();
    await c.query("update auth.sessions set aal='aal1' where id=$1", [world.admin.session]);
    expect(await call(world.admin, "select * from public.update_chapter_task_fields($1, '{\"priority\":\"high\"}'::jsonb, null)", [task.id], "aal1"))
      .toMatchObject({ ok: false, code: "42501" });
    expect(await changes(task.id)).toEqual([]);
    expect(await call(world.member, "insert into public.chapter_task_activity(task_id,chapter_id,action) values ($1,$2,'title_changed')", [task.id, world.org.chapter]))
      .toMatchObject({ ok: false, code: "42501" });
    for (const role of ["anon", "authenticated", "service_role"]) {
      const row = (await c.query("select has_function_privilege($1, 'private.audit_chapter_task_change()', 'EXECUTE') as allowed", [role])).rows[0];
      expect(row.allowed).toBe(false);
    }
  });

  it("keeps the exact trigger and constraint with a reviewed full lifecycle surface and no global issues", async () => {
    const trigger = (await c.query(`select tgname, tgenabled, tgtype::int from pg_catalog.pg_trigger
      where tgrelid='public.chapter_tasks'::regclass and tgfoid='private.audit_chapter_task_change()'::regprocedure`)).rows;
    expect(trigger).toEqual([{ tgname: "chapter_tasks_audit", tgenabled: "O", tgtype: 21 }]);
    const definition = (await c.query(`select pg_get_constraintdef(oid) as definition, convalidated from pg_catalog.pg_constraint
      where conrelid='public.chapter_task_activity'::regclass and conname='chapter_task_activity_action_check'`)).rows[0];
    expect(definition.convalidated).toBe(true);
    expect([...definition.definition.matchAll(/'([a-z_]+)'/g)].map(row => row[1]).sort()).toEqual(EXPECTED);
    const review = (await c.query(`select s.definition_hash as surface_hash, r.definition_hash as reviewed_hash,
      md5(pg_get_functiondef(p.oid)) as full_hash, md5(p.prosrc) as body_hash
      from private.account_lifecycle_trigger_surface() s
      join private.account_lifecycle_trigger_review r using (kind,schema_name,table_name,object_name)
      cross join pg_catalog.pg_proc p where p.oid='private.audit_chapter_task_change()'::regprocedure
      and s.kind='function' and s.schema_name='private' and s.table_name='' and s.object_name='audit_chapter_task_change()'`)).rows;
    expect(review).toHaveLength(1);
    expect(review[0]).toMatchObject({ surface_hash: REVIEWED_DEFINITION_MD5, reviewed_hash: REVIEWED_DEFINITION_MD5, full_hash: REVIEWED_DEFINITION_MD5 });
    expect(review[0].body_hash).not.toBe(review[0].full_hash);
    const issues = async () => (await c.query("select * from private.account_lifecycle_referential_action_trigger_issues()")).rows;
    expect(await issues()).toEqual([]);
    const otherReviews = async () => (await c.query(`select md5(coalesce(jsonb_agg(to_jsonb(r) order by kind,schema_name,table_name,object_name)::text,'')) as digest
      from private.account_lifecycle_trigger_review r
      where (kind,schema_name,table_name,object_name) <> ('function','private','','audit_chapter_task_change()')`)).rows[0].digest;
    const unrelated = await otherReviews();
    // Reproduce the original metadata error against the real global checker,
    // rather than comparing the review to the same wrong body-only expression.
    await c.query("savepoint body_only_review");
    await c.query(`update private.account_lifecycle_trigger_review set definition_hash=$1
      where kind='function' and schema_name='private' and table_name='' and object_name='audit_chapter_task_change()'`, [review[0].body_hash]);
    expect(await issues()).toEqual([{ schema_name: "private", table_name: "", trigger_name: "audit_chapter_task_change()", inventory_issue: "unreviewed-referential-action-trigger" }]);
    console.log("Task lifecycle negative control: real surface rejects body-only review", review[0]);
    await c.query("rollback to savepoint body_only_review; release savepoint body_only_review");
    expect(await issues()).toEqual([]);
    expect(await otherReviews()).toBe(unrelated);
  });
});
