// @vitest-environment node
//
// REQ-UG-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
// "Saved published events": deleting an event keeps it and its RSVPs in a
// private archive; event staff of its chapter list it and restore it under
// its web name, unshared, sending, scheduling, issuing and regranting nothing.
// The cancellation restore (restore_member_event) stays separate.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { helperFirst, parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { stripComments } from "./helpers/migration.js";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";

const FILE = "20261206094910_archive_deleted_member_events.sql";
const sql = readFileSync(`supabase/migrations/${FILE}`, "utf8");
const code = stripComments(sql);
const functions = parseFunctions(sql);
const source = (name) => functions.find((fn) => fn.name === name)?.source ?? "";

// Every member_events column the archive keeps and restore writes back. A
// new column fails this pin until the restore's insert list carries it.
const EVENT_COLUMNS = [
  "agenda", "cancelled_at", "cancelled_reason", "chapter_id", "check_in_code", "check_in_offered",
  "created_at", "ends_at", "event_date", "event_kind", "id", "is_public", "is_public_across_agencies",
  "location", "order_index", "organizer_id", "quorum_count", "recurrence_rule", "reminder_notice_sent_at",
  "rsvp_open", "series_id", "sort_at", "starts_at", "summary", "title", "version",
];
const GENERATED_COLUMNS = ["check_in_offered", "sort_at"];

describe("member event archive migration (offline)", () => {
  it("is one transaction that guards the delete it replaces", () => {
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(code).toContain("to_regprocedure('public.delete_member_event(text)')");
    expect(code).toContain("'7e4ea5cfc9fcfe8ae6da79b0ab1fdea9'");
  });

  it("keeps the delete's checks, journal and audit, and archives before the delete", () => {
    const del = source("public.delete_member_event");
    expect(helperFirst(del)).toBe(true);
    for (const kept of ["private.member_can_manage_events()", "private.current_member_chapter()", "detail = 'event_has_attendance'",
      "private.learning_event_journal('event_delete'", "private.learning_event_hold(learning_entry, p_id)", "'delete_event'"]) {
      expect(del).toContain(kept);
    }
    const archive = del.indexOf("insert into private.member_event_archives");
    expect(archive).toBeGreaterThan(del.indexOf("detail = 'event_has_attendance'"));
    expect(archive).toBeLessThan(del.indexOf("delete from public.member_events"));
    expect(del.indexOf("insert into private.member_event_archived_rsvps")).toBeLessThan(del.indexOf("delete from public.member_events"));
  });

  it("restores quietly: no notice, token, publication or reschedule", () => {
    const restore = source("public.restore_archived_member_event");
    expect(helperFirst(restore)).toBe(true);
    expect(restore).toContain("private.member_can_manage_events()");
    expect(restore).toContain("a.id = p_archive_id and a.chapter_id = caller_chapter");
    expect(restore).not.toMatch(/notify|member_notifications|outbox|checkin_tokens|send_/i);
    expect(restore).toMatch(/-- Nothing is published: the event comes back unshared\.\s+false, false,/);
    expect(restore).toContain("coalesce(r.reminder_notice_sent_at, pg_catalog.clock_timestamp())");
    expect(restore).toContain("where n.status <> 'scheduled'");
    // The cancellation restore is not redefined here.
    expect(code).not.toMatch(/function\s+public\.restore_member_event\s*\(/);
    // Every stored, non-generated column is written back by name.
    const columns = /insert into public\.member_events \(([^)]*)\)/.exec(restore)[1].split(",").map((name) => name.trim()).sort();
    expect(columns).toEqual(EVENT_COLUMNS.filter((name) => !GENERATED_COLUMNS.includes(name)));
  });

  it("gives the archive no client grants and only authenticated execute", () => {
    for (const table of ["private.member_event_archives", "private.member_event_archived_rsvps"]) {
      expect(code).toContain(`revoke all on table ${table} from public, anon, authenticated, service_role;`);
      expect(code).toContain(`alter table ${table} force row level security;`);
    }
    expect(code).toContain("grant execute on function public.list_archived_member_events(integer, integer) to authenticated;");
    expect(code).toContain("grant execute on function public.restore_archived_member_event(uuid) to authenticated;");
    expect(code).not.toMatch(/grant [^;]* to (anon|public|service_role)/);
  });
});

