// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { baselineHistoryFailures, readBaselineHistory } from "../scripts/type-coverage-history.mjs";
import { loadCoveragePins, appendCoveragePin } from "../scripts/lib/type-coverage-pins.mjs";

const baseline = {
  schema: 1, minimum_coverage_percent: 98, new_file_minimum_percent: 95,
  maximum_suppressions: { tsNoCheck: 0, tsIgnore: 1, tsExpectError: 2, explicitAny: 3, asAny: 4, doubleAssertion: 5 },
  files: { "src/old.ts": 100 },
};
const roots = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function repository() {
  const root = mkdtempSync(join(tmpdir(), "coverage-history-"));
  roots.push(root);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Coverage test");
  git("config", "user.email", "coverage@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  git("add", "."); git("commit", "-m", "bootstrap");
  const bootstrap = git("rev-parse", "HEAD");
  const save = (value) => {
    mkdirSync(join(root, "apps/mobile"), { recursive: true });
    writeFileSync(join(root, "apps/mobile/type-coverage-baseline.json"), JSON.stringify(value));
    git("add", "."); git("commit", "-m", "baseline");
    return git("rev-parse", "HEAD");
  };
  return { root, git, bootstrap, save };
}

describe("coverage receipt change scope (ledger 1449)", () => {
  function fixture() {
    const r = repository();
    const previous = { ...baseline, files: Object.fromEntries(["committed", "staged", "working", "old", "untouched"].map(name => [`src/${name}.ts`, 90])) };
    const src = join(r.root, "apps/mobile/src");
    mkdirSync(src, { recursive: true });
    for (const name of ["committed", "staged", "working", "old", "untouched"]) writeFileSync(join(src, `${name}.ts`), "export const value: string = 'base';\n");
    const base = r.save(previous);
    r.git("update-ref", "refs/remotes/origin/main", base);
    const path = join(r.root, "apps/mobile/type-coverage-baseline.json");
    const append = (next, target = path, cwd = r.root) => execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { appendCoveragePin } from ${JSON.stringify(new URL("../scripts/lib/type-coverage-pins.mjs", import.meta.url).href)};
      appendCoveragePin(${JSON.stringify(target)}, ${JSON.stringify(previous)}, ${JSON.stringify(next)});
    `], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ...r, previous, src, path, append };
  }

  it("pins committed, staged, working, renamed and untracked source changes without pinning an untouched floor", () => {
    const r = fixture();
    writeFileSync(join(r.src, "committed.ts"), "export const value: string = 'committed';\n");
    r.git("add", "."); r.git("commit", "-m", "change one maintained file");
    writeFileSync(join(r.src, "staged.ts"), "export const value: string = 'staged';\n"); r.git("add", "apps/mobile/src/staged.ts");
    writeFileSync(join(r.src, "working.ts"), "export const value: string = 'working';\n");
    writeFileSync(join(r.src, "untracked.ts"), "export const value: string = 'new';\n");
    r.git("mv", "apps/mobile/src/old.ts", "apps/mobile/src/renamed.ts");
    // A root source with the same name must not count as a mobile edit.
    mkdirSync(join(r.root, "src")); writeFileSync(join(r.root, "src/untouched.ts"), "export const unrelated = true;\n");
    const next = { ...r.previous, files: Object.fromEntries([...Object.keys(r.previous.files), "src/untracked.ts", "src/renamed.ts"].map(path => [path, 99])) };
    r.append(next);
    expect(loadCoveragePins(r.path).files).toEqual({
      "src/committed.ts": 99, "src/staged.ts": 99, "src/working.ts": 99,
      "src/old.ts": 90, "src/renamed.ts": 99, "src/untracked.ts": 99, "src/untouched.ts": 90,
    });
  });

  it("writes no receipt when only untouched measurements improved", () => {
    const r = fixture();
    r.append({ ...r.previous, files: { ...r.previous.files, "src/untouched.ts": 100 } });
    expect(existsSync(join(r.root, "apps/mobile/type-coverage-ratchets"))).toBe(false);
  });

  it("uses the invoking checkout when the baseline lives outside it", () => {
    const r = fixture();
    const outside = mkdtempSync(join(tmpdir(), "coverage-alternate-")); roots.push(outside);
    const target = join(outside, "baseline.json"); writeFileSync(target, JSON.stringify(r.previous));
    writeFileSync(join(r.src, "working.ts"), "export const value: string = 'working';\n");
    const next = { ...r.previous, files: { ...r.previous.files, "src/working.ts": 99, "src/untouched.ts": 100 } };
    r.append(next, target, join(r.root, "apps/mobile"));
    expect(loadCoveragePins(target).files).toEqual({ ...r.previous.files, "src/working.ts": 99 });
  });

  it("retains aggregate and suppression ratchets without pinning unrelated file floors", () => {
    const r = fixture();
    const next = { ...r.previous, minimum_coverage_percent: 99,
      maximum_suppressions: { ...r.previous.maximum_suppressions, tsIgnore: 0 },
      files: { ...r.previous.files, "src/untouched.ts": 100 } };
    r.append(next);
    expect(loadCoveragePins(r.path)).toEqual({ ...next, files: r.previous.files });
  });

  it("refuses to guess the change scope without a Main comparison ref", () => {
    const r = fixture(); r.git("update-ref", "-d", "refs/remotes/origin/main");
    expect(() => r.append({ ...r.previous, files: { ...r.previous.files, "src/untouched.ts": 100 } })).toThrow(/change scope/);
    expect(existsSync(join(r.root, "apps/mobile/type-coverage-ratchets"))).toBe(false);
  });
});

// Historical-policy fixtures explicitly supply the receipt's source set;
// the scope regressions above exercise the default with a real checkout.
function appendHistoricalPin(path, previous, next) {
  appendCoveragePin(path, previous, next, Object.keys(next.files));
}

describe("historical mobile coverage floors", () => {
  it.each([
    ["deleted entry", { files: {} }],
    ["deleted and re-added at 95", { files: { "src/old.ts": 95 } }],
    ["lower aggregate", { minimum_coverage_percent: 97 }],
    ["lower new-file floor", { new_file_minimum_percent: 90 }],
    ["higher suppression ceiling", { maximum_suppressions: { ...baseline.maximum_suppressions, tsIgnore: 2 } }],
    ["new low-coverage file pre-recorded", { files: { ...baseline.files, "src/new.ts": 90 } }],
  ])("rejects %s even if the candidate measurement passes", (_label, patch) => {
    expect(baselineHistoryFailures({ ...baseline, ...patch }, [baseline]).length).toBeGreaterThan(0);
  });
  it("accepts new files and tighter floors while preserving retired path floors", () => {
    expect(baselineHistoryFailures({ ...baseline, minimum_coverage_percent: 99, files: { ...baseline.files, "src/new.ts": 96 } }, [baseline])).toEqual([]);
  });
  it("reads committed local HEAD even when the working baseline was edited", () => {
    const r = repository(); r.save(baseline);
    writeFileSync(join(r.root, "apps/mobile/type-coverage-baseline.json"), JSON.stringify({ ...baseline, files: {} }));
    expect(readBaselineHistory({ repositoryRoot: r.root, env: {} })).toEqual([baseline]);
  });
  it("also reads the exact local main merge base after committing a lower floor", () => {
    const r = repository(); const base = r.save(baseline);
    r.git("update-ref", "refs/remotes/origin/main", base);
    r.save({ ...baseline, files: { "src/old.ts": 95 } });
    expect(readBaselineHistory({ repositoryRoot: r.root, env: {} })).toContainEqual(baseline);
  });
  it.each(["pull_request", "push", "merge_group"])("binds %s to the event base and actual checkout", (eventName) => {
    const r = repository(); const base = r.save(baseline);
    const head = r.save({ ...baseline, files: { "src/old.ts": 95 } });
    const event = eventName === "pull_request" ? { pull_request: { base: { sha: base }, head: { sha: head } } }
      : eventName === "push" ? { before: base, after: head, forced: false }
        : { merge_group: { base_sha: base, head_sha: head } };
    const eventPath = join(r.root, "event.json"); writeFileSync(eventPath, JSON.stringify(event));
    const env = { GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath, CI_BASE_SHA: base, CI_HEAD_SHA: head, GITHUB_SHA: head };
    expect(readBaselineHistory({ repositoryRoot: r.root, env })).toEqual([baseline]);
    expect(() => readBaselineHistory({ repositoryRoot: r.root, env: { ...env, CI_BASE_SHA: r.bootstrap } })).toThrow(/coordinates/);
    r.git("checkout", "--detach", base);
    expect(() => readBaselineHistory({ repositoryRoot: r.root, env })).toThrow(/checkout/);
  });
  it("allows an initial baseline only when an existing exact base tree proves absence", () => {
    const r = repository();
    expect(readBaselineHistory({ repositoryRoot: r.root, env: {} })).toEqual([]);
    expect(() => readBaselineHistory({ repositoryRoot: r.root, env: { GITHUB_ACTIONS: "true" } })).toThrow(/event/);
  });
  it("rejects missing base objects and malformed historical baselines", () => {
    const r = repository(); const head = r.save(baseline);
    const base = "1".repeat(40);
    const eventPath = join(r.root, "event.json");
    writeFileSync(eventPath, JSON.stringify({ before: base, after: head }));
    expect(() => readBaselineHistory({ repositoryRoot: r.root, env: { GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: eventPath, GITHUB_SHA: head } })).toThrow(/Git history/);
    r.save({ files: {} });
    expect(() => readBaselineHistory({ repositoryRoot: r.root, env: {} })).toThrow(/historical baseline/);
  });
});
