// @vitest-environment node
// #14548, #14540 and #14550 (20261218171000): the self-hosted official photo copies, the officer's
// photo for a local official, and the resolver worker's least-privilege role, on the complete schema.
// The worker role runs every statement its Union Ground adapter and store issue
// (example-org/workspace tools/civic-resolver, resolver/unionground.py and
// resolver/db.py DirectStore) and is refused everything else.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertDisposableProofUrl } from '../scripts/run-required-db-proofs.mjs';

const randomUUID = () => globalThis.crypto.randomUUID();
const member = randomUUID();
const tag = `cpw${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const ocd = `ocd-division/country:us/state:pa/proof:${tag}`;
const hex = (byte) => byte.repeat(64);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([60, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(52, 3)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe.skipIf(!process.env.SUPABASE_DB_URL)('civic photos and the resolver worker role on the complete schema', () => {
  let db;
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  async function asWorker() {
    await query('reset role');
    await query('set local role civic_resolver_worker');
    await query('set local search_path = public');
  }
  async function refuses(sql, args = [], code = '42501') {
    await query('savepoint refusal');
    try { await expect(db.query(sql, args)).rejects.toMatchObject({ code }); }
    finally { await query('rollback to savepoint refusal'); }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: 'civic-photos-worker-proof' });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    await query('begin');
    await query("set local statement_timeout = '30s'");
    // The proof owner takes the role only inside this rolled-back transaction.
    await query('grant civic_resolver_worker to current_user');
    await query(`insert into public.civic_member_addresses(user_id, full_name, line1, city, state, postal_code, consent_version)
      values ($1, 'Proof Member', '1 Proof St', 'Harrisburg', 'PA', '17101', '2026-11')`, [member]);
  });
  afterEach(async () => { await query('rollback'); });

  it('is created without login, password or any special attribute', async () => {
    const [role] = await query(`select rolcanlogin, rolpassword is null as no_password, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls, rolinherit from pg_catalog.pg_authid where rolname = 'civic_resolver_worker'`);
    expect(role).toEqual({ rolcanlogin: false, no_password: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false,
      rolreplication: false, rolbypassrls: false, rolinherit: false });
    const [{ members }] = await query(`select count(*)::int members from pg_catalog.pg_auth_members m
      join pg_catalog.pg_roles r on r.oid = m.member where m.roleid = 'civic_resolver_worker'::regrole and r.rolname <> current_user`);
    expect(members).toBe(0);
  });

  it('runs every statement of the worker adapter and store', async () => {
    await asWorker();
    expect((await query("select pg_try_advisory_lock(hashtext('ug-civic-resolver')) got"))[0].got).toBe(true);
    const ids = await query(`SELECT user_id::text FROM public.civic_member_addresses
      WHERE civic_lookup_status = 'needs_lookup' AND consented_at IS NOT NULL
        AND btrim(consent_version) <> '' AND ($1::uuid IS NULL OR user_id = $1::uuid)
      ORDER BY updated_at, user_id LIMIT 200`, [member]);
    expect(ids).toEqual([{ user_id: member }]);
    const [{ full_address }] = await query(`SELECT full_address FROM public.civic_member_addresses
      WHERE user_id = $1::uuid AND civic_lookup_status = 'needs_lookup'
        AND consented_at IS NOT NULL AND btrim(consent_version) <> '' FOR UPDATE`, [member]);
    expect(full_address).toBe('1 Proof St, Harrisburg, PA 17101');

    for (let pass = 0; pass < 2; pass += 1) {
      await query(`INSERT INTO civic_districts (ocd_id, level, state, name, district_number, map_version, source, source_retrieved_at)
        VALUES ($1, 'country', 'US', 'United States', null, 'proof', $2, now())
        ON CONFLICT (ocd_id) DO UPDATE SET name = EXCLUDED.name, map_version = EXCLUDED.map_version,
          source = EXCLUDED.source, source_retrieved_at = EXCLUDED.source_retrieved_at`, [ocd, tag]);
    }
    await query(`INSERT INTO civic_district_aliases (alias_ocd_id, canonical_ocd_id) VALUES ($1, $2)
      ON CONFLICT (alias_ocd_id) DO NOTHING`, [`${ocd}-alias`, ocd]);
    expect(await query('SELECT canonical_ocd_id FROM civic_district_aliases WHERE alias_ocd_id = $1', [`${ocd}-alias`]))
      .toEqual([{ canonical_ocd_id: ocd }]);
    await query("SELECT ocd_id, district_number FROM civic_districts WHERE state = 'US' AND level = 'country' AND valid_to IS NULL");
    for (let pass = 0; pass < 2; pass += 1) {
      await query(`INSERT INTO civic_officials (ocd_id, office, full_name, party, email, phone, contact_form_url, website,
          photo_url, social, external_ids, term_end, is_current, source, source_retrieved_at)
        VALUES ($1, 'President', 'Proof Person', null, null, null, null, null, $3, '{}'::jsonb, '{}'::jsonb, null, true, $2, now())
        ON CONFLICT (ocd_id, office, full_name) DO UPDATE SET party = EXCLUDED.party, email = EXCLUDED.email,
          phone = EXCLUDED.phone, contact_form_url = EXCLUDED.contact_form_url, website = EXCLUDED.website,
          photo_url = EXCLUDED.photo_url,
          social = CASE WHEN EXCLUDED.social IS NULL OR EXCLUDED.social = '{}'::jsonb
            THEN COALESCE(civic_officials.social, EXCLUDED.social) ELSE EXCLUDED.social END,
          external_ids = EXCLUDED.external_ids, term_end = EXCLUDED.term_end, is_current = true,
          source = EXCLUDED.source, source_retrieved_at = EXCLUDED.source_retrieved_at`, [ocd, tag, `/civic-photos/v1/${hex('a')}.jpg`]);
    }
    await query("UPDATE civic_officials SET is_current = false WHERE source = $1 AND is_current AND source_retrieved_at < now() - interval '1 day'", [tag]);
    await query(`UPDATE civic_officials SET is_current = false WHERE source = $1 AND is_current AND source_retrieved_at < now() - interval '1 day'
      AND ocd_id IN (SELECT ocd_id FROM civic_districts WHERE state = ANY($2))`, [tag, ['US']]);
    await query(`UPDATE civic_officials g SET is_current = false WHERE g.source = $1 AND g.is_current AND EXISTS (
      SELECT 1 FROM civic_officials c WHERE c.ocd_id = g.ocd_id AND c.office = g.office AND c.source = ANY($2) AND c.is_current AND c.id <> g.id)`,
    [tag, ['congress_legislators']]);
    await query("SELECT count(*) FROM civic_officials WHERE source = $1 AND is_current", [tag]);

    await query(`INSERT INTO civic_user_districts (user_id, ocd_id, address_hash, latitude, longitude, geocode_accuracy, map_version, resolver_source, resolved_at)
      VALUES ($1, $2, 'h', 40.2, -76.9, 1, 'proof', 'geocodio', now()) ON CONFLICT (user_id, ocd_id) DO NOTHING`, [member, ocd]);
    expect(await query('SELECT ocd_id, map_version FROM civic_user_districts WHERE user_id = $1', [member])).toHaveLength(1);
    await query('SELECT address_hash FROM civic_user_districts WHERE user_id = $1 LIMIT 1', [member]);
    await query(`SELECT DISTINCT ud.user_id::text FROM civic_user_districts ud JOIN civic_districts d ON d.ocd_id = ud.ocd_id WHERE d.state = 'US'`);
    await query(`INSERT INTO civic_user_district_changes (user_id, ocd_id, map_version, change_type, detected_at)
      VALUES ($1, $2, 'proof', 'added', now())`, [member, ocd]);
    await query('SELECT user_id::text, ocd_id, map_version, change_type, detected_at FROM civic_user_district_changes ORDER BY detected_at DESC, id DESC LIMIT 5');
    await query(`SELECT d.ocd_id, d.level, d.state, d.name, count(DISTINCT ud.user_id) FROM civic_districts d
      JOIN civic_user_districts ud ON ud.ocd_id = d.ocd_id
      WHERE NOT EXISTS (SELECT 1 FROM civic_officials o WHERE o.ocd_id = d.ocd_id AND o.is_current) GROUP BY d.ocd_id, d.level, d.state, d.name`);

    for (let pass = 0; pass < 2; pass += 1) {
      await query(`INSERT INTO civic_quarantine (user_id, address_hash, reason, quarantined_at) VALUES ($1, 'h', 'PO Box', now())
        ON CONFLICT (user_id) DO UPDATE SET address_hash = EXCLUDED.address_hash, reason = EXCLUDED.reason, quarantined_at = EXCLUDED.quarantined_at`, [member]);
    }
    await query('SELECT address_hash FROM civic_quarantine WHERE user_id = $1', [member]);
    await query('DELETE FROM civic_quarantine WHERE user_id = $1', [member]);

    await query(`SELECT COALESCE(SUM(credits_spent), 0) FROM resolver_runs
      WHERE vendor = 'geocodio' AND started_at >= (date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc')`);
    const [{ run_id: runId }] = await query(`INSERT INTO resolver_runs (started_at, vendor, status, credits_spent)
      VALUES (now(), 'geocodio', 'running', 3) RETURNING run_id`);
    await query(`UPDATE resolver_runs SET attempted = 1, resolved = 1, credits_spent = 3, est_cost_usd = 0.003, status = 'ok',
      finished_at = now() WHERE run_id = $1`, [runId]);
    await query("SELECT COALESCE(SUM(credits_spent), 0), COALESCE(SUM(est_cost_usd), 0) FROM resolver_runs WHERE vendor = 'geocodio'");

    await query(`UPDATE public.civic_member_addresses SET civic_lookup_status = 'resolved', lookup_requested_at = NULL
      WHERE user_id = $1::uuid`, [member]);

    // The photo copies: write, skip an unchanged image, replace a changed one.
    const key = `v1/${hex('b')}.jpg`;
    const upsert = `insert into public.civic_official_photos (object_key, content_type, bytes) values ($1, $2, $3)
      on conflict (object_key) do update set content_type = excluded.content_type, bytes = excluded.bytes, updated_at = now()
      where civic_official_photos.byte_sha256 is distinct from excluded.byte_sha256`;
    expect((await db.query(upsert, [key, 'image/jpeg', JPEG])).rowCount).toBe(1);
    expect((await db.query(upsert, [key, 'image/jpeg', JPEG])).rowCount).toBe(0);
    const [{ byte_sha256: digest }] = await query('select object_key, byte_sha256 from public.civic_official_photos where object_key = any($1)', [[key]]);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);

    // The rest of the store's clean-up paths.
    await query('DELETE FROM civic_user_districts WHERE user_id = $1', [member]);
    await query('DELETE FROM civic_user_districts WHERE ocd_id IN (SELECT ocd_id FROM civic_districts WHERE source = $1)', [tag]);
    await query('DELETE FROM civic_officials WHERE ocd_id IN (SELECT ocd_id FROM civic_districts WHERE source = $1)', [tag]);
    await query('DELETE FROM civic_district_aliases WHERE canonical_ocd_id IN (SELECT ocd_id FROM civic_districts WHERE source = $1)', [tag]);
    await query('DELETE FROM civic_districts WHERE source = $1', [tag]);
    expect((await query("select pg_advisory_unlock(hashtext('ug-civic-resolver')) done"))[0].done).toBe(true);
  });

  it('refuses the worker everything else', async () => {
    await asWorker();
    await refuses('select full_name from public.civic_member_addresses');
    await refuses('select line1, city, postal_code from public.civic_member_addresses');
    await refuses("update public.civic_member_addresses set consented_at = now()");
    await refuses('delete from public.civic_member_addresses');
    await refuses("insert into public.civic_member_addresses(user_id, full_name, line1, city, state, postal_code, consent_version) values (gen_random_uuid(), 'X Y', '1 Main', 'City', 'PA', '17101', 'v')");
    await refuses('update public.civic_user_districts set address_hash = address_hash');
    await refuses('delete from public.civic_user_district_changes');
    await refuses('delete from public.resolver_runs');
    await refuses('delete from public.civic_official_photos');
    await refuses('truncate public.civic_officials');
    for (const table of ['public.civic_local_officials', 'public.civic_local_jurisdictions', 'public.chapters', 'public.organizations',
      'public.civic_campaigns', 'auth.users']) {
      await refuses(`select 1 from ${table} limit 1`);
    }
    await refuses('select private.mfa_satisfied()');
    await query('reset role');
    const [schemas] = await query(`select has_schema_privilege('civic_resolver_worker', 'private', 'USAGE') private,
      has_schema_privilege('civic_resolver_worker', 'auth', 'USAGE') auth,
      has_schema_privilege('civic_resolver_worker', 'public', 'CREATE') public_create`);
    expect(schemas).toEqual({ private: false, auth: false, public_create: false });
    // Its grants are exactly the contract's: tables, then the consent table's columns.
    const tables = await query(`select table_name, string_agg(privilege_type, ',' order by privilege_type) privileges
      from information_schema.role_table_grants where grantee = 'civic_resolver_worker' group by table_name order by table_name`);
    expect(tables).toEqual([
      { table_name: 'civic_district_aliases', privileges: 'DELETE,INSERT,SELECT' },
      { table_name: 'civic_districts', privileges: 'DELETE,INSERT,SELECT,UPDATE' },
      { table_name: 'civic_official_photos', privileges: 'INSERT,SELECT,UPDATE' },
      { table_name: 'civic_officials', privileges: 'DELETE,INSERT,SELECT,UPDATE' },
      { table_name: 'civic_quarantine', privileges: 'DELETE,INSERT,SELECT,UPDATE' },
      { table_name: 'civic_user_district_changes', privileges: 'INSERT,SELECT' },
      { table_name: 'civic_user_districts', privileges: 'DELETE,INSERT,SELECT' },
      { table_name: 'resolver_runs', privileges: 'INSERT,SELECT,UPDATE' },
    ]);
    // Everything it can reach beyond its own grants comes from PUBLIC: pg_net's two tables, granted
    // to PUBLIC by the platform and not revocable by the migration role
    // (an earlier access fix). Pinned, so any growth fails here.
    const reachable = await query(`select c.oid::regclass::text relation from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'v', 'm', 'p', 'f') and n.nspname not in ('pg_catalog', 'information_schema')
        and has_schema_privilege('civic_resolver_worker', n.oid, 'USAGE')
        and has_table_privilege('civic_resolver_worker', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
        and not exists (select 1 from information_schema.role_table_grants g
          where g.grantee = 'civic_resolver_worker' and g.table_schema = n.nspname and g.table_name = c.relname)
      order by 1`);
    expect(reachable.map((row) => row.relation)).toEqual(['net._http_response', 'net.http_request_queue']);
    const [{ definers }] = await query(`select count(*)::int definers from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema')
        and has_schema_privilege('civic_resolver_worker', n.oid, 'USAGE') and has_function_privilege('civic_resolver_worker', p.oid, 'EXECUTE')`);
    expect(definers).toBe(0);
    const columns = await query(`select privilege_type, string_agg(column_name, ',' order by column_name) columns
      from information_schema.column_privileges where grantee = 'civic_resolver_worker' and table_name = 'civic_member_addresses'
      group by privilege_type order by privilege_type`);
    expect(columns).toEqual([
      { privilege_type: 'SELECT', columns: 'civic_lookup_status,consent_version,consented_at,full_address,updated_at,user_id' },
      { privilege_type: 'UPDATE', columns: 'civic_lookup_status,lookup_requested_at' },
    ]);
  });

  it('keeps anything but a matching JPEG, PNG or WebP of at most 1 MiB out of the photo copies', async () => {
    const insert = 'insert into public.civic_official_photos (object_key, content_type, bytes) values ($1, $2, $3)';
    await query(insert, [`v1/${hex('c')}.png`, 'image/png', PNG]);
    await query(insert, [`v1/${hex('d')}.webp`, 'image/webp', WEBP]);
    await query(insert, [`v1/${hex('e')}.jpg`, 'image/jpeg', JPEG]);
    for (const [key, type, bytes] of [
      [`v1/${hex('f')}.svg`, 'image/svg+xml', SVG],
      [`v1/${hex('f')}.jpg`, 'image/jpeg', SVG],
      [`v1/${hex('f')}.jpg`, 'image/jpeg', PNG],
      [`v1/${hex('f')}.png`, 'image/jpeg', JPEG],
      [`v1/${hex('f')}.webp`, 'image/webp', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60, 4)])],
      [`v1/${hex('F')}.jpg`, 'image/jpeg', JPEG],
      [`v2/${hex('f')}.jpg`, 'image/jpeg', JPEG],
      [`v1/${hex('f')}.jpg`, 'image/jpeg', Buffer.concat([JPEG, Buffer.alloc(1048576)])],
    ]) {
      await refuses(insert, [key, type, bytes], '23514');
    }
  });

  it('keys an official with only a Wikidata id, so graders can find the President', async () => {
    await query(`insert into public.civic_districts(ocd_id, level, state, name, map_version, source, source_retrieved_at)
      values ($1, 'country', 'US', 'United States', 'proof', $2, now())`, [ocd, tag]);
    await query(`insert into public.civic_officials(ocd_id, office, full_name, external_ids, is_current, source, source_retrieved_at)
      values ($1, 'President', 'Proof President', '{"wikidata": "Q999999999"}', true, $2, now()),
             ($1, 'Vice President', 'Proof Vice President', '{"bioguide": "P000001", "wikidata": "Q1"}', true, $2, now())`, [ocd, tag]);
    await query(`insert into public.civic_user_districts(user_id, ocd_id, address_hash, map_version, resolver_source, resolved_at)
      values ($1, $2, 'h', 'proof', 'geocodio', now())`, [member, ocd]);
    const keys = await query(`select office, official_key from public.civic_member_officials_keyed
      where user_id = $1 and ocd_id = $2 order by office`, [member, ocd]);
    expect(keys).toEqual([{ office: 'President', official_key: 'wikidata:Q999999999' }, { office: 'Vice President', official_key: 'bioguide:P000001' }]);
  });

  it('lets only the self-hosted path into a local official, and members read it through their officials', async () => {
    const owner = randomUUID();
    const organization = randomUUID();
    await query('insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, $3)',
      [owner, `${tag}@example.invalid`, { full_name: 'Civic photos proof officer' }]);
    await query('insert into public.organizations(id, slug, name, created_by) values ($1, $2, $2, $3)', [organization, tag, owner]);
    await query("insert into public.chapters(id, name, slug, region, is_default, order_index, organization_id) values ($1, $1, $1, 'proof', false, 9984, $2)",
      [tag, organization]);
    const [{ id: place }] = await query(`insert into public.civic_local_jurisdictions(org_id, name, kind, state, match_zips, created_by)
      values ($1, $2, 'city', 'PA', array['17101'], $3) returning id`, [tag, `Proof ${tag}`, owner]);
    const path = `/civic-photos/v1/${hex('9')}.webp`;
    const [{ id: official }] = await query(`insert into public.civic_local_officials(jurisdiction_id, office, full_name, photo_url, created_by)
      values ($1, 'Mayor', 'Proof Mayor', $2, $3) returning id`, [place, path, owner]);
    for (const bad of ['https://example.com/a.jpg', `/civic-photos/v1/${hex('9')}.svg`, `//evil.example/civic-photos/v1/${hex('9')}.jpg`,
      `/civic-photos/v1/${hex('9')}.jpg?x=1`, 'javascript:alert(1)', '']) {
      await refuses('update public.civic_local_officials set photo_url = $2 where id = $1', [official, bad], '23514');
    }
    const rows = await query(`select full_name, photo_url from public.civic_member_officials_keyed
      where user_id = $1 and district_level = 'local' and official_key = $2`, [member, `local:${official}`]);
    expect(rows).toEqual([{ full_name: 'Proof Mayor', photo_url: path }]);
    const [grants] = await query(`select has_column_privilege('authenticated', 'public.civic_local_officials', 'photo_url', 'SELECT') reads,
      has_column_privilege('authenticated', 'public.civic_local_officials', 'photo_url', 'UPDATE') writes,
      has_table_privilege('authenticated', 'public.civic_official_photos', 'SELECT') photos_authenticated,
      has_table_privilege('anon', 'public.civic_official_photos', 'SELECT') photos_anon,
      has_table_privilege('service_role', 'public.civic_official_photos', 'SELECT,INSERT,UPDATE') photos_service`);
    expect(grants).toEqual({ reads: true, writes: true, photos_authenticated: false, photos_anon: false, photos_service: true });
  });
});

