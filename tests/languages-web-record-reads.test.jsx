// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 1: the one rule that picks a record's text in the
// reader's language reads the shared language list, and the member voting
// screens use it. The shipped list stays English and Spanish;
// the stub third language exists only inside this test.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inReaderLanguage, textInLanguage } from "../src/lib/bilingualContent.js";
import { BallotNominations } from "../src/features/elections/BallotNominations.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { planItemInLanguage } from "../src/lib/memberApi.js";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

describe("a record's text in the reader's language", () => {
  it("keeps English and Spanish exactly as before", () => {
    expect(inReaderLanguage("en", "Officer election", "Elección")).toBe("Officer election");
    expect(inReaderLanguage("es", "Officer election", "Elección")).toBe("Elección");
    expect(inReaderLanguage("es", "Officer election", "   ")).toBe("Officer election");
    expect(inReaderLanguage("es", "Officer election", null)).toBe("Officer election");
    expect(inReaderLanguage(undefined, "Officer election", "Elección")).toBe("Officer election");
    expect(textInLanguage("es", "Officer election", { es: "Elección" })).toBe("Elección");
    expect(textInLanguage("en", "Officer election", { en: "Other", es: "Elección" })).toBe("Officer election");
  });

  it("shows the original to a reader whose language is not shipped", () => {
    expect(textInLanguage("fr", "Officer election", { fr: "Élection", es: "Elección" })).toBe("Officer election");
    expect(inReaderLanguage("fr", "Officer election", "Elección")).toBe("Officer election");
    expect(textInLanguage("es", "Officer election", Object.create({ es: "Elección" }))).toBe("Officer election");
  });

  it("takes a further shipped language from the list, never Spanish for it", async () => {
    vi.resetModules();
    vi.doMock("../src/lib/languages.js", async (importOriginal) => {
      const real = await importOriginal();
      const languages = Object.freeze([...real.SHIPPED_LANGUAGES, "xx"]);
      return { ...real, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code) => real.isShippedLanguage(code, languages) };
    });
    const stubbed = await import("../src/lib/bilingualContent.js");
    expect(stubbed.textInLanguage("xx", "Officer election", { xx: "Stub election", es: "Elección" })).toBe("Stub election");
    expect(stubbed.inReaderLanguage("xx", "Officer election", "Elección")).toBe("Officer election");
    expect(stubbed.inReaderLanguage("es", "Officer election", "Elección")).toBe("Elección");
  });
});

describe("member voting screens", () => {
  const lesson = (descriptionEs) => ({
    id: "lesson-weingarten", kind: "lesson", started: false,
    languageSource: { label: "Weingarten", description: "Your right to a steward", descriptionEs },
  });

  it("describes a rights lesson in Spanish and falls back to English when the Spanish is empty", () => {
    expect(planItemInLanguage(lesson("Su derecho a un delegado"), "en").meta).toBe("Your right to a steward");
    expect(planItemInLanguage(lesson("Su derecho a un delegado"), "es").meta).toBe("Su derecho a un delegado");
    expect(planItemInLanguage(lesson(""), "es").meta).toBe("Your right to a steward");
  });

  const client = (titleEs) => ({
    rpc: vi.fn(async (name) => (name === "get_open_ballot_nominations"
      ? { data: [{ ballotId: "ballot-officers", title: "Officer election", titleEs, nominationsCloseAt: "2099-12-01T23:00:00.000Z", nominations: [] }], error: null }
      : { data: null, error: { code: "PGRST202", message: `no ${name}` } })),
  });
  const titleShown = async (lang, titleEs) => {
    render(<LanguageProvider lang={lang}><BallotNominations client={client(titleEs)} /></LanguageProvider>);
    const card = await screen.findByRole("region");
    return within(card).getByRole("heading", { level: 3 }).textContent;
  };

  it("names an open nomination ballot in the reader's language", async () => {
    expect(await titleShown("en", "Elección de directiva")).toBe("Officer election");
    cleanup();
    expect(await titleShown("es", "Elección de directiva")).toBe("Elección de directiva");
    cleanup();
    expect(await titleShown("es", "  ")).toBe("Officer election");
  });
});
