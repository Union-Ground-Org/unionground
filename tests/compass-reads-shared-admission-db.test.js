// @vitest-environment node
// An earlier access fix, area 2:
// the Compass reads take the shared read admission, so they no longer queue
// behind each other on the database-wide case-graph gate, while every writer
// still excludes them. Committed fixtures on an owned disposable database,
// removed in afterAll.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { connectLocal } from './helpers/local-lifecycle-contention.mjs';

const MIGRATION = 'supabase/migrations/20261206104160_compass_reads_shared_case_graph_admission.sql';
// Lock waits and serialization failures are what this record removes; a
// business refusal (no such case, a topic switched off) is not.
const LOCK_CODES = ['55P03', '40001', '40P01', '57014'];
const FILE_SHA256 = 'c'.repeat(64);
// [name, call, answers] where answers means the fixture reaches a full answer.
const READS = [
  ['get_compass_nudges', () => ['select public.get_compass_nudges() v', []], true],
  ['list_compass_pinned_answers', () => ['select public.list_compass_pinned_answers() v', []], true],
  ['get_my_compass_training_export', () => ['select public.get_my_compass_training_export() v', []], true],
  ['get_compass_staff_data_context', () => ["select public.get_compass_staff_data_context(array['caseload','membership']) v", []], false],
  ['get_compass_case_context', () => ['select public.get_compass_case_context($1) v', [randomUUID()]], false],
  ['get_compass_field_notes_packet_context', () => ["select public.get_compass_field_notes_packet_context($1,'{}'::uuid[]) v", [randomUUID()]], false],
  ['get_knowledge_file_storage_target', () => ["select public.get_knowledge_file_storage_target($1,$2,'upload') v", [randomUUID(), randomUUID()]], false],
];
const SIGNATURES = [
  'public.get_compass_case_context(uuid)', 'public.get_compass_field_notes_packet_context(uuid,uuid[])',
  'public.get_compass_nudges()', 'public.get_compass_staff_data_context(text[])',
  'public.get_my_compass_training_export()', 'public.list_compass_pinned_answers()',
  'public.get_knowledge_file_storage_target(uuid,uuid,text)',
];

