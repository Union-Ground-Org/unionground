// Tooling ledger 1035 (found while delivering #12272): the Work task dialog's
// subtask title is device-parity state keyed by task id, shared by every
// dialog showing the task and by the next session on the page. An answer acts
// only on its own send: a create that comes back with no receipt (the session
// guard returns nothing for a session that ended) changes nothing shared, and
// a created subtask empties the title only while it still shows the text that
// send carried. These mount the real dialog twice for one task, as two
// dialogs (or the old and the new session) share it.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState, deviceParityValue } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-subtask-proof", createdBy: "creator-1", assigneeId: member.id };

function Harness({ onCreateSubtask }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onCreateSubtask={onCreateSubtask} lang={lang} t={t} />;
}

function open(onCreateSubtask, lang = "en") {
  const view = render(<LanguageProvider lang={lang}><Harness onCreateSubtask={onCreateSubtask} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: new RegExp(catalogue[lang]["kanban.subtasks"]) });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const field = scope.getByPlaceholderText(catalogue[lang]["kanban.addSubtask"]);
  return {
    view,
    field,
    type: (text) => fireEvent.change(field, { target: { value: text } }),
    send: () => act(async () => { fireEvent.submit(field.closest("form")); }),
  };
}

function pending() {
  let answer;
  const spy = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
  return { spy, answer: (value) => act(async () => { answer(value); }) };
}

const created = (title) => ({ task: { id: `subtask-${title}`, title }, edge: { id: `edge-${title}` } });

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

it.each(["en", "es"])("leaves the next session's subtask title alone when an ended session's create is answered (%s)", async (lang) => {
  const ended = pending();
  const earlier = open(ended.spy, lang);
  earlier.type("Collect the sign-in sheets");
  await earlier.send();
  expect(ended.spy).toHaveBeenCalledWith(task.id, "Collect the sign-in sheets");

  // The next session's dialog for the same task, with its own title.
  const next = open(vi.fn(async (_id, title) => created(title)), lang);
  next.type("Book the meeting room");

  // The ended session's guard returns nothing for its create.
  await ended.answer(undefined);
  expect(next.field).toHaveValue("Book the meeting room");
  expect(earlier.field).toHaveValue("Book the meeting room");
});

it("keeps a title another dialog edited while the first create waited, even when that create is saved", async () => {
  const first = pending();
  const a = open(first.spy);
  const b = open(vi.fn(async (_id, title) => created(title)));
  a.type("Collect the sign-in sheets");
  await a.send();
  b.type("Book the meeting room");
  await first.answer(created("Collect the sign-in sheets"));
  expect(b.field).toHaveValue("Book the meeting room");
  expect(a.field).toHaveValue("Book the meeting room");
});

it("empties the shared title when its own created subtask is still what it shows", async () => {
  const a = open(vi.fn(async (_id, title) => created(title)));
  const b = open(vi.fn());
  a.type("Collect the sign-in sheets");
  await a.send();
  expect(a.field).toHaveValue("");
  expect(b.field).toHaveValue("");
});

// Ledger 1039: a title edited and typed back to the text a create
// carried is kept when that create's answer comes.
it("keeps a title edited and typed back to the same words while its create waited", async () => {
  const first = pending();
  const a = open(first.spy);
  const b = open(vi.fn());
  a.type("Collect the sign-in sheets");
  await a.send();
  b.type("Collect the sign-in sheets today");
  b.type("Collect the sign-in sheets");
  await first.answer(created("Collect the sign-in sheets"));
  expect(a.field).toHaveValue("Collect the sign-in sheets");
  expect(b.field).toHaveValue("Collect the sign-in sheets");
});

// #12301: the last
// dialog closes while its create waits; a dialog opened afterwards types the
// same words afresh. A count restarted with the new dialog and could match
// the sent revision; a token never used before cannot.
it("keeps the same words typed afresh in a dialog opened after the sending one closed", async () => {
  const first = pending();
  const a = open(first.spy);
  a.type("Collect the sign-in sheets");
  await a.send();
  a.view.unmount();
  const c = open(vi.fn());
  c.type("Collect the sign-in sheets");
  await first.answer(created("Collect the sign-in sheets"));
  expect(c.field).toHaveValue("Collect the sign-in sheets");
});

// The sending dialog closes and its answer lands in one React batch, in both
// orders: an untouched title in the other dialog empties, an edited one stays.
it.each([
  ["close, then answer", true, "untouched"],
  ["answer, then close", false, "untouched"],
  ["close, then answer", true, "edited"],
  ["answer, then close", false, "edited"],
])("settles a %s in one batch with an %s title in the other dialog", async (_label, closeFirst, state) => {
  let answer;
  const spy = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
  const a = open(spy);
  const b = open(vi.fn());
  a.type("Collect the sign-in sheets");
  await a.send();
  if (state === "edited") b.type("Book the meeting room");
  const expected = state === "edited" ? "Book the meeting room" : "";
  await act(async () => {
    if (closeFirst) a.view.unmount();
    answer(created("Collect the sign-in sheets"));
    if (!closeFirst) {
      // The receipt's continuation runs on the next microtask: let it run,
      // and check the shared title it settled, before the dialog closes.
      await Promise.resolve();
      await Promise.resolve();
      expect(deviceParityValue(`tasks.modal.${task.id}.subtaskTitle`)).toBe(expected);
      a.view.unmount();
    }
  });
  expect(b.field).toHaveValue(expected);
});
