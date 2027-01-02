// @vitest-environment node
// PERF-UNIONGROUND-EVENT-MINUTES-AND-POLL-NOTICES-TO-A-LARGE-CHAPTER-HOLD-EVERY-SAVE-20261224 (#16097):
// somebody cancels an event, or the reminders go out, at the very moment this migration is applied. The migration
// changes two tables a sender writes one after the other. Taken in the wrong order PostgreSQL ends the sender, the
// event is cancelled and nobody is told. The real files run here in one session and the real functions in another.
// Invented people on the owned disposable database only. The migration is installed again at the end.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName } from "./helpers/migration.js";

const NAME = findMigrationName("event_poll_and_minutes_notices_in_portions");
const file = (folder, name) => readFileSync(new URL(`../supabase/${folder}/${name}`, import.meta.url), "utf8");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("event notices while the migration is applied (#16097)", () => {
  const marker = randomUUID().slice(0, 8);
  const org = randomUUID();
  const chapter = `beside-${marker}`;
  const officer = { id: randomUUID(), session: randomUUID() };
  const people = Array.from({ length: 20 }, () => randomUUID());
  // Files that stand on this one come out first and go back on last.
  const later = filesStandingOn("event_poll_and_minutes_notices_in_portions", ["private.notice_sends", "private.start_notice", "private.tell_notice"]).reverse();
  const clients = [];
  let jobs = [];
  let outbound;
  let db;
  let saver;
  let applier;
  let holder;

  const q = async (text, values) => (await db.query(text, values)).rows;
  const installed = async () => (await q("select to_regclass('private.notice_sends') is not null as on"))[0].on;
  async function applied() {
    if (!(await installed())) await db.query(file("migrations", NAME));
    for (const name of later.filter((entry) => !standing.has(entry))) await db.query(file("migrations", name));
    later.forEach((name) => standing.add(name));
  }
  const standing = new Set(later);
  async function laterOut() {
    for (const name of [...later].reverse()) {
      if (standing.has(name)) await db.query(file("rollback", name));
      standing.delete(name);
    }
  }
  async function undone() {
    await laterOut();
    if (await installed()) await db.query(file("rollback", NAME));
  }

  beforeAll(async () => {
    for (let i = 0; i < 4; i += 1) {
      const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "apply-beside-a-save-proof" });
      await client.connect();
      clients.push(client);
    }
    [db, saver, applier, holder] = clients;
    jobs = (await q("select jobid from cron.job where active")).map((row) => row.jobid);
    for (const id of jobs) await q("select cron.alter_job($1::bigint, active := false)", [id]);
    [{ outbound_enabled: outbound }] = await q("select outbound_enabled from private.notification_controls where id");
    await q("update private.notification_controls set outbound_enabled = true where id");
    for (const id of [officer.id, ...people]) await q("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await q("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3)", [org, chapter, officer.id]);
    await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$2,false,98455)", [chapter, org]);
    for (const id of [officer.id, ...people]) {
      await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
      await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    }
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, officer.id]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2) on conflict do nothing", [officer.id, chapter]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), officer.id]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [officer.session, officer.id]);
  }, 120_000);

  afterAll(async () => {
    try {
      // The holder first: the others may still be waiting for its lock.
      for (const client of [holder, saver, applier]) await client?.query("rollback; select pg_advisory_unlock_all()").catch(() => {});
      if (!db) return;
      await db.query("rollback");
      await applied();
      await q("update private.notification_controls set outbound_enabled = $1 where id", [outbound]);
      await q("begin");
      await q("set local session_replication_role = replica");
      await q("delete from private.member_notification_event_sources where source_event_chapter_id = $1", [chapter]);
      await q(`do $clean$ declare r record; begin
        for r in select c.conrelid::regclass as child, a.attname as col, c.confrelid as parent from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
          where c.contype = 'f' and cardinality(c.conkey) = 1 and c.confrelid in ('auth.users'::regclass, 'public.member_profiles'::regclass, 'public.organizations'::regclass, 'public.chapters'::regclass) loop
          execute format('delete from %s where %I::text = any (%L::text[])', r.child, r.col, '{${[org, chapter, officer.id, ...people].join(",")}}');
        end loop; end $clean$`);
      await q("delete from public.member_profiles where id = any($1::uuid[])", [[officer.id, ...people]]);
      await q("delete from auth.users where id = any($1::uuid[])", [[officer.id, ...people]]);
      await q("delete from public.chapters where id = $1", [chapter]);
      await q("delete from public.organizations where id = $1", [org]);
      await q("commit");
      for (const id of jobs) await q("select cron.alter_job($1::bigint, active := true)", [id]);
    } finally {
      for (const client of clients) await client.end();
    }
  }, 120_000);

  async function addEvent(startsIn) {
    const id = `beside-${randomUUID().slice(0, 12)}`;
    await q(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
      values ($1,'Town hall',now()+$2::interval,'Hall','Questions',$3,(select coalesce(max(order_index),0)+1 from public.member_events),$4)`,
    [id, startsIn, `SG-${id.slice(7, 13).toUpperCase()}`, chapter]);
    for (const person of people) await q("insert into public.member_event_rsvps(event_id,user_id,status) values ($1,$2,'going')", [id, person]);
    return id;
  }
  // What the website does when an officer cancels an event.
  async function cancel(event) {
    await saver.query("begin");
    try {
      await saver.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: officer.id, session_id: officer.session, aal: "aal2" })]);
      await saver.query("set local role authenticated");
      const { rows: [{ r }] } = await saver.query("select public.cancel_member_event($1) as r", [event]);
      await saver.query("commit");
      return r;
    } catch (error) {
      await saver.query("rollback");
      throw error;
    }
  }
  const told = async (event, notice) => (await q(`select count(*)::int as notices, count(distinct s.user_id)::int as people, count(distinct d.user_id)::int as mailed
    from private.member_notification_event_sources s left join public.member_notification_deliveries d on d.notification_id = s.notification_id and d.channel = 'email'
    where s.source_event_id = $1 and s.source_event_change = $2`, [event, notice]))[0];
  const everybodyOnce = { notices: 20, people: 20, mailed: 20 };

  const outcome = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, code: error.code, message: error.message }));
  // Until the client waits for that very session. Any other wait proves nothing: the migration takes the gate near its
  // end, and another session can hold it up for a moment before that. The save would then find the gate free (#8477).
  async function untilWaiting(client, other, what) {
    for (let look = 0; look < 160; look += 1) {
      const [{ waits }] = await q("select $2::int = any(pg_catalog.pg_blocking_pids($1::int)) as waits", [client.processID, other.processID]);
      if (waits) return;
      await new Promise((done) => setTimeout(done, 25));
    }
    throw new Error(`${what} never waited for the session it should wait for`);
  }
  // The sender stops in the middle of its notices, where it asks for the union's daily total. The migration, or its undo,
  // starts and waits. It has waited longer than PostgreSQL's deadlock check (1 s) before the sender goes on.
  async function besideASender(send, folder = "migrations") {
    await holder.query("select pg_advisory_lock(hashtextextended('organization_notification_rate:' || $1::text, 0))", [org]);
    const sent = outcome(send());
    await untilWaiting(saver, holder, "the sender");
    const apply = outcome(applier.query(file(folder, NAME)));
    await untilWaiting(applier, saver, "the migration");
    await new Promise((done) => setTimeout(done, 1300));
    await holder.query("select pg_advisory_unlock_all()");
    const both = [await sent, await apply];
    if (!both[1].ok) await applier.query("rollback");
    return both;
  }
  async function runJob() {
    const [{ command }] = await q("select command from cron.job where jobname = 'event-notices-tick'");
    await db.query(command);
    expect(await q("select * from private.notice_sends where organization_id = $1", [org])).toEqual([]);
  }

  it("tells everybody once of an event that is cancelled while the migration waits", async () => {
    await undone();
    const event = await addEvent("3 days");
    const [saved, apply] = await besideASender(() => cancel(event));
    expect(apply).toMatchObject({ ok: true });
    expect(saved).toMatchObject({ ok: true, value: { cancelled: true, changed: true } });
    expect(await told(event, "cancelled")).toEqual(everybodyOnce);
    await applied();
    await runJob();
    expect(await told(event, "cancelled")).toEqual(everybodyOnce);
  }, 120_000);

  it("tells everybody once when the cancellation comes while the migration already holds the gate", async () => {
    await undone();
    const event = await addEvent("3 days");
    await holder.query("begin");
    await holder.query("lock table public.member_notification_deliveries in access share mode");
    const apply = outcome(applier.query(file("migrations", NAME)));
    await untilWaiting(applier, holder, "the migration");
    const saved = outcome(cancel(event));
    await untilWaiting(saver, applier, "the save");
    await holder.query("commit");
    expect(await apply).toMatchObject({ ok: true });
    expect(await saved).toMatchObject({ ok: true, value: { cancelled: true, changed: true } });
    expect(await told(event, "cancelled")).toEqual(everybodyOnce);
    await applied();
    await runJob();
    expect(await told(event, "cancelled")).toEqual(everybodyOnce);
  }, 120_000);

  it("tells everybody once of an event that is cancelled while the migration is undone", async () => {
    await undone();
    await applied();
    await laterOut();
    const event = await addEvent("3 days");
    const [saved, undo] = await besideASender(() => cancel(event), "rollback");
    expect(undo).toMatchObject({ ok: true });
    expect(saved).toMatchObject({ ok: true, value: { cancelled: true, changed: true } });
    expect(await installed()).toBe(false);
    expect(await told(event, "cancelled")).toEqual(everybodyOnce);
  }, 120_000);

  it("never cancels an event with nobody told when the cancellation comes during the undo", async () => {
    await undone();
    await applied();
    await laterOut();
    // The website uses its database sessions again: this one has sent such a notice before.
    const before = await addEvent("3 days");
    await cancel(before);
    expect(await told(before, "cancelled")).toEqual(everybodyOnce);
    const event = await addEvent("3 days");
    // The undo stops where it gives the job its former times: it has locked the tables of the waiting notices and not yet
    // dropped them. Later is no proof: the drops also lock the accounts, and the save would stop before it cancels.
    await holder.query("begin");
    await holder.query("select cron.alter_job(jobid, schedule := schedule) from cron.job where jobname = 'event-notices-tick'");
    const undo = outcome(applier.query(file("rollback", NAME)));
    await untilWaiting(applier, holder, "the undo");
    const saved = outcome(cancel(event));
    await untilWaiting(saver, applier, "the save");
    await holder.query("rollback");
    expect(await undo).toMatchObject({ ok: true });
    const { ok } = await saved;
    const [{ cancelled }] = await q("select cancelled_at is not null as cancelled from public.member_events where id = $1", [event]);
    // Refused and left as it was, or cancelled with everybody told.
    expect({ ok, cancelled, told: await told(event, "cancelled") }).toEqual(ok
      ? { ok: true, cancelled: true, told: everybodyOnce }
      : { ok: false, cancelled: false, told: { notices: 0, people: 0, mailed: 0 } });
  }, 120_000);

  it("tells everybody once when the former job is sending reminders at that moment", async () => {
    await undone();
    const event = await addEvent("20 hours");
    const [sent, apply] = await besideASender(() => saver.query("select private.event_notice_sweep()"));
    expect(apply).toMatchObject({ ok: true });
    expect(sent).toMatchObject({ ok: true });
    expect(await told(event, "reminder")).toEqual(everybodyOnce);
    // The new job sees that they have been reminded.
    await applied();
    await runJob();
    expect(await told(event, "reminder")).toEqual(everybodyOnce);
  }, 120_000);

  it("never saves a new event with nobody told when it comes while its own change is undone (#16791)", async () => {
    const own = findMigrationName("new_events_tell_their_people_in_portions");
    // What stands on that file comes out before it.
    await applied();
    for (const name of later.slice(later.indexOf(own) + 1).reverse()) { await db.query(file("rollback", name)); standing.delete(name); }
    async function create() {
      const id = `beside-${randomUUID().slice(0, 12)}`;
      await saver.query("begin");
      try {
        await saver.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", sub: officer.id, session_id: officer.session, aal: "aal2" })]);
        await saver.query("set local role authenticated");
        await saver.query("select public.create_member_event($1,'Town hall',now()+interval '3 days','Hall','Questions',null,false,false)", [id]);
        await saver.query("commit");
      } catch (error) {
        await saver.query("rollback");
        throw Object.assign(error, { event: id });
      }
      return id;
    }
    // The website uses its database sessions again: this one has saved a new event before.
    expect(await told(await create(), "created")).toMatchObject({ notices: 20, people: 20 });
    // The undo has the gate and waits for the table of the waiting notices.
    await holder.query("begin");
    await holder.query("lock table private.notice_sends in access share mode");
    const undo = outcome(applier.query(file("rollback", own)));
    await untilWaiting(applier, holder, "the undo");
    const saved = create().then((id) => ({ ok: true, id }), (error) => ({ ok: false, id: error.event }));
    await untilWaiting(saver, applier, "the save");
    await holder.query("rollback");
    expect(await undo).toMatchObject({ ok: true });
    standing.delete(own);
    const { ok, id } = await saved;
    const [{ events }] = await q("select count(*)::int as events from public.member_events where id = $1", [id]);
    const { notices, people: heard } = await told(id, "created");
    // Refused and not there, or there with everybody told.
    expect({ ok, events, notices, heard }).toEqual(ok ? { ok: true, events: 1, notices: 20, heard: 20 } : { ok: false, events: 0, notices: 0, heard: 0 });
  }, 120_000);
});
