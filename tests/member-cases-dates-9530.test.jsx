import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { CasesView } from "../src/views/CasesView.jsx";

// #9530: My cases printed case note times as "Dec 31" in the browser's zone,
// the closed-case tag as a bare month ("Dec"), the due line without its year
// and the recorded outcome as a bare day. Note and outcome moments now read on
// the member's own group clock with the zone named; stored days keep their year.

const NOTE_AT = "2027-01-01T03:30:00Z"; // Dec 31, 2026 in Los Angeles; Jan 1 in UTC
const zones = {
  released: true,
  organization: { timeZone: "America/New_York" },
  chapters: [{ chapterId: "c1", timeZone: "America/Chicago" }],
  units: [],
  memberClock: { chapterId: "c1", timeZone: "America/Los_Angeles" },
};

function memberCase(fields = {}) {
  return {
    id: "case-1", reference: "GR-1", title: "Schedule grievance", type: "Grievance", status: "active", step: "Step 1",
    deadline: "Jan 1, 2027", deadlineValue: "2027-01-01", overdue: false,
    updates: [{ id: "n1", body: "Filed the step one letter.", created_at: NOTE_AT }], files: [], ...fields,
  };
}

function renderCases(lang, cases, { desktop = false, withZones = true, caseworkApi = null } = {}) {
  const view = <CasesView desktop={desktop} caseworkApi={caseworkApi} data={{ member: { id: "m1", chapterId: "c1" }, cases }} />;
  return render(<LanguageProvider lang={lang}>{withZones ? <GroupTimeZonesProvider value={{ zones }}>{view}</GroupTimeZonesProvider> : view}</LanguageProvider>);
}

// The due day is ahead on this pinned day; only the calendar is held, timers run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T04:00:00Z") });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("My cases dates (#9530)", () => {
  it.each([
    ["en", "Dec 31, 2026, 7:30 PM PST", "Due Jan 1, 2027"],
    ["es", "31 dic 2026, 7:30 p. m. PST", "Vence 1 ene 2027"],
  ])("names a %s note time on the member's own clock and the due day with its year", (lang, noteTime, due) => {
    const view = renderCases(lang, [memberCase()]);
    // #12758 area 2: both looks show the Fern case cards; the Latest note's time.
    expect(view.container.querySelector(".fern-case__note time")).toHaveTextContent(noteTime);
    expect(view.container.textContent).toContain(due);
  });

  it("names the desktop Latest note time with its zone, Eastern until a group clock is delivered", () => {
    const view = renderCases("en", [memberCase()], { desktop: true, withZones: false });
    expect(view.container.querySelector(".fern-case__note time")).toHaveTextContent("Dec 31, 2026, 10:30 PM EST");
  });

  it.each([
    // #9530, the #12311 read: the tag names the date it shows.
    ["en", "Last note Dec 2026", "Deadline Mar 2025"],
    ["es", "Última nota dic 2026", "Plazo mar 2025"],
  ])("tags %s closed cases with their month and year", (lang, noted, undatedByNote) => {
    const closed = [
      memberCase({ id: "closed-1", reference: "GR-C1", title: "Closed with a note", status: "resolved" }),
      memberCase({ id: "closed-2", reference: "GR-C2", title: "Closed with a date only", status: "resolved", updates: [], deadlineValue: "2025-03-10" }),
      memberCase({ id: "closed-3", reference: "GR-C3", title: "Closed with no date", status: "resolved", updates: [], deadlineValue: "" }),
      // A padded stored day is trimmed once: it tags its month instead of throwing.
      memberCase({ id: "closed-4", reference: "GR-C4", title: "Closed with a padded date", status: "resolved", updates: [], deadlineValue: " 2025-03-10 " }),
    ];
    for (const desktop of [false, true]) {
      const view = renderCases(lang, closed, { desktop });
      // The Fern closed row reads "reference · status · tag"; a case with no date has no tag.
      const tags = [...view.container.querySelectorAll(".fern-cases__closed small")].map((node) => node.textContent.split(" · ")[2]).filter(Boolean);
      expect(tags).toEqual([noted, undatedByNote, undatedByNote]);
      cleanup();
    }
  });

  it.each([
    ["en", "Recorded Nov 6, 2026, 7:00 AM PST"],
    ["es", "Registrado el 6 nov 2026, 7:00 a. m. PST"],
  ])("names the %s recorded outcome time on the member's own clock", async (lang, recorded) => {
    window.history.replaceState({}, "", "/m/cases?case=case-1");
    const loadCaseOutcome = vi.fn().mockResolvedValue({ outcome: "settled", summary: "Back pay restored.", recordedAt: "2026-11-06T15:00:00Z", updatedAt: "2026-11-06T15:00:00Z" });
    renderCases(lang, [memberCase({ status: "resolved", updates: [] })], { caseworkApi: { loadCaseOutcome } });
    const dialog = await screen.findByRole("dialog", { name: "Schedule grievance" });
    const block = await waitFor(() => { const node = dialog.querySelector(".case-outcome"); if (!node) throw new Error("no outcome"); return node; });
    expect(await within(block).findByText((_, node) => node?.tagName === "SMALL" && node.textContent === ` · ${recorded}`)).toBeInTheDocument();
  });
});
