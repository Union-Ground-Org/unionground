// Ledger 1331 (#13403): when the page explainer's tool words do
// not load, the open list says so and offers Try again, in both languages.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { pageExplainerToolsCatalogue } from "../src/lib/i18n/pageExplainerTools.js";

const attempts = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/lib/i18n/features/pageExplainerToolsStrings.js", () => {
  attempts.count += 1;
  throw new Error("offline");
});

const { PageExplainer } = await import("../src/features/pageExplainers/PageExplainer.jsx");
const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");

const removed = Object.keys(pageExplainerToolsCatalogue.en);
afterEach(() => { Object.assign(catalogue.en, pageExplainerToolsCatalogue.en); });

describe("a tools list whose words did not load", () => {
  it.each([["en", "About this page"], ["es", "Sobre esta página"]])("says so and offers Try again (%s)", async (lang, panelName) => {
    const words = catalogue[lang];
    // The test setup registers every language; take the tool words out as a
    // cold load has them (Spanish falls back to the same missing English).
    for (const key of removed) delete catalogue.en[key];
    const spanishTools = lang === "es" ? Object.fromEntries(removed.map((key) => [key, catalogue.es?.[key]])) : null;
    if (spanishTools) for (const key of removed) delete catalogue.es?.[key];
    try {
      render(<LanguageProvider lang={lang}><PageExplainer pathname="/m/voting" hat="member" /></LanguageProvider>);
      const panel = within(screen.getByRole("complementary", { name: panelName }));
      fireEvent.click(panel.getByRole("button"));
      expect(panel.getByRole("status")).toHaveTextContent(words["pageExplainer.toolsLoading"]);
      expect(await panel.findByRole("alert")).toHaveTextContent(words["pageExplainer.toolsFailed"]);
      expect(panel.getByRole("list").getAttribute("aria-busy")).toBeNull();
      const retry = panel.getByRole("button", { name: words["pageExplainer.toolsRetry"] });
      fireEvent.click(retry);
      expect(panel.getByRole("status")).toHaveTextContent(words["pageExplainer.toolsLoading"]);
      expect(await panel.findByRole("alert")).toHaveTextContent(words["pageExplainer.toolsFailed"]);
      expect(document.activeElement?.getAttribute("aria-expanded")).toBe("true");
    } finally {
      if (spanishTools) Object.assign(catalogue.es, spanishTools);
    }
  });
});
