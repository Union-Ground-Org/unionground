import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { clashesOf, layOver, refreshed, stillTaken } from "./keptOver.js";
import { useLang } from "./LanguageContext.jsx";
import { useLeaveQuestion } from "./leaveQuestion.jsx";
import { SharedEditStop } from "./useSharedFormEdit.js";
import { createDraftSends } from "../features/messaging/draftSends.js";

// Text typed into a form and not saved yet. A menu press keeps it and brings
// it back; a change of hat, chapter or person and a Sign out ask first and
// then drop it. It lives only here, in the page's memory: never in storage, an
// address, a log or an error report.
//
// One keeper belongs to one signed-in scope (person, session, organization,
// chapter and hat). App makes a new, empty one when any of them changes, so a
// form names only its own record: "case:<id>:note", "events.form".
//
// Before you put another form on it:
// - One name, one form. Of two forms with one name only the last one drawn is
//   watched. A form about a record has the record's id in its name.
// - The value must survive JSON: words are compared that way. One that cannot
//   (a cycle, a BigInt) is dropped without a question, and every File looks the
//   same, so put its name, size and lastModified beside it.
// - `read` answers null for a form nobody touched, generated values included,
//   or the person is asked about nothing. Local state inside a child is kept
//   only when `read` returns it.
// - The value holds what the person typed. Anything else in it (an open draft,
//   an attachment) that changes after the save makes saved words look unsaved.
// - An edit of a stored record goes on useKeptEdit or a hook built like it: it
//   brings back only what the person changed, so a field left alone never puts
//   an older value back. Where both changed one field the form says so
//   (KeptClashes), also when it was the same person on a phone. A form on
//   useKeptForm names what its words were written over (`over`) and says so in
//   `changed`, or the next save silently replaces the newer text.
// - `saved(sent)` needs the very object that was in the form, not a copy.
// - A request key belongs to the words it was sent with: keep both, and take a
//   new key once the words differ. After a lost answer many functions answer
//   the old key with what they stored first, so changed words look saved and
//   are lost. A hold ("Check again") set by the answer does not come back by
//   itself, and is never set when the person left before the answer. Money is
//   the exception (DuesView): its key stays and the server refuses other
//   details under it, or both amounts could be recorded.
// - The function given to `forget` is asked more than once: it only answers.
// - A record that was deleted or archived: `gone()`, never `forget`, which
//   only speaks of the last save, also when that one was refused.
// - Save through `save`, or a form that comes back while its save still runs
//   can be saved again. `switchWaits` only for a write that goes through App's
//   fencedChapterWrite: for any other, the chapter changes first.

/** @typedef {{key: string, values: Record<string, string>}} SaveReceipt */

