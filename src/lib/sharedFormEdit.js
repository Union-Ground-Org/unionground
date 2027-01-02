// A form over one stored record that several people can change.
//
// `stored` is the newest stored value this form knows for each field, `draft`
// what its fields show. A field is changed only when the two differ, so a save
// can leave every other field alone. `newer` names the changed fields whose
// stored value somebody else changed meanwhile: the form says so and shows the
// newer value, and what the person entered stays in the field.
// `read` is the last copy the page itself passed in: that copy coming round
// again, unchanged, never undoes a value a save or a direct read has confirmed.
// `kept` names the fields left alone here that took somebody else's newer value
// since the form was opened, `untold` those of them no stop has named yet. Both
// count the newer copies the page passes in, not only the read before a save.

import { databaseWentAway } from "./memberApiError.js";

export function startEdit(read) {
  return { read, stored: read, draft: read, newer: [], kept: [], untold: [] };
}

export function changedFields(edit) {
  return Object.keys(edit.draft).filter((name) => edit.draft[name] !== edit.stored[name]);
}

const newerHere = (edit) => changedFields(edit).filter((name) => edit.newer.includes(name));

// The fields to warn about: changed here and, since, by somebody else.
export function newerFields(edit) {
  return newerHere(edit).filter((name) => !olderOf(edit, name)?.quiet);
}

// `older` marks a field whose stored value came with a page read although it is one
// the person saved here and the server has confirmed another since (lateOwn): that
// page is most likely older. The value stays what the form compares with, so a save
// decides as ever. Only the warning names the last confirmed value instead, or is
// not shown (`quiet`) when that one is no news either.
const olderOf = (edit, name) => (edit.older?.[name]?.value === edit.stored[name] ? edit.older[name] : undefined);

// The stored values as a warning names them.
export const storedToName = (edit) => Object.fromEntries(Object.keys(edit.stored).map((name) => [name, (olderOf(edit, name) ?? { last: edit.stored[name] }).last]));

// Such a value that a read just before a save finds after all: the warning has not
// named it, so the save stops for it.
const notNamed = (edit, now) => changedFields(edit).filter((name) => olderOf(edit, name) && now[name] === edit.stored[name] && (edit.newer.includes(name) || edit.untold.includes(name)));

// Takes the values of a read just before a save: these are certain.
export function takeFresh(edit, now) {
  const next = takeStored(edit, now);
  return edit.older ? { ...next, older: undefined, newer: [...new Set([...next.newer, ...notNamed(edit, now)])] } : next;
}

export function enterField(edit, name, value) {
  return { ...edit, draft: { ...edit.draft, [name]: value } };
}

// Takes stored values just read. A field nobody touched here shows the newer
// value; a changed one keeps what was entered.
export function takeStored(edit, now) {
  const moved = Object.keys(now).filter((name) => now[name] !== edit.stored[name]);
  if (!moved.length) return edit;
  const changed = new Set(changedFields(edit));
  const draft = { ...edit.draft };
  const taken = moved.filter((name) => !changed.has(name));
  for (const name of taken) draft[name] = now[name];
  return {
    ...edit, draft,
    kept: [...new Set([...edit.kept, ...taken])],
    untold: [...new Set([...edit.untold, ...taken])],
    stored: { ...edit.stored, ...Object.fromEntries(moved.map((name) => [name, now[name]])) },
    newer: [...new Set([...edit.newer, ...moved.filter((name) => changed.has(name))])],
  };
}

// A stop has named these fields to the person.
export function tellNewer(edit, names) {
  return names.length ? { ...edit, untold: edit.untold.filter((name) => !names.includes(name)) } : edit;
}

