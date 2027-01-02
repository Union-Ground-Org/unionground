// @vitest-environment node
// #12895: area 4:
// the retention engine view and the public interest leads list take the shared
// read admission, while every writer still excludes them. Committed fixtures
// on an owned disposable database, removed in afterAll.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { connectLocal } from './helpers/local-lifecycle-contention.mjs';

const MIGRATION = 'supabase/migrations/20261206104210_organization_reads_shared_case_graph_admission.sql';
const READS = [
  ['get_organization_retention_engine', () => ['select public.get_organization_retention_engine() v', []]],
  ['list_public_interest_leads', t => ['select public.list_public_interest_leads($1) v', [t.organization]]],
];

it('rehearses the migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live('organization reads on the shared case-graph read admission', () => {
  let setup;
  const tenants = Array.from({ length: 4 }, () => {
    const organization = randomUUID();
    return { organization, chapter: `org-shared-${organization}`, user: randomUUID(), session: randomUUID() };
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
    await client.query('savepoint org_read');
    await client.query('set local role authenticated');
    try {
      await client.query(sql, args);
      await client.query('release savepoint org_read');
      return { code: 'ok' };
    } catch (error) {
      await client.query('rollback to savepoint org_read');
      return { code: error.code ?? error.message };
    } finally {
      await client.query('reset role');
    }
  }

  beforeAll(async () => {
    setup = await connectLocal(url, 'org-shared-fixture');
    await setup.query('begin');
    for (const t of tenants) {
      await setup.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [t.organization, t.chapter]);
      await setup.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9905)", [t.chapter, t.organization]);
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

  it('installs the read admission in both reads and never the exclusive gate', async () => {
    for (const signature of ['public.get_organization_retention_engine()', 'public.list_public_interest_leads(uuid)']) {
      const source = (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [signature])).rows[0]?.prosrc;
      expect(source, signature).toContain('perform private.lock_case_graph_read();');
      expect(source, signature).not.toMatch(/private\.lock_case_graph\s*\(/u);
    }
    const guard = (await setup.query("select prosrc from pg_proc where oid=to_regprocedure('private.assert_retention_admin_read(uuid)')")).rows[0].prosrc;
    expect(guard).not.toMatch(/lock_message_lifecycle|lock_case_graph|pg_advisory/u);
    const privileges = (await setup.query(`select r, has_function_privilege(r, 'private.assert_retention_admin_read(uuid)', 'execute') x
      from unnest(array['anon','authenticated','service_role']) r`)).rows;
    expect(privileges.every(row => row.x === false)).toBe(true);
    const outside = await reader(0, 'org-shared-outside');
    await expect(outside.query('select private.assert_retention_admin_read($1)', [tenants[0].organization])).rejects.toMatchObject({ code: '55000' });
  });

  it('runs both reads in four open transactions at once with only shared gates, and keeps the leads audit row', async () => {
    const clients = await Promise.all(tenants.map((_, i) => reader(i, `org-shared-read-${i}`)));
    const results = await Promise.all(clients.map(async (client, i) => {
      await client.query("set local lock_timeout='200ms'");
      const answers = {};
      for (const [name, call] of READS) {
        const [sql, args] = call(tenants[i]);
        answers[name] = await asCaller(client, sql, args);
      }
      const audits = (await client.query("select count(*)::int n from public.organization_audit_events where organization_id=$1 and event_type='public_interest_leads_read'", [tenants[i].organization])).rows[0].n;
      return { answers, audits, modes: await advisoryModes(client) };
    }));
    for (const result of results) {
      expect(result.answers).toEqual({ get_organization_retention_engine: { code: 'ok' }, list_public_interest_leads: { code: 'ok' } });
      expect(result.audits).toBe(1);
      expect(result.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    const writer = await connectLocal(url, 'org-shared-writer');
    open.push(writer);
    await writer.query('begin');
    await writer.query("set local lock_timeout='200ms'");
    await expect(writer.query('select private.lock_case_graph(array[]::uuid[],array[]::uuid[])')).rejects.toMatchObject({ code: '55P03' });
  }, 60000);

  it('answers twenty parallel organization reads beside one writer with no lock wait failure', async () => {
    const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => reader(i, `org-shared-twenty-${i}`)));
    const writer = await connectLocal(url, 'org-shared-twenty-writer');
    open.push(writer);
    const reads = clients.map(async (client, i) => {
      const [name, call] = READS[i % READS.length];
      const [sql, args] = call(tenants[i % tenants.length]);
      const answer = await asCaller(client, sql, args);
      // Ending the read is what the writer waits for; rolling back keeps the
      // append-only audit table free of fixture rows.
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