let made = 0;
let leaves = 0;
function createKeeper() {
  // The keys of each form's saves. They can hold the whole text, so they
  // live as long as the words they belong to: same session, chapter and hat.
  const formSends = new Map();
  // Saves without an answer, by form. They outlive the words: a form is not kept
  // while it is empty, but what it sent may be stored all the same.
  const formDoubts = new Map();
  const kept = new Map(); // forms no longer on screen: name -> { value, label, at }, `at` higher for the one left later
  const saves = new Map(); // saves under way: name -> { name, by, words, waits, settled }
  let skipped = []; // saves skipped by unsentLabels for the chapter switch now starting
  let askedWords = new Map(); // form words already named by unsentLabels for this chapter switch
  let askNew = null; // leave-question dialog wired by KeptDraftsProvider
  const watching = new Set(); // told when a save starts or ends
  const tell = () => watching.forEach((told) => told());
  // Told how a save ended whose form was left before the answer came: the page
  // that was left shows its line, and its new list, to nobody.
  const listening = new Set();
  const gone = new Set(); // names whose record is gone and whose words were shown: no question names them again
  const report = (end) => listening.forEach((told) => told(end));
  const shown = new Map(); // forms on screen: name -> { read, reset, dropped }
  // Only forms that came back on this page belong to the discard offer.
  const restored = new Set();
  const retire = (form) => { if (restored.delete(form) && !restored.size) tell(); };
  const look = (form) => {
    try {
      const item = form.read();
      return item && JSON.stringify(item.value) !== form.dropped ? item : null;
    } catch { return null; } // swallow-ok: a form that cannot say what is typed loses only its own draft.
  };
  const wordsOf = (form) => { try { return JSON.stringify(form?.read()?.value); } catch { return undefined; } }; // swallow-ok: words that cannot be compared never stop the save itself.
  const all = () => [...new Set([...kept.keys(), ...shown.keys()])].flatMap((name) => {
    const item = shown.has(name) ? look(shown.get(name)) : kept.get(name);
    return item ? [{ name, ...item }] : [];
  });
  const asked = () => all().filter((item) => !gone.has(item.name));
  return {
    id: ++made,
    sendsOf(name) {
      if (!formSends.has(name)) formSends.set(name, createDraftSends());
      return formSends.get(name);
    },
    doubtsOf(name) {
      if (!formDoubts.has(name)) formDoubts.set(name, { current: null });
      return formDoubts.get(name);
    },
    peek: (name) => kept.get(name)?.value,
    over: (name) => kept.get(name)?.over,
    waiting: (start) => [...kept.keys()].filter((name) => name.startsWith(start)),
    // For a page being drawn. The one it replaces in the same step hands its
    // words over only afterwards, and a copy kept earlier is older than its form.
    onArrival: (name) => (shown.has(name) ? look(shown.get(name)) : kept.get(name))?.value,
    namesOnArrival: (start) => all().map((item) => item.name).filter((name) => name.startsWith(start)),
    // One on screen is newer than any that was left.
    newestOnArrival: (starts) => all().filter(({ name }) => starts.some((start) => name.startsWith(start)))
      .sort((one, other) => (other.at ?? Number.MAX_SAFE_INTEGER) - (one.at ?? Number.MAX_SAFE_INTEGER)).map((item) => item.name),
    hasRestored: () => restored.size > 0,
    dismissRestored() { restored.clear(); tell(); },
    discardRestored(afterDiscard) {
      const entries = [...shown].flatMap(([name, form]) => {
        const item = restored.has(form) && form.canDiscard() && look(form);
        return item ? [{ name, form, label: item.label, words: JSON.stringify(item.value) }] : [];
      });
      if (!entries.length) { this.dismissRestored(); return; }
      askNew?.(entries.map(({ label }) => label), () => {
        for (const { name, form, words } of entries) {
          // A save, a replacement form or new typing can outlive the dialog.
          if (!restored.has(form) || shown.get(name) !== form || !form.canDiscard() || wordsOf(form) !== words) continue;
          this.drop((other) => other === name);
          form.discard();
        }
        afterDiscard?.();
      });
    },
    show(name, form) {
      gone.delete(name);
      shown.set(name, form);
      if (kept.has(name) && !saves.has(name) && form.canDiscard()) {
        restored.add(form);
        if (restored.size === 1) tell();
      }
      return () => {
        retire(form);
        form.left = true;
        const item = look(form);
        if (shown.get(name) === form) shown.delete(name);
        if (item) kept.set(name, { ...item, at: ++leaves }); else kept.delete(name);
      };
    },
    // Saved, or thrown away on purpose. A save that ends after the person left
    // the form and came back also empties the form that shows the kept text.
    // `saved` tells the saved text from newer words typed while it was sent;
    // without it only the very words the last save sent are gone.
    forget(name, from, given = undefined) {
      const sent = from?.sent;
      if (sent) from.sent = undefined;
      const saved = given ?? (sent ? (value) => JSON.stringify(value) === sent.words : () => true);
      const form = shown.get(name);
      const item = form && look(form);
      if (item && saved(item.value)) {
        // The form that saved clears itself, often only after a list was read
        // again: until then its words count as saved, not as unsaved.
        form.dropped = JSON.stringify(item.value);
        retire(form);
        if (form !== from) form.reset(true);
      }
      if (!form && kept.has(name) && saved(kept.get(name).value)) kept.delete(name);
      if (sent && from.left) report({ name, label: sent.label, receipt: sent.receipt, stored: true, done: !item || saved(item.value), answer: sent.answer });
    },
    /** Labels of what is unsaved, of every form or of those `match` names. */
    labels: (match = (_name) => true) => asked().filter((item) => match(item.name)).map((item) => item.label),
    setAsk(fn) { askNew = fn; },
    // Without the words now being saved by a write the chapter switch waits for.
    unsentLabels: () => {
      skipped = [];
      askedWords = new Map();
      return asked().filter(({ name, value }) => {
        const words = JSON.stringify(value);
        const save = saves.get(name);
        if (save?.waits && save.words === words) {
          skipped.push(save);
          return false;
        }
        askedWords.set(name, words);
        return true;
      }).map((item) => item.label);
    },
    /** Labels of unsaved words typed while a chapter switch waited for saves. */
    newUnsentLabels: () => asked().filter(({ name, value }) => {
      const words = JSON.stringify(value);
      const save = saves.get(name);
      if (save?.waits && save.words === words) return false;
      if (askedWords.get(name) === words) return false;
      return true;
    }).map((item) => item.label),
    /** Asks about words typed while the chapter switch waited, using the
     * provider's existing leave dialog. Resolves true if none or discarded,
     * false if the person cancels or no dialog is mounted. */
    confirmNewUnsent() {
      const labels = this.newUnsentLabels();
      askedWords = new Map();
      if (!labels.length) return Promise.resolve(true);
      if (!askNew) return Promise.resolve(false);
      return new Promise((resolve) => askNew(labels, () => resolve(true), () => resolve(false)));
    },
    /** Promises of saves the chapter switch promised to wait for (each
     * resolves true when stored, false when refused or lost). */
    takeWaitedSaves() {
      const pending = skipped;
      skipped = [];
      const held = new Set();
      const unsaved = new Set(all().map((item) => item.name));
      for (const save of pending) {
        if (saves.get(save.name) === save || ((!save.by || save.by.sent === save) && unsaved.has(save.name))) {
          held.add(save.settled);
        }
      }
      for (const save of saves.values()) {
        if (save.waits) held.add(save.settled);
      }
      return [...held];
    },
    /** Runs a form's save and remembers it, also when the form leaves. The
     * caller gets the very answer of `work`, no later than without this. */
    save(name, by, waits, work, receipt) {
      retire(by);
      const save = { name, by, words: wordsOf(by), waits, receipt, label: by && look(by)?.label, answer: undefined, settled: Promise.resolve(false) };
      if (by) by.sent = save;
      saves.set(name, save);
      tell();
      const ended = () => {
        // Not said to be stored (`forget`) once everything after the answer has
        // run: refused, or the answer was lost. The words still wait. A form
        // that then finds out it was stored still says so.
        if (by?.left) setTimeout(() => {
          if (by.sent === save && all().some((item) => item.name === name)) report({ name, label: save.label, stored: false, done: false });
        });
        // After the form that saved has said what is saved (`forget`).
        void Promise.resolve().then(() => {}).then(() => {}).then(() => {}).then(() => {
          if (saves.get(name) === save) saves.delete(name);
          tell();
        });
      };
      let answer;
      try { answer = work(); } catch (cause) { ended(); throw cause; }
      save.settled = Promise.resolve(answer).then(
        (value) => { save.answer = value; ended(); return true; },
        () => { ended(); return false; },
      );
      return answer;
    },
    /** A save of this form that another visit to it started. */
    savingElsewhere: (name, by) => saves.has(name) && saves.get(name).by !== by,
    listen: (told) => { listening.add(told); return () => listening.delete(told); },
    watch: (told) => { watching.add(told); return () => watching.delete(told); },
    // The person agreed to lose these words: a form that closes with them
    // still in it keeps nothing. Other words typed later count again.
    drop(match) {
      for (const [name, sends] of formSends) if (match(name)) sends.clear();
      for (const [name, doubts] of formDoubts) if (match(name)) doubts.current = null;
      for (const { name, value } of all().filter((item) => match(item.name))) {
        kept.delete(name);
        retire(shown.get(name));
        if (shown.has(name)) shown.get(name).dropped = JSON.stringify(value);
      }
    },
    still(form) {
      if (form?.dropped && !(JSON.stringify(form.read()?.value) === form.dropped)) form.dropped = undefined;
      if (restored.has(form) && (!form.canDiscard() || !look(form))) retire(form);
    },
    clearAsked() { askedWords = new Map(); },
    clear() { formSends.clear(); formDoubts.clear(); kept.clear(); gone.clear(); restored.clear(); skipped = []; askedWords = new Map(); },
    left: (start) => [...kept].filter(([name]) => name.startsWith(start)).map(([name, item]) => ({ name, value: item.value, label: item.label })),
    aside(name, value, label) { kept.set(name, { value, label }); },
    told(name, seen) { if (seen) gone.add(name); else gone.delete(name); },
  };
}

