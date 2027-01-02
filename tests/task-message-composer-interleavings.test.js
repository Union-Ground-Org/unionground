import { expect, it } from "vitest";
import { createTaskMessageOffers, decideTaskMessage, EMPTY_TASK_COMPOSER } from "../src/lib/messageDrafts.js";

// #12262, #12273: every hand-found ordering of two Work task
// dialogs sharing one private message composer broke the previous repair, so
// this walks every interleaving, up to the bounds below, of the events the
// composer decides on: typing (same, trim-equal or different text, or
// erasing), closing the last dialog, a Send from either dialog, "Send again"
// or "Discard" on a dialog's held offer, and each answer (receipt; answer
// lost after the server stored it; refusal; no receipt after a session
// change). The server is in memory with the
// production replay rule (supabase/migrations/20261203123439_task_reply_
// operation_replay.sql): a key it has stored returns the first row and stores
// nothing.
//
// The walk keeps its own model of what each event must do (the expected
// text, which send is on show, which keys are confirmed, each dialog's
// errors, and which typing produced each text) and never reads the
// reducer's own effects to decide what it expects. Asserted on every path:
// 1. A Send of text typed after a receipt emptied the composer, or of words
//    typed again after a receipt for those words, stores a new row (or
//    replays a row from that same typing).
// 2. A body is stored twice only from separate typings; a whitespace-only
//    edit is not a new typing.
// 3. The composer's text is exactly what the model expects: typing sets it,
//    closing the last dialog empties it, a receipt for the key whose latest
//    send showed exactly that text (with nothing typed since) empties it, and
//    nothing else changes it.
// 4. Every Send carries a generated operation id (a string the walk minted),
//    including for bodies named like inherited object properties.
// 5. Errors: a failure shows an error in its dialog only while its key is
//    unconfirmed, and a receipt for a key removes every dialog's error for
//    it, so no dialog ever shows an error for a confirmed key, whichever
//    answer comes first.
// 6. No receipt changes nothing (and ends that session's path: the app then
//    clears the store and remounts the dialogs).
// 7. Offers: a failed send the composer no longer shows, whose composition
//    the person did not discard (or that was itself a "Send again"), is held
//    in its still-open dialog, and only then; "Send again" resends it under
//    its own key; a receipt for its key removes it from every dialog;
//    closing the dialogs discards it. Neither touches the composer.
// 8. A composition's record exists only while it is the composer's, or a
//    pending send or held offer still needs it.
// 9. Dialog state lags React's render: each dialog's offers live in the same
//    synchronous store TaskModal uses (createTaskMessageOffers), while what
//    it shows is committed only at a "render" step; a person acts on what is
//    shown, even while a render is pending, and the store decides whether
//    that press still does anything (a receipt may already have removed the
//    offer). A receipt and a dialog's close read the store, so an offer added
//    in the same batch is never missed. Send again never resends a key the
//    server has already confirmed. Dialogs also close one at
//    a time (the other stays open), which discards that dialog's offers.
const OUTCOMES = ["receipt", "storedThenLost", "refused", "noReceipt"];
const MAX_SENDS = 3;

function start() {
  return {
    model: { text: "", composer: EMPTY_TASK_COMPOSER, drafts: {} },
    text: "", shown: null, confirmedKeys: new Set(), errors: [new Set(), new Set()], offers: [[], []], rendered: [[], []],
    composition: null, nextComposition: 1, personEnded: new Set(), generation: [0, 0],
    busy: [false, false], pending: [], sends: 0, rows: [], byKey: new Map(),
    lineage: null, nextLineage: 1, emptiedByReceipt: false, confirmedBodies: new Set(), ids: 1, trail: [],
  };
}

const clone = (world) => ({
  ...world, confirmedKeys: new Set(world.confirmedKeys), errors: world.errors.map((errors) => new Set(errors)),
  offers: world.offers.map((offers) => [...offers]), rendered: world.rendered.map((offers) => [...offers]),
  personEnded: new Set(world.personEnded), generation: [...world.generation],
  busy: [...world.busy], pending: [...world.pending], rows: [...world.rows], byKey: new Map(world.byKey),
  confirmedBodies: new Set(world.confirmedBodies), trail: [...world.trail],
});

