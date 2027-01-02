import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { bareLetterNameProblems, bareLetterNames } from "../scripts/lib/bare-letter-names.mjs";

// #15794: the signed-in website did not open in Safari versions whose Unicode
// tables end before version 16, because the minifier wrote the letter U+16D63
// as a bare object key and the browser refused the whole file.
async function minified(entry) {
  const { output } = await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: true, target: "es2020", rolldownOptions: { input: entry, preserveEntrySignatures: "strict", output: { format: "es", codeSplitting: false } } },
  });
  return output.find((file) => file.type === "chunk").code;
}

describe("letters as bare object keys", () => {
  it("finds a letter in any name: a key, a shorthand key, a property and a variable", () => {
    expect(bareLetterNames("let a={\u{16D63}:`l`,\u0430:`a`}")).toEqual(["\u{16D63}", "\u0430"]);
    expect(bareLetterNames("x={a:1,ñ:2}")).toEqual(["ñ"]);
    expect(bareLetterNames("let ñ=1;x={ñ};x.ñ=2;class C{#ñ=1}")).toEqual(["ñ", "ñ", "ñ", "ñ"]);
  });

  it("finds a letter spelled as an escape in a file of plain letters, and leaves such text alone", () => {
    expect(bareLetterNames("x={\\u{16D63}:1}")).toEqual(["\u{16D63}"]);
    expect(bareLetterNames("x={\"\\u{16D63}\":1,b:`\\u00f1`}")).toEqual([]);
  });

  it("leaves text, templates, patterns, quoted keys and pairs alone, with and without spaces", () => {
    expect(bareLetterNames("let a=new Map([[`\u{16D63}`,`l`]]),b={\"\u{16D63}\":1},c={a:`Sí, mañana: 3`}")).toEqual([]);
    expect(bareLetterNames("let a=`{año:1,día:2}`,b=\"{ñ:3}\",c=/{ñ:4,ü:5}/u,d=`${a}{é:6}`")).toEqual([]);
    expect(bareLetterNames("import{a}from\"./b.js\";export const c=()=>import(`./é.js`)")).toEqual([]);
  });

  it("the look-alike letters the signed-in website ships stay readable to an older browser", async () => {
    const code = await minified(resolve("src/features/notices/noticeNameReadings.js"));
    expect(code).toContain("\u{16D63}");
    expect(bareLetterNames(code)).toEqual([]);
  });

  it("the same table as an object would fail the build check", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bare-letter-names-"));
    try {
      const entry = join(directory, "entry.mjs");
      writeFileSync(entry, "globalThis.table = { \"\\u{16D63}\": \"l\" };\n");
      writeFileSync(join(directory, "chunk.js"), await minified(entry));
      expect(bareLetterNameProblems(directory)).toEqual(["chunk.js has 1 names written with bare non-ASCII letters (first: U+16D63)"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
