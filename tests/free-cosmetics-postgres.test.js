// @vitest-environment node
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import pg from 'pg';
import { offlinePostgres } from './tamarack-postgres-helper.mjs';
import { loadMigrationSql, fnBody } from './helpers/migration.js';

const org = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const admin = '20000000-0000-4000-8000-000000000001';
const member = '20000000-0000-4000-8000-000000000002';
const outsider = '20000000-0000-4000-8000-000000000003';
const RETIRE_MIGRATION = '20261104074500_';
const DESK_STRIP_MIGRATION = '20261208110000_';
const GRANTOR_MIGRATION = '20261127224931_';
const SHARED_READ_MIGRATION = '20261206104180_';
const PRICES_MIGRATION = '20261209111500_';
const REWARD_THEMES_MIGRATION = '20261209111459_';
const PARTICLES_MIGRATION = '20261210233000_';
const GLOW_FRAME_MIGRATION = '20261211054500_';
let db;
async function bootstrap() {
  const database = await offlinePostgres({ durable: false }); db = database.client;
  await db.query(`create schema auth; create schema private; create schema extensions;
    create extension pgcrypto with schema extensions;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth,private,public to anon,authenticated,service_role;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('proof.user',true),'')::uuid $$;
    create function private.mfa_satisfied() returns boolean language sql stable as $$ select current_setting('proof.mfa',true)='true' $$;
    create function private.staff_mfa_required(uuid) returns boolean language sql stable as $$ select false $$;
    create function private.has_second_factor(uuid) returns boolean language sql stable as $$ select true $$;
    create function private.lock_message_lifecycle() returns void language sql as $$ select $$;
    create table public.organizations(id uuid primary key,status text default 'active');
    create table public.chapters(id text primary key,organization_id uuid references public.organizations(id));
    create table public.member_profiles(id uuid primary key,chapter_id text,full_name text);
    create table public.organization_memberships(organization_id uuid,user_id uuid,status text default 'active',revoked_at timestamptz);
    create table public.member_chapter_memberships(chapter_id text,user_id uuid,status text default 'active');
    create table public.organization_role_grants(organization_id uuid,user_id uuid,role text);
    create table public.member_rights_lessons(id text primary key,steps jsonb);
    create table public.member_rights_progress(lesson_id text references public.member_rights_lessons(id),user_id uuid references auth.users(id),completed_steps int[] not null default '{}',primary key(lesson_id,user_id));
    create table private.account_lifecycle_manifest(schema_name text,table_name text,user_column text,delete_disposition text,export_disposition text,export_inventory_basis text,exclusion_reason text,note text,primary key(schema_name,table_name,user_column));
    create table private.account_lifecycle_trigger_review(kind text,schema_name text,table_name text,object_name text,definition_hash text,primary key(kind,schema_name,table_name,object_name));
    create function private.account_lifecycle_trigger_surface() returns table(kind text,schema_name text,table_name text,object_name text,definition_hash text) language sql as $$ select null::text,null::text,null::text,null::text,null::text where false $$;
  `);
  await db.query(fnBody(loadMigrationSql('20260822010000_'), 'private.current_member_organization'));
  await db.query(`create function private.current_member_chapter() returns text language sql stable as $$ select chapter_id from public.member_profiles where id=auth.uid() $$`);
  await db.query(fnBody(loadMigrationSql('20260902050000_'), 'private.current_mobile_staff_organization'));
  await db.query(fnBody(loadMigrationSql('20260903040000_'), 'private.has_organization_role'));
  const locks = loadMigrationSql('20260907150000_');
  for (const name of ['private.lock_case_graph','private.lock_case_graph_statement','private.lock_case_graph_row_keys']) await db.query(fnBody(locks,name));
  await db.query(loadMigrationSql('20261029235156_'));
  return database;
}
async function seed() {
  await db.query(`rollback;begin;truncate private.free_cosmetic_selections,private.free_cosmetic_awards,public.member_rights_progress;
    delete from public.organization_role_grants;delete from public.member_chapter_memberships;delete from public.organization_memberships;
    delete from public.member_profiles;delete from public.chapters;delete from public.organizations;delete from auth.users;
    insert into auth.users values('${admin}'),('${member}'),('${outsider}');
    insert into public.organizations(id) values('${org}'),('${other}');
    insert into public.chapters values('a','${org}'),('b','${other}');
    insert into public.member_profiles values('${admin}','a','Admin'),('${member}','a','New member'),('${outsider}','b','Other member');
    insert into public.organization_memberships(organization_id,user_id) values('${org}','${admin}'),('${org}','${member}'),('${other}','${outsider}');
    insert into public.member_chapter_memberships(chapter_id,user_id) values('a','${admin}'),('a','${member}'),('b','${outsider}');
    insert into public.organization_role_grants values('${org}','${admin}','admin');
    insert into public.member_rights_lessons values('lesson','["Read","Reflect"]'),('empty','[]') on conflict do nothing;
    select set_config('proof.mfa','true',true);select set_config('proof.user','',true);`);
}
async function as(user, sql, args = [], { role = 'authenticated', mfa = true } = {}) {
  await db.query('savepoint attempt');
  try {
    await db.query("select set_config('proof.user',$1,true),set_config('proof.mfa',$2,true)",[user ?? '',String(mfa)]);
    await db.query(`set local role ${role}`);
    const result = (await db.query(sql,args)).rows;
    await db.query('reset role;release savepoint attempt'); return result;
  } catch (error) { await db.query('rollback to savepoint attempt;release savepoint attempt'); throw error; }
}
const grant = (key = 'golden-mark', target = member, reason = 'Welcome from day one') => as(admin,'select public.grant_free_cosmetic($1,$2,$3,$4) id',[org,target,key,reason]);
const list = (user = member, organization = org, options) => as(user,'select public.get_free_cosmetics($1) w',[organization],options).then((rows) => rows[0].w);
const select = (kind, key, user = member, organization = org) => as(user,'select public.set_free_cosmetic($1,$2,$3)',[organization,kind,key]);
async function progress(steps, { user = member, lesson = 'lesson', mfa = true } = {}) {
  // Existing RLS is outside this migration. Simulate its already-authorized
  // write as the owner while keeping the actual session/trigger inputs.
  return as(user,`insert into public.member_rights_progress values($1,$2,$3)
    on conflict(lesson_id,user_id) do update set completed_steps=excluded.completed_steps`,[lesson,user,steps],{role:'postgres',mfa});
}

