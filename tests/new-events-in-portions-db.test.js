// @vitest-environment node
// PERF-UG-NEW-EVENT-ANNOUNCED-TO-EVERYBODY-IN-ONE-STEP-20261230 (first line of #16791): the organizer's save
// tells the first people of a new event and event-notices-tick tells the rest, like a changed event (#16097).
// Invented people in one transaction that is rolled back, on the owned disposable database only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "new_events_tell_their_people_in_portions";
const undoOf = (name) => readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8");
const inside = (sql) => sql.replace(/^begin;$/m, "").replace(/^commit;$/m, "");
const PEOPLE = Number(process.env.NOTICE_PEOPLE ?? 2400);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("a new event in portions (text)", () => {
  it("is one hosted-safe transaction each way, and both writers start the announcement the same way", () => {
    const sql = loadMigrationSql(STEM);
    for (const text of [sql, undoOf(findMigrationName(STEM))]) expect(sourceTransactionProblem(text)).toBeNull();
    for (const name of ["public.create_member_event(", "public.create_member_event_model("]) {
      expect(fnBody(stripComments(sql), name)).toContain("perform private.announce_new_event(");
      expect(fnBody(stripComments(sql), name)).not.toContain("notify_event_audience(");
      expect(fnBody(undoOf(findMigrationName(STEM)), name)).toContain("perform private.notify_event_audience(");
    }
  });
});

