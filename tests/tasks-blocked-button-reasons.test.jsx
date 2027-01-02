// #15410, area 3: tasks, My work and automations say what each blocked button
// waits for, in English and Spanish, and a refused press changes nothing.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blockedWithoutReason } from "../scripts/lib/blocked-control-scan.mjs";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { catalogue, t } from "../src/lib/i18n.js";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const SCREENS = [
  "src/features/automation/AutomationDiscover.jsx",
  "src/features/automation/AutomationGuidedBuilder.jsx",
  "src/features/automation/AutomationRecipeLibrary.jsx",
  "src/features/automation/ConnectedAutomationPages.jsx",
  "src/views/KanbanBoard.jsx",
  "src/views/ProductHubView.jsx",
  "src/views/TaskFieldNotesView.jsx",
  "src/views/TaskModal.jsx",
  "src/views/TaskTemplateDialog.jsx",
  "src/views/TasksView.jsx",
  "src/views/WorkstreamSettings.jsx",
];

const KEYS = [
  "tasks.messageNeedsText", "tasks.commentNeedsText", "tasks.fieldNoteNeedsText", "tasks.workstreamNeedsName",
  "tasks.subtaskNeedsTitle", "kanban.chooseDocumentFirst", "kanban.recordNeedsFields", "taskTemplates.finishEditFirst",
  "hub.taskDraftNeedsTitle", "fieldNotes.packet.needNotes", "automation.builder.capabilityMissing",
];

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-blocked-reason-proof", createdBy: "creator-1", assigneeId: member.id };

function Harness({ onAddComment }) {
  const { lang, t: tr } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onAddComment={onAddComment} lang={lang} t={tr} />;
}

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

describe("tasks and automations blocked buttons", () => {
  it.each(SCREENS)("%s has no button that can be blocked without a stated reason", (path) => {
    expect(blockedWithoutReason(readFileSync(path, "utf8"), path)).toEqual([]);
  });

  it.each(KEYS)("%s is a full sentence in English and Spanish", (key) => {
    const english = t("en", key);
    const spanish = t("es", key);
    expect(english).toMatch(/\.$/);
    expect(spanish).toMatch(/\.$/);
    expect(english).not.toBe(key);
    expect(spanish).not.toBe(key);
    expect(spanish).not.toBe(english);
  });

  it.each(["en", "es"])("task comments: Add comment says it needs words until something is typed (%s)", async (lang) => {
    const onAddComment = vi.fn(async () => ({ id: "c1" }));
    const view = render(<LanguageProvider lang={lang}><Harness onAddComment={onAddComment} /></LanguageProvider>);
    const scope = within(view.container);
    const toggle = scope.getByRole("button", { name: new RegExp(catalogue[lang]["kanban.comments"]) });
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
    const add = scope.getByRole("button", { name: catalogue[lang]["tasks.addComment"] });
    const reason = t(lang, "tasks.commentNeedsText");
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toHaveAccessibleDescription(reason);
    await act(async () => { fireEvent.click(add); });
    expect(onAddComment).not.toHaveBeenCalled();
    expect(scope.getByRole("alert")).toHaveTextContent(reason);

    fireEvent.change(scope.getByPlaceholderText(catalogue[lang]["tasks.commentPlaceholder"]), { target: { value: "Called the employer" } });
    expect(add).not.toHaveAttribute("aria-disabled");
    expect(add).toBeEnabled();
    expect(scope.queryByText(reason)).toBeNull();
  });
});
