// UX-UG-PUBLIC-SITE-HEADER-FOOTER-AND-LANGUAGE-SWITCH-DIFFER-PAGE-TO-PAGE-20261122
// (#9539, C-1, C-2 and C-3): a visitor who chose Spanish on Home reached /pricing,
// /join, /contact, /about, /unions, /chapters, /press and every legal page in
// Spanish with no control to go back, and /pilot and /ask-your-union opened
// with a separate language strip stacked above the site header. Every page
// that wears the site header now carries Home's EN ES toggle inside that one
// header, through the real router. The single-card pages (invitation, reset,
// signup, request an invite, get the app, share documents, stop updates, the
// two verify pages, organization claim) had no site header or footer at all
// and the first four a strip of their own; they now wear the same header and
// the short footer.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/AppRouter.jsx";
import { registerLanguage } from "../src/lib/i18n.js";
import { spanishCatalogue } from "../src/lib/i18n/es.js";
import { BOOT_LANGUAGE_STANDALONE_PATHS, SITE_CARD_PAGE_PATHS, StandaloneLanguageShell } from "../src/components/StandaloneLanguageShell.jsx";
import { SiteHeader } from "../src/components/SiteHeader.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { LegalView } from "../src/views/LegalView.jsx";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

const HEADER_PAGES = [
  "/about", "/contact",
  "/privacy", "/terms", "/subprocessors", "/telemetry", "/accessibility", "/ai-disclosure", "/retention",
  "/privacy/deletion-request",
];

// Each card page and the heading its card shows in Spanish and in English.
// /contribute stays English by design (its form is English only), so there
// the toggle changes the header and footer and the heading stays.
const CARD_PAGES = [
  ["/invite", "Completa tu cuenta de Union Ground", "Complete your Union Ground account"],
  ["/app/invite", "Completa tu cuenta de Union Ground", "Complete your Union Ground account"],
  ["/reset-password", "Restablece tu contraseña", "Reset your password"],
  ["/app/reset-password", "Restablece tu contraseña", "Reset your password"],
  ["/request-invite", "Pide una invitación", "Request an invite"],
  ["/get-app", null, null],
  ["/signup", null, null],
  ["/signup/confirm", null, null],
  ["/stop-updates", null, null],
  ["/verify", null, null],
];

const realFetch = global.fetch;
beforeAll(() => { registerLanguage("es", spanishCatalogue.es); });
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("unionground-lang", "es");
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});
afterEach(() => {
  global.fetch = realFetch;
  localStorage.clear();
  document.documentElement.lang = "";
  window.history.replaceState({}, "", "/");
});

async function siteHeader() {
  await waitFor(() => expect(document.querySelector("header.site-head")).not.toBeNull(), { timeout: 5000 });
  return document.querySelector("header.site-head");
}

