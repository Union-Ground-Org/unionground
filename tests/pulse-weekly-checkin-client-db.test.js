// @vitest-environment node
// #13762 area 7: the weekly check-in's client reads and writes, its held
// switch and its job, over the private foundation of 20261214122000.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { stageOpenWeeklyCheckIn, WEEKLY_PERIOD } from './helpers/weekly-checkin-non-interference.mjs';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { PRODUCT_JOBS } from '../src/features/operations/jobRegistry.js';
import { weeklyCheckInRead, weeklySaveOutcome } from '../src/features/pulse/weeklyCheckIn.js';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const migrations = new URL('../supabase/migrations/', import.meta.url);
const named = (ending) => readdirSync(migrations).find((name) => name.endsWith(ending));
const text = (name) => readFileSync(new URL(name, migrations), 'utf8');
const migrationName = named('_weekly_checkin_client.sql');
const migration = text(migrationName);
const undo = readFileSync(new URL(`../supabase/rollback/${migrationName}`, import.meta.url), 'utf8');
const feature = 'features.analytics.weekly_checkin';
const zones = 'features.governance.group_time_zones';

const inside = (sql) => sql.replace(/^begin;$/m, '').replace(/^commit;$/m, '');

function body(sql, name) {
  const start = sql.search(new RegExp(`create (?:or replace )?function ${name.replaceAll('.', '\\.')}\\(`, 'i'));
  if (start < 0) throw new Error(`${name} is not defined`);
  const open = sql.indexOf('$function$', start) + '$function$'.length;
  return sql.slice(open, sql.indexOf('$function$', open));
}

