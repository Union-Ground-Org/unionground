// UX-UNIONGROUND-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529):
// the Coordination desk shows its record statuses, merge-job statuses,
// outreach outcomes, network capabilities and activity directions as
// sentence-case words (a chip, a table cell, an option or a part after
// "·"), never as raw lowercase stored words. The Organization map names a
// payroll entry as the phone does (#12292).
import { describe, expect, it } from "vitest";
import { coordinationStrings as english } from "../src/lib/i18n/locales/en/coordination.js";
import { coordinationStrings as spanish } from "../src/lib/i18n/locales/es/coordination.js";
import { pageExplainerStrings as englishPurpose } from "../src/lib/i18n/locales/en/pageExplainer.js";
import { pageExplainerStrings as spanishPurpose } from "../src/lib/i18n/locales/es/pageExplainer.js";
import { pageExplainerToolsCatalogue } from "../src/lib/i18n/pageExplainerTools.js";

// The tool names and what each is for live in their on-demand table (#13140).
const englishHelp = { ...englishPurpose, ...pageExplainerToolsCatalogue.en };
const spanishHelp = { ...spanishPurpose, ...pageExplainerToolsCatalogue.es };

const FAMILIES = [
  /^coordination\.recordStatus\.[a-z_]+$/,
  /^coordination\.mergeJobStatus\.[a-z_]+$/,
  /^coordination\.outreachDisposition\.[a-z_]+$/,
  /^coordination\.panel\.capability\.[a-z_]+$/,
  /^coordination\.panel\.(activityFallback|initiatedHere|receivedHere)$/,
];

describe.each([["en", english], ["es", spanish]])("Coordination desk words (%s)", (lang, catalogue) => {
  it("writes every status, outcome, capability and direction word in sentence issue", () => {
    const words = Object.entries(catalogue).filter(([key]) => FAMILIES.some((family) => family.test(key)));
    expect(words.length).toBeGreaterThanOrEqual(28);
    expect(words.filter(([, text]) => text[0] !== text[0].toLocaleUpperCase(lang))).toEqual([]);
  });

  it("names a payroll timeline entry as the phone does", () => {
    expect(catalogue["orgIntel.timelineKind.payroll_snapshot"]).toBe(lang === "en" ? "Payroll figures" : "Cifras de nómina");
    // The Timeline help on the same page uses the same words.
    const help = (lang === "en" ? englishHelp : spanishHelp)["pageExplainer.organizationMapTimeline.leadership.what"];
    expect(help).toBe(lang === "en"
      ? "Read leadership terms and payroll figures with their sources when available."
      : "Lee los mandatos de liderazgo y los datos de nómina con sus fuentes cuando estén disponibles.");
  });
});
