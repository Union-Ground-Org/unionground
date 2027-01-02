import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { SearchView } from "../src/views/SearchView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// Ledger 1360 (U10-R2-31) and 1361 (U10-R2-32): typing on the search page must
// not move the field or the results. The header holds the results tile's
// height from the start, and in the Fern layout a wait is one line in the
// hero's hint slot instead of a card inserted above the results.

function pendingCaseSearch() {
  return vi.fn(() => {
    const builder = {
      abortSignal: vi.fn(() => builder),
      then() { return new Promise(() => {}); },
    };
    return builder;
  });
}

function renderSearch(theme, overrides = {}) {
  const props = {
    data: fallbackData,
    onProfile: vi.fn(),
    onAssistant: vi.fn(),
    onOpenResult: vi.fn(),
    onAskCompass: vi.fn(),
    ...overrides,
  };
  const view = render(
    <LanguageProvider lang="en">
      <WorkspaceThemeContext.Provider value={theme}>
        <SearchView {...props} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
  return view;
}

describe("search waits stay in the hero (ledger 1360, 1361)", () => {
  for (const theme of [IDENTITY_WORKSPACE_THEME, IDENTITY_WORKSPACE_THEME]) {
    it(`shows the case search wait under the field, not above the results (${theme})`, async () => {
      const view = renderSearch(theme, { caseSearchClient: { rpc: pendingCaseSearch() } });
      const hero = view.container.querySelector(".fern-search__hero");
      expect(hero.querySelector(".fern-search__hint")).toHaveTextContent(/Search/);
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "filing" } });
      const wait = await screen.findByText("Searching every issue you can access…");
      expect(wait).toHaveAttribute("role", "status");
      expect(wait.closest(".fern-search__hero")).toBe(hero);
      expect(wait).toHaveClass("fern-search__wait");
      expect(view.container.querySelector(".fern-search__feedback .search-hint")).toBeNull();
    });
  }

  it("leaves the wait where it was outside the Fern layout (a reward palette)", async () => {
    const view = renderSearch("cobalt-signal", { caseSearchClient: { rpc: pendingCaseSearch() } });
    expect(view.container.querySelector(".fern-search__hero")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "filing" } });
    const wait = await screen.findByText("Searching every issue you can access…");
    expect(wait).toHaveClass("search-hint");
    expect(wait).not.toHaveClass("fern-search__wait");
  });

  it("keeps the wait slot one line tall and the header as tall as the results tile", () => {
    const css = readFileSync("src/views/fern-search.css", "utf8");
    expect(css).toMatch(/\.fern-search__wait \{ min-height: 1\.55em; \}/);
    expect(css).toMatch(/\.fern-search__header \{[^}]*min-height: 71px;/);
  });
});
