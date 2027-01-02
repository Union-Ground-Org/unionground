import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endMessageDraftSession, liveTaskMessageDrafts, newMessageDraftId, retireMessageDraftOperations, taskMessageDraftKey, taskMessageOfferPreviews, taskMessageSendKeys } from "../src/lib/messageDrafts.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// #9537 (#12198): the Work task dialog's private message keeps
// its send key with the draft it was typed in. An unchanged retry of that
// draft carries the first key, long after ten minutes and from any dialog
// still showing the draft; a confirmed send, emptying the draft, closing the
// last dialog that showed it, or a new session starts a new key, even for the
// same words.
const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-key-proof", createdBy: "creator-1", assigneeId: member.id };
const lost = () => vi.fn().mockRejectedValue(Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" }));

function Harness({ onSendMessage }) {
  const { lang, t } = useLang();
  return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id}
    onClose={vi.fn()} onUpdate={vi.fn()} onSendMessage={onSendMessage} lang={lang} t={t} />;
}

function open(onSendMessage) {
  const view = render(<LanguageProvider lang="en"><Harness onSendMessage={onSendMessage} /></LanguageProvider>);
  const scope = within(view.container);
  const toggle = scope.getByRole("button", { name: catalogue.en["tasks.privateMessages"] });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  const composer = scope.getByPlaceholderText(catalogue.en["tasks.messagePlaceholder"]);
  return {
    view,
    composer,
    type: (text) => fireEvent.change(composer, { target: { value: text } }),
    send: async () => { await act(async () => { fireEvent.submit(composer.closest("form")); }); },
  };
}

const keyOf = (spy, call) => spy.mock.calls[call][2];

afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); vi.useRealTimers(); });

it("keeps a Work draft's key through an unchanged retry until the server answers it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00.000Z"));
  const onSendMessage = lost();
  const dialog = open(onSendMessage);
  dialog.type("On");
  dialog.type("");
  dialog.type("On my way.");
  await dialog.send();
  expect(keyOf(onSendMessage, 0)).toMatch(/^[0-9a-f-]{36}$/);
  expect(dialog.composer).toHaveValue("On my way.");

  // Eleven minutes later the unchanged draft is retried under its first key.
  vi.setSystemTime(new Date("2026-12-04T10:11:00.000Z"));
  onSendMessage.mockResolvedValueOnce({ id: "saved-1" });
  await dialog.send();
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));
  expect(dialog.composer).toHaveValue("");

  // Answered: the same words again are a new message with a new key.
  dialog.type("On my way.");
  await dialog.send();
  expect(keyOf(onSendMessage, 2)).not.toBe(keyOf(onSendMessage, 0));
});

it("shares a Work draft's key only with dialogs that still show that draft", async () => {
  const onSendMessage = lost();
  const first = open(onSendMessage);
  first.type("Running late.");
  await first.send();
  // A second dialog for the task opens onto the kept draft and its key.
  const second = open(onSendMessage);
  expect(second.composer).toHaveValue("Running late.");
  await second.send();
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));

  // Closing the first dialog keeps the draft in the second one.
  first.view.unmount();
  await second.send();
  expect(keyOf(onSendMessage, 2)).toBe(keyOf(onSendMessage, 0));
});

it("gives the same words a fresh key once the unconfirmed Work draft is discarded", async () => {
  const onSendMessage = lost();
  let dialog = open(onSendMessage);
  dialog.type("Running late.");
  await dialog.send();

  // Closing the last dialog that showed the draft discards it.
  dialog.view.unmount();
  dialog = open(onSendMessage);
  expect(dialog.composer).toHaveValue("");
  dialog.type("Running late.");
  await dialog.send();
  expect(keyOf(onSendMessage, 1)).not.toBe(keyOf(onSendMessage, 0));

  // Emptying the composer discards the draft too.
  dialog.type("");
  dialog.type("Running late.");
  await dialog.send();
  expect(keyOf(onSendMessage, 2)).not.toBe(keyOf(onSendMessage, 1));
  expect(keyOf(onSendMessage, 2)).not.toBe(keyOf(onSendMessage, 0));

  // A new session forgets every pending key, with the draft still on show.
  endMessageDraftSession();
  await dialog.send();
  expect(keyOf(onSendMessage, 3)).not.toBe(keyOf(onSendMessage, 2));
});

