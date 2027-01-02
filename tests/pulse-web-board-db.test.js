// @vitest-environment node
// #14614: the website Pulse board and sharing a
// board as a copy, on #13551 3a's per-hat rows of private.pulse_layouts.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';
import { filesAfterCaseWords } from './helpers/migration.js';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const entry = (key, pinned = false, size) => ({ key, pinned, ...(size ? { size } : {}) });
const spec = { version: 1, measure: 'my_actions', breakdown: 'month', period: '12m', form: 'bars' };
const migrationsDirectory = new URL('../supabase/migrations/', import.meta.url);
const migration = readdirSync(migrationsDirectory).find((name) => name.endsWith('_pulse_web_board_layout.sql'));

it('restates the account exporter with only the board and share mark added to 3a\'s layout projection', () => {
  const body = (name) => readFileSync(new URL(name, migrationsDirectory), 'utf8')
    .match(/CREATE OR REPLACE FUNCTION private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?\$function\$;/g).at(-1);
  const predecessor = body(readdirSync(migrationsDirectory).find((name) => name.endsWith('_pulse_layouts_per_hat.sql')));
  const current = body(migration);
  const added = "'entries',l.entries,'board',l.board,'share_id',l.share_id,'shared_at',l.shared_at)";
  expect(current).toContain(added);
  expect(current.replace(added, "'entries',l.entries)")).toBe(predecessor);
});