const KeptDraftsContext = createContext(null);

export function useHasKeptDrafts() { return useContext(KeptDraftsContext) !== null; }

/** App's keeper for `scope`; a new scope starts with an empty one. */
export function useKeeper(scope) {
  const keeper = useMemo(createKeeper, [scope]);
  const current = useRef(keeper);
  current.current = keeper;
  useEffect(() => () => {
    queueMicrotask(() => { if (current.current !== keeper) keeper.clear(); });
  }, [keeper]);
  return keeper;
}

/** Holds the drafts and asks, once and by name, before a move that ends them.
 * `onNotice(text, { failure })` shows how a save ended whose page was left
 * meanwhile; one that may not be saved stays until it is dismissed. */
export function KeptDraftsProvider({ keeper, onNotice = undefined, children }) {
  const { t } = useLang();
  const say = useRef(/** @type {(end:{label?:string,stored:boolean,receipt?:SaveReceipt})=>void} */ (() => {}));
  say.current = ({ label, stored, receipt }) => {
    if (stored && receipt) onNotice?.(t(receipt.key, receipt.values), { failure: false });
    else if (label) onNotice?.(t(stored ? "leave.savedAway" : "leave.notSavedAway", { name: label }), { failure: !stored });
  };
  useEffect(() => keeper.listen((end) => say.current(end)), [keeper]);
  const { ask, question } = useLeaveQuestion();
  const askRef = useRef(ask);
  askRef.current = (labels, go, stay) => ask(labels, go, () => { keeper.clearAsked(); stay?.(); });
  useLayoutEffect(() => {
    keeper.setAsk((labels, go, stay) => askRef.current(labels, go, stay));
    return () => keeper.setAsk(null);
  }, [keeper]);
  useEffect(() => {
    const hold = (event) => {
      if (event.defaultPrevented) return;
      if (event.type === "sg:before-navigate" && (!event.detail.scopeChange || event.detail.keepsForms)) return;
      for (const label of event.detail.waitsForSaves ? keeper.unsentLabels() : keeper.labels()) event.detail.hold({ name: label, ask: (...asked) => askRef.current(...asked) });
    };
    const unload = (event) => {
      if (!keeper.labels().length) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("sg:before-navigate", hold);
    window.addEventListener("sg:before-sign-out", hold);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("sg:before-navigate", hold);
      window.removeEventListener("sg:before-sign-out", hold);
      window.removeEventListener("beforeunload", unload);
    };
  }, [keeper]);
  const value = useMemo(() => ({ keeper, ask: (labels, go) => askRef.current(labels, go) }), [keeper]);
  return <KeptDraftsContext.Provider value={value}>{children}{question}</KeptDraftsContext.Provider>;
}

