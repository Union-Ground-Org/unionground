// An unsent reply in Messages outlives its reader. The device-parity
// store drops a key when its last subscriber unmounts, and a two-person reader
// kept its draft in component state, so leaving a conversation (another
// conversation, or a notice that lands on a Messages filter) emptied the
// composer. This store holds the text for the page's lifetime, keyed by the
// member and the conversation, whatever is mounted. A non-empty draft is
// never dropped to save space; it leaves when it is emptied or sent, or when
// another member signs in on the page.
//
// Every change of text takes a new revision, and the revision survives an
// empty draft. A send works on the revision it captured: it clears, or
// restores failed text, only while that revision is current (compare and
// set), and a two-person send in flight is recorded per key and revision so a
// reopened reader cannot start a second send of the same draft. A send's
// operation keys and its failure message also live here, so a retry from a
// reopened reader reuses the operation ID of an unconfirmed send and shows
// its message. Changes made here are published to the mounted readers of
// that key; nothing writes through an unmounted reader. A new session
// (sign-in, sign-out, another account) clears everything.

import { createOperationKeys } from "./operationKey.js";

const drafts = new Map();
const revisions = new Map();
const pendingSends = new Map();
const sendOperations = new Map();
const sendFailures = new Map();
// For each conversation, the words of sends that may have arrived. Kept by the
// words: a failed reply is put back under a new revision, and a later refusal
// says nothing about the send before it.
const unconfirmedSends = new Map();
const listeners = new Map();
let lastRevision = 0;

export function messageDraftKey(memberId, kind, conversationId) {
  return JSON.stringify([memberId || "", kind, conversationId || ""]);
}

export function readMessageDraft(key) {
  return drafts.get(key) ?? "";
}

export function messageDraftRevision(key) {
  return revisions.get(key) ?? 0;
}

// Record the text a reader now shows. Unchanged text keeps its revision, so a
// reader reopening onto its own draft does not look like an edit.
export function writeMessageDraft(key, text) {
  const value = typeof text === "string" ? text : "";
  if (readMessageDraft(key) === value) return messageDraftRevision(key);
  lastRevision += 1;
  revisions.set(key, lastRevision);
  if (value === "") drafts.delete(key);
  else drafts.set(key, value);
  return lastRevision;
}

function publish(key) {
  for (const listener of [...(listeners.get(key) ?? [])]) listener();
}

// A mounted reader hears store-level changes to its key (a clear or restore
// that a send made after its reader had closed, and pending-send changes).
export function subscribeMessageDraft(key, listener) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(listener);
  return () => {
    const set = listeners.get(key);
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(key);
  };
}

// Clear the draft only if it is still the revision a send captured.
export function clearMessageDraftRevision(key, revision) {
  if (!revision || messageDraftRevision(key) !== revision) return false;
  writeMessageDraft(key, "");
  publish(key);
  return true;
}

// Put failed text back only if nothing changed since the send emptied it.
export function restoreMessageDraftRevision(key, revision, text) {
  if (!revision || messageDraftRevision(key) !== revision) return false;
  writeMessageDraft(key, text);
  publish(key);
  return true;
}

// One send per draft revision: returns the revision it carries, or 0 when
// that revision is already in flight (or there is no draft).
export function beginMessageDraftSend(key) {
  const revision = messageDraftRevision(key);
  if (!revision || !readMessageDraft(key) || pendingSends.get(key) === revision) return 0;
  pendingSends.set(key, revision);
  sendFailures.delete(key);
  publish(key);
  return revision;
}

// The operation keys a conversation's sends use, kept across reader mounts so
// an unconfirmed send is retried under its original operation ID.
export function messageDraftOperations(key, create) {
  if (!sendOperations.has(key)) sendOperations.set(key, create());
  return sendOperations.get(key);
}

// The Messages task conversation's send keys
// belong to one composed draft, not to the member, task and words. Each draft
// gets its own id, kept in its open dialog; discarding the draft (emptying it,
// or closing the dialog) or a confirmed send retires its keys, so the same
// words typed into a new draft are a new message with a new key. Inside one
// draft an unchanged retry keeps its key, with no expiry, until the server
// answers. The Work task dialog decides its keys per operation instead, in
// decideTaskMessage below.
let lastDraftId = 0;