// The chain up to reward prices in points (#12754): the retirement, the desk
// strip, the latest get_free_cosmetics body on Main and the helpers it calls.
async function pricesChain() {
    await db.query(loadMigrationSql(RETIRE_MIGRATION));
    await db.query(loadMigrationSql(DESK_STRIP_MIGRATION));
    // The latest get_free_cosmetics body on Main and the helpers it calls;
    // the directory and session helpers are outside this change.
    await db.query(`create function private.member_pin_session_restricted() returns boolean language sql stable as $$ select false $$;
      create function private.member_has_chapter_role(text,text[]) returns boolean language sql stable as $$ select false $$;
      create function private.member_directory_officer(uuid,text) returns boolean language sql stable as $$ select false $$;
      create function private.lock_case_graph_read() returns void language sql as $$ select $$;
      create table public.member_point_events(id uuid primary key default extensions.gen_random_uuid(),
        user_id uuid not null references auth.users(id) on delete cascade, organization_id uuid,
        action_key text not null, points integer not null, occurred_at timestamptz not null default now());
      grant select on public.member_point_events to authenticated;
      create table public.organization_configuration_audit(id uuid primary key default extensions.gen_random_uuid(),
        organization_id uuid not null references public.organizations(id), actor_user_id uuid references auth.users(id) on delete set null,
        action text not null check (action in ('setting_updated','setting_reset','label_updated','label_removed')),
        item_key text not null check (item_key ~ '^[a-z][a-zA-Z0-9_.-]{1,79}$'), previous_value jsonb, new_value jsonb,
        created_at timestamptz not null default clock_timestamp());
      create function private.reward_economy_scope(p_organization_id uuid) returns uuid language sql stable
        as $$ select case when current_setting('proof.scope',true)='org' then p_organization_id end $$;`);
    await db.query(fnBody(loadMigrationSql(GRANTOR_MIGRATION), 'public.get_free_cosmetics'));
    await db.query(fnBody(loadMigrationSql(SHARED_READ_MIGRATION), 'public.get_free_cosmetics'));
    await db.query(fnBody(loadMigrationSql('20261201175318_'), 'private.reward_points_for'));
    await db.query(loadMigrationSql(PRICES_MIGRATION));
}

// OPS-UNIONGROUND-GOLDEN-HOUR-COSMETIC-CATALOG-RETIRE-20261104: apply the
// retirement on top of data the original RPCs wrote.
describe('retiring the Golden Hour theme cosmetic over existing data, real PostgreSQL', () => {
  let database;
  beforeAll(async () => { database = await bootstrap(); }, 120_000);
  afterAll(async () => { await database?.close(); });
  it('keeps the award in history, clears the stored theme selection and keeps other selections', async () => {
    await seed();
    for (const key of ['golden-hour','golden-mark']) await grant(key);
    await select('theme','golden-hour'); await select('icon','golden-mark');
    expect((await list()).items.map((item) => item.key)).toContain('golden-hour');
    await db.query(loadMigrationSql(RETIRE_MIGRATION));
    await db.query('begin');
    const w = await list();
    expect(w.items.map((item) => item.key)).toEqual(['learning-spark','golden-mark']);
    expect(w.history.map((award) => award.itemKey).sort()).toEqual(['golden-hour','golden-mark']);
    expect(w.history.find((award) => award.itemKey === 'golden-hour')).toMatchObject({userId:member,grantedBy:admin,source:'admin',reason:'Welcome from day one'});
    expect(w.items.find((item) => item.key === 'golden-mark').selected).toBe(true);
    expect((await db.query('select kind,item_key from private.free_cosmetic_selections')).rows).toEqual([{kind:'icon',item_key:'golden-mark'}]);
    expect((await db.query('select key from private.free_cosmetic_catalog where retired_at is not null')).rows).toEqual([{key:'golden-hour'}]);
    await db.query('rollback');
  });
});

// #7016: the migration must take the case-graph gate before any
// catalog lock, the order the RPCs use, or it can deadlock with a request.
describe('retiring the Golden Hour theme cosmetic while a request holds the case-graph gate, real PostgreSQL', () => {
  let database, migrator;
  beforeAll(async () => {
    database = await bootstrap();
    migrator = new pg.Client({ host: db.host, port: db.port, user: db.user, database: db.database });
    await migrator.connect();
  }, 120_000);
  afterAll(async () => { await migrator?.end(); await database?.close(); });
  it('waits for the gate holding no catalog lock, then applies once the request finishes', async () => {
    const sql = loadMigrationSql(RETIRE_MIGRATION);
    expect(sql.indexOf('select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);')).toBeGreaterThan(-1);
    expect(sql.indexOf('select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);')).toBeLessThan(sql.indexOf('alter table'));
    const pid = (await migrator.query('select pg_backend_pid() pid')).rows[0].pid;
    // The request has passed its first statement (the gate) but not yet read the catalog.
    await db.query("rollback;begin;set local lock_timeout='3s';select private.lock_case_graph(array[]::uuid[],array[]::uuid[])");
    const applying = migrator.query(sql).then(() => null, (error) => error);
    let waiting = false;
    for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
      waiting = (await db.query("select exists(select 1 from pg_locks where pid=$1 and not granted and locktype='advisory') w",[pid])).rows[0].w;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(waiting).toBe(true);
    const held = await db.query(`select mode from pg_locks where pid=$1 and granted
      and relation in ('private.free_cosmetic_catalog'::regclass,'private.free_cosmetic_selections'::regclass)`,[pid]);
    expect(held.rows).toEqual([]);
    // The request now reads the catalog and writes a selection without waiting on the migration.
    expect((await db.query('select count(*)::int n from private.free_cosmetic_catalog')).rows[0].n).toBe(3);
    await db.query('delete from private.free_cosmetic_selections');
    await db.query('commit');
    expect(await applying).toBeNull();
    expect((await db.query('select key from private.free_cosmetic_catalog where retired_at is not null')).rows).toEqual([{key:'golden-hour'}]);
  });
});