// The page passed the record in again: only what differs from its last copy is news.
// `late`: what lateOwn says of it.
export function followRead(edit, read, late = {}) {
  const news = Object.keys(read).filter((name) => read[name] !== edit.read[name]);
  if (!news.length) return edit;
  const next = takeStored({ ...edit, read }, Object.fromEntries(news.map((name) => [name, read[name]])));
  const names = news.filter((name) => late[name] && read[name] !== edit.stored[name]);
  if (!names.length) return next;
  const told = (name) => edit.newer.includes(name) || edit.untold.includes(name);
  return { ...next, older: { ...edit.older, ...Object.fromEntries(names.map((name) => [name, {
    value: read[name], last: late[name].value, quiet: late[name].own || (late[name].value === edit.stored[name] && !told(name)),
  }])) } };
}

// What a fresh read just before a save means for that save: `edit` with the
// read taken in, `clashes` the changed fields the person has not been told
// about yet (the save stops there), `kept` the untouched ones it leaves newer.
export function checkBeforeSave(edit, now) {
  const next = takeFresh(edit, now);
  const moved = Object.keys(now).filter((name) => now[name] !== edit.stored[name]);
  const before = new Set(changedFields(edit));
  const after = new Set(changedFields(next));
  return {
    edit: next,
    clashes: [...moved.filter((name) => after.has(name)), ...notNamed(edit, now)],
    kept: moved.filter((name) => !before.has(name)),
  };
}

// Stored values with the item's change stamp (its version or time of change).
// The stamp rides beside the fields, never as one of them.
export function stamped(values, stamp) {
  return stamp == null ? values : Object.defineProperty({ ...values }, "stamp", { value: String(stamp) });
}

// What a form has sent, for the saves whose answer may never have come: the
// values it asked for, what the fields showed and what was stored.
export function sentCopy(edit, now, values, form = undefined) {
  return { form, values, draft: edit.draft, before: { ...now }, stamp: now.stamp };
}

// The same value as the server would store it: it trims text. `plain` names
// another reading for a field, keywords in any order for one.
export const sameValue = (plain, name, one, other) => {
  const read = plain[name] ?? ((value) => (typeof value === "string" ? value.trim() : value));
  return read(one) === read(other);
};

// What a page has sent for each of its items: a form that is closed and opened
// again, or built again from a new read, still knows it. One Map for a page.
export function sentFor(memory, id) {
  if (!memory.has(id)) memory.set(id, { sent: [], ids: [] });
  return memory.get(id);
}

// A field that holds what one of the person's own saves asked for is known, not
// news: a warning about what stood there before is over. What they have entered
// since then stays entered. A field nobody touched
// in a form opened since that save (`form` is not the one that sent it) still
// shows the page's older copy, so it takes the stored value. Only what a save
// changed is the person's: what it left alone and carried along may be a
// colleague's newer value, which nobody here has been told about.
export function takeOwn(edit, now, sent, plain = {}, form = undefined) {
  const stored = { ...edit.stored }, draft = { ...edit.draft };
  const own = new Set();
  for (const name of Object.keys(now)) {
    if (now[name] === edit.stored[name]) continue;
    const copy = [...sent].reverse().find(({ values, before }) => name in values && sameValue(plain, name, values[name], now[name]) && !sameValue(plain, name, values[name], before[name]));
    if (!copy) continue;
    own.add(name);
    stored[name] = now[name];
    if (draft[name] === copy.draft[name] || (copy.form !== form && draft[name] === edit.stored[name])) draft[name] = now[name];
  }
  if (!own.size) return edit;
  const theirs = (names) => names.filter((name) => !own.has(name));
  return { ...edit, stored, draft, newer: theirs(edit.newer), kept: theirs(edit.kept), untold: theirs(edit.untold) };
}

// What was read shows everything the last save changed: it has arrived.
export function hasArrived(read, sent, plain = {}) {
  const last = sent[sent.length - 1];
  return Boolean(last) && Object.keys(read).every((name) => !(name in last.values)
    || sameValue(plain, name, last.values[name], last.before[name]) || sameValue(plain, name, last.values[name], read[name]));
}

// The server confirmed what was sent. The page reads it only later, maybe in a
// form opened meanwhile, so it stays known as the person's own until then.
export const confirmSent = (sent) => sent.map((copy) => ({ ...copy, confirmed: true }));

