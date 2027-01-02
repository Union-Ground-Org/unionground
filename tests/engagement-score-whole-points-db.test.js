// @vitest-environment node
// #15725: the Engagement score on the phones and the website's average
// engagement, in whole points. The proof plays a reader who knows every
// survey but one person's last one: it lists every number of surveys that fits
// what was sent, with the website's function before 20261221067139 and with
// the one it installs, in the smallest chapter that has an average (25 members).
// It is one example, not a proof that no other numbers ever fit only once. The
// phone, in its smallest chapter (67 members), hides such a score or its parts.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const WEBSITE = ['supabase/migrations/20261218175000_regional_rep_delegation.sql', 'get_organization_analytics_snapshot'];
const FLOOR = 25;
function definition([file, name]) {
  const found = readFileSync(file, 'utf8').match(new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\$function\\$[\\s\\S]*?\\$function\\$;?`, 'i'));
  return found[0].replace(/^create (?:or replace )?function/i, 'create or replace function').replace(/;?$/, ';');
}
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live('the engagement score in whole points on a disposable database (#15725)', () => {
  const org = randomUUID(), chapter = `whole-${org}`, admin = randomUUID(), session = randomUUID();
  const people = Array.from({ length: 80 }, () => randomUUID());
  let db, zone, monthStart;
  const value = async (sql, args = []) => (await db.query(sql, args)).rows[0].v;
  async function fixture(sql, args = []) {
    await db.query('set local session_replication_role = replica');
    await db.query(sql, args);
    await db.query('set local session_replication_role = origin');
  }
  async function asAdmin(sql, args = []) {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, role: 'authenticated', aal: 'aal2', session_id: session })]);
    await db.query('set local role authenticated');
    try { return await value(sql, args); } finally { await db.query('reset role'); }
  }
  const day = (days) => new Date(Date.parse(`${monthStart}T12:00:00Z`) + days * 86400000).toISOString();
  const record = (users, kind, days) => fixture(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
    select $1,u,$2,$3,'item:'||$6||case when $3 in ('qa_contribution','authorized_contact') then u::text else '' end,$4::timestamptz from unnest($5::uuid[]) u`, [org, chapter, kind, day(days), users, randomUUID()]);
  const members = (count) => fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where chapter_id=$1 and user_id=any($2::uuid[])", [chapter, people.slice(count - 1)]);
  const phone = () => asAdmin("select public.get_pulse_engagement_score($1,'admin') v", [chapter]);
  const website = async () => (await asAdmin('select public.get_organization_analytics_snapshot() v')).series.find((row) => row.chapterId === chapter).engagementMean;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'whole-points-proof' });
    await db.connect();
    await db.query('begin');
    await db.query("set local statement_timeout='60s'");
    const users = [admin, ...people];
    await db.query("insert into auth.users(id,email) select u,u::text||'@example.invalid' from unnest($1::uuid[]) u", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Tamarack whole points proof')", [org]);
    await fixture('insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,997921)', [chapter, org]);
    await fixture('update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])', [users, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $2,u,'active' from unnest($1::uuid[]) u on conflict do nothing", [users, org]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select u,$2,'active',true,now() from unnest($1::uuid[]) u on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, chapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'admin',$2)", [org, admin]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
    zone = await value('select private.group_time_zone($1,$2) v', [org, chapter]);
    monthStart = await value("select (date_trunc('month',private.local_day($1)::timestamp) - interval '1 month')::date::text v", [zone]);
  }, 120000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('rollback to savepoint scenario'); await db.query('reset role'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  // Everyone sent in one survey, all but one a second, and the last one's
  // second came in another week: the one week that is hidden.
  async function surveys(count) {
    await members(count);
    const all = [admin, ...people.slice(0, count - 1)];
    await record(all, 'survey_response', 2);
    await record(all.slice(1), 'survey_response', 9);
    await record(all.slice(0, 1), 'survey_response', 16);
    return { all, shown: count + count - 1 };
  }
  // Every size of the hidden week that fits: it is not empty and under the floor.
  const sizes = (shown, fits) => Array.from({ length: FLOOR - 1 }, (_, n) => n + 1).filter((hidden) => fits(shown + hidden));
  const tenth = (number) => Math.round((number + 1e-9) * 10) / 10, whole = (number) => Math.round(number + 1e-9);

  it('hides on the phone what a score to a tenth would give away: one survey of one person', async () => {
    const count = 67, { all, shown } = await surveys(count);
    // To a tenth, only one survey would fit beside the ones that are shown.
    const part = (number) => number * (10 / 3) / count;
    expect(sizes(shown, (number) => tenth(part(number)) === tenth(part(shown + 1))).length).toBeLessThanOrEqual(2);
    await db.query('savepoint alone');
    expect(await phone()).toEqual({ state: 'withheld' });
    await db.query('rollback to savepoint alone');
    // Among enough other activity the score shows, without its parts.
    await record(all.slice(0, 40), 'authorized_contact', 2);
    const answer = await phone();
    expect(answer).toMatchObject({ state: 'ready', parts: null });
    expect(Number.isInteger(answer.score)).toBe(true);
  });

  it('leaves at least five on the website, where the smallest chapter had one', async () => {
    const count = 25, { shown } = await surveys(count), part = (number) => number * (10 / 3) / count;
    await db.query('savepoint before');
    await db.query(definition(WEBSITE));
    const before = Number(await website());
    expect(sizes(shown, (number) => tenth(part(number)) === before)).toEqual([1]);
    await db.query('rollback to savepoint before');
    const after = Number(await website());
    const fits = sizes(shown, (number) => whole(part(number)) === after);
    expect(fits).toContain(1);
    expect(fits.length).toBeGreaterThanOrEqual(5);
  });

  it('sends whole numbers only, the same on both', async () => {
    const kinds = ['meeting_check_in', 'qa_contribution', 'poll_vote', 'survey_response', 'event_rsvp', 'authorized_contact'];
    await members(71);
    const all = [admin, ...people.slice(0, 70)];
    for (const [index, kind] of kinds.entries()) for (let n = 0; n <= index; n += 1) await record(all.slice(index * 3), kind, 3 + n);
    const answer = await phone();
    expect(answer.parts).toHaveLength(6);
    for (const { points } of answer.parts) expect(Number.isInteger(points)).toBe(true);
    expect(answer.parts.some(({ points }) => points > 0)).toBe(true);
    // Each is made from its own tenth, so the parts may add up to a little more or less.
    expect(Math.abs(answer.score - answer.parts.reduce((sum, { points }) => sum + points, 0))).toBeLessThanOrEqual(3);
    expect(await website()).toBe(answer.score);
    const stored = (await db.query("select figure from private.pulse_answers where organization_id=$1 and chart='engagement-score' and state='ready'", [org])).rows;
    expect(stored.length).toBeGreaterThan(0);
    for (const { figure } of stored) expect(Number.isInteger(Number(figure))).toBe(true);
  });

  // So no reader can learn more from the new number than from the old one, in one look or in many.
  it('makes the website average from the tenth it sent before, whatever people did', async () => {
    let seed = 15725; const seen = new Set();
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    await members(43);
    const all = [admin, ...people.slice(0, 42)];
    for (let round = 0; round < 15; round += 1) {
      for (const kind of ['meeting_check_in', 'poll_vote', 'survey_response', 'qa_contribution']) await record(all.slice(Math.floor(random() * 42)), kind, 1 + round);
      const after = await website();
      await db.query('savepoint before');
      await db.query(definition(WEBSITE));
      const before = Number(await website());
      await db.query('rollback to savepoint before');
      expect(after).toBe(Math.round(before));
      seen.add(before);
    }
    expect([...seen].some((value) => !Number.isInteger(value))).toBe(true);
    expect(seen.size).toBeGreaterThan(5);
  });

  it('never takes the website average away: it shows with nothing, one record or everything shown', async () => {
    await members(25);
    const all = [admin, ...people.slice(0, 24)];
    expect(await website()).toBe(0);
    await record([admin], 'poll_vote', 3);
    expect(await website()).toBe(0);
    for (const days of [2, 9, 16]) await record(all, 'survey_response', days);
    expect(await website()).toBe(10);
  });

  it('keeps the website average empty under the floor', async () => {
    await members(24);
    await record([admin, ...people.slice(0, 23)], 'poll_vote', 3);
    expect(await website()).toBeNull();
  });
});
