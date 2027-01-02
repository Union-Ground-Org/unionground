import { render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrackerRow } from "../src/components/TrackerRow.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// #9530: a task's due date is a stored calendar day. The Work board, the
// Deadlines docket and the task's Dependencies already print it with its year
// through formatCalendarDay; the Work List rows and the Home "My tasks" card
// printed only the month and day, so a task due next January read as if it
// were due this January. Each case uses a due date across the year boundary.
const cases = [
  ["en", "2027-01-01", "Jan 1, 2027"],
  ["es", "2027-01-01", "1 ene 2027"],
  ["en", "2026-12-31", "Dec 31, 2026"],
  ["es", "2026-12-31", "31 dic 2026"],
];

function Row({ task }) {
  const { lang, t } = useLang();
  return <ul><TrackerRow task={task} chapterId="wor" t={t} lang={lang} urgency="later" onOpenTask={vi.fn()} onCycleStatus={vi.fn()} /></ul>;
}

describe("Work List due dates", () => {
  it.each(cases)("prints the %s due date %s with its year", (lang, dueDate, label) => {
    const task = { id: "t1", title: "Contact members", status: "to_do", priority: "medium", dueDate, assigneeName: "Ada Lee" };
    const { container } = render(<LanguageProvider lang={lang}><Row task={task} /></LanguageProvider>);
    const due = container.querySelector(".kan-listrow__due");
    expect(due).toHaveTextContent(label);
    expect(due).toHaveAttribute("datetime", dueDate);
  });

  it("still leaves an undated or malformed due date blank", () => {
    const task = { id: "t2", title: "No date", status: "to_do", priority: "low", dueDate: "2026-02-30" };
    const { container } = render(<LanguageProvider lang="en"><Row task={task} /></LanguageProvider>);
    expect(container.querySelector(".kan-listrow__due").textContent.trim()).toBe("");
  });
});

describe("Home My tasks due dates", () => {
  it.each(cases)("prints the %s due date %s with its year", (lang, dueDate, label) => {
    const data = {
      ...fallbackData,
      tasks: [{
        id: "mine", chapterId: "wor", taskNumber: 7, title: "Call the new hires", status: "to_do", priority: "medium",
        assigneeId: null, assigneeIds: [fallbackData.member.id], dueDate, blocked: false,
      }],
    };
    const { container } = render(<LanguageProvider lang={lang}><TodayView data={data} onPlanAction={vi.fn()} /></LanguageProvider>);
    const card = container.querySelector(".home-mytasks");
    const row = within(card).getByText("Call the new hires").closest(".home-mytask");
    expect(row).toHaveTextContent(label);
  });
});