export function newMessageDraftId() {
  lastDraftId += 1;
  return `draft-${lastDraftId}`;
}

export function taskMessageDraftKey(memberId, taskId, draftId) {
  return messageDraftKey(memberId, "task", `${taskId || ""}#${draftId || ""}`);
}

export function taskMessageSendKeys(key) {
  return messageDraftOperations(key, () => createOperationKeys(undefined, { maxAgeMs: Infinity }));
}

// Retire a draft's keys. With the keys a send captured, only while they are
// still the draft's keys, so a send that ends after a new session began never
// retires that session's keys.
export function retireMessageDraftOperations(key, operations) {
  if (operations && sendOperations.get(key) !== operations) return;
  sendOperations.delete(key);
}

// The Work task dialog's private message composer is shared by every
// dialog showing the task. decideTaskMessage is the one place that decides
// what a person's typing, a Send, and each answer do to it; it is pure, so a
// test can walk every interleaving of those events.
//
// state = { text, composer, drafts }
// text the composer's exact text (shared)
// composer { draftId, assoc, shownKey } (shared)
// draftId the composition the text belongs to ("" when there is none)
// assoc { key, body }: the operation the text is a send of, kept while
// the trimmed body is unchanged (a whitespace edit keeps it, a
// substantive edit ends it), so a resend honours the original
// delivery
// shownKey the key of the send whose exact text is on show; any edit
// resets it
// drafts { [draftId]: { ops: Map(body → key), confirmed: [key], unresolved, held: [key], ended } }
// unresolved counts pending sends; held lists the keys of offers
// dialogs hold; ended: false, "person" (emptied or closed) or
// "answer" (a receipt emptied it)
// (a Map, because a body is text a person typed: "constructor"
// or "__proto__" must be a body like any other)
//
// Rules:
// - Typing into an empty composer starts a new composition; emptying it, or
// closing its last dialog, ends the composition.
// - A Send uses the associated key; otherwise the composition's unconfirmed
// key for that body (an edit changed back after a lost answer); otherwise
// a new key.
// - A receipt marks its key confirmed and empties the composer only while
// it shows exactly the text of a send under that key; emptying ends the
// composition, so text typed next is a new composition with new keys.
// - A failure for a key already confirmed is ignored; otherwise its dialog
// shows the error. When the composer no longer shows that send, and the
// person has not discarded its composition, the dialog (if still open)
// also holds it as a retry offer: "Send again" resends it under the same
// key, "Discard" lets it go. A retried offer that fails again stays held.
// - No receipt (the session that sent it has ended) changes nothing.
// - A composition's record goes once it has ended, none of its sends is
// pending and no dialog holds an offer from it (a receipt for a key drops
// every offer for that key). A composer whose record is gone (a new session cleared the
// store) starts afresh.
export const EMPTY_TASK_COMPOSER = Object.freeze({ draftId: "", assoc: null, shownKey: "" });

