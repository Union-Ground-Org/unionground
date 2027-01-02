// @vitest-environment node
// Role names: every role has one name in English and one in Spanish in this
// edition, the access and sign-in directory labels use it, and no role label
// map or staff menu on the website names a bare "Coordinator". The phone half
// is tests/phone-one-name-per-role.test.js.
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { catalogue, t } from "../src/lib/i18n.js";
import { spanishCatalogue } from "../src/lib/i18n/es.js";
import { STAFF_ROLE_NAVIGATION, STAFF_TAB_PAGES } from "../src/lib/staffNavigation.js";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

const es = spanishCatalogue.es;

// Each role's name in the switcher, in English and Spanish.
const ROLE_NAMES = {
  member: ["Worker", "Trabajador"],
  organize: ["Organizer", "Organizador"],
  steward: ["Committee", "Comité"],
  coordinator: ["Campaign lead", "Líder de campaña"],
  advisor: ["Advisor", "Asesor/a"],
  admin: ["Admin", "Administrador/a"],
  vp: ["Campaign chair", "Presidencia de campaña"],
};
// A person who holds the role: the committee and the lead read as a person.
const PERSON_NAMES = {
  ...ROLE_NAMES,
  steward: ["Committee member", "Miembro del comité"],
  coordinator: ["Campaign lead", "Líder de campaña"],
};

// A coordinator word that is not part of the role's full name.
function saysBareCoordinator(text) {
  return /\bcoordinat(?:or|ors)\b|\bcoordinador(?:a|es|as)?\b(?!\/a de quejas| de quejas)|\bcoordinador(?:es)?\/as?\b(?! de quejas)/iu
    .test(String(text).replace(/\bgrievance coordinators?\b/giu, ""));
}

// Every string table under src/lib/i18n: the assembled catalogue plus each
// module that exports an { en, es } table of its own (namespace chunks, the
// public pages, press and pilot copy, and the namespaces no screen area listed).
// A key that is not in the catalogue is named "<module>:<key>".
let tablesPromise;
function allTables() {
  tablesPromise ??= (async () => {
    const tables = { en: { ...catalogue.en }, es: { ...catalogue.es } };
    const dir = new URL("../src/lib/i18n/", import.meta.url);
    for (const name of readdirSync(dir).filter((file) => file.endsWith(".js")).sort()) {
      const module = await import(new URL(name, dir).href);
      for (const value of Object.values(module)) {
        if (!value || typeof value !== "object" || typeof value.en !== "object" || typeof value.es !== "object" || !value.en || !value.es) continue;
        for (const lang of ["en", "es"]) {
          for (const [key, text] of Object.entries(value[lang])) {
            if (typeof text !== "string") continue;
            const named = catalogue.en[key] !== undefined ? key : `${name.replace(/\.js$/u, "")}:${key}`;
            tables[lang][named] = text;
          }
        }
      }
    }
    return tables;
  })();
  return tablesPromise;
}

// Catalogue keys that are role labels: the demo role switcher, the role
// columns of access, case history, case dashboards, invitations, SCIM, Pulse
// and the guide engine.
const ROLE_LABEL_KEY = /^(demo\.hat[A-Z]\w*|access\.role\.\w+|caseHistory\.role\.\w+|caseDash\.role[A-Z]\w*|casework\.tools\.accessRole\.\w+|integrations\.scimRole\.\w+|pulse\.hats\.\w+|guideEngine\.role\.\w+|officerRemoval\.role\.\w+)$/u;

