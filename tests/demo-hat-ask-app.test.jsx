// Tooling ledger 1119 (option C) in the real App, fixture demo at desktop
// width: a staff link the worn role cannot open asks the visitor to pick a
// role, and an ordinary role switch never does (#12674: switchHat
// publishes the new hat before its page lands, and that interim refusal must
// not open the menu over the desk just chosen).
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { primeDemoHat } from "./helpers/demoHat.js";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

function stubDesktopWidth() {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

const realMatchMedia = window.matchMedia;
const ASK = "Pick a role to open this page.";

beforeEach(() => {
  window.history.replaceState({}, "", "/m");
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});

keepKeyboardShortcutsOn();

afterEach(() => {
  window.matchMedia = realMatchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const bar = () => within(document.querySelector(".demo-bar"));
const roleMenu = () => bar().queryByRole("menu", { name: "Switch role" });

describe("demo role ask in the app shell", () => {
  it("asks for a role on a staff link the worn role cannot open, choosing none", async () => {
    stubDesktopWidth();
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/integrations?demo=1");
    render(<App />);
    await act(async () => { await import("../src/views/StewardView.jsx"); });
    const menu = await bar().findByRole("menu", { name: "Switch role" }, { timeout: 5000 });
    expect(bar().getByRole("status")).toHaveTextContent(ASK);
    expect(within(menu).getByRole("menuitemradio", { name: "Admin" })).toHaveAttribute("tabindex", "0");
    expect(bar().getByRole("button", { name: "Switch role, current: Committee" })).toBeInTheDocument();
  });

  it("does not reopen the menu when the visitor switches roles with the top-bar selector", async () => {
    stubDesktopWidth();
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/steward?demo=1");
    render(<App />);
    await act(async () => { await import("../src/views/StewardView.jsx"); });
    expect(await bar().findByRole("button", { name: "Switch role, current: Committee" }, { timeout: 5000 })).toBeInTheDocument();
    for (const [name, view] of [["Advisor", "../src/views/AdvisorView.jsx"], ["Admin", "../src/views/AdminView.jsx"]]) {
      if (!roleMenu()) fireEvent.click(bar().getByRole("button", { name: /Switch role, current:/ }));
      fireEvent.click(within(roleMenu()).getByRole("menuitemradio", { name }));
      await act(async () => { await import(view); });
      expect(await bar().findByRole("button", { name: `Switch role, current: ${name}` }, { timeout: 5000 })).toBeInTheDocument();
      // Let the switch's page land and any effect it schedules run.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      expect(roleMenu()).not.toBeInTheDocument();
      expect(screen.queryByText(ASK)).not.toBeInTheDocument();
    }
  });
});
