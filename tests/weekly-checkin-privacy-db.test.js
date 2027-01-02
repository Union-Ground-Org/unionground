// @vitest-environment node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const feature = 'features.analytics.weekly_checkin';
const first = '2026-01-05';
const later = '2026-04-06';
const org = randomUUID();
const chapter = 'weekly-' + org;
const command = (db, action, week, expected = null, load = null, safety = null, hat = 'member') => db.query(
  'insert into private.weekly_command(operation,organization_id,chapter_id,monday,expected,workload,safety,hat) values($1,$2,$3,$4,$5,$6,$7,$8)',
  [action, org, chapter, week, expected, load, safety, hat]);
async function connect() {
  assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
  return db;
}
const scalar = async (db, sql, args) => (await db.query(sql, args)).rows[0].v;
const period = async (db, week) => (await db.query(
  'select * from private.weekly_period where organization_id=$1 and monday=$2', [org, week])).rows[0];
const count = (db, id) => scalar(db, 'select count(*)::int v from private.weekly_response where period_id=$1', [id]);

// Set up historical states only on the disposable server. Never add an
// application clock override or a way for the worker to mint old authority.
async function historical(db, week, days, scale, total = 9 * scale) {
  await db.query('alter table private.weekly_period disable trigger weekly_protect');
  const id = await scalar(db, `insert into private.weekly_period
    (organization_id,chapter_id,monday,zone,opens,closes,minimum)
    values ($1,$2,$3,'Europe/Berlin',now()-($4::int+7)*interval '24 hours',now()-$4*interval '24 hours',coalesce(private.weekly_policy($1),25))
    returning id v`, [org, chapter, week, days]);
  await db.query('alter table private.weekly_period enable always trigger weekly_protect');
  await db.query('alter table private.weekly_response disable trigger weekly_protect');
  await db.query(`insert into private.weekly_response(period_id,author_id,workload,safety)
    select $1,person,case when i<=$2 then 'lighter' when i<=2*$2 then 'same' else 'heavier' end,
      (array['yes','no','skip'])[1+(i%3)::int] from weekly_people where i<=$3`, [id, scale, total]);
  await db.query('alter table private.weekly_response enable always trigger weekly_protect');
  return id;
}

async function people(db, size) {
  await db.query('create temp table weekly_people as select i,gen_random_uuid() person from generate_series(1,$1::int) i', [size]);
  await db.query('set local session_replication_role=replica');
  await db.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [org, chapter]);
  await db.query("insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,900083)", [chapter, org]);
  await db.query("insert into auth.users(id,email) select person,person::text||'@example.invalid' from weekly_people");
  await db.query("insert into public.organization_memberships(organization_id,user_id,status) select $1,person,'active' from weekly_people", [org]);
  await db.query("insert into public.member_chapter_memberships(chapter_id,user_id,status) select $1,person,'active' from weekly_people", [chapter]);
  await db.query('set local session_replication_role=origin');
}
async function guard(db) {
  await db.query('alter table private.weekly_guard disable trigger weekly_protect');
  await db.query('insert into private.weekly_guard(organization_id,chapter_id) values ($1,$2)', [org, chapter]);
  await db.query('alter table private.weekly_guard enable always trigger weekly_protect');
}

