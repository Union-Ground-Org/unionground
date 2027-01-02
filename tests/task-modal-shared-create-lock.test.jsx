// Tooling ledgers 1039 and 1041 (part 1) ruling on the design note
// DESIGN-1039-subtask-lock.md: the Work task dialog's subtask form and record
// link form each let one create run at a time per task and member across every
// dialog on the page (src/features/tasks/sharedCreateLock.js). A press decides
// from the live store and the current shared text (R1); an entry is dropped
// only by its own operation's settlement (R4); an entry of an earlier session
// generation is treated as absent (R5). Ordering 2 of the note (a create that
// waits without end before it dispatches keeps that task's Add busy until it
// settles or the session ends) is the noted residue and is not tested here.
// These mount the real dialog several times on one task.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const { member } = fallbackData;
const taskOf = (id) => ({ ...fallbackData.tasks[0], id, createdBy: "creator-1", assigneeId: member.id });
const en = catalogue.en;

const forms = {
  subtask: {
    prop: "onCreateSubtask",
    toggle: en["kanban.subtasks"],
    fields: (scope) => ({ title: scope.getByPlaceholderText(en["kanban.addSubtask"]) }),
    fill: (fields, text) => fireEvent.change(fields.title, { target: { value: text } }),
    shown: (fields) => fields.title.value,
    sentText: (call) => call[1],
    saved: (text) => ({ task: { id: `subtask-${text}`, title: text }, edge: { id: `edge-${text}` } }),
  },
  record: {
    prop: "onAddAttachment",
    toggle: en["kanban.authorizedRecords"],
    fields: (scope) => ({ label: scope.getByLabelText(en["kanban.recordLabel"]), link: scope.getByLabelText(en["kanban.recordPath"]) }),
    fill: (fields, text) => {
      fireEvent.change(fields.label, { target: { value: text } });
      fireEvent.change(fields.link, { target: { value: `/m/cases/${text.length}` } });
    },
    shown: (fields) => fields.label.value,
    sentText: (call) => call[1],
    saved: (text) => ({ id: `attachment-${text}`, label: text }),
  },
};

function Harness({ form, handler, task, memberId }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={memberId}
    onClose={vi.fn()} onUpdate={vi.fn()} {...{ [forms[form].prop]: handler }} lang={lang} t={t} />;
}

function open(form, handler, { task = taskOf("task-lock-proof"), memberId = member.id } = {}) {
  const view = render(<LanguageProvider lang="en"><Harness form={form} handler={handler} task={task} memberId={memberId} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: new RegExp(forms[form].toggle) });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const fields = forms[form].fields(scope);
  const anyField = Object.values(fields)[0];
  const formElement = anyField.closest("form");
  return {
    view,
    fields,
    fill: (text) => forms[form].fill(fields, text),
    shown: () => forms[form].shown(fields),
    add: () => within(formElement).getByRole("button", { name: en["tasks.add"] }),
    submit: () => fireEvent.submit(formElement),
    send: () => act(async () => { fireEvent.submit(formElement); }),
  };
}

