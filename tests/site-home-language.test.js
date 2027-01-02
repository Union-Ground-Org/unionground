// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rememberLanguageChoice } from "../src/components/StandaloneLanguageShell.jsx";
import { bootLanguage } from "../src/lib/bootLanguage.js";
import { adoptSiteHomeLanguage } from "../src/lib/siteHomeLanguage.js";
import * as languages from "../src/lib/languages.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

const ownUrl = window.location.href;
beforeEach(() => {
  globalThis.jsdom.reconfigure({ url: "https://app.unionground.test/" });
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  globalThis.jsdom.reconfigure({ url: ownUrl });
});

it.each([["en", "es"], ["es", "en"]])("opens public Home in the chosen %s, even when this origin had saved %s", (incoming, saved) => {
  localStorage.setItem("unionground-lang", saved);
  window.history.replaceState({}, "", `/?site-lang=${incoming}`);
  expect(bootLanguage()).toBe(incoming);
  adoptSiteHomeLanguage(rememberLanguageChoice);
  expect(location.search).toBe("");
  expect(Object.keys(localStorage)).toEqual(["unionground-lang"]);
  // The next public page reads the ordinary visitor choice, without a query.
  window.history.replaceState({}, "", "/pricing");
  expect(bootLanguage()).toBe(incoming);
});

it.each([["en", "es"], ["es", "en"]])("opens SAMPLE sign-in in the chosen %s over saved %s", (incoming, saved) => {
  globalThis.jsdom.reconfigure({ url: `https://unionground.invalid/m?demo=1&site-lang=${incoming}` });
  localStorage.setItem("unionground-lang", saved);
  expect(bootLanguage()).toBe(incoming);
  adoptSiteHomeLanguage(rememberLanguageChoice);
  expect(location.pathname + location.search).toBe("/m?demo=1");
  expect(Object.keys(localStorage)).toEqual(["unionground-lang"]);
  expect(bootLanguage()).toBe(incoming);
});

it.each([
  "https://unionground.invalid/?site-lang=es",
  "https://unionground.invalid/m?site-lang=es",
  "https://unionground.invalid/m?demo=1&site-lang=es&site-lang=en",
  "https://unionground.invalid/m?demo=1&site-lang=es&code=fixture",
  "https://unionground.invalid/m?demo=1&site-lang=es#fixture",
  "https://unionground.invalid/invite?demo=1&site-lang=es",
  "https://app.unionground.test/m?demo=1&site-lang=es",
  "http://localhost/m?demo=1&site-lang=es",
  "https://app.unionground.test/auth?site-lang=es",
  "https://app.unionground.test/?site-lang=es&code=fixture",
  "https://app.unionground.test/?site-lang=es&site-lang=en",
  "https://app.unionground.test/?site-lang=fr",
])("leaves unrelated addresses and the existing preference untouched: %s", (address) => {
  globalThis.jsdom.reconfigure({ url: address });
  localStorage.setItem("unionground-lang", "en");
  adoptSiteHomeLanguage(rememberLanguageChoice);
  expect(location.href).toBe(address);
  expect(bootLanguage()).toBe("en");
});

it.each([
  "https://app.unionground.test/?site-lang=es",
  "https://unionground.invalid/m?demo=1&site-lang=es",
])("keeps the first paint in Spanish when preference storage is unavailable: %s", (address) => {
  globalThis.jsdom.reconfigure({ url: address });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage unavailable"); });
  adoptSiteHomeLanguage(rememberLanguageChoice);
  expect(location.href).toBe(address);
  expect(bootLanguage()).toBe("es");
});

it("uses the shared list to carry a test-only language across origins and restore it on the next page", async () => {
  vi.resetModules();
  const stub = "xx";
  const supported = Object.freeze([...languages.SHIPPED_LANGUAGES, stub]);
  vi.doMock("../src/lib/languages.js", () => ({
    ...languages,
    SHIPPED_LANGUAGES: supported,
    isShippedLanguage: (code) => languages.isShippedLanguage(code, supported),
    languageFromTag: (tag) => languages.languageFromTag(tag, supported),
  }));
  try {
    const { demoSiteHomeHref } = await import("../src/lib/siteHomeHref.js");
    const { bootLanguage: boot } = await import("../src/lib/bootLanguage.js");
    const { adoptSiteHomeLanguage: adopt } = await import("../src/lib/siteHomeLanguage.js");
    globalThis.jsdom.reconfigure({ url: new URL(demoSiteHomeHref(stub), "https://app.unionground.test").href });
    expect(boot()).toBe(stub);
    adopt(rememberLanguageChoice);
    expect(window.location.search).toBe("");
    expect(boot()).toBe(stub);
  } finally {
    vi.doUnmock("../src/lib/languages.js");
    vi.resetModules();
  }
});
