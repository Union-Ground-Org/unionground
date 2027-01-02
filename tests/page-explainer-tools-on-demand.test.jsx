// OPS-UG-SCHEDULED-PROOF-8040-RUN-46820406701 (#13140): the weekly web
// performance budget failed on first-paint JavaScript and CSS. About 140 kB of
// that English was the page explainers' tool names and descriptions, which
// only an open "Tools on this page" list reads. They now load on demand; the
// purpose sentence each page shows at once stays in the catalogue.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { catalogue } from "../src/lib/i18n.js";
import { pageExplainerToolsCatalogue } from "../src/lib/i18n/pageExplainerTools.js";
import { isCatalogueModule } from "../scripts/lib/app-chunks.mjs";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const TOOL_KEY = /^ {2}"pageExplainer\.[^"]+\.(?:name|what)": /m;

describe("page explainer tool strings", () => {
  it("stay out of the catalogue chunk every first paint fetches", () => {
    expect(isCatalogueModule("/repo/src/lib/i18n/locales/en/pageExplainer.js")).toBe(true);
    expect(isCatalogueModule("/repo/src/lib/i18n/pageExplainerTools.js")).toBe(false);
    expect(isCatalogueModule("/repo/src/lib/i18n/features/pageExplainerToolsStrings.js")).toBe(false);
    for (const locale of ["en", "es"]) {
      expect(readFileSync(`src/lib/i18n/locales/${locale}/pageExplainer.js`, "utf8")).not.toMatch(TOOL_KEY);
    }
    expect(Object.keys(pageExplainerToolsCatalogue.en).sort()).toEqual(Object.keys(pageExplainerToolsCatalogue.es).sort());
    // Only the on-demand module and the Spanish barrel name the table; the
    // English barrel and its area modules never do.
    expect(readFileSync("src/lib/i18n.js", "utf8")).not.toContain("pageExplainerTools");
    expect(readFileSync("src/lib/i18n/features/pageExplainerToolsStrings.js", "utf8")).toContain("pageExplainerToolsCatalogue");
    const panelSource = readFileSync("src/features/pageExplainers/PageExplainer.jsx", "utf8");
    expect(panelSource).toContain('import("../../lib/i18n/features/pageExplainerToolsStrings.js")');
    expect(panelSource).not.toMatch(/^import [^\n]*pageExplainerTools/m);
  });

  it("load when the reader opens the tools list, and then name every tool", async () => {
    // The test setup registers every language up front (tests/helpers/
    // browser-setup.js), so take the tool strings out as a cold load has them,
    // and put them back as the on-demand module does when it arrives.
    const keys = Object.keys(pageExplainerToolsCatalogue.en);
    for (const key of keys) delete catalogue.en[key];
    try {
      render(<LanguageProvider><PageExplainer pathname="/m/voting" hat="member" /></LanguageProvider>);
      const panel = screen.getByRole("complementary", { name: "About this page" });
      expect(within(panel).getByText(catalogue.en["pageExplainer.voting.purpose"])).toBeTruthy();
      const toggle = within(panel).getByRole("button");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(within(panel).getByRole("list").getAttribute("aria-busy")).toBe("true");
      // Ledger 1331: the open list says it is loading, never an empty box.
      expect(within(panel).getByRole("status")).toHaveTextContent(catalogue.en["pageExplainer.toolsLoading"]);
      expect(within(panel).getAllByRole("listitem")).toHaveLength(1);
      Object.assign(catalogue.en, pageExplainerToolsCatalogue.en);
      const name = pageExplainerToolsCatalogue.en["pageExplainer.voting.ballots.name"];
      expect(await within(panel).findByText(name)).toBeTruthy();
      const list = within(panel).getByRole("list");
      expect(list.getAttribute("aria-busy")).toBeNull();
      expect(within(list).getByText(pageExplainerToolsCatalogue.en["pageExplainer.voting.ballots.what"])).toBeTruthy();
      expect(within(list).queryByText(/^pageExplainer\./)).toBeNull();
    } finally {
      Object.assign(catalogue.en, pageExplainerToolsCatalogue.en);
    }
  });
});

