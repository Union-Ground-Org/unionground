import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ChapterSheet } from "../src/components/ChapterSheet.jsx";
import { Dialog } from "../src/components/Dialog.jsx";
import { mountStylesheets, styleRule } from "./helpers/appStylesheet.js";

vi.mock("../src/lib/LanguageContext.jsx", () => ({ useLang: () => ({ t: key => key }) }));

beforeAll(() => mountStylesheets(
  "src/sg-tokens.css", "src/styles.css", "src/components/Dialog.css",
  "src/alt/styles/design.css", "src/alt/styles/legacy-adapter.css",
));
afterEach(cleanup);

it.each([
  ["classic", "Dialog"], ["alternate", "Dialog"],
  ["classic", "ChapterSheet"], ["alternate", "ChapterSheet"],
])("%s %s: Close receives a single theme focus ring", (shell, surface) => {
  render(<div className={shell === "alternate" ? "sg-app ugalt" : "sg-app"} data-workspace-theme="union-ground">
    <span data-testid="theme-ring" style={{ color: "var(--ring)" }} />
    {surface === "ChapterSheet"
      ? <ChapterSheet chapterName="Campaign" onClose={vi.fn()} onNavigate={vi.fn()} />
      : <Dialog title="Question" onClose={vi.fn()}><button type="button">Other</button></Dialog>}
  </div>);
  const close = screen.getByRole("button", { name: "dialogs.close" });
  expect(document.activeElement).toBe(close);
  const ring = getComputedStyle(screen.getByTestId("theme-ring")).color;
  const style = getComputedStyle(close);
  expect([style.outline, style.outlineOffset, style.boxShadow]).toEqual([`3px solid ${ring}`, "2px", "none"]);
});

it("limits the legacy focus fallback to the same header Close", () => {
  const close = ".app-dialog > header > button";
  const visible = styleRule(`${close}:focus-visible`);
  const fallback = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
    .filter(rule => rule.conditionText === "not selector(:focus-visible)")
    .flatMap(rule => [...rule.cssRules]).find(rule => rule.selectorText === `${close}:focus`);
  expect(visible).toBeTruthy();
  expect(fallback?.style.cssText).toBe(visible.cssText);
});
