// @vitest-environment node
// PERF-UG-VOTE-NOTICE-TO-A-VERY-LARGE-CHAPTER-STOPS-ALL-VOTE-NOTICES-20261224
// (#15974, #15977): vote notices go out in portions, and one vote never stops
// the others. #16124: one person whose notice always fails never stops the vote,
// and nobody is left out unseen. Invented people on the owned disposable database only.
// VOTE_NOTICE_PEOPLE=25000 repeats the size asked for on the record.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, laterMigrationsNaming, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "vote_notices_in_portions";
const PEOPLE = Number(process.env.VOTE_NOTICE_PEOPLE ?? 1200);
const PORTION = 500;
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const ONE_FAILS = "vote_notices_pass_one_failure_and_waiting_alerts_ask_the_choice";
const undoOf = (name) => readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8").replace(/^begin;$/m, "").replace(/^commit;$/m, "");
const SEND = "private.send_ballot_notice_portion(";
const source = (sql, name) => fnBody(sql, name).split("$function$")[1];
const inverse = readFileSync(new URL(`../supabase/rollback/${findMigrationName(STEM)}`, import.meta.url), "utf8");

describe("vote notices in portions (text)", () => {
  const sql = stripComments(loadMigrationSql(STEM));

  it("takes people only from the organization-bound recipient list, in one block a vote", () => {
    const portion = fnBody(sql, "private.send_ballot_notice_portion(");
    expect(portion.match(/private\.ballot_notice_recipients\(p_chapter_id, p_created_by\)/g)).toHaveLength(1);
    expect(portion).not.toMatch(/member_profiles|member_ballot_choices/);
    expect(portion).toContain("limit 500");
    expect(portion).toContain("when query_canceled then");
    expect(portion).toContain("when others then");
    expect(portion.indexOf("when lock_not_available then")).toBeLessThan(portion.indexOf("when query_canceled then"));
    // A run that only waited ends with the text the mirror of the job runs reads as deferred.
    expect(sql).toContain("raise exception 'canceling statement due to lock timeout' using errcode = '55P03'");
    expect(loadMigrationSql("coordinator_people_timeline")).toContain("like 'ERROR:  canceling statement due to lock timeout%'");
    expect(sql).toContain("alter function private.ballot_notice_recipients(text, uuid) set enable_nestloop = 'off'");
    const sweep = fnBody(sql, "private.ballot_notice_sweep()");
    for (const notice of ["opened", "closing", "results"]) expect(sweep).toContain(`b.created_by, 'vote.${notice}', turns_end)`);
  });

  it("puts the former function and job command back in the rollback", () => {
    const former = fnBody(loadMigrationSql("ballot_notice_targets"), "private.ballot_notice_sweep()");
    expect(fnBody(inverse, "private.ballot_notice_sweep()")).toBe(former);
    expect(inverse).toContain("alter function private.ballot_notice_recipients(text, uuid) reset enable_nestloop");
    expect(inverse).toContain("command := ' select private.ballot_notice_sweep(); ')");
  });
});

describe("one failing person and a vote (text, #16124)", () => {
  const sql = stripComments(loadMigrationSql(ONE_FAILS));

  it("takes people only from the organization-bound list, and marks a vote as told only behind the look at its list", () => {
    const portion = fnBody(sql, "private.send_ballot_notice_portion(");
    expect(portion.match(/private\.ballot_notice_recipients\(p_chapter_id, p_created_by\)/g)).toHaveLength(2);
    expect(portion).not.toMatch(/member_profiles|member_ballot_choices/);
    expect(portion.indexOf("if next_miss is not null then")).toBeGreaterThan(-1);
    expect(portion.indexOf("if next_miss is not null then")).toBeLessThan(portion.indexOf("update public.member_ballots"));
    expect(portion.match(/update public\.member_ballots/g)).toHaveLength(1);
  });

  it("puts the former function and job command back in its undo", () => {
    const former = loadMigrationSql(STEM);
    const undo = undoOf(findMigrationName(ONE_FAILS));
    expect(source(undo, SEND)).toBe(source(former, SEND));
    const command = (text) => text.split("$command$")[1];
    expect(command(undo)).toBe(command(former));
  });
});