it("keeps each draft's keys apart and lets a send retire only the keys it carried", () => {
  const intent = "send_chapter_task_message:same words";
  expect(taskMessageSendKeys(taskMessageDraftKey(member.id, task.id, newMessageDraftId())).keyFor(intent))
    .not.toBe(taskMessageSendKeys(taskMessageDraftKey(member.id, task.id, newMessageDraftId())).keyFor(intent));

  const key = taskMessageDraftKey(member.id, task.id, newMessageDraftId());
  const before = taskMessageSendKeys(key);
  const beforeKey = before.keyFor(intent);
  endMessageDraftSession();
  const after = taskMessageSendKeys(key);
  const afterKey = after.keyFor(intent);
  expect(afterKey).not.toBe(beforeKey);
  // A send from the ended session answers late: the new session's keys stay.
  retireMessageDraftOperations(key, before);
  expect(taskMessageSendKeys(key).keyFor(intent)).toBe(afterKey);
  retireMessageDraftOperations(key, after);
  expect(taskMessageSendKeys(key).keyFor(intent)).not.toBe(afterKey);
});

// #12262 slice 1: two or more dialogs show one Work task draft, and each
// answer acts only on its own operation key (rows of the design note,
// DESIGN-12262). A receipt empties the shared composer only while it shows
// that key's send, settles the key only while it is still held for its text,
// and drops any dialog's error for it; a failure for a key already confirmed
// is ignored; only the person or a new session ends a draft.
const lostAnswer = () => Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" });
function deferredSends() {
  const settles = [];
  const onSendMessage = vi.fn(() => new Promise((resolve, reject) => { settles.push({ resolve, reject }); }));
  return { onSendMessage, settles, openDialog: () => open(onSendMessage) };
}
const alertIn = (dialog) => within(dialog.view.container).queryByRole("alert", { hidden: true });

it("row 1: an earlier receipt leaves text another dialog sent meanwhile, and its own receipt empties it", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("On my way."); await first.send();
  const second = openDialog(); second.type("Running late."); await second.send();
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("Running late.");
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  expect(second.composer).toHaveValue("");
  expect(first.composer).toHaveValue("");
});

it("row 2: a receipt keeps an edit made in another dialog while its send waited", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("On my way."); await first.send();
  const second = openDialog(); second.type("On my way. ");
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("On my way. ");
});

it("row 3: an old receipt leaves a newer send of the same words and its key alone", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); await second.send();
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));
  const third = openDialog(); third.type("Edited words.");
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(third.composer).toHaveValue("Edited words.");
  third.type("Same words."); await third.send();
  const newer = keyOf(onSendMessage, 2);
  expect(newer).not.toBe(keyOf(onSendMessage, 0));
  await act(async () => { settles[1].resolve({ id: "saved-1" }); });
  expect(third.composer).toHaveValue("Same words.");
  await act(async () => { settles[2].reject(lostAnswer()); });
  expect(third.composer).toHaveValue("Same words.");
  await third.send();
  expect(keyOf(onSendMessage, 3)).toBe(newer);
});

it("row 5: a whitespace-edited resend of the same words is emptied by that operation's receipt", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); second.type("Same words. "); await second.send();
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("");
  await act(async () => { settles[1].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("");
  expect(first.composer).toHaveValue("");
});

it("row 6a: a lost answer for a key another dialog's receipt confirmed shows no error", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); await second.send();
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  await act(async () => { settles[1].reject(lostAnswer()); });
  expect(second.composer).toHaveValue("");
  expect(alertIn(second)).toBeNull();
});

it("row 6b: a receipt for a key drops the error another dialog showed for it", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); await second.send();
  await act(async () => { settles[1].reject(lostAnswer()); });
  expect(alertIn(second)).not.toBeNull();
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("");
  expect(alertIn(second)).toBeNull();
});

it("row 9: a composition's keys go once it has ended and none of its sends is unresolved", async () => {
  const { settles, openDialog } = deferredSends();
  const answered = openDialog(); answered.type("On my way."); await answered.send();
  expect(liveTaskMessageDrafts()).toBe(1);
  // The receipt empties the composer, which ends the composition.
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(liveTaskMessageDrafts()).toBe(0);
  answered.view.unmount();

  const waiting = openDialog(); waiting.type("Running late."); await waiting.send();
  waiting.view.unmount();
  expect(liveTaskMessageDrafts()).toBe(1);
  await act(async () => { settles[1].reject(lostAnswer()); });
  expect(liveTaskMessageDrafts()).toBe(0);
});

it("row 10: the same words typed afresh after a receipt emptied the composer are a new message", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Can you call me?"); await first.send();
  const second = openDialog(); second.type("I am at my desk."); await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  expect(second.composer).toHaveValue("");
  second.type("Can you call me?"); await second.send();
  expect(onSendMessage.mock.calls[2][1]).toBe("Can you call me?");
  expect(keyOf(onSendMessage, 2)).not.toBe(keyOf(onSendMessage, 0));
});

