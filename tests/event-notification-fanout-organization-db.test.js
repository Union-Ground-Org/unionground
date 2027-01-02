// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { verifyHistoricalEventModelReplay } from "./helpers/event-model-replay.js";
import { loadMigrationSql } from "./helpers/migration.js";

const migration = readFileSync(
  new URL("../supabase/migrations/20260924020000_event_notification_fanout_organization_bound.sql", import.meta.url),
  "utf8",
);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("event notification fan-out organization bound (static)", () => {
  it("joins active organization membership before chapter, region, or across-agency visibility", () => {
    const start = migration.indexOf("select recipient.id");
    const recipientQuery = migration.slice(start, migration.indexOf("loop", start));
    const membership = recipientQuery.indexOf("join public.organization_memberships recipient_membership");
    const membershipStatus = recipientQuery.indexOf("recipient_membership.status = 'active'");
    const tenantBound = recipientQuery.indexOf(
      "recipient_chapter.organization_id = publisher_chapter.organization_id",
    );
    const acrossAgencies = recipientQuery.indexOf("p_is_public_across_agencies");
    const region = recipientQuery.indexOf("recipient_chapter.region = publisher_chapter.region");
    expect(membership).toBeGreaterThan(-1);
    expect(membershipStatus).toBeGreaterThan(membership);
    expect(tenantBound).toBeGreaterThan(membershipStatus);
    expect(acrossAgencies).toBeGreaterThan(tenantBound);
    expect(region).toBeGreaterThan(acrossAgencies);
    expect(recipientQuery).toContain("recipient_membership.user_id = recipient.id");
    expect(recipientQuery).toContain(
      "recipient_membership.organization_id = publisher_chapter.organization_id",
    );
    expect(recipientQuery).toContain("recipient.chapter_id = caller_chapter");
  });
});

async function seed(client) {
  const ids = Object.fromEntries([
    "orgA", "orgB", "admin", "memberA1", "memberA2", "memberA3", "memberB",
    "adminSession", "memberA1Session", "memberA2Session", "memberA3Session", "memberBSession",
  ].map((key) => [key, randomUUID()]));
  ids.chapterA1 = `fanout-a1-${ids.orgA.slice(0, 8)}`;
  ids.chapterA2 = `fanout-a2-${ids.orgA.slice(0, 8)}`;
  ids.chapterA3 = `fanout-a3-${ids.orgA.slice(0, 8)}`;
  ids.chapterB = `fanout-b1-${ids.orgB.slice(0, 8)}`;

  const people = [
    [ids.admin, ids.adminSession, ids.chapterA1, ids.orgA, ["admin"]],
    [ids.memberA1, ids.memberA1Session, ids.chapterA1, ids.orgA, []],
    [ids.memberA2, ids.memberA2Session, ids.chapterA2, ids.orgA, []],
    [ids.memberA3, ids.memberA3Session, ids.chapterA3, ids.orgA, []],
    [ids.memberB, ids.memberBSession, ids.chapterB, ids.orgB, []],
  ];

  for (const [user, session] of people) {
    await client.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{}')", [
      user,
      `${user}@example.invalid`,
    ]);
    await client.query(
      "insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')",
      [session, user],
    );
    await client.query(
      "insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic fan-out factor','totp','verified',now(),now())",
      [randomUUID(), user],
    );
  }

  await client.query(
    "insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3),($4,$5,$5,$6)",
    [ids.orgA, `fanout-a-${ids.orgA}`, ids.admin, ids.orgB, `fanout-b-${ids.orgB}`, ids.memberB],
  );
  await client.query(
    `insert into public.chapters(id,name,slug,region,organization_id,is_default,order_index) values
      ($1,$1,$1,'west',$5,false,9911),
      ($2,$2,$2,'west',$5,false,9912),
      ($3,$3,$3,'east',$5,false,9913),
      ($4,$4,$4,'west',$6,false,9914)`,
    [ids.chapterA1, ids.chapterA2, ids.chapterA3, ids.chapterB, ids.orgA, ids.orgB],
  );
  await client.query(
    "insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,true),(true,$2,true)",
    [ids.orgA, ids.orgB],
  );

  for (const [user, , chapter, org, roles] of people) {
    await client.query(
      "insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')",
      [org, user],
    );
    await client.query(
      "insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')",
      [user, chapter],
    );
    await client.query(
      "update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1",
      [user, chapter, `Fanout ${user.slice(0, 8)}`],
    );
    for (const role of roles) {
      await client.query(
        "insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)",
        [org, user, role],
      );
      await client.query(
        "insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing",
        [user, role, chapter],
      );
      await client.query(
        "insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing",
        [user, role, chapter],
      );
    }
  }

  return ids;
}

