// Tooling ledgers 1039 and 1041 (part 1): one create at a time per form, task
// and member, shared by every dialog on the page. Each dialog's own submit
// lock could not see another dialog's create, so two dialogs showing one task
// could each create the same subtask or the same record link before either
// had an answer.
//
// An entry belongs to the session generation it was taken in and to the
// operation that took it:
// - a press decides from this live store, never from a rendered prop, so a
//   press right after a release is accepted before React re-renders;
// - an entry is dropped only by the settlement of its own operation;
// - an entry from an earlier session generation is treated as absent, so a
//   new sign-in (even as the same member) is never blocked by a create the
//   earlier session left waiting, and that create's late settlement changes
//   nothing.
// A create that is still waiting keeps its form busy for that task until it
// settles or the session ends (there is no cancel on close).
import { onMessageDraftSessionEnd } from "../../lib/messageDrafts.js";

const entries = new Map();
const listeners = new Set();
let generation = 0;
let lastOperation = 0;

function publish() {
  for (const listener of [...listeners]) listener();
}

// App ends the Messages draft session at every session change (sign-in,
// sign-out, an account switch), which starts a new generation here.
onMessageDraftSessionEnd(() => {
  generation += 1;
  publish();
});

function current(key) {
  const entry = entries.get(key);
  return entry && entry.generation === generation ? entry : null;
}

export function sharedCreateHeld(key) {
  return Boolean(current(key));
}

// Takes the lock for one create, or returns 0 when a create of this key in
// this session generation is still running.
export function takeSharedCreate(key) {
  if (!key || current(key)) return 0;
  lastOperation += 1;
  entries.set(key, { generation, operation: lastOperation });
  publish();
  return lastOperation;
}

export function releaseSharedCreate(key, operation) {
  const entry = entries.get(key);
  if (!entry || entry.operation !== operation) return;
  entries.delete(key);
  publish();
}

export function subscribeSharedCreates(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
