// @vitest-environment node
// PERF-UNIONGROUND-CATALOG-COUNTRY-SEARCH-WITHOUT-WORDS-SLOW-20261223 (#15644).
// A directory search by country alone stops at the 1,001st key instead of
// building every match of the country, and answers exactly what the former body
// answered: the same rows, order, totals and pages, for a visitor and for a
// member. The former body is the one the rollback file restores, so this also
// runs the rollback and puts the migration back. Every row is fictional and
// every write rolls back on the runner-owned database.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activateRelease, loadRelease, readRelease, verifyRelease } from "../scripts/load-union-catalog.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { ORGANIZATION_NAME_MAX_BYTES } from "../scripts/union-catalog/catalog-shape.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { exclusionList } from "./helpers/union-catalog-fixture.mjs";
import { writeBaseRelease } from "./helpers/union-catalog-research-fixture.mjs";
import { addAmericasSnapshot } from "./helpers/union-catalog-americas-fixture.mjs";

const NAME = "catalog_country_search_stops_at_the_page";
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
const forward = inTransaction(loadMigrationSql(NAME));
const inverse = inTransaction(readFileSync(new URL("../supabase/rollback/20261221033200_catalog_country_search_stops_at_the_page.sql", import.meta.url), "utf8"));
// #15780 replaced this function later: its change comes off first. With no
// withheld address on record its answers are the same.
const laterInverse = inTransaction(readFileSync(new URL("../supabase/rollback/20261221067045_catalog_withheld_source_addresses.sql", import.meta.url), "utf8"));

const SIGNATURE = "public.search_union_catalog_by_country(text,text,text,text,integer,text,text)";
const INDEX = "private.catalog_org_country_name_idx";
const FORMER_DIGEST = "9118b6f423853470e412823ede954b31";
const CAP = 1001;
const MANY = 1400;
const WITHHELD = "https://files.exampleworkers.example/agreements/2026/master";

