// Tooling ledger 1501: the member Home board is drawn in stages (the plain
// board, then the interactive one from its own chunk), and each step draws the
// board afresh. Keyboard focus inside a card used to be dropped there; the
// board now puts it back on the same card's same control, and leaves focus the
// person moved elsewhere alone.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { HomeBoard } from "../src/features/memberHome/HomeBoard.jsx";
import { useHomeLayout } from "../src/features/memberHome/useHomeLayout.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CARDS = [
  { key: "overview", size: "wide", node: <section aria-label="Overview card"><a href="#overview">Open overview</a></section> },
  { key: "tasks", node: <section aria-label="Tasks card"><button type="button">First task</button><button type="button">Keep this task</button></section> },
];

function Board({ api }) {
  const layout = useHomeLayout(api);
  return <><input aria-label="Search the page" /><HomeBoard cards={CARDS} defaultOrder={["overview", "tasks"]} layout={layout} /></>;
}

// The layout read answers only when the test lets it, so focus can be placed on
// the plain board first.
function deferredApi() {
  let answer;
  const opened = new Promise((resolve) => { answer = resolve; });
  return {
    api: {
      open: vi.fn(() => opened),
      save: vi.fn(async (order) => ({ order, customized: true, offerSimpleForm: false })),
      reset: vi.fn(async () => ({ order: null, customized: false, offerSimpleForm: false })),
    },
    answer: () => answer({ order: null, customized: false, offerSimpleForm: false }),
  };
}

const interactive = () => screen.findByRole("button", { name: "Options for My tasks" });

describe("Home board focus across its stages", () => {
  it("puts focus back on the same card's control once the interactive board is in place", async () => {
    const { api, answer } = deferredApi();
    render(<LanguageProvider lang="en"><Board api={api} /></LanguageProvider>);
    const before = screen.getByRole("button", { name: "Keep this task" });
    act(() => { before.focus(); });
    expect(document.activeElement).toBe(before);
    await act(async () => { answer(); });
    await interactive();
    const after = screen.getByRole("button", { name: "Keep this task" });
    await waitFor(() => expect(document.activeElement).toBe(after));
    // The plain board's element was replaced; focus followed the control.
    expect(after.isConnected).toBe(true);
  });

  it("leaves alone focus the person moved out of the board during the switch", async () => {
    const { api, answer } = deferredApi();
    render(<LanguageProvider lang="en"><Board api={api} /></LanguageProvider>);
    act(() => { screen.getByRole("button", { name: "Keep this task" }).focus(); });
    const search = screen.getByRole("textbox", { name: "Search the page" });
    act(() => { search.focus(); });
    await act(async () => { answer(); });
    await interactive();
    expect(document.activeElement).toBe(search);
  });

  it("does nothing when focus was outside the board", async () => {
    const { api, answer } = deferredApi();
    render(<LanguageProvider lang="en"><Board api={api} /></LanguageProvider>);
    await act(async () => { answer(); });
    await interactive();
    expect(document.activeElement).toBe(document.body);
  });
});
