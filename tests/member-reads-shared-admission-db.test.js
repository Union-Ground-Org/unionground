// @vitest-environment node
// #12895: area 3:
// the member cosmetics read and the sent-invitations read take the shared read
// admission, and the invitations read checks its chapter without the writers'
// locks. Committed fixtures on an owned disposable database, removed in afterAll.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sourceTransactionProblem } from '../scripts/hosted-migration-apply-runner.mjs';
import { connectLocal } from './helpers/local-lifecycle-contention.mjs';

const MIGRATION = 'supabase/migrations/20261206104180_member_reads_shared_case_graph_admission.sql';
const READS = [
  ['get_free_cosmetics', t => ["select public.get_free_cosmetics($1,'') v", [t.organization]]],
  ['get_member_invitations', () => ['select public.get_member_invitations(50) v', []]],
];

it('rehearses the migration through the hosted transaction parser', () => {
  expect(sourceTransactionProblem(readFileSync(MIGRATION, 'utf8'))).toBeNull();
});

const url = process.env.SUPABASE_DB_URL;
const live = url ? describe : describe.skip;

live('member reads on the shared case-graph read admission', () => {
  let setup;
  const tenants = Array.from({ length: 4 }, () => {
    const organization = randomUUID();
    return { organization, chapter: `member-shared-${organization}`, other: `member-shared-other-${organization}`, user: randomUUID(), session: randomUUID() };
  });
  const member = { user: randomUUID(), session: randomUUID() };
  const claimsFor = (user, session) => JSON.stringify({ sub: user, session_id: session, role: 'authenticated', aal: 'aal2' });
  const claims = tenants.map(t => claimsFor(t.user, t.session));
  let open = [];

  async function reader(claim, label) {
    const client = await connectLocal(url, label);
    open.push(client);
    await client.query('begin');
    await client.query("select set_config('request.jwt.claims',$1,true)", [claim]);
    return client;
  }
  async function advisoryModes(client) {
    return (await client.query("select mode from pg_locks where pid=pg_backend_pid() and locktype='advisory' and granted order by mode")).rows.map(row => row.mode);
  }
  async function asCaller(client, sql, args) {
    await client.query('savepoint member_read');
    await client.query('set local role authenticated');
    try {
      await client.query(sql, args);
      await client.query('release savepoint member_read');
      return { code: 'ok' };
    } catch (error) {
      await client.query('rollback to savepoint member_read');
      return { code: error.code ?? error.message };
    } finally {
      await client.query('reset role');
    }
  }
  async function addUser(user, session, chapter, organization) {
    await setup.query('insert into auth.users(id,email) values($1,$2)', [user, `${user}@example.invalid`]);
    await setup.query('update public.member_profiles set chapter_id=$2 where id=$1', [user, chapter]);
    await setup.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [organization, user]);
    await setup.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
    await setup.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    await setup.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
  }

  beforeAll(async () => {
    setup = await connectLocal(url, 'member-shared-fixture');
    await setup.query('begin');
    for (const t of tenants) {
      await setup.query('insert into public.organizations(id,slug,name) values($1,$2,$2)', [t.organization, t.chapter]);
      await setup.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values($1,$1,$1,'proof',$3,9903),($2,$2,$2,'proof',$3,9904)", [t.chapter, t.other, t.organization]);
      await addUser(t.user, t.session, t.chapter, t.organization);
      await setup.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [t.organization, t.user]);
    }
    // A plain member of the first organization, for the unchanged refusal.
    await addUser(member.user, member.session, tenants[0].chapter, tenants[0].organization);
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
    await setup.query('delete from auth.users where id=$1', [member.user]);
    for (const t of tenants) {
      await setup.query("update public.organizations set status='archived' where id=$1", [t.organization]);
      await setup.query('delete from auth.users where id=$1', [t.user]);
      await setup.query('delete from private.dues_financial_identity_selections where organization_id=$1', [t.organization]);
      await setup.query('delete from public.dues_member_subjects where organization_id=$1', [t.organization]);
      await setup.query('delete from public.chapters where id=any($1::text[])', [[t.chapter, t.other]]);
      await setup.query('delete from public.organizations where id=$1', [t.organization]);
    }
    await setup.end();
  }, 60000);

  it('installs the read admission in both reads and the lock-free chapter check in the invitations read', async () => {
    for (const signature of ['public.get_free_cosmetics(uuid,text)', 'public.get_member_invitations(integer)']) {
      const source = (await setup.query('select prosrc from pg_proc where oid=to_regprocedure($1)', [signature])).rows[0]?.prosrc;
      expect(source, signature).toContain('perform private.lock_case_graph_read();');
      expect(source, signature).not.toMatch(/private\.lock_case_graph\s*\(/u);
      expect(source, signature).not.toContain('require_member_invitation_inviter_chapter');
    }
    const helper = (await setup.query("select prosrc from pg_proc where oid=to_regprocedure('private.member_invitation_inviter_chapter_read()')")).rows[0].prosrc;
    expect(helper).not.toMatch(/lock_case_graph|pg_advisory/u);
    const privileges = (await setup.query(`select r, has_function_privilege(r, 'private.member_invitation_inviter_chapter_read()', 'execute') x
      from unnest(array['anon','authenticated','service_role']) r`)).rows;
    expect(privileges.every(row => row.x === false)).toBe(true);
  });

  it('runs both reads in four open transactions at once with only shared gates, while a writer waits', async () => {
    const clients = await Promise.all(tenants.map((_, i) => reader(claims[i], `member-shared-read-${i}`)));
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
      expect(result.answers).toEqual({ get_free_cosmetics: { code: 'ok' }, get_member_invitations: { code: 'ok' } });
      expect(result.modes).toEqual(['ShareLock', 'ShareLock']);
    }
    const writer = await connectLocal(url, 'member-shared-writer');
    open.push(writer);
    await writer.query('begin');
    await writer.query("set local lock_timeout='200ms'");
    await expect(writer.query('select private.lock_case_graph(array[]::uuid[],array[]::uuid[])')).rejects.toMatchObject({ code: '55P03' });
    await writer.query('rollback');
  }, 60000);

  it('keeps every refusal of the invitation chapter check and refuses outside the read admission', async () => {
    const t = tenants[0];
    // Outside lock_case_graph_read() the check refuses before it reads anything.
    const outside = await reader(claims[0], 'member-shared-outside');
    await expect(outside.query('select private.member_invitation_inviter_chapter_read()')).rejects.toMatchObject({ code: '55000' });
    await outside.query('rollback');
    // An administrator gets their chapter; a plain member is refused as before.
    const admin = await reader(claims[0], 'member-shared-admin');
    await admin.query('select private.lock_case_graph_read()');
    expect((await admin.query('select private.member_invitation_inviter_chapter_read() c')).rows[0].c).toBe(t.chapter);
    const plain = await reader(claimsFor(member.user, member.session), 'member-shared-plain');
    await plain.query('select private.lock_case_graph_read()');
    await expect(plain.query('select private.member_invitation_inviter_chapter_read()')).rejects.toMatchObject({ code: '42501' });
    expect(await asCaller(await reader(claimsFor(member.user, member.session), 'member-shared-plain-rpc'), 'select public.get_member_invitations(50) v', []))
      .toEqual({ code: '42501' });
    // While the read holds the shared admission, a writer that would move the
    // caller's profile chapter (and so race the two chapter reads) must wait.
    const mover = await connectLocal(url, 'member-shared-mover');
    open.push(mover);
    await mover.query('begin');
    await mover.query("set local lock_timeout='200ms'");
    await expect(mover.query('update public.member_profiles set chapter_id=$2 where id=$1', [t.user, t.other])).rejects.toMatchObject({ code: '55P03' });
  }, 60000);

  it('makes a revocation of the reading administrator\'s role grant wait for the open invitations read', async () => {
    const t = tenants[1];
    const client = await reader(claims[1], 'member-shared-grant-read');
    expect(await asCaller(client, 'select public.get_member_invitations(50) v', [])).toEqual({ code: 'ok' });
    // The read's role check stays true until it ends: the grant cannot be
    // deleted under it.
    const revoker = await connectLocal(url, 'member-shared-revoker');
    open.push(revoker);
    await revoker.query('begin');
    await revoker.query("set local lock_timeout='200ms'");
    await expect(revoker.query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [t.organization, t.user]))
      .rejects.toMatchObject({ code: '55P03' });
  }, 60000);

  it('answers twenty parallel member reads beside one writer with no lock wait failure', async () => {
    const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => reader(claims[i % tenants.length], `member-shared-twenty-${i}`)));
    const writer = await connectLocal(url, 'member-shared-twenty-writer');
    open.push(writer);
    const reads = clients.map(async (client, i) => {
      const [name, call] = READS[i % READS.length];
      const [sql, args] = call(tenants[i % tenants.length]);
      const answer = await asCaller(client, sql, args);
      await client.query('commit');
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
