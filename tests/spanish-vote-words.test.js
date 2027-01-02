import { describe, expect, it } from "vitest";
import { catalogue, loadLanguage } from "../src/lib/i18n.js";

// #15991: the website's Spanish vote and campaign pages used two words each for
// a ballot, a pulse survey, a campaign and a worker. The words are in
// docs/contracts/standards-index.md, 2.3. Pulso stays the name of the Pulse tab.
const PAGES = /^(voting|campaigns|nominations|vrx|engagement|fixtureNotifications)\.|^(dialogs|search\.type|admin\.auditCampaign|pageExplainer\.(voting|votingBallots|votingPast|campaigns|vpPriorities))\.|^(vp\.(prioritiesSub|kindSurvey)|reports\.(votingSub|rowPulses)|rewards\.kind\.vote|today\.ballotIn|altShell\.ballotList|morehub\.voiceMeta|operations\.jobHealth\.jobName\.\w*[bB]allot\w*)$/u;
// The quarterly survey is called Pulso trimestral de miembros, a title, and its button names it.
const NAMES = new Set(["engagement.useQuarterlyPulse"]);
const RETIRED = /(?<!\p{L})(boletas?|papeletas?|sondeos?|pulsos?|afiliad[oa]s?)(?!\p{L})/iu;

describe("one Spanish word for each thing in voting, on the website", () => {
  it("uses votación, encuesta rápida, campaña and trabajador", async () => {
    expect(await loadLanguage("es")).toBe(true);
    const words = Object.entries(catalogue.es).filter(([key, value]) => PAGES.test(key) && !NAMES.has(key) && typeof value === "string");
    expect(words.length).toBeGreaterThan(400);
    expect(words.filter(([, value]) => RETIRED.test(value)).map(([key, value]) => `${key}: ${value}`)).toEqual([]);
    // A campaign is never a section; a section of a page or a document is.
    const chapters = words.filter(([key]) => /\bcampaign\b/iu.test(catalogue.en[key] ?? ""));
    expect(chapters.filter(([, value]) => /(?<!\p{L})secci[oó]n(?!\p{L})/iu.test(value)).map(([key]) => key)).toEqual([]);
  });
});
