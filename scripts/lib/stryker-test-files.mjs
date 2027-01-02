import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

// #12642: the weekly mutation run scores mutants with the tests that import a
// mutated module by its path, not every test that reaches it through
// src/App.jsx. Unfiltered, the perTest dry run executed the whole root suite
// (17,974 tests, 30 min 19 s on 2026-12-13) and the run passed its 90-minute
// ceiling before scoring every mutant. The list is read from tests/ on each
// run, so a new test that imports one of these modules joins it.

// Vitest's default include: *.test or *.spec with a js, jsx, ts or tsx
// extension, optionally c- or m- prefixed.
const VITEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.isFile() && VITEST_FILE.test(entry.name) ? [path] : [];
  });
}

function importPattern(modules) {
  // An import, a dynamic import or a vi.mock of the module; a test that only
  // names the path as text (a file list, a classifier fixture) is not one.
  return new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bvi\\.(?:mock|doMock|importActual)\\(\\s*)["'](?:\\.\\.?/)+src/lib/(${modules.join("|")})(?:\\.js)?["']`,
    "gu",
  );
}

/**
 * The tests under `<root>/tests` that import a mutated module, as sorted
 * root-relative paths. Stryker reads an empty `testFiles` as no filter and runs
 * the whole suite again, so a list that is empty, leaves a mutated module with
 * no importing test, or is no longer than two tests per module throws instead.
 */
export function mutationTestFiles(root, mutate) {
  const modules = mutate.map((path) => basename(path, ".js"));
  const pattern = importPattern(modules);
  const reached = new Set();
  const files = walk(join(root, "tests"))
    .filter((path) => {
      const found = [...readFileSync(path, "utf8").matchAll(pattern)];
      for (const match of found) reached.add(match[1]);
      return found.length > 0;
    })
    .map((path) => relative(root, path).split(sep).join("/"))
    .sort();
  const unreached = modules.filter((name) => !reached.has(name));
  if (unreached.length > 0) {
    throw new Error(`Stryker testFiles: no test under tests/ imports ${unreached.join(", ")}; refusing to fall back to the whole suite.`);
  }
  const floor = 2 * mutate.length;
  if (files.length <= floor) {
    throw new Error(`Stryker testFiles: ${files.length} importing tests is not above the floor of ${floor}; refusing a list this short.`);
  }
  return files;
}
