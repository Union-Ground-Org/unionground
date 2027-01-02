import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { engagementApi } from "../src/features/engagement/api.js";

// BUG-UG-WEB-ENGAGEMENT-CHANNEL-CARDS-OMIT-CHAPTER-20261002.
//
// Every chapter has the same four spaces, so the Channels tab drew about 80
// identical cards and staff could not tell the chapters apart. The snapshot now names each space's chapter: the cards are grouped
// by chapter and every card names its chapter.

const client = {};
const space = (chapterId, chapterName, name, index) => ({
  spaceId: `${chapterId}-${index}`,
  name,
  chapterId,
  chapterName,
  postingMode: "members",
  slowModeSeconds: 0,
  approvalsRequired: false,
});
const NAMES = ["Actions & turnout", "Contract talk", "General", "Organizing"];
const channels = [
  ...NAMES.map((name, index) => space("harborview", "Harborview Care United", name, index)),
  ...NAMES.map((name, index) => space("boston", "Eastgate Dispatch", name, index)),
];

async function renderChannels(snapshotChannels, lang = "en") {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: snapshotChannels });
  render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
  await screen.findByTestId("staff-engagement");
  fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Canales" : "Channels" }));
}

beforeEach(() => {
  vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("engagement channel cards name their chapter", () => {
  it.each(["en", "es"])("uses distinct package week and poll icons in %s", async (lang) => {
    await renderChannels([], lang);
    const tabs = document.querySelector(".eng-tabs");
    const weekly = within(tabs).getByRole("button", { name: lang === "es" ? "Preguntas semanales" : "Weekly pool" });
    const polls = within(tabs).getByRole("button", { name: lang === "es" ? "Votaciones en vivo" : "Live polls" });
    expect(weekly.querySelector('[data-rail-icon="week"]')).not.toBeNull();
    expect(polls.querySelector('[data-rail-icon="poll"]')).not.toBeNull();
    expect(new Set([...tabs.querySelectorAll("svg")].map((icon) => icon.innerHTML)).size).toBe(6);
  });
  it("labels two same-named spaces with their chapters so they are distinguishable", async () => {
    await renderChannels(channels);
    const harborview = screen.getByRole("article", { name: "Actions & turnout, Harborview Care United" });
    const boston = screen.getByRole("article", { name: "Actions & turnout, Eastgate Dispatch" });
    expect(harborview).not.toBe(boston);
    expect(within(harborview).getByText("Campaign: Harborview Care United")).toBeInTheDocument();
    expect(within(boston).getByText("Campaign: Eastgate Dispatch")).toBeInTheDocument();
    expect(screen.getAllByRole("article", { name: /^Actions & turnout, / })).toHaveLength(2);
  });

  it("groups the cards by chapter, the first group open and the rest collapsed", async () => {
    await renderChannels(channels);
    const groups = [...document.querySelectorAll("details.eng-channel-group")];
    expect(groups.map((group) => group.querySelector("summary").getAttribute("aria-label"))).toEqual(["Harborview Care United (4)", "Eastgate Dispatch (4)"]);
    for (const group of groups) {
      const header = group.querySelector("summary");
      expect(within(header).getByText("4")).toHaveClass("sg-chip");
      expect(header.lastElementChild).toHaveAttribute("data-rail-icon", "chev-right");
    }
    expect(groups.map((group) => group.open)).toEqual([true, false]);
    for (const [group, chapter] of [[groups[0], "Harborview Care United"], [groups[1], "Eastgate Dispatch"]]) {
      const cards = within(group).getAllByRole("article");
      expect(cards).toHaveLength(4);
      expect(cards.every((card) => card.getAttribute("aria-label").endsWith(`, ${chapter}`))).toBe(true);
    }
    expect(screen.getByRole("article", { name: "General, Eastgate Dispatch" })).not.toBeVisible();
    fireEvent.click(groups[1].querySelector("summary"));
    expect(screen.getByRole("article", { name: "General, Eastgate Dispatch" })).toBeVisible();
  });

  it("keeps the flat list for a snapshot that carries no chapter", async () => {
    await renderChannels(channels.slice(0, 2).map(({ chapterId: _id, chapterName: _name, ...rest }) => rest));
    expect(document.querySelector("details.eng-channel-group")).toBeNull();
    expect(screen.getByRole("heading", { name: "Actions & turnout" })).toBeVisible();
    expect(screen.queryByText(/^Campaign:/)).toBeNull();
  });

  it("names the chapter in Spanish", async () => {
    await renderChannels(channels, "es");
    expect(screen.getByRole("article", { name: "General, Eastgate Dispatch" })).toBeInTheDocument();
    expect(screen.getAllByText("Campaña: Harborview Care United")).toHaveLength(4);
  });
});
