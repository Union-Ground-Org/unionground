// @vitest-environment node
// #12411 (REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204), civic line:
// an officer's delete of a civic campaign or an official's grade archives it.
// Archived rows leave every client read, officers of the chapter list and
// restore them, and a restore publishes nothing (a campaign returns as a draft,
// a grade unpublished). A campaign with member letters is still refused, and a
// delete with no signed-in user still removes the row.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const randomUUID = () => globalThis.crypto.randomUUID();
const ids = Object.fromEntries(['officer', 'member', 'otherOfficer', 'orgA', 'orgB',
  'sessionOfficer', 'sessionMember', 'sessionOther'].map((key) => [key, randomUUID()]));
const prefix = `cva${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const chapterA = `${prefix}-a`;
const chapterB = `${prefix}-b`;

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic campaign and grade archive on the complete schema', () => {
  let db;
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const session = { officer: 'sessionOfficer', member: 'sessionMember', otherOfficer: 'sessionOther' };
  async function actor(name) {
    await query('reset role');
    await query("select set_config('request.jwt.claims',$1,true),set_config('request.jwt.claim.sub','',true)",
      [JSON.stringify({ sub: ids[name], role: 'authenticated', aal: 'aal2', session_id: ids[session[name]] })]);
    await query('set local role authenticated');
  }
  async function owner() {
    await query('reset role');
    await query("select set_config('request.jwt.claims','',true)");
  }
  async function refuses(sql, args = [], code = '42501') {
    await query('savepoint refusal');
    try { await expect(db.query(sql, args)).rejects.toMatchObject({ code }); }
    finally { await query('rollback to savepoint refusal'); }
  }
  async function campaign(status = 'draft', title = 'Fund transit') {
    await actor('officer');
    return (await query("insert into public.civic_campaigns(org_id,title,topic,status) values($1,$2,'transit',$3) returning id",
      [chapterA, title, status]))[0].id;
  }
  async function grade(cycle = '2026', published = true, key = 'bioguide:Z000001') {
    await actor('officer');
    return (await query("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale) values($1,$2,'Pat Example','Senator',$3,'B',$4,'Reviewed the staffing votes.') returning id",
      [chapterA, key, cycle, published]))[0].id;
  }
  async function stored(table, id) {
    await owner();
    return (await query(`select * from public.${table} where id = $1`, [id]))[0];
  }
  const list = async (kind, org = chapterA, after = [null, null], limit = 50) =>
    (await query('select public.list_archived_civic_items($1,$2,$3,$4,$5) result', [org, kind, after[0], after[1], limit]))[0].result;
  const restore = async (kind, id) => (await query('select public.restore_civic_item($1,$2) result', [kind, id]))[0].result;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-archive-proof' });
    await db.connect();
    await query('begin');
    await query("set local statement_timeout='30s'");
    for (const name of ['officer', 'member', 'otherOfficer']) {
      await query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',
        [ids[name], `${prefix}-${name}@example.invalid`, { full_name: `Civic archive proof ${name}` }]);
    }
    await query('insert into public.organizations(id,slug,name,created_by) values($1,$3,$3,$5),($2,$4,$4,$5)',
      [ids.orgA, ids.orgB, `${prefix}-a`, `${prefix}-b`, ids.officer]);
    for (const [chapter, org] of [[chapterA, 'orgA'], [chapterB, 'orgB']]) {
      await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9982,$2)",
        [chapter, ids[org]]);
    }
    for (const [name, org, chapter, isOfficer] of [['officer', 'orgA', chapterA, true], ['member', 'orgA', chapterA, false], ['otherOfficer', 'orgB', chapterB, true]]) {
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids[org], ids[name]]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await query('update public.member_profiles set chapter_id=$2 where id=$1', [ids[name], chapter]);
      if (isOfficer) {
        await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [ids[org], ids[name]]);
        await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
        await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
      }
      await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ids[session[name]], ids[name]]);
      await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Civic archive proof','totp','verified',now(),now())",
        [randomUUID(), ids[name]]);
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });
  beforeEach(async () => { await query('savepoint test_case'); });
  afterEach(async () => { await query('rollback to savepoint test_case'); });

  it('archives a deleted active campaign as a draft that no client read returns', async () => {
    const id = await campaign('active');
    await actor('member');
    expect(await query('select id from public.civic_campaigns where id = $1', [id])).toHaveLength(1);
    await actor('officer');
    expect((await db.query('delete from public.civic_campaigns where id = $1', [id])).rowCount).toBe(0);
    expect(await query('select id from public.civic_campaigns where id = $1', [id])).toHaveLength(0);
    await actor('member');
    expect(await query('select id from public.civic_campaigns where id = $1', [id])).toHaveLength(0);
    const row = await stored('civic_campaigns', id);
    expect(row.archived_at).not.toBeNull();
    expect(row.status).toBe('draft');
    expect(row.title).toBe('Fund transit');
  });

  it('lists archived campaigns for the chapter officers only and restores one as a draft', async () => {
    const id = await campaign('active');
    await db.query('delete from public.civic_campaigns where id = $1', [id]);
    const page = await list('campaign');
    expect(page.items).toEqual([expect.objectContaining({ id, title: 'Fund transit', topic: 'transit' })]);
    expect(page.nextCursor).toBeNull();
    await actor('member');
    await refuses('select public.list_archived_civic_items($1,$2,null,null,50)', [chapterA, 'campaign']);
    await refuses('select public.restore_civic_item($1,$2)', ['campaign', id]);
    await actor('otherOfficer');
    await refuses('select public.list_archived_civic_items($1,$2,null,null,50)', [chapterA, 'campaign']);
    await refuses('select public.restore_civic_item($1,$2)', ['campaign', id]);
    await actor('officer');
    expect(await restore('campaign', id)).toEqual({ restored: true, kind: 'campaign', id });
    expect(await query('select status from public.civic_campaigns where id = $1', [id])).toEqual([{ status: 'draft' }]);
    await actor('member');
    expect(await query('select id from public.civic_campaigns where id = $1', [id])).toHaveLength(0);
    await actor('officer');
    await refuses('select public.restore_civic_item($1,$2)', ['campaign', id], 'P0002');
  });

  // Ledger 1216: an out-of-date list must not tell a chapter officer that
  // they lost their rights. Only the chapter's officer may learn this state;
  // a missing id, a member and another chapter's officer still get 42501.
  it.each(['campaign', 'rating'])('distinguishes an already restored %s without exposing it to other callers', async (kind) => {
    const id = kind === 'campaign' ? await campaign('active') : await grade();
    const table = kind === 'campaign' ? 'civic_campaigns' : 'civic_official_ratings';
    await query(`delete from public.${table} where id = $1`, [id]);
    expect(await restore(kind, id)).toEqual({ restored: true, kind, id });
    await refuses('select public.restore_civic_item($1,$2)', [kind, id], 'P0002');
    const row = await stored(table, id);
    expect(row.archived_at).toBeNull();
    expect(kind === 'campaign' ? row.status : row.published).toBe(kind === 'campaign' ? 'draft' : false);
    for (const caller of ['member', 'otherOfficer']) {
      await actor(caller);
      await refuses('select public.restore_civic_item($1,$2)', [kind, id]);
      await refuses('select public.restore_civic_item($1,$2)', [kind, randomUUID()]);
    }
    await actor('officer');
    await refuses('select public.restore_civic_item($1,$2)', [kind, randomUUID()]);
  });

  it('keeps an insufficiently verified officer from learning a current campaign state', async () => {
    const id = await campaign();
    await owner();
    await query("update auth.sessions set aal='aal1' where id=$1", [ids.sessionOfficer]);
    await actor('officer');
    await query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: ids.officer, role: 'authenticated', aal: 'aal1', session_id: ids.sessionOfficer })]);
    await refuses('select public.restore_civic_item($1,$2)', ['campaign', id]);
  });

  it('grants restore only to authenticated sessions, never public, anon or service_role', async () => {
    await owner();
    const privileges = await query(`select
      has_function_privilege('authenticated', 'public.restore_civic_item(text,uuid)', 'execute') as authenticated,
      has_function_privilege('anon', 'public.restore_civic_item(text,uuid)', 'execute') as anon,
      has_function_privilege('service_role', 'public.restore_civic_item(text,uuid)', 'execute') as service_role,
      exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        where p.oid='public.restore_civic_item(text,uuid)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') as public`);
    expect(privileges).toEqual([{ authenticated: true, anon: false, service_role: false, public: false }]);
  });

  it('still refuses a campaign with member letters and archives nothing', async () => {
    const id = await campaign('active');
    await owner();
    await query("insert into public.civic_member_messages(campaign_id,user_id,official_key,official_name,office,channel) values($1,$2,'bioguide:Z000001','Pat Example','Senator','email')",
      [id, ids.member]);
    await actor('officer');
    await refuses('delete from public.civic_campaigns where id = $1', [id], '23503');
    expect((await stored('civic_campaigns', id)).archived_at).toBeNull();
  });

  it('archives a deleted grade unpublished and frees its cycle for a new grade', async () => {
    const id = await grade('2026', true);
    await actor('member');
    expect(await query('select id from public.civic_official_ratings where id = $1', [id])).toHaveLength(1);
    await actor('officer');
    expect((await db.query('delete from public.civic_official_ratings where id = $1', [id])).rowCount).toBe(0);
    await actor('member');
    expect(await query('select id from public.civic_official_ratings where id = $1', [id])).toHaveLength(0);
    const row = await stored('civic_official_ratings', id);
    expect(row.archived_at).not.toBeNull();
    expect(row.published).toBe(false);
    const replacement = await grade('2026', false);
    await actor('officer');
    expect((await list('rating')).items).toEqual([expect.objectContaining({ id, cycle: '2026', grade: 'B', gradeInUse: true })]);
    await refuses('select public.restore_civic_item($1,$2)', ['rating', id], '23505');
    await db.query('delete from public.civic_official_ratings where id = $1', [replacement]);
    expect(await restore('rating', id)).toEqual({ restored: true, kind: 'rating', id });
    expect(await query('select published from public.civic_official_ratings where id = $1', [id])).toEqual([{ published: false }]);
    await actor('member');
    expect(await query('select id from public.civic_official_ratings where id = $1', [id])).toHaveLength(0);
  });

  it('keeps archived rows out of direct writes', async () => {
    const id = await campaign('draft');
    await refuses("update public.civic_campaigns set archived_at = now() where id = $1", [id]);
    await refuses("insert into public.civic_campaigns(org_id,title,topic,archived_at) values($1,'x','y',now())", [chapterA]);
    await db.query('delete from public.civic_campaigns where id = $1', [id]);
    expect((await db.query("update public.civic_campaigns set title = 'changed' where id = $1", [id])).rowCount).toBe(0);
    expect((await stored('civic_campaigns', id)).title).toBe('Fund transit');
  });

  it('pages archived grades newest first', async () => {
    const first = await grade('2022', true, 'bioguide:Z000002');
    const second = await grade('2023', true, 'bioguide:Z000003');
    const third = await grade('2024', true, 'bioguide:Z000004');
    await actor('officer');
    for (const id of [first, second, third]) await db.query('delete from public.civic_official_ratings where id = $1', [id]);
    // One proof transaction gives every archive the same now(); spread them.
    await owner();
    for (const [index, id] of [first, second, third].entries()) {
      await query("update public.civic_official_ratings set archived_at = now() - make_interval(mins => $2) where id = $1", [id, 3 - index]);
    }
    await actor('officer');
    const page = await list('rating', chapterA, [null, null], 2);
    expect(page.items.map((item) => item.id)).toEqual([third, second]);
    const next = await list('rating', chapterA, [page.nextCursor.afterArchivedAt, page.nextCursor.afterId], 2);
    expect(next.items.map((item) => item.id)).toEqual([first]);
    expect(next.nextCursor).toBeNull();
    await refuses('select public.list_archived_civic_items($1,$2,now(),null,2)', [chapterA, 'rating'], '22023');
    await refuses('select public.list_archived_civic_items($1,$2,null,null,2)', [chapterA, 'letter'], '22023');
  });

  it('leaves the account-lifecycle trigger review complete', async () => {
    await owner();
    expect(await query('select * from private.account_lifecycle_referential_action_trigger_issues()')).toEqual([]);
  });

  it('still removes rows when no user is signed in', async () => {
    const id = await campaign('draft');
    await owner();
    expect((await db.query('delete from public.civic_campaigns where id = $1', [id])).rowCount).toBe(1);
    expect(await stored('civic_campaigns', id)).toBeUndefined();
  });
});
