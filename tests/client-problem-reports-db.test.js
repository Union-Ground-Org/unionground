// @vitest-environment node
// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 5): Report a problem, the capture switch read, and the legal release gate, on a disposable database.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { currentLegalVersions } from '../src/lib/legalInstruments.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { loadMigrationSql } from './helpers/migration.js';
import { fictionalReleaseStamp as releaseStamp } from './helpers/fictional-release.js';
import { closeSql, openSql, readSql } from '../scripts/problem-reports-operator.mjs';
import { PROBLEM_REPORT_PATHS } from '../src/lib/problemReports.js';

const followups = loadMigrationSql('problem_report_single_organization_and_retention');
const undoFollowups = readFileSync(new URL('../supabase/rollback/20261221027000_problem_report_single_organization_and_retention.sql', import.meta.url), 'utf8');
// A file without its own transaction lines, to run inside the proof's. Its
// comments stay: each file checks the exact stored body, comments included.
const inside = (sql) => sql.replace(/^begin;$/m, '').replace(/^commit;$/m, '');

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live('Report a problem on an owned disposable database', () => {
  let db, org, chapter, member, other;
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
  const submit = (user, report, role = 'authenticated') => as(user, 'select public.submit_problem_report($1) v', [report], role);
  const release = 'a'.repeat(64); // disposable release binding, never a deployment receipt
  const enabled = (user, role = 'authenticated') => as(user, 'select public.prepare_problem_report($1) is not null v', [release], role);
  async function switchCapture(on) {
    await db.query('update private.troubleshooting_capture_switch set problem_reports_enabled = $1, problem_report_versions = $2, problem_report_release = $3', [on, currentLegalVersions(), release]);
  }
  const reports = async () => (await db.query('select * from private.client_problem_reports order by id')).rows;
  // Organizations and chapters restrict deletion while memberships, profiles or
  // chapters still point at them. Clear every such fixture row first (triggers
  // off), but never the reports: the final organization DELETE runs with
  // foreign keys on, so the report cascade is the real one.
  async function detach(parent, id) {
    const { rows } = await db.query(`select c.conrelid::regclass::text child, quote_ident(a.attname) col
      from pg_constraint c cross join lateral unnest(c.conkey, c.confkey) k(child_col, parent_col)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.child_col
      join pg_attribute p on p.attrelid = c.confrelid and p.attnum = k.parent_col
      where c.contype = 'f' and c.confrelid = $1::regclass and p.attname = 'id'
        and c.conrelid <> 'private.client_problem_reports'::regclass`, [parent]);
    for (const { child, col } of rows) await fixture(`delete from ${child} where ${col} = $1`, [id]);
  }
  const report = (overrides = {}, request = randomUUID()) => ({
    submissionKey: randomUUID(), expectedOrganization: org, release,
    session: randomUUID(), platform: 'ios', version: '0.1.4', page: 'p.cases', category: 'not-saving',
    description: 'The case note will not save after I press Save.', reference: request, includeSteps: true,
    trail: [{ t: 0, kind: 'screen', page: 'p.cases' }, { t: 5, kind: 'request-failed', page: 'p.cases', request, endpoint: 'rpc/save_case_note', status: 503, message: 'secret', control: 'personal', error: 'Private', form: { password: 'not-stored' } }],
    ...overrides,
  });

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: 'client-problem-reports-rollback-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '15s'");
    org = randomUUID(); chapter = `problems-${org}`;
    [member, other] = [randomUUID(), randomUUID()];
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [[member, other]]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Tamarack problem report proof')", [org, `problems-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Problem proof',$1,180201,$2)", [chapter, org]);
    await db.query('update public.member_profiles set chapter_id = $2 where id = $1', [member, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, member]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [member, chapter]);
    for (const user of [member, other]) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal1',now(),now())", [session, user]);
    }
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  // Roll back first: a failed scenario leaves the transaction aborted, and any
  // other statement would then fail too and spill into the next scenario.
  afterEach(async () => { await db.query('rollback to savepoint scenario'); await db.query('reset role'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('tells a signed-in caller whether capture is on, and refuses anyone signed out', async () => {
    expect((await enabled(member)).value).toBe(false);
    await db.query('select private.set_troubleshooting_capture(true)');
    expect((await submit(member, report())).value).toEqual({ recorded: false, reason: 'off' });
    await db.query("update private.troubleshooting_capture_switch set problem_reports_enabled = true, problem_report_versions = '{}'::jsonb");
    expect((await enabled(member)).value).toBe(false);
    await switchCapture(true);
    expect((await enabled(member)).value).toBe(true);
    expect((await enabled(null, 'anon')).code).toBe('42501');
  });

  it('opens, reads one report and closes with the operator texts, and refuses to open for another legal pack', async () => {
    const operator = async (text) => [await db.query(inside(text))].flat().at(-1).rows;
    const published = (versions) => openSql({ pending: [], stamp: { ...releaseStamp, release: { ...releaseStamp.release, contentSha256: release, versions,
      gatedPaths: PROBLEM_REPORT_PATHS.map(([id, kind]) => ({ id, kind, releaseId: '20261221033500' })) } } });
    await db.query('savepoint operator');
    await expect(operator(published({ ...currentLegalVersions(), 'terms-of-use': '99.0.0' }))).rejects.toThrow('does not carry the published legal pack yet');
    await db.query('rollback to savepoint operator');
    const [before] = (await db.query('select enabled from private.troubleshooting_capture_switch')).rows;
    expect(await operator(published(currentLegalVersions()))).toEqual([expect.objectContaining({ open: true, error_uploads: before.enabled, release, text_is_current: true, nightly_deletion: true, overdue: '0' })]);
    expect((await enabled(member)).value).toBe(true);
    const { number } = (await submit(member, report())).value;
    const [read] = await operator(readSql(number.toLowerCase()));
    expect(read).toMatchObject({ report_number: number, platform: 'ios', page_id: 'p.cases', category: 'not-saving', organization_id: org });
    expect(read.sent).toMatch(/ ET$/);
    expect(JSON.stringify(read)).not.toContain(member);
    expect(await operator(closeSql())).toEqual([expect.objectContaining({ open: false, release: null, versions: null, reports: '1' })]);
    expect((await submit(member, report())).value.reason).toBe('off');
  });

  it('stores nothing while capture is off', async () => {
    await switchCapture(false);
    expect((await submit(member, report())).value).toEqual({ recorded: false, reason: 'off' });
    expect(await reports()).toEqual([]);
  });

  it('stores a report with the account, organization and a short number to quote', async () => {
    await switchCapture(true);
    const sent = report({ user_id: other, organization_id: randomUUID() });
    const answer = (await submit(member, sent)).value;
    expect(answer).toMatchObject({ recorded: true });
    expect(answer.number).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
    const [row] = await reports();
    expect(row).toMatchObject({
      report_number: answer.number, user_id: member, organization_id: org, session_id: sent.session, platform: 'ios',
      app_version: '0.1.4', page_id: 'p.cases', category: 'not-saving', description: sent.description, reference_request_id: sent.reference,
    });
    expect(row.trail).toEqual([{ t: 0, kind: 'screen', page: 'p.cases' }, { t: 5, kind: 'request-failed', page: 'p.cases', request: sent.reference, status: 503 }]);
  });

  it('leaves the steps out when the person unticks them', async () => {
    await switchCapture(true);
    await submit(member, report({ includeSteps: false }));
    expect((await reports())[0]).toMatchObject({ trail: [], session_id: null, reference_request_id: null });
    expect((await submit(member, report({ includeSteps: false, session: undefined }))).value.recorded).toBe(true);
  });

  it('refuses anyone signed out and keeps the table closed to every role', async () => {
    await switchCapture(true);
    expect((await submit(null, report(), 'anon')).code).toBe('42501');
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect((await as(member, 'select count(*) v from private.client_problem_reports', [], role)).code).toBe('42501');
    }
  });

  it('refuses a malformed report whole', async () => {
    await switchCapture(true);
    for (const bad of [
      report({ description: { message: 'private' } }), report({ category: 'angry' }), report({ page: '/m/cases/1' }), report({ page: 'w.case-12345' }),
      report({ description: 'x'.repeat(501) }), report({ session: 'nope' }), report({ platform: 'desktop' }),
    ]) expect((await submit(member, bad)).value).toEqual({ recorded: false, reason: 'invalid' });
    expect(await reports()).toEqual([]);
  });

  it('does not accept a revoked session', async () => {
    await switchCapture(true);
    await db.query('delete from auth.sessions where user_id = $1', [member]);
    expect((await submit(member, report())).code).toBe('42501');
    expect(await reports()).toEqual([]);
  });

  it('rejects stale publication and changed membership, including null in either direction', async () => {
    await switchCapture(true);
    expect((await submit(member, report({ release: 'b'.repeat(64) }))).value.reason).toBe('off');
    expect((await submit(member, report({ expectedOrganization: undefined }))).value.reason).toBe('invalid');
    expect((await submit(member, report({ expectedOrganization: null }))).value.reason).toBe('scope');
    const draft = report();
    await fixture("delete from public.organization_memberships where user_id = $1", [member]);
    expect((await submit(member, draft)).value.reason).toBe('scope');
    expect(await reports()).toEqual([]);
  });

  it('recovers a lost fifth receipt, and never accepts a changed draft under the same key', async () => {
    await switchCapture(true);
    for (let i = 0; i < 4; i += 1) expect((await submit(member, report())).value.recorded).toBe(true);
    const fifth = report();
    const ack = (await submit(member, fifth)).value;
    expect(ack.recorded).toBe(true);
    expect((await submit(member, report())).value.reason).toBe('limited');
    expect((await submit(member, fifth)).value).toEqual(ack);
    expect((await submit(member, { ...fifth, includeSteps: false })).value.reason).toBe('invalid');
    expect((await submit(member, { ...fifth, description: 'Changed' })).value.reason).toBe('invalid');
    expect(await reports()).toHaveLength(5);
    expect((await submit(other, report({ expectedOrganization: null, submissionKey: fifth.submissionKey }))).value.recorded).toBe(true);
  });

  it('accepts the organization both clients send for a person with no chapter', async () => {
    await switchCapture(true);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, other]);
    expect((await submit(other, report())).value.recorded).toBe(true);
    expect((await reports()).map((row) => row.organization_id)).toEqual([org]);
    expect((await submit(other, report({ expectedOrganization: null }))).value.reason).toBe('scope');
  });

  it('refuses a person with several organizations and none selected, and never picks one', async () => {
    await switchCapture(true);
    const second = randomUUID();
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Tamarack second proof')", [second, `problems-${second}`]);
    for (const id of [org, second]) await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [id, other]);
    for (const expectedOrganization of [null, org, second]) {
      expect((await submit(other, report({ expectedOrganization }))).value).toEqual({ recorded: false, reason: 'organization' });
    }
    expect(await reports()).toEqual([]);
    // One of them ending leaves one answer.
    await fixture('delete from public.organization_memberships where organization_id = $1 and user_id = $2', [second, other]);
    expect((await submit(other, report())).value.recorded).toBe(true);
  });

  it('accepts a person with one organization whose chapter belongs to none, and the rollback refuses them again (#15558)', async () => {
    const installed = async () => (await db.query(`select
      md5(pg_get_functiondef('public.submit_problem_report(jsonb)'::regprocedure)) submit, md5(pg_get_functiondef('private.purge_expired_client_problem_reports()'::regprocedure)) purge,
      md5(pg_get_functiondef('private.purge_expired_client_error_reports()'::regprocedure)) errors,
      obj_description('private.client_problem_reports'::regclass) comment, obj_description('public.submit_problem_report(jsonb)'::regprocedure) submit_comment,
      (select note || reviewed_at::text from private.account_lifecycle_manifest where schema_name = 'private' and table_name = 'client_problem_reports') note`)).rows[0];
    const current = await installed();
    await switchCapture(true);
    const loose = `loose-${org}`;
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'No organization proof',$1,180202,null)", [loose]);
    await fixture('update public.member_profiles set chapter_id = $2 where id = $1', [other, loose]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [other, loose]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, other]);
    // Both clients resolve no organization here and send none.
    expect((await submit(other, report({ expectedOrganization: null }))).value.recorded).toBe(true);
    expect((await reports()).map((row) => row.organization_id)).toEqual([null]);
    // Naming one they were not shown is still refused.
    expect((await submit(other, report())).value.reason).toBe('scope');
    // The rollback refuses, changing nothing, while Report a problem is on.
    await db.query('savepoint switched_on');
    await expect(db.query(inside(undoFollowups))).rejects.toMatchObject({ code: '55000', message: 'problem reports are switched on; turn them off before this rollback' });
    await db.query('rollback to savepoint switched_on');
    expect(await installed()).toEqual(current);
    await switchCapture(false);
    await db.query(inside(undoFollowups));
    expect(await installed()).not.toEqual(current);
    await switchCapture(true);
    expect((await submit(other, report({ expectedOrganization: null }))).value.reason).toBe('organization');
    await db.query(inside(followups));
    expect(await installed()).toEqual(current);
    expect((await submit(other, report({ expectedOrganization: null }))).value.recorded).toBe(true);
  });

  it('keeps a report from a person with no organization under none', async () => {
    await switchCapture(true);
    expect((await submit(other, report())).value.reason).toBe('scope');
    expect((await submit(other, report({ expectedOrganization: null }))).value.recorded).toBe(true);
    expect((await reports()).map((row) => row.organization_id)).toEqual([null]);
  });

  const age = (number, interval) => db.query('update private.client_problem_reports set created_at = now() - $2::interval where report_number = $1', [number, interval]);
  const purge = async () => (await db.query('select private.purge_expired_client_problem_reports() v')).rows[0].v;

  it('empties the steps after 30 days and deletes the report after 90, and neither one sooner (#15558)', async () => {
    await switchCapture(true);
    const ages = ['29 days 23 hours', '30 days 1 hour', '89 days 23 hours', '90 days 1 hour'];
    const numbers = [];
    for (const interval of ages) {
      numbers.push((await submit(member, report())).value.number);
      await age(numbers.at(-1), interval);
    }
    const before = await reports();
    expect(before.map((row) => row.trail.length)).toEqual([2, 2, 2, 2]);
    expect(await purge()).toBe(1);
    // Only the steps go: the session and the last failed request number stay.
    expect(await reports()).toEqual([before[0], { ...before[1], trail: [] }, { ...before[2], trail: [] }]);
    expect(before.every((row) => row.session_id && row.reference_request_id)).toBe(true);
  });

  it('answers a report sent again after its steps were emptied with its first number, and stores no steps (#15558)', async () => {
    await switchCapture(true);
    const sent = report();
    const first = (await submit(member, sent)).value;
    await age(first.number, '31 days');
    expect((await submit(member, sent)).value).toEqual(first);
    // Until the daily job has run, other steps are still another report.
    expect((await submit(member, { ...sent, trail: [] })).value).toEqual({ recorded: false, reason: 'invalid' });
    await purge();
    const [emptied] = await reports();
    expect(emptied.trail).toEqual([]);
    expect((await submit(member, sent)).value).toEqual(first);
    for (const changed of [{ session: randomUUID() }, { includeSteps: false }, { description: 'Changed' }, { category: 'other' }]) {
      expect((await submit(member, { ...sent, ...changed })).value).toEqual({ recorded: false, reason: 'invalid' });
    }
    expect(await reports()).toEqual([emptied]);
  });

  it('still refuses a young report without steps sent again with some (#15558)', async () => {
    await switchCapture(true);
    const sent = report({ trail: [] });
    expect((await submit(member, sent)).value.recorded).toBe(true);
    expect((await submit(member, { ...sent, trail: report().trail })).value.reason).toBe('invalid');
  });

  it('empties a backlog of steps in 20,000-row batches and leaves emptied reports alone (#15558)', async () => {
    const alphabet = "'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'";
    const letter = (place) => `substr(${alphabet}, (n / ${32 ** place}) % 32 + 1, 1)`;
    const backlog = () => fixture(`insert into private.client_problem_reports(report_number,created_at,user_id,submission_key,platform,app_version,page_id,category,trail)
      select 'AA' || ${letter(3)} || '-' || ${letter(2)} || ${letter(1)} || ${letter(0)}, now() - interval '31 days', $1, gen_random_uuid(), 'web', 'v1', 'w.home', 'other',
        case when n <= 20050 then '[{"t":0,"kind":"screen","page":"w.home"}]'::jsonb else '[]'::jsonb end from generate_series(1,20150) n`, [member]);
    // Analyzed while empty but with pages in use, as after a cleared backlog:
    // the planner then expects one row, and a batch must still be quick.
    await backlog();
    await fixture('delete from private.client_problem_reports');
    await db.query('analyze private.client_problem_reports');
    expect((await db.query("select relpages > 0 and reltuples = 0 v from pg_class where oid = 'private.client_problem_reports'::regclass")).rows[0].v).toBe(true);
    await backlog();
    const versions = async () => (await db.query("select count(*) filter (where trail <> '[]')::int steps, count(*)::int kept, md5(string_agg(id || ctid::text, ',' order by id)) v from private.client_problem_reports")).rows[0];
    const untouched = async () => (await db.query('select md5(string_agg(id || ctid::text, $1 order by id)) v from (select id, ctid from private.client_problem_reports order by id desc limit 100) r', [','])).rows[0].v;
    const empty = await untouched();
    await db.query("set local statement_timeout = '5s'");
    expect(await purge()).toBe(0);
    const once = await versions();
    expect(once).toMatchObject({ steps: 0, kept: 20150 });
    expect(await untouched()).toBe(empty);
    expect(await purge()).toBe(0);
    expect(await versions()).toEqual(once);
    // The same backlog past 90 days is deleted whole, just as quickly.
    await fixture("update private.client_problem_reports set created_at = now() - interval '91 days'");
    expect(await purge()).toBe(20150);
    expect(await reports()).toEqual([]);
  }, 60000);

  it('removes reports after 90 days and with the account', async () => {
    await switchCapture(true);
    await submit(member, report());
    await submit(other, report({ expectedOrganization: null }));
    await db.query("update private.client_problem_reports set created_at = now() - interval '91 days' where user_id = $1", [member]);
    expect((await db.query('select private.purge_expired_client_problem_reports() v')).rows[0].v).toBe(1);
    expect((await reports()).map((row) => row.user_id)).toEqual([other]);
    await db.query('delete from auth.users where id = $1', [other]);
    expect(await reports()).toEqual([]);
  });

  it('retains the other account when the linked organization is deleted', async () => {
    await switchCapture(true);
    await submit(member, report());
    await submit(other, report({ expectedOrganization: null }));
    expect(await reports()).toHaveLength(2);
    await detach('public.chapters', chapter);
    await detach('public.organizations', org);
    await db.query('delete from public.organizations where id = $1', [org]);
    expect((await reports()).map(row => row.user_id)).toEqual([other]);
  });

  it('adds the daily purge to the organization retention job and keeps the others', async () => {
    const { rows: [job] } = await db.query("select command from cron.job where active and jobname = 'union-ground-organization-retention'");
    for (const call of ['purge_expired_client_problem_reports()', 'purge_expired_client_error_reports()', 'purge_expired_compass_training_samples()']) {
      expect(job.command).toContain(call);
    }
  });
});

