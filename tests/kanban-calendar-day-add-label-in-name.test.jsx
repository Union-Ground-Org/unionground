import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { KanbanCalendar } from "../src/views/KanbanCalendar.jsx";
import { labelInNameMismatches, visibleText } from "./helpers/labelInName.js";

// BUG-UNIONGROUND-CALENDAR-DAY-ADD-LABEL-IN-NAME-20261213 (#14263): off the
// desktop shell a Calendar day is a button that shows a short date ("Aug 1",
// "1 ago") on the first of a month and on today, but was named only "Add
// calendar item on August 1, 2026", so voice control by the shown words could
// miss it and Axe failed Label in Name (WCAG 2.5.3) at 800 and 600px. Its name
// now starts with the shown date, then keeps the add action and the full date.
// A day that shows only its number already has that number in its name.

function Harness(props) {
  const { lang, t } = useLang();
  return <KanbanCalendar {...props} t={t} lang={lang} />;
}

function renderCalendar({ lang = "en", desktopWork = false } = {}) {
  const props = {
    tasks: [],
    chapterId: "wor",
    desktopWork,
    onOpenTask: vi.fn(),
    onUpdate: vi.fn(async (_id, patch) => patch),
    onCreateDate: vi.fn(async () => null),
    liveAnnounce: vi.fn(),
  };
  render(<LanguageProvider lang={lang}><Harness {...props} /></LanguageProvider>);
  return props;
}

const dayButton = (date) => {
  const cell = document.querySelector(`.kan-cal__day--fill[data-cal-date="${date}"]`);
  const button = cell?.nextElementSibling;
  expect(button?.tagName).toBe("BUTTON");
  return button;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Noon in New York on Monday, August 17, 2026: today is not the first.
  vi.setSystemTime(new Date("2026-08-17T16:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

const ADD = {
  en: (date) => `Add calendar item on ${date}, 2026`,
  es: (date) => `Agregar elemento del calendario el ${date} de 2026`,
};
const CASES = [
  // [date, English full date, Spanish full date, kind]
  ["2026-08-01", "August 1", "1 de agosto", "first of the month"],
  ["2026-08-17", "August 17", "17 de agosto", "today"],
  ["2026-08-06", "August 6", "6 de agosto", "ordinary day"],
  ["2026-09-01", "September 1", "1 de septiembre", "first of the next month, outside"],
];

describe("Calendar day add buttons name the date they show (WCAG 2.5.3)", () => {
  it.each(["en", "es"])("%s: every day button's name holds its shown words in reading order", (lang) => {
    renderCalendar({ lang });
    const buttons = document.querySelectorAll("button.kan-cal__daybtn");
    expect(buttons.length).toBeGreaterThanOrEqual(35);
    expect(labelInNameMismatches(buttons)).toEqual([]);
  });

  it.each(CASES.flatMap(([date, en, es, kind]) => [["en", date, en, kind], ["es", date, es, kind]]))(
    "%s %s (%s): keeps the add action and the full date, led by the shown date",
    (lang, date, full, kind) => {
      renderCalendar({ lang });
      const button = dayButton(date);
      const shown = visibleText(button).trim();
      const add = ADD[lang](full);
      if (kind === "ordinary day") {
        // Only the number shows, and it is already inside the name.
        expect(shown).toBe(String(Number(date.slice(-2))));
        expect(button).toHaveAttribute("aria-label", add);
      } else {
        expect(shown).not.toMatch(/^\d+$/);
        expect(button).toHaveAttribute("aria-label", `${shown}, ${add}`);
      }
      expect(labelInNameMismatches([button])).toEqual([]);
    },
  );

  it("shows the English short dates the names start with", () => {
    renderCalendar({ lang: "en" });
    expect(dayButton("2026-08-01")).toHaveAttribute("aria-label", "Aug 1, Add calendar item on August 1, 2026");
    expect(dayButton("2026-08-17")).toHaveAttribute("aria-label", "Aug 17, Add calendar item on August 17, 2026");
    expect(dayButton("2026-08-17").querySelector(".kan-cal__num--today")).not.toBeNull();
    expect(dayButton("2026-09-01")).toHaveClass("kan-cal__day--out");
  });

  it("opens the composer for the day pressed, under its unchanged full-date name", () => {
    renderCalendar({ lang: "en" });
    const button = dayButton("2026-08-01");
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Add calendar item on August 1, 2026" })).toBeInTheDocument();
  });

  it("opens the Spanish composer for the day pressed", () => {
    renderCalendar({ lang: "es" });
    fireEvent.click(dayButton("2026-08-17"));
    expect(screen.getByRole("dialog", { name: "Agregar elemento del calendario el 17 de agosto de 2026" })).toBeInTheDocument();
  });

  it("leaves the desktop shell's add buttons, which show no words, named by the full date", () => {
    renderCalendar({ lang: "en", desktopWork: true });
    const add = screen.getByRole("button", { name: "Add calendar item on August 1, 2026" });
    expect(add).toHaveClass("kan-cal__add-date");
    expect(visibleText(add).trim()).toBe("");
    expect(document.querySelectorAll("button.kan-cal__daybtn")).toHaveLength(0);
  });
});
