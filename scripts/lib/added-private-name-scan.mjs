// Fails when a line a change adds names something on the repository's own deny
// lists (config/sample-backend.json, read through sibling-deny-list.mjs):
// another product's project, address or identifier. The lists hold digests, and
// a finding gives the file, the line and the kind, never the name.
//
// Only added lines are read, so a line that was already there is not this
// change's to answer for. The comparison base's copy of a file is read only
// when it is held here: a blob-filtered checkout has no token to fetch it, and
// then the whole changed file is read instead.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { forbiddenAppHostsIn, forbiddenIdentityTokensIn, forbiddenSupabaseRefsIn } from "./sibling-deny-list.mjs";
import { MAY_LIST_ADDRESSES } from "./internal-reference-scan.mjs";

const KINDS = [
  ["another product's database project", forbiddenSupabaseRefsIn],
  ["another product's address", forbiddenAppHostsIn],
  ["a private identifier", forbiddenIdentityTokensIn],
];
// The made-up stand-ins at the end of each deny list. Migrations and tests use
// them to prove a refusal without naming anything real.
const STAND_INS = new Set(["productionprojectref", "sampledemoprojectref", "sibling-product.example", "sibling-saas.example", "denied-fixture-token"]);
const NOT_TEXT = /\.(?:png|jpe?g|webp|gif|ico|pdf|woff2?|ttf|otf|mp4|mp3|zip|gz|keystore|jar|docx|xlsx)$/iu;

const kindsIn = (text, path) => KINDS
  .filter(([kind]) => kind !== "another product's address" || !MAY_LIST_ADDRESSES.has(path))
  .filter(([, find]) => find(text).some((name) => !STAND_INS.has(name)))
  .map(([kind]) => kind);

/** The lines of `after` that `before` does not have, each with its number. */
export function addedLines(after, before = "") {
  const had = new Map();
  for (const line of before.split("\n")) had.set(line, (had.get(line) ?? 0) + 1);
  return after.split("\n").flatMap((text, index) => {
    const left = had.get(text) ?? 0;
    if (left > 0) { had.set(text, left - 1); return []; }
    return text.trim() ? [{ line: index + 1, text }] : [];
  });
}

/** What the added lines of one file name: `{ line, kind }`, never the name. */
export function privateNamesAdded(path, after, before = "") {
  const lines = addedLines(after, before);
  // One pass over all of them; line by line only for a file that has a finding.
  if (kindsIn(lines.map((each) => each.text).join("\n"), path).length === 0) return [];
  return lines.flatMap(({ line, text }) => kindsIn(text, path).map((kind) => ({ line, kind })));
}

/** The base's text of each path it has and that is held here, read in one call. */
function heldCopies(git, base, paths) {
  const copies = new Map();
  // A path with a line break cannot be asked for by line; its file is read whole.
  const asked = paths.filter((path) => !path.includes("\n"));
  if (asked.length === 0) return copies;
  const out = git(["cat-file", "--batch"], { input: asked.map((path) => `${base}:${path}\n`).join("") });
  let at = 0;
  for (const path of asked) {
    const end = out.indexOf(10, at);
    if (end < 0) break;
    const size = / blob (\d+)$/u.exec(out.subarray(at, end).toString("utf8"))?.[1];
    at = end + 1;
    if (size === undefined) continue; // "missing": a new file, or a copy not held here
    copies.set(path, out.subarray(at, at + Number(size)).toString("utf8"));
    at += Number(size) + 1;
  }
  return copies;
}

/**
 * @param {string} root
 * @param {string} base the commit this change is compared with
 * @param {(message: string) => void} fail
 * @returns {number} how many changed files were read
 */
export function checkAddedPrivateNames(root, base, fail) {
  const git = (args, options = {}) => execFileSync("git", ["-C", root, ...args], {
    maxBuffer: 1024 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, GIT_NO_LAZY_FETCH: "1" }, ...options,
  });
  let changed;
  try {
    // -M100% compares object names only, so it needs no file content.
    changed = git(["diff", "-M100%", "--name-only", "--diff-filter=AM", "-z", base, "--"]).toString("utf8").split("\0").filter((path) => path && !NOT_TEXT.test(path));
  } catch (error) {
    fail(`private name scan: cannot list the files changed since ${base} (${String(error.stderr || error.message).trim().split("\n")[0]})`);
    return 0;
  }
  const before = heldCopies(git, base, changed);
  let read = 0;
  for (const path of changed) {
    let after;
    try {
      after = readFileSync(join(root, path), "utf8");
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") continue; // the added-file policy reports a listed file that is not there
      throw error;
    }
    if (after.slice(0, 8000).includes("\0")) continue;
    read += 1;
    for (const { line, kind } of privateNamesAdded(path, after, before.get(path))) {
      fail(`${path}:${line}: adds ${kind}; use an example name instead (scripts/lib/added-private-name-scan.mjs)`);
    }
  }
  return read;
}
