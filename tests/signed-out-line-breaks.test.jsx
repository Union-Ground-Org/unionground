import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { LegalView } from "../src/views/LegalView.jsx";
import { TelemetryDisclosureView } from "../src/views/TelemetryDisclosureView.jsx";

// UX-UG-AUDIT-SIGNEDOUT-AWKWARD-LINE-BREAKS-20261207 (#12814):
// headings and labels balance, paragraphs avoid one-word last lines, dates
// and "version N" never split, and a storage key breaks only after . : / - }.

const styles = readFileSync("src/styles.css", "utf8");

describe("signed-out line breaks", () => {
  it("balances headings and labels and wraps paragraphs without a lone last word", () => {
    expect(styles).toContain(".sg-app--public :is(h1, h2, h3, .eyebrow) { text-wrap: balance; }");
    expect(styles).toContain(".sg-app--public :is(p, div:where([data-spoken]), li, dd) { text-wrap: pretty; }");
    expect(readFileSync("src/views/legalTables.css", "utf8")).toContain(".legal-page :is(time, .legal-nowrap) { white-space: nowrap; }");
  });

  it.each(["en", "es"])("keeps the review date and the instrument version whole in %s", (lang) => {
    const html = renderToStaticMarkup(<LanguageProvider lang={lang}><LegalView page="accessibility" /></LanguageProvider>);
    const notice = html.match(/<p class="legal-page__notice">([^<]*)<\/p>/)[1];
    expect(notice).toMatch(/\d{4}\.$/);
    // eslint-disable-next-line no-irregular-whitespace -- the non-breaking spaces are what is tested
    expect(notice).toMatch(/[A-Za-z]{3}\.? \d{1,2}, 2026|\d{1,2} [a-z]{3}\.? 2026/);
    expect(html).toMatch(lang === "en" ? /<span class="legal-nowrap">version \d+\.\d+\.\d+<\/span>/ : /<span class="legal-nowrap">versión \d+\.\d+\.\d+<\/span>/);
  });

  it("gives storage keys break points only after a separator", () => {
    const html = renderToStaticMarkup(<LanguageProvider lang="en"><TelemetryDisclosureView /></LanguageProvider>);
    const keys = [...html.matchAll(/<code class="legal-table__key">(.*?)<\/code>/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    for (const key of keys) for (const piece of key.split("<wbr/>").slice(0, -1)) expect(piece).toMatch(/[.:/}_-]$/);
    expect(keys.some((key) => key.includes("<wbr/>"))).toBe(true);
  });
});