function step(world, event) {
  const next = clone(world);
  next.trail.push(event.label);
  const fail = (message) => { throw new Error(`${message}\n  after: ${next.trail.join(" → ")}`); };
  // One dialog closes (TaskModal's unmount): it discards every offer its
  // store holds, rendered or not; the next dialog in its place starts empty.
  const closeDialog = (dialog) => {
    for (const offer of createTaskMessageOffers(next.offers[dialog]).takeAll()) {
      next.model = decideTaskMessage(next.model, { type: "discard", key: offer.key, body: offer.body, draftId: offer.draftId }).state;
    }
    next.offers[dialog] = [];
    next.rendered[dialog] = [];
    next.errors[dialog] = new Set();
    next.busy[dialog] = false;
    next.generation[dialog] += 1;
  };
  const checkRecords = () => {
    const needed = new Set([next.model.composer.draftId, ...next.pending.map((sub) => sub.draftId), ...next.offers.flat().map((offer) => offer.draftId)]);
    for (const id of Object.keys(next.model.drafts)) if (!needed.has(id)) fail(`composition ${id} kept with nothing needing it`);
  };
  const checkText = (state) => { if (state.text !== next.text) fail(`composer shows ${JSON.stringify(state.text)}, expected ${JSON.stringify(next.text)}`); };
  if (event.kind === "type" || event.kind === "close") {
    const text = event.kind === "type" ? event.text : "";
    if (event.kind === "close") {
      // Every dialog closes: their offers are discarded, their errors and
      // busy state go, and sends still out answer into closed dialogs.
      for (const dialog of [0, 1]) closeDialog(dialog);
    }
    const { state } = decideTaskMessage(next.model, event.kind === "type"
      ? { type: "type", text, newDraftId: `d${next.ids++}` } : { type: "close" });
    if (!text.trim()) {
      if (next.composition) next.personEnded.add(next.composition);
      next.composition = null;
    } else if (!next.composition) next.composition = next.nextComposition++;
    if (!text.trim()) next.lineage = null;
    else if (!next.lineage || next.text.trim() !== text.trim()) {
      next.lineage = { id: next.nextLineage++, fresh: next.emptiedByReceipt || next.confirmedBodies.has(text.trim()) };
    }
    next.text = text;
    next.shown = null;
    next.emptiedByReceipt = false;
    checkText(state);
    next.model = state;
    checkRecords();
    return next;
  }
  if (event.kind === "render") {
    next.rendered[event.dialog] = [...next.offers[event.dialog]];
    return next;
  }
  if (event.kind === "closeOne") {
    closeDialog(event.dialog);
    checkRecords();
    return next;
  }
  const stillHeld = (offer) => next.offers[event.dialog].some((held) => held.key === offer.key);
  if (event.kind === "discard") {
    const offer = next.rendered[event.dialog][event.index];
    if (!stillHeld(offer)) return next;
    next.offers[event.dialog] = createTaskMessageOffers(next.offers[event.dialog]).drop(offer.key);
    const { state } = decideTaskMessage(next.model, { type: "discard", key: offer.key, body: offer.body, draftId: offer.draftId });
    checkText(state);
    next.model = state;
    checkRecords();
    return next;
  }
  if (event.kind === "retry") {
    const offer = next.rendered[event.dialog][event.index];
    if (!stillHeld(offer)) return next;
    next.offers[event.dialog] = createTaskMessageOffers(next.offers[event.dialog]).drop(offer.key);
    const { state, effects } = decideTaskMessage(next.model, { type: "retry", key: offer.key, body: offer.body, draftId: offer.draftId });
    checkText(state);
    next.model = state;
    if (effects.send?.key !== offer.key || effects.send.body !== offer.body) fail(`Send again on ${offer.key} did not resend it under its own key`);
    if (next.confirmedKeys.has(offer.key)) fail(`Send again resent ${offer.key}, which the server had already confirmed`);
    next.busy[event.dialog] = true;
    next.errors[event.dialog].clear();
    next.sends += 1;
    next.pending.push({ ...offer, dialog: event.dialog, retried: true, generation: next.generation[event.dialog] });
    return next;
  }
  if (event.kind === "send") {
    const minted = `k${next.ids++}`;
    const { state, effects } = decideTaskMessage(next.model, { type: "send", newKey: minted, newDraftId: `d${next.ids++}` });
    checkText(state);
    next.model = state;
    if (!next.text.trim()) { if (effects.send) fail("a Send of an empty composer went out"); return next; }
    if (!effects.send) fail("a Send of a composer with text did not go out");
    const { key, body } = effects.send;
    if (typeof key !== "string" || !/^k\d+$/.test(key)) fail(`a Send of ${JSON.stringify(body)} carried ${typeof key === "string" ? JSON.stringify(key) : typeof key} instead of a generated id`);
    if (body !== next.text.trim()) fail(`a Send carried ${JSON.stringify(body)} for ${JSON.stringify(next.text)}`);
    next.busy[event.dialog] = true;
    next.errors[event.dialog].clear();
    next.sends += 1;
    next.pending.push({ ...effects.send, dialog: event.dialog, lineage: next.lineage, composition: next.composition, retried: false, generation: next.generation[event.dialog] });
    next.shown = { key, text: next.text };
    return next;
  }
  const sub = next.pending[event.index];
  next.pending.splice(event.index, 1);
  const open = sub.generation === next.generation[sub.dialog];
  if (open) next.busy[sub.dialog] = false;
  if (event.outcome === "receipt" || event.outcome === "storedThenLost") {
    const stored = next.byKey.get(sub.key);
    if (stored) {
      if (stored.body !== sub.body) fail(`key ${sub.key} replayed for a different body`);
      if (sub.lineage?.fresh && stored.lineage !== sub.lineage?.id) fail(`a new typing of ${JSON.stringify(sub.body)} after a receipt replayed an older row`);
    } else {
      const row = { body: sub.body, key: sub.key, lineage: sub.lineage?.id };
      if (next.rows.some((other) => other.body === row.body && other.lineage === row.lineage)) fail(`${JSON.stringify(sub.body)} stored twice from one typing`);
      next.rows.push(row);
      next.byKey.set(sub.key, row);
    }
  }
  const type = event.outcome === "receipt" ? "receipt" : event.outcome === "noReceipt" ? "noReceipt" : "failure";
  const alreadyHeld = open && next.offers[sub.dialog].some((offer) => offer.key === sub.key);
  const { state, effects } = decideTaskMessage(next.model, { type, key: sub.key, draftId: sub.draftId, body: sub.body, retried: sub.retried, canHold: open, alreadyHeld });
  if (type === "noReceipt") {
    if (state !== next.model) fail("no receipt changed the composer");
    // The session that sent it has ended: the app clears the store and
    // remounts the dialogs, so this path ends here (the next session is the
    // walk from its own start).
    next.sessionEnded = true;
    return next;
  }
  if (type === "receipt") {
    if (effects.confirmed !== sub.key) fail(`a receipt for ${sub.key} did not confirm it to the dialogs`);
    next.confirmedKeys.add(sub.key);
    next.confirmedBodies.add(sub.body);
    for (const errors of next.errors) errors.delete(sub.key);
    // Each dialog's receipt listener reads its synchronous store.
    next.offers = next.offers.map((offers) => (offers.some((offer) => offer.key === sub.key) ? createTaskMessageOffers(offers).drop(sub.key) : offers));
    if (next.shown?.key === sub.key && next.shown.text === next.text) {
      next.text = "";
      next.shown = null;
      next.lineage = null;
      next.composition = null;
      next.emptiedByReceipt = true;
    }
  } else {
    const shows = !next.confirmedKeys.has(sub.key);
    if (Boolean(effects.showError) !== shows) fail(`a failure for ${sub.key} ${shows ? "showed no" : "showed an"} error`);
    if (shows && open) next.errors[sub.dialog].add(sub.key);
    const onShow = next.shown?.key === sub.key && next.shown.text === next.text;
    const holds = open && shows && !onShow && (sub.retried || !next.personEnded.has(sub.composition));
    if (Boolean(effects.offer) !== holds) fail(`a failure for ${sub.key} ${holds ? "was not held" : "was held"} as an offer`);
    if (holds) {
      if (effects.offer.key !== sub.key || effects.offer.body !== sub.body) fail(`the offer for ${sub.key} lost its key or body`);
      next.offers[sub.dialog] = createTaskMessageOffers(next.offers[sub.dialog]).hold({ key: sub.key, body: sub.body, draftId: sub.draftId, lineage: sub.lineage, composition: sub.composition });
    }
  }
  for (const errors of next.errors) for (const key of errors) if (next.confirmedKeys.has(key)) fail(`a dialog shows an error for confirmed ${key}`);
  for (const offers of next.offers) for (const offer of offers) if (next.confirmedKeys.has(offer.key)) fail(`a dialog holds an offer for confirmed ${offer.key}`);
  checkText(state);
  next.model = state;
  checkRecords();
  return next;
}

