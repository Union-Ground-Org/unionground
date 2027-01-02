// #14648: the chapter's Admin sees which steward-reading choice is
// saved and a clear message when saving fails, and the steward caseload says
// why a chapter case may be missing and who can change it, on the website and
// in both phone apps.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { chapterAccessCatalogue } from "../src/lib/i18n/chapterAccess.js";
import { chapterAccessCatalogueSpanish } from "../src/lib/i18n/locales/es/namespaces/chapterAccess.js";
import { stewardStrings as stewardEn } from "../src/lib/i18n/locales/en/steward.js";
import { stewardStrings as stewardEs } from "../src/lib/i18n/locales/es/steward.js";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";

vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: (client) => client?.unitSettings || null }));

const workspace = (open) => ({
  policy: { steward_grievances: open, steward_breadth: "chapter" },
  members: [{ id: "m", name: "Fictional Mira" }], units: [], committees: [], grants: [], roles: [], settings: [],
  grantableRoles: ["steward"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false,
});
const api = (...states) => {
  const load = vi.fn();
  for (const state of states) load.mockResolvedValueOnce(workspace(state));
  load.mockResolvedValue(workspace(states.at(-1)));
  return { load, setPolicy: vi.fn(async () => {}), setRole: vi.fn(), setMember: vi.fn(), saveCommittee: vi.fn(), setCapability: vi.fn() };
};
const wrap = (node, lang) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const copy = (lang) => (lang === "es" ? chapterAccessCatalogueSpanish : chapterAccessCatalogue.en);

describe("the chapter's steward-reading setting (#14648)", () => {
  it.each(["en", "es"])("says the saved choice and updates it after a save (%s)", async (lang) => {
    const access = api(false, false, true); // the page, the read just before the save, the page again
    render(wrap(<ChapterAccessPanel client={{ access }} chapterId="ch" />, lang));
    const saved = await screen.findByText(copy(lang)["access.stewardGrievancesNowOff"]);
    expect(saved).toHaveAttribute("data-steward-grievances", "off");
    const box = screen.getByLabelText(copy(lang)["access.stewardGrievances"]);
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.submit(box.closest("form"));
    await waitFor(() => expect(access.setPolicy).toHaveBeenCalledWith("ch", true, "chapter", expect.objectContaining({ steward_grievances: false, steward_breadth: "chapter" })));
    expect(await screen.findByText(copy(lang)["access.stewardGrievancesNowOn"])).toHaveAttribute("data-steward-grievances", "on");
    expect(screen.getByLabelText(copy(lang)["access.stewardGrievances"])).toBeChecked();
  });

  it("keeps the saved choice and says the save failed when it does", async () => {
    const access = api(false);
    access.setPolicy.mockRejectedValueOnce(Object.assign(new Error("set_chapter_access_policy: chapter leadership required"), { code: "42501", label: "set_chapter_access_policy" }));
    render(wrap(<ChapterAccessPanel client={{ access }} chapterId="ch" />, "en"));
    const box = await screen.findByLabelText(copy("en")["access.stewardGrievances"]);
    fireEvent.click(box);
    const form = box.closest("form");
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByText(copy("en")["access.stewardGrievancesNowOff"])).toBeInTheDocument();
    expect(screen.queryByText(copy("en")["access.stewardGrievancesNowOn"])).toBeNull();
  });

  it("explains the default beside the setting in both languages", () => {
    expect(copy("en")["access.assignedHelp"]).toContain("Off is the default: each committee member reads only the issues assigned to them.");
    expect(copy("en")["access.assignedHelp"]).toContain("Restricted issues and other campaigns stay closed either way");
    expect(copy("es")["access.assignedHelp"]).toContain("Desactivado es lo predeterminado: cada miembro del comité solo lee los asuntos que tiene asignados.");
  });
});

describe("the steward caseload says why a campaign issue may be missing (#14648)", () => {
  it("on the website, in English and Spanish", () => {
    expect(stewardEn["steward.caseloadAssignedOnly"]).toContain("a committee member reads the issues assigned to them");
    expect(stewardEn["steward.caseloadAssignedOnly"]).toContain("the campaign’s Admin turns on Issue visibility under Roles, units and committees");
    expect(stewardEs["steward.caseloadAssignedOnly"]).toContain("cada miembro del comité lee los asuntos que tiene asignados");
    expect(readFileSync("src/views/StewardView.jsx", "utf8")).toContain('t("steward.caseloadAssignedOnly")');
  });

  it("in both phone apps, with its Spanish", () => {
    const line = "Why a campaign issue may be missing: a committee member reads the issues assigned to them, and other unrestricted issues in the campaign only when the campaign’s Admin turns on Issue visibility under Roles, units and committees on the website. Restricted issues stay with the campaign lead.";
    expect(readFileSync("apps/mobile/src/features/StewardDeskSectionsScreen.tsx", "utf8")).toContain(`t('${line}')`);
    const spanish = JSON.parse(readFileSync("apps/mobile/src/lib/nativeUiSpanish.json", "utf8"));
    expect(spanish[line]).toContain("cada miembro del comité lee los asuntos que tiene asignados");
  });
});
