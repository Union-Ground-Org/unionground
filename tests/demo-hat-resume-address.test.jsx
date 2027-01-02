// Tooling ledger 1174: on the demo desktop, a role switch that resumes a
// refused page (pendingDeskRouteRef) opened the page but left the previous
// desk's address in the address bar. The real App runs on the fixture demo at
// desktop width; the address bar is window.location.
import { act, fireEvent, render, within } from "@testing-library/react";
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

async function chooseRole(name) {
  if (!bar().queryByRole("menu", { name: "Switch role" })) {
    fireEvent.click(bar().getByRole("button", { name: /Switch role, current:/ }));
  }
  fireEvent.click(within(bar().getByRole("menu", { name: "Switch role" })).getByRole("menuitemradio", { name }));
  expect(await bar().findByRole("button", { name: `Switch role, current: ${name}` }, { timeout: 5000 })).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
}

describe("a role switch that resumes a refused page", () => {
  it("shows the resumed page's address, not the previous desk's", async () => {
    stubDesktopWidth();
    primeDemoHat("steward");
    // Steward cannot open Integrations (Admin and VP only): the link is refused
    // to the Steward desk and remembered for the Admin desk.
    window.history.replaceState({}, "", "/m/integrations?demo=1");
    render(<App />);
    await act(async () => { await import("../src/views/StewardView.jsx"); });
    expect(await bar().findByRole("button", { name: "Switch role, current: Committee" }, { timeout: 5000 })).toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(window.location.pathname).toBe("/m/steward");

    await chooseRole("Admin");
    expect(await within(document.querySelector("main") ?? document.body).findByRole("heading", { level: 1, name: "Connected services" }, { timeout: 5000 })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/m/integrations?demo=1");
  });

  it("shows the chosen desk's address on an ordinary switch", async () => {
    stubDesktopWidth();
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/steward?demo=1");
    render(<App />);
    await act(async () => { await import("../src/views/StewardView.jsx"); });
    expect(await bar().findByRole("button", { name: "Switch role, current: Committee" }, { timeout: 5000 })).toBeInTheDocument();
    await chooseRole("Advisor");
    expect(window.location.pathname).toBe("/m/advisor");
    await chooseRole("Committee");
    expect(window.location.pathname).toBe("/m/steward");
  });
});
