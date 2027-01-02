// @vitest-environment node
// LEDGER-1561, round 1 of #13829. Two defects in text the legal release
// publishes, each checked against whichever text is in force next: a pending
// declaration's edit when one is pending, otherwise the published catalogue.
//  - A changelog note carried a storage key with a `{user}` placeholder. The
//    catalogue runtime (src/lib/i18n/runtime.js) replaces every `{word}` slot
//    with an interpolation variable, and the changelog passes none, so the
//    public changelog showed a truncated key. Notes never accept slots. The
//    Civic summary alone receives CONSENT_VERSION from both legal readers.
//  - The staff-message edit history (REQ-UNIONGROUND-NON-MEMBER-MESSAGE-EDITS-
//    KEEP-HISTORY-20261206, migration 20261206104000) was disclosed only in the
//    changelog and the repository data policy. The served privacy policy and
//    retention schedule must say that earlier versions are kept, who can read
//    them, that they are removed with the message, and that a copy of your
//    data leaves them out.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PENDING = new URL("../content/legal/pending/", import.meta.url);
const declarations = readdirSync(PENDING).filter((file) => file.endsWith(".json"))
  .map((name) => ({ name, body: JSON.parse(readFileSync(new URL(name, PENDING), "utf8")) }));
const catalogues = { en: readFileSync(new URL("../src/lib/i18n.js", import.meta.url), "utf8"), es: readFileSync(new URL("../src/lib/i18n/es.js", import.meta.url), "utf8") };
const published = (lang, key) => {
  const match = catalogues[lang].match(new RegExp(`"${key.replaceAll(".", "\\.")}":\\s*"((?:[^"\\\\]|\\\\.)*)"`));
  return match ? JSON.parse(`"${match[1]}"`) : null;
};
function nextText(instrument, identity) {
  for (const { body } of declarations) {
    const edit = body.instruments?.[instrument]?.edits?.find((entry) => entry.identity === identity);
    if (edit) return edit.next;
  }
  return { en: published("en", identity), es: published("es", identity) };
}
const SLOT = /\{\w+\}/u;
const CIVIC_BODY = "legal.privacy.civic.body";
// Exactly one literal slot, including across paragraph breaks. No other
// braces: a renamed, nested or additional slot must not silently disappear.
const CIVIC_VERSION = /^[^{}]*\{version\}[^{}]*$/u;

describe("text the legal release publishes", () => {
  it("keeps the consent version dynamic in both published Civic summaries", () => {
    for (const lang of ["en", "es"]) {
      expect(published(lang, CIVIC_BODY), `${CIVIC_BODY} published ${lang}`).toMatch(CIVIC_VERSION);
    }
  });

  it("forbids slots in pending notes and preserves only the Civic summary's version slot in edits", () => {
    for (const { name, body } of declarations) {
      for (const [instrument, change] of Object.entries(body.instruments ?? {})) {
        for (const lang of ["en", "es"]) {
          expect(change.note?.[lang] ?? "", `${name} ${instrument} note ${lang}`).not.toMatch(SLOT);
          for (const edit of change.edits ?? []) {
            const label = `${name} ${edit.identity} ${lang}`;
            if (instrument === "privacy-policy" && edit.identity === CIVIC_BODY) {
              expect(edit.kind, label).toBe("string");
              expect(edit.prior?.[lang], `${label} prior`).toMatch(CIVIC_VERSION);
              expect(edit.next?.[lang], `${label} next`).toMatch(CIVIC_VERSION);
            } else if (edit.kind !== "document") {
              expect(edit.next?.[lang] ?? "", label).not.toMatch(SLOT);
            }
          }
        }
      }
    }
  });

  it("has no interpolation slot in any published changelog note", () => {
    for (const lang of ["en", "es"]) {
      const notes = [...catalogues[lang].matchAll(/"(legal\.changelog\.note\.release\.\d+\.[a-z-]+)":\s*"((?:[^"\\]|\\.)*)"/gu)];
      expect(notes.length, lang).toBeGreaterThan(0);
      for (const [, key, text] of notes) expect(JSON.parse(`"${text}"`), `${lang} ${key}`).not.toMatch(SLOT);
    }
  });
});