describe('free cosmetic grants and milestones, real PostgreSQL', () => {
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await db.query(loadMigrationSql(RETIRE_MIGRATION));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(seed);
  // #12754 replaced the October 29 "no points" rule: prices and spending are
  // proven in the priced-rewards suite at the end of this file.
  it('grants every listed cosmetic on day one, at no cost to the worker', async () => {
    expect((await list()).history).toEqual([]);
    for (const key of ['learning-spark','golden-mark']) await grant(key);
    const w = await list();
    expect(w.items.every((item) => item.earned)).toBe(true);
    expect(w.history).toHaveLength(2);
    expect(w.history[0]).toMatchObject({userId:member,grantedBy:admin,reason:'Welcome from day one',source:'admin'});
    expect(w.history[0].createdAt).toBeTruthy();
  });
  it('denies member self-grants, cross-organization grants, anonymous calls and insufficient MFA', async () => {
    await expect(as(member,'select public.grant_free_cosmetic($1,$2,$3,$4)',[org,member,'golden-mark','Self'])).rejects.toMatchObject({code:'42501'});
    await expect(grant('golden-mark',outsider)).rejects.toMatchObject({code:'42501'});
    await expect(list(null,org,{role:'anon'})).rejects.toMatchObject({code:'42501'});
    await expect(list(admin,org,{mfa:false})).rejects.toMatchObject({code:'42501'});
    await db.query("update public.organization_role_grants set role='vp'");
    await expect(grant()).rejects.toMatchObject({code:'42501'});
  });
  it('fails closed when the selected organization changes or a membership is revoked', async () => {
    await expect(select('theme',null,member,other)).rejects.toMatchObject({code:'42501'});
    await expect(list(member,other)).rejects.toMatchObject({code:'42501'});
    await db.query('update public.organization_memberships set revoked_at=now() where user_id=$1',[member]);
    await expect(grant()).rejects.toMatchObject({code:'42501'});
    await expect(list()).rejects.toMatchObject({code:'42501'});
  });
  it('does not leak another organization history or recipient list', async () => {
    await grant();
    const w = await list(outsider,other);
    expect(w.history).toEqual([]); expect(w.recipients).toEqual([]); expect(w.canGrant).toBe(false);
    expect((await list(admin)).recipients.map((x) => x.id).sort()).toEqual([admin,member].sort());
    expect((await list()).recipients).toEqual([]);
  });
  it('supports chapterless organization administrators without guessing between multiple organizations', async () => {
    await db.query('update public.member_profiles set chapter_id=null where id=$1',[admin]);
    await db.query('delete from public.member_chapter_memberships where user_id=$1',[admin]);
    expect((await list(admin)).canGrant).toBe(true);
    await grant();expect((await list()).history).toHaveLength(1);
    await progress([0,1],{user:admin});
    expect((await list(admin)).history.some((award)=>award.itemKey==='learning-spark')).toBe(true);
    await db.query('insert into public.organization_memberships(organization_id,user_id) values($1,$2)',[other,admin]);
    await expect(list(admin)).rejects.toMatchObject({code:'42501'});
  });
  it('makes manual retries idempotent and retains the original attribution/reason', async () => {
    const first = (await grant())[0].id;
    expect((await grant('golden-mark',member,'Retry'))[0].id).toBe(first);
    expect((await list()).history).toHaveLength(1);
    expect((await list()).history[0].reason).toBe('Welcome from day one');
  });
  it('recovers from failed grants without recording a partial award', async () => {
    await expect(grant('golden-mark',member,'  ')).rejects.toMatchObject({code:'22023'});
    await expect(grant('unknown')).rejects.toMatchObject({code:'22023'});
    expect((await list()).history).toEqual([]);
    await grant(); expect((await list()).history).toHaveLength(1);
  });
  it('persists apply/remove for all types and refuses unearned or wrong-kind selections', async () => {
    await expect(select('icon','golden-mark')).rejects.toMatchObject({code:'42501'});
    for (const [kind,key] of [['badge','learning-spark'],['icon','golden-mark']]) {
      await grant(key); await select(kind,key);
      expect((await list()).items.find((item) => item.key === key).selected).toBe(true);
      await select(kind,null);
      const item = (await list()).items.find((item) => item.key === key);
      expect(item.earned).toBe(true); expect(item.selected).not.toBe(true);
    }
    await expect(select('theme','learning-spark')).rejects.toMatchObject({code:'42501'});
  });
  it('awards a verified complete checklist once, never for partial, duplicate or out-of-range steps', async () => {
    for (const steps of [[0],[0,0],[-1,0],[0,2],[0,1,2]]) {
      await progress(steps); expect((await list()).history).toEqual([]);
    }
    await progress([1,0]); await progress([0,1]); await progress([]); await progress([0,1]);
    const w = await list(); expect(w.history).toHaveLength(1);
    expect(w.history[0]).toMatchObject({itemKey:'learning-spark',source:'rights_checklist',grantedBy:member});
  });
  it('does not award an empty checklist, unauthenticated seed or insufficient-MFA meeting', async () => {
    await progress([],{lesson:'empty'}); await progress([0,1],{mfa:false});
    expect((await list()).history).toEqual([]);
    await db.query("select set_config('proof.user','',true)");
    await db.query("insert into public.member_rights_progress values('lesson',$1,'{0,1}') on conflict do nothing",[outsider]);
    expect((await list(outsider,other)).history).toEqual([]);
  });
  it('denies direct storage reads/writes, retains history when the actor is deleted, and removes the recipient data', async () => {
    await grant();
    await expect(as(member,'select * from private.free_cosmetic_awards')).rejects.toMatchObject({code:'42501'});
    await expect(as(admin,"insert into private.free_cosmetic_selections values($1,$2,'icon','golden-mark',now())",[org,member])).rejects.toMatchObject({code:'42501'});
    await db.query('delete from auth.users where id=$1',[admin]);
    expect((await list()).history[0].grantedBy).toBeNull();
    await db.query('delete from auth.users where id=$1',[member]);
    expect((await db.query('select count(*)::int n from private.free_cosmetic_awards')).rows[0].n).toBe(0);
  });
  it('no longer lists Golden Hour and refuses to grant or apply it, even to an earlier recipient', async () => {
    for (const user of [member,admin]) expect((await list(user)).items.map((item) => item.key)).toEqual(['learning-spark','golden-mark']);
    await expect(grant('golden-hour')).rejects.toMatchObject({code:'22023'});
    expect((await list()).history).toEqual([]);
    // An award made before the retirement stays referenced by the catalog row.
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason)
      values($1,$2,'golden-hour',$3,'admin','Before retirement')`,[org,member,admin]);
    await expect(grant('golden-hour')).rejects.toMatchObject({code:'22023'});
    await expect(grant('golden-hour',admin)).rejects.toMatchObject({code:'22023'});
    await expect(select('theme','golden-hour')).rejects.toMatchObject({code:'42501'});
    expect((await db.query('select count(*)::int n from private.free_cosmetic_awards')).rows[0].n).toBe(1);
    expect((await db.query('select count(*)::int n from private.free_cosmetic_selections')).rows[0].n).toBe(0);
  });
  it('keeps a retired award in the recipient and administrator history', async () => {
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason)
      values($1,$2,'golden-hour',$3,'admin','Before retirement')`,[org,member,admin]);
    await grant('golden-mark');
    for (const user of [member,admin]) {
      const w = await list(user);
      expect(w.items.some((item) => item.key === 'golden-hour')).toBe(false);
      expect(w.history.map((award) => award.itemKey).sort()).toEqual(['golden-hour','golden-mark']);
      expect(w.history.find((award) => award.itemKey === 'golden-hour')).toMatchObject({userId:member,grantedBy:admin,source:'admin',reason:'Before retirement'});
    }
    expect((await list(outsider,other)).history).toEqual([]);
  });
});

