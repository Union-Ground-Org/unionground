// BUG-UG-STANDALONE-FALLBACK-LANGUAGE-20261025: a standalone page's
// loading screen and its load-failed screen sit under the English/Español
// switch, so switching language while either is showing changes its text, and
// the failed page keeps its reload control. Since #9539 (C-2, C-3) the switch
// is the EN ES toggle of the site header the card page sits in.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/lib/i18n.js";
import { spanishCatalogue } from "../src/lib/i18n/es.js";

const VIEW = "../src/views/RequestInviteView.jsx";

const TO_SPANISH = /^EN\s*ES\s*Español$/;
const TO_ENGLISH = /^EN\s*ES\s*English$/;

async function clickHeaderToggle(name, currentLanguage) {
  await screen.findByRole("banner", {}, { timeout: 3000 });
  // The site header can replace the plain banner while findByRole is awaiting.
  // Read the live button and click it in the same turn.
  const toggle = within(screen.getByRole("banner")).getByRole("button", { name });
  expect(within(toggle).getByText(currentLanguage)).toHaveAttribute("data-current", "true");
  fireEvent.click(toggle);
}

async function freshApp(factory) {
  vi.resetModules();
  vi.doMock(VIEW, factory);
  // The module reset also clears the catalogue installed by test setup.
  const { registerLanguage } = await import("../src/lib/i18n.js");
  registerLanguage("es", spanishCatalogue.es);
  return (await import("../src/AppRouter.jsx")).App;
}

beforeEach(() => {
  window.localStorage.setItem("sg-lang", "en");
  window.history.replaceState({}, "", "/request-invite");
  // No document probe succeeds, so the boundary never reloads on its own.
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});

afterEach(() => {
  vi.doUnmock(VIEW);
  window.localStorage.removeItem("sg-lang");
  window.history.replaceState({}, "", "/");
  document.documentElement.lang = "";
});

describe("standalone fallbacks follow the selected language", () => {
  it("switches the loading text while the page's chunk is still loading", async () => {
    const pageChunk = Promise.withResolvers();
    const App = await freshApp(async (importOriginal) => {
      await pageChunk.promise;
      return importOriginal();
    });
    render(<App />);
    expect(await screen.findByRole("status")).toHaveTextContent(t("en", "app.loading"));
    await clickHeaderToggle(TO_SPANISH, "EN");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(t("es", "app.loading")));
    await clickHeaderToggle(TO_ENGLISH, "ES");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(t("en", "app.loading")));

    pageChunk.resolve();
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" })).toBeInTheDocument();
  });

  it("switches the load-failed text after lazy-load recovery is exhausted and keeps the reload control", async () => {
    let calls = 0;
    const App = await freshApp(() => { calls += 1; throw new TypeError("Failed to fetch dynamically imported module"); });
    render(<App />);
    const alert = await screen.findByRole("alert", {}, { timeout: 3000 });
    expect(alert).toHaveTextContent(t("en", "app.viewLoadFailedTitle"));
    expect(calls).toBe(2);
    await clickHeaderToggle(TO_SPANISH, "EN");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(t("es", "app.viewLoadFailedTitle")));
    expect(screen.getByRole("alert")).not.toHaveTextContent(t("en", "app.viewLoadFailedTitle"));
    // The reload control stays, now labelled in Spanish; nothing retried or
    // reloaded on the switch itself.
    expect(screen.getByRole("button", { name: t("es", "app.tryAgain") })).toHaveClass("dialog-primary");
    expect(calls).toBe(2);
  });
});
