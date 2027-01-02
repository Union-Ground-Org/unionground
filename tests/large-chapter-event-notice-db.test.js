// @vitest-environment node
//
// PERF-UNIONGROUND-LARGE-CHAPTER-READS-RUN-PAST-THE-TIME-LIMIT-20261224 (#15743): telling.
//
// With outgoing mail on, an event for a chapter of 10,000 took 40 seconds and
// then filled the lock table, so nobody was told. The migration tells everybody
// in one step. This proof is about what is written, not about seconds:
// 1. Static: one hosted-safe transaction behind the reviewed bodies; the undo
//    brings back exactly the former ones.
// 2. Live (disposable database, one transaction, rolled back): for people with
//    every setting that matters (Spanish, events switched off, under a stress
//    test, at each limit, with a device, in another chapter or organization) the
//    notices, sources, emails, pushes and the counter are the same rows as one
//    person at a time; the organization's daily limit counts the same; and a
//    long run of single notices stops taking a lock for each person.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const NAME = "large_chapters_read_and_notify_in_time";
const migration = loadMigrationSql(NAME);
const rollback = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");
const functions = (sql) => [...sql.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION ([a-z_0-9]+\.[a-z_0-9]+)\([\s\S]*?^AS \$function\$[\s\S]*?\$function\$\s*;$/gmu)]
  .map(([text, name]) => ({ name, text }));
// The file also changes how a large chapter is read (tests/large-chapter-reads-db.test.js); these are the ones that tell.
const TELLING = ["private.notify_event_audience", "private.enqueue_notification_deliveries", "private.stamp_retention_member_scope",
  "public.create_member_event", "public.create_member_event_model", "private.engagement_coordinator_only",
  "private.organization_is_demo", "private.user_is_demo_persona", "private.engagement_email_opted_out"];
const now = functions(migration).filter(({ name }) => TELLING.includes(name));
const former = functions(rollback).filter(({ name }) => TELLING.includes(name));

