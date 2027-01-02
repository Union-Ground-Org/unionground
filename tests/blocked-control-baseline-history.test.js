// @vitest-environment node
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { baselineGrowth, mainBaseline, readBaseline } from "../scripts/lib/blocked-control-baseline.mjs";

// Editing config/blocked-control-baseline.json selects the full root lane.
// Only that lane materializes the historical blob in a partial checkout.
it("does not add blocked-control allowances over Main", () => {
  const root = resolve(import.meta.dirname, "..");
  expect(baselineGrowth(mainBaseline(root), readBaseline(root))).toEqual([]);
});
