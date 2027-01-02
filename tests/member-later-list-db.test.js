// @vitest-environment node
//
// #13582 REQ-UG-MESSAGES-LATER-LIST-FOR-SAVED-MESSAGES-20261209: saved
// messages get a home, Later, in three parts (In progress, Archived,
// Completed). Saving puts a message In progress; a person moves it between
// parts or removes it; a removed message leaves Later and no body is kept;
// the list and its counts show only what the person can still read.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";
import { stripComments } from "./helpers/migration.js";

const FILE = "20261210145000_later_list_for_saved_messages.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const code = stripComments(sql);
const functions = parseFunctions(sql);
const source = (name) => functions.find((fn) => fn.name === name)?.source ?? "";

describe("Later list migration (offline)", () => {
  it("is one atomic migration written after the learning-period and export definitions it re-emits", () => {
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(FILE.slice(0, 14) > "20261210144900").toBe(true);
    for (const name of ["public.toggle_member_saved_message", "private.learning_undo_message_mark",
      "private.account_lifecycle_export_member_saved_messages"]) {
      expect(code, name).toContain(`'${name}(`);
    }
  });

  it("takes the case-graph gate first in every writer, and the shared read admission in both readers", () => {
    for (const name of ["public.set_member_later_status", "public.remove_member_later_item", "public.toggle_member_saved_message"]) {
      expect(helperFirst(source(name)), name).toBe(true);
    }
    for (const name of ["public.list_member_later", "public.count_member_later"]) {
      expect(source(name), name).toMatch(/^\s*begin\s+perform private\.lock_case_graph_read\(\);/);
    }
  });

  it("shows only rows the person can still read, with no removed body, in the list, the counts and both writes", () => {
    const visible = source("private.member_later_visible");
    expect(visible).toContain("private.can_read_message_source(");
    expect(visible).toContain("m.redacted_at is null");
    expect(visible).toContain("private.member_pin_session_restricted()");
    for (const name of ["public.list_member_later", "public.count_member_later", "public.set_member_later_status"]) {
      expect(source(name), name).toContain("private.member_later_visible(caller,");
    }
    // The saved row still holds no message text, and the journal image never does.
    expect(code).not.toMatch(/alter table public\.member_saved_messages[^;]*\bbody\b/);
    expect(source("public.remove_member_later_item")).not.toMatch(/\bbody\b/);
  });

  it("journals a removal from Later as the menu's unsave, with the part it was in", () => {
    for (const name of ["public.remove_member_later_item", "public.toggle_member_saved_message"]) {
      expect(source(name), name).toMatch(/private\.learning_journal_append\('message_unsave'/);
      expect(source(name), name).toContain("'status', gone.status");
    }
    expect(source("private.learning_undo_message_mark")).toContain("coalesce(image ->> 'status', 'in_progress')");
  });

  it("journals a move between parts as its own reversible kind, with no message text in its image", () => {
    expect(source("public.set_member_later_status")).toMatch(/private\.learning_journal_append\('message_later_move'/);
    expect(code).toMatch(/\('message_later_move', 'messages', 'reverse', 'public\.member_saved_messages', false, 'private\.learning_undo_message_mark',\s+array\['live', 'owner_id', 'source_kind', 'private_message_id', 'channel_post_id', 'task_message_id', 'saved_at',\s+'status', 'status_changed_at'\]::text\[\]/);
    expect(code).toMatch(/set before_image_columns = before_image_columns \|\| array\['status', 'status_changed_at'\]::text\[\]\s+where action_kind = 'message_unsave';/);
  });

  it("hands the undo engine before states in the mark-state shape, so chains of entries undo (#13802)", () => {
    // The engine checks each older entry's after-fingerprint against the state
    // the newer entries project, and learning_message_mark_state holds no part.
    expect(code).not.toMatch(/function private\.learning_message_mark_state/);
    const undo = source("private.learning_undo_message_mark");
    expect(undo).toContain("return image - 'status' - 'status_changed_at';");
    expect(undo).not.toMatch(/\n\s+return image;/);
    // A move's image is the whole saved row plus its part, and its check reads
    // the projected state, not the live row a newer unsave has taken away.
    expect(source("public.set_member_later_status")).toMatch(/previous := private\.learning_message_mark_state\('public\.member_saved_messages', p_id\)\s+\|\| pg_catalog\.jsonb_build_object\('status', saved\.status/);
    expect(undo).toContain("p_entry -> 'projected_state' ->> 'live'");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the Later list on a disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "member-later-list-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  async function call(text, values = [], user = null) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user
        ? { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }
        : { role: "anon" })]);
      await c.query(user ? "set local role authenticated" : "set local role anon");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.rows[0] ? Object.values(result.rows[0])[0] : undefined;
  };
  const q = async (text, values = []) => (await c.query(text, values)).rows;

  async function person(org, role, name) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, org.chapter, name]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role === "steward" ? "steward" : "admin"]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role === "steward" ? "steward" : "admin", org.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  beforeEach(async () => {
    await c.query("begin");
    await releaseLearningPeriodHold(c);
    const org = { id: randomUUID(), chapter: `later-list-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98582)", [org.chapter, org.id]);
    world = {
      org,
      admin: await person(org, "admin", "Proof Admin"),
      steward: await person(org, "steward", "Proof Steward"),
      member: await person(org, "member", "Proof Member"),
      other: await person(org, "member", "Proof Other"),
    };
    await migrateLegacyStewardFixtures(c);
    world.conversation = (await q(`insert into public.member_conversations(user_id, title, steward_user_id, organization_id)
      values ($1, 'Proof conversation', $2, $3) returning id`, [world.member.id, world.steward.id, org.id]))[0].id;
  });
  afterEach(async () => { await c.query("rollback"); });

  const send = async (user, body) => one("select public.send_member_message($1, $2) as r", [world.conversation, body], user);
  const sentId = async (body) => (await q("select id from public.member_messages where conversation_id = $1 and body = $2", [world.conversation, body]))[0].id;
  const save = (user, id) => one("select public.toggle_member_saved_message('private', $1) as r", [id], user);
  const counts = (user) => one("select public.count_member_later() as r", [], user);
  const list = (user, status, before = null, limit = 50) =>
    one("select public.list_member_later($1, $2, $3, $4) as r", [status, before?.savedAt ?? null, before?.id ?? null, limit], user);
  const setStatus = (user, id, status) => call("select public.set_member_later_status($1, $2) as r", [id, status], user);
  const remove = (user, id) => one("select public.remove_member_later_item($1) as r", [id], user);

  it("puts a saved message In progress, with who wrote it, where, when and its first line", async () => {
    await send(world.member, "Swap list is due Thursday\nSecond line stays out");
    const id = await sentId("Swap list is due Thursday\nSecond line stays out");
    const saved = await save(world.member, id);
    expect(saved).toMatchObject({ saved: true });
    expect(await counts(world.member)).toEqual({ inProgress: 1, archived: 0, completed: 0 });
    const page = await list(world.member, "in_progress");
    expect(page.next).toBeNull();
    expect(page.counts).toEqual({ inProgress: 1, archived: 0, completed: 0 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: saved.id, status: "in_progress", sourceKind: "private", messageId: id, targetId: world.conversation,
      place: "Proof conversation", firstLine: "Swap list is due Thursday", statusChangedAt: null,
    });
    expect(page.items[0].author).toBeTruthy();
    expect(page.items[0].sentAt).toBeTruthy();
    expect(await list(world.member, "archived")).toMatchObject({ items: [], next: null });
  });

  // #14116: a saved row's task title and first line stayed readable after the
  // person lost the chapter or organization it came from. Hidden while access
  // is absent, never deleted: it shows again when access returns and can still
  // be removed.
  it("hides saved rows while the person's chapter or organization membership is revoked or the organization suspended", async () => {
    await send(world.member, "Bring the sign-in sheet");
    const direct = await save(world.member, await sentId("Bring the sign-in sheet"));
    const task = randomUUID();
    await c.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values($1,'General',$2)", [world.org.chapter, world.admin.id]);
    await c.query("insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by) values ($1,$2,'Phone bank follow-up',$3,$3)", [task, world.org.chapter, world.steward.id]);
    const taskMessage = (await q(`insert into public.chapter_task_messages(task_id,chapter_id,sender_id,recipient_id,body)
      values ($1,$2,$3,$4,'Call list attached') returning id`, [task, world.org.chapter, world.steward.id, world.member.id]))[0].id;
    const taskSaved = await one("select public.toggle_member_saved_message('task', $1) as r", [taskMessage], world.member);
    expect(taskSaved).toMatchObject({ saved: true });
    const shown = async () => (await list(world.member, "in_progress")).items.map((item) => [item.place, item.firstLine]).sort();
    const visible = [["Phone bank follow-up", "Call list attached"], ["Proof conversation", "Bring the sign-in sheet"]];
    expect(await shown()).toEqual(visible);
    expect(await counts(world.member)).toEqual({ inProgress: 2, archived: 0, completed: 0 });
    const lapses = [
      ["chapter membership", "update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1",
        "update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1", world.member.id],
      ["organization membership", "update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1",
        "update public.organization_memberships set status='active', revoked_at=null where user_id=$1", world.member.id],
      ["organization", "update public.organizations set status='suspended' where id=$1",
        "update public.organizations set status='active' where id=$1", world.org.id],
    ];
    for (const [what, lapse, restore, key] of lapses) {
      await c.query(lapse, [key]);
      expect((await q("select chapter_id from public.member_profiles where id=$1", [world.member.id]))[0].chapter_id, what).toBe(world.org.chapter);
      expect(await shown(), what).toEqual([]);
      expect(await counts(world.member), what).toEqual({ inProgress: 0, archived: 0, completed: 0 });
      expect(await setStatus(world.member, direct.id, "archived"), what).toMatchObject({ ok: false, code: "22023" });
      expect((await q("select count(*)::int as n from public.member_saved_messages where owner_id=$1", [world.member.id]))[0].n, what).toBe(2);
      await c.query(restore, [key]);
      expect(await shown(), what).toEqual(visible);
    }
    // A hidden row can still be removed.
    await c.query("update public.organizations set status='suspended' where id=$1", [world.org.id]);
    expect(await remove(world.member, taskSaved.id)).toBeTruthy();
    await c.query("update public.organizations set status='active' where id=$1", [world.org.id]);
    expect(await shown()).toEqual([["Proof conversation", "Bring the sign-in sheet"]]);
  });

  // #14116: a person moved to a chapter of another organization. The saved
  // task row from the old chapter shows no title or first line there, even
  // with the old memberships still active, and nothing is deleted: it shows
  // again on moving back. A saved direct message follows conversation
  // participation, which the move does not end.
  it("hides a saved task row while the person stands in another organization's chapter", async () => {
    await send(world.member, "Bring the turf map");
    await save(world.member, await sentId("Bring the turf map"));
    const task = randomUUID();
    await c.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values($1,'General',$2)", [world.org.chapter, world.admin.id]);
    await c.query("insert into public.chapter_tasks(id,chapter_id,title,created_by,updated_by) values ($1,$2,'Canvass follow-up',$3,$3)", [task, world.org.chapter, world.steward.id]);
    const taskMessage = (await q(`insert into public.chapter_task_messages(task_id,chapter_id,sender_id,recipient_id,body)
      values ($1,$2,$3,$4,'Walk list attached') returning id`, [task, world.org.chapter, world.steward.id, world.member.id]))[0].id;
    const taskSaved = await one("select public.toggle_member_saved_message('task', $1) as r", [taskMessage], world.member);
    expect(taskSaved).toMatchObject({ saved: true });
    const shown = async () => (await list(world.member, "in_progress")).items.map((item) => [item.place, item.firstLine]).sort();
    const direct = ["Proof conversation", "Bring the turf map"];
    expect(await shown()).toEqual([["Canvass follow-up", "Walk list attached"], direct]);

    const elsewhere = { id: randomUUID(), chapter: `later-move-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [elsewhere.id, elsewhere.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98583)", [elsewhere.chapter, elsewhere.id]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [elsewhere.id, world.member.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [world.member.id, elsewhere.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [world.member.id, elsewhere.chapter]);
    const leftActive = await q(`select (select count(*)::int from public.member_chapter_memberships where user_id=$1 and chapter_id=$2 and status='active') as chapter,
      (select count(*)::int from public.organization_memberships where user_id=$1 and organization_id=$3 and status='active') as organization`,
    [world.member.id, world.org.chapter, world.org.id]);
    expect(leftActive[0]).toEqual({ chapter: 1, organization: 1 });

    const page = await list(world.member, "in_progress");
    expect(page.items.map((item) => [item.place, item.firstLine])).toEqual([direct]);
    expect(JSON.stringify(page)).not.toMatch(/Canvass follow-up|Walk list attached/);
    expect(await counts(world.member)).toEqual({ inProgress: 1, archived: 0, completed: 0 });
    expect(await setStatus(world.member, taskSaved.id, "archived")).toMatchObject({ ok: false, code: "22023" });
    expect((await q("select count(*)::int as n from public.member_saved_messages where owner_id=$1", [world.member.id]))[0].n).toBe(2);

    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [world.member.id, world.org.chapter]);
    expect(await shown()).toEqual([["Canvass follow-up", "Walk list attached"], direct]);
    // Moved again, the hidden row can still be removed.
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [world.member.id, elsewhere.chapter]);
    expect(await remove(world.member, taskSaved.id)).toBeTruthy();
    await c.query("update public.member_profiles set chapter_id=$2 where id=$1", [world.member.id, world.org.chapter]);
    expect(await shown()).toEqual([direct]);
  });

  it("moves a row between parts, changes nothing when it is already there, and keeps the menu's saved mark", async () => {
    await send(world.member, "Please read the new bylaws draft");
    const id = await sentId("Please read the new bylaws draft");
    const saved = await save(world.member, id);
    const archived = await setStatus(world.member, saved.id, "archived");
    expect(archived).toMatchObject({ ok: true, rows: [{ r: { id: saved.id, status: "archived" } }] });
    const stamp = async () => (await q("select status_changed_at from public.member_saved_messages where id = $1", [saved.id]))[0].status_changed_at;
    const first = await stamp();
    expect(first).toBeTruthy();
    expect(await setStatus(world.member, saved.id, "archived")).toMatchObject({ ok: true, rows: [{ r: { status: "archived" } }] });
    expect(await stamp()).toEqual(first);
    expect(await counts(world.member)).toEqual({ inProgress: 0, archived: 1, completed: 0 });
    expect((await setStatus(world.member, saved.id, "completed")).rows[0].r.status).toBe("completed");
    expect(await counts(world.member)).toEqual({ inProgress: 0, archived: 0, completed: 1 });
    expect((await one("select public.get_member_message_actions('private', $1) as r", [id], world.member)).saved).toBe(true);
    expect(await setStatus(world.member, saved.id, "done")).toMatchObject({ ok: false, code: "22023" });
    expect(await setStatus(world.member, saved.id, null)).toMatchObject({ ok: false, code: "22023" });
  });

  it("removes a row by its own id from any part, once", async () => {
    await send(world.member, "Remove me from Later");
    const id = await sentId("Remove me from Later");
    const saved = await save(world.member, id);
    await setStatus(world.member, saved.id, "archived");
    expect(await remove(world.member, saved.id)).toEqual({ removed: true });
    expect(await remove(world.member, saved.id)).toEqual({ removed: false });
    expect(await counts(world.member)).toEqual({ inProgress: 0, archived: 0, completed: 0 });
    expect((await one("select public.get_member_message_actions('private', $1) as r", [id], world.member)).saved).toBe(false);
  });

  it("never lets one person read, move or remove another person's saved row", async () => {
    await send(world.member, "Mine alone");
    const id = await sentId("Mine alone");
    const saved = await save(world.member, id);
    expect(await counts(world.other)).toEqual({ inProgress: 0, archived: 0, completed: 0 });
    expect((await list(world.other, "in_progress")).items).toEqual([]);
    expect(await setStatus(world.other, saved.id, "archived")).toMatchObject({ ok: false, code: "22023" });
    expect(await remove(world.other, saved.id)).toEqual({ removed: false });
    expect((await q("select status from public.member_saved_messages where id = $1", [saved.id]))[0].status).toBe("in_progress");
    expect(await call("select public.count_member_later() as r")).toMatchObject({ ok: false });
    expect(await call("select public.list_member_later('in_progress') as r")).toMatchObject({ ok: false });
  });

  it("drops a removed message from the list and the counts, keeping no body", async () => {
    await send(world.member, "Gone marker-13582");
    const id = await sentId("Gone marker-13582");
    const saved = await save(world.member, id);
    expect(await one("select public.redact_member_message($1) as r", [id], world.member)).toMatchObject({ redacted: true });
    expect(await counts(world.member)).toEqual({ inProgress: 0, archived: 0, completed: 0 });
    expect((await list(world.member, "in_progress")).items).toEqual([]);
    expect(await setStatus(world.member, saved.id, "completed")).toMatchObject({ ok: false, code: "22023" });
    expect((await q("select count(*)::int as n from public.member_saved_messages s where s::text like '%marker-13582%'"))[0].n).toBe(0);
    // The row can still be cleared by its owner.
    expect(await remove(world.member, saved.id)).toEqual({ removed: true });
  });

  it("pages most recently saved first and refuses a half cursor or an unknown part", async () => {
    const ids = [];
    for (const body of ["Page one", "Page two", "Page three"]) {
      await send(world.member, body);
      const id = await sentId(body);
      ids.push((await save(world.member, id)).id);
      await c.query("update public.member_saved_messages set saved_at = saved_at - make_interval(secs => $2) where id = $1", [ids.at(-1), 10 * (3 - ids.length)]);
    }
    const first = await list(world.member, "in_progress", null, 2);
    expect(first.items.map((item) => item.firstLine)).toEqual(["Page three", "Page two"]);
    expect(first.next).toMatchObject({ id: first.items[1].id });
    const second = await list(world.member, "in_progress", first.next, 2);
    expect(second.items.map((item) => item.firstLine)).toEqual(["Page one"]);
    expect(second.next).toBeNull();
    expect(await call("select public.list_member_later('in_progress', now(), null) as r", [], world.member)).toMatchObject({ ok: false, code: "22023" });
    expect(await call("select public.list_member_later('later') as r", [], world.member)).toMatchObject({ ok: false, code: "22023" });
    expect(await call("select public.list_member_later('in_progress', null, null, 101) as r", [], world.member)).toMatchObject({ ok: false, code: "22023" });
  });

  it("puts an undone removal back in the part it was in during the learning period", async () => {
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    await send(world.member, "Undo me back to Archived");
    const id = await sentId("Undo me back to Archived");
    const saved = await save(world.member, id);
    await setStatus(world.member, saved.id, "archived");
    expect(await remove(world.member, saved.id)).toEqual({ removed: true });
    const [entry] = await q(`select id from private.learning_action_journal
      where target_table = 'public.member_saved_messages' and target_id = $1 and action_kind = 'message_unsave'`, [saved.id]);
    expect(entry).toBeTruthy();
    expect(await call("select public.undo_my_learning_action($1, 1) as r", [entry.id], world.member)).toMatchObject({ ok: true });
    expect((await q("select status from public.member_saved_messages where id = $1", [saved.id]))[0].status).toBe("archived");
  });

  it("undoes a move between parts during the learning period", async () => {
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    await send(world.member, "Move me and undo");
    const saved = await save(world.member, await sentId("Move me and undo"));
    expect(await setStatus(world.member, saved.id, "completed")).toMatchObject({ ok: true });
    const [entry] = await q(`select id from private.learning_action_journal
      where target_table = 'public.member_saved_messages' and target_id = $1 and action_kind = 'message_later_move'`, [saved.id]);
    expect(entry).toBeTruthy();
    expect(await call("select public.undo_my_learning_action($1, 1) as r", [entry.id], world.member)).toMatchObject({ ok: true });
    expect((await q("select status, status_changed_at from public.member_saved_messages where id = $1", [saved.id]))[0])
      .toEqual({ status: "in_progress", status_changed_at: null });
    // Another person can never undo it.
    expect(await call("select public.undo_my_learning_action($1, 2) as r", [entry.id], world.other)).toMatchObject({ ok: false });
  });

  // #13802: undoing an older entry undoes every newer entry on the same
  // saved row first, and each is checked against the state the newer ones
  // leave. "presaved" saves before the learning period, so no save entry.
  const journal = (targetId) => q(`select id, action_kind, version from private.learning_action_journal
    where target_table = 'public.member_saved_messages' and target_id = $1 order by created_at, id`, [targetId]);
  const undo = (user, entry) => call("select public.undo_my_learning_action($1, $2) as r", [entry.id, entry.version], user);
  const statusOf = async (savedId) => (await q("select status from public.member_saved_messages where id = $1", [savedId]))[0]?.status ?? null;

  it.each([
    [["save", "move:archived", "remove"], 0, null],
    [["save", "move:archived", "remove"], 1, "in_progress"],
    [["save", "move:archived", "remove"], 2, "archived"],
    [["save", "move:archived", "unsave"], 0, null],
    [["save", "move:archived", "move:completed"], 0, null],
    [["save", "move:archived", "move:completed"], 1, "in_progress"],
    [["presaved", "move:archived", "move:completed", "unsave"], 0, "in_progress"],
    [["presaved", "move:completed", "remove"], 0, "in_progress"],
    [["save", "unsave"], 0, null],
  ])("undoes the chain %j from entry %i, leaving the row %s", async (steps, undoAt, expected) => {
    const body = `Chain ${steps.join(" ")} ${undoAt}`;
    await send(world.member, body);
    const messageId = await sentId(body);
    let savedId = null;
    if (steps[0] === "presaved") savedId = (await save(world.member, messageId)).id;
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    for (const step of steps) {
      if (step === "save") savedId = (await save(world.member, messageId)).id;
      else if (step === "unsave") expect(await save(world.member, messageId)).toEqual({ saved: false });
      else if (step === "remove") expect(await remove(world.member, savedId)).toEqual({ removed: true });
      else if (step.startsWith("move:")) expect(await setStatus(world.member, savedId, step.slice(5))).toMatchObject({ ok: true });
    }
    const entries = await journal(savedId);
    expect(entries.map((entry) => entry.action_kind)).toHaveLength(steps.filter((step) => step !== "presaved").length);
    expect(await undo(world.member, entries[undoAt]), "chain undo").toMatchObject({ ok: true });
    expect(await statusOf(savedId)).toBe(expected);
    const states = await q("select state from private.learning_action_journal where id = any($1::uuid[]) order by created_at", [entries.map((entry) => entry.id)]);
    expect(states.map((row) => row.state)).toEqual(entries.map((_, index) => (index >= undoAt ? "undone" : "active")));
  });

  it("still undoes a save and unsave journalled before this migration, whose image has no part", async () => {
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    const ids = [];
    for (const body of ["Old chain whole", "Old chain unsave only"]) {
      await send(world.member, body);
      const saved = await save(world.member, await sentId(body));
      ids.push(saved.id);
      // The unsave exactly as 20261104111500 journalled it: the row's mark, no
      // status keys. Built in SQL so saved_at keeps its microseconds.
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: world.member.id, session_id: world.member.session, aal: "aal2" })]);
      const [appended] = await q(`with gone as (delete from public.member_saved_messages where id = $1 returning *)
        select private.learning_journal_append('message_unsave', 'public.member_saved_messages', g.id::text, null,
          private.learning_fingerprint('{"live": false}'::jsonb), null,
          pg_catalog.jsonb_build_object('live', true, 'owner_id', g.owner_id, 'source_kind', g.source_kind,
            'private_message_id', g.private_message_id, 'channel_post_id', g.channel_post_id,
            'task_message_id', g.task_message_id, 'saved_at', g.saved_at)) as entry
        from gone g`, [saved.id]);
      expect(appended.entry).toBeTruthy();
    }
    const whole = await journal(ids[0]);
    expect(whole.map((entry) => entry.action_kind)).toEqual(["message_save", "message_unsave"]);
    expect(await undo(world.member, whole[0])).toMatchObject({ ok: true });
    expect(await statusOf(ids[0])).toBeNull();
    const unsaveOnly = await journal(ids[1]);
    expect(await undo(world.member, unsaveOnly[1])).toMatchObject({ ok: true });
    expect(await statusOf(ids[1])).toBe("in_progress");
  });

  it("exports each saved row's part", async () => {
    await send(world.member, "Export my part");
    const saved = await save(world.member, await sentId("Export my part"));
    await setStatus(world.member, saved.id, "completed");
    const [row] = (await q("select private.account_lifecycle_export_member_saved_messages($1) as r", [world.member.id]))[0].r;
    expect(row).toMatchObject({ id: saved.id, status: "completed" });
    expect(row.status_changed_at).toBeTruthy();
  });
});
