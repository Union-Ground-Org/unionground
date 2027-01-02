import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";

// #15797: a minifier writes { "\u{16D63}": "l" } as { 𖵣: "l" }. A browser whose
// Unicode tables are older than the letter (U+16D63 came with Unicode 16) cannot
// read that name and refuses the whole file, so one key kept the signed-in
// website from opening there. Code that ships to browsers keeps such letters in
// text or in Map pairs, never in a name: not a key, not a variable, not a.ñ.
// The file is parsed, so words inside text, templates and patterns never count.
export function bareLetterNames(code) {
  // A name can also spell the letter as an escape: { \u{16D63}: 1 }.
  if (!/[^\x00-\x7f]|\\u/.test(code)) return []; // eslint-disable-line no-control-regex
  const { tokens } = parse(code, { sourceType: "unambiguous", tokens: true, errorRecovery: true });
  return tokens
    .filter((token) => ["name", "#name", "privateName"].includes(token.type?.label) && /[^\x00-\x7f]/.test(String(token.value))) // eslint-disable-line no-control-regex
    .map((token) => token.value);
}

export function bareLetterNameProblems(directory) {
  return readdirSync(directory, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".js"))
    .flatMap((file) => {
      const names = bareLetterNames(readFileSync(join(directory, file), "utf8"));
      if (names.length === 0) return [];
      const first = [...names[0]].find((letter) => letter.codePointAt(0) > 0x7f);
      return [`${file} has ${names.length} names written with bare non-ASCII letters (first: U+${first.codePointAt(0).toString(16).toUpperCase()})`];
    });
}
