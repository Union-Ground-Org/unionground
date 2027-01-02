// UX-UG-STANDALONE-PAGES-NO-LANGUAGE-SWITCH-20261018: the invitation,
// reset, request-invite and get-app pages offer an English/Español switch and
// remember the choice like the sign-in card does. Since #9539 (C-2, C-3) the
// switch is the site header's EN ES toggle: those pages, and the other
// single-card pages, wear the site header and the short footer
// (SiteCardPage), and the separate strip above the card is retired. The
// router-level cases are in tests/public-site-language-switch.test.jsx.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StandaloneLanguageShell } from "../src/components/StandaloneLanguageShell.jsx";
import { SiteCardPage } from "../src/components/SiteCardPage.jsx";
import { RequestInviteView } from "../src/views/RequestInviteView.jsx";
import { InvitationAcceptView } from "../src/views/InvitationAcceptView.jsx";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); document.documentElement.lang = ""; });

const cardPage = (view) => render(<StandaloneLanguageShell loadBootLanguage><SiteCardPage>{view}</SiteCardPage></StandaloneLanguageShell>);
const toggle = (name) => within(screen.getByRole("banner")).getByRole("button", { name });

describe("standalone page language switch", () => {
  it("switches the request-invite page to Spanish and back from the header, and remembers the choice", async () => {
    cardPage(<RequestInviteView fetcher={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Request an invite" })).toBeInTheDocument();
    fireEvent.click(toggle(/^EN\s*ES\s*Español$/));
    expect(await screen.findByRole("heading", { level: 1, name: "Pide una invitación" })).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe("es"));
    expect(localStorage.getItem("unionground-lang")).toBe("es");
    fireEvent.click(toggle(/^EN\s*ES\s*English$/));
    expect(await screen.findByRole("heading", { level: 1, name: "Request an invite" })).toBeInTheDocument();
    expect(localStorage.getItem("unionground-lang")).toBe("en");
  });

  it("switches the invitation page copy to Spanish", async () => {
    cardPage(<InvitationAcceptView fetcher={vi.fn()} />);
    const before = screen.getByRole("heading", { level: 1 }).textContent;
    fireEvent.click(toggle(/^EN\s*ES\s*Español$/));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe(before));
    expect(document.documentElement.lang).toBe("es");
  });

  it.each([
    ["unionground.invalid", "/?site-lang=en", "/?site-lang=es"],
    ["app.unionground.test", "/", "/"],
  ])("keeps the invitation card's Back link in the displayed language on %s", async (host, englishHome, spanishHome) => {
    const previousUrl = window.location.href;
    globalThis.jsdom.reconfigure({ url: `https://${host}/invite` });
    localStorage.setItem("unionground-lang", "en");
    const fetcher = vi.fn();
    try {
      cardPage(<InvitationAcceptView fetcher={fetcher} />);
      const englishBack = await screen.findByRole("link", { name: "Back to Union Ground" });
      expect.soft(englishBack).toHaveAttribute("href", englishHome);
      const header = await screen.findByRole("banner");
      fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
      const spanishBack = await screen.findByRole("link", { name: "Volver a Union Ground" });
      expect(spanishBack).toHaveAttribute("href", spanishHome);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem("unionground-lang");
      globalThis.jsdom.reconfigure({ url: previousUrl });
    }
  });

  it("starts from a remembered Spanish choice", async () => {
    localStorage.setItem("unionground-lang", "es");
    cardPage(<RequestInviteView fetcher={vi.fn()} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Pide una invitación" })).toBeInTheDocument();
    expect(within(toggle(/^EN\s*ES\s*English$/)).getByText("ES")).toHaveAttribute("data-current", "true");
  });

  it.each([
    ["en", "es", "Request an invite", "Pide una invitación", /^EN\s*ES\s*English$/, "Privacidad"],
    ["es", "en", "Pide una invitación", "Request an invite", /^EN\s*ES\s*Español$/, "Privacy"],
  ])("returns from the browser's page cache in the newly selected language (%s to %s)", async (before, after, initialHeading, heading, switchName, privacy) => {
    localStorage.setItem("unionground-lang", before);
    cardPage(<RequestInviteView fetcher={vi.fn()} />);
    expect(await screen.findByRole("heading", { level: 1, name: initialHeading })).toBeInTheDocument();

    // A different page saved the new choice. Back restores this mounted
    // page from the browser's cache, so React does not initialize again.
    localStorage.setItem("unionground-lang", after);
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: false }));
    expect(screen.getByRole("heading", { level: 1, name: initialHeading })).toBeInTheDocument();
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    expect(within(toggle(switchName)).getByText(after.toUpperCase())).toHaveAttribute("data-current", "true");
    expect(within(await screen.findByRole("contentinfo")).getByRole("link", { name: privacy })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe(after);
  });

  it("gives a card that is not one form the full footer (#12832)", async () => {
    render(<StandaloneLanguageShell loadBootLanguage><SiteCardPage fullFooter><main><h1>Get the app</h1></main></SiteCardPage></StandaloneLanguageShell>);
    const footer = await screen.findByRole("contentinfo", {}, { timeout: 3000 });
    expect(footer).not.toHaveClass("site-foot--short");
    expect(within(footer).getByRole("link", { name: "About" })).toBeInTheDocument();
  });

  it("frames the card with one header and the short footer, and no strip", async () => {
    cardPage(<RequestInviteView fetcher={vi.fn()} />);
    // The site header and footer arrive in their own chunk.
    expect(await screen.findByRole("contentinfo", {}, { timeout: 3000 })).toHaveClass("site-foot--short");
    await waitFor(() => expect(document.querySelector("header.site-head")).not.toBeNull());
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Union Ground home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("group", { name: "Language" })).toBeNull();
    expect(document.querySelector(".standalone-language-bar, .standalone-shell")).toBeNull();
    // The card's own full-height main gives up its height to the frame, as on
    // the sign-in page, so the footer is not pushed a whole window down. The
    // rule is in the sheet every page has, since the card shows first.
    expect(readFileSync(resolve("src/styles.css"), "utf8")).toContain(".site-card-page > :is(.auth-screen, .loading-screen) { min-height: 0; flex: 1 0 auto; }");
  });

  // BUG-UG-STANDALONE-LANGUAGE-TOUCH-TARGET-20261025, kept for the
  // control that replaced the strip: the shared toggle is a 48px target.
  it("gives the card page's language toggle a 48px target", async () => {
    const css = readFileSync(resolve("src/styles.css"), "utf8");
    const rule = css.match(/^\.land-lang \{[^}]*\}/m)?.[0] ?? "";
    expect(rule).toContain("min-width: 48px;");
    expect(rule).toContain("min-height: 48px;");
    const style = document.createElement("style");
    style.textContent = rule;
    document.head.append(style);
    try {
      cardPage(<RequestInviteView fetcher={vi.fn()} />);
      const sizes = (button) => [getComputedStyle(button).minWidth, getComputedStyle(button).minHeight];
      // The plain header's toggle is held to the same rule in
      // tests/site-card-frame-resilience.test.jsx, where the chrome is held.
      await waitFor(() => expect(document.querySelector("header.site-head")).not.toBeNull(), { timeout: 3000 });
      const site = document.querySelector("header.site-head");
      expect(sizes(within(site).getByRole("button", { name: /^EN\s*ES\s*Español$/ }))).toEqual(["48px", "48px"]);
    } finally { style.remove(); }
  });

  it("retires the strip's markup, styles and path list", () => {
    const shell = readFileSync(resolve("src/components/StandaloneLanguageShell.jsx"), "utf8");
    expect(shell).not.toMatch(/StandaloneLanguageBar|standalone-language-bar|languageSwitch/);
    expect(readFileSync(resolve("src/styles.css"), "utf8")).not.toMatch(/\.standalone-(shell|language-bar)\b/);
    const app = readFileSync(resolve("src/AppRouter.jsx"), "utf8");
    expect(app).not.toContain("LANGUAGE_SWITCH_STANDALONE_PATHS");
    expect(app).toContain("<StandaloneLanguageShell loadBootLanguage={standaloneBootLanguage}>");
    expect(app).toContain("{siteCardViews.has(RoutedView) ? <SiteCardPage fullFooter={fullFooterCardViews.has(RoutedView)}>{standalonePage}</SiteCardPage> : standalonePage}");
    // #12832: of the cards, only Get the app takes the full footer.
    expect(app).toContain("const fullFooterCardViews = new Set([GetAppView]);");
    // The frame is static; only its header and footer load lazily, and no
    // boundary around the card waits for them.
    expect(app).toContain('import { SiteCardPage } from "./components/SiteCardPage.jsx";');
    expect(readFileSync(resolve("src/components/SiteCardPage.jsx"), "utf8")).not.toMatch(/ChunkBoundary|location\.reload/);
  });
});
