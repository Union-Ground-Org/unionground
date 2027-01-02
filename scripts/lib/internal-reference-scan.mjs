// Fails when a tracked file cites something only the people who wrote it could
// open or recognize: a decision note, a work thread, a folder on someone's own
// machine, who reviewed a change, which option was picked, or a real workplace
// in a made-up example. A comment says WHY the code is as it is; the reader of
// a public repository can use the reason, never the citation. Record and pull
// request numbers (#1234, ledger 1234) stay allowed; the name of a record in a
// tracker the reader cannot open does not.
//
// The patterns describe the SHAPE of a citation. Where only the word itself
// gives it away, WORD_DIGESTS keeps its digest (scripts/lib/denied-identity.mjs),
// so this file never spells it. To add one:
//   node scripts/lib/denied-identity.mjs <word>
//
// Not read: supabase/ (an applied migration never changes), legal texts, and the
// public reference data in data/reference and the catalog files, whose real
// offices and addresses are the point.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { denyDigest } from "./denied-identity.mjs";

const SKIPPED = /^(?:supabase\/|data\/reference\/|config\/(?:catalog-|legal-catalogue-pins\/)|.*package-lock\.json$)|\.(?:png|jpe?g|webp|gif|ico|pdf|woff2?|ttf|otf|mp4|mp3|zip|gz|keystore|jar|docx|xlsx)$/u;

// Each of these files checks that a word never reaches a person, so it has to
// write the word down.
const MAY_NAME_THE_WORD = new Set(["tests/member-find-my-steward.test.jsx", "tests/workload-standards.test.jsx"]);
// These two list the official service's own registered addresses.
export const MAY_LIST_ADDRESSES = new Set(["config/official-domains.json", "tests/operator-disclosure.test.jsx"]);

const MONTH = "(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.? \\d";
const DECIDED = "(?:pick|picked|ruling|ruled|decision|decided|direction|directive|chose|choice|wants|asked)";
const REVIEWER = "(?:Codex|Opus|Sonnet|Fable|Astra|Grok|Kimi|Greptile|Gemini|Sol)";

