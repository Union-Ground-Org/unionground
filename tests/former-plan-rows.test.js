import { expect, it } from "vitest";
import { formerPlanRows } from "../src/features/compass/formerPlanRows.js";

// Standards, time (Binding, gap G4): one zone label in the header; a row on
// the other side of a daylight-saving change carries its own label.
it("names the zone once and labels only a row in a different zone", () => {
  const { zone, rows } = formerPlanRows([
    { id: "a", title: "Winter", updatedAt: "2026-12-01T20:15:00Z" },
    { id: "b", title: "Summer", updatedAt: "2026-07-01T20:15:00Z" },
    { id: "c", title: "Missing", updatedAt: "" },
  ], "en", "America/New_York");
  expect(zone).toBe("EST");
  expect(rows[0].saved).not.toMatch(/E[SD]T$/u);
  expect(rows[0].saved).toMatch(/Dec 1, 2026/u);
  expect(rows[1].saved).toMatch(/EDT$/u);
  expect(rows[2].saved).toBe("");
  expect(rows.map(row => Object.keys(row).sort())).toEqual([["id", "saved", "title"], ["id", "saved", "title"], ["id", "saved", "title"]]);
});
