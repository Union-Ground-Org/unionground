// @vitest-environment node
// #16622: "Cases your role may read" is offered only to a role that can read a
// case. The President of one chapter can read none, so the card said 0 for
// months in which the chapter had cases.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const HELPER = 'private.pulse_hat_reads_cases(uuid,text)';
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const cases = { version: 1, measure: 'visible_cases', breakdown: 'month', period: '12m', form: 'bars' };
const REFUSED = { code: '42501', message: 'chart unavailable' };

live('the Pulse cases card by role on an owned disposable database (#16622)', () => {
  let db, org, chapter, quiet, president, quietPresident, orgPresident, chapterAdmin, chapterAdvisor, steward, coordinator, admin, advisor, both, owners, month;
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
      return { code: '', value: result.rows[0]?.v };
    } catch (error) {
      await db.query('rollback to savepoint request');
      return { code: error.code, message: error.message };
    }
  }
  const preview = (user, hat, extra = {}) => as(user, 'select public.preview_pulse_chart($1,$2) v', [{ ...cases, ...extra }, hat]);
  const measures = async (user, hat) => (await as(user, 'select public.pulse_chart_options($1) v', [hat])).value.measures;
  const board = async (user, hat, where = chapter) => (await as(user, 'select public.get_pulse_board($1,$2) v', [where, hat])).value.options;
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
  const readable = async (user) => {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2', session_id: sessions.get(user) })]);
    return one('select count(*) filter (where private.casework_staff_can_access(id))::int v from public.member_cases where organization_id=$1', [org]);
  };
  const file = (ids, at) => fixture(`insert into public.member_cases(id,user_id,reference,title,case_type,organization_id,chapter_id,status,step,created_at)
    select gen_random_uuid(),id,'ROLE-'||left(gen_random_uuid()::text,8),'Fictional filing','Safety',$1,$2,'active','Intake',$4::timestamptz from unnest($3::uuid[]) id`, [org, chapter, ids, at]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'pulse-cases-card-by-role-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '30s'");
    org = randomUUID(); chapter = `cases-card-${org}`; quiet = `cases-card-quiet-${org}`;
    owners = Array.from({ length: 30 }, () => randomUUID());
    const staff = Array.from({ length: 10 }, () => randomUUID());
    [president, quietPresident, orgPresident, chapterAdmin, chapterAdvisor, steward, coordinator, admin, advisor, both] = staff;
    const users = [...owners, ...staff], home = (id) => (id === quietPresident ? quiet : chapter);
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack cases card proof')", [org]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Cases card',$1,915801,$3),($2,'Quiet chapter',$2,915802,$3)", [chapter, quiet, org]);
    for (const user of users) await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [user, home(user)]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, org]);
    for (const user of users) await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [user, home(user)]);
    for (const [user, role] of [[president, 'vp'], [quietPresident, 'vp'], [chapterAdmin, 'admin'], [chapterAdvisor, 'advisor'], [steward, 'steward'], [coordinator, 'coordinator'], [both, 'vp'], [both, 'coordinator']]) {
      await fixture('insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing', [user, role, home(user)]);
      await fixture('insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)', [user, role, home(user)]);
    }
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'vp',$3),($1,$3,'admin',$3),($1,$4,'advisor',$3)", [org, orgPresident, admin, advisor]);
    for (const user of staff) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
    const at = await one("select (date_trunc('month', now() at time zone 'America/New_York') - interval '20 days') at time zone 'America/New_York' v");
    month = await one("select to_char($1::timestamptz at time zone 'America/New_York','YYYY-MM') v", [at]);
    await file(owners, at);
  }, 60000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('never tells the President of one chapter 0 for a month that had cases: the card is not offered', async () => {
    const desk = await as(president, 'select public.get_vp_overview() v');
    expect(desk.code, desk.message).toBe('');
    expect(desk.value.activeGrievances).toBe(30);
    expect(await measures(president, 'vp')).toEqual(['my_actions', 'published_actions', 'meeting_turnout']);
    expect(await board(president, 'vp')).not.toContain('measure:visible_cases');
    for (const extra of [{}, { period: '3m' }, { caseType: 'Safety' }]) expect(await preview(president, 'vp', extra)).toEqual(REFUSED);
    expect(await as(president, "select public.save_pulse_chart(null,'Cases',$1,'personal',false,false,'vp') v", [cases])).toEqual(REFUSED);
    expect(await as(president, 'select public.save_pulse_board($1,$2,$3) v', [chapter, JSON.stringify([{ key: 'measure:visible_cases', pinned: true }]), 'vp']))
      .toEqual({ code: '42501', message: 'layout unavailable' });
  });

  it('keeps a chart saved earlier in the list as unavailable, without figures, and lets its owner archive it', async () => {
    const id = randomUUID();
    await fixture("insert into private.pulse_saved_charts(id,organization_id,chapter_id,owner_id,title,spec,scope,pinned,home) values($1,$2,$3,$4,'Cases by month',$5,'personal',true,true)", [id, org, chapter, president, cases]);
    const list = await as(president, "select public.list_pulse_charts('vp') v");
    expect(list).toMatchObject({ code: '', value: [{ id, unavailable: true, owned: true }] });
    expect(list.value[0]).not.toHaveProperty('figures');
    expect((await as(president, 'select public.read_pulse_chart($1,$2) v', [id, 'vp'])).code).toBe('42501');
    const layout = await as(president, "select public.get_pulse_layout($1,'vp') v", [chapter]);
    expect(layout.value.options).not.toContain(`saved:${id}`);
    expect((await as(president, 'select public.remove_pulse_chart($1,false) v', [id])).code).toBe('');
  });

  it('answers a chapter with no cases the same way, so the refusal tells nothing about cases', async () => {
    expect(await measures(quietPresident, 'vp')).toEqual(await measures(president, 'vp'));
    expect(await preview(quietPresident, 'vp')).toEqual(await preview(president, 'vp'));
    // There 0 is the truth, and a President of the whole organization reads it.
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [orgPresident, quiet]);
    await db.query('update public.member_profiles set chapter_id=$2 where id=$1', [orgPresident, quiet]);
    const none = await preview(orgPresident, 'vp');
    expect(none).toMatchObject({ code: '', value: { withheld: false } });
    expect(none.value.rows).toHaveLength(12);
    expect(none.value.rows.every((row) => row.value === 0)).toBe(true);
  });

  it('keeps the card, its counts and the floor for a President with the organization role', async () => {
    expect(await measures(orgPresident, 'vp')).toContain('visible_cases');
    expect(await board(orgPresident, 'vp')).toContain('measure:visible_cases');
    const shown = await preview(orgPresident, 'vp');
    expect(shown).toMatchObject({ code: '', value: { withheld: false, privacyFloor: 25 } });
    expect(shown.value.rows.find((row) => row.label === month)).toEqual({ label: month, value: 30 });
    expect(shown.value).not.toHaveProperty('finishedWeeks');
    // A month of three cases reads as withheld, as a whole and with its reason, never as 0.
    await file(owners.slice(0, 3), await one("select (date_trunc('month', now() at time zone 'America/New_York') - interval '3 months' + interval '9 days') at time zone 'America/New_York' v"));
    expect(await preview(orgPresident, 'vp')).toMatchObject({ code: '', value: { withheld: true, rows: [], privacyFloor: 25 } });
  });

  it('follows the role that is open for somebody who is President of the chapter and its Grievance coordinator', async () => {
    // They may read the cases, but only the coordinator role says so: the President's desk never offers the card.
    expect(await readable(both)).toBe(30);
    expect(await measures(both, 'vp')).toEqual(await measures(president, 'vp'));
    expect(await board(both, 'vp')).not.toContain('measure:visible_cases');
    expect(await preview(both, 'vp')).toEqual(REFUSED);
    expect(await measures(both, 'coordinator')).toContain('visible_cases');
    expect(await board(both, 'coordinator')).toContain('measure:visible_cases');
    const shown = await preview(both, 'coordinator');
    expect(shown).toMatchObject({ code: '', value: { withheld: false } });
    expect(shown.value.rows.find((row) => row.label === month)).toEqual({ label: month, value: 30 });
  });

  it('follows the reach of each role, and opens no case to anybody', async () => {
    const offered = {};
    for (const [name, user, hat] of [['president', president, 'vp'], ['chapterAdmin', chapterAdmin, 'admin'], ['chapterAdvisor', chapterAdvisor, 'advisor'],
      ['orgPresident', orgPresident, 'vp'], ['admin', admin, 'admin'], ['advisor', advisor, 'advisor'], ['steward', steward, 'steward'], ['coordinator', coordinator, 'coordinator'], ['member', president, 'member']]) {
      offered[name] = (await measures(user, hat)).includes('visible_cases');
    }
    expect(offered).toEqual({ president: false, chapterAdmin: false, chapterAdvisor: false, orgPresident: true, admin: true, advisor: true, steward: true, coordinator: true, member: false });
    // The three it leaves out could read none before either.
    for (const user of [president, chapterAdmin, chapterAdvisor]) expect(await readable(user)).toBe(0);
    for (const user of [orgPresident, admin, advisor]) expect(await readable(user)).toBe(30);
    for (const role of ['anon', 'authenticated', 'service_role']) expect(await one('select has_function_privilege($1,$2,\'execute\') v', [role, HELPER])).toBe(false);
  });
});
