// What a person had typed when a restricted PIN session asked for the password
// or a passkey. The page still resets for the new session exactly as
// for any other sign-in, and nothing of it stays mounted; only the typed text
// is kept, and only here in this page's memory: never in storage, an address
// or a log.
//
// A form joins by naming its own record (useStepUpText), so text can only go
// back to the form of the record it was typed for. A form that cannot name one
// does not join, and its text is dropped as it always was.
//
// Text is returned once, and only when all of this holds:
// - the sign-in was finished in the step-up prompt of this page;
// - it is the same person, in the same organization.
// A sign-out, another person, another organization, a sign-in from anywhere
// else (the same person's included) and a closed page all drop it.
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { isConfirmedRefusal } from "./outbox.js";
import { isStepUpRequired } from "./sessionRestriction.js";

// { userId, organizationId } of the page on show, or null where nothing is
// kept (signed out, the demo, a shared demo person).
export const TypedTextOwnerContext = createContext(null);

const mounted = new Map();
// For each record, what tells the text of a save or send that is on its way
// (writing), and of one that ended without an answer (unconfirmed), from
// anything else typed for that record.
const writing = new Map();
const unconfirmed = new Map();
// The form each of those unanswered saves was made in.
const madeIn = new WeakMap();
let held = null;
let signingIn = false;
let session = 0;

const add = (map, key, sent) => map.set(key, (map.get(key) ?? new Set()).add(sent));
const carriedBy = (map, key, text) => [...(map.get(key) ?? [])].some((sent) => sent(text));
const forgetSent = (key, sent) => { if (held?.texts.has(key) && sent(held.texts.get(key))) forgetTypedText(key); };

const ownerOf = (owner) => (owner?.userId && owner.organizationId ? [owner.userId, owner.organizationId] : null);
const belongsTo = (owner) => {
  const [userId, organizationId] = ownerOf(owner) ?? [];
  return Boolean(held && userId && held.userId === userId && held.organizationId === organizationId);
};

export function dropTypedText() {
  held = null;
}

export function forgetTypedText(key) {
  held?.texts.delete(key);
}

// Runs the save of a record's typed text. Once it is saved, or its outcome is
// not known, that text is never brought back: it would look unsent and could
// be sent twice. Only a refusal that proves nothing was saved keeps it.
// `sent` answers whether a text is the one this save carries, so newer words
// typed meanwhile are kept, and a form that still shows words whose save ended
// without an answer is not read as unsent until a save succeeds. A form that
// is closed to typing while it saves, and marks an unknown outcome itself,
// leaves it out: then the save carries whatever is held. `refused` names the
// failures a form's own api gives when nothing was saved. `form` is any object
// of the one form on screen, for a record that can be open in two places: a
// save there settles nothing that was sent from the other.
// A save that fails before it starts throws here at once, as it would on its
// own: a press right after it must not meet a control still marked busy.
export function duringTypedTextWrite(key, work, { sent = null, refused = () => false, form = null } = {}) {
  const carries = sent ?? (() => true);
  const started = session;
  const end = () => {
    writing.get(key)?.delete(carries);
    if (!writing.get(key)?.size) writing.delete(key);
  };
  const failed = (error) => {
    end();
    if (!isConfirmedRefusal(error) && !isStepUpRequired(error) && !refused(error)) {
      forgetSent(key, carries);
      if (sent && started === session) { if (form) madeIn.set(sent, form); add(unconfirmed, key, sent); }
    }
    throw error;
  };
  add(writing, key, carries);
  // An earlier version held before this save would outlive it. What the form
  // shows is read again by the next hold.
  forgetTypedText(key);
  let saving;
  try { saving = work(); } catch (error) { failed(error); }
  return Promise.resolve(saving).then((result) => {
    end();
    forgetSent(key, carries);
    if (started === session) for (const earlier of unconfirmed.get(key) ?? []) if ((madeIn.get(earlier) ?? null) === form) unconfirmed.get(key).delete(earlier);
    return result;
  }, failed);
}

// Called just before a refusal or a check replaces the page, while its forms
// are still on screen. Text held earlier for a form no longer on screen stays,
// and so does text whose form reads `undefined`: it has nothing to say.
export function holdTypedText(owner, others = []) {
  const known = ownerOf(owner);
  if (!known) { dropTypedText(); return; }
  const texts = belongsTo(owner) ? held.texts : new Map();
  for (const [key, read] of mounted) {
    let text;
    // swallow-ok: a form that cannot say what is typed loses only its own text; the page is replaced and the session reset either way
    try { text = read(); } catch { text = null; }
    if (text === undefined) continue;
    if (text === null || carriedBy(unconfirmed, key, text)) texts.delete(key);
    else texts.set(key, text);
  }
  for (const [key, text] of others) texts.set(key, text);
  held = texts.size ? { userId: known[0], organizationId: known[1], texts, returning: false } : null;
}

// The step-up prompt runs its sign-in through here: only a session that
// arrives while it runs can carry text over.
export async function duringStepUpSignIn(work) {
  signingIn = true;
  try { return await work(); } finally { signingIn = false; }
}

// The session is about to change, before the page is reset.
export function carryTypedText({ owner, nextUserId, others }) {
  if (signingIn && nextUserId && nextUserId === owner?.userId) {
    holdTypedText(owner, others);
    // A save still on its way has no known outcome.
    for (const [key, sends] of writing) for (const sent of sends) forgetSent(key, sent);
    if (held) held.returning = true;
  } else dropTypedText();
  // The next session starts with no saves of its own.
  session += 1;
  writing.clear();
  unconfirmed.clear();
}

// The page has opened for this person and organization.
export function keepTypedTextOnlyFor(owner) {
  if (held?.returning && ownerOf(owner) && !belongsTo(owner)) dropTypedText();
}

// True while a record's text waits to be taken back, for a page that says so.
export function typedTextWaiting(key, owner) {
  return Boolean(key && held?.returning && belongsTo(owner) && held.texts.has(key));
}

// The restriction was lifted without a sign-in: the page never left for good.
export function withdrawTypedText() {
  if (!held?.returning) dropTypedText();
}

export function takeTypedText(key, owner) {
  if (!held?.returning || !ownerOf(owner)) return undefined;
  if (!belongsTo(owner)) { dropTypedText(); return undefined; }
  const text = held.texts.get(key);
  held.texts.delete(key);
  if (held.texts.size === 0) held = null;
  return text;
}

// `key` names the record; null joins nothing. `read` returns what is typed
// now, null for nothing, or undefined to leave what is held as it is.
// `restore` puts it back into the form that has just opened; a page without it
// takes the text itself (takeTypedText).
export function useStepUpText(key, read, restore = null) {
  const owner = useContext(TypedTextOwnerContext);
  const latest = useRef({ read, restore });
  useLayoutEffect(() => { latest.current = { read, restore }; });
  const userId = owner?.userId ?? null;
  const organizationId = owner?.organizationId ?? null;
  useLayoutEffect(() => {
    if (!key || !userId || !organizationId) return undefined;
    const readNow = () => latest.current.read();
    mounted.set(key, readNow);
    if (latest.current.restore) {
      const text = takeTypedText(key, { userId, organizationId });
      if (text !== undefined) latest.current.restore(text);
    }
    return () => { if (mounted.get(key) === readNow) mounted.delete(key); };
  }, [key, userId, organizationId]);
}
