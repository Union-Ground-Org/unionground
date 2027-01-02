// BUG-UG-WEB-WORK-TASK-COMMENT-ANSWER-CLEARS-SHARED-DRAFT-20261204
// (#12272): the Work task dialog's comment box is device-parity state keyed by
// task id, shared by every dialog showing the task and by the next session on
// the page. An answer acts only on its own send: a send that comes back with
// no receipt (the session guard returns nothing for a session that ended)
// changes nothing shared, and a saved comment empties the box only while it
// still shows the text that send carried. These mount the real dialog twice
// for one task, as two dialogs (or the old and the new session) share it.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-comment-proof", createdBy: "creator-1", assigneeId: member.id };

function Harness({ onAddComment }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onAddComment={onAddComment} lang={lang} t={t} />;
}

function open(onAddComment, lang = "en") {
  const view = render(<LanguageProvider lang={lang}><Harness onAddComment={onAddComment} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: new RegExp(catalogue[lang]["kanban.comments"]) });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const box = scope.getByPlaceholderText(catalogue[lang]["tasks.commentPlaceholder"]);
  return {
    box,
    type: (text) => fireEvent.change(box, { target: { value: text } }),
    send: () => act(async () => { fireEvent.submit(box.closest("form")); }),
  };
}

function pending() {
  let answer;
  const spy = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
  return { spy, answer: (value) => act(async () => { answer(value); }) };
}

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

it.each(["en", "es"])("leaves the next session's comment draft alone when an ended session's send is answered (%s)", async (lang) => {
  const ended = pending();
  const earlier = open(ended.spy, lang);
  earlier.type("Posted the overtime sheet.");
  await earlier.send();
  expect(ended.spy).toHaveBeenCalledWith(task.id, "Posted the overtime sheet.", []);

  // The next session's dialog for the same task, with its own draft.
  const next = open(vi.fn(async () => ({ id: "comment-next" })), lang);
  next.type("Checking the sign-in sheet now.");

  // The ended session's guard returns nothing for its send.
  await ended.answer(undefined);
  expect(next.box).toHaveValue("Checking the sign-in sheet now.");
  expect(earlier.box).toHaveValue("Checking the sign-in sheet now.");
});

it("keeps text another dialog edited while the first send waited, even when that send is saved", async () => {
  const first = pending();
  const a = open(first.spy);
  const b = open(vi.fn(async () => ({ id: "comment-b" })));
  a.type("Posted the overtime sheet.");
  await a.send();
  b.type("Also called the steward.");
  await first.answer({ id: "comment-a" });
  expect(b.box).toHaveValue("Also called the steward.");
  expect(a.box).toHaveValue("Also called the steward.");
});

it("empties the shared box when its own saved send is still what it shows", async () => {
  const a = open(vi.fn(async () => ({ id: "comment-a" })));
  const b = open(vi.fn());
  a.type("Posted the overtime sheet.");
  await a.send();
  expect(a.box).toHaveValue("");
  expect(b.box).toHaveValue("");
});
