import { existsSync, readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderNotFoundHtml } from "../scripts/public-route-metadata.mjs";
import { App } from "../src/AppRouter.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NotFoundView } from "../src/views/NotFoundView.jsx";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

describe("not-found view", () => {
  it.each([
    ["unionground.invalid", "en", "Go to the home page", "https://unionground.invalid/?site-lang=en"],
    ["unionground.invalid", "es", "Ir a la página de inicio", "https://unionground.invalid/?site-lang=es"],
    ["app.unionground.test", "es", "Ir a la página de inicio", "https://app.unionground.test/"],
  ])("takes a visitor with a stale public URL on %s to Home in %s", async (host, lang, name, home) => {
    const previousUrl = window.location.href;
    const previousLanguage = localStorage.getItem("unionground-lang");
    globalThis.jsdom.reconfigure({ url: `https://${host}/missing-public-page?old=1#old` });
    localStorage.setItem("unionground-lang", lang);
    try {
      render(<App />);
      const link = await screen.findByRole("link", { name });
      expect(link.closest("main")).not.toBeNull();
      expect(link.href).toBe(home);
    } finally {
      globalThis.jsdom.reconfigure({ url: previousUrl });
      if (previousLanguage === null) localStorage.removeItem("unionground-lang");
      else localStorage.setItem("unionground-lang", previousLanguage);
    }
  });

  // #12800 (docs/contracts/standards-index.md, 3.6): the site's header and
  // footer, one sentence and two ways out, Home and back.
  function renderNotFound(lang = "en") {
    return render(
      <LanguageProvider lang={lang}>
        <NotFoundView />
      </LanguageProvider>,
    );
  }

  it("keeps the site's header and footer around one sentence and two ways out", () => {
    const pushed = window.location.href;
    window.history.pushState({}, "", "/missing-after-a-page");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    try {
      renderNotFound();
      expect(screen.getByRole("banner")).toBeInTheDocument();
      expect(screen.getByRole("contentinfo")).toBeInTheDocument();
      const main = screen.getByRole("main");
      expect(within(main).getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
      expect(within(main).getByText("The link may be mistyped or out of date, or the page may have moved.")).toBeInTheDocument();
      expect(within(main).getAllByRole("heading")).toHaveLength(1);
      expect(within(main).getAllByRole("paragraph")).toHaveLength(1);
      expect(within(main).queryByText("404")).toBeNull();
      expect(within(main).getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
      fireEvent.click(within(main).getByRole("button", { name: "Go back" }));
      expect(back).toHaveBeenCalledTimes(1);
      expect(within(main).getAllByRole("link")).toHaveLength(1);
    } finally {
      back.mockRestore();
      window.history.replaceState({}, "", pushed);
    }
  });

  it("offers Contact instead of a Back button that would do nothing on a first page", () => {
    const length = vi.spyOn(window.history, "length", "get").mockReturnValue(1);
    try {
      renderNotFound("es");
      const main = screen.getByRole("main");
      expect(within(main).queryByRole("button")).toBeNull();
      expect(within(main).getByRole("link", { name: "Ir a la página de inicio" })).toBeInTheDocument();
      expect(within(main).getByRole("link", { name: "Contacto" })).toHaveAttribute("href", "/contact");
      expect(within(main).getByText("Puede que el enlace esté mal escrito o desactualizado, o que la página se haya movido.")).toBeInTheDocument();
    } finally {
      length.mockRestore();
    }
  });

  it("offers Contact when the page has no history to go back through", () => {
    vi.stubGlobal("history", undefined);
    try {
      renderNotFound();
      const main = screen.getByRole("main");
      expect(within(main).queryByRole("button")).toBeNull();
      expect(within(main).getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("is the document the host serves for every unknown address", () => {
    const shell = readFileSync("index.html", "utf8");
    const html = renderNotFoundHtml(shell);
    expect(html).toContain("<title>Page not found | Union Ground</title>");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow, noarchive, noai, noimageai" />');
    expect(html).toContain('<meta name="tdm-reservation" content="1" />');
    expect(html).not.toMatch(/rel="canonical"|property="og:url"/);
    expect(html).toContain('src="/src/main.jsx"');
    expect(existsSync("public/404.html"), "a hand-drawn public/404.html would replace the app's not-found page").toBe(false);
  });
});
