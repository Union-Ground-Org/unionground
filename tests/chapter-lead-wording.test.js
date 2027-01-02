import { describe, expect, it } from "vitest";
import { leadershipRoleLine, titleOnlyRole } from "../src/lib/chapterLeadership.js";
import { t } from "../src/lib/i18n.js";
import { chapterAccessCatalogue } from "../src/lib/i18n/chapterAccess.js";
import { guideEngineCatalogue } from "../src/lib/i18n/guideEngine.js";

// #14826 (standards 2.3): the chapter vp role reads by its one
// title, President (Presidente/a), replacing the neutral "Chapter lead" of #7662.
describe("campaign lead access wording (#7662 option b, renamed by #14826)", () => {
  it.each([["en", "Campaign chair", "campaign chair"], ["es", "Presidencia de campaña", "Presidencia de una campaña"]])("names chapter access by the standard President title in %s", (lang, label, scoped) => {
    expect(chapterAccessCatalogue[lang]["access.role.vp"]).toBe(label);
    expect(t(lang, "settings.leadershipPresident")).toBe(label);
    expect(t(lang, "admin.chapterLead")).toBe(label);
    // Beside the organization President (an audit line) the chapter role keeps
    // its title and names its scope, as "organization Admin" does (standards
    // 2.3).
    expect(t(lang, "admin.auditChapterPresident")).toBe(scoped);
    // In Spanish the title already ends in "campaña", so the scope is "de una campaña".
    expect(scoped.toLowerCase().replace(" una ", " ")).toBe(label.toLowerCase());
    expect(scoped).not.toBe(label);
    expect(titleOnlyRole({ title: label, president: false })).toBe("president");
    expect(titleOnlyRole({ title: label, president: true })).toBeNull();
  });

  it.each(["Vice President", "Chair", "Chief Steward", "Campaign chair"])("uses the person's display title %s, rather than inferring one from vp", (title) => {
    expect(leadershipRoleLine({ title, president: true }, (key) => t("en", key))).toBe(title);
  });

  it.each([["en", "Campaign chair"], ["es", "Presidencia de campaña"]])("uses the neutral fallback only when no display title is set (%s)", (lang, label) => {
    for (const title of [null, undefined, "  ", 42]) {
      expect(leadershipRoleLine({ title, president: true }, (key) => t(lang, key))).toBe(label);
    }
    expect(leadershipRoleLine(null, (key) => t(lang, key))).toBe("");
  });

  it("keeps organization-wide vp wording separate from chapter access", () => {
    expect(t("en", "admin.compassRolePresident")).toBe("Campaign chair");
    expect(t("en", "demo.hatVp")).toBe("Campaign chair");
    expect(t("es", "demo.hatVp")).toBe("Presidencia de campaña");
    // Tooling ledger 804: the organization-wide
    // vp role has one name, the one the role switcher shows since #9694.
    expect(guideEngineCatalogue.en["guideEngine.role.vpOrg"]).toBe("Campaign chair");
    expect(guideEngineCatalogue.es["guideEngine.role.vpOrg"]).toBe("Presidencia de campaña");
  });

  it.each([["en", "Campaign chair of the campaign or of the organization"], ["es", "Presidencia de una campaña o de la organización"]])("explains a shared or unsplit vp access category in %s", (lang, label) => {
    expect(t(lang, "admin.roleVpAccess")).toBe(label);
  });

  it.each([["en", "campaign chair"], ["es", "presidencia de campaña"]])("names the chair among the staff roles in the two-step notices (%s)", (lang, chair) => {
    for (const key of ["mfa.staffRequiredBlocked", "mfa.staffRequiredOn"]) expect(t(lang, key)).toContain(chair);
  });

  // #14851: the budget help says who already reads the budgets, so it names the
  // role by its one title instead of the neutral access level.
  it.each([["en", "The campaign chair already reads them"], ["es", "La Presidencia ya los lee"]])("names the campaign chair in the budget help (%s)", (lang, reads) => {
    expect(t(lang, "budget.accessHelp")).toContain(reads);
    expect(t(lang, "budget.accessHelp")).not.toMatch(/campaign lead|líder(?:es)\? de la campaña/i);
  });

  it.each([["en", /(?:campaign|organization) chairs?/i], ["es", /presidencias? de (?:tu )?campaña/i]])("uses the access level in chapter-scoped help (%s)", (lang, label) => {
    for (const key of ["rightsQuestions.documentVisibilityHelp", "rightsQuestions.documentDraftNote", "partnerOffices.partnerReadOnly", "partnerOffices.partnerErrorPermission", "altShell.stewardsUnavailable", "requests.sub", "requests.suggest.sub", "settings.def.limits.ai_assistant.hourly_vp.label", "settings.def.limits.ai_assistant.hourly_vp.description"]) {
      expect(t(lang, key), key).toMatch(label);
    }
    expect(t(lang, "settings.def.lists.ai_assistant.suggested_questions_admin.description")).toMatch(label);
  });
});