it("row 11: a whitespace edit sent after its original's receipt resends under the original key", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Can you call me?"); await first.send();
  const second = openDialog(); second.type("Can you call me? ");
  await act(async () => { settles[0].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("Can you call me? ");
  await second.send();
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));
  await act(async () => { settles[1].resolve({ id: "saved-1" }); });
  expect(second.composer).toHaveValue("");
});

it("sends a draft named like an inherited property with its generated operation id from both dialogs", async () => {
  const { onSendMessage, openDialog } = deferredSends();
  const first = openDialog(); first.type("constructor"); await first.send();
  const second = openDialog(); await second.send();
  expect(keyOf(onSendMessage, 0)).toMatch(/^[0-9a-f-]{36}$/);
  expect(keyOf(onSendMessage, 1)).toBe(keyOf(onSendMessage, 0));
});

// #12262 slice 2: a failed send the composer no longer shows is held in its
// dialog as "Not sent: … Send again / Discard"; Send again resends it under
// its own key, Discard lets it go, and a discarded composition (row 7) brings
// nothing back.
const offerIn = (dialog) => within(dialog.view.container).queryByText(/^Not sent: /, { ignore: false });
// The offer's button for an action, whether or not its name also carries the
// message (the named labels have their own test below).
const offerButton = (dialog, name) => within(dialog.view.container).getAllByRole("button", { hidden: true })
  .find((button) => (button.getAttribute("aria-label") || button.textContent).startsWith(name));

it("row 4: a send that fails after another dialog's answer emptied the composer is offered again under its own key", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("First words."); await first.send();
  const second = openDialog(); second.type("Second words."); await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(second.composer).toHaveValue("");
  expect(alertIn(first)).not.toBeNull();
  expect(offerIn(first)).toHaveTextContent("Not sent: “First words.”");
  await act(async () => { fireEvent.click(offerButton(first, catalogue.en["tasks.messageSendAgain"])); });
  expect(onSendMessage.mock.calls[2][1]).toBe("First words.");
  expect(keyOf(onSendMessage, 2)).toBe(keyOf(onSendMessage, 0));
  expect(offerIn(first)).toBeNull();
  await act(async () => { settles[2].resolve({ id: "saved-1" }); });
  expect(offerIn(first)).toBeNull();
  expect(alertIn(first)).toBeNull();
  expect(second.composer).toHaveValue("");
});

it("row 8: a send that fails while the composer shows other text is offered, and Discard lets it go", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("First words."); await first.send();
  const second = openDialog(); second.type("Second words.");
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(second.composer).toHaveValue("Second words.");
  expect(offerIn(first)).toHaveTextContent("Not sent: “First words.”");
  await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  expect(second.composer).toHaveValue("");
  expect(offerIn(first)).not.toBeNull();
  fireEvent.click(offerButton(first, catalogue.en["tasks.messageDiscard"]));
  expect(offerIn(first)).toBeNull();
  expect(onSendMessage).toHaveBeenCalledTimes(2);
});

it("drops a dialog's offer when another dialog's send of the same words is answered", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); second.type("Same words. ");
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(offerIn(first)).not.toBeNull();
  await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-1" }); });
  expect(offerIn(first)).toBeNull();
  expect(second.composer).toHaveValue("");
});

// #12296: an offer added by a failure must be seen by a
// receipt, or by the dialog closing, in the same React batch.
it("drops an offer whose Send again fails in the same batch as the receipt for its key", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Can you call me?"); await first.send();
  const second = openDialog(); second.type("Other words.");
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(offerIn(first)).not.toBeNull();
  second.type("Can you call me?"); await second.send();
  first.type("Something else.");
  await act(async () => { fireEvent.click(offerButton(first, catalogue.en["tasks.messageSendAgain"])); });
  await act(async () => {
    settles[2].reject(lostAnswer());
    settles[1].resolve({ id: "saved-1" });
  });
  expect(offerIn(first)).toBeNull();
  expect(alertIn(first)).toBeNull();
  expect(first.composer).toHaveValue("Something else.");
});

it("discards an offer when its dialog closes in the same batch as the failure that added it", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("First words."); await first.send();
  const second = openDialog(); second.type("Second words."); await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  await act(async () => {
    settles[0].reject(lostAnswer());
    await Promise.resolve();
    first.view.unmount();
  });
  expect(second.composer).toHaveValue("");
  expect(liveTaskMessageDrafts()).toBe(0);
});

