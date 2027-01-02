import { describe, expect, it } from "vitest";
import { t } from "../src/lib/i18n.js";
import { buildSiteGuide } from "../src/lib/siteGuide.js";
import { USTED_MARKERS } from "./i18nRegisterMarkers.js";

describe("help copy gives a next step", () => {
  it.each([
    ["en", "Ask your campaign Admin, or use Messages.", null, "Already invited? Open your invitation email first."],
    ["es", "Pregunta a quien sea Administrador/a de tu campaña o usa Mensajes.", null, "¿Ya te invitaron? Abre primero el correo de invitación."],
  ])("guides %s readers when they need a committee contact or an invitation", (lang, steward, support, invitation) => {
    expect(t(lang, "today.findStewardEmpty")).toContain(steward);
    // Union Ground publishes no support mailbox yet, so the site guide names none.
    expect(support).toBeNull();
    expect(t(lang, "siteGuide.helpBody")).not.toContain("@");
    expect(t(lang, "requestInvite.haveInvitation")).toBe(invitation);
  });

  // #15959: opening a file or a form leaves no entry yet, so the guide speaks
  // of cases. The wider word comes back when those openings are recorded.
  it.each([
    ["en", "who has opened your issues", "who opened your issues", /records/i],
    ["es", "quién ha abierto tus asuntos", "quién abrió tus asuntos", /registros/i],
  ])("says in %s that Access history shows who opened a case, and no more", (lang, body, step, wider) => {
    expect(t(lang, "siteGuide.section.account.body")).toContain(body);
    expect(t(lang, "siteGuide.section.account.step2")).toContain(step);
    for (const key of ["siteGuide.section.account.body", "siteGuide.section.account.step2"]) {
      expect(t(lang, key), key).not.toMatch(wider);
    }
  });

  it("keeps all three Spanish next steps in the established tú register", () => {
    for (const key of ["today.findStewardEmpty", "siteGuide.helpBody", "requestInvite.haveInvitation"]) {
      expect(t("es", key), key).not.toMatch(USTED_MARKERS);
    }
  });
});