function held() {
  const answers = [];
  const spy = vi.fn(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
  return { spy, answers };
}

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

describe.each(["subtask", "record"])("the %s form across dialogs", (form) => {
  const saved = forms[form].saved;

  it("ordering 1: a second dialog's press while a create runs is refused and shows busy; one write", async () => {
    const a = held();
    const b = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, a.spy);
    const dialogB = open(form, b);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    expect(dialogB.add()).toHaveAttribute("aria-busy", "true");
    await dialogB.send();
    expect(b).not.toHaveBeenCalled();
    await act(async () => { a.answers[0].resolve(saved("Collect the sign-in sheets")); });
    expect(dialogB.add()).not.toHaveAttribute("aria-busy", "true");
    expect(a.spy).toHaveBeenCalledTimes(1);
  });

  it("ordering 3: the sending dialog closes; the other stays refused until that create settles", async () => {
    const a = held();
    const b = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, a.spy);
    const dialogB = open(form, b);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    dialogA.view.unmount();
    dialogB.fill("Book the meeting room");
    await dialogB.send();
    expect(b).not.toHaveBeenCalled();
    await act(async () => { a.answers[0].resolve(saved("Collect the sign-in sheets")); });
    await dialogB.send();
    expect(b).toHaveBeenCalledTimes(1);
    expect(forms[form].sentText(b.mock.calls[0])).toBe("Book the meeting room");
  });

  it("ordering 4: after a new sign-in as the same member, a fresh press goes at once and the old answer changes nothing", async () => {
    const a = held();
    const fresh = held();
    const dialogA = open(form, a.spy);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    // The session reset App runs on a new sign-in.
    endMessageDraftSession();
    const dialogC = open(form, fresh.spy);
    dialogC.fill("Book the meeting room");
    await dialogC.send();
    expect(fresh.spy).toHaveBeenCalledTimes(1);
    expect(dialogC.add()).toHaveAttribute("aria-busy", "true");
    // The earlier session's answer: no receipt, as the session guard returns.
    await act(async () => { a.answers[0].resolve(undefined); });
    expect(dialogC.add()).toHaveAttribute("aria-busy", "true");
    expect(dialogC.shown()).toBe("Book the meeting room");
    await act(async () => { fresh.answers[0].resolve(saved("Book the meeting room")); });
    expect(dialogC.add()).not.toHaveAttribute("aria-busy", "true");
  });

  it.each([["answer, then press", true], ["press, then answer", false]])("ordering 5: a receipt and a press with other text in one batch (%s)", async (_label, answerFirst) => {
    const a = held();
    const b = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, a.spy);
    const dialogB = open(form, b);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    dialogB.fill("Book the meeting room");
    await act(async () => {
      if (answerFirst) a.answers[0].resolve(saved("Collect the sign-in sheets"));
      if (answerFirst) await Promise.resolve();
      dialogB.submit();
      if (!answerFirst) a.answers[0].resolve(saved("Collect the sign-in sheets"));
    });
    if (answerFirst) {
      // Accepted from the live store, with the text the store holds now.
      expect(b).toHaveBeenCalledTimes(1);
      expect(forms[form].sentText(b.mock.calls[0])).toBe("Book the meeting room");
    } else {
      // Refused while the first create still held the lock; the text stays.
      expect(b).not.toHaveBeenCalled();
      expect(dialogB.shown()).toBe("Book the meeting room");
      await dialogB.send();
      expect(b).toHaveBeenCalledTimes(1);
    }
  });

  it("ordering 6: a submit right after a receipt emptied the shared text, before React re-renders, sends nothing", async () => {
    const a = held();
    const b = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, a.spy);
    const dialogB = open(form, b);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    await act(async () => {
      a.answers[0].resolve(saved("Collect the sign-in sheets"));
      await Promise.resolve();
      await Promise.resolve();
      dialogB.submit();
    });
    expect(b).not.toHaveBeenCalled();
    expect(a.spy).toHaveBeenCalledTimes(1);
  });

  it("ordering 7: another task and another member are never blocked", async () => {
    const a = held();
    const otherTask = vi.fn(async (_id, text) => saved(text));
    const otherMember = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, a.spy);
    const dialogTask = open(form, otherTask, { task: taskOf("task-lock-other") });
    const dialogMember = open(form, otherMember, { memberId: "member-lock-other" });
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    dialogTask.fill("Book the meeting room");
    await dialogTask.send();
    expect(otherTask).toHaveBeenCalledTimes(1);
    dialogMember.fill("Call the steward");
    await dialogMember.send();
    expect(otherMember).toHaveBeenCalledTimes(1);
  });

  it.each([["no receipt", "none"], ["a rejection", "reject"], ["a synchronous throw", "throw"]])("ordering 8: after %s the lock drops and the next press goes", async (_label, kind) => {
    let calls = 0;
    const first = vi.fn((_id, text) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(saved(text));
      if (kind === "throw") throw new Error("offline");
      return kind === "reject" ? Promise.reject(new Error("offline")) : Promise.resolve(undefined);
    });
    const b = vi.fn(async (_id, text) => saved(text));
    const dialogA = open(form, first);
    const dialogB = open(form, b);
    dialogA.fill("Collect the sign-in sheets");
    await dialogA.send();
    expect(dialogB.add()).not.toHaveAttribute("aria-busy", "true");
    await dialogB.send();
    expect(b).toHaveBeenCalledTimes(1);
  });
});

// Ledger 1041 (part 2): the record pair edited and typed back to the words a
// send carried is not emptied by that send's answer; a space at either end
// keeps the send's own text (the #12300 ruling).
describe("the record form's edit token", () => {
  it("keeps a pair edited and typed back to the same words while its send waited", async () => {
    const a = held();
    const dialogA = open("record", a.spy);
    const dialogB = open("record", vi.fn());
    dialogA.fill("Overtime grievance");
    await dialogA.send();
    dialogB.fill("Overtime grievance, step 2");
    dialogB.fill("Overtime grievance");
    await act(async () => { a.answers[0].resolve({ id: "attachment-1" }); });
    expect(dialogB.fields.label).toHaveValue("Overtime grievance");
    expect(dialogB.fields.link).toHaveValue(`/m/cases/${"Overtime grievance".length}`);
  });

  it("still empties the pair after a space-only edit", async () => {
    const a = held();
    const dialogA = open("record", a.spy);
    const dialogB = open("record", vi.fn());
    dialogA.fill("Overtime grievance");
    await dialogA.send();
    fireEvent.change(dialogB.fields.label, { target: { value: "Overtime grievance " } });
    await act(async () => { a.answers[0].resolve({ id: "attachment-1" }); });
    expect(dialogB.fields.label).toHaveValue("");
    expect(dialogB.fields.link).toHaveValue("");
  });
});