it("bounds a long offer's preview and still sends the whole message again", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const long = `${"Long words ".repeat(30)}end.`;
  const first = openDialog(); first.type(long); await first.send();
  const second = openDialog(); second.type("Second words."); await second.send();
  await act(async () => { settles[1].resolve({ id: "saved-2" }); });
  await act(async () => { settles[0].reject(lostAnswer()); });
  const preview = offerIn(first).textContent;
  expect(preview.length).toBeLessThan(140);
  expect(preview.endsWith("…”")).toBe(true);
  const sendAgain = within(first.view.container).getAllByRole("button", { hidden: true }).find((button) => button.getAttribute("aria-label")?.startsWith("Send again: "));
  await act(async () => { fireEvent.click(sendAgain); });
  expect(onSendMessage.mock.calls[2][1]).toBe(long.trim());
});

it("names each held offer's buttons with its own message, so several offers are told apart", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("First words."); await first.send();
  const second = openDialog(); second.type("Second words.");
  await act(async () => { settles[0].reject(lostAnswer()); });
  first.type("Third words."); await first.send();
  second.type("Fourth words.");
  await act(async () => { settles[1].reject(lostAnswer()); });
  const scope = within(first.view.container);
  for (const text of ["First words.", "Third words."]) {
    expect(scope.getByRole("button", { name: `Send again: “${text}”`, hidden: true })).toBeInTheDocument();
    expect(scope.getByRole("button", { name: `Discard: “${text}”`, hidden: true })).toBeInTheDocument();
  }
});

it("keeps one offer per key in a dialog and leaves no record once that dialog closes and the draft is erased", async () => {
  const { settles, openDialog } = deferredSends();
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); second.type("Same words. ");
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(within(first.view.container).getAllByText(/^Not sent: /)).toHaveLength(1);
  await first.send();
  second.type("Same words.");
  await act(async () => { settles[1].reject(lostAnswer()); });
  expect(within(first.view.container).getAllByText(/^Not sent: /)).toHaveLength(1);
  first.view.unmount();
  second.type("");
  expect(liveTaskMessageDrafts()).toBe(0);
});

// #12296: a still-rendered Send again pressed after a receipt
// for its key removed the offer, but before React committed that, used to
// send again under the original key (and, once the receipt had retired the
// composition, show a false error when that extra call failed). The press now
// asks the dialog's offer store, so it does nothing.
async function heldOfferThenSameKeySend(openDialog, settles, { editAfter }) {
  const first = openDialog(); first.type("Same words."); await first.send();
  const second = openDialog(); second.type("Same words. ");
  await act(async () => { settles[0].reject(lostAnswer()); });
  expect(offerIn(first)).not.toBeNull();
  await second.send();
  if (editAfter) openDialog().type("Other words.");
  const sendAgain = offerButton(first, catalogue.en["tasks.messageSendAgain"]);
  await act(async () => {
    settles[1].resolve({ id: "saved-1" });
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    fireEvent.click(sendAgain);
  });
  if (settles[2]) await act(async () => { settles[2].reject(lostAnswer()); });
  return { first, second };
}

it("ignores a still-rendered Send again pressed in the receipt's batch while the composition stays open", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const { first, second } = await heldOfferThenSameKeySend(openDialog, settles, { editAfter: true });
  expect(onSendMessage).toHaveBeenCalledTimes(2);
  expect(offerIn(first)).toBeNull();
  expect(alertIn(first)).toBeNull();
  expect(second.composer).toHaveValue("Other words.");
});

it("ignores a still-rendered Send again pressed in the batch of a receipt that ended the composition", async () => {
  const { onSendMessage, settles, openDialog } = deferredSends();
  const { first, second } = await heldOfferThenSameKeySend(openDialog, settles, { editAfter: false });
  expect(onSendMessage).toHaveBeenCalledTimes(2);
  expect(offerIn(first)).toBeNull();
  expect(alertIn(first)).toBeNull();
  expect(second.composer).toHaveValue("");
  expect(liveTaskMessageDrafts()).toBe(0);
});

