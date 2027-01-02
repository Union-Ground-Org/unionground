// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { denyDigest } from "../scripts/lib/denied-identity.mjs";
import { checkInternalReferences, internalReferencesIn } from "../scripts/lib/internal-reference-scan.mjs";

// Each example is put together here, so this file cites nothing itself.
const made = (...parts) => parts.join("");
const what = (text, options) => internalReferencesIn(text, options).map((each) => each.what);

describe("a citation only its writers could open", () => {
  it.each([
    ["a decision note", made("// Shown once (OWNER-", "DECISION-20300101-0900).")],
    ["a decision note", made("const why = 'O", "D 20300101-0900';")],
    ["a work thread", made("// MA", "IN123 asked for this.")],
    ["a work thread", made("// Split from lane", " C123.")],
    ["a work thread", made("// The C", "123 review found it.")],
    ["a folder on someone's own machine", made("read('/mnt/", "Disk1/work/file.json')")],
    ["a review round", made("// Kept until the answer lands (r", "2s1).")],
    ["who decided it", made("{/* pa", "ge 5 item 3: two columns */}")],
    ["who decided it", made("/* The own", "er's ruling of a day in May */")],
    ["who decided it", made("  save(); // (own", "er, Dec 7)")],
    ["who decided it", made("{/* page 5", " item 3: two columns */}")],
    ["who reviewed it", made("// Co", "dex finding: the list was empty.")],
    ["who reviewed it", made("// P", "2 on #123: the list was empty.")],
    ["who reviewed it", made(" * An adver", "sarial review found it.")],
    ["another service's address", made("const site = 'https://demo", "unionground.", "net/m';")],
  ])("finds %s", (kind, line) => {
    expect(what(line)).toContain(kind);
  });

  it("names the line and the kind, never the words", () => {
    const found = internalReferencesIn(made("const a = 1;\n// lane", " C123\n"));
    expect(found).toEqual([{ line: 2, what: "a work thread" }]);
  });

  it("finds a listed word by its digest, in the shapes a name takes", () => {
    const words = new Set([denyDigest("qxz"), denyDigest("millbrook"), denyDigest("recreation communication")]);
    for (const line of ["name: 'Harbor QXZ'", "// Millbrook office", "name: 'Recreation Communication Services'"]) {
      expect(what(line, { words }), line).toEqual(["a private name or a real workplace"]);
      expect(what(line, { words, mayNameTheWord: true }), line).toEqual([]);
    }
    expect(what("id: 'harbor-qxz', color: 'qxzabc'", { words })).toEqual([]);
  });

  it("leaves alone what a reader can use, and ordinary sentences", () => {
    for (const line of [
      "// #1234, ledger 1234 and BUG-UG-SOMETHING-20260101: the list stayed empty.",
      "// Only the organization's owner can close it; the reviewer sees the reason.",
      "// Gate the button until the read ends. The final answer wins.",
      "const message = 'Samples need a separate owner decision.';",
      "const priority = 'P1';",
      "const color = '#c300a1', path = 'M8,2C160,4';",
      "// Based on Union Ground (https://unionground.org), id org.unionground.app.",
      "expect(host).toBe('unionground.invalid');",
    ]) expect(what(line), line).toEqual([]);
  });
});

describe("the check over a repository", () => {
  it("reads tracked text files, names file and line, and skips migrations and public reference data", () => {
    const root = mkdtempSync(join(tmpdir(), "internal-reference-scan-"));
    try {
      const line = made("-- lane", " C123\n");
      for (const path of ["src/a.js", "supabase/migrations/1.sql", "data/reference/offices.json", "config/b.json"]) {
        mkdirSync(join(root, path, ".."), { recursive: true });
        writeFileSync(join(root, path), path === "config/b.json" ? "{}\n" : `first\n${line}`);
      }
      writeFileSync(join(root, "src/untracked.js"), line);
      const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
      git("init");
      git("add", "src/a.js", "supabase", "data", "config");
      const messages = [];
      expect(checkInternalReferences(root, (message) => messages.push(message))).toBe(2);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(/^src\/a\.js:2: cites a work thread; keep the reason/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("says so when the files cannot be listed, instead of passing", () => {
    const messages = [];
    checkInternalReferences(join(tmpdir(), "no-such-repository-here"), (message) => messages.push(message));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/cannot list tracked files/);
  });
});
