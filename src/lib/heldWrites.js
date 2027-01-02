import { formDraftSessionGeneration } from "./formDraftSessions.js";

// The staff case tools mount only the selected tab, so a control can be left
// and reopened while its own write is still on the wire. Such a write belongs
// to what it changes (one id: a case's switch, a case's step), under one api
// object and one authentication session, not to the mount that started it:
//   - it holds until its caller settles it, however long that takes. A write
//     that has not answered may still commit (the request layer ends an
//     unanswered request itself, src/lib/sampleRequest.js, and that fails the
//     write here without undoing it on the server), so a second write let
//     through beside it could be answered first, and the control would then
//     show the wrong one of the two;
//   - while it runs, every mount of that id shows it pending and starts no
//     second write;
//   - when it settles, the mounts then on screen are told the outcome, so a
//     reopened control shows what the write left, not what it read before;
//   - a failure its caller keeps is kept, as a token or a catalogue key and
//     never caller text, whether or not a mount of that id is on screen to be
//     told: a mount can be told while it has nothing to say it with (a
//     reopened control that is still loading) and be left before it has. The
//     failure leaves the registry when a mount has its notice on screen, not
//     when a mount is told or first asks, so a control left before the notice
//     rendered leaves it for the next mount. Only the newest KEPT_FAILURES
//     wait at all;
//   - a write that failed with nothing read afterwards may or may not have
//     committed, so what it left is unknown. Its caller says so when it
//     settles, and the id stays unknown, for every mount and across a control
//     left and reopened, until a read of what the write changes succeeds and
//     confirmHeld is told: no write for that id starts before then. Only the
//     newest KEPT_FAILURES unknown ids are kept, and a control that finds none
//     reads the setting itself before it shows one;
//   - several mounts of one id each read what the write changes, and their
//     answers can arrive in any order. The id has one epoch for all of them:
//     it moves when a write for the id starts or answers and when a read is
//     accepted (confirmHeld), and the accepted value goes to every mount. A
//     read that began under an earlier epoch is dropped whole, its value and
//     its failure alike, so an older answer never replaces a newer one;
//   - another case is another id (case ids are unique across chapters and
//     organizations), and a new sign-in starts with nothing: the earlier
//     sign-in's writes, failures and mounts are dropped, and an answer that
//     arrives for one of them changes nothing
//     (src/lib/scopedBusyWrites.js says why the session counts).
// Nothing here runs on a timer.
const KEPT_FAILURES = 50;

const registries = new WeakMap();

function retire(registry) {
  registry.writes.clear();
  registry.failures.clear();
  registry.unknown.clear();
  registry.mounts.clear();
  registry.epochs.clear();
}

function registryFor(owner) {
  const session = formDraftSessionGeneration();
  let registry = registries.get(owner);
  if (registry?.session !== session) {
    if (registry) retire(registry);
    // shown: the failure a mount has said, by the mount itself, so it is gone
    // when the mount is. begun counts the writes started under this sign-in.
    // epochs holds an id only while a mount of it is on screen (a read counts
    // only for a mount that is), and no two epochs under one sign-in are equal.
    registry = { session, writes: new Map(), failures: new Map(), unknown: new Map(), mounts: new Map(), epochs: new Map(), shown: new WeakMap(), begun: 0, moved: 0 };
    registries.set(owner, registry);
  }
  return registry;
}

function tell(registry, id, event) {
  for (const receive of [...(registry.mounts.get(id) ?? [])]) receive(event);
}

// Moves the id's epoch, before its mounts are told why.
function advance(registry, id) {
  if (registry.mounts.has(id)) registry.epochs.set(id, registry.moved += 1);
}

// Kept as the newest entry; the oldest go once more than KEPT_FAILURES wait.
function keepNewest(kept, id, entry) {
  kept.delete(id);
  kept.set(id, entry);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_FAILURES) break;
    kept.delete(oldest);
  }
}

