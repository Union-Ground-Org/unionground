import { useRef, useState } from "react";
import { useKeptAgain, useKeptForm } from "./keptDrafts.jsx";

/** Short notes typed beside the rows of one list, each sent with a decision
 * about its row. They stay over a menu press as one form (keptDrafts.jsx).
 * `write(id, text)` changes one; `send(id, work)` runs the decision with the
 * note and answers as `work` does: the note then no longer counts as unsaved,
 * also when others are still typed and the page was left, or opened again,
 * before the answer. `again` runs when such a decision ended.
 * @param {string} name @param {{label:()=>string,again:()=>unknown}} options */
export function useKeptNotes(name, { label, again }) {
  const [notes, setNotes] = useState(/** @type {Record<string,string>} */ ({}));
  // The kept words hold this very object, so an answer that comes after the
  // page was left still takes its note out of them.
  const gone = useRef(/** @type {Record<string,string>} */ ({}));
  const left = (/** @type {Record<string,string>} */ typed, /** @type {Record<string,string>} */ sent) => (
    Object.fromEntries(Object.entries(typed).filter(([id, note]) => note.trim() && sent[id] !== note)));
  const nothing = (/** @type {{notes:Record<string,string>,gone:Record<string,string>}} */ value) => !Object.keys(left(value.notes, value.gone)).length;
  const kept = useKeptForm(name, {
    read: () => { const value = { notes, gone: gone.current }; return nothing(value) ? null : value; },
    restore: (value) => { gone.current = value.gone; setNotes(left(value.notes, value.gone)); },
    label, reset: () => { gone.current = {}; setNotes({}); },
  });
  useKeptAgain(name, ({ stored }) => {
    if (stored) setNotes((current) => left(current, gone.current));
    return again();
  });
  return {
    notes,
    saving: kept.saving,
    write: (/** @type {string} */ id, /** @type {string} */ text) => { delete gone.current[id]; setNotes((current) => ({ ...current, [id]: text })); },
    /** @template R @param {string} id @param {(note:string)=>Promise<R>} work @returns {Promise<R>} */
    send: async (id, work) => {
      const note = notes[id] ?? "";
      const sent = gone.current;
      const answer = await kept.save(() => work(note));
      sent[id] = note;
      kept.forget(nothing);
      setNotes((current) => (current[id] === note ? { ...current, [id]: "" } : current));
      return answer;
    },
  };
}