it('rehearses the migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live('Compass reads on the shared case-graph read admission', () => {
  let setup;
  const tenants = Array.from({ length: 4 }, () => {
    const organization = randomUUID();
    return { organization, chapter: `compass-shared-${organization}`, user: randomUUID(), session: randomUUID() };
  });
  const claims = tenants.map(t => JSON.stringify({ sub: t.user, session_id: t.session, role: 'authenticated', aal: 'aal2' }));
  const knowledge = { id: randomUUID(), handle: randomUUID(), path: null, objectId: null };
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
    await client.query('savepoint compass_read');
    await client.query('set local role authenticated');
    try {
      await client.query(sql, args);
      await client.query('release savepoint compass_read');
      return { code: 'ok' };
    } catch (error) {
      await client.query('rollback to savepoint compass_read');
      return { code: error.code ?? error.message };
    } finally {
      await client.query('reset role');
    }
  }

  beforeAll(async () => {
    setup = await connectLocal(url, 'compass-shared-fixture');
    await setup.query('begin');
    for (const t of tenants) {
      await setup.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [t.organization, t.chapter]);
      await setup.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$2,9902)", [t.chapter, t.organization]);
      await setup.query('insert into auth.users(id,email) values($1,$2)', [t.user, `${t.user}@example.invalid`]);
      await setup.query('update public.member_profiles set chapter_id=$2 where id=$1', [t.user, t.chapter]);
      await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [t.organization, t.user]);
      await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [t.user, t.chapter]);
      await setup.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [t.organization, t.user]);
      await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [t.session, t.user]);
      await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), t.user]);
    }
    await setup.query('commit');
    // Follow-up item 4: the staff-data switches for every tenant, and one stored
    // knowledge file with a clean scan for the first. They go in without
    // triggers, so no committed audit row blocks the organizations' removal,
    // and come out the same way.
    const t = tenants[0];
    knowledge.path = `${t.organization}/${knowledge.id}/compass-proof.txt`;
    await setup.query('begin');
    await setup.query('set local session_replication_role=replica');
    for (const tenant of tenants) {
      await setup.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
        values($1,'features.ai_assistant.enabled','true'::jsonb),($1,'features.ai_assistant.staff_data_answers','true'::jsonb)`, [tenant.organization]);
    }
    await setup.query(`insert into public.organization_knowledge_files(id,organization_id,chapter_id,library,title,file_name,mime_type,byte_size,
        content_sha256,storage_kind,storage_handle,storage_path,review_status,scan_status,created_by)
      values($1,$2,$3,'steward','Compass proof','compass-proof.txt','text/plain',9,$4,'organization_storage',$5,$6,'approved','clean',$7)`,
    [knowledge.id, t.organization, t.chapter, FILE_SHA256, knowledge.handle, knowledge.path, t.user]);
    knowledge.objectId = (await setup.query(`insert into storage.objects(bucket_id,name,owner,version,metadata)
      values('organization-knowledge',$1,$2,'compass-proof-v1','{"size":9,"mimetype":"text/plain"}'::jsonb) returning id`, [knowledge.path, t.user])).rows[0].id;
    await setup.query(`insert into private.private_upload_scans(bucket_id,object_name,object_id,object_version,status,sha256,engine,
        signature_version,signature_updated_at,scanned_at,clean_until)
      values('organization-knowledge',$1,$2,'compass-proof-v1','clean',$3,'ClamAV 1.5.4',1,now(),now(),now()+interval '2 hours')`,
    [knowledge.path, knowledge.objectId, FILE_SHA256]);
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
    await setup.query('begin');
    await setup.query('set local session_replication_role=replica');
    if (knowledge.objectId) {
      await setup.query('delete from private.private_upload_scans where object_id=$1', [knowledge.objectId]);
      await setup.query('delete from storage.objects where id=$1', [knowledge.objectId]);
    }
    await setup.query('delete from public.organization_knowledge_files where id=$1', [knowledge.id]);
    await setup.query('delete from public.organization_setting_values where organization_id=any($1::uuid[])', [tenants.map(t => t.organization)]);
    await setup.query('commit');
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

  it('installs the read admission in every Compass read, and the exclusive gate only for a knowledge-file download', async () => {
    for (const signature of SIGNATURES) {
      const source = (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [signature])).rows[0]?.prosrc;
      expect(source, signature).toContain('perform private.lock_case_graph_read();');
      if (signature.startsWith('public.get_knowledge_file_storage_target(')) {
        // 20261206104240: a download's audit helpers begin with the exclusive gate.
        expect(source).toContain("if p_mode = 'upload' then\n    perform private.lock_case_graph_read();\n  else\n    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);");
      } else {
        expect(source, signature).not.toMatch(/private\.lock_case_graph\s*\(/u);
      }
    }
  });

  it('runs every Compass read in four open transactions at once with only shared gates, while a writer waits', async () => {
    const clients = await Promise.all(tenants.map((_, i) => reader(i, `compass-shared-read-${i}`)));
    const results = await Promise.all(clients.map(async client => {
      await client.query("set local lock_timeout='200ms'");
      const answers = {};
      for (const [name, call] of READS) {
        const [sql, args] = call();
        answers[name] = await asCaller(client, sql, args);
      }
      return { answers, modes: await advisoryModes(client) };
    }));
    for (const result of results) {
      for (const [name, , answers] of READS) {
        expect(LOCK_CODES, name).not.toContain(result.answers[name].code);
        if (answers) expect(result.answers[name].code, name).toBe('ok');
      }
      expect(result.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    const writer = await connectLocal(url, 'compass-shared-writer');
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

  it('keeps an admitted audit write free of the exclusive gate while other readers are open', async () => {
    const t = tenants[0];
    const clients = await Promise.all([0, 0].map((i, n) => reader(i, `compass-shared-audit-${n}`)));
    const modes = await Promise.all(clients.map(async client => {
      await client.query("set local lock_timeout='200ms'");
      await client.query('select private.lock_case_graph_read()');
      await client.query("select private.mi1_write_tenant_audit($1,'analytics_snapshot_read','{}'::jsonb)", [t.organization]);
      return advisoryModes(client);
    }));
    for (const mode of modes) expect(mode).toEqual(['ShareLock', 'ShareLock']);
  }, 60000);

  // Follow-up item 4: both audit-writing paths, end to end through the RPCs.
  const countEvents = async (client, organization) => Object.fromEntries((await client.query(`select event_type, count(*)::int n
    from public.organization_audit_events where organization_id=$1 group by event_type`, [organization])).rows.map(row => [row.event_type, row.n]));
  const added = (after, before, type) => (after[type] ?? 0) - (before[type] ?? 0);

  it('finishes the staff-data read, with the snapshot\'s audit row, while three other readers hold the admission', async () => {
    const t = tenants[0];
    const others = await Promise.all([1, 2, 3].map(i => reader(i, `compass-shared-hold-${i}`)));
    for (const other of others) await other.query('select private.lock_case_graph_read()');
    const client = await reader(0, 'compass-shared-staff-data');
    await client.query("set local lock_timeout='200ms'");
    const before = await countEvents(client, t.organization);
    await client.query('set local role authenticated');
    const staff = (await client.query("select public.get_compass_staff_data_context(array['caseload','membership']) v")).rows[0].v;
    await client.query('reset role');
    expect(staff).toMatchObject({ organization_id: t.organization, topics: ['caseload', 'membership'] });
    // Membership reads the analytics snapshot, which audits through
    // private.mi1_write_tenant_audit inside the admitted read.
    expect(added(await countEvents(client, t.organization), before, 'analytics_snapshot_read')).toBe(1);
    for (const holder of [client, ...others]) expect(await advisoryModes(holder)).toEqual(['ShareLock', 'ShareLock']);
  }, 60000);

  it('orders a knowledge-file download as a writer: it waits for open reads, then finishes with its audit row', async () => {
    const t = tenants[0];
    const others = await Promise.all([1, 2, 3].map(i => reader(i, `compass-shared-download-hold-${i}`)));
    for (const other of others) await other.query('select private.lock_case_graph_read()');
    const download = ["select public.get_knowledge_file_storage_target($1,$2,'steward_download') v", [knowledge.id, knowledge.handle]];
    const waiting = await reader(0, 'compass-shared-download-waits');
    await waiting.query("set local lock_timeout='200ms'");
    // Its audit helpers begin with the exclusive gate, so the download takes it
    // first and waits (55P03), never failing an upgrade (40001).
    expect(await asCaller(waiting, ...download)).toEqual({ code: '55P03' });
    await Promise.all(others.map(other => other.query('rollback')));
    const client = await reader(0, 'compass-shared-download');
    await client.query("set local lock_timeout='200ms'");
    const before = await countEvents(client, t.organization);
    await client.query('set local role authenticated');
    const target = (await client.query(...download)).rows[0].v;
    await client.query('reset role');
    expect(target).toMatchObject({ fileId: knowledge.id, bucketId: 'organization-knowledge', objectName: knowledge.path });
    expect(added(await countEvents(client, t.organization), before, 'knowledge_file_downloaded')).toBe(1);
    expect(await advisoryModes(client)).toContain('ExclusiveLock');
  }, 60000);

  it('answers twenty parallel Compass reads beside one writer with no lock wait failure', async () => {
    const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => reader(i, `compass-shared-twenty-${i}`)));
    const writer = await connectLocal(url, 'compass-shared-twenty-writer');
    open.push(writer);
    const reads = clients.map(async (client, i) => {
      const [name, call] = READS[i % READS.length];
      const [sql, args] = call();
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
    expect(answers.filter(answer => LOCK_CODES.includes(answer.code))).toEqual([]);
    expect(writerMs).toBeLessThan(3000);
  }, 60000);
});
