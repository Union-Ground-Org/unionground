import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const stamp = "2026-12-31T23:30:45Z";
const testCases = [
  ["en", "Dec 31, 2026, 6:30 PM EST"],
  ["es", "31 dic 2026, 6:30 p. m. EST"],
];
const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], createdAt: stamp, updatedAt: stamp };

function Harness(props) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} lang={lang} t={t} {...props} />;
}

function showTask(lang, props) {
  render(<LanguageProvider lang={lang}><Harness {...props} /></LanguageProvider>);
  return (key) => fireEvent.click(screen.getByRole("button", { name: catalogue[lang][key] }));
}

it.each(testCases)("labels the activity, update and message times in %s", (lang, label) => {
  const open = showTask(lang, {
    activity: [{ id: "change", action: "created", actorId: member.id, createdAt: stamp }],
    comments: [{ id: "comment", authorId: member.id, body: "Task update", createdAt: stamp }],
    messages: [{ id: "message", taskId: task.id, senderId: "staff", recipientId: member.id, body: "Task message", createdAt: stamp }],
  });
  open("kanban.history");
  open("kanban.comments");
  open("tasks.privateMessages");

  const history = screen.getByRole("group", { name: catalogue[lang]["kanban.history"] });
  for (const section of [history, screen.getByText("Task update").closest("article"), screen.getByText("Task message").closest("article")]) {
    expect(within(section).getByText(label)).toHaveAttribute("datetime", stamp);
  }
});

it.each(testCases)("labels both fallback history times in %s", (lang, label) => {
  showTask(lang)("kanban.history");
  const history = screen.getByRole("group", { name: catalogue[lang]["kanban.history"] });
  expect(within(history).getAllByText(label)).toHaveLength(2);
});

it.each([
  ["en", /Prepare the agenda/, "Dec 31, 2026"],
  ["en", /Share the agenda/, "Jan 1, 2027"],
  ["es", /Prepare the agenda/, "31 dic 2026"],
  ["es", /Share the agenda/, "1 ene 2027"],
])("shows the full calendar date for %s dependency %s", (lang, title, label) => {
  const prerequisite = { ...task, id: "prerequisite", title: "Prepare the agenda", dueDate: "2026-12-31" };
  const blocked = { ...task, id: "blocked", title: "Share the agenda", dueDate: "2027-01-01" };
  const open = showTask(lang, {
    tasks: [task, prerequisite, blocked],
    dependencies: [
      { id: "prerequisite-edge", taskId: task.id, dependsOnId: prerequisite.id },
      { id: "blocked-edge", taskId: blocked.id, dependsOnId: task.id },
    ],
    onOpenTask: vi.fn(),
  });
  open("kanban.dependencies");

  const row = screen.getByRole("button", { name: title });
  expect(row).toHaveAccessibleName(expect.stringContaining(label));
  expect(within(row).getByText(label)).toBeVisible();
});
