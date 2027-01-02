import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeptForm } from "./keptDrafts.jsx";
import { useLang } from "./LanguageContext.jsx";

// A save may outlive its form: a person can leave the page before the answer
// comes. The kept words (keptDrafts.jsx) then carry the save with them, and the
// form that shows them again waits for the same answer. So words that were
// saved are not shown as unsent, and none are sent twice.
//
// Why this stands beside the keeper's own `save`: `save` tells the
// form that comes back only that a save still runs, which is enough where the
// page reads what was saved again. A form that sends its words away (a case, a
// report, a request) also needs the answer itself: to empty, to say why it was
// refused, or to go on with the record that was made. Use one of the two per
// form. Writes through App's fencedChapterWrite need `save` and `switchWaits`,
// because the chapter switch waits for those and not for a send here.

/** A save whose outcome never rejects, with the answer kept on it.
 * @template T
 * @param {Promise<T>} outcome
 * @returns {{answer:T|null,ended:Promise<T>}} */
export function keptSave(outcome) {
  const save = { answer: /** @type {T|null} */ (null), ended: outcome };
  save.ended = outcome.then((answer) => { save.answer = answer; return answer; });
  return save;
}

/** The keeper for a form that sends its words once.
 * `read`, `restore`, `label` and `reset` are useKeptForm's. `same(a, b)` says
 * whether two values are the same words. `ended({saved, error, result}, value)`
 * runs in the form on screen when the save has its answer, and again when a
 * refused save's words come back: it empties the form if it still holds
 * `value`, or says what went wrong. `elsewhere` is true when an earlier visit
 * to the page sent it, so this page has not read the result yet.
 * `ended` may never run, or only on a later visit, so a notice the person must
 * get belongs in the write itself.
 * Returns `waiting`, true while an answer is out; `onItsWay()`, true while the
 * words in the form are the ones being sent, so closing loses nothing; and
 * `send(value, write)`, which answers null, and sends nothing, while one is out.
 * With `again` it sends anyway and follows the new one: only for a write that
 * the server merges with the first.
 * @template T
 * @param {string|null} name
 * @param {{read:()=>T|null,restore:(value:T)=>void,label:(value:T)=>string,reset:()=>void,same:(a:T,b:T)=>boolean,ended:(answer:{saved:boolean,error?:any,result?:any},value:T,elsewhere:boolean)=>void}} form */
export function useKeptSend(name, form) {
  const { t } = useLang();
  const [waiting, setWaiting] = useState(false);
  const latest = useRef(form);
  const last = useRef(/** @type {any} */ (null));
  const mounted = useRef(false);
  // Words whose answer this form has already shown: the visit that sent them has
  // nothing left to empty here, or it would wipe the answer with them.
  const shown = useRef(/** @type {{value:any}|null} */ (null));
  const answered = (value) => Boolean(shown.current) && form.same(shown.current.value, value);
  useLayoutEffect(() => {
    latest.current = form;
    if (!shown.current) return;
    const now = form.read();
    if (now === null || now === undefined || !answered(now)) shown.current = null;
  });
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const follow = useCallback((save, elsewhere) => {
    last.current = save;
    if (!save.answer) setWaiting(true);
    void save.ended.then((answer) => {
      if (!mounted.current || last.current !== save) return;
      if (answer.saved) { last.current = null; shown.current = { value: save.value }; }
      setWaiting(false);
      latest.current.ended(answer, save.value, elsewhere);
    });
  }, []);
  const onItsWay = useCallback(() => {
    if (!last.current || last.current.answer) return false;
    const value = latest.current.read();
    return value !== null && value !== undefined && latest.current.same(last.current.value, value);
  }, []);
  const { forget } = useKeptForm(name, {
    read: () => {
      const value = form.read();
      if (value === null || value === undefined || answered(value)) return null;
      return { value, save: last.current && form.same(last.current.value, value) ? last.current : null };
    },
    restore: ({ value, save }) => {
      if (save?.answer?.saved) return;
      form.restore(value);
      if (save) follow(save, true);
    },
    // Words left behind get their plain name: their send may end meanwhile.
    label: ({ value }) => (mounted.current && onItsWay() ? t("leave.beingSent", { what: form.label(value) }) : form.label(value)),
    canDiscard: () => !last.current || Boolean(last.current.answer),
    reset: () => { last.current = null; setWaiting(false); form.reset(); },
  });
  const send = useCallback((value, write, { again = false } = {}) => {
    if (!again && last.current && !last.current.answer) return null;
    const save = Object.assign(keptSave((async () => {
      try { return { saved: true, result: await write() }; } catch (error) { return { saved: false, error }; }
    })()), { value });
    follow(save, false);
    // Saved after the person left: nothing to bring back. One step later than
    // the form on screen, which empties itself and says so.
    void save.ended.then(async (answer) => { await null; if (answer.saved) forget((kept) => latest.current.same(kept.value, value)); });
    return save.ended;
  }, [follow, forget]);
  return useMemo(() => ({ waiting, onItsWay, send }), [waiting, onItsWay, send]);
}