it("gives two held offers whose long messages share their opening distinct previews and button names", async () => {
  const { settles, openDialog } = deferredSends();
  const opening = "Long words ".repeat(14);
  const one = `${opening}and the first ending.`;
  const two = `${opening}and the second ending.`;
  const first = openDialog(); first.type(one); await first.send();
  const second = openDialog(); second.type(two);
  await act(async () => { settles[0].reject(lostAnswer()); });
  await first.send();
  second.type("Other words.");
  await act(async () => { settles[1].reject(lostAnswer()); });
  const previews = within(first.view.container).getAllByText(/^Not sent: /).map((node) => node.textContent);
  expect(previews).toHaveLength(2);
  expect(previews[0]).not.toBe(previews[1]);
  for (const preview of previews) expect(Array.from(preview).length).toBeLessThanOrEqual(140);
  const names = within(first.view.container).getAllByRole("button", { hidden: true })
    .map((button) => button.getAttribute("aria-label")).filter((name) => name?.startsWith("Send again: "));
  expect(names).toHaveLength(2);
  expect(names[0]).not.toBe(names[1]);
});

it("keeps every offer preview bounded and distinct, numbering any that still match", () => {
  const opening = "x".repeat(150);
  const previews = taskMessageOfferPreviews([`${opening}A`, `${opening}B`, `${opening}A`, "Short words."]);
  expect(new Set(previews).size).toBe(4);
  for (const preview of previews) expect(Array.from(preview).length).toBeLessThanOrEqual(120);
  expect(previews[3]).toBe("Short words.");
  expect(previews[0]).toContain("A");
  expect(previews[1]).toContain("B");
});

// Tooling ledger 1043 (#12310): previews are compared as they
// render, numbered without taking a label another offer shows, and cut on
// whole characters.
const rendered = (label) => label.replace(/\s+/g, " ");
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const graphemes = (text) => Array.from(segmenter.segment(text), (part) => part.segment);

it("tells apart long messages that differ only in inner whitespace, as the line renders", () => {
  const opening = "Long words ".repeat(14);
  const bodies = [`${opening}then  the same ending.`, `${opening}then the same ending.`];
  expect(bodies[0]).not.toBe(bodies[1]);
  const previews = taskMessageOfferPreviews(bodies);
  expect(rendered(previews[0])).not.toBe(rendered(previews[1]));
  for (const preview of previews) expect(Array.from(preview).length).toBeLessThanOrEqual(120);
});

it("never numbers a preview into a label a short message already shows", () => {
  const long = `${"Long words ".repeat(14)}end.`;
  const [shown] = taskMessageOfferPreviews([long, long]);
  const short = `${shown} (2)`;
  const previews = taskMessageOfferPreviews([long, long, short]);
  expect(new Set(previews.map(rendered)).size).toBe(3);
  expect(previews[2]).toBe(short);
  for (const preview of previews) expect(Array.from(preview).length).toBeLessThanOrEqual(120);
});

it("cuts a shortened preview on whole characters, never inside an emoji or an accented letter", () => {
  for (const tricky of ["🧑‍🔧", "e\u0301"]) {
    const opening = `${"a".repeat(39)}${tricky}${" more words".repeat(14)}`;
    const previews = taskMessageOfferPreviews([`${opening} first ending.`, `${opening} second ending.`]);
    for (const preview of previews) {
      const known = new Set(graphemes(`${opening} first ending. second ending.`));
      for (const grapheme of graphemes(preview)) if (grapheme !== "…") expect(known.has(grapheme)).toBe(true);
      expect(Array.from(preview).length).toBeLessThanOrEqual(120);
    }
  }
});

// Pinned as on Main: row 7 (a discarded composition's failure brings
// nothing back: no offer, its error only in a dialog still open).
it.each([
  ["row 7: a send fails after its draft was erased and another send was answered", async ({ openDialog, settles }) => {
    const first = openDialog(); first.type("First words."); await first.send();
    const second = openDialog(); second.type(""); second.type("Second words."); await second.send();
    await act(async () => { settles[1].resolve({ id: "saved-2" }); });
    await act(async () => { settles[0].reject(lostAnswer()); });
    return { shown: second, failed: first, error: true };
  }],
  ["row 7: a send fails after its last dialog closed and a reopened one's send was answered", async ({ openDialog, settles }) => {
    const first = openDialog(); first.type("First words."); await first.send();
    first.view.unmount();
    const reopened = openDialog(); reopened.type("Second words."); await reopened.send();
    await act(async () => { settles[1].resolve({ id: "saved-2" }); });
    await act(async () => { settles[0].reject(lostAnswer()); });
    return { shown: reopened, failed: reopened, error: false };
  }],
])("keeps the existing outcome when %s", async (_ordering, run) => {
  const sends = deferredSends();
  const { shown, failed, error } = await run(sends);
  expect(shown.composer).toHaveValue("");
  expect(Boolean(alertIn(failed))).toBe(error);
  expect(offerIn(failed)).toBeNull();
  expect(liveTaskMessageDrafts()).toBe(0);
});
