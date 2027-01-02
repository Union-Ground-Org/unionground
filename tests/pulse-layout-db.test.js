// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { filesAfterCaseWords } from './helpers/migration.js';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const entry = (key, pinned = false) => ({ key, pinned });
const spec = { version: 1, measure: 'my_actions', breakdown: 'month', period: '12m', form: 'bars' };

it('preserves the current account exporter byte for byte apart from the new owner-only layout projection', () => {
  const body = name => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')
    .match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/)[0];
  const predecessor = body('20261113134500_referral_over_weekly_cap_waits_for_a_later_week.sql');
  const current = body('20261113148000_pulse_layout_store.sql');
  const projection = "'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),\n    ";
  expect(current).toContain(projection);
  expect(current.replace(projection, '')).toBe(predecessor);
});

it('changes the account exporter only to carry each layout\'s hat (#12165)', () => {
  const body = name => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')
    .match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/)[0];
  const before = "'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts";
  const after = "'chapter_id',l.chapter_id,'hat',l.hat,'entries',l.entries) order by l.chapter_id,l.hat) from private.pulse_layouts";
  const predecessor = body('20261218289000_member_export_lists_workplace_issues_naming_them.sql');
  const current = body('20261221015000_pulse_layouts_per_hat.sql');
  expect(predecessor).toContain(before);
  expect(current).toBe(predecessor.replace(before, after));
});