live('Report a problem availability on an owned disposable database', () => {
  it('waits for an open case write and answers when it ends', async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const [writer, probe] = [0, 1].map(() => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL }));
    try {
      await writer.connect(); await probe.connect();
      await writer.query('begin'); await writer.query('select private.lock_case_graph(array[]::uuid[], array[]::uuid[])');
      await probe.query('begin');
      await probe.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: randomUUID(), role: 'authenticated', aal: 'aal1', session_id: randomUUID() })]);
      await probe.query('set local role authenticated');
      let answer = null;
      const asked = probe.query('select public.prepare_problem_report($1)', ['a'.repeat(64)]).then(() => 'ready', (error) => error.code).then((code) => { answer = code; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(answer).toBeNull();
      await writer.query('rollback');
      await asked;
      // Past the gate, refused only for its made-up session.
      expect(answer).toBe('42501');
    } finally {
      await writer.end(); await probe.end();
    }
  });

  it('runs beside other readers', async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    const [reader, probe] = [0, 1].map(() => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL }));
    try {
      await reader.connect(); await probe.connect();
      await reader.query('begin'); await reader.query('select private.lock_case_graph_read()');
      await probe.query('begin');
      await probe.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: randomUUID(), role: 'authenticated', aal: 'aal1', session_id: randomUUID() })]);
      await probe.query('set local role authenticated');
      // It gets past the gate to the session check. The write gate would wait
      // for the open reader and time out instead (55P03).
      await expect(probe.query('select public.prepare_problem_report($1)', ['a'.repeat(64)])).rejects.toMatchObject({ code: '42501' });
    } finally {
      await reader.end(); await probe.end();
    }
  });
});
