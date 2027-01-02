import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DeskIssueSignals } from "../src/features/issueIntelligence/DeskIssueSignals.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// #8040: the desk's issue panel is fetched after the desk. Its place among the desk's
// signals is a grid column, so nothing may stand around it, also after a second try.
const line = vi.hoisted(() => ({ broken: false }));
vi.mock("../src/features/issueIntelligence/IssueSignals.jsx", async (original) => {
  const panel = await original();
  return { get IssueSignalsStaffPanel() {
    if (line.broken) throw new TypeError("Failed to fetch dynamically imported module: https://example.invalid/assets/IssueSignals.js");
    return panel.IssueSignalsStaffPanel;
  } };
});
beforeEach(() => { line.broken = false; });
const client = () => ({ rpc: vi.fn(async () => ({ data: { enabled: false, signals: [] }, error: null })) });
const desk = (issueSignals, lang = "en") => render(<LanguageProvider lang={lang}><textarea aria-label="note" />
  <div data-testid="signals"><DeskIssueSignals issueSignals={issueSignals} hat="steward" onStartIntake={vi.fn()} /><section className="cs-panel" /></div></LanguageProvider>);
const signals = () => [...screen.getByTestId("signals").children].map((node) => `${node.tagName}.${node.className}`);

it("stands in its column from the start, and is the panel itself once fetched", async () => {
  desk({ client: client(), scopeKey: "a" });
  expect(signals()).toEqual(["SECTION.issue-panel", "SECTION.cs-panel"]);
  expect(screen.getByRole("status")).toHaveTextContent(t("en", "pager.loading"));
  expect(await screen.findByTestId("issue-intelligence-panel", {}, { timeout: 8000 })).toBe(screen.getByTestId("signals").firstElementChild);
  expect(signals()).toEqual(["SECTION.issue-panel", "SECTION.cs-panel"]);
});

it.each(["en", "es"])("says that it did not download, keeps a typed note, and fetches it at the next try (%s)", async (lang) => {
  line.broken = true;
  desk({ client: client(), scopeKey: "a" }, lang);
  fireEvent.change(screen.getByLabelText("note"), { target: { value: "Call back Monday" } });
  const failed = () => screen.findByRole("alert", {}, { timeout: 8000 });
  expect(await failed()).toHaveTextContent(t(lang, "app.shellPartLoadFailed"));
  expect(screen.queryByRole("link")).toBeNull();
  const again = () => { const button = screen.getByRole("button", { name: t(lang, "app.tryAgain") }); button.focus(); fireEvent.click(button); };
  again();
  expect(screen.getByRole("status")).toHaveTextContent(t(lang, "pager.loading"));
  // The second time a new tab is offered too: a request that hangs is not sent twice on one page.
  await failed();
  expect(screen.getByRole("link", { name: t(lang, "app.panelNewTab") })).toHaveAttribute("target", "_blank");
  line.broken = false;
  again();
  const panel = await screen.findByTestId("issue-intelligence-panel", {}, { timeout: 8000 });
  expect(signals()).toEqual(["SECTION.issue-panel", "SECTION.cs-panel"]);
  expect(panel).toBe(screen.getByTestId("signals").firstElementChild);
  await waitFor(() => expect(panel).toHaveFocus());
  expect(screen.getByLabelText("note")).toHaveValue("Call back Monday");
});

it("shows nothing without a session, as the panel itself", () => {
  desk({ createSessionClient: vi.fn(), session: null, scopeKey: "" });
  expect(signals()).toEqual(["SECTION.cs-panel"]);
});

// A press or a key elsewhere says that the person has gone on: the panel comes, focus stays with them.
it.each([
  ["a press on plain text", () => fireEvent.pointerDown(screen.getByText("Elsewhere on the desk"))],
  ["a key outside the card", () => fireEvent.keyDown(document.body, { key: "PageDown" })],
])("leaves focus alone after Try again when %s came before the panel", async (_what, goOn) => {
  line.broken = true;
  render(<LanguageProvider lang="en"><p>Elsewhere on the desk</p><div data-testid="signals"><DeskIssueSignals issueSignals={{ client: client(), scopeKey: "a" }} hat="steward" /></div></LanguageProvider>);
  await screen.findByRole("alert", {}, { timeout: 8000 });
  line.broken = false;
  fireEvent.click(screen.getByRole("button", { name: t("en", "app.tryAgain") }));
  expect(screen.getByTestId("signals").firstElementChild).toHaveFocus();
  // As in a browser, a press on plain text takes focus off the card.
  goOn();
  document.activeElement.blur();
  const panel = await screen.findByTestId("issue-intelligence-panel", {}, { timeout: 8000 });
  await new Promise((done) => setTimeout(done, 50));
  expect(panel).not.toHaveFocus();
  expect(document.body).toHaveFocus();
});