live('per-person Pulse layout on an owned disposable database (#8927 slice 1)', () => {
  let db, org, otherOrg, chapter, secondChapter, foreignChapter, member, peer, admin, president, foreign;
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
    }
  }
  const read = (user = member, hat = 'member', selected = chapter) => as(user, 'select public.get_pulse_layout($1,$2) v', [selected, hat]);
  const save = (entries, user = member, hat = 'member', selected = chapter) => as(user,
    'select public.save_pulse_layout($1,$2,$3) v', [selected, entries === null ? null : JSON.stringify(entries), hat]);
  const turnout = (user = president, hat = 'vp', selected = chapter, aal = 'aal2') =>
    as(user, 'select public.get_pulse_meeting_turnout($1,$2) v', [selected, hat], aal);
  let meetingOrder = 187003;
  async function pastMeeting(target, cancelled = false) {
    const id = randomUUID();
    await fixture(`insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id,event_kind,cancelled_at)
      select $1,'Fictional meeting',private.local_day_start(z,
          (date_trunc('month',private.local_day(z)::timestamp) - interval '1 month' + interval '12 days')::date),
        'Tamarack hall','Fictional attendance proof',$4,$2,'meeting',case when $3 then now() end
      from (select private.group_time_zone(organization_id,id) z from public.chapters where id=$2) c`,
    [id, target, cancelled, ++meetingOrder]);
    return id;
  }
  async function chart(owner, chartSpec = spec, scope = 'personal', selected = chapter, deleted = false) {
    const id = randomUUID();
    await fixture(`insert into private.pulse_saved_charts(id,organization_id,chapter_id,owner_id,title,spec,scope,deleted_at)
      values($1,$2,$3,$4,'Tamarack layout proof',$5,$6,case when $7 then now() else null end)`,
    [id, selected === foreignChapter ? otherOrg : org, selected, owner, chartSpec, scope, deleted]);
    return `saved:${id}`;
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'pulse-layout-rollback-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '15s'");
    org = randomUUID(); otherOrg = randomUUID();
    chapter = `layout-${org}`; secondChapter = `layout-second-${org}`; foreignChapter = `layout-${otherOrg}`;
    [member, peer, admin, president, foreign] = Array.from({ length: 5 }, () => randomUUID());
    const users = [member, peer, admin, president, foreign];
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1,$3,'Tamarack layout proof'),($2,$4,'Tamarack other layout proof')", [org, otherOrg, `layout-${org}`, `layout-${otherOrg}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Layout',$1,187001,$4),($2,'Second layout',$2,187002,$4),($3,'Other layout',$3,187003,$5)", [chapter, secondChapter, foreignChapter, org, otherOrg]);
    await db.query('update public.member_profiles set chapter_id=case when id=$2 then $4 else $3 end where id=any($1::uuid[])', [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=$2 then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, foreign, org, otherOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,case when id=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2),($1,$3,'vp',$2)", [org, admin, president]);
    for (const user of users) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('stores order and pins, replaces atomically, and distinguishes empty from standard', async () => {
    expect(await read()).toMatchObject({ code: '', value: { customized: false, entries: [] } });
    const entries = [entry('fixed:poll', true), entry('fixed:actions'), entry('fixed:outcomes', true)];
    expect((await save(entries)).code).toBe('');
    expect(await read()).toMatchObject({ code: '', value: { customized: true, entries } });
    expect((await save([...entries].reverse())).code).toBe('');
    expect((await read()).value.entries).toEqual([...entries].reverse());
    expect((await db.query('select count(*)::int n from private.pulse_layouts where owner_id=$1', [member])).rows[0].n).toBe(1);
    expect((await save([])).code).toBe('');
    expect((await read()).value).toMatchObject({ customized: true, entries: [] });
    expect((await save(null)).code).toBe('');
    expect((await read()).value).toMatchObject({ customized: false, entries: [] });
  });

  it('round trips the existing member week and meetings cards', async () => {
    const entries = [entry('fixed:week', true), entry('fixed:meetings')];
    expect((await save(entries)).code).toBe('');
    const result = await read();
    expect(result.value.entries).toEqual(entries);
    expect(result.value.options).toEqual(expect.arrayContaining(['fixed:week', 'fixed:meetings']));
  });

  it('saves Meeting turnout for a validated leadership hat and refuses other scopes', async () => {
    const key = 'ready:meeting-turnout';
    expect((await read()).value.options).not.toContain(key);
    expect((await read(president, 'vp')).value.options).toContain(key);
    expect((await save([entry(key, true)], president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value.entries).toEqual([entry(key, true)]);
    expect(await turnout()).toEqual({ code: '', value: { state: 'no_eligible_records' } });
    expect((await turnout(member, 'vp')).code).toBe('42501');
    expect((await turnout(president, 'member')).code).toBe('42501');
    expect((await turnout(president, 'vp', chapter, 'aal1')).code).toBe('42501');
    const refusal = await turnout(president, 'vp', `missing-${randomUUID()}`);
    expect(refusal.code).toBe('42501');
    for (const target of [secondChapter, foreignChapter]) {
      expect(await turnout(president, 'vp', target)).toEqual(refusal);
    }
  });

  it('withholds a meeting cohort one below the floor and releases the chapter month at the floor', async () => {
    const meeting = await pastMeeting(chapter);
    const excluded = [await pastMeeting(secondChapter), await pastMeeting(foreignChapter), await pastMeeting(chapter, true)];
    const people = Array.from({ length: 26 }, () => randomUUID());
    await fixture("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [people]);
    await fixture('insert into public.member_event_checkins(event_id,user_id) select $1,id from unnest($2::uuid[]) id', [meeting, people.slice(0, 25)]);
    await fixture("insert into public.member_event_rsvps(event_id,user_id,status) select $1,id,'going' from unnest($2::uuid[]) id", [meeting, people.slice(0, 24)]);
    for (const event of excluded) {
      await fixture('insert into public.member_event_checkins(event_id,user_id) values($1,$2)', [event, people[0]]);
    }
    expect(await turnout()).toEqual({ code: '', value: { state: 'withheld' } });
    await fixture("insert into public.member_event_rsvps(event_id,user_id,status) values($1,$2,'going'),($1,$3,'not_going')", [meeting, people[24], people[25]]);
    expect(await turnout()).toEqual({ code: '', value: { state: 'ready', chapterId: chapter, rows: [
      ...Array.from({ length: 3 }, () => ({ month: expect.stringMatching(/^\d{4}-\d{2}$/), attended: 0, rsvps: 0 })),
      { month: expect.stringMatching(/^\d{4}-\d{2}$/), attended: 25, rsvps: 25 },
    ] } });
    await fixture('insert into public.member_event_checkins(event_id,user_id) values($1,$2)', [meeting, people[25]]);
    expect(await turnout()).toEqual({ code: '', value: { state: 'withheld' } });
  });

  it('keeps layouts private from peers, officers and admins; their writes affect only themselves', async () => {
    const entries = [entry('fixed:actions', true)];
    await save(entries);
    for (const [user, hat] of [[peer, 'member'], [president, 'vp'], [admin, 'admin']]) {
      expect(await read(user, hat)).toMatchObject({ code: '', value: { customized: false, entries: [] } });
      expect((await save([entry('fixed:poll')], user, hat)).code).toBe('');
      expect((await read()).value.entries).toEqual(entries);
    }
  });

  it('enforces owner RLS even with a temporary table grant, including reassignment and deletion', async () => {
    await save([entry('fixed:actions')]);
    await db.query('grant select,insert,update,delete on private.pulse_layouts to authenticated');
    await db.query('grant execute on function private.pulse_layout_entries_valid(jsonb) to authenticated');
    for (const user of [peer, president, admin, foreign]) {
      expect(await as(user, 'select count(*)::int v from private.pulse_layouts where owner_id=$1', [member])).toEqual({ code: '', value: 0 });
      expect(await as(user, 'with changed as (update private.pulse_layouts set entries=\'[]\' where owner_id=$1 returning 1) select count(*)::int v from changed', [member])).toEqual({ code: '', value: 0 });
      expect(await as(user, 'with changed as (delete from private.pulse_layouts where owner_id=$1 returning 1) select count(*)::int v from changed', [member])).toEqual({ code: '', value: 0 });
      expect((await as(user, 'insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,\'member\',\'[]\')', [member, org, chapter])).code).toBe('42501');
    }
    expect(await as(member, 'select count(*)::int v from private.pulse_layouts where owner_id=$1', [member])).toEqual({ code: '', value: 1 });
    expect((await as(member, 'update private.pulse_layouts set owner_id=$1 where owner_id=$2', [peer, member])).code).toBe('42501');
    expect((await as(member, 'update private.pulse_layouts set chapter_id=$1 where owner_id=$2', [secondChapter, member])).code).toBe('42501');
  });

  it('refuses foreign, other-chapter and missing layout targets identically', async () => {
    await save([entry('fixed:actions')]);
    await save([entry('fixed:poll')], foreign, 'member', foreignChapter);
    for (const selected of [secondChapter, foreignChapter, `missing-${randomUUID()}`, null]) {
      expect(await read(member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
      expect(await save([], member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
      expect(await save(null, member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
    }
    expect((await read()).value.entries).toEqual([entry('fixed:actions')]);
  });

  it('keeps a separate layout for each chapter when selection changes', async () => {
    const entries = [entry('fixed:actions', true)];
    await save(entries);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [member, secondChapter]);
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, secondChapter]);
    expect((await read(member, 'member', secondChapter)).value).toMatchObject({ customized: false, entries: [] });
    expect((await save([entry('fixed:poll')], member, 'member', secondChapter)).code).toBe('');
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [member, chapter]);
    expect((await read()).value.entries).toEqual(entries);
  });

  it('allows only owned live built charts and refuses unknown or foreign keys uniformly', async () => {
    const mine = await chart(member);
    expect((await save([entry(mine, true)])).code).toBe('');
    expect((await read()).value.entries).toEqual([entry(mine, true)]);
    const denied = [await chart(peer, spec, 'chapter'), await chart(admin, spec, 'organization'),
      await chart(foreign, spec, 'personal', foreignChapter), await chart(member, spec, 'personal', secondChapter),
      await chart(member, spec, 'personal', chapter, true), `saved:${randomUUID()}`, 'fixed:unknown'];
    for (const key of denied) expect(await save([entry(key)])).toEqual({ code: '42501', message: 'layout unavailable' });
    expect((await read()).value.entries).toEqual([entry(mine, true)]);
  });

  it('rechecks current roles for both fixed and built options after an officer grant ends', async () => {
    const key = await chart(president, { ...spec, measure: 'visible_cases' });
    const entries = [entry('fixed:membership', true), entry(key, true), entry('fixed:poll')];
    expect((await save(entries, president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value.entries).toEqual(entries);
    await fixture("delete from public.organization_role_grants where user_id=$1 and role='vp'", [president]);
    expect((await read(president, 'vp')).code).toBe('42501');
    const current = await read(president);
    expect(current.value).toMatchObject({ customized: false, entries: [] });
    expect(current.value.options).not.toContain('fixed:membership');
    expect(current.value.options).not.toContain(key);
    expect((await save(entries, president)).code).toBe('42501');
    expect((await read(member, 'admin')).code).toBe('42501');
  });

  it('keeps one layout per hat, so a change on one Pulse never hides another Pulse\'s cards (#12165)', async () => {
    const leader = [entry('fixed:membership', true), entry('fixed:poll')];
    expect((await save(leader, president, 'vp')).code).toBe('');
    expect((await read(president, 'member')).value).toMatchObject({ customized: false, entries: [] });
    expect((await save([entry('fixed:week')], president, 'member')).code).toBe('');
    expect((await read(president, 'vp')).value.entries).toEqual(leader);
    expect((await read(president, 'member')).value.entries).toEqual([entry('fixed:week')]);
    expect((await save(null, president, 'member')).code).toBe('');
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: leader });
    expect((await read(president, 'member')).value).toMatchObject({ customized: false, entries: [] });
  });

  it('isolates coordinator, steward and member saves, exports and resets on the same account', async () => {
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'coordinator',$3),($1,$2,'steward',$3)", [org, member, admin]);
    const layouts = { coordinator: [entry('fixed:flow')], member: [entry('fixed:week')], steward: [entry('fixed:caseload', true)] };
    for (const [hat, entries] of Object.entries(layouts)) expect((await save(entries, member, hat)).code).toBe('');
    const result = await db.query("select private.account_lifecycle_export_additional_domains($1)->'pulse_layouts' v", [member]);
    expect(result.rows[0].v).toEqual(Object.entries(layouts).map(([hat, entries]) =>
      ({ owner_id: member, organization_id: org, chapter_id: chapter, hat, entries, board: null, share_id: null, shared_at: null })));
    expect((await save(layouts.steward, member, 'coordinator')).code).toBe('42501');
    expect((await save(null, member, 'coordinator')).code).toBe('');
    expect((await read(member, 'coordinator')).value.customized).toBe(false);
    expect((await read(member, 'steward')).value.entries).toEqual(layouts.steward);
    expect((await read()).value.entries).toEqual(layouts.member);
    await fixture("delete from public.organization_role_grants where user_id=$1 and role='steward'", [member]);
    expect((await read(member, 'steward')).code).toBe('42501');
    expect((await save(null, member, 'steward')).code).toBe('42501');
    expect((await read()).value.entries).toEqual(layouts.member);
  });

  it('keeps pre-hat layouts filtered and stable until each hat saves or resets independently', async () => {
    const old = [entry('fixed:membership', true), entry('fixed:actions')];
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [president, org, chapter, JSON.stringify(old)]);
    expect((await read(president)).value).toMatchObject({ customized: true, entries: [entry('fixed:actions')] });
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: old });
    expect((await save(null, president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value).toMatchObject({ customized: false, entries: [] });
    expect((await read(president)).value.entries).toEqual([entry('fixed:actions')]);
    expect((await save([entry('fixed:week')], president)).code).toBe('');
    expect((await read(president, 'vp')).value.customized).toBe(false);
    expect((await save([], president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: [] });
    expect((await save(null, president)).code).toBe('');
    expect((await read(president)).value).toMatchObject({ customized: false, entries: [] });
    expect((await read(president, 'vp')).value.customized).toBe(true);
  });

  // The result after the role filter decides, whichever row the list came from.
  it('shows the standard Pulse when no card of the stored list is left for the hat (#15500)', async () => {
    const store = (entries) => fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [president, org, chapter, JSON.stringify(entries)]);
    const old = [entry('fixed:membership', true)];
    await store(old);
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: old });
    const other = (await read(president)).value;
    expect(other).toMatchObject({ customized: false, entries: [] });
    expect(other.options).toContain('fixed:poll');
    expect(other.options).not.toContain('fixed:membership');
    // The hat's own list, once its only chart is removed.
    const mine = await chart(president);
    expect((await save([entry(mine)], president)).code).toBe('');
    await fixture('update private.pulse_saved_charts set deleted_at=now() where id=$1', [mine.slice(6)]);
    expect((await read(president)).value).toMatchObject({ customized: false, entries: [] });
    expect((await db.query('select hat, entries from private.pulse_layouts where owner_id=$1 order by hat', [president])).rows)
      .toEqual([{ hat: 'legacy', entries: old }, { hat: 'member', entries: [entry(mine)] }]);
  });

  it('keeps a layout the person emptied empty, on the old shared row and on the hat\'s own (#15500)', async () => {
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy','[]')", [president, org, chapter]);
    for (const hat of ['vp', 'member']) expect((await read(president, hat)).value, hat).toMatchObject({ customized: true, entries: [] });
    expect((await save([], president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: [] });
  });

  it('keeps an explicit reset over an old layout that still has cards for the hat (#15500)', async () => {
    const old = [entry('fixed:membership', true)];
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [president, org, chapter, JSON.stringify(old)]);
    expect((await read(president, 'vp')).value).toMatchObject({ customized: true, entries: old });
    expect((await save(null, president, 'vp')).code).toBe('');
    expect((await read(president, 'vp')).value).toMatchObject({ customized: false, entries: [] });
    expect((await db.query("select entries from private.pulse_layouts where owner_id=$1 and hat='vp'", [president])).rows).toEqual([{ entries: null }]);
  });

  it('never treats legacy as a selectable role or modifies the legacy row on a refused edit', async () => {
    const old = [entry('fixed:membership', true), entry('fixed:poll')];
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [president, org, chapter, JSON.stringify(old)]);
    expect((await read(president, 'legacy')).code).toBe('42501');
    expect((await save(null, president, 'legacy')).code).toBe('42501');
    expect((await save([entry('fixed:access')], president, 'vp')).code).toBe('42501');
    expect((await save([], president, 'member')).code).toBe('');
    expect((await read(president, 'member')).value).toMatchObject({ customized: true, entries: [] });
    expect((await read(president, 'vp')).value.entries).toEqual(old);
    expect((await db.query('select hat from private.pulse_layouts where owner_id=$1 order by hat', [president])).rows)
      .toEqual([{ hat: 'legacy' }, { hat: 'member' }]);
  });

  it('withdraws removed built charts at read time without changing their definitions', async () => {
    const key = await chart(member);
    await save([entry(key), entry('fixed:actions')]);
    await fixture('update private.pulse_saved_charts set deleted_at=now() where id=$1', [key.slice(6)]);
    const result = await read();
    expect(result.value.entries).toEqual([entry('fixed:actions')]);
    expect(result.value.options).not.toContain(key);
  });

  it('includes only the requested account owner in the private account export projection', async () => {
    const entries = [entry('fixed:actions', true)];
    await save(entries);
    await save([entry('fixed:poll')], peer);
    const result = await db.query("select private.account_lifecycle_export_additional_domains($1)->'pulse_layouts' v", [member]);
    expect(result.rows[0].v).toEqual([{ owner_id: member, organization_id: org, chapter_id: chapter, hat: 'member', entries, board: null, share_id: null, shared_at: null }]);
    const payout = `referral-${randomUUID()}`;
    await fixture('insert into private.member_referral_payouts_waiting(award_key,referrer_user_id) values($1,$2)', [payout,member]);
    const exported = (await db.query("select private.account_lifecycle_export_additional_domains($1)->'member_referral_payouts_waiting' v", [member])).rows[0].v;
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({award_key:payout,referrer_user_id:member});
    expect((await db.query("select private.account_lifecycle_export_additional_domains($1)->'member_referral_payouts_waiting' v", [peer])).rows[0].v).toEqual([]);
  });

  it('bounds keys and entries and rejects extra fields, duplicates and wrong JSON types atomically', async () => {
    const entries = [entry('fixed:actions')]; await save(entries);
    const invalid = [{}, null, 'x', [null], [{ key: 'fixed:poll' }], [{ ...entry('fixed:poll'), figures: [1] }],
      [entry('fixed:poll'), entry('fixed:poll', true)], [{ key: 3, pinned: true }], [{ key: 'fixed:poll', pinned: 'true' }],
      [entry('x'.repeat(81))], [entry('')], [entry('fixed:poll\n')], Array.from({ length: 65 }, (_, i) => entry(`fixed:k${i}`)),
      [entry('x'.repeat(17000))]];
    // SQL NULL is the intentional reset operation; JSON null is invalid.
    for (const value of invalid) {
      const result = await as(member, 'select public.save_pulse_layout($1,$2) v', [chapter, JSON.stringify(value)]);
      expect(result, JSON.stringify(value)?.slice(0, 100)).toEqual({ code: '22023', message: 'invalid layout' });
      expect((await read()).value.entries).toEqual(entries);
    }
    expect(await save([entry('x'.repeat(80))])).toEqual({ code: '42501', message: 'layout unavailable' });
  });

  it('requires assured sessions, current membership and no anonymous or service-role grants', async () => {
    expect((await as(member, 'select public.get_pulse_layout($1) v', [chapter], 'aal1')).code).toBe('42501');
    expect((await as(member, 'select public.save_pulse_layout($1,\'[]\') v', [chapter], 'aal1')).code).toBe('42501');
    for (const role of ['anon', 'service_role']) {
      const acl = await db.query("select has_function_privilege($1,'public.get_pulse_layout(text,text)','execute') r,has_function_privilege($1,'public.save_pulse_layout(text,jsonb,text)','execute') w,has_table_privilege($1,'private.pulse_layouts','select') t", [role]);
      expect(acl.rows[0]).toEqual({ r: false, w: false, t: false });
    }
    await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [member]);
    expect((await read()).code).toBe('42501');
    expect((await save([])).code).toBe('42501');
  });

  const rollbackBody = () => readFileSync(new URL('../supabase/rollback/20261221015000_pulse_layouts_per_hat.sql', import.meta.url), 'utf8')
    .split('\n').filter((line) => !/^\s*(begin|commit);\s*$/iu.test(line)).join('\n');
  const migrationBody = () => readFileSync(new URL('../supabase/migrations/20261221015000_pulse_layouts_per_hat.sql', import.meta.url), 'utf8')
    .replace(/do \$preflight\$[\s\S]*?\$preflight\$;/u, '')
    .split('\n').filter((line) => !/^\s*(begin|commit);\s*$/iu.test(line)).join('\n');
  const shape = async () => (await db.query(`select
      (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'private.pulse_layouts'::regclass and contype = 'p') as key,
      exists(select 1 from pg_attribute where attrelid = 'private.pulse_layouts'::regclass and attname = 'hat' and not attisdropped) as has_hat,
      (select pg_catalog.md5(prosrc) from pg_proc where oid = 'public.get_pulse_layout(text,text)'::regprocedure) as reader,
      (select pg_catalog.md5(pg_catalog.pg_get_functiondef(oid)) from pg_proc where oid = 'private.account_lifecycle_export_additional_domains(uuid)'::regprocedure) as exporter`)).rows[0];

  // #14614 adds the website board and share columns on top and replaces the
  // same three functions, so it is unwound first and applied again last.
  const unwrapped = (text) => text.split('\n').filter((line) => !/^\s*(begin|commit);\s*$/iu.test(line)).join('\n');
  const boardRollback = () => unwrapped(readFileSync(new URL('../supabase/rollback/20261221021000_pulse_web_board_layout.sql', import.meta.url), 'utf8'));
  const boardMigration = () => unwrapped(readFileSync(new URL('../supabase/migrations/20261221021000_pulse_web_board_layout.sql', import.meta.url), 'utf8'));

  // 20261221024000 replaces the reader once more (#15500), so it goes first.
  const readerRollback = () => unwrapped(readFileSync(new URL('../supabase/rollback/20261221024000_stale_screens_keep_newer_connection_and_pattern_review.sql', import.meta.url), 'utf8'));
  const readerMigration = () => unwrapped(readFileSync(new URL('../supabase/migrations/20261221024000_stale_screens_keep_newer_connection_and_pattern_review.sql', import.meta.url), 'utf8'));

  // The Home switches (#13235) re-emit the account exporter too, so they go before both.
  const homeRollback = () => unwrapped(readFileSync(new URL('../supabase/rollback/20261221041000_home_switches_saved_to_account.sql', import.meta.url), 'utf8'));
  const homeMigration = () => unwrapped(readFileSync(new URL('../supabase/migrations/20261221041000_home_switches_saved_to_account.sql', import.meta.url), 'utf8'));

  // #9491 replaces the export once more, so it goes before all of them and comes back last.
  const bySuffix = (folder, suffix) => {
    const [name] = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((file) => file.endsWith(suffix));
    return unwrapped(readFileSync(new URL(`../supabase/${folder}/${name}`, import.meta.url), 'utf8'));
  };
  const placements = (folder) => bySuffix(folder, '_group_placements_and_settings_screen.sql');
  // #16131 replaces the pattern review of the reader's file, so it goes before them all and comes back last.
  const caseWords = (folder) => bySuffix(folder, '_case_words_and_changes_ask_who_can_open_the_case.sql');

  it('rolls the per-hat layout back only while every row is legacy, then reapplies (#15500)', async () => {
    const installed = await shape();
    await db.query('savepoint board_round');
    // What stands on #16131 goes first of all, newest first, and comes back last.
    for (const name of [...filesAfterCaseWords()].reverse()) await db.query(bySuffix('rollback', name));
    await db.query(caseWords('rollback'));
    // #16383 changes the group search of the next file, so it comes off first. Nothing here reads it again.
    for (const suffix of ['_name_searches_nothing_left_after_folding.sql', '_name_searches_in_a_very_large_chapter.sql', '_name_searches_accent_typed_alone.sql']) await db.query(bySuffix('rollback', suffix));
    await db.query(placements('rollback'));
    await db.query(homeRollback());
    await db.query(readerRollback());
    await db.query(boardRollback());
    const before = await shape();
    expect(before.reader).not.toBe(installed.reader);
    expect(before.has_hat).toBe(true);
    const legacy = [entry('fixed:actions')];
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [member, org, chapter, JSON.stringify(legacy)]);
    await db.query('savepoint rollback_round');
    await db.query(rollbackBody());
    const rolled = await shape();
    expect(rolled.has_hat).toBe(false);
    expect(rolled.key).toBe('PRIMARY KEY (owner_id, chapter_id)');
    expect(rolled.reader).not.toBe(before.reader);
    expect(rolled.exporter).not.toBe(before.exporter);
    expect((await db.query('select entries from private.pulse_layouts where owner_id=$1', [member])).rows[0].entries).toEqual(legacy);
    expect((await read()).value).toMatchObject({ customized: true, entries: legacy });
    await db.query(migrationBody());
    const again = await shape();
    expect(again).toEqual(before);
    expect((await db.query("select hat, entries from private.pulse_layouts where owner_id=$1", [member])).rows).toEqual([{ hat: 'legacy', entries: legacy }]);
    expect((await read()).value).toMatchObject({ customized: true, entries: legacy });
    await db.query(boardMigration());
    await db.query(readerMigration());
    await db.query(homeMigration());
    await db.query(placements('migrations'));
    await db.query(caseWords('migrations'));
    for (const name of filesAfterCaseWords()) await db.query(bySuffix('migrations', name));
    expect(await shape()).toEqual(installed);
    expect((await read()).value).toMatchObject({ customized: true, shared: false, entries: legacy });
    await db.query('rollback to savepoint rollback_round');
    expect(await shape()).toEqual(before);
    await db.query('rollback to savepoint board_round');
    expect(await shape()).toEqual(installed);
  });

  it('refuses the rollback with 55000 when any layout row belongs to a hat (#15500)', async () => {
    await save([entry('fixed:week')]);
    const before = await shape();
    await db.query('savepoint lossy');
    let refused = null;
    try { await db.query(rollbackBody()); }
    catch (error) { refused = error; await db.query('rollback to savepoint lossy'); }
    expect(refused?.code).toBe('55000');
    expect(refused?.message).toMatch(/refusing to discard per-hat writes/);
    expect(await shape()).toEqual(before);
    expect((await db.query("select hat from private.pulse_layouts where owner_id=$1", [member])).rows).toEqual([{ hat: 'member' }]);
  });

  it('gives a Regional rep the standard Pulse even when a legacy layout row exists, and fails if that condition is lost (#15500)', async () => {
    const root = randomUUID(); const region = randomUUID(); const chapterGroup = randomUUID();
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values($2,$1,null,'Union','union',null),($3,$1,$2,'Region','region',null),($4,$1,$3,'Chapter','chapter',$5)", [org, root, region, chapterGroup, chapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'regional_rep',$3)", [org, member, admin]);
    await fixture("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values($1,$2,'regional_rep',$3)", [org, member, region]);
    const old = [entry('fixed:membership', true), entry('fixed:actions')];
    await fixture("insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,'legacy',$4)", [member, org, chapter, JSON.stringify(old)]);
    const result = await read(member, 'regional_rep');
    expect(result.code).toBe('');
    expect(result.value).toMatchObject({ customized: false, entries: [] });
    const source = (await db.query("select prosrc from pg_proc where oid = 'public.get_pulse_layout(text,text)'::regprocedure")).rows[0].prosrc;
    expect(source).toContain("p_hat <> 'regional_rep'");
    await db.query('savepoint lost_condition');
    await db.query(`create or replace function public.get_pulse_layout(p_chapter_id text,p_hat text default 'member')
      returns jsonb language plpgsql security definer set search_path = '' as $function$
      ${source.replace("and p_hat <> 'regional_rep' and", 'and')}
      $function$`);
    const lost = await read(member, 'regional_rep');
    await db.query('rollback to savepoint lost_condition');
    expect(lost.value?.customized).not.toBe(false);
  });
});
