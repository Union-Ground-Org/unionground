// @vitest-environment node
// #9276: actual authenticated RPCs, complete response packets, real own
// creations/replays and full foreign-row snapshots. Only witnessed fresh IDs
// use ordinal comparison, and the two reviewed clock_timestamp fields use
// Main's exact-path mask; replay packets, errors and foreign rows stay exact.
import { describe, expect, it } from "vitest";
import { PRIVATE_KEY_PRODUCERS, runPrivateKeyProof } from "../scripts/lib/private-key-isolation-proof.mjs";
const names = Object.keys(PRIVATE_KEY_PRODUCERS);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("private operation/create key non-interference on an owned disposable DB", () => {
  // The same strict runner is required by the whole-catalog proof.
  let results;
  it("runs every assigned producer through its authenticated own control and strict pair", () => {
    results = runPrivateKeyProof();
    expect(results).toHaveLength(names.length);
  }, 130_000);
  it.each(names)("%s: own control, strict foreign/missing answer, no foreign write", (name) => {
    const result = results.find((row) => row.name === name);
    expect(result, name).toBeDefined();
    expect(result.verdict, JSON.stringify(result)).toBe("PROVEN");
    expect(result.controlPassed).toBe(true);
    expect(result.responseEqual).toBe(true);
    expect(result.foreignUnchanged).toBe(true);
  });
});
