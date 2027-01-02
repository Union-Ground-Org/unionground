import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ANALYTICS_EXPLORER_PAGE_SIZE } from "../src/features/analytics/index.js";
import { AnalyticsExplorerPanel } from "../src/features/analytics/ui/AnalyticsParityPanels.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

function member(index, overrides = {}) {
  return {
    id: `member-${index}:chapter-a`,
    name: `Worker ${String(index).padStart(2, "0")}`,
    chapterId: "chapter-a",
    chapterName: "North Chapter",
    overallScore: 50,
    attention: "steady",
    ...overrides,
  };
}

function workspace(count) {
  return {
    state: "ready",
    chapters: [{ chapterId: "chapter-a", chapterName: "North Chapter" }],
    members: Array.from({ length: count }, (_, index) => member(index + 1)),
  };
}

function bodyRows() {
  const [, body] = screen.getAllByRole("rowgroup");
  return within(body).getAllByRole("row");
}

describe("MI1 analytics Explorer member table paging", () => {
  it("renders one bounded page of members with a pager instead of every filtered row", () => {
    render(<AnalyticsExplorerPanel workspace={workspace(61)} />);
    expect(bodyRows()).toHaveLength(ANALYTICS_EXPLORER_PAGE_SIZE);
    const pager = screen.getByRole("navigation", { name: "Worker pages" });
    expect(within(pager).getByLabelText("Worker pages")).toHaveTextContent("Page 1 of 3");
    expect(within(pager).queryByText(SPOKEN)).toBeNull();
    expect(within(pager).getByRole("button", { name: "Previous page" })).toBeDisabled();

    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(within(pager).getByText(SPOKEN)).toHaveTextContent("Page 3 of 3");
    expect(bodyRows()).toHaveLength(11);
    expect(screen.getByRole("button", { name: "Worker 61" })).toBeInTheDocument();
    expect(within(pager).getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("returns to the first page when a filter changes and keeps the selected member's detail", () => {
    render(<AnalyticsExplorerPanel workspace={workspace(61)} />);
    fireEvent.click(screen.getByRole("button", { name: "Worker 03" }));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("heading", { name: "Worker 03" })).toBeInTheDocument();
    expect(screen.getByLabelText("Worker pages", { selector: "p" })).toHaveTextContent("Page 2 of 3");

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Worker" } });
    expect(screen.getByLabelText("Worker pages", { selector: "p" })).toHaveTextContent("Page 1 of 3");
    // The search speaks, not the page it put back.
    expect(screen.getByLabelText("Worker pages", { selector: "p" })).not.toHaveAttribute("aria-live");
    expect(screen.getByRole("button", { name: "Worker 01" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Worker 03" })).toBeInTheDocument();
  });

  it.each([
    ["en", "No workers match your search or filters.", "No authorized records are available yet."],
    ["es", "Ningún trabajador coincide con tu búsqueda o tus filtros.", "Todavía no hay registros autorizados."],
  ])("announces no matches without saying the authorized roster is empty (%s)", (lang, noMatches, noRecords) => {
    const view = render(<AnalyticsExplorerPanel workspace={workspace(2)} lang={lang} />);
    const announcement = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
    const search = screen.getByRole("searchbox");
    search.focus();
    fireEvent.change(search, { target: { value: "No matching member" } });

    expect(screen.getByText(noMatches)).toBe(announcement);
    expect(screen.queryByText(noRecords)).not.toBeInTheDocument();
    expect(search).toHaveFocus();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "" } });
    expect(bodyRows()).toHaveLength(2);
    expect(announcement).toBeEmptyDOMElement();

    view.rerender(<AnalyticsExplorerPanel workspace={workspace(0)} lang={lang} />);
    expect(announcement).toHaveTextContent(noRecords);
  });

  it("also announces no matches when a support signal excludes the loaded rows", () => {
    render(<AnalyticsExplorerPanel workspace={workspace(2)} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Support signal" }), { target: { value: "urgent" } });
    expect(screen.getByText("No workers match your search or filters.")).toHaveAttribute("aria-live", "polite");
  });

  it("shows no pager when the members fit on one page", () => {
    render(<AnalyticsExplorerPanel workspace={workspace(ANALYTICS_EXPLORER_PAGE_SIZE)} />);
    expect(bodyRows()).toHaveLength(ANALYTICS_EXPLORER_PAGE_SIZE);
    expect(screen.queryByRole("navigation", { name: "Worker pages" })).not.toBeInTheDocument();
  });
});
