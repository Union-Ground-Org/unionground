import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { KanbanCalendar } from "../src/views/KanbanCalendar.jsx";
import { labelInNameMismatches, visibleText } from "./helpers/labelInName.js";

// BUG-UNIONGROUND-CALENDAR-TASK-LABEL-IN-NAME-20261213 (ledger 1740, assurance
// smoke 2767): a calendar task button's name put its unit and dates between
// the words the chip shows ("<title>, WOR-n, <dates>, <status>"), so Axe
// failed Label in Name (WCAG 2.5.3) on every chip at 1024px. The name now
// starts with the shown words in the order they are drawn (title, key when
// drawn, status word, unit) and keeps the rest after them (dates, a key the
// chip does not draw, priority), each once.

const TASKS = [
  // Long, crosses three weeks, so its segments are clipped; no unit.
  { id: "span", taskNumber: 201, title: "Prepare bargaining calendar", status: "in_progress", priority: "high", startDate: "2026-08-01", dueDate: "2026-08-10", assigneeName: "Jordan Lee" },
  // Long, with a unit.
  { id: "unit-long", taskNumber: 205, title: "Steward roster check", status: "needs_review", priority: "medium", startDate: "2026-08-12", dueDate: "2026-08-14", unitId: "unit-a", unitName: "Team A", assigneeName: "Ana Ruiz" },
  // Short (one day), with a unit.
  { id: "unit-short", taskNumber: 206, title: "Issue intake", status: "done", priority: "low", startDate: "2026-08-25", dueDate: "2026-08-25", unitId: "unit-a", unitName: "Team A" },
  // Short milestone, no unit, no assignee.
  { id: "milestone", taskNumber: 202, title: "Ratification milestone", status: "to_do", priority: "medium", startDate: "2026-08-18", dueDate: "2026-08-18", milestone: true },
  // Short, due date only.
  { id: "half", taskNumber: 203, title: "Due-only records request", status: "backlog", priority: "low", startDate: null, dueDate: "2026-08-20" },
];

function Harness(props) {
  const { lang, t } = useLang();
  return <KanbanCalendar {...props} t={t} lang={lang} />;
}

function renderCalendar({ lang = "en", desktopWork = true, theme = IDENTITY_WORKSPACE_THEME } = {}) {
  const props = {
    tasks: structuredClone(TASKS),
    chapterId: "wor",
    desktopWork,
    onOpenTask: vi.fn(),
    onUpdate: vi.fn(async (_id, patch) => patch),
    onCreateDate: vi.fn(async () => null),
    liveAnnounce: vi.fn(),
  };
  render(
    <WorkspaceThemeContext.Provider value={theme}>
      <LanguageProvider lang={lang}><Harness {...props} /></LanguageProvider>
    </WorkspaceThemeContext.Provider>,
  );
  return props;
}

function hideDetails(lang) {
  fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Configuración de vista del calendario" : "Calendar view settings" }));
  const settings = screen.getByRole("dialog");
  const details = within(settings).getByRole("button", { pressed: true, name: lang === "es" ? /detalles/i : /details/i });
  fireEvent.click(details);
  fireEvent.keyDown(document.body, { key: "Escape" });
}

const chips = () => [...document.querySelectorAll("button.kan-chip")];
const count = (haystack, needle) => haystack.split(needle).length - 1;

function mockNarrow(matches) {
  window.matchMedia = vi.fn((query) => ({
    matches: matches && query === "(max-width: 700px)",
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 7, 1, 12));
});

afterEach(() => {
  vi.useRealTimers();
  window.matchMedia = originalMatchMedia;
});

const LAYOUTS = [];
for (const lang of ["en", "es"]) {
  for (const desktopWork of [true, false]) {
    for (const details of [true, false]) {
      for (const theme of [IDENTITY_WORKSPACE_THEME, null]) {
        LAYOUTS.push({ lang, desktopWork, details, theme, label: `${lang} ${desktopWork ? "desktop" : "tablet"} ${details ? "full" : "compact"} ${theme ? "proxy" : "plain"}` });
      }
    }
  }
}

