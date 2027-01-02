// ledger 1300: the Tasks calendar filled chips in
// status colours with no key, and board cards in a workstream column never said their status. A colour that
// carries a status now has a key and a word, in English and Spanish.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t as translate } from "../src/lib/i18n.js";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { KanbanBoard } from "../src/views/KanbanBoard.jsx";
import { KanbanCalendar, TASK_KEY_STATUSES } from "../src/views/KanbanCalendar.jsx";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-08-01T12:00:00")); });
afterEach(() => { vi.useRealTimers(); cleanup(); });

function Calendar(props) {
  const { lang, t } = useLang();
  return <KanbanCalendar {...props} t={t} lang={lang} />;
}

function renderCalendar(lang) {
  const data = structuredClone(fallbackData);
  render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
    <Calendar tasks={data.tasks} chapterId={data.member.chapterId} onOpenTask={vi.fn()} onUpdate={vi.fn(async () => ({}))}
      onCreateDate={vi.fn(async () => ({ id: "x" }))} liveAnnounce={vi.fn()} />
  </WorkspaceThemeContext.Provider></LanguageProvider>);
  return data.tasks;
}

describe("the calendar's status colours have a key and a word", () => {
  it.each([["en", "What the colours mean"], ["es", "Qué significan los colores"]])("shows a key naming every status (%s)", (lang, name) => {
    renderCalendar(lang);
    const key = screen.getByRole("list", { name });
    const items = within(key).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(TASK_KEY_STATUSES.map((status) => translate(lang, `tasks.status.${status}`)));
    items.forEach((item, index) => expect(item.querySelector(".task-status-key__swatch")).toHaveAttribute("data-status", TASK_KEY_STATUSES[index]));
  });

  it("names each chip's status in words, on its face and to a screen reader", () => {
    renderCalendar("en");
    const chips = [...document.querySelectorAll("button.kan-chip")];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      const status = [...chip.classList].find((name) => name.startsWith("kan-chip--") && TASK_KEY_STATUSES.includes(name.slice(10))).slice(10);
      const word = translate("en", `tasks.status.${status}`);
      expect(chip.querySelector(".task-status-word")).toHaveTextContent(word);
      expect(chip.getAttribute("aria-label")).toContain(`, ${word}`);
    }
  });
});

describe("a board card in a workstream column says its status", () => {
  function renderBoard(overrides = {}) {
    const data = structuredClone(fallbackData);
    render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={{ zones: null }}>
      <KanbanBoard tasks={data.tasks} workstreamNames={["Organizing", "Campaign", "Communications", "Grievances", "Safety", "Bargaining", "Political action"]}
        chapterId="wor" t={(key, vars) => translate("en", key, vars)} lang="en" doneVisible focusWorkstream={null}
        onFocusWorkstream={vi.fn()} onOpenTask={vi.fn()} onCycleStatus={vi.fn()} onDropTask={vi.fn()}
        onCreateInline={vi.fn(async () => ({ id: "n" }))} onReorder={vi.fn()} liveAnnounce={vi.fn()} {...overrides} />
    </GroupTimeZonesProvider></LanguageProvider>);
    return data.tasks;
  }

  it("shows a word chip in the status's own fill on every card", () => {
    renderBoard();
    const cards = [...document.querySelectorAll("article.kan-card")];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const chip = card.querySelector(".task-status-chip");
      expect(chip).toHaveAttribute("data-status", card.dataset.status);
      expect(chip).toHaveTextContent(translate("en", `tasks.status.${card.dataset.status}`));
    }
  });

  it("leaves it off in a status column, whose heading already says it", () => {
    const tasks = renderBoard({ focusWorkstream: "Organizing" });
    expect(tasks.some((task) => task.workstream === "Organizing")).toBe(true);
    expect(document.querySelectorAll("article.kan-card").length).toBeGreaterThan(0);
    expect(document.querySelector(".task-status-chip")).toBeNull();
  });

});

// Ledger 1673: "Show details" off makes chips compact, and above phone width
// styles.css hides a compact chip's detail line, where the status word sits.
// The tasks' sheet keeps that line for the status word alone.
describe("a compact calendar chip still names its status (ledger 1673)", () => {
  it("keeps the detail line above phone width with only the status word in it", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    // The compact chip no longer hides its whole detail line.
    expect(styles).toContain(".kan-chip--compact .kan-chip__av, .kan-chip--compact .kan-chip__diamond { display: none; }");
    expect(styles).not.toMatch(/\.kan-chip--compact \.kan-chip__meta \{ display: none; \}/);
    // Above phone width it hides the icon and the key, leaving the status word.
    const wide = /@media \(min-width: 701px\) \{\n {2}\.kan-chip--compact \.kan-chip__meta > svg, \.kan-chip--compact \.kan-chip__meta > \.kan-card__key \{ display: none; \}\n\}/;
    expect(styles).toMatch(wide);
    // The phone-width rule that shows the line with its key is untouched.
    expect(styles).toContain(".kan-chip--compact .kan-chip__meta { display: flex; }");
    const sheet = readFileSync(resolve(process.cwd(), "src/views/taskStatusKey.css"), "utf8");
    expect(sheet).toContain(".kan-chip--compact span.task-status-word::before { content: none; }");
  });
});
