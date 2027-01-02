// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A made-up address, put on the list for this file only.
const LISTED = "listed-service.example";
vi.mock("../scripts/lib/sibling-deny-list.mjs", async (original) => {
  const real = await original();
  return { ...real, forbiddenAppHostsIn: (text) => [...real.forbiddenAppHostsIn(text), ...(String(text).includes(LISTED) ? [LISTED] : [])] };
});
const { addedLines, checkAddedPrivateNames, privateNamesAdded } = await import("../scripts/lib/added-private-name-scan.mjs");

describe("the lines a change adds", () => {
  it("are the ones the earlier copy does not have, with their numbers", () => {
    expect(addedLines("a\nb\nc\n", "a\nc\n")).toEqual([{ line: 2, text: "b" }]);
    expect(addedLines("c\na\n", "a\nc\n")).toEqual([]);
    expect(addedLines("a\na\n", "a\n")).toEqual([{ line: 2, text: "a" }]);
    expect(addedLines("a\n\nb")).toEqual([{ line: 1, text: "a" }, { line: 3, text: "b" }]);
  });

  it("are refused when they name something on the lists, and only then", () => {
    const text = `const ok = 1;\nconst url = "https://${LISTED}/m";\n`;
    expect(privateNamesAdded("src/a.js", text)).toEqual([{ line: 2, kind: "another product's address" }]);
    expect(privateNamesAdded("src/a.js", text, text)).toEqual([]);
    expect(privateNamesAdded("src/a.js", `${text}const more = 2;\n`, text)).toEqual([]);
  });

  it("may use the made-up stand-ins the tests prove a refusal with", () => {
    for (const name of ["productionprojectref", "https://sibling-product.example/x", "denied-fixture-token"]) expect(privateNamesAdded("tests/a.test.js", `const name = "${name}";`)).toEqual([]);
  });
});

describe("the check over a change", () => {
  let root;
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Example", "-c", "user.email=example@example.org", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const check = (base) => { const messages = []; const read = checkAddedPrivateNames(root, base, (message) => messages.push(message)); return { read, messages }; };
  const line = `const url = "https://${LISTED}";\n`;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "added-private-name-scan-"));
    git("init", "-q");
    write("src/old.js", line);
    write("src/moved.js", `${line}export const moved = true;\n`);
    git("add", ".");
    git("commit", "-q", "-m", "base");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("reads the changed files only and names file, line and kind, never the name", () => {
    const base = git("rev-parse", "HEAD");
    write("src/old.js", `${line}const more = 1;\n`);
    git("mv", "src/moved.js", "src/elsewhere.js");
    write("supabase/migrations/1_new.sql", `select 1;\n-- https://${LISTED}\n`);
    git("add", ".");
    const { read, messages } = check(base);
    expect(read).toBe(2);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^supabase\/migrations\/1_new\.sql:2: adds another product's address; use an example name/);
    expect(messages[0]).not.toContain(LISTED);
  });

  it("reads a changed file whole when its earlier copy is not held here", () => {
    const base = git("rev-parse", "HEAD");
    const blob = git("rev-parse", `${base}:src/old.js`);
    write("src/old.js", `${line}const more = 1;\n`);
    git("commit", "-q", "-am", "change");
    rmSync(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    expect(check(base).messages).toEqual([expect.stringMatching(/^src\/old\.js:1: /)]);
  });

  it("says so when the change cannot be listed, instead of passing", () => {
    expect(check("0000000000000000000000000000000000000001").messages).toEqual([expect.stringMatching(/cannot list the files changed/)]);
  });
});

it("runs in the repository's conventions check", () => {
  expect(readFileSync("scripts/verify-repository-conventions.mjs", "utf8")).toContain("checkAddedPrivateNames(root, base, fail)");
});
