import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue, t as translate } from "../src/lib/i18n.js";
import { TrackerRow } from "../src/components/TrackerRow.jsx";
import { KanbanBoard } from "../src/views/KanbanBoard.jsx";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { TaskDeadlinesView } from "../src/views/TaskDeadlinesView.jsx";
import { TaskFieldNotesView } from "../src/views/TaskFieldNotesView.jsx";
import { taskStatusLabel } from "../src/lib/kanban.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// #9529: a task with an unfamiliar stored type, status or history action
// printed its translation key (tasks.type.…, tasks.status.…,
// kanban.activity.…) on the Work board and in the task details.
const LANGS = [
  ["en", { type: "Type unavailable", status: "Status unavailable", activity: "Task updated", created: "Created" }],
  ["es", { type: "Tipo no disponible", status: "Estado no disponible", activity: "Tarea actualizada", created: "Creada" }],
];
const KEY_OR_CODE = /tasks\.(type|status)\.|kanban\.activity\.|field_visit|on_hold|priority_raised/;

function BoardHarness({ tasks }) {
  const { lang, t } = useLang();
  return <KanbanBoard tasks={tasks} workstreamNames={["Organizing"]} chapterId="wor" t={t} lang={lang} doneVisible focusWorkstream={null}
    onFocusWorkstream={vi.fn()} onOpenTask={vi.fn()} onCycleStatus={vi.fn()} onDropTask={vi.fn()} onCreateInline={vi.fn(async () => ({ id: "task-new" }))}
    onReorder={vi.fn()} commentCounts={new Map()} attachmentCounts={new Map()} liveAnnounce={vi.fn()} />;
}

function ModalHarness(props) {
  const { lang, t } = useLang();
  return <TaskModal chapterId={fallbackData.member.chapterId} memberId={fallbackData.member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} lang={lang} t={t} {...props} />;
}

describe("Work labels for unfamiliar stored values (#9529)", () => {
  it.each(LANGS)("names an unfamiliar task type on a board card (%s)", (lang, words) => {
    const task = {
      id: "task-1", chapterId: "wor", taskNumber: 1, title: "Tamarack site visit", status: "to_do", priority: "medium", taskType: "field_visit",
      workstream: "Organizing", startDate: "2026-08-10", dueDate: "2026-08-12", progress: 0, blocked: false, milestone: false, orderIndex: 1,
      assigneeName: "", assigneeNames: [], createdAt: "2026-08-01T12:00:00Z",
    };
    const { container } = render(<LanguageProvider lang={lang}><BoardHarness tasks={[task]} /></LanguageProvider>);
    expect(container.querySelector(".kan-type")).toHaveTextContent(words.type);
    expect(container.textContent).not.toMatch(KEY_OR_CODE);
  });

  it.each(LANGS)("names an unfamiliar status on a Work list row (%s)", (lang, words) => {
    const t = (key, vars) => translate(lang, key, vars);
    const task = { id: "task-2", chapterId: "wor", taskNumber: 2, title: "Tamarack follow-up", status: "on_hold", priority: "medium", assigneeName: "", createdAt: "2026-08-01T12:00:00Z" };
    const { container } = render(<TrackerRow task={task} chapterId="wor" t={t} lang={lang} urgency="soon" onOpenTask={vi.fn()} onCycleStatus={vi.fn()} />);
    expect(container.querySelector(".kan-listrow__status")).toHaveTextContent(words.status);
    expect(container.textContent).not.toMatch(KEY_OR_CODE);
  });

  it.each(LANGS)("names an unfamiliar status and history action in the task details (%s)", (lang, words) => {
    const stamp = "2026-11-30T15:00:00Z";
    const task = { ...fallbackData.tasks[0], status: "on_hold", createdAt: stamp, updatedAt: stamp };
    const { container } = render(<LanguageProvider lang={lang}>
      <ModalHarness task={task} activity={[
        { id: "made", action: "created", actorId: fallbackData.member.id, createdAt: stamp },
        { id: "raised", action: "priority_raised", actorId: fallbackData.member.id, createdAt: stamp },
      ]} />
    </LanguageProvider>);
    expect(screen.getAllByText(words.status).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["kanban.history"] }));
    const history = screen.getByRole("group", { name: catalogue[lang]["kanban.history"] });
    expect(within(history).getByText(words.created)).toBeInTheDocument();
    expect(within(history).getByText(words.activity)).toBeInTheDocument();
    expect(container.ownerDocument.body.textContent).not.toMatch(KEY_OR_CODE);
  });
});

// #9529, the #12103 follow-up: one lookup-first status label for every Work
// screen, so a newly translated status needs no second list anywhere.
describe("task status labels across Work screens (#9529)", () => {
  it("looks the label up first and falls back only when it is missing", () => {
    const t = (key) => ({ "tasks.status.done": "Done", "tasks.status.paused": "Paused", "tasks.statusUnavailable": "Status unavailable" })[key] ?? key;
    expect(taskStatusLabel(t, "done")).toBe("Done");
    expect(taskStatusLabel(t, "paused")).toBe("Paused");
    expect(taskStatusLabel(t, "on_hold")).toBe("Status unavailable");
    expect(taskStatusLabel(t, undefined)).toBe("Status unavailable");
  });

  const row = { id: "task-3", chapterId: "wor", taskNumber: 3, title: "Tamarack mailing", status: "on_hold", priority: "medium", workstream: "Organizing",
    startDate: "2026-08-10", dueDate: "2026-08-12", progress: 0, blocked: false, milestone: false, orderIndex: 1, assigneeName: "", assigneeNames: [],
    createdAt: "2026-08-01T12:00:00Z" };

  it.each(LANGS)("names an unfamiliar status on Deadlines and Field notes rows (%s)", (lang, words) => {
    const t = (key, vars) => translate(lang, key, vars);
    const deadlines = render(<TaskDeadlinesView tasks={[row]} chapterId="wor" doneVisible lang={lang} t={t} today={new Date(2026, 7, 11, 12)} onOpen={vi.fn()} onCreate={vi.fn()} />);
    expect(deadlines.container.textContent).toContain(words.status);
    expect(deadlines.container.textContent).not.toMatch(KEY_OR_CODE);
    deadlines.unmount();
    const notes = render(<TaskFieldNotesView tasks={[row]} comments={[]} commentsUnavailable={false} commentsTruncated={false} assignees={[]} memberId="member-1"
      chapterId="wor" doneVisible={false} demo={false} lang={lang} t={t} onOpen={vi.fn()} onCreate={vi.fn()} onAddComment={vi.fn(async () => ({ id: "created" }))} />);
    expect(notes.container.textContent).toContain(words.status);
    expect(notes.container.textContent).not.toMatch(KEY_OR_CODE);
  });
});