/** In any line of any file. */
const ANYWHERE = [
  ["a decision note", /\bOWNER-DECISION-20\d|\bOD[ -]?20\d{6}\b/u],
  ["a work thread", /\bcontroller-\d{6,}|\bMAIN ?\d{3,}\b|\b[Ll]anes? C\d{2,}\b|\bC\d{3,4}(?:'s\b|-[A-Z]+\.md\b| (?:lane|review|slice|plan|triage)\b)/u],
  ["a folder on someone's own machine", /\/mnt\/[A-Z][\w-]+\/|\/run\/media\/|\b(?:agent-scratc[h]|t3code-[a-z]+)\b/u],
  ["a review round", /\br\d{1,2}[osgcfp]\d{1,2}\b/u],
];
/** In a comment only: in code and in a sentence the same words can be ordinary. */
const IN_COMMENTS = [
  ["a record in a private tracker", /\b[A-Z0-9]{2,8}(?:-[A-Z0-9]+)*-UNIONGROUN[D]-[A-Z0-9]/u],
  ["who decided it", new RegExp(`\\b[Oo]wner(?:'s)?,? (?:${DECIDED}\\b|${MONTH}|20\\d\\d-\\d\\d)|\\bpage \\d+,? item \\d+|\\b[Pp]icks? \\d+[A-Za-z]?\\b`, "u")],
  ["who reviewed it", new RegExp(`\\b${REVIEWER}(?:'s)? (?:P[0-3]|review|reviewer|finding|round|final|gate|holds?|read|re-read)|\\bP[0-3](?:-\\d)?\\b|\\bgate (?:round|final|r)\\s?\\d|\\badversarial review|\\b[Cc]ouncil (?:round|review|pass|score)`, "u")],
];
const COMMENT = /(?:^\s*(?:\/\/|\/?\*|#|--|<!--|\{\/\*)|(?:^|[\s;{}),])(?:\/\/|\/\*)\s)(?<said>.*)$/u;

// Words by digest: the earlier product and its organization, a real office's
// initials and town, and the office's name.
const WORD_DIGESTS = new Set([
  "2392c59ccfe6bca342d1af8263921038de06aef6d2fca9a81d488d3c61942e92",
  "015e968e2a39c8b522cfa0ba9fe69a619d1de196304e09f8c97d98c3bca82e9d",
  "b90ce57f25a7b7d7cfc195d2a41b9b73baa7ae36d83043c4c9ff93eaeff3b313",
  "7409284c2ec6aa04e97173c9967b1c83ca4706e3303d89d3c6180ae67d9a5f19",
  "e648ad808130203e679ea064102c1e7e111a90e81cc8a32298e4408f1125b072",
]);
const WORD = /(?<![A-Za-z0-9])(?:[A-Z]{3}|[A-Za-z]{9}|[A-Za-z]{13}|\d{3}[A-Za-z]{3}|[A-Z][a-z]{9} [A-Z][a-z]{12})(?![A-Za-z0-9])/gu;
const digested = new Map();
function wordIsDenied(word, digests) {
  const key = word.toLowerCase();
  if (!digested.has(key)) digested.set(key, denyDigest(key));
  return digests.has(digested.get(key));
}

// This product's own addresses and the reserved example names. Any other
// ending belongs to someone else's service.
const ADDRESS = /(?<![a-z0-9])(?<lead>[a-z]*)unionground\.(?<end>[a-z]{2,})(?![a-z0-9])/giu;
const HOST_ENDINGS = new Set(["net", "com", "io", "co", "us", "info", "dev"]);

/**
 * @param {string} text
 * @param {{ words?: ReadonlySet<string>, mayNameTheWord?: boolean, mayListAddresses?: boolean }} [options]
 * @returns {{ line: number, what: string }[]} what each line cites, never the words themselves
 */
export function internalReferencesIn(text, { words = WORD_DIGESTS, mayNameTheWord = false, mayListAddresses = false } = {}) {
  const found = [];
  String(text).split("\n").forEach((line, index) => {
    const add = (what) => found.push({ line: index + 1, what });
    for (const [what, pattern] of ANYWHERE) if (pattern.test(line)) add(what);
    const said = COMMENT.exec(line)?.groups?.said;
    if (said) for (const [what, pattern] of IN_COMMENTS) if (pattern.test(said)) add(what);
    if (!mayListAddresses) {
      for (const { groups } of line.matchAll(ADDRESS)) {
        if (HOST_ENDINGS.has(groups.end.toLowerCase())) add("another service's address");
      }
    }
    if (!mayNameTheWord) for (const [word] of line.matchAll(WORD)) if (wordIsDenied(word, words)) add("a private name or a real workplace");
  });
  return found;
}

/**
 * @param {string} root
 * @param {(message: string) => void} fail
 * @returns {number} how many files were read
 */
export function checkInternalReferences(root, fail) {
  let paths;
  try {
    paths = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] })
      .split("\0").filter((path) => path && !SKIPPED.test(path));
  } catch (error) {
    fail(`internal reference scan: cannot list tracked files (${String(error.stderr || error.message).trim().split("\n")[0]})`);
    return 0;
  }
  let read = 0;
  for (const path of paths) {
    let text;
    try {
      text = readFileSync(join(root, path), "utf8");
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") continue;
      throw error;
    }
    if (text.slice(0, 8000).includes("\0")) continue;
    read += 1;
    const options = { mayNameTheWord: MAY_NAME_THE_WORD.has(path), mayListAddresses: MAY_LIST_ADDRESSES.has(path) };
    for (const { line, what } of internalReferencesIn(text, options)) {
      fail(`${path}:${line}: cites ${what}; keep the reason, leave out the citation (scripts/lib/internal-reference-scan.mjs)`);
    }
  }
  return read;
}
