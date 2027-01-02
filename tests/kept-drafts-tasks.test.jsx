// The forms of the Tasks pages on the keeper of typed text
// (src/lib/keptDrafts.jsx): the task window, new tasks, field notes and the
// member check-off list.
import { globSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { DEMO_TASK_TEMPLATES } from "../src/lib/taskTemplates.js";
import { KanbanCalendar } from "../src/views/KanbanCalendar.jsx";
import { KanbanList } from "../src/views/KanbanList.jsx";
import { KanbanBoard } from "../src/views/KanbanBoard.jsx";
import { TaskCheckoffPanel } from "../src/views/TaskCheckoffPanel.jsx";
import { TaskFieldNotesView } from "../src/views/TaskFieldNotesView.jsx";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { TaskTemplateDialog, TaskTemplatePanel } from "../src/views/TaskTemplateDialog.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); vi.restoreAllMocks(); });
const en = (key, values) => t("en", key, values);
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ scope = "one", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (node, scope) => <App scope={scope}><div key={scope}>{node}</div></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return screen.queryByRole("dialog", { name: /^Discard unsaved changes to / }); };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const answer = (dialog, name) => fireEvent.click(within(dialog).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-kept", title: "Call the night shift", description: "One line", createdBy: "creator-1", assigneeId: member.id };
function Modal(props) {
  const { lang, t: say } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id} onClose={vi.fn()} onUpdate={vi.fn()} lang={lang} t={say} {...props} />;
}
const open = name => { const toggle = screen.getByRole("button", { name }); if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle); };
const comment = () => screen.queryByPlaceholderText(en("tasks.commentPlaceholder"));