describe("the language switch on every signed-out page with the site header", () => {
  it.each(HEADER_PAGES)("%s: one header bar, the toggle inside it, and Spanish switches back to English", async (path) => {
    window.history.replaceState({}, "", path);
    render(<App />);
    // /ask-your-union checks whether it is open first and settles before its
    // header is read: open, it shows its form; without the deployment's
    // proof, as here, it says that requests can't be sent right now (#13251).
    if (path === "/ask-your-union") {
      await waitFor(() => expect(document.querySelector("form") ?? screen.queryByRole("alert")).toBeTruthy(), { timeout: 5000 });
    }
    const header = await siteHeader();
    await waitFor(() => expect(document.documentElement.lang).toBe("es"));
    // One banner: no separate language strip above the site header (C-3).
    expect(screen.getAllByRole("banner")).toEqual([header]);
    expect(document.querySelector(".standalone-language-bar")).toBeNull();
    // On a Spanish page the toggle names the language it switches to, English.
    const toEnglish = within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ });
    expect(within(toEnglish).getByText("ES")).toHaveAttribute("data-current", "true");
    fireEvent.click(toEnglish);
    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
    expect(localStorage.getItem("unionground-lang")).toBe("en");
    const toSpanish = within(await siteHeader()).getByRole("button", { name: /^EN\s*ES\s*Español$/ });
    expect(within(toSpanish).getByText("EN")).toHaveAttribute("data-current", "true");
    expect(within(toSpanish).getByText("ES")).not.toHaveAttribute("data-current");
    // And back: the filled half follows every click.
    fireEvent.click(toSpanish);
    await waitFor(() => expect(document.documentElement.lang).toBe("es"));
    const again = within(await siteHeader()).getByRole("button", { name: /^EN\s*ES\s*English$/ });
    expect(within(again).getByText("ES")).toHaveAttribute("data-current", "true");
    expect(localStorage.getItem("unionground-lang")).toBe("es");
  });

  it("changes the header's own links with the language", async () => {
    window.history.replaceState({}, "", "/about");
    render(<App />);
    const header = await siteHeader();
    expect(within(header).getByRole("link", { name: "Iniciar sesión" })).toHaveAttribute("href", "/auth");
    fireEvent.click(within(header).getByRole("button", { name: /English$/ }));
    expect(await within(header).findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth");
  });

  it("shows no toggle on a header outside the signed-out page shell that was given no handler", () => {
    render(<LanguageProvider lang="es"><SiteHeader /></LanguageProvider>);
    expect(screen.queryByRole("button", { name: /^EN\s*ES/ })).toBeNull();
  });

  it("keeps the menu open when focus has no destination and closes when focus reaches page content", () => {
    render(
      <LanguageProvider lang="en">
        <SiteHeader onLanguageChange={vi.fn()} />
        <main><a href="#content">Page link</a></main>
      </LanguageProvider>,
    );
    const menu = screen.getByRole("button", { name: "Menu" });
    const toggle = screen.getByRole("button", { name: /^EN\s*ES\s*Español$/ });
    const pageLink = screen.getByRole("link", { name: "Page link" });

    act(() => menu.focus());
    fireEvent.click(menu);
    act(() => toggle.focus());
    act(() => toggle.blur());
    expect(menu).toHaveAttribute("aria-expanded", "true");

    act(() => toggle.focus());
    act(() => pageLink.focus());
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(pageLink).toHaveFocus();

    fireEvent.click(menu);
    act(() => toggle.focus());
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();
  });

  it("dismisses the menu on a page click without consuming the page's action", () => {
    const changeLanguage = vi.fn();
    const pageAction = vi.fn();
    render(
      <LanguageProvider lang="en">
        <SiteHeader onLanguageChange={changeLanguage} />
        <main><button type="button" onClick={pageAction}>Page action</button></main>
      </LanguageProvider>,
    );
    const menu = screen.getByRole("button", { name: "Menu" });
    const toggle = screen.getByRole("button", { name: /^EN\s*ES\s*Español$/ });

    fireEvent.click(menu);
    fireEvent.click(toggle);
    expect(changeLanguage).toHaveBeenCalledWith("es");
    expect(menu).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Page action" }));
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(pageAction).toHaveBeenCalledOnce();

    fireEvent.click(menu);
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();
  });

  it.each([["en", "Menu", "es", "Español"], ["es", "Menú", "en", "English"]])(
    "starts with a closed compact menu after resizing through desktop in %s",
    (lang, menuName, destinationLanguage, languageName) => {
      const changeLanguage = vi.fn();
      render(<LanguageProvider lang={lang}><SiteHeader onLanguageChange={changeLanguage} /></LanguageProvider>);
      const menu = screen.getByRole("button", { name: menuName });

      fireEvent.click(menu);
      expect(menu).toHaveAttribute("aria-expanded", "true");
      fireEvent(window, new Event("resize"));
      expect(menu).toHaveAttribute("aria-expanded", "true");

      menu.style.display = "none";
      fireEvent(window, new Event("resize"));
      menu.style.removeProperty("display");
      fireEvent(window, new Event("resize"));
      expect(menu).toHaveAttribute("aria-expanded", "false");
      expect(document.getElementById(menu.getAttribute("aria-controls"))).not.toHaveClass("is-open");

      fireEvent.click(menu);
      fireEvent.click(screen.getByRole("button", { name: new RegExp(languageName + "$") }));
      expect(changeLanguage).toHaveBeenCalledExactlyOnceWith(destinationLanguage);
    },
  );

  it.each(["en", "es"])("preserves fragment focus when the shared header closes in %s", (lang) => {
    const chapters = lang === "es" ? "Capítulos" : "Chapters";
    const wins = lang === "es" ? "Logros" : "Wins";
    render(
      <LanguageProvider lang={lang}>
        <SiteHeader onLanguageChange={vi.fn()} pageLinks={[
          { href: "#live-updates", label: chapters }, { href: "#live-wins", label: wins },
        ]} />
        <main>
          <section id="live-updates" aria-label={chapters} />
          <section id="live-wins" aria-label={wins} tabIndex={0} />
        </main>
      </LanguageProvider>,
    );
    const header = within(screen.getByRole("banner"));
    const menu = header.getByRole("button", { name: lang === "es" ? "Menú" : "Menu" });
    fireEvent.click(menu);
    expect(fireEvent.click(header.getByRole("link", { name: chapters }))).toBe(true);
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("region", { name: chapters })).toHaveAttribute("tabindex", "-1");

    fireEvent.click(menu);
    expect(fireEvent.click(header.getByRole("link", { name: wins }))).toBe(true);
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("region", { name: wins })).toHaveAttribute("tabindex", "0");
  });

  it("starts the card pages from the remembered language", () => {
    expect([...SITE_CARD_PAGE_PATHS]).toEqual([
      "/invite", "/app/invite", "/reset-password", "/app/reset-password", "/get-app", "/request-invite",
      "/signup", "/signup/confirm", "/stop-updates", "/verify",
    ]);
    for (const path of HEADER_PAGES) expect(SITE_CARD_PAGE_PATHS).not.toContain(path);
    expect([...BOOT_LANGUAGE_STANDALONE_PATHS]).toEqual([...SITE_CARD_PAGE_PATHS]);
  });

  // With Spanish chosen, a legal page's body is the same text Main showed: the
  // shell only changes who owns the language, not what the page says.
  it.each(["privacy", "terms", "accessibility", "aiDisclosure", "retention", "deletionRequest"])("renders the %s page body exactly as Main did in Spanish", (page) => {
    const before = render(<LanguageProvider lang="es"><LegalView page={page} /></LanguageProvider>);
    const mainText = before.container.querySelector("main").textContent;
    before.unmount();
    render(<StandaloneLanguageShell><LegalView page={page} /></StandaloneLanguageShell>);
    expect(document.documentElement.lang).toBe("es");
    expect(document.querySelector("main").textContent).toBe(mainText);
  });

  it("does not add a second toggle on Home, which passes its own handler", async () => {
    const onLanguageChange = vi.fn();
    render(
      <StandaloneLanguageShell>
        <SiteHeader lang="en" onLanguageChange={onLanguageChange} />
      </StandaloneLanguageShell>,
    );
    const toggles = screen.getAllByRole("button", { name: /^EN\s*ES/ });
    expect(toggles).toHaveLength(1);
    await act(async () => { fireEvent.click(toggles[0]); });
    expect(onLanguageChange).toHaveBeenCalledWith("es");
  });
});

