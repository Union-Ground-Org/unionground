// @vitest-environment node
// #9520: a test-only list entry must not be shadowed or named English.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as languages from "../src/lib/languages.js";

afterEach(() => {
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

describe("shared language-list acceptance edges", () => {
  it("uses the longest matching tag prefix regardless of list order", () => {
    const codes = Object.freeze(["en", "eng", "es"]);
    expect(languages.languageFromTag(" ENG-us ", codes)).toBe("eng");
    expect(languages.languageFromTag("eng_US", ["eng", "en", "es"])).toBe("eng");
    expect(languages.languageFromTag("en-US", codes)).toBe("en");
    expect(codes).toEqual(["en", "eng", "es"]);
  });

  it("keeps English as the fallback for an empty list", () => {
    expect(languages.nextLanguage("en", [])).toBe("en");
    expect(languages.nextLanguage(undefined, [])).toBe("en");
    expect(languages.languageFromTag("es-MX", [])).toBe("en");
    expect(languages.isShippedLanguage("en", [])).toBe(false);
    expect(languages.nextLanguage("en")).toBe("es");
    expect(languages.nextLanguage("es")).toBe("en");
    expect(languages.nextLanguage("xx")).toBe("en");
  });

  it("uses a listed language's code when Intl has no name for it", async () => {
    const supported = Object.freeze([...languages.SHIPPED_LANGUAGES, "xx"]);
    vi.doMock("../src/lib/languages.js", () => ({
      ...languages,
      SHIPPED_LANGUAGES: supported,
      isShippedLanguage: (code) => languages.isShippedLanguage(code, supported),
    }));
    const { languageNameInEnglish } = await import("../api/_lib/languageCopy.js");
    expect(languageNameInEnglish("xx")).toBe("xx");
    expect(languageNameInEnglish("en")).toBe("English");
    expect(languageNameInEnglish("es")).toBe("Spanish");
    expect(languageNameInEnglish("unlisted")).toBe("English");
    expect(languages.SHIPPED_LANGUAGES).toEqual(["en", "es"]);
  });

  it("uses a listed translation when supplied and keeps missing copy separate from locale admission", async () => {
    const supported = Object.freeze([...languages.SHIPPED_LANGUAGES, "xx"]);
    vi.doMock("../src/lib/languages.js", () => ({
      ...languages,
      isShippedLanguage: (code) => languages.isShippedLanguage(code, supported),
    }));
    const { copyForLanguage, languageForCopy, languageOrDefault, usDateLocale } = await import("../api/_lib/languageCopy.js");
    const copy = { en: "English fixture", es: "Texto de prueba", xx: "Stub translation" };
    expect(languageOrDefault("xx")).toBe("xx");
    expect(languageOrDefault("unlisted")).toBe("en");
    expect(copyForLanguage(copy, "xx")).toBe("Stub translation");
    expect(languageForCopy({ en: copy.en }, "xx")).toBe("en");
    expect(languageForCopy(copy, "constructor")).toBe("en");
    expect(usDateLocale("xx")).toBe("xx-US");
    expect(usDateLocale("es")).toBe("es-US");
  });
});