describe("the task window", () => {
  const everything = () => ({ onAddComment: vi.fn(async () => ({ id: "c" })), onCreateSubtask: vi.fn(async () => ({ id: "s" })), onAddAttachment: vi.fn(async () => ({ id: "r" })), onSendMessage: vi.fn(async () => ({ id: "m" })), onClose: vi.fn() });
  const showComments = () => { if (!comment()) open(en("kanban.comments")); };

  it("keeps an unsent comment when Back takes the page away, and opens at it again", () => {
    const { rerender } = render(page(<Modal {...everything()} />));
    showComments();
    type(comment(), "Rae cannot come on Friday");
    rerender(away());
    const dialog = ask();
    expect(dialog).toHaveAccessibleName("Discard unsaved changes to your comment on “Call the night shift”?");
    answer(dialog, "Cancel");
    rerender(page(<Modal {...everything()} />));
    expect(comment()).toHaveValue("Rae cannot come on Friday");
    rerender(page(<Modal {...everything()} />, "two"));
    showComments();
    expect(comment()).toHaveValue("");
  });

  it("asks once before it closes with words in it, and closes at once without any", async () => {
    const props = everything();
    render(page(<Modal {...props} />));
    showComments();
    type(comment(), "Rae cannot come on Friday");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    const dialog = question();
    // Escape in the question answers the question, not the task behind it.
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(question()).toBeNull());
    expect(comment()).toHaveValue("Rae cannot come on Friday");
    fireEvent.click(screen.getByRole("button", { name: en("tasks.close") }));
    answer(question(), "Discard changes");
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks on a layer above the task window and every other one", () => {
    render(page(<Modal {...everything()} />));
    showComments();
    type(comment(), "Rae cannot come on Friday");
    fireEvent.click(screen.getByRole("button", { name: en("tasks.close") }));
    expect(question().closest(".leave-question")).not.toBeNull();
    const layers = globSync("src/**/*.css").flatMap(file => [...readFileSync(file, "utf8").matchAll(/([^{}]*)\{[^{}]*z-index:\s*(\d+)/g)]
      .map(([, rule, layer]) => ({ mine: rule.includes(".leave-question"), layer: Number(layer) })));
    const mine = layers.filter(entry => entry.mine).map(entry => entry.layer);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toBeGreaterThan(Math.max(...layers.filter(entry => !entry.mine).map(entry => entry.layer)));
  });
  it("closes without a question once the comment was added", async () => {
    const props = everything();
    render(page(<Modal {...props} />));
    showComments();
    type(comment(), "Rae cannot come on Friday");
    await act(async () => { fireEvent.submit(comment().closest("form")); });
    expect(comment()).toHaveValue("");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(question()).toBeNull();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("forgets a comment that was added after the person left, and keeps one that was refused", async () => {
    for (const [end, left] of [["done", ""], ["fail", "Rae cannot come on Friday"]]) {
      const sent = later();
      const props = { ...everything(), onAddComment: vi.fn(() => sent.promise) };
      const { rerender, unmount } = render(page(<Modal {...props} />));
      showComments();
      type(comment(), "Rae cannot come on Friday");
      fireEvent.submit(comment().closest("form"));
      rerender(away());
      rerender(page(<Modal {...props} />));
      showComments();
      // It is still being sent: a second press sends nothing.
      expect(comment()).toHaveValue("Rae cannot come on Friday");
      fireEvent.submit(comment().closest("form"));
      expect(props.onAddComment).toHaveBeenCalledTimes(1);
      await act(async () => { sent[end](end === "done" ? { id: "c" } : new Error("refused")); });
      expect(comment()).toHaveValue(left);
      unmount(); clearDeviceParityState();
    }
  });

  it("has nothing left when the comment and the message were stored while the person was away", async () => {
    const added = later(), sent = later();
    const props = { ...everything(), onAddComment: () => added.promise, onSendMessage: () => sent.promise };
    const box = () => screen.getByPlaceholderText(en("tasks.messagePlaceholder"));
    const { rerender } = render(page(<Modal {...props} />));
    showComments();
    type(comment(), "Rae cannot come on Friday");
    fireEvent.submit(comment().closest("form"));
    open(en("tasks.privateMessages"));
    type(box(), "Running late.");
    fireEvent.submit(box().closest("form"));
    rerender(away());
    expect(ask()).not.toBeNull();
    answer(question(), "Cancel");
    await act(async () => { added.done({ id: "c" }); sent.done({ id: "m" }); });
    expect(ask()).toBeNull();
  });

  it("keeps the subtask and the record link too", () => {
    const { rerender } = render(page(<Modal {...everything()} />));
    open(en("kanban.subtasks"));
    type(screen.getByPlaceholderText(en("kanban.addSubtask")), "Print the list");
    open(en("kanban.authorizedRecords"));
    type(screen.getByLabelText(en("kanban.recordLabel")), "Sign-in sheet");
    rerender(away());
    const dialog = ask();
    expect(dialog.textContent).toContain("your subtask “Print the list”");
    expect(dialog.textContent).toContain("your record link for “Call the night shift”");
    answer(dialog, "Cancel");
    rerender(page(<Modal {...everything()} />));
    expect(screen.getByPlaceholderText(en("kanban.addSubtask"))).toHaveValue("Print the list");
    expect(screen.getByLabelText(en("kanban.recordLabel"))).toHaveValue("Sign-in sheet");
  });

  it("brings a message back with the key of the send that was never answered", async () => {
    const gone = new TypeError("Failed to fetch");
    const onSendMessage = vi.fn().mockRejectedValueOnce(gone).mockRejectedValueOnce(gone).mockResolvedValue({ id: "m" });
    const props = { ...everything(), onSendMessage };
    const box = () => screen.getByPlaceholderText(en("tasks.messagePlaceholder"));
    const { rerender } = render(page(<Modal {...props} />));
    open(en("tasks.privateMessages"));
    type(box(), "Running late.");
    await act(async () => { fireEvent.submit(box().closest("form")); });
    rerender(away());
    rerender(page(<Modal {...props} />));
    expect(box()).toHaveValue("Running late.");
    await act(async () => { fireEvent.submit(box().closest("form")); });
    expect(onSendMessage).toHaveBeenCalledTimes(2);
    expect(onSendMessage.mock.calls[1][2]).toBe(onSendMessage.mock.calls[0][2]);
    rerender(away());
    rerender(page(<Modal {...props} />));
    type(box(), "Running late, about ten minutes."); // other words, another message
    await act(async () => { fireEvent.submit(box().closest("form")); });
    expect(onSendMessage.mock.calls[2][2]).not.toBe(onSendMessage.mock.calls[0][2]);
    expect(box()).toHaveValue("");
    rerender(away());
    expect(ask()).toBeNull();
  });
});

describe("a new task", () => {
  const Box = ({ View, ...props }) => { const { lang, t: say } = useLang(); return <View tasks={[]} workstreamNames={["Campaign"]} chapterId={member.chapterId} groupBy="workstream" doneVisible
    onOpenTask={vi.fn()} onUpdate={vi.fn()} onCycleStatus={vi.fn()} onReorder={vi.fn()} liveAnnounce={vi.fn()} depCounts={new Map()} subtaskCounts={new Map()} commentCounts={new Map()} attachmentCounts={new Map()} {...props} t={say} lang={lang} />; };
  for (const [name, View, find] of [
    ["on the board", KanbanBoard, () => screen.queryByPlaceholderText(en("kanban.composerPlaceholder"))],
    ["in the list", KanbanList, () => screen.queryByPlaceholderText(en("tasks.taskTitle"))],
  ]) it(`${name} comes back in its box without taking the focus`, async () => {
    const node = <Box View={View} onCreateInline={vi.fn(async () => ({ id: "n" }))} />;
    const { rerender } = render(page(node));
    fireEvent.click(screen.getAllByRole("button", { name: en("kanban.newTask") })[0]);
    type(find(), "Order the flyers");
    rerender(away());
    const dialog = ask();
    expect(dialog).toHaveAccessibleName("Discard unsaved changes to your new task “Order the flyers”?");
    answer(dialog, "Cancel");
    await waitFor(() => expect(question()).toBeNull());
    rerender(page(node));
    expect(find()).toHaveValue("Order the flyers");
    expect(find()).not.toHaveFocus();
    await act(async () => { View === KanbanBoard ? fireEvent.keyDown(find(), { key: "Enter" }) : fireEvent.submit(find().closest("form")); });
    rerender(away());
    expect(ask()).toBeNull();
  });

  it("in the calendar outlives a closed box, and Cancel asks", async () => {
    const onCreateDate = vi.fn(async () => ({ id: "n" }));
    const node = <Box View={KanbanCalendar} onCreateDate={onCreateDate} />;
    const day = index => screen.getAllByRole("button", { name: new RegExp(en("kanban.calendarAddOn", { date: "" }).trim()) })[index];
    const box = () => screen.getByLabelText(en("kanban.calendarAddTitle"));
    const { rerender } = render(page(node));
    fireEvent.click(day(3));
    type(box(), "Order the flyers");
    fireEvent.keyDown(window, { key: "Escape" });
    rerender(away());
    rerender(page(node));
    fireEvent.click(day(5));
    expect(box()).toHaveValue("Order the flyers");
    fireEvent.click(screen.getByRole("button", { name: en("kanban.calendarCancel") }));
    answer(question(), "Discard changes");
    fireEvent.click(day(5));
    expect(box()).toHaveValue("");
  });

  const Template = props => { const { lang, t: say } = useLang(); return <TaskTemplateDialog templates={DEMO_TASK_TEMPLATES} workstreams={["Representation"]} lang={lang} t={say} onClose={vi.fn()} {...props} />; };
  it("from a template keeps its fields, and closing asks", () => {
    const onClose = vi.fn();
    const node = <Template onClose={onClose} onCreate={vi.fn()} />;
    const { rerender } = render(page(node));
    fireEvent.click(screen.getByRole("button", { name: /Worker Follow-up/i }));
    type(screen.getByLabelText("Task title"), "Schedule a check-in");
    type(screen.getByLabelText("Follow-up date"), "2026-08-20");
    rerender(away());
    rerender(page(node));
    expect(screen.getByLabelText("Task title")).toHaveValue("Schedule a check-in");
    expect(screen.getByLabelText("Follow-up date")).toHaveValue("2026-08-20");
    fireEvent.click(screen.getByRole("button", { name: en("taskTemplates.cancel") }));
    expect(onClose).not.toHaveBeenCalled();
    answer(question(), "Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the fields of a task made from a template", () => {
  it("come back over the newest values, not over somebody else's change", async () => {
    const template = DEMO_TASK_TEMPLATES.find(item => /follow-up/i.test(JSON.stringify(item.label)));
    const details = (contactMethod, followUpOn) => ({ templateKey: template.key, flowStep: template.flow[0].key, contactMethod, followUpOn });
    const onUpdate = vi.fn(async () => ({}));
    const Panel = ({ info }) => { const { lang, t: say } = useLang(); return <TaskTemplatePanel task={task} template={template} details={info} lang={lang} t={say} onUpdate={onUpdate} />; };
    const { rerender } = render(page(<Panel info={details("phone", "2026-08-20")} />));
    fireEvent.click(screen.getByRole("button", { name: en("taskTemplates.edit") }));
    const date = () => screen.getByLabelText("Follow-up date");
    const before = date().value;
    type(date(), "2026-09-01");
    rerender(away());
    rerender(page(<Panel info={details("email", "2026-08-20")} />));
    expect(before).not.toBe("2026-09-01");
    expect(date()).toHaveValue("2026-09-01");
    expect(screen.getByLabelText("Contact method")).toHaveValue("email");
    expect(screen.queryByText(/Your version is still here/)).toBeNull();
    expect(screen.getByText(/^Someone else changed “Contact method”.*That change was kept\.$/)).toBeVisible();
    // Both changed the date: the form says so with the date saved now.
    rerender(away());
    rerender(page(<Panel info={details("email", "2026-08-25")} />));
    expect(date()).toHaveValue("2026-09-01");
    expect(screen.getByText(/^Someone else changed “Follow-up date”/)).toHaveTextContent(/It is now “.*2026.*”/);
  });
});

describe("field notes", () => {
  const rows = ["First task", "Second task"].map((title, index) => ({ ...task, id: `n${index}`, title, status: "to_do", taskNumber: index + 1 }));
  const Notes = props => { const { lang, t: say } = useLang(); return <TaskFieldNotesView tasks={rows} comments={[]} assignees={[]} memberId={member.id} chapterId={member.chapterId} lang={lang} t={say} onOpen={vi.fn()} {...props} />; };
  const box = () => screen.getByPlaceholderText(en("tasks.fieldNotePlaceholder"));
  it("waits with its task, and the page opens at that task again", async () => {
    const onAddComment = vi.fn(async () => ({ id: "c" }));
    const { rerender } = render(page(<Notes onAddComment={onAddComment} />));
    fireEvent.click(screen.getByRole("button", { name: /Second task/ }));
    type(box(), "Locker room is locked");
    fireEvent.click(screen.getByRole("button", { name: /First task/ }));
    expect(box()).toHaveValue("");
    rerender(away());
    const dialog = ask();
    expect(dialog).toHaveAccessibleName("Discard unsaved changes to your field note on “Second task”?");
    answer(dialog, "Cancel");
    rerender(page(<Notes onAddComment={onAddComment} />));
    expect(box()).toHaveValue("Locker room is locked");
    await act(async () => { fireEvent.submit(box().closest("form")); });
    expect(onAddComment).toHaveBeenCalledWith("n1", "Locker room is locked", []);
    expect(box()).toHaveValue("");
    rerender(away());
    expect(ask()).toBeNull();
  });
});

describe("the worker check-off list", () => {
  const entry = extra => ({ id: "e1", memberUserId: "m1", memberName: "Rae Lin", assignedStewardId: "me", assignedStewardName: "Me", status: "follow_up", note: "", actionedBy: "me", actionedByName: "Me", ...extra });
  const list = row => ({ enabled: true, list: { taskId: task.id, mode: "split_even", status: "open", createdBy: "x", canManage: false, entries: [row] } });
  const client = answers => ({ rpc: vi.fn(async (name) => ({ data: typeof answers[name] === "function" ? await answers[name]() : answers[name], error: null })) });
  const Panel = ({ api }) => <TaskCheckoffPanel client={api} taskId={task.id} memberId="me" />;
  const note = () => screen.findByLabelText(en("taskCheckoff.note"));
  it("keeps a note until it is saved", async () => {
    const api = client({ get_task_checkoff_list: list(entry()), set_task_checkoff_entry: list(entry({ note: "Call after six" })) });
    const { rerender } = render(page(<Panel api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: en("taskCheckoff.addNote") }));
    type(await note(), "Call after six");
    rerender(away());
    const dialog = ask();
    expect(dialog).toHaveAccessibleName("Discard unsaved changes to your note about Rae Lin?");
    answer(dialog, "Cancel");
    rerender(page(<Panel api={api} />));
    expect(await note()).toHaveValue("Call after six");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: en("taskCheckoff.saveNote") })); });
    expect(await screen.findByText("Call after six")).toBeVisible();
    rerender(away());
    expect(ask()).toBeNull();
  });
  it("reads the list again for a note that was saved after the person left", async () => {
    const sent = later();
    let stored = entry();
    const api = client({ get_task_checkoff_list: () => list(stored), set_task_checkoff_entry: () => sent.promise });
    const { rerender } = render(page(<Panel api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: en("taskCheckoff.addNote") }));
    type(await note(), "Call after six");
    fireEvent.click(screen.getByRole("button", { name: en("taskCheckoff.saveNote") }));
    rerender(away());
    rerender(page(<Panel api={api} />));
    expect(await note()).toHaveValue("Call after six");
    stored = entry({ note: "Call after six" });
    await act(async () => { sent.done(list(stored)); });
    expect(await screen.findByText("Call after six")).toBeVisible();
    expect(screen.queryByLabelText(en("taskCheckoff.note"))).toBeNull();
  });
  it("opens an unfinished list again with its choices", async () => {
    const people = { members: [{ id: "m1", name: "Rae Lin", steward: false }, { id: "s1", name: "Sam Ortiz", steward: true }] };
    const api = client({ get_task_checkoff_list: { enabled: true, list: null }, list_task_checkoff_candidates: people });
    const { rerender } = render(page(<Panel api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: en("taskCheckoff.add") }));
    fireEvent.click(await screen.findByLabelText("Rae Lin"));
    rerender(away());
    rerender(page(<Panel api={api} />));
    expect(await screen.findByLabelText("Rae Lin")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: en("taskCheckoff.cancel") }));
    answer(question(), "Discard changes");
    expect(await screen.findByRole("button", { name: en("taskCheckoff.add") })).toBeVisible();
  });
});