live('website Pulse board on an owned disposable database (#14614)', () => {
  let db, org, otherOrg, chapter, foreignChapter, member, peer, president, foreign;
  const sessions = new Map();
  async function fixture(sql, values = []) {
    await db.query('savepoint fixture_write');
    await db.query('set local session_replication_role = replica');
    try { return await db.query(sql, values); }
    catch (error) { await db.query('rollback to savepoint fixture_write'); throw error; }
    finally { await db.query('set local session_replication_role = origin'); }
  }
  async function as(user, sql, values = [], aal = 'aal2') {
    await db.query('savepoint request');
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: 'authenticated', aal, session_id: sessions.get(user) })]);
      await db.query('set local role authenticated');
      const result = await db.query(sql, values);
      await db.query('reset role');
      await db.query('release savepoint request');
      return { code: '', value: result.rows[0]?.v };
    } catch (error) {
      await db.query('rollback to savepoint request');
      return { code: error.code, message: error.message };
    }
  }
  const board = (user = member, hat = 'member', selected = chapter) => as(user, 'select public.get_pulse_board($1,$2) v', [selected, hat]);
  const saveBoard = (entries, user = member, hat = 'member', selected = chapter) => as(user,
    'select public.save_pulse_board($1,$2,$3) v', [selected, entries === null ? null : JSON.stringify(entries), hat]);
  const phone = (user = member, hat = 'member') => as(user, 'select public.get_pulse_layout($1,$2) v', [chapter, hat]);
  const savePhone = (entries, user = member, hat = 'member') => as(user,
    'select public.save_pulse_layout($1,$2,$3) v', [chapter, entries === null ? null : JSON.stringify(entries), hat]);
  const share = (shared, user = member, hat = 'member', selected = chapter) => as(user,
    'select public.share_pulse_board($1,$2,$3) v', [selected, shared, hat]);
  const shared = (surface, user = peer, hat = 'member', selected = chapter) => as(user,
    'select public.list_shared_pulse_boards($1,$2,$3) v', [selected, surface, hat]);
  const rows = async (user = member) => (await db.query("select hat,board,share_id is not null shared from private.pulse_layouts where owner_id=$1 and (board is not null or share_id is not null) order by hat", [user])).rows;
  const phoneRows = async (user = member) => (await db.query('select hat,entries,board is not null has_board from private.pulse_layouts where owner_id=$1 order by hat', [user])).rows;
  const legacy = (entries, user = member) => fixture('insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries) values($1,$2,$3,\'legacy\',$4)', [user, org, chapter, JSON.stringify(entries)]);
  async function chart(owner, chartSpec = spec, selected = chapter) {
    const id = randomUUID();
    await fixture(`insert into private.pulse_saved_charts(id,organization_id,chapter_id,owner_id,title,spec,scope)
      values($1,$2,$3,$4,'Tamarack board proof',$5,'personal')`,
    [id, selected === foreignChapter ? otherOrg : org, selected, owner, chartSpec]);
    return `saved:${id}`;
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'pulse-web-board-rollback-proof' });
    await db.connect(); await db.query('begin'); await db.query("set local statement_timeout = '15s'");
    org = randomUUID(); otherOrg = randomUUID();
    chapter = `board-${org}`; foreignChapter = `board-${otherOrg}`;
    [member, peer, president, foreign] = Array.from({ length: 4 }, () => randomUUID());
    const users = [member, peer, president, foreign];
    await db.query("insert into auth.users(id,email) select id,id::text || '@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values($1,$3,'Tamarack board proof'),($2,$4,'Tamarack other board proof')", [org, otherOrg, `board-${org}`, `board-${otherOrg}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values($1,'Board',$1,187101,$3),($2,'Other board',$2,187102,$4)", [chapter, foreignChapter, org, otherOrg]);
    await db.query('update public.member_profiles set chapter_id=case when id=$2 then $4 else $3 end where id=any($1::uuid[])', [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) select case when id=$2 then $4::uuid else $3::uuid end,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [users, foreign, org, otherOrg]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) select id,case when id=$2 then $4 else $3 end,'active',true,now() from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active',pinned=true,last_selected_at=now()", [users, foreign, chapter, foreignChapter]);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'vp',$2)", [org, president]);
    for (const user of users) {
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
    }
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('reset role'); await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('stores order, pins and sizes per hat, and offers the measures pulse_chart_options lists for the hat', async () => {
    expect(await board()).toMatchObject({ code: '', value: { customized: false, shared: false, entries: [] } });
    for (const [user, hat] of [[member, 'member'], [president, 'vp']]) {
      const measures = (await as(user, "select public.pulse_chart_options($1)->'measures' v", [hat])).value;
      const offered = (await board(user, hat)).value.options.filter((key) => key.startsWith('measure:'));
      expect(offered).toEqual(measures.map((measure) => `measure:${measure}`));
    }
    const entries = [entry('measure:meeting_turnout', true, 'wide'), entry('measure:my_actions', false, 'half'), entry('measure:published_actions')];
    expect((await saveBoard(entries)).code).toBe('');
    expect(await board()).toMatchObject({ code: '', value: { customized: true, entries } });
    // Another hat of the same person keeps its own board.
    const vpEntries = [entry('measure:visible_cases', true)];
    expect((await saveBoard(vpEntries, president, 'vp')).code).toBe('');
    expect((await saveBoard([entry('measure:my_actions')], president, 'member')).code).toBe('');
    expect((await board(president, 'vp')).value.entries).toEqual(vpEntries);
    expect((await board(president, 'member')).value.entries).toEqual([entry('measure:my_actions')]);
    expect((await saveBoard(null, president, 'member')).code).toBe('');
    expect(await rows(president)).toEqual([{ hat: 'vp', board: vpEntries, shared: false }]);
    expect((await saveBoard([])).code).toBe('');
    expect((await board()).value).toMatchObject({ customized: true, entries: [] });
  });

  it('never touches the phone layout table, so a legacy phone layout still shows after a board save', async () => {
    const old = [entry('fixed:poll', true), entry('fixed:actions')];
    await legacy(old);
    expect((await saveBoard([entry('measure:my_actions', true, 'wide')])).code).toBe('');
    expect((await phone()).value).toMatchObject({ customized: true, entries: old });
    // The new hat row starts from the legacy entries, so the phone shows the same layout.
    expect(await phoneRows()).toEqual([{ hat: 'legacy', entries: old, has_board: false }, { hat: 'member', entries: old, has_board: true }]);
    expect((await saveBoard(null)).code).toBe('');
    expect(await rows()).toEqual([]);
    expect((await phone()).value).toMatchObject({ customized: true, entries: old });
    const mine = [entry('fixed:week')];
    expect((await savePhone(mine)).code).toBe('');
    expect((await savePhone(null)).code).toBe('');
    expect((await board()).value).toMatchObject({ customized: false, entries: [] });
  });

  // #15500: a board save or a share copies the old layout onto the hat's row.
  it.each(['board save', 'share'])('keeps the standard phone Pulse when a first %s copies an old layout with no card for the hat', async (first) => {
    const old = [entry('fixed:membership', true)];
    await legacy(old, president);
    const standard = { customized: false, entries: [] };
    expect((await phone(president)).value).toMatchObject(standard);
    // The website board never reads the old layout, so it starts standard too.
    expect((await board(president)).value).toMatchObject(standard);
    const web = [entry('measure:my_actions', true)];
    const saved = first === 'board save';
    expect((await (saved ? saveBoard(web, president) : share(true, president))).code).toBe('');
    expect(await phoneRows(president)).toEqual([{ hat: 'legacy', entries: old, has_board: false }, { hat: 'member', entries: old, has_board: saved }]);
    expect((await phone(president)).value).toMatchObject({ ...standard, shared: !saved });
    expect((await board(president)).value).toMatchObject(saved ? { customized: true, entries: web } : standard);
    expect((await phone(president, 'vp')).value).toMatchObject({ customized: true, entries: old });
  });

  it('keeps a board through a phone reset with no legacy layout, and drops the row only when it holds nothing', async () => {
    const web = [entry('measure:my_actions', true)];
    await savePhone([entry('fixed:poll')]); await saveBoard(web);
    expect((await savePhone(null)).code).toBe('');
    expect((await phone()).value).toMatchObject({ customized: false, entries: [] });
    expect((await board()).value.entries).toEqual(web);
    expect(await phoneRows()).toEqual([{ hat: 'member', entries: null, has_board: true }]);
    expect((await saveBoard(null)).code).toBe('');
    expect(await phoneRows()).toEqual([]);
  });

  it('allows only the hat measures and the caller\'s own live built charts', async () => {
    const mine = await chart(member);
    expect((await saveBoard([entry(mine, false, 'half')])).code).toBe('');
    const denied = ['measure:visible_cases', 'measure:unknown', await chart(peer), await chart(foreign, spec, foreignChapter), `saved:${randomUUID()}`];
    for (const key of denied) expect(await saveBoard([entry(key)])).toEqual({ code: '42501', message: 'layout unavailable' });
    expect((await saveBoard([entry('measure:visible_cases', true)], president, 'vp')).code).toBe('');
    expect(await saveBoard([entry('fixed:poll')])).toEqual({ code: '22023', message: 'invalid layout' });
    expect(await savePhone([entry('measure:my_actions')])).toEqual({ code: '42501', message: 'layout unavailable' });
    expect((await board()).value.entries).toEqual([entry(mine, false, 'half')]);
  });

  it('withdraws keys a lost role or a removed chart no longer offers, without rewriting the board', async () => {
    const key = await chart(president, { ...spec, measure: 'visible_cases' });
    const entries = [entry('measure:visible_cases', true, 'wide'), entry(key), entry('measure:my_actions')];
    expect((await saveBoard(entries, president, 'vp')).code).toBe('');
    expect((await board(president, 'vp')).value.entries).toEqual(entries);
    await fixture("delete from public.organization_role_grants where user_id=$1 and role='vp'", [president]);
    expect((await board(president, 'vp')).code).toBe('42501');
    expect((await board(president)).value.entries).toEqual([]);
    expect((await db.query("select board from private.pulse_layouts where owner_id=$1 and hat='vp'", [president])).rows[0].board).toEqual(entries);
    const mine = await chart(member);
    await saveBoard([entry(mine), entry('measure:my_actions')]);
    await fixture('update private.pulse_saved_charts set deleted_at=now() where id=$1', [mine.slice(6)]);
    expect((await board()).value.entries).toEqual([entry('measure:my_actions')]);
  });

  it('keeps boards private, refuses foreign and missing chapters alike, and refuses a Regional rep', async () => {
    const entries = [entry('measure:my_actions', true)];
    await saveBoard(entries);
    expect((await board(peer)).value).toMatchObject({ customized: false, entries: [] });
    expect((await saveBoard([entry('measure:published_actions')], peer)).code).toBe('');
    expect((await board()).value.entries).toEqual(entries);
    for (const selected of [foreignChapter, `missing-${randomUUID()}`, null]) {
      expect(await board(member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
      expect(await saveBoard([], member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
    }
    for (const value of [entries, null]) {
      expect(await saveBoard(value, member, 'regional_rep')).toEqual({ code: '42501', message: 'Pulse is read-only for a Regional rep. Nothing was saved.' });
    }
    expect((await board()).value.entries).toEqual(entries);
    // The table itself is closed to the client roles, whatever the row.
    expect((await as(member, 'select count(*) v from private.pulse_layouts')).code).toBe('42501');
  });

  it('bounds entries and rejects extra fields, unknown sizes, duplicates and wrong types atomically', async () => {
    const entries = [entry('measure:my_actions')]; await saveBoard(entries);
    const invalid = [{}, 'x', [null], [{ key: 'measure:my_actions' }], [{ ...entry('measure:my_actions'), figures: [1] }],
      [entry('measure:my_actions', false, 'huge')], [{ ...entry('measure:my_actions'), size: 2 }], [{ ...entry('measure:my_actions'), size: 'auto' }],
      [entry('measure:my_actions'), entry('measure:my_actions', true)], [{ key: 'measure:my_actions', pinned: 'true' }],
      [entry('measure:My_actions')], [entry('saved:not-a-uuid')], Array.from({ length: 41 }, () => entry(`saved:${randomUUID()}`))];
    for (const value of invalid) {
      const result = await as(member, 'select public.save_pulse_board($1,$2) v', [chapter, JSON.stringify(value)]);
      expect(result, JSON.stringify(value)?.slice(0, 100)).toEqual({ code: '22023', message: 'invalid layout' });
      expect((await board()).value.entries).toEqual(entries);
    }
  });

  it('requires assured sessions, grants nothing to anon or service_role, and exports boards to their owner only', async () => {
    expect((await as(member, 'select public.get_pulse_board($1) v', [chapter], 'aal1')).code).toBe('42501');
    expect((await as(member, "select public.save_pulse_board($1,'[]') v", [chapter], 'aal1')).code).toBe('42501');
    for (const role of ['anon', 'service_role']) {
      const acl = await db.query("select has_function_privilege($1,'public.get_pulse_board(text,text)','execute') r,has_function_privilege($1,'public.save_pulse_board(text,jsonb,text)','execute') w", [role]);
      expect(acl.rows[0]).toEqual({ r: false, w: false });
    }
    const web = [entry('measure:my_actions', true, 'wide')];
    await saveBoard(web);
    await saveBoard([entry('measure:published_actions')], peer);
    const exported = (await db.query("select private.account_lifecycle_export_additional_domains($1)->'pulse_layouts' v", [member])).rows[0].v;
    expect(exported).toEqual([{ owner_id: member, organization_id: org, chapter_id: chapter, hat: 'member', entries: null, board: web, share_id: null, shared_at: null }]);
    await fixture("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [member]);
    expect((await board()).code).toBe('42501');
    expect((await saveBoard([])).code).toBe('42501');
  });

  it('refuses to roll back over a saved board or share, restores 3a exactly, and applies again', async () => {
    const unwrapped = (text) => text.replace(/^(begin|commit);\s*$/gm, '');
    const forward = unwrapped(readFileSync(new URL(migration, migrationsDirectory), 'utf8'));
    // Named in full, so the generated CI proof list runs this file for a rollback-only change.
    const inverse = unwrapped(readFileSync(new URL('../supabase/rollback/20261221021000_pulse_web_board_layout.sql', import.meta.url), 'utf8'));
    const state = async () => (await db.query(`select
      (select jsonb_object_agg(p.oid::regprocedure::text, jsonb_build_array(md5(pg_get_functiondef(p.oid)), p.proacl::text, pg_get_userbyid(p.proowner)))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public','private') and (p.proname ~ 'pulse_(layout|board)|shared_pulse' or p.proname = 'account_lifecycle_export_additional_domains')) functions,
      (select jsonb_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull order by a.attname)
        from pg_attribute a where a.attrelid = 'private.pulse_layouts'::regclass and a.attnum > 0 and not a.attisdropped) columns,
      (select jsonb_object_agg(c.conname, pg_get_constraintdef(c.oid)) from pg_constraint c where c.conrelid = 'private.pulse_layouts'::regclass) constraints,
      (select jsonb_agg(i.indexdef order by i.indexname) from pg_indexes i where i.schemaname = 'private' and i.tablename = 'pulse_layouts') indexes,
      (select c.relacl::text from pg_class c where c.oid = 'private.pulse_layouts'::regclass) grants,
      (select to_jsonb(m) from private.account_lifecycle_manifest m where m.schema_name = 'private' and m.table_name = 'pulse_layouts') manifest,
      (select jsonb_agg(jsonb_build_array(r.object_name, r.definition_hash) order by r.object_name) from private.account_lifecycle_trigger_review r
        where r.table_name = 'pulse_layouts' or r.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)') review`)).rows[0];
    const old = [entry('fixed:poll', true)];
    await legacy(old);
    await savePhone([entry('fixed:week')], peer);
    const installed = await state();
    // #9491 replaces the export once more, so it goes first and comes back last.
    const placements = readdirSync(migrationsDirectory).find((name) => name.endsWith('_group_placements_and_settings_screen.sql'));
    const later = (folder, name = placements) => unwrapped(readFileSync(new URL(`../supabase/${folder}/${name}`, import.meta.url), 'utf8'));
    // #16131 replaces the pattern review of the phone reader's file, so it goes before them all.
    const caseWords = readdirSync(migrationsDirectory).find((name) => name.endsWith('_case_words_and_changes_ask_who_can_open_the_case.sql'));
    // #16622 replaces the board's options, so it goes first and comes back last.
    const casesByRole = readdirSync(migrationsDirectory).find((name) => name.endsWith('_pulse_charts_hide_one_person_and_never_say_zero_cases.sql'));
    await db.query(later('rollback', casesByRole));
    // What stands on #16131 goes first of all, newest first.
    for (const name of [...filesAfterCaseWords()].reverse()) await db.query(later('rollback', name));
    await db.query(later('rollback', caseWords));
    // #16383 changes the group search of the next file, so it comes off first. Nothing here reads it again.
    for (const suffix of ['_name_searches_nothing_left_after_folding.sql', '_name_searches_in_a_very_large_chapter.sql', '_name_searches_accent_typed_alone.sql']) await db.query(later('rollback', readdirSync(migrationsDirectory).find((name) => name.endsWith(suffix))));
    await db.query(later('rollback'));
    // 20261221024000 replaces the phone reader once more (#15500), so it goes first.
    const reader = (folder) => unwrapped(readFileSync(new URL(`../supabase/${folder}/20261221024000_stale_screens_keep_newer_connection_and_pattern_review.sql`, import.meta.url), 'utf8'));
    // The Home switches (#13235) re-emit the account exporter last, so they go first.
    const homeSwitches = {
      rollback: unwrapped(readFileSync(new URL('../supabase/rollback/20261221041000_home_switches_saved_to_account.sql', import.meta.url), 'utf8')),
      migrations: unwrapped(readFileSync(new URL('../supabase/migrations/20261221041000_home_switches_saved_to_account.sql', import.meta.url), 'utf8')),
    };
    await db.query(homeSwitches.rollback);
    await db.query(reader('rollback'));
    const layoutReader = (await db.query("select prosrc from pg_proc where oid='public.get_pulse_layout(text,text)'::regprocedure")).rows[0].prosrc;
    expect(forward.includes(`$function$${layoutReader}$function$`), 'the reader as this migration wrote it').toBe(true);
    await saveBoard([entry('measure:my_actions')]);
    await db.query('savepoint refused');
    await expect(db.query(inverse)).rejects.toMatchObject({ code: '55000', message: 'saved Pulse boards or shares exist; roll forward instead' });
    await db.query('rollback to savepoint refused');
    expect((await board()).value.entries).toEqual([entry('measure:my_actions')]);
    await saveBoard(null);
    await db.query(inverse);
    const predecessor = await state();
    expect(predecessor.columns.map((column) => column.split(':')[0])).toEqual(['chapter_id', 'entries', 'hat', 'organization_id', 'owner_id']);
    expect(Object.keys(predecessor.functions).filter((name) => name.includes('board') || name.includes('layout_shown'))).toEqual([]);
    const hatLayouts = readFileSync(new URL('20261221015000_pulse_layouts_per_hat.sql', migrationsDirectory), 'utf8');
    for (const name of ['public.get_pulse_layout(text,text)', 'public.save_pulse_layout(text,jsonb,text)', 'private.account_lifecycle_export_additional_domains(uuid)']) {
      const source = (await db.query('select prosrc from pg_proc where oid=$1::regprocedure', [name])).rows[0].prosrc;
      expect(hatLayouts.includes(`$function$${source}$function$`), name).toBe(true);
    }
    // Phone layouts are untouched, and 3a's reader still serves them.
    expect((await phone()).value).toMatchObject({ customized: true, entries: old });
    expect((await phone(peer)).value).toMatchObject({ customized: true, entries: [entry('fixed:week')] });
    await db.query(forward);
    await db.query(reader('migrations'));
    await db.query(homeSwitches.migrations);
    await db.query(later('migrations'));
    await db.query(later('migrations', caseWords));
    for (const name of filesAfterCaseWords()) await db.query(later('migrations', name));
    await db.query(later('migrations', casesByRole));
    await db.query('reset search_path'); // that file empties it for its own transaction, which is this one
    expect(await state()).toEqual(installed);
    expect((await phone(peer)).value).toMatchObject({ customized: true, shared: false, entries: [entry('fixed:week')] });
  });

  describe('sharing a board as a copy', () => {
    beforeEach(async () => {
      await fixture("update public.member_profiles set full_name='  Dana Rivera ' where id=$1", [member]);
    });

    it('shares the caller\'s hat, lists a copy cut to each viewer, and never lists the sharer to themself', async () => {
      const mine = await chart(member);
      const web = [entry('measure:meeting_turnout', true, 'wide'), entry(mine), entry('measure:my_actions', false, 'half')];
      const phoneEntries = [entry('fixed:poll', true), entry('fixed:week'), entry(mine)];
      expect(await share(true)).toEqual({ code: '22023', message: 'Save a board before sharing it.' });
      await saveBoard(web); await savePhone(phoneEntries);
      expect((await board()).value.shared).toBe(false);
      expect(await share(true)).toEqual({ code: '', value: { shared: true } });
      expect((await board()).value.shared).toBe(true);
      expect((await phone()).value.shared).toBe(true);
      const [first] = (await db.query('select share_id from private.pulse_layouts where owner_id=$1 and share_id is not null', [member])).rows;
      expect(await share(true)).toEqual({ code: '', value: { shared: true } });
      expect((await db.query('select share_id from private.pulse_layouts where owner_id=$1 and share_id is not null', [member])).rows).toEqual([first]);
      expect(await shared('web')).toEqual({ code: '', value: [{ share: first.share_id, name: 'Dana Rivera', entries: [web[0], web[2]] }] });
      expect(await shared('phone')).toEqual({ code: '', value: [{ share: first.share_id, name: 'Dana Rivera', entries: [phoneEntries[0], phoneEntries[1]] }] });
      expect((await shared('phone', president, 'vp')).value).toEqual([{ share: first.share_id, name: 'Dana Rivera', entries: [phoneEntries[0]] }]);
      expect(await shared('web', member)).toEqual({ code: '', value: [] });
      // Using it is an ordinary save of the copy; later changes by the sharer do not follow.
      expect((await saveBoard((await shared('web')).value[0].entries, peer)).code).toBe('');
      await saveBoard([entry('measure:published_actions')]);
      expect((await board(peer)).value.entries).toEqual([web[0], web[2]]);
      expect((await shared('web')).value[0].entries).toEqual([entry('measure:published_actions')]);
    });

    it('shares a phone layout alone, including a legacy one, and lists nothing after an explicit phone reset', async () => {
      await legacy([entry('fixed:poll', true)]);
      expect(await share(true)).toEqual({ code: '', value: { shared: true } });
      expect(await rows()).toEqual([{ hat: 'member', board: null, shared: true }]);
      expect((await phone()).value).toMatchObject({ customized: true, shared: true, entries: [entry('fixed:poll', true)] });
      expect((await shared('phone')).value).toMatchObject([{ entries: [entry('fixed:poll', true)] }]);
      expect((await shared('web')).value).toEqual([]);
      expect((await savePhone(null)).code).toBe('');
      expect((await shared('phone')).value).toEqual([]);
      expect(await share(false)).toEqual({ code: '', value: { shared: false } });
      expect(await rows()).toEqual([]);
      // The explicit reset over the legacy row stays (3a).
      expect(await phoneRows()).toEqual([{ hat: 'legacy', entries: [entry('fixed:poll', true)], has_board: false }, { hat: 'member', entries: null, has_board: false }]);
    });

    it('shares one hat per person and chapter at a time', async () => {
      await saveBoard([entry('measure:my_actions')], president, 'member');
      const vp = [entry('measure:visible_cases', true), entry('measure:published_actions')];
      await saveBoard(vp, president, 'vp');
      expect((await share(true, president, 'member')).code).toBe('');
      expect((await share(true, president, 'vp')).code).toBe('');
      expect(await rows(president)).toEqual([
        { hat: 'member', board: [entry('measure:my_actions')], shared: false }, { hat: 'vp', board: vp, shared: true }]);
      expect((await board(president, 'member')).value.shared).toBe(false);
      // A member viewer gets only the card a member may place from the vp board.
      expect((await shared('web')).value).toMatchObject([{ entries: [entry('measure:published_actions')] }]);
    });

    it('stops a share, drops a sharer who left the chapter, and gives a later share a new id', async () => {
      await saveBoard([entry('measure:my_actions')]); await share(true);
      expect((await shared('phone')).value).toEqual([]);
      expect((await shared('web')).value).toHaveLength(1);
      await fixture("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [member, chapter]);
      expect((await shared('web')).value).toEqual([]);
      await fixture("update public.member_chapter_memberships set status='active',revoked_at=null where user_id=$1 and chapter_id=$2", [member, chapter]);
      const [before] = (await db.query('select share_id from private.pulse_layouts where owner_id=$1 and share_id is not null', [member])).rows;
      expect(await share(false)).toEqual({ code: '', value: { shared: false } });
      expect((await shared('web')).value).toEqual([]);
      expect(await rows()).toEqual([{ hat: 'member', board: [entry('measure:my_actions')], shared: false }]);
      await share(true);
      const [after] = (await db.query('select share_id from private.pulse_layouts where owner_id=$1 and share_id is not null', [member])).rows;
      expect(after.share_id).not.toBe(before.share_id);
      // A board reset keeps the share while it is shared; stopping then removes the row.
      await saveBoard(null);
      expect(await rows()).toEqual([{ hat: 'member', board: null, shared: true }]);
      expect(await share(false)).toEqual({ code: '', value: { shared: false } });
      expect(await rows()).toEqual([]);
    });

    it('shows no name for a sharer with a blank profile name, and keeps other chapters out', async () => {
      await fixture("update public.member_profiles set full_name='   ' where id=$1", [member]);
      await saveBoard([entry('measure:my_actions')]); await share(true);
      expect((await shared('web')).value).toMatchObject([{ name: null }]);
      for (const selected of [foreignChapter, `missing-${randomUUID()}`, null]) {
        expect(await shared('web', peer, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
        expect(await share(true, member, 'member', selected)).toEqual({ code: '42501', message: 'layout unavailable' });
      }
      expect((await shared('web', foreign, 'member', foreignChapter)).value).toEqual([]);
    });

    it('refuses a Regional rep, bad input, plain sessions and the client roles', async () => {
      await saveBoard([entry('measure:my_actions')]);
      for (const value of [true, false]) {
        expect(await share(value, member, 'regional_rep')).toEqual({ code: '42501', message: 'Pulse is read-only for a Regional rep. Nothing was shared.' });
      }
      expect(await share(null)).toEqual({ code: '22023', message: 'invalid share' });
      for (const surface of ['desk', null, 'WEB']) expect(await shared(surface)).toEqual({ code: '22023', message: 'invalid surface' });
      expect((await as(member, 'select public.share_pulse_board($1,true) v', [chapter], 'aal1')).code).toBe('42501');
      expect((await as(peer, "select public.list_shared_pulse_boards($1,'web') v", [chapter], 'aal1')).code).toBe('42501');
      for (const role of ['anon', 'service_role']) {
        const acl = await db.query("select has_function_privilege($1,'public.share_pulse_board(text,boolean,text)','execute') s,has_function_privilege($1,'public.list_shared_pulse_boards(text,text,text)','execute') l", [role]);
        expect(acl.rows[0]).toEqual({ s: false, l: false });
      }
      expect(await rows()).toEqual([{ hat: 'member', board: [entry('measure:my_actions')], shared: false }]);
    });

    it('exports the share mark to its owner', async () => {
      await saveBoard([entry('measure:my_actions')]); await share(true);
      const [exported] = (await db.query("select private.account_lifecycle_export_additional_domains($1)->'pulse_layouts' v", [member])).rows[0].v;
      expect(exported.share_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(typeof exported.shared_at).toBe('string');
    });
  });
});
