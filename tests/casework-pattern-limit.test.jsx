import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

it.each([
  ["en", "Scan reports", /This list shows up to the 100 most recently detected patterns\./],
  ["es", "Analizar informes", /Esta lista muestra hasta los 100 patrones detectados más recientemente\./],
])("explains the retaliation-pattern list limit in %s", async (lang, scanLabel, notice) => {
  const api = {
    loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], patterns: [], drafts: [], templates: [] }),
    scanRetaliationPatterns: vi.fn(),
  };
  render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="chapter-fixture" api={api} /></LanguageProvider>);

  const scan = await screen.findByRole("button", { name: scanLabel });
  expect(within(scan.closest("article")).getByText(notice)).toBeVisible();
});