describe("calendar task names start with the words the chip shows (WCAG 2.5.3)", () => {
  it.each(LAYOUTS)("$label: every chip's name holds its visible words in reading order", ({ lang, desktopWork, details, theme }) => {
    renderCalendar({ lang, desktopWork, theme });
    if (!details) hideDetails(lang);
    const all = chips();
    // Clipped long segments, short segments, units and milestones are all drawn.
    expect(all.length).toBeGreaterThanOrEqual(7);
    expect(all.some((chip) => chip.classList.contains("kan-chip--clip-l"))).toBe(true);
    expect(all.some((chip) => chip.classList.contains("kan-chip--clip-r"))).toBe(true);
    expect(all.some((chip) => chip.classList.contains("kan-chip--short-segment"))).toBe(true);
    expect(all.every((chip) => chip.classList.contains("kan-chip--compact") === !details)).toBe(true);
    expect(labelInNameMismatches(all)).toEqual([]);
  });

  it.each(LAYOUTS)("$label: every chip keeps its title, key, status, dates, unit and priority, each once", ({ lang, desktopWork, details, theme }) => {
    renderCalendar({ lang, desktopWork, theme });
    if (!details) hideDetails(lang);
    for (const chip of chips()) {
      const task = TASKS.find((item) => item.id === chip.dataset.taskId);
      const name = chip.getAttribute("aria-label");
      const status = chip.querySelector(".task-status-word");
      // The status stays drawn as a word in every layout.
      expect(status?.textContent).toBeTruthy();
      expect(count(name, task.title)).toBe(1);
      expect(count(name, `WOR-${task.taskNumber}`)).toBe(1);
      expect(count(name, status.textContent)).toBe(1);
      if (task.unitName) expect(count(name, task.unitName)).toBe(1);
      expect(name).toMatch(/\d.*–.*\d/u);
      const priority = theme ? { high: lang === "es" ? /alta/i : /high/i, low: lang === "es" ? /baja/i : /low/i, medium: /normal/i }[task.priority] : null;
      if (priority) expect(name.split(", ").at(-1)).toMatch(priority);
      // The title leads the name, as it leads the chip.
      expect(name.startsWith(`${task.title}, `)).toBe(true);
      // A key the chip draws is spoken right after the title; one it does not
      // draw is spoken after the visible words.
      const drawnKey = chip.querySelector(".kan-card__key");
      const afterTitle = name.slice(task.title.length + 2);
      if (drawnKey) expect(afterTitle.startsWith(`WOR-${task.taskNumber}, `)).toBe(true);
      else expect(afterTitle.startsWith(`${status.textContent}`)).toBe(true);
      expect(visibleText(chip)).not.toMatch(/–/u);
    }
  });

  it("names a full desktop chip in English with the shown words first", () => {
    renderCalendar({ lang: "en" });
    const en = document.querySelector('button.kan-chip[data-task-id="unit-long"]');
    expect(en).toHaveAttribute("aria-label", "Steward roster check, WOR-205, Review, Team A, Aug 12 – Aug 14, Normal");
  });

  it("names a full desktop chip in Spanish with the shown words first", () => {
    renderCalendar({ lang: "es" });
    const es = document.querySelector('button.kan-chip[data-task-id="unit-long"]');
    expect(es.querySelector(".task-status-word")).toHaveTextContent("Revisión");
    expect(es.getAttribute("aria-label")).toMatch(/^Steward roster check, WOR-205, Revisión, Team A, \S+ \S+ – \S+ \S+, Normal$/u);
    expect(labelInNameMismatches([es])).toEqual([]);
  });

  it("moves the key after the shown words when a short desktop chip does not draw it", () => {
    renderCalendar({ lang: "en" });
    const chip = document.querySelector('button.kan-chip[data-task-id="unit-short"]');
    expect(chip).toHaveClass("kan-chip--short-segment");
    expect(chip.querySelector(".kan-card__key")).toBeNull();
    expect(chip).toHaveAttribute("aria-label", "Issue intake, Done, Team A, Aug 25 – Aug 25, WOR-206, Low");
  });

  it("does not draw a hidden key in a compact chip above phone width, and names it after the shown words", () => {
    mockNarrow(false);
    renderCalendar({ lang: "en", desktopWork: false });
    hideDetails("en");
    const chip = document.querySelector('button.kan-chip[data-task-id="unit-long"]');
    expect(chip).toHaveClass("kan-chip--compact");
    expect(chip.querySelector(".kan-card__key")).toBeNull();
    expect(chip).toHaveAttribute("aria-label", "Steward roster check, Review, Team A, Aug 12 – Aug 14, WOR-205, Normal");
  });

  it("keeps the key drawn and spoken after the title in a compact chip at phone width", () => {
    mockNarrow(true);
    renderCalendar({ lang: "en", desktopWork: false });
    hideDetails("en");
    const chip = document.querySelector('button.kan-chip[data-task-id="unit-long"]');
    expect(chip).toHaveClass("kan-chip--compact");
    expect(chip.querySelector(".kan-card__key")).toHaveTextContent("WOR-205");
    expect(chip).toHaveAttribute("aria-label", "Steward roster check, WOR-205, Review, Team A, Aug 12 – Aug 14, Normal");
    expect(labelInNameMismatches(chips())).toEqual([]);
  });

  it("keeps opening and keyboard rescheduling on the renamed chip", async () => {
    const props = renderCalendar({ lang: "en" });
    const chip = screen.getByRole("button", { name: /^Due-only records request, Backlog, / });
    fireEvent.click(chip);
    expect(props.onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: "half" }));
    fireEvent.keyDown(chip, { key: "ArrowRight", altKey: true });
    await vi.waitFor(() => expect(props.onUpdate).toHaveBeenCalledWith("half", { startDate: "2026-08-21", dueDate: "2026-08-21" }));
  });
});
