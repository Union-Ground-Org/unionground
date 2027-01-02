// Ledger 1318 (the #13361 part): the change history treated any summary that
// opened with up to 30 characters and a colon as already labelled, so one that
// opens with a provider's name ("Resend: ...") lost its "Scope amended:"
// label. Only the register's own change labels count now.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/subprocessorRegister.js", async (importOriginal) => {
  const actual = await importOriginal();
  const provider = actual.register.providers[0];
  const amendment = {
    // This register has no amendment of its own yet, so the suite writes one.
    kind: "amendment",
    previous: provider,
    providers: [provider.id],
    announced: "2026-12-01",
    summary: { en: "Resend: a second sending region is added.", es: "Resend: se añade una segunda región de envío." },
  };
  return { ...actual, register: { ...actual.register, history: [...actual.register.history, amendment] } };
});

const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
const { SubprocessorRegisterView } = await import("../src/views/SubprocessorRegisterView.jsx");

describe("a change summary that opens with a provider's name", () => {
  it.each([
    ["en", "Scope amended: Resend: a second sending region is added."],
    ["es", "Alcance modificado: Resend: se añade una segunda región de envío."],
  ])("still gets its change label (%s)", (lang, expected) => {
    const html = renderToStaticMarkup(<LanguageProvider lang={lang}><SubprocessorRegisterView /></LanguageProvider>);
    const history = html.slice(html.indexOf('class="legal-history"'));
    expect(history).toContain(expected);
    // The register's own labelled summaries still get no second label.
    expect(history).not.toMatch(/(Scope amended|Alcance modificado): (Wording only|Scope widened|Scope amended|Solo cambia la redacción|Alcance ampliado|Alcance modificado):/u);
  });
});
