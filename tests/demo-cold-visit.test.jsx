// A visitor's first look at the public demo: nothing is primed, so the app
// waits for the data its build carries (src/demo/load.js) and then opens. The
// test setup has already loaded the product's empty module, so each visit
// loads the app afresh with the demo build's module in its place.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let visit;
beforeEach(async () => {
  vi.resetModules();
  vi.doMock("../src/data/demoDataset.js", () => import("../src/demo/load.js"));
  await import("../src/lib/i18n/allLanguages.js");
  const [{ App }, { demoData }, { primeDemoHat }] = await Promise.all([
    import("../src/App.jsx"), import("../src/data/demoData.js"), import("./helpers/demoHat.js"),
  ]);
  window.scrollTo = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline test")));
  visit = (hat, path) => {
    primeDemoHat(hat);
    window.history.replaceState({}, "", `${path}?demo=1`);
    expect(demoData()).toBeNull();
    return { ...render(<App />), demoData };
  };
}, 30_000);
afterEach(() => {
  cleanup();
  vi.doUnmock("../src/data/demoDataset.js");
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/m");
});

it("opens the Worker's home once the data arrives, and asks no server for it", async () => {
  const { demoData } = visit("member", "/m");
  expect(await screen.findByRole("heading", { name: /Good \w+, Darnell/ }, { timeout: 8000 })).toBeInTheDocument();
  expect(demoData().demoWorkspaces).toBeTruthy();
  expect(globalThis.fetch).not.toHaveBeenCalled();
}, 15_000);

it.each([
  ["member", "/m/support", ".member-support-desk, [data-mi1-surface=\"member-support\"], .member-support-tabs"],
  ["coordinator", "/m/coordination", ".coord-desk"],
  ["organize", "/m/events", "main"],
])("opens a shared link straight to its page (%s, %s)", async (hat, path, desk) => {
  const { container } = visit(hat, path);
  await waitFor(() => {
    expect(document.getElementById("auth-title")).toBeNull();
    expect(container.querySelector(desk)).not.toBeNull();
    expect(container.querySelector("main").textContent.length).toBeGreaterThan(300);
  }, { timeout: 8000 });
  expect(window.location.pathname).toBe(path);
  expect(container.textContent).not.toMatch(/still empty|No organization yet|didn.t load/);
}, 15_000);
