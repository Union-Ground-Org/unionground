// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLanguage, t } from "../src/lib/i18n.js";
import "../src/lib/i18n/features/formAutofillStrings.js";

// BUG-UG-SHARED-PROFILE-DETAILS-SAY-ADMINS-ONLY-20261224: Settings
// said only Admins see a shared phone and work details, while the chapter's
// President and Secretary-Treasurer read the same member directory
// These tests tie the words to the
// offices the database admits: an office added there fails here until every
// sentence names it.
const native = JSON.parse(readFileSync(new URL("../apps/mobile/src/lib/nativeUiSpanish.json", import.meta.url), "utf8"));
const NATIVE_SENTENCE = "Admins, and your campaign chair and Secretary-Treasurer, see a shared number in the worker directory. Committee members and other workers do not.";
const migrations = new URL("../supabase/migrations/", import.meta.url);
const migrationNamesDesc = readdirSync(migrations).filter((entry) => entry.endsWith(".sql")).sort().reverse();
const migrationTextCache = new Map();

function readMigrationText(file) {
  if (!migrationTextCache.has(file)) {
    migrationTextCache.set(file, readFileSync(new URL(file, migrations), "utf8"));
  }
  return migrationTextCache.get(file);
}

function newestFunction(name) {
  const declared = new RegExp(`create or replace function ${name.replace(".", "\\.")}\\s*\\(`, "gi");
  for (const file of migrationNamesDesc) {
    const sql = readMigrationText(file);
    const at = [...sql.matchAll(declared)].at(-1)?.index;
    if (at === undefined) continue;
    const rest = sql.slice(at);
    const quote = rest.match(/\bas\s+(\$\w*\$)/i);
    const from = quote.index + quote[0].length;
    return rest.slice(from, rest.indexOf(quote[1], from));
  }
  throw new Error(`${name} is not declared`);
}

beforeAll(() => loadLanguage("es"));

describe("who sees shared profile details", () => {
  it("admits Admins, the President and the Secretary-Treasurer, and the held roster officer", () => {
    const reader = newestFunction("public.get_admin_member_directory");
    const gate = reader.slice(0, reader.indexOf("raise exception 'admin role required'"));
    expect([...gate.matchAll(/private\.(\w+)\(/g)].map((match) => match[1]).sort()).toEqual([
      // chapter_roster_office_holder answers only while the held switch
      // features.member_invitations.roster_office is on (#14531); releasing it
      // has to name that office in the sentences below.
      "chapter_roster_office_holder", "current_member_chapter", "current_mobile_staff_organization",
      "has_organization_role", "member_directory_officer", "member_has_chapter_role",
    ]);
    const officer = newestFunction("private.member_directory_officer");
    expect([...officer.matchAll(/array\['(\w+)'\]|budget_office = '(\w+)'/g)].map((match) => match[1] ?? match[2])).toEqual(["vp", "secretary_treasurer"]);
  });

  const exact = ["settings.profileDetailsDefault", "settings.profileDetailsShared", "visibility.profileDetails", "memberOperations.imports.phoneFormat", "memberOperations.imports.phonePreview.help"];
  it.each(exact)("%s names all of them, in both languages", (key) => {
    expect(t("en", key)).toMatch(/Admins.*campaign chair and Secretary-Treasurer/);
    expect(t("es", key)).toMatch(/Administradores\/as.*la Presidencia y la Secretaría-Tesorería/);
  });

  const short = ["settings.profileDetailsAdmins", "formAutofill.disclosure", "memberOperations.imports.phonePreview.sharing.shared", "admin.command.directoryExportNote"];
  it.each(short)("%s says Admins and campaign officers, in both languages", (key) => {
    expect(t("en", key)).toMatch(/Admins and campaign officers/);
    expect(t("es", key)).toMatch(/Administradores\/as y dirigentes de la campaña/);
  });

  it("does not say the member chose it, because an import can share a phone", () => {
    for (const key of ["settings.profileDetailsShared", "settings.profileDetailsDefault"]) {
      expect(t("en", key)).not.toMatch(/you ch[o]+se/);
      expect(t("es", key)).not.toMatch(/elegiste|elijas/);
    }
  });

  it("says the same beside the choice in the phone apps", () => {
    const card = readFileSync(new URL("../apps/mobile/src/features/ProfilePhoneCard.tsx", import.meta.url), "utf8");
    expect(card).toContain(NATIVE_SENTENCE);
    expect(card).toContain("Me, Admins and campaign officers");
    expect(native[NATIVE_SENTENCE]).toMatch(/Administradores\/as.*la Presidencia y la Secretaría-Tesorería/);
    expect(native["Me, Admins and campaign officers"]).toBe("Yo, Administradores/as y dirigentes de la campaña");
  });
});
