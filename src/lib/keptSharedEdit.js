import { useLayoutEffect, useMemo, useRef } from "react";
import { useKeptForm } from "./keptDrafts.jsx";

// Keeps the words of a form on useSharedFormEdit over a menu press: only the
// fields the person changed, so everything else shows what is saved when they
// are back, and a field somebody else changed too has its clash line. Returns
// what useKeptForm returns, and `send(work, stored)` as useKeptFields does.
// `label` gets the values the form shows.
// `fresh`: a new record, which nobody else can have changed: only its own
// defaults, such as the present minute, differ from the visit before.
// `removed`: the field that says the record is there, once it is not: the form
// comes back as it was left, who receives it included, and only that is news.
/** @param {string|null} name @param {ReturnType<typeof import("./useSharedFormEdit.js").useSharedFormEdit>} edit @param {(values:Record<string,any>)=>string} label @param {{fresh?:boolean,removed?:string|null}} [options] */
export function useKeptSharedEdit(name, edit, label, { fresh = false, removed = null } = {}) {
  const gone = useRef(/** @type {Record<string,any>[]} */ ([])); // values sent from here
  const back = (typed) => {
    if (fresh) return { values: typed.values, over: edit.stored };
    if (!removed || !typed.seen[removed]) return typed;
    const { [removed]: was, ...left } = typed.seen;
    return { ...typed, values: { ...left, ...typed.values }, over: edit.stored, seen: { [removed]: was } };
  };
  const kept = useKeptForm(name, {
    read: () => { const typed = edit.typed(); return typed && { ...typed, seen: edit.stored, sent: gone.current }; },
    restore: ({ sent, ...typed }) => { gone.current = sent; edit.bringBack(back(typed), sent); }, reset: edit.undo,
    label: ({ values }) => label({ ...edit.stored, ...values }),
  });
  const latest = useRef(edit.typed);
  useLayoutEffect(() => { latest.current = edit.typed; });
  return useMemo(() => ({
    ...kept,
    /** @template R @param {()=>Promise<R>} work @param {(answer:R)=>boolean} [stored] @returns {Promise<R>} */
    send: (work, stored = () => true) => {
      const now = latest.current();
      // A field that was stored already while this was sent is no longer among
      // the changed ones, so what is left only has to be part of what was sent.
      const sent = (typed) => Object.entries(typed.values).every(([field, value]) => JSON.stringify(value) === JSON.stringify(now?.values[field]));
      if (now) gone.current = [...gone.current, now.values];
      const answer = kept.save(work);
      Promise.resolve(answer).then((value) => { if (stored(value)) kept.forget(sent); }, () => {});
      return answer;
    },
  }), [kept]);
}