export function decideTaskMessage(state, event) {
  if (event.type === "noReceipt") return { state, effects: {} };
  const drafts = { ...(state.drafts || {}) };
  const effects = {};
  let text = state.text || "";
  let composer = state.composer || EMPTY_TASK_COMPOSER;
  if (composer.draftId && !Object.hasOwn(drafts, composer.draftId)) composer = EMPTY_TASK_COMPOSER;
  const edit = (id) => {
    const draft = Object.hasOwn(drafts, id) ? drafts[id] : { ops: new Map(), confirmed: [], unresolved: 0, held: [], ended: false };
    drafts[id] = { ...draft, ops: new Map(draft.ops), confirmed: [...draft.confirmed], held: [...draft.held] };
    return drafts[id];
  };
  const release = (draft, key) => { const at = draft.held.indexOf(key); if (at >= 0) draft.held.splice(at, 1); };
  const endComposition = (by) => { if (composer.draftId) edit(composer.draftId).ended = by; composer = EMPTY_TASK_COMPOSER; };
  if (event.type === "type") {
    const trimmed = event.text.trim();
    text = event.text;
    if (!trimmed) endComposition("person");
    else {
      const draftId = composer.draftId || event.newDraftId;
      edit(draftId);
      composer = { draftId, assoc: composer.assoc?.body === trimmed ? composer.assoc : null, shownKey: "" };
    }
  } else if (event.type === "restore") {
    // Text kept over a menu press comes back with the key of a send that was
    // never answered, so sending it again is not a second message.
    text = event.text;
    const assoc = event.assoc?.body === text.trim() ? event.assoc : null;
    const draft = edit(event.newDraftId);
    if (assoc) draft.ops.set(assoc.body, assoc.key);
    composer = { draftId: event.newDraftId, assoc, shownKey: "" };
  } else if (event.type === "close") {
    text = "";
    endComposition("person");
  } else if (event.type === "send") {
    const trimmed = text.trim();
    if (trimmed) {
      const draftId = composer.draftId || event.newDraftId;
      const draft = edit(draftId);
      const held = draft.ops.get(trimmed);
      const key = composer.assoc?.body === trimmed ? composer.assoc.key
        : held && !draft.confirmed.includes(held) ? held : event.newKey;
      draft.ops.set(trimmed, key);
      draft.unresolved += 1;
      composer = { draftId, assoc: { key, body: trimmed }, shownKey: key };
      effects.send = { key, body: trimmed, draftId };
    }
  } else if (event.type === "retry") {
    // A held offer, resent under its own key: it is pending again.
    if (Object.hasOwn(drafts, event.draftId)) {
      const draft = edit(event.draftId);
      release(draft, event.key);
      draft.unresolved += 1;
    }
    effects.send = { key: event.key, body: event.body, draftId: event.draftId };
  } else if (event.type === "discard") {
    if (Object.hasOwn(drafts, event.draftId)) release(edit(event.draftId), event.key);
  } else if (event.type === "receipt" || event.type === "failure") {
    const draft = Object.hasOwn(drafts, event.draftId) ? edit(event.draftId) : null;
    const alreadyConfirmed = Boolean(draft?.confirmed.includes(event.key));
    if (draft) draft.unresolved = Math.max(0, draft.unresolved - 1);
    if (event.type === "receipt") {
      if (draft) draft.held = draft.held.filter((key) => key !== event.key);
      if (draft && !alreadyConfirmed) draft.confirmed.push(event.key);
      effects.confirmed = event.key;
      if (composer.shownKey === event.key) {
        text = "";
        endComposition("answer");
        effects.cleared = true;
      }
    } else {
      effects.showError = !alreadyConfirmed;
      const hold = Boolean(draft) && !alreadyConfirmed && event.canHold === true && composer.shownKey !== event.key
        && (event.retried === true || draft.ended !== "person");
      if (hold) {
        // A dialog holds one offer per key: a second failure of a key it
        // already holds is not counted again.
        if (event.alreadyHeld !== true) draft.held.push(event.key);
        effects.offer = { key: event.key, body: event.body, draftId: event.draftId };
      }
    }
  }
  for (const id of Object.keys(drafts)) if (drafts[id].ended && drafts[id].unresolved === 0 && drafts[id].held.length === 0) delete drafts[id];
  return { state: { text, composer, drafts }, effects };
}

// One dialog's held offers (one per unconfirmed submission, by
// key), read and changed synchronously. A receipt, or the dialog closing, in
// the same React batch as the failure that added an offer must see it; React
// state only mirrors this list for display.
export function createTaskMessageOffers(initial = []) {
  let offers = [...initial];
  return {
    list: () => offers,
    hold(offer) { offers = [...offers.filter((held) => held.key !== offer.key), offer]; return offers; },
    drop(key) { offers = offers.filter((held) => held.key !== key); return offers; },
    takeAll() { const all = offers; offers = []; return all; },
  };
}

// A held offer's preview: the message as it renders (a run of whitespace
// shows as one space), cut on whole characters (grapheme boundaries, so an
// emoji or an accented letter is never split) within 120 code points; the
// retry still sends the full body.
export const TASK_MESSAGE_OFFER_PREVIEW = 120;
const graphemeSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const graphemesOf = (text) => (graphemeSegmenter ? Array.from(graphemeSegmenter.segment(text), (part) => part.segment) : Array.from(text));
const codePoints = (text) => Array.from(text).length;
const asRendered = (text) => (text || "").replace(/\s+/g, " ");
// The longest run of whole graphemes, from the start, within a code-point
// budget.
function takeGraphemes(graphemes, budget) {
  let text = "";
  let used = 0;
  for (const grapheme of graphemes) {
    const size = codePoints(grapheme);
    if (used + size > budget) break;
    text += grapheme;
    used += size;
  }
  return text;
}

