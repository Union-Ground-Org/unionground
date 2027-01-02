// A copy of the software carries none of the official site's contacts, pilot,
// press kit or prices, and its footer leads only to pages it has.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/AppRouter.jsx";
import { SiteFooter } from "../src/components/SiteFooter.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { OFFICIAL_SITE } from "../src/lib/officialSite.js";
import { LearnView } from "../src/views/LearnView.jsx";
import { brandDefines, officialPublicSite } from "../scripts/lib/brand-vite-plugin.mjs";
import { OFFICIAL_SITE_ROUTES, PUBLIC_STATIC_ROUTES, publicRoutesFor } from "../scripts/public-route-metadata.mjs";

afterEach(() => window.history.replaceState({}, "", "/"));

describe("a copy of the site", () => {
  it("is told nothing about the official site", () => {
    expect(OFFICIAL_SITE).toBeNull();
    const unbranded = brandDefines({ name: "Example Workspace", official: false, initial: "E" }, process.cwd());
    expect(unbranded.__UNIONGROUND_OFFICIAL_SITE__).toBe("null");
    expect(officialPublicSite(process.cwd())).toMatchObject({ operator: "Union Ground LLC", contacts: { support: expect.stringContaining("@") } });
    expect(publicRoutesFor(false)).toEqual(PUBLIC_STATIC_ROUTES);
    expect(publicRoutesFor(true)).toEqual([...PUBLIC_STATIC_ROUTES, ...OFFICIAL_SITE_ROUTES]);
  });

  it.each(OFFICIAL_SITE_ROUTES)("has no page at %s", async (path) => {
    window.history.replaceState({}, "", path);
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: /not found/i }, { timeout: 5000 })).toBeInTheDocument();
  });

  it("links only pages it has", () => {
    render(<LanguageProvider lang="en"><SiteFooter /></LanguageProvider>);
    const local = [...screen.getByRole("contentinfo").querySelectorAll('a[href^="/"]')].map((link) => link.getAttribute("href"));
    expect(local.length).toBeGreaterThan(8);
    for (const href of local) expect([...PUBLIC_STATIC_ROUTES, "/get-app"], href).toContain(href);
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it("offers no pilot or press kit on the home page", async () => {
    render(<LearnView connectEnabled={false} />);
    await screen.findByRole("contentinfo");
    expect(document.querySelector('a[href="/pilot"], a[href="/press"]')).toBeNull();
  });
});