describe("role names in this edition", () => {
  it("names every role in English and Spanish with its one name", () => {
    const planes = [{ key: "member", labelKey: "demo.hatMember" }, ...STAFF_PLANES];
    expect(planes.map((plane) => plane.key).sort()).toEqual(Object.keys(ROLE_NAMES).sort());
    for (const { key, labelKey } of planes) {
      expect(t("en", labelKey), key).toBe(ROLE_NAMES[key][0]);
      expect(es[labelKey], key).toBe(ROLE_NAMES[key][1]);
    }
  });

  it("names each role the same way in Pulse, the guide, the guide engine and officer removal", () => {
    const keys = {
      steward: [["demo.hatSteward", "guide.roleSteward"], ["pulse.hats.steward", "guideEngine.role.steward", "officerRemoval.role.steward"]],
      coordinator: [["demo.hatCoordinator", "guide.roleGrievance"], ["pulse.hats.coordinator", "guideEngine.role.coordinator", "officerRemoval.role.coordinator"]],
      advisor: [["demo.hatAdvisor", "guide.roleAdvisor"], ["pulse.hats.advisor", "guideEngine.role.advisor", "officerRemoval.role.advisor"]],
      admin: [["demo.hatAdmin", "guide.roleAdmin"], ["pulse.hats.admin", "guideEngine.role.admin", "officerRemoval.role.admin"]],
      vp: [["demo.hatVp", "guide.rolePresident"], ["pulse.hats.vp", "pulse.hats.president", "guideEngine.role.vpOrg"]],
    };
    for (const [role, [desk, person]] of Object.entries(keys)) {
      for (const [names, list] of [[ROLE_NAMES, desk], [PERSON_NAMES, person]]) {
        for (const key of list) {
          expect(catalogue.en[key], `en ${key}`).toBe(names[role][0]);
          expect(es[key], `es ${key}`).toBe(names[role][1]);
        }
      }
    }
  });

  it("finds a bare Coordinator, so the guard below can fail", () => {
    for (const bare of ["Coordinator", "Your coordinator", "Coordinador", "coordinadora", "Coordinadores"]) expect(saysBareCoordinator(bare), bare).toBe(true);
    for (const named of ["Grievance coordinator", "grievance coordinators", "Coordinador/a de quejas", "coordinadores de quejas"]) expect(saysBareCoordinator(named), named).toBe(false);
  });

  it("names no bare Coordinator in a role label, in either language", () => {
    const keys = Object.keys(catalogue.en).filter((key) => ROLE_LABEL_KEY.test(key));
    expect(keys.length).toBeGreaterThan(10);
    const offenders = keys.flatMap((key) => [["en", catalogue.en[key]], ["es", es[key]]]
      .filter(([, value]) => typeof value === "string" && saysBareCoordinator(value))
      .map(([lang, value]) => `${lang} ${key}: ${value}`));
    expect(offenders).toEqual([]);
  });

  it("names no bare Coordinator in the staff menus, in either language", () => {
    const rows = [...STAFF_PLANES, ...Object.values(STAFF_ROLE_NAVIGATION).flat(), ...STAFF_TAB_PAGES].filter((row) => row?.labelKey);
    const offenders = [...new Set(rows.map((row) => row.labelKey))].flatMap((key) => [["en", t("en", key)], ["es", es[key]]]
      .filter(([, value]) => typeof value === "string" && saysBareCoordinator(value))
      .map(([lang, value]) => `${lang} ${key}: ${value}`));
    expect(offenders).toEqual([]);
  });

  it("labels the chapter's Admin by the title and names the Compass attestation for the provider", async () => {
    const tables = await allTables();
    expect([tables.en["settings.leadershipAdministrator"], tables.en["settings.leadershipOrganizationAdministrator"]]).toEqual(["Admin", "Organization Admin"]);
    expect(tables.es["settings.leadershipAdministrator"]).toBe("Administrador/a");
    expect(tables.en["admin.compassAttestationTitle"]).toBe("Provider attestation");
    expect(tables.es["admin.compassAttestationTitle"]).toBe("Constancia del proveedor");
    const attestation = Object.entries(tables.en).concat(Object.entries(tables.es))
      .filter(([, text]) => /owner\/admin|propietario\/administrador/iu.test(text)).map(([key]) => key);
    expect(attestation).toEqual([]);
  });

  // The access labels name the person; the sign-in directory labels name the desk.
  it.each([
    ["access", "access.role.", PERSON_NAMES, ["steward", "coordinator", "advisor", "admin", "vp"]],
    ["SCIM", "integrations.scimRole.", ROLE_NAMES, ["steward", "coordinator", "advisor"]],
  ])("names every role in the %s role labels with its title, in English and Spanish", (_map, prefix, names, roles) => {
    for (const role of roles) {
      expect(t("en", `${prefix}${role}`), `en ${prefix}${role}`).toBe(names[role][0]);
      expect(es[`${prefix}${role}`], `es ${prefix}${role}`).toBe(names[role][1]);
    }
  });
});