export function taskMessageOfferPreview(body) {
  const shown = asRendered(body);
  return codePoints(shown) > TASK_MESSAGE_OFFER_PREVIEW
    ? `${takeGraphemes(graphemesOf(shown), TASK_MESSAGE_OFFER_PREVIEW - 1).trimEnd()}…`
    : shown;
}

// One dialog's previews: each is what the line and
// both buttons' names render, distinct from the others and within 120 code
// points. Long messages whose previews would match show their opening and
// then the stretch where they first differ. Whatever still matches is
// numbered, and a number never takes a label another offer already shows
// (a short message is shown exactly, so it keeps its own text).
export function taskMessageOfferPreviews(bodies) {
  const graphemes = bodies.map((body) => graphemesOf(asRendered(body)));
  const exact = bodies.map((body) => codePoints(asRendered(body)) <= TASK_MESSAGE_OFFER_PREVIEW);
  const candidates = bodies.map((body) => taskMessageOfferPreview(body));
  const firstDifference = (a, b) => { let at = 0; while (at < a.length && at < b.length && a[at] === b[at]) at += 1; return at; };
  const groups = new Map();
  candidates.forEach((candidate, index) => groups.set(candidate, [...(groups.get(candidate) || []), index]));
  for (const group of groups.values()) {
    const long = group.filter((index) => !exact[index]);
    if (group.length < 2 || long.length === 0) continue;
    for (const index of long) {
      const chars = graphemes[index];
      const differs = Math.max(...group.filter((other) => other !== index).map((other) => firstDifference(chars, graphemes[other])));
      const head = takeGraphemes(chars, 40).trimEnd();
      const startAt = Math.max(graphemesOf(head).length, differs - 8);
      const rest = chars.slice(startAt);
      const window = takeGraphemes(rest, 70);
      candidates[index] = `${head}…${window}${window.length < rest.join("").length ? "…" : ""}`;
    }
  }
  // Labels shown exactly once are reserved first, short ones before long, so
  // a number is only ever added to a label that would otherwise repeat.
  const labels = new Array(bodies.length);
  const used = new Set();
  const counts = new Map();
  for (const candidate of candidates) counts.set(candidate, (counts.get(candidate) || 0) + 1);
  const order = bodies.map((_, index) => index).sort((a, b) => Number(exact[b]) - Number(exact[a]) || a - b);
  for (const index of order) {
    if (counts.get(candidates[index]) === 1 && !used.has(candidates[index])) { labels[index] = candidates[index]; used.add(candidates[index]); }
  }
  for (const index of order) {
    if (labels[index] !== undefined) continue;
    let label = candidates[index];
    for (let number = 2; used.has(label); number += 1) {
      const suffix = ` (${number})`;
      const room = TASK_MESSAGE_OFFER_PREVIEW - codePoints(suffix);
      const base = codePoints(candidates[index]) > room ? `${takeGraphemes(graphemesOf(candidates[index]), room - 1).trimEnd()}…` : candidates[index];
      label = `${base}${suffix}`;
    }
    labels[index] = label;
    used.add(label);
  }
  return labels;
}

// The compositions of each member's Work task composer on this page, keyed by
// messageDraftKey(member, "task-composer", task). A new session clears them.
const taskComposerDrafts = new Map();
const taskComposerConfirmations = new Map();

export function taskComposerKey(memberId, taskId) {
  return messageDraftKey(memberId, "task-composer", taskId);
}

export function readTaskComposerDrafts(key) {
  return taskComposerDrafts.get(key) || {};
}

// Store a step's drafts; a confirmation is told to the task's dialogs, so each
// can drop an error it shows for that key.
export function writeTaskComposerDrafts(key, drafts, confirmedKey = null) {
  if (Object.keys(drafts).length) taskComposerDrafts.set(key, drafts);
  else taskComposerDrafts.delete(key);
  if (confirmedKey) {
    taskComposerConfirmations.set(key, confirmedKey);
    publish(key);
  }
}

export function lastTaskComposerConfirmation(key) {
  return taskComposerConfirmations.get(key) || "";
}

// Live Work task compositions on this page, for tests.
export function liveTaskMessageDrafts() {
  let count = 0;
  for (const drafts of taskComposerDrafts.values()) count += Object.keys(drafts).length;
  return count;
}