// What is still to be known as sent once the page has read `read`: nothing when
// all of it is there, and no confirmed save that this read is newer than.
export function sentAfter(read, sent, plain = {}) {
  if (hasArrived(read, sent, plain)) return [];
  const waits = ({ values, before }) => {
    const set = Object.keys(read).filter((name) => name in values && !sameValue(plain, name, values[name], before[name]));
    return set.length > 0 && set.every((name) => sameValue(plain, name, read[name], before[name]));
  };
  return sent.some((copy) => copy.confirmed) ? sent.filter((copy) => !copy.confirmed || waits(copy)) : sent;
}

// What a read just before a save leaves known as sent. A confirmed save is over
// for a field that holds a value nobody here sent, other than the one from before
// it: should its own value stand there again, somebody else stored it. The other
// fields of that save stay known as the person's own where its value still stands:
// one that is back as it was before was put back by somebody else.
export function sentStill(now, sent, plain = {}) {
  const changed = ({ values, before }, name) => name in values && !sameValue(plain, name, values[name], before[name]);
  const ours = (name) => sent.some((copy) => changed(copy, name) && sameValue(plain, name, copy.values[name], now[name]));
  const over = (copy) => Object.keys(now).filter((name) => changed(copy, name) && !sameValue(plain, name, copy.before[name], now[name]) && !ours(name));
  return sent.flatMap((copy) => {
    const gone = copy.confirmed ? over(copy) : [];
    if (!gone.length) return [copy];
    const left = { ...copy, values: Object.fromEntries(Object.entries(copy.values).filter(([name, value]) => name in now && sameValue(plain, name, value, now[name]))) };
    return Object.keys(left.values).some((name) => changed(left, name)) ? [left] : [];
  });
}

const didChange = (plain, { values, before }, name) => name in values && !sameValue(plain, name, values[name], before[name]);
const didStore = (plain, sent, name, value) => sent.some((copy) => didChange(plain, copy, name) && sameValue(plain, name, copy.values[name], value));

// `left` is what a read leaves known as sent. `own` keeps the values that go out of
// it, for the wording of a warning alone. `known` is what the server last confirmed
// for each field, by a read just before a save (`now`) or by taking one, and whether
// that is the person's own.
export function leaveSent(kept, left, plain = {}, now = null) {
  const gone = kept.sent.flatMap((copy) => Object.keys(copy.values)
    .filter((name) => didChange(plain, copy, name) && !didStore(plain, left, name, copy.values[name]))
    .map((name) => ({ name, value: copy.values[name] })));
  kept.sent = left;
  kept.own = [...(kept.own ?? []), ...gone];
  if (!now) return;
  const before = kept.known ?? {};
  const own = (name) => didStore(plain, left, name, now[name]) || Boolean(before[name]?.own && sameValue(plain, name, before[name].value, now[name]));
  kept.known = Object.fromEntries(Object.keys(now).map((name) => [name, { value: now[name], own: own(name) }]));
}

// The server took the last save.
export function confirmKept(kept, plain = {}) {
  const newest = kept.sent.at(-1);
  if (newest) {
    kept.known = { ...kept.known, ...Object.fromEntries(Object.keys(newest.values).map((name) => [name, {
      value: newest.values[name], own: didChange(plain, newest, name) || Boolean(kept.known?.[name]?.own),
    }])) };
  }
  kept.sent = confirmSent(kept.sent);
}

// The fields of a page's read that hold a value the person saved here, although the
// server has confirmed another since, with that other one.
export const lateOwn = (read, { own = [], known = {} }, plain = {}) => Object.fromEntries(Object.keys(read)
  .filter((name) => known[name] && !sameValue(plain, name, known[name].value, read[name]) && own.some((one) => one.name === name && sameValue(plain, name, one.value, read[name])))
  .map((name) => [name, known[name]]));

