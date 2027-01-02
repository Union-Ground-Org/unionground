import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filterMentionCandidates } from "../src/lib/caseMentions.js";
import { commandMatches } from "../src/lib/commandPalette.js";
import { foldForSearch, searchFinds } from "../src/lib/nameSearch.js";
import { pageStewardForms, pageStewardRequests, pageStewardThreads } from "../src/lib/stewardDeskPaging.js";
import { filterOptionPickerOptions } from "../apps/mobile/src/components/optionPickerFilter.ts";

// Record #15981: a person is found however the letters of the name were typed
// or saved.
describe("one comparison for a typed name", () => {
  it.each([
    ["Adrián Washington", "adrian washington"],
    ["José Nuñez", "JOSE NUNEZ"],
    ["Begoña Agüero", "begona aguero"],
    ["João Conceição", "joao conceicao"],
    ["Hélène Çelik-Benoît", "helene celik-benoit"],
    ["\u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f", "\u0645\u062d\u0645\u062f"],
    ["\u05d3\u05bc\u05b8\u05d5\u05b4\u05d3", "\u05d3\u05d5\u05d3"],
  ])("finds %s and %s by each other", (saved, plain) => {
    for (const [typed, name] of [[plain, saved], [saved, plain], [saved.normalize("NFD"), saved], [saved, saved.normalize("NFD").toUpperCase()]]) {
      expect(searchFinds(typed, name), `${typed} finds ${name}`).toBe(true);
    }
  });

  it("finds a part, shows everybody when nothing is typed, and never a stranger", () => {
    expect(searchFinds("  nun", "José Nuñez")).toBe(true);
    expect(searchFinds("   ", "José Nuñez")).toBe(true);
    expect(searchFinds("nunes", "José Nuñez")).toBe(false);
    expect(searchFinds("ana", null, undefined, "")).toBe(false);
    expect(foldForSearch(null)).toBe("");
    // A Korean syllable is one character, typed whole or in its parts.
    expect([foldForSearch("\uae40"), foldForSearch("\uae40".normalize("NFD"))]).toEqual(["\uae40", "\uae40"]);
  });

  const people = [{ userId: "a", fullName: "Adrián Washington" }, { userId: "b", fullName: "Rosa Lee" }];

  it("is what the lists use", () => {
    expect(filterMentionCandidates(people, "adrian")).toEqual([people[0]]);
    expect(commandMatches({ label: "Reunión" }, "reunion")).toBe(true);
    expect(filterOptionPickerOptions(people.map(({ userId, fullName }) => ({ id: userId, label: fullName })), "ADRIAN", "").visible.map(({ id }) => id)).toEqual(["a"]);
  });

  it("is what the practice Steward desk uses, as the server does", () => {
    const rows = people.map(({ userId, fullName }) => ({ id: userId, memberName: fullName, title: "", status: "submitted", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", submittedAt: "2026-12-01T00:00:00Z" }));
    for (const page of [pageStewardRequests, pageStewardThreads, pageStewardForms]) {
      expect(JSON.stringify(page(rows, { search: "adrian" })), page.name).toContain("Adrián Washington");
      expect(JSON.stringify(page(rows, { search: "adrian" })), page.name).not.toContain("Rosa Lee");
    }
  });

  // A new list of people that lowers the letters itself would miss accents
  // again. These compare the name of something else.
  const NOT_PEOPLE = {
    "src/components/ChapterRail.jsx": "chapters",
    "src/alt/AltShell.jsx": "chapters",
    "src/features/automation/ConnectedAutomationPages.jsx": "automations",
    "src/views/MemberSupportView.jsx": "programs",
    "src/views/RightsView.jsx": "lessons",
    "apps/mobile/src/components/ChapterRail.tsx": "chapters and channels",
    "apps/mobile/src/features/RightsReferenceLibrary.tsx": "agencies",
    "apps/mobile/src/lib/chapterLifecycle.ts": "a chapter's local number",
  };
  const OWN_COMPARISON = /(?:[nN]ame|full_name|[lL]abel|\.member)\b[^;]{0,240}?\.to(?:Locale)?LowerCase\([^()]*\)\)?\s*\.(?:includes|startsWith|indexOf)\((?!["'`])/u;

  it("is the only one: no list of people compares a name by itself", () => {
    const root = join(import.meta.dirname, "..");
    const found = ["src", "apps/mobile/src", "apps/mobile/app"].flatMap((folder) => readdirSync(join(root, folder), { recursive: true })
      .filter((file) => /\.(?:jsx?|tsx?)$/u.test(file) && !/\.test\./u.test(file))
      .map((file) => join(folder, file)))
      .filter((file) => OWN_COMPARISON.test(readFileSync(join(root, file), "utf8")));
    expect(found.filter((file) => !Object.hasOwn(NOT_PEOPLE, file))).toEqual([]);
    expect(OWN_COMPARISON.test("people.filter((person) => person.fullName.toLowerCase().includes(needle))")).toBe(true);
    expect(OWN_COMPARISON.test("rows.filter((row) => `${row.name} ${row.office}`.toLocaleLowerCase(lang).includes(needle))")).toBe(true);
  });
});
