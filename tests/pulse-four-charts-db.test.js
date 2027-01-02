// @vitest-environment node
// #13551: Steward coverage and Engagement score on a disposable database. The
// privacy proof reads the same ledger the score reads and checks, without the
// guard's help, that taking every shown meeting and survey away from a released
// score or part never leaves a group between one person and the floor.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const MIGRATION = 'supabase/migrations/20261221067139_pulse_coverage_score_mix_glance.sql';
const KINDS = { meeting_check_in: [10, 30], qa_contribution: [15, 25], poll_vote: [5, 10], survey_response: [3, 10], event_rsvp: [8, 15], authorized_contact: [5, 10] };
const NEW_KEYS = ['ready:steward-coverage', 'ready:engagement-score'];
const READS = ['get_pulse_steward_coverage', 'get_pulse_engagement_score'];

it('can rehearse the complete migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live('Steward coverage and Engagement score on a disposable database', () => {
  const org = randomUUID(), otherOrg = randomUUID(), chapter = `four-${org}`, sibling = `four-sibling-${org}`, abroad = `four-abroad-${otherOrg}`;
  const [admin, vp, coordinator, chapterVp, steward, member, foreigner] = Array.from({ length: 7 }, () => randomUUID());
  const people = Array.from({ length: 120 }, () => randomUUID());
  const sessions = new Map();
  let db, zone, monday, monthStart, reference = 0;

  async function fixture(sql, args = []) {
    await db.query('set local session_replication_role = replica');
    const result = await db.query(sql, args);
    await db.query('set local session_replication_role = origin');
    return result;
  }
  async function as(user, sql, args = [], aal = 'aal2') {
    await db.query('savepoint request');
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal, session_id: sessions.get(user) })]);
      await db.query('set local role authenticated');
      const { rows } = await db.query(sql, args);
      await db.query('reset role');
      await db.query('release savepoint request');
      return rows[0].v;
    } catch (error) {
      await db.query('rollback to savepoint request');
      await db.query('release savepoint request');
      if (error.code === '42501') return { denied: true };
      throw error;
    }
  }
  const read = (name, user = admin, hat = 'admin', at = chapter, aal = 'aal2') => as(user, `select public.${name}($1,$2) v`, [at, hat], aal);
  const score = (user, hat) => read('get_pulse_engagement_score', user, hat);
  const coverage = (user, hat) => read('get_pulse_steward_coverage', user, hat);
  const partOf = (answer, kind) => answer.parts?.find((part) => part.kind === kind)?.points;
  const value = async (sql, args = []) => (await db.query(sql, args)).rows[0].v;
  const day = (from, days) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  // Noon on a chapter calendar day, as an instant.
  const noon = (date) => value('select (($1::date + time \'12:00\') at time zone $2)::text v', [date, zone]);
  // Check-ins and RSVPs belong to a meeting on that date, unless they were given
  // in a live poll; `made` is the day the answer was recorded.
  async function meeting(date, { cancelled = false, endsAt = null } = {}) {
    const id = `four-${randomUUID()}`;
    await fixture("insert into public.member_events(id,chapter_id,title,location,summary,order_index,starts_at,ends_at,cancelled_at) values($1,$2,'Meeting','Hall','',$5,$3::timestamptz,$6::timestamptz,case when $4::boolean then now() end)", [id, chapter, await noon(date), cancelled, reference += 1, endsAt]);
    return id;
  }
  const TABLES = { meeting_check_in: 'member_event_checkins(event_id,user_id,checked_in_at)', event_rsvp: 'member_event_rsvps(event_id,user_id,status,updated_at)' };
  async function attend(event, kind, users, date, { ledger = true } = {}) {
    await fixture(`insert into public.${TABLES[kind]} select $1,u,${kind === 'event_rsvp' ? "'going'," : ''}$2::timestamptz from unnest($3::uuid[]) u`, [event, await noon(date), users]);
    if (ledger) await fixture(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1,u,$2,$6,private.engagement_source_key('event:'||$3),$4::timestamptz from unnest($5::uuid[]) u`, [org, chapter, event, await noon(date), users, kind]);
  }
  async function record(users, kind, date, { prefix = TABLES[kind] ? 'event' : 'item', times = 1, made = date } = {}) {
    if (prefix === 'event') {
      for (let n = 0; n < times; n += 1) await attend(await meeting(date), kind, users, made);
      return;
    }
    await fixture(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1,u,$2,$3,$4||':'||$8||n::text||case when $3 in ('qa_contribution','authorized_contact') then u::text else '' end,$5::timestamptz from unnest($6::uuid[]) u cross join generate_series(1,$7::int) n`,
    [org, chapter, kind, prefix, await noon(date), users, times, randomUUID()]);
  }
  const floor = (n) => fixture("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,'limits.analytics.anonymity_floor',$2::jsonb,$3) on conflict(organization_id,setting_key) do update set value=excluded.value", [org, JSON.stringify(n), admin]);
  const answers = async () => (await db.query('select * from private.pulse_answers where organization_id=$1 order by chart,measure,period', [org])).rows;
  // Turn this month's stored score answers into last month's, so the next read
  // works out a second month against them.
  const lastMonth = () => fixture("update private.pulse_answers set period=(period - interval '1 month')::date, starts_at=starts_at - interval '31 days', ends_at=ends_at - interval '31 days' where organization_id=$1 and chart='engagement-score'", [org]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'pulse-four-charts-proof' });
    await db.connect();
    await db.query('begin');
    await db.query("set local statement_timeout='60s'");
    const users = [admin, vp, coordinator, chapterVp, steward, member, foreigner, ...people];
    await db.query("insert into auth.users(id,email) select u,u::text||'@example.invalid' from unnest($1::uuid[]) u", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack chart proof'),($2::uuid,$2::text,'Tamarack isolated chart proof')", [org, otherOrg]);
    await fixture('insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$4,997911),($2,$2,$2,$4,997912),($3,$3,$3,$5,997913)', [chapter, sibling, abroad, org, otherOrg]);
    await fixture('update public.member_profiles set chapter_id=case when id=$2 then $4 else $3 end where id=any($1::uuid[])', [users, foreigner, chapter, abroad]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when u=$2 then $4::uuid else $3::uuid end,u,'active' from unnest($1::uuid[]) u on conflict do nothing", [users, foreigner, org, otherOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select u,case when u=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) u on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, foreigner, chapter, abroad]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2),($1,$3,'vp',$2),($1,$4,'coordinator',$2),($5,$6,'admin',$6)", [org, admin, vp, coordinator, otherOrg, foreigner]);
    await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'vp',$2)", [chapterVp, chapter]);
    await fixture("insert into public.casework_procedures(organization_id,chapter_id,case_type,name,created_by) values($1,null,null,'Grievance procedure',$2)", [org, admin]);
    for (const user of [admin, vp, coordinator, chapterVp, steward, member, foreigner]) {
      sessions.set(user, randomUUID());
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [sessions.get(user), user]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
    }
    zone = await value('select private.group_time_zone($1,$2) v', [org, chapter]);
    monday = await value("select date_trunc('week',private.local_day($1)::timestamp)::date::text v", [zone]);
    monthStart = await value("select (date_trunc('month',private.local_day($1)::timestamp) - interval '1 month')::date::text v", [zone]);
  }, 120000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('rollback to savepoint scenario'); await db.query('reset role'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('rolls back to the exact previous functions, with the tables gone, and applies again', async () => {
    const strip = (sql) => sql.replace(/^begin;\s*$/m, '').replace(/^commit;\s*$/m, '');
    const forward = strip(readFileSync(MIGRATION, 'utf8')), inverse = strip(readFileSync(MIGRATION.replace('/migrations/', '/rollback/'), 'utf8'));
    // Later files that build on this one come off first, newest first, and go back on last.
    const later = [
      '_analytics_membership_figure_and_directory_regional_rep_name.sql', // #15809: the website's average
    ].map((ending) => readdirSync('supabase/migrations').find((name) => name.endsWith(ending))).filter(Boolean);
    for (const name of later) await db.query(strip(readFileSync(`supabase/rollback/${name}`, 'utf8')));
    const pins = [...forward.matchAll(/\('([^']+)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]);
    expect(pins.length).toBeGreaterThanOrEqual(5);
    const digests = async () => value('select jsonb_object_agg(s, md5(prosrc)) v from unnest($1::text[]) s join pg_proc p on p.oid = s::regprocedure', [pins.map(([name]) => name)]);
    const installed = await digests();
    // It refuses, and changes nothing, once a later migration has replaced one of the functions it puts back.
    for (const name of ['private.pulse_layout_options(text,text)', 'public.get_organization_analytics_snapshot()', 'private.lock_case_graph_statement()', 'private.lock_case_graph_row_keys()']) {
      await db.query('savepoint later');
      const { definition } = (await db.query('select pg_get_functiondef($1::regprocedure) definition', [name])).rows[0];
      await db.query(definition.replace(/\nbegin\n/i, '\nbegin\n  -- a later migration\n'));
      const changed = await digests();
      expect(changed[name]).not.toBe(installed[name]);
      await db.query('savepoint undo');
      await expect(db.query(inverse)).rejects.toMatchObject({ code: '55000', message: `${name} is not the version 20261221067139 installed; undo the later migration that changed it first` });
      await db.query('rollback to savepoint undo');
      expect(await digests()).toEqual(changed);
      await db.query('rollback to savepoint later');
    }
    await db.query(inverse);
    const restored = await digests();
    expect(restored).toEqual(Object.fromEntries(pins));
    // The website's average goes back to tenths only together with the phone's score, which is gone below.
    expect(pins.map(([name]) => name)).toContain('public.get_organization_analytics_snapshot()');
    // It applies over the reviewed versions only.
    for (const name of ['public.get_organization_analytics_snapshot()', 'private.lock_case_graph_statement()']) {
      await db.query('savepoint other');
      const { definition } = (await db.query('select pg_get_functiondef($1::regprocedure) definition', [name])).rows[0];
      await db.query(definition.replace(/\$function\$\s*$/, () => '\n-- not reviewed\n$function$'));
      expect((await digests())[name]).not.toBe(restored[name]);
      await expect(db.query(forward)).rejects.toMatchObject({ code: '55000', message: `unreviewed predecessor: ${name}` });
      await db.query('rollback to savepoint other');
    }
    expect(await value("select count(*)::int v from pg_class where relname in ('pulse_answers','pulse_answer_keys')")).toBe(0);
    expect(await value("select count(*)::int v from pg_proc where proname ~ '^(pulse_answer|get_pulse_engagement|get_pulse_steward_coverage|pulse_(engagement_allowed|chapter_visible|coverage_allowed|outside_smallest))'")).toBe(0);
    await db.query(forward);
    expect(await digests()).toEqual(installed);
    for (const name of later.toReversed()) await db.query(strip(readFileSync(`supabase/migrations/${name}`, 'utf8')));
  });

  describe('who may open them', () => {
    it('offers each chart only to the hats its read admits, and refuses everyone else alike', async () => {
      const options = async (user, hat) => (await as(user, 'select public.get_pulse_layout($1,$2) v', [chapter, hat])).options;
      expect(await options(admin, 'admin')).toEqual(expect.arrayContaining(NEW_KEYS));
      expect(await options(vp, 'vp')).toEqual(expect.arrayContaining(NEW_KEYS));
      const coordinatorKeys = await options(coordinator, 'coordinator');
      expect(coordinatorKeys).toContain('ready:engagement-score');
      expect(coordinatorKeys).not.toContain('ready:steward-coverage');
      // A chapter-only officer runs the chapter's units but has no Analytics right.
      const officerKeys = await options(chapterVp, 'vp');
      expect(officerKeys).toContain('ready:steward-coverage');
      expect(officerKeys).not.toContain('ready:engagement-score');
      for (const key of NEW_KEYS) expect(await options(member, 'member')).not.toContain(key);
      for (const name of READS) {
        const denied = { denied: true };
        expect(await read(name, member, 'member')).toEqual(denied);
        expect(await read(name, member, 'admin')).toEqual(denied);
        expect(await read(name, admin, 'admin', sibling)).toEqual(denied);
        expect(await read(name, admin, 'admin', 'no-such-chapter')).toEqual(denied);
        expect(await read(name, foreigner, 'admin')).toEqual(denied);
        expect(await read(name, admin, 'steward')).toEqual(denied);
        expect(await read(name, admin, null)).toEqual(denied);
        expect(await read(name, admin, 'admin', chapter, 'aal1')).toEqual(denied);
        if (name !== 'get_pulse_steward_coverage') expect(await read(name, chapterVp, 'vp')).toEqual(denied);
        for (const role of ['anon', 'authenticated', 'service_role'])
          expect(await value(`select has_function_privilege($1,'public.${name}(text,text)','execute') v`, [role])).toBe(role === 'authenticated');
      }
    });

    it('does not offer the two charts that need another design', async () => {
      const { options } = await as(admin, "select public.get_pulse_layout($1,'admin') v", [chapter]);
      for (const key of ['ready:engagement-mix', 'ready:at-a-glance']) expect(options).not.toContain(key);
    });

    it('saves the new cards in the hat they belong to', async () => {
      const entries = NEW_KEYS.map((key, n) => ({ key, pinned: n === 0 }));
      await as(admin, "select public.save_pulse_layout($1,$2::jsonb,'admin') v", [chapter, JSON.stringify(entries)]);
      expect((await as(admin, "select public.get_pulse_layout($1,'admin') v", [chapter])).entries).toEqual(entries);
      expect(await as(coordinator, "select public.save_pulse_layout($1,$2::jsonb,'coordinator') v", [chapter, JSON.stringify([entries[0]])])).toEqual({ denied: true });
    });

    it('gives a role loss, a closed quarterly survey and a partial view no figures', async () => {
      await record(people.slice(0, 40), 'poll_vote', monthStart);
      expect((await score(vp, 'vp')).state).toBe('ready');
      await db.query('savepoint lost');
      await fixture("delete from public.organization_role_grants where user_id=$1", [vp]);
      expect(await score(vp, 'vp')).toEqual({ denied: true });
      await db.query('rollback to savepoint lost');
      const period = await value("select to_char(now() at time zone 'America/New_York','YYYY') || '-Q' || extract(quarter from now() at time zone 'America/New_York')::text v");
      await fixture("insert into public.organization_surveys(id,organization_id,title,status,cadence,period_key,created_by) values($1,$2,'Quarterly','open','quarterly',$3,$4)", [randomUUID(), org, period, admin]);
      for (const name of READS) expect(await read(name, vp, 'vp')).toEqual({ state: 'locked' });
    });

    it('says unavailable, never zero, while activity recording is switched off', async () => {
      await fixture("insert into public.organization_setting_values(organization_id,setting_key,value,updated_by) values($1,'features.analytics.engagement_event_producers','false'::jsonb,$2)", [org, admin]);
      expect(await score()).toEqual({ state: 'unavailable' });
      expect(await answers()).toEqual([]);
    });

    it('keeps its state private and its witnesses nameless', async () => {
      await record(people.slice(0, 30), 'poll_vote', monthStart);
      expect((await score()).state).toBe('ready');
      for (const role of ['anon', 'authenticated', 'service_role']) for (const table of ['pulse_answers', 'pulse_answer_keys'])
        expect(await value(`select has_table_privilege($1,'private.${table}','select,insert,update,delete') v`, [role])).toBe(false);
      const stored = JSON.stringify(await answers());
      for (const id of people.slice(0, 30)) expect(stored).not.toContain(id);
      const witnesses = (await answers()).find((row) => row.measure === 'poll_vote').witnesses;
      expect(witnesses).toHaveLength(30);
      expect(witnesses.every((w) => /^[0-9a-f]{16}:[0-9a-f]{16}$/.test(w))).toBe(true);
      const hashes = await value("select array_agg(left(encode(extensions.digest(u::text,'sha256'),'hex'),16)) v from unnest($1::uuid[]) u", [people.slice(0, 30)]);
      expect(witnesses.some((w) => hashes.includes(w.slice(0, 16)))).toBe(false);
    });
  });

  // The website's own number for the same people and records, read through the
  // website's own function.
  describe('Engagement score', () => {
    const websiteScore = async (counts) => {
      let total = 0;
      for (const kinds of counts) for (const [kind, n] of Object.entries(kinds)) total += Math.min(n / KINDS[kind][0], 1) * KINDS[kind][1];
      return total;
    };
    const roster = () => value("select count(*)::int v from public.member_chapter_memberships where chapter_id=$1 and status='active'", [chapter]);

    it('is the website Analytics formula over the 180 days that end with last month', async () => {
      const lastDay = await value("select (date_trunc('month',private.local_day($1)::timestamp)::date - 1)::text v", [zone]);
      const within = day(lastDay, -5);
      await record(people.slice(0, 60), 'meeting_check_in', within, { times: 4 });
      await record(people.slice(20, 80), 'poll_vote', within, { times: 7 });
      await record(people.slice(0, 50), 'event_rsvp', within, { times: 2 });
      await record(people.slice(0, 90), 'poll_vote', day(lastDay, -180)); // the day before the window opens
      const counts = people.map((_, i) => ({ ...(i < 60 && { meeting_check_in: 4 }), ...(i >= 20 && i < 80 && { poll_vote: 7 }), ...(i < 50 && { event_rsvp: 2 }) }));
      const members = await roster();
      // Whole points (#15725), each made from the tenth.
      const whole = (points) => Math.round(Math.round(points / members * 10) / 10);
      const expected = whole(await websiteScore(counts));
      const answer = await score();
      expect(answer).toMatchObject({ state: 'ready', chapterId: chapter, days: 180, lastDay, firstDay: day(lastDay, -179) });
      expect(answer.score).toBe(expected);
      expect(answer.parts.map((part) => part.most).reduce((a, b) => a + b)).toBe(100);
      expect(partOf(answer, 'meeting_check_in')).toBe(whole(60 * 0.4 * 30));
      // The website reads the live 180 days; with every record inside both windows the two agree.
      await fixture("delete from public.organization_engagement_events where occurred_at < $1::timestamptz", [await noon(day(lastDay, -150))]);
      const website = await as(admin, 'select public.get_organization_analytics_snapshot() v');
      expect(Number(website.series.find((row) => row.chapterId === chapter).engagementMean)).toBe(answer.score);
    });

    it('withholds a second month that one person could explain, and shows one the floor moved together', async () => {
      const within = day(monthStart, 3);
      await record(people.slice(0, 60), 'qa_contribution', within);
      const first = await score();
      expect(first.state).toBe('ready');
      await lastMonth();
      await db.query('savepoint months');
      // One person's ten check-ins do not move a whole point: the same number again tells nobody anything.
      await record([people[0]], 'meeting_check_in', within, { times: 10 });
      expect((await score()).score).toBe(first.score);
      await db.query('rollback to savepoint months');
      await record(people.slice(0, 5), 'meeting_check_in', within, { times: 10 });
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint months');
      await record(people.slice(0, 24), 'meeting_check_in', within, { times: 10 });
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint months');
      await record(people.slice(0, 25), 'meeting_check_in', within, { times: 10 });
      const second = await score();
      expect(second.state).toBe('ready');
      expect(second.score).toBeGreaterThan(first.score);
      await db.query('rollback to savepoint months');
      // Nothing changed: the same number again tells nobody anything.
      expect((await score()).score).toBe(first.score);
    });

    it('withholds a month whose average a few leavers moved', async () => {
      await record(people.slice(0, 80), 'meeting_check_in', day(monthStart, 3), { times: 10 });
      expect((await score()).state).toBe('ready');
      await lastMonth();
      await fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=any($1::uuid[]) and chapter_id=$2", [people.slice(100, 110), chapter]);
      expect(await score()).toEqual({ state: 'withheld' });
    });

    it('shows its six parts together or not at all', async () => {
      const within = day(monthStart, 3);
      await record(people.slice(0, 60), 'poll_vote', within);
      await record(people.slice(0, 60), 'authorized_contact', within);
      await db.query('savepoint parts');
      await record(people.slice(0, 24), 'qa_contribution', within);
      const answer = await score();
      expect(answer.state).toBe('ready');
      expect(answer.parts).toBeNull();
      expect(answer.score).toBeGreaterThan(0);
      await db.query('rollback to savepoint parts');
      await record(people.slice(0, 25), 'qa_contribution', within);
      expect((await score()).parts).toHaveLength(6);
    });

    it('withholds a score or part that a count for one month or week would reduce to one person', async () => {
      const within = day(monthStart, 3);
      await record(people.slice(0, 60), 'poll_vote', within);
      await db.query('savepoint outside');
      await record([people[70]], 'poll_vote', day(monthStart, -40));
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint outside');
      // Enough people were active in other ways and months; one alone voted earlier.
      await record(people.slice(0, 50), 'authorized_contact', day(monthStart, -40));
      await record([people[70]], 'poll_vote', day(monthStart, -40));
      const answer = await score();
      expect(answer.state).toBe('ready');
      expect(answer.parts).toBeNull();
    });

    // Counts elsewhere keep people who have left; the score does not.
    it('withholds what one person who left would show between the score and a count', async () => {
      const leave = (users) => fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=any($1::uuid[]) and chapter_id=$2", [users, chapter]);
      const within = day(monthStart, 3), before = day(monthStart, -40);
      await db.query('savepoint leaver');
      // Everyone voted in one month, and one of them has left.
      await record(people.slice(0, 41), 'poll_vote', within);
      await leave([people[40]]);
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint leaver');
      await record(people.slice(0, 65), 'poll_vote', within);
      await leave(people.slice(40, 65));
      expect((await score()).state).toBe('ready');
      await db.query('rollback to savepoint leaver');
      // People who left do not make up the floor outside a month.
      await record(people.slice(0, 60), 'poll_vote', within);
      await record(people.slice(60, 85), 'poll_vote', before);
      await leave(people.slice(61, 85));
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint leaver');
      // Spread over two months, the points do not tell one leaver's record.
      await record(people.slice(0, 30), 'qa_contribution', within);
      await record(people.slice(20, 51), 'qa_contribution', before);
      await leave([people[50]]);
      expect((await score()).state).toBe('ready');
    });

    // Fewer members, fewer records to one point.
    it('gives a chapter under 67 members no score, whatever its members did', async () => {
      const size = await roster();
      for (const date of [day(monthStart, 3), day(monthStart, -40)]) await record(people.slice(0, 40), 'survey_response', date, { prefix: 'survey' });
      for (const [members, state] of [[67, 'ready'], [66, 'withheld']]) {
        await db.query('savepoint size');
        await fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=any($1::uuid[]) and chapter_id=$2", [people.slice(people.length - (size - members)), chapter]);
        expect(await roster()).toBe(members);
        const answer = await score();
        expect(answer.state).toBe(state);
        if (state === 'withheld') expect((await answers()).filter((row) => row.chart === 'engagement-score' && row.state === 'ready')).toEqual([]);
        await db.query('rollback to savepoint size');
      }
    });

    // The score keeps a cancelled meeting's check-ins, the counts do not; the
    // counts keep whole months, the score begins on a day.
    it('withholds what one record would show that only the score or only a count holds', async () => {
      const held = day(monthStart, 9);
      await db.query('savepoint alone');
      await record(people.slice(0, 60), 'meeting_check_in', held);
      await db.query('savepoint month');
      expect((await score()).state).toBe('ready');
      await db.query('rollback to savepoint month');
      await attend(await meeting(held, { cancelled: true }), 'meeting_check_in', [people[60]], held);
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint month');
      // An answer to a coming meeting is in the score and in no count yet.
      await attend(await meeting(day(monday, 14)), 'event_rsvp', [people[60]], held);
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint alone');
      // One answer given before the 180 days, for a meeting inside them.
      const firstDay = await value("select (date_trunc('month',private.local_day($1)::timestamp)::date - 180)::text v", [zone]);
      const early = await meeting(day(firstDay, 3));
      await attend(early, 'event_rsvp', people.slice(0, 60), day(firstDay, 1));
      await db.query('savepoint opening');
      expect((await score()).state).toBe('ready');
      await db.query('rollback to savepoint opening');
      await attend(early, 'event_rsvp', [people[60]], day(firstDay, -2));
      expect(await score()).toEqual({ state: 'withheld' });
    });

    it('needs the floor of active people, not only of members', async () => {
      await record(people.slice(0, 24), 'poll_vote', day(monthStart, 3));
      expect(await score()).toEqual({ state: 'withheld' });
    });

    it('says when nobody took part, and stores one answer per month', async () => {
      expect(await score()).toEqual({ state: 'no_eligible_records' });
      await record(people.slice(0, 60), 'poll_vote', day(monthStart, 3));
      expect(await score()).toEqual({ state: 'no_eligible_records' });
    });

    it('gives one score for a month to every reader, whatever happens afterwards, and hides it when the floor rises', async () => {
      await record(people.slice(0, 40), 'poll_vote', monthStart);
      const first = await score();
      expect(first.state).toBe('ready');
      await record(people.slice(0, 30), 'qa_contribution', monthStart, { times: 5 });
      expect(await score(vp, 'vp')).toEqual(first);
      expect(await score(coordinator, 'coordinator')).toEqual(first);
      await floor(41);
      expect(await score()).toEqual({ state: 'withheld' });
      await floor(25);
      expect(await score()).toEqual(first);
    });
  });

  // Meeting turnout, the calendar, survey reports and results count a meeting,
  // survey, ballot or poll exactly, once it has the floor of people.
  describe('the score less every shown meeting and survey', () => {

    const met = (n) => day(monthStart, 3 - 30 * n); // one meeting a month, back in time
    const leave = (users) => fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=any($1::uuid[]) and chapter_id=$2", [users, chapter]);
    const attended = async (groups) => { for (const [n, users] of groups.entries()) await record(users, 'meeting_check_in', met(n)); };

    it('withholds what a small meeting would leave over, and nothing when nobody is left over', async () => {
      const shown = [people.slice(0, 60), people.slice(20, 80), people.slice(0, 80)];
      for (const [size, state] of [[0, 'ready'], [1, 'withheld'], [24, 'withheld'], [25, 'ready']]) {
        await db.query('savepoint size');
        await attended([...shown, ...(size ? [people.slice(5, 5 + size)] : [])]);
        const answer = await score();
        expect(answer.state, `${size} at the last meeting`).toBe(state);
        if (state === 'ready') expect(partOf(answer, 'meeting_check_in')).toBeGreaterThan(0);
        await db.query('rollback to savepoint size');
      }
    });

    it.each(['survey_response', 'poll_vote'])('treats a small %s item the same way', async (kind) => {
      const shown = [people.slice(0, 60), people.slice(20, 80)];
      for (const [size, state] of [[0, 'ready'], [1, 'withheld'], [24, 'withheld'], [25, 'ready']]) {
        await db.query('savepoint size');
        for (const [n, users] of [...shown, ...(size ? [people.slice(5, 5 + size)] : [])].entries()) await record(users, kind, met(n));
        expect((await score()).state, `${size} in the last one`).toBe(state);
        await db.query('rollback to savepoint size');
      }
    });

    it('hides only the parts when other activity hides the small meeting in the score', async () => {
      await attended([people.slice(0, 60), people.slice(20, 80), [people[5]]]);
      for (const date of [met(0), met(1)]) await record(people.slice(0, 50), 'authorized_contact', date);
      const answer = await score();
      expect(answer.state).toBe('ready');
      expect(answer.parts).toBeNull();
    });

    it('hides the parts when the hidden meetings can only all have the same size', async () => {
      const shown = [people.slice(0, 60), people.slice(20, 80)];
      for (const [hidden, hide] of [[[24, 24], true], [[24, 23], false]]) {
        await db.query('savepoint sizes');
        await attended([...shown, people.slice(0, hidden[0]), people.slice(40, 40 + hidden[1])]);
        const answer = await score();
        expect(answer.state).toBe('ready');
        expect(answer.parts === null, String(hidden)).toBe(hide);
        await db.query('rollback to savepoint sizes');
      }
    });

    it('withholds what one person over the limit, or only people who left, would show', async () => {
      await db.query('savepoint limited');
      // Ten check-ins are counted for a person at most. One came eleven times.
      for (let n = 0; n < 10; n += 1) await record(people.slice(0, 60), 'meeting_check_in', met(n % 4));
      await db.query('savepoint eleventh');
      expect((await score()).state).toBe('ready');
      await db.query('rollback to savepoint eleventh');
      await record(people.slice(59, 119), 'meeting_check_in', met(1));
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint limited');
      await attended([people.slice(0, 60), people.slice(20, 80), people.slice(100, 103)]);
      await leave(people.slice(100, 103));
      expect(await score()).toEqual({ state: 'withheld' });
      await db.query('rollback to savepoint limited');
      // A cancelled meeting is counted nowhere else, so its thirty people hide the ten of a small one.
      await attended([people.slice(0, 60), people.slice(20, 80), people.slice(0, 10)]);
      await attend(await meeting(met(0), { cancelled: true }), 'meeting_check_in', people.slice(0, 30), met(0));
      expect((await score()).state).toBe('ready');
    });

    // Whatever is released, check it against the plain records.
    it('holds for random meetings, leavers and other activity', async () => {
      let seed = 13551, scores = 0, parts = 0, hiddenParts = 0, withheld = 0;
      const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      for (let round = 0; round < 24; round += 1) {
        await db.query('savepoint round');
        for (const kind of ['meeting_check_in', 'event_rsvp']) for (let n = 0; n < 4; n += 1) {
          if (random() < 0.25) continue;
          const small = random() < 0.12, size = small ? 1 + Math.floor(random() * 26) : 30 + Math.floor(random() * 50), from = Math.floor(random() * (118 - size));
          await attend(await meeting(met(n)), kind, people.slice(from, from + size), day(met(n), kind === 'event_rsvp' ? -Math.floor(random() * 4) : 0));
        }
        for (let n = 0; n < 3; n += 1) if (random() < 0.4) await record(people.slice(0, random() < 0.2 ? 1 + Math.floor(random() * 24) : 60), 'survey_response', met(n));
        if (random() < 0.6) await record(people.slice(0, 1 + Math.floor(random() * 90)), 'qa_contribution', met(Math.floor(random() * 4)));
        if (random() < 0.5) await leave(people.slice(0, Math.floor(random() * 30)));
        const answer = await score();
        const { rows } = await db.query(`select e.user_id p, e.event_type kind, e.source_id r, exists (select 1 from public.member_chapter_memberships c where c.user_id=e.user_id and c.chapter_id=e.chapter_id and c.status='active') member
          from public.organization_engagement_events e where e.organization_id=$1`, [org]);
        const size = new Map();
        for (const row of rows) { const key = `${row.kind}|${row.r}`; size.set(key, (size.get(key) ?? new Set()).add(row.p)); }
        const shown = (row) => row.kind !== 'qa_contribution' && (size.get(`${row.kind}|${row.r}`)?.size ?? 0) >= 25;
        const check = (list, name, whole = false) => {
          const over = new Set(list.filter((row) => row.member && !shown(row)).map((row) => row.p)).size;
          expect(over === 0 || over >= 25, `${name}, round ${round}: ${over} left over`).toBe(true);
          if (over === 0 && whole) { const left = new Set(list.filter((row) => !row.member && shown(row)).map((row) => row.p)).size; expect(left === 0 || left >= 25, `${name}, round ${round}: ${left} left`).toBe(true); }
        };
        if (answer.state === 'ready') {
          scores += 1; check(rows, 'score', true);
          if (answer.parts) { parts += 1; for (const kind of ['meeting_check_in', 'event_rsvp', 'survey_response', 'qa_contribution']) check(rows.filter((row) => row.kind === kind), kind); } else hiddenParts += 1;
        } else withheld += 1;
        await db.query('rollback to savepoint round');
      }
      // The property is not vacuous.
      for (const count of [scores, parts, hiddenParts, withheld]) expect(count, JSON.stringify({ scores, parts, hiddenParts, withheld })).toBeGreaterThan(1);
    }, 120000);
  });

  describe('Steward coverage', () => {
    const [north, south, annex, team] = Array.from({ length: 4 }, () => randomUUID());
    const place = (site, users) => fixture('insert into private.chapter_unit_members(unit_id,chapter_id,user_id) select $1,$2,u from unnest($3::uuid[]) u', [site, chapter, users]);
    const assign = async (site, users, legacy = false) => {
      await fixture("insert into public.member_role_chapters(user_id,role,chapter_id) select u,'steward',$2 from unnest($1::uuid[]) u on conflict do nothing", [users, chapter]);
      await fixture("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,legacy_chapter_coverage) select u,$2,'steward',$3,$4 from unnest($1::uuid[]) u", [users, chapter, site, legacy]);
    };
    beforeEach(async () => {
      await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$5,$6,'North shop','worksite'),($2,$5,$6,'South yard','worksite'),($3,$5,$6,'Annex','worksite'),($4,$5,$6,'Night team','unit')", [north, south, annex, team, org, chapter]);
      await place(north, people.slice(0, 60));
      await place(south, people.slice(60, 85));
      await place(annex, people.slice(85, 109)); // 24 members
    });

    it('lists only worksites with the floor of members, and hides a small number of stewards', async () => {
      await assign(north, [people[0]]);
      await assign(annex, [people[90]]);
      await assign(team, [people[1]]);
      const answer = await coverage();
      expect(answer).toEqual({ state: 'ready', chapterId: chapter, covered: 1, total: 2, rows: [
        { worksite: 'North shop', covered: true }, { worksite: 'South yard', covered: false, stewards: 0 }] });
      expect(JSON.stringify(answer)).not.toContain('Annex');
      expect(await coverage(vp, 'vp')).toEqual(answer);
      expect(await coverage(chapterVp, 'vp')).toEqual(answer);
    });

    it('counts live, explicit assignments only, once per person', async () => {
      await assign(north, [people[2]], true); // carry-over coverage of the whole chapter
      expect((await coverage()).covered).toBe(0);
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$3)", [org, people[3], admin]);
      await fixture('insert into private.organization_steward_unit_assignments(organization_id,user_id,chapter_id,unit_id) values($1,$2,$3,$4)', [org, people[3], chapter, south]);
      expect(await coverage()).toMatchObject({ covered: 1, total: 2 });
      await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [people[3]]);
      expect(await coverage()).toMatchObject({ covered: 0 });
      await assign(north, [people[4]]);
      expect(await coverage()).toMatchObject({ covered: 1 });
      await fixture("delete from public.member_role_chapters where user_id=$1 and role='steward'", [people[4]]);
      expect(await coverage()).toMatchObject({ covered: 0 });
    });

    it('moves its headline only by whole worksites of at least the floor', async () => {
      await fixture('delete from private.chapter_unit_members where user_id=$1', [people[60]]);
      const answer = await coverage();
      expect(answer).toMatchObject({ total: 1, rows: [{ worksite: 'North shop', covered: false, stewards: 0 }] });
    });

    it('shows a number of stewards only when every group behind it is safe, and not after one person changes', async () => {
      // 25 of the 60 North members are its stewards; nobody else is a steward.
      await fixture('delete from private.chapter_units where id=$1', [annex]);
      await assign(north, people.slice(0, 25));
      const answer = await coverage();
      const spare = 120 + 6 - 85;
      expect(spare).toBeGreaterThanOrEqual(25);
      expect(answer.rows).toEqual([{ worksite: 'North shop', covered: true, stewards: 25 }, { worksite: 'South yard', covered: false, stewards: 0 }]);
      await assign(north, [people[26]]);
      const changed = await coverage();
      expect(changed.rows[0]).toEqual({ worksite: 'North shop', covered: true });
      expect(changed).toMatchObject({ covered: 1, total: 2 });
    });

    it('counts an acting steward of the worksite while the term runs', async () => {
      const source = await value("select pg_get_viewdef('private.effective_chapter_scopes'::regclass) v");
      expect(source).toContain('active_acting_officers');
      expect(readFileSync(MIGRATION, 'utf8')).toContain('from private.effective_chapter_scopes s');
    });

    it('tells no registered worksite from only small ones', async () => {
      await fixture('delete from private.chapter_unit_members where unit_id=any($1::uuid[])', [[north, south]]);
      expect(await coverage()).toEqual({ state: 'withheld' });
      await fixture("delete from private.chapter_units where chapter_id=$1 and kind='worksite'", [chapter]);
      expect(await coverage()).toEqual({ state: 'no_eligible_records' });
    });

    it('gives a reader who cannot see the whole chapter nothing', async () => {
      await assign(north, [people[0]]);
      await fixture('update public.member_profiles set chapter_id=$1 where id=$2', [sibling, people[70]]);
      expect(await coverage()).toMatchObject({ state: 'ready' });
      expect(await coverage(chapterVp, 'vp')).toEqual({ state: 'withheld' });
    });
  });
});
