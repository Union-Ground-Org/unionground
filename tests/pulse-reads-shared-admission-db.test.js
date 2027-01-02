// @vitest-environment node
// #12895: area 1:
// the Pulse chart reads take the shared read admission, so they no longer
// queue behind each other on the database-wide case-graph gate, while every
// writer still excludes them. Committed fixtures on an owned disposable
// database, removed in afterAll.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { connectLocal } from './helpers/local-lifecycle-contention.mjs';

const MIGRATION = 'supabase/migrations/20261206104030_pulse_reads_shared_case_graph_admission.sql';
const READS = [
  ['get_pulse_open_overdue', chapter => ['select public.get_pulse_open_overdue($1) v', [chapter]]],
  ['get_pulse_resolution_rate', chapter => ['select public.get_pulse_resolution_rate($1) v', [chapter]]],
  ['get_pulse_days_to_resolve', chapter => ['select public.get_pulse_days_to_resolve($1) v', [chapter]]],
  ['get_pulse_casework', chapter => ['select public.get_pulse_casework($1) v', [chapter]]],
  ['get_pulse_notice_reach', () => ['select public.get_pulse_notice_reach() v', []]],
  ['get_pulse_meeting_poll', () => ['select public.get_pulse_meeting_poll(null) v', []]],
  ['get_pulse_meeting_turnout', chapter => ["select public.get_pulse_meeting_turnout($1,'admin') v", [chapter]]],
  ['get_pulse_member_actions', chapter => ["select public.get_pulse_member_actions($1,'admin') v", [chapter]]],
  ['get_pulse_weekly_activity', chapter => ["select public.get_pulse_weekly_activity($1,'admin') v", [chapter]]],
  // #13551: the score stores its month's one answer inside the admitted read.
  ['get_pulse_steward_coverage', chapter => ["select public.get_pulse_steward_coverage($1,'admin') v", [chapter]]],
  ['get_pulse_engagement_score', chapter => ["select public.get_pulse_engagement_score($1,'admin') v", [chapter]]],
];
const SIGNATURES = [
  'private.pulse_release_safe(uuid,jsonb,text)', 'private.pulse_release_safe(uuid,jsonb)', 'private.pulse_meetings_release_safe(uuid,jsonb)',
  'public.get_pulse_open_overdue(text)', 'public.get_pulse_resolution_rate(text)',
  'public.get_pulse_days_to_resolve(text)', 'public.get_pulse_casework(text)',
  'public.get_pulse_notice_reach()', 'public.get_pulse_meeting_poll(uuid)',
  'public.get_pulse_meeting_turnout(text,text)', 'public.get_pulse_member_actions(text,text)',
  'public.get_pulse_weekly_activity(text,text)',
  'public.get_pulse_steward_coverage(text,text)', 'public.get_pulse_engagement_score(text,text)',
];