describe("the single-card pages wear the site header and the short footer (C-2, C-3)", () => {
  it.each(["unionground.invalid", "app.unionground.test"])("/stop-updates: the Back link on %s goes to public Home in either language", async (host) => {
    const previousUrl = window.location.href;
    globalThis.jsdom.reconfigure({ url: `https://${host}/stop-updates` });
    localStorage.setItem("unionground-lang", "es");
    try {
      render(<App />);
      const header = await siteHeader();
      const spanishBack = await screen.findByRole("link", { name: "Volver a Union Ground" });
      expect.soft(spanishBack).toHaveAttribute("href", "/");
      fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
      const englishBack = await screen.findByRole("link", { name: "Back to Union Ground" });
      expect(englishBack).toHaveAttribute("href", "/");
    } finally {
      localStorage.removeItem("unionground-lang");
      globalThis.jsdom.reconfigure({ url: previousUrl });
    }
  });

  it.each(["/verify"])("%s: the demo's Back link takes the displayed language to public Home", async (path) => {
    const previousUrl = window.location.href;
    globalThis.jsdom.reconfigure({ url: `https://unionground.invalid${path}` });
    localStorage.setItem("unionground-lang", "es");
    try {
      render(<App />);
      const header = await siteHeader();
      const spanishBack = await screen.findByRole("link", { name: "Volver a Union Ground" });
      expect.soft(spanishBack).toHaveAttribute("href", "/?site-lang=es");
      fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
      const englishBack = await screen.findByRole("link", { name: "Back to Union Ground" });
      expect.soft(englishBack).toHaveAttribute("href", "/?site-lang=en");
    } finally {
      localStorage.removeItem("unionground-lang");
      globalThis.jsdom.reconfigure({ url: previousUrl });
    }
  });

  it.each(CARD_PAGES)("%s: one header bar with the brand linking home and the toggle, its footer, no strip", async (path, spanishHeading, englishHeading) => {
    window.history.replaceState({}, "", path);
    render(<App />);
    const header = await siteHeader();
    // The brand is the way home.
    expect(within(header).getByRole("link", { name: "Inicio de Union Ground" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("banner")).toEqual([header]);
    expect(document.querySelector(".standalone-language-bar, .standalone-shell")).toBeNull();
    const footer = screen.getByRole("contentinfo");
    // #12832: the
    // form cards take the short footer; Get the app, which is not a form,
    // takes the full one.
    if (path === "/get-app") {
      expect(footer).not.toHaveClass("site-foot--short");
    } else {
      expect(footer).toHaveClass("site-foot--short");
    }
    expect(within(footer).getByRole("link", { name: "Privacidad" })).toHaveAttribute("href", "/privacy");
    // The card is the page's one main, between the header and the footer; a
    // lazily loaded card shows its loading screen in the frame first.
    await waitFor(() => expect(screen.getByRole("main")).toHaveClass("auth-screen"), { timeout: 5000 });
    const main = screen.getByRole("main");
    expect(header.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    if (spanishHeading) expect(within(main).getByRole("heading", { level: 1, name: spanishHeading })).toBeInTheDocument();
    fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
    await waitFor(() => expect(within(screen.getByRole("contentinfo")).getByRole("link", { name: "Privacy" })).toBeInTheDocument());
    expect(localStorage.getItem("unionground-lang")).toBe("en");
    if (englishHeading) expect(await screen.findByRole("heading", { level: 1, name: englishHeading })).toBeInTheDocument();
    expect(within(await siteHeader()).getByRole("button", { name: /^EN\s*ES\s*Español$/ })).toBeInTheDocument();
  });

  it.each([
    ["/verify", "Verifica un comprobante de voto", "Verify a vote receipt"],
  ])("%s: the card itself follows the header toggle, not only the remembered choice", async (path, spanish, english) => {
    window.history.replaceState({}, "", path);
    render(<App />);
    // The card is its own chunk: wait for its Spanish heading, not any main
    // (the loading screen is a main too).
    expect(await screen.findByRole("heading", { level: 1, name: spanish }, { timeout: 5000 })).toBeInTheDocument();
    const header = await siteHeader();
    fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
    expect(await screen.findByRole("heading", { level: 1, name: english })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
  });
});

// /verify kept a failure message as
// translated text, so the header toggle left it in the old language.
describe("a /verify failure already on screen", () => {
  it("changes language with the header toggle", async () => {
    window.history.replaceState({}, "", "/verify");
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Verifica un comprobante de voto" }, { timeout: 5000 })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "ABCD-EFGH" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form"));
    const spanish = await screen.findByRole("alert");
    expect(spanish.textContent).toMatch(/^(La verificación de comprobantes no está conectada en este entorno\.|La búsqueda del comprobante falló\.)$/);
    fireEvent.click(within(await siteHeader()).getByRole("button", { name: /^EN\s*ES\s*English$/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^(Receipt verification is not connected in this environment\.|Receipt lookup failed\.)$/));
  });
});

// The first paint with a cold Spanish
// catalogue (the remembered choice is Spanish but its chunk is not loaded).
// Each case imports a fresh router so the catalogue registry starts with
// English only, and counts imports of the Spanish chunk.
describe("first paint with a cold Spanish catalogue", () => {
  const spanishChunk = { calls: 0 };

  async function coldRouter(path) {
    spanishChunk.calls = 0;
    vi.resetModules();
    vi.doMock("../src/lib/i18n/es.js", async (importOriginal) => {
      spanishChunk.calls += 1;
      return importOriginal();
    });
    window.history.replaceState({}, "", path);
    const { App: FreshApp } = await import("../src/AppRouter.jsx");
    const { languageLoaded } = await import("../src/lib/i18n.js");
    return { FreshApp, languageLoaded };
  }

  afterEach(() => { vi.doUnmock("../src/lib/i18n/es.js"); });

  it.each(["/about", "/privacy", "/contact"])("%s keeps Main's English first paint and fetches nothing until the toggle is used", async (path) => {
    const { FreshApp, languageLoaded } = await coldRouter(path);
    render(<FreshApp />);
    const header = await siteHeader();
    // Long enough for a load that had started to land.
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(document.documentElement.lang).toBe("en");
    expect(spanishChunk.calls).toBe(0);
    expect(languageLoaded("es")).toBe(false);
    fireEvent.click(within(header).getByRole("button", { name: /^EN\s*ES\s*Español$/ }));
    await waitFor(() => expect(document.documentElement.lang).toBe("es"), { timeout: 5000 });
    expect(spanishChunk.calls).toBe(1);
    expect(localStorage.getItem("unionground-lang")).toBe("es");
  });
});
