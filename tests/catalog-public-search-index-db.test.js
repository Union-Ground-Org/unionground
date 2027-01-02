// @vitest-environment node
// PERF-UNIONGROUND-CATALOG-PUBLIC-SEARCH-SEQUENTIAL-SCAN-20261207 (#12719).
// The public catalog text search filters live organizations with
// name ilike p or city ilike p or search_text ilike p. Each branch must have a
// trigram index, so the OR can be a BitmapOr instead of a sequential scan of
// private.catalog_organizations. enable_seqscan = off asks whether an index
// path exists at all (the fixture table is small, so costs alone would pick a
// scan). The facet index shares the live-row predicate and could otherwise
// serve as a whole-table bitmap scan, so it is dropped inside the rolled-back
// savepoint; then only the trigram indexes can answer, and a missing index on
// any branch of the OR leaves no BitmapOr. Every change rolls back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

// The text predicate of search_union_catalog_by_country's catalog branch
// (20261112185547_catalog_country_aware_bodies.sql), as written there.
// duplicate_of is left out of the planned query: it only narrows the rows the
// trigram bitmaps return, and catalog_org_country_facets_idx would otherwise
// offer a scan of every live row.
const PREDICATE = `select o.catalog_key from private.catalog_organizations as o
  where o.retired_release_id is null
    and (o.name ilike $1 escape '\\' or o.city ilike $1 escape '\\' or o.search_text ilike $1 escape '\\')`;

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("public catalog text search uses trigram indexes (#12719)", () => {
  let client;
  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '30s'");
  });
  afterAll(async () => {
    if (client) {
      await client.query("rollback");
      await client.end();
    }
  });

  it("has a live-row trigram index on name, city and search_text", async () => {
    const { rows } = await client.query(`select i.indexname, i.indexdef from pg_catalog.pg_indexes as i
      where i.schemaname = 'private' and i.tablename = 'catalog_organizations'
        and i.indexname in ('catalog_org_name_trgm_idx', 'catalog_org_city_trgm_idx', 'catalog_org_search_text_trgm_idx')
      order by i.indexname`);
    expect(rows.map((row) => row.indexname)).toEqual(["catalog_org_city_trgm_idx", "catalog_org_name_trgm_idx", "catalog_org_search_text_trgm_idx"]);
    for (const [index, column] of [["catalog_org_city_trgm_idx", "city"], ["catalog_org_name_trgm_idx", "name"], ["catalog_org_search_text_trgm_idx", "search_text"]]) {
      const def = rows.find((row) => row.indexname === index).indexdef;
      expect(def).toMatch(new RegExp(`USING gin \\(${column} (extensions\\.)?gin_trgm_ops\\)`));
      expect(def).toContain("WHERE (retired_release_id IS NULL)");
    }
  });

  it("plans the text predicate as a BitmapOr over the three indexes, never a sequential scan", async () => {
    await client.query("savepoint plan_check");
    try {
      await client.query("set local enable_seqscan = off");
      await client.query("set local enable_indexscan = off");
      await client.query("set local enable_indexonlyscan = off");
      await client.query("set local lock_timeout = '10s'");
      await client.query("drop index private.catalog_org_facets_idx");
      // Rows that earlier proofs rolled back leave the indexes large on this shared database, which changes the costs.
      await client.query("reindex table private.catalog_organizations");
      const { rows } = await client.query(`explain ${PREDICATE}`, ["%syndicat%"]);
      const plan = rows.map((row) => row["QUERY PLAN"]).join("\n");
      expect(plan).not.toMatch(/Seq Scan on catalog_organizations\b/);
      expect(plan).toMatch(/BitmapOr/);
      for (const index of ["catalog_org_name_trgm_idx", "catalog_org_city_trgm_idx", "catalog_org_search_text_trgm_idx"]) {
        expect(plan).toContain(`Bitmap Index Scan on ${index}`);
      }
    } finally {
      await client.query("rollback to savepoint plan_check");
      await client.query("release savepoint plan_check");
    }
  });
});
