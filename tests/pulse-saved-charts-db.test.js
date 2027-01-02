// @vitest-environment node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const base = { version: 1, measure: 'published_actions', breakdown: 'month', period: '12m', form: 'bars' };
const includesCount = (value) => expect.arrayContaining([expect.objectContaining({ value })]);
function createKey(time = Date.now()) {
  const millis = time.toString(16).padStart(12, '0');
  return `${millis.slice(0, 8)}-${millis.slice(8)}-7${randomUUID().slice(15)}`;
}
live('portable Pulse charts on an owned disposable database', () => {
  let db, org, otherOrg, chapter, otherChapter, admin, member, peer, foreign, action, unit, localPeople;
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
      if (error.code === '42703') throw error;
      return { code: error.code, message: error.message };
    }
  }
  const preview = (user, spec = base, hat = 'member') => as(user, 'select public.preview_pulse_chart($1,$2) v', [spec, hat]);
  const save = (user, spec = base, scope = 'personal', hat = 'member', id = null, pinned = false, home = false) => as(user,
    'select public.save_pulse_chart($1,$2,$3,$4,$5,$6,$7) v', [id, 'Recorded sign-ups', spec, scope, pinned, home, hat]);
  const create = (user, key, title = 'Recorded sign-ups', aal = 'aal2') => as(user,
    "select public.save_pulse_chart(null,$1,$2,'personal',false,false,'member',$3) v", [title, base, key], aal);
  const read = (user, id, hat = 'member', picture = false) => as(user, 'select public.read_pulse_chart($1,$2,$3) v', [id, hat, picture]);
  const archived = (user, hat = 'member', before = null, aal = 'aal2') => as(user,
    'select public.list_archived_pulse_charts($1,$2,$3) v', [hat, before?.archivedAt ?? null, before?.id ?? null], aal);
  const restore = (user, id, hat = 'member', aal = 'aal2') => as(user,
    'select public.restore_pulse_chart($1,$2) v', [id, hat], aal);
  // The saved-chart report buckets participation in New York time.
  const moveParticipantToPriorMonth = (clock = null) => fixture(`
    update public.digital_action_participants
    set joined_at = (date_trunc('month', coalesce($3::timestamptz, now()) at time zone 'America/New_York')
      - interval '1 day') at time zone 'America/New_York'
    where action_id = $1 and user_id = $2
    returning to_char(joined_at at time zone 'America/New_York', 'YYYY-MM') as month
  `, [action, member, clock]);
  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: 'pulse-saved-charts-rollback-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '15s'");
    org = randomUUID(); otherOrg = randomUUID(); chapter = `pulse-${org}`; otherChapter = `pulse-${otherOrg}`;
    const users = Array.from({ length: 28 }, () => randomUUID());
    [admin, member, peer, foreign] = users; localPeople = users.filter((id) => id !== foreign); action = randomUUID(); unit = randomUUID();
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$3,'Tamarack chart proof'),($2,$4,'Tamarack isolated chart proof')", [org, otherOrg, `pulse-${org}`, `pulse-${otherOrg}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Chart proof',$1,180001,$3),($2,'Isolated',$2,180002,$4)", [chapter, otherChapter, org, otherOrg]);
    await db.query('update public.member_profiles set chapter_id = case when id = $2 then $4 else $3 end where id = any($1::uuid[])', [users, foreign, chapter, otherChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=$2 then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, foreign, org, otherOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,case when id=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, foreign, chapter, otherChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [org, admin]);
    for (const user of [admin, member, peer, foreign]) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    }
    await fixture("insert into public.digital_actions(id,organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by) values($1,$2,$3,'petition','Recorded action','Recorded action proof','published',now(),$4,$4)", [action, org, chapter, admin]);
    await fixture("insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind,joined_at) select $1,$2,id,'signature',now() from unnest($3::uuid[]) id", [org, action, users.filter((id) => id !== foreign)]);
    await fixture("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'North')", [unit, org, chapter]);
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  async function weeklyActivity(user = member, id = chapter, hat = 'member', aal = 'aal2') {
    const result = await as(user, 'select public.get_pulse_weekly_activity($1,$2) v', [id, hat], aal);
    if (result.code && result.code !== '42501') throw new Error(`${result.code} ${result.message}`);
    return result;
  }
  async function activityThread(visibility = 'chapter', kind = 'topic') {
    const space = randomUUID(), thread = randomUUID();
    await fixture('insert into public.chapter_spaces(id,chapter_id,name,visibility,created_by) values($1,$2,$3,$4,$5)',
      [space, chapter, `Channel ${space}`, visibility, admin]);
    await fixture("insert into public.chapter_threads(id,space_id,chapter_id,title,kind,created_by) values($1,$2,$3,'Discussion',$4,$5)",
      [thread, space, chapter, kind, admin]);
    return thread;
  }
  async function activityPosts(thread, people, hours = [9], parent = null) {
    const result = await fixture(`insert into public.chapter_thread_posts(thread_id,chapter_id,author_id,body,created_at,parent_post_id)
      select $1,$2,actor,'Fictional post', (date_trunc('week',private.local_day(z.zone)::timestamp) - interval '7 days'
        + make_interval(hours => hour)) at time zone z.zone,$6
      from unnest($3::uuid[]) actor cross join unnest($4::int[]) hour
      cross join lateral (select private.group_time_zone($5,$2) zone) z returning id,created_at`,
    [thread, chapter, people, hours, org, parent]);
    return result.rows;
  }

  it('offers Weekly activity only in a readable chapter and persists a member pin', async () => {
    const key = 'ready:weekly-activity', layout = () => as(member, "select public.get_pulse_layout($1,'member') v", [chapter]);
    await activityThread('private');
    await activityThread('staff');
    expect((await layout()).value.options).not.toContain(key);
    expect((await weeklyActivity()).code).toBe('42501');
    await activityThread();
    expect((await layout()).value.options).toContain(key);
    const entries = [{ key, pinned: true }];
    expect((await as(member, "select public.save_pulse_layout($1,$2,'member') v", [chapter, JSON.stringify(entries)])).code).toBe('');
    expect((await layout()).value.entries).toEqual(entries);
    expect((await weeklyActivity()).value).toEqual({ state: 'no_eligible_records' });
    expect((await weeklyActivity(member, otherChapter)).code).toBe('42501');
    expect((await weeklyActivity(member, chapter, 'admin')).code).toBe('42501');
    expect((await weeklyActivity(member, chapter, 'member', 'aal1')).code).toBe('42501');
  });

  it('counts only retained posts, replies and reactions in readable non-case channels after the floor passes', async () => {
    const topic = await activityThread();
    const [parent] = await activityPosts(topic, [admin], [-1]);
    const cohort = localPeople.slice(0, 25);
    // Each person contributes one reply and one reaction. The old parent itself is outside the week.
    const add = async (people) => {
      const [reply] = await activityPosts(topic, people, [9], parent.id);
      await fixture(`insert into public.member_message_reactions(actor_id,source_kind,channel_post_id,reaction,created_at)
        select actor,'channel',$1,'like',$2 from unnest($3::uuid[]) actor`, [parent.id, reply.created_at, people]);
    };
    await add(cohort.slice(0, 24));
    await activityPosts(await activityThread('private'), cohort);
    await activityPosts(await activityThread('staff'), cohort);
    await activityPosts(await activityThread('chapter', 'case'), cohort);
    await activityPosts(topic, cohort, [168]);
    expect((await weeklyActivity()).value).toEqual({ state: 'withheld' });
    await add(cohort.slice(24));
    const released = (await weeklyActivity()).value;
    expect(released).toMatchObject({ state: 'ready', chapterId: chapter, granularity: 'hour' });
    expect(released.days.flatMap(({ hours }) => hours).filter(Boolean)).toEqual([50]);
    expect(released.days[0].hours[9]).toBe(50);
    expect(JSON.stringify(released)).not.toContain(parent.id);
    await activityPosts(topic, [admin]);
    expect((await weeklyActivity()).value).toEqual({ state: 'withheld' });
  });

  it.each([[9, 10, 'day'], [9, 33, 'week']])('coarsens unsafe hours %s and %s to %s', async (a, b, granularity) => {
    const topic = await activityThread(), cohort = localPeople.slice(0, 25);
    await activityPosts(topic, cohort.slice(0, 12), [a]);
    await activityPosts(topic, cohort.slice(12), [b]);
    const release = (await weeklyActivity()).value;
    expect(release).toMatchObject({ state: 'ready', granularity });
    if (granularity === 'day') {
      expect(release.days.map(({ count }) => count)).toEqual([25, 0, 0, 0, 0, 0, 0]);
      expect(release.days[0]).not.toHaveProperty('hours');
    } else {
      expect(release.total).toBe(25);
      expect(release).not.toHaveProperty('days');
    }
  });

  const memberActions = (user = admin, id = chapter, hat = 'admin', aal = 'aal2') =>
    as(user, 'select public.get_pulse_member_actions($1,$2) v', [id, hat], aal);
  const memberActionKey = 'ready:member-actions';
  const moveSignupsToCompletedMonth = (people, months = 1) => fixture(`
    update public.digital_action_participants
    set joined_at = private.local_day_start(private.group_time_zone($3,$4),
      (date_trunc('month',private.local_day(private.group_time_zone($3,$4))::timestamp) - make_interval(months => $5))::date)
    where action_id=$1 and user_id=any($2::uuid[])
    returning joined_at
  `, [action, people, org, chapter, months]);
  async function enableHonoluluReporting() {
    await fixture("update public.platform_setting_definitions set release_at=null where key='features.governance.group_time_zones'");
    await fixture(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values($1,'features.governance.group_time_zones','true'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [org]);
    await fixture("update public.chapters set time_zone='Pacific/Honolulu' where id=$1", [chapter]);
  }
  it('keeps empty completed months empty on repeat reads without freezing dates', async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await memberActions()).toMatchObject({ code: '', value: { state: 'no_eligible_records' } });
    }
    expect((await db.query(
      'select count(*)::int v from private.pulse_member_action_months where organization_id=$1 and chapter_id=$2', [org, chapter],
    )).rows[0].v).toBe(0);
  });

  it('does not release figures under a reporting calendar incompatible with the existing chart', async () => {
    await enableHonoluluReporting();
    await moveSignupsToCompletedMonth(localPeople, 2);
    expect(await memberActions()).toEqual({ code: '', value: { state: 'calendar_unavailable' } });
  });

  it('offers and persists the monthly option only with the matching leadership hat and chapter', async () => {
    const enabled = await as(admin, "select public.get_pulse_layout($1,'admin') v", [chapter]);
    expect(enabled.value.options).toContain(memberActionKey);
    const memberLayout = await as(member, "select public.get_pulse_layout($1,'member') v", [chapter]);
    expect(memberLayout.value.options).not.toContain(memberActionKey);
    const entries = [{ key: memberActionKey, pinned: true }];
    expect((await as(admin, "select public.save_pulse_layout($1,$2,'admin') v", [chapter, JSON.stringify(entries)])).code).toBe('');
    expect((await as(admin, "select public.get_pulse_layout($1,'admin') v", [chapter])).value.entries).toEqual(entries);
    expect((await memberActions(member)).code).toBe('42501');
    expect((await memberActions(admin, chapter, 'member')).code).toBe('42501');
    expect((await memberActions(admin, otherChapter)).code).toBe('42501');
    expect((await memberActions(admin, chapter, 'admin', 'aal1')).code).toBe('42501');
  });

  it('withholds one under the organization floor and releases exactly at the floor', async () => {
    // The other three sign-ups are in the incomplete month and must not count.
    await moveSignupsToCompletedMonth(localPeople.slice(0, 24));
    expect(await memberActions()).toMatchObject({ code: '', value: { state: 'withheld' } });
    await moveSignupsToCompletedMonth(localPeople.slice(24, 25));
    const released = await memberActions();
    expect(released).toMatchObject({ code: '', value: { state: 'ready', chapterId: chapter, rows: includesCount(25) } });
    expect(released.value.rows).toHaveLength(12);
    expect(released.value.rows.filter((row) => row.value !== 0)).toEqual([expect.objectContaining({ value: 25 })]);
    expect(JSON.stringify(released.value)).not.toContain(action);
    expect(JSON.stringify(released.value)).not.toContain(admin);
    // One person's additional sign-up would identify a change since release.
    const extra = randomUUID();
    await fixture(`insert into public.digital_actions(id,organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by)
      values($1,$2,$3,'rally','Extra action','Test action summary','closed',now(),$4,$4)`, [extra, org, chapter, admin]);
    await fixture(`insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind,joined_at)
      select organization_id,$2,user_id,'attendee',joined_at from public.digital_action_participants where action_id=$1 and user_id=$3`, [action, extra, admin]);
    expect(await memberActions()).toMatchObject({ code: '', value: { state: 'withheld' } });
    await fixture("update public.digital_actions set status='cancelled' where id=$1", [extra]);
    expect((await memberActions()).value).toEqual(released.value);
  });

  it('preserves already published month bounds when a chapter changes its time zone', async () => {
    await moveSignupsToCompletedMonth(localPeople, 2);
    const released = await memberActions();
    expect(released).toMatchObject({ code: '', value: { state: 'ready', rows: includesCount(localPeople.length) } });
    const bounds = async () => (await db.query(
      'select month,starts_at,ends_at from private.pulse_member_action_months where organization_id=$1 and chapter_id=$2 order by month', [org, chapter],
    )).rows;
    const before = await bounds();
    expect(before).toHaveLength(12);
    await enableHonoluluReporting();
    expect((await db.query('select private.group_time_zone($1,$2) v', [org, chapter])).rows[0].v).toBe('Pacific/Honolulu');
    const second = await memberActions();
    const publishedMonth = released.value.rows.find((row) => row.value > 0);
    expect(second.value.rows).toContainEqual(publishedMonth);
    expect(await bounds()).toEqual(expect.arrayContaining(before));
  });

  it('previews recorded aggregates and personal sign-ups without invented values', async () => {
    expect(await preview(member)).toMatchObject({ code: '', value: { withheld: false, rows: includesCount(27), privacyFloor: 25, person: false } });
    expect(await preview(member, { ...base, measure: 'my_actions' })).toMatchObject({ code: '', value: { person: true, rows: includesCount(1) } });
    for (const months of [3, 6, 12]) {
      const result = await preview(member, { ...base, period: `${months}m` });
      expect(result.code, result.message).toBe(''); expect(result.value.rows).toHaveLength(months);
      expect(result.value.rows.filter((row) => row.value !== 0)).toEqual([expect.objectContaining({ value: 27 })]);
    }
  });
  it.each([
    ['11:30 p.m. Eastern', '2026-12-01T04:30:00Z'],
    ['noon Eastern', '2026-11-30T17:00:00Z'],
  ])('moves a month-end participant into the prior chart month at %s', async (_label, clock) => {
    await db.query("set local time zone 'UTC'");
    expect((await moveParticipantToPriorMonth(clock)).rows).toEqual([{ month: '2026-10' }]);
  });
  it('names the Eastern month while the group keeps that clock, and the group\'s clock once it has another (#9446)', async () => {
    const sentence = async () => (await preview(member, { ...base, measure: 'my_actions' })).value.countedFrom;
    const eastern = 'Your recorded collective-action sign-ups, grouped by Eastern calendar month. Other people and product analytics are excluded.';
    expect(await sentence()).toBe(eastern);
    await fixture("update public.organizations set time_zone = 'Asia/Tokyo' where id = $1", [org]);
    // Held: every group still reads New York's clock.
    expect(await sentence()).toBe(eastern);
    await fixture("update public.platform_setting_definitions set release_at = null where key = 'features.governance.group_time_zones'");
    // The figures take the new clock when the running week ends, and the sentence with them.
    await fixture("select private.record_report_clocks(now())");
    expect(await sentence()).toBe(eastern);
    await fixture("delete from private.report_clock_changes where organization_id = $1", [org]);
    await fixture("select private.record_report_clocks(now() - interval '15 days')");
    expect(await sentence()).toBe("Your recorded collective-action sign-ups, grouped by calendar month on your group's clock. Other people and product analytics are excluded.");
  });
  it('withholds every view when any canonical cell falls below the floor, before filters', async () => {
    await moveParticipantToPriorMonth();
    for (const period of ['3m', '6m', '12m']) expect(await preview(peer, { ...base, period })).toMatchObject({ code: '', value: { withheld: true, rows: [] } });
    expect(await preview(admin, { ...base, unitID: unit }, 'admin')).toMatchObject({ code: '', value: { withheld: true, rows: [] } });
  });
  it('stores one neutral spec, edits it, and scopes personal/chapter/organization reads', async () => {
    const personal = await save(member); expect(personal.code, personal.message).toBe('');
    expect((await read(peer, personal.value)).code).toBe('42501');
    const shared = await save(member, base, 'chapter', 'member', personal.value, true, true); expect(shared.code, shared.message).toBe('');
    expect(await read(peer, personal.value)).toMatchObject({ code: '', value: { scope: 'chapter', pinned: true, home: true, owned: false } });
    expect((await read(foreign, personal.value)).code).toBe('42501');
    const staff = await save(admin, base, 'organization', 'admin'); expect(staff.code, staff.message).toBe('');
    expect((await read(member, staff.value)).code).toBe('42501');
    expect(await read(admin, staff.value, 'admin')).toMatchObject({ code: '', value: { scope: 'organization' } });
    expect((await save(member, base, 'organization')).code).toBe('42501');
    expect((await save(peer, base, 'chapter', 'member', personal.value)).code).toBe('42501');
  });
  it('opens an organization chart for the roles that read Pulse for an organization, and for no other role', async () => {
    const shared = (await save(admin, base, 'organization', 'admin')).value;
    const give = async (role) => {
      await fixture('insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)', [peer, role, chapter]);
      await fixture('insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)', [peer, role, chapter]);
    };
    const allowed = () => as(peer, 'select private.pulse_chart_readable($1,$2,$3,$4) v', [admin, org, chapter, 'organization']);
    await give('organizer');
    expect(await allowed()).toMatchObject({ code: '', value: false });
    expect((await read(peer, shared)).code).toBe('42501');
    await give('coordinator');
    expect(await allowed()).toMatchObject({ code: '', value: true });
    expect(await read(peer, shared, 'coordinator')).toMatchObject({ code: '', value: { scope: 'organization' } });
  });
  it('returns the original chart on create retry, including after an edit, and allows a fresh identical draft', async () => {
    const key = createKey();
    const original = await create(member, key);
    expect(original.code, original.message).toBe('');
    expect(await create(member, key)).toEqual(original);
    expect(await as(member, "select public.list_pulse_charts('member') v")).toMatchObject({
      code: '', value: [expect.objectContaining({ id: original.value })],
    });
    expect(await create(member, key, 'Changed draft')).toMatchObject({ code: '22023' });
    expect(await read(member, original.value)).toMatchObject({ value: { title: 'Recorded sign-ups' } });
    expect(await save(member, base, 'chapter', 'member', original.value, true)).toEqual(original);
    expect(await create(member, key)).toEqual(original);
    expect(await read(member, original.value)).toMatchObject({ value: { pinned: true, scope: 'chapter' } });

    const later = await create(member, createKey());
    expect(later.code, later.message).toBe('');
    expect(later.value).not.toBe(original.value);
    expect(await read(member, later.value)).toMatchObject({ value: { title: 'Recorded sign-ups', scope: 'personal' } });
    const otherOwner = await create(peer, key);
    expect(otherOwner.code, otherOwner.message).toBe('');
    expect(otherOwner.value).not.toBe(original.value);
    expect(await create(member, key, 'Recorded sign-ups', 'aal1')).toMatchObject({ code: '42501' });

    expect(await as(member, 'select public.remove_pulse_chart($1,false) v', [original.value])).toMatchObject({ code: '' });
    expect(await create(member, key)).toMatchObject({ code: '42501', message: 'chart unavailable' });
  });
  it('keeps the seven-argument create behavior and rejects a delayed keyed retry after chart cleanup', async () => {
    const key = createKey();
    const removed = await create(member, key);
    const legacy = await save(member);
    for (const chart of [removed, legacy]) expect(chart.code, chart.message).toBe('');
    // Older phone builds still call Remove and only expose 30-second Undo.
    // Confirm their removals are not retained as durable archives.
    for (const chart of [removed, legacy]) {
      expect(await as(member, 'select public.remove_pulse_chart($1,false) v', [chart.value])).toMatchObject({ code: '' });
    }
    expect(await archived(member)).toMatchObject({ code: '', value: [] });
    expect(await restore(member, removed.value)).toMatchObject({ code: '42501' });
    await db.query("update private.pulse_saved_charts set deleted_at = now() - interval '31 seconds' where id = any($1::uuid[])", [[removed.value, legacy.value]]);

    const first = await save(member);
    const second = await save(member);
    expect(first.code, first.message).toBe('');
    expect(second.code, second.message).toBe('');
    expect(second.value).not.toBe(first.value);
    const retired = await db.query(
      'select id, title, spec, create_key, create_payload_hash from private.pulse_saved_charts where id = any($1::uuid[])',
      [[removed.value, legacy.value]],
    );
    expect(retired.rows).toEqual([{ id: removed.value, title: 'Deleted chart', spec: {}, create_key: key, create_payload_hash: null }]);

    expect(await create(member, key)).toMatchObject({ code: '42501', message: 'chart unavailable' });
    expect(await as(member, 'select public.remove_pulse_chart($1,true) v', [removed.value])).toMatchObject({ code: '42501' });
    expect(await restore(member, removed.value)).toMatchObject({ code: '42501' });
    expect(await archived(member)).toMatchObject({ code: '', value: [] });
    const listed = await as(member, "select public.list_pulse_charts('member') v");
    expect(listed.code).toBe('');
    expect(listed.value.map(({ id }) => id).sort()).toEqual([first.value, second.value].sort());
    const exported = await db.query('select private.account_lifecycle_export_pulse_saved_charts($1) v', [member]);
    expect(exported.rows[0].v.map(({ id }) => id).sort()).toEqual([first.value, second.value].sort());
    expect(await create(peer, key)).toMatchObject({ code: '' });
    expect(await create(member, createKey())).toMatchObject({ code: '' });
    await db.query('delete from auth.users where id=$1', [member]);
    expect((await db.query('select id from private.pulse_saved_charts where id=$1', [removed.value])).rows).toEqual([]);
  });
  it('reclaims expired retry markers without permitting the same old key to create a chart', async () => {
    const hour = 60 * 60 * 1000;
    const oldKey = createKey(Date.now() - 26 * hour);
    const graceKey = createKey(Date.now() - 24.5 * hour);
    const saved = await fixture(`insert into private.pulse_saved_charts
      (organization_id,chapter_id,owner_id,title,spec,scope,deleted_at,create_key)
      select $1,$2,$3,'Deleted chart','{}','personal',now()-interval '31 seconds',keys.key
      from unnest($4::uuid[]) keys(key) returning id,create_key`, [org, chapter, member, [oldKey, graceKey]]);
    expect((await save(member)).code).toBe('');
    const rows = await db.query('select create_key from private.pulse_saved_charts where id = any($1::uuid[])', [saved.rows.map(row => row.id)]);
    expect(rows.rows).toEqual([{ create_key: graceKey }]);
    for (const key of [oldKey, graceKey]) {
      expect(await create(member, key)).toMatchObject({ code: '22023', message: 'chart create key expired' });
    }
    expect(await create(member, createKey(Date.now() + hour))).toMatchObject({ code: '22023', message: 'invalid chart create key time' });
    expect(await create(member, randomUUID())).toMatchObject({ code: '22023', message: 'invalid chart create key' });
    expect((await as(member, "select public.list_pulse_charts('member') v")).value).toHaveLength(1);
  });
  it('bounds keyed receipts per owner without evicting a live retry or restricting legacy saves', async () => {
    const keys = Array.from({ length: 255 }, () => createKey());
    await fixture(`insert into private.pulse_saved_charts
      (organization_id,chapter_id,owner_id,title,spec,scope,deleted_at,create_key)
      select $1,$2,$3,'Deleted chart','{}','personal',now()-interval '31 seconds',keys.key
      from unnest($4::uuid[]) keys(key)`, [otherOrg, otherChapter, member, keys]);
    const finalKey = createKey();
    const original = await create(member, finalKey);
    expect(original.code, original.message).toBe('');
    expect(await create(member, finalKey)).toEqual(original);
    expect(await create(member, createKey())).toMatchObject({ code: '22023', message: 'chart create retry limit reached' });
    expect((await save(member)).code).toBe('');
    expect((await create(peer, createKey())).code).toBe('');

    // Once one marker ages out of retention, the owner can create again.
    await db.query('update private.pulse_saved_charts set create_key = $2 where owner_id = $1 and create_key = $3',
      [member, createKey(Date.now() - 26 * 60 * 60 * 1000), keys[0]]);
    expect((await create(member, createKey())).code).toBe('');
    const count = await db.query('select count(*)::int v from private.pulse_saved_charts where owner_id = $1 and create_key is not null', [member]);
    expect(count.rows[0].v).toBe(256);
  });
  it('refuses to undo a scrubbed chart even when the undo clock sees it within 30 seconds', async () => {
    const created = await create(member, createKey());
    expect(created.code, created.message).toBe('');
    // Another transaction can scrub the deleted row after Undo's transaction
    // has started. Model the state Undo then sees with its earlier now().
    await db.query(`update private.pulse_saved_charts set title='Deleted chart',spec='{}',create_payload_hash=null,
      deleted_at=now()-interval '1 second' where id=$1`, [created.value]);
    expect(await as(member, 'select public.remove_pulse_chart($1,true) v', [created.value]))
      .toMatchObject({ code: '42501', message: 'chart unavailable or undo expired' });
    expect(await read(member, created.value)).toMatchObject({ code: '42501' });
  });
  it('enforces personal/chapter/staff row policies even with a temporary read grant, and rejects unknown spec grammar', async () => {
    const mine = (await save(member)).value, chapterChart = (await save(peer, base, 'chapter')).value;
    await save(admin, base, 'organization', 'admin');
    await db.query('grant select, insert, update, delete on private.pulse_saved_charts to authenticated');
    const visible = await as(member, 'select coalesce(jsonb_agg(id order by id),\'[]\'::jsonb) v from private.pulse_saved_charts');
    expect(visible.code, visible.message).toBe(''); expect(visible.value.sort()).toEqual([mine, chapterChart].sort());
    expect(await as(foreign, "select coalesce(jsonb_agg(id),'[]'::jsonb) v from private.pulse_saved_charts")).toMatchObject({ code: '', value: [] });
    expect(await as(member, 'update private.pulse_saved_charts set title=\'My updated chart\' where id=$1 returning id v', [mine])).toMatchObject({ code: '', value: mine });
    expect(await as(member, 'with changed as (update private.pulse_saved_charts set title=\'Forbidden\' where id=$1 returning id) select count(*)::int v from changed', [chapterChart])).toMatchObject({ code: '', value: 0 });
    expect((await as(member, 'insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec) values($1,$2,$3,\'Forbidden\',$4) returning id v', [org, chapter, peer, base])).code).toBe('42501');
    expect(await as(member, 'with removed as (delete from private.pulse_saved_charts where id=$1 returning id) select count(*)::int v from removed', [chapterChart])).toMatchObject({ code: '', value: 0 });
    expect(await as(member, 'delete from private.pulse_saved_charts where id=$1 returning id v', [mine])).toMatchObject({ code: '', value: mine });
    for (const invalid of [null, [], { ...base, version: '1' }, { ...base, breakdown: 'person' }, { ...base, period: '2026-01-01' }, { ...base, form: 'sql' }, { ...base, expression: 'select name' }, { ...base, measure: null }]) {
      expect((await preview(member, invalid)).code).toBe('22023');
    }
  });
  it('unpin reverses both pins, and remove/undo is owner-only and time-bounded', async () => {
    const chart = (await save(member, base, 'personal', 'member', null, true, true)).value;
    expect((await save(member, base, 'personal', 'member', chart, false, true)).code).toBe('');
    expect(await read(member, chart)).toMatchObject({ code: '', value: { pinned: false, home: false } });
    expect((await as(peer, 'select public.remove_pulse_chart($1,false) v', [chart])).code).toBe('42501');
    expect((await as(member, 'select public.remove_pulse_chart($1,false) v', [chart])).code).toBe('');
    expect((await read(member, chart)).code).toBe('42501');
    expect((await as(member, 'select public.remove_pulse_chart($1,true) v', [chart])).code).toBe('');
    await as(member, 'select public.remove_pulse_chart($1,false) v', [chart]);
    await db.query("update private.pulse_saved_charts set deleted_at = now() - interval '31 seconds' where id=$1", [chart]);
    expect((await as(member, 'select public.remove_pulse_chart($1,true) v', [chart])).code).toBe('42501');
  });
  it('keeps an archived chart through later saves, hides it from reads and exports, and restores the same spec', async () => {
    const saved = await create(member, createKey());
    expect(await save(member, base, 'chapter', 'member', saved.value, true, true)).toEqual(saved);
    expect(await as(member, 'select public.archive_pulse_chart($1) v', [saved.value])).toMatchObject({ code: '' });
    expect(await as(member, 'select public.remove_pulse_chart($1,true) v', [saved.value])).toMatchObject({ code: '42501' });
    await db.query(`update private.pulse_saved_charts set deleted_at = now() - interval '2 days',
      archived_at = now() - interval '2 days' where id=$1`, [saved.value]);
    const another = await save(member);
    expect(another.code, another.message).toBe('');
    expect(await as(member, "select public.list_pulse_charts('member') v")).toMatchObject({
      code: '', value: [expect.objectContaining({ id: another.value })],
    });
    expect(await read(member, saved.value, 'member', true)).toMatchObject({ code: '42501' });
    expect(await read(peer, saved.value)).toMatchObject({ code: '42501' });
    await db.query('grant select on private.pulse_saved_charts to authenticated');
    expect(await as(peer, 'select count(*)::int v from private.pulse_saved_charts where id=$1', [saved.value])).toMatchObject({ code: '', value: 0 });
    await db.query('revoke select on private.pulse_saved_charts from authenticated');
    expect(await archived(member)).toMatchObject({
      code: '', value: [{ id: saved.value, title: 'Recorded sign-ups', archivedAt: expect.any(String) }],
    });
    for (const user of [peer, foreign]) {
      expect(await archived(user)).toMatchObject({ code: '', value: [] });
      expect(await restore(user, saved.value)).toMatchObject({ code: '42501' });
    }
    expect(await archived(member, 'member', null, 'aal1')).toMatchObject({ code: '42501' });
    expect(await restore(member, saved.value, 'member', 'aal1')).toMatchObject({ code: '42501' });
    expect(await restore(member, saved.value)).toMatchObject({ code: '' });
    expect(await read(member, saved.value)).toMatchObject({
      code: '', value: { title: 'Recorded sign-ups', spec: base, scope: 'chapter', home: true, pinned: true },
    });
    expect(await archived(member)).toMatchObject({ code: '', value: [] });
  });
  it('pages tied archive timestamps and rechecks the current chapter, staff scope and active cap on restore', async () => {
    const staff = await save(admin, base, 'organization', 'admin');
    expect(staff.code, staff.message).toBe('');
    expect(await as(admin, 'select public.archive_pulse_chart($1) v', [staff.value])).toMatchObject({ code: '' });
    expect(await restore(admin, staff.value)).toMatchObject({ code: '42501' });
    expect(await restore(admin, staff.value, 'admin')).toMatchObject({ code: '' });
    await fixture(`insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec,deleted_at,archived_at)
      select $1,$2,$3,'Archived '||n,$4::jsonb,now(),now() from generate_series(1,34) n`, [org, chapter, member, base]);
    const first = await archived(member);
    expect(first.value).toHaveLength(31);
    const next = await archived(member, 'member', first.value[29]);
    expect(next.value).toHaveLength(4);
    expect(next.value[0]).toEqual(first.value[30]);
    expect(new Set([...first.value.slice(0, 30), ...next.value].map(({ id }) => id)).size).toBe(34);

    const second = `pulse-b-${org}`;
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Second chart chapter',$1,180006,$2)", [second, org]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [member, second]);
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, second]);
    expect(await archived(member)).toMatchObject({ code: '', value: [] });
    expect(await restore(member, first.value[0].id)).toMatchObject({ code: '42501' });
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, chapter]);
    await fixture(`insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec)
      select $1,$2,$3,'Active '||n,$4::jsonb from generate_series(1,30) n`, [org, chapter, member, base]);
    expect(await restore(member, first.value[0].id)).toMatchObject({ code: '22023', message: 'chart limit reached' });
    expect((await archived(member)).value[0]).toEqual(first.value[0]);
  });
  it('refuses person-measure sharing and export on every server path, including forged specs', async () => {
    const spec = { ...base, measure: 'my_actions' };
    const chart = (await save(member, spec)).value;
    expect((await save(member, spec, 'chapter')).code).toBe('42501');
    expect((await read(member, chart, 'member', true)).code).toBe('42501');
    for (const kind of ['chapter', 'message']) expect((await as(member, 'select public.share_pulse_chart($1,$2,$3,$4) v', [chart, 'member', kind, randomUUID()])).code).toBe('42501');
    expect((await preview(member, { ...base, personID: peer })).code).toBe('22023');
  });
  it('posts only a chart reference to an authorized space or DM and rejects foreign destinations', async () => {
    const chart = (await save(member, base, 'chapter')).value;
    const space = randomUUID(), thread = randomUUID(), dm = randomUUID();
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$2)", [org, admin]);
    await fixture("insert into public.chapter_spaces(id,chapter_id,name,created_by) values($1,$2,'Chart space',$3)", [space, chapter, admin]);
    await fixture("insert into public.chapter_threads(id,space_id,chapter_id,title,created_by) values($1,$2,$3,'Chart discussion',$4)", [thread, space, chapter, admin]);
    await fixture("insert into public.member_conversations(id,user_id,steward_user_id,title) values($1,$2,$3,'Chart conversation')", [dm, member, admin]);
    for (const [kind, target] of [['chapter', thread], ['message', dm]]) {
      const result = await as(member, 'select public.share_pulse_chart($1,$2,$3,$4) v', [chart, 'member', kind, target]);
      expect(result.code, result.message).toBe('');
    }
    const post = (await db.query('select body from public.chapter_thread_posts where thread_id=$1', [thread])).rows;
    const message = (await db.query('select body from public.member_messages where conversation_id=$1', [dm])).rows;
    expect(post).toEqual([{ body: `[pulse-chart:${chart}]` }]); expect(message).toEqual([{ body: `[pulse-chart:${chart}]` }]);
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { figures: { rows: includesCount(27) } } });
    expect((await as(foreign, 'select public.share_pulse_chart($1,$2,$3,$4) v', [chart, 'member', 'chapter', thread])).code).toBe('42501');
    expect((await as(member, 'select public.share_pulse_chart($1,$2,$3,$4) v', [chart, 'member', 'chapter', randomUUID()])).code).toBe('42501');
  });
  it('limits charts per listed chapter and keeps a chart out of another chapter\'s threads (#6755)', async () => {
    const second = `pulse-b-${org}`;
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Second chart chapter',$1,180006,$2)", [second, org]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [member, second]);
    const shared = (await save(member, base, 'chapter')).value;
    await fixture("insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec,scope) select $1,$2,$3,'Filler '||n,$4::jsonb,'personal' from generate_series(1,29) n", [org, chapter, member, base]);
    expect((await save(member)).message).toMatch(/chart limit reached/);
    // In the second chapter none of these charts is listed, so none counts.
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, second]);
    expect(await as(member, "select public.list_pulse_charts('member') v")).toMatchObject({ code: '', value: [] });
    expect((await save(member)).code).toBe('');
    // A first-chapter chart cannot be posted into a second-chapter thread.
    const space = randomUUID(), thread = randomUUID();
    await fixture("insert into public.chapter_spaces(id,chapter_id,name,created_by) values($1,$2,'Second space',$3)", [space, second, admin]);
    await fixture("insert into public.chapter_threads(id,space_id,chapter_id,title,created_by) values($1,$2,$3,'Second discussion',$4)", [thread, space, second, admin]);
    expect((await as(member, 'select public.share_pulse_chart($1,$2,$3,$4) v', [shared, 'member', 'chapter', thread])).code).toBe('42501');
    expect((await db.query('select count(*)::int n from public.chapter_thread_posts where thread_id=$1', [thread])).rows[0].n).toBe(0);
    // Back in the first chapter the limit still holds, and undo counts the chart's own chapter.
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, chapter]);
    expect((await save(member)).message).toMatch(/chart limit reached/);
    // 29 live charts in A and one in B: undo counts only A, so it succeeds.
    expect((await as(member, 'select public.remove_pulse_chart($1,false) v', [shared])).code).toBe('');
    expect((await as(member, 'select public.remove_pulse_chart($1,true) v', [shared])).code).toBe('');
    expect((await as(member, 'select public.remove_pulse_chart($1,false) v', [shared])).code).toBe('');
    expect((await save(member)).code).toBe('');
    expect((await as(member, 'select public.remove_pulse_chart($1,true) v', [shared])).message).toMatch(/chart limit reached/);
  });
  it('replays the create that filled the chapter limit without bypassing current workspace scope', async () => {
    const key = createKey();
    await fixture("insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec,scope) select $1,$2,$3,'Filler '||n,$4::jsonb,'personal' from generate_series(1,29) n", [org, chapter, member, base]);
    const original = await create(member, key);
    expect(original.code, original.message).toBe('');
    expect(await create(member, key)).toEqual(original);
    expect(await create(member, createKey())).toMatchObject({ code: '22023', message: 'chart limit reached' });

    const second = `pulse-b-${org}`;
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Second chart chapter',$1,180006,$2)", [second, org]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [member, second]);
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, second]);
    expect(await create(member, key)).toMatchObject({ code: '42501', message: 'chart unavailable' });
    expect(await as(member, "select public.list_pulse_charts('member') v")).toMatchObject({ code: '', value: [] });
    expect(await create(member, createKey())).toMatchObject({ code: '' });
  });
  it('counts only authorized recorded meetings/cases, and a revoked staff hat loses saved figures', async () => {
    const users = (await db.query('select user_id from public.organization_memberships where organization_id=$1', [org])).rows.map((row) => row.user_id);
    const event = `pulse-event-${randomUUID()}`;
    await fixture("insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id,event_kind) values($1,'Recorded meeting',now() - interval '21 days','Proof room','Recorded check-ins','SG-PULSETEST',180003,$2,'meeting')", [event, chapter]);
    await fixture('insert into public.member_event_checkins(event_id,user_id) select $1,id from unnest($2::uuid[]) id', [event, users]);
    const meetings = await preview(member, { ...base, measure: 'meeting_turnout', breakdown: 'meeting' });
    expect(meetings).toMatchObject({ code: '', value: { rows: includesCount(27), withheld: false } });
    // #6744: a meeting bar is labelled with its Eastern start and title, never the event id,
    // and a second meeting with the same title and start keeps its own bar.
    const label = (await db.query("select to_char(starts_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') || ' · ' || title l from public.member_events where id=$1", [event])).rows[0].l;
    expect(meetings.value.rows).toEqual([{ label, value: 27 }]);
    expect(JSON.stringify(meetings.value)).not.toContain(event);
    const twin = `pulse-event-${randomUUID()}`;
    await fixture("insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id,event_kind) select $1,title,starts_at,location,summary,'SG-PULSETWIN',180004,chapter_id,event_kind from public.member_events where id=$2", [twin, event]);
    await fixture('insert into public.member_event_checkins(event_id,user_id) select $1,id from unnest($2::uuid[]) id', [twin, users]);
    const both = await preview(member, { ...base, measure: 'meeting_turnout', breakdown: 'meeting' });
    expect(both).toMatchObject({ code: '', value: { withheld: false } });
    expect(both.value.rows).toEqual([{ label, value: 27 }, { label, value: 27 }]);
    expect(JSON.stringify(both.value)).not.toContain(twin);
    await fixture("insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,status,step) select gen_random_uuid(),id,'PULSE-'||id::text,'Recorded filing','Safety',$1,$2,'active','Intake' from unnest($3::uuid[]) id", [org, chapter, users]);
    const spec = { ...base, measure: 'visible_cases' };
    expect(await preview(admin, spec, 'admin')).toMatchObject({ code: '', value: { rows: includesCount(27), withheld: false } });
    const chart = (await save(admin, spec, 'organization', 'admin')).value;
    await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [org, admin]);
    expect((await read(admin, chart, 'admin')).code).toBe('42501');
    const listing = await as(admin, "select public.list_pulse_charts('member') v");
    expect(listing).toMatchObject({ code: '', value: [expect.objectContaining({ id: chart, unavailable: true })] });
    expect(listing.value[0]).not.toHaveProperty('figures');
  });
  it('rechecks roles, full session, survey gate and tenant membership for saved and shared reads', async () => {
    expect((await preview(member, { ...base, measure: 'visible_cases' })).code).toBe('42501');
    expect((await preview(member, base, 'admin')).code).toBe('42501');
    expect((await as(admin, 'select public.preview_pulse_chart($1,$2) v', [base, 'admin'], 'aal1')).code).toBe('42501');
    const chart = (await save(member, base, 'chapter')).value;
    const period = (await db.query("select to_char(now() at time zone 'America/New_York','YYYY') || '-Q' || extract(quarter from now() at time zone 'America/New_York')::text p")).rows[0].p;
    await fixture("insert into public.organization_surveys(id,organization_id,title,status,cadence,period_key,created_by) values($1,$2,'Quarterly check-in','open','quarterly',$3,$4)", [randomUUID(), org, period, admin]);
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { figures: { locked: true, rows: [] } } });
    expect(await preview(member, { ...base, measure: 'my_actions' })).toMatchObject({ code: '', value: { person: true, rows: includesCount(1) } });
    await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [org, peer]);
    expect((await read(peer, chart)).code).toBe('42501');
  });
  it('keeps unit narrowing with administrators and only uses workplace details shared with admins', async () => {
    expect((await preview(member, { ...base, unitID: unit })).code).toBe('42501');
    expect((await preview(admin, { ...base, unitID: randomUUID() }, 'admin')).code).toBe('42501');
    await fixture("insert into public.member_profile_details(user_id,worksite,details_visibility) values($1,'North','only_me')", [member]);
    const result = await preview(admin, { ...base, breakdown: 'unit' }, 'admin');
    expect(result).toMatchObject({ code: '', value: { withheld: false, rows: [{ label: 'Unassigned unit', value: 27 }] } });
    await fixture("update public.member_profile_details set details_visibility='admins' where user_id=$1", [member]);
    expect(await preview(admin, { ...base, breakdown: 'unit' }, 'admin')).toMatchObject({ code: '', value: { withheld: true, rows: [] } });
  });
  it('exports authored specs and lets account deletion cascade without retaining figures', async () => {
    const chart = (await save(member)).value;
    const exported = (await db.query('select private.account_lifecycle_export_additional_domains($1) v', [member])).rows[0].v;
    expect(exported.pulse_saved_charts).toEqual([expect.objectContaining({ id: chart, spec: base })]);
    expect(exported.pulse_saved_charts[0]).not.toHaveProperty('figures');
    expect((await as(member, 'select * from private.pulse_saved_charts')).code).toBe('42501');
    await db.query('delete from auth.users where id=$1', [member]);
    expect((await db.query('select count(*)::int n from private.pulse_saved_charts where id=$1', [chart])).rows[0].n).toBe(0);
  });
  it('keeps a former admin’s unit chart unavailable without losing the other charts or remove controls', async () => {
    const unitChart = (await save(admin, { ...base, breakdown: 'unit' }, 'personal', 'admin')).value;
    const normal = (await save(admin, base, 'personal', 'admin')).value;
    const own = (await save(admin, { ...base, measure: 'my_actions' }, 'personal', 'admin')).value;
    await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [org, admin]);
    const list = await as(admin, "select public.list_pulse_charts('member') v");
    expect(list.code, list.message).toBe(''); expect(list.value).toHaveLength(3);
    expect(list.value.find((row) => row.id === unitChart)).toMatchObject({ unavailable: true });
    expect(list.value.find((row) => row.id === normal).figures.rows).toHaveLength(12);
    expect(list.value.find((row) => row.id === own).figures.rows).toHaveLength(12);
    expect((await as(admin, 'select public.remove_pulse_chart($1,false) v', [unitChart])).code).toBe('');
  });
  it('allows local aggregates only for organization staff and protects the chapter complement before filtering', async () => {
    const localSpec = { ...base, level: 'local' };
    expect((await preview(member, localSpec)).code).toBe('42501');
    expect(await preview(admin, localSpec, 'admin')).toMatchObject({ code: '', value: { rows: includesCount(27), withheld: false } });
    const smallChapter = `pulse-small-${randomUUID()}`, smallAction = randomUUID(), smallMember = randomUUID();
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Small chapter',$1,180004,$2)", [smallChapter, org]);
    await db.query("insert into auth.users(id,email) values($1,$2)", [smallMember, `${smallMember}@example.invalid`]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, smallMember]);
    await fixture("insert into public.digital_actions(id,organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by) values($1,$2,$3,'petition','Small recorded action','Small recorded action proof','published',now(),$4,$4)", [smallAction, org, smallChapter, admin]);
    await fixture("insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind) values($1,$2,$3,'signature')", [org, smallAction, smallMember]);
    expect(await preview(admin, localSpec, 'admin')).toMatchObject({ code: '', value: { withheld: true, rows: [] } });
    expect(await preview(admin, { ...localSpec, unitID: unit }, 'admin')).toMatchObject({ code: '', value: { withheld: true, rows: [] } });
    expect(await preview(member)).toMatchObject({ code: '', value: { rows: includesCount(27) } });
    const second = (await save(admin, localSpec, 'organization', 'admin')).value;
    expect((await read(peer, second)).code).toBe('42501');
    expect(await as(member, "select public.pulse_chart_options('member') v")).toMatchObject({ code: '', value: { levels: ['chapter'] } });
  });
  it('counts active months, including a restored note, without losing removal revisions', async () => {
    const id = (await save(member, base, 'chapter')).value;
    await fixture(`update private.pulse_saved_charts set notes = (
      select jsonb_object_agg(to_char(m, 'YYYY-MM'), jsonb_build_object('text','Saved','shared',false,'revision',1))
      from generate_series(date '2010-01-01', date '2019-12-01', interval '1 month') m
    ) where id=$1`, [id]);
    const write = (month, revision, action) => as(member,
      "select public.save_pulse_chart_note($1,$2,$3,$4,'New','member') v", [id, month, revision, action]);
    expect(await write('2026-11', 0, 'save')).toMatchObject({ code: '22023' });
    expect(await write('2010-01', 1, 'remove')).toMatchObject({ code: '', value: { revision: 2 } });
    expect(await write('2026-11', 0, 'save')).toMatchObject({ code: '' });
    expect(await write('2010-01', 0, 'save')).toMatchObject({ code: 'PT409' });
    expect(await write('2010-01', 2, 'save')).toMatchObject({ code: '22023' });
  });

  it('rejects changes since the phone read, including an absent goal, before writing or clearing', async () => {
    const id = (await save(member)).value;
    const checked = (goal, expected, scope = 'chapter', spec = base, user = member, hat = 'member', aal = 'aal2') =>
      as(user, 'select public.set_pulse_chart_goal_checked($1,$2,$3,$4,$5,$6) v',
        [id, goal, hat, scope, spec, expected], aal);
    const legacy = goal => as(member, "select public.set_pulse_chart_goal($1,$2,'member') v", [id, goal]);
    const stale = { code: 'PT409' };
    const reviewed = (await read(member, id)).value;
    expect(reviewed).toMatchObject({ scope: 'personal', goal: null });
    // Another device broadens the audience between read and submit.
    expect((await save(member, base, 'chapter', 'member', id)).code).toBe('');
    expect(await checked(40, reviewed.goal, reviewed.scope, reviewed.spec)).toMatchObject(stale);
    expect(await read(peer, id)).toMatchObject({ code: '', value: { goal: null } });
    const chapter = (await read(member, id)).value;
    expect((await save(member, { ...base, measure: 'meeting_turnout' }, 'chapter', 'member', id)).code).toBe('');
    expect(await checked(40, chapter.goal, chapter.scope, chapter.spec)).toMatchObject(stale);
    expect((await save(member, base, 'chapter', 'member', id)).code).toBe('');
    for (const change of [{ level: 'local' }, { unitID: unit }, { caseType: 'Safety' }, { breakdown: 'unit' }]) {
      expect(await checked(40, null, 'chapter', { ...base, ...change })).toMatchObject(stale);
    }
    expect(await checked(40, null, null)).toMatchObject(stale);
    expect(await checked(40, null, 'chapter', null)).toMatchObject(stale);
    for (const user of [peer, foreign]) expect(await checked(40, null, 'chapter', base, user)).toMatchObject({ code: '42501' });
    expect(await checked(40, null, 'chapter', base, member, 'regional_rep')).toMatchObject({ code: '42501' });
    expect(await checked(40, null, 'chapter', base, member, 'member', 'aal1')).toMatchObject({ code: '42501' });
    expect(await checked(1000, null)).toMatchObject({ code: '22023' });

    // A previous client's write wins over a stale set, edit or clear.
    expect(await legacy(25)).toEqual({ code: '', value: { goal: 25 } });
    expect(await checked(40, null)).toMatchObject(stale);
    expect(await checked(null, null)).toMatchObject(stale);
    expect(await checked(40, 25)).toEqual({ code: '', value: { goal: 40 } });
    expect(await checked(null, 25)).toMatchObject(stale);
    expect(await checked(15, 25)).toMatchObject(stale);
    expect(await read(peer, id)).toMatchObject({ code: '', value: { goal: 40 } });
    expect(await legacy(null)).toEqual({ code: '', value: { goal: null } });
    expect(await checked(50, 40)).toMatchObject(stale);
    expect(await checked(50, null)).toEqual({ code: '', value: { goal: 50 } });
    expect(await checked(null, 50)).toEqual({ code: '', value: { goal: null } });
    expect(await read(peer, id)).toMatchObject({ code: '', value: { goal: null } });
  });

  // #14480: dated notes start private; only the owner
  // publishes a reviewed note, and the audience reads it and the goal only
  // while the chart keeps the basis they were set under. Downloads carry neither.
  it('keeps notes private until the owner publishes the reviewed text, and hides notes and goals after the basis changes', async () => {
    const month = '2026-11';
    const note = (user, id, revision, action, text = null, at = month) => as(user,
      'select public.save_pulse_chart_note($1,$2,$3,$4,$5,$6) v', [id, at, revision, action, text, 'member']);
    const goal = (user, id, value) => as(user, 'select public.set_pulse_chart_goal($1,$2,$3) v', [id, value, 'member']);
    const chart = (await save(member, base, 'chapter')).value;
    const personal = (await save(member)).value;

    expect(await note(member, chart, 0, 'save', '  Contract talks  ')).toEqual({ code: '', value: { month, text: 'Contract talks', shared: false, revision: 1 } });
    expect(await read(member, chart)).toMatchObject({ code: '', value: { notes: [{ month, text: 'Contract talks', shared: false, revision: 1 }], goal: null } });
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { owned: false, notes: [], goal: null } });
    const picture = await read(member, chart, 'member', true);
    expect(picture.code, picture.message).toBe('');
    expect(picture.value).not.toHaveProperty('notes');
    expect(picture.value).not.toHaveProperty('goal');

    expect(await note(member, chart, 0, 'save', 'Stale')).toMatchObject({ code: 'PT409' });
    expect(await note(peer, chart, 1, 'remove')).toMatchObject({ code: '42501' });
    expect(await note(foreign, chart, 1, 'remove')).toMatchObject({ code: '42501' });
    for (const [text, at] of [['', month], ['<b>bold</b>', month], ['x'.repeat(101), month], ['Ok', '2026-13'], ['Ok', 'November']]) {
      expect(await note(member, chart, 1, 'save', text, at)).toMatchObject({ code: '22023' });
    }
    expect(await note(member, chart, 1, 'share', 'Contract talks')).toMatchObject({ code: '22023' });
    expect(await note(member, chart, 1, 'publish', 'Contract talks, edited')).toMatchObject({ code: 'PT409' });
    expect(await note(member, chart, 1, 'publish', 'Contract talks')).toMatchObject({ code: '', value: { shared: true, revision: 2 } });
    expect(await note(member, chart, 2, 'publish', 'Contract talks')).toMatchObject({ code: 'PT409' });
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { notes: [{ month, text: 'Contract talks', shared: true }] } });
    expect((await read(peer, chart)).value.notes[0]).not.toHaveProperty('revision');

    expect(await goal(member, chart, 1000)).toMatchObject({ code: '22023' });
    expect(await goal(peer, chart, 140)).toMatchObject({ code: '42501' });
    expect(await goal(member, chart, 140)).toEqual({ code: '', value: { goal: 140 } });
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { goal: 140 } });
    expect((await read(member, chart, 'member', true)).value).not.toHaveProperty('goal');

    // A new measure is a new basis: the shared note and the goal leave the audience.
    expect((await save(member, { ...base, measure: 'meeting_turnout' }, 'chapter', 'member', chart)).code).toBe('');
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { notes: [], goal: null } });
    expect(await note(member, chart, 2, 'publish', 'Contract talks')).toMatchObject({ code: 'PT409' });
    expect((await save(member, base, 'chapter', 'member', chart)).code).toBe('');
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { notes: [], goal: null } });
    expect(await note(member, chart, 3, 'publish', 'Contract talks')).toMatchObject({ code: 'PT409' });
    expect(await read(member, chart)).toMatchObject({ code: '', value: { notes: [{ month, shared: false, revision: 4 }], goal: null } });
    expect(await note(member, chart, 4, 'publish', 'Contract talks')).toMatchObject({ code: '', value: { shared: true, revision: 5 } });
    expect(await read(peer, chart)).toMatchObject({ code: '', value: { notes: [{ month, text: 'Contract talks', shared: true }] } });

    // Editing never republishes; withdraw and remove keep their revision.
    expect(await note(member, chart, 5, 'save', 'Rescheduled')).toMatchObject({ code: '', value: { shared: false, revision: 6 } });
    expect(await read(peer, chart)).toMatchObject({ value: { notes: [] } });
    expect(await note(member, chart, 6, 'withdraw')).toMatchObject({ code: '', value: { shared: false, revision: 7 } });
    expect(await note(member, chart, 7, 'remove')).toMatchObject({ code: '', value: { text: '', revision: 8 } });
    expect(await note(member, chart, 8, 'publish', '')).toMatchObject({ code: '22023' });
    expect(await read(member, chart)).toMatchObject({ value: { notes: [{ month, text: '', shared: false, revision: 8 }] } });
    expect(await note(member, chart, 8, 'save', 'Back again')).toMatchObject({ code: '', value: { revision: 9 } });

    // Personal charts and charts that are not monthly.
    expect(await note(member, personal, 0, 'save', 'Mine')).toMatchObject({ code: '', value: { revision: 1 } });
    expect(await note(member, personal, 1, 'publish', 'Mine')).toMatchObject({ code: '42501' });
    const meetings = (await save(member, { ...base, measure: 'meeting_turnout', breakdown: 'meeting' }, 'chapter')).value;
    expect(await note(member, meetings, 0, 'save', 'Meeting')).toMatchObject({ code: '22023' });
    expect(await goal(member, meetings, 10)).toMatchObject({ code: '22023' });
    expect(await goal(member, meetings, null)).toEqual({ code: '', value: { goal: null } });

    // The owner's account export carries their notes and goal.
    const exported = (await db.query('select private.account_lifecycle_export_pulse_saved_charts($1) v', [member])).rows[0].v;
    expect(exported.find((row) => row.id === chart)).toMatchObject({ notes: { [month]: { text: 'Back again', revision: 9 } } });
    expect(exported.find((row) => row.id === personal)).toMatchObject({ notes: { [month]: { text: 'Mine' } }, goal: null });
  });
});
