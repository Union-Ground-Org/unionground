// @vitest-environment node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live('cosmetic grantor attribution on the installed database', () => {
  const org = randomUUID(), otherOrg = randomUUID();
  const home = `awards-${org}`, remote = `awards-other-chapter-${org}`, foreign = `awards-${otherOrg}`;
  let db, admin, recipient, officer, homeGrantor, remoteGrantor, foreignGrantor;

  async function person(chapter, organization, label, { orgAdmin = false, chapterRole } = {}) {
    const id = randomUUID(), session = randomUUID();
    await db.query('insert into auth.users(id,email) values ($1,$2)', [id, `${id}@cosmetic-proof.invalid`]);
    await db.query('update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1', [id, chapter, label]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values ($1,$2,'active') on conflict do nothing", [id, organization]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (orgAdmin) await db.query("insert into public.organization_role_grants(user_id,organization_id,role) values ($1,$2,'admin')", [id, organization]);
    if (chapterRole) {
      await db.query('insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing', [id, chapterRole, chapter]);
      await db.query('insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)', [id, chapterRole, chapter]);
    }
    return { id, session, label };
  }

  async function storedAward(user, key, actor, source = 'admin') {
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason)
      values ($1,$2,$3,$4,$5,'Fictional recognition')`, [org, user.id, key, actor?.id ?? null, source]);
  }

  async function as(user, sql, args = [], { assurance = 'aal2' } = {}) {
    await db.query('savepoint rpc');
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user.id, role: 'authenticated', aal: assurance, session_id: user.session })]);
      await db.query('set local role authenticated');
      return (await db.query(sql, args)).rows[0].value;
    } finally {
      await db.query('rollback to savepoint rpc; release savepoint rpc');
    }
  }

  const history = async (user, expectedOrg = org, options) =>
    (await as(user, 'select public.get_free_cosmetics($1) value', [expectedOrg], options)).history;
  const directory = async (user) => (await as(user, 'select public.get_admin_member_directory() value')).items;
  const byKey = (rows, key) => rows.find((award) => award.itemKey === key);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await db.connect();
    await db.query("begin; set local statement_timeout='30s'");
    for (const organization of [org, otherOrg]) {
      await db.query('insert into public.organizations(id,slug,name) values ($1,$2,$3)', [organization, `awards-${organization}`, `Fictional award proof ${organization}`]);
    }
    for (const [index, [chapter, organization]] of [[home, org], [remote, org], [foreign, otherOrg]].entries()) {
      await db.query("insert into public.chapters(id,slug,name,region,organization_id,order_index) values ($1,$1,$3,'proof',$2,$4)", [chapter, organization, `Fictional award chapter ${chapter}`, 99310 + index]);
    }
    admin = await person(home, org, 'Fictional administrator', { orgAdmin: true });
    recipient = await person(home, org, 'Fictional recipient');
    officer = await person(home, org, 'Fictional officer', { chapterRole: 'vp' });
    homeGrantor = await person(home, org, 'Fictional chapter grantor');
    remoteGrantor = await person(remote, org, 'Fictional other chapter grantor');
    foreignGrantor = await person(foreign, otherOrg, 'Fictional other local grantor');
    for (const user of [recipient, officer]) {
      await storedAward(user, 'golden-mark', homeGrantor);
      await storedAward(user, 'golden-hour', remoteGrantor);
      await storedAward(user, 'learning-spark', user, 'rights_checklist');
    }
  }, 60_000);

  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('rollback to savepoint scenario; release savepoint scenario'); });
  afterAll(async () => {
    if (db) { await db.query('rollback').catch(() => {}); await db.end(); }
  });

  it('returns only names the organization administrator can see in the directory', async () => {
    const directoryRows = await directory(admin);
    const adminHistory = await history(admin);
    expect(adminHistory).toHaveLength(6);
    for (const [key, actor] of [['golden-mark', homeGrantor], ['golden-hour', remoteGrantor]]) {
      expect(directoryRows.find((row) => row.userId === actor.id)?.fullName).toBe(actor.label);
      expect(byKey(adminHistory, key)).toMatchObject({ grantorDisplayName: actor.label, reason: 'Fictional recognition', source: 'admin' });
    }
    expect(byKey(adminHistory, 'learning-spark')).toMatchObject({ grantorDisplayName: null, source: 'rights_checklist' });
  });

  it('keeps the officer in their own chapter and omits attribution for a regular member', async () => {
    const directoryRows = await directory(officer);
    expect(directoryRows.some((row) => row.userId === homeGrantor.id)).toBe(true);
    expect(directoryRows.some((row) => row.userId === remoteGrantor.id)).toBe(false);
    const officerHistory = await history(officer);
    expect(officerHistory).toHaveLength(3);
    expect(byKey(officerHistory, 'golden-mark')).toMatchObject({ grantorDisplayName: homeGrantor.label });
    expect(byKey(officerHistory, 'golden-hour')).toMatchObject({ grantorDisplayName: null });
    await expect(directory(recipient)).rejects.toMatchObject({ code: '42501' });
    expect((await history(recipient)).map((row) => row.grantorDisplayName)).toEqual([null, null, null]);
  });

  it('withholds an absent or foreign grantor and keeps the original award read boundaries', async () => {
    await storedAward(admin, 'golden-mark', foreignGrantor);
    await storedAward(admin, 'golden-hour', null);
    const own = (await history(admin)).filter((row) => row.userId === admin.id);
    expect(own).toHaveLength(2);
    expect(own.map((row) => row.grantorDisplayName)).toEqual([null, null]);
    expect(own.every((row) => row.createdAt && row.reason === 'Fictional recognition')).toBe(true);
    await expect(history(admin, otherOrg)).rejects.toMatchObject({ code: '42501' });
    await expect(history(admin, org, { assurance: 'aal1' })).rejects.toMatchObject({ code: '42501' });
  });

  it('does not keep showing a grantor after their organization membership is revoked', async () => {
    await db.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [homeGrantor.id, org]);
    expect((await directory(admin)).some((row) => row.userId === homeGrantor.id)).toBe(false);
    expect(byKey(await history(admin), 'golden-mark')).toMatchObject({ grantorDisplayName: null, reason: 'Fictional recognition' });
  });
});
