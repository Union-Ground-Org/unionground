import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_DESTINATIONS, DEMO_HAT_IDS, DEMO_UNVISITED_WORKSPACE_PAGES } from "./helpers/demoDestinations.js";
import { SETTINGS_PAGES, WORKSPACE_PAGES } from "../src/lib/workspacePages.js";

// The demo's pages are opened by one test file per role. A role added to the
// switcher without its file would go unchecked, so every role must have one.
describe("demo destination inventory", () => {
  it("covers the seven demo hats", () => {
    expect(DEMO_HAT_IDS).toEqual(["member", "organize", "steward", "coordinator", "advisor", "admin", "vp"]);
  });

  it.each(DEMO_HAT_IDS)("has a seeded-destination test file for the %s hat", (hat) => {
    expect(existsSync(`tests/demo-opens-every-page-${hat}.test.jsx`)).toBe(true);
    expect(DEMO_DESTINATIONS[hat].length).toBeGreaterThan(0);
  });

  // Every page a page menu or tab strip renders (WORKSPACE_PAGES) is opened
  // by at least one hat, or is named with its reason in the inventory.
  it("opens every workspace page some menu offers", () => {
    const opened = new Set(Object.values(DEMO_DESTINATIONS).flat());
    const unvisited = new Set(DEMO_UNVISITED_WORKSPACE_PAGES.map((page) => page.path));
    const skipped = [...new Set(WORKSPACE_PAGES.map((page) => page.path))]
      .filter((path) => !opened.has(path) && !unvisited.has(path));
    expect(skipped).toEqual([]);
    for (const path of unvisited) expect(opened.has(path), path).toBe(false);
  });

  // Settings opens from every hat, and its menu offers the same pages to each.
  it.each(DEMO_HAT_IDS)("opens every Settings page for the %s hat", (hat) => {
    for (const page of ["/m/settings", ...SETTINGS_PAGES.map((item) => item.path).filter((path) => !DEMO_UNVISITED_WORKSPACE_PAGES.some((page) => page.path === path))]) {
      expect(DEMO_DESTINATIONS[hat]).toContain(page);
    }
  });
});