// #12483: the desk strip is an earned rail layout, selected like the others.
describe('the desk strip rail layout cosmetic, real PostgreSQL', () => {
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await db.query(loadMigrationSql(RETIRE_MIGRATION));
    await db.query(loadMigrationSql(DESK_STRIP_MIGRATION));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(seed);
  it('lists the desk strip as a layout a person has not earned yet', async () => {
    expect((await list()).items.find((item) => item.key === 'desk-strip')).toMatchObject({ kind: 'layout', labelEn: 'Desk strip', labelEs: 'Franja de escritorios', earned: false });
  });
  it('refuses the layout before it is earned, then applies and clears it after an administrator grants it', async () => {
    await expect(select('layout', 'desk-strip')).rejects.toMatchObject({ code: '42501' });
    await grant('desk-strip', member, 'Rail pilot');
    await expect(select('icon', 'desk-strip')).rejects.toMatchObject({ code: '42501' });
    await select('layout', 'desk-strip');
    expect((await list()).items.find((item) => item.key === 'desk-strip')).toMatchObject({ earned: true, selected: true });
    await select('layout', null);
    const item = (await list()).items.find((row) => row.key === 'desk-strip');
    expect(item.earned).toBe(true); expect(item.selected).not.toBe(true);
    await expect(select('rail', 'desk-strip')).rejects.toMatchObject({ code: '22023' });
  });
  it('awards the desk strip with Learning Spark on one verified checklist completion, once', async () => {
    await progress([0]); expect((await list()).history).toEqual([]);
    await progress([0, 1]); await progress([]); await progress([0, 1]);
    const w = await list();
    expect(w.history.map((award) => award.itemKey).sort()).toEqual(['desk-strip', 'learning-spark']);
    expect(w.history.every((award) => award.source === 'rights_checklist' && award.grantedBy === member)).toBe(true);
    await select('layout', 'desk-strip');
    expect((await list()).items.find((item) => item.key === 'desk-strip').selected).toBe(true);
  });
  it('awards nothing for an insufficient-MFA completion', async () => {
    await progress([0, 1], { mfa: false });
    expect((await list()).history).toEqual([]);
  });
});

