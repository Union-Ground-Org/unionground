// @vitest-environment node
// #12411 (REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204), civic line,
// second slice: an officer's delete of a hand-entered local place or local
// official archives it. Archived rows leave every reader (client reads, the
// members' officials view, shared places other chapters read, the officer's
// own lists, place counts and reports); officers of the chapter list and
// restore them; a place comes back with the officials that were current under
// it, an official waits for its place, and a clash with a current entry is
// refused. A delete with no signed-in user still removes rows. Reports about
// an archived place do not count toward the five-open-reports limit (ledger 1260).
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const randomUUID = () => globalThis.crypto.randomUUID();
const ids = Object.fromEntries(['officer', 'member', 'otherOfficer', 'otherMember', 'orgA', 'orgB',
  'sessionOfficer', 'sessionMember', 'sessionOtherOfficer', 'sessionOtherMember'].map((key) => [key, randomUUID()]));
const prefix = `clv${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const chapterA = `${prefix}-a`;
const chapterB = `${prefix}-b`;
const PLACE = `9${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic local place and official archive on the complete schema', () => {
  let db;
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const session = { officer: 'sessionOfficer', member: 'sessionMember', otherOfficer: 'sessionOtherOfficer', otherMember: 'sessionOtherMember' };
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
  // A ZIP-matched place of chapter A, with one official, that the member's address matches.
  async function zipPlace(name = 'Ward Nine') {
    await actor('officer');
    const [{ id }] = await query(`insert into public.civic_local_jurisdictions(org_id,name,kind,state,match_zips,created_by)
      values($1,$2,'city','PA',array['19000'],$3) returning id`, [chapterA, name, ids.officer]);
    const [{ id: official }] = await query(`insert into public.civic_local_officials(jurisdiction_id,office,full_name,created_by)
      values($1,'Ward councilmember','Pat Ward',$2) returning id`, [id, ids.officer]);
    return { id, official };
  }
  // A shared exact place of chapter A that chapter B's member lives in.
  async function sharedPlace() {
    await actor('officer');
    const [{ id }] = await query(`insert into public.civic_local_jurisdictions(org_id,name,kind,state,place_geoid,shared,created_by)
      values($1,'Proofton','city','PA',$2,true,$3) returning id`, [chapterA, PLACE, ids.officer]);
    const [{ id: official }] = await query(`insert into public.civic_local_officials(jurisdiction_id,office,full_name,created_by)
      values($1,'Mayor','Noni West',$2) returning id`, [id, ids.officer]);
    return { id, official };
  }
  async function stored(table, id) {
    await owner();
    return (await query(`select * from public.${table} where id = $1`, [id]))[0];
  }
  const localNames = async () => (await query(
    "select full_name from public.civic_member_officials_keyed where district_level = 'local' order by full_name")).map((row) => row.full_name);
  const list = async (kind, org = chapterA, after = [null, null], limit = 50) =>
    (await query('select public.list_archived_civic_local_items($1,$2,$3,$4,$5) result', [org, kind, after[0], after[1], limit]))[0].result;
  const restore = async (kind, id) => (await query('select public.restore_civic_local_item($1,$2) result', [kind, id]))[0].result;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-local-archive-proof' });
    await db.connect();
    await query('begin');
    await query("set local statement_timeout='30s'");
    for (const name of ['officer', 'member', 'otherOfficer', 'otherMember']) {
      await query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',
        [ids[name], `${prefix}-${name}@example.invalid`, { full_name: `Civic local archive proof ${name}` }]);
    }
    await query('insert into public.organizations(id,slug,name,created_by) values($1,$3,$3,$5),($2,$4,$4,$5)',
      [ids.orgA, ids.orgB, `${prefix}-a`, `${prefix}-b`, ids.officer]);
    for (const [chapter, org] of [[chapterA, 'orgA'], [chapterB, 'orgB']]) {
      await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9983,$2)",
        [chapter, ids[org]]);
    }
    for (const [name, org, chapter, isOfficer] of [['officer', 'orgA', chapterA, true], ['member', 'orgA', chapterA, false],
      ['otherOfficer', 'orgB', chapterB, true], ['otherMember', 'orgB', chapterB, false]]) {
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids[org], ids[name]]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await query('update public.member_profiles set chapter_id=$2 where id=$1', [ids[name], chapter]);
      if (isOfficer) {
        await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [ids[org], ids[name]]);
        await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
        await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
      }
      await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ids[session[name]], ids[name]]);
      await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Civic local archive proof','totp','verified',now(),now())",
        [randomUUID(), ids[name]]);
    }
    await query("insert into public.civic_places(geoid,kind,name,state,source,retrieved_at) values($1,'place','Proofton city','PA','proof',now())", [PLACE]);
    for (const name of ['member', 'otherMember']) {
      await query(`insert into public.civic_member_addresses(user_id,full_name,line1,city,state,postal_code,consent_version)
        values($1,'Proof Member','1 Main St','Proofton','PA','19000','2026-09')`, [ids[name]]);
      await query('insert into public.civic_user_places(user_id,geoid,resolved_at) values($1,$2,now())', [ids[name], PLACE]);
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });
  beforeEach(async () => { await query('savepoint test_case'); });
  afterEach(async () => { await query('rollback to savepoint test_case'); });

  // #13852: a location itself is withheld below 25, including all its metadata.
  it('withholds places at 3 and 24 visible chapter members and returns them at 25', async () => {
    async function addResident(index) {
      await owner();
      const id = randomUUID();
      await query('insert into auth.users(id,email) values($1,$2)', [id, `${prefix}-resident-${index}@example.invalid`]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.orgA, id]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapterA]);
      await query('update public.member_profiles set chapter_id=$2 where id=$1', [id, chapterA]);
      await query('insert into public.civic_user_places(user_id,geoid,resolved_at) values($1,$2,now())', [id, PLACE]);
      await actor('officer');
    }
    const counts = () => query('select * from public.civic_member_place_counts($1)', [chapterA]);
    const place = await sharedPlace();
    for (let index = 2; index <= 24; index += 1) {
      await addResident(index);
      if (index === 3 || index === 24) expect(await counts()).toEqual([]);
    }
    // The other chapter's existing resident cannot lift this chapter's 24 to 25.
    await addResident(25);
    expect(await counts()).toEqual([expect.objectContaining({
      geoid: PLACE, name: 'Proofton city', members: '25', officials: '1', own_jurisdiction_id: place.id,
    })]);
    await query('delete from public.civic_local_jurisdictions where id=$1', [place.id]);
    expect(await counts()).toEqual([expect.objectContaining({ members: '25', entered_by: null, officials: '0', own_jurisdiction_id: null })]);
    await owner();
    await query('delete from public.civic_user_places where user_id=$1', [ids.member]);
    await actor('officer');
    expect(await counts()).toEqual([]);
    await actor('member');
    await refuses('select * from public.civic_member_place_counts($1)', [chapterA]);
    await actor('otherOfficer');
    await refuses('select * from public.civic_member_place_counts($1)', [chapterA]);
    await actor('officer');
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids.officer, role: 'authenticated', aal: 'aal1', session_id: ids.sessionOfficer })]);
    await refuses('select * from public.civic_member_place_counts($1)', [chapterA]);
  });

  it('archives a deleted place, which takes its officials out of every read without archiving them', async () => {
    const place = await zipPlace();
    await actor('member');
    expect(await localNames()).toEqual(['Pat Ward']);
    await actor('officer');
    expect((await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id])).rowCount).toBe(0);
    expect(await query('select id from public.civic_local_jurisdictions where id = $1', [place.id])).toHaveLength(0);
    expect(await query('select id from public.civic_local_officials where id = $1', [place.official])).toHaveLength(0);
    expect(await query('select id from public.civic_local_jurisdictions_for_org($1)', [chapterA])).toHaveLength(0);
    expect(await query('select id from public.civic_local_officials_for_org($1)', [chapterA])).toHaveLength(0);
    await actor('member');
    expect(await localNames()).toEqual([]);
    expect(await query('select id from public.civic_local_jurisdictions where id = $1', [place.id])).toHaveLength(0);
    const row = await stored('civic_local_jurisdictions', place.id);
    expect(row.archived_at).not.toBeNull();
    expect(row.name).toBe('Ward Nine');
    expect((await stored('civic_local_officials', place.official)).archived_at).toBeNull();
  });

  it('takes an archived shared place away from the other chapter that reads it', async () => {
    const place = await sharedPlace();
    await actor('otherMember');
    expect(await localNames()).toEqual(['Noni West']);
    expect(await query('select id from public.civic_local_jurisdictions where id = $1', [place.id])).toHaveLength(1);
    await actor('officer');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    await actor('otherMember');
    expect(await localNames()).toEqual([]);
    expect(await query('select id from public.civic_local_jurisdictions where id = $1', [place.id])).toHaveLength(0);
    expect(await query('select id from public.civic_local_officials where id = $1', [place.official])).toHaveLength(0);
  });

  it('archives a deleted official and keeps the place', async () => {
    const place = await zipPlace();
    await actor('officer');
    expect((await db.query('delete from public.civic_local_officials where id = $1', [place.official])).rowCount).toBe(0);
    expect(await query('select id from public.civic_local_officials_for_org($1)', [chapterA])).toHaveLength(0);
    expect(await query('select id from public.civic_local_jurisdictions_for_org($1)', [chapterA])).toEqual([{ id: place.id }]);
    await actor('member');
    expect(await localNames()).toEqual([]);
    expect((await stored('civic_local_officials', place.official)).archived_at).not.toBeNull();
  });

  it('lists archived places for the chapter officers only and restores one with the officials it had', async () => {
    const place = await zipPlace();
    await actor('officer');
    const [{ id: second }] = await query(`insert into public.civic_local_officials(jurisdiction_id,office,full_name)
      values($1,'Clerk','Lee Park') returning id`, [place.id]);
    await db.query('delete from public.civic_local_officials where id = $1', [second]);
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    const page = await list('place');
    expect(page.items).toEqual([expect.objectContaining({ id: place.id, name: 'Ward Nine', placeKind: 'city', state: 'PA', officials: 1, placeInUse: false })]);
    expect(page.nextCursor).toBeNull();
    expect((await list('official')).items).toEqual([expect.objectContaining({ id: second, fullName: 'Lee Park', placeName: 'Ward Nine', placeArchived: true })]);
    await refuses('select public.restore_civic_local_item($1,$2)', ['official', second], '55000');
    for (const name of ['member', 'otherOfficer']) {
      await actor(name);
      await refuses('select public.list_archived_civic_local_items($1,$2,null,null,50)', [chapterA, 'place']);
      await refuses('select public.restore_civic_local_item($1,$2)', ['place', place.id]);
    }
    await actor('officer');
    expect(await restore('place', place.id)).toEqual({ restored: true, kind: 'place', id: place.id });
    await actor('member');
    expect(await localNames()).toEqual(['Pat Ward']);
    await actor('officer');
    await refuses('select public.restore_civic_local_item($1,$2)', ['place', place.id]);
    expect((await list('official')).items).toEqual([expect.objectContaining({ id: second, placeArchived: false })]);
    expect(await restore('official', second)).toEqual({ restored: true, kind: 'official', id: second });
    await actor('member');
    expect(await localNames()).toEqual(['Lee Park', 'Pat Ward']);
  });

  it('frees an archived name for a new entry and refuses to restore over it', async () => {
    const place = await zipPlace();
    await actor('officer');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    const replacement = await zipPlace();
    await actor('officer');
    expect((await list('place')).items).toEqual([expect.objectContaining({ id: place.id, placeInUse: true })]);
    await refuses('select public.restore_civic_local_item($1,$2)', ['place', place.id], '23505');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [replacement.id]);
    expect(await restore('place', place.id)).toEqual({ restored: true, kind: 'place', id: place.id });
  });

  it('frees an archived exact place for a new entry and refuses to restore over it', async () => {
    const place = await sharedPlace();
    await actor('officer');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    const [{ id: renamed }] = await query(`insert into public.civic_local_jurisdictions(org_id,name,kind,state,place_geoid)
      values($1,'Proofton Borough','borough','PA',$2) returning id`, [chapterA, PLACE]);
    await refuses('select public.restore_civic_local_item($1,$2)', ['place', place.id], '23505');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [renamed]);
    expect(await restore('place', place.id)).toEqual({ restored: true, kind: 'place', id: place.id });
  });

  it('keeps archived rows out of direct writes, reviews and new officials', async () => {
    const place = await zipPlace();
    await actor('officer');
    await refuses('update public.civic_local_jurisdictions set archived_at = now() where id = $1', [place.id]);
    await refuses('update public.civic_local_officials set archived_at = now() where id = $1', [place.official]);
    await refuses("insert into public.civic_local_jurisdictions(org_id,name,kind,state,match_zips,archived_at) values($1,'Gone','city','PA',array['19001'],now())", [chapterA]);
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    expect((await db.query("update public.civic_local_jurisdictions set name = 'Changed' where id = $1", [place.id])).rowCount).toBe(0);
    expect((await db.query("update public.civic_local_officials set party = 'Other' where id = $1", [place.official])).rowCount).toBe(0);
    await refuses("insert into public.civic_local_officials(jurisdiction_id,office,full_name) values($1,'Clerk','Late Entry')", [place.id]);
    await refuses('select public.civic_mark_jurisdiction_reviewed($1)', [place.id]);
    expect((await stored('civic_local_jurisdictions', place.id)).name).toBe('Ward Nine');
  });

  it('hides member reports about an archived place from the officers until it is restored', async () => {
    const place = await zipPlace();
    await actor('member');
    await query("insert into public.civic_local_flags(jurisdiction_id,official_id,user_id,note) values($1,$2,$3,'Wrong phone number')",
      [place.id, place.official, ids.member]);
    await actor('officer');
    expect(await query('select jurisdiction_id from public.civic_local_flags_for_org($1)', [chapterA])).toEqual([{ jurisdiction_id: place.id }]);
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    expect(await query('select jurisdiction_id from public.civic_local_flags_for_org($1)', [chapterA])).toEqual([]);
    await actor('member');
    await refuses("insert into public.civic_local_flags(jurisdiction_id,user_id,note) values($1,$2,'Still wrong')", [place.id, ids.member]);
    await actor('officer');
    await restore('place', place.id);
    expect(await query('select jurisdiction_id from public.civic_local_flags_for_org($1)', [chapterA])).toEqual([{ jurisdiction_id: place.id }]);
  });

  // Ledger 1260: reports about an archived place leave the officers' list, so
  // they no longer count toward a member's five open reports; they count again
  // once the place is restored, and the limit still holds for current places.
  it('counts only reports about current places toward the five-open-reports limit', async () => {
    const place = await zipPlace('Ward Archive');
    const other = await zipPlace('Ward Current');
    const report = "insert into public.civic_local_flags(jurisdiction_id,user_id,note) values($1,$2,'Wrong phone number')";
    await actor('member');
    for (let n = 0; n < 5; n += 1) await query(report, [place.id, ids.member]);
    await refuses(report, [other.id, ids.member], '54000');
    await actor('officer');
    await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id]);
    await actor('member');
    for (let n = 0; n < 5; n += 1) await query(report, [other.id, ids.member]);
    await refuses(report, [other.id, ids.member], '54000');
    await actor('officer');
    expect(await restore('place', place.id)).toEqual({ restored: true, kind: 'place', id: place.id });
    expect(await query('select count(*)::int n from public.civic_local_flags_for_org($1)', [chapterA])).toEqual([{ n: 10 }]);
    await actor('member');
    await refuses(report, [other.id, ids.member], '54000');
  });

  it('pages archived places newest first', async () => {
    const places = [];
    for (const name of ['Ward One', 'Ward Two', 'Ward Three']) places.push((await zipPlace(name)).id);
    await actor('officer');
    for (const id of places) await db.query('delete from public.civic_local_jurisdictions where id = $1', [id]);
    // One proof transaction gives every archive the same now(); spread them.
    await owner();
    for (const [index, id] of places.entries()) {
      await query('update public.civic_local_jurisdictions set archived_at = now() - make_interval(mins => $2) where id = $1', [id, 3 - index]);
    }
    await actor('officer');
    const page = await list('place', chapterA, [null, null], 2);
    expect(page.items.map((item) => item.id)).toEqual([places[2], places[1]]);
    const next = await list('place', chapterA, [page.nextCursor.afterArchivedAt, page.nextCursor.afterId], 2);
    expect(next.items.map((item) => item.id)).toEqual([places[0]]);
    expect(next.nextCursor).toBeNull();
    await refuses('select public.list_archived_civic_local_items($1,$2,now(),null,2)', [chapterA, 'place'], '22023');
    await refuses('select public.list_archived_civic_local_items($1,$2,null,null,2)', [chapterA, 'campaign'], '22023');
    await refuses('select public.restore_civic_local_item($1,$2)', ['campaign', places[0]], '22023');
  });

  it('leaves the account-lifecycle trigger review complete', async () => {
    await owner();
    expect(await query('select * from private.account_lifecycle_referential_action_trigger_issues()')).toEqual([]);
  });

  it('still removes a place and its officials when no user is signed in', async () => {
    const place = await zipPlace();
    await owner();
    expect((await db.query('delete from public.civic_local_jurisdictions where id = $1', [place.id])).rowCount).toBe(1);
    expect(await stored('civic_local_jurisdictions', place.id)).toBeUndefined();
    expect(await stored('civic_local_officials', place.official)).toBeUndefined();
  });
});
