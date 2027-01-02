// #9446 W2: task views count the owning chapter's civil day, independently
// of the browser calendar, and advance when that chapter reaches midnight.
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { TaskDeadlinesView } from "../src/views/TaskDeadlinesView.jsx";
import { TaskDesktopTimeline } from "../src/views/TaskDesktopTimeline.jsx";
import { KanbanList } from "../src/views/KanbanList.jsx";
import { KanbanBoard } from "../src/views/KanbanBoard.jsx";
import { KanbanCalendar } from "../src/views/KanbanCalendar.jsx";

const NOW = new Date("2026-11-26T07:59:30Z"); // Still Nov 25 in Los Angeles.
const TASK = { id: "task-k", taskNumber: 1, title: "Call employer", chapterId: "chapter-k", dueDate: "2026-11-25", status: "to_do",
  workstream: "General", description: "", progress: 0, assigneeName: "", assigneeNames: [] };
const props = { tasks: [TASK], chapterId: "chapter-k", doneVisible: true, workstreamNames: ["General"], lang: "en",
  t: (key, vars) => translate("en", key, vars), onOpen: vi.fn(), onOpenTask: vi.fn(), onCreate: vi.fn(),
  onCreateInline: vi.fn(), onCycleStatus: vi.fn(), onUpdateTask: vi.fn() };

function wrap(node, zone, released = true) {
  return <LanguageProvider lang="en"><GroupTimeZonesProvider value={{ zones: {
    released, organization: { timeZone: "America/New_York" }, units: [],
    chapters: [{ chapterId: "chapter-k", timeZone: zone }],
  } }}>{node}</GroupTimeZonesProvider></LanguageProvider>;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

describe.each([
  ["Deadlines", TaskDeadlinesView, "[data-urgency]"],
  ["List", KanbanList, "[data-urgency]"],
  ["Timeline", TaskDesktopTimeline, "[data-urgency]"],
])("%s counts the chapter day", (_name, View, selector) => {
  it("keeps a Los Angeles task due today until its own midnight, then marks it overdue", () => {
    const page = render(wrap(<View {...props} />, "America/Los_Angeles"));
    expect(page.container.querySelector(selector)).toHaveAttribute("data-urgency", "today");
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(page.container.querySelector(selector)).toHaveAttribute("data-urgency", "overdue");
  });

  it("uses Berlin's day when the selected chapter changes", () => {
    const page = render(wrap(<View {...props} />, "America/Los_Angeles"));
    page.rerender(wrap(<View {...props} />, "Europe/Berlin"));
    expect(page.container.querySelector(selector)).toHaveAttribute("data-urgency", "overdue");
  });
});

it("the board uses the same chapter midnight for its overdue marker", () => {
  const page = render(wrap(<KanbanBoard {...props} />, "America/Los_Angeles"));
  expect(page.container.querySelector(".kan-card__due--overdue")).toBeNull();
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(page.container.querySelector(".kan-card__due--overdue")).not.toBeNull();
});

it("the calendar moves its today marker at the chapter midnight", () => {
  const page = render(wrap(<KanbanCalendar {...props} />, "America/Los_Angeles"));
  expect(page.container.querySelector(".kan-cal__num--today")).toHaveTextContent("25");
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(page.container.querySelector(".kan-cal__num--today")).toHaveTextContent("26");
});

it("keeps the held switch on the existing New York day", () => {
  const page = render(wrap(<TaskDeadlinesView {...props} />, "America/Los_Angeles", false));
  expect(page.container.querySelector("[data-urgency]")).toHaveAttribute("data-urgency", "overdue");
});