// #12754 (REQ-UNIONGROUND-REWARDS-PRICED-IN-POINTS-SET-BY-EACH-ORGANIZATION-20261207):
// each organization prices its catalog in points; taking a reward spends them.
describe('reward prices in points set by each organization, real PostgreSQL', () => {
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await pricesChain();
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(async () => { await seed(); await db.query("truncate private.free_cosmetic_prices, public.member_point_events, public.organization_configuration_audit"); });
  const price = (key, points, user = admin, organization = org) => as(user, 'select public.set_free_cosmetic_price($1,$2,$3)', [organization, key, points]);
  const take = (key, shown, user = member, organization = org, options) => as(user, 'select public.take_free_cosmetic($1,$2,$3) r', [organization, key, shown], options).then((rows) => rows[0].r);
  const earn = (points, user = member, organization = null) => db.query(
    'insert into public.member_point_events(user_id,organization_id,action_key,points) values($1,$2,$3,$4)',
    [user, organization, `proof-${Math.round(points)}-${user}-${organization}-${Date.now()}-${performance.now()}`, points]);
  const item = async (key, user = member) => (await list(user)).items.find((row) => row.key === key);

  it('starts with no price on any item, so items are earned as before and a member cannot take one', async () => {
    const w = await list();
    expect(w.items.every((row) => row.price === null)).toBe(true);
    expect(w.points).toEqual({ earned: 0, spent: 0, available: 0 });
    await earn(50);
    await expect(take('golden-mark', 0)).rejects.toMatchObject({ code: '22023', message: 'reward not offered for points' });
    await grant('golden-mark');
    expect(await item('golden-mark')).toMatchObject({ earned: true, price: null });
    expect((await list()).history[0]).toMatchObject({ source: 'admin', pointsSpent: 0 });
  });
  it('marks the desk strip website only and nothing else', async () => {
    const w = await list();
    expect(w.items.filter((row) => row.websiteOnly).map((row) => row.key)).toEqual(['desk-strip']);
  });
  it('lets only an organization administrator set, change and clear a price, zero included', async () => {
    await expect(price('golden-mark', 10, member)).rejects.toMatchObject({ code: '42501' });
    await expect(price('golden-mark', 10, admin, other)).rejects.toMatchObject({ code: '42501' });
    await expect(as(admin, 'select public.set_free_cosmetic_price($1,$2,$3)', [org, 'golden-mark', 10], { mfa: false })).rejects.toMatchObject({ code: '42501' });
    await expect(price('golden-mark', -1)).rejects.toMatchObject({ code: '22023' });
    await expect(price('golden-mark', 1000001)).rejects.toMatchObject({ code: '22023' });
    await expect(price('golden-hour', 5)).rejects.toMatchObject({ code: '22023' });
    await expect(price('unknown', 5)).rejects.toMatchObject({ code: '22023' });
    await price('golden-mark', 0); expect((await item('golden-mark')).price).toBe(0);
    await price('golden-mark', 40); expect((await item('golden-mark')).price).toBe(40);
    expect((await item('golden-mark', admin)).price).toBe(40);
    await price('golden-mark', null); expect((await item('golden-mark')).price).toBeNull();
  });
  // #13495: every price set, change and clear is
  // audited like the other organization settings.
  it('writes an organization audit row for each price set, change and clear, and none for a no-op', async () => {
    const audit = async () => (await db.query(`select organization_id, actor_user_id, action, item_key, previous_value, new_value
      from public.organization_configuration_audit order by created_at, id`)).rows;
    await price('golden-mark', 25);
    await price('golden-mark', 25);
    await price('golden-mark', 0);
    await price('golden-mark', null);
    await price('golden-mark', null);
    expect(await audit()).toEqual([
      { organization_id: org, actor_user_id: admin, action: 'setting_updated', item_key: 'rewards.price.golden-mark', previous_value: null, new_value: 25 },
      { organization_id: org, actor_user_id: admin, action: 'setting_updated', item_key: 'rewards.price.golden-mark', previous_value: 25, new_value: 0 },
      { organization_id: org, actor_user_id: admin, action: 'setting_reset', item_key: 'rewards.price.golden-mark', previous_value: 0, new_value: null },
    ]);
    await expect(price('golden-mark', 5, member)).rejects.toMatchObject({ code: '42501' });
    await expect(price('golden-mark', -5)).rejects.toMatchObject({ code: '22023' });
    expect(await audit()).toHaveLength(3);
  });
  it('keeps one organization price out of another organization catalog', async () => {
    await price('golden-mark', 25);
    expect((await list(outsider, other)).items.find((row) => row.key === 'golden-mark').price).toBeNull();
    await db.query("insert into public.organization_role_grants values($1,$2,'admin')", [other, outsider]);
    await expect(take('golden-mark', 25, outsider, other)).rejects.toMatchObject({ code: '22023', message: 'reward not offered for points' });
  });
  it('spends the price when a member takes a reward and says how many more points are needed', async () => {
    await price('golden-mark', 30);
    await earn(20);
    const short = await take('golden-mark', 30).then(() => null, (error) => error);
    expect(short).toMatchObject({ code: '22023', message: 'not enough points', detail: 'needed 10 more' });
    expect((await item('golden-mark')).earned).toBe(false);
    await earn(15);
    const taken = await take('golden-mark', 30);
    expect(taken).toMatchObject({ pointsSpent: 30, points: { earned: 35, spent: 30, available: 5 } });
    const w = await list();
    expect(w.points).toEqual({ earned: 35, spent: 30, available: 5 });
    expect(w.items.find((row) => row.key === 'golden-mark')).toMatchObject({ earned: true, price: 30 });
    expect(w.history[0]).toMatchObject({ itemKey: 'golden-mark', userId: member, grantedBy: member, source: 'points', pointsSpent: 30 });
    await select('icon', 'golden-mark');
    expect((await item('golden-mark')).selected).toBe(true);
  });
  it('lets a member take a zero-priced reward with no points', async () => {
    await price('learning-spark', 0);
    expect(await take('learning-spark', 0)).toMatchObject({ pointsSpent: 0, points: { available: 0 } });
    expect((await item('learning-spark')).earned).toBe(true);
  });
  it('refuses a price that changed after the worker saw it, spending nothing', async () => {
    await earn(100); await price('golden-mark', 30);
    await price('golden-mark', 60);
    await expect(take('golden-mark', 30)).rejects.toMatchObject({ code: '22023', message: 'reward price changed' });
    await expect(take('golden-mark', null)).rejects.toMatchObject({ code: '22023', message: 'reward price changed' });
    expect((await list()).points.spent).toBe(0);
    expect(await take('golden-mark', 60)).toMatchObject({ pointsSpent: 60 });
  });
  it('never charges again for a reward the worker already holds, granted or taken', async () => {
    await earn(100); await grant('golden-mark'); await price('golden-mark', 30);
    expect(await take('golden-mark', 30)).toMatchObject({ pointsSpent: 0, points: { spent: 0, available: 100 } });
    await price('learning-spark', 20);
    expect(await take('learning-spark', 20)).toEqual({ pointsSpent: 20, points: { earned: 100, spent: 20, available: 80 } });
    // The answer names no generated id, so the same call answers the same way.
    expect(await take('learning-spark', 20)).toEqual({ pointsSpent: 0, points: { earned: 100, spent: 20, available: 80 } });
    expect((await list()).history).toHaveLength(2);
  });
  it('does not let the same points be spent twice across organizations or below zero', async () => {
    await earn(40);
    // Points this person spent in another organization's catalog count here too.
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason,points_spent)
      values($1,$2,'golden-mark',$2,'points','points',30)`, [other, member]);
    expect((await list()).points).toEqual({ earned: 40, spent: 30, available: 10 });
    await price('learning-spark', 11);
    await expect(take('learning-spark', 11)).rejects.toMatchObject({ message: 'not enough points', detail: 'needed 1 more' });
    await db.query("update private.free_cosmetic_awards set points_spent=60 where organization_id=$1", [other]);
    expect((await list()).points).toEqual({ earned: 40, spent: 60, available: 0 });
  });
  // #13495: the rule is reading 3.
  // With two organizations that each have their own released catalog,
  // spending in one still lowers the other: points with no organization count
  // in both catalogs, so a narrower debit would spend them twice.
  it('counts spending in another organization with its own catalog against this one', async () => {
    await db.query("select set_config('proof.scope','org',true)");
    await earn(20); await earn(30, member, org); await earn(40, member, other);
    expect((await list()).points).toEqual({ earned: 50, spent: 0, available: 50 });
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason,points_spent)
      values($1,$2,'golden-mark',$2,'points','points',45)`, [other, member]);
    expect((await list()).points).toEqual({ earned: 50, spent: 45, available: 5 });
    await price('learning-spark', 6);
    await expect(take('learning-spark', 6)).rejects.toMatchObject({ message: 'not enough points', detail: 'needed 1 more' });
  });
  // On #13495, the known behaviour: spending is read from the
  // awards, which leave with a deleted organization, so those points count again.
  it('gives back the points spent in an organization when that organization is deleted', async () => {
    await earn(50);
    await db.query(`insert into private.free_cosmetic_awards(organization_id,user_id,item_key,granted_by,source,reason,points_spent)
      values($1,$2,'golden-mark',$2,'points','points',30)`, [other, member]);
    expect((await list()).points).toEqual({ earned: 50, spent: 30, available: 20 });
    await db.query('delete from public.member_chapter_memberships where chapter_id=$1', ['b']);
    await db.query('delete from public.chapters where organization_id=$1', [other]);
    await db.query('delete from public.organization_memberships where organization_id=$1', [other]);
    await db.query('delete from public.organization_role_grants where organization_id=$1', [other]);
    await db.query('delete from public.organizations where id=$1', [other]);
    expect((await list()).points).toEqual({ earned: 50, spent: 0, available: 50 });
  });
  it('counts the points of the worker organization catalog when it has its own', async () => {
    await db.query("select set_config('proof.scope','org',true)");
    await earn(10); await earn(25, member, org); await earn(500, member, other);
    expect((await list()).points).toEqual({ earned: 35, spent: 0, available: 35 });
    await db.query("select set_config('proof.scope','',true)");
    expect((await list()).points).toEqual({ earned: 10, spent: 0, available: 10 });
  });
  it('refuses retired items, other organizations, anonymous callers and insufficient MFA', async () => {
    await earn(100); await price('golden-mark', 10);
    await db.query("insert into private.free_cosmetic_prices(organization_id,item_key,price_points) values($1,'golden-hour',1)", [org]);
    await expect(take('golden-hour', 1)).rejects.toMatchObject({ code: '22023', message: 'reward not offered for points' });
    await expect(take('golden-mark', 10, member, other)).rejects.toMatchObject({ code: '42501' });
    await expect(take('golden-mark', 10, null, org, { role: 'anon' })).rejects.toMatchObject({ code: '42501' });
    await expect(take('golden-mark', 10, member, org, { mfa: false })).rejects.toMatchObject({ code: '42501' });
    await expect(as(member, 'select * from private.free_cosmetic_prices')).rejects.toMatchObject({ code: '42501' });
    await expect(as(member, "update private.free_cosmetic_awards set points_spent=0")).rejects.toMatchObject({ code: '42501' });
    expect((await list()).points.spent).toBe(0);
  });
  it('keeps every award a member already held, at no cost, through the change', async () => {
    const awards = (await db.query('select count(*)::int n, coalesce(sum(points_spent),0)::int spent from private.free_cosmetic_awards')).rows[0];
    expect(awards).toEqual({ n: 0, spent: 0 });
    await grant('desk-strip'); await price('desk-strip', 500);
    expect(await item('desk-strip')).toMatchObject({ earned: true, price: 500, websiteOnly: true });
    expect((await list()).points.spent).toBe(0);
  });
});