// Ledger 1220: the follow-up from the archive's review.
const FOLLOW_UP = "20261206094990_event_restore_learning_holds_and_versions.sql";
const followSql = readFileSync(`supabase/migrations/${FOLLOW_UP}`, "utf8");
const followCode = stripComments(followSql);
const followFunctions = parseFunctions(followSql);
const followSource = (name) => followFunctions.find((fn) => fn.name === name)?.source ?? "";

describe("event archive follow-up migration, ledger 1220 (offline)", () => {
  it("is one transaction that guards both functions it replaces", () => {
    expect(followCode.trimStart().startsWith("begin;")).toBe(true);
    expect(followCode.trimEnd().endsWith("commit;")).toBe(true);
    expect(followCode).toContain("to_regprocedure('public.restore_archived_member_event(uuid)')");
    expect(followCode).toContain("to_regprocedure('public.list_archived_member_events(integer, integer)')");
    expect(followCode).toContain("drop function public.list_archived_member_events(integer, integer);");
    expect(followCode).toContain("grant execute on function public.list_archived_member_events(timestamptz, uuid, integer) to authenticated;");
    expect(followCode).not.toMatch(/grant [^;]* to (anon|public|service_role)/);
  });

  it("refuses a held name before writing, takes the version past every copy and files notices under the archive's chapter", () => {
    const restore = followSource("public.restore_archived_member_event");
    expect(helperFirst(restore)).toBe(true);
    const held = restore.indexOf("detail = 'event_id_held'");
    expect(held).toBeGreaterThan(restore.indexOf("detail = 'event_id_taken'"));
    expect(held).toBeLessThan(restore.indexOf("insert into public.member_events"));
    expect(restore).toContain("j.action_kind = 'event_delete' and j.state = 'active'");
    expect(restore).toContain("from private.learning_held_member_events h where h.event_id = arch.event_id");
    expect(restore).toContain("from private.member_event_archives o where o.event_id = arch.event_id and o.id <> arch.id");
    expect(restore).toContain("r.series_id, true, r.quorum_count, next_version, r.recurrence_rule");
    expect(restore).toContain("coalesce(ch.organization_id, n.organization_id), arch.chapter_id, restored.id");
    // Still quiet: nothing sent, issued, published or rescheduled.
    expect(restore).not.toMatch(/notify|member_notifications|outbox|checkin_tokens|send_/i);
    expect(restore).toMatch(/-- Nothing is published: the event comes back unshared\.\s+false, false,/);
    expect(restore).toContain("where n.status <> 'scheduled'");
    const columns = /insert into public\.member_events \(([^)]*)\)/.exec(restore)[1].split(",").map((name) => name.trim()).sort();
    expect(columns).toEqual(EVENT_COLUMNS.filter((name) => !GENERATED_COLUMNS.includes(name)));
  });

  it("pages the list after a cursor and marks a held name", () => {
    const listing = followSource("public.list_archived_member_events");
    expect(listing).toContain("(p_before_archived_at is null) <> (p_before_id is null)");
    expect(listing).toContain("(a.archived_at = p_before_archived_at and a.id > p_before_id)");
    expect(listing).toContain("order by a.archived_at desc, a.id");
    expect(listing).not.toMatch(/\boffset\b/);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member event archive on a disposable database", () => {
  let c;
  let world;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "member-event-archive-proof" });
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
      return { ok: false, code: error.code, message: error.message, detail: error.detail };
    }
  }
  const one = async (...args) => {
    const result = await call(...args);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    return result.rows[0] ? Object.values(result.rows[0])[0] : undefined;
  };

  async function organization(label) {
    const org = { id: randomUUID(), chapter: `${label}-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,98318)", [org.chapter, org.id]);
    return org;
  }

  async function person(org, role) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, org.chapter, `Proof ${role}`]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, org.chapter]);
    }
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    return user;
  }

  beforeEach(async () => {
    await c.query("begin");
    await releaseLearningPeriodHold(c);
    const org = await organization("event-archive");
    const elsewhere = await organization("event-archive-other");
    world = {
      org,
      admin: await person(org, "admin"),
      steward: await person(org, "steward"),
      member: await person(org, "member"),
      neighbour: await person(org, "member"),
      otherStaff: await person(elsewhere, "steward"),
    };
    await migrateLegacyStewardFixtures(c);
  });
  afterEach(async () => { await c.query("rollback"); });

  const eventId = () => `proof-${randomUUID().slice(0, 12)}`;
  const inHours = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();
  const createEvent = (user, id, { code = null, startsAt = inHours(72), title = "Archive meeting", isPublic = true } = {}) => one(
    "select public.create_member_event($1, $4, $2::timestamptz, 'Hall B', 'A fictional meeting', $3, $5, false) as r",
    [id, startsAt, code, title, isPublic], user);
  const rsvp = (user, id, status = "going") => one("select public.rsvp_to_event($1, $2) as r", [id, status], user);
  const rsvps = async (id) => (await c.query("select user_id, status, created_at::text, updated_at::text from public.member_event_rsvps where event_id = $1 order by user_id", [id])).rows;
  const event = async (id) => (await c.query(
    "select id, title, starts_at::text, location, summary, check_in_code, is_public, is_public_across_agencies, chapter_id, organizer_id, cancelled_at, rsvp_open, version, reminder_notice_sent_at, created_at::text from public.member_events where id = $1", [id])).rows[0];
  const list = (user) => call("select * from public.list_archived_member_events()", [], user);
  const restore = (user, archiveId) => call("select public.restore_archived_member_event($1) as r", [archiveId], user);
  const counts = async (id) => (await c.query(`select
      (select count(*)::int from public.member_notifications) as notifications,
      (select count(*)::int from private.member_event_checkin_tokens where event_id = $1) as tokens`, [id])).rows[0];

  it("keeps a deleted event and its RSVPs, lists it for its chapter's staff only, and refuses everyone else", async () => {
    const id = eventId();
    await createEvent(world.steward, id);
    await rsvp(world.member, id);
    await rsvp(world.neighbour, id, "not_going");
    const beforeRsvps = await rsvps(id);

    expect(await one("select public.delete_member_event($1) as r", [id], world.steward)).toEqual({ id, deleted: true, archived: true });
    expect(await event(id)).toBeUndefined();
    expect(await rsvps(id)).toEqual([]);

    const listed = await list(world.admin);
    expect(listed.ok).toBe(true);
    expect(listed.rows).toHaveLength(1);
    expect(listed.rows[0]).toMatchObject({ event_id: id, title: "Archive meeting", location: "Hall B", was_public: true, was_cancelled: false, rsvp_count: 1, id_taken: false, archived_by_name: "Proof steward" });
    expect(Number((await c.query("select count(*) from private.member_event_archived_rsvps where archive_id = $1", [listed.rows[0].archive_id])).rows[0].count)).toBe(beforeRsvps.length);

    // A member, another chapter's staff and anonymous callers are refused or see nothing.
    expect(await list(world.member)).toMatchObject({ ok: false, code: "42501" });
    expect(await list(world.otherStaff)).toMatchObject({ ok: true, rows: [] });
    expect(await call("select * from public.list_archived_member_events()")).toMatchObject({ ok: false, code: "42501" });
    expect(await restore(world.member, listed.rows[0].archive_id)).toMatchObject({ ok: false, code: "42501" });
    expect(await restore(world.otherStaff, listed.rows[0].archive_id)).toMatchObject({ ok: false, code: "22023", detail: "archived_event_missing" });
    expect(await call("select count(*) from private.member_event_archives", [], world.admin)).toMatchObject({ ok: false, code: "42501" });
    expect(await list(world.admin)).toMatchObject({ ok: true, rows: [{ event_id: id }] });
    // Paging bounds are enforced.
    expect(await call("select * from public.list_archived_member_events(null, null, 500)", [], world.admin)).toMatchObject({ ok: false, code: "22023" });
  });

  it("restores the event under its web name, unshared, with its RSVPs, and sends, schedules and issues nothing", async () => {
    const id = eventId();
    await createEvent(world.steward, id, { code: "SG-ARCH1" });
    await rsvp(world.member, id);
    await rsvp(world.neighbour, id, "not_going");
    const before = { event: await event(id), rsvps: await rsvps(id) };
    expect(before.event.is_public).toBe(true);
    await one("select public.delete_member_event($1) as r", [id], world.steward);
    const [{ archive_id: archiveId }] = (await list(world.steward)).rows;
    const sent = await counts(id);
    const auditBefore = Number((await c.query("select count(*) from public.member_admin_audit where action = 'restore_event'")).rows[0].count);

    const result = await restore(world.admin, archiveId);
    expect(result).toMatchObject({ ok: true, rows: [{ r: { archiveId, id, restored: true, rsvps: 2, organizerCleared: false, minutesNoticesNotRescheduled: 0 } }] });
    const after = await event(id);
    expect(after).toMatchObject({
      ...before.event,
      is_public: false,
      is_public_across_agencies: false,
      version: before.event.version + 1,
      reminder_notice_sent_at: expect.any(Date),
    });
    expect(after.check_in_code).toBe("SG-ARCH1");
    expect(await rsvps(id)).toEqual(before.rsvps);
    expect(await counts(id)).toEqual(sent);
    expect(Number((await c.query("select count(*) from public.member_admin_audit where action = 'restore_event' and detail ->> 'archived' = 'true' and detail ->> 'eventId' = $1", [id])).rows[0].count)).toBe(1);
    expect(Number((await c.query("select count(*) from public.member_admin_audit where action = 'restore_event'")).rows[0].count)).toBe(auditBefore + 1);
    expect(await list(world.steward)).toMatchObject({ ok: true, rows: [] });
    expect(await restore(world.admin, archiveId)).toMatchObject({ ok: false, code: "22023", detail: "archived_event_missing" });

    // The cancellation restore is still its own action and still tells the people going.
    await one("select public.cancel_member_event($1, 'Rain') as r", [id], world.steward);
    const notified = Number((await c.query("select count(*) from public.member_notifications where user_id = $1", [world.member.id])).rows[0].count);
    expect(await one("select public.restore_member_event($1) as r", [id], world.steward)).toMatchObject({ cancelled: false, changed: true });
    expect(Number((await c.query("select count(*) from public.member_notifications where user_id = $1", [world.member.id])).rows[0].count)).toBe(notified + 1);
  });

  it("keeps an archive whose web name a new event took, refuses its restore with the reason, and restores it once the name is free", async () => {
    const id = eventId();
    await createEvent(world.steward, id, { title: "First use" });
    await one("select public.delete_member_event($1) as r", [id], world.steward);
    await createEvent(world.steward, id, { title: "Second use" });
    // Separate requests run in separate transactions, so a new event never
    // shares the deleted one's creation time; this one transaction does.
    await c.query("update public.member_events set created_at = created_at + interval '1 second' where id = $1", [id]);

    const [first] = (await list(world.steward)).rows;
    expect(first).toMatchObject({ event_id: id, title: "First use", id_taken: true });
    expect(await restore(world.steward, first.archive_id)).toMatchObject({ ok: false, code: "55000", detail: "event_id_taken" });
    expect((await event(id)).title).toBe("Second use");

    await one("select public.delete_member_event($1) as r", [id], world.steward);
    const both = (await list(world.steward)).rows;
    expect(both.map((row) => row.title).sort()).toEqual(["First use", "Second use"]);
    expect(both.every((row) => row.id_taken === false)).toBe(true);
    expect(await restore(world.steward, first.archive_id)).toMatchObject({ ok: true, rows: [{ r: { restored: true } }] });
    expect((await event(id)).title).toBe("First use");
    expect((await list(world.steward)).rows).toMatchObject([{ title: "Second use", id_taken: true }]);
  });

  it("refuses a delete while people are still being told of the cancellation (#16097)", async () => {
    const id = eventId();
    await createEvent(world.steward, id);
    await one("select public.cancel_member_event($1) as r", [id], world.steward);
    // As in a very large chapter, where the save told only the first people.
    await c.query(`insert into private.notice_sends(source_kind, source_id, notice, organization_id)
      select 'event', e.id, 'cancelled', ch.organization_id from public.member_events e join public.chapters ch on ch.id = e.chapter_id where e.id = $1`, [id]);
    expect(await call("select public.delete_member_event($1)", [id], world.steward)).toMatchObject({ ok: false, detail: "event_people_being_told" });
    expect((await event(id)).id).toBe(id);
    expect(Number((await c.query("select count(*) from private.member_event_archives where event_id = $1", [id])).rows[0].count)).toBe(0);
    await c.query("delete from private.notice_sends where source_id = $1", [id]);
    expect(await one("select public.delete_member_event($1) as r", [id], world.steward)).toMatchObject({ deleted: true });
  });

  it("refuses a delete while somebody passed over for the cancellation still waits to hear of it (#16791)", async () => {
    const id = eventId();
    await createEvent(world.steward, id);
    await one("select public.cancel_member_event($1) as r", [id], world.steward);
    const waits = (notice) => c.query(`insert into private.notice_misses(send_kind, source_id, notice, organization_id, user_id, reason)
      select 'event', e.id, $2::text, ch.organization_id, $3::uuid, 'planted' from public.member_events e join public.chapters ch on ch.id = e.chapter_id where e.id = $1`, [id, notice, world.member.id]);
    await waits("cancelled");
    expect(await call("select public.delete_member_event($1)", [id], world.steward)).toMatchObject({ ok: false, detail: "event_people_being_told" });
    expect((await event(id)).id).toBe(id);
    await c.query("delete from private.notice_misses where source_id = $1", [id]);
    // Somebody passed over for the announcement alone does not keep a cancelled event.
    await waits("created");
    expect(await one("select public.delete_member_event($1) as r", [id], world.steward)).toMatchObject({ deleted: true });
  });

  it("keeps the check-in refusal, and leaves a learning-period undo's copy out of the list", async () => {
    const attended = eventId();
    await createEvent(world.steward, attended, { code: "SG-ARCH2", startsAt: inHours(1) });
    expect(await one("select public.check_in_to_event($1, 'SG-ARCH2') as r", [attended], world.member)).toMatchObject({ checkedIn: true });
    expect(await call("select public.delete_member_event($1)", [attended], world.steward)).toMatchObject({ ok: false, detail: "event_has_attendance" });
    expect(Number((await c.query("select count(*) from private.member_event_archives where event_id = $1", [attended])).rows[0].count)).toBe(0);

    const id = eventId();
    await createEvent(world.steward, id);
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    await one("select public.delete_member_event($1) as r", [id], world.steward);
    const [{ id: entry }] = (await c.query("select id from private.learning_action_journal where target_table = 'public.member_events' and target_id = $1 and action_kind = 'event_delete'", [id])).rows;
    const [{ archive_id: archiveId }] = (await list(world.steward)).rows;
    expect(await one("select public.undo_my_learning_action($1, 1) as r", [entry], world.steward)).toMatchObject({ status: "undone" });
    expect(await event(id)).toBeDefined();
    expect(await list(world.steward)).toMatchObject({ ok: true, rows: [] });
    expect(await restore(world.steward, archiveId)).toMatchObject({ ok: true, rows: [{ r: { restored: false, alreadyLive: true } }] });
    expect(Number((await c.query("select count(*) from private.member_event_archives where event_id = $1", [id])).rows[0].count)).toBe(0);
  });

  it("removes an archived RSVP with its account and clears an organizer who is no longer eligible", async () => {
    const id = eventId();
    await createEvent(world.steward, id);
    await rsvp(world.member, id);
    await rsvp(world.neighbour, id);
    await one("select public.set_member_event_organizer($1, $2) as r", [id, world.steward.id], world.admin);
    await one("select public.delete_member_event($1) as r", [id], world.admin);
    const [{ archive_id: archiveId }] = (await list(world.admin)).rows;

    await c.query("delete from auth.users where id = $1", [world.neighbour.id]);
    expect(Number((await c.query("select count(*) from private.member_event_archived_rsvps where archive_id = $1", [archiveId])).rows[0].count)).toBe(1);
    // The organizer stops being event staff while the event is archived.
    await one("select public.set_member_organization_role($1, 'steward', false) as r", [world.steward.id], world.admin);

    expect(await restore(world.admin, archiveId)).toMatchObject({ ok: true, rows: [{ r: { restored: true, rsvps: 1, organizerCleared: true } }] });
    expect((await event(id)).organizer_id).toBeNull();
    expect((await rsvps(id)).map((row) => row.user_id)).toEqual([world.member.id]);
  });

  it("ledger 1220: refuses a restore while a practised delete still holds the web name, and says so in the list", async () => {
    const id = eventId();
    await createEvent(world.steward, id, { title: "First use" });
    await one("select public.delete_member_event($1) as r", [id], world.steward);
    await createEvent(world.steward, id, { title: "Second use" });
    await c.query("update public.member_events set created_at = created_at + interval '1 second' where id = $1", [id]);
    await one("select public.start_organization_learning_period() as r", [], world.admin);
    await one("select public.delete_member_event($1) as r", [id], world.steward);

    const rows = (await list(world.steward)).rows;
    const first = rows.find((row) => row.title === "First use");
    expect(first).toMatchObject({ id_taken: false, id_held: true });
    expect(await restore(world.steward, first.archive_id)).toMatchObject({ ok: false, code: "55000", detail: "event_id_held" });
    expect(await event(id)).toBeUndefined();

    // The practised delete can still be undone, so the second event comes back.
    const [{ id: entry }] = (await c.query("select id from private.learning_action_journal where target_table = 'public.member_events' and target_id = $1 and action_kind = 'event_delete' and state = 'active'", [id])).rows;
    expect(await one("select public.undo_my_learning_action($1, 1) as r", [entry], world.steward)).toMatchObject({ status: "undone" });
    expect((await event(id)).title).toBe("Second use");
    expect((await list(world.steward)).rows.find((row) => row.title === "First use")).toMatchObject({ id_taken: true, id_held: false });
  });

  it("ledger 1220: a restored event's version continues past every other copy of its web name", async () => {
    const id = eventId();
    await createEvent(world.steward, id, { title: "First use" });
    await c.query("update public.member_events set version = 2 where id = $1", [id]);
    await one("select public.delete_member_event($1) as r", [id], world.steward);
    await createEvent(world.steward, id, { title: "Second use" });
    await c.query("update public.member_events set created_at = created_at + interval '1 second', version = 6 where id = $1", [id]);
    await one("select public.delete_member_event($1) as r", [id], world.steward);

    const first = (await list(world.steward)).rows.find((row) => row.title === "First use");
    expect(await restore(world.steward, first.archive_id)).toMatchObject({ ok: true, rows: [{ r: { restored: true } }] });
    // Not 3 (its own 2 + 1): the second use reached 6, so an editor opened on
    // it can never save into the restored event.
    expect((await event(id)).version).toBe(7);
  });

  it("ledger 1220: pages the archive after a cursor, so a delete between pages neither repeats nor skips a row", async () => {
    const ids = [eventId(), eventId(), eventId()];
    for (const id of ids) {
      await createEvent(world.steward, id);
      await one("select public.delete_member_event($1) as r", [id], world.steward);
    }
    await c.query("update private.member_event_archives set archived_at = archived_at - (interval '1 minute' * array_position($1::text[], event_id)) where event_id = any($1::text[])", [ids]);
    const page = (cursor, limit) => call("select * from public.list_archived_member_events($1, $2, $3)", [cursor?.archived_at ?? null, cursor?.archive_id ?? null, limit], world.steward);
    const firstPage = (await page(null, 2)).rows;
    expect(firstPage.map((row) => row.event_id)).toEqual([ids[0], ids[1]]);

    // Someone deletes another event before the next page is read.
    const late = eventId();
    await createEvent(world.steward, late);
    await one("select public.delete_member_event($1) as r", [late], world.steward);
    const second = (await page(firstPage.at(-1), 2)).rows;
    expect(second.map((row) => row.event_id)).toEqual([ids[2]]);

    expect(await call("select * from public.list_archived_member_events(now(), null, 10)", [], world.steward)).toMatchObject({ ok: false, code: "22023" });
  });

  it("pins the member_events columns the archive carries", async () => {
    const { rows } = await c.query("select attname from pg_catalog.pg_attribute where attrelid = 'public.member_events'::regclass and attnum > 0 and not attisdropped order by attname");
    expect(rows.map((row) => row.attname)).toEqual([...EVENT_COLUMNS].sort());
    const generated = await c.query("select attname from pg_catalog.pg_attribute where attrelid = 'public.member_events'::regclass and attnum > 0 and not attisdropped and attgenerated <> '' order by attname");
    expect(generated.rows.map((row) => row.attname)).toEqual(GENERATED_COLUMNS);
  });
});