const yield_ = (buffer, event) => buffer.push(event);
function* moves(world, texts) {
  if (world.sessionEnded) return;
  if (world.busy.some((busy) => !busy)) {
    for (const text of texts) if (text !== world.text) yield { kind: "type", text, label: `type ${JSON.stringify(text)}` };
  }
  yield { kind: "close", label: "close" };
  for (const dialog of [0, 1]) {
    const name = dialog === 0 ? "A" : "B";
    if (world.sends < MAX_SENDS && world.text.trim() && !world.busy[dialog]) yield { kind: "send", dialog, label: `send ${name}` };
    yield { kind: "closeOne", dialog, label: `close ${name} only` };
    const shown = world.rendered[dialog];
    const current = shown.length === world.offers[dialog].length && shown.every((offer, index) => offer.key === world.offers[dialog][index].key);
    if (!current) yield { kind: "render", dialog, label: `render ${name}` };
    shown.forEach((offer, index) => {
      if (world.sends < MAX_SENDS && !world.busy[dialog]) yield_(moves.buffer, { kind: "retry", dialog, index, label: `send again ${name} ${offer.key}` });
      yield_(moves.buffer, { kind: "discard", dialog, index, label: `discard ${name} ${offer.key}` });
    });
    yield* moves.buffer.splice(0);
  }
  for (let index = 0; index < world.pending.length; index += 1) {
    for (const outcome of OUTCOMES) yield { kind: "answer", index, outcome, label: `${outcome} ${world.pending[index].key}` };
  }
}

moves.buffer = [];

function walkAll(texts, maxEvents) {
  const began = Date.now();
  let paths = 0;
  const walk = (world, depth) => {
    paths += 1;
    if (depth === maxEvents) return;
    for (const event of moves(world, texts)) walk(step(world, event), depth + 1);
  };
  walk(start(), 0);
  globalThis.process?.stdout?.write(`WALK ${texts[0]} depth ${maxEvents}: ${paths} paths in ${Date.now() - began} ms\n`);
  return paths;
}

it("keeps the composer promises on every interleaving of up to 8 events and 3 sends from two dialogs", () => {
  expect(walkAll(["Same words.", "Same words. ", "Other words.", ""], 8)).toBeGreaterThan(10_000_000);
}, 180_000);

it("keeps them for bodies named like inherited object properties, up to 7 events", () => {
  expect(walkAll(["constructor", "constructor ", "toString", "__proto__", ""], 7)).toBeGreaterThan(2_000_000);
}, 180_000);
