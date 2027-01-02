// @vitest-environment node
// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 4a): first-party error reports on a disposable database.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live('first-party error reports on an owned disposable database', () => {
  let db, org, chapter, member, outsider;
  const sessions = new Map();
  async function fixture(sql, values = []) {
    await db.query('savepoint fixture_write');
    await db.query('set local session_replication_role = replica');
    try { return await db.query(sql, values); }
    catch (error) { await db.query('rollback to savepoint fixture_write'); throw error; }
    finally { await db.query('set local session_replication_role = origin'); }
  }
  async function as(user, sql, values = [], role = 'authenticated') {
    await db.query('savepoint request');
    try {
      const claims = user ? { sub: user, role, aal: 'aal1', session_id: sessions.get(user) } : { role };
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
      await db.query(`set local role ${role}`);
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
  const record = (user, report, role = 'authenticated') => as(user, 'select public.record_client_error($1) v', [report], role);
  const switchCapture = (on) => db.query('select private.set_troubleshooting_capture($1)', [on]);
  const rows = async () => (await db.query('select * from private.client_error_reports order by id')).rows;
  const report = (overrides = {}) => ({
    session: randomUUID(), platform: 'web', version: '7045e6c7889', page: 'w.messages', error: 'TypeError',
    message: 'Cannot read properties of undefined', request: randomUUID(), status: 500, endpoint: 'rpc/send_member_message',
    trail: [{ t: 0, kind: 'screen', page: 'w.messages' }, { t: 4, kind: 'press', page: 'w.messages', control: 'send-message' }],
    ...overrides,
  });

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: 'client-error-reports-rollback-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '15s'");
    org = randomUUID(); chapter = `errors-${org}`;
    [member, outsider] = [randomUUID(), randomUUID()];
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [[member, outsider]]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Tamarack error report proof')", [org, `errors-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Error proof',$1,180101,$2)", [chapter, org]);
    await db.query('update public.member_profiles set chapter_id = $2 where id = $1', [member, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, member]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [member, chapter]);
    for (const user of [member, outsider]) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [session, user]);
    }
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('starts off: nothing is stored until the switch is turned on', async () => {
    expect((await db.query('select enabled from private.troubleshooting_capture_switch')).rows).toEqual([{ enabled: false }]);
    expect((await record(member, report())).value).toEqual({ recorded: false, reason: 'off' });
    expect(await rows()).toEqual([]);
  });

  it('stores a report with the caller organization and no account id', async () => {
    await switchCapture(true);
    const sent = report();
    expect((await record(member, sent)).value).toEqual({ recorded: true });
    const [row] = await rows();
    expect(row).toMatchObject({
      session_id: sent.session, organization_id: org, platform: 'web', app_version: '7045e6c7889', page_id: 'w.messages',
      error_class: 'TypeError', message: 'Cannot read properties of undefined', request_id: sent.request, http_status: 500,
      endpoint: 'rpc/send_member_message',
    });
    expect(Object.values(row).map(String).join(' ')).not.toContain(member);
    const columns = (await db.query("select column_name from information_schema.columns where table_schema='private' and table_name='client_error_reports'")).rows.map((r) => r.column_name);
    expect(columns).not.toEqual(expect.arrayContaining(['user_id']));
  });

  it('stores no organization for a caller outside any active organization', async () => {
    await switchCapture(true);
    expect((await record(outsider, report())).value).toEqual({ recorded: true });
    expect((await rows())[0].organization_id).toBeNull();
  });

  it('refuses callers who are not signed in, and no role can read or write the table directly', async () => {
    await switchCapture(true);
    expect((await record(null, report(), 'anon')).code).toBe('42501');
    for (const role of ['anon', 'authenticated']) {
      expect((await as(member, 'select count(*) v from private.client_error_reports', [], role)).code).toBe('42501');
      expect((await as(member, 'select private.set_troubleshooting_capture(true) v', [], role)).code).toBe('42501');
    }
  });

  it('rejects a malformed report instead of storing part of it', async () => {
    await switchCapture(true);
    for (const bad of [
      report({ session: 'not-a-uuid' }), report({ platform: 'desktop' }), report({ page: '/m/cases/123' }),
      report({ page: 'w.Cases' }), report({ error: 'Error: with spaces' }), report({ version: '' }),
    ]) expect((await record(member, bad)).value).toEqual({ recorded: false, reason: 'invalid' });
    expect(await rows()).toEqual([]);
  });

  it('scrubs addresses, ids, numbers and links from the message, and bounds it', async () => {
    await switchCapture(true);
    const id = randomUUID();
    await record(member, report({ message: `Failed for person@example.org case ${id} member 1234567 at https://unionground.org/m/cases/9?x=1 call (503) 555-01 or 503 555 01 via unionground.org/m/people/ada ${'x'.repeat(300)}` }));
    const { message } = (await rows())[0];
    expect(message).not.toMatch(/person@example\.org|1234567|unionground\.org|555|m\/people/u);
    expect(message).not.toContain(id);
    expect(message).toContain('[email]');
    expect(message.length).toBeLessThanOrEqual(160);
  });

  it('keeps only known trail keys and patterns, never typed text or values', async () => {
    await switchCapture(true);
    await record(member, report({ trail: [
      ...Array.from({ length: 40 }, (_, i) => ({ t: i, kind: 'screen', page: 'w.home' })),
      { t: 41, kind: 'submit', page: 'w.messages', control: 'send-message', value: 'Dear steward, my supervisor said…', text: 'secret' },
      { t: 42, kind: 'request-failed', page: 'w.messages', endpoint: 'rpc/send_member_message', status: 503, ms: 812, request: '0f3c2a4e-1111-4abc-8def-0123456789ab' },
      { t: 43, kind: 'press', page: 'w.messages', control: 'Send to Jane Doe' },
      { t: 44, kind: 'typed', page: 'w.messages' },
      { t: 45, kind: 'screen', page: '/m/cases/abc' },
      'a string entry',
      { t: 47, kind: 'press', page: 'w.messages', control: 'member-5035550123', endpoint: 'rpc/x/12345' },
    ] }));
    const { trail } = (await rows())[0];
    // The last 30 elements are kept (the steps nearest the failure); the
    // invalid ones among them are dropped, so the newest valid steps end it.
    expect(trail.slice(-4)).toEqual([
      { t: 41, kind: 'submit', page: 'w.messages', control: 'send-message' },
      { t: 42, kind: 'request-failed', page: 'w.messages', endpoint: 'rpc/send_member_message', status: 503, ms: 812, request: '0f3c2a4e-1111-4abc-8def-0123456789ab' },
      { t: 43, kind: 'press', page: 'w.messages' },
      { t: 47, kind: 'press', page: 'w.messages' },
    ]);
    expect(trail[0]).toEqual({ t: 17, kind: 'screen', page: 'w.home' });
    expect(trail).toHaveLength(27);
    expect(trail.length).toBeLessThanOrEqual(30);
    expect(JSON.stringify(trail)).not.toMatch(/Dear steward|secret|Jane Doe|typed|\/m\/cases|5035550123|rpc\/x\/12345/u);
  });

  it('keeps a full trail under the column bound and still records it, dropping the oldest steps', async () => {
    await switchCapture(true);
    const long = (letter, size) => letter.repeat(size);
    const full = Array.from({ length: 30 }, (_, i) => ({
      t: i, kind: 'request-failed', page: `w.${long('a', 60)}-${i}`, control: long('c', 60), endpoint: `rpc/${long('e', 70)}`,
      status: 503, ms: 999999, request: '0f3c2a4e-1111-4abc-8def-0123456789ab', error: long('E', 60),
    }));
    expect((await record(member, report({ trail: full }))).value).toEqual({ recorded: true });
    const size = (await db.query('select pg_column_size(trail) v, jsonb_array_length(trail) n, trail->-1->>\'t\' last from private.client_error_reports')).rows[0];
    expect(size.v).toBeLessThanOrEqual(8000);
    expect(size.n).toBeLessThan(30);
    expect(size.last).toBe('29');
  });

  it('limits one organization to 300 reports a minute whatever session ids its callers choose', async () => {
    await switchCapture(true);
    await fixture(`insert into private.client_error_reports(session_id,organization_id,platform,app_version,page_id,error_class)
      select gen_random_uuid(), $1, 'web', 'v1', 'w.home', 'TypeError' from generate_series(1,300)`, [org]);
    expect((await record(member, report())).value).toEqual({ recorded: false, reason: 'limited' });
    expect((await record(outsider, report())).value).toEqual({ recorded: true });
  });

  it('limits one session to 30 reports a minute', async () => {
    await switchCapture(true);
    const session = randomUUID();
    const answers = [];
    for (let i = 0; i < 31; i += 1) answers.push((await record(member, report({ session }))).value);
    expect(answers.slice(0, 30).every((a) => a.recorded === true)).toBe(true);
    expect(answers[30]).toEqual({ recorded: false, reason: 'limited' });
  });

  it('removes reports older than 30 days on the next write and on the daily purge', async () => {
    await switchCapture(true);
    await record(member, report());
    await db.query("update private.client_error_reports set occurred_at = now() - interval '31 days'");
    await record(member, report());
    expect((await rows()).length).toBe(1);
    await db.query("update private.client_error_reports set occurred_at = now() - interval '31 days'");
    expect((await db.query('select private.purge_expired_client_error_reports() v')).rows[0].v).toBe(1);
    expect(await rows()).toEqual([]);
  });

  // Ledger 1242 (20261206104140): no stored field keeps four or more digits
  // in a row, a revoked session is refused, and both purges are bounded.
  it('refuses a page or error class holding a digit run, and drops such an endpoint and trail fields', async () => {
    await switchCapture(true);
    for (const bad of [report({ page: 'w.case-20261207' }), report({ error: 'Error5035550123' })]) {
      expect((await record(member, bad)).value).toEqual({ recorded: false, reason: 'invalid' });
    }
    expect(await rows()).toEqual([]);
    expect((await record(member, report({ endpoint: 'rpc/cases/12345', trail: [
      { t: 1, kind: 'screen', page: 'w.member-5035550123' },
      { t: 2, kind: 'request-failed', page: 'w.messages', error: 'Http50300', status: 503 },
      { t: 3, kind: 'press', page: 'w.messages', control: 'send-message' },
    ] }))).value).toEqual({ recorded: true });
    const [row] = await rows();
    expect(row.endpoint).toBeNull();
    expect(row.trail).toEqual([
      { t: 2, kind: 'request-failed', page: 'w.messages', status: 503 },
      { t: 3, kind: 'press', page: 'w.messages', control: 'send-message' },
    ]);
  });

  it('holds the digit-run rule in the table itself', async () => {
    for (const [column, value] of [['page_id', 'w.case-20261207'], ['error_class', 'Error12345'], ['endpoint', 'rpc/x/12345']]) {
      const values = { page_id: 'w.home', error_class: 'TypeError', endpoint: null, [column]: value };
      await expect(fixture(`insert into private.client_error_reports(session_id,platform,app_version,page_id,error_class,endpoint)
        values (gen_random_uuid(),'web','v1',$1,$2,$3)`, [values.page_id, values.error_class, values.endpoint]))
        .rejects.toMatchObject({ code: '23514' });
    }
  });

  it('refuses a token whose session was revoked, and answers off to it while capture is off', async () => {
    await db.query('delete from auth.sessions where id = $1', [sessions.get(member)]);
    expect((await record(member, report())).value).toEqual({ recorded: false, reason: 'off' });
    await switchCapture(true);
    expect((await record(member, report())).code).toBe('42501');
    expect(await rows()).toEqual([]);
  });

  it('bounds each purge: 100 expired reports per accepted write, and the daily run clears a backlog in 20,000-row batches', async () => {
    await switchCapture(true);
    const backlog = () => fixture(`insert into private.client_error_reports(session_id,organization_id,platform,app_version,page_id,error_class,occurred_at)
      select gen_random_uuid(), null, 'web', 'v1', 'w.home', 'TypeError', now() - interval '31 days' from generate_series(1,20150)`);
    // Analyzed while empty but with pages in use, as after a cleared backlog:
    // the planner then expects one row, and a batch must still be quick.
    await backlog();
    await fixture('delete from private.client_error_reports');
    await db.query('analyze private.client_error_reports');
    expect((await db.query("select relpages > 0 and reltuples = 0 v from pg_class where oid = 'private.client_error_reports'::regclass")).rows[0].v).toBe(true);
    await backlog();
    await db.query("set local statement_timeout = '5s'");
    expect((await record(member, report())).value).toEqual({ recorded: true });
    const expired = async () => Number((await db.query("select count(*) v from private.client_error_reports where occurred_at < now() - interval '30 days'")).rows[0].v);
    expect(await expired()).toBe(20050);
    expect((await db.query('select private.purge_expired_client_error_reports() v')).rows[0].v).toBe(20050);
    expect(await expired()).toBe(0);
    expect((await db.query('select private.purge_expired_client_error_reports() v')).rows[0].v).toBe(0);
    expect(await rows()).toHaveLength(1);
  });

  it('deletes every report when capture is turned off', async () => {
    await switchCapture(true);
    await record(member, report());
    await switchCapture(false);
    expect(await rows()).toEqual([]);
    expect((await record(member, report())).value).toEqual({ recorded: false, reason: 'off' });
  });

  it('adds the daily purge to the organization retention job and keeps its other work', async () => {
    const cron = (await db.query("select to_regnamespace('cron') is not null v")).rows[0].v;
    if (!cron) return;
    const { rows: jobs } = await db.query("select command from cron.job where jobname = 'union-ground-organization-retention'");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].command).toContain('select private.purge_expired_client_error_reports();');
    expect(jobs[0].command).toContain('select private.purge_expired_compass_training_samples();');
  });
});