async function asUser(client, user, session) {
  await client.query("reset role");
  await client.query(
    "select set_config('request.jwt.claims',$1,true)",
    [JSON.stringify({ role: "authenticated", sub: user, session_id: session, aal: "aal2" })],
  );
  await client.query("set local role authenticated");
}

async function eventRecipients(client, userIds, excludeIds = []) {
  const result = await client.query(
    `select n.id, n.user_id, recipient_chapter.organization_id
       from public.member_notifications n
       join public.member_profiles recipient on recipient.id = n.user_id
       join public.chapters recipient_chapter on recipient_chapter.id = recipient.chapter_id
      where n.user_id = any($1::uuid[])
        and n.kind = 'events'
        and not (n.id = any($2::uuid[]))`,
    [userIds, excludeIds],
  );
  return result.rows;
}

async function withFanoutDb(run) {
  const client = new pg.Client({
    connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
  });
  await client.connect();
  await client.query("begin");
  try {
    const ids = await seed(client);
    await run(client, ids);
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
}

async function createEvent(client, ids, { id, title, code, isPublic, isPublicAcrossAgencies }) {
  await asUser(client, ids.admin, ids.adminSession);
  await client.query(
    "select public.create_member_event($1,$2,now() + interval '1 day','Hall',$3,$4,$5,$6)",
    [id, title, `${title} fan-out bound proof`, code, isPublic, isPublicAcrossAgencies],
  );
  await client.query("reset role");
}

function expectOrgBound(rows, ids, expectedUserIds) {
  expect(new Set(rows.map((row) => row.organization_id))).toEqual(new Set([ids.orgA]));
  expect(new Set(rows.map((row) => row.user_id))).toEqual(new Set(expectedUserIds));
  expect(rows.some((row) => row.user_id === ids.memberB)).toBe(false);
}

live("event notification fan-out on a disposable database", () => {
  it("attributes each visibility class to its own create_member_event call", async () => {
    await withFanoutDb(async (client, ids) => {
      const audience = [ids.admin, ids.memberA1, ids.memberA2, ids.memberA3, ids.memberB];
      const suffix = ids.orgA.slice(0, 8);
      const seen = [];

      await createEvent(client, ids, {
        id: `fanout-chapter-${suffix}`,
        title: "Chapter bound proof",
        code: "SG-CHP1",
        isPublic: false,
        isPublicAcrossAgencies: false,
      });
      const chapterOnly = await eventRecipients(client, audience, seen);
      expectOrgBound(chapterOnly, ids, [ids.memberA1]);
      seen.push(...chapterOnly.map((row) => row.id));

      await createEvent(client, ids, {
        id: `fanout-public-${suffix}`,
        title: "Public bound proof",
        code: "SG-PUB1",
        isPublic: true,
        isPublicAcrossAgencies: false,
      });
      const regionalPublic = await eventRecipients(client, audience, seen);
      expectOrgBound(regionalPublic, ids, [ids.memberA1, ids.memberA2]);
      seen.push(...regionalPublic.map((row) => row.id));

      await createEvent(client, ids, {
        id: `fanout-across-${suffix}`,
        title: "Across bound proof",
        code: "SG-XAG1",
        isPublic: false,
        isPublicAcrossAgencies: true,
      });
      const acrossAgency = await eventRecipients(client, audience, seen);
      expectOrgBound(acrossAgency, ids, [ids.memberA1, ids.memberA2, ids.memberA3]);
    });
  });

  it("excludes a revoked organization member whose chapter_id is still set", async () => {
    await withFanoutDb(async (client, ids) => {
      const audience = [ids.admin, ids.memberA1, ids.memberA2, ids.memberA3, ids.memberB];
      const suffix = ids.orgA.slice(0, 8);

      await client.query(
        "update public.organization_memberships set status = 'revoked', revoked_at = now() where organization_id = $1 and user_id = $2",
        [ids.orgA, ids.memberA1],
      );
      const leftoverChapter = await client.query(
        "select chapter_id from public.member_profiles where id = $1",
        [ids.memberA1],
      );
      expect(leftoverChapter.rows[0].chapter_id).toBe(ids.chapterA1);

      await createEvent(client, ids, {
        id: `fanout-revoked-${suffix}`,
        title: "Revoked membership bound proof",
        code: "SG-REV1",
        isPublic: false,
        isPublicAcrossAgencies: true,
      });
      const rows = await eventRecipients(client, audience);
      expectOrgBound(rows, ids, [ids.memberA2, ids.memberA3]);
      expect(rows.some((row) => row.user_id === ids.memberA1)).toBe(false);
    });
  });
});

async function refused(client, sql, args = []) {
  await client.query('savepoint event_refusal');
  try { await client.query(sql, args); return null; }
  catch (error) { await client.query('rollback to savepoint event_refusal'); return error.code; }
  finally { await client.query('release savepoint event_refusal'); }
}

live('event model on a disposable database', () => {
  it('reapplies without error and preserves the installed definitions', async () => {
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await client.connect();
    try {
      await verifyHistoricalEventModelReplay(client);
    } finally { await client.end(); }
  });
  it('can replay the repeat migration without changing installed definitions or grants', async () => {
    const sql = loadMigrationSql('20261202224336_member_event_recurrence_rules')
      .replace(/^begin;$/m, "").replace(/^commit;$/m, "");
    const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await client.connect();
    try {
      await client.query('begin');
      // #11120 supersedes the draft writer, #15743 the event writer, and #16077
      // the undo of a learning period. Use the repeat migration's own writers
      // for its guarded historical replay, inside this rollback.
      for (const name of ['save_member_event_draft', 'create_member_event_model']) {
        const writer = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(.*?\\$function\\$;`, 's'));
        expect(writer, name).not.toBeNull();
        await client.query(writer[0]);
      }
      const undoWriter = sql.match(/create or replace function private\.learning_undo_event\(.*?\$function\$;/s);
      expect(undoWriter).not.toBeNull();
      await client.query(undoWriter[0]);
      const installed = async () => (await client.query(`
        select proname, pronargs, pg_get_functiondef(oid) as source, proacl::text as acl
        from pg_proc where
          (pronamespace = 'public'::regnamespace
            and proname in ('create_member_event_model','create_member_event_with_rsvp','save_member_event_draft'))
          or oid in ('private.learning_undo_event(text,jsonb)'::regprocedure,
                     'private.member_event_repeat_starts(timestamptz,text,text,integer,integer,date)'::regprocedure)
        order by proname, pronargs`)).rows;
      const before = await installed();
      expect(before.map(({ pronargs }) => pronargs)).toEqual([16, 17, 2, 6, 2]);
      await client.query(sql);
      expect(await installed()).toEqual(before);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
  it('stores dates without hours/codes and rejects attendance and invalid ranges', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      for (const kind of ['deadline', 'date_only']) {
        const id = `${kind.replace('_', '-')}-${ids.orgA.slice(0, 8)}`;
        await client.query("select public.create_member_event_model($1,'Dated item',null,'Online','Submit',null,false,false,$2,'2027-02-01')", [id, kind]);
        await client.query('reset role');
        const row = (await client.query('select starts_at,ends_at,event_date::text,check_in_code from public.member_events where id=$1', [id])).rows[0];
        expect(row).toEqual({ starts_at: null, ends_at: null, event_date: '2027-02-01', check_in_code: null });
        await asUser(client, ids.memberA1, ids.memberA1Session);
        for (const sql of ["select public.rsvp_to_event($1,'going')", "select public.check_in_to_event($1,'SG-FAKE')", "select public.request_event_checkin_token($1)"]) expect(await refused(client, sql, [id])).toBe('22023');
        await asUser(client, ids.admin, ids.adminSession);
      }
      expect(await refused(client, "select public.create_member_event_model('bad-range','Meeting',now(),'Hall','Agenda','SG-ABC',false,false,'meeting',null,now()-interval '1 hour')")).toBe('22023');
      expect(await refused(client, "select public.create_member_event_model('bad-count','Meeting',now(),'Hall','Agenda','SG-ABC',false,false,'meeting',null,null,53)")).toBe('22023');
      await client.query('reset role');
      expect((await client.query("select count(*)::int n from public.member_event_rsvps where event_id like $1 or event_id like $2", [`deadline-${ids.orgA.slice(0,8)}`, `date-only-${ids.orgA.slice(0,8)}`])).rows[0].n).toBe(0);
    });
  });
  it('clamps monthly dates, preserves wall time across DST, and isolates each RSVP/code/lifecycle', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const value = (await client.query("select public.create_member_event_model($1,'Monthly meeting','2027-01-31T15:00:00Z','Hall','Agenda','SG-FIRST',false,true,'meeting',null,'2027-01-31T16:00:00Z',3,'America/New_York') value", [`monthly-${ids.orgA.slice(0,8)}`])).rows[0].value;
      const [first, second, third] = value.occurrenceIds;
      await client.query('reset role');
      const notices = await eventRecipients(client, [ids.memberA1, ids.memberA2, ids.memberA3, ids.memberB]);
      expectOrgBound(notices, ids, [ids.memberA1, ids.memberA2, ids.memberA3]);
      expect(notices).toHaveLength(3); // One notice per recipient, not per occurrence.
      const events = (await client.query("select id,starts_at,ends_at,check_in_code,series_id,chapter_id from public.member_events where id=any($1::text[]) order by starts_at", [value.occurrenceIds])).rows;
      expect(events.map((e) => e.starts_at.toISOString())).toEqual(['2027-01-31T15:00:00.000Z','2027-02-28T15:00:00.000Z','2027-03-31T14:00:00.000Z']);
      expect(new Set(events.map((e) => e.series_id)).size).toBe(1);
      expect(new Set(events.map((e) => e.check_in_code)).size).toBe(3);
      expect(events.every((e) => e.chapter_id === ids.chapterA1 && e.ends_at - e.starts_at === 3600000)).toBe(true);
      // Bring only these two dates into the real check-in window.
      const inWindow = (await client.query("update public.member_events set starts_at=now()+interval '1 hour',ends_at=now()+interval '2 hours' where id=any($1::text[]) returning id,starts_at", [[first, second]])).rows;
      events[0].starts_at = inWindow.find((e) => e.id === first).starts_at;
      await asUser(client, ids.memberA1, ids.memberA1Session);
      await client.query("select public.rsvp_to_event($1,'going')", [first]);
      await client.query('select public.check_in_to_event($1,$2)', [first, events[0].check_in_code]);
      expect((await client.query('select public.check_in_to_event($1,$2) value', [second, events[0].check_in_code])).rows[0].value.refused).toBe(true);
      await client.query('reset role');
      expect((await client.query('select event_id from public.member_event_rsvps where event_id=any($1::text[])', [value.occurrenceIds])).rows).toEqual([{ event_id: first }]);
      await asUser(client, ids.admin, ids.adminSession);
      const counts = (await client.query('select public.get_admin_events() value')).rows[0].value.filter((e) => value.occurrenceIds.includes(e.id));
      expect(counts.find((e) => e.id === first).rsvpCount).toBe(1);
      expect(counts.find((e) => e.id === second).rsvpCount).toBe(0);
      expect(counts.find((e) => e.id === first).checkinCount).toBe(1);
      expect(counts.find((e) => e.id === second).checkinCount).toBe(0);
      await client.query("select public.update_member_event_model($1,p_title => 'Second date changed')", [second]);
      await client.query("select public.cancel_member_event($1,'Only this date')", [third]);
      await client.query('reset role');
      const unchanged = (await client.query('select title,cancelled_at,starts_at from public.member_events where id=$1', [first])).rows[0];
      expect(unchanged).toMatchObject({ title: 'Monthly meeting', cancelled_at: null, starts_at: events[0].starts_at });
      await asUser(client, ids.memberB, ids.memberBSession);
      expect((await client.query('select id from public.member_events where id=any($1::text[])', [value.occurrenceIds])).rows).toEqual([]);
      expect(await refused(client, "select public.rsvp_to_event($1,'going')", [second])).toBe('22023');
    });
  });
  it('keeps check-in unavailable on every monthly date when no code is supplied', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const value = (await client.query("select public.create_member_event_model($1,'Monthly reminder',now()+interval '1 hour','Online','Agenda',null,false,false,'meeting',null,null,3,'America/New_York') value", [`no-code-${ids.orgA.slice(0,8)}`])).rows[0].value;
      expect(value.occurrenceIds).toHaveLength(3);
      await client.query('reset role');
      const rows = (await client.query('select check_in_code,check_in_offered from public.member_events where id=any($1::text[])', [value.occurrenceIds])).rows;
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.check_in_code === null && row.check_in_offered === false)).toBe(true);
      await asUser(client, ids.memberA1, ids.memberA1Session);
      for (const id of value.occurrenceIds) {
        expect(await refused(client, "select public.check_in_to_event($1,'SG-FAKE')", [id])).toBe('22023');
        expect(await refused(client, 'select public.request_event_checkin_token($1)', [id])).toBe('22023');
      }
      await client.query("select public.rsvp_to_event($1,'going')", [value.occurrenceIds[0]]);
      await client.query('reset role');
      expect((await client.query('select event_id from public.member_event_rsvps where event_id=any($1::text[])', [value.occurrenceIds])).rows).toEqual([{ event_id: value.occurrenceIds[0] }]);
    });
  });
  it.each([
    { interval: 1, zone: 'America/New_York', dates: ['2027-03-07T23:00:00.000Z', '2027-03-14T22:00:00.000Z', '2027-03-21T22:00:00.000Z'] },
    { interval: 2, zone: 'America/Chicago', dates: ['2027-10-24T23:00:00.000Z', '2027-11-08T00:00:00.000Z', '2027-11-22T00:00:00.000Z'] },
  ])('keeps the chapter clock for a meeting every $interval week(s) in $zone', async ({ interval, zone, dates }) => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const { rows: [{ value }] } = await client.query(
        `select public.create_member_event_with_rsvp(
           $1, 'Repeat meeting', $2::timestamptz, 'Hall', 'Agenda', 'SG-FIRST', false, false,
           'meeting', null, $2::timestamptz + interval '1 hour', 3, $3, false,
           p_repeat_frequency => 'weekly', p_repeat_interval => $4) as value`,
        [`weekly-${ids.orgA.slice(0, 8)}`, dates[0], zone, interval],
      );
      await client.query('reset role');
      const events = (await client.query(
        `select id, chapter_id, starts_at, ends_at, series_id, check_in_code, rsvp_open
            from public.member_events where id = any($1::text[]) order by starts_at`, [value.occurrenceIds],
      )).rows;
      expect(events.map((row) => row.starts_at.toISOString())).toEqual(dates);
      expect(events.map((row) => row.id)).toEqual(value.occurrenceIds);
      expect(new Set(events.map((row) => row.series_id)).size).toBe(1);
      expect(events[0].series_id).not.toBeNull();
      expect(new Set(events.map((row) => row.check_in_code)).size).toBe(3);
      expect(events.every((row) => row.chapter_id === ids.chapterA1 && row.rsvp_open === false && row.ends_at - row.starts_at === 3_600_000)).toBe(true);
      await asUser(client, ids.admin, ids.adminSession);
      await client.query("select public.cancel_member_event($1, 'Only this date')", [value.occurrenceIds[1]]);
      await client.query('reset role');
      expect((await client.query('select id from public.member_events where id = any($1::text[]) and cancelled_at is not null', [value.occurrenceIds])).rows)
        .toEqual([{ id: value.occurrenceIds[1] }]);
    });
  });

  it('rejects invalid repeat rules and leaves no partial events', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const id = `repeat-invalid-${ids.orgA.slice(0, 8)}`;
      const sql = `select public.create_member_event_model(
        $1, 'Repeat meeting', $2::timestamptz, 'Hall', 'Agenda', null, false, false,
        $3, $4::date, null, $5, $6, p_repeat_frequency => $7, p_repeat_interval => $8)`;
      const start = '2027-03-07T23:00:00Z';
      const zone = 'America/New_York';
      for (const args of [
        [start, 'meeting', null, 3, zone, 'daily', 1],
        [start, 'meeting', null, 3, zone, 'monthly', 2],
        [start, 'meeting', null, 3, zone, 'weekly', 0],
        [start, 'meeting', null, 3, zone, 'weekly', 53],
        [start, 'meeting', null, 3, zone, 'weekly', null],
        [start, 'meeting', null, 3, 'Not/A_Zone', 'weekly', 2],
        [null, 'deadline', '2027-03-07', 1, zone, 'weekly', 1],
      ]) expect(await refused(client, sql, [id, ...args])).toBe('22023');
      await client.query('reset role');
      expect((await client.query('select id from public.member_events where id = $1 or chapter_id = $2', [id, ids.chapterA1])).rows).toEqual([]);
    });
  });
  it('keeps the second Tuesday and the chapter clock through an inclusive local end date', async () => {
    await withFanoutDb(async (client, ids) => {
      await client.query("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
      await client.query("update public.chapters set time_zone = 'America/Chicago' where id = $1", [ids.chapterA1]);
      await asUser(client, ids.admin, ids.adminSession);
      const { rows: [{ value }] } = await client.query(
        `select public.create_member_event_with_rsvp(
          $1, 'Tuesday meeting', '2026-10-14T00:00:00Z', 'Hall', 'Agenda', null,
          false, false, 'meeting', null, '2026-10-14T01:00:00Z', null, 'America/New_York', false,
          p_repeat_frequency => 'monthly_nth_weekday', p_repeat_through => '2026-12-08') as value`,
        [`second-tuesday-${ids.orgA.slice(0, 8)}`],
      );
      await client.query('reset role');
      const { rows } = await client.query(
        `select id, starts_at, chapter_id, series_id, recurrence_rule, rsvp_open, ends_at
           from public.member_events where id = any($1::text[]) order by starts_at`, [value.occurrenceIds],
      );
      expect(rows.map((row) => row.starts_at.toISOString())).toEqual([
        '2026-10-14T00:00:00.000Z', '2026-11-11T01:00:00.000Z', '2026-12-09T01:00:00.000Z',
      ]);
      expect(rows.map((row) => row.id)).toEqual(value.occurrenceIds);
      expect(rows[0].series_id).not.toBeNull();
      for (const row of rows) {
        expect(row).toMatchObject({
          series_id: rows[0].series_id, chapter_id: ids.chapterA1, rsvp_open: false,
          recurrence_rule: {
            frequency: 'monthly_nth_weekday', interval: 1, anchor: '2026-10-13T19:00:00',
            zone: 'America/Chicago', count: null, through: '2026-12-08',
          },
        });
        expect(row.ends_at - row.starts_at).toBe(3_600_000);
      }
    });
  });

  it('skips months without a fifth weekday and counts only dates that exist', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const { rows: [{ value }] } = await client.query(
        `select public.create_member_event_model(
          $1, 'Fifth Tuesday meeting', '2026-09-29T15:00:00Z', 'Hall', 'Agenda', null,
          p_occurrences => 3, p_repeat_frequency => 'monthly_nth_weekday') as value`,
        [`fifth-tuesday-${ids.orgA.slice(0, 8)}`],
      );
      await client.query('reset role');
      const { rows } = await client.query(
        'select starts_at from public.member_events where id = any($1::text[]) order by starts_at', [value.occurrenceIds],
      );
      expect(rows.map((row) => row.starts_at.toISOString())).toEqual([
        '2026-09-29T15:00:00.000Z', '2026-12-29T16:00:00.000Z', '2027-03-30T15:00:00.000Z',
      ]);
    });
  });

  it('allows counts beyond twelve and rejects an invalid or over-cap end rule atomically', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const sql = `select public.create_member_event_model(
        $1, 'Weekly meeting', '2026-10-13T15:00:00Z', 'Hall', 'Agenda', null,
        p_occurrences => $2, p_repeat_frequency => 'weekly', p_repeat_through => $3) as value`;
      const invalidId = `too-many-repeats-${ids.orgA.slice(0, 8)}`;
      for (const limits of [[53, null], [1, '2026-11-01'], [null, '2026-10-12'], [null, '2028-01-01']]) {
        expect(await refused(client, sql, [invalidId, ...limits])).toBe('22023');
      }
      const { rows: [{ value }] } = await client.query(sql, [`repeat-cap-${ids.orgA.slice(0, 8)}`, 52, null]);
      expect(value.occurrenceIds).toHaveLength(52);
      await client.query('reset role');
      const { rows } = await client.query('select id from public.member_events where chapter_id = $1', [ids.chapterA1]);
      expect(rows.map((row) => row.id).sort()).toEqual(value.occurrenceIds.slice().sort());
    });
  });

  it('retains a weekly cadence and end date when a staff draft is reopened', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const fields = { title: 'Weekly draft', eventKind: 'meeting', repeatFrequency: 'weekly', repeatInterval: '2', repeatThrough: '2027-03-07' };
      const { rows: [{ value: saved }] } = await client.query('select public.save_member_event_draft(null, $1) as value', [fields]);
      const { rows: [{ value: drafts }] } = await client.query('select public.list_member_event_drafts() as value');
      expect(drafts.find((draft) => draft.id === saved.id)?.fields).toEqual(fields);
    });
  });

  it('archives staff drafts without losing fields and restores only within the original chapter', async () => {
    await withFanoutDb(async (client, ids) => {
      const rpc = async (expression, args = []) => {
        const { rows: [{ value }] } = await client.query(`select ${expression} as value`, args);
        return value;
      };
      await asUser(client, ids.admin, ids.adminSession);
      const fields = { title: 'Archived huddle', checkInCode: 'SG-PRIVATE', repeatFrequency: 'weekly' };
      const { id } = await rpc('public.save_member_event_draft(null, $1)', [fields]);
      expect(await rpc('public.delete_member_event_draft($1)', [id])).toMatchObject({ id, deleted: true });
      expect(await rpc('public.list_member_event_drafts()')).toEqual([]);
      const archive = await rpc('public.list_archived_member_event_drafts(null, null)');
      expect(archive).toEqual({ rows: [{ id, title: fields.title, archivedAt: expect.any(String) }], nextCursor: null });
      expect(await refused(client, 'select public.save_member_event_draft($1,$2)', [id, { title: 'Overwrite' }])).toBe('22023');

      await asUser(client, ids.memberA1, ids.memberA1Session);
      expect(await refused(client, 'select public.list_archived_member_event_drafts(null,null)')).toBe('42501');
      expect(await refused(client, 'select public.delete_member_event_draft($1)', [id])).toBe('42501');
      expect(await refused(client, 'select public.restore_member_event_draft($1)', [id])).toBe('42501');
      await client.query('reset role');
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)", [ids.memberB, ids.chapterB]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2)", [ids.memberB, ids.chapterB]);
      await asUser(client, ids.memberB, ids.memberBSession);
      expect(await rpc('public.list_archived_member_event_drafts(null, null)')).toEqual({ rows: [], nextCursor: null });
      expect(await rpc('public.restore_member_event_draft($1)', [id])).toEqual({ id, restored: false });

      await asUser(client, ids.admin, ids.adminSession);
      expect(await rpc('public.restore_member_event_draft($1)', [id])).toEqual({ id, restored: true });
      expect(await rpc('public.list_member_event_drafts()')).toMatchObject([{ id, fields }]);
      expect(await rpc('public.list_archived_member_event_drafts(null, null)')).toEqual({ rows: [], nextCursor: null });
      await client.query('reset role');
      expect((await client.query('select id from public.member_events where chapter_id = $1', [ids.chapterA1])).rows).toEqual([]);
      expect(await eventRecipients(client, [ids.admin, ids.memberA1, ids.memberA2])).toEqual([]);
    });
  });

  it('pages past equal archive times and keeps the active draft limit on restore', async () => {
    await withFanoutDb(async (client, ids) => {
      const { rows: retired } = await client.query(`
        insert into private.member_event_drafts (chapter_id,fields,archived_at)
        select $1, pg_catalog.jsonb_build_object('title','Archived ' || n), now()
          from pg_catalog.generate_series(1,51) as n returning id`, [ids.chapterA1]);
      const { rows: [active] } = await client.query(`
        insert into private.member_event_drafts (chapter_id,fields)
        select $1, pg_catalog.jsonb_build_object('title','Active ' || n)
          from pg_catalog.generate_series(1,100) as n returning id`, [ids.chapterA1]);
      await asUser(client, ids.admin, ids.adminSession);
      const { rows: [{ value: first }] } = await client.query('select public.list_archived_member_event_drafts(null,null) as value');
      expect(first.rows).toHaveLength(50);
      expect(first.nextCursor).toEqual({ id: first.rows.at(-1).id, archivedAt: first.rows.at(-1).archivedAt });
      const { rows: [{ value: last }] } = await client.query('select public.list_archived_member_event_drafts($1,$2) as value', [first.nextCursor.archivedAt, first.nextCursor.id]);
      expect(last.rows).toHaveLength(1);
      expect(last.nextCursor).toBeNull();
      expect(new Set([...first.rows, ...last.rows].map(({ id }) => id))).toEqual(new Set(retired.map(({ id }) => id)));
      const [{ id }] = last.rows;
      expect(await refused(client, 'select public.restore_member_event_draft($1)', [id])).toBe('22023');
      await client.query('select public.archive_member_event_draft($1)', [active.id]);
      const { rows: [{ value: receipt }] } = await client.query('select public.restore_member_event_draft($1) as value', [id]);
      expect(receipt).toEqual({ id, restored: true });
    });
  });
  it('allows an end to be cleared and refuses cross-organization authoring', async () => {
    await withFanoutDb(async (client, ids) => {
      await asUser(client, ids.admin, ids.adminSession);
      const id = `end-${ids.orgA.slice(0,8)}`;
      await client.query("select public.create_member_event_model($1,'Meeting','2027-01-31T15:00:27Z','Hall','Agenda','SG-FIRST',false,false,'meeting',null,'2027-01-31T16:00:37Z')", [id]);
      await client.query('select public.update_member_event_model($1,p_schedule => $2::jsonb)', [id, JSON.stringify({ kind: 'meeting', startsAt: '2027-01-31T15:00:27Z', eventDate: null, endsAt: null })]);
      await client.query('reset role');
      expect((await client.query('select starts_at,ends_at from public.member_events where id=$1', [id])).rows[0]).toEqual({ starts_at: new Date('2027-01-31T15:00:27Z'), ends_at: null });
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2)", [ids.memberB, ids.chapterB]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2)", [ids.memberB, ids.chapterB]);
      await asUser(client, ids.memberB, ids.memberBSession);
      expect(await refused(client, "select public.update_member_event_model($1,p_title => 'Foreign edit')", [id])).toBe('22023');
    });
  });
});
