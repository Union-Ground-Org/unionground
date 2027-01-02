import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHAPTER_SWITCH_IN_PROGRESS } from "./chapterWriteFence.js";
import { isSignInRefusal } from "./rpcErrorText.js";
import { isStepUpRequired } from "./sessionRestriction.js";
import { sharedEditText } from "./i18n/sharedFormEdit.js";
import { SharedEditStop, changedBack, changedFields, checkBeforeSave, confirmKept, enterField, followRead, hasArrived, isRepeated, isServerRefusal, lateOwn, leaveSent, newerFields, sentAfter, sentCopy, sentFor, sentStill, startEdit, storedToName, takeFresh, takeOwn, tellNewer } from "./sharedFormEdit.js";

// One edit form over a stored record several people can change: the
// field-by-field rules of sharedFormEdit.js as a hook. Before each save the
// form reads what is stored and calls `check`, which gives back every field to
// send: what the person changed, and the stored value of everything else, the
// settings the form never shows included. So a save never puts back a setting
// that somebody else has just tightened.

export { SharedEditStop };

export const sharedEditStopText = (lang, error) => (error instanceof SharedEditStop ? sharedEditText(lang, error.reason)
  : error?.message === CHAPTER_SWITCH_IN_PROGRESS ? sharedEditText(lang, "switching") : null);

const beforeSending = new WeakSet();

// The stored record, or a stop: "unchecked" when it cannot be read, "gone" when
// it is no longer there for this person. A refused session keeps its own error,
// so the page still offers the sign-in. `beforeSending` knows those: nothing was
// sent, so they say nothing about a save.
export async function readStored(read) {
  let row;
  try { row = await read(); } catch (cause) {
    if (isSignInRefusal(cause) || isStepUpRequired(cause)) { beforeSending.add(cause); throw cause; }
    throw new SharedEditStop("unchecked");
  }
  if (!row) throw new SharedEditStop("gone");
  return row;
}

const SAME_TEXT = Object.freeze({});

