// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { CaseBulkActions } from "../src/components/CaseBulkActions.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { mountStylesheets } from "./helpers/appStylesheet.js";

vi.mock("../src/lib/deferredObservability.js", () => ({ captureSanitizedDiagnostic: vi.fn() }));

beforeAll(async () => { await loadLanguage("es"); });
beforeAll(() => mountStylesheets(
  "src/components/busyControls.css", "src/components/workspacePages.css",
  "src/sg-tokens.css", "src/styles.css", "src/coordinator-theme.css", "src/motion.css", "src/popups.css",
  "src/alt/styles/design.css", "src/alt/styles/shell.css", "src/alt/styles/legacy-adapter.css",
  "src/features/caseMacros/closingMacro.css", "src/components/field.css", "src/components/button.css",
  "src/components/CaseList.css", "src/views/coordinatorButtons.css", "src/views/stewardDeskButtons.css",
));
afterEach(cleanup);

const rows = ["A", "B"].map(id => ({ id, status: "active" }));

function Desk({ alternate, coordinator, children }) {
  const desk = <div className="workspace-pages" data-workspace-section={coordinator ? "coordinator-cases" : "steward-caseload"}>
    {coordinator
      ? <div className="screen gq-screen" data-casework-theme="casefile-control">
        <div className="gq-body"><div className="gq-grid">
          <section id="coordinator-cases" className="gq-cases role-section-target">{children}</section>
        </div></div>
      </div>
      : <div className="screen cwk-screen"><div className="cwk-plane"><div className="cwk-grid"><div className="cwk-col">
        <section id="steward-caseload" className="cwk-panel role-section-target">{children}</section>
      </div></div></div></div>}
  </div>;
  return <div className={alternate ? "sg-app sg-app--desktop ugalt ug-has-tabbar" : "sg-app sg-app--desktop"}
    data-workspace-theme="union-ground" data-shell={alternate ? "alt" : undefined}>
    <span data-testid="ring" style={{ color: "var(--ring)" }} />
    <div className={alternate ? "ug-body" : "sg-shell-body"}>
      <main className="app-column app-column--plane" data-view={coordinator ? "coordinator" : "steward"}>
        {alternate ? <div className="ug-legacy-page"><div className="ug-wrap ug-legacy">{desk}</div></div> : desk}
      </main>
    </div>
  </div>;
}

it.each(["en", "es"].flatMap(lang => [
  ["classic", "Coordinator"], ["classic", "Steward"],
  ["alternate", "Coordinator"], ["alternate", "Steward"],
].map(pair => [...pair, lang])))("%s %s %s: bulk focus stays on Apply through a status conflict with one theme ring", async (shell, role, lang) => {
  const write = Promise.withResolvers();
  const api = { bulkUpdateCases: vi.fn(() => write.promise) };
  const onSelectionChange = vi.fn();
  const onDone = vi.fn();
  const translate = (key, vars) => t(lang, key, vars);
  render(<LanguageProvider lang={lang}><Desk alternate={shell === "alternate"} coordinator={role === "Coordinator"}>
    <CaseBulkActions rows={rows} selection={["A", "B"]} onSelectionChange={onSelectionChange} onDone={onDone} api={api} t={translate} />
  </Desk></LanguageProvider>);
  const ring = getComputedStyle(screen.getByTestId("ring")).color;
  function check(control, label) {
    expect(document.activeElement).toBe(control);
    const style = getComputedStyle(control);
    expect.soft([style.outline, style.outlineOffset, style.boxShadow], label).toEqual([`3px solid ${ring}`, "2px", "none"]);
  }
  fireEvent.click(screen.getByText(translate("caseBulk.setStatus")));
  const apply = screen.getByText(translate("caseBulk.applyToCount", { count: 2 }));
  apply.focus();
  check(apply, "Apply before submit");
  fireEvent.click(apply);
  expect(apply.getAttribute("aria-busy")).toBe("true");
  expect(apply.getAttribute("aria-disabled")).toBe("true");
  expect(apply.disabled).toBe(false);
  fireEvent.click(apply);
  await act(async () => write.reject(new MemberApiError("Bulk update cases", { code: "PT409", message: "case status changed" })));
  expect(screen.getByRole("alert").textContent).toContain(lang === "es" ? "Cambió el estado" : "status changed");
  expect(api.bulkUpdateCases).toHaveBeenCalledExactlyOnceWith(["A", "B"], "active", { status: "resolved" });
  expect(onSelectionChange).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  check(apply, "Apply after PT409");
});

it("keeps both focus paths off the macro picker and neighboring controls", () => {
  const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
  const visible = rules.find(rule => rule.selectorText?.includes(".case-bulk__form") && rule.selectorText.includes(":focus-visible"));
  expect(visible).toBeTruthy();
  const selector = visible.selectorText.replaceAll(":focus-visible", ":focus");
  const fallback = rules.filter(rule => rule.conditionText === "not selector(:focus-visible)")
    .flatMap(rule => [...rule.cssRules]).find(rule => rule.selectorText === selector);
  expect(fallback?.style.cssText).toBe(visible.style.cssText);
  const { container } = render(<>
    <div className="case-bulk sg-controls">
      <div className="case-bulk__form case-bulk__macros"><div className="case-bulk__macro">
        <button type="button" className="sg-button sg-button--secondary">Macro</button>
      </div></div>
      <form className="case-bulk__form"><button type="submit">Apply</button></form>
    </div>
    <div className="case-list sg-controls"><button type="button">Sort</button></div>
  </>);
  expect([...container.querySelectorAll(selector.replaceAll(":focus", ""))]).toEqual([screen.getByText("Apply")]);
});
