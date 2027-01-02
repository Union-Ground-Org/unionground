// The sends of one draft: the key each one goes under, and whether its
// answer was lost. A page asks canRepeat before it promises that sending again
// is not a second message, so the promise cannot outlive the key it rests on.
import { idRefused } from "../../lib/keyedInsert.js";
import { createOperationKeys, operationIntent } from "../../lib/operationKey.js";
import { isUnansweredWrite } from "../../lib/outbox.js";

// What one send says. Its key is kept under this until the server answers.
export const messageSendIntent = (body, resourceId, scheduledAt) => resourceId || scheduledAt
  ? operationIntent("send", { body, resourceId: resourceId || "", scheduledAt: scheduledAt || null }) : body;

// The send a stored row came from: a scheduled message, or one in the thread.
// The server writes "Shared resource" for a document sent without words.
export function rowSendIntent(row) {
  const documentId = row.resource?.documentId ?? "";
  const at = row.scheduled_for ? new Date(row.scheduled_for) : null;
  const body = (row.body ?? "").trim();
  return messageSendIntent(documentId && body === "Shared resource" ? "" : body, documentId,
    at && !Number.isNaN(at.getTime()) ? at.toISOString() : null);
}

// A repeated scheduled send answers with the first one, which may be over by
// then. Nothing is scheduled in that case, and the page says why.
export function endedScheduleKey(result) {
  return { sent: "inbox.scheduleAlreadySent", cancelled: "inbox.scheduleAlreadyCancelled", failed: "inbox.scheduleAlreadyFailed" }[result?.status] ?? "";
}

// A send that failed. Answers whether the page may say that sending it again is
// not a second one: its answer was lost, and every try of this draft went under
// its key. A key that was refused is given up.
export function failSend(sends, intent, error) {
  const lost = isUnansweredWrite(error);
  if (error?.keyless) sends.wentWithoutKey();
  if (lost) sends.lose(intent);
  else sends.refuse(intent);
  const repeat = lost && sends.canRepeat(intent);
  if (idRefused(error)) sends.end(intent);
  return repeat;
}

// What a form holds now: only what was sent when no answer came can go again as
// the same save, so a form compares before it says so.
// Every field counts, named or not.
export const formWords = (form) => JSON.stringify([...form.elements].map((field) => (/^(?:checkbox|radio)$/.test(field.type) ? field.checked : field.value ?? "")));

export function createDraftSends() {
  const minted = createOperationKeys();
  const sends = new Map();
  // Some try of this draft went out without its key and may be stored, so no
  // later try is safe to call a repeat. The mark lasts until the draft is over.
  let keyless = false;
  // The same, for these words only: they went before the box was emptied.
  const keylessWords = new Set();
  const dropSettled = () => {
    keylessWords.clear();
    for (const [intent, send] of sends) if (!send.going) sends.delete(intent);
    if (!sends.size) keyless = false;
  };
  return Object.freeze({
    // The key for this send: the first try's, until the draft or the send ends.
    begin(intent) {
      const send = sends.get(intent) ?? { key: minted.mint(), going: 0, lost: false };
      send.going += 1;
      sends.set(intent, send);
      return send.key;
    },
    // Stored. The draft is over: a key kept for other words it held would
    // swallow the same words written later. A send still on its way keeps its own.
    confirm(intent) {
      sends.delete(intent);
      dropSettled();
    },
    lose(intent) {
      const send = sends.get(intent);
      if (send) { send.going -= 1; send.lost = true; }
    },
    refuse(intent) {
      const send = sends.get(intent);
      if (send) send.going -= 1;
    },
    // Stored, but the same words still stand in the box: the key serves them until
    // another message of this draft has arrived.
    arrived(intent) {
      const send = sends.get(intent);
      if (send) { send.going -= 1; send.stored = true; }
    },
    // This send is over, and other words stay in the box. Words whose answer is
    // unknown keep their key; words known to be stored are a new message now.
    confirmOnly(intent) {
      sends.delete(intent);
      for (const [other, send] of sends) if (send.stored && !send.going) sends.delete(other);
    },
    // Named, only a later try that says the same is not safe to call a repeat.
    wentWithoutKey(intent = null) { if (intent === null) keyless = true; else keylessWords.add(intent); },
    // This one send is over (cancelled, removed, already delivered).
    end(intent) { sends.delete(intent); },
    // The person emptied the draft.
    clear: dropSettled,
    holds: (intent) => sends.has(intent),
    canRepeat: (intent) => !keyless && !keylessWords.has(intent) && sends.get(intent)?.lost === true,
  });
}