// A form drawn outside App (a test, the kit) keeps nothing beyond itself.
function useContextOrOwn() {
  const [own] = useState(() => ({ keeper: createKeeper(), ask: (_labels, go) => go() }));
  return useContext(KeptDraftsContext) ?? own;
}

/** Closing a window with several forms: one question for all of them.
 * `leaveForms("case:<id>:", go)` runs `go` at once when no form whose name
 * starts so has unsaved words; otherwise it asks by every name, and a yes
 * drops them all, those kept from an earlier visit too. `except` names forms
 * whose words are on their way and lose nothing. */
export function useLeaveForms() {
  const { keeper, ask } = useContextOrOwn();
  return useCallback((/** @type {string} */ start, /** @type {()=>unknown} */ go, /** @type {string[]} */ except = []) => leaveForms(keeper, ask, (name) => name.startsWith(start) && !except.includes(name), go), [ask, keeper]);
}
/** Drops, without a question, the words of every form whose name starts so:
 * for access that has ended, when what they are about must not stay. */
export function useDropForms() {
  const { keeper } = useContextOrOwn();
  return useCallback((/** @type {string} */ start) => keeper.drop((name) => name.startsWith(start)), [keeper]);
}
function leaveForms(keeper, ask, match, go) {
  const labels = keeper.labels(match);
  if (labels.length) ask(labels, () => { keeper.drop(match); return go(); }); else go();
}

