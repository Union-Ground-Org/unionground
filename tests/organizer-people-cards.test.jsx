import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { OrganizerPeopleCards } from "../src/components/organizer/OrganizerPeopleCards.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

afterEach(cleanup);

const people = [
  { id: "one", name: "Amina Reed", role: "Worker", chapter: "North", stage: "Contacted", lastContactAt: "2026-12-08T18:00:00Z", timeZone: "America/Chicago", nextStep: "Arrange a meeting", needsFollowUp: true },
  { id: "two", name: "Luis Chen", role: "Steward", chapter: "South", stage: "Invited", nextStep: "Send meeting details", needsFollowUp: false },
  { id: "three", name: "Jo Rivera", role: "Worker", chapter: "North", stage: "Invited", needsFollowUp: true },
];
const goal = { label: "Conversations", completed: 30, target: 50 };
function draw(props = {}, lang = "en") {
  return render(<LanguageProvider lang={lang}><OrganizerPeopleCards people={people} goal={goal} {...props} /></LanguageProvider>);
}

describe("Coordinator people cards (fictional Kit presentation)", () => {
  it("shows named facts, group-zone moments and a labelled numeric goal", () => {
    draw();
    const card = screen.getByRole("article", { name: "Amina Reed" });
    expect(within(card).getByText("Arrange a meeting")).toBeTruthy();
    expect(within(card).getByText(/Dec 8, 2026.*12:00 PM.*CST/)).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Conversations" }).getAttribute("value")).toBe("30");
    expect(screen.getByText("30 of 50 · 60%" )).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByText("No contact recorded")).toHaveLength(2);
    expect(screen.getByText("No next step recorded")).toBeTruthy();
  });

  it("combines chapter, stage and follow-up filters, marks selection in words, and clears a no-match result", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "North · 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Contacted · 1" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /North.*Selected/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Needs follow-up · 2" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "South · 1" }));
    expect(screen.getByText("No people match these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it.each(["loading", "error", "revoked"])("hides stale people and goal during %s", (status) => {
    const retry = vi.fn();
    draw({ status, onRetry: retry });
    expect(screen.queryByText("Amina Reed")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    if (status === "error") {
      expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(retry).toHaveBeenCalledOnce();
    } else expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("distinguishes an empty list from a failed load and invents no zero goal", () => {
    draw({ people: [], goal: null });
    expect(screen.getByText(SPOKEN).textContent).toContain("No people in this list yet.");
    expect(screen.getByText("No goal set")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it.each([
    [{ label: "Conversations", completed: 0, target: 50 }, "0 of 50 · 0%", "0"],
    [{ label: "Conversations", completed: 60, target: 50 }, "60 of 50 · 120%", "50"],
  ])("preserves the real numerator and bounds the bar", (value, words, bar) => {
    draw({ goal: value });
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("value")).toBe(bar);
  });

  it.each([{ target: 0, completed: 10 }, { target: 50, completed: -1 }, { target: 50, completed: Number.NaN }])("does not turn an invalid goal into progress", (value) => {
    draw({ goal: value });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("No goal set")).toBeTruthy();
  });

  it("withholds every goal number when the read says Hidden", () => {
    draw({ goal: { ...goal, hidden: true } });
    expect(screen.getByText("Hidden: this goal includes a group below the privacy minimum.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/30 of 50/)).toBeNull();
  });

  it("keeps retry honest when no handler was supplied", () => {
    draw({ status: "error" });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names missing identity facts and an untitled goal without inventing values", () => {
    draw({ people: [{ id: "unset", name: "Jo Rivera" }], goal: { completed: 1, target: 5 } });
    expect(screen.getByText("No role recorded · No campaign recorded")).toBeTruthy();
    expect(screen.getByText("No stage recorded")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "List goal" })).toBeTruthy();
    expect(screen.getByText("1 of 5 · 20%")).toBeTruthy();
  });

  it("lets a person remove just one filter without clearing the others", () => {
    draw();
    const chapterFilters = screen.getByRole("group", { name: "Campaign" });
    const stageFilters = screen.getByRole("group", { name: "Stage" });
    fireEvent.click(within(chapterFilters).getByRole("button", { name: "North · 2" }));
    fireEvent.click(within(stageFilters).getByRole("button", { name: "Contacted · 1" }));
    fireEvent.click(within(stageFilters).getByRole("button", { name: "All · 3" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    const followUp = screen.getByRole("button", { name: "Needs follow-up · 2" });
    fireEvent.click(followUp);
    fireEvent.click(followUp);
    expect(followUp.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(chapterFilters).getByRole("button", { name: "All · 3" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("speaks Spanish for filters, statuses, facts and progress", () => {
    draw({}, "es");
    expect(screen.getByRole("group", { name: "Campaña" })).toBeTruthy();
    expect(screen.getByText("30 de 50 · 60%" )).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Necesita seguimiento · 2" }));
    expect(screen.getByRole("button", { name: /Necesita seguimiento.*Seleccionado/ })).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it.each([["en", "1 person shown"], ["es", "1 persona mostrada"]])("uses the singular for one visible person in %s", (lang, sentence) => {
    draw({ people: people.slice(0, 1) }, lang);
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("uses caller-approved counts verbatim, including zero, instead of counting the local page", () => {
    draw({ filterCounts: { total: 80, chapter: { North: 42, South: 38 }, stage: { Contacted: 50, Invited: 30 }, needsFollowUp: 0 } });
    expect(within(screen.getByRole("group", { name: "Campaign" })).getByRole("button", { name: "North · 42" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Contacted · 50" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Needs follow-up · 0" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /All · 80\s*· Selected/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "North · 42" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /North · 42\s*· Selected/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it.each([null, {}, { total: 25, chapter: { North: null, South: -1 }, stage: { Contacted: 1.5, Invited: Number.NaN }, needsFollowUp: true }])("never reconstructs withheld, missing or invalid supplied counts from people", (filterCounts) => {
    draw({ filterCounts });
    expect(screen.getByRole("button", { name: "North · Hidden" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invited · Hidden" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Needs follow-up · Hidden" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "North · 2" })).toBeNull();
    expect(screen.getByText("Some counts are hidden to protect small groups.")).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("labels withheld counts and their reason in Spanish", () => {
    draw({ filterCounts: null }, "es");
    expect(screen.getByRole("button", { name: "North · Oculto" })).toBeTruthy();
    expect(screen.getByText("Algunos recuentos se ocultan para proteger a los grupos pequeños.")).toBeTruthy();
  });

  it.each([
    ["en", "Showing authorized people.", /people shown|person shown/i],
    ["es", "Mostrando personas autorizadas.", /personas mostradas|persona mostrada/i],
  ])("withholds the numeric shown-people status in %s when any filter count is withheld", (lang, hiddenStatus, numericPattern) => {
    draw({ filterCounts: { total: 40, chapter: { North: 40, South: 0 }, stage: { Contacted: null, Invited: null }, needsFollowUp: 40 } }, lang);
    const statuses = [...screen.getAllByRole("status"), ...screen.getAllByText(SPOKEN)].map((node) => node.textContent);
    expect(statuses).toContain(hiddenStatus);
    for (const status of statuses) expect(status).not.toMatch(numericPattern);
  });
});