// #14550, worker review finding 2: account deletion removes the consent row before the district links.
// Two real sessions race: the worker holding a member's consent row while it writes a link, and the
// deletion of that member's account. Whichever starts first, no link outlives the account.
describe.skipIf(!process.env.SUPABASE_DB_URL)('account deletion against a resolver run on the complete schema', () => {
  let owner;
  let worker;
  let deleter;
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const raceTag = `cpr${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  const district = (n) => `ocd-division/country:us/state:pa/proof:${raceTag}-${n}`;
  let user;

  async function blockedOnLock(pid) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [{ waiting }] = (await owner.query("select coalesce(bool_or(wait_event_type = 'Lock'), false) waiting from pg_stat_activity where pid = $1", [pid])).rows;
      if (waiting) return;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    throw new Error('the second session never waited on the first');
  }
  const links = async () => (await owner.query('select count(*)::int n from public.civic_user_districts where user_id = $1', [user])).rows[0].n;
  const addresses = async () => (await owner.query('select count(*)::int n from public.civic_member_addresses where user_id = $1', [user])).rows[0].n;

  beforeAll(async () => {
    [owner, worker, deleter] = ['owner', 'worker', 'deleter'].map((name) => new pg.Client({ connectionString: url(), application_name: `civic-delete-race-${name}` }));
    await Promise.all([owner.connect(), worker.connect(), deleter.connect()]);
    // The proof sessions take the worker role; the membership is revoked in afterAll.
    await owner.query('grant civic_resolver_worker to current_user');
    // Committed fixtures (each session must see them); removed in afterAll.
    await owner.query(`insert into public.civic_districts(ocd_id, level, state, name, map_version, source, source_retrieved_at)
      values ($1, 'country', 'US', 'United States', 'proof', $3, now()), ($2, 'country', 'US', 'United States', 'proof', $3, now())`,
    [district(1), district(2), raceTag]);
  });
  afterAll(async () => {
    await owner?.query('delete from public.civic_user_districts where ocd_id in ($1, $2)', [district(1), district(2)]).catch(() => {});
    await owner?.query('delete from public.civic_districts where source = $1', [raceTag]).catch(() => {});
    if (user) await owner?.query('delete from auth.users where id = $1', [user]).catch(() => {});
    await owner?.query('revoke civic_resolver_worker from current_user').catch(() => {});
    await Promise.all([owner?.end(), worker?.end(), deleter?.end()]);
  });
  beforeEach(async () => {
    user = randomUUID();
    await owner.query('insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, $3)',
      [user, `${raceTag}-${user.slice(0, 8)}@example.invalid`, { full_name: 'Civic deletion race proof' }]);
    await owner.query(`insert into public.civic_member_addresses(user_id, full_name, line1, city, state, postal_code, consent_version)
      values ($1, 'Race Member', '1 Proof St', 'Harrisburg', 'PA', '17101', '2026-11')`, [user]);
    await owner.query(`insert into public.civic_user_districts(user_id, ocd_id, address_hash, map_version, resolver_source, resolved_at)
      values ($1, $2, 'h', 'proof', 'geocodio', now())`, [user, district(1)]);
  });

  afterEach(async () => {
    await worker.query('rollback').catch(() => {});
    await deleter.query('rollback').catch(() => {});
  });

  async function asWorkerHoldingTheRow() {
    await worker.query('begin');
    await worker.query("set local lock_timeout = '10s'");
    await worker.query('set local role civic_resolver_worker');
    await worker.query('set local search_path = public');
    return (await worker.query(`select full_address from public.civic_member_addresses
      where user_id = $1::uuid and consented_at is not null and btrim(consent_version) <> '' for update`, [user])).rows;
  }

  it('waits for a run that holds the consent row, then removes the link it wrote', async () => {
    expect(await asWorkerHoldingTheRow()).toHaveLength(1);
    await deleter.query('begin');
    await deleter.query("set local lock_timeout = '10s'");
    const deleting = deleter.query('delete from auth.users where id = $1', [user]);
    await blockedOnLock(deleter.processID);
    await worker.query(`insert into civic_user_districts(user_id, ocd_id, address_hash, map_version, resolver_source, resolved_at)
      values ($1, $2, 'h', 'proof', 'geocodio', now()) on conflict (user_id, ocd_id) do nothing`, [user, district(2)]);
    await worker.query('commit');
    await deleting;
    await deleter.query('commit');
    expect(await links()).toBe(0);
    expect(await addresses()).toBe(0);
    user = null;
  });

  // The national backfill as the worker runs it (unionground-workspace resolver/db.py
  // link_members_to_country): share-lock the consented rows, skipping any another session holds, then
  // insert the national link in the same transaction.
  const backfillLock = `SELECT a.user_id FROM public.civic_member_addresses a
    WHERE a.consented_at IS NOT NULL AND btrim(a.consent_version) <> ''
      AND EXISTS (SELECT 1 FROM civic_user_districts ud WHERE ud.user_id = a.user_id AND ud.ocd_id <> $1)
      AND NOT EXISTS (SELECT 1 FROM civic_user_districts ud WHERE ud.user_id = a.user_id AND ud.ocd_id = $1)
      AND a.user_id = $2
    ORDER BY a.user_id
    FOR SHARE OF a SKIP LOCKED`;
  const backfillInsert = `INSERT INTO civic_user_districts
      (user_id, ocd_id, address_hash, latitude, longitude, geocode_accuracy, map_version, resolver_source, resolved_at)
    SELECT DISTINCT ON (ud.user_id) ud.user_id, $1, ud.address_hash, NULL, NULL, NULL, 'proof', ud.resolver_source, now()
    FROM civic_user_districts ud
    WHERE ud.user_id = ANY($2) AND ud.ocd_id <> $1
      AND NOT EXISTS (SELECT 1 FROM civic_user_districts c WHERE c.user_id = ud.user_id AND c.ocd_id = $1)
    ORDER BY ud.user_id, ud.resolved_at DESC
    ON CONFLICT (user_id, ocd_id) DO NOTHING`;
  async function backfillBegin() {
    await worker.query('begin');
    await worker.query("set local lock_timeout = '10s'");
    await worker.query('set local role civic_resolver_worker');
    await worker.query('set local search_path = public');
  }

  it('makes the deletion wait for a national backfill that share-locked the row, then removes its link', async () => {
    await backfillBegin();
    const users = (await worker.query(backfillLock, [district(2), user])).rows.map((row) => row.user_id);
    expect(users).toEqual([user]);
    await deleter.query('begin');
    await deleter.query("set local lock_timeout = '10s'");
    const deleting = deleter.query('delete from auth.users where id = $1', [user]);
    await blockedOnLock(deleter.processID);
    expect((await worker.query(backfillInsert, [district(2), users])).rowCount).toBe(1);
    await worker.query('commit');
    await deleting;
    await deleter.query('commit');
    expect(await links()).toBe(0);
    expect(await addresses()).toBe(0);
    user = null;
  });

  it('lets a national backfill skip a member whose account is being deleted, writing nothing for them', async () => {
    await deleter.query('begin');
    await deleter.query('delete from auth.users where id = $1', [user]);
    await backfillBegin();
    // SKIP LOCKED: no wait, and the member being deleted is not returned.
    expect((await worker.query(backfillLock, [district(2), user])).rows).toEqual([]);
    await worker.query('rollback');
    await deleter.query('commit');
    expect(await links()).toBe(0);
    expect(await addresses()).toBe(0);
    user = null;
  });

  it('leaves a run that starts after the deletion nothing to write', async () => {
    await deleter.query('begin');
    await deleter.query('delete from auth.users where id = $1', [user]);
    await worker.query('begin');
    await worker.query("set local lock_timeout = '10s'");
    await worker.query('set local role civic_resolver_worker');
    const locking = worker.query(`select full_address from public.civic_member_addresses
      where user_id = $1::uuid and consented_at is not null and btrim(consent_version) <> '' for update`, [user]);
    await blockedOnLock(worker.processID);
    await deleter.query('commit');
    expect((await locking).rows).toEqual([]);
    await worker.query('rollback');
    expect(await links()).toBe(0);
    expect(await addresses()).toBe(0);
    user = null;
  });
});
