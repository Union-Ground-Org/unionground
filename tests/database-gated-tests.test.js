// @vitest-environment node
// #15477: CI reported the database cases of six files as skipped and never ran
// them, because only a -db file name was looked for. This file stays fast and
// static so that scripts/merge-group-root-tests.mjs (SWEEPS) can run it on
// every pull request that touches a test, the change that can add such a file.
import { describe, expect, it } from "vitest";
import { databaseGates, repositoryTestFiles, undeclaredDatabaseTests } from "../scripts/lib/database-gated-tests.mjs";

const IMPORTS = 'import { describe, expect, it, test } from "vitest";\n';
const gatesOf = (source, others = {}) => {
  const texts = { "tests/new-feature.test.jsx": IMPORTS + source, ...others };
  return databaseGates("tests/new-feature.test.jsx", (path) => texts[path] ?? null);
};

describe("test files whose cases wait for a database", () => {
  it("are all planned for CI or declared with the command that runs them", () => {
    expect(undeclaredDatabaseTests()).toEqual([]);
  });

  it("are looked for in every test file of the repository but the phone app's and the browser journeys'", () => {
    const files = repositoryTestFiles();
    expect(files).toContain("tests/member-case-wizard.test.jsx");
    expect(files).toContain("tests/steward-case-intake.test.jsx");
    expect(files).toContain("scripts/run-required-db-proofs.node-test.mjs");
    expect(files.some((file) => /^(?:apps\/mobile|e2e)\//u.test(file))).toBe(false);
  });

  it.each([
    ["a chosen describe", 'const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;\nlive("x", () => {});', ["SUPABASE_DB_URL"]],
    ["a chosen describe in parentheses", '(process.env["SUPABASE_DB_URL"] ? describe : describe.skip)("x", () => {});', ["SUPABASE_DB_URL"]],
    ["skipIf through a constant", 'const runLive = Boolean(process.env.SUPABASE_DB_URL);\ndescribe.skipIf(!runLive)("x", () => {});', ["SUPABASE_DB_URL"]],
    ["runIf through a function", 'function ready() { return process.env.OTHER_TEST_DATABASE_URL; }\nit.runIf(ready())("x", () => {});', ["OTHER_TEST_DATABASE_URL"]],
    ["a skip option", 'const { SUPABASE_DB_URL: url } = process.env;\ntest("x", { skip: !url }, () => {});', ["SUPABASE_DB_URL"]],
    ["a name kept in a constant", 'const NAME = "SUPABASE_DB_URL";\nconst live = process.env[NAME] ? it : it.skip;\nlive("x", () => {});', ["SUPABASE_DB_URL"]],
    ["an environment kept in a constant", 'const env = process.env;\nconst live = env.SUPABASE_DB_URL ? it : it.skip;\nlive("x", () => {});', ["SUPABASE_DB_URL"]],
    ["cases registered under a condition", 'if (process.env.SUPABASE_DB_URL) { describe("x", () => {}); }', ["SUPABASE_DB_URL"]],
    ["cases registered after &&", 'process.env.SUPABASE_DB_URL && describe("x", () => {});', ["SUPABASE_DB_URL"]],
    ["a case that returns before it asserts", 'it("x", async () => { if (!process.env.SUPABASE_DB_URL) return; expect(1).toBe(1); });', ["SUPABASE_DB_URL"]],
    ["a case that skips itself", 'it("x", (context) => { if (!process.env.SUPABASE_DB_URL) context.skip(); });', ["SUPABASE_DB_URL"]],
    ["the proof switch without an address", 'const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? it : it.skip;\nlive("x", () => {});', ["REQUIRE_DB_REPAIR_PROOFS"]],
    ["another switch in front of an address", 'const live = process.env.RUN_LIVE_PROOF === "1" ? it : it.skip;\nlive("x", () => connect(process.env.SUPABASE_DB_URL));', ["RUN_LIVE_PROOF"]],
  ])("counts %s", (_shape, source, gates) => {
    expect(gatesOf(source)).toEqual(gates);
  });

  it("counts a gate or an address kept in a helper under tests/", () => {
    expect(gatesOf('import { live } from "./helpers/live.js";\nlive("x", () => {});', {
      "tests/helpers/live.js": 'import { describe } from "vitest";\nexport const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;',
    })).toEqual(["SUPABASE_DB_URL"]);
    expect(gatesOf('import { connect } from "./helpers/connect";\nconst live = process.env.RUN_LIVE_PROOF ? it : it.skip;\nlive("x", connect);', {
      "tests/helpers/connect.mjs": "export const connect = () => open(process.env.SUPABASE_DB_URL);",
    })).toEqual(["RUN_LIVE_PROOF"]);
  });

  it.each([
    ["an address with no skip", 'it("x", () => { expect(process.env.SUPABASE_DB_URL).toBeUndefined(); });'],
    ["a skip that needs no database", 'it.runIf(process.env.CI)("x", () => {});\nconst url = "DB_URL";'],
    ["a database the case starts itself", 'const serverBin = findServer();\ndescribe.skipIf(!serverBin)("x", () => { run({ SUPABASE_DB_URL: "local" }); });'],
    ["a helper that returns early for its own reasons", 'function target(url) { if (!process.env.SUPABASE_DB_URL) return url; return null; }\nit("x", () => { target("a"); });'],
    ["the words in a string", 'it("x", () => { expect("process.env.SUPABASE_DB_URL ? describe : describe.skip").toBeTruthy(); });'],
  ])("leaves out %s", (_shape, source) => {
    expect(gatesOf(source)).toEqual([]);
  });

  it("names a test file it cannot read instead of passing it", () => {
    expect(() => gatesOf("const DB_URL = ;")).toThrow(/tests\/new-feature\.test\.jsx cannot be read/u);
  });
});
