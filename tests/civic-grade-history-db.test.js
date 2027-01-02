// @vitest-environment node
// #13851: publication reasons and immutable published-grade history.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const randomUUID = () => globalThis.crypto.randomUUID();
const ids = Object.fromEntries(['officer', 'member', 'otherOfficer', 'orgA', 'orgB',
  'sessionOfficer', 'sessionMember', 'sessionOther'].map((key) => [key, randomUUID()]));
const prefix = `cvh${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const chapterA = `${prefix}-a`;
const chapterB = `${prefix}-b`;

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic grade publication history on the complete schema', () => {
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
  async function grade({ published = true, rationale = 'Supports safe staffing.', value = 'B', key = 'bioguide:Z000001' } = {}) {
    await actor('officer');
    return (await query("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale,rated_by) values($1,$2,'Pat Example','Senator','2026',$3,$4,$5,$6) returning id",
      [chapterA, key, value, published, rationale, ids.officer]))[0].id;
  }
  async function stored(table, id) {
    await owner();
    return (await query(`select * from public.${table} where id = $1`, [id]))[0];
  }
  const restore = async (kind, id) => (await query('select public.restore_civic_item($1,$2) result', [kind, id]))[0].result;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-grade-history-proof' });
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
    await query("insert into public.civic_districts(ocd_id,level,state,name,map_version,source,source_retrieved_at) values($1,'state_upper','MA','Fictional district','test','test',now())", [prefix]);
    await query("insert into public.civic_officials(ocd_id,office,full_name,external_ids,source,source_retrieved_at) values($1,'State Senator','Pat Example','{\"bioguide\":\"Z000001\"}','test',now())", [prefix]);
    await query("insert into public.civic_user_districts(user_id,ocd_id,address_hash,map_version,resolver_source,resolved_at) values($1,$2,'test','test','test',now())", [ids.member, prefix]);
  }, 60000);
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });
  beforeEach(async () => { await query('savepoint test_case'); });
  afterEach(async () => { await query('rollback to savepoint test_case'); });

  it.each([null, '', '   ', '\t\r\n', '\u00a0\u2003\ufeff'])('refuses a publication with a blank reason (%j), including a direct client write', async (rationale) => {
    await actor('officer');
    await refuses("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rationale) values($1,'bioguide:Z000001','Pat Example','Senator','2026','B',true,$2)", [chapterA, rationale], '23514');
    const id = await grade({ published: false, rationale });
    await refuses('update public.civic_official_ratings set published=true where id=$1', [id], '23514');
  });

  it('keeps the prior published grade, reason and server date on grade and reason edits', async () => {
    const id = await grade();
    const first = await stored('civic_official_ratings', id);
    expect(first.published_at).toBeInstanceOf(Date);
    await actor('officer');
    await query("update public.civic_official_ratings set grade='A',rationale='Sponsored the staffing bill.' where id=$1", [id]);
    const changed = await stored('civic_official_ratings', id);
    expect(changed.published_history).toHaveLength(1);
    expect(changed.published_history[0]).toMatchObject({ grade: 'B', rationale: 'Supports safe staffing.' });
    expect(new Date(changed.published_history[0].published_at).toISOString()).toBe(first.published_at.toISOString());
    expect(changed.published_at.getTime()).toBeGreaterThanOrEqual(first.published_at.getTime());
    await actor('officer');
    await query("update public.civic_official_ratings set rationale='Sponsored and voted for the staffing bill.' where id=$1", [id]);
    const again = await stored('civic_official_ratings', id);
    expect(again.published_history).toHaveLength(2);
    expect(again.published_history[1]).toMatchObject({ grade: 'A', rationale: 'Sponsored the staffing bill.' });
    await actor('officer');
    await query('update public.civic_official_ratings set updated_at=now() where id=$1', [id]);
    expect((await stored('civic_official_ratings', id)).published_history).toEqual(again.published_history);
  });

  it('keeps unpublished edits out of member history and preserves a withdrawn publication', async () => {
    const id = await grade({ published: false, rationale: null });
    await query("update public.civic_official_ratings set grade='C',rationale='Working draft.' where id=$1", [id]);
    expect((await stored('civic_official_ratings', id)).published_history).toEqual([]);
    await actor('officer');
    await query("update public.civic_official_ratings set published=true,rationale='Reviewed the votes.' where id=$1", [id]);
    await query('update public.civic_official_ratings set published=false where id=$1', [id]);
    await query("update public.civic_official_ratings set grade='A',rationale='Another draft.' where id=$1", [id]);
    await query("update public.civic_official_ratings set published=true,rationale='New published assessment.' where id=$1", [id]);
    const row = await stored('civic_official_ratings', id);
    expect(row.published_history).toHaveLength(1);
    expect(row.published_history[0]).toMatchObject({ grade: 'C', rationale: 'Reviewed the votes.' });
  });

  it('refuses forged history, dates and reassignment of published history', async () => {
    const id = await grade();
    await refuses("update public.civic_official_ratings set published_history='[]'::jsonb || jsonb_build_array(jsonb_build_object('grade','F')) where id=$1", [id]);
    await refuses("update public.civic_official_ratings set published_at='2000-01-01T00:00:00Z' where id=$1", [id]);
    await refuses("update public.civic_official_ratings set official_key='bioguide:Z000002' where id=$1", [id]);
    await refuses("update public.civic_official_ratings set cycle='2028' where id=$1", [id]);
    await refuses("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published_history) values($1,'bioguide:Z000003','Pat Example','Senator','2026','B','[{\"grade\":\"F\"}]')", [chapterA]);
  });

  it('retains history through archive and restore without republishing', async () => {
    const id = await grade();
    await query('delete from public.civic_official_ratings where id=$1', [id]);
    const archived = await stored('civic_official_ratings', id);
    expect(archived.published_history).toHaveLength(1);
    await actor('officer');
    await restore('rating', id);
    const restored = await stored('civic_official_ratings', id);
    expect(restored.published).toBe(false);
    expect(restored.published_history).toEqual(archived.published_history);
    await actor('member');
    expect(await query('select id from public.civic_official_ratings where id=$1', [id])).toEqual([]);
  });

  it('preserves archived publication chains on repeated replacement without duplicating earlier grades', async () => {
    const first = await grade({ value: 'B', rationale: 'Original staffing assessment.' });
    await query("update public.civic_official_ratings set grade='A',rationale='Sponsored the staffing bill.' where id=$1", [first]);
    await query('delete from public.civic_official_ratings where id=$1', [first]);
    const second = await grade({ value: 'C', rationale: 'A later public assessment.' });
    await query('delete from public.civic_official_ratings where id=$1', [second]);
    const replacement = await grade({ value: 'F', rationale: 'Opposed the final staffing bill.' });
    await actor('member');
    const row = (await query('select published_history from public.civic_official_ratings where id=$1', [replacement]))[0];
    expect(row.published_history.map(entry => entry.grade)).toEqual(['B', 'A', 'C']);
    expect(row.published_history.map(entry => entry.rationale)).toEqual([
      'Original staffing assessment.', 'Sponsored the staffing bill.', 'A later public assessment.',
    ]);
    expect(row.published_history.every(entry => entry.published_at)).toBe(true);
    expect((await query('select published_history from public.civic_member_official_ratings where org_id=$1 and user_id=$2', [chapterA, ids.member]))[0].published_history).toEqual(row.published_history);
    expect(await query('select id from public.civic_official_ratings where id=any($1::uuid[])', [[first, second]])).toEqual([]);
  });

  it('preserves later archived publications when restoring an older publication', async () => {
    const first = await grade({ value: 'B' });
    await query('delete from public.civic_official_ratings where id=$1', [first]);
    const second = await grade({ value: 'A', rationale: 'A newer assessment.' });
    await query('delete from public.civic_official_ratings where id=$1', [second]);
    await restore('rating', first);
    await query('update public.civic_official_ratings set published=true where id=$1', [first]);
    await actor('member');
    const row = (await query('select published_history from public.civic_official_ratings where id=$1', [first]))[0];
    expect(row.published_history.map(entry => entry.grade)).toEqual(['B', 'A']);
  });

  it('keeps the existing tenant and role boundaries on historical reasons', async () => {
    const id = await grade();
    await query("update public.civic_official_ratings set grade='A' where id=$1", [id]);
    await actor('member');
    expect((await query('select published_history from public.civic_official_ratings where id=$1', [id]))[0].published_history).toHaveLength(1);
    expect((await query('select published_history from public.civic_member_official_ratings where org_id=$1 and user_id=$2', [chapterA, ids.member]))[0].published_history).toHaveLength(1);
    expect((await db.query("update public.civic_official_ratings set rationale='A forged reason.' where id=$1", [id])).rowCount).toBe(0);
    await actor('otherOfficer');
    expect(await query('select published_history from public.civic_official_ratings where id=$1', [id])).toEqual([]);
    expect((await db.query("update public.civic_official_ratings set grade='F' where id=$1", [id])).rowCount).toBe(0);
    await owner();
    await query('set local role anon');
    await refuses('select published_history from public.civic_official_ratings where id=$1', [id]);
  });

  it('exports retained history and permits account-attribution maintenance without rewriting it', async () => {
    const id = await grade();
    await query("update public.civic_official_ratings set grade='A' where id=$1", [id]);
    await owner();
    const exported = (await query('select private.civic_member_export($1) value', [ids.officer]))[0].value;
    expect(exported.ratingsAuthored.find(row => row.id === id).publishedHistory).toHaveLength(1);
    const before = await stored('civic_official_ratings', id);
    await query('update public.civic_official_ratings set rated_by=null where id=$1', [id]);
    expect((await stored('civic_official_ratings', id)).published_history).toEqual(before.published_history);
  });

  it('keeps a legacy missing reason honest while allowing lifecycle maintenance and withdrawal', async () => {
    await owner();
    // Only the disposable proof owner can simulate a row that predates this migration.
    await query("set local session_replication_role='replica'");
    const id = (await query("insert into public.civic_official_ratings(org_id,official_key,official_name,office,cycle,grade,published,rated_by) values($1,'bioguide:Z000001','Pat Example','Senator','2026','C',true,$2) returning id", [chapterA, ids.officer]))[0].id;
    await query("set local session_replication_role='origin'");
    await query('update public.civic_official_ratings set rated_by=null where id=$1', [id]);
    await actor('officer');
    await refuses("update public.civic_official_ratings set grade='A' where id=$1", [id], '23514');
    await query('update public.civic_official_ratings set published=false where id=$1', [id]);
    const row = await stored('civic_official_ratings', id);
    expect(row.published_history[0]).toMatchObject({ grade: 'C', rationale: null });
    expect(row.published_history[0].published_at).toBeTruthy();
  });
});