describe("the fields of a template after an earlier save", () => {
  const template = DEMO_TASK_TEMPLATES.find(item => /follow-up/i.test(JSON.stringify(item.label)));
  const details = (contactMethod, followUpOn) => ({ templateKey: template.key, flowStep: template.flow[0].key, contactMethod, followUpOn });
  const Panel = ({ info, onUpdate }) => { const { lang, t: say } = useLang(); return <TaskTemplatePanel task={task} template={template} details={info} lang={lang} t={say} onUpdate={onUpdate} />; };
  const date = () => screen.queryByLabelText("Follow-up date");
  const edit = () => fireEvent.click(screen.getByRole("button", { name: en("taskTemplates.edit") }));

  it("take a colleague's value also when it is one this person once saved", async () => {
    const onUpdate = vi.fn(async () => ({}));
    const at = info => page(<Panel info={info} onUpdate={onUpdate} />);
    const { rerender } = render(at(details("phone", "2026-08-20")));
    edit();
    type(date(), "2026-08-21");
    { const form = date().closest("form"); await act(async () => { fireEvent.submit(form); }); }
    rerender(at(details("email", "2026-08-21")));
    edit();
    type(date(), "2026-09-01");
    rerender(away());
    rerender(at(details("phone", "2026-08-21")));
    expect(screen.getByLabelText("Contact method")).toHaveValue("phone");
    expect(date()).toHaveValue("2026-09-01");
  });

  it.each([["changed another field", "email"], ["changed nothing", "phone"]])("are saved, and nothing is left, when a colleague %s before the answer", async (_what, contact) => {
    const sent = later();
    const at = info => page(<Panel info={info} onUpdate={() => sent.promise} />);
    const { rerender } = render(at(details("phone", "2026-08-20")));
    edit();
    type(date(), "2026-09-01");
    fireEvent.submit(date().closest("form"));
    rerender(away());
    rerender(at(details(contact, "2026-08-20")));
    await act(async () => { sent.done({}); });
    await waitFor(() => expect(date()).toBeNull());
    rerender(away());
    expect(ask()).toBeNull();
  });
});