// The write in flight for this id ({ base }: what its starter showed), or null.
export function heldWrite(owner, id) {
  return registryFor(owner).writes.get(id) ?? null;
}

// What a failed write left is not known for this id ({ base }: what its
// starter showed before it), or null.
export function heldUnknown(owner, id) {
  return registryFor(owner).unknown.get(id) ?? null;
}

// The id's epoch now. A mount notes it when it starts a read and asks again
// when the read answers: if it has moved, the answer is from before something
// every mount has since been told, and the mount drops it.
export function heldEpoch(owner, id) {
  return registryFor(owner).epochs.get(id) ?? 0;
}

// A read of what the write changes succeeded and its mount accepted it
// (value: what it read). The id is known again, its epoch moves, and every
// mount on screen is told the value, so the reads the other mounts still have
// out are not needed and are dropped when they answer. A read that was
// refused or failed read nothing and is never told here.
export function confirmHeld(owner, id, value) {
  const registry = registryFor(owner);
  registry.unknown.delete(id);
  advance(registry, id);
  tell(registry, id, { confirmed: true, value });
}

// receive({ started, base }) when a write begins,
// ({ settled, value, failure, unknown }) when it answers and
// ({ confirmed, value }) when a mount's read of the setting was accepted.
export function watchHeldWrite(owner, id, receive) {
  const registry = registryFor(owner);
  const mounts = registry.mounts.get(id) ?? new Set();
  registry.mounts.set(id, mounts);
  mounts.add(receive);
  return () => {
    mounts.delete(receive);
    if (!mounts.size && registry.mounts.get(id) === mounts) { registry.mounts.delete(id); registry.epochs.delete(id); }
  };
}

// The failure kept for this id, for a mount to say. Asking takes nothing out
// of the registry, and neither does being told when the write answers: the
// failure waits there until a mount tells showedHeldFailure that its notice
// is on screen, so a mount that is left before then leaves it for the next
// one. A mount that has said it gets it again for the same id (React runs a
// new mount's effect twice), until a write starts or the mount turns to
// another id.
export function heldFailure(owner, id, taker) {
  const registry = registryFor(owner);
  const failure = registry.failures.get(id);
  if (failure) return failure;
  const mine = registry.shown.get(taker);
  if (mine?.id === id && mine.begun === registry.begun) return mine.failure;
  registry.shown.delete(taker);
  return null;
}

// This mount has the kept failure's notice on screen: it leaves the registry,
// and a later mount finds nothing.
export function showedHeldFailure(owner, id, taker) {
  const registry = registryFor(owner);
  const failure = registry.failures.get(id);
  if (!failure) return;
  registry.failures.delete(id);
  registry.shown.set(taker, { id, failure, begun: registry.begun });
}

// Starts the one write for this id and answers its settle function, or null
// while another is in flight or what the last one left is unknown.
// settle({ value, failure, unknown }, keep): keep says whether the failure
// waits in the registry until a mount has shown it (a failure not kept is
// only told to the mounts then on screen), and unknown that nothing read
// what the failed write left.
export function beginHeldWrite(owner, id, base = null) {
  const registry = registryFor(owner);
  if (registry.writes.has(id) || registry.unknown.has(id)) return null;
  const write = { base };
  registry.begun += 1;
  registry.writes.set(id, write);
  registry.failures.delete(id);
  advance(registry, id);
  tell(registry, id, { started: true, base });
  return (outcome = {}, keep = Boolean(outcome.failure)) => {
    if (registry.writes.get(id) !== write) return;
    registry.writes.delete(id);
    if (registry.session !== formDraftSessionGeneration()) { retire(registry); return; }
    if (outcome.unknown) keepNewest(registry.unknown, id, { base });
    advance(registry, id);
    if (keep && outcome.failure) keepNewest(registry.failures, id, outcome.failure);
    tell(registry, id, { settled: true, ...outcome });
  };
}
