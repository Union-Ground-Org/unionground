import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { primeDemoData } from "../src/data/demoData.js";
import { primeDemoHat } from "./helpers/demoHat.js";

// Frontend for the 20260728 data layer: the desktop dashboard tiles, the case
// assignee line, and the steward rail badge. The honesty contract under test: every surface renders
// ONLY when its backing value exists, and falls back to the pre-slice real
// equivalents — never to an invented number — when it does not.

function stubMatchMedia(matches) {
  const listeners = new Set();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches,
    media: query,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
    addListener: (fn) => listeners.add(fn),
    removeListener: (fn) => listeners.delete(fn),
  }));
  return listeners;
}

const realMatchMedia = window.matchMedia;

beforeEach(() => {
  window.history.replaceState({}, "", "/m");
  window.scrollTo = vi.fn();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  primeDemoData(fallbackData);
});

afterEach(() => {
  window.matchMedia = realMatchMedia;
  primeDemoData(fallbackData);
});

// Union Ground has no points economy and no campaign league table: Home's own
// card shows what the worker did this quarter in words, and the points, tier,
// actions-YTD and banded-standing figures never render, even when a payload
// still carries their fields.
describe("the Home card of the worker's own quarter", () => {
  // Home says "No points, quotas …" in words; no figure of them may appear.
  const RETIRED = /Actions YTD|(?:Chapter|Campaign) standing|Total points|Top 25%|\bpts\b|\d\s+points?\b|\bTier \d|50-99/;
  const card = async () => within((await screen.findByRole("heading", { name: "Your quarter" }, { timeout: 8_000 })).closest(".member-vitals"));

  it.each([["desktop", true], ["phone", false]])("names meetings, votes and surveys and no points or standing on a %s", async (_size, desktop) => {
    stubMatchMedia(desktop);
    render(<App />);
    const quarter = await card();
    for (const label of ["Meetings attended", "Votes cast", "Surveys answered"]) expect(quarter.getByText(label, { selector: "strong" })).toBeInTheDocument();
    expect(document.querySelector("main").textContent).not.toMatch(RETIRED);
  });

  it("shows no points, tier or standing even when a payload carries those fields", async () => {
    stubMatchMedia(true);
    primeDemoData({
      ...fallbackData,
      rewards: { totalPoints: 1240, tierName: "Organizer", actionsYtd: 41 },
      chapterStanding: { enoughData: true, band: "top_25", period: "2026 Q2", cohortBand: "50-99" },
    });
    render(<App />);
    await card();
    const home = document.querySelector("main").textContent;
    expect(home).not.toMatch(RETIRED);
    expect(home).not.toMatch(/1,?240/);
  });
});

describe("case assignees", () => {

  it("renders no assignee line for an unassigned issue", async () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/m/cases");
    const unassigned = {
      ...fallbackData,
      cases: fallbackData.cases.map((item) => ({ ...item, stewardName: "", coordinatorName: "" })),
    };
    primeDemoData(unassigned);
    render(<App />);
    const TITLE = fallbackData.cases[0].title;
    const card = within(await screen.findByRole("article", { name: TITLE }));
    expect(card.getByText(fallbackData.cases[0].reference)).toBeVisible();
    expect(card.queryByText(/Steward|Coordinator|Campaign lead|Sam Okafor|Jordan Patel/)).not.toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: TITLE }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(document.querySelector(".case-assignees")).toBeNull();
  });
});

describe("steward rail badge", () => {
  // The desk lives under the Committee role on the SAMPLE origin, so each pin
  // opens demo mode and wears that hat before reading the link.
  const wearStewardHat = () => {
    const bar = within(document.querySelector(".demo-bar"));
    fireEvent.click(bar.getByRole("button", { name: "Switch role, current: Worker" }));
    fireEvent.click(bar.getByRole("menuitemradio", { name: "Committee" }));
  };

  it("sums the desk counts on the Committee desk", () => {
    stubMatchMedia(true);
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m?demo=1");
    primeDemoData({
      ...fallbackData,
      roles: ["steward"],
      stewardBadges: { openRequests: 3, formsInbox: 1 },
    });
    render(<App />);
    wearStewardHat();
    const casework = screen.getByRole("link", { name: "Committee desk 4", exact: true });
    const badge = casework.querySelector(".rail-badge");
    expect(badge).not.toBeNull();
    expect(badge.textContent).toBe("4");
  });

  it("renders no badge when the counts are absent — never a fake zero", () => {
    stubMatchMedia(true);
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m?demo=1");
    primeDemoData({ ...fallbackData, roles: ["steward"] });
    render(<App />);
    wearStewardHat();
    // Worker items (Issues, Forms) may carry their own data-derived badges;
    // the pin here is that the desk shows none without the steward RPC.
    const casework = screen.getByRole("link", { name: "Committee desk" });
    expect(casework.querySelector(".rail-badge")).toBeNull();
  });
});