live("a new event in portions (#16791)", () => {
  const tag = randomUUID().slice(0, 8);
  const org = randomUUID();
  const elsewhere = randomUUID();
  const chapter = { hall: `new-hall-${tag}`, big: `new-big-${tag}`, near: `new-near-${tag}`, far: `new-far-${tag}`, foreign: `new-foreign-${tag}` };
  const session = randomUUID();
  let db;
  let boss;
  let hall;
  const q = async (text, values) => (await db.query(text, values)).rows;
  const one = async (text, values) => (await q(text, values))[0];

  async function people(union, home, many) {
    const ids = (await q("insert into auth.users(id,email) select gen_random_uuid(), 'new-'||gen_random_uuid()||'@example.invalid' from generate_series(1,$1::int) returning id", [many])).map(({ id }) => id);
    await q("insert into public.organization_memberships(organization_id,user_id,status) select $1,unnest($2::uuid[]),'active' on conflict do nothing", [union, ids]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) select unnest($1::uuid[]),$2,'active' on conflict do nothing", [ids, home]);
    await q("update public.member_profiles set chapter_id=$1 where id = any($2::uuid[])", [home, ids]);
    return ids;
  }
  const asOwner = async () => { await q("reset role"); await q("select set_config('request.jwt.claims','',true)"); };
  // What the website does when the organizer saves a new event.
  async function create({ from = chapter.hall, region = false, everywhere = false, startsIn = "3 days", times = null } = {}) {
    const id = `new-event-${randomUUID().slice(0, 12)}`;
    await asOwner();
    await q("update public.member_profiles set chapter_id=$1 where id=$2", [from, boss]);
    await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: "authenticated", sub: boss, session_id: session, aal: "aal2" })]);
    await q("set local role authenticated");
    const common = [id, "Town hall", startsIn, "Hall", "Questions", region, everywhere];
    const at = performance.now();
    const { r } = times === null
      ? await one("select public.create_member_event($1,$2,now()+$3::interval,$4,$5,null,$6,$7) r", common)
      : await one("select public.create_member_event_model($1,$2,now()+$3::interval,$4,$5,null,$6,$7,p_occurrences => $8) r", [...common, times]);
    const ms = performance.now() - at;
    await asOwner();
    return { id, ms, answer: r };
  }
  const told = async (event) => (await q("select user_id from private.member_notification_event_sources where source_event_id = $1 and source_event_change = 'created'", [event])).map((row) => row.user_id).sort();
  const send = async (event) => one("select * from private.notice_sends where source_id = $1 and notice = 'created'", [event]);
  const misses = async (event) => q("select * from private.notice_misses where source_id = $1", [event]);
  const goOnNow = () => q("update private.notice_sends set next_try_at = now() - interval '1 second'; update private.notice_misses set next_try_at = now() - interval '1 second'");
  async function turns() {
    let longest = 0;
    for (let count = 1; count < 200; count += 1) {
      const at = performance.now();
      const { left } = await one("select private.send_due_notices(clock_timestamp() + interval '400 milliseconds') as left");
      longest = Math.max(longest, performance.now() - at);
      if (!left) return longest;
    }
    throw new Error("the announcement never ended");
  }
  // On its way after exactly n people, however fast the machine is.
  async function halfway(event, n) {
    await turns();
    const { key } = await one("select max(p) key from (select md5($1::text || ':' || user_id::text) collate \"C\" p from private.member_notification_event_sources where source_event_id = $1 and source_event_change = 'created' order by 1 limit $2) x", [event, n]);
    await q("delete from public.member_notifications where id in (select notification_id from private.member_notification_event_sources where source_event_id = $1 and source_event_change = 'created' and md5($1::text || ':' || user_id::text) collate \"C\" > $2)", [event, key]);
    await q("insert into private.notice_sends(source_kind,source_id,notice,organization_id,actor,told_through,told) values ('event',$1,'created',$2,$3,$4,$5)", [event, org, boss, key, n]);
    expect(await told(event)).toHaveLength(n);
  }
  const breakFor = (id) => q(`create or replace function private.new_event_fault() returns trigger language plpgsql set search_path = '' as $f$
    begin if new.user_id = ${pg.escapeLiteral(id)}::uuid then raise exception 'planted fault'; end if; return new; end $f$;
    create or replace trigger new_event_fault before insert on public.member_notifications for each row execute function private.new_event_fault()`);
  const repair = () => q("drop trigger new_event_fault on public.member_notifications");

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "new-events-in-portions-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    expect(await q("select 1 from private.notice_sends union all select 1 from private.notice_misses")).toEqual([]);
    [boss] = (await q("insert into auth.users(id,email) values (gen_random_uuid(),$1) returning id", [`new-boss-${tag}@example.invalid`])).map(({ id }) => id);
    await q("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3),($4,$5,$5,$3)", [org, `new-org-${tag}`, boss, elsewhere, `new-other-${tag}`]);
    let order = 98500;
    for (const [name, region] of [["hall", "west"], ["big", null], ["near", "west"], ["far", "east"], ["foreign", "west"]]) {
      await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index,region) values ($1,$1,$1,$2,false,$3,$4)", [chapter[name], name === "foreign" ? elsewhere : org, order += 1, region]);
    }
    await q("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, boss]);
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active'),($1,$3,'active') on conflict do nothing", [boss, chapter.hall, chapter.big]);
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, boss]);
    await q("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2),($1,'admin',$3) on conflict do nothing", [boss, chapter.hall, chapter.big]);
    await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), boss]);
    await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, boss]);
    hall = await people(org, chapter.hall, 26);
    await q("update private.notification_controls set outbound_enabled = true where id");
  }, 120_000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });
  beforeEach(() => q("savepoint scenario"));
  afterEach(() => db.query("rollback to savepoint scenario; release savepoint scenario"));

  it("tells an ordinary chapter inside the save, each once and not the organizer, and leaves nothing behind", async () => {
    const { id, answer } = await create();
    expect(answer).toEqual({ id, created: true });
    expect(await told(id)).toEqual([...hall].sort());
    expect(await send(id)).toBeUndefined();
    expect(await one("select count(*)::int n, count(distinct user_id)::int people from public.member_notifications where copy_key = 'event.created' and user_id = any($1::uuid[])", [hall])).toEqual({ n: 26, people: 26 });
  });

  it("saves the event and tells the other people when one person's notice fails, and tells that one later", async () => {
    const [bad] = hall;
    await breakFor(bad);
    const { id } = await create();
    expect(await one("select count(*)::int n from public.member_events where id = $1", [id])).toEqual({ n: 1 });
    expect(await told(id)).toEqual(hall.filter((person) => person !== bad).sort());
    expect(await misses(id)).toMatchObject([{ user_id: bad, notice: "created", reason: "planted fault (P0001)" }]);
    await repair();
    await goOnNow();
    await turns();
    expect(await misses(id)).toEqual([]);
    expect(await told(id)).toEqual([...hall].sort());
  });

  it("tells exactly the people the event is for: the chapter, the region or the whole union, by membership and not by the open chapter", async () => {
    const near = await people(org, chapter.near, 3);
    const far = await people(org, chapter.far, 3);
    const foreign = await people(elsewhere, chapter.foreign, 3);
    const [both, gone, left] = await people(org, chapter.hall, 3);
    // One has another chapter open and belongs to two, one is no longer of the union, one has left the chapter.
    await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [both, chapter.far]);
    await q("update public.member_profiles set chapter_id=$1 where id=$2", [chapter.far, both]);
    await q("set local session_replication_role = replica");
    await q("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org, gone]);
    await q("delete from public.member_chapter_memberships where user_id=$1", [left]);
    await q("set local session_replication_role = origin");
    for (const [shape, expected] of [[{}, [...hall, both]], [{ region: true }, [...hall, both, ...near]], [{ everywhere: true }, [...hall, both, ...near, ...far]]]) {
      const { id } = await create(shape);
      await turns();
      const heard = await told(id);
      expect(heard, JSON.stringify(shape)).toEqual([...expected].sort());
      for (const person of [boss, gone, left, ...foreign]) expect(heard).not.toContain(person);
    }
  });

  it("announces a series once, by its first date", async () => {
    const { id, answer } = await create({ times: 3 });
    expect(answer.occurrenceIds).toHaveLength(3);
    expect(await told(id)).toEqual([...hall].sort());
    for (const other of answer.occurrenceIds.slice(1)) expect(await told(other)).toEqual([]);
    expect(await q("select 1 from private.notice_sends where source_id = any($1::text[])", [answer.occurrenceIds])).toEqual([]);
  });

  it("waits while the event is cancelled, goes on once it is restored, and ends with the event", async () => {
    const { id } = await create();
    await halfway(id, 10);
    await q("update public.member_events set cancelled_at = now() where id = $1", [id]);
    await turns();
    expect(await told(id)).toHaveLength(10);
    expect((await send(id)).next_try_at.getTime()).toBeGreaterThan(Date.now());
    await q("update public.member_events set cancelled_at = null where id = $1", [id]);
    await goOnNow();
    await turns();
    expect(await told(id)).toEqual([...hall].sort());

    for (const end of ["starts_at = now() - interval '1 minute'", "created_at = now() - interval '8 days'"]) {
      const { id: over } = await create();
      await halfway(over, 10);
      await q(`update public.member_events set ${end} where id = $1`, [over]);
      await turns();
      expect(await told(over), end).toHaveLength(10);
      expect(await send(over), end).toBeUndefined();
    }
  });

  it("refuses its undo while a new event is being announced, and puts the former writers back after", async () => {
    const name = findMigrationName(STEM);
    for (const later of filesStandingOn(STEM, ["private.notice_sends", "private.start_notice", "private.announce_new_event"])) await q(inside(undoOf(later)));
    const { id } = await create();
    await halfway(id, 10);
    await q("savepoint refused");
    await expect(q(inside(undoOf(name)))).rejects.toMatchObject({ code: "55000", message: expect.stringContaining("still being announced") });
    await q("rollback to savepoint refused");
    await goOnNow();
    await turns();
    await q(inside(undoOf(name)));
    expect((await one("select to_regprocedure('private.announce_new_event(text,uuid)') f")).f).toBeNull();
    const { id: former } = await create();
    expect(await told(former)).toEqual([...hall].sort());
    await q(inside(loadMigrationSql(STEM)));
    const { id: again } = await create();
    expect(await told(again)).toEqual([...hall].sort());
  }, 60_000);

  it("keeps the undo of the file below from running first", async () => {
    // Without that, every new event would be refused, and after a repair of that file nobody would be told.
    const below = inside(undoOf(findMigrationName("event_poll_and_minutes_notices_in_portions")));
    const standing = () => one("select md5(string_agg(p.oid::text || md5(p.prosrc), ',' order by p.oid)) functions, to_regclass('private.notice_sends') is not null as sends from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private')");
    const before = await standing();
    await q("savepoint below");
    await expect(q(below)).rejects.toMatchObject({ code: "55000", message: expect.stringContaining("public.delete_member_event(text)") });
    await q("rollback to savepoint below");
    expect(await standing()).toEqual(before);
    expect(before.sends).toBe(true);
    const { id } = await create();
    expect(await told(id)).toEqual([...hall].sort());
  });

  it(`saves an event for ${PEOPLE} people without holding other saves for three seconds, and tells each once`, async () => {
    const many = await people(org, chapter.big, PEOPLE);
    const { id, ms } = await create({ from: chapter.big });
    const first = (await told(id)).length;
    expect(first).toBeGreaterThanOrEqual(500);
    const longest = await turns();
    console.log(`new event: ${PEOPLE} people, the save ${Math.round(ms)} ms with ${first} told, longest turn ${Math.round(longest)} ms`);
    expect(ms).toBeLessThan(3000);
    expect(longest).toBeLessThan(3000);
    expect(await told(id)).toEqual([...many].sort());
    // From the middle, as after a save that reached only the first people.
    await halfway(id, 700);
    expect(await turns()).toBeLessThan(3000);
    expect(await told(id)).toEqual([...many].sort());
    expect(await send(id)).toBeUndefined();
  }, 300_000);
});
