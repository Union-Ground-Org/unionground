// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { serializeRuntimeConfig } from "../api/_lib/runtimeConfig.js";
import { DEMO_RUNTIME_CONFIG } from "../scripts/lib/demo-site.mjs";
import { runtimeOperator } from "../src/lib/operator.js";
import { RUNTIME_CONFIG_NAME, runtimeConfigOf } from "../src/lib/runtimeConfigName.js";
import { settingsNeverArrived } from "../src/lib/settingsRetry.js";

const OPERATOR = { name: "Example Operator", contactEmail: "help@example.org" };
// The page runs the settings script before the app; this runs the same text.
const load = (script) => runInThisContext(script);

afterEach(() => { delete globalThis[RUNTIME_CONFIG_NAME]; });

describe("the one name of the site's settings", () => {
  it("is what the server writes and every reader reads", () => {
    expect(settingsNeverArrived(globalThis, true)).toBe(true);
    expect(runtimeOperator()).toBeNull();
    load(serializeRuntimeConfig({ schema: 1, surface: "saas", configured: true, operator: OPERATOR }));
    expect(runtimeConfigOf()).toMatchObject({ surface: "saas", configured: true });
    expect(settingsNeverArrived(globalThis, true)).toBe(false);
    expect(runtimeOperator()).toMatchObject(OPERATOR);
  });

  it("is what the static demo's own answer writes", () => {
    load(DEMO_RUNTIME_CONFIG);
    expect(runtimeConfigOf()).toEqual({ schema: 1, surface: "demo", configured: false });
    expect(settingsNeverArrived(globalThis, true)).toBe(false);
  });

  it("is spelled in one file: the website, the server and the scripts import it", () => {
    const files = execFileSync("git", ["ls-files", "src", "api", "scripts"], { encoding: "utf8" }).split("\n").filter((file) => /\.(?:m?js|jsx)$/.test(file));
    expect(files.length).toBeGreaterThan(500);
    const spelled = files.filter((file) => /\b__[A-Z_]+_RUNTIME_CONFIG__/.test(readFileSync(file, "utf8")));
    expect(spelled).toEqual(["src/lib/runtimeConfigName.js"]);
  });
});
