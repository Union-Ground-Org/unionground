import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { changedFields, enterField, rememberSent, startEdit } from "../../lib/sharedFormEdit.js";

const NO_WORDS = "";

// A page refresh can match an unanswered field, then move away from it.
// Keep the choice even then. Neither observation tells us who wrote it.
function followRecord(sent, read, pending) {
  const follow = sent.follow(read);
  const field = pending?.current.attempt?.field;
  if (!field) return follow;
  return (edit) => follow({ ...edit, stored: { ...edit.stored, [field]: read[field] } });
}

/**
 * One edit form over a stored record that several people change, by the rules
 * of sharedFormEdit.js, whose choices also survive a menu press on the
 * draft keeper. They come back over what is stored by then: a field
 * left alone shows the stored value, and one somebody else changed meanwhile is
 * a clash, exactly as if the form had stayed open.
 *
 * `read` is the record as the page holds it, plain values from useMemo;
 * `memory` what this page has sent for it (sentFor), which stays with the
 * choices. `lost` stays with them too, as one object: a save still running when the
 * form was left writes to it. `open`: a save got no answer; `arrived`: a later read
 * showed that it is stored. `running`: the fields of a save that waits for its answer,
 * and `seen`: a read showed them stored before it came, which counts once it is lost.
 * `words` is one text that goes with the save and is no field of the record, such as the
 * reason for a change.
 * @param {string} name @param {Record<string,string>} read @param {{sent:any[], lost?:{open:boolean, arrived:boolean, running:string[], seen:boolean}}} memory @param {{label:=>string, pending?:{current:{attempt:any}}}} options */
export function useKeptRecordEdit(name, read, memory, { label, pending }) {
  const [edit, setEdit] = useState(() => startEdit(read));
  const [words, setWords] = useState(NO_WORDS);
  const [sent] = useState(() => { memory.lost ??= { open: false, arrived: false, running: [], seen: false }; return rememberSent(memory); });
  const latest = useRef(edit);
  useLayoutEffect(() => { latest.current = edit; });
  // Asked before the read is followed, which settles what it takes in.
  const noteArrival = useCallback((/** @type {any} */ known, /** @type {Record<string,string>} */ now) => {
    const { lost } = memory;
    if (!lost) return;
    const own = sent.own(known, now);
    const fields = Object.keys(now).filter((field) => own.stored[field] !== known.stored[field]);
    if (fields.some((field) => lost.running.includes(field))) lost.seen = true;
    if (lost.open && fields.some((field) => !lost.running.includes(field))) lost.arrived = true;
  }, [memory, sent]);
  const stored = useRef(read);
  useLayoutEffect(() => { stored.current = read; });
  useEffect(() => { noteArrival(latest.current, read); setEdit(followRecord(sent, read, pending)); }, [read, sent, pending, noteArrival]);
  const kept = useKeptForm(name, {
    read: () => (changedFields(edit).length || words || pending?.current.attempt ? { draft: edit.draft, stored: edit.stored, words, sent: memory.sent, lost: memory.lost, pending: pending?.current } : null),
    restore: (value) => {
      memory.sent = value.sent;
      if (value.lost) memory.lost = value.lost;
      if (pending) pending.current = value.pending;
      setWords(value.words);
      const known = { ...startEdit(value.stored), draft: value.draft };
      noteArrival(known, stored.current);
      setEdit(followRecord(sent, stored.current, pending)(known));
    },
    label,
    reset: () => {
      if (pending) { pending.current = { attempt: null }; sent.clear(); }
      setWords(NO_WORDS);
      setEdit(startEdit(stored.current));
    },
  });
  return {
    edit, setEdit, words, setWords, sent, saving: kept.saving, save: kept.save,
    enter: (/** @type {string} */ field, /** @type {string} */ value) => setEdit((current) => enterField(current, field, value)),
    /** The very choices and words of this save are stored: newer ones stay. */
    forget: (/** @type {Record<string,string>} */ draft, given = NO_WORDS) => kept.forget((value) => value.words === given && Object.keys(draft).every((field) => value.draft[field] === draft[field])),
  };
}
