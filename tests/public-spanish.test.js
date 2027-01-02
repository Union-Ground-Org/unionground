// @vitest-environment node
// BUG-UG-SPANISH-PUBLIC-PAGES-LOAD-ALL-SPANISH-TEXT-20261224 (#16146):
// a production build gives the signed-out pages the Spanish they can name and
// leaves the member app's words in the whole catalogue
// (scripts/lib/public-spanish.mjs).
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  publicSpanishCode,
  publicSpanishPlan,
  publicSpanishPlugin,
  wholeSpanishPart,
} from "../scripts/lib/public-spanish.mjs";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
let plan;
beforeAll(async () => { plan = await publicSpanishPlan(); });
const has = (key) => Object.hasOwn(plan.table, key);

describe("the Spanish the public pages load", () => {
  it("carries the pages' words unchanged, the ones built from data included", () => {
    for (const [key, value] of Object.entries(plan.table)) expect(value, key).toBe(catalogue.es[key]);
    // Privacy, Terms and the full documents take their keys from the instrument source.
    for (const key of Object.keys(catalogue.es).filter((name) => /^legal\.(?:instrument|privacy|terms|changelog|retention|aiDisclosure)\./.test(name))) expect(has(key), key).toBe(true);
    for (const key of Object.keys(catalogue.es).filter((name) => /^(?:telemetry|reset|inviteAccept)\./.test(name))) expect(has(key), key).toBe(true);
    expect(has("app.loading")).toBe(true);
  });

  // The whole table is about 420 kB compressed; this part was 85 kB on December 24, 2026.
  it("leaves the member app's words out", () => {
    const size = (table) => Object.entries(table).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    expect(size(plan.table)).toBeLessThan(size(catalogue.es) / 4);
    for (const start of ["pageExplainer.", "guideEngine.", "caseMacros."]) {
      expect(Object.keys(catalogue.es).some((key) => key.startsWith(start)), start).toBe(true);
      expect(Object.keys(plan.table).filter((key) => key.startsWith(start)), start).toEqual([]);
    }
  });

  it("is part of the build, and the dev server and the tests keep the whole table", async () => {
    expect(await readFile("vite.config.mjs", "utf8")).toContain("publicSpanishPlugin(),");
    const plugin = publicSpanishPlugin();
    for (const command of ["serve", "build"]) {
      plugin.configResolved({ command });
      expect(await plugin.transform("", resolve("src/lib/i18n/esPublic.js"))).toBeNull();
    }
  });

  it("stops the build when the whole language's file has a shape it cannot part", () => {
    expect(() => wholeSpanishPart({ code: "export const other = {};", tree: { body: [] }, isWhole: true, plan, lists: new Map() })).toThrow("new shape");
  });

  it("keeps string and array namespace bindings intact instead of spreading them into objects", () => {
    const code = publicSpanishCode({
      table: { "a.b": "uno" },
      namespaces: { label: "Explora la demostración", items: ["uno", "dos"], table: { "a.b": "uno" } },
      map: {},
    });
    expect(code).toContain('label: typeof loaded.label === "string" ? loaded.label : label');
    expect(code).toContain("items: Array.isArray(loaded.items) ? loaded.items : items");
    expect(code).toContain("table: { ...table, ...loaded.table }");
    expect(code).not.toContain("{ ...label");
    expect(code).not.toContain("{ ...items");
  });
});
