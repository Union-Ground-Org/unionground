// Ledger 1314: in the Fern layout (which Proxy shares) the Forms page put In
// progress and Start a form side by side, and Archived drafts landed alone in the right column. Archived drafts now
// sits in the In progress card under its heading, and the page is one column at every width.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormsView } from "../src/views/FormsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

const draft = { id: "grv-1", templateKey: "grievance", status: "draft", step: 0, answers: {}, cosigners: [] };
afterEach(() => cleanup());

function forms({ theme, list = [draft] }) {
  render(
    <WorkspaceThemeContext.Provider value={theme}>
      <LanguageProvider lang="en">
        <FormsView data={{ member: { id: "m1" }, forms: list }} onSaveDraft={vi.fn().mockResolvedValue("x")} onSubmit={vi.fn()}
          onDiscardDraft={vi.fn()} formArchiveApi={{ list: vi.fn(), restore: vi.fn() }} onRestoredDraft={vi.fn()} />
      </LanguageProvider>
    </WorkspaceThemeContext.Provider>,
  );
}

describe("Archived drafts sits with the drafts", () => {
  it("is in the In progress card, under its heading, in the Fern layout", () => {
    forms({ theme: "union-ground" });
    const toggle = screen.getByRole("button", { name: "Archived drafts" });
    const card = toggle.closest(".fern-forms__drafts");
    expect(card).not.toBeNull();
    expect(card.querySelector(".fern-forms__heading").compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Archived drafts" })).toHaveLength(1);
  });

  it("still shows once when there are no drafts", () => {
    forms({ theme: "union-ground", list: [] });
    expect(screen.getAllByRole("button", { name: "Archived drafts" })).toHaveLength(1);
  });

  it("lays In progress and Start a form out in one column", () => {
    const css = readFileSync(resolve(process.cwd(), "src/views/fern-forms.css"), "utf8");
    expect(css).not.toMatch(/fern-forms__start:has\(\.fern-forms__drafts\):has\(\.mforms-grid\)/u);
    expect(css).toMatch(/\.sg-app\[data-fern-layout\] \.fern-forms \.fern-forms__start \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/u);
  });
});