// The last save got no answer, the item has been changed since, and a value it
// asked for is as it was before: the save arrived and was changed back, or
// somebody changed something else. Nobody can tell which, so nobody is named.
export function changedBack(now, last, plain = {}) {
  return Boolean(last && !last.confirmed && now.stamp !== undefined && last.stamp !== undefined && now.stamp !== last.stamp)
    && Object.keys(last.values).some((name) => name in now && !sameValue(plain, name, last.values[name], last.before[name]) && now[name] === last.before[name]);
}

// The form's last save asked for exactly this, and it is stored. One that would
// change nothing (publishing the same text again) looks stored from the start:
// it is only when the item has moved on since.
export function isRepeated(values, now, last, plain = {}) {
  if (!last || last.confirmed) return false;
  const changes = Object.keys(last.values).some((name) => name in last.before && !sameValue(plain, name, last.values[name], last.before[name]));
  const moved = now.stamp !== undefined && last.stamp !== undefined && now.stamp !== last.stamp;
  return (changes || moved) && Object.keys(values).every((name) => sameValue(plain, name, values[name], last.values[name]) && (!(name in now) || sameValue(plain, name, now[name], values[name])));
}

// The server answered with a code of its own: that save is certainly not stored. Not when
// the code says that the database went away, or when no answer or a gateway's 502 to 504
// carries it: such a save may be stored. The server's own refusals can come as a 500
// (P0002, 55000), so that status alone casts no doubt on one.
export const isServerRefusal = (error) => /^(?:[0-9A-Z]{5}|PGRST\w+)$/u.test(error?.code ?? "")
  && !databaseWentAway(error.code) && error.status !== 0 && !(error.status > 500);

// The same for a form without the hook of useSharedFormEdit.js. `kept` is the
// page's entry for the item (sentFor).
export function rememberSent(kept) {
  const form = {};
  return {
    own: (edit, now) => takeOwn(edit, now, kept.sent, {}, form),
    // State updates, which may run later: with what was sent by now.
    // `follow` takes in a copy the page has read, `take` one read for a save: ask
    // `own` about that one first.
    follow(read) {
      const { sent } = kept, late = lateOwn(read, kept);
      leaveSent(kept, sentAfter(read, sent));
      return (edit) => followRead(takeOwn(edit, read, sent, {}, form), read, late);
    },
    take(now) {
      const { sent } = kept;
      leaveSent(kept, sentStill(now, sent), {}, now);
      return (edit) => takeFresh(takeOwn(edit, now, sent, {}, form), now);
    },
    changedBack: (now) => changedBack(now, kept.sent[kept.sent.length - 1]),
    add(edit, now, values) { kept.sent = [...kept.sent, sentCopy(edit, now, values, form)]; },
    // The server refused the last one, so that one is not stored.
    refused(error) { if (isServerRefusal(error)) kept.sent = kept.sent.slice(0, -1); },
    // The server took it: nothing is without an answer any more.
    confirmed() { confirmKept(kept); },
    clear() { leaveSent(kept, []); },
  };
}

// The save went through: what was sent is what is stored. Anything typed while
// it ran stays in its field, as a change still to save. So does the warning
// about a colleague's value in such a field: this save sent theirs along, and
// the next one would replace it. A value this save replaced is settled.
export function savedEdit(edit, sent) {
  const replaced = (name) => name in sent && sent[name] !== edit.stored[name];
  return { ...edit, stored: { ...edit.stored, ...sent }, newer: newerHere(edit).filter((name) => !replaced(name)) };
}

// A save stopped with nothing written. `reason` is a key of
// i18n/sharedFormEdit.js; the form shows its sentence. `closedReason` is the
// one to use when the form is no longer there to show the newer text.
export class SharedEditStop extends Error {
  constructor(reason, closedReason = reason) {
    super(`shared edit stopped: ${reason}`);
    this.name = "SharedEditStop";
    this.reason = reason;
    this.closedReason = closedReason;
  }
}
