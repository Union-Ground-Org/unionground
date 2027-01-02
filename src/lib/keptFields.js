import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeptForm } from "./keptDrafts.jsx";

// useKeptForm for a form that leaves its fields to the browser
// (`defaultValue`, read with FormData on submit). Every named field counts,
// except a file, a password and a hidden one. A field that React controls goes
// in `also`, with its own read and restore, and its name in `except`.

const NONE = Object.freeze([]);
const SKIPPED = new Set(["file", "password", "hidden", "submit", "button", "reset", "image"]);
const isTick = (field) => field.type === "checkbox" || field.type === "radio";
// Several ticks can share a name: their value tells them apart.
const keyOf = (field) => (isTick(field) ? `${field.name}=${field.value}` : field.name);
const valueOf = (field) => (isTick(field) ? field.checked : field.value);
const fieldsOf = (form, except) => [...(form?.elements ?? [])].filter((field) => field.name && !except.includes(field.name) && !field.matches("fieldset, output, button") && !SKIPPED.has(field.type));
const put = (field, value) => {
  if (isTick(field)) field.checked = value;
  // A choice that is not in the list yet leaves the list as it is.
  else if (!field.options || [...field.options].some((option) => option.value === value)) field.value = value;
};

/**
 * Returns what useKeptForm returns, and
 * - `formRef`, the `ref` of the <form>;
 * - `send(work, stored)`: runs the save, and forgets the text that was in the
 *   form when it started, unless `stored(answer)` says it was not saved.
 * - `clashes`, `stored` and `taken` for <KeptClashes>: the fields somebody else
 *   changed too since the text was typed, and those left alone that did change, "also" for the one in `also`, whose value
 *   saved now is `also.saved`.
 * `label` gets the typed fields by name. `over` is the version of the record
 * the text is written over: `changed` runs when the text comes back to another.
 * `carry` is an object that stays with the text: a save that ends after the
 * person left writes into it what they must know when they are back.
 * @template T
 * @param {string|null} name
 * @param {{label:(fields:Record<string,string|boolean>)=>string,also?:{saved?:T,read:()=>T|null,restore:(value:T)=>void,reset:()=>void},over?:{version:unknown,changed:()=>void},carry?:{read:()=>object,restore:(value:any)=>void},except?:readonly string[]}} options */
export function useKeptFields(name, { label, also, over, carry, except = NONE }) {
  const skip = useRef(except);
  skip.current = except;
  const form = useRef(/** @type {HTMLFormElement|null} */ (null));
  const opened = useRef(/** @type {Map<string,string|boolean>} */ (new Map()));
  const missing = useRef(/** @type {Map<string,string|boolean>} */ (new Map())); // text for a field, or a choice, not drawn yet
  const before = useRef(/** @type {Map<string,any>} */ (new Map())); // what kept text was typed over, until its field is drawn
  const sent = useRef(/** @type {any[]} */ ([])); // what was sent from here: nobody else's change (keptOver.js)
  const seen = useRef(/** @type {Map<string,any>} */ (new Map())); // what the other fields showed when the text was typed
  const [taken, setTaken] = useState(/** @type {string[]} */ ([]));
  const [newer, setNewer] = useState(/** @type {Record<string,any>} */ ({}));
  const compare = useCallback((/** @type {string} */ key, /** @type {any} */ saved, /** @type {any} */ mine) => {
    if (!before.current.has(key)) return;
    const was = before.current.get(key);
    before.current.delete(key);
    if (was !== saved && mine !== saved && !sent.current.some((one) => (key === "also" ? one.also : one.fields[key]) === saved)) setNewer((known) => ({ ...known, [key]: saved }));
  }, []);
  // What each field was opened with, then the kept text where it belongs.
  const settle = useCallback(() => {
    for (const field of fieldsOf(form.current, skip.current)) {
      const key = keyOf(field);
      if (!opened.current.has(key)) opened.current.set(key, valueOf(field));
      if (!missing.current.has(key)) {
        if (seen.current.has(key) && seen.current.get(key) !== opened.current.get(key)) setTaken((known) => [...new Set([...known, key])]);
        seen.current.delete(key);
        continue;
      }
      seen.current.delete(key);
      put(field, missing.current.get(key));
      if (valueOf(field) !== missing.current.get(key)) continue;
      missing.current.delete(key);
      compare(key, opened.current.get(key), valueOf(field));
    }
  }, [compare]);
  // The form element outlives its ref while the page is taken away.
  const formRef = useCallback((/** @type {HTMLFormElement|null} */ node) => { if (node) { form.current = node; settle(); } }, [settle]);
  useLayoutEffect(settle);
  const typed = () => {
    const changed = fieldsOf(form.current, skip.current).filter((field) => opened.current.has(keyOf(field)) && valueOf(field) !== opened.current.get(keyOf(field)));
    const fields = Object.fromEntries([...missing.current, ...changed.map((field) => [keyOf(field), valueOf(field)])]);
    const more = also?.read() ?? null;
    if (!Object.keys(fields).length && more === null) return null;
    const over = Object.fromEntries(Object.keys(fields).map((key) => [key, before.current.has(key) ? before.current.get(key) : opened.current.get(key)]));
    return { fields, also: more, over: { ...over, also: also?.saved }, newer, taken, seen: { ...Object.fromEntries(opened.current), also: also?.saved }, sent: sent.current, carry: carry?.read() ?? null };
  };
  const kept = useKeptForm(name, {
    read: typed,
    restore: (value) => {
      missing.current = new Map(Object.entries(value.fields));
      before.current = new Map(Object.entries(value.over));
      setNewer(value.newer);
      setTaken(value.taken);
      seen.current = new Map(Object.entries(value.seen));
      if (value.also === null && value.seen.also !== also?.saved) setTaken((known) => [...new Set([...known, "also"])]);
      seen.current.delete("also");
      sent.current = value.sent;
      if (value.also !== null) { also?.restore(value.also); compare("also", also?.saved, value.also); }
      settle();
      if (value.carry) carry?.restore(value.carry);
    },
    label: (value) => label(value.fields),
    over: over?.version ?? null, changed: over && (() => over.changed()),
    reset: () => {
      missing.current = new Map();
      before.current = new Map();
      seen.current = new Map();
      setNewer({});
      setTaken([]);
      for (const field of fieldsOf(form.current, skip.current)) if (opened.current.has(keyOf(field))) put(field, opened.current.get(keyOf(field)));
      also?.reset();
    },
  });
  const latest = useRef(typed);
  useLayoutEffect(() => { latest.current = typed; });
  return useMemo(() => ({
    ...kept, formRef, clashes: Object.keys(newer), stored: newer, taken,
    /** @template R @param {()=>Promise<R>} work @param {(answer:R)=>boolean} [stored] @returns {Promise<R>} */
    send: (work, stored = () => true) => {
      const words = (/** @type {any} */ typed) => JSON.stringify([typed?.fields, typed?.also]);
      const now = latest.current();
      const sending = words(now);
      if (now) sent.current = [...sent.current, { fields: now.fields, also: now.also }];
      const answer = kept.save(work); // a refusal at once stays a refusal at once
      Promise.resolve(answer).then((value) => { if (stored(value)) kept.forget((typed) => words(typed) === sending); }, () => {});
      return answer;
    },
  }), [formRef, kept, newer, taken]);
}
