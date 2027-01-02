import { newerFields, startEdit, takeStored } from "./sharedFormEdit.js";

// Words brought back over a stored record that somebody else may have changed
// meanwhile (keptDrafts.jsx), by the rules of sharedFormEdit.js: a
// field the person left alone shows what is saved now, and one that both
// changed keeps their words and has its clash line. Those rules take one plain
// value for each field, so this file only reads a form into such fields and
// back: a list is one field, never mixed, and a field inside another is named
// "sections.intro.body".
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// A number in the record is text in its field.
const text = (value) => (typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? ""));
// The server may store a sent text trimmed, or in small letters.
const alike = (one, other) => [one, other].map((value) => text(value).toLowerCase().replace(/[\s,;]+/g, " ").trim()).reduce((first, second) => first === second);
const at = (/** @type {any} */ form, /** @type {string[]} */ path) => path.reduce((/** @type {any} */ value, key) => value?.[key], form);

/** `typed` was written over `before`; `now` is what is saved now. `sent`: the forms this
 * person sent from here; a value of theirs is no one else's change. `groups`: names
 * of fields that only mean something together, as a bill and the position on it: when one was
 * changed here, all of them stay as they are here.
 * @template T @param {T} typed @param {T} before @param {T} now @param {T[]} [sent] @param {readonly (readonly string[])[]} [groups]
 * @returns {{form:T, newer:Record<string,any>, kept:string[]}} the form to show, what is saved now for
 * every field both changed, and the fields left alone here that took a newer value */
export function layOver(typed, before, now, sent = [], groups = []) {
  /** @type {Map<string,{path:string[],mine:any,was:any,saved:any}>} */
  const fields = new Map();
  const read = (/** @type {any} */ mine, /** @type {any} */ was, /** @type {any} */ saved, /** @type {string[]} */ path) => {
    if (!plain(mine) || !plain(was) || !plain(saved)) { fields.set(path.join("."), { path, mine, was, saved }); return; }
    for (const key of new Set([...Object.keys(mine), ...Object.keys(saved)])) read(mine[key], was[key], saved[key], [...path, key]);
  };
  read(typed, before, now, []);
  const as = (/** @type {"mine"|"was"|"saved"} */ part) => Object.fromEntries([...fields].map(([name, field]) => [name, text(field[part])]));
  const saved = as("saved");
  const [was, mine] = [as("was"), as("mine")];
  const edit = takeStored({ ...startEdit(was), draft: mine }, saved);
  const fromHere = (/** @type {string} */ name) => sent.some((form) => alike(at(form, fields.get(name)?.path ?? []), fields.get(name)?.saved));
  // Typed back after a save from here that did land: the older value is what the person wants.
  // Only a value that save changed: a field nobody touched here takes a colleague's new spelling.
  const takenBack = (/** @type {string} */ name) => sent.some((form) => text(at(form, fields.get(name)?.path ?? [])) !== was[name] && alike(at(form, fields.get(name)?.path ?? []), fields.get(name)?.saved));
  const held = new Set([...groups.filter((group) => group.some((name) => mine[name] !== was[name])).flat().filter((name) => edit.kept.includes(name)), ...edit.kept.filter(takenBack)]);
  for (const name of held) edit.draft[name] = mine[name];
  const write = (/** @type {any} */ mine, /** @type {string[]} */ path) => {
    const field = fields.get(path.join("."));
    if (field) return edit.draft[path.join(".")] === saved[path.join(".")] ? field.saved : field.mine;
    return Object.fromEntries([...new Set([...Object.keys(mine), ...Object.keys(at(now, path))])].map((key) => [key, write(mine[key], [...path, key])]));
  };
  const newer = [...newerFields(edit), ...held].filter((name) => !fromHere(name));
  return { form: write(typed, []), newer: Object.fromEntries(newer.map((name) => [name, fields.get(name)?.saved])), kept: edit.kept.filter((name) => !held.has(name)) };
}

/** Whether the record as it is saved now is one this person sent from here, by a save whose
 * answer was lost or came late. Every field counts, so a colleague's change to a field left
 * alone here is still theirs. The server may store a text trimmed.
 * @param {Record<string,any>} now @param {readonly Record<string,any>[]} sent */
export const isOwnSave = (now, sent) => sent.some((form) => Object.keys(form).every((name) => text(form[name]).trim() === text(now[name]).trim()));

/** What <SharedEditClashes edit> takes: a field set to the saved value has no clash.
 * @param {any} form @param {Record<string,any>} newer @returns {{clashes:string[],stored:Record<string,any>}} */
export function clashesOf(form, newer) {
  return { clashes: Object.keys(newer).filter((name) => text(at(form, name.split("."))) !== text(newer[name])), stored: newer };
}

/** The clashes already told, with the values saved now; none for a value sent from here.
 * @param {Record<string,any>} newer @param {any} now @param {any[]} [sent] */
export const refreshed = (newer, now, sent = []) => Object.fromEntries(Object.keys(newer).map((name) => [name, at(now, name.split("."))])
  .filter(([name, value]) => !sent.some((form) => alike(at(form, name.split(".")), value))));

/** Of the fields left alone here that took a newer value, those that still show it.
 * @param {readonly string[]} names @param {any} form @param {any} stored */
export const stillTaken = (names, form, stored) => names.filter((name) => text(at(form, name.split("."))) === text(at(stored, name.split("."))));