/** Changes with the person, chapter and hat: the `key` for a screen that holds
 * its words in state of its own and stays drawn for the next one. */
export function useKeptScope() { return useContextOrOwn().keeper.id; }

/** The keys of the saves of the form `name` (draftSends.js), kept with its words
 * over a menu visit: `const sendsOf = useFormSends()`. */
export function useFormSends() { return useContextOrOwn().keeper.sendsOf; }

/** A ref that stays for the session, chapter and hat: what the form `name` sent
 * without an answer, also after it was left with an empty box. */
export function useFormDoubts(name) { return useContextOrOwn().keeper.doubtsOf(name); }

/** The names, starting so, whose words wait for their form, read once when the
 * page opens, and again for another `start`: a page that shows a form only on
 * request opens it again.
 * @param {string} start @returns {string[]} */
export function useKeptNames(start) {
  const { keeper } = useContextOrOwn();
  const [read, setRead] = useState(() => ({ start, names: keeper.namesOnArrival(start) }));
  if (read.start === start) return read.names;
  const next = { start, names: keeper.namesOnArrival(start) };
  setRead(next);
  return next.names;
}

/** As useKeptNames, for names that start with any of `starts`, the one left last
 * first: a page that opens where the person was writing.
 * @param {readonly string[]} starts @returns {string[]} */
export function useKeptNewest(starts) {
  const { keeper } = useContextOrOwn();
  const key = starts.join(" ");
  const [read, setRead] = useState(() => ({ keeper, key, names: keeper.newestOnArrival(starts) }));
  if (read.keeper === keeper && read.key === key) return read.names;
  const next = { keeper, key, names: keeper.newestOnArrival(starts) };
  setRead(next);
  return next.names;
}

/** What waits under `name`, read once when the page opens: for a page that has to
 * say whose words they are before it can show their form.
 * @param {string|undefined} name @returns {any} */
export function useKeptWords(name) {
  const { keeper } = useContextOrOwn();
  const [words] = useState(() => (name ? keeper.onArrival(name) : undefined));
  return words;
}

/** Runs `run` when a save ended that a form left meanwhile had started, of a
 * form whose name starts so: read the list again, for the new row. `done` is
 * true when it was saved and nothing newer is typed: close an edit then, whose
 * fields hold the text from before the save. Otherwise a new record's form
 * takes the row's id from `answer`, or its next save makes a second one.
 * @param {string} start @param {(end:{name:string,stored:boolean,done:boolean,answer?:any})=>unknown} run */
export function useKeptAgain(start, run) {
  const { keeper } = useContextOrOwn();
  const latest = useRef(run);
  useLayoutEffect(() => { latest.current = run; });
  useEffect(() => keeper.listen((end) => { if (end.name.startsWith(start)) latest.current(end); }), [keeper, start]);
}

/** The same, asked at the moment it is needed: a page with tabs that hide a
 * form without leaving the page. */
export function useKeptWaiting() {
  const { keeper } = useContextOrOwn();
  return useCallback((/** @type {string} */ start) => /** @type {string[]} */ (keeper.waiting(start)), [keeper]);
}

/** For words whose record was deleted, so that no form can show them
 * (components/KeptGoneWords.jsx). `left(start)`: the words no form on screen
 * has, with the label they are asked by. `aside(name, value, label)` lays words
 * under a name of their own, so their form is free again. `told(name)`: the
 * person sees them now, so no question names them, until `told(name, false)`:
 * their record is back. `discard(name)` drops them. */
export function useKeptGone() {
  const { keeper } = useContextOrOwn();
  return useMemo(() => ({
    left: /** @type {(start:string)=>{name:string,value:any,label:string}[]} */ (keeper.left),
    aside: /** @type {(name:string,value:any,label:string)=>void} */ (keeper.aside),
    told: (/** @type {string} */ name, seen = true) => keeper.told(name, seen),
    discard: (/** @type {string} */ name) => keeper.drop((other) => other === name),
  }), [keeper]);
}

