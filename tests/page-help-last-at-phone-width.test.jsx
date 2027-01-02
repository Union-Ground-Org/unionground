import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageExplainer, PageWithHelp } from "../src/features/pageExplainers/PageExplainer.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TasksView } from "../src/views/TasksView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// At phone width the work comes first: "About this page" closes the page, in
// the markup too, so a keyboard and a screen reader meet it last as well.
let width;
let listeners;
const holds = (query) => {
  const max = /max-width: (\d+)px/.exec(query);
  const min = /min-width: (\d+)px/.exec(query);
  return Boolean(max || min) && (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
};
function setWidth(next) {
  width = next;
  act(() => { for (const listener of listeners) listener({ matches: false }); });
}
beforeEach(() => {
  width = 390;
  listeners = new Set();
  vi.stubGlobal("matchMedia", (query) => ({
    media: query,
    get matches() { return holds(query); },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    addListener: () => {}, removeListener: () => {},
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

/** True when `first` stands before `second` in the document. */
const before = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const help = () => screen.getByRole("complementary", { name: "About this page" });

function Work() {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount(count + 1)}>Work {count}</button>;
}

describe("About this page comes last at phone width", () => {
  it("follows the page up to 767px and leads it from 768px, without rebuilding the page", () => {
    render(<LanguageProvider lang="en"><PageWithHelp help={<PageExplainer pathname="/m/messages" hat="member" />}><Work /></PageWithHelp></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Work 0" }));
    expect(before(screen.getByRole("button", { name: "Work 1" }), help())).toBe(true);
    setWidth(767);
    expect(before(screen.getByRole("button", { name: "Work 1" }), help())).toBe(true);
    setWidth(768);
    expect(before(help(), screen.getByRole("button", { name: "Work 1" }))).toBe(true);
  });

  it("is the last thing in a workspace page", () => {
    window.history.replaceState({}, "", "/m/messages");
    render(<LanguageProvider lang="en"><WorkspacePages view="messages" hat="member" location="/m/messages" navigate={vi.fn()}><Work /></WorkspacePages></LanguageProvider>);
    expect(before(screen.getByRole("button", { name: "Work 0" }), help())).toBe(true);
  });
});

describe("Tasks at phone width", () => {
  const parts = () => ({
    tabs: screen.getByRole("group", { name: "Task views" }),
    search: document.querySelector(".kan-search input"),
    board: document.querySelector('.kan-viewstage[data-view="board"]'),
    also: screen.getByText("Also needs you"),
    archived: screen.getByRole("button", { name: "Archived" }),
  });
  const show = () => render(<LanguageProvider lang="en"><TasksView data={{ ...structuredClone(fallbackData), roles: ["steward"] }} demo
    onProfile={vi.fn()} onLoadArchivedTasks={vi.fn()} onRestoreArchivedTask={vi.fn()} /></LanguageProvider>);

  it("shows the board right after the tabs and the search", () => {
    show();
    const { tabs, search, board, also, archived } = parts();
    for (const [first, second] of [[tabs, search], [search, board], [board, also], [also, archived]]) expect(before(first, second)).toBe(true);
  });

  it("keeps the order of a wider screen", () => {
    width = 1280;
    show();
    const { tabs, board, also, archived } = parts();
    for (const [first, second] of [[archived, tabs], [tabs, also], [also, board]]) expect(before(first, second)).toBe(true);
  });
});