describe("an event notice for a whole chapter (#15743): the files", () => {
  it("replaces reviewed bodies in one hosted-safe transaction and adds one function nobody outside may call", () => {
    expect(sourceTransactionProblem(migration)).toBeNull();
    expect(now.map(({ name }) => name)).toEqual(TELLING);
    expect(former.map(({ name }) => name).sort()).toEqual(now.slice(1).map(({ name }) => name).sort());
    expect(migration).toContain("revoke all on function private.notify_event_audience(text, text, uuid[]) from public, anon, authenticated, service_role;");
    expect(rollback).toContain("drop function private.notify_event_audience(text, text, uuid[]);");
    for (const { name } of former) expect(migration).toContain(`('${name}(`);
    expect(migration).not.toMatch(/^\s*(?:grant|(?:create|drop|alter)\s+(?:policy|table|index|trigger))\b/imu);
  });
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("an event notice for a whole chapter (#15743): the same rows", () => {
  let db, org, chapters, admin, people, standing;
  const query = (statement, args) => db.query(statement, args);
  const rows = async (statement, args) => (await query(statement, args)).rows;
  const PEOPLE = 96;

  async function claims() {
    await query("reset role");
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: admin.id, session_id: admin.session, role: "authenticated", aal: "aal2" })]);
  }

  // Work done inside a savepoint that is always rolled back.
  async function aside(work) {
    await query("savepoint aside");
    try {
      return await work();
    } finally {
      await query("rollback to savepoint aside");
      await query("release savepoint aside");
    }
  }
  const install = async (bodies) => {
    await query("reset role");
    for (const { text } of bodies) await query(text.replace(/^CREATE FUNCTION/u, "CREATE OR REPLACE FUNCTION"));
  };

  // Everything one announcement wrote, by person and without fresh ids.
  async function written() {
    await query("reset role");
    const one = async (statement) => (await rows(statement, [people]));
    return {
      notices: await one(`select user_id, title, body, kind, copy_key, source_chapter_id, organization_id, read_at, created_at = now() as fresh
        from public.member_notifications where user_id = any ($1::uuid[]) and created_at = now() and title <> 'Earlier' order by user_id, copy_key`),
      sources: await one(`select source.user_id, source_event_id, source_event_chapter_id, source_event_organization_id, source_event_created_at, source_event_change, notice.user_id = source.user_id as own
        from private.member_notification_event_sources source join public.member_notifications notice on notice.id = source.notification_id
        where source.user_id = any ($1::uuid[]) order by source.user_id, source_event_change`),
      deliveries: await one(`select delivery.user_id, notice.copy_key, channel, status, last_error, attempts
        from public.member_notification_deliveries delivery join public.member_notifications notice on notice.id = delivery.notification_id
        where delivery.user_id = any ($1::uuid[]) and notice.title <> 'Earlier' order by delivery.user_id, notice.copy_key, channel`),
      counted: Number((await rows("select coalesce(sum(enqueued), 0) as n from private.organization_notification_outbound_counters where organization_id = $1", [org]))[0].n),
    };
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "large-chapter-event-notice-proof" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout = '120s'");
    org = randomUUID();
    const otherOrg = randomUUID();
    chapters = { hall: `notice-hall-${org}`, near: `notice-near-${org}`, far: `notice-far-${org}`, foreign: `notice-foreign-${otherOrg}` };
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,$1::text),($2::uuid,$2::text,$2::text)", [org, otherOrg]);
    let order = 9920;
    for (const [name, id] of Object.entries(chapters)) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index,region) values ($1,$2,$1,$3,$4,$5)", [id, `Fictional ${name}`, name === "foreign" ? otherOrg : org, order += 1, name === "far" ? "Fictional east" : "Fictional west"]);
    }
    people = [];
    for (let n = 0; n < PEOPLE; n += 1) {
      const id = randomUUID();
      const chapter = n % 12 === 9 ? chapters.near : n % 12 === 10 ? chapters.far : n % 12 === 11 ? chapters.foreign : chapters.hall;
      people.push(id);
      await query("insert into auth.users(id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
      await query("update public.member_profiles set chapter_id = $2, full_name = 'Fictional Person', language = $3, notification_prefs = $4::jsonb where id = $1",
        [id, chapter, n % 3 === 0 ? "es" : "en", n % 7 === 0 ? '{"events": false}' : n % 7 === 1 ? '{"events": true}' : "{}"]);
      await query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, $3)", [chapter === chapters.foreign ? otherOrg : org, id, "active"]);
      if (n % 17 !== 5) await query("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2)", [id, chapter]);
    }
    admin = { id: people[1], session: randomUUID() };
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [admin.session, admin.id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), admin.id]);
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [org, admin.id]);
    await query("set constraints all immediate");

    await query("set local session_replication_role = replica");
    for (const [n, id] of people.entries()) {
      if (n % 19 === 4) await query("insert into private.member_stress_ledger(run_id,ordinal,user_id,email,login_capable) values (gen_random_uuid(),1,$1,'nobody@example.invalid',false)", [id]);
      if (n % 5 === 2) await query("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values ($1,$2,'fixture','fixture')", [id, `https://fcm.googleapis.com/fcm/send/${id}`]);
      // Earlier messages that reach the hourly, daily or weekly limit, or do not count toward it.
      const past = { 3: [12, "20 minutes", "push", "sent", "tasks"], 6: [50, "5 hours", "push", "sent", "tasks"], 8: [5, "3 days", "email", "sent", "tasks"],
        12: [5, "3 days", "email", "sent", "deadlines"], 14: [5, "4 days", "email", "skipped", "tasks"], 15: [4, "3 days", "email", "sent", "tasks"],
        // Deadline alerts have a limit of their own (#16132) and use up nobody else's room.
        17: [12, "20 minutes", "email", "sent", "deadlines"], 19: [50, "5 hours", "push", "sent", "deadlines"] }[n % 23];
      if (past) {
        const [count, ago, channel, status, kind] = past;
        await query(`with earlier as (insert into public.member_notifications(user_id,title,body,kind,copy_key,created_at)
            select $1,'Earlier','Earlier',$2,'earlier',now() - $3::interval from generate_series(1,$4::integer) returning id, user_id, created_at)
          insert into public.member_notification_deliveries(notification_id,user_id,channel,status,created_at) select id,user_id,$5,$6,created_at from earlier`, [id, kind, ago, count, channel, status]);
      }
    }
    await query("set local session_replication_role = origin");
    await query("update private.notification_controls set outbound_enabled = true");
    // What the database runs, before this proof puts the bodies of its own two files in place.
    standing = await rows(`select pg_catalog.pg_get_functiondef(p.oid) as text from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname || '.' || p.proname = any ($1::text[])`, [TELLING]);
    expect(standing).toHaveLength(TELLING.length);
    await install(now);
  }, runnerTimeout(120_000));

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  const create = (id, isPublic, everywhere) => query(
    "select public.create_member_event($1,'Fictional meeting',now() + interval '2 days','Hall','Fictional summary','SG-HALL',$2,$3)", [id, isPublic, everywhere]);

  for (const [name, isPublic, everywhere, least] of [["the chapter", false, false, 50], ["the region", true, false, 55], ["the whole organization", false, true, 60]]) {
    it(`writes for ${name} exactly the rows the former function wrote one person at a time`, async () => {
      const announce = async (bodies) => aside(async () => {
        await install(bodies);
        await claims();
        await query("set local role authenticated");
        await create("notice-event", isPublic, everywhere);
        return written();
      });
      const after = await announce(now);
      const before = await announce(former);
      expect(after).toEqual(before);
      // Every kind of answer is in the comparison. The fixture's own notices
      // (somebody became an admin) are not about the event.
      const told = after.notices.filter((row) => row.copy_key?.startsWith("event."));
      expect(told.length).toBeGreaterThan(least);
      expect(new Set(told.map((row) => row.title)).size).toBe(2); // English and Spanish
      expect(after.sources).toHaveLength(told.length);
      const kinds = new Set(after.deliveries.map((row) => `${row.channel} ${row.last_error ?? row.status}`));
      for (const kind of ["email pending", "push pending", "email rate limited: recipient hour", "email rate limited: recipient day", "email rate limited: weekly nudge cap"]) expect(kinds).toContain(kind);
      expect(after.deliveries.length).toBeLessThan(after.notices.length + 30);
      expect(after.counted).toBe(after.deliveries.filter((row) => row.channel === "email" && row.status === "pending").length);
      // An hour or a day full of deadline alerts holds no event notice back.
      const alerted = new Set(people.filter((id, n) => [17, 19].includes(n % 23)));
      const theirs = after.deliveries.filter((row) => alerted.has(row.user_id) && row.channel === "email" && row.copy_key === "event.created");
      expect(theirs.length).toBeGreaterThan(2);
      expect(new Set(theirs.map((row) => row.last_error ?? row.status))).toEqual(new Set(["pending"]));
    }, runnerTimeout(60_000));
  }

  it("tells the same people about every kind of change, and nobody twice", async () => {
    await aside(async () => {
      await claims();
      await create("notice-event", false, true);
      await query("delete from public.member_notifications where user_id = any ($1::uuid[]) and title <> 'Earlier'", [people]);
      // Signed in, as the person who changes an event, and with nobody signed in, as the job that reminds.
      for (const [change, signedIn] of ["created", "rescheduled", "cancelled", "restored", "reminder"].flatMap((kind) => [[kind, true], [kind, false]])) {
        await query("select set_config('request.jwt.claims', $1, true)", [signedIn ? JSON.stringify({ sub: admin.id, session_id: admin.session, role: "authenticated", aal: "aal2" }) : ""]);
        const many = await aside(async () => {
          await query("select private.notify_event_audience('notice-event', $1, $2::uuid[])", [change, [...people, ...people.slice(0, 9), null]]);
          return written();
        });
        const one = await aside(async () => {
          for (const id of people) await query("select private.notify_member_event($1, 'notice-event', $2)", [id, change]);
          return written();
        });
        expect(many, change).toEqual(one);
        expect(many.notices.length, change).toBeGreaterThan(50);
        expect(new Set(many.notices.map((row) => row.source_chapter_id)), change).toEqual(new Set([signedIn ? chapters.hall : null]));
      }
      for (const [event, change, whom] of [["no-such-event", "created", people], ["notice-event", "invented", people], ["notice-event", null, people], ["notice-event", "created", []], ["notice-event", "created", null]]) {
        const nothing = await aside(async () => {
          await query("select private.notify_event_audience($1, $2, $3::uuid[])", [event, change, whom]);
          return written();
        });
        expect(nothing.notices).toEqual([]);
      }
    });
  }, runnerTimeout(120_000));

  it("stops at the organization's daily limit at the same number, after the personal limits", async () => {
    const count = (answer) => answer.deliveries.reduce((all, row) => ({ ...all, [`${row.channel} ${row.last_error ?? row.status}`]: (all[`${row.channel} ${row.last_error ?? row.status}`] ?? 0) + 1 }), {});
    const announce = async (bodies) => aside(async () => {
      await install(bodies);
      await query(`insert into public.organization_setting_values(organization_id,setting_key,value) values ($1,'limits.notifications.organization_daily','20'::jsonb)
        on conflict (organization_id,setting_key) do update set value = excluded.value`, [org]);
      await query("insert into private.organization_notification_outbound_counters(organization_id,day,shard,enqueued) values ($1,private.local_day(private.record_time_zone($1,null,null)),3,7)", [org]);
      await claims();
      await query("set local role authenticated");
      await create("notice-event", false, false);
      return written();
    });
    const after = await announce(now);
    const before = await announce(former);
    // Which people are past the limit depends on the order of fresh ids; how many does not.
    const { "push pending": pushedAfter, ...emailsAfter } = count(after);
    const { "push pending": pushedBefore, ...emailsBefore } = count(before);
    expect(emailsAfter).toEqual(emailsBefore);
    expect(emailsAfter["email pending"]).toBe(13);
    expect(emailsAfter["email rate limited: org day"]).toBeGreaterThan(5);
    expect(after.counted).toBe(20);
    expect(before.counted).toBe(20);
    expect(Math.max(pushedAfter ?? 0, pushedBefore ?? 0)).toBeLessThanOrEqual(13);
    expect(after.notices).toEqual(before.notices);
  }, runnerTimeout(60_000));

  it("sends nothing outside while outgoing mail is off, and still tells everybody in the app", async () => {
    await aside(async () => {
      await query("update private.notification_controls set outbound_enabled = false");
      await claims();
      await query("set local role authenticated");
      await create("notice-event", false, false);
      const answer = await written();
      expect(answer.notices.length).toBeGreaterThan(50);
      expect(answer.deliveries).toEqual([]);
      expect(answer.counted).toBe(0);
    });
  });

  it("takes no lock for each person past the budget, for one announcement, many single notices or a vote", async () => {
    // By the bodies that stand in the database, so a later file that replaces one of them is held to this too.
    await install(standing);
    const locks = async (work) => aside(async () => {
      await claims();
      const held = "select count(*)::integer as n from pg_catalog.pg_locks where locktype = 'advisory' and pid = pg_catalog.pg_backend_pid()";
      const before = (await rows(held))[0].n;
      await work();
      return (await rows(held))[0].n - before;
    });
    const crowd = async (size) => {
      // Invented people, only as rows the notice needs.
      await query("set local session_replication_role = replica");
      await query(`insert into auth.users(id,email) select md5('notice-crowd-'||n)::uuid, 'crowd-'||n||'@example.invalid' from generate_series(1,${size}) n on conflict do nothing`);
      await query(`insert into public.member_profiles(id,first_name,full_name,initials,chapter_id,role_line,member_since,language)
        select md5('notice-crowd-'||n)::uuid,'Fictional','Fictional crowd','FC',$1,'Member',2020,'en' from generate_series(1,${size}) n on conflict (id) do update set chapter_id = excluded.chapter_id`, [chapters.hall]);
      await query(`insert into public.organization_memberships(organization_id,user_id,status) select $1, md5('notice-crowd-'||n)::uuid, 'active' from generate_series(1,${size}) n on conflict do nothing`, [org]);
      await query(`insert into public.member_chapter_memberships(user_id,chapter_id,status) select md5('notice-crowd-'||n)::uuid, $1, 'active' from generate_series(1,${size}) n on conflict do nothing`, [chapters.hall]);
      await query("set local session_replication_role = origin");
    };
    await aside(async () => {
      await crowd(600);
      const together = await locks(() => create("notice-event", false, false));
      expect(together).toBeLessThan(300);
      const single = await locks(() => query("select private.notify_member(md5('notice-crowd-'||n)::uuid, 'event.created', '{}'::jsonb, 'events') from generate_series(1,600) n"));
      expect(single).toBeLessThan(2 * 256 + 50);
    });
    // A vote is told by a job, in portions; here all of them stand in one transaction, so the locks add up.
    // At 5,000 people the former functions asked for 10,000 locks; the lock table holds about 6,400.
    await aside(async () => {
      await crowd(5_000);
      await query("set local session_replication_role = replica");
      await query(`update public.member_ballots set opened_notice_sent_at = coalesce(opened_notice_sent_at, now()),
        closing_notice_sent_at = coalesce(closing_notice_sent_at, now()), results_notice_sent_at = coalesce(results_notice_sent_at, now())`);
      await query(`insert into public.member_ballots(id,title,closes_at,active,order_index,organization_id,chapter_id,campaign_state,created_by,published_at)
        values ($1,'Fictional vote',now() + interval '3 days',true,999900,$2,$3,'open',$4,now())`, [`notice-vote-${org}`, org, chapters.hall, admin.id]);
      await query("set local session_replication_role = origin");
      const sweep = await locks(async () => {
        await query("select set_config('request.jwt.claims', '', true)");
        // One call tells at most 500 people (#15974); the job calls it until nobody is left.
        let left = true;
        for (let turns = 0; left && turns < 200; turns += 1) left = (await rows("select private.ballot_notice_sweep() as left"))[0].left;
        expect(left).toBe(false);
        const [{ told, outside }] = await rows(`select count(distinct notice.user_id)::integer as told, count(distinct delivery.user_id)::integer as outside
          from public.member_notifications notice left join public.member_notification_deliveries delivery on delivery.notification_id = notice.id
          where notice.copy_key = 'vote.opened' and notice.user_id in (select md5('notice-crowd-'||n)::uuid from generate_series(1,5000) n)`);
        expect({ told, outside }).toEqual({ told: 5_000, outside: 5_000 });
      });
      expect(sweep).toBeLessThan(600);
    });
    await install(now);
  }, runnerTimeout(300_000));
});
