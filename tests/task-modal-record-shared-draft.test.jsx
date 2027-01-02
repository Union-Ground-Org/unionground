// Tooling ledger 1037 (found while delivering ledger 1035): the Work task
// dialog's authorized-record form keeps its link label and Union Ground link
// in device-parity state keyed by task id, shared by every dialog showing the
// task and by the next session on the page. An answer acts only on its own
// send: a send that comes back with no receipt (the session guard returns
// nothing for a session that ended) changes nothing shared, and a saved record
// empties the pair only while both fields still show what that send carried.
// These mount the real dialog twice for one task.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-record-proof", createdBy: "creator-1", assigneeId: member.id };

function Harness({ onAddAttachment }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onAddAttachment={onAddAttachment} lang={lang} t={t} />;
}

function open(onAddAttachment, lang = "en") {
  const view = render(<LanguageProvider lang={lang}><Harness onAddAttachment={onAddAttachment} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: new RegExp(catalogue[lang]["kanban.authorizedRecords"]) });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const label = scope.getByLabelText(catalogue[lang]["kanban.recordLabel"]);
  const link = scope.getByLabelText(catalogue[lang]["kanban.recordPath"]);
  return {
    label,
    link,
    fill: (text, path) => { fireEvent.change(label, { target: { value: text } }); fireEvent.change(link, { target: { value: path } }); },
    send: () => act(async () => { fireEvent.submit(label.closest("form")); }),
  };
}

function pending() {
  let answer;
  const spy = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
  return { spy, answer: (value) => act(async () => { answer(value); }) };
}

const saved = (label) => ({ id: `attachment-${label}`, label });

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); });

it.each(["en", "es"])("leaves the next session's record label and link alone when an ended session's send is answered (%s)", async (lang) => {
  const ended = pending();
  const earlier = open(ended.spy, lang);
  earlier.fill("Overtime grievance", "/m/cases/case-1");
  await earlier.send();
  expect(ended.spy).toHaveBeenCalledWith(task.id, "Overtime grievance", "/m/cases/case-1");

  const next = open(vi.fn(async (_id, label) => saved(label)), lang);
  next.fill("Meeting notes", "/m/meetings/meeting-2");

  await ended.answer(undefined);
  expect(next.label).toHaveValue("Meeting notes");
  expect(next.link).toHaveValue("/m/meetings/meeting-2");
});

it.each([["the label", "label"], ["the link", "link"]])("keeps the pair when another dialog edited %s while the first send waited, even when that send is saved", async (_name, field) => {
  const first = pending();
  const a = open(first.spy);
  const b = open(vi.fn(async (_id, label) => saved(label)));
  a.fill("Overtime grievance", "/m/cases/case-1");
  await a.send();
  if (field === "label") fireEvent.change(b.label, { target: { value: "Overtime grievance, step 2" } });
  else fireEvent.change(b.link, { target: { value: "/m/cases/case-2" } });
  await first.answer(saved("Overtime grievance"));
  expect(b.label).toHaveValue(field === "label" ? "Overtime grievance, step 2" : "Overtime grievance");
  expect(b.link).toHaveValue(field === "link" ? "/m/cases/case-2" : "/m/cases/case-1");
});

it("empties the shared pair when its own saved record is still what both fields show", async () => {
  const a = open(vi.fn(async (_id, label) => saved(label)));
  const b = open(vi.fn());
  a.fill("Overtime grievance", "/m/cases/case-1");
  await a.send();
  expect(a.label).toHaveValue("");
  expect(a.link).toHaveValue("");
  expect(b.label).toHaveValue("");
  expect(b.link).toHaveValue("");
});

// #12300: the receipt compares the pair with
// the same trimming the send applies. A space added at either end of either
// field, in either dialog, is still the send's own text: the receipt empties
// both fields as on Main, so the same record cannot be added a second time.
const spaced = (value, side) => (side === "leading" ? ` ${value}` : `${value} `);
const whitespaceCases = ["label", "link", "both"].flatMap((field) => ["leading", "trailing"].flatMap((side) =>
  ["the other dialog", "the sending dialog"].map((where) => [field, side, where])));

it.each(whitespaceCases)("empties the pair and adds no second record after a %s space edit (%s) in %s", async (field, side, where) => {
  const first = pending();
  const again = vi.fn(async (_id, label) => saved(label));
  const a = open(first.spy);
  const b = open(again);
  a.fill("Overtime grievance", "/m/cases/case-1");
  await a.send();
  const editor = where === "the sending dialog" ? a : b;
  if (field !== "link") fireEvent.change(editor.label, { target: { value: spaced("Overtime grievance", side) } });
  if (field !== "label") fireEvent.change(editor.link, { target: { value: spaced("/m/cases/case-1", side) } });
  await first.answer(saved("Overtime grievance"));
  for (const dialog of [a, b]) {
    expect(dialog.label).toHaveValue("");
    expect(dialog.link).toHaveValue("");
  }
  await b.send();
  expect(first.spy).toHaveBeenCalledTimes(1);
  expect(again).not.toHaveBeenCalled();
});

it.each([["the label", "label"], ["the link", "link"]])("keeps a substantive edit of %s and lets it be sent", async (_name, field) => {
  const first = pending();
  const again = vi.fn(async (_id, label) => saved(label));
  const a = open(first.spy);
  const b = open(again);
  a.fill("Overtime grievance", "/m/cases/case-1");
  await a.send();
  if (field === "label") fireEvent.change(b.label, { target: { value: "Overtime grievance, step 2" } });
  else fireEvent.change(b.link, { target: { value: "/m/cases/case-2" } });
  await first.answer(saved("Overtime grievance"));
  await b.send();
  expect(again).toHaveBeenCalledWith(task.id,
    field === "label" ? "Overtime grievance, step 2" : "Overtime grievance",
    field === "link" ? "/m/cases/case-2" : "/m/cases/case-1");
  expect(b.label).toHaveValue("");
  expect(b.link).toHaveValue("");
});

