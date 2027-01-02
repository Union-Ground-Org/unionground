// #13140 (#13500): the command palette, the chapter flyout
// and the desktop rail load in their own chunks. One whose chunk will not load
// (offline, or a deploy renamed it) is left out; the rest of the signed-in
// shell keeps working instead of falling to the member app's failure screen.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Component, Suspense, lazy } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetKeyboardShortcutsForTests } from "../src/lib/keyboardShortcuts.js";
import { turnOnKeyboardShortcuts } from "./helpers/keyboardShortcuts.js";

const failing = vi.hoisted(() => ({ parts: new Set() }));
function chunkFailure(name) {
  return new TypeError(`Failed to fetch dynamically imported module: /assets/${name}-old.js`);
}
// The module loads, but reading the part throws the browser's chunk error, as
// a rejected dynamic import does for the lazy part that reads it.
vi.mock("../src/components/CommandPalette.jsx", async (importOriginal) => {
  const real = await importOriginal();
  return { get CommandPalette() { if (failing.parts.has("CommandPalette")) throw chunkFailure("CommandPalette"); return real.CommandPalette; } };
});
vi.mock("../src/components/ChapterRail.jsx", async (importOriginal) => {
  const real = await importOriginal();
  return {
    get ChapterRail() { if (failing.parts.has("ChapterRail")) throw chunkFailure("ChapterRail"); return real.ChapterRail; },
    get ChapterCatalogWorkspace() { return real.ChapterCatalogWorkspace; },
  };
});
vi.mock("../src/components/DesktopRail.jsx", async (importOriginal) => {
  const real = await importOriginal();
  return { get DesktopRail() { if (failing.parts.has("DesktopRail")) throw chunkFailure("DesktopRail"); return real.DesktopRail; } };
});

const { OptionalPartBoundary } = await import("../src/components/ChunkBoundary.jsx");

beforeEach(() => {
  failing.parts.clear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/m");
  window.scrollTo = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture")));
  vi.stubGlobal("matchMedia", (query) => ({
    media: query, matches: query.includes("min-width: 1024px"),
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("OptionalPartBoundary", () => {
  class Outer extends Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(error) { return { error }; }
    render() { return this.state.error ? <p>outer caught {this.state.error.message}</p> : this.props.children; }
  }

  it("leaves out a part whose chunk will not load and keeps its neighbours", async () => {
    const Part = lazy(() => Promise.reject(chunkFailure("Part")));
    render(
      <Outer>
        <OptionalPartBoundary fallback={<span>placeholder</span>}><Suspense fallback={null}><Part /></Suspense></OptionalPartBoundary>
        <p>the rest of the shell</p>
      </Outer>,
    );
    expect(await screen.findByText("placeholder")).toBeInTheDocument();
    expect(screen.getByText("the rest of the shell")).toBeInTheDocument();
    expect(screen.queryByText(/outer caught/)).toBeNull();
  });

  it("passes a render crash on to the boundary above", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    function Crash() { throw new Error("render crash"); }
    try {
      render(<Outer><OptionalPartBoundary><Crash /></OptionalPartBoundary></Outer>);
      expect(await screen.findByText("outer caught render crash")).toBeInTheDocument();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("the signed-in shell when an optional part's chunk will not load", () => {
  // One render: the lazy parts keep a failed or loaded state for the module's
  // life, and a module reset would load a second React.
  it("keeps the rail's column, the page and the open request when the palette, the flyout and the rail all fail", async () => {
    for (const part of ["CommandPalette", "ChapterRail", "DesktopRail"]) failing.parts.add(part);
    const app = await import("../src/App.jsx");
    const loaded = await Promise.all([app.preloadMemberHome(), app.preloadSignedInShell()]);
    // Rail, flyout, catalog workspace, palette, requests panel, record actions.
    expect(loaded[1]).toEqual([false, false, true, false, true, true]);
    render(<app.App />);
    // Past lazyView's one retry (600 ms), so each part has failed for good.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
    expect(document.querySelector('.desktop-rail[aria-hidden="true"]')).not.toBeNull();
    expect(document.querySelector(".desktop-rail[data-render-mode]")).toBeNull();
    expect(document.getElementById("main-content")).not.toBeNull();
    // A Search entry's open request (the top bar's, say) breaks nothing.
    act(() => { window.dispatchEvent(new Event("sg:open-command-palette")); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.getElementById("main-content")).not.toBeNull();
    expect(document.querySelector(".command-palette")).toBeNull();
    // Ledger 1393: with the palette gone for this page, Ctrl/Cmd-K is the
    // browser's again, even for a member who turned Keyboard shortcuts on.
    const stopShortcuts = turnOnKeyboardShortcuts();
    const press = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true, bubbles: true });
    act(() => { window.dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(false);
    stopShortcuts();
    resetKeyboardShortcutsForTests();
    // One banner says so and offers the reload that fetches them again.
    const banner = screen.getByText("Part of the app didn't load. Check your connection, then try again.").closest('[role="alert"]');
    expect(banner).not.toBeNull();
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
