import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BusyButton } from "../src/components/BusyControls.jsx";
import { PageQuestion } from "../src/features/caseCorrections/PageQuestion.jsx";
import { ClosingMacroQuestion } from "../src/features/caseMacros/ClosingMacroQuestion.jsx";
import { mountStylesheets } from "./helpers/appStylesheet.js";

vi.mock("../src/lib/LanguageContext.jsx", () => ({ useLang: () => ({ lang: "en", t: key => key }) }));
vi.mock("../src/lib/memberApi.js", () => ({ ASSIGN_LEAVE_UNCHANGED: "unchanged" }));

let rules;
beforeEach(() => {
  const remove = mountStylesheets("src/features/caseMacros/closingMacro.css");
  rules = [...document.styleSheets[document.styleSheets.length - 1].cssRules];
  return remove;
});
afterEach(cleanup);

// Match the real rule's structural selector without simulating a keypress or
// focusing a disabled Confirm. This tests local declarations, not paint.
function checkRing(button, applies = true) {
  expect(button).toBeTruthy();
  const hits = rules.filter(rule => rule.selectorText?.includes(":focus-visible")
    && button.matches(rule.selectorText.replaceAll(":focus-visible", "")));
  expect(hits, button.getAttribute("aria-label") || button.textContent).toHaveLength(applies ? 1 : 0);
  if (applies) {
    const { style } = hits[0];
    expect(style.getPropertyValue("outline")).toBe("3px solid var(--ring)");
    expect(style.getPropertyValue("outline-offset")).toBe("2px");
    expect(style.getPropertyValue("box-shadow")).toBe("none");
  }
}

it("targets the macro trigger and leaves a neighboring bulk button alone", () => {
  const { container } = render(<div className="case-bulk">
    <div className="case-bulk__macro"><BusyButton className="sg-button sg-button--secondary">Macro</BusyButton></div>
    <BusyButton className="sg-button sg-button--secondary">Other</BusyButton>
  </div>);
  const [macro, other] = container.querySelectorAll("button");
  checkRing(other, false);
  checkRing(macro);
});

it("leaves another PageQuestion alone even with a live status line", () => {
  render(<PageQuestion title="Other" confirmLabel="OK" onClose={vi.fn()} onConfirm={vi.fn()}>
    <p role="status" className="confirm-action__fact">Checking</p>
  </PageQuestion>);
  const buttons = screen.getByRole("dialog").querySelectorAll("button");
  expect(buttons).toHaveLength(3);
  buttons.forEach(button => checkRing(button, false));
});

it.each(["loading", "error", "ready"])("covers the closing question buttons during %s", async state => {
  const macro = { id: "m", active: true, name: "Close", actions: [{ kind: "set_status", status: "resolved" }] };
  const api = {
    listMacros: async () => [macro],
    loadCaseClosingFacts: async () => state === "error" ? [] : [{ id: "c", status: "active", deadlines: [] }],
  };
  const props = { macro, api, ids: ["c"], isUnconfirmed: () => false, onListed: vi.fn(), onRun: vi.fn(), onClose: vi.fn() };
  const mount = () => render(<ClosingMacroQuestion {...props} />);
  if (state === "loading") mount();
  else await act(async () => { mount(); });
  const dialog = screen.getByRole("dialog");
  const confirm = dialog.querySelector(".dialog-primary");
  expect(confirm.disabled).toBe(state !== "ready");
  const retry = dialog.querySelector(".closing-macro__reason > button");
  expect(Boolean(retry)).toBe(state === "error");
  if (retry) checkRing(retry);
  checkRing(dialog.querySelector("header > button"));
  checkRing(dialog.querySelector(".confirm-action__actions > .dialog-secondary"));
  checkRing(confirm);
  expect(props.onRun).not.toHaveBeenCalled();
});

it("keeps the same scope and ring in browsers without :focus-visible", () => {
  const visible = rules.find(rule => rule.selectorText?.includes(":focus-visible"));
  const fallback = rules.find(rule => rule.conditionText === "not selector(:focus-visible)");
  expect(fallback?.cssRules).toHaveLength(1);
  expect(fallback.cssRules[0].selectorText).toBe(visible.selectorText.replaceAll(":focus-visible", ":focus"));
  expect(fallback.cssRules[0].style.cssText).toBe(visible.style.cssText);
});