// A send's failure message, shown by whichever reader is open while the draft
// is still the revision that send carried. A send whose revision is no longer
// the draft's (an earlier session's late answer, after a new sign-in as the
// same person) stores and publishes nothing, so it never replaces the current
// draft's own failure.
export function recordMessageDraftSendFailure(key, revision, messageKey) {
  if (!revision || !messageKey || revision !== messageDraftRevision(key)) return;
  sendFailures.set(key, { revision, messageKey });
  publish(key);
}

export function messageDraftSendFailure(key) {
  const failure = sendFailures.get(key);
  return failure && failure.revision === messageDraftRevision(key) ? failure.messageKey : "";
}

export function endMessageDraftSend(key, revision) {
  if (pendingSends.get(key) !== revision) return;
  pendingSends.delete(key);
  publish(key);
}

// True while the draft on show is the one a send is carrying.
export function messageDraftSendPending(key) {
  const revision = pendingSends.get(key);
  return Boolean(revision) && revision === messageDraftRevision(key);
}

// True while any send of this conversation is on its way, also one whose words
// were changed since, by a reader that has closed.
export function messageDraftSendOnItsWay(key) {
  return pendingSends.has(key);
}

// A different member on the same page never reads another member's drafts.
export function forgetOtherMembersDrafts(memberId) {
  const keep = (key) => JSON.parse(key)[0] === (memberId || "");
  for (const map of [drafts, revisions, pendingSends, sendOperations, sendFailures, unconfirmedSends, taskComposerDrafts, taskComposerConfirmations]) {
    for (const key of [...map.keys()]) if (!keep(key)) map.delete(key);
  }
}

export function markMessageDraftSendUnconfirmed(key, text, session) {
  if (session !== sessionGeneration) return;
  unconfirmedSends.set(key, (unconfirmedSends.get(key) ?? new Set()).add(text.trim()));
}

// The conversation answered for these words: typed again, they are a new reply.
export function confirmMessageDraftSend(key, text) {
  unconfirmedSends.get(key)?.delete(text.trim());
}

// Unsent replies for a step-up to carry (stepUpText.js), whichever
// conversation is open. A reply being sent, or whose send may have arrived,
// is dropped with the session as before: its operation key goes with the
// session, so sending it again would deliver it twice. Changing the words
// makes it a new, unsent reply.
export const stepUpMessageKey = (key) => `message:${key}`;
export function unsentMessageDrafts() {
  return [...[...drafts].filter(([key]) => !messageDraftSendPending(key)), ...[...unsentDraftSources].flatMap((source) => source())]
    .filter(([key, text]) => !unconfirmedSends.get(key)?.has(text.trim()))
    .map(([key, text]) => [stepUpMessageKey(key), text]);
}

// A Messages store outside this module gives its drafts that are not being
// sent, as [key, text], under keys made by messageDraftKey.
const unsentDraftSources = new Set();
export function addUnsentDraftSource(source) {
  unsentDraftSources.add(source);
}

// A new session (sign-in, sign-out, an account switch anywhere in the app)
// starts with no drafts: a later login, even as the same member, never sees
// the departing session's unsent replies. The one exception is a sign-in the
// member finishes in the step-up prompt (stepUpText.js), which brings back the
// words only: never a send, its operation key or its failure.
export function endMessageDraftSession() {
  sessionGeneration += 1;
  for (const map of [drafts, revisions, pendingSends, sendOperations, sendFailures, unconfirmedSends, taskComposerDrafts, taskComposerConfirmations]) map.clear();
  for (const key of [...listeners.keys()]) publish(key);
  for (const handler of [...sessionEndHandlers]) handler();
}

// Counts ended sessions, so work that settles after one (a
// cancelled message's Put back waiting on its re-read, in Messages or on the
// steward desk) can tell it belongs to the past and apply nothing.
let sessionGeneration = 0;
export function messageDraftSession() {
  return sessionGeneration;
}

// Other Messages stores that live outside this module (the first
// message to a steward or an officer, its keys and pending starts) end with
// the same session. A module registers once when it loads.
const sessionEndHandlers = new Set();
export function onMessageDraftSessionEnd(handler) {
  sessionEndHandlers.add(handler);
  return () => sessionEndHandlers.delete(handler);
}