it('rehearses the migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live('Pulse reads on the shared case-graph read admission', () => {
  let setup;
  // Four organizations, one admin each: reads in different organizations share
  // no privacy partition or period row, so only the global gate could make
  // them wait for each other.
  const tenants = Array.from({ length: 4 }, () => {
    const organization = randomUUID();
    return {
      organization, chapter: `pulse-shared-${organization}`, user: randomUUID(), session: randomUUID(), space: randomUUID(), thread: randomUUID(),
      procedure: randomUUID(), notice: randomUUID(), poll: randomUUID(), meeting: randomUUID(), action: randomUUID(),
    };
  });
  // Follow-up item 3: each chart family has one fixture that takes its read past
  // every early return, so these reads answer only after their privacy guard.
  // The states each read can answer only after its guard ran.
  const AFTER_GUARD = {
    get_pulse_open_overdue: ['ready', 'withheld', 'no_eligible_records'],
    get_pulse_casework: ['ready', 'withheld'],
    get_pulse_notice_reach: ['ready', 'withheld'],
    get_pulse_meeting_poll: ['ready', 'withheld', 'no_eligible_records'],
    get_pulse_meeting_turnout: ['ready', 'withheld'],
    get_pulse_member_actions: ['ready', 'withheld'],
    get_pulse_weekly_activity: ['ready', 'withheld'],
    get_pulse_engagement_score: ['ready', 'withheld', 'no_eligible_records'],
  };
  const claims = tenants.map(t => JSON.stringify({ sub: t.user, session_id: t.session, role: 'authenticated', aal: 'aal2' }));
  let floor;
  let open = [];

  async function reader(i, label) {
    const client = await connectLocal(url, label);
    open.push(client);
    await client.query('begin');
    await client.query("select set_config('request.jwt.claims',$1,true)", [claims[i % tenants.length]]);
    return client;
  }
  async function advisoryModes(client) {
    return (await client.query("select mode from pg_locks where pid=pg_backend_pid() and locktype='advisory' and granted order by mode")).rows.map(row => row.mode);
  }
  async function asCaller(client, sql, args) {
    await client.query('savepoint pulse_read');
    await client.query('set local role authenticated');
    try {
      const value = (await client.query(sql, args)).rows[0].v;
      await client.query('release savepoint pulse_read');
      return { state: value?.state ?? 'ok' };
    } catch (error) {
      await client.query('rollback to savepoint pulse_read');
      return { error: error.code ?? error.message };
    } finally {
      await client.query('reset role');
    }
  }
  const people = n => Array.from({ length: n }, () => randomUUID());
  const groups = () => JSON.stringify([people(floor), people(floor)]);

  beforeAll(async () => {
    setup = await connectLocal(url, 'pulse-shared-fixture');
    await setup.query('begin');
    for (const t of tenants) {
      await setup.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [t.organization, t.chapter]);
      await setup.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9901)", [t.chapter, t.organization]);
      await setup.query('insert into auth.users(id,email) values($1,$2)', [t.user, `${t.user}@example.invalid`]);
      await setup.query('update public.member_profiles set chapter_id=$2 where id=$1', [t.user, t.chapter]);
      await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [t.organization, t.user]);
      await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [t.user, t.chapter]);
      await setup.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [t.organization, t.user]);
      await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [t.session, t.user]);
      await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), t.user]);
      // One open channel with one post last week, so Weekly activity reaches its
      // privacy guard (and so its partition row) inside the admitted read.
      await setup.query('set local session_replication_role=replica');
      await setup.query("insert into public.chapter_spaces(id,chapter_id,name,visibility,created_by) values($1,$2,'Open','chapter',$3)", [t.space, t.chapter, t.user]);
      await setup.query("insert into public.chapter_threads(id,space_id,chapter_id,title,created_by) values($1,$2,$3,'Proof thread',$4)", [t.thread, t.space, t.chapter, t.user]);
      await setup.query(`insert into public.chapter_thread_posts(thread_id,chapter_id,author_id,body,created_at)
        values($1,$2,$3,'Proof post',(pg_catalog.date_trunc('week',now() at time zone 'America/New_York') - interval '6 days 12 hours') at time zone 'America/New_York')`, [t.thread, t.chapter, t.user]);
      // Casework: a grievance procedure. Notice reach: one chapter notice by the
      // admin. Poll: an open two-option poll in the channel. Turnout: last
      // month's meeting with the admin checked in. Member actions: a published
      // action the admin signed last month.
      const n = tenants.indexOf(t);
      await setup.query("insert into public.casework_procedures(id,organization_id,chapter_id,case_type,name,created_by) values($1,$2,null,null,'Grievance procedure',$3)", [t.procedure, t.organization, t.user]);
      await setup.query(`insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,organization_id,chapter_id,audience_scope,created_by)
        values($1,'Publisher','Proof notice','Proof notice body',now()-interval '1 day',$2,$3,$4,'chapter',$5)`, [t.notice, 990100 + n, t.organization, t.chapter, t.user]);
      await setup.query("insert into public.chapter_channel_polls(id,space_id,chapter_id,question,created_by,closes_at,created_at) values($1,$2,$3,'Proof poll',$4,now()+interval '1 day',now())", [t.poll, t.space, t.chapter, t.user]);
      await setup.query("insert into public.chapter_channel_poll_options(id,poll_id,label,position) values($1,$3,'First',0),($2,$3,'Second',1)", [randomUUID(), randomUUID(), t.poll]);
      await setup.query(`insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id,event_kind)
        select $1,'Proof meeting',private.local_day_start(z,(date_trunc('month',private.local_day(z)::timestamp) - interval '1 month' + interval '12 days')::date),
          'Proof hall','Proof attendance',$2,$3,'meeting'
        from (select private.group_time_zone(organization_id,id) z from public.chapters where id=$3) c`, [t.meeting, 990200 + n, t.chapter]);
      await setup.query('insert into public.member_event_checkins(event_id,user_id) values($1,$2)', [t.meeting, t.user]);
      await setup.query(`insert into public.digital_actions(id,organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by)
        values($1,$2,$3,'petition','Proof action','Proof action summary','published',now()-interval '40 days',$4,$4)`, [t.action, t.organization, t.chapter, t.user]);
      await setup.query(`insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind,joined_at)
        values($1,$2,$3,'signature',(date_trunc('month',now() at time zone 'America/New_York') - interval '10 days') at time zone 'America/New_York')`, [t.organization, t.action, t.user]);
      await setup.query('set local session_replication_role=origin');
    }
    await setup.query('commit');
    floor = (await setup.query("select private.organization_limit($1,'limits.analytics.anonymity_floor') n", [tenants[0].organization])).rows[0].n;
    expect(floor).toBeGreaterThan(0);
    for (const t of tenants) expect((await setup.query('select private.organization_is_union($1) u', [t.organization])).rows[0].u).toBe(true);
  }, 60000);

  // Every test ends its own transactions, so a failed assertion never leaves a
  // shared gate held for the next test's writer.
  afterEach(async () => {
    const clients = open;
    open = [];
    await Promise.all(clients.map(async client => {
      await client.query('rollback').catch(() => {});
      await client.end().catch(() => {});
    }));
  });

  afterAll(async () => {
    if (!setup) return;
    await setup.query('rollback').catch(() => {});
    for (const t of tenants) {
      // The channel fixture went in without triggers; it comes out the same way.
      await setup.query('begin');
      await setup.query('set local session_replication_role=replica');
      await setup.query('delete from public.digital_action_participants where action_id=$1', [t.action]);
      await setup.query('delete from public.digital_actions where id=$1', [t.action]);
      await setup.query('delete from public.member_event_checkins where event_id=$1', [t.meeting]);
      await setup.query('delete from public.member_events where id=$1', [t.meeting]);
      await setup.query('delete from public.chapter_channel_poll_options where poll_id=$1', [t.poll]);
      await setup.query('delete from public.chapter_channel_polls where id=$1', [t.poll]);
      await setup.query('delete from public.member_broadcasts where id=$1', [t.notice]);
      await setup.query('delete from public.casework_procedures where id=$1', [t.procedure]);
      await setup.query('delete from public.chapter_thread_posts where thread_id=$1', [t.thread]);
      await setup.query('delete from public.chapter_threads where id=$1', [t.thread]);
      await setup.query('delete from public.chapter_spaces where id=$1', [t.space]);
      await setup.query('commit');
      await setup.query("update public.organizations set status='archived' where id=$1", [t.organization]);
      await setup.query('delete from auth.users where id=$1', [t.user]);
      await setup.query('delete from private.dues_financial_identity_selections where organization_id=$1', [t.organization]);
      await setup.query('delete from public.dues_member_subjects where organization_id=$1', [t.organization]);
      await setup.query('delete from public.chapters where id=$1', [t.chapter]);
      await setup.query('delete from public.organizations where id=$1', [t.organization]);
    }
    await setup.end();
  }, 60000);

  it('installs the read admission in every Pulse read and guard, and the exemption in both trigger helpers', async () => {
    for (const signature of SIGNATURES) {
      const source = (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [signature])).rows[0]?.prosrc;
      expect(source, signature).toContain('perform private.lock_case_graph_read();');
      expect(source, signature).not.toMatch(/private\.lock_case_graph\s*\(/u);
    }
    for (const helper of ['private.lock_case_graph_statement()', 'private.lock_case_graph_row_keys()']) {
      const source = (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [helper])).rows[0].prosrc;
      expect(source, helper).toContain("(tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')");
      // #12684: the statement gate also admits the frozen Casework weeks; the
      // row-key gate admits them only for the caller's own reader_id.
      expect(source, helper).toContain(helper === 'private.lock_case_graph_statement()'
        // #14781 (20261218254000) adds the Steward workload read's frozen periods to the same list.
        // #13551 adds the stored Pulse answers and their chapter salt.
        ? "(tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'pulse_casework_frozen_weeks', 'workload_report_periods', 'pulse_answer_keys', 'pulse_answers'))"
        : "(tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'workload_report_periods', 'pulse_answer_keys', 'pulse_answers'))");
    }
    const rowKeys = (await setup.query("select prosrc from pg_proc where oid=to_regprocedure('private.lock_case_graph_row_keys()')")).rows[0].prosrc;
    expect(rowKeys).toContain("tg_table_schema = 'private' and tg_op = 'INSERT' and tg_table_name = 'pulse_casework_frozen_weeks'");
  });

  it('runs every Pulse read in four open transactions at once with only shared gates, while a writer waits', async () => {
    const clients = await Promise.all(tenants.map((_, i) => reader(i, `pulse-shared-read-${i}`)));
    const results = await Promise.all(clients.map(async (client, i) => {
      await client.query("set local lock_timeout='200ms'");
      const answers = {};
      for (const [name, call] of READS) {
        const [sql, args] = call(tenants[i].chapter);
        answers[name] = await asCaller(client, sql, args);
      }
      const partitions = (await client.query('select count(*)::int n from private.pulse_release_partitions where organization_id=$1', [tenants[i].organization])).rows[0].n;
      const stored = (await client.query('select count(*)::int n from private.pulse_answers where organization_id=$1', [tenants[i].organization])).rows[0].n;
      return { answers, partitions, stored, modes: await advisoryModes(client) };
    }));
    for (const result of results) {
      for (const [name, answer] of Object.entries(result.answers)) expect(answer, name).not.toHaveProperty('error');
      for (const [name, states] of Object.entries(AFTER_GUARD)) expect(states, `${name}: ${result.answers[name].state}`).toContain(result.answers[name].state);
      // Weekly activity wrote its organization's privacy partition inside the admitted read.
      expect(result.partitions).toBeGreaterThan(0);
      // #13551: at least the score's own answer.
      expect(result.stored).toBeGreaterThanOrEqual(1);
      expect(result.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    const writer = await connectLocal(url, 'pulse-shared-writer');
    open.push(writer);
    await writer.query('begin');
    await writer.query("set local lock_timeout='200ms'");
    await expect(writer.query('select private.lock_case_graph(array[]::uuid[],array[]::uuid[])')).rejects.toMatchObject({ code: '55P03' });
    await writer.query('rollback');
    await Promise.all(clients.map(client => client.query('rollback')));
    await writer.query('begin');
    await writer.query('select private.lock_case_graph(array[]::uuid[],array[]::uuid[])');
    await writer.query('rollback');
  }, 60000);

  it('lets admitted readers write their own privacy partitions and frozen periods without an exclusive gate', async () => {
    const t = tenants[0];
    const scopes = ['open-overdue:2026-11-30', 'resolution-rate:2026-11-30', 'days-to-resolve:2026-11-30', 'casework:2026-11-30'];
    const clients = await Promise.all(scopes.map(() => reader(0, 'pulse-shared-guard')));
    const outcomes = await Promise.all(clients.map(async (client, i) => {
      await client.query("set local lock_timeout='200ms'");
      await client.query('select private.lock_case_graph_read()');
      const safe = (await client.query('select private.pulse_release_safe($1,$2::jsonb,$3) safe', [t.organization, groups(), scopes[i]])).rows[0].safe;
      const month = `2026-0${i + 1}-01`;
      await client.query("insert into private.pulse_member_action_months(organization_id,chapter_id,month,starts_at,ends_at) values($1,$2,$3::date,$3::date,$3::date+interval '1 month') on conflict do nothing", [t.organization, t.chapter, month]);
      await client.query("insert into private.pulse_activity_weeks(organization_id,chapter_id,week_start,time_zone,starts_at,ends_at) values($1,$2,$3::date,'America/New_York',$3::date,$3::date+interval '7 days') on conflict do nothing", [t.organization, t.chapter, month]);
      return { safe, modes: await advisoryModes(client) };
    }));
    for (const outcome of outcomes) {
      expect(outcome.safe).toBe(true);
      expect(outcome.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    // A DELETE keeps the exclusive protocol: with other readers open it is an
    // upgrade the lifecycle gate refuses rather than waits for.
    await clients[0].query('savepoint refused_delete');
    await expect(clients[0].query('delete from private.pulse_member_action_months where organization_id=$1', [t.organization])).rejects.toMatchObject({ code: '40001' });
    await clients[0].query('rollback to savepoint refused_delete');
    await Promise.all(clients.map(client => client.query('rollback')));
    // Outside the read admission the same INSERT still takes the exclusive gate.
    const direct = await reader(0, 'pulse-shared-direct');
    await direct.query("insert into private.pulse_member_action_months(organization_id,chapter_id,month,starts_at,ends_at) values($1,$2,'2026-06-01','2026-06-01','2026-07-01')", [t.organization, t.chapter]);
    expect(await advisoryModes(direct)).toContain('ExclusiveLock');
  }, 60000);

  it('still serializes two reads of one partition on its row, the second refining the committed atoms', async () => {
    const t = tenants[1];
    const scope = 'casework-status:2026-11-30';
    const [first, second] = await Promise.all([reader(1, 'pulse-shared-row-a'), reader(1, 'pulse-shared-row-b')]);
    await first.query('select private.lock_case_graph_read()');
    expect((await first.query('select private.pulse_release_safe($1,$2::jsonb,$3) safe', [t.organization, groups(), scope])).rows[0].safe).toBe(true);
    await second.query("set local lock_timeout='5s'");
    await second.query('select private.lock_case_graph_read()');
    const waiting = second.query('select private.pulse_release_safe($1,$2::jsonb,$3) safe', [t.organization, groups(), scope]);
    const blocked = await Promise.race([waiting.then(() => false), new Promise(resolve => { setTimeout(() => resolve(true), 300); })]);
    expect(blocked).toBe(true);
    await first.query('commit');
    expect((await waiting).rows[0].safe).toBe(true);
    const atoms = (await second.query('select atoms from private.pulse_release_partitions where organization_id=$1 and scope=$2', [t.organization, scope])).rows[0].atoms;
    expect(atoms.length).toBeGreaterThanOrEqual(3);
  }, 60000);

  // #15725: a chart of meeting check-ins is compared meeting by meeting.
  const oneMeeting = (id, ids) => JSON.stringify({ [id]: [ids] });
  const compare = async (client, t, id, ids) => (await client.query('select private.pulse_meetings_release_safe($1,$2::jsonb) safe', [t.organization, oneMeeting(id, ids)])).rows[0].safe;

  it('never shows two readers of one meeting what its record should have stopped, and makes nobody wait when nothing changed (#15725)', async () => {
    const t = tenants[2], meeting = randomUUID(), crowd = people(floor + 5), fewer = crowd.slice(1);
    // Two first looks at once, one person apart: the second waits, then is refused.
    const [first, second] = await Promise.all([reader(2, 'pulse-meeting-a'), reader(2, 'pulse-meeting-b')]);
    expect(await compare(first, t, meeting, crowd)).toBe(true);
    await second.query("set local lock_timeout='5s'");
    const waiting = compare(second, t, meeting, fewer);
    expect(await Promise.race([waiting.then(() => false), new Promise(resolve => { setTimeout(() => resolve(true), 300); })])).toBe(true);
    await first.query('commit');
    expect(await waiting).toBe(false);
    await second.query('rollback');
    // Unchanged: both answer while the other is still open, with the shared gates only.
    const [a, b] = await Promise.all([reader(2, 'pulse-meeting-c'), reader(2, 'pulse-meeting-d')]);
    for (const client of [a, b]) {
      await client.query("set local lock_timeout='200ms'");
      expect(await compare(client, t, meeting, crowd)).toBe(true);
      expect(await advisoryModes(client)).toEqual(['ShareLock', 'ShareLock']);
    }
    // One person off is refused beside them, and leaves nothing behind.
    const record = async () => (await setup.query("select atoms from private.pulse_release_partitions where organization_id=$1 and scope='meeting:'||md5($2)", [t.organization, meeting])).rows[0].atoms;
    const before = await record();
    const c = await reader(2, 'pulse-meeting-e');
    await c.query("set local lock_timeout='200ms'");
    expect(await compare(c, t, meeting, fewer)).toBe(false);
    // A whole group joins and is recorded while a is still open: a's own number stays right.
    expect(await compare(c, t, meeting, [...crowd, ...people(floor)])).toBe(true);
    expect(await record()).toEqual(before);
    await c.query('commit');
    expect((await record()).map(group => group.length).sort((x, y) => x - y)).toEqual([floor, floor + 5]);
    expect(await compare(a, t, meeting, crowd)).toBe(true);
    // That was not the whole record, so a took the lock and keeps it until it ends.
    expect(await advisoryModes(a)).toContain('ExclusiveLock');
    await a.query('commit');
    expect(await compare(b, t, meeting, fewer)).toBe(false);
  }, 60000);

  it('answers a meeting exactly as the full check does, step by step (#15725)', async () => {
    const t = tenants[3], pool = people(4 * floor), client = await reader(3, 'pulse-meeting-steps');
    let seed = 15725;
    const next = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const seen = { true: 0, false: 0 };
    for (let history = 0; history < 12; history += 1) {
      const meeting = randomUUID(), twin = randomUUID();
      let now = pool.slice(0, floor + next(floor));
      for (let step = 0; step < 8; step += 1) {
        const change = next(5);
        if (change === 1) now = now.slice(1);
        if (change === 2) now = [...new Set([...now, pool[next(pool.length)]])];
        if (change === 3) now = [...new Set([...now, ...pool.slice(2 * floor, 3 * floor)])];
        if (change === 4) now = now.filter(id => !pool.slice(2 * floor, 3 * floor).includes(id));
        const full = (await client.query("select private.pulse_release_safe($1,$2::jsonb,'meeting:'||md5($3)) safe", [t.organization, JSON.stringify([now]), twin])).rows[0].safe;
        expect(await compare(client, t, meeting, now), `history ${history}, step ${step}`).toBe(full);
        seen[full] += 1;
      }
    }
    expect(seen.true).toBeGreaterThan(10);
    expect(seen.false).toBeGreaterThan(10);
    // Without the reader's own organization, a session or a limit it refuses, as the full check does.
    const meeting = randomUUID(), crowd = pool.slice(0, floor);
    expect(await compare(client, t, meeting, crowd)).toBe(true);
    expect(await compare(client, tenants[2], meeting, crowd)).toBe(false);
    await client.query("select set_config('request.jwt.claims','',true)");
    expect(await compare(client, t, meeting, crowd)).toBe(false);
  }, 60000);

  it('answers twenty parallel Pulse reads beside one writer with no lock timeout', async () => {
    const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => reader(i, `pulse-shared-twenty-${i}`)));
    const writer = await connectLocal(url, 'pulse-shared-twenty-writer');
    open.push(writer);
    const reads = clients.map(async (client, i) => {
      const [name, call] = READS[i % READS.length];
      const [sql, args] = call(tenants[i % tenants.length].chapter);
      const answer = await asCaller(client, sql, args);
      await client.query(answer.error ? 'rollback' : 'commit');
      return { name, ...answer };
    });
    const writing = (async () => {
      await writer.query('begin');
      const start = performance.now();
      await writer.query('select private.lock_case_graph(array[]::uuid[],array[]::uuid[])');
      await writer.query('update public.organizations set name=name where id=$1', [tenants[0].organization]);
      await writer.query('commit');
      return performance.now() - start;
    })();
    const [answers, writerMs] = await Promise.all([Promise.all(reads), writing]);
    expect(answers.filter(answer => answer.error)).toEqual([]);
    expect(writerMs).toBeLessThan(3000);
  }, 60000);
});