live('weekly check-in privacy on the migrated schema', () => {
  let db;
  const health = () => scalar(db, 'select private.weekly_health() v');
  beforeAll(async () => {
    db = await connect();
    await db.query('begin');
    await people(db, 500);
    // Registered and held by weekly_checkin_client (#13762); released here only.
    await db.query('update public.platform_setting_definitions set release_at=null where key=$1', [feature]);
    await db.query('insert into public.organization_setting_values(organization_id,setting_key,value) values($1,$2,\'true\')', [org,feature]);
    await guard(db);
  }, 30000);
  beforeEach(async () => { await db.query('savepoint scenario'); });
  afterEach(async () => { await db.query('rollback to savepoint scenario'); });
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });

  it('denies all direct reads, commands, helper calls and summary exports to clients', async () => {
    expect(await scalar(db, `select count(*)::int v from pg_class c cross join
      unnest(array['anon','authenticated','service_role']) r where c.relnamespace='private'::regnamespace
      and c.relname in ('weekly_response','weekly_guard','weekly_period','weekly_command','weekly_permit')
      and c.relrowsecurity and not has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')`)).toBe(15);
    expect(await scalar(db, `select count(*)::int v from pg_proc p cross join
      unnest(array['anon','authenticated','service_role']) r where p.pronamespace='private'::regnamespace
      and p.proname like 'weekly_%' and has_function_privilege(r,p.oid,'execute')`)).toBe(0);
  });

  it.each([10, 25, 31])('compares retained answers at the actual floor of %i before rounding', async floor => {
    if (floor !== 25) await db.query(
      "insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.analytics.anonymity_floor',$2::jsonb)",
      [org,String(floor)]);
    expect(await scalar(db,'select private.weekly_policy($1) v',[org])).toBe(floor);
    await historical(db,first,8,3,floor-1);
    await historical(db,later,1,3,floor);
    await command(db,'publish',first);
    expect(await period(db,first)).toMatchObject({state:'privacy',counts:null});
    await command(db,'publish',later);
    const result = await period(db,later);
    expect(result.state).toBe('published');
    expect(result.counts[7]).toBe(floor === 31 ? 30 : floor);
    if (floor === 10) expect(result.counts).toEqual([5,5,5,5,5,5,490,10]);
  });

  it('freezes eight independently rounded figures, not the sum of rounded parts', async () => {
    const id = await historical(db,first,1,7,28);
    await command(db,'publish',first);
    // Exact 7/7/14, 9/10/9, 472 unanswered and 28 answers.
    const frozen = [5,5,15,10,10,10,470,30];
    expect((await period(db,first)).counts).toEqual(frozen);
    await db.query('delete from auth.users where id=(select person from weekly_people where i=1)');
    expect(await count(db,id)).toBe(27);
    await command(db,'publish',first);
    expect((await period(db,first)).counts).toEqual(frozen);
  });

  it('excludes departed members and withdrawn answers, and does not publish an open week', async () => {
    const id = await historical(db,first,1,3,26);
    await historical(db,later,-1,3,30);
    await db.query('delete from public.member_chapter_memberships where user_id=(select person from weekly_people where i=1)');
    await db.query('alter table private.weekly_response disable trigger weekly_protect');
    await db.query('update private.weekly_response set workload=null,safety=null where period_id=$1 and author_id=(select person from weekly_people where i=2)',[id]);
    await db.query('alter table private.weekly_response enable always trigger weekly_protect');
    await command(db,'publish',first);
    await command(db,'publish',later);
    expect((await period(db,first)).state).toBe('privacy');
    expect((await period(db,later)).state).toBe('collecting');
  });

  it('keeps publishing for a 500-person chapter past week 14 with fresh answers', async () => {
    for (let i=0;i<18;i++) {
      const monday = await scalar(db,'select ($1::date + 7*$2::int)::text v',[first,i]);
      await historical(db,monday,1,26);
      await command(db,'publish',monday);
      expect((await period(db,monday)).counts).toEqual([25,25,180,80,80,80,265,235]);
    }
  },30000);

  it.each(['join','exit','swap'])('publishes a new qualifying week after a roster %s', async change => {
    await historical(db,first,8,3,25);
    await command(db,'publish',first);
    expect((await period(db,first)).state).toBe('published');
    if (change === 'swap' || change === 'exit') {
      await db.query('delete from public.member_chapter_memberships where user_id=(select person from weekly_people where i=500)');
    }
    if (change === 'swap' || change === 'join') {
      const person = randomUUID();
      await db.query("insert into auth.users(id,email) values($1,$2)", [person,person+'@example.invalid']);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing",[org,person]);
      await db.query("insert into public.member_chapter_memberships(chapter_id,user_id,status) values($1,$2,'active') on conflict do nothing",[chapter,person]);
    }
    await historical(db,later,1,3,26);
    await command(db,'publish',later);
    expect((await period(db,later)).state).toBe('published');
  });

  it('withholds existing and future weeks of a compromised chapter', async () => {
    await historical(db,first,8,3,25);
    await command(db,'publish',first);
    await command(db,'link',first);
    expect((await period(db,first)).withheld).toBe(true);
    await historical(db,later,1,3,25);
    await command(db,'publish',later);
    expect((await period(db,later)).state).toBe('privacy');
  });

  it('requires Member and an intentional new Send after withdrawal, never replays an old create', async () => {
    const member = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,$2)",[member,member+'@example.invalid']);
    await db.query('update public.member_profiles set chapter_id=$1 where id=$2',[chapter,member]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing",[org,member]);
    await db.query("insert into public.member_chapter_memberships(chapter_id,user_id,status,pinned,last_selected_at) values($1,$2,'active',true,now()) on conflict do nothing",[chapter,member]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values(gen_random_uuid(),$1,'totp','verified',now(),now())",[member]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",[session,member]);
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:member,role:'authenticated',aal:'aal2',session_id:session})]);
    const id = await historical(db,first,-1,1,0);
    await historical(db,later,1,7,28);
    await command(db,'publish',later);
    const read = () => scalar(db,"select private.weekly_summary('member',$1) v",[later]);
    expect(await read()).toEqual([5,5,15,10,10,10,475,30]);
    const own = async () => (await db.query('select * from private.weekly_response where period_id=$1 and author_id=$2',[id,member])).rows[0];
    await db.query('savepoint staff');
    await expect(command(db,'send',first,id,'same','yes','steward')).rejects.toMatchObject({code:'42501'});
    await db.query('rollback to savepoint staff');
    await command(db,'send',first,id,'same','yes');
    const response = await own();
    await command(db,'withdraw',first,response.revision);
    await command(db,'send',first,id,'same','yes');
    const blank = await own();
    expect(blank).toMatchObject({workload:null,safety:null});
    await command(db,'resend',first,blank.revision,'lighter','skip');
    await command(db,'edit',first,response.revision,'same','yes');
    expect(await own()).toMatchObject({workload:'lighter',safety:'skip'});
    await command(db,'delete',first,(await own()).revision);
    await command(db,'send',first,id,'same','yes');
    expect(await own()).toMatchObject({workload:null,safety:null});
    await command(db,'link',later);
    expect(await read()).toBeNull();
  });

  it('exports only the caller’s own retained answer; deletion cascades without publishing', async () => {
    const id = await historical(db,first,1,3,25);
    await historical(db,later,31,3,25);
    const me = await scalar(db,'select person v from weekly_people where i=1');
    const own = () => scalar(db, "select private.account_lifecycle_export_additional_domains($1)->'weekly_response' v",[me]);
    expect(await own()).toEqual([{period_id:id,workload:'lighter',safety:'no'}]);
    await db.query('delete from auth.users where id=$1',[me]);
    expect(await count(db,id)).toBe(24);
    expect((await period(db,first)).state).toBe('collecting');
    await command(db,'publish',first);
    expect((await period(db,first)).state).toBe('privacy');
  }, 30000);

  it('backs off a failed private batch and lets the next chapter week proceed', async () => {
    const id = await historical(db,first,31,1);
    const other = await historical(db,later,28,1);
    await db.query(`create function pg_temp.fail_first() returns trigger language plpgsql as $$
      begin raise exception 'simulated storage error'; end; $$;
      create trigger fail_first before delete on private.weekly_response
      for each row when (old.period_id='${id}') execute function pg_temp.fail_first()`);
    await db.query("insert into private.weekly_command(operation) values('next_erase')");
    expect(await count(db,id)).toBe(9);
    expect(await health()).toMatchObject({cleanup_error:true,purge_due:true});
    await db.query("insert into private.weekly_command(operation) values('next_erase')");
    expect(await count(db,other)).toBe(0);
  });

  it('1A weekly_summary_visible: a late link or stricter floor can never restore a published week', async () => {
    await historical(db,first,1,26);
    await command(db,'publish',first);
    const visible = () => scalar(db, 'select private.weekly_summary_visible(withheld,closes) v from private.weekly_period where organization_id=$1',[org]);
    expect(await visible()).toBe(true);
    await db.query('savepoint published');
    await command(db,'link',later);
    expect(await visible()).toBe(false);
    await db.query('savepoint denied');
    await expect(db.query('update private.weekly_period set withheld=false where organization_id=$1',[org])).rejects.toMatchObject({code:'42501'});
    await db.query('rollback to savepoint published');
    await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.analytics.anonymity_floor','40')",[org]);
    await db.query("delete from public.organization_setting_values where organization_id=$1 and setting_key='limits.analytics.anonymity_floor'",[org]);
    expect(await visible()).toBe(false);
    expect((await period(db,first)).counts).toEqual([25,25,180,80,80,80,265,235]);
    expect(await scalar(db,"select private.weekly_summary_visible(false,now()-interval '2160 hours') v")).toBe(false);
  });

  it('1A weekly_summary_visible: restoring the old release date cannot restore a result', async () => {
    await historical(db,first,1,26);
    await command(db,'publish',first);
    expect((await period(db,first)).state).toBe('published');
    await db.query("update public.platform_setting_definitions set release_at='infinity' where key=$1",[feature]);
    await db.query("update public.platform_setting_definitions set release_at=null where key=$1",[feature]);
    const permitted = week => scalar(db,
      'select exists(select from private.weekly_permit a join private.weekly_period p on p.id=a.period_id where p.organization_id=$1 and p.monday=$2) v',[org,week]);
    expect(await permitted(first)).toBe(false);
    expect(await health()).toMatchObject({privacy:true});
    await historical(db,later,1,3,25);
    await command(db,'publish',later);
    expect((await period(db,later)).state).toBe('published');
    expect(await permitted(first)).toBe(false);
  });

  it('keeps an interruption terminal and erases while disabled', async () => {
    await historical(db,first,1,26);
    const expired = await historical(db,later,28,1);
    await db.query("update public.organization_setting_values set value='false' where organization_id=$1 and setting_key=$2",[org,feature]);
    await db.query("update public.organization_setting_values set value='true' where organization_id=$1 and setting_key=$2",[org,feature]);
    await command(db,'publish',first);
    expect((await period(db,first)).state).toBe('privacy');
    expect(await health()).toMatchObject({privacy:true,evidence:false,purge_due:true});
    await db.query('delete from public.organization_setting_values where organization_id=$1',[org]);
    await command(db,'erase',later);
    expect(await count(db,expired)).toBe(0);
  });

  it('separates missing evidence from low totals in operator health and retries only before day 26', async () => {
    await historical(db,first,1,26);
    await historical(db,later,26,26);
    await db.query('alter table public.organization_setting_values disable trigger weekly_source_change');
    await db.query('delete from public.organization_setting_values where organization_id=$1',[org]);
    await command(db,'publish',first);
    await command(db,'publish',later);
    expect(await health()).toMatchObject({evidence:true,privacy:false,missed:true});
    expect((await period(db,first)).state).toBe('fault');
    expect((await period(db,later)).counts).toBeNull();
  });

  it('refuses forged clearance and history deletion, including replica mode', async () => {
    await historical(db,first,1,26);
    for (const sql of [
      'delete from private.weekly_permit',
      'update private.weekly_period set minimum=10',
      'delete from private.weekly_period',
      'truncate private.weekly_period cascade',
      "set local session_replication_role=replica; update private.weekly_guard set compromised=false",
    ]) {
      await db.query('savepoint tamper');
      await expect(db.query(sql)).rejects.toMatchObject({code:'42501'});
      await db.query('rollback to savepoint tamper');
    }
    await db.query('set local session_replication_role=replica');
    await expect(db.query('delete from public.organization_setting_values where organization_id=$1',[org])).rejects.toMatchObject({code:'55000'});
  });
});