live("vote notices in portions (#15974)", () => {
  const marker = randomUUID().slice(0, 8);
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  let pool;
  let outbound;
  let jobs = [];
  const unions = [];
  const votes = [];

  const q = async (text, values) => (await pool.query(text, values)).rows;
  const one = async (text, values) => (await q(text, values))[0];

  async function addUnion(name, people) {
    const org = randomUUID();
    const chapter = `votes-${name}-${marker}`;
    const mail = `votes-${marker}-${name}-%`;
    unions.push({ org, chapter, mail });
    // In portions too: every person takes locks here as well, held to the end of the statement.
    let owner;
    for (let from = 1; from <= people; from += 1000) {
      const ids = (await q("insert into auth.users(id,email) select gen_random_uuid(), 'votes-'||$1::text||'-'||$2::text||'-'||g||'@example.invalid' from generate_series($3::int,$4::int) g returning id", [marker, name, from, Math.min(from + 999, people)])).map((row) => row.id);
      if (!owner) {
        [owner] = ids;
        await q("insert into public.organizations(id,slug,name,created_by) values ($1,$2,$2,$3)", [org, chapter, owner]);
        await q("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$2,false,$3)", [chapter, org, 991000 + unions.length]);
      }
      await q("insert into public.organization_memberships(organization_id,user_id,status) select $1,unnest($2::uuid[]),'active' on conflict do nothing", [org, ids]);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) select unnest($2::uuid[]),$1,'active' on conflict do nothing", [chapter, ids]);
      await q("update public.member_profiles set chapter_id=$1 where id = any($2::uuid[])", [chapter, ids]);
    }
    return { org, chapter, owner, mail, people };
  }

  // Everything but the wanted notice counts as sent already.
  async function addVote(union, name, notice = "opened") {
    const id = `votes-${name}-${marker}`;
    votes.push(id);
    const closes = { opened: "now() + interval '3 days'", closing: "now() + interval '2 hours'", results: "now() - interval '1 minute'" }[notice];
    await q(`insert into public.member_ballots(id,title,closes_at,active,order_index,chapter_id,campaign_state,created_by,published_at,
        opened_notice_sent_at,closing_notice_sent_at,results_notice_sent_at)
      values ($1,$1,${closes},$2,$3,$4,$5,$6,now() - interval '1 day',
        case when $7='opened' then null else now() end, case when $7='closing' then null else now() end, case when $7='results' then null else now() end)`,
    [id, notice !== "results", 991000 + votes.length, union.chapter, notice === "results" ? "closed" : "open", union.owner, notice]);
    return id;
  }

  const told = async (vote) => (await one("select count(*)::int people, count(distinct user_id)::int different from public.member_notifications where notice_ballot_id = $1", [vote]));
  const stamp = async (vote, notice = "opened") => (await one(`select ${notice}_notice_sent_at at from public.member_ballots where id = $1`, [vote])).at;
  const progress = async (vote) => one("select * from private.ballot_notice_progress where ballot_id = $1", [vote]);

  // One run as the job makes it: a transaction of its own. The gate is held from the first line to the commit.
  async function run({ end = "commit" } = {}) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const startedAt = performance.now();
      const { left } = (await client.query("select private.ballot_notice_sweep() as left")).rows[0];
      const locks = (await client.query("select count(*)::int n from pg_locks where pid = pg_backend_pid()")).rows[0].n;
      await client.query(end);
      return { left, locks, ms: performance.now() - startedAt };
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function runUntilDone(limit = 400) {
    const runs = [];
    do { runs.push(await run()); } while (runs.at(-1).left && runs.length < limit);
    expect(runs.at(-1).left).toBe(false);
    return runs;
  }

  // The mail worker's part: with #14781 on the database email and push wait in its list.
  async function makeDeliveries() {
    if (!(await one("select to_regprocedure('public.drain_waiting_notification_deliveries()') is not null as here")).here) return null;
    const client = await pool.connect();
    let longest = 0;
    try {
      for (;;) {
        const startedAt = performance.now();
        await client.query("begin");
        await client.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)");
        await client.query("set local role service_role");
        const { n } = (await client.query("select public.drain_waiting_notification_deliveries() n")).rows[0];
        await client.query("commit");
        longest = Math.max(longest, performance.now() - startedAt);
        if (n === 0) return longest;
      }
    } finally {
      client.release();
    }
  }

  // Makes the notices of one vote fail, from the given person on.
  const breakVote = (vote, after = 0) => q(`create or replace function private.vote_portions_test_fault() returns trigger language plpgsql set search_path = '' as $f$
    begin
      if new.notice_ballot_id = ${pg.escapeLiteral(vote)} and (select count(*) from public.member_notifications n where n.notice_ballot_id = new.notice_ballot_id) >= ${Number(after)} then
        raise exception 'planted fault';
      end if;
      return new;
    end $f$;
    revoke all on function private.vote_portions_test_fault() from public;
    create or replace trigger vote_portions_test_fault before insert on public.member_notifications for each row execute function private.vote_portions_test_fault()`);
  // Makes the notice of these people fail, whatever else happens.
  const breakFor = async (people) => {
    await breakVote("", 0);
    await q(`create or replace function private.vote_portions_test_fault() returns trigger language plpgsql set search_path = '' as $f$
      begin
        if new.notice_ballot_id is not null and new.user_id = any (${pg.escapeLiteral(`{${people.join(",")}}`)}::uuid[]) then
          raise exception 'planted fault of one person';
        end if;
        return new;
      end $f$`);
  };
  const misses = (vote) => q("select user_id, reason, tries from private.ballot_notice_misses where ballot_id = $1 order by user_id", [vote]);
  // The people of a union in the order in which a vote tells them.
  const inOrder = async (union, vote) => (await q(`select u.id from auth.users u where u.email like $1 order by md5($2::text || ':' || u.id::text) collate "C"`, [union.mail, vote])).map((row) => row.id);
  const goOnNow = async (vote) => {
    await q("update private.ballot_notice_progress set next_try_at = now() - interval '1 second' where ballot_id = $1", [vote]);
    await q("update private.ballot_notice_misses set next_try_at = now() - interval '1 second' where ballot_id = $1", [vote]);
  };
  const moveHome = async (person, chapter) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query("update public.member_profiles set chapter_id = $2 where id = $1", [person, chapter]);
      await client.query("commit");
    } finally {
      client.release();
    }
  };
  const jobCommand = async () => (await one("select command from cron.job where jobname = 'ballot-notices-tick'")).command;
  const repairVote = () => q("drop trigger if exists vote_portions_test_fault on public.member_notifications; drop function if exists private.vote_portions_test_fault()");

  // A receipt holds its vote, and nobody but this fixture ever takes one away.
  async function removeVotes(client) {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query("delete from public.member_ballot_receipts where ballot_id = any($1::text[])", [votes]);
    await client.query("set local session_replication_role = origin");
    await client.query("delete from public.member_ballots where id = any($1::text[])", [votes]);
    await client.query("commit");
    votes.length = 0;
  }

  let large;
  let small;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url(), ssl: false, max: 4, application_name: "vote-notices-in-portions-proof" });
    jobs = (await q("select jobid from cron.job where active"));
    for (const job of jobs) await q("select cron.alter_job($1::bigint, active := false)", [job.jobid]);
    outbound = (await one("select outbound_enabled from private.notification_controls where id")).outbound_enabled;
    // Votes other fixtures left behind are not this file's.
    await q("update public.member_ballots set opened_notice_sent_at = coalesce(opened_notice_sent_at, now()), closing_notice_sent_at = coalesce(closing_notice_sent_at, now()), results_notice_sent_at = coalesce(results_notice_sent_at, now()) where opened_notice_sent_at is null or closing_notice_sent_at is null or results_notice_sent_at is null");
    large = await addUnion("large", PEOPLE);
    small = await addUnion("small", 3);
    await q("analyze public.member_profiles; analyze public.organization_memberships; analyze public.member_chapter_memberships");
  }, 900_000);

  afterAll(async () => {
    if (!pool) return;
    const client = await pool.connect();
    try {
      await client.query("drop trigger if exists vote_portions_test_fault on public.member_notifications; drop function if exists private.vote_portions_test_fault()");
      await client.query("update private.notification_controls set outbound_enabled = $1 where id", [outbound]);
      await removeVotes(client);
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      for (const { org, chapter, mail } of unions) {
        await client.query("create temp table gone on commit drop as select id from auth.users where email like $1", [mail]);
        for (const [table, column] of [["public.member_notification_deliveries", "user_id"], ["public.member_notifications", "user_id"], ["public.member_chapter_memberships", "user_id"], ["public.organization_memberships", "user_id"]]) {
          await client.query(`delete from ${table} where ${column} in (select id from gone)`);
        }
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
    await repairVote();
    const client = await pool.connect();
    try { await removeVotes(client); } finally { client.release(); }
  });

  for (const mail of [false, true]) {
    it(`tells ${PEOPLE} people in portions, each once, outgoing mail ${mail ? "on" : "off"}`, async () => {
      await q("update private.notification_controls set outbound_enabled = $1 where id", [mail]);
      const vote = await addVote(large, `all-${mail}`);
      const first = await run();
      expect(first.left).toBe(true);
      const after = await told(vote);
      expect(after.people).toBeGreaterThan(0);
      expect(after.people).toBeLessThanOrEqual(PORTION);
      expect(await stamp(vote)).toBeNull();

      const runs = [first, ...await runUntilDone()];
      expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
      expect(await stamp(vote)).not.toBeNull();
      expect(await progress(vote)).toBeUndefined();
      const longest = Math.max(...runs.map((entry) => entry.ms));
      const locks = Math.max(...runs.map((entry) => entry.locks));
      const drained = await makeDeliveries();
      console.log(`vote notices: ${PEOPLE} people, mail ${mail ? "on" : "off"}, ${runs.length} runs, longest ${Math.round(longest)} ms, together ${Math.round(runs.reduce((sum, entry) => sum + entry.ms, 0))} ms, most locks ${locks}, longest call of the delivery list ${drained === null ? "no list" : `${Math.round(drained)} ms`}, max_connections ${(await one("show max_connections")).max_connections}`);
      expect(longest).toBeLessThan(3000);
      expect(locks).toBeLessThan(1500);
      // One email line a person, sent or held back by a limit; none while outgoing mail is off.
      const emails = await one("select count(*)::int n, count(distinct d.user_id)::int people from public.member_notification_deliveries d join public.member_notifications n on n.id = d.notification_id where n.notice_ballot_id = $1 and d.channel = 'email'", [vote]);
      expect(emails).toEqual(mail ? { n: PEOPLE, people: PEOPLE } : { n: 0, people: 0 });
      // A finished vote is never told again.
      expect((await run()).left).toBe(false);
      expect((await told(vote)).people).toBe(PEOPLE);
    }, 900_000);
  }

  it("goes on after a run that was taken back or cut off, without telling anybody twice", async () => {
    const vote = await addVote(large, "cut");
    await run();
    const before = await told(vote);
    const place = (await progress(vote)).told_through;
    expect((await run({ end: "rollback" })).left).toBe(true);
    expect(await told(vote)).toEqual(before);

    // The connection dies in the middle of a turn.
    const client = new pg.Client({ connectionString: url(), ssl: false });
    client.on("error", () => {});
    await client.connect();
    const { pid } = (await client.query("select pg_backend_pid() pid")).rows[0];
    await client.query("begin");
    await client.query("select private.ballot_notice_sweep()");
    await q("select pg_terminate_backend($1)", [pid]);
    await client.end().catch(() => {});
    await expect.poll(async () => (await one("select count(*)::int n from pg_stat_activity where pid = $1", [pid])).n).toBe(0);
    expect(await told(vote)).toEqual(before);
    expect((await progress(vote)).told_through).toBe(place);

    await runUntilDone();
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
  }, 900_000);

  it("tells many people in a turn even when the list of people is slow to read", async () => {
    const vote = await addVote(large, "slow-list");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(`alter function private.ballot_notice_recipients(text, uuid) rename to vote_portions_test_list;
        create function private.ballot_notice_recipients(p_chapter_id text, p_created_by uuid) returns table(user_id uuid)
        language plpgsql security definer set search_path = '' as $f$
        begin
          perform pg_catalog.pg_sleep(0.6);
          return query select r.user_id from private.vote_portions_test_list(p_chapter_id, p_created_by) r;
        end $f$`);
      const { rows: [{ left }] } = await client.query("select private.ballot_notice_sweep() as left");
      const { rows: [{ n }] } = await client.query("select count(*)::int n from public.member_notifications where notice_ballot_id = $1", [vote]);
      expect(left).toBe(true);
      expect(n).toBeGreaterThan(20);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("lets a small vote of another union through beside a large one", async () => {
    const big = await addVote(large, "big");
    const little = await addVote(small, "little");
    await run();
    if (!(await stamp(little))) await run(); // on a slow machine the large vote used up the first run's time
    expect(await told(little)).toEqual({ people: 3, different: 3 });
    expect(await stamp(little)).not.toBeNull();
    expect(await stamp(big)).toBeNull();
  }, 60_000);

  it("holds no run for 3 seconds with several large votes due at once, outgoing mail on", async () => {
    const due = [];
    for (const [name, notice] of [["due-1", "opened"], ["due-2", "opened"], ["due-3", "closing"], ["due-4", "results"], ["due-5", "results"]]) due.push([await addVote(large, name, notice), notice]);
    // At the size of the record a few runs show the time; the smaller size also shows the end.
    const runs = [];
    do { runs.push(await run()); } while (runs.at(-1).left && (PEOPLE <= 2000 || runs.length < 12));
    const longest = Math.max(...runs.map((entry) => entry.ms));
    console.log(`five votes for ${PEOPLE} people each, mail on, ${runs.length} runs, longest ${Math.round(longest)} ms`);
    expect(longest).toBeLessThan(3000);
    for (const [vote, notice] of due) {
      const { people, different } = await told(vote);
      expect(people).toBeGreaterThan(0);
      expect(different).toBe(people);
      if (PEOPLE <= 2000) {
        expect(people).toBe(PEOPLE);
        expect(await stamp(vote, notice)).not.toBeNull();
      }
    }
  }, 900_000);

  it("reminds of the closing only who has not voted meanwhile, and sends the results in portions too", async () => {
    const closing = await addVote(large, "closing", "closing");
    await run();
    const waiting = await q(`select u.id from auth.users u where u.email like $1 and not exists (select 1 from public.member_notifications n where n.user_id = u.id and n.notice_ballot_id = $2) order by u.id limit 2`, [large.mail, closing]);
    expect(waiting).toHaveLength(2);
    for (const { id } of waiting) await q("insert into public.member_ballot_receipts(ballot_id,user_id,receipt_code) values ($1,$2,$3)", [closing, id, `SG-${id.slice(0, 4).toUpperCase()}-${id.slice(4, 8).toUpperCase()}`]);
    await runUntilDone();
    expect(await told(closing)).toEqual({ people: PEOPLE - 2, different: PEOPLE - 2 });
    expect((await one("select count(*)::int n from public.member_notifications where notice_ballot_id = $1 and user_id = any($2::uuid[])", [closing, waiting.map((row) => row.id)])).n).toBe(0);
    expect(await stamp(closing, "closing")).not.toBeNull();

    const results = await addVote(large, "results", "results");
    expect((await run()).left).toBe(true);
    expect(await stamp(results, "results")).toBeNull();
    await runUntilDone();
    expect(await told(results)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await stamp(results, "results")).not.toBeNull();
  }, 900_000);

  it("keeps a failing vote apart: the others are told, the reason stays, and it goes on where it stopped", async () => {
    const bad = await addVote(large, "bad");
    await run();
    const reached = await told(bad);
    const place = (await progress(bad)).told_through;
    await breakVote(bad, reached.people + 7);
    const good = await addVote(small, "good");
    await runUntilDone();
    expect(await told(good)).toEqual({ people: 3, different: 3 });
    // The seven before the fault are told. Behind them everybody fails: after five in a row the vote rests (#16124).
    expect(await told(bad)).toEqual({ people: reached.people + 7, different: reached.people + 7 });
    expect(await stamp(bad)).toBeNull();
    const stopped = await progress(bad);
    expect(stopped).toMatchObject({ failures: 1, last_error: "planted fault (P0001)", misses_in_a_row: 0 });
    expect(stopped.told_through > place).toBe(true);
    const order = await inOrder(large, bad);
    expect(stopped.told_through).toBe((await one("select md5($1::text || ':' || $2::text) as at", [bad, order[reached.people + 11]])).at);
    expect((await misses(bad)).map((row) => row.user_id)).toEqual(order.slice(reached.people + 7, reached.people + 12).sort());
    // It is not tried again at once.
    expect((await run()).left).toBe(false);
    expect((await progress(bad)).failures).toBe(1);

    await repairVote();
    await goOnNow(bad);
    await runUntilDone();
    expect(await told(bad)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await progress(bad)).toBeUndefined();
  }, 900_000);

  it("sends everything in one tick of the job, and reports a failed vote after the others are told", async () => {
    const { command } = await one("select command from cron.job where jobname = 'ballot-notices-tick'");
    const vote = await addVote(large, "job");
    // A turn also ends after 0.4 seconds, so a very large vote may take several ticks.
    let ticks = 0;
    do { await q(command); ticks += 1; } while (!(await stamp(vote)) && ticks < 40);
    console.log(`the job told ${PEOPLE} people in ${ticks} tick(s)`);
    if (PEOPLE <= 2000) expect(ticks).toBe(1);
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await stamp(vote)).not.toBeNull();
    const bad = await addVote(large, "job-bad");
    const good = await addVote(small, "job-good");
    await breakVote(bad);
    await expect(q(command)).rejects.toThrow("vote notices failed");
    expect(await told(good)).toEqual({ people: 3, different: 3 });
    expect(await told(bad)).toEqual({ people: 0, different: 0 });
    // The vote waits for its next try, and the run still ends as failed: no false "recovered".
    await expect(q(command)).rejects.toThrow("vote notices failed");
    expect((await progress(bad)).failures).toBe(1);
    // A vote that is over no longer counts, and a repaired one ends the alert.
    await repairVote();
    await goOnNow(bad);
    if (PEOPLE <= 2000) {
      await q(command);
      expect(await told(bad)).toEqual({ people: PEOPLE, different: PEOPLE });
    }
  }, 900_000);

  it("stops by itself when there is more work than time, and the next run goes on", async () => {
    const { command } = await one("select command from cron.job where jobname = 'ballot-notices-tick'");
    expect(command.split("interval '90 seconds'")).toHaveLength(2);
    const vote = await addVote(large, "long");
    const startedAt = performance.now();
    await q(command.replace("interval '90 seconds'", "interval '300 milliseconds'"));
    expect(performance.now() - startedAt).toBeLessThan(5000);
    const first = await told(vote);
    expect(first.people).toBeGreaterThan(0);
    expect(first.people).toBeLessThan(PEOPLE);
    expect(await stamp(vote)).toBeNull();
    expect((await progress(vote)).failures).toBe(0);
    let ticks = 0;
    do { await q(command); ticks += 1; } while (!(await stamp(vote)) && ticks < 40);
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
  }, 900_000);

  const LOCK_TIMEOUT = { code: "55P03", message: "canceling statement due to lock timeout" };

  // The job on a connection of its own, without a lock limit as on Production, while somebody holds a lock.
  async function tickBeside(hold, work = async () => {}) {
    const { command } = await one("select command from cron.job where jobname = 'ballot-notices-tick'");
    const holder = await pool.connect();
    const job = await pool.connect();
    try {
      await holder.query("begin");
      await holder.query(hold);
      await job.query("set lock_timeout = 0");
      const outcome = await job.query(command).then(() => "told", (error) => error);
      await work();
      return outcome;
    } finally {
      await holder.query("rollback");
      holder.release();
      await job.query("reset lock_timeout");
      job.release();
    }
  }

  it("ends as deferred, not as failed, when the gate stays busy", async () => {
    const vote = await addVote(small, "busy");
    const startedAt = performance.now();
    expect(await tickBeside("select private.lock_case_graph(array[]::uuid[], array[]::uuid[])")).toMatchObject(LOCK_TIMEOUT);
    expect(performance.now() - startedAt).toBeLessThan(20_000); // five turns, not sixty
    expect(await progress(vote)).toBeUndefined();
    await q((await one("select command from cron.job where jobname = 'ballot-notices-tick'")).command);
    expect(await told(vote)).toEqual({ people: 3, different: 3 });
  }, 60_000);

  it("puts a vote that waited for a lock aside without calling it failed", async () => {
    const vote = await addVote(small, "waited");
    expect(await tickBeside("lock table public.member_notifications in share mode")).toMatchObject(LOCK_TIMEOUT);
    expect(await progress(vote)).toMatchObject({ failures: 0, last_error: null, failed_at: null });
    expect((await progress(vote)).waited_at).not.toBeNull();
    await q("update private.ballot_notice_progress set next_try_at = now() - interval '1 second' where ballot_id = $1", [vote]);
    await q((await one("select command from cron.job where jobname = 'ballot-notices-tick'")).command);
    expect(await told(vote)).toEqual({ people: 3, different: 3 });
    expect(await progress(vote)).toBeUndefined();
  }, 60_000);

  it("ends the run when somebody cancels it", async () => {
    const { command } = await one("select command from cron.job where jobname = 'ballot-notices-tick'");
    const vote = await addVote(small, "cancelled");
    const later = await addVote(large, "after-cancel");
    await q(`create or replace function private.vote_portions_test_fault() returns trigger language plpgsql set search_path = '' as $f$
      begin
        if new.notice_ballot_id = ${pg.escapeLiteral(vote)} then perform pg_catalog.pg_sleep(20); end if;
        return new;
      end $f$;
      revoke all on function private.vote_portions_test_fault() from public;
      create or replace trigger vote_portions_test_fault before insert on public.member_notifications for each row execute function private.vote_portions_test_fault()`);
    const job = await pool.connect();
    try {
      const { pid } = (await job.query("select pg_backend_pid() pid")).rows[0];
      const run = job.query(command).then(() => "told", (error) => error);
      // The pause between two turns is a sleep too, but only the vote's own save holds the table then.
      // If the other vote is told first, its whole turn and that pause come before it.
      await expect.poll(async () => (await one("select count(*)::int n from pg_stat_activity a join pg_locks l on l.pid = a.pid where a.pid = $1 and a.wait_event = 'PgSleep' and l.relation = 'public.member_notifications'::regclass", [pid])).n, { timeout: 15_000 }).toBeGreaterThan(0);
      await q("select pg_cancel_backend($1)", [pid]);
      expect((await run).message).toContain("vote notices failed");
    } finally {
      job.release();
    }
    expect(await progress(vote)).toMatchObject({ failures: 1, last_error: "took too long (57014)" });
    // Only the turn that was running could go on to the other vote.
    expect((await told(later)).people).toBeLessThan(PEOPLE);
  }, 60_000);

  it("loses only a turn, not the tick, while somebody else holds the gate", async () => {
    const { command } = await one("select command from cron.job where jobname = 'ballot-notices-tick'");
    const vote = await addVote(large, "gate");
    const holder = await pool.connect();
    const job = await pool.connect();
    let tick;
    try {
      await holder.query("begin");
      await holder.query("select private.lock_case_graph(array[]::uuid[], array[]::uuid[])");
      tick = job.query(command).then(() => "told", (error) => error);
      await expect.poll(async () => (await one("select count(*)::int n from pg_stat_activity where application_name = 'vote-notices-in-portions-proof' and wait_event_type = 'Lock'")).n).toBe(1);
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      expect(await told(vote)).toEqual({ people: 0, different: 0 });
    } finally {
      await holder.query("rollback");
      holder.release();
    }
    const outcome = await tick;
    job.release();
    expect(outcome).toBe("told");
    const { people, different } = await told(vote);
    expect(different).toBe(people);
    if (PEOPLE <= 2000) expect(people).toBe(PEOPLE);
    else expect(people).toBeGreaterThan(PORTION);
  }, 900_000);

  it("leaves the setting for the delivery list as it was", async () => {
    const vote = await addVote(small, "setting");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select private.ballot_notice_sweep()");
      expect((await client.query("select current_setting('private.notification_deliveries', true) v")).rows[0].v ?? "").toBe("");
      await client.query("rollback");
    } finally {
      client.release();
    }
    expect((await told(vote)).people).toBe(0);
  });

  it("refuses its rollback while a vote is half told, and undoes itself after", async () => {
    const vote = await addVote(large, "undo");
    await run();
    const objects = ["private.ballot_notice_sweep", "private.send_ballot_notice_portion", "private.ballot_notice_progress"];
    // What stands on this file comes off first, newest first.
    // A schema-wide statement of a later file is reported too, but changes none of these.
    const body = [...laterMigrationsNaming(findMigrationName(STEM), objects).filter(({ hits }) => objects.some((name) => hits.includes(name)))
      .map(({ name }) => undoOf(name)).reverse(), undoOf(findMigrationName(STEM))].join("\n");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await expect(client.query(body)).rejects.toMatchObject({ code: "55000", message: "a vote is half told; let the job finish it first" });
      await client.query("rollback");
      await runUntilDone();
      await client.query("begin");
      await client.query(body);
      expect((await client.query("select prosrc from pg_proc where oid = 'private.ballot_notice_sweep()'::regprocedure")).rows[0].prosrc).toContain("private.notify_member(m.user_id, 'vote.opened'");
      expect((await client.query("select to_regclass('private.ballot_notice_progress') t")).rows[0].t).toBeNull();
      await client.query("rollback");
    } finally {
      client.release();
    }
    expect((await told(vote)).people).toBe(PEOPLE);
  }, 900_000);

  it("tells everybody else when the notice of one person always fails, says who, and tells them once it works (#16124)", async () => {
    const vote = await addVote(large, "one-fails");
    const id = (await inOrder(large, vote))[Math.floor(PEOPLE / 2)];
    await breakFor([id]);
    await expect(q(await jobCommand())).rejects.toThrow("vote notices failed: 0 votes are resting and 1 people were passed over");
    if (PEOPLE > 2000) await runUntilDone();
    expect(await told(vote)).toEqual({ people: PEOPLE - 1, different: PEOPLE - 1 });
    expect(await misses(vote)).toEqual([{ user_id: id, reason: "planted fault of one person (P0001)", tries: 1 }]);
    // Not marked as told while somebody is left out, and the run stays failed.
    expect(await stamp(vote)).toBeNull();
    await goOnNow(vote);
    await expect(q(await jobCommand())).rejects.toThrow("vote notices failed");
    expect(await misses(vote)).toMatchObject([{ user_id: id, tries: 2 }]);
    expect(await stamp(vote)).toBeNull();
    expect((await told(vote)).people).toBe(PEOPLE - 1);

    await repairVote();
    await goOnNow(vote);
    await q(await jobCommand());
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await stamp(vote)).not.toBeNull();
    expect(await progress(vote)).toBeUndefined();
    expect(await misses(vote)).toEqual([]);
    await q(await jobCommand());
    expect((await told(vote)).people).toBe(PEOPLE);
  }, 900_000);

  it("passes over six people who stand apart, the first and the last among them (#16124)", async () => {
    const vote = await addVote(large, "six-fail");
    const order = await inOrder(large, vote);
    const failing = [0, 1, 7, 300, PEOPLE - 40, PEOPLE - 1].map((at) => order[at]);
    await breakFor(failing);
    await runUntilDone();
    expect(await told(vote)).toEqual({ people: PEOPLE - 6, different: PEOPLE - 6 });
    expect((await misses(vote)).map((row) => row.user_id)).toEqual([...failing].sort());
    expect(await stamp(vote)).toBeNull();
    expect((await progress(vote)).failures).toBe(0);
    await repairVote();
    await goOnNow(vote);
    await runUntilDone();
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await stamp(vote)).not.toBeNull();
  }, 900_000);

  it("tells whoever comes after twelve people in a row whose notices always fail (#16124)", async () => {
    const vote = await addVote(large, "row-fails");
    const order = await inOrder(large, vote);
    const failing = order.slice(20, 32);
    await breakFor(failing);
    // It rests after five in a row, goes on behind them, and never goes back to the first of them.
    const listed = [];
    for (let rests = 0; rests < 3; rests += 1) {
      await goOnNow(vote);
      await runUntilDone();
      listed.push((await misses(vote)).length);
      expect(await stamp(vote)).toBeNull();
    }
    expect(listed).toEqual([5, 10, 12]);
    expect(await told(vote)).toEqual({ people: PEOPLE - 12, different: PEOPLE - 12 });
    expect((await misses(vote)).map((row) => row.user_id)).toEqual([...failing].sort());
    await repairVote();
    await goOnNow(vote);
    await runUntilDone();
    expect(await told(vote)).toEqual({ people: PEOPLE, different: PEOPLE });
    expect(await stamp(vote)).not.toBeNull();
  }, 900_000);

  it("no longer counts the people of a closed vote, keeps them on the list, and goes on counting anybody still due (#16124)", async () => {
    const over = await addVote(small, "over");
    await breakVote(over);
    await runUntilDone();
    // Only now: a run would have told this one's three people.
    const due = await addVote(small, "still-due", "results");
    await breakVote(due);
    await runUntilDone();
    await q("update public.member_ballots set closes_at = now() - interval '1 minute' where id = $1", [over]);
    await expect(q(await jobCommand())).rejects.toThrow("3 people were passed over");
    expect([(await misses(over)).length, (await misses(due)).length]).toEqual([3, 3]);
  }, 120_000);

  it("never marks a vote as told when the notices of a whole small chapter fail (#16124)", async () => {
    const vote = await addVote(small, "all-three");
    await breakVote(vote);
    await runUntilDone();
    await expect(q(await jobCommand())).rejects.toThrow("3 people were passed over");
    expect(await told(vote)).toEqual({ people: 0, different: 0 });
    expect(await stamp(vote)).toBeNull();
    await repairVote();
    await goOnNow(vote);
    await q(await jobCommand());
    expect(await told(vote)).toEqual({ people: 3, different: 3 });
    expect(await stamp(vote)).not.toBeNull();
  }, 60_000);

  it("does not remind somebody passed over who has voted or left meanwhile (#16124)", async () => {
    const vote = await addVote(small, "voted", "closing");
    const [voted, left, stays] = await inOrder(small, vote);
    await breakVote(vote);
    await runUntilDone();
    expect(await misses(vote)).toHaveLength(3);
    await repairVote();
    await q("insert into public.member_ballot_receipts(ballot_id,user_id,receipt_code) values ($1,$2,$3)", [vote, voted, `SG-${voted.slice(0, 4).toUpperCase()}-${voted.slice(4, 8).toUpperCase()}`]);
    await moveHome(left, large.chapter);
    try {
      await goOnNow(vote);
      await runUntilDone();
      expect((await q("select user_id from public.member_notifications where notice_ballot_id = $1", [vote])).map((row) => row.user_id)).toEqual([stays]);
      expect(await stamp(vote, "closing")).not.toBeNull();
      expect(await misses(vote)).toEqual([]);
    } finally {
      await moveHome(left, small.chapter);
    }
  }, 60_000);

  it("no longer ends as failed for a vote whose notice was marked as sent by hand (#16124)", async () => {
    const vote = await addVote(small, "by-hand");
    await breakVote(vote);
    await expect(q(await jobCommand())).rejects.toThrow("vote notices failed");
    await q("update public.member_ballots set opened_notice_sent_at = now() where id = $1", [vote]);
    expect(await progress(vote)).toBeDefined();
    await q(await jobCommand());
    expect((await told(vote)).people).toBe(0);
  }, 60_000);

  it("refuses its undo while somebody passed over still waits, and puts the former function back after (#16124)", async () => {
    const vote = await addVote(small, "undo-miss");
    await breakVote(vote);
    await runUntilDone();
    const name = findMigrationName(ONE_FAILS);
    const objects = ["private.ballot_notice_sweep", "private.send_ballot_notice_portion", "private.ballot_notice_progress", "private.enqueue_notification_deliveries", "private.deadline_alert_slot", "public.claim_notification_deliveries", "public.authorize_native_push_dispatch"];
    // A schema-wide statement of a later file is reported too, but changes none of these.
    const undo = [...laterMigrationsNaming(name, objects).filter(({ hits }) => objects.some((object) => hits.includes(object)))
      .map((entry) => undoOf(entry.name)).reverse(), undoOf(name)].join("\n");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await expect(client.query(undo)).rejects.toMatchObject({ code: "55000", message: "somebody passed over in a vote still waits to be told; let the job finish it first" });
      await client.query("rollback");
      await repairVote();
      await goOnNow(vote);
      await runUntilDone();
      await client.query("begin");
      await client.query(undo);
      expect((await client.query("select prosrc from pg_proc where oid = 'private.send_ballot_notice_portion(text,text,uuid,text,timestamptz)'::regprocedure")).rows[0].prosrc)
        .toBe(source(loadMigrationSql(STEM), SEND));
      expect((await client.query("select to_regclass('private.ballot_notice_misses') t")).rows[0].t).toBeNull();
      await client.query("rollback");
    } finally {
      await client.query("rollback");
      client.release();
    }
    expect((await told(vote)).people).toBe(3);
  }, 120_000);
});
