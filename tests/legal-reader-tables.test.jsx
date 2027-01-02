import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { LegalView } from "../src/views/LegalView.jsx";

// Supply synthetic future text through the reader's translation boundary.
// Neither the live catalogue nor a particular release version is the fixture.
const overrides = vi.hoisted(() => new Map());
vi.mock("../src/lib/LanguageContext.jsx", async (original) => {
  const actual = await original();
  return { ...actual, useLang() {
    const context = actual.useLang();
    return { ...context, t: (key, vars) => overrides.get(key) ?? context.t(key, vars) };
  } };
});

function read(lang, page) {
  const html = renderToStaticMarkup(<LanguageProvider lang={lang}>{page}</LanguageProvider>);
  return new DOMParser().parseFromString(html, "text/html");
}

beforeEach(() => overrides.clear());

describe.each(["en", "es"])("legal table reader (%s)", (lang) => {
  it("does not turn a partial schedule or a malformed exception into a table", () => {
    overrides.set("legal.retention.live.body", "A: B; C.");
    overrides.set("legal.retention.chapter.body", "Ordinary prose.");
    expect(read(lang, <LegalView page="retention" />).querySelector("table")).toBeNull();
    for (const key of Object.keys(catalogue[lang]).filter(name => /^legal\.retention\.\w+\.body$/.test(name))) overrides.set(key, "A: B; C.");
    expect(read(lang, <LegalView page="retention" />).querySelector("table")).toBeTruthy();
    // A semicolon inside parentheses never splits a period into two columns.
    overrides.set("legal.retention.live.body", "Notes: kept 30 days (or 60; if on hold); then deleted.");
    expect(read(lang, <LegalView page="retention" />).querySelector("table")).toBeNull();
    const body = "Scope.\n\nA: Unknown. First.\n\nNo status.";
    overrides.set("legal.accessibilityStatement.exceptions.body", body);
    const section = read(lang, <LegalView page="accessibilityStatement" />).querySelector("#legal-section-4");
    expect(section.querySelector("table")).toBeNull();
    expect(section.textContent).toContain(body);
  });
});
