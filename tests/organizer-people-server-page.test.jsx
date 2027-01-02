import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { OrganizerPeopleCards } from "../src/components/organizer/OrganizerPeopleCards.jsx";

afterEach(cleanup);
const person = { id: "member-1", name: "Amina Reed", chapter: "North", stage: "Contacted" };
const page = {
  filters: { chapter: null, stage: null, followUp: false },
  chapters: [{ value: "chapter-1", label: "North" }],
  stages: [{ value: "stage-1", label: "Contacted" }, { value: "stage-2", label: "Invited" }],
  onFiltersChange: vi.fn(), onNext: vi.fn(), onFirst: vi.fn(), hasMore: true, first: false,
};
const draw = (props = {}, lang = "en") => render(<LanguageProvider lang={lang}><OrganizerPeopleCards people={[person]} page={page} {...props} /></LanguageProvider>);

describe("server-paged People surface", () => {
  it("never invents complete-list counts from the visible page", () => {
    draw({ goal: { completed: 30, target: 50 } });
    expect(screen.queryByRole("button", { name: /North · 1/ })).toBeNull();
    expect(screen.getByRole("button", { name: "North · Hidden" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invited · Hidden" })).toBeTruthy();
    expect(screen.getByText("Goal for the whole list, including people outside this page and these filters.")).toBeTruthy();
  });

  it("delegates stable filter IDs, pagination and editing instead of narrowing a partial page", () => {
    const changed = vi.fn(); const next = vi.fn(); const first = vi.fn(); const edit = vi.fn();
    draw({ page: { ...page, onFiltersChange: changed, onNext: next, onFirst: first }, onEdit: edit });
    fireEvent.click(screen.getByRole("button", { name: "Invited · Hidden" }));
    expect(changed).toHaveBeenCalledWith({ chapter: null, stage: "stage-2", followUp: false });
    expect(screen.getByRole("article", { name: "Amina Reed" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next people" }));
    fireEvent.click(screen.getByRole("button", { name: "First people" }));
    fireEvent.click(screen.getByRole("button", { name: "Update Amina Reed" }));
    expect(next).toHaveBeenCalledOnce(); expect(first).toHaveBeenCalledOnce(); expect(edit).toHaveBeenCalledWith(person);
  });

  it("keeps the selected filter and clear control on an empty server page", () => {
    const changed = vi.fn();
    draw({ people: [], page: { ...page, filters: { chapter: null, stage: "stage-2", followUp: true }, onFiltersChange: changed, first: true, hasMore: false } });
    expect(screen.getByText("No people match these filters.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Invited.*Selected/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(changed).toHaveBeenCalledWith({ chapter: null, stage: null, followUp: false });
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("offers no filters and calls nothing hidden on a list with nobody on it", () => {
    draw({ people: [], page: { ...page, first: true, hasMore: false } });
    expect(screen.getByText("No people in this list yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Hidden|hidden|these filters/)).toBeNull();
  });

  it("keeps the way back and the hidden counts on an empty later page", () => {
    draw({ people: [], page: { ...page, first: false, hasMore: false } });
    expect(screen.getByRole("button", { name: "First people" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invited · Hidden" })).toBeTruthy();
  });

  it("uses only approved ID-keyed counts and hides all page controls during revocation", () => {
    const { rerender } = draw({ filterCounts: { total: 60, chapter: { "chapter-1": 60 }, stage: { "stage-1": 30, "stage-2": 30 }, needsFollowUp: null } });
    expect(screen.getByRole("button", { name: "Contacted · 30" })).toBeTruthy();
    rerender(<LanguageProvider lang="en"><OrganizerPeopleCards people={[person]} page={page} status="revoked" onEdit={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull();
  });

  it("supplies Spanish page and update controls without English text matching", () => {
    draw({ onEdit: vi.fn() }, "es");
    expect(screen.getByRole("button", { name: "Actualizar a Amina Reed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Personas siguientes" })).toBeTruthy();
    expect(screen.getByText(/Meta de toda la lista/)).toBeTruthy();
  });
});
