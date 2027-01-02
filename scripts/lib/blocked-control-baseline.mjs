// #9485. Compare the tracked source with the baseline, then compare the
// baseline with Main. A copy can only inherit an allowance via a Git rename
// of the same file, never from spare counts in another file or surface.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONTRACT_PATH, SURFACES, git, scanBlockedControls } from "./blocked-control-scan.mjs";

export const BASELINE_PATH = "config/blocked-control-baseline.json";
const WRITE = "node scripts/lib/blocked-control-baseline.mjs --write";

export function baselineOf(places) {
  return Object.fromEntries(Object.entries(places).sort().map(([path, found]) => {
    const counts = Object.create(null);
    for (const { fingerprint } of found) counts[fingerprint] = (counts[fingerprint] ?? 0) + 1;
    return [path, Object.fromEntries(Object.entries(counts).sort())];
  }));
}

function parseBaseline(text) {
  const map = JSON.parse(text);
  const valid = value => value && typeof value === "object" && !Array.isArray(value);
  if (!valid(map) || !Object.entries(map).every(([path, counts]) => (
    SURFACES.some(tree => path.startsWith(tree)) && valid(counts) && Object.keys(counts).length
    && Object.entries(counts).every(([id, count]) => /^[0-9a-f]{64}$/u.test(id) && Number.isSafeInteger(count) && count > 0)
  ))) throw new Error(`Invalid ${BASELINE_PATH}`);
  return map;
}

export const readBaseline = root => parseBaseline(readFileSync(join(root, BASELINE_PATH), "utf8"));

export function mainBaseline(root, env = process.env) {
  const configured = env.WORKLIST_BASE_REF || env.CI_BASE_SHA;
  const ref = configured || "origin/main";
  let base;
  try {
    base = git(root, ["merge-base", "HEAD", ref], env).trim();
  } catch (error) {
    if (configured) throw new Error(`Cannot resolve the blocked-control comparison base ${ref}`, { cause: error });
    return undefined; // swallow-ok: local exports without main still check the committed baseline
  }
  if (!git(root, ["ls-tree", base, "--", BASELINE_PATH], env).trim()) return null;
  const location = `${base}:${BASELINE_PATH}`;
  let text;
  try {
    text = git(root, ["cat-file", "blob", location], env);
  } catch (error) {
    throw new Error(`Cannot read the blocked-control comparison baseline at ${location}. Materialize the base blob and retry.`, { cause: error });
  }
  const entries = parseBaseline(text);
  const moves = git(root, ["diff", "--name-status", "--find-renames=100%", "--diff-filter=R", "-z", base, "--", ...SURFACES], env)
    .split("\0").filter(Boolean);
  for (let i = 0; i < moves.length; i += 3) {
    const [, from, to] = moves.slice(i, i + 3);
    // A move between web and phone may change how the control works.
    if (Object.hasOwn(entries, from) && SURFACES.some(tree => from.startsWith(tree) && to.startsWith(tree))) {
      entries[to] = entries[from];
      delete entries[from];
    }
  }
  return entries;
}

export function baselineGrowth(before, candidate) {
  if (!before) return [];
  return Object.entries(candidate).flatMap(([path, controls]) => (
    Object.entries(controls).filter(([id, count]) => count > (before[path]?.[id] ?? 0))
      .map(([id]) => `${path}: ${BASELINE_PATH} adds an allowance absent from Main or increases its count (${id.slice(0, 12)}).`)
  ));
}

export function feedbackFindings(places, baseline) {
  const live = baselineOf(places);
  const additions = Object.entries(places).flatMap(([path, found]) => {
    const seen = new Map();
    return found.flatMap(({ line, tag, gate, fingerprint }) => {
      const count = (seen.get(fingerprint) ?? 0) + 1;
      seen.set(fingerprint, count);
      if (count <= (baseline[path]?.[fingerprint] ?? 0)) return [];
      return [`${path}:${line} <${tag}> disabled={${gate}} needs an explanation. See ${CONTRACT_PATH} rule (a).`];
    });
  });
  const stale = Object.entries(baseline).filter(([path, controls]) => (
    Object.entries(controls).some(([id, count]) => count > (live[path]?.[id] ?? 0))
  )).map(([path]) => `${path}: lower the baseline after fixing or removing a control. Run ${WRITE}.`);
  return [...additions, ...stale];
}

// pull-request CI skips the root test that holds this
// guard (tests/blocked-control-scan.test.js), so a change to a control with
// disabled= could pass its pull request and turn Main red (#12102). Every lane
// runs node scripts/verify-repository-conventions.mjs before a push, so the
// conventions check runs the same comparison. scan and baseline are injectable
// for tests.
export function checkBlockedControls(root, fail, { scan = scanBlockedControls, baseline = readBaseline } = {}) {
  let findings;
  try {
    findings = feedbackFindings(scan(root), baseline(root));
  } catch (error) {
    fail(`blocked-control scan: ${String(error.message).trim().split("\n")[0]}`);
    return;
  }
  for (const message of findings) fail(`blocked-control scan: ${message}`);
}

export function writeBaseline(root, places = scanBlockedControls(root), env = process.env) {
  const candidate = baselineOf(places);
  const before = mainBaseline(root, env);
  const file = join(root, BASELINE_PATH);
  const violations = baselineGrowth(before === undefined && existsSync(file) ? readBaseline(root) : before, candidate);
  if (violations.length) throw new Error(violations.join("\n"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(candidate, null, 2)}\n`);
  return Object.values(places).reduce((count, found) => count + found.length, 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "--write") {
  try { console.log(`Wrote ${writeBaseline(process.cwd())} allowances to ${BASELINE_PATH}.`); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
