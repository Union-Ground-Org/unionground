import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SubprocessorRegisterView } from "../src/views/SubprocessorRegisterView.jsx";

// UX-UG-AUDIT-SIGNEDOUT-WORDING-NAMES-IDS-AND-DATES-20261207 (#12825,
// g4-037): a change-history entry whose reviewed summary already opens with
// its own label ("Wording only:", "Scope widened:") is not given a second one.

describe("the subprocessor change history", () => {
  it.each([
    ["en", "Scope amended", ["Wording only", "Scope widened", "Scope amended"]],
    ["es", "Alcance modificado", ["Solo cambia la redacción", "Alcance ampliado", "Alcance modificado"]],
  ])("never chains two change labels in %s", (lang, prefix, labels) => {
    const html = renderToStaticMarkup(<LanguageProvider lang={lang}><SubprocessorRegisterView /></LanguageProvider>);
    const history = html.slice(html.indexOf('class="legal-history"'));
    for (const label of labels) expect(history).not.toContain(`${prefix}: ${label}:`);
  });
});
