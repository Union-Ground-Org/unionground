// The official site's own pages, contacts and footer. A copy of the software
// has none of them; tests/official-site-copy.test.jsx holds that half.
import { existsSync, readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/AppRouter.jsx";
import { SiteFooter } from "../src/components/SiteFooter.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
import { publicSiteCatalogue } from "../src/lib/i18n/publicSite.js";
import { mailtoRequest } from "../src/lib/mailtoRequest.js";
import { OFFICIAL_SITE } from "../src/lib/officialSite.js";
import { PRESS_PICTURES, pressPictures } from "../src/lib/pressPictures.js";
import { publicContact } from "../src/lib/publicContact.js";
import { AboutView } from "../src/views/AboutView.jsx";
import { ContactView } from "../src/views/ContactView.jsx";
import { LearnView } from "../src/views/LearnView.jsx";
import { LegalView } from "../src/views/LegalView.jsx";
import { PilotView } from "../src/views/PilotView.jsx";
import { PressView } from "../src/views/PressView.jsx";
import { PricingView } from "../src/views/PricingView.jsx";
import { RequestInviteView } from "../src/views/RequestInviteView.jsx";
import { OFFICIAL_PRESS_FILES } from "../scripts/lib/brand-vite-plugin.mjs";
import { OFFICIAL_SITE_ROUTES, publicRouteHtmlProblem, renderPublicRouteHtml } from "../scripts/public-route-metadata.mjs";

vi.mock("../src/lib/officialSite.js", async () => (await import("./helpers/official-site.js")).officialSiteModule());

const inLanguage = (ui, lang = "en") => <LanguageProvider lang={lang}>{ui}</LanguageProvider>;
const words = (text) => text.trim().split(/\s+/).length;

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

function expectFullFooter(footer, lang) {
  const hrefs = [...footer.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  expect(hrefs).toEqual(expect.arrayContaining([
    "/about", "/contact", "/press", "/pilot", "/pricing", "/get-app",
    "/privacy", "/terms", "/accessibility", "/ai-disclosure", "/retention", "/subprocessors",
  ]));
  for (const role of ["support", "sales", "owner"]) expect(hrefs).toContain(publicContact(role).href);
  for (const account of OFFICIAL_SITE.socialAccounts) expect(hrefs).toContain(account.href);
  expect(footer).toHaveTextContent(t(lang, "publicSite.operatedBy", { operator: OFFICIAL_SITE.operator }));
  expect(hrefs).not.toContain("/unions");
}

describe("the official site's footer and home page", () => {
  it.each(["en", "es"])("links every public page, the mailboxes and the social accounts (%s)", (lang) => {
    render(inLanguage(<SiteFooter />, lang));
    expectFullFooter(screen.getByRole("contentinfo"), lang);
  });

  it("offers the pilot and the press kit from the home page", async () => {
    render(<LearnView connectEnabled={false} />);
    expectFullFooter(await screen.findByRole("contentinfo"), "en");
    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("link", { name: "Ask for a free pilot" }).map((link) => link.getAttribute("href"))).toEqual(["/pilot", "/pilot"]);
    const more = within(main).getByRole("region", { name: "More to read and try" });
    expect(within(more).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/press", "/m?demo=1", "/pilot"]);
  });
});

describe("the official site's own pages", () => {
  it.each([["/pilot", "pilot.title"], ["/press", "press.title"], ["/pricing", "pricing.title"]])("opens %s", async (path, titleKey) => {
    window.history.replaceState({}, "", path);
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: t("en", titleKey) }, { timeout: 5000 })).toBeInTheDocument();
  });

  it("serves each page a document of its own", () => {
    const shell = readFileSync("index.html", "utf8");
    for (const route of OFFICIAL_SITE_ROUTES) expect(publicRouteHtmlProblem(renderPublicRouteHtml(shell, route), route), route).toBeNull();
  });

  it("asks for a pilot by email and never with a form", () => {
    render(inLanguage(<PilotView />));
    const main = screen.getByRole("main");
    const asks = within(main).getAllByRole("link", { name: t("en", "pilot.request.action") });
    expect(asks).toHaveLength(2);
    for (const link of asks) {
      expect(link.getAttribute("href").startsWith(`${publicContact("sales").href}?`)).toBe(true);
      expect(decodeURIComponent(link.getAttribute("href"))).toContain(t("en", "pilot.request.subject"));
    }
    expect(within(main).getByRole("link", { name: t("en", "publicSite.demo") })).toHaveAttribute("href", "/m?demo=1");
    expect(main.querySelector("form")).toBeNull();
  });

  it("states pricing without prices", () => {
    render(inLanguage(<PricingView />));
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(t("en", "pricing.free.body"));
    expect(main.textContent).not.toMatch(/\$\s?\d/);
  });

  it.each(["en", "es"])("fills every part of the press kit (%s)", (lang) => {
    render(inLanguage(<PressView />, lang));
    const main = screen.getByRole("main");
    for (const key of ["boilerplate", "facts", "areas", "mark", "look", "contact"]) {
      expect(within(main).getByRole("heading", { level: 2, name: t(lang, `press.${key}.title`) })).toBeInTheDocument();
    }
    expect(main).toHaveTextContent(OFFICIAL_SITE.operator);
    expect(main).toHaveTextContent(OFFICIAL_SITE.website);
    expect(main).toHaveTextContent("#0a2f26");
    expect(main.textContent).not.toMatch(/\{\w+\}|undefined/);
    for (const account of OFFICIAL_SITE.socialAccounts) expect(main.querySelector(`a[href="${account.href}"]`)).not.toBeNull();
    for (const link of main.querySelectorAll("a[download]")) {
      const file = link.getAttribute("href").replace("/press/logo/", "");
      expect(OFFICIAL_PRESS_FILES, file).toContain(file);
      expect(existsSync(`branding/official/${file}`), file).toBe(true);
    }
  });

  it("keeps the English descriptions near the lengths they name", () => {
    const en = publicSiteCatalogue.en;
    const long = ["p1", "p2", "p3", "p4"].map((part) => t("en", `press.b250.${part}`, { operator: OFFICIAL_SITE.operator })).join(" ");
    for (const [text, length] of [[en["press.b50.body"], 50], [en["press.b100.body"], 100], [long, 250]]) {
      expect(words(text)).toBeGreaterThanOrEqual(length * 0.9);
      expect(words(text)).toBeLessThanOrEqual(length * 1.1);
    }
  });

  it("copies a description, and selects it where the clipboard is refused", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(inLanguage(<PressView />));
    fireEvent.click(screen.getByRole("button", { name: t("en", "press.copyAria", { length: t("en", "press.b50.title") }) }));
    expect(writeText).toHaveBeenCalledWith(t("en", "press.b50.body"));
    expect(await screen.findByText(t("en", "press.copiedNote"))).toBeInTheDocument();
    writeText.mockImplementation(() => Promise.reject(new Error("denied")));
    fireEvent.click(screen.getByRole("button", { name: t("en", "press.copyAria", { length: t("en", "press.b100.title") }) }));
    expect(await screen.findByText(t("en", "press.selectedNote"))).toBeInTheDocument();
  });

  it("shows a demo picture only once both of its files exist", () => {
    expect(pressPictures({})).toEqual([]);
    const { file } = PRESS_PICTURES[0];
    const one = { [`../assets/press/${file}.png`]: "/a.png" };
    expect(pressPictures(one)).toEqual([]);
    expect(pressPictures({ ...one, [`../assets/press/${file}@2x.png`]: "/b.png" })).toEqual([{ ...PRESS_PICTURES[0], src: "/a.png", src2x: "/b.png" }]);
  });
});