// `plain`: see sameValue in sharedFormEdit.js; keep it stable too. `memory`: the
// page's Map of what it has sent, and `id` the item in it (sentFor); a form for a
// new item has none.
// `read` is the record the page holds, as plain values; keep it stable between
// renders (useMemo) so only a new copy counts as news.
export function useSharedFormEdit(read, { plain = SAME_TEXT, memory = null, id = undefined } = {}) {
  const [edit, setEdit] = useState(() => startEdit(read));
  // How often the person has changed a field, so a form can drop a sentence that
  // spoke of what the fields held before.
  const [entered, setEntered] = useState(0);
  const openRef = useRef(false);
  // The saves of this item that may have no answer. An answer can be lost while
  // the save is stored, or come after the next press, so what they asked for is
  // never called somebody else's change. `ids` names them to the server.
  const local = useRef({ sent: [], ids: [] });
  const kept = memory && id ? sentFor(memory, id) : local.current;
  const form = useRef({}).current;
  const own = (current, now, sent) => takeOwn(current, now, sent, plain, form);
  const forget = (now) => { leaveSent(kept, [], plain, now); kept.ids = []; kept.last = null; };
  const answered = () => { confirmKept(kept, plain); kept.ids = []; kept.last = null; };
  // A layout effect: closed the moment the form leaves the screen, so a stop
  // that lands right then is still told.
  useLayoutEffect(() => { openRef.current = true; return () => { openRef.current = false; }; }, []);
  useEffect(() => {
    const { sent } = kept, late = lateOwn(read, kept, plain);
    if (hasArrived(read, sent, plain)) kept.ids = [];
    leaveSent(kept, sentAfter(read, sent, plain), plain);
    setEdit((current) => followRead(takeOwn(current, read, sent, plain, form), read, late));
  }, [read, plain, kept, form]);
  const changed = changedFields(edit);
  // Before each send: stops once, naming nobody, when the last save got no
  // answer and what it changed is as it was before although the item moved on.
  function stopIfChangedBack(now) {
    const { sent } = kept;
    if (!changedBack(now, sent[sent.length - 1], plain)) return;
    setEdit((current) => takeFresh(own(current, now, sent), now));
    forget(now);
    throw new SharedEditStop("unclear");
  }
  // Remembers what is about to be sent. `repeated`: the form's own last save
  // asked for exactly this and is stored, so nothing is left to send. `attempt`
  // goes with `seen`. `answered`: for a form that stays open after its save.
  function remember(taken, now, values) {
    // Seen to have arrived: no longer one without an answer.
    if (hasArrived(now, kept.sent, plain)) kept.ids = [];
    const repeated = isRepeated(values, now, kept.sent[kept.sent.length - 1], plain);
    const save = globalThis.crypto?.randomUUID?.();
    const attempt = save ? { save, unanswered: kept.ids } : {};
    // A repeat changes nothing, so the save it repeats stays the one to compare with.
    kept.last = repeated ? null : sentCopy(taken, now, values, form);
    if (kept.last) kept.sent = [...kept.sent, kept.last];
    if (save) kept.ids = [...kept.ids, save];
    return { repeated, attempt, answered };
  }
  // The server refused the save: that one is certainly not stored. When it did so
  // because the item had changed since the read just before it, after an earlier
  // save without an answer, that may be the person's own; it is said once,
  // without naming anybody. A refusal of the read before it says nothing about
  // the earlier saves.
  function named(error) {
    if (beforeSending.has(error) || (!error?.refused && !isServerRefusal(error))) return error;
    const earlier = kept.ids.length > 1;
    kept.ids = error.refused ? [] : kept.ids.slice(0, -1);
    kept.sent = kept.sent.filter((copy) => copy !== kept.last).map((copy) => (error.refused ? { ...copy, stamp: undefined } : copy));
    return error.refused && error.reason === "changed" && earlier ? new SharedEditStop("unclear") : error;
  }
  return {
    values: edit.draft,
    entered,
    stored: edit.stored,
    // The same as the clash lines name it (storedToName).
    toName: storedToName(edit),
    // Changed here and by somebody else, in either order: also a field that took
    // their value without a word and was then set to something else here.
    clashes: newerFields({ ...edit, newer: [...edit.newer, ...edit.untold] }),
    // A save stopped after the form was closed is told where the person is now:
    // the form that would show it is gone, and they may think it was saved.
    tellIfClosed(cause, lang, subject, notify) {
      const error = named(cause);
      const text = error instanceof SharedEditStop ? sharedEditText(lang, error.closedReason) : sharedEditStopText(lang, error);
      if (text && !openRef.current) notify(`${subject}: ${text}`, null, { failure: true });
      throw error;
    },
    named,
    // An action that sends the stored values and leaves the fields alone:
    // `outcome` is what it sets, `field` the one that tells when it is so
    // already, `stop` what to say when somebody else has done it.
    act(now, outcome, field, stop) {
      stopIfChangedBack(now);
      const taken = own(edit, now, kept.sent);
      leaveSent(kept, sentStill(now, kept.sent, plain), plain, now);
      if (now[field] === outcome[field] && taken.stored[field] !== now[field]) throw new SharedEditStop(stop);
      return remember(taken, now, { ...now, ...outcome });
    },
    enter(name, value) { setEntered((count) => count + 1); setEdit((current) => enterField(current, name, value)); },
    // For words that outlive the page (keptSharedEdit.js): the changed fields
    // alone, each with the value it was typed over, or null. Brought back over
    // a newer value, a field has its clash line; the others show what is saved.
    typed: () => (changed.length ? {
      values: Object.fromEntries(changed.map((name) => [name, edit.draft[name]])),
      over: Object.fromEntries(changed.filter((name) => !edit.newer.includes(name) && !edit.untold.includes(name)).map((name) => [name, edit.stored[name]])),
      told: { kept: edit.kept, untold: edit.untold },
    } : null),
    // `sent`: values sent from here, which are no one else's change.
    // `seen`: what was stored when they were typed; a field left alone that
    // changed since is told as one that took a newer value. `told`: those of
    // the visit before, so a second menu press does not lose them.
    bringBack: ({ values, over, seen = {}, told = {} }, sent = []) => setEdit((current) => ({
      ...current, draft: { ...current.draft, ...values },
      ...Object.fromEntries(["kept", "untold"].map((list) => [list, [...new Set([...current[list], ...(told[list] ?? []), ...Object.keys(seen).filter((name) => !(name in values) && seen[name] !== current.stored[name])])]])),
      newer: [...new Set([...current.newer, ...Object.keys(values).filter((name) => over[name] !== current.stored[name] && !sent.some((one) => one[name] === current.stored[name]))])],
    })),
    undo: () => setEdit((current) => ({ ...current, draft: current.stored })),
    // `now`: the values just read. `watch` names a field the form does not let
    // the person change; when it moved, `stopFor` may stop the save to say so.
    // `unseen` lists fields the person must have been told about: a save that
    // publishes stops when somebody else changed one of them, whenever that
    // came in, until a stop has said so. A field the person has set since is
    // theirs, and its clash line has told them. `unseenStop` makes the stop from
    // the fields found and the values to send. The clash lines are shown with
    // it, so both are told at once.
    // `outcome`: what this save sets besides the fields, a document's status for one.
    // `lastStop`: a reason of the form's own to stop, from the values and what is
    // stored. Asked here, so a save that is not sent is not remembered as sent.
    check(now, { outcome = {}, lastStop = null, watch = null, stopFor = null, unseen = [], unseenStop = () => new SharedEditStop("unseen", "unseenClosed") } = {}) {
      stopIfChangedBack(now);
      const checked = checkBeforeSave(own(edit, now, kept.sent), now);
      const { untold, draft } = checked.edit;
      const set = changedFields(checked.edit);
      const stop = watch && untold.includes(watch) ? stopFor?.(now[watch]) : null;
      const found = stop ? [watch] : unseen.filter((name) => untold.includes(name) && !set.includes(name));
      const { sent } = kept;
      leaveSent(kept, sentStill(now, sent, plain), plain, now);
      setEdit((current) => tellNewer(takeFresh(own(current, now, sent), now), found));
      if (stop) throw new SharedEditStop(stop);
      if (found.length) throw unseenStop(found, draft);
      if (checked.clashes.length) throw new SharedEditStop("changed");
      const last = lastStop?.({ values: draft, stored: checked.edit.stored });
      if (last) throw new SharedEditStop(last);
      return {
        ...remember(checked.edit, now, { ...draft, ...outcome }),
        values: draft,
        stored: checked.edit.stored,
        changed: set,
        // Every newer value left in place since the form was opened, the ones
        // a stopped save found included. Not one the person has set since: this
        // save replaces it. `watch` has its own sentence.
        kept: checked.edit.kept.filter((name) => name !== watch && !set.includes(name)),
      };
    },
  };
}

// Told after the save: which newer settings of somebody else it left in place.
export function sharedEditKeptText(lang, kept, label) {
  if (!kept.length) return "";
  const fields = new Intl.ListFormat(lang, { type: "conjunction" }).format(kept.map((name) => sharedEditText(lang, "fieldName", { field: label(name) })));
  return sharedEditText(lang, kept.length === 1 ? "keptOne" : "kept", { fields });
}