// Deliberately commit the two private batches. A savepoint-only simulation
// would not distinguish the retirement transaction from the last erasure.
live('weekly 129-row retirement boundary', () => {
  it('keeps a committed erasure across retirement rollback, cancellation and lock failure', async () => {
    const db = await connect();
    const peer = await connect();
    let committed = false;
    try {
      await db.query('begin');
      await people(db,129);
      await guard(db);
      const id = await historical(db,first,91,26,129);
      await db.query('commit');
      committed = true;
      await command(db,'erase',first);
      expect(await count(peer,id)).toBe(1);
      await db.query('begin');
      await command(db,'erase',first);
      await command(db,'retire',first);
      expect(await period(db,first)).toBeDefined();
      await db.query('rollback');
      expect(await count(peer,id)).toBe(1);
      await command(db,'erase',first);
      expect(await count(peer,id)).toBe(0);
      await db.query('begin');
      await command(db,'retire',first);
      expect(await period(db,first)).toBeUndefined();
      await db.query('rollback');
      await peer.query('begin');
      await peer.query('select from private.weekly_period where id=$1 for update',[id]);
      await expect(command(db,'retire',first)).rejects.toMatchObject({code:'55P03'});
      await peer.query('rollback');
      await db.query('begin');
      await db.query(`create function pg_temp.cancel_retirement() returns trigger language plpgsql as $$
        begin raise sqlstate '57014'; end; $$;
        create trigger cancel_retirement before delete on private.weekly_period
        for each row execute function pg_temp.cancel_retirement()`);
      await expect(command(db,'retire',first)).rejects.toMatchObject({code:'57014'});
      await db.query('rollback');
      expect(await count(peer,id)).toBe(0);
      await command(db,'retire',first);
      expect(await period(peer,first)).toBeUndefined();
      expect(await scalar(peer,'select exists(select from private.weekly_permit where period_id=$1) v',[id])).toBe(false);
    } finally {
      await peer.query('rollback');
      await peer.end();
      await db.query('rollback');
      try {
        if (committed) {
          await db.query('begin');
          // Remove only this disposable fixture, including on a failed assertion.
          for (const table of ['weekly_response','weekly_period','weekly_guard']) {
            await db.query('alter table private.'+table+' disable trigger weekly_protect');
          }
          await db.query('delete from private.weekly_response where period_id in (select id from private.weekly_period where organization_id=$1)',[org]);
          await db.query('delete from private.weekly_guard where organization_id=$1',[org]);
          for (const table of ['weekly_response','weekly_period','weekly_guard']) {
            await db.query('alter table private.'+table+' enable always trigger weekly_protect');
          }
          await db.query('set local session_replication_role=replica');
          await db.query('delete from public.member_chapter_memberships where chapter_id=$1',[chapter]);
          await db.query('delete from public.organization_memberships where organization_id=$1',[org]);
          await db.query('delete from auth.users where id in (select person from weekly_people)');
          await db.query('delete from public.chapters where id=$1',[chapter]);
          await db.query('delete from public.organizations where id=$1',[org]);
          await db.query('commit');
        }
      } finally { await db.end(); }
    }
  },30000);
});