describe('weekly check-in client migration text', () => {
  const foundation = text(named('_weekly_checkin_privacy.sql'));
  const jobs = text(named('_civic_photo_cleanup_weekly.sql'));

  it('restates the summary reader with only the one-person roster check changed, and leaves the dispatcher alone', () => {
    const one = 'private.weekly_member(org,chapter,auth.uid())';
    expect(body(migration, 'private.weekly_summary').split(one)).toHaveLength(2);
    expect(body(migration, 'private.weekly_summary').replace(one, 'exists(select from private.weekly_roster(org,chapter) where person=auth.uid())'))
      .toBe(body(foundation, 'private.weekly_summary'));
    for (const name of ['private.weekly_summary', 'private.weekly_roster']) expect(body(undo, name)).toBe(body(foundation, name));
    for (const sql of [migration, undo]) expect(sql).not.toMatch(/function private\.weekly_dispatch\(/i);
  });

  it('restates the job-health functions with only the one job name added, and puts them back', () => {
    for (const name of ['private.sync_organization_job_runs_from_cron_history', 'public.list_organization_job_health', 'public.claim_scheduled_job_alerts']) {
      expect(body(migration, name).split("'weekly-checkin-tick', ")).toHaveLength(2);
      expect(body(migration, name).replace("'weekly-checkin-tick', ", '')).toBe(body(jobs, name));
      expect(body(undo, name)).toBe(body(jobs, name));
    }
  });

  it('never puts an answer, a person or a chapter in a raised message', () => {
    for (const name of ['public.get_weekly_checkin', 'public.save_weekly_checkin', 'private.weekly_checkin_tick']) {
      const raised = [...body(migration, name).matchAll(/raise (?:exception|warning|notice) '([^']*)'([^;]*)/g)];
      expect(raised.length).toBeGreaterThan(0);
      for (const [, message, rest] of raised) {
        expect(message).not.toMatch(/workload|safety|answer/i);
        expect(rest.replace(/using errcode = '[0-9A-Z]{5}'/, '').replace(', sqlstate', '').trim()).toBe('');
      }
    }
  });
});

live('weekly check-in on an owned disposable database', () => {
  let db;
  const org = randomUUID(), otherOrg = randomUUID();
  const chapter = `weekly-${org}`, second = `weekly-two-${org}`, foreignChapter = `weekly-${otherOrg}`;
  const [member, peer, steward, foreign, demo] = Array.from({ length: 5 }, () => randomUUID());
  const sessions = new Map();

  async function fixture(sql, values = []) {
    await db.query('savepoint fixture_write');
    await db.query('set local session_replication_role = replica');
    try { return await db.query(sql, values); }
    catch (error) { await db.query('rollback to savepoint fixture_write'); throw error; }
    finally { await db.query('set local session_replication_role = origin'); }
  }
  async function as(user, sql, values = [], aal = 'aal2') {
    await db.query('savepoint request');
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal, session_id: sessions.get(user) })]);
      await db.query('set local role authenticated');
      const result = await db.query(sql, values);
      await db.query('reset role');
      await db.query('release savepoint request');
      return { code: '', value: result.rows[0]?.v };
    } catch (error) {
      await db.query('rollback to savepoint request');
      return { code: error.code, message: error.message };
    } finally {
      await db.query("select set_config('request.jwt.claims','',true)");
    }
  }
  const read = async (user = member, hat = 'member') => {
    const answer = await as(user, 'select public.get_weekly_checkin($1) v', [hat]);
    expect(answer.code, answer.message).toBe('');
    // The website's and the phones' own check of the same answer.
    return weeklyCheckInRead(answer.value);
  };
  const save = async (period, operation, expected, workload = null, safety = null, user = member) => {
    const answer = await as(user, 'select public.save_weekly_checkin($1,$2,$3,$4,$5) v', [period, operation, expected, workload, safety]);
    if (answer.code) return answer.code;
    const outcome = weeklySaveOutcome(answer.value, { scopeID: 's', periodID: period }, expected);
    return typeof outcome === 'string' ? outcome : outcome.revision;
  };
  const scalar = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
  const tick = (work, limit = 200) => scalar('select private.weekly_checkin_tick($1,$2) v', [work, limit]);

  // A week's row can only come from the dispatcher before that week starts, so
  // past and open weeks are written here with its protections set aside.
  async function week(monday, { closed = null, group = chapter, state = 'collecting', minimum = 25, answers = [] } = {}) {
    for (const table of ['weekly_guard', 'weekly_period', 'weekly_response']) await db.query(`alter table private.${table} disable trigger weekly_protect`);
    await db.query('insert into private.weekly_guard(organization_id,chapter_id) values($1,$2) on conflict do nothing', [org, group]);
    // closed: days since the week ended; null is the open week.
    const id = await scalar(`insert into private.weekly_period(organization_id,chapter_id,monday,zone,opens,closes,minimum,state)
      values($1,$2,$3,'Asia/Tokyo',clock_timestamp()-($4::float8+7)*interval '24 hours',clock_timestamp()-$4::float8*interval '24 hours',$5,$6) returning id v`,
    [org, group, monday, closed ?? -2, minimum, state]);
    for (const [person, workload, safety] of answers) {
      await db.query('insert into private.weekly_response(period_id,author_id,workload,safety) values($1,$2,$3,$4)', [id, person, workload, safety]);
    }
    for (const table of ['weekly_guard', 'weekly_period', 'weekly_response']) await db.query(`alter table private.${table} enable always trigger weekly_protect`);
    return id;
  }
  const crowd = async (size) => (await db.query('select id from weekly_crowd where i <= $1 order by i', [size])).rows.map(({ id }, i) =>
    [id, ['lighter', 'same', 'heavier'][i % 3], ['yes', 'no', 'skip'][i % 3]]);
  const turnOn = async (organization = org) => {
    await db.query('update public.platform_setting_definitions set release_at=null where key=any($1)', [[feature, zones]]);
    await db.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
      select $1,key,'true' from unnest($2::text[]) key on conflict(organization_id,setting_key) do update set value=excluded.value`, [organization, [zones, feature]]);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'weekly-checkin-client-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '60s'");
    const users = [member, peer, steward, foreign, demo];
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name,time_zone) values($1,$3,'Tamarack weekly proof','America/Denver'),($2,$4,'Tamarack other weekly proof','America/Denver')", [org, otherOrg, `weekly-${org}`, `weekly-${otherOrg}`]);
    await fixture(`insert into public.chapters(id,name,slug,order_index,organization_id,time_zone) values
      ($1,'Weekly',$1,187201,$4,'Asia/Tokyo'),($2,'Weekly two',$2,187202,$4,null),($3,'Weekly other',$3,187203,$5,null)`, [chapter, second, foreignChapter, org, otherOrg]);
    await db.query('update public.member_profiles set chapter_id=case when id=$2 then $4 else $3 end where id=any($1::uuid[])', [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=$2 then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, foreign, org, otherOrg]);
    await fixture(`insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at)
      select id,case when id=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id
      on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()`, [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'vp',$2)", [org, steward]);
    await fixture("insert into private.demo_personas(user_id,organization_id,persona_key,label) values($1,$2,'weekly-proof','Weekly proof')", [demo, org]);
    await db.query('create temp table weekly_crowd as select i,gen_random_uuid() id from generate_series(1,60) i');
    await fixture("insert into auth.users(id,email) select id,id::text||'@example.invalid' from weekly_crowd");
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from weekly_crowd", [org]);
    await fixture("insert into public.member_chapter_memberships(chapter_id,user_id,status) select $1,id,'active' from weekly_crowd", [chapter]);
    for (const user of users) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
  }, 60000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('rollback to savepoint scenario'); await db.query('reset role'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('is created off and held, and says nothing to anyone while it is', async () => {
    expect((await db.query('select default_value,organization_editable,member_visible,release_at::text from public.platform_setting_definitions where key=$1', [feature])).rows)
      .toEqual([{ default_value: false, organization_editable: true, member_visible: false, release_at: 'infinity' }]);
    await week('2026-12-14');
    // Even an organization's stored choice does nothing before the release.
    await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,$2,'true')", [org, feature]);
    for (const [user, hat] of [[member, 'member'], [steward, 'vp'], [foreign, 'member'], [demo, 'member']]) {
      expect(await read(user, hat)).toEqual({ released: false, checkIn: null, weeks: [] });
    }
    for (const work of ['prepare', 'check']) expect(await tick(work)).toBe(0);
    // Released but without the group time zones it still has no week to show.
    await db.query('update public.platform_setting_definitions set release_at=null where key=$1', [feature]);
    expect((await read()).released).toBe(false);
    expect(await tick('prepare')).toBe(0);
  });

  it('gives clients the two functions and nothing else', async () => {
    const callable = async (role) => (await db.query(`select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace)
      and (p.proname like 'weekly_%' or p.proname like '%weekly_checkin%') and p.proname not like 'weekly_question%'
      and has_function_privilege($1,p.oid,'execute') order by 1`, [role])).rows.map((row) => row.proname);
    expect(await callable('authenticated')).toEqual(['get_weekly_checkin', 'save_weekly_checkin']);
    expect(await callable('anon')).toEqual([]);
    expect(await callable('service_role')).toEqual([]);
    await turnOn();
    expect((await as(member, 'select public.get_weekly_checkin() v', [], 'aal1')).code).toBe('42501');
    const period = await week('2026-12-14');
    expect((await as(member, "select public.save_weekly_checkin($1,'send',$1,'same','yes') v", [period], 'aal1')).code).toBe('42501');
  });

  it('prepares each chapter’s next week in its own time zone, once', async () => {
    await turnOn();
    expect(await tick('prepare')).toBe(2);
    const rows = (await db.query(`select chapter_id,zone,extract(isodow from monday)::int dow,
      monday=(date_trunc('week',clock_timestamp() at time zone zone))::date+7 next,
      opens=private.local_day_start(zone,monday) starts,closes=private.local_day_start(zone,monday+7) ends,minimum,state
      from private.weekly_period where organization_id=$1 order by chapter_id`, [org])).rows;
    const expected = { dow: 1, next: true, starts: true, ends: true, minimum: 25, state: 'collecting' };
    expect(rows).toEqual([{ chapter_id: second, zone: 'America/Denver', ...expected }, { chapter_id: chapter, zone: 'Asia/Tokyo', ...expected }]
      .sort((a, b) => (a.chapter_id < b.chapter_id ? -1 : 1)));
    expect(await tick('prepare')).toBe(0);
    // The week has not begun: nothing to answer yet, and no closed week.
    expect(await read()).toEqual({ released: true, checkIn: null, weeks: [] });
    const period = await scalar('select id v from private.weekly_period where chapter_id=$1', [chapter]);
    expect(await save(period, 'send', period, 'same', 'yes')).toBe('unavailable');
  });

  it('does not call a week missing when the chapter’s clock moved west after it was prepared', async () => {
    await turnOn();
    // The moved chapter: its next Monday already has a week, begun on the old clock.
    const next = await scalar("select ((date_trunc('week',clock_timestamp() at time zone 'Asia/Tokyo'))::date+7)::text v");
    await week(next);
    const missing = (limit) => scalar('select coalesce(array_agg(chapter_id),array[]::text[]) v from private.weekly_checkin_unprepared($1) where organization_id=$2', [limit, org]);
    // Named again, it would raise a false late alert and take the other chapter's place in the limit.
    expect(await missing(200)).toEqual([second]);
    expect(await missing(1)).toEqual([second]);
    expect(await tick('prepare')).toBe(1);
    expect(await missing(200)).toEqual([]);
    expect(await tick('check')).toBe(0);
  });

  it('stops asking a chapter whose identifier is no longer trusted', async () => {
    await turnOn();
    await week('2026-12-14');
    await db.query("insert into private.weekly_command(operation,organization_id,chapter_id,monday) values('link',$1,$2,'2026-12-14')", [org, chapter]);
    expect((await read()).checkIn).toBeNull();
    expect(await tick('prepare')).toBe(1);
    expect(await scalar('select array_agg(chapter_id) v from private.weekly_period where opens>clock_timestamp() and organization_id=$1', [org])).toEqual([second]);
  });

  it('sends, edits, withdraws and answers again, and says when nothing changed', async () => {
    await turnOn();
    const period = await week('2026-12-14', { minimum: 30 });
    const fresh = await read();
    expect(fresh.checkIn).toMatchObject({ period, chapter, monday: '2026-12-14', minimum: 30, answer: { kind: 'empty', revision: period } });
    const sent = await save(period, 'send', period, 'heavier', 'no');
    expect(sent).toMatch(/^[0-9a-f-]{36}$/);
    expect((await read()).checkIn.answer).toEqual({ kind: 'answered', revision: sent, workload: 'heavier', safety: 'no' });
    // A retry of the same send and a send from an old screen change nothing.
    expect(await save(period, 'send', period, 'heavier', 'no')).toBe('stale');
    expect(await save(period, 'edit', period, 'same', 'yes')).toBe('stale');
    expect(await save(period, 'resend', sent, 'same', 'yes')).toBe('stale');
    const edited = await save(period, 'edit', sent, 'lighter', 'skip');
    // Two screens from one revision: the later one is told, never shown as saved.
    expect(await save(period, 'edit', sent, 'same', 'yes')).toBe('stale');
    expect((await read()).checkIn.answer).toEqual({ kind: 'answered', revision: edited, workload: 'lighter', safety: 'skip' });
    const withdrawn = await save(period, 'withdraw', edited);
    expect((await read()).checkIn.answer).toEqual({ kind: 'withdrawn', revision: withdrawn });
    expect(await scalar('select count(*)::int v from private.weekly_response where workload is not null or safety is not null')).toBe(0);
    expect(await save(period, 'withdraw', withdrawn)).toBe('stale');
    expect(await save(period, 'send', period, 'same', 'yes')).toBe('stale');
    const again = await save(period, 'resend', withdrawn, 'same', 'yes');
    expect((await read()).checkIn.answer).toMatchObject({ kind: 'answered', revision: again });
    // An open week is withdrawn, not deleted.
    expect(await save(period, 'delete', again)).toBe('unavailable');
  });

  it.each([
    ['publish', null, null], ['send', 'worse', 'yes'], ['send', 'same', null], ['edit', null, null],
    ['withdraw', 'same', 'yes'], ['delete', null, 'yes'], [null, 'same', 'yes'], ['next_erase', null, null], ['link', null, null],
  ])('refuses %s with %s and %s before touching anything', async (operation, workload, safety) => {
    await turnOn();
    const period = await week('2026-12-14');
    expect(await save(period, operation, period, workload, safety)).toBe('22023');
    expect(await scalar('select count(*)::int v from private.weekly_response')).toBe(0);
  });

  it('keeps one person’s answers from everyone else, in every hat', async () => {
    await turnOn();
    const period = await week('2026-12-14');
    const closed = await week('2026-12-07', { closed: 1, answers: [[member, 'heavier', 'no'], [peer, 'same', 'yes']] });
    const mine = await save(period, 'send', period, 'heavier', 'no');
    const other = await read(peer);
    expect(other.checkIn.answer).toEqual({ kind: 'empty', revision: period });
    expect(other.weeks[0].own).toMatchObject({ workload: 'same', safety: 'yes' });
    expect(JSON.stringify(other)).not.toContain('heavier');
    expect(await save(period, 'edit', mine, 'same', 'yes', peer)).toBe('stale');
    // A staff hat sees closed weeks as the chapter does, never own answers or an open week.
    const office = await read(steward, 'vp');
    expect(office).toEqual({ released: true, checkIn: null, weeks: [{ monday: '2026-12-07', figures: null, own: null }] });
    expect((await read(steward)).checkIn).not.toBeNull();
    // A hat the person does not hold, another chapter and a demo persona get nothing.
    expect((await read(member, 'admin')).released).toBe(false);
    expect((await read(foreign)).released).toBe(false);
    expect((await read(demo)).released).toBe(false);
    for (const outsider of [foreign, demo]) {
      for (const id of [period, closed, randomUUID()]) {
        expect(await save(id, 'send', id, 'same', 'yes', outsider)).toBe('unavailable');
        expect(await save(id, 'delete', mine, null, null, outsider)).toBe('unavailable');
      }
    }
    expect((await read()).checkIn.answer).toMatchObject({ kind: 'answered', revision: mine });
  });

  it('reaches both bodies in the leak proof’s staged week, with a repeatable answer', async () => {
    const probes = JSON.parse(readFileSync(new URL('../config/non-interference/probes.d/13762-weekly-checkin.json', import.meta.url), 'utf8')).functions;
    const args = Object.entries(probes).find(([name]) => name.startsWith('save_weekly_checkin('))[1].arguments;
    await stageOpenWeeklyCheckIn(db, { organizationId: org, chapterId: chapter });
    for (let time = 0; time < 2; time += 1) {
      expect((await read()).checkIn).toMatchObject({ period: WEEKLY_PERIOD, answer: { kind: 'empty', revision: WEEKLY_PERIOD } });
      expect(await save(args.p_period, args.p_operation, args.p_expected, args.p_workload, args.p_safety)).toBe('stale');
    }
    expect(await scalar('select count(*)::int v from private.weekly_response')).toBe(0);
  });

  it('stops at the chapter the person has selected', async () => {
    await turnOn();
    const period = await week('2026-12-14');
    const sent = await save(period, 'send', period, 'same', 'yes');
    await fixture('insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,\'active\')', [member, second]);
    await fixture('update public.member_profiles set chapter_id=$2 where id=$1', [member, second]);
    expect(await read()).toEqual({ released: true, checkIn: null, weeks: [] });
    expect(await save(period, 'edit', sent, 'heavier', 'no')).toBe('unavailable');
  });

  it('shows a closed week’s eight rounded figures at the minimum, and Hidden below it, with no reason', async () => {
    await turnOn();
    await week('2026-12-07', { closed: 1, answers: await crowd(26) });
    await week('2026-11-30', { closed: 8, answers: await crowd(24) });
    await week('2026-09-07', { closed: 91, answers: [] });
    // Before the job has run, a closed week is Hidden like any other.
    expect((await read()).weeks).toEqual([{ monday: '2026-12-07', figures: null, own: null }, { monday: '2026-11-30', figures: null, own: null }]);
    expect(await tick('publish')).toBe(2);
    const expected = { lighter: 10, same: 10, heavier: 10, yes: 10, no: 10, skip: 10, didNotAnswer: 35, answered: 25 };
    for (const [user, hat] of [[member, 'member'], [steward, 'vp']]) {
      expect((await read(user, hat)).weeks).toEqual([{ monday: '2026-12-07', figures: expected, own: null }, { monday: '2026-11-30', figures: null, own: null }]);
    }
    expect(await tick('publish')).toBe(0);
    // Hidden after it was shown stays Hidden and keeps its place (1A).
    await db.query("update public.organization_setting_values set value='false' where organization_id=$1 and setting_key=$2", [org, feature]);
    expect(await read()).toEqual({ released: false, checkIn: null, weeks: [] });
    await turnOn();
    expect((await read()).weeks.map((item) => item.figures)).toEqual([null, null]);
  });

  it('lets a person delete their own answers of a closed week, before and after its summary', async () => {
    await turnOn();
    const closed = await week('2026-12-07', { closed: 1, answers: [...await crowd(24), [member, 'heavier', 'no']] });
    const [item] = (await read()).weeks;
    expect(item.own).toMatchObject({ period: closed, workload: 'heavier', safety: 'no' });
    expect(await save(closed, 'edit', item.own.revision, 'same', 'yes')).toBe('unavailable');
    expect(await save(closed, 'delete', randomUUID())).toBe('stale');
    expect(await save(closed, 'delete', item.own.revision)).toMatch(/^[0-9a-f-]{36}$/);
    expect((await read()).weeks[0].own).toBeNull();
    // 25 answered and one was deleted first: only what is left counts (5A).
    await tick('publish');
    expect((await read()).weeks[0].figures).toBeNull();
    // A summary already shown does not change.
    const shown = await week('2026-11-30', { closed: 8, answers: [...await crowd(27), [member, 'heavier', 'no']] });
    await tick('publish');
    const before = (await read()).weeks.find((entry) => entry.monday === '2026-11-30');
    expect(before.figures).not.toBeNull();
    expect(await save(shown, 'delete', before.own.revision)).toMatch(/^[0-9a-f-]{36}$/);
    expect((await read()).weeks.find((entry) => entry.monday === '2026-11-30')).toEqual({ ...before, own: null });
  });

  it('keeps the roster’s rule, for one person and for the chapter', async () => {
    const left = (await crowd(1))[0][0];
    await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [left]);
    const differing = await scalar(`select count(*)::int v from auth.users u cross join (values($1::uuid,$2::text),($1,$3),($4,$2),($4,$5)) g(o,c)
      where u.id=any($6::uuid[]) and private.weekly_member(g.o,g.c,u.id) is distinct from exists(select from private.weekly_roster(g.o,g.c) r where r.person=u.id)`,
    [org, chapter, second, otherOrg, foreignChapter, [member, peer, steward, foreign, demo, ...(await crowd(5)).map(([id]) => id)]]);
    expect(differing).toBe(0);
    // The foundation's own roster, restored beside the new one, finds the same people.
    const old = text(named('_weekly_checkin_privacy.sql'));
    const start = old.indexOf('create function private.weekly_roster(');
    await db.query(old.slice(start, old.indexOf('$function$;', start) + 11).replace('private.weekly_roster(', 'pg_temp.old_roster('));
    await fixture("update auth.users set email='priya.shah@example.invalid' where id=$1", [peer]);
    expect(await scalar(`select count(*)::int v from (values($1::uuid,$2::text),($1,$3),($4,$2),($4,$5)) g(o,c)
      where (select array_agg(person order by person) from private.weekly_roster(g.o,g.c)) is distinct from (select array_agg(person order by person) from pg_temp.old_roster(g.o,g.c))`,
    [org, chapter, second, otherOrg, foreignChapter])).toBe(0);
    expect(await scalar('select count(*)::int v from private.weekly_roster($1,$2) where person=any($3::uuid[])', [org, chapter, [demo, peer, left]])).toBe(0);
    expect(await scalar('select private.weekly_member($1,$2,null) v', [org, chapter])).toBe(false);
  });

  it('erases answers from day 26 and retires the week after day 90, a bounded part at a time', async () => {
    await turnOn();
    const old = await week('2026-11-16', { closed: 26.5, answers: await crowd(60) });
    await week('2026-11-23', { closed: 25, answers: await crowd(3) });
    await week('2026-08-31', { closed: 92, answers: [] });
    expect(await tick('erase')).toBe(1);
    expect(await scalar('select count(*)::int v from private.weekly_response where period_id=$1', [old])).toBe(0);
    expect(await scalar('select count(*)::int v from private.weekly_response')).toBe(3);
    expect(await tick('retire', 1)).toBe(1);
    expect(await scalar("select count(*)::int v from private.weekly_period where monday='2026-08-31'")).toBe(0);
    expect(await tick('retire')).toBe(0);
    for (const [work, limit] of [['link', 1], [null, 1], ['erase', 0], ['erase', null], ['erase', 1001]]) {
      await db.query('savepoint bad');
      await expect(tick(work, limit)).rejects.toMatchObject({ code: '22023' });
      await db.query('rollback to savepoint bad');
    }
  });

  it('fails its run only while something is late, and names nobody', async () => {
    await turnOn();
    await tick('prepare');
    expect(await tick('check')).toBe(0);
    const late = async (setup) => {
      await db.query('savepoint late');
      await setup();
      const error = await tick('check').then(() => null, (thrown) => thrown);
      await db.query('rollback to savepoint late');
      return error;
    };
    for (const setup of [
      async () => week('2026-11-16', { closed: 27.5, answers: await crowd(2) }),
      () => week('2026-08-31', { closed: 92 }),
      () => week('2026-12-07', { closed: 1.5, state: 'fault' }),
    ]) expect(await late(setup)).toMatchObject({ code: '55000', message: 'weekly check-in maintenance is behind' });
    // A week that closed an hour ago, or could not be published for days, is not news.
    expect(await late(() => week('2026-12-07', { closed: 0.05 }))).toBeNull();
    expect(await late(() => week('2026-12-07', { closed: 3, state: 'fault' }))).toBeNull();
  });

  it('is scheduled off the hour in five separate transactions, erasure first, and watched', async () => {
    const jobs = (await db.query("select schedule,command,active from cron.job where jobname='weekly-checkin-tick'")).rows;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].schedule).toBe(PRODUCT_JOBS.find((job) => job.jobName === 'weekly-checkin-tick').cadence);
    expect([...jobs[0].command.matchAll(/^begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private\.weekly_checkin_tick\('([a-z]+)'\); commit;$/gm)].map((match) => match[1]))
      .toEqual(['erase', 'retire', 'publish', 'prepare', 'check']);
    expect(await scalar(`select pg_get_expr(conbin,conrelid) v from pg_constraint where conrelid='public.organization_job_runs'::regclass
      and conname='organization_job_runs_job_name_check'`)).toContain("'weekly-checkin-tick'");
    // The job registered just before this one is still scheduled and in every list.
    for (const job of ['civic-photo-cleanup-weekly', 'weekly-checkin-tick']) {
      expect(await scalar(`select count(*)::int v from pg_proc p where p.oid in ('private.sync_organization_job_runs_from_cron_history()'::regprocedure,
        'public.list_organization_job_health()'::regprocedure,'public.claim_scheduled_job_alerts(jsonb)'::regprocedure) and position(''''||$1||'''' in p.prosrc)>0`, [job]), job).toBe(3);
      expect(await scalar(`select count(*)::int v from pg_constraint where conname='organization_job_runs_job_name_check' and position(''''||$1||'''' in pg_get_constraintdef(oid))>0`, [job]), job).toBe(1);
      expect(await scalar('select count(*)::int v from cron.job where jobname=$1 and active', [job]), job).toBe(1);
    }
  });

  it('can be undone and applied again exactly, and refuses once a week exists', async () => {
    const state = () => scalar(`select md5(string_agg(x,'|' order by x)) v from (
      select p.oid::regprocedure::text||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x from pg_proc p
        where p.pronamespace in ('public'::regnamespace,'private'::regnamespace) and p.prokind='f'
          and (p.proname like '%weekly_%' or p.proname in ('sync_organization_job_runs_from_cron_history','list_organization_job_health','claim_scheduled_job_alerts'))
      union all select 'review'||kind||schema_name||table_name||object_name||definition_hash from private.account_lifecycle_trigger_review
      union all select 'job'||jobname||schedule||command from cron.job
      union all select 'def'||to_jsonb(d)::text from (select key,value_kind,default_value,release_at::text,label,description from public.platform_setting_definitions) d
      union all select 'check'||pg_get_constraintdef(oid) from pg_constraint where conrelid='public.organization_job_runs'::regclass) s`);
    await week('2026-12-14');
    await db.query('savepoint used');
    await expect(db.query(inside(undo))).rejects.toMatchObject({ code: '55000' });
    await db.query('rollback to savepoint scenario');
    const before = await state();
    await db.query("set local statement_timeout = '10min'");
    await db.query(inside(undo));
    expect(await scalar("select to_regprocedure('public.get_weekly_checkin(text)') v")).toBeNull();
    expect(await scalar('select count(*)::int v from public.platform_setting_definitions where key=$1', [feature])).toBe(0);
    expect(await state()).not.toBe(before);
    await db.query(inside(migration));
    expect(await state()).toBe(before);
  }, 900000);
});