// #12755: Fern, Aubergine and gold, and Cobalt Signal are reward themes, granted
// by an administrator until points prices exist (#12754).
describe('the reward theme cosmetics, real PostgreSQL', () => {
  const THEMES = ['aubergine-gold', 'cobalt-signal', 'fern'];
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await db.query(loadMigrationSql(RETIRE_MIGRATION));
    await db.query(loadMigrationSql(DESK_STRIP_MIGRATION));
    await db.query(loadMigrationSql(REWARD_THEMES_MIGRATION));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(seed);
  it('lists the three themes, in both languages, as not earned yet', async () => {
    const themes = (await list()).items.filter((item) => item.kind === 'theme');
    expect(themes.map((item) => item.key)).toEqual(THEMES);
    expect(themes.find((item) => item.key === 'aubergine-gold')).toMatchObject({ labelEn: 'Aubergine and gold', labelEs: 'Berenjena y oro', earned: false });
    expect(themes.find((item) => item.key === 'cobalt-signal')).toMatchObject({ labelEn: 'Cobalt Signal', labelEs: 'Cobalt Signal', earned: false });
    expect(themes.find((item) => item.key === 'fern')).toMatchObject({ labelEn: 'Fern', labelEs: 'Fern', earned: false });
    expect(themes.some((item) => item.key === 'golden-hour')).toBe(false);
  });
  it('refuses a theme before it is earned, then applies one theme at a time and clears it after a grant', async () => {
    await expect(select('theme', 'aubergine-gold')).rejects.toMatchObject({ code: '42501' });
    await grant('aubergine-gold', member, 'Organizing drive');
    await grant('cobalt-signal', member, 'Organizing drive');
    await expect(select('layout', 'aubergine-gold')).rejects.toMatchObject({ code: '42501' });
    await expect(select('theme', 'fern')).rejects.toMatchObject({ code: '42501' });
    await select('theme', 'aubergine-gold');
    await select('theme', 'cobalt-signal');
    const themes = (await list()).items.filter((item) => item.kind === 'theme');
    expect(themes.filter((item) => item.selected).map((item) => item.key)).toEqual(['cobalt-signal']);
    expect(themes.filter((item) => item.earned).map((item) => item.key)).toEqual(['aubergine-gold', 'cobalt-signal']);
    await select('theme', null);
    expect((await list()).items.some((item) => item.kind === 'theme' && item.selected)).toBe(false);
  });
  it('does not let a member grant a theme to themselves', async () => {
    await expect(as(member, 'select public.grant_free_cosmetic($1,$2,$3,$4) id', [org, member, 'fern', 'Self'])).rejects.toMatchObject({ code: '42501' });
  });
});

