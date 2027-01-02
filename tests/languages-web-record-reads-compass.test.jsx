// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 6 (Compass and member economics): a cited Compass
// article, the demo Compass answer and the member economics explainer take
// the reader's language from the shared list through the one rule in
// bilingualContent.js. English and Spanish read as before; blank or
// whitespace-only Spanish shows the English. The stub third language exists
// only inside this test.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CitedCompassArticle } from "../src/features/compass/CitedCompassArticle.jsx";
import { fieldInLanguage } from "../src/lib/bilingualContent.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

const stubThirdLanguage = () => vi.doMock("../src/lib/languages.js", async (importOriginal) => {
  const real = await importOriginal();
  const languages = Object.freeze([...real.SHIPPED_LANGUAGES, "xx"]);
  return { ...real, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code) => real.isShippedLanguage(code, languages) };
});

describe("a record's language columns", () => {
  const article = { title: "Overtime", title_es: "Horas extra", title_fr: "Heures supplémentaires" };

  it("reads the reader's column for a shipped language and the original otherwise", () => {
    expect(fieldInLanguage(article, "title", "en")).toBe("Overtime");
    expect(fieldInLanguage(article, "title", "es")).toBe("Horas extra");
    expect(fieldInLanguage({ ...article, title_es: "  " }, "title", "es")).toBe("Overtime");
    expect(fieldInLanguage(article, "title", "fr")).toBe("Overtime");
    expect(fieldInLanguage(null, "title", "es")).toBeUndefined();
  });

  it("reads a further shipped language's own column, never the Spanish", async () => {
    vi.resetModules();
    stubThirdLanguage();
    const stubbed = await import("../src/lib/bilingualContent.js");
    expect(stubbed.fieldInLanguage({ ...article, title_xx: "Stub overtime" }, "title", "xx")).toBe("Stub overtime");
    expect(stubbed.fieldInLanguage(article, "title", "xx")).toBe("Overtime");
  });
});

describe("cited Compass article", () => {
  const show = (lang, article) => render(<LanguageProvider lang={lang}><CitedCompassArticle article={article} /></LanguageProvider>);

  it("shows the Spanish title and body to a Spanish reader, and the English when the Spanish is blank", () => {
    show("es", { ref: "Art. 30", title: "Overtime", title_es: "Horas extra", body: "Paid at time and a half.", body_es: "Se paga con 50% adicional." });
    expect(screen.getByRole("heading", { name: "Horas extra" })).toBeInTheDocument();
    expect(screen.getByText("Se paga con 50% adicional.")).toBeInTheDocument();
    cleanup();
    show("es", { ref: "Art. 30", title: "Overtime", title_es: "   ", body: "Paid at time and a half.", body_es: "" });
    expect(screen.getByRole("heading", { name: "Overtime" })).toBeInTheDocument();
    expect(screen.getByText("Paid at time and a half.")).toBeInTheDocument();
    cleanup();
    show("en", { ref: "Art. 30", title: "Overtime", title_es: "Horas extra", body: "Paid at time and a half.", body_es: "Se paga con 50% adicional." });
    expect(screen.getByRole("heading", { name: "Overtime" })).toBeInTheDocument();
  });
});
