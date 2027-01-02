// UX-UG-PUBLIC-SITE-HEADER-FOOTER-AND-LANGUAGE-SWITCH-DIFFER-PAGE-TO-PAGE-20261122
// #9539: the site header and
// footer around a single-card page are optional chrome in a chunk of their
// own. While that chunk loads, or after it fails, the card stays mounted and
// usable under a plain header with the brand link home and the language
// toggle; nothing replaces the card or reloads the page, so /verify-card keeps
// the scan it took from its address. Through the real router, with the chrome
// chunk held or failing.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

const CHROME = "../src/components/SiteCardChrome.jsx";
const INVITE = "../src/views/RequestInviteView.jsx";

async function routerWithChrome(factory, path) {
  vi.resetModules();
  vi.doMock(CHROME, factory);
  window.history.replaceState({}, "", path);
  const { registerLanguage } = await import("../src/lib/i18n.js");
  const { spanishCatalogue } = await import("../src/lib/i18n/es.js");
  registerLanguage("es", spanishCatalogue.es);
  return (await import("../src/AppRouter.jsx")).App;
}

const held = () => new Promise(() => {});
// A lazy module arrives when the test releases it.
function gatedModule() {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { factory: async (importOriginal) => { await gate; return importOriginal(); }, release };
}
const siteHeader = async () => {
  await waitFor(() => expect(document.querySelector("header.site-head")).not.toBeNull(), { timeout: 3000 });
  return document.querySelector("header.site-head");
};
const failing = () => { throw new TypeError("Failed to fetch dynamically imported module"); };
const plainHeader = () => document.querySelector("header.site-card-plain-head");

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("unionground-lang", "en");
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});

afterEach(() => {
  vi.doUnmock(CHROME);
  vi.doUnmock(INVITE);
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  document.documentElement.lang = "";
});