// #13171 (REQ-UNIONGROUND-HOME-PARTICLES-BACKGROUND-REWARD-20261208): particles
// are a catalog reward of a fifth kind, `background`, in the Home background
// slot. Taken for points or granted, set and cleared like every other kind, and
// a background choice never touches the theme or desk strip choices.
describe('the particles background cosmetic, real PostgreSQL', () => {
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await pricesChain();
    await db.query(loadMigrationSql(REWARD_THEMES_MIGRATION));
    await db.query(loadMigrationSql(PARTICLES_MIGRATION));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(async () => { await seed(); await db.query("truncate private.free_cosmetic_prices, public.member_point_events, public.organization_configuration_audit"); });
  const item = async (key, user = member) => (await list(user)).items.find((row) => row.key === key);
  const selectedKeys = async (user = member) => (await list(user)).items.filter((row) => row.selected).map((row) => `${row.kind}:${row.key}`).sort();

  it('lists particles as a website-only background, in both languages, not earned yet', async () => {
    expect(await item('particles')).toMatchObject({ kind: 'background', labelEn: 'Particles', labelEs: 'Partículas', earned: false, websiteOnly: true, price: null });
    const w = await list();
    expect(w.items.filter((row) => row.websiteOnly).map((row) => row.key).sort()).toEqual(['desk-strip', 'particles']);
  });
  it('refuses particles before they are earned, then sets and clears them after a grant', async () => {
    await expect(select('background', 'particles')).rejects.toMatchObject({ code: '42501' });
    await grant('particles', member, 'Organizing drive');
    expect(await item('particles')).toMatchObject({ earned: true, selected: null });
    await select('background', 'particles');
    expect(await item('particles')).toMatchObject({ selected: true });
    await select('background', null);
    expect((await item('particles')).selected).not.toBe(true);
  });
  it('lets a member take particles for points, then set them', async () => {
    await as(admin, 'select public.set_free_cosmetic_price($1,$2,$3)', [org, 'particles', 10]);
    await db.query('insert into public.member_point_events(user_id,organization_id,action_key,points) values($1,null,$2,10)', [member, 'proof-particles']);
    const taken = (await as(member, 'select public.take_free_cosmetic($1,$2,$3) r', [org, 'particles', 10]))[0].r;
    expect(taken).toMatchObject({ pointsSpent: 10 });
    expect(await item('particles')).toMatchObject({ earned: true, price: 10 });
    await select('background', 'particles');
    expect(await item('particles')).toMatchObject({ selected: true });
  });
  it('keeps the theme and desk strip choices when particles are set and cleared', async () => {
    for (const key of ['aubergine-gold', 'desk-strip', 'particles']) await grant(key, member, 'Organizing drive');
    await select('theme', 'aubergine-gold');
    await select('layout', 'desk-strip');
    expect(await selectedKeys()).toEqual(['layout:desk-strip', 'theme:aubergine-gold']);
    await select('background', 'particles');
    expect(await selectedKeys()).toEqual(['background:particles', 'layout:desk-strip', 'theme:aubergine-gold']);
    await select('background', null);
    expect(await selectedKeys()).toEqual(['layout:desk-strip', 'theme:aubergine-gold']);
    await select('theme', null);
    expect(await selectedKeys()).toEqual(['layout:desk-strip']);
  });
  it('refuses particles under another kind, other items under background, an unknown kind, and other people', async () => {
    await grant('particles', member, 'Organizing drive');
    await grant('desk-strip', member, 'Organizing drive');
    await expect(select('theme', 'particles')).rejects.toMatchObject({ code: '42501' });
    await expect(select('layout', 'particles')).rejects.toMatchObject({ code: '42501' });
    await expect(select('background', 'desk-strip')).rejects.toMatchObject({ code: '42501' });
    await expect(select('wallpaper', 'particles')).rejects.toMatchObject({ code: '22023' });
    await expect(select('background', 'particles', outsider)).rejects.toMatchObject({ code: '42501' });
    await expect(as(member, 'select public.grant_free_cosmetic($1,$2,$3,$4) id', [org, member, 'particles', 'Self'])).rejects.toMatchObject({ code: '42501' });
  });
  it('keeps the catalog check and the set function to the same five kinds', async () => {
    const { rows } = await db.query("select pg_get_constraintdef(oid) def from pg_constraint where conname = 'free_cosmetic_catalog_kind_check'");
    expect(rows[0].def).toContain("'background'");
    await expect(db.query("insert into private.free_cosmetic_catalog(key,kind,label_en,label_es) values ('proof','wallpaper','P','P')")).rejects.toMatchObject({ code: '23514' });
  });
});

