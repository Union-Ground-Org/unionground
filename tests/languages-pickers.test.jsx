import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as languages from "../src/lib/languages.js";

const { DEFAULT_LANGUAGE, LANGUAGE_NAME_KEYS, SHIPPED_LANGUAGES, nextLanguage } = languages;
const STUB = "xx";
const USER = "a1000000-0000-4000-8000-000000000001";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
  localStorage.clear();
});

describe("the shared language list on the public website", () => {
  it("keeps the names and order of the two supported languages", async () => {
    const { SiteLanguageToggle } = await import("../src/components/SiteLanguageToggle.jsx");
    expect(Object.keys(LANGUAGE_NAME_KEYS)).toEqual([...SHIPPED_LANGUAGES]);
    const onChange = vi.fn();
    const { rerender } = render(<SiteLanguageToggle lang={DEFAULT_LANGUAGE} onChange={onChange} />);
    const toSpanish = screen.getByRole("button", { name: /^EN\s*ES\s*Español$/ });
    expect(within(toSpanish).getByText("EN")).toHaveAttribute("data-current", "true");
    fireEvent.click(toSpanish);
    expect(onChange).toHaveBeenLastCalledWith("es");
    rerender(<SiteLanguageToggle lang="es" onChange={onChange} />);
    const toEnglish = screen.getByRole("button", { name: /^EN\s*ES\s*English$/ });
    expect(within(toEnglish).getByText("ES")).toHaveAttribute("data-current", "true");
    fireEvent.click(toEnglish);
    expect(onChange).toHaveBeenLastCalledWith("en");
    rerender(<SiteLanguageToggle lang="constructor" onChange={onChange} />);
    expect(screen.getByRole("button", { name: /^EN\s*ES\s*Español$/ })).toBeInTheDocument();
  });

  it("offers and remembers a test-only language and falls back to English without its catalogue", async () => {
    const supported = Object.freeze([...SHIPPED_LANGUAGES, STUB]);
    vi.doMock("../src/lib/languages.js", () => ({
      ...languages,
      SHIPPED_LANGUAGES: supported,
      LANGUAGE_NAME_KEYS: Object.freeze({ ...LANGUAGE_NAME_KEYS, [STUB]: "auth.language" }),
      isShippedLanguage: (code) => languages.isShippedLanguage(code, supported),
      nextLanguage: (code) => nextLanguage(code, supported),
    }));
    const [{ SiteLanguageToggle }, account, i18n] = await Promise.all([
      import("../src/components/SiteLanguageToggle.jsx"),
      import("../src/lib/accountLanguage.js"),
      import("../src/lib/i18n.js"),
    ]);
    const onChange = vi.fn();
    render(<SiteLanguageToggle lang="es" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /^EN\s*ES\s*XX\s*Language$/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(STUB);
    account.rememberAccountLanguage(USER, STUB);
    expect(account.accountLanguage(USER)).toBe(STUB);
    await expect(i18n.loadLanguage(STUB)).resolves.toBe(false);
    expect(i18n.t(STUB, "auth.langEnglish")).toBe("English");
  });
});