describe("a single-card page whose site chrome has not arrived", () => {
  it("keeps the demo visitor's chosen language in the Home link as the request card's header loads", async () => {
    const previousUrl = window.location.href;
    globalThis.jsdom.reconfigure({ url: "https://unionground.invalid/request-invite" });
    localStorage.setItem("unionground-lang", "en");
    const chrome = gatedModule();
    const home = (header, name) => within(header).getByRole("link", { name });
    try {
      const App = await routerWithChrome(chrome.factory, "/request-invite");
      render(<App />);
      const fallback = plainHeader();
      expect.soft(home(fallback, "Union Ground home")).toHaveAttribute("href", "/?site-lang=en");
      fireEvent.click(within(fallback).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
      expect(await screen.findByRole("heading", { level: 1, name: "Pide una invitación" })).toBeInTheDocument();
      expect.soft(home(fallback, "Inicio de Union Ground")).toHaveAttribute("href", "/?site-lang=es");
      chrome.release();
      const header = await siteHeader();
      expect.soft(home(header, "Inicio de Union Ground")).toHaveAttribute("href", "/?site-lang=es");
      fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
      expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" })).toBeInTheDocument();
      expect.soft(home(header, "Union Ground home")).toHaveAttribute("href", "/?site-lang=en");
    } finally {
      chrome.release();
      localStorage.clear();
      globalThis.jsdom.reconfigure({ url: previousUrl });
    }
  });

  it.each([["loading", held], ["failed", failing]])("keeps the card usable, with the brand link home and the language toggle, while the chrome is %s", async (_state, factory) => {
    const App = await routerWithChrome(factory, "/request-invite");
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" }, { timeout: 3000 })).toBeInTheDocument();
    // Long enough for lazyView's one retry of a failing chunk to give up.
    await new Promise((resolve) => { setTimeout(resolve, 900); });
    expect(document.querySelector("header.site-head")).toBeNull();
    const header = plainHeader();
    expect(header).not.toBeNull();
    expect(screen.getAllByRole("banner")).toEqual([header]);
    expect(within(header).getByRole("link", { name: "Union Ground home" })).toHaveAttribute("href", "/");
    // The card is the page's main, not an error or a loading screen.
    expect(screen.getByRole("main")).toHaveClass("auth-screen");
    expect(screen.queryByRole("alert")).toBeNull();
    // The plain header's toggle is the shared one, a 48px target
    // (BUG-UG-STANDALONE-LANGUAGE-TOUCH-TARGET-20261025).
    const style = document.createElement("style");
    style.textContent = readFileSync(resolve("src/styles.css"), "utf8").match(/^\.land-lang \{[^}]*\}/m)?.[0] ?? "";
    document.head.append(style);
    try {
      const toggle = within(header).getByRole("button", { name: /^EN\s*ES\s*Español$/ });
      expect([getComputedStyle(toggle).minWidth, getComputedStyle(toggle).minHeight]).toEqual(["48px", "48px"]);
    } finally { style.remove(); }
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Rosa Tamarack" } });
    fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Pide una invitación" })).toBeInTheDocument();
    // Switching language keeps what was typed.
    expect(screen.getByLabelText("Nombre completo")).toHaveValue("Rosa Tamarack");
    expect(localStorage.getItem("unionground-lang")).toBe("es");
  });

  it("puts the site header in place of the plain one once the chrome arrives, with the short footer", async () => {
    const invite = gatedModule();
    const App = await routerWithChrome(async (importOriginal) => importOriginal(), "/request-invite");
    vi.doMock(INVITE, invite.factory);
    render(<App />);
    await siteHeader();
    expect(plainHeader()).toBeNull();
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(await screen.findByRole("contentinfo")).toHaveClass("site-foot--short");
    expect(screen.queryByRole("heading", { level: 1, name: "Request an invite" })).toBeNull();
    invite.release();
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" }, { timeout: 3000 })).toBeInTheDocument();
  });

  // The short footer's height is held while it
  // loads, so a card centred in the window does not move up when it arrives.
  it("holds the short footer's place while it loads, and keeps it if it never arrives", async () => {
    const chrome = gatedModule();
    const App = await routerWithChrome(chrome.factory, "/request-invite");
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" }, { timeout: 3000 })).toBeInTheDocument();
    const space = document.querySelector(".site-card-page > .site-card-foot-space");
    expect(space).not.toBeNull();
    expect(space).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("main").nextElementSibling).toBe(space);
    expect(screen.queryByRole("contentinfo")).toBeNull();
    chrome.release();
    expect(await screen.findByRole("contentinfo", {}, { timeout: 3000 })).toHaveClass("site-foot--short");
    expect(document.querySelector(".site-card-foot-space")).toBeNull();
  });

  it("keeps the site's compact footer links after the chrome fails, including after a language change", async () => {
    const App = await routerWithChrome(failing, "/request-invite");
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" }, { timeout: 3000 })).toBeInTheDocument();
    const footer = await screen.findByRole("contentinfo", {}, { timeout: 3000 });
    const nav = within(footer).getByRole("navigation", { name: "Site links" });
    expect(within(nav).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Privacy", "/privacy"], ["Terms", "/terms"], ["Accessibility", "/accessibility"], ["Contact", "/contact"],
    ]);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Rosa Tamarack" } });
    fireEvent.click(within(plainHeader()).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
    const spanishNav = await within(footer).findByRole("navigation", { name: "Enlaces del sitio" });
    expect(within(spanishNav).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Privacidad", "/privacy"], ["Términos", "/terms"], ["Accesibilidad", "/accessibility"], ["Contacto", "/contact"],
    ]);
    expect(screen.getByLabelText("Nombre completo")).toHaveValue("Rosa Tamarack");
  });

  it("sizes the held place as the short footer measures at each width, in both languages", () => {
    const css = readFileSync(resolve("src/styles.css"), "utf8");
    for (const line of [
      ".site-card-foot-space { flex: none; height: 187px; }",
      "@media (max-width: 600px) { .site-card-foot-space { height: 267px; } }",
      "@media (max-width: 339px) { .site-card-foot-space { height: 319px; } }",
      "@media (max-width: 326px) { .site-card-foot-space { height: 340px; } }",
      "@media (max-width: 403px) { html[lang=\"es\"] .site-card-foot-space { height: 319px; } }",
      "@media (max-width: 367px) { html[lang=\"es\"] .site-card-foot-space { height: 340px; } }",
    ]) expect(css).toContain(line);
  });

  // The site header replacing the plain one must
  // not drop keyboard focus to the top of the document.
  describe("keyboard focus when the site header replaces the plain one", () => {
    let phoneMenu = null;
    afterEach(() => { phoneMenu?.remove(); phoneMenu = null; });

    async function swapWithFocusOn(pick) {
      const chrome = gatedModule();
      const App = await routerWithChrome(chrome.factory, "/request-invite");
      render(<App />);
      expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" }, { timeout: 3000 })).toBeInTheDocument();
      const focused = pick(plainHeader());
      focused.focus();
      expect(document.activeElement).toBe(focused);
      chrome.release();
      return siteHeader();
    }

    it("moves focus from the plain Home link to the site header's Home link", async () => {
      const header = await swapWithFocusOn((plain) => within(plain).getByRole("link", { name: "Union Ground home" }));
      await waitFor(() => expect(document.activeElement).toBe(within(header).getByRole("link", { name: "Union Ground home" })));
      expect(plainHeader()).toBeNull();
    });

    it("moves focus from the plain toggle to the site header's toggle", async () => {
      const header = await swapWithFocusOn((plain) => within(plain).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
      await waitFor(() => expect(document.activeElement).toBe(within(header).getByRole("button", { name: /^EN\s*ES\s*Español$/ })));
    });

    it("moves focus from the plain toggle to the menu button when the toggle is in the closed phone menu", async () => {
      // The phone width's rule (siteChrome.css): the closed menu is not shown.
      phoneMenu = document.createElement("style");
      phoneMenu.textContent = ".site-head__nav:not(.is-open) { display: none; }";
      document.head.append(phoneMenu);
      const header = await swapWithFocusOn((plain) => within(plain).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
      await waitFor(() => expect(document.activeElement).toBe(within(header).getByRole("button", { name: "Menu" })));
    });

    it("leaves focus in the card when the plain header did not hold it", async () => {
      await swapWithFocusOn(() => screen.getByLabelText("Full name"));
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(document.activeElement).toBe(screen.getByLabelText("Full name"));
    });
  });
});
