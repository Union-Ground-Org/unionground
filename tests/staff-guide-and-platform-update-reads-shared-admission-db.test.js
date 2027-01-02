// @vitest-environment node
// #12895:
// closing slice: the staff onboarding guide and the platform-update read
// actions take the shared read admission, while every write action and every
// other writer still excludes them. Committed fixtures on an owned disposable
// database, removed in afterAll.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { connectLocal } from './helpers/local-lifecycle-contention.mjs';

const MIGRATION = 'supabase/migrations/20261206104240_staff_guide_and_platform_update_reads_shared_case_graph_admission.sql';
const dispatch = (action, args = '{}') => t => [`select public.platform_announcement_request($1,'${action}','${args}'::jsonb) v`, [t.organization]];
const READS = [
  ['get_staff_onboarding_guide', () => ['select public.get_staff_onboarding_guide() v', []]],
  ['list_my_platform_announcements', dispatch('list_my_platform_announcements', '{"p_locale":"en"}')],
  ['get_platform_announcement_follow_settings', dispatch('get_platform_announcement_follow_settings')],
];

it('rehearses the migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live('staff guide and platform-update reads on the shared case-graph read admission', () => {
  let setup;
  const tenants = Array.from({ length: 4 }, () => {
    const organization = randomUUID();
    return { organization, chapter: `guide-shared-${organization}`, user: randomUUID(), session: randomUUID() };
  });
  const claims = tenants.map(t => JSON.stringify({ sub: t.user, session_id: t.session, role: 'authenticated', aal: 'aal2' }));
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
    await client.query('savepoint guide_read');
    await client.query('set local role authenticated');
    try {
      await client.query(sql, args);
      await client.query('release savepoint guide_read');
      return { code: 'ok' };
    } catch (error) {
      await client.query('rollback to savepoint guide_read');
      return { code: error.code ?? error.message };
    } finally {
      await client.query('reset role');
    }
  }
  const prosrc = async signature => (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [signature])).rows[0]?.prosrc;

  beforeAll(async () => {
    setup = await connectLocal(url, 'guide-shared-fixture');
    await setup.query('begin');
    for (const t of tenants) {
      await setup.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [t.organization, t.chapter]);
      await setup.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9906)", [t.chapter, t.organization]);
      await setup.query('insert into auth.users(id,email) values($1,$2)', [t.user, `${t.user}@example.invalid`]);
      await setup.query('update public.member_profiles set chapter_id=$2 where id=$1', [t.user, t.chapter]);
      await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [t.organization, t.user]);
      await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [t.user, t.chapter]);
      await setup.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [t.organization, t.user]);
      await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [t.session, t.user]);
      await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), t.user]);
    }
    await setup.query('commit');
  }, 60000);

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
      await setup.query("update public.organizations set status='archived' where id=$1", [t.organization]);
      await setup.query('delete from auth.users where id=$1', [t.user]);
      await setup.query('delete from private.dues_financial_identity_selections where organization_id=$1', [t.organization]);
      await setup.query('delete from public.dues_member_subjects where organization_id=$1', [t.organization]);
      await setup.query('delete from public.chapters where id=$1', [t.chapter]);
      await setup.query('delete from public.organizations where id=$1', [t.organization]);
    }
    await setup.end();
  }, 60000);

  it('installs the read admission in the guide and the read actions, and keeps the exclusive gate for writes and the delivery worker', async () => {
    const guide = await prosrc('public.get_staff_onboarding_guide()');
    expect(guide).toContain('perform private.lock_case_graph_read();');
    expect(guide).not.toMatch(/private\.lock_case_graph\s*\(/u);
    const dispatcher = await prosrc('public.platform_announcement_request(uuid,text,jsonb)');
    expect(dispatcher).toContain("'get_platform_announcement_publisher_workspace','list_platform_follow_status') then\n  perform private.lock_case_graph_read();\n else\n  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);");
    // The delivery worker's entry point writes and keeps writer ordering.
    const delivery = await prosrc('public.get_event_notification_email(uuid,integer,bigint,text)');
    expect(delivery).toMatch(/perform private\.lock_case_graph\(/u);
    expect(delivery).not.toContain('lock_case_graph_read');
    const comments = (await setup.query(`select p.proname, obj_description(p.oid,'pg_proc') c from pg_proc p
      where p.oid in ('public.list_public_interest_leads(uuid)'::regprocedure, 'public.get_organization_retention_engine()'::regprocedure)`)).rows;
    for (const row of comments) {
      expect(row.c, row.proname).toContain('private.lock_case_graph_read()');
      expect(row.c, row.proname).not.toMatch(/private\.lock_case_graph[^_]/u);
    }
  });

  it('runs the guide and the read actions in four open transactions at once with only shared gates, while a writer waits', async () => {
    const clients = await Promise.all(tenants.map((_, i) => reader(i, `guide-shared-read-${i}`)));
    const results = await Promise.all(clients.map(async (client, i) => {
      await client.query("set local lock_timeout='200ms'");
      const answers = {};
      for (const [name, call] of READS) {
        const [sql, args] = call(tenants[i]);
        answers[name] = await asCaller(client, sql, args);
      }
      return { answers, modes: await advisoryModes(client) };
    }));
    for (const result of results) {
      expect(result.answers).toEqual(Object.fromEntries(READS.map(([name]) => [name, { code: 'ok' }])));
      expect(result.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    const writer = await connectLocal(url, 'guide-shared-writer');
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

  it('still makes a write action wait for open reads', async () => {
    const holder = await reader(1, 'guide-shared-holder');
    await holder.query('select private.lock_case_graph_read()');
    const client = await reader(0, 'guide-shared-write-action');
    await client.query("set local lock_timeout='200ms'");
    const [sql, args] = dispatch('set_platform_announcement_follow', '{"p_enabled":true,"p_expected_generation":0,"p_consent_version":"platform-updates-v1"}')(tenants[0]);
    expect(await asCaller(client, sql, args)).toEqual({ code: '55P03' });
    expect(await advisoryModes(client)).toEqual([]);
  }, 60000);

  it('refuses a retention writer after the retention view in one transaction while another reader is open', async () => {
    // The rule the view's comment records (follow-up item 7).
    const holder = await reader(1, 'guide-shared-retention-holder');
    await holder.query('select private.lock_case_graph_read()');
    const client = await reader(0, 'guide-shared-retention');
    await client.query("set local lock_timeout='200ms'");
    expect(await asCaller(client, 'select public.get_organization_retention_engine() v', [])).toEqual({ code: 'ok' });
    expect(await asCaller(client, "select public.upsert_organization_retention_policy('organization_page_views',180,true,'ENABLE organization_page_views') v", []))
      .toEqual({ code: '40001' });
  }, 60000);

  it('answers twenty parallel reads beside one writer with no lock wait failure', async () => {
    const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => reader(i, `guide-shared-twenty-${i}`)));
    const writer = await connectLocal(url, 'guide-shared-twenty-writer');
    open.push(writer);
    const reads = clients.map(async (client, i) => {
      const [name, call] = READS[i % READS.length];
      const [sql, args] = call(tenants[i % tenants.length]);
      const answer = await asCaller(client, sql, args);
      await client.query('rollback');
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
    expect(answers.filter(answer => answer.code !== 'ok')).toEqual([]);
    expect(writerMs).toBeLessThan(3000);
  }, 60000);
});
