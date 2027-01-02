// @vitest-environment node
// OPS-UNIONGROUND-CATALOG-EUROPE-RESEARCH-RELEASE-20261204 (refs #12425).
// The catalog timezone checks look a name up in private.iana_timezone_names
// first and fall back to the pg_catalog.pg_timezone_names scan only when it is
// not there. Both helpers must give the answer the scan alone gave, for every
// value, whether the table is full, missing a name (a zone a later zone
// database adds) or empty (pg_restore loads the catalog tables before it).
// Every write rolls back on the runner-owned database.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const ZONES = JSON.parse(readFileSync(new URL("../config/catalog-iana-zones.json", import.meta.url), "utf8")).zones;
// Values the scan refuses or that sit at the edge of the shape rule.
const EDGE_VALUES = Object.freeze([
  "UTC", "Etc/UTC", "Etc/GMT+5", "Etc/GMT-14", "America/Argentina/Buenos_Aires", "America/Sao_Paulo",
  "Europe/Paris", "Europe/Kyiv", "Europe/Kiev", "posixrules", "EST5EDT", "US/Eastern", "GMT",
  "Mars/Olympus", "Europe/Atlantis", "Europe/Paris ", " Europe/Paris", "europe/paris", "Europe//Paris",
  "Europe/Paris/", "America/Indiana/Indianapolis", "Antarctica/Troll", "", "x".repeat(101),
]);
const UNKNOWNS = { country: "unconfirmed", subdivision: "unconfirmed", postal_code: "unconfirmed", language: "unconfirmed" };

// The expression both helpers used before 20261205191000, evaluated directly.
const SCAN = `select v as value,
    pg_catalog.char_length(v) <= 100
      and v ~ '^([A-Za-z_+-]+/)+[A-Za-z0-9_+/-]+$|^UTC$'
      and exists (select 1 from pg_catalog.pg_timezone_names as tz where tz.name = v) as valid
  from pg_catalog.unnest($1::text[]) as v`;
const LOCALE = `select v as value, private.catalog_locale_valid(null, null, null, null, v, $2::jsonb) as valid
  from pg_catalog.unnest($1::text[]) as v`;
const PUBLIC = `select v as value, private.catalog_public_locale_value('timezone', pg_catalog.to_jsonb(v)) as valid
  from pg_catalog.unnest($1::text[]) as v`;

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("catalog timezone name lookup (#12425)", () => {
  let client, expected;
  const values = [...new Set([...ZONES, ...EDGE_VALUES])];
  // Without the table every lookup is a full zone-file scan (about 4 ms), so the
  // missing and empty cases use the edge values plus every 15th catalog zone.
  const sample = [...new Set([...EDGE_VALUES, ...ZONES.filter((_, i) => i % 15 === 0)])];
  const answers = async (of = values) => ({
    locale: (await client.query(LOCALE, [of, JSON.stringify(UNKNOWNS)])).rows,
    public: (await client.query(PUBLIC, [of])).rows,
  });
  async function inSavepoint(work) {
    await client.query("savepoint timezone_lookup");
    try {
      return await work();
    } finally {
      await client.query("rollback to savepoint timezone_lookup");
      await client.query("release savepoint timezone_lookup");
    }
  }
  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    expected = (await client.query(SCAN, [values])).rows;
  }, 120_000);
  afterAll(async () => {
    if (client) {
      await client.query("rollback");
      await client.end();
    }
  });

  it("gives the scan's answer in both helpers for every catalog zone and edge value", async () => {
    expect(await answers()).toEqual({ locale: expected, public: expected });
    expect(expected.filter((row) => row.valid).length).toBeGreaterThan(500);
    expect(expected.find((row) => row.value === "Mars/Olympus").valid).toBe(false);
    expect(expected.find((row) => row.value === "America/Argentina/Buenos_Aires").valid).toBe(true);
  }, 120_000);

  it("gives the scan's answer when the lookup table is missing names or empty", async () => {
    const want = (await client.query(SCAN, [sample])).rows;
    const missing = await inSavepoint(async () => {
      // A zone a later zone database adds is in pg_timezone_names but not yet in the table.
      await client.query("delete from private.iana_timezone_names where name in ('Europe/Paris', 'America/Sao_Paulo', 'UTC')");
      return answers(sample);
    });
    expect(missing).toEqual({ locale: want, public: want });
    const empty = await inSavepoint(async () => {
      // pg_restore loads the catalog tables before private.iana_timezone_names.
      await client.query("delete from private.iana_timezone_names");
      return answers(sample);
    });
    expect(empty).toEqual({ locale: want, public: want });
    expect(want.filter((row) => row.valid).length).toBeGreaterThan(20);
  }, 120_000);

  it("still refuses an unknown zone on a catalog row", async () => {
    const { rows: [{ ok, bad }] } = await client.query(
      `select private.catalog_locale_valid('FR', null, null, 'fr', 'Europe/Paris',
                '{"subdivision":"unconfirmed","postal_code":"unconfirmed"}'::jsonb) as ok,
              private.catalog_locale_valid('FR', null, null, 'fr', 'Europe/Atlantis',
                '{"subdivision":"unconfirmed","postal_code":"unconfirmed"}'::jsonb) as bad`);
    expect({ ok, bad }).toEqual({ ok: true, bad: false });
  });

  it("reads the lookup table before the scan in both helpers", async () => {
    const { rows } = await client.query(`select p.proname,
        pg_catalog.strpos(p.prosrc, 'private.iana_timezone_names') between 1 and pg_catalog.strpos(p.prosrc, 'pg_catalog.pg_timezone_names') as table_first
      from pg_catalog.pg_proc as p
     where p.oid in ('private.catalog_locale_valid(text,text,text,text,text,jsonb)'::regprocedure,
                     'private.catalog_public_locale_value(text,jsonb)'::regprocedure)
     order by p.proname`);
    expect(rows).toEqual([
      { proname: "catalog_locale_valid", table_first: true },
      { proname: "catalog_public_locale_value", table_first: true },
    ]);
  });
});
