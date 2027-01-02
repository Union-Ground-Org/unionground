// @vitest-environment node
// Tooling ledger 1105: the phone named staff roles with the old long names
// ("Grievance Coordinator", "vice president") where the role switchers and the
// website (#12513, ledger 804) say Coordinator and President. One name for one
// role, in English and Spanish. Since #14826 and #14933 line 5 the chapter
// access labels use the same titles (President, not Chapter lead).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { catalogue } from "../src/lib/i18n.js";
import { LIVE_STAFF_ROLE_LABELS } from "../apps/mobile/src/lib/hatFunctions.ts";
import { removalRoleLabel } from "../apps/mobile/src/lib/governanceShared.ts";

const spanish = JSON.parse(readFileSync(new URL("../apps/mobile/src/lib/nativeUiSpanish.json", import.meta.url), "utf8"));
const HATS = { steward: "demo.hatSteward", coordinator: "demo.hatCoordinator", advisor: "demo.hatAdvisor", admin: "demo.hatAdmin", vp: "demo.hatVp" };
const TITLES_ES = { steward: "Comité", coordinator: "Líder de campaña", advisor: "Asesor/a", admin: "Administrador/a", vp: "Presidencia de campaña" };

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("one name for one role on the phone", () => {
  // The website's switcher and the phone's use one name for each role, in both languages.
  it("names each role in the phone role switcher with the standard title, as the website's switcher does", () => {
    for (const [role, key] of Object.entries(HATS)) {
      expect(LIVE_STAFF_ROLE_LABELS[role], `en ${role}`).toBe(catalogue.en[key]);
      expect(spanish[LIVE_STAFF_ROLE_LABELS[role]], `es ${role}`).toBe(TITLES_ES[role]);
      expect(catalogue.es[key], `es ${role} on the website`).toBe(TITLES_ES[role]);
    }
  });

  it("names the vp an officer removal targets with its title, capital included, chapter or organization", () => {
    expect(removalRoleLabel("vp")).toBe(catalogue.en["demo.hatVp"]);
    expect(spanish[removalRoleLabel("vp")]).toBe(TITLES_ES.vp);
  });

  it("uses no old long role name in phone copy or its Spanish", () => {
    // #14933 line 5: the chapter vp is President, never "chapter lead" or
    // "chapter leader", and the access labels say Advisor and Admin.
    const old = /\bGrievance Coordinator\b|\bChapter Admin(?:istrator)?\b|\bChapter Advisor\b|\bChapter President\b|\b[Vv]ice[ -]?[Pp]resident\b|\b(?:Admin|President) (?:or|and) VP\b|\b[Cc]hapter lead(?:er)?s?\b|\bChapter advisor\b|^Administrators?$/;
    const oldEs = /[Vv]icepresiden|\b(?:Administrador|Asesor|Presidente) del [Cc]ap[ií]tulo\b|Coordinador(?:es)?(?:\/as?)?(?!\p{L})|Presidentes?\/as?|Delegad[oa]s?(?:\/as?)?(?!\p{L})|[Ii]ntegrantes? del comité|[Ll]íder(?:es)? del? [Cc]apítulo/u;
    // A person's own display title that equals a role's old name still reads as
    // a title only (peerConversations ROLE_TITLE_WORDS, as on the website): a
    // word it matches against, never text it shows.
    const TITLE_MATCHING_WORDS = new Set(["chapter lead"]);
    const offenders = [];
    for (const file of sources(new URL("../apps/mobile/src", import.meta.url).pathname).concat(sources(new URL("../apps/mobile/app", import.meta.url).pathname))) {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const match of code.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
        // The stored-notice list holds the database's older words on purpose.
        if ((old.test(match[2]) || (oldEs.test(match[2]) && !file.endsWith("storedNoticeWords.ts"))) && !TITLE_MATCHING_WORDS.has(match[2])) offenders.push(`${file.replace(/.*apps\/mobile\//, "")}: ${match[2].slice(0, 80)}`);
      }
    }
    for (const [key, value] of Object.entries(spanish)) {
      if (old.test(key) || oldEs.test(value)) offenders.push(`nativeUiSpanish: ${key.slice(0, 80)}`);
    }
    expect(offenders).toEqual([]);
  });
});