/** For a form that already has its own state, or fields React does not control.
 * `read` returns what is typed now, or null when nothing is unsaved; `restore`
 * puts it back; `label(value)` names it for the question; `reset` empties the
 * form, also when it stays on screen for another person, chapter or hat, and
 * gets `true` when the words in it were saved from an earlier visit.
 * `over` is what is saved now, read before the form is drawn, and
 * `changed(before)` runs after `restore` when the words were written over
 * something else, `before`.
 * Returns
 * - `save(work, { switchWaits, receipt })`, which runs a save and answers as `work` does;
 *   an optional receipt names what was submitted for the success notice if
 *   the form closes. The keeper translates it when the answer arrives;
 * - `saving`, true while a save from an earlier visit to this form still runs:
 *   show Save as busy;
 * - `forget`, called as soon as a save succeeded, on screen or not: newer
 *   words, typed while it ran, stay. Give it a function when what `read`
 *   returns changes during the save, a new id for example;
 * - `gone`, once the record was deleted or archived: nothing typed is left;
 * - `told`, when the page itself has said why the last save was refused: the
 *   notice of a save whose form was left then says nothing;
 * - `leave(go)`, which asks first when closing this form would lose text.
 * @template T
 * @param {string|null} name
 * @param {{read:()=>T|null,restore:(value:T)=>void,label:(value:T)=>string,reset:(stored?:boolean)=>void,discard?:()=>void,canDiscard?:()=>boolean,over?:unknown,changed?:(before:any)=>void}} form */
export function useKeptForm(name, form) { return useForm(useContextOrOwn(), name, form); }
function useForm({ keeper, ask }, name, form) {
  const latest = useRef(form);
  const entry = useRef(null);
  const owner = useRef(/** @type {{keeper:any,name:string|null}|null} */ (null));
  const over = useRef(form.over); // as it was when the first unsaved word was typed
  useLayoutEffect(() => {
    latest.current = form;
    keeper.still(entry.current);
    if (form.changed && !entry.current?.read()) over.current = form.over;
  });
  useLayoutEffect(() => {
    const was = owner.current;
    owner.current = { keeper, name };
    const held = name ? keeper.peek(name) : undefined;
    over.current = held === undefined ? latest.current.over : keeper.over(name);
    if (held !== undefined) {
      latest.current.restore(held);
      if (JSON.stringify(over.current) !== JSON.stringify(latest.current.over)) latest.current.changed?.(over.current);
    }
    // Still on screen for another person, chapter, hat or record: the words
    // typed before are not theirs.
    else if (was && (was.keeper !== keeper || was.name !== name)) latest.current.reset();
    if (!name) return undefined;
    const mine = {
      read() {
        const value = latest.current.read();
        return value === null || value === undefined ? null : { value, label: latest.current.label(value), over: over.current };
      },
      reset: (stored = false) => latest.current.reset(stored),
      canDiscard: () => latest.current.canDiscard?.() ?? true,
      discard: () => (latest.current.discard ?? latest.current.reset)(),
    };
    entry.current = mine;
    return keeper.show(name, mine);
  }, [keeper, name]);
  const elsewhere = () => Boolean(name) && keeper.savingElsewhere(name, entry.current);
  const saving = useSyncExternalStore(keeper.watch, elsewhere, elsewhere);
  return useMemo(() => ({
    saving,
    /** @template R @param {()=>Promise<R>} work @param {{switchWaits?:boolean,receipt?:SaveReceipt}} [options] @returns {Promise<R>} */
    save: (work, { switchWaits = false, receipt } = {}) => (name ? keeper.save(name, entry.current, switchWaits, work, receipt) : work()),
    /** @param {(value:any)=>boolean} [saved] */
    forget: (saved) => { if (name) keeper.forget(name, entry.current, saved); },
    gone: () => { if (entry.current) entry.current.sent = undefined; if (name) keeper.forget(name, entry.current, () => true); },
    told: () => { if (entry.current) entry.current.sent = undefined; },
    leave: (go) => leaveForms(keeper, ask, (other) => other === name, go),
  }), [ask, keeper, name, saving]);
}

