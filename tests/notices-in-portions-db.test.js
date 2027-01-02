// @vitest-environment node
// PERF-UG-EVENT-MINUTES-AND-POLL-NOTICES-TO-A-LARGE-CHAPTER-HOLD-EVERY-SAVE-20261224 (#16097) and
// PERF-UG-ONE-NOTICE-THAT-ALWAYS-FAILS-KEEPS-THE-REST-OF-THAT-VOTE-WAITING-20261224 (#16124):
// notices of events, polls and minutes go out in portions, one bad row never holds up the others, and a
// general fault leaves nobody out in silence. Invented people on the owned disposable database only.
// NOTICE_PEOPLE=25000 repeats the size asked for on the record.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn, undoText } from "./helpers/files-standing-on.js";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "event_poll_and_minutes_notices_in_portions";
const PEOPLE = Number(process.env.NOTICE_PEOPLE ?? 2400);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const inverse = readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8");

describe("notices in portions (text)", () => {
  const sql = stripComments(loadMigrationSql(STEM));

  it("leaves no loop over single people in the senders", () => {
    for (const name of ["public.cancel_member_event(", "public.restore_member_event(", "public.update_member_event(", "public.update_member_event_model(", "private.learning_undo_event(", "private.event_notice_sweep("]) {
      expect(fnBody(sql, name), name).not.toContain("notify_member_event(");
    }
    expect(fnBody(sql, "public.save_scoped_institutional_record(")).not.toMatch(/notify_member\(|for recipient in/);
    for (const name of ["private.engagement_follow_up_sweep(", "private.dispatch_minutes_pre_event_notices("]) {
      expect(fnBody(sql, name), name).toContain("insert into private.notice_sends");
    }
    // The answers go with a deleted event, so the delete waits until everybody has heard of the cancellation.
    const remove = fnBody(sql, "public.delete_member_event(");
    expect(remove.indexOf("detail = 'event_people_being_told'")).toBeGreaterThan(-1);
    expect(remove.indexOf("detail = 'event_people_being_told'")).toBeLessThan(remove.indexOf("private.learning_event_journal('event_delete'"));
  });

  it("puts the former loops back in the rollback", () => {
    expect(inverse.match(/perform private\.notify_member_event\(/g)).toHaveLength(6);
    expect(inverse).toContain("command := ' select private.event_notice_sweep(); ')");
  });
});

live("notices in portions (#16097, #16124)", () => {
  const marker = randomUUID().slice(0, 8);
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  let pool;
  let outbound;
  let jobs = [];
  let large;
  let small;
  let count = 0;
  const events = [];
  const unions = [];

  const q = async (text, values) => (await pool.query(text, values)).rows;
  const one = async (text, values) => (await q(text, values))[0];
  const place = (event, user) => `md5(${event} || ':' || ${user}::text) collate "C"`;

  async function addUnion(name, people) {
    const org = randomUUID();
    const chapter = `sends-${name}-${marker}`;
    let owner;
    for (let from = 1; from <= people; from += 1000) {
      const ids = (await q("insert into auth.users(id,email) select gen_random_uuid(), 'sends-'||$1::text||'-'||$2::text||'-'||g||'@example.invalid' from generate_series($3::int,$4::int) g returning id", [marker, name, from, Math.min(from + 999, people)])).map((row) => row.id);
      if (!owner) {
        [owner] = ids;
        await q("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3)", [org, chapter, owner]);
        await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$2,false,$3)", [chapter, org, 992000 + unions.length]);
      }
      await q("insert into public.organization_memberships(organization_id,user_id,status) select $1,unnest($2::uuid[]),'active' on conflict do nothing", [org, ids]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) select unnest($2::uuid[]),$1,'active' on conflict do nothing", [chapter, ids]);
      await q("update public.member_profiles set chapter_id=$1 where id = any($2::uuid[])", [chapter, ids]);
    }
    const union = { org, chapter, owner, people, mail: `sends-${marker}-${name}-%` };
    unions.push(union);
    return union;
  }

  // Everybody of the union is going.
  async function addEvent(union, startsIn = "3 days") {
    count += 1;
    const id = `sends-event-${count}-${marker}`;
    events.push(id);
    await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id) values ($1,'Town hall',now() + $2::interval,'Hall','Questions',$3,$4,$5)`,
      [id, startsIn, `SG-${marker.slice(0, 5).toUpperCase()}${count}`, 992000 + count, union.chapter]);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query("insert into public.member_event_rsvps(event_id,user_id,status) select $1,id,'going' from auth.users where email like $2", [id, union.mail]);
      await client.query("commit");
    } finally {
      client.release();
    }
    return id;
  }

  // What the officer's save does: the change and its notice in one transaction.
  async function change(event, notice, actor, end = "commit") {
    const set = { cancelled: "cancelled_at = now()", restored: "cancelled_at = null", rescheduled: "starts_at = starts_at + interval '1 hour'" }[notice];
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(`update public.member_events set ${set} where id = $1`, [event]);
      const startedAt = performance.now();
      await client.query("select private.start_notice('event',$1,$2,$3)", [event, notice, actor]);
      await client.query(end);
      return performance.now() - startedAt;
    } finally {
      client.release();
    }
  }

  const told = async (event, notice) => one(`select count(*)::int people, count(distinct s.user_id)::int different from private.member_notification_event_sources s
    where s.source_event_id = $1 and s.source_event_change = $2`, [event, notice]);
  const send = async (source) => one("select * from private.notice_sends where source_id = $1", [source]);
  const misses = async (source) => q("select * from private.notice_misses where source_id = $1", [source]);
  const command = async () => (await one("select command from cron.job where jobname = 'event-notices-tick'")).command;

  async function turn() {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const startedAt = performance.now();
      const { left } = (await client.query("select private.send_due_notices(clock_timestamp() + interval '400 milliseconds') as left")).rows[0];
      const locks = (await client.query("select count(*)::int n from pg_locks where pid = pg_backend_pid()")).rows[0].n;
      await client.query("commit");
      return { left, locks, ms: performance.now() - startedAt };
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async function untilDone(limit = 600) {
    const turns = [];
    do { turns.push(await turn()); } while (turns.at(-1).left && turns.length < limit);
    expect(turns.at(-1).left).toBe(false);
    return turns;
  }

  // The notices of these people fail; null means everybody's.
  const breakFor = (ids) => q(`create or replace function private.sends_test_fault() returns trigger language plpgsql set search_path = '' as $f$
    begin
      if ${ids === null ? "true" : `new.user_id = any(${pg.escapeLiteral(`{${ids.join(",")}}`)}::uuid[])`} then raise exception 'planted fault'; end if;
      return new;
    end $f$;
    revoke all on function private.sends_test_fault() from public;
    create or replace trigger sends_test_fault before insert on public.member_notifications for each row execute function private.sends_test_fault()`);
  const repair = () => q("drop trigger if exists sends_test_fault on public.member_notifications; drop function if exists private.sends_test_fault()");
  const goOnNow = () => q("update private.notice_sends set next_try_at = now() - interval '1 second'; update private.notice_misses set next_try_at = now() - interval '1 second'");

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url(), ssl: false, max: 4, application_name: "notices-in-portions-proof" });
    jobs = await q("select jobid from cron.job where active");
    for (const job of jobs) await q("select cron.alter_job($1::bigint, active := false)", [job.jobid]);
    outbound = (await one("select outbound_enabled from private.notification_controls where id")).outbound_enabled;
    expect(await q("select 1 from private.notice_sends union all select 1 from private.notice_misses")).toEqual([]);
    large = await addUnion("large", PEOPLE);
    small = await addUnion("small", 8);
    await q("analyze public.member_profiles; analyze public.organization_memberships; analyze public.member_chapter_memberships");
  }, 900_000);

  async function removeEvents(client) {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    for (const [table, column] of [["private.notice_sends", "source_id"], ["private.notice_misses", "source_id"], ["private.member_notification_event_sources", "source_event_id"], ["public.member_event_rsvps", "event_id"], ["public.member_events", "id"]]) {
      await client.query(`delete from ${table} where ${column} = any($1::text[])`, [events]);
    }
    await client.query("commit");
    events.length = 0;
  }

  afterAll(async () => {
    if (!pool) return;
    const client = await pool.connect();
    try {
      await client.query("drop trigger if exists sends_test_fault on public.member_notifications; drop function if exists private.sends_test_fault()");
      await client.query("update private.notification_controls set outbound_enabled = $1 where id", [outbound]);
      await removeEvents(client);
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      for (const { org, chapter, mail } of unions) {
        await client.query("create temp table gone on commit drop as select id from auth.users where email like $1", [mail]);
        for (const table of ["public.member_notification_deliveries", "public.member_notifications", "public.member_chapter_memberships", "public.organization_memberships"]) await client.query(`delete from ${table} where user_id in (select id from gone)`);
        await client.query("delete from private.organization_notification_outbound_counters where organization_id = $1", [org]);
        await client.query("drop table gone");
        await client.query("update public.member_profiles set chapter_id = null where chapter_id = $1", [chapter]);
      }
      await client.query("commit");
      for (const { org, chapter, mail } of unions) {
        await client.query("delete from public.dues_member_subjects where organization_id = $1", [org]);
        await client.query("delete from public.chapters where id = $1", [chapter]);
        await client.query("delete from public.organizations where id = $1", [org]);
        // Taking 25,000 accounts away takes many minutes; that database is thrown away.
        if (PEOPLE <= 5000) await client.query("delete from auth.users where email like $1", [mail]);
      }
      for (const job of jobs) await client.query("select cron.alter_job($1::bigint, active := true)", [job.jobid]);
    } finally {
      client.release();
      await pool.end();
    }
  }, 900_000);

  beforeEach(async () => { await q("update private.notification_controls set outbound_enabled = true where id"); });
  afterEach(async () => {
    await repair();
    const client = await pool.connect();
    try { await removeEvents(client); } finally { client.release(); }
  });

  it("tells an ordinary chapter inside the save and leaves nothing behind", async () => {
    const event = await addEvent(small);
    for (const notice of ["rescheduled", "cancelled", "restored"]) {
      await change(event, notice, small.owner);
      expect(await told(event, notice)).toEqual({ people: 7, different: 7 }); // not the officer who changed it
      expect(await send(event)).toBeUndefined();
    }
  }, 60_000);

  it("takes the notice back with the save", async () => {
    const event = await addEvent(small);
    await change(event, "cancelled", small.owner, "rollback");
    expect((await told(event, "cancelled")).people).toBe(0);
    expect(await send(event)).toBeUndefined();
  }, 60_000);

  for (const mail of [false, true]) {
    it(`tells ${PEOPLE} people of a cancelled event, each once, outgoing mail ${mail ? "on" : "off"}`, async () => {
      await q("update private.notification_controls set outbound_enabled = $1 where id", [mail]);
      const event = await addEvent(large);
      const save = await change(event, "cancelled", large.owner);
      const first = (await told(event, "cancelled")).people;
      expect(first).toBeGreaterThanOrEqual(500);
      const turns = await untilDone();
      expect(await told(event, "cancelled")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
      expect(await send(event)).toBeUndefined();
      const longest = Math.max(...turns.map((entry) => entry.ms));
      console.log(`cancelled event: ${PEOPLE} people, mail ${mail ? "on" : "off"}, the save ${Math.round(save)} ms with ${first} told, then ${turns.length} turns, longest ${Math.round(longest)} ms, most locks ${Math.max(...turns.map((entry) => entry.locks))}`);
      expect(save).toBeLessThan(3000);
      expect(longest).toBeLessThan(3000);
      expect((await turn()).left).toBe(false);
      expect((await told(event, "cancelled")).people).toBe(PEOPLE - 1);
    }, 900_000);
  }

  // Puts a notice on its way that has told exactly the first n people, however fast the machine is.
  async function halfway(event, notice, n) {
    await change(event, notice, large.owner);
    // On a slow machine the save reaches fewer than n.
    for (let more = 0; more < 40 && (await told(event, notice)).people < n; more += 1) await turn();
    await q("delete from private.notice_sends where source_id = $1", [event]);
    const { key } = await one(`select max(p) key from (select ${place("$1::text", "user_id")} p from public.member_event_rsvps where event_id = $1 and user_id <> $2 order by 1 limit $3) x`, [event, large.owner, n]);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(`delete from private.member_notification_event_sources where source_event_id = $1 and source_event_change = $2 and ${place("$1::text", "user_id")} > $3`, [event, notice, key]);
      await client.query("insert into private.notice_sends(source_kind,source_id,notice,organization_id,actor,told_through,told) values ('event',$1,$2,$3,$4,$5,$6)", [event, notice, large.org, large.owner, key, n]);
      await client.query("commit");
    } finally {
      client.release();
    }
    expect(await told(event, notice)).toEqual({ people: n, different: n });
  }

  it("tells only those of a restored event who had heard of its cancellation", async () => {
    const event = await addEvent(large);
    await halfway(event, "cancelled", 700);
    await change(event, "restored", large.owner);
    await untilDone();
    expect((await told(event, "cancelled")).people).toBe(700);
    expect(await told(event, "restored")).toEqual({ people: 700, different: 700 });
    expect((await one(`select count(*)::int n from private.member_notification_event_sources r where r.source_event_id = $1 and r.source_event_change = 'restored'
      and not exists (select 1 from private.member_notification_event_sources c where c.source_event_id = $1 and c.source_event_change = 'cancelled' and c.user_id = r.user_id)`, [event])).n).toBe(0);
    expect(await send(event)).toBeUndefined();
  }, 120_000);

  // What each person who is going heard last about this event being on or off, and whether anybody was told the same twice in a row.
  const lastHeard = async (event, except = large.owner) => one(`with heard as (
      select s.user_id, s.source_event_change as change, row_number() over newest as n, lag(s.source_event_change) over (partition by s.user_id order by c.created_at) as before
      from private.member_notification_event_sources s join public.member_notifications c on c.id = s.notification_id
      where s.source_event_id = $1 and s.source_event_change in ('cancelled', 'restored') window newest as (partition by s.user_id order by c.created_at desc))
    select count(*) filter (where h.change = 'cancelled')::int cancelled, count(*) filter (where h.change = 'restored')::int restored, count(*) filter (where h.change is null)::int nothing,
      (select count(*)::int from heard where change = before) twice
    from public.member_event_rsvps r left join heard h on h.user_id = r.user_id and h.n = 1 where r.event_id = $1 and r.status = 'going' and r.user_id <> $2`, [event, except]);
  // The next change reaches the first n of the people going, in the order they are told, and stops there: everybody after them fails.
  async function stopsAfter(event, n) {
    await breakFor((await q(`select user_id id from public.member_event_rsvps where event_id = $1 and user_id <> $2 order by ${place("$1::text", "user_id")} offset $3`, [event, large.owner, n])).map((row) => row.id));
  }

  it("leaves nobody out when an event is cancelled, restored and cancelled again while people are still being told", async () => {
    const event = await addEvent(large);
    await halfway(event, "cancelled", 700);
    await stopsAfter(event, 300);
    await change(event, "restored", large.owner);
    expect(await send(event)).toMatchObject({ notice: "restored" });
    await repair();
    await change(event, "cancelled", large.owner);
    await goOnNow();
    await untilDone();
    expect(await lastHeard(event)).toEqual({ cancelled: PEOPLE - 1, restored: 0, nothing: 0, twice: 0 });
  }, 120_000);

  it("leaves nobody believing in a cancellation after four such changes", async () => {
    const event = await addEvent(large);
    await halfway(event, "cancelled", 700);
    for (const [notice, reached] of [["restored", 300], ["cancelled", 100]]) {
      await stopsAfter(event, reached);
      await change(event, notice, large.owner);
      expect(await send(event)).toMatchObject({ notice });
      await repair();
    }
    await change(event, "restored", large.owner);
    await goOnNow();
    await untilDone();
    expect(await lastHeard(event)).toMatchObject({ cancelled: 0, twice: 0 });
    // Without a change in between, as everywhere: a complete round tells everybody.
    await change(event, "cancelled", large.owner);
    await untilDone();
    expect(await lastHeard(event)).toMatchObject({ cancelled: PEOPLE - 1, nothing: 0 });
  }, 120_000);

  it("tells everybody that the event is on after a complete cancellation, a restore, a cancellation and a restore", async () => {
    const event = await addEvent(large);
    await change(event, "cancelled", large.owner);
    await untilDone();
    for (const [notice, reached] of [["restored", 300], ["cancelled", 100]]) {
      await stopsAfter(event, reached);
      await change(event, notice, large.owner);
      expect(await send(event)).toMatchObject({ notice });
      await repair();
    }
    await change(event, "restored", large.owner);
    await goOnNow();
    await untilDone();
    expect(await lastHeard(event)).toEqual({ cancelled: 0, restored: PEOPLE - 1, nothing: 0, twice: 0 });
  }, 120_000);

  it("tells the officer who cancelled that somebody else restored the event, and the other way round", async () => {
    const event = await addEvent(large);
    const { id: colleague } = await one("select id from auth.users where email like $1 and id <> $2 order by id desc limit 1", [large.mail, large.owner]);
    const heard = async (person) => (await q("select s.source_event_change change from private.member_notification_event_sources s join public.member_notifications c on c.id = s.notification_id where s.source_event_id = $1 and s.user_id = $2 order by c.created_at", [event, person])).map((row) => row.change);
    await breakFor(null);
    await change(event, "cancelled", large.owner);
    await repair();
    await change(event, "restored", colleague);
    await goOnNow();
    await untilDone();
    expect(await told(event, "cancelled")).toEqual({ people: 0, different: 0 });
    expect(await heard(large.owner)).toEqual(["restored"]);
    expect(await told(event, "restored")).toEqual({ people: 1, different: 1 }); // nobody else ever heard of the cancellation
    // The colleague hears of a complete cancellation, restores the event and is not told so. When that restore is
    // overtaken by another cancellation, "cancelled" is the last they were told, but not the last they know.
    await change(event, "cancelled", large.owner);
    await untilDone();
    await stopsAfter(event, 300);
    await change(event, "restored", colleague);
    expect(await send(event)).toMatchObject({ notice: "restored" });
    await repair();
    await change(event, "cancelled", large.owner);
    await goOnNow();
    await untilDone();
    expect((await heard(colleague)).filter((notice) => notice === "cancelled")).toHaveLength(2);
    expect(await lastHeard(event)).toMatchObject({ cancelled: PEOPLE - 1, restored: 0, nothing: 0 });
  }, 120_000);

  it("goes by when people were told, not by when a waiting save began", async () => {
    const event = await addEvent(small);
    const waiting = await pool.connect();
    try {
      await waiting.query("begin");
      await waiting.query("select now()"); // this save began first and gets its turn second
      await change(event, "cancelled", small.owner);
      await waiting.query("update public.member_events set cancelled_at = null where id = $1", [event]);
      await waiting.query("select private.start_notice('event',$1,'restored',$2)", [event, small.owner]);
      await waiting.query("commit");
    } finally {
      waiting.release();
    }
    expect(await told(event, "restored")).toEqual({ people: 7, different: 7 });
    await breakFor(null);
    await change(event, "cancelled", small.owner);
    await repair();
    await change(event, "restored", small.owner);
    await goOnNow();
    await untilDone();
    expect(await told(event, "restored")).toEqual({ people: 7, different: 7 }); // they know already
  }, 60_000);

  it("does not count what was said of an earlier event with the same id", async () => {
    const event = await addEvent(small);
    await change(event, "cancelled", small.owner);
    await q("update public.member_events set created_at = created_at + interval '1 day', cancelled_at = null where id = $1", [event]);
    await breakFor(null);
    await change(event, "restored", small.owner);
    await repair();
    await change(event, "cancelled", small.owner);
    await goOnNow();
    await untilDone();
    expect(await told(event, "cancelled")).toEqual({ people: 14, different: 7 });
  }, 60_000);

  it("starts a second new time from the front", async () => {
    const event = await addEvent(large);
    await halfway(event, "rescheduled", 300);
    await change(event, "rescheduled", large.owner);
    await untilDone();
    // 300 heard both times, the others only the newer one.
    expect(await told(event, "rescheduled")).toEqual({ people: 300 + PEOPLE - 1, different: PEOPLE - 1 });
  }, 120_000);

  it("reminds in portions and marks the event only when everybody is told", async () => {
    const event = await addEvent(large, "20 hours");
    await q("select private.event_notice_sweep()");
    const mark = async () => (await one("select reminder_notice_sent_at at from public.member_events where id = $1", [event])).at;
    if ((await told(event, "reminder")).people < PEOPLE) expect(await mark()).toBeNull();
    await untilDone();
    expect(await told(event, "reminder")).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await mark()).not.toBeNull();
    await q("select private.event_notice_sweep()");
    expect((await told(event, "reminder")).people).toBe(PEOPLE);
  }, 300_000);

  // A reminder that has told exactly n of its people; the rest waits.
  async function reminderAt(event, n) {
    const { key } = await one(`select max(p) key from (select ${place("$1::text", "user_id")} p from public.member_event_rsvps where event_id = $1 order by 1 limit $2) x`, [event, n]);
    await q(`select private.notify_event_audience($1, 'reminder', array(select user_id from public.member_event_rsvps where event_id = $1 and ${place("$1::text", "user_id")} <= $2))`, [event, key]);
    expect(await told(event, "reminder")).toEqual({ people: n, different: n });
    await plant((client) => client.query("insert into private.notice_sends(source_kind,source_id,notice,organization_id,told_through,told) values ('event',$1,'reminder',$2,$3,$4)", [event, large.org, key, n]));
    return key;
  }

  it("goes on after a crash in the middle of a portion, and tells nobody twice", async () => {
    const event = await addEvent(large, "20 hours");
    await reminderAt(event, 600);
    const client = await pool.connect();
    client.on("error", () => {});
    await client.query("begin");
    await client.query("select private.send_due_notices(clock_timestamp() + interval '400 milliseconds')");
    const { rows: [{ pid }] } = await client.query("select pg_backend_pid() pid");
    await q("select pg_terminate_backend($1)", [pid]);
    await expect(client.query("commit")).rejects.toThrow();
    client.release(true);
    expect((await told(event, "reminder")).people).toBe(600);
    expect((await send(event)).told).toBe(600);
    await untilDone();
    expect(await told(event, "reminder")).toEqual({ people: PEOPLE, different: PEOPLE });
  }, 300_000);

  it("runs the job again and again without telling anybody twice", async () => {
    const event = await addEvent(large, "20 hours");
    for (let run = 0; run < 3; run += 1) await q(await command());
    expect(await send(event)).toBeUndefined();
    expect(await told(event, "reminder")).toEqual({ people: PEOPLE, different: PEOPLE });
  }, 300_000);

  it("lets a reminder wait while its event is cancelled, and tells only the rest once it is restored", async () => {
    const event = await addEvent(large, "20 hours");
    await reminderAt(event, 700);
    await q("update public.member_events set cancelled_at = now() where id = $1", [event]);
    await q("select private.event_notice_sweep()");
    expect((await told(event, "reminder")).people).toBe(700);
    expect((await send(event)).next_try_at.getTime()).toBeGreaterThan(Date.now());
    await q("update public.member_events set cancelled_at = null where id = $1", [event]);
    await goOnNow();
    await q("select private.event_notice_sweep()");
    await untilDone();
    expect(await told(event, "reminder")).toEqual({ people: PEOPLE, different: PEOPLE });
  }, 300_000);

  it("reminds everybody of the new time when an event moves while its reminder is going out", async () => {
    const event = await addEvent(large, "20 hours");
    await reminderAt(event, 700);
    await change(event, "rescheduled", large.owner);
    expect((await q("select notice from private.notice_sends where source_id = $1 and notice = 'reminder'", [event]))).toEqual([]);
    await q("select private.event_notice_sweep()");
    await untilDone();
    expect(await told(event, "rescheduled")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
    // As before: 700 were reminded of the old time and everybody of the new one.
    expect(await told(event, "reminder")).toEqual({ people: 700 + PEOPLE, different: PEOPLE });
  }, 300_000);

  it("passes by who leaves between two portions, and never tells who joins or comes back twice", async () => {
    const event = await addEvent(large, "20 hours");
    const key = await reminderAt(event, 600);
    const pick = async (sign, offset) => (await one(`select user_id id from public.member_event_rsvps where event_id = $1 and ${place("$1::text", "user_id")} ${sign} $2 order by ${place("$1::text", "user_id")} offset $3 limit 1`, [event, key, offset])).id;
    const toldAndBack = await pick("<=", 5);
    const toldAndGone = await pick("<=", 6);
    const notGoing = await pick(">", 1);
    const leftTheUnion = await pick(">", 2);
    const joins = await pick(">", 3);
    const going = (id, status) => plant((client) => client.query("update public.member_event_rsvps set status = $3 where event_id = $1 and user_id = $2", [event, id, status]));
    await going(toldAndBack, "not_going"); await going(toldAndBack, "going");
    await going(toldAndGone, "not_going");
    await going(notGoing, "not_going");
    await going(joins, "not_going"); await going(joins, "going");
    await plant((client) => client.query("update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2", [large.org, leftTheUnion]));
    try {
      await untilDone();
      const times = async (id) => (await one("select count(*)::int n from private.member_notification_event_sources where source_event_id = $1 and source_event_change = 'reminder' and user_id = $2", [event, id])).n;
      expect([await times(toldAndBack), await times(toldAndGone), await times(notGoing), await times(leftTheUnion), await times(joins)]).toEqual([1, 1, 0, 0, 1]);
      expect(await told(event, "reminder")).toEqual({ people: PEOPLE - 2, different: PEOPLE - 2 });
    } finally {
      await plant((client) => client.query("update public.organization_memberships set status = 'active', revoked_at = null where organization_id = $1 and user_id = $2", [large.org, leftTheUnion]));
    }
  }, 300_000);

  it("tells somebody passed over of the newest time only", async () => {
    const event = await addEvent(large);
    const { id } = await one("select user_id id from public.member_event_rsvps where event_id = $1 and user_id <> $2 limit 1", [event, large.owner]);
    await breakFor([id]);
    await change(event, "rescheduled", large.owner);
    await untilDone();
    expect(await misses(event)).toHaveLength(1);
    await repair();
    await change(event, "rescheduled", large.owner);
    await untilDone();
    await goOnNow();
    await turn();
    expect(await misses(event)).toEqual([]);
    expect((await one("select count(*)::int n from private.member_notification_event_sources where source_event_id = $1 and user_id = $2", [event, id])).n).toBe(1);
  }, 300_000);

  it("passes over the one person whose notice fails, counts and reports them, and tells them later (#16124)", async () => {
    const event = await addEvent(large);
    const { id } = await one(`select user_id id from public.member_event_rsvps where event_id = $1 and user_id <> $2 order by ${place("$1::text", "user_id")} offset 450 limit 1`, [event, large.owner]);
    await breakFor([id]);
    await change(event, "cancelled", large.owner);
    await untilDone();
    expect(await told(event, "cancelled")).toEqual({ people: PEOPLE - 2, different: PEOPLE - 2 });
    expect(await misses(event)).toMatchObject([{ user_id: id, reason: "planted fault (P0001)" }]);
    await expect(q(await command())).rejects.toThrow("0 notices failed and 1 people were passed over");
    await goOnNow();
    await turn();
    expect((await misses(event))[0].tries).toBeGreaterThan(1);
    await repair();
    await goOnNow();
    await turn();
    expect(await misses(event)).toEqual([]);
    expect(await told(event, "cancelled")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
    await q(await command());
  }, 300_000);

  // One person's reminder fails and everybody else has theirs, so the event counts as reminded.
  async function reminderMissed() {
    const event = await addEvent(small, "20 hours");
    const { id } = await one("select user_id id from public.member_event_rsvps where event_id = $1 and user_id <> $2 limit 1", [event, small.owner]);
    await breakFor([id]);
    await q("select private.event_notice_sweep()");
    await untilDone();
    expect(await misses(event)).toMatchObject([{ user_id: id }]);
    expect((await told(event, "reminder")).people).toBe(7);
    expect((await one("select reminder_notice_sent_at is not null as marked from public.member_events where id = $1", [event])).marked).toBe(true);
    await repair();
    return { event, id };
  }

  it("keeps somebody passed over while the event is cancelled, and reminds them once it is restored", async () => {
    const { event, id } = await reminderMissed();
    await q("update public.member_events set cancelled_at = now() where id = $1", [event]);
    await goOnNow();
    await turn();
    const [kept] = await misses(event);
    expect(kept).toMatchObject({ user_id: id, tries: 1 });
    expect(kept.next_try_at.getTime()).toBeGreaterThan(Date.now());
    expect((await told(event, "reminder")).people).toBe(7);
    await q("update public.member_events set cancelled_at = null where id = $1", [event]);
    await goOnNow();
    await turn();
    expect(await misses(event)).toEqual([]);
    expect(await told(event, "reminder")).toEqual({ people: 8, different: 8 });
  }, 300_000);

  it("does not remind somebody passed over who no longer goes", async () => {
    const { event, id } = await reminderMissed();
    await plant((client) => client.query("update public.member_event_rsvps set status = 'not_going' where event_id = $1 and user_id = $2", [event, id]));
    await goOnNow();
    await turn();
    expect(await misses(event)).toEqual([]);
    expect(await told(event, "reminder")).toEqual({ people: 7, different: 7 });
  }, 300_000);

  it("steps down to the one person who fails and up again, never more than 500 at a time", async () => {
    const event = await addEvent(large, "20 hours");
    const { id } = await one(`select user_id id from public.member_event_rsvps where event_id = $1 order by ${place("$1::text", "user_id")} offset 249 limit 1`, [event]);
    await breakFor([id]);
    await q("insert into private.notice_sends(source_kind,source_id,notice,organization_id) values ('event',$1,'reminder',$2)", [event, large.org]);
    const portions = [];
    let most = 0;
    for (let before = 0, now = await send(event); now; now = await send(event)) {
      most = Math.max(most, now.told - before);
      before = now.told;
      portions.push(now.portion);
      expect(portions.length).toBeLessThan(200);
      await turn();
    }
    expect([...new Set(portions)].sort((a, b) => b - a)).toEqual([500, 100, 10, 1]);
    expect(portions.at(-1)).toBe(500);
    expect(most).toBe(500);
    expect((await misses(event)).map((row) => row.user_id)).toEqual([id]);
    expect(await told(event, "reminder")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
  }, 300_000);

  it("passes nobody over for a general fault, and goes on where it stopped (#16124)", async () => {
    const event = await addEvent(large);
    await breakFor(null);
    await change(event, "cancelled", large.owner);
    await untilDone();
    expect((await told(event, "cancelled")).people).toBe(0);
    expect(await misses(event)).toEqual([]);
    expect(await send(event)).toMatchObject({ told_through: "", passed_over: 0, failures: 1, last_error: "planted fault (P0001)", portion: 500 });
    await expect(q(await command())).rejects.toThrow("1 notices failed and 0 people were passed over");
    await repair();
    await goOnNow();
    await untilDone();
    expect(await told(event, "cancelled")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
  }, 300_000);

  it("does not let one failing event keep another from being told", async () => {
    const bad = await addEvent(large);
    const good = await addEvent(small, "20 hours");
    await breakFor((await q("select user_id id from public.member_event_rsvps where event_id = $1", [bad])).slice(0, 5000).map((row) => row.id));
    await change(bad, "cancelled", large.owner);
    await q("select private.event_notice_sweep()");
    // The failing people are passed over one by one, which takes long; the other event does not wait for that.
    for (let i = 0; i < 3; i++) await turn();
    expect(await told(good, "reminder")).toEqual({ people: 8, different: 8 });
    expect(await send(bad)).toMatchObject({ notice: "cancelled" });
  }, 300_000);

  // Rows no person writes here, without their own triggers.
  async function plant(work) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await work(client);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  const toldOf = async (copyKey) => one("select count(*)::int people, count(distinct n.user_id)::int different from public.member_notifications n join auth.users u on u.id = n.user_id where n.copy_key = $1 and u.email like $2", [copyKey, large.mail]);
  const forget = (copyKey) => plant(async (client) => {
    await client.query("delete from public.member_notification_deliveries where notification_id in (select id from public.member_notifications where copy_key = $1 and user_id in (select id from auth.users where email like $2))", [copyKey, large.mail]);
    await client.query("delete from public.member_notifications where copy_key = $1 and user_id in (select id from auth.users where email like $2)", [copyKey, large.mail]);
  });

  it("tells everybody who voted in a poll, each once, and writes the follow-up at the end", async () => {
    const poll = randomUUID();
    const option = randomUUID();
    try {
      await plant(async (client) => {
        await client.query("insert into public.organization_live_polls(id,organization_id,chapter_id,title,state,eligibility,results_visibility,created_by,opens_at,closed_at) values ($1,$2,$3,'Contract vote','closed','chapter','after_close',$4,now()-interval '1 hour',now())", [poll, large.org, large.chapter, large.owner]);
        await client.query("insert into public.organization_live_poll_options(id,organization_id,poll_id,label,sort_index) values ($1,$2,$3,'Yes',0)", [option, large.org, poll]);
        await client.query("insert into public.organization_live_poll_votes(organization_id,poll_id,option_id,voter_user_id) select $1,$2,$3,id from auth.users where email like $4", [large.org, poll, option, large.mail]);
      });
      const followUp = () => one("select state, recipients from private.engagement_follow_ups where source_id = $1 and kind = 'poll_results_notice'", [poll]);
      await q("select private.event_notice_sweep()");
      expect(await send(poll)).toBeDefined();
      expect(await followUp()).toBeUndefined();
      const turns = await untilDone();
      expect(Math.max(...turns.map((entry) => entry.ms))).toBeLessThan(3000);
      expect(await toldOf("poll.results")).toEqual({ people: PEOPLE, different: PEOPLE });
      expect(await followUp()).toEqual({ state: "sent", recipients: PEOPLE });
      await q("select private.event_notice_sweep()");
      expect((await toldOf("poll.results")).people).toBe(PEOPLE);
    } finally {
      await plant(async (client) => {
        for (const [table, column] of [["private.notice_sends", "source_id"], ["private.engagement_follow_ups", "source_id"], ["public.organization_live_poll_votes", "poll_id"], ["public.organization_live_poll_options", "poll_id"], ["public.organization_live_polls", "id"]]) await client.query(`delete from ${table} where ${column}::text = $1`, [poll]);
      });
      await forget("poll.results");
    }
  }, 900_000);

  it("pages through poll and minutes audiences before statistics catch up with an import", async () => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(readFileSync(new URL("./fixtures/notice-import.sql", import.meta.url), "utf8"));
      for (const kind of ["live_poll", "minutes"]) {
        const seen = new Set();
        // One statement per turn, with the same three-second bound as a delivery.
        for (let page = 0; page < 5; page += 1) {
          const result = await client.query(`with portion as (
            select p.user_id, p.place from private.notice_sends s, fresh f,
              lateral private.notice_send_people(s, 1000) p
            where s.organization_id = f.org and s.source_kind = $1
          )
          update private.notice_sends s set told_through = (select max(place collate "C") from portion)
          from fresh f where s.organization_id = f.org and s.source_kind = $1
          returning array(select user_id from portion join crowd on crowd.id = user_id) as reached`, [kind]);
          expect(result.rows[0].reached, kind).toHaveLength(1000);
          for (const id of result.rows[0].reached) seen.add(id);
        }
        expect(seen.size, kind).toBe(5000);
      }
      expect((await client.query("show enable_nestloop")).rows[0].enable_nestloop).toBe("on");
    } finally {
      await client.query("rollback");
      client.release();
    }
  }, 60_000);

  it("tells more than one person even when the list takes longer than the turn", async () => {
    const poll = randomUUID();
    const option = randomUUID();
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query("insert into public.organization_live_polls(id,organization_id,chapter_id,title,state,eligibility,results_visibility,created_by,opens_at,closed_at) values ($1,$2,$3,'Slow list','closed','chapter','after_close',$4,now() - interval '1 hour',now() - interval '1 minute')", [poll, large.org, large.chapter, large.owner]);
      await client.query("insert into public.organization_live_poll_options(id,organization_id,poll_id,label,sort_index) values ($1,$2,$3,'Yes',0)", [option, large.org, poll]);
      await client.query("insert into public.organization_live_poll_votes(organization_id,poll_id,option_id,voter_user_id) select $1,$2,$3,id from auth.users where email like $4", [large.org, poll, option, large.mail]);
      await client.query("set local session_replication_role = origin");
      await client.query("insert into private.notice_sends(source_kind,source_id,notice,organization_id) values ('live_poll',$1,'results',$2)", [poll, large.org]);
      await client.query(`alter function private.notice_send_list(private.notice_sends) rename to sends_test_list;
        create function private.notice_send_list(p_send private.notice_sends) returns table(user_id uuid, place text)
        language plpgsql security definer set search_path = '' as $f$
        begin
          perform pg_catalog.pg_sleep(0.6);
          return query select l.user_id, l.place from private.sends_test_list(p_send) l;
        end $f$`);
      const { rows: [{ left }] } = await client.query("select private.send_due_notices(clock_timestamp() + interval '400 milliseconds') as left");
      const { rows: [{ told: reached }] } = await client.query("select told from private.notice_sends where source_id = $1", [poll]);
      expect(left).toBe(true);
      expect(reached).toBeGreaterThan(1); // one a turn was the fault; how many more depends on the machine
    } finally {
      await client.query("rollback");
      client.release();
    }
  }, 120_000);

  it("sends the minutes before a meeting in portions and keeps both counts", async () => {
    const event = await addEvent(large, "20 hours");
    await q("update public.member_events set reminder_notice_sent_at = now() where id = $1", [event]);
    const record = randomUUID();
    const { id: bad } = await one("select id from auth.users where email like $1 order by id desc limit 1", [large.mail]);
    try {
      await plant(async (client) => {
        await client.query("insert into public.chapter_records(id,chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility,version,published_at) values ($1,$2,'minutes','Minutes','Body',now(),$3,'published','chapter',1,now())", [record, large.chapter, large.owner]);
        await client.query("insert into private.meeting_minutes_event_notices(record_id,organization_id,chapter_id,event_id,audience,hours_before,status) values ($1,$2,$3,$4,'all_members',48,'scheduled')", [record, large.org, large.chapter, event]);
      });
      await breakFor([bad]);
      const notice = () => one("select status, outcome, recipient_count, failed_count from private.meeting_minutes_event_notices where record_id = $1", [record]);
      expect((await one("select private.dispatch_minutes_pre_event_notices(200) n")).n).toBe(1);
      expect((await one("select private.dispatch_minutes_pre_event_notices(200) n")).n).toBe(0); // it is on its way
      const turns = await untilDone();
      expect(Math.max(...turns.map((entry) => entry.ms))).toBeLessThan(3000);
      expect(await notice()).toEqual({ status: "sent", outcome: "delivered", recipient_count: PEOPLE - 1, failed_count: 1 });
      expect(await toldOf("institutional.minutes.pre_event")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
      // The one passed over is told although the minutes count as sent.
      await repair();
      await goOnNow();
      await turn();
      expect(await misses(record)).toEqual([]);
      expect(await toldOf("institutional.minutes.pre_event")).toEqual({ people: PEOPLE, different: PEOPLE });
    } finally {
      await plant(async (client) => {
        for (const [table, column] of [["private.notice_sends", "source_id"], ["private.notice_misses", "source_id"], ["private.meeting_minutes_event_notices", "record_id"], ["public.chapter_records", "id"]]) await client.query(`delete from ${table} where ${column}::text = $1`, [record]);
      });
      await forget("institutional.minutes.pre_event");
    }
  }, 900_000);

  // Published minutes, with the save's own part done as the save does it.
  async function publish(work) {
    const record = randomUUID();
    try {
      await plant(async (client) => {
        await client.query("insert into public.chapter_records(id,chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility,version,published_at) values ($1,$2,'minutes','May meeting','Body',now(),$3,'published','chapter',1,now())", [record, large.chapter, large.owner]);
        await client.query("insert into public.chapter_record_versions(record_id,chapter_id,version,record_type,title,body,occurred_at,lifecycle_status,visibility,changed_by,access_scope_captured) values ($1,$2,1,'minutes','May meeting','Body',now(),'published','chapter',$3,true)", [record, large.chapter, large.owner]);
      });
      await work(record, () => q("select private.start_notice('record',$1,'published',null)", [record]),
        () => one("select count(*) filter (where status = 'delivered')::int delivered, count(*) filter (where status = 'failed')::int failed from public.meeting_minutes_dispatches where record_id = $1", [record]));
    } finally {
      await plant(async (client) => {
        for (const [table, column] of [["private.notice_sends", "source_id"], ["private.notice_misses", "source_id"], ["public.meeting_minutes_dispatches", "record_id"], ["public.chapter_record_versions", "record_id"], ["public.chapter_records", "id"]]) await client.query(`delete from ${table} where ${column}::text = $1`, [record]);
      });
      await forget("institutional.minutes.published");
    }
  }

  it("tells everybody of published minutes, each once, with the title, the chapter and an entry for each person", async () => {
    await publish(async (record, start, entries) => {
      await start();
      const first = (await entries()).delivered;
      expect(first).toBeGreaterThanOrEqual(500);
      const turns = await untilDone();
      expect(Math.max(...turns.map((entry) => entry.ms))).toBeLessThan(3000);
      expect(await entries()).toEqual({ delivered: PEOPLE, failed: 0 });
      expect(await toldOf("institutional.minutes.published")).toEqual({ people: PEOPLE, different: PEOPLE });
      // The notice opens the Chapter record only when it names its chapter, also when a job wrote it.
      expect(await q("select distinct title, body, kind, source_chapter_id from public.member_notifications where copy_key = 'institutional.minutes.published' and user_id in (select id from auth.users where email like $1)", [large.mail]))
        .toEqual([{ title: "Meeting minutes published", body: "May meeting is ready in My campaign, under The record.", kind: "general", source_chapter_id: large.chapter }]);
      expect(await send(record)).toBeUndefined();
    });
  }, 300_000);

  it("writes the one person not told of published minutes as failed, and as delivered once they are told", async () => {
    const { id } = await one("select id from auth.users where email like $1 order by id limit 1", [large.mail]);
    await publish(async (record, start, entries) => {
      await breakFor([id]);
      await start();
      await untilDone();
      expect(await entries()).toEqual({ delivered: PEOPLE - 1, failed: 1 });
      await repair();
      await goOnNow();
      await turn();
      expect(await entries()).toEqual({ delivered: PEOPLE, failed: 0 });
      expect(await toldOf("institutional.minutes.published")).toEqual({ people: PEOPLE, different: PEOPLE });
    });
  }, 300_000);

  it("names published minutes to nobody passed over who has left the union since", async () => {
    const { id } = await one("select id from auth.users where email like $1 order by id limit 1", [large.mail]);
    const member = (status) => plant((client) => client.query("update public.organization_memberships set status = $3, revoked_at = case when $3 = 'active' then null else now() end where organization_id = $1 and user_id = $2", [large.org, id, status]));
    await publish(async (record, start, entries) => {
      await breakFor([id]);
      await start();
      await untilDone();
      expect(await misses(record)).toMatchObject([{ user_id: id }]);
      await repair();
      await member("revoked");
      try {
        await goOnNow();
        await turn();
        expect(await misses(record)).toEqual([]);
        expect(await toldOf("institutional.minutes.published")).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
        expect(await entries()).toEqual({ delivered: PEOPLE - 1, failed: 1 });
      } finally {
        await member("active");
      }
    });
  }, 300_000);

  it("stops telling of minutes that were taken back", async () => {
    await publish(async (record, start, entries) => {
      await start();
      const { delivered } = await entries();
      await q("update public.chapter_records set lifecycle_status = 'draft', version = 2 where id = $1", [record]);
      await untilDone();
      expect((await entries()).delivered).toBe(delivered);
      expect(await send(record)).toBeUndefined();
    });
  }, 300_000);

  it("refuses its rollback while a notice is on its way, and undoes itself after", async () => {
    const event = await addEvent(large);
    await halfway(event, "cancelled", 10);
    const inside = (sql) => sql.replace(/^begin;$/m, "").replace(/^commit;$/m, "");
    const body = inside(inverse);
    // What stands on this change comes out first.
    const later = filesStandingOn(STEM, ["private.notice_sends", "private.start_notice", "private.tell_notice"]).map((name) => inside(undoText(name)));
    const client = await pool.connect();
    try {
      await client.query("begin");
      for (const undo of later) await client.query(undo);
      await expect(client.query(body)).rejects.toMatchObject({ code: "55000", message: expect.stringContaining("a notice is on its way") });
      await client.query("rollback");
      await untilDone();
      await client.query("begin");
      for (const undo of later) await client.query(undo);
      await client.query(body);
      expect((await client.query("select to_regclass('private.notice_sends') t")).rows[0].t).toBeNull();
      expect((await client.query("select prosrc from pg_proc where oid = 'public.cancel_member_event(text,text)'::regprocedure")).rows[0].prosrc).toContain("private.notify_member_event(m.user_id, p_id, 'cancelled')");
    } finally {
      await client.query("rollback");
      client.release();
    }
  }, 300_000);
});
