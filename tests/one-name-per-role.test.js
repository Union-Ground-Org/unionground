// @vitest-environment node
// #9529, a review note: the role key vp is shown as "President" by the
// role switcher (demo.hatVp) but Pulse called the same hat "Vice president".
// The server treats the Pulse hats vp and president alike
// (supabase/migrations/20261113148000_pulse_layout_store.sql, pulse_layout_options),
// and the web passes the worn hat, so a person wearing the President hat read
// "Vice president". One name for one role, in English and Spanish.
import { describe, expect, it } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { catalogue } from "../src/lib/i18n.js";
import { readFileSync } from "node:fs";

describe("one name for one role", () => {
  it("names the vp hat in Pulse the way the role switcher does", () => {
    for (const lang of ["en", "es"]) {
      expect(catalogue[lang]["pulse.hats.vp"], lang).toBe(catalogue[lang]["demo.hatVp"]);
      expect(catalogue[lang]["pulse.hats.vp"], lang).not.toMatch(/vice|vicepresiden/i);
    }
    expect(catalogue.en["pulse.hats.vp"]).toBe("Campaign chair");
    expect(catalogue.es["pulse.hats.vp"]).toBe("Presidencia de campaña");
    // The server treats the Pulse hats vp and president alike, so both read the same.
    for (const lang of ["en", "es"]) expect(catalogue[lang]["pulse.hats.president"], lang).toBe(catalogue[lang]["pulse.hats.vp"]);
  });

  // The phone's live staff picker said Chapter Advisor and Chapter
  // Administrator where the switchers and the pay sentences say Advisor and
  // Admin. The phone needs a Spanish word that is not the English one, so the
  // one Spanish name for admin is "Administrador/a" everywhere (one inclusive
  // form item 9, record #14854).
  it("names advisor, admin and vp the same in Pulse, the switcher and the pay sentences", () => {
    for (const lang of ["en", "es"]) {
      for (const role of ["advisor", "admin", "vp"]) {
        const hat = `demo.hat${role === "vp" ? "Vp" : role.charAt(0).toUpperCase() + role.slice(1)}`;
        expect(catalogue[lang][`pulse.hats.${role}`], `${lang} ${role}`).toBe(catalogue[lang][hat]);
        for (const key of ["pay.publisherRestricted", "pay.publisherHelp"]) {
          expect(catalogue[lang][key], `${lang} ${key}`).toContain(catalogue[lang][hat]);
        }
      }
    }
    expect(["demo.hatAdvisor", "demo.hatAdmin", "demo.hatVp"].map((key) => catalogue.es[key])).toEqual(["Asesor/a", "Administrador/a", "Presidencia de campaña"]);
  });

  // The organization-wide vp role is the Campaign chair: the onboarding guide, the guide engine, officer removal
  // and the Compass page name each role the way the switcher does, and no
  // role is called vice president or by a long "Chapter ..." / "Grievance ..."
  // name anywhere in the web catalogue. Officer display titles (a person's
  // title such as Vice President) are not role names and stay.
  it("names each staff role once, as the switcher does, across the guide, the guide engine, officer removal and Compass", () => {
    for (const lang of ["en", "es"]) {
      const c = catalogue[lang];
      const pairs = [
        ["guide.roleGrievance", "demo.hatCoordinator"], ["guide.roleAdvisor", "demo.hatAdvisor"],
        ["guide.roleAdmin", "demo.hatAdmin"], ["guide.rolePresident", "demo.hatVp"],
        ["guideEngine.role.coordinator", "pulse.hats.coordinator"], ["guideEngine.role.advisor", "demo.hatAdvisor"],
        ["guideEngine.role.admin", "demo.hatAdmin"], ["guideEngine.role.vpOrg", "demo.hatVp"],
      ];
      for (const [key, hat] of pairs) expect(c[key], `${lang} ${key}`).toBe(c[hat]);
      // Officer removal writes the office inside a sentence, in lower case.
      expect(c["officerRemoval.role.vp"], lang).toBe(lang === "en" ? c["demo.hatVp"].toLowerCase() : "presidente de campaña");
      expect(c["compass.page.vp"], lang).toMatch(lang === "en" ? /^Campaign chair overview$/ : /^Resumen de la presidencia$/);
    }
    const offenders = [];
    const sources = (lang) => ({ ...catalogue[lang] });
    for (const lang of ["en", "es"]) {
      for (const [key, value] of Object.entries(sources(lang))) {
        if (typeof value !== "string" || /titleSuggestion|titleHelp|inviteOfficerTitles/.test(key)) continue;
        // The role names as proper names; lowercase description such as
        // "ask a chapter admin" is ordinary wording, not a second role name.
        const pattern = lang === "en"
          ? /\b[Vv]ice[ -]?[Pp]resident|\bChapter Admin(?:istrator\b|\b(?! tools\b))|\bChapter Advisor\b|\bGrievance Coordinator\b|\bChapter President\b|\bVP\b/
          : /[Vv]icepresiden|\b(?:Administrador|Asesor|Presidencia de campaña) del [Cc]ap[ií]tulo\b|Coordinador de quejas|rol de Admin\b|\bVP\b/;
        if (pattern.test(value)) offenders.push(`${lang} ${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  // Ledger 1110: the check reaches every Spanish string, not two named keys.
  // Across the website, home page, press kit and phone catalogues, a bare
  // "Admin" is only ever the rail's Admin group (its own label,
  // shell.groupAdmin, and "En Admin, abre ..."). The desk itself is listed by
  // the switcher's word, Administrador (demo.hatAdmin, src/lib/staffPlanes.js),
  // so ledger 1106 renamed "escritorio de Admin" and "Elige Admin en
  // Escritorios" to it. No sentence calls the chair's role a bare "Presidencia"
  // (the switcher's word is Presidencia de campaña; "la presidencia" as the
  // office, as in "Revisiones de la presidencia", stays).
  it("uses Admin only as the desk name and never a role of Presidencia, in every Spanish string", () => {
    const phone = JSON.parse(readFileSync(new URL("../apps/mobile/src/lib/nativeUiSpanish.json", import.meta.url), "utf8"));
    const strings = [
      ...Object.entries(catalogue.es).map(([key, value]) => [`web ${key}`, value]),
      ...Object.entries(phone).map(([key, value]) => [`phone ${key.slice(0, 60)}`, value]),
    ].filter(([, value]) => typeof value === "string");
    expect(strings.length).toBeGreaterThan(5000);
    const desk = /^Admin$|\b[Ee]n Admin\b/g;
    const bareAdmin = strings.filter(([, value]) => /\bAdmin\b/.test(value.replace(desk, ""))).map(([key]) => key);
    expect(bareAdmin).toEqual([]);
    const presidencyRole = strings.filter(([, value]) => /\b(?:rol|roles|cargo|cargos) de (?:la )?[Pp]residencia\b(?! de campaña)/.test(value)).map(([key]) => key);
    expect(presidencyRole).toEqual([]);
    // The guard itself: the old wordings are caught, the desk names are not.
    for (const old of ["una persona con Admin", "Admin y VP", "tu cargo de Presidencia", "tener Admin", "Escritorio de Admin · envía una invitación", "Elige Admin en Escritorios primero."]) {
      expect(/\bAdmin\b/.test(old.replace(desk, "")) || /\b(?:rol|roles|cargo|cargos) de (?:la )?[Pp]residencia\b(?! de campaña)/.test(old), old).toBe(true);
    }
    for (const page of ["En Admin, abre Roles", "Admin"]) {
      expect(/\bAdmin\b/.test(page.replace(desk, "")), page).toBe(false);
    }
  });

  // Ledger 1104 and 1106: Spanish sentences that name the Admin role or desk
  // use the switcher's word, Administrador (only "En Admin, abre ...", which
  // names the rail's Admin group, keeps that label). "VP" is the President hat (src/lib/staffPlanes.js: one vp hat,
  // labelled demo.hatVp).
  it("names the Admin and President roles by the switcher's words in role sentences", () => {
    const admin = (lang) => catalogue[lang]["demo.hatAdmin"];
    const president = (lang) => catalogue[lang]["demo.hatVp"];
    expect(catalogue.es["unions.setup.handoffGrant"]).toContain(`otórgale el rol de ${admin("es")} y luego el de ${president("es")}`);
    expect(catalogue.en["unions.setup.handoffGrant"]).toContain(`grant them ${admin("en")} and then ${president("en")}`);
    expect(catalogue.es["admin.revokeLastAdmin"]).toContain(`el rol de ${admin("es")}`);
    for (const lang of ["en", "es"]) {
      for (const key of ["knowledge.noAdmin"]) {
        expect(catalogue[lang][key].toLowerCase(), `${lang} ${key}`).toContain(president(lang).toLowerCase());
      }
    }
    expect(catalogue.es["admin.revokeLastAdmin"]).not.toMatch(/\bAdmin\b/);
    expect(catalogue.es["knowledge.noAdmin"]).not.toMatch(/\bAdmin\b/);
    // The desk menu lists the Admin desk as demo.hatAdmin, so a sentence that
    // sends a person to that desk names it the same way.
    for (const key of [
      "admin.passwordReissueHatNotice", "admin.passwordReissueNotPermitted", "admin.mfaPolicyChapterOnly",
      "orgRoleRefusal.chapterOnly", "orgRoleRefusal.missing",
    ]) {
      expect(catalogue.es[key], key).toContain(admin("es"));
      expect(catalogue.es[key], key).not.toMatch(/\bAdmin\b|\bAdministración\b/);
    }
    // A Spanish desk name that contains a role is
    // named by the work, so the search subtitles that only name a desk say
    // Escritorio de administración and Escritorio de presidencia.
    for (const [key, desk] of [
      ["search.tool.passwordReissueSub", "Escritorio de administración"], ["search.tool.inviteSub", "Escritorio de administración"],
      ["search.tool.inviteSubPresident", "Escritorio de presidencia"],
    ]) {
      expect(catalogue.es[key], key).toContain(desk);
      expect(catalogue.es[key], key).not.toMatch(/\bAdmin\b|Escritorio de (?:Administrador|Presidencia de campaña)\b/);
    }
  });
});