// #13167: the Glow frame is a catalog reward of a new kind, `frame`; others in
// the organization see it on the holder's avatar through one read of user ids.
describe('the Glow frame cosmetic and who has it on, real PostgreSQL', () => {
  let database;
  beforeAll(async () => {
    database = await bootstrap();
    await pricesChain();
    await db.query(loadMigrationSql(REWARD_THEMES_MIGRATION));
    // #13171's particles land first and re-emit the same function (the
    // migration line, batch 5); the Glow frame is built on that body.
    await db.query(loadMigrationSql(PARTICLES_MIGRATION));
    await db.query(loadMigrationSql(GLOW_FRAME_MIGRATION));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  beforeEach(async () => { await seed(); await db.query("truncate private.free_cosmetic_prices, public.member_point_events"); });
  const members = (user = member, organization = org, options) =>
    as(user, 'select public.get_glow_frame_members($1) ids', [organization], options).then((rows) => rows[0].ids);

  it('lists the Glow frame as a frame, website only, in both languages, not earned yet', async () => {
    expect((await list()).items.find((item) => item.key === 'glow-frame')).toMatchObject({
      kind: 'frame', labelEn: 'Glow frame', labelEs: 'Marco brillante', earned: false, websiteOnly: true, price: null,
    });
  });
  it('refuses the frame before it is earned, then turns it on and off after a grant', async () => {
    await expect(select('frame', 'glow-frame')).rejects.toMatchObject({ code: '42501' });
    await grant('glow-frame', member, 'Organizing drive');
    await expect(select('badge', 'glow-frame')).rejects.toMatchObject({ code: '42501' });
    await select('frame', 'glow-frame');
    expect((await list()).items.find((item) => item.key === 'glow-frame')).toMatchObject({ earned: true, selected: true });
    await select('frame', null);
    expect((await list()).items.find((item) => item.key === 'glow-frame').selected).not.toBe(true);
    await expect(select('ring', 'glow-frame')).rejects.toMatchObject({ code: '22023' });
  });
  it('can be taken for its price in points like any catalog reward', async () => {
    await as(admin, 'select public.set_free_cosmetic_price($1,$2,$3)', [org, 'glow-frame', 5]);
    await db.query("insert into public.member_point_events(user_id,organization_id,action_key,points) values($1,null,'proof-glow',5)", [member]);
    await as(member, 'select public.take_free_cosmetic($1,$2,$3)', [org, 'glow-frame', 5]);
    await select('frame', 'glow-frame');
    expect(await members(admin)).toEqual([member]);
  });
  it('tells everyone in the organization who has it on, and only that', async () => {
    expect(await members(admin)).toEqual([]);
    await grant('glow-frame', member, 'Organizing drive');
    await grant('glow-frame', admin, 'Organizing drive');
    expect(await members(admin)).toEqual([]);
    await select('frame', 'glow-frame', member);
    expect(await members(admin)).toEqual([member]);
    expect(await members(member)).toEqual([member]);
    await select('frame', 'glow-frame', admin);
    expect(await members(member)).toEqual([...[admin, member]].sort());
    await select('frame', null, member);
    expect(await members(admin)).toEqual([admin]);
    // Another theme or badge turned on is nobody else's business.
    await grant('golden-mark', member, 'Welcome'); await select('icon', 'golden-mark', member);
    expect(await members(admin)).toEqual([admin]);
  });
  it('keeps the frame inside its organization and drops a holder who left it', async () => {
    await grant('glow-frame', member, 'Organizing drive');
    await select('frame', 'glow-frame', member);
    expect(await members(outsider, other)).toEqual([]);
    await expect(members(outsider, org)).rejects.toMatchObject({ code: '42501' });
    await db.query('update public.organization_memberships set revoked_at = now() where user_id = $1', [member]);
    expect(await members(admin)).toEqual([]);
  });
  it('refuses anonymous callers, insufficient two-step standing and a changed organization', async () => {
    await expect(members(null, org, { role: 'anon' })).rejects.toMatchObject({ code: '42501' });
    await expect(members(member, org, { mfa: false })).rejects.toMatchObject({ code: '42501' });
    await expect(members(member, other)).rejects.toMatchObject({ code: '42501' });
    await db.query('update public.organization_memberships set revoked_at = now() where user_id = $1', [admin]);
    await expect(members(admin)).rejects.toMatchObject({ code: '42501' });
  });
  it('drops the frame from the list once the catalog retires it', async () => {
    await grant('glow-frame', member, 'Organizing drive');
    await select('frame', 'glow-frame', member);
    await db.query("update private.free_cosmetic_catalog set retired_at = now() where key = 'glow-frame'");
    expect(await members(admin)).toEqual([]);
  });
  it('keeps particles and the frame as separate choices that never touch each other', async () => {
    await grant('glow-frame', member, 'Organizing drive');
    await grant('particles', member, 'Organizing drive');
    await select('background', 'particles');
    await select('frame', 'glow-frame');
    const chosen = (await list()).items.filter((row) => row.selected).map((row) => `${row.kind}:${row.key}`).sort();
    expect(chosen).toEqual(['background:particles', 'frame:glow-frame']);
    expect(await members(admin)).toEqual([member]);
    await select('background', null);
    expect(await members(admin)).toEqual([member]);
    await select('frame', null);
    expect((await list()).items.find((row) => row.key === 'particles').selected).not.toBe(true);
    expect(await members(admin)).toEqual([]);
  });
  it('keeps selections and awards out of direct reach', async () => {
    await expect(as(member, 'select * from private.free_cosmetic_selections')).rejects.toMatchObject({ code: '42501' });
  });
});