/** useKeptForm for a form whose fields are one plain object in state. Unsaved
 * means different from the values the form was opened with. Words come back
 * over what is saved now (keptOver.js): a field left alone shows the saved
 * value. <KeptClashes kept={kept}> names each field somebody else changed too
 * (`clashes`, `stored`), and those left alone that took a newer value (`taken`).
 * `start(values)` puts another record, or none, into the form;
 * `loaded(values)` says what is stored now, under the fields typed meanwhile;
 * `check(values)` does so right before a save, and may stop it;
 * `saved(values)` that this form itself stored them, as `forget` says of the
 * words its last `save` sent.
 * `stays`: an edit that stays open after its save, and then shows what was saved.
 * `late`: the form is drawn before its record is known: words come back as they
 * were and wait for `loaded`, or for `saved`, the values of the record in the
 * form as the page's list has them, null without one. Such a form is empty
 * again once its words were saved or belong to somebody else.
 * `groups` names the fields that only mean something together (keptOver.js), or
 *   finds them from what was saved before and what is saved now.
 * `carry` stays with the words and is no field of the form: a row's new id.
 * @template T
 * @param {string|null} name @param {T} form @param {(form:T)=>void} setForm @param {(form:T)=>string} label @param {{stays?:boolean,saved?:T|null,late?:boolean,carry?:{read:()=>any,restore:(value:any)=>void},groups?:readonly (readonly string[])[]|((was:T,now:T)=>readonly (readonly string[])[])}} [options] */
export function useKeptEdit(name, form, setForm, label, { stays = false, saved = undefined, late = saved !== undefined, carry = undefined, groups = undefined } = {}) {
  const base = useRef(/** @type {string|null} */ (null));
  base.current ??= JSON.stringify(form);
  const [blank] = useState(base.current);
  const [newer, setNewer] = useState(/** @type {Record<string,any>} */ ({}));
  const [taken, setTaken] = useState(/** @type {string[]} */ ([]));
  // What the form holds, also between a change made here and the next drawing:
  // a form taken away in that moment is asked for its words once more.
  const now = useRef(form);
  // What this person sent from here and is not known to be stored: a lost or late
  // answer must not make their own save somebody else's.
  const mine = useRef(/** @type {string[]} */ ([]));
  useLayoutEffect(() => { now.current = form; });
  const put = (/** @type {T} */ values) => { now.current = values; setForm(values); };
  // A form that opens empty and reads its record afterwards: what comes first
  // fills it, and is nobody's change. Words brought back were written over a
  // record that was read, so for them the first copy is news.
  const opening = useRef(late && saved === undefined);
  const start = (/** @type {T} */ values) => {
    const words = JSON.stringify(values);
    mine.current = []; base.current = words; setNewer({}); setTaken([]);
    opening.current = late && saved === undefined && words === blank; // empty again: the next copy fills it
    put(values);
  };
  const loaded = (/** @type {T} */ values) => {
    const first = opening.current;
    opening.current = false;
    const was = JSON.parse(/** @type {string} */ (base.current));
    const over = layOver(now.current, was, values, mine.current.map((words) => JSON.parse(words)), typeof groups === "function" ? groups(was, values) : groups);
    base.current = JSON.stringify(values);
    setNewer((known) => (first ? over.newer : { ...refreshed(known, values, mine.current.map((words) => JSON.parse(words))), ...over.newer }));
    setTaken((known) => (first ? [] : [...new Set([...known, ...over.kept])]));
    put(over.form);
    return over;
  };
  // As `check` of useSharedFormEdit: the caller has just read `values`, and
  // saves the form this returns. Stops when a field changed here has a newer
  // value the person has not been told of; the form then has its clash line.
  const check = (/** @type {T} */ values) => {
    opening.current = false;
    const over = loaded(values);
    if (Object.keys(over.newer).length) throw Object.assign(new SharedEditStop("changed"), { form: over.form });
    return over;
  };
  // Only a copy read anew is news: after a save of this form, the list the page
  // still holds is older than the form.
  const listed = saved ? JSON.stringify(saved) : null;
  const list = useRef(listed);
  list.current = listed;
  const seen = useRef(/** @type {string|null} */ (null));
  const own = (/** @type {string} */ values) => { seen.current = list.current; mine.current = []; base.current = values; setNewer({}); setTaken([]); };
  const sent = useRef(/** @type {string|null} */ (null));
  // While a save runs, a copy read again is most often its own.
  const sending = useRef(0);
  const [ended, setEnded] = useState(0);
  const follow = useRef(loaded);
  follow.current = loaded;
  useEffect(() => {
    if (sending.current || listed === seen.current) return;
    seen.current = listed;
    if (listed && listed !== base.current) follow.current(JSON.parse(listed));
  }, [ended, listed]);
  const kept = useKeptForm(name, {
    read: () => (JSON.stringify(now.current) === base.current ? null : { form: now.current, base: /** @type {string} */ (base.current), newer, taken, sent: mine.current, carry: carry?.read() }),
    restore: (kept) => {
      const opened = /** @type {string} */ (base.current);
      opening.current = false;
      base.current = kept.base; now.current = kept.form;
      setNewer(kept.newer);
      setTaken(kept.taken);
      mine.current = kept.sent;
      carry?.restore(kept.carry);
      if (late) put(kept.form); else loaded(JSON.parse(opened));
    },
    label: (kept) => label(kept.form),
    // A scope reset may need a blank form. Discard in this scope must
    // instead return to the latest saved record, even for a late read.
    discard: () => start(JSON.parse(/** @type {string} */ (base.current))),
    reset: (stored) => {
      if (stored && stays) { base.current = JSON.stringify(now.current); setNewer({}); setTaken([]); }
      else start(JSON.parse(/** @type {string} */ (late ? blank : base.current)));
    },
  });
  return {
    ...kept, ...clashesOf(form, newer), taken: stillTaken(taken, form, JSON.parse(base.current)), start, loaded, check, saved: (/** @type {T} */ values) => own(JSON.stringify(values)),
    /** @type {typeof kept.save} */
    save: (work, options) => {
      const words = JSON.stringify(now.current);
      mine.current = [...mine.current, words];
      const answer = kept.save(work, options);
      sent.current = words;
      sending.current += 1;
      const settle = () => { sending.current -= 1; setEnded((count) => count + 1); };
      Promise.resolve(answer).then(settle, settle);
      return answer;
    },
    /** @type {typeof kept.forget} */
    forget: (saved) => {
      const words = sent.current;
      sent.current = null;
      kept.forget(saved ?? (words === null ? undefined : (value) => JSON.stringify(value.form) === words));
      if (words !== null) own(words);
    },
    gone: () => { sent.current = null; kept.gone(); own(JSON.stringify(now.current)); },
    /** False when words typed while the save ran are still to be saved: such a
     * form stays open. Asked after `forget`. */
    done: () => JSON.stringify(now.current) === base.current,
  };
}