// [query, state, family, tier, page, country, subdivision]
const SEARCHES = [
  // Few enough matches to page from the catalog rows into the registry rows.
  ...[1, 2, 3, 4, 5, 6, 7].map((page) => ["#7", null, null, null, page, null, null]),
  ...[1, 2, 39, 40].flatMap((page) => ["MX", "CA", "US", "BR", "FR"].map((country) => [null, null, null, null, page, country, null])),
  [null, null, null, null, 1, "MX", "MX-JAL"], [null, null, "Fixture Federation", null, 2, "MX", null],
  [null, null, null, "national", 1, "MX", null], [null, null, null, "local", 3, "MX", null],
  [null, "MA", null, null, 1, null, null], [null, "MA", null, null, 1, "US", null], [null, "MA", "FIX", "local", 1, "US", null],
  [null, null, null, "regional", 1, "US", null], [null, null, null, null, 1, "US", "US-MA"],
  ["sindicato", null, null, null, 1, "MX", null], ["sindicato", null, null, null, 40, null, null], ["fixture", null, null, null, 2, "US", null],
  ["Local 7", null, null, null, 1, "US", null], ["lu 7 fixture", null, null, null, 1, null, null],
  ["Ñandú", null, null, null, 1, "MX", null], ["100%_\\", null, null, null, 1, null, null], ["no such union", null, null, null, 1, "MX", null],
];

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("a directory search by country alone stops at the page (#15644)", () => {
  let client, dir;
  const search = "select public.search_union_catalog_by_country($1,$2,$3,$4,$5,$6,$7)::text as value";
  async function within(name, work) {
    await client.query(`savepoint ${name}`);
    try {
      return await work();
    } finally {
      await client.query(`rollback to savepoint ${name}`);
      await client.query(`release savepoint ${name}`);
    }
  }
  const as = (role, values) => within("country_search", async () => {
    const claims = role === "anon" ? { role } : { role, sub: "15644000-0000-4000-8000-000000000001" };
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    await client.query(`set local role ${role}`);
    return (await client.query(search, values)).rows[0].value;
  });
  const withFormerBody = (work) => within("former_body", async () => {
    await client.query(laterInverse);
    await client.query(inverse);
    return work();
  });
  async function answers() {
    const out = {};
    for (const values of SEARCHES) for (const role of ["anon", "authenticated"]) out[`${role} ${JSON.stringify(values)}`] = await as(role, values);
    return out;
  }
  const country = async (code, page = 1) => JSON.parse(await as("anon", [null, null, null, null, page, code, null]));

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    dir = mkdtempSync(join(process.env.CI_DB_TEMP_ROOT || tmpdir(), "catalog-country-search-db-"));
    const release = readRelease(writeBaseRelease(dir, { label: "20261223-82", mutate: addAmericasSnapshot }).dir);
    const exclusions = exclusionList();
    await loadRelease({ client, ...release, exclusions });
    expect((await verifyRelease({ client, ...release, exclusions })).problems).toEqual([]);
    await activateRelease({ client, label: release.manifest.label });
    // The registry: ordinary rows, one that the catalog also carries, and one that belongs to a fictional organization.
    await client.query(`insert into public.union_orgs (id, olms_file_number, name, affiliation, designation, local_number, level, parent_name,
        city, state, website, enrichment_status, atlas_manifest_sha, is_fictional)
      select 'fixture-reg-' || n, 990000000 + n, case when n % 5 = 0 then 'fixture registry union' else 'Fixture Registry Union ' || (n % 90) end, 'FIX', 'LU',
        (n % 20)::text, case n % 4 when 0 then 'intermediate' when 1 then 'national' else 'local' end, 'Fixture Parent ' || (n % 3),
        'Exampletown', case when n % 2 = 0 then 'MA' else 'CA' end, $1, 'enriched', 'fixture', n = 3
        from generate_series(1, 120) as n`, [WITHHELD]);
    // Two countries past the cap: repeated names (the key decides), letter case and accents, duplicates of another row,
    // retired rows, and links to an ordinary and to a fictional registry row.
    await client.query(`insert into private.catalog_organizations (catalog_key, olms_file_number, union_org_id, name, family, designation, local_number, tier,
        city, state, website, confidence, search_text, country, subdivision, duplicate_of, locale_unknowns, first_release_id, last_release_id, retired_release_id, content_sha256)
      select case when c.code = 'US' and n <= 40 then 'olms-' || (990000000 + n) else 'ug-' || c.prefix || lpad(n::text, 8, '0') end, case when c.code = 'US' and n <= 40 then 990000000 + n end,
        case when n % 50 = 1 then 'fixture-reg-3' when n % 50 = 2 then 'fixture-reg-4' end,
        case n % 6 when 0 then 'Sindicato Ñandú' when 1 then 'sindicato ñandú' when 2 then 'SINDICATO de Ejemplo ' || (n % 40)
          when 3 then 'Unión Fixture ' || (MOD(n * 7919, 997)) when 4 then 'Zeta 100%_\\ ' || n else 'Ávila-Fixture ' || (n % 200) end,
        case when n % 3 = 0 then 'Fixture Federation' end, 'Local', (n % 30)::text,
        (array['national', 'regional', 'state', 'local', 'sub_local'])[1 + n % 5], 'Ciudad Ejemplo', case when c.code = 'US' and n % 2 = 0 then 'MA' end,
        case when n % 4 = 0 then $1 else 'https://www.exampleworkers.example/' end, 'official_site', 'sindicato fixture ' || n, c.code,
        case when c.code = 'MX' and n % 9 = 0 then 'MX-JAL' end, case when n % 70 = 0 then 'ug-' || c.prefix || '00000041' end,
        ('{"subdivision":"unconfirmed","postal_code":"unconfirmed","language":"unconfirmed","timezone":"unconfirmed"}'::jsonb
          - case when c.code = 'MX' and n % 9 = 0 then 'subdivision' else '' end),
        r.id, r.id, case when n % 60 = 0 then r.id end, repeat('0', 64)
        from (values ('MX', 'mx', $2::int), ('US', 'us', $2), ('CA', 'ca', 300)) as c(code, prefix, rows)
        cross join lateral generate_series(1, c.rows) as n, private.catalog_releases as r where r.status = 'active'`, [WITHHELD, MANY]);
  }, runnerTimeout(120_000));
  afterAll(async () => {
    if (client) {
      await client.query("rollback");
      await client.end();
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("answers every search exactly as the former body, for a visitor and for a member", async () => {
    const now = await answers();
    expect(now).toEqual(await withFormerBody(answers));
    // The comparison covers a capped and an open total, rows of both sources and an empty answer.
    const parsed = Object.values(now).map((value) => JSON.parse(value));
    expect(parsed.some((answer) => answer.totalCapped && answer.rows.length === 25 && !answer.hasNext)).toBe(true);
    expect(parsed.some((answer) => !answer.totalCapped && new Set(answer.rows.map((row) => row.registryOnly)).size === 2)).toBe(true);
    expect(parsed.some((answer) => answer.rows.length === 0)).toBe(true);
  }, runnerTimeout(120_000));

  it("shows no union linked to a fictional registry row and no registry row the catalog carries", async () => {
    const { total } = await country("CA");
    const { rows: [expected] } = await client.query(`select count(*)::int as n from private.catalog_organizations
      where country = 'CA' and retired_release_id is null and duplicate_of is null and union_org_id is distinct from 'fixture-reg-3'`);
    expect(total).toBe(expected.n);
    const shown = [];
    for (let page = 1; page <= 40; page += 1) shown.push(...JSON.parse(await as("anon", ["fixture registry", null, null, null, page, "US", null])).rows);
    expect(shown.filter((row) => row.registryOnly).length).toBeGreaterThan(50);
    expect(shown.filter((row) => row.registryId === "fixture-reg-3")).toEqual([]);
    expect(shown.filter((row) => row.registryOnly && Number(row.key.split("-").at(-1)) <= 40 && row.key !== "fixture-reg-1").map((row) => row.key)).toEqual([]);
  }, runnerTimeout(60_000));

  it("stops at the 1,001st key of the country index, and asks the registry only for what the catalog leaves open", async () => {
    // The fixture is small and not analyzed, so costs alone would pick a scan: without sorts and scans, an index in answer order must serve the search.
    await client.query("savepoint reads");
    for (const name of ["enable_seqscan", "enable_bitmapscan", "enable_sort"]) await client.query(`set local ${name} = off`);
    // A fresh copy of the index leaves out entries of rows that an earlier run on this database rolled back.
    await client.query(`reindex index ${INDEX}`);
    const keysRead = async () => (await client.query("select pg_catalog.pg_stat_get_xact_tuples_returned($1::regclass)::int as n", [INDEX])).rows[0].n;
    const during = async (code) => {
      const before = await keysRead();
      await client.query(search, [null, null, null, null, 1, code, null]);
      return (await keysRead()) - before;
    };
    const mexico = await during("MX");
    expect(mexico).toBeGreaterThanOrEqual(CAP);
    // Rows linked to the fictional registry row are passed over, one in fifty.
    expect(mexico).toBeLessThan(CAP * 1.05);
    await client.query("rollback to savepoint reads");
    const { rows } = await client.query("select pg_catalog.pg_get_functiondef($1::regprocedure) as body", [SIGNATURE]);
    expect(rows[0].body).toContain("limit 1001 - (select pg_catalog.count(*) from catalog_matches)");
  }, runnerTimeout(60_000));

  it("holds the longest name the catalog accepts in the country index", async () => {
    await within("long_name", async () => {
      // 800 three-byte letters that do not repeat, so the index cannot shorten them, beside the longest registry link.
      const { rows } = await client.query(`update private.catalog_organizations set union_org_id = repeat(md5('link'), 6) || 'fixture!',
          name = (select string_agg(chr(44032 + ('x' || substr(md5(n::text), 1, 6))::bit(24)::int % 11172), '' order by n) from generate_series(1, 800) as n)
        where catalog_key = 'ug-mx00000003' returning octet_length(name) as bytes, char_length(union_org_id) as link`);
      expect(rows).toEqual([{ bytes: ORGANIZATION_NAME_MAX_BYTES, link: 200 }]);
    });
  });

  it("runs its rollback and then the migration again, with the same grants", async () => {
    const state = async () => (await client.query(`select pg_catalog.md5(p.prosrc) as digest, p.proacl::text as grants, p.prosecdef as definer, p.proconfig as config,
      pg_catalog.to_regclass($2)::text as index from pg_catalog.pg_proc as p where p.oid = $1::regprocedure`, [SIGNATURE, INDEX])).rows[0];
    await within("own_version", async () => {
      await client.query(laterInverse);
      const applied = await state();
      expect(applied.index).toBe(INDEX);
      await client.query(inverse);
      expect(await state()).toEqual({ ...applied, digest: FORMER_DIGEST, index: null });
      await client.query(forward);
      expect(await state()).toEqual(applied);
    });
  });
});
