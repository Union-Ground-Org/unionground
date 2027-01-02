// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 3b: every zone the
// web and phone pickers offer (the engine's world list under each region's
// current name, src/lib/groupTimeZoneModel.js) is one the server accepts, so
// no choice a person can make is refused as unknown. The check is the setter's
// own (private.time_zone_region_known), read inside a transaction that rolls back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { CURRENT_ZONE_NAMES, timeZoneChoices } from "../src/lib/groupTimeZoneModel.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("the zone pickers' choices on a migrated database", () => {
  let db;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "group-time-zone-choices-proof" });
    await db.connect();
    await db.query("begin");
  });

  afterAll(async () => {
    await db?.query("rollback").catch(() => {});
    await db?.end();
  });

  it("knows every zone the apps offer, and the current name of every renamed one", async () => {
    const choices = timeZoneChoices();
    expect(choices.length).toBeGreaterThan(300);
    const names = [...new Set([...choices, ...Object.values(CURRENT_ZONE_NAMES)])];
    const { rows } = await db.query(
      "select z from pg_catalog.unnest($1::text[]) z where not private.time_zone_region_known(z) order by z",
      [names],
    );
    expect(rows.map((row) => row.z)).toEqual([]);
  });
});