/** useState for one form's text that survives a menu press.
 * `isEmpty` says when nothing is unsaved; by default, when it is unchanged.
 * Returns [value, setValue, saved, { save, saving }]: call saved(sent) once
 * `sent` is stored. It empties the form unless newer words were typed
 * meanwhile, on screen or not. `gone`, `leave`, `save` and `saving` are those
 * of useKeptForm.
 * @template T
 * @param {string} name @param {T} initial
 * @param {{label:(value:T)=>string,isEmpty?:(value:T)=>boolean}} options
 * @returns {[T, import("react").Dispatch<import("react").SetStateAction<T>>, (sent:T, next?:T)=>void, {gone:()=>void,leave:(go:()=>unknown)=>void,save:(work:()=>Promise<any>,options?:{switchWaits?:boolean})=>Promise<any>,saving:boolean}]} */
export function useKeptDraft(name, initial, { label, isEmpty = (value) => JSON.stringify(value) === JSON.stringify(initial) }) {
  const context = useContextOrOwn();
  const { keeper } = context;
  const start = () => ({ keeper, name, value: keeper.onArrival(name) ?? initial });
  const [held, setHeld] = useState(start);
  let current = held;
  // Another record or another scope: its own text, never the last one's.
  if (held.keeper !== keeper || held.name !== name) { current = start(); setHeld(current); }
  const { value } = current;
  const setValue = useCallback((next) => setHeld((was) => ({ ...was, value: typeof next === "function" ? next(was.value) : next })), []);
  const { forget, gone, leave, save, saving } = useForm(context, name, {
    read: () => (isEmpty(value) ? null : value), restore: () => {}, label, reset: () => setValue(initial),
  });
  return [value, setValue, (sent, next = initial) => {
    forget((now) => JSON.stringify(now) === JSON.stringify(sent));
    setValue((now) => (now === sent ? next : now));
  }, { gone, leave, save, saving }];
}
