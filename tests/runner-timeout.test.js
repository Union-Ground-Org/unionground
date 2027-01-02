// @vitest-environment node
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { expect, it } from "vitest";
import { runnerTimeout, runnerTimeoutMultiplier } from "../scripts/lib/runner-timeout.mjs";
import { mutationTestFiles } from "../scripts/lib/stryker-test-files.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";

  // #12642: the weekly run scores with the tests that import a mutated module,
  // read from tests/ on each run, instead of the whole root suite.
  it("scores nightly mutants with every test that imports a mutated module, and only those", async () => {
    const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const { default: { mutate, testFiles } } = await import("../stryker.config.mjs");
    const direct = scripts["test:mutation:dry"].match(/ --testFiles ([^\s]+)/u)?.[1].split(",") ?? [];

    // 43 importing tests on 2026-12-19; an empty or direct-only list would put
    // the run back on the whole suite or drop most of its killers.
    expect(testFiles.length).toBeGreaterThanOrEqual(40);
    expect(testFiles).toEqual([...testFiles].sort());
    for (const file of direct) expect(testFiles, file).toContain(file);
    for (const file of testFiles) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      expect(mutate.some((target) => source.includes(target.replace(/\.js$/u, ""))), file).toBe(true);
    }
    // A test that only names a mutated path as text (a file list) is not scored with.
    expect(testFiles).not.toContain("tests/ci-worklist-change-classifier.test.js");
    expect(testFiles).not.toContain("tests/legal-release-batching.test.js");
    expect(testFiles).not.toContain("tests/runner-timeout.test.js");
  });

  it("refuses a nightly test list that Stryker would read as no filter, or that is direct-only", () => {
    const mutate = ["src/lib/kanban.js", "src/lib/outbox.js"];
    // Specifiers are built from parts so this file is not an importer itself.
    const lib = (up, name) => `${up}src/lib/${name}`;
    const tree = mkdtempSync(join(tmpdir(), "stryker-test-files-"));
    try {
      mkdirSync(join(tree, "tests", "nested"), { recursive: true });
      expect(() => mutationTestFiles(tree, mutate)).toThrow(/no test under tests\/ imports kanban, outbox/u);
      writeFileSync(join(tree, "tests", "kanban.test.js"), `import { move } from "${lib("../", "kanban.js")}";\n`);
      writeFileSync(join(tree, "tests", "list.test.js"), 'const files = ["src/lib/outbox.js"];\n');
      expect(() => mutationTestFiles(tree, mutate)).toThrow(/imports outbox/u);
      writeFileSync(join(tree, "tests", "nested", "outbox.test.mjs"), `vi.mock("${lib("../../", "outbox")}", () => ({}));\n`);
      expect(() => mutationTestFiles(tree, mutate)).toThrow(/2 importing tests is not above the floor of 4/u);
      for (const name of ["a.spec.jsx", "b.test.ts", "c.test.tsx"]) {
        writeFileSync(join(tree, "tests", "nested", name), `await import("${lib("../../", "kanban")}");\n`);
      }
      writeFileSync(join(tree, "tests", "helper.js"), `import "${lib("../", "kanban.js")}";\n`);
      expect(mutationTestFiles(tree, mutate)).toEqual([
        "tests/kanban.test.js",
        "tests/nested/a.spec.jsx",
        "tests/nested/b.test.ts",
        "tests/nested/c.test.tsx",
        "tests/nested/outbox.test.mjs",
      ]);
    } finally {
      rmSync(tree, { recursive: true, force: true });
    }
  });

// Run 43068498609 (November 11, 2026): GitHub's standard 2-vCPU runner gets
// three times every written budget; every other machine keeps it as written.
it("triples a budget on a GitHub-hosted runner and nowhere else", () => {
  expect(runnerTimeout(60_000, { RUNNER_ENVIRONMENT: "github-hosted" })).toBe(180_000);
  expect(runnerTimeout(60_000, { RUNNER_ENVIRONMENT: "self-hosted" })).toBe(60_000);
  expect(runnerTimeout(60_000, {})).toBe(60_000);
  expect(runnerTimeoutMultiplier({ RUNNER_ENVIRONMENT: "constructor" })).toBe(1);
});

// The budgets that failed on the standard runner go through the helper, so a
// later edit cannot quietly return them to a fixed number.
it("routes the suite timeouts and the coordinator KPI budget through the helper", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const config = read("vite.config.mjs");
  expect(config).toContain("testTimeout: runnerTimeout(process.env.CI ? 30_000 : 10_000)");
  expect(config).toContain("hookTimeout: runnerTimeout(10_000)");
  expect(read("tests/coordinator-kpis-restriction-gate-db.test.js")).toContain("budgetMs: runnerTimeout(4000)");
});

// Run 43131067684 (pull request #84): two more database proofs failed on a
// slow runner, one on a wall-clock bound and one on a fixture's statement
// limit. Every database proof that measures time takes its budget from the
// helper, as in the sibling repository.
it("routes the database proofs' wall-clock and statement budgets through the helper", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const [path, uses] of [
    ["tests/analytics-workspace-case-visibility-db.test.js", ["statementTimeout(60)", "statementTimeout(120)", "runnerTimeoutMultiplier() === 1 ? 180000 : 900000"]],
    ["tests/auth-bookkeeping-lock-scope-db.test.js", ["runnerTimeout(2500)", "runnerTimeout(1400)"]],
    ["tests/coordination-snapshot-latency-db.test.js", ["runnerTimeout(2000)"]],
    ["tests/message-lifecycle-bounded-wait-db.test.js", ["runnerTimeout(1500)"]],
    ["tests/steward-desk-scale-latency-db.test.js", ["loadScaledBudget(client, 4_000"]],
  ]) {
    const source = read(path);
    for (const use of uses) expect(source, `${path}: ${use}`).toContain(use);
  }
});
