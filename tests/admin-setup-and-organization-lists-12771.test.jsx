// BUG-UNIONGROUND-AUDIT-WEB-UNSTYLED-HTML-MODULES-20261207 (#12771), the admin
// setup review and admin organization areas (U02-20, U02-21, U02-27, U02-28,
// U02-160, U02-165): a disc bullet as the layout of a suggestion, a button
// label underlined like a link, the existing chapters as a cramped disc list,
// and the unit headcounts as bullet text. These checks fail on that version.
import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LocalProfileCard } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const read = (path) => readFileSync(path, "utf8");
const rule = (css, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "u"))?.[1] ?? "";
};

describe("admin setup review and organization lists are styled (#12771)", () => {
  it("never underlines a link drawn as a button", () => {
    expect(rule(read("src/styles.css"), "a.xus-btn")).toMatch(/text-decoration:\s*none/u);
  });

  it("draws starter suggestions as ruled rows, not browser bullets", () => {
    const css = read("src/features/orgSetup/starterRecommendations.css");
    expect(rule(css, ".starter-recommendations__list")).toMatch(/list-style:\s*none/u);
    expect(rule(css, ".starter-recommendations__list")).toMatch(/padding:\s*0/u);
    expect(rule(css, ".starter-recommendations__list > li")).toMatch(/border-top:\s*1px solid var\(--divider\)/u);
    expect(rule(css, ".starter-recommendations__list ul")).toMatch(/list-style:\s*none/u);
  });

  it("lists existing chapters in a compact two-column list without bullets", () => {
    expect(read("src/features/orgSetup/SetupReviewPage.jsx")).toContain('<ul className="setup-review__chapters">');
    const css = rule(read("src/features/orgSetup/setupReview.css"), ".setup-review__chapters");
    expect(css).toMatch(/list-style:\s*none/u);
    expect(css).toMatch(/grid-template-columns:/u);
  });

  it.each([
    ["en", "38 people"],
    ["es", "38 personas"],
  ])("shows unit headcounts as a small table with the headcount in its own column (%s)", async (lang, people) => {
    const profile = {
      officeAddress: "12 Harbor St", phone: "555 0100", officeHours: "Mon–Fri 9–5", employer: "Port Kinsey Transit",
      contractStartsOn: "2024-07-01", contractEndsOn: "2027-06-30", boardSchedule: "Second Tuesday, 6 PM", timeZone: "America/New_York",
      canEdit: true,
      units: [
        { id: "u1", chapterId: "fleet", chapterName: "Fleet Maintenance", name: "Garage 4", kind: "worksite", headcount: 38 },
        { id: "u2", chapterId: "fleet", chapterName: "Fleet Maintenance", name: "Night crew", kind: "unit", headcount: null },
      ],
    };
    render(<LanguageProvider lang={lang}><LocalProfileCard api={{ loadLocalProfile: async () => profile, saveLocalProfile: async (fields) => ({ ...profile, ...fields }) }} /></LanguageProvider>);
    const section = await screen.findByRole("region", { name: t(lang, "localProfile.unitHeadcounts") });
    expect(within(section).queryByRole("list")).toBeNull();
    const table = within(section).getByRole("table");
    expect(table).toHaveClass("unit-headcounts");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent))
      .toEqual([t(lang, "units.name"), t(lang, "units.chapter"), t(lang, "units.headcount")]);
    const [garage, nights] = within(table).getAllByRole("row").slice(1);
    expect(garage.cells[2]).toHaveTextContent(people);
    expect(garage.cells[2]).toHaveClass("unit-headcounts__num");
    expect(nights.cells[2]).toHaveTextContent(t(lang, "units.headcountUnknown"));
    expect(nights.cells[2]).toHaveClass("unit-headcounts__unset");
    const css = read("src/features/orgSetup/unitHeadcounts.css");
    expect(rule(css, ".unit-headcounts td")).toMatch(/border-bottom:\s*1px solid var\(--divider\)/u);
  });
});
