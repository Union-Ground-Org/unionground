// @vitest-environment node
// #14555 follow-up: the officer photo copy limit (20261221009000), on the
// complete schema. An officer may start 30 copies an hour; the 31st is refused with when to try
// again, and the counter is one row per account that goes with the account.
// #15632: the weekly cleanup of unused photo copies. It marks a copy when no official row names it,
// removes it once it has been marked for 30 days, never removes one an official still names, and a
// run that cannot get its locks fails with a lock timeout, which the run mirror records as skipped.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const randomUUID = () => globalThis.crypto.randomUUID();
const ids = Object.fromEntries(['officer', 'member', 'org', 'sessionOfficer', 'sessionMember'].map((key) => [key, randomUUID()]));
const prefix = `cpl${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const chapter = `${prefix}-a`;
const ocd = `ocd-division/country:us/state:pa/proof:${prefix}`;
const cleanupFile = '20261221067053_civic_photo_cleanup_weekly.sql';
const transactionBody = (sql) => sql.replace(/^begin;$/m, '').replace(/^commit;$/m, '');
const forward = transactionBody(readFileSync(new URL(`../supabase/migrations/${cleanupFile}`, import.meta.url), 'utf8'));
const inverse = transactionBody(readFileSync(new URL('../supabase/rollback/20261221067053_civic_photo_cleanup_weekly.sql', import.meta.url), 'utf8'));
// #13762 restated the same job lists after this migration, so it is undone
// first and applied again last, as on a real rollback.
const [laterForward, laterInverse] = ['migrations', 'rollback'].map((folder) =>
  transactionBody(readFileSync(new URL(`../supabase/${folder}/20261221067131_weekly_checkin_client.sql`, import.meta.url), 'utf8')));
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
// Keys unique to this run, so photos other proofs leave in the database never collide.
const key = (seed) => `v1/${(prefix + seed).padEnd(64, '0').replace(/[^0-9a-f]/g, 'a').slice(0, 64)}.jpg`;

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic photo copy limit and unused photo sweep on the complete schema', () => {
  let db;
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const session = { officer: 'sessionOfficer', member: 'sessionMember' };
  async function actor(name, aal = 'aal2') {
    await query('reset role');
    await query("select set_config('request.jwt.claims',$1,true),set_config('request.jwt.claim.sub','',true)",
      [JSON.stringify({ sub: ids[name], role: 'authenticated', aal, session_id: ids[session[name]] })]);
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
  const consume = async () => (await query('select public.civic_consume_photo_copy_limit($1) result', [chapter]))[0].result;
  const counter = async () => {
    await owner();
    return query('select copy_count from private.civic_photo_copy_limits where user_id = any($1) order by copy_count', [[ids.officer, ids.member]]);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-photo-copy-limit-proof' });
    await db.connect();
    await query('begin');
    await query("set local statement_timeout='30s'");
    for (const name of ['officer', 'member']) {
      await query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',
        [ids[name], `${prefix}-${name}@example.invalid`, { full_name: `Civic photo limit proof ${name}` }]);
    }
    await query('insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)', [ids.org, prefix, ids.officer]);
    await query("insert into public.chapters(id,name,slug,region,is_default,order_index,organization_id) values($1,$1,$1,'proof',false,9985,$2)",
      [chapter, ids.org]);
    for (const [name, isOfficer] of [['officer', true], ['member', false]]) {
      await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, ids[name]]);
      await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [ids[name], chapter]);
      await query('update public.member_profiles set chapter_id=$2 where id=$1', [ids[name], chapter]);
      if (isOfficer) {
        await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [ids.org, ids[name]]);
        await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
        await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'admin',$2) on conflict do nothing", [ids[name], chapter]);
      }
      await query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [ids[session[name]], ids[name]]);
      await query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Civic photo limit proof','totp','verified',now(),now())",
        [randomUUID(), ids[name]]);
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query('rollback'); await db.end(); } });
  beforeEach(async () => { await query('savepoint test_case'); });
  afterEach(async () => { await query('rollback to savepoint test_case'); });

  it('allows an officer 30 copies an hour and refuses the 31st with when to try again', async () => {
    await actor('officer');
    for (let copy = 1; copy <= 30; copy += 1) expect(await consume()).toEqual({ allowed: true });
    const refused = await consume();
    expect(refused).toMatchObject({ allowed: false, reason: 'photo_copy_limited' });
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
    await actor('officer');
    expect(await consume()).toMatchObject({ allowed: false, reason: 'photo_copy_limited' });
    // One row for the account, held at the cap.
    expect(await counter()).toEqual([{ copy_count: 31 }]);
  });

  it('starts a new hour once the window has passed', async () => {
    await actor('officer');
    for (let copy = 1; copy <= 31; copy += 1) await consume();
    await owner();
    await query("update private.civic_photo_copy_limits set window_started_at = now() - interval '61 minutes' where user_id = $1", [ids.officer]);
    await actor('officer');
    expect(await consume()).toEqual({ allowed: true });
    expect(await counter()).toEqual([{ copy_count: 1 }]);
  });

  it('counts nothing for a member who is not an officer, and needs a signed-in step-up session', async () => {
    await actor('member');
    expect(await consume()).toEqual({ allowed: false, reason: 'officers_only' });
    expect(await counter()).toEqual([]);
    await owner();
    await query("update auth.sessions set aal='aal1' where id=$1", [ids.sessionOfficer]);
    await actor('officer', 'aal1');
    await refuses('select public.civic_consume_photo_copy_limit($1)', [chapter]);
    await owner();
    await query('set local role anon');
    await refuses('select public.civic_consume_photo_copy_limit($1)', [chapter]);
    await owner();
  });

  it('keeps the counter out of every API role and removes it with the account', async () => {
    const [grants] = await query(`select
        has_function_privilege('authenticated', 'public.civic_consume_photo_copy_limit(text)', 'EXECUTE') consume_authenticated,
        has_function_privilege('anon', 'public.civic_consume_photo_copy_limit(text)', 'EXECUTE') consume_anon,
        has_function_privilege('service_role', 'public.civic_consume_photo_copy_limit(text)', 'EXECUTE') consume_service,
        has_table_privilege('authenticated', 'private.civic_photo_copy_limits', 'SELECT,INSERT,UPDATE,DELETE') table_authenticated,
        has_table_privilege('service_role', 'private.civic_photo_copy_limits', 'SELECT,INSERT,UPDATE,DELETE') table_service,
        has_function_privilege('authenticated', 'private.civic_sweep_unused_official_photos(interval,integer,boolean)', 'EXECUTE') sweep_authenticated,
        has_function_privilege('service_role', 'private.civic_sweep_unused_official_photos(interval,integer,boolean)', 'EXECUTE') sweep_service`);
    expect(grants).toEqual({ consume_authenticated: true, consume_anon: false, consume_service: false, table_authenticated: false,
      table_service: false, sweep_authenticated: false, sweep_service: false });
    const [fk] = await query(`select confdeltype from pg_catalog.pg_constraint
      where conrelid = 'private.civic_photo_copy_limits'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass`);
    expect(fk).toEqual({ confdeltype: 'c' });
    const [manifest] = await query(`select delete_disposition, export_disposition from private.account_lifecycle_manifest
      where schema_name = 'private' and table_name = 'civic_photo_copy_limits' and user_column = 'user_id'`);
    expect(manifest).toEqual({ delete_disposition: 'cascade', export_disposition: 'excluded_with_reason' });
    expect(await query('select * from private.account_lifecycle_referential_action_trigger_issues()')).toEqual([]);
  });

  describe('the unused photo sweep', () => {
    const photos = { oldUnused: key('1'), recentUnused: key('2'), oldLocal: key('3'), oldArchivedLocal: key('4'), oldOfficial: key('5') };
    async function seedPhotos() {
      await owner();
      for (const [name, objectKey] of Object.entries(photos)) {
        const age = name.startsWith('recent') ? '1 day' : '40 days';
        await query(`insert into public.civic_official_photos(object_key, content_type, bytes, updated_at)
          values ($1, 'image/jpeg', $2, now() - $3::interval)`, [objectKey, JPEG, age]);
      }
      const [{ id: place }] = await query(`insert into public.civic_local_jurisdictions(org_id, name, kind, state, match_zips, created_by)
        values ($1, 'Proof Ward', 'city', 'PA', array['17101'], $2) returning id`, [chapter, ids.officer]);
      await query(`insert into public.civic_local_officials(jurisdiction_id, office, full_name, photo_url, created_by)
        values ($1, 'Mayor', 'Proof Mayor', $2, $4), ($1, 'Clerk', 'Proof Clerk', $3, $4)`,
      [place, `/civic-photos/${photos.oldLocal}`, `/civic-photos/${photos.oldArchivedLocal}`, ids.officer]);
      await query("update public.civic_local_officials set archived_at = now() where full_name = 'Proof Clerk' and jurisdiction_id = $1", [place]);
      await query(`insert into public.civic_districts(ocd_id, level, state, name, district_number, map_version, source, source_retrieved_at)
        values ($1, 'country', 'US', 'United States', null, 'proof', $2, now())`, [ocd, prefix]);
      await query(`insert into public.civic_officials(ocd_id, office, full_name, photo_url, social, external_ids, is_current, source, source_retrieved_at)
        values ($1, 'President', 'Proof Person', $2, '{}'::jsonb, '{}'::jsonb, true, $3, now())`,
      [ocd, `https://unionground.org/civic-photos/${photos.oldOfficial}`, prefix]);
    }
    const remaining = async () => (await query('select object_key from public.civic_official_photos where object_key = any($1) order by object_key',
      [Object.values(photos)])).map((row) => row.object_key);

    const run = async () => (await query("select private.civic_sweep_unused_official_photos(interval '30 days', 5000, false) swept"))[0].swept;
    const marks = async () => Object.fromEntries((await query(
      'select object_key, unused_since is not null marked from public.civic_official_photos where object_key = any($1)', [Object.values(photos)]))
      .map((row) => [Object.keys(photos).find((name) => photos[name] === row.object_key), row.marked]));
    // The proof runs in one transaction, so its clock stands still: a mark is moved back instead.
    const age = (name, days) => query("update public.civic_official_photos set unused_since = now() - make_interval(days => $2) where object_key = $1", [photos[name], days]);

    // First: an advisory transaction lock the sweep takes lasts until the proof's outer transaction ends.
    it('fails with a lock timeout, which reads as a skipped run, while the resolver worker holds its run lock', async () => {
      await seedPhotos();
      const worker = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-photo-sweep-worker-proof' });
      await worker.connect();
      try {
        expect((await worker.query("select pg_try_advisory_lock(hashtext('ug-civic-resolver')) got")).rows[0].got).toBe(true);
        await query('savepoint worker_busy');
        let blocked;
        try { await run(); } catch (error) { blocked = error; }
        expect(blocked).toMatchObject({ code: '55P03', message: expect.stringMatching(/^canceling statement due to lock timeout/) });
        await query('rollback to savepoint worker_busy');
        expect(await remaining()).toEqual(Object.values(photos).sort());
        // pg_cron stores that failure; the mirror and the admin's Job health list then show the run as skipped.
        await query(`insert into cron.job_run_details(jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
          select j.jobid, $1::bigint, 1, current_database(), current_user, j.command, 'failed', $2, clock_timestamp(), clock_timestamp()
          from cron.job j where j.jobname = 'civic-photo-cleanup-weekly'`, [3_900_000_001, `ERROR:  ${blocked.message}`]);
        await query('select private.sync_organization_job_runs_from_cron_history()');
        expect(await query("select status, failure_code from public.organization_job_runs where job_name = 'civic-photo-cleanup-weekly' and run_id = 'cron:3900000001'"))
          .toEqual([{ status: 'skipped', failure_code: 'lock_busy' }]);
        await actor('officer');
        const [{ health }] = await query('select public.list_organization_job_health() health');
        await owner();
        expect(health.find((job) => job.jobName === 'civic-photo-cleanup-weekly')).toMatchObject({ lastStatus: 'skipped', failureCode: 'lock_busy' });
      } finally {
        await worker.query("select pg_advisory_unlock(hashtext('ug-civic-resolver'))");
        await worker.end();
      }
    }, 20000);

    it('only counts by default, and answers how many copies no official names', async () => {
      const before = (await query('select private.civic_sweep_unused_official_photos() swept'))[0].swept;
      await seedPhotos();
      expect((await query('select private.civic_sweep_unused_official_photos() swept'))[0].swept).toBe(before + 2);
      expect(await marks()).toEqual({ oldUnused: false, recentUnused: false, oldLocal: false, oldArchivedLocal: false, oldOfficial: false });
    });

    it('removes nothing on the first run, however old a copy is, and marks only the ones no official names', async () => {
      await seedPhotos();
      await run();
      expect(await remaining()).toEqual(Object.values(photos).sort());
      expect(await marks()).toEqual({ oldUnused: true, recentUnused: true, oldLocal: false, oldArchivedLocal: false, oldOfficial: false });
    });

    it('removes a copy once it has been unused for 30 days, and not a day sooner', async () => {
      await seedPhotos();
      await query("update public.civic_official_photos set updated_at = now() - interval '40 days' where object_key = $1", [photos.recentUnused]);
      await run();
      await age('oldUnused', 31);
      await age('recentUnused', 29);
      expect(await run()).toBe(1);
      expect(await remaining()).toEqual([photos.recentUnused, photos.oldLocal, photos.oldArchivedLocal, photos.oldOfficial].sort());
      await age('recentUnused', 30);
      expect(await run()).toBe(1);
      expect(await remaining()).toEqual([photos.oldLocal, photos.oldArchivedLocal, photos.oldOfficial].sort());
    });

    it('keeps a photo stored 60 days ago and replaced yesterday', async () => {
      await seedPhotos();
      await query("update public.civic_official_photos set updated_at = now() - interval '60 days' where object_key = $1", [photos.oldLocal]);
      expect(await run()).toBe(0);
      await query("update public.civic_local_officials set photo_url = $1 where full_name = 'Proof Mayor' and photo_url = $2",
        [`/civic-photos/${photos.recentUnused}`, `/civic-photos/${photos.oldLocal}`]);
      expect(await run()).toBe(0);
      expect(await remaining()).toContain(photos.oldLocal);
      // The next run is a day later, then a month: it goes only 30 days after it was first found unused.
      await age('oldLocal', 1);
      expect(await run()).toBe(0);
      expect(await remaining()).toContain(photos.oldLocal);
      await age('oldLocal', 30);
      expect(await run()).toBe(1);
      expect(await remaining()).not.toContain(photos.oldLocal);
    });

    it('never removes a copy an official names, even one marked long ago', async () => {
      await seedPhotos();
      for (const name of ['oldLocal', 'oldArchivedLocal', 'oldOfficial']) await age(name, 400);
      expect(await run()).toBe(0);
      expect(await marks()).toMatchObject({ oldLocal: false, oldArchivedLocal: false, oldOfficial: false });
    });

    it('starts the 30 days over when an official names the copy again or it is copied again', async () => {
      await seedPhotos();
      await run();
      await age('oldUnused', 31);
      await query("update public.civic_local_officials set photo_url = $1 where full_name = 'Proof Mayor' and photo_url = $2",
        [`/civic-photos/${photos.oldUnused}`, `/civic-photos/${photos.oldLocal}`]);
      expect(await run()).toBe(0);
      expect(await marks()).toMatchObject({ oldUnused: false, oldLocal: true });
      await age('oldLocal', 31);
      await query('update public.civic_official_photos set updated_at = now() where object_key = $1', [photos.oldLocal]);
      expect(await run()).toBe(0);
      const [{ fresh }] = await query('select unused_since = now() fresh from public.civic_official_photos where object_key = $1', [photos.oldLocal]);
      expect(fresh).toBe(true);
    });

    it('keeps a copy an officer copies again while the run is under way (#15741)', async () => {
      await seedPhotos();
      await run();
      await age('oldUnused', 31);
      // Stands in for another session's copy: it lands right after the run has marked, before it removes.
      await query(`create function private.proof_copy_again() returns trigger language plpgsql set search_path = '' as $copy$
        begin
          if pg_catalog.pg_trigger_depth() = 1 then
            update public.civic_official_photos set updated_at = pg_catalog.clock_timestamp() where object_key = '${photos.oldUnused}';
          end if;
          return null;
        end; $copy$`);
      await query('create trigger proof_copy_again after update of unused_since on public.civic_official_photos for each statement execute function private.proof_copy_again()');
      expect(await run()).toBe(0);
      expect(await remaining()).toContain(photos.oldUnused);
      await query('drop trigger proof_copy_again on public.civic_official_photos');
      expect(await run()).toBe(0);
      const [{ fresh }] = await query('select unused_since = now() fresh from public.civic_official_photos where object_key = $1', [photos.oldUnused]);
      expect(fresh).toBe(true);
    });

    it('runs every week, and its runs are in the job health list and the alert', async () => {
      const [job] = await query("select schedule, active, command from cron.job where jobname = 'civic-photo-cleanup-weekly'");
      expect(job).toEqual({ schedule: '45 4 * * 0', active: true,
        command: "select private.civic_sweep_unused_official_photos(interval '30 days', 5000, false)" });
      const bodies = await query(`select p.oid::regprocedure::text name from pg_proc p
        where p.oid = any(array['private.sync_organization_job_runs_from_cron_history()','public.list_organization_job_health()',
          'public.claim_scheduled_job_alerts(jsonb)']::regprocedure[]) and p.prosrc like '%''civic-photo-cleanup-weekly''%'`);
      expect(bodies).toHaveLength(3);
      expect(await query('select * from private.account_lifecycle_referential_action_trigger_issues()')).toEqual([]);
    });

    it('goes back with its rollback file, and can be applied again', async () => {
      await seedPhotos();
      await run();
      await query("insert into public.organization_job_runs(job_name, run_id, status) values('civic-photo-cleanup-weekly', $1, 'completed')", [`proof:${prefix}`]);
      const state = async () => (await query(`select
        (select count(*)::int from cron.job where jobname = 'civic-photo-cleanup-weekly') jobs,
        (select count(*)::int from pg_attribute where attrelid = 'public.civic_official_photos'::regclass and attname = 'unused_since' and not attisdropped) mark,
        (select count(*)::int from public.organization_job_runs where job_name = 'civic-photo-cleanup-weekly') runs,
        (select md5(pg_get_functiondef('private.civic_sweep_unused_official_photos(interval,integer,boolean)'::regprocedure))) sweep`))[0];
      const applied = await state();
      expect(applied).toMatchObject({ jobs: 1, mark: 1, runs: 1 });
      await db.query(laterInverse);
      await db.query(inverse);
      // The sweep as 20261221009000 installed it, the definition that migration's own rollback expects.
      expect(await state()).toEqual({ jobs: 0, mark: 0, runs: 0, sweep: '3e0159f7ae77214e608952f608add03c' });
      expect(await remaining()).toEqual(Object.values(photos).sort());
      await refuses("insert into public.organization_job_runs(job_name, run_id, status) values('civic-photo-cleanup-weekly', 'refused', 'completed')", [], '23514');
      await db.query(forward);
      await db.query(laterForward);
      expect(await state()).toEqual({ ...applied, runs: 0 });
    }, 180000);

    it('refuses a short grace period, an out-of-range batch and an unstated dry run', async () => {
      await owner();
      await refuses("select private.civic_sweep_unused_official_photos(interval '6 days', 10, false)", [], '22023');
      await refuses("select private.civic_sweep_unused_official_photos(interval '30 days', 0, false)", [], '22023');
      await refuses("select private.civic_sweep_unused_official_photos(interval '30 days', 5001, false)", [], '22023');
      await refuses("select private.civic_sweep_unused_official_photos(interval '30 days', 10, null)", [], '22023');
      await query('set local role service_role');
      await refuses('select private.civic_sweep_unused_official_photos()');
      await owner();
    });

  });
});