describe("pages that named no operator or address", () => {
  it("names the company and the website on About", () => {
    render(inLanguage(<AboutView />));
    expect(document.querySelector(".company-page__identity")).toHaveTextContent(`${OFFICIAL_SITE.operator}`);
    expect(screen.getByRole("heading", { name: "Who runs it" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/No company statement|No address is published/);
  });

  it.each([["en", /not published a contact address|No address is published/], ["es", /no ha publicado|Todavía no se publica/]])("gives each Contact topic its address (%s)", (lang, none) => {
    render(inLanguage(<ContactView />, lang));
    const main = screen.getByRole("main");
    for (const role of ["support", "sales", "owner"]) expect(main.querySelector(`a[href="${publicContact(role).href}"]`)).not.toBeNull();
    expect(main.textContent).not.toMatch(none);
  });

  it.each(["terms", "accessibilityStatement", "deletionRequest"])("no longer says that no address exists on the %s page", (page) => {
    for (const lang of ["en", "es"]) {
      const view = render(inLanguage(<LegalView page={page} />, lang));
      expect(screen.getByRole("main").textContent).not.toMatch(/address is published yet|Todavía no se publica ninguna dirección/);
      view.unmount();
    }
  });

  it("takes an invitation request by email where no server can take the form", () => {
    const view = render(inLanguage(<RequestInviteView staticSite />));
    expect(screen.getByRole("link", { name: t("en", "publicSite.inviteEmailAction") }).getAttribute("href").startsWith(`${publicContact("support").href}?`)).toBe(true);
    expect(document.querySelector("form")).toBeNull();
    view.unmount();
    render(inLanguage(<RequestInviteView staticSite={false} />));
    expect(document.querySelector("form")).not.toBeNull();
  });

  it("writes a request's line breaks and spaces the way mail programs read them", () => {
    const href = mailtoRequest("sales", { subject: "A b", body: "one\ntwo" });
    expect(href).toBe(`${publicContact("sales").href}?subject=A%20b&body=one%0D%0Atwo`);
    expect(mailtoRequest("nobody")).toBeNull();
  });

  it("has every word in both languages", () => {
    expect(Object.keys(publicSiteCatalogue.es).sort()).toEqual(Object.keys(publicSiteCatalogue.en).sort());
    for (const lang of ["en", "es"]) for (const [key, value] of Object.entries(publicSiteCatalogue[lang])) expect(catalogue[lang][key], `${lang}:${key}`).toBe(value);
    const switcher = ["Member", "Organize", "Steward", "Coordinator", "Advisor", "Admin", "Vp"].map((hat) => t("es", `demo.hat${hat}`));
    for (const key of ["pilot.includes.1", "press.facts.rolesValue"]) for (const name of switcher) expect(publicSiteCatalogue.es[key], key).toContain(name);
  });
});
