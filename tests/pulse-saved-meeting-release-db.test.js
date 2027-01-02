// @vitest-environment node
// #15725: a saved chart of meeting turnout never shows the change of one person,
// whichever chart is opened first, and never stands one person from the week the
// website's weekly history has stored.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { findMigrationName, loadMigrationSql } from './helpers/migration.js';
import { schemaDigest } from './helpers/schema-digest.js';

const FRAGMENT = 'pulse_charts_hide_one_person_and_never_say_zero_cases';
const CHANGED = ['private.pulse_chart_values(jsonb,text,text)', 'public.get_pulse_meeting_turnout(text,text)', 'private.pulse_release_safe(uuid,jsonb,text)',
  'private.pulse_chart_spec(jsonb,text,text)', 'public.pulse_chart_options(text)', 'private.pulse_board_options(text,text)'];
const HELPER = 'private.pulse_meetings_release_safe(uuid,jsonb)', ROLES = 'private.pulse_hat_reads_cases(uuid,text)';
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const base = { version: 1, measure: 'meeting_turnout', breakdown: 'month', period: '12m', form: 'bars' };
const inTransaction = (sql) => sql.replace(/^(begin|commit);\s*$/gmu, '');

live('saved meeting charts on an owned disposable database (#15725)', () => {
  let db, org, chapter, second, admin, member, people, order = 915700;
  const sessions = new Map();
  async function fixture(sql, values = []) {
    await db.query('set local session_replication_role = replica');
    try { return await db.query(sql, values); }
    finally { await db.query('set local session_replication_role = origin'); }
  }
  async function as(user, sql, values = []) {
    await db.query('savepoint request');
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2', session_id: sessions.get(user) })]);
      await db.query('set local role authenticated');
      const result = await db.query(sql, values);
      await db.query('reset role');
      await db.query('release savepoint request');
      return result.rows[0]?.v;
    } catch (error) {
      await db.query('rollback to savepoint request');
      throw error;
    }
  }
  const saved = (extra = {}, user = member, hat = 'member') => as(user, 'select public.preview_pulse_chart($1,$2) v', [{ ...base, ...extra }, hat]);
  const turnout = () => as(admin, "select public.get_pulse_meeting_turnout($1,'admin') v", [chapter]);
  const total = (figures) => figures.rows.reduce((sum, row) => sum + row.value, 0);
  const attended = (figures) => figures.rows.reduce((sum, row) => sum + row.attended, 0);
  // What is remembered: the sizes of each meeting's groups, and the organization-wide record.
  const records = async () => (await db.query("select scope,atoms from private.pulse_release_partitions where organization_id=$1 and scope<>'' order by scope", [org])).rows;
  const shared = async () => (await db.query("select atoms from private.pulse_release_partitions where organization_id=$1 and scope=''", [org])).rows[0]?.atoms ?? [];
  const sizes = async () => (await records()).map(({ atoms }) => atoms.map((group) => group.length).join('+')).sort();
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
  const HIDDEN = { withheld: true, rows: [] };

  async function meeting(startsAt, attendees, title = 'Fictional meeting', where = chapter) {
    const id = randomUUID();
    await fixture(`insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id,event_kind)
      values($1,$2,$3,'Tamarack hall','Fictional attendance proof',$4,$5,'meeting')`, [id, title, startsAt, order += 1, where]);
    await checkIn(id, attendees);
    return id;
  }
  const checkIn = (event, ids) => fixture('insert into public.member_event_checkins(event_id,user_id) select $1,id from unnest($2::uuid[]) id', [event, ids]);
  const takeOff = (event, id) => fixture('delete from public.member_event_checkins where event_id=$1 and user_id=$2', [event, id]);
  // The 10th two months ago: a finished month, and a week inside it.
  const past = (days = 0) => one("select (date_trunc('month', now() at time zone 'America/New_York') - interval '2 months' + interval '9 days 18 hours' - make_interval(days => $1)) at time zone 'America/New_York' v", [days]);
  const lastWeek = () => one("select (date_trunc('week', now() at time zone 'America/New_York') - interval '5 days' + interval '12 hours') at time zone 'America/New_York' v");
  // An hour before the given moment, or the start of its week when that hour still belongs to last week.
  const thisWeek = (at) => one("select greatest($1::timestamptz - interval '1 hour', date_trunc('week', $1::timestamptz at time zone 'America/New_York') at time zone 'America/New_York') v", [at]);
  const weekOf = (at) => one("select date_trunc('week', $1::timestamptz at time zone 'America/New_York')::date::text v", [at]);
  // The scheduled writer, as it runs on the Tuesday after the week.
  const storeWeek = (week) => db.query("select private.take_pulse_weekly_snapshots(($1::date + interval '8 days 12 hours') at time zone 'America/New_York')", [week]);
  const stored = async (week, where = chapter) => (await db.query('select value from private.pulse_weekly_snapshots where organization_id=$1 and chapter_id=$2 and week_start=$3', [org, where, week])).rows[0]?.value;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'pulse-saved-meeting-release-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '30s'");
    org = randomUUID(); chapter = `release-${org}`; second = `release-second-${org}`;
    people = Array.from({ length: 120 }, () => randomUUID());
    [admin, member] = people.slice(-2);
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [people]);
    await fixture("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack release proof')", [org]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Release',$1,915701,$3),($2,'Second release',$2,915702,$3)", [chapter, second, org]);
    await db.query('update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])', [people, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [people, org]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,$2,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [people, chapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [org, admin]);
    for (const user of [admin, member]) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  const changes = {
    'one attendance is taken off': (event) => takeOff(event, people[0]),
    'one attendance is added': (event) => checkIn(event, [people[40]]),
    'one person is swapped for another': async (event) => { await takeOff(event, people[0]); await checkIn(event, [people[40]]); },
    'one account is deleted': () => db.query('delete from auth.users where id=$1', [people[0]]),
  };
  describe.each(['the saved chart', 'Meeting turnout'])('with %s opened first', (first) => {
    it.each(Object.keys(changes))('hides both charts once %s', async (change) => {
      const event = await meeting(await past(), people.slice(0, 30));
      if (first === 'the saved chart') expect(total(await saved())).toBe(30);
      else expect(attended(await turnout())).toBe(30);
      await changes[change](event);
      for (const breakdown of ['month', 'meeting']) expect(await saved({ breakdown })).toMatchObject(HIDDEN);
      expect(await turnout()).toEqual({ state: 'withheld' });
      // A shorter period is no way round it: the whole twelve months are tested.
      expect(await saved({ period: '3m' })).toMatchObject(HIDDEN);
    });
  });

  it('shows the same number again when the correction is put right, and a change of a whole group', async () => {
    const event = await meeting(await past(), people.slice(0, 30));
    const before = await saved();
    expect(await saved()).toEqual(before);
    await takeOff(event, people[0]);
    expect(await saved()).toMatchObject(HIDDEN);
    await checkIn(event, [people[0]]);
    expect(await saved()).toEqual(before);
    await checkIn(event, people.slice(30, 60));
    expect(total(await saved())).toBe(60);
    expect(attended(await turnout())).toBe(60);
  });

  it('gives the answer a small group gets, so it never says that one person changed', async () => {
    const event = await meeting(await past(), people.slice(0, 30));
    await saved();
    await takeOff(event, people[0]);
    const changed = await saved();
    await db.query("delete from private.pulse_release_partitions where organization_id=$1", [org]);
    await fixture('delete from public.member_event_checkins where event_id=$1 and user_id=any($2::uuid[])', [event, people.slice(5, 30)]);
    expect(await saved()).toEqual(changed);
    expect(changed).toMatchObject({ finishedWeeks: true, privacyFloor: 25 });
  });

  it('holds a person who moves from one unit to another, and leaves the whole chapter shown', async () => {
    await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name) values(gen_random_uuid(),$1,$2,'North'),(gen_random_uuid(),$1,$2,'South')", [org, chapter]);
    await fixture("insert into public.member_profile_details(user_id,worksite,details_visibility) select id,case when n <= 26 then 'North' else 'South' end,'admins' from unnest($1::uuid[]) with ordinality u(id,n) on conflict(user_id) do update set worksite=excluded.worksite,details_visibility='admins'", [people.slice(0, 52)]);
    await meeting(await past(), people.slice(0, 52));
    expect((await saved({ breakdown: 'unit' }, admin, 'admin')).rows).toEqual([{ label: 'North', value: 26 }, { label: 'South', value: 26 }]);
    await fixture("update public.member_profile_details set worksite='South' where user_id=$1", [people[0]]);
    expect(await saved({ breakdown: 'unit' }, admin, 'admin')).toMatchObject(HIDDEN);
    expect(total(await saved())).toBe(52);
  });

  it('compares a meeting only with itself, so meetings that share a few people stay shown', async () => {
    const first = await meeting(await past(), people.slice(0, 30));
    await meeting(await past(3), people.slice(20, 50));
    // Meeting turnout keeps its own organization-wide check, and leaves nothing behind when that refuses.
    expect(await turnout()).toEqual({ state: 'withheld' });
    expect([await records(), await shared()]).toEqual([[], []]);
    expect(total(await saved())).toBe(60);
    await takeOff(first, people[0]);
    expect(await saved()).toMatchObject(HIDDEN);
  });

  it('leaves the leaders\' other cards alone when a member opens the chart, and Meeting turnout still catches a correction', async () => {
    const event = await meeting(await past(), people.slice(0, 30));
    const space = randomUUID(), thread = randomUUID();
    await fixture("insert into public.chapter_spaces(id,chapter_id,name,visibility,created_by) values($1,$2,'General','chapter',$3)", [space, chapter, admin]);
    await fixture("insert into public.chapter_threads(id,space_id,chapter_id,title,kind,created_by) values($1,$2,$3,'Discussion','topic',$4)", [thread, space, chapter, admin]);
    // 28 of the 30 posted last week: beside the meeting, two people would be left over.
    await fixture(`insert into public.chapter_thread_posts(thread_id,chapter_id,author_id,body,created_at) select $1,$2,id,'Fictional post',$4::timestamptz from unnest($3::uuid[]) id`, [thread, chapter, people.slice(0, 28), await lastWeek()]);
    expect(total(await saved())).toBe(30);
    expect(await shared()).toEqual([]);
    expect(await as(admin, "select public.get_pulse_weekly_activity($1,'admin') v", [chapter])).toMatchObject({ state: 'ready' });
    await takeOff(event, people[0]);
    const before = [await records(), await shared()];
    expect(await turnout()).toEqual({ state: 'withheld' });
    expect([await records(), await shared()]).toEqual(before);
  });

  it('tests more than 32 meetings, and remembers none of a chart it hides', async () => {
    const events = [];
    for (let n = 0; n < 40; n += 1) events.push(await meeting(await past(n * 6), people.slice(0, 30)));
    expect(total(await saved())).toBe(1200);
    const before = await records();
    expect(await sizes()).toEqual(Array(40).fill('30'));
    // The oldest meeting gains a whole new group, the newest one person.
    await checkIn(events[39], people.slice(30, 60));
    await checkIn(events[0], [people[70]]);
    expect(await saved()).toMatchObject(HIDDEN);
    expect(await records()).toEqual(before);
    await takeOff(events[0], people[70]);
    expect(total(await saved())).toBe(1230);
    expect(await sizes()).toEqual([...Array(39).fill('30'), '30+30']);
  });

  describe('beside the weekly history', () => {
    it.each([['taken off', 30, 29], ['added', 30, 31]])('hides the chart when one attendance was %s after the week was stored', async (change, before, after) => {
      const at = await past(), week = await weekOf(at);
      const event = await meeting(at, people.slice(0, before));
      // Every week touching the month, so that the history does show it.
      for (let n = -2; n < 5; n += 1) await storeWeek(await one('select ($1::date + $2::int * 7)::text v', [week, n]));
      const points = (await as(member, "select public.get_pulse_history('member',53) v")).series[0].points;
      expect(points.find((point) => point.week === week).value).toBe(before);
      if (change === 'added') await checkIn(event, [people[40]]); else await takeOff(event, people[0]);
      const live = await one('select count(*)::int v from public.member_event_checkins where event_id=$1', [event]);
      expect(live).toBe(after);
      expect(await saved()).toMatchObject(HIDDEN);
      expect(await saved({ breakdown: 'meeting' })).toMatchObject(HIDDEN);
      // Nothing was remembered for a number that was never shown.
      expect(await records()).toEqual([]);
    });

    it.each([
      ['the first minute of a Monday', '2026-12-28T00:00:00-05:00'], ['half past midnight on a Monday', '2026-12-28T00:30:00-05:00'],
      ['one o’clock on a Monday', '2026-12-28T01:00:00-05:00'], ['the Monday after the clocks go back', '2026-11-02T00:30:00-05:00'], ['a Sunday evening', '2026-12-27T23:30:00-05:00'],
    ])('takes a meeting of the current week at %s', async (_when, at) => {
      const start = await thisWeek(at);
      expect(await weekOf(start)).toBe(await weekOf(at));
      expect(new Date(start).getTime()).toBeLessThanOrEqual(Date.parse(at));
    });

    it('waits for the week to be stored, so a correction made before that reaches both numbers', async () => {
      const at = await lastWeek(), week = await weekOf(at);
      const older = await meeting(await past(), people.slice(0, 30), 'Older meeting');
      const event = await meeting(at, people.slice(0, 30), 'Last week');
      const early = await saved({ breakdown: 'meeting' });
      expect(early.rows.map((row) => row.value)).toEqual([30]);
      expect(early.rows[0].label).toContain('Older meeting');
      // Nor does a meeting still taking check-ins hide the chart.
      await meeting(await thisWeek(await one('select now() v')), people.slice(0, 3), 'Still checking in');
      expect(await saved({ breakdown: 'meeting' })).toEqual(early);
      await takeOff(event, people[0]); await takeOff(older, people[0]);
      await db.query('delete from private.pulse_release_partitions where organization_id=$1', [org]);
      await storeWeek(week);
      expect(await stored(week)).toBe(29);
      const settled = await saved({ breakdown: 'meeting' });
      expect(settled.rows.map((row) => row.value)).toEqual([29, 29]);
      await takeOff(event, people[1]);
      expect(await saved()).toMatchObject(HIDDEN);
    });

    it('leaves out the month of a meeting not counted yet, never as 0, and shows it once its week is stored', async () => {
      await meeting(await past(), people.slice(0, 30), 'Older meeting');
      const full = (await saved()).rows.map((row) => row.label);
      expect(full).toHaveLength(12);
      const at = await lastWeek(), month = await one("select to_char($1::timestamptz at time zone 'America/New_York','YYYY-MM') v", [at]);
      await meeting(at, people.slice(0, 30), 'Last week');
      expect((await saved()).rows.map((row) => row.label)).toEqual(full.filter((label) => label !== month));
      expect((await saved({ period: '3m' })).rows.map((row) => row.label)).not.toContain(month);
      await storeWeek(await weekOf(at));
      const settled = (await saved()).rows;
      expect(settled.map((row) => row.label)).toEqual(full);
      expect(settled.find((row) => row.label === month).value).toBe(30);
    });

    it('counts a week that was never stored once it can no longer be', async () => {
      const at = await one("select $1::timestamptz - interval '7 days' v", [await lastWeek()]);
      await meeting(at, people.slice(0, 30));
      expect(await stored(await weekOf(at))).toBeUndefined();
      expect(total(await saved())).toBe(30);
    });

    it('shows a week that moved by a whole group, and compares every chapter of a local chart', async () => {
      const at = await past(), week = await weekOf(at);
      const event = await meeting(at, people.slice(0, 30));
      const other = await meeting(at, people.slice(60, 90), 'Second chapter', second);
      const across = (open) => fixture('update public.member_events set is_public_across_agencies=$2 where id=$1', [other, open]);
      await across(true);
      await storeWeek(week);
      await checkIn(event, people.slice(30, 60));
      expect(total(await saved())).toBe(60);
      expect(total(await saved({ level: 'local' }, admin, 'admin'))).toBe(90);
      await takeOff(other, people[60]);
      await db.query('delete from private.pulse_release_partitions where organization_id=$1', [org]);
      expect(await saved({ level: 'local' }, admin, 'admin')).toMatchObject(HIDDEN);
      expect(total(await saved())).toBe(60);
      // A meeting this reader may not see is not in the chart, so it hides nothing.
      await across(false);
      expect(total(await saved({ level: 'local' }, admin, 'admin'))).toBe(60);
    });
  });

  it('keeps the new check from every client', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) expect(await one("select has_function_privilege($1,$2,'execute') v", [role, HELPER])).toBe(false);
  });

  it('leaves the other measures as they were', async () => {
    for (const measure of ['my_actions', 'published_actions']) {
      const figures = await saved({ measure });
      expect(figures).toMatchObject({ withheld: false });
      expect(figures).not.toHaveProperty('finishedWeeks');
    }
    expect(await records()).toEqual([]);
  });

  // One file for #15725 and #16622: this also covers the functions of the cases card.
  it('refuses a changed predecessor, comes off exactly, and goes on again', async () => {
    const forward = inTransaction(loadMigrationSql(FRAGMENT));
    const undo = inTransaction(readFileSync(new URL(`../supabase/rollback/${findMigrationName(FRAGMENT)}`, import.meta.url), 'utf8'));
    const refusesDrift = async (sql, names) => {
      for (const name of names) {
        await db.query('savepoint drift');
        const body = await one('select pg_get_functiondef($1::regprocedure) v', [name]);
        await db.query(body.replace('AS $function$', 'AS $function$\n-- drift'));
        await expect(db.query(sql), name).rejects.toMatchObject({ code: '55000', message: expect.stringContaining(name) });
        await db.query('rollback to savepoint drift');
      }
    };
    const refused = async (sql) => {
      await db.query('savepoint twice');
      await expect(db.query(sql)).rejects.toMatchObject({ code: '55000' });
      await db.query('rollback to savepoint twice');
    };
    const installed = await schemaDigest(db);
    await refused(forward);
    await refusesDrift(undo, [...CHANGED, HELPER, ROLES]);
    await db.query('savepoint used');
    await db.query(undo);
    const former = await schemaDigest(db);
    for (const added of [HELPER, ROLES]) expect(await one('select to_regprocedure($1)::text v', [added])).toBeNull();
    for (const kind of ['functions', 'relations', 'constraints']) expect(former[kind], kind).not.toBe(installed[kind]);
    expect({ ...former, functions: '', relations: '', constraints: '' }).toEqual({ ...installed, functions: '', relations: '', constraints: '' });
    await refused(undo);
    await refusesDrift(forward, CHANGED);
    await db.query(forward);
    expect(await schemaDigest(db)).toEqual(installed);
    // With a meeting on record the undo keeps the record and the check that reads it, and the migration goes on again.
    await db.query('rollback to savepoint used');
    await meeting(await past(), people.slice(0, 30));
    await saved();
    const kept = await records();
    expect(kept).toHaveLength(1);
    await db.query(undo);
    expect(await records()).toEqual(kept);
    expect((await schemaDigest(db)).constraints).toBe(installed.constraints);
    await db.query(forward);
    expect(await schemaDigest(db)).toEqual(installed);
    expect(await records()).toEqual(kept);
  }, 60000);
});
